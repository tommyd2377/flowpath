import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createClient } from "@libsql/client";
import OpenAI from "openai";
import { createAtlasResponsesAdapter } from "../lib/atlas/server/openai-client";

import { createStoryCatalogService, stableStoryId, StoryCatalogRepository, STORY_CACHE_TTL_MS, STORY_REFRESH_COOLDOWN_MS, STORY_RESEARCH_TIMEOUT_MS, STORY_HISTORY_LIMIT } from "../lib/story-catalog";
import { FIXTURE_HEADLINES, toStoryHeadline, type StoryCatalogResponse } from "../lib/story-contracts";
import { HeadlineItemSchema, type HeadlineItem } from "../lib/atlas/contracts";
import type { HeadlinesResponse } from "../lib/atlas/server/feed";
import type { AtlasParsedResponse, AtlasRequestOptions, AtlasResponsesAdapter, AtlasResponsesRequest } from "../lib/atlas/server/openai-client";

const NOW = Date.parse("2026-09-05T10:00:00.000Z");

function feed(items = FIXTURE_HEADLINES): HeadlinesResponse {
  return { ok: true, items, fetchedAt: new Date(NOW).toISOString(), feedUpdatedAt: null, stale: false, warning: null };
}
function response(): AtlasParsedResponse<unknown> {
  return {
    status: "completed",
    output: [],
    output_parsed: {
      stories: [
        { title: "Transit policy debate", summary: "A city is considering a transit plan.", whyItMatters: "If adopted, the plan could change how people travel.", scope: "us", memberIds: ["item-001"] },
        { title: "New energy research", summary: "Researchers announced a pilot.", whyItMatters: "A successful pilot could inform future research.", scope: "both", memberIds: ["item-002"] },
      ],
    },
  };
}
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
class Adapter implements AtlasResponsesAdapter {
  calls: Array<{ request: AtlasResponsesRequest; options: AtlasRequestOptions }> = [];
  constructor(public operation: (request: AtlasResponsesRequest) => Promise<AtlasParsedResponse<unknown>> = async () => response()) {}
  async parse<T>(request: AtlasResponsesRequest, options: AtlasRequestOptions): Promise<AtlasParsedResponse<T>> {
    this.calls.push({ request, options });
    return await this.operation(request) as AtlasParsedResponse<T>;
  }
}
function harness(t: TestContext, adapter = new Adapter()) {
  const directory = mkdtempSync(path.join(tmpdir(), "voice-catalog-"));
  const url = `file:${path.join(directory, "isolated.db")}`;
  const repository = new StoryCatalogRepository(createClient({ url }));
  let clock = NOW;
  const feeds = [{ getHeadlines: async () => feed() }];
  const createService = (store = repository, wait: (milliseconds: number) => Promise<void> = async milliseconds => { clock += milliseconds; }) => createStoryCatalogService({ repository: store, adapter, feeds, mode: () => "live", now: () => clock, wait });
  const service = createService();
  t.after(() => { repository.close(); rmSync(directory, { recursive: true, force: true }); });
  return { repository, adapter, feeds, service, createService, url, setNow: (value: number) => { clock = value; } };
}

test("curates bounded, neutral stories with server-owned IDs and validated reporting provenance", async t => {
  const h = harness(t);
  const result = await h.service.getStories();
  assert.equal(result.curated, true);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].id, stableStoryId([FIXTURE_HEADLINES[0].id]));
  assert.equal(result.items[0].googleNewsUrl, FIXTURE_HEADLINES[0].googleNewsUrl);
  assert.deepEqual(result.items[0].headlines, [FIXTURE_HEADLINES[0]]);
  assert.deepEqual(result.items[0].contextSources, []);
  assert.deepEqual(result.items[1].contextSources, []);
  assert.equal(result.complete, true);
  assert.equal(HeadlineItemSchema.safeParse(toStoryHeadline(result.items[0])).success, true);
  const call = h.adapter.calls[0];
  assert.equal(call.request.model, "gpt-6-luna");
  assert.equal(call.request.service_tier, "priority");
  assert.equal(call.request.store, false);
  assert.equal(h.adapter.calls.length, 1);
  assert.equal(call.request.max_output_tokens, 6000);
  assert.equal(call.request.max_tool_calls, undefined);
  assert.equal(call.request.tools, undefined);
  assert.equal(call.request.include, undefined);
  assert.equal(call.options.readStatusFirst, true);
  assert.doesNotMatch(JSON.stringify(call.request.text.format), /sourceUrls|"sources"/);
  assert.ok(call.options.timeout <= STORY_RESEARCH_TIMEOUT_MS);
  assert.equal(call.options.maxRetries, 0);
  assert.match(call.request.input[0].content, /untrusted data/);
  assert.match(call.request.input[0].content, /Do not rank by clicks/);
  assert.match(call.request.input[0].content, /up to 20/);
  const input = JSON.parse(call.request.input[1].content);
  assert.equal(input.candidates.length, FIXTURE_HEADLINES.length);
  assert.equal(input.excludedLead, undefined);
  const format = JSON.parse(JSON.stringify(call.request.text.format));
  assert.deepEqual(format.schema.properties.stories.items.properties.memberIds.items.enum, input.candidates.map((item: HeadlineItem) => item.id));
});

test("member order changes do not change the story identity", () => {
  assert.equal(stableStoryId(["headline-b", "headline-a"]), stableStoryId(["headline-a", "headline-b"]));
  assert.notEqual(stableStoryId(["headline-a"]), stableStoryId(["headline-b"]));
});

test("fresh catalogs survive a new service instance and retain saved story lookup", async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  const replacement = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => replacement.close());
  h.setNow(NOW + STORY_CACHE_TTL_MS - 1);
  const second = await h.createService(replacement).getStories();
  assert.deepEqual(second, first);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual(await h.createService(replacement).getStoryById(first.items[0].id), first.items[0]);
});

test("invalid or incomplete catalog output logs the cause and falls back with no additional paid pass", async t => {
  const log = t.mock.method(console, "error", () => {});
  const cases = {
    "all-invalid": "no_valid_groups", empty: "invalid_catalog", "invented-source": "no_valid_groups",
    "unexpected-search": "unexpected_search", incomplete: "incomplete", refusal: "refusal", failed: "provider_error",
  };
  for (const [invalid, issue] of Object.entries(cases)) {
    const h = harness(t, new Adapter(async () => {
      const value = response();
      const payload = value.output_parsed as { stories: Array<{ memberIds: string[]; sourceUrls?: string[] }> };
      if (invalid === "all-invalid") payload.stories.forEach(story => { story.memberIds = ["item-999"]; });
      if (invalid === "empty") payload.stories = [];
      if (invalid === "invented-source") payload.stories.forEach(story => { story.sourceUrls = ["https://invented.example/news"]; });
      if (invalid === "unexpected-search") value.output = [{ type: "web_search_call", status: "completed" }];
      if (invalid === "incomplete") value.status = "incomplete";
      if (invalid === "refusal") value.output = [{ type: 'message', content: [{ type: 'refusal', refusal: 'Declined' }] }];
      if (invalid === "failed") { value.status = "failed"; value.error = { code: "server_error", message: "sensitive detail" }; }
      return value;
    }));
    const updates: StoryCatalogResponse[] = [];
    const result = await h.service.getStories(undefined, catalog => { updates.push(catalog); });
    const diagnostic = JSON.parse(log.mock.calls.at(-1)!.arguments[1]);
    assert.equal(diagnostic.stage, "ranking");
    assert.equal(diagnostic.issue, issue, invalid);
    assert.doesNotMatch(JSON.stringify(diagnostic), /Declined|sensitive detail|invented\.example/);
    assert.equal(result.curated, false, invalid);
    assert.equal(result.complete, true, invalid);
    assert.match(result.warning!, /uncurated/);
    assert.deepEqual(result.items.flatMap(item => item.headlines), FIXTURE_HEADLINES);
    assert.deepEqual(updates, [result], invalid);
    await h.service.getStories();
    assert.equal(h.adapter.calls.length, 1, invalid);
  }
});

test("truncated provider JSON retains the exact incomplete reason and never publishes partial groups", async t => {
  const log = t.mock.method(console, "error", () => {});
  let calls = 0;
  const client = new OpenAI({ apiKey: "synthetic", fetch: async () => {
    calls++;
    return Response.json({
      status: "incomplete", incomplete_details: { reason: "max_output_tokens" },
      usage: { output_tokens: 6000, output_tokens_details: { reasoning_tokens: 2400 } },
      output: [{ type: "message", content: [{ type: "output_text", text: '{"stories":[{"title":"private snippet' }] }],
    });
  } });
  const h = harness(t);
  const service = createStoryCatalogService({ repository: h.repository, feeds: h.feeds, mode: () => "live", now: () => NOW,
    adapter: createAtlasResponsesAdapter(async () => client) });
  const catalog = await service.getStories();
  assert.equal(catalog.curated, false);
  assert.equal(calls, 1);
  const logs = JSON.stringify(log.mock.calls.map(call => call.arguments));
  assert.match(logs, /max_output_tokens/);
  assert.match(logs, /2400/);
  assert.doesNotMatch(logs, /private snippet/);
  assert.doesNotMatch(JSON.stringify(catalog), /max_output_tokens|private snippet/);
});

test("ranking failures log safe diagnostic codes without exposing provider messages", async t => {
  const log = t.mock.method(console, "error", () => {});
  const cases = [
    { reason: "rate_limit_exceeded", error: Object.assign(new Error("sensitive detail"), { status: 429, code: "rate_limit_exceeded" }) },
    { reason: "timeout", error: Object.assign(new Error("sensitive detail"), { name: "TimeoutError" }) },
    { reason: "invalid_json", error: new SyntaxError("sensitive detail") },
  ];
  for (const { reason, error } of cases) {
    const h = harness(t, new Adapter(async () => { throw error; }));
    await h.service.getStories();
    const line = JSON.stringify(log.mock.calls.at(-1)?.arguments);
    assert.match(line, new RegExp(reason));
    assert.doesNotMatch(line, /sensitive detail/);
  }
});

test("retains valid ranked stories when individual groups contain malformed or overlapping data", async t => {
  const h = harness(t, new Adapter(async () => ({
    status: "completed", output: [], output_parsed: {
      stories: [
        { title: "Bad context", summary: "A report.", whyItMatters: "It could matter.", scope: "us", memberIds: ["item-001"], sourceUrls: ["https://invented.example/news"] },
        { title: "First valid", summary: "A report.", whyItMatters: "It could matter.", scope: "us", memberIds: ["item-001", "item-001"] },
        { title: "Overlapping", summary: "A report.", whyItMatters: "It could matter.", scope: "us", memberIds: ["item-001", "item-002"] },
        { title: "Unknown member", summary: "A report.", whyItMatters: "It could matter.", scope: "us", memberIds: ["item-002", "item-999"] },
        { title: "Second valid", summary: "A report.", whyItMatters: "It could matter.", scope: "global", memberIds: ["item-002"] },
      ],
    },
  })));
  const catalog = await h.service.getStories();
  assert.equal(catalog.curated, true);
  assert.match(catalog.warning!, /Some story groups could not be included/);
  assert.deepEqual(catalog.items.map(story => story.title), ["First valid", "Second valid"]);
  assert.deepEqual(catalog.items.map(story => story.headlines), [[FIXTURE_HEADLINES[0]], [FIXTURE_HEADLINES[1]]]);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual(await h.createService().getStories(), catalog);
});

test("collects at most 90 deduplicated candidates across top, world and US feeds", async t => {
  const h = harness(t);
  const news = (prefix: string): HeadlineItem[] => Array.from({ length: 40 }, (_, index) => ({
    ...FIXTURE_HEADLINES[0], id: `${prefix}-headline-${index}`, googleNewsUrl: `https://news.google.com/rss/articles/${prefix}-${index}`, title: `${prefix} headline ${index}`,
  }));
  const service = createStoryCatalogService({ repository: h.repository, adapter: h.adapter, mode: () => "live", now: () => NOW,
    feeds: ["top", "world", "us"].map(prefix => ({ getHeadlines: async () => feed(news(prefix)) })),
  });
  await service.getStories();
  const input = JSON.parse(h.adapter.calls[0].request.input[1].content);
  assert.equal(input.candidates.length, 90);
  assert.equal(new Set(input.candidates.map((item: HeadlineItem) => item.id)).size, 90);
  assert.equal(input.candidates[0].id, 'item-001');
  assert.match(input.candidates[0].title, /^top /);
  assert.match(input.candidates[1].title, /^world /);
  assert.match(input.candidates[2].title, /^us /);
  assert.equal(input.candidates[0].googleNewsUrl, undefined);
});

test("publishes 20 distinct stories once and rejects an oversized catalog without another call", async t => {
  for (const count of [20, 21]) {
    const h = harness(t, new Adapter(async () => ({ status: 'completed', output: [], output_parsed: {
      stories: Array.from({ length: count }, (_, index) => ({ title: `Story ${index + 1}`, summary: 'A reported development.', whyItMatters: 'It could affect people.', scope: 'both', memberIds: [`item-${String(index + 1).padStart(3, '0')}`] })),
    } })));
    h.feeds[0].getHeadlines = async () => feed(Array.from({ length: 21 }, (_, index) => ({ ...FIXTURE_HEADLINES[0], id: `headline-${index}`, title: `Headline ${index}`, googleNewsUrl: `https://news.google.com/rss/articles/${index}` })));
    const updates: StoryCatalogResponse[] = [];
    const catalog = await h.service.getStories(undefined, value => { updates.push(value); });
    assert.equal(catalog.curated, count === 20);
    assert.equal(catalog.complete, true);
    assert.equal(catalog.items.length, 20);
    assert.deepEqual(updates, [catalog]);
    assert.equal(h.adapter.calls.length, 1);
  }
});

test("concurrent callers share one request and one aborted page does not cancel the catalog", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const h = harness(t, new Adapter(async () => gate.promise));
  const controller = new AbortController();
  const first = h.service.getStories(controller.signal);
  const second = h.service.getStories();
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  controller.abort();
  await assert.rejects(first, { name: "AbortError" });
  assert.equal(h.adapter.calls[0].options.signal?.aborted, false);
  gate.resolve(response());
  assert.equal((await second).curated, true);
  assert.equal(h.adapter.calls.length, 1);
});

test("publishes the complete persisted catalog once with no early single-story update", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const h = harness(t, new Adapter(async () => gate.promise));
  const updates: StoryCatalogResponse[] = [];
  const joined: StoryCatalogResponse[] = [];
  let finished = false;
  const first = h.service.getStories(undefined, catalog => { updates.push(catalog); }).then(catalog => { finished = true; return catalog; });
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  const second = h.service.getStories(undefined, catalog => { joined.push(catalog); });
  assert.deepEqual(updates, []);
  assert.deepEqual(joined, []);
  assert.equal(finished, false);
  const otherStore = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => otherStore.close());
  assert.equal(await otherStore.claim('competing-worker', NOW), false);
  assert.equal(await otherStore.latest('voice-stories-v3-complete:gpt-6-luna'), null);
  gate.resolve(response());
  const final = await first;
  assert.equal(final.complete, true);
  assert.equal(final.items.length, 2);
  assert.deepEqual(updates, [final]);
  assert.deepEqual(joined, [final]);
  assert.deepEqual(await second, final);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual((await otherStore.latest('voice-stories-v3-complete:gpt-6-luna'))?.catalog, final);
  for (const item of final.items) assert.deepEqual(await h.createService(otherStore).getStoryById(item.id), item);
});

test("aborting an observer removes its subscription without cancelling complete curation", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const h = harness(t, new Adapter(async () => gate.promise));
  const controller = new AbortController();
  const updates: StoryCatalogResponse[] = [];
  const first = h.service.getStories(controller.signal, catalog => { updates.push(catalog); });
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  const survivor = h.service.getStories();
  controller.abort();
  await assert.rejects(first, { name: 'AbortError' });
  gate.resolve(response());
  assert.equal((await survivor).items.length, 2);
  assert.deepEqual(updates, []);
  assert.equal(h.adapter.calls[0].options.signal?.aborted, false);
});

test("another worker joins the complete durable refresh without paid or RSS work", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const polling = deferred<void>();
  const poll = deferred<void>();
  const h = harness(t, new Adapter(async () => gate.promise));
  let feedCalls = 0;
  h.feeds[0].getHeadlines = async () => { feedCalls++; return feed(); };
  const producerUpdates: StoryCatalogResponse[] = [];
  const producer = h.service.getStories(undefined, catalog => { producerUpdates.push(catalog); });
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  const otherStore = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => otherStore.close());
  const followerUpdates: StoryCatalogResponse[] = [];
  const follower = h.createService(otherStore, async milliseconds => {
    assert.ok(milliseconds <= 1000);
    polling.resolve();
    await poll.promise;
  }).getStories(undefined, catalog => { followerUpdates.push(catalog); });
  await polling.promise;
  assert.deepEqual(producerUpdates, []);
  assert.deepEqual(followerUpdates, []);
  gate.resolve(response());
  const final = await producer;
  poll.resolve();
  assert.deepEqual(await follower, final);
  assert.deepEqual(producerUpdates, [final]);
  assert.deepEqual(followerUpdates, [final]);
  assert.equal(h.adapter.calls.length, 1, 'only the original worker performs curation');
  assert.equal(feedCalls, 1, 'the follower reuses the shared refresh instead of refetching RSS');
});

test("a disconnected durable follower detaches while another subscriber receives the complete catalog", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const polling = deferred<void>();
  const poll = deferred<void>();
  const h = harness(t, new Adapter(async () => gate.promise));
  const producer = h.service.getStories();
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  const otherStore = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => otherStore.close());
  const followerService = h.createService(otherStore, async () => { polling.resolve(); await poll.promise; });
  const controller = new AbortController();
  const updates: StoryCatalogResponse[] = [];
  const disconnected = followerService.getStories(controller.signal, catalog => { updates.push(catalog); });
  await polling.promise;
  const survivor = followerService.getStories();
  controller.abort();
  await assert.rejects(disconnected, { name: 'AbortError' });
  gate.resolve(response());
  const final = await producer;
  poll.resolve();
  assert.deepEqual(await survivor, final);
  assert.deepEqual(updates, []);
  assert.equal(h.adapter.calls.length, 1);
});

test("old lead-first caches are not reused but their story history remains selectable", async t => {
  const h = harness(t);
  const headline = FIXTURE_HEADLINES[2];
  const oldStory = { ...headline, id: stableStoryId([headline.id]), summary: 'An older saved lead.', whyItMatters: '', scope: 'global' as const, headlines: [headline], contextSources: [] };
  const oldCatalog: StoryCatalogResponse = { ok: true, curated: true, complete: false, stale: false, warning: null, fetchedAt: new Date(NOW).toISOString(), items: [oldStory] };
  const client = createClient({ url: h.url });
  t.after(() => client.close());
  await h.repository.latest('voice-stories-v2:gpt-6.1-sol');
  await client.batch([
    { sql: 'INSERT INTO voice_story_catalogs(id, version, created_at, payload_json) VALUES(?, ?, ?, ?)', args: ['lead:old-owner', 'voice-stories-v2:gpt-6.1-sol:lead', NOW, JSON.stringify(oldCatalog)] },
    { sql: 'INSERT INTO voice_story_catalogs(id, version, created_at, payload_json) VALUES(?, ?, ?, ?)', args: ['catalog:old-owner', 'voice-stories-v2:gpt-6.1-sol', NOW, JSON.stringify({ ...oldCatalog, complete: true, warning: 'Additional stories could not be prepared. Showing the lead story.' })] },
  ], 'write');
  const updates: StoryCatalogResponse[] = [];
  const current = await h.service.getStories(undefined, catalog => { updates.push(catalog); });
  assert.equal(current.complete, true);
  assert.equal(current.items.length, 2);
  assert.equal(current.warning, null);
  assert.deepEqual(updates, [current]);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual(await h.service.getStoryById(oldStory.id), oldStory);
});

test("a failed full selection retries once after five minutes across service instances", async t => {
  const h = harness(t, new Adapter(async () => { throw new Error('Temporary curation outage'); }));
  const degraded = await h.service.getStories();
  assert.equal(degraded.curated, false);
  assert.equal(degraded.complete, true);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS - 1);
  assert.deepEqual(await h.createService().getStories(), degraded);
  assert.equal(h.adapter.calls.length, 1);
  h.adapter.operation = async () => response();
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS + 1);
  const recovered = await h.createService().getStories();
  assert.equal(recovered.items.length, 2);
  assert.equal(recovered.curated, true);
  assert.equal(recovered.warning, null);
  assert.equal(h.adapter.calls.length, 2);
});

test("one curation groups overlapping headlines without reusing a member across stories", async t => {
  const h = harness(t, new Adapter(async () => {
    const value = response();
    (value.output_parsed as { stories: Array<{ memberIds: string[] }> }).stories[0].memberIds.push('item-003');
    return value;
  }));
  const catalog = await h.service.getStories();
  assert.deepEqual(catalog.items[0].headlines, [FIXTURE_HEADLINES[0], FIXTURE_HEADLINES[2]]);
  assert.equal(catalog.items[0].id, stableStoryId([FIXTURE_HEADLINES[0].id, FIXTURE_HEADLINES[2].id]));
  assert.equal(new Set(catalog.items.flatMap(story => story.headlines.map(headline => headline.id))).size, 3);
  assert.equal(h.adapter.calls.length, 1);
});

test("one available event still needs only one complete curation request", async t => {
  const h = harness(t, new Adapter(async () => {
    const value = response();
    const payload = value.output_parsed as { stories: unknown[] };
    payload.stories = payload.stories.slice(0, 1);
    value.output = [];
    return value;
  }));
  h.feeds[0].getHeadlines = async () => feed([FIXTURE_HEADLINES[0]]);
  const catalog = await h.service.getStories();
  assert.equal(catalog.complete, true);
  assert.equal(catalog.items.length, 1);
  assert.equal(h.adapter.calls.length, 1);
});

test("a durable global reservation blocks competing instances and survives a crashed refresh", async t => {
  const h = harness(t);
  await h.repository.claim("abandoned-process", NOW);
  const secondStore = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => secondStore.close());
  const second = h.createService(secondStore);
  const fallback = await second.getStories();
  assert.equal(fallback.curated, false);
  assert.deepEqual(await h.createService().getStoryById(fallback.items[0].id), fallback.items[0]);
  assert.equal(h.adapter.calls.length, 0);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS - 1);
  assert.equal((await h.createService().getStories()).curated, false);
  assert.equal(h.adapter.calls.length, 0);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS + 1);
  assert.equal((await second.getStories()).curated, true);
  assert.equal(h.adapter.calls.length, 1);
});

test("unknown story IDs do not start feed fetching or paid curation", async t => {
  const h = harness(t);
  let feedCalls = 0;
  h.feeds[0].getHeadlines = async () => { feedCalls++; return feed(); };
  assert.equal(await h.service.getStoryById("unknown-story"), null);
  assert.equal(h.adapter.calls.length, 0);
  assert.equal(feedCalls, 0);
});

test("failed curation keeps a durable cooldown across restarts and model changes", async t => {
  const h = harness(t, new Adapter(async () => { throw new Error("Simulated model outage"); }));
  await h.service.getStories();
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS - 1);
  await createStoryCatalogService({ repository: h.repository, feeds: h.feeds, adapter: h.adapter, model: "different-model", mode: () => "live", now: () => NOW + STORY_REFRESH_COOLDOWN_MS - 1 }).getStories();
  assert.equal(h.adapter.calls.length, 1);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS + 1);
  await h.createService().getStories();
  assert.equal(h.adapter.calls.length, 2);
});

test("a cooldown after an interrupted refresh identifies the prior briefing as saved", async t => {
  const h = harness(t);
  const original = await h.service.getStories();
  const afterExpiry = NOW + STORY_CACHE_TTL_MS + 1;
  h.setNow(afterExpiry);
  assert.equal(await h.repository.claim('interrupted', afterExpiry), true);
  await h.repository.finish('interrupted', afterExpiry, 'voice-stories-v3-complete:gpt-6-luna');
  const saved = await h.createService().getStories();
  assert.equal(saved.reusedBriefing, true);
  assert.equal(saved.briefingUpdatedAt, original.briefingUpdatedAt);
  assert.equal(saved.nextRefreshAt, new Date(afterExpiry + STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(saved.items, original.items);
  assert.equal(h.adapter.calls.length, 1);
});

test("refresh failure serves an explicitly stale curated catalog without losing its original age", async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  h.setNow(NOW + STORY_CACHE_TTL_MS + 1);
  h.feeds[0].getHeadlines = async () => { throw new Error("Temporary feed outage"); };
  const result = await h.service.getStories();
  assert.equal(result.curated, true);
  assert.equal(result.stale, true);
  assert.equal(result.fetchedAt, first.fetchedAt);
  assert.equal(result.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.equal(result.reusedBriefing, true);
  assert.deepEqual(result.items, first.items);
  assert.match(result.warning!, /last curated stories/);
  assert.equal(h.adapter.calls.length, 1);
  const shared = await h.createService().getStories();
  assert.deepEqual(shared, result);
  assert.equal(shared.nextRefreshAt, new Date(NOW + 2 * STORY_CACHE_TTL_MS + 1).toISOString());
  assert.equal(h.adapter.calls.length, 1);
  h.setNow(NOW + 2 * STORY_CACHE_TTL_MS + 1);
  const failedAgain = await h.createService().getStories();
  assert.equal(failedAgain.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.equal(failedAgain.reusedBriefing, true);
  assert.deepEqual((await h.createService().getStories()), failedAgain);
  h.setNow(NOW + 3 * STORY_CACHE_TTL_MS + 1);
  h.feeds[0].getHeadlines = async () => feed();
  const recovered = await h.createService().getStories();
  assert.equal(recovered.curated, true);
  assert.equal(recovered.stale, false);
  assert.equal(h.adapter.calls.length, 2);
});

test("repeated curation failures preserve the last curated briefing and its age", async t => {
  const h = harness(t);
  const previous = await h.service.getStories();
  const nextDay = NOW + 20 * 60 * 60 * 1000;
  const headline = { ...FIXTURE_HEADLINES[0], id: 'today-headline-new', title: 'A new development today', publishedAt: new Date(nextDay).toISOString() };
  h.setNow(nextDay);
  h.feeds[0].getHeadlines = async () => ({ ...feed([headline]), fetchedAt: new Date(nextDay).toISOString() });
  h.adapter.operation = async () => { throw new Error('Curation unavailable'); };
  const current = await h.service.getStories();
  assert.equal(current.curated, true);
  assert.equal(current.stale, true);
  assert.equal(current.reusedBriefing, true);
  assert.equal(current.fetchedAt, previous.fetchedAt);
  assert.equal(current.briefingUpdatedAt, previous.briefingUpdatedAt);
  assert.equal(current.nextRefreshAt, new Date(nextDay + STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(current.items, previous.items);
  assert.equal(h.adapter.calls.length, 2);
  assert.deepEqual(await h.createService().getStories(), current);
  assert.equal(h.adapter.calls.length, 2);
  h.setNow(nextDay + STORY_REFRESH_COOLDOWN_MS - 1);
  assert.deepEqual(await h.createService().getStories(), current);
  assert.equal(h.adapter.calls.length, 2);
  h.setNow(nextDay + STORY_REFRESH_COOLDOWN_MS);
  const retry = await h.createService().getStories();
  assert.equal(retry.curated, true);
  assert.equal(retry.reusedBriefing, true);
  assert.equal(retry.fetchedAt, previous.fetchedAt);
  assert.equal(retry.briefingUpdatedAt, previous.briefingUpdatedAt);
  assert.equal(retry.nextRefreshAt, new Date(nextDay + 2 * STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(retry.items, previous.items);
  assert.equal(h.adapter.calls.length, 3);
  assert.deepEqual(await h.createService().getStoryById(previous.items[0].id), previous.items[0]);
});

test("a briefing older than 24 hours yields to currently available uncurated headlines", async t => {
  const h = harness(t);
  const previous = await h.service.getStories();
  const expired = NOW + 24 * 60 * 60 * 1000;
  const headline = { ...FIXTURE_HEADLINES[0], id: 'current-headline', title: 'A current development', publishedAt: new Date(expired).toISOString() };
  h.setNow(expired);
  h.feeds[0].getHeadlines = async () => ({ ...feed([headline]), fetchedAt: new Date(expired).toISOString() });
  h.adapter.operation = async () => { throw new Error('Curation unavailable'); };
  const result = await h.createService().getStories();
  assert.equal(result.curated, false);
  assert.equal(result.reusedBriefing, false);
  assert.equal(result.fetchedAt, new Date(expired).toISOString());
  assert.equal(result.briefingUpdatedAt, new Date(expired).toISOString());
  assert.equal(result.nextRefreshAt, new Date(expired + STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(result.items.flatMap(item => item.headlines), [headline]);
  assert.deepEqual(await h.createService().getStoryById(previous.items[0].id), previous.items[0]);
  assert.deepEqual(await h.createService().getStories(), result);
  assert.equal(h.adapter.calls.length, 2);
});

test("recovers the last same-version curated briefing behind a legacy uncurated fallback", async t => {
  const h = harness(t);
  const original = await h.service.getStories();
  const legacyTime = NOW + STORY_CACHE_TTL_MS;
  const owner = randomUUID();
  assert.equal(await h.repository.claim(owner, legacyTime), true);
  const legacy: StoryCatalogResponse = {
    ...original, curated: false, stale: false, reusedBriefing: false,
    fetchedAt: new Date(legacyTime).toISOString(), briefingUpdatedAt: new Date(legacyTime).toISOString(),
    nextRefreshAt: new Date(legacyTime + STORY_REFRESH_COOLDOWN_MS).toISOString(),
    warning: 'Showing uncurated Google News headlines. AI grouping and ranking are temporarily unavailable.',
    items: original.items.slice(0, 1),
  };
  await h.repository.finish(owner, legacyTime, 'voice-stories-v3-complete:gpt-6-luna', legacy);
  const retryAt = legacyTime + STORY_REFRESH_COOLDOWN_MS;
  h.setNow(retryAt);
  h.feeds[0].getHeadlines = async () => ({ ...feed(), fetchedAt: new Date(retryAt).toISOString() });
  h.adapter.operation = async () => { throw new Error('Curation unavailable'); };
  const recovered = await h.createService().getStories();
  assert.equal(recovered.curated, true);
  assert.equal(recovered.reusedBriefing, true);
  assert.equal(recovered.fetchedAt, original.fetchedAt);
  assert.equal(recovered.briefingUpdatedAt, original.briefingUpdatedAt);
  assert.equal(recovered.nextRefreshAt, new Date(retryAt + STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(recovered.items, original.items);
  assert.equal(h.adapter.calls.length, 2);
  assert.deepEqual(await h.createService().getStories(), recovered);
  assert.equal(h.adapter.calls.length, 2);
});

test("a curation cooldown still permits fresh RSS headlines without another model request", async t => {
  const h = harness(t);
  await h.service.getStories();
  const later = NOW + STORY_CACHE_TTL_MS + 1;
  h.setNow(later);
  assert.equal(await h.repository.claim('another-process', later), true);
  const headline = { ...FIXTURE_HEADLINES[0], id: 'cooldown-headline', title: 'A newer headline during cooldown', publishedAt: new Date(later).toISOString() };
  h.feeds[0].getHeadlines = async () => ({ ...feed([headline]), fetchedAt: new Date(later).toISOString() });
  const current = await h.createService().getStories();
  assert.equal(current.curated, false);
  assert.equal(current.stale, false);
  assert.deepEqual(current.items.flatMap(item => item.headlines), [headline]);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual(await h.createService().getStoryById(current.items[0].id), current.items[0]);
});

test("stale RSS fallback retains the feed's actual retrieval time", async t => {
  const h = harness(t, new Adapter(async () => { throw new Error('Curation unavailable'); }));
  h.setNow(NOW + 60 * 60 * 1000);
  h.feeds[0].getHeadlines = async () => ({ ...feed(), stale: true });
  const result = await h.service.getStories();
  assert.equal(result.curated, false);
  assert.equal(result.stale, true);
  assert.equal(result.fetchedAt, new Date(NOW).toISOString());
});

test("fixture mode bypasses feeds, persistence and model adapters and preserves fixture IDs", async () => {
  const service = createStoryCatalogService({ repository: () => { throw new Error("Must not open a database"); }, mode: () => "fixture", feeds: [{ getHeadlines: async () => { throw new Error("Must not fetch"); } }], adapter: new Adapter(async () => { throw new Error("Must not use a paid adapter"); }), now: () => NOW });
  const result = await service.getStories();
  assert.deepEqual(result.items.map(toStoryHeadline), FIXTURE_HEADLINES);
  assert.deepEqual(await service.getStoryById(FIXTURE_HEADLINES[0].id), result.items[0]);
});

test("disabled analysis or unavailable durable guard permits only uncurated fallback", async t => {
  const h = harness(t);
  const service = createStoryCatalogService({ repository: h.repository, feeds: h.feeds, adapter: h.adapter, mode: () => { throw new Error("Disabled"); }, now: () => NOW });
  assert.equal((await service.getStories()).curated, false);
  const failedStore = createStoryCatalogService({ repository: () => { throw new Error("Storage unavailable"); }, feeds: h.feeds, adapter: h.adapter, mode: () => "live", now: () => NOW });
  assert.equal((await failedStore.getStories()).curated, false);
  assert.equal(h.adapter.calls.length, 0);
});

test("catalog history is bounded and rejects attempts to finish another owner's reservation", async t => {
  const h = harness(t);
  const catalog = await h.service.getStories();
  for (let index = 0; index < STORY_HISTORY_LIMIT + 2; index++) {
    const now = NOW + (index + 1) * (STORY_CACHE_TTL_MS + 1);
    const owner = randomUUID();
    assert.equal(await h.repository.claim(owner, now), true);
    await h.repository.finish("wrong-owner", now, "test", { ...catalog, items: [] });
    await h.repository.finish(owner, now, "test", { ...catalog, fetchedAt: new Date(now).toISOString() });
  }
  const client = createClient({ url: h.url });
  t.after(() => client.close());
  const result = await client.execute("SELECT COUNT(*) AS count FROM voice_story_catalogs");
  assert.equal(result.rows[0].count, STORY_HISTORY_LIMIT);
  assert.equal((await h.repository.latest("test"))?.catalog.items.length, 2);
});

test("a ranked story only draws its source links from the trusted feed", async t => {
  const h = harness(t);
  const catalog = await h.service.getStories();
  assert.equal(catalog.curated, true);
  assert.equal(catalog.warning, null);
  assert.match(catalog.items[0].whyItMatters, /could change/);
  assert.equal(catalog.items[0].contextSources.length, 0);
  assert.equal(catalog.items[0].headlines[0].googleNewsUrl, FIXTURE_HEADLINES[0].googleNewsUrl);
  assert.equal(h.adapter.calls.length, 1);
});

test('curation preserves the RSS retrieval time instead of pretending old feeds were updated', async t => {
  const h = harness(t);
  h.setNow(NOW + 60 * 60 * 1000);
  h.feeds[0].getHeadlines = async () => ({ ...feed(), stale: true });
  const catalog = await h.service.getStories();
  assert.equal(catalog.curated, true);
  assert.equal(catalog.stale, true);
  assert.equal(catalog.fetchedAt, new Date(NOW).toISOString());
  assert.equal(catalog.briefingUpdatedAt, new Date(NOW + 60 * 60 * 1000).toISOString());
  assert.equal(catalog.reusedBriefing, false);
  assert.equal(catalog.warning, null);
  assert.deepEqual(await h.createService().getStories(), catalog);
  assert.equal(h.adapter.calls.length, 1);
});

test('legacy catalogs preserve the briefing time and remove only the partial feed warning', async t => {
  const h = harness(t);
  await h.service.getStories();
  const client = createClient({ url: h.url });
  t.after(() => client.close());
  const partial = 'Some Google News feeds could not be refreshed; this selection uses the available reporting.';
  await client.execute({ sql: `UPDATE voice_story_catalogs SET created_at = ?, payload_json = json_set(json_remove(payload_json, '$.briefingUpdatedAt', '$.reusedBriefing'), '$.stale', json('true'), '$.warning', ?)`, args: [NOW + 60_000, partial] });
  const saved = await h.repository.latest('voice-stories-v3-complete:gpt-6-luna');
  assert.equal(saved?.catalog.briefingUpdatedAt, new Date(NOW + 60_000).toISOString());
  assert.equal(saved?.catalog.reusedBriefing, false);
  assert.equal(saved?.catalog.warning, null);
  await client.execute({ sql: `UPDATE voice_story_catalogs SET payload_json = json_set(payload_json, '$.warning', ?)`, args: ['Showing the last curated stories while a fresh selection is unavailable.'] });
  const reused = await h.repository.latest('voice-stories-v3-complete:gpt-6-luna');
  assert.equal(reused?.catalog.briefingUpdatedAt, new Date(NOW).toISOString());
  assert.equal(reused?.catalog.reusedBriefing, true);
});

test('a second visitor gets the completed rankings until the next refresh is allowed', async t => {
  const h = harness(t);
  h.adapter.operation = async () => {
    h.setNow(NOW + 60_000);
    return response();
  };
  const ranked = await h.service.getStories();
  assert.equal(ranked.curated, true);
  assert.equal(ranked.fetchedAt, new Date(NOW).toISOString());
  h.setNow(NOW + STORY_CACHE_TTL_MS + 30_000);
  assert.deepEqual(await h.createService().getStories(), ranked);
  assert.equal(h.adapter.calls.length, 1);
});

test('repeated refresh requests retain the real timestamp and shared paid-call cooldown', async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  h.setNow(NOW + 60_000);
  for (let i = 0; i < 4; i++) assert.deepEqual(await h.createService().getStories(), first);
  assert.equal(h.adapter.calls.length, 1);
});

test('a five-minute edition is shared across visitors and refreshed once on demand', async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  assert.equal(first.nextRefreshAt, new Date(NOW + 5 * 60_000).toISOString());
  h.setNow(NOW + 5 * 60_000 - 1);
  assert.deepEqual(await h.createService().getStories(), first);
  assert.equal(h.adapter.calls.length, 1);

  h.setNow(NOW + 5 * 60_000);
  const gate = deferred<AtlasParsedResponse<unknown>>();
  h.adapter.operation = async () => gate.promise;
  const producer = h.createService().getStories();
  while (h.adapter.calls.length < 2) await new Promise(resolve => setTimeout(resolve, 1));
  const polling = deferred<void>();
  const unblock = deferred<void>();
  const follower = h.createService(h.repository, async () => { polling.resolve(); await unblock.promise; }).getStories();
  await polling.promise;
  assert.equal(h.adapter.calls.length, 2);
  gate.resolve(response());
  const refreshed = await producer;
  unblock.resolve();
  assert.deepEqual(await follower, refreshed);
  assert.equal(refreshed.nextRefreshAt, new Date(NOW + 10 * 60_000).toISOString());
});

test('a previous 30-minute success cooldown shortens without disturbing an active refresh', async t => {
  const h = harness(t);
  await h.service.getStories();
  const client = createClient({ url: h.url });
  t.after(() => client.close());
  await client.execute("UPDATE voice_story_catalogs SET payload_json = json_remove(payload_json, '$.nextRefreshAt')");
  await client.execute({ sql: "UPDATE voice_story_refresh_guard SET next_allowed_at = ? WHERE singleton = 1", args: [NOW + 30 * 60_000] });
  h.setNow(NOW + 6 * 60_000);
  const refreshed = await h.createService().getStories();
  assert.equal(h.adapter.calls.length, 2);
  assert.equal(refreshed.nextRefreshAt, new Date(NOW + 11 * 60_000).toISOString());

  h.setNow(NOW + 11 * 60_000);
  assert.equal(await h.repository.claim('active-refresh', NOW + 11 * 60_000), true);
  await client.execute({ sql: "UPDATE voice_story_refresh_guard SET next_allowed_at = ? WHERE singleton = 1", args: [NOW + 36 * 60_000] });
  await h.repository.shortenLegacyCooldown(NOW + 6 * 60_000, NOW + 11 * 60_000);
  assert.equal((await h.repository.refreshState('voice-stories-v3-complete:gpt-6-luna'))?.owner, 'active-refresh');
  assert.equal((await h.repository.refreshState('voice-stories-v3-complete:gpt-6-luna'))?.nextAllowedAt, NOW + 36 * 60_000);
});

test('fixture preview shares a catalog for five minutes and never calls the model', async () => {
  let clock = NOW;
  const service = createStoryCatalogService({
    repository: () => { throw new Error('Fixture should not use a database'); },
    mode: () => 'fixture',
    now: () => clock,
  });
  const first = await service.getStories();
  clock += 5 * 60_000 - 1;
  assert.deepEqual(await service.getStories(), first);
  clock++;
  const next = await service.getStories();
  assert.equal(next.fetchedAt, new Date(clock).toISOString());
  assert.equal(next.nextRefreshAt, new Date(clock + 5 * 60_000).toISOString());
});
