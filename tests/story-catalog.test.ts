import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test, { type TestContext } from "node:test";
import { createClient } from "@libsql/client";
import { createStoryCatalogService, stableStoryId, StoryCatalogRepository, STORY_CACHE_TTL_MS, STORY_REFRESH_COOLDOWN_MS, STORY_HISTORY_LIMIT } from "../lib/story-catalog";
import { FIXTURE_HEADLINES, toStoryHeadline, type StoryCatalogResponse } from "../lib/story-contracts";
import type { FairGazetteCandidate } from "../lib/atlas/server/fairgazette";
import type { AtlasParsedResponse, AtlasRequestOptions, AtlasResponsesAdapter, AtlasResponsesRequest } from "../lib/atlas/server/openai-client";

const NOW = Date.parse("2026-09-05T10:00:00.000Z");
const candidates: FairGazetteCandidate[] = FIXTURE_HEADLINES.map((h, index) => ({
  id: h.id, summary: `A reported event number ${index + 1}.`, publishedAt: new Date(NOW).toISOString(),
  url: `https://fairgazette.com/s/story-${index + 1}`, publisherTitles: [`Publisher headline ${index + 1}`],
  reports: [{ ...h, title: "Reporting from Fixture News", publisher: "Fixture News", publisherUrl: "https://example.com", googleNewsUrl: `https://example.com/report-${index + 1}` }],
}));
function response(): AtlasParsedResponse<unknown> {
  return { status: "completed", output: [], output_parsed: { stories: [
    { title: "Transit policy debate", summary: "A city is considering a transit plan.", whyItMatters: "It could change travel.", scope: "us", memberIds: ["item-001"] },
    { title: "New energy research", summary: "Researchers announced a pilot.", whyItMatters: "It could inform future research.", scope: "both", memberIds: ["item-002"] },
  ] } };
}
class Adapter implements AtlasResponsesAdapter {
  calls: Array<{ request: AtlasResponsesRequest; options: AtlasRequestOptions }> = [];
  constructor(public operation: () => Promise<AtlasParsedResponse<unknown>> = async () => response()) {}
  async parse<T>(request: AtlasResponsesRequest, options: AtlasRequestOptions): Promise<AtlasParsedResponse<T>> {
    this.calls.push({ request, options });
    return await this.operation() as AtlasParsedResponse<T>;
  }
}
function deferred<T>() { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { resolve, promise }; }
function feedData(items = candidates) { return { items, fetchedAt: new Date(NOW).toISOString(), stale: false }; }
function harness(t: TestContext, supplied = new Adapter()) {
  const directory = mkdtempSync(path.join(tmpdir(), "voice-catalog-"));
  const url = `file:${path.join(directory, "isolated.db")}`;
  const repository = new StoryCatalogRepository(createClient({ url }));
  const adapter = supplied;
  let clock = NOW;
  const feed = { getHeadlines: async () => ({ items: candidates, fetchedAt: new Date(NOW).toISOString(), stale: false }) };
  const create = (store = repository, wait: (milliseconds: number) => Promise<void> = async milliseconds => { clock += milliseconds; }) => createStoryCatalogService({ repository: store, adapter, feed, mode: () => "live", now: () => clock, wait });
  t.after(() => { repository.close(); rmSync(directory, { recursive: true, force: true }); });
  return { repository, adapter, feed, create, service: create(), url, setNow: (value: number) => { clock = value; } };
}

test("curation preserves trusted links and credits while keeping publisher text out of model input", async t => {
  const h = harness(t);
  const result = await h.create().getStories();
  assert.equal(result.curated, true);
  assert.equal(result.items.length, 2);
  assert.equal(result.items[0].id, stableStoryId([candidates[0].id]));
  assert.deepEqual(result.items[0].headlines, candidates[0].reports);
  assert.deepEqual(result.items[0].contextSources, [{ title: "FairGazette", url: candidates[0].url }]);
  assert.equal(toStoryHeadline(result.items[0]).googleNewsUrl, candidates[0].reports[0].googleNewsUrl);
  const call = h.adapter.calls[0];
  const input = JSON.parse(call.request.input[1].content);
  assert.equal(input.candidates.length, candidates.length);
  assert.equal(input.candidates[0].id, "item-001");
  assert.equal(input.candidates[0].summary, candidates[0].summary);
  assert.equal(input.candidates[0].title, undefined);
  assert.doesNotMatch(JSON.stringify(input), /Publisher headline|example.com\/report/);
  assert.equal(call.request.store, false);
  assert.equal(call.request.tools, undefined);
  assert.equal(call.options.maxRetries, 0);
});

test("fresh editions and story lookup survive a service restart", async t => {
  const h = harness(t);
  const first = await h.create().getStories();
  const replacement = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => replacement.close());
  h.setNow(NOW + STORY_CACHE_TTL_MS - 1);
  assert.deepEqual(await h.create(replacement).getStories(), first);
  assert.deepEqual(await h.create(replacement).getStoryById(first.items[0].id), first.items[0]);
  assert.equal(h.adapter.calls.length, 1);
});

test("invalid or interrupted curation never exposes source titles or retries within cooldown", async t => {
  for (const kind of ["empty", "unknown", "incomplete", "search", "refusal", "failure"]) {
    const h = harness(t);
    h.adapter.operation = async () => {
      const r = response();
      if (kind === "empty") r.output_parsed = { stories: [] };
      if (kind === "unknown") r.output_parsed = { stories: [{ title: "Unknown", summary: "Event", whyItMatters: "", scope: "us", memberIds: ["item-999"] }] };
      if (kind === "incomplete") r.status = "incomplete";
      if (kind === "search") r.output = [{ type: "web_search_call", status: "completed" }];
      if (kind === "refusal") r.output = [{ type: "message", content: [{ type: "refusal", refusal: "private refusal" }] }];
      if (kind === "failure") throw new Error("private provider error");
      return r;
    };
    const result = await h.create().getStories();
    assert.equal(result.curated, false, kind);
    assert.deepEqual(result.items, [], kind);
    assert.doesNotMatch(JSON.stringify(result), /Publisher headline|private provider|private refusal/);
    await h.create().getStories();
    assert.equal(h.adapter.calls.length, 1, kind);
  }
});

test("failed refresh preserves the previous curated edition and its timestamp", async t => {
  const h = harness(t);
  const first = await h.create().getStories();
  h.setNow(NOW + STORY_CACHE_TTL_MS + 1);
  h.feed.getHeadlines = async () => { throw new Error("feed outage"); };
  const fallback = await h.create().getStories();
  assert.equal(fallback.stale, true);
  assert.equal(fallback.reusedBriefing, true);
  assert.equal(fallback.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.deepEqual(fallback.items, first.items);
  assert.equal(h.adapter.calls.length, 1);
});

test("no durable guard means no model request and no raw source fallback", async t => {
  const h = harness(t);
  const service = createStoryCatalogService({ repository: () => { throw new Error("storage unavailable"); }, feed: h.feed, adapter: h.adapter, mode: () => "live", now: () => NOW });
  const result = await service.getStories();
  assert.deepEqual(result.items, []);
  assert.equal(h.adapter.calls.length, 0);
});

test("unknown story IDs do not fetch the feed or call the model", async t => {
  const h = harness(t);
  let calls = 0;
  h.feed.getHeadlines = async () => { calls++; throw new Error("unexpected fetch"); };
  assert.equal(await h.create().getStoryById("unknown-story"), null);
  assert.equal(calls, 0);
  assert.equal(h.adapter.calls.length, 0);
});

test("an expired refresh is shared between concurrent callers", async t => {
  const h = harness(t);
  let resolve!: (value: AtlasParsedResponse<unknown>) => void;
  h.adapter.operation = () => new Promise(done => { resolve = done; });
  const service = h.create();
  const first = service.getStories();
  const second = service.getStories();
  while (!h.adapter.calls.length) await new Promise(done => setTimeout(done, 1));
  resolve(response());
  assert.deepEqual(await first, await second);
  assert.equal(h.adapter.calls.length, 1);
});

test("fixture mode avoids the feed and provider", async () => {
  const service = createStoryCatalogService({ repository: () => { throw new Error("unexpected store"); }, mode: () => "fixture", feed: { getHeadlines: async () => { throw new Error("unexpected fetch"); } }, now: () => NOW });
  assert.deepEqual((await service.getStories()).items.map(toStoryHeadline), FIXTURE_HEADLINES);
});

test("member order changes do not change the story identity", () => {
  assert.equal(stableStoryId(["headline-b", "headline-a"]), stableStoryId(["headline-a", "headline-b"]));
  assert.notEqual(stableStoryId(["headline-a"]), stableStoryId(["headline-b"]));
});


test("ranking failures log safe diagnostic codes without exposing provider messages", async t => {
  const log = t.mock.method(console, "error", () => {});
  const cases = [
    { reason: "rate_limit_exceeded", error: Object.assign(new Error("sensitive detail"), { status: 429, code: "rate_limit_exceeded" }) },
    { reason: "timeout", error: Object.assign(new Error("sensitive detail"), { name: "TimeoutError" }) },
    { reason: "invalid_json", error: new SyntaxError("sensitive detail") },
  ];
  for (const { reason, error } of cases) {
    const h = harness(t); h.adapter.operation = async () => { throw error; };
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
  assert.deepEqual(catalog.items.map(story => story.headlines), [candidates[0].reports, candidates[1].reports]);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual(await h.create().getStories(), catalog);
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
  assert.equal(await otherStore.latest('voice-stories-v5-report-dates:gpt-6-luna'), null);
  gate.resolve(response());
  const final = await first;
  assert.equal(final.complete, true);
  assert.equal(final.items.length, 2);
  assert.deepEqual(updates, [final]);
  assert.deepEqual(joined, [final]);
  assert.deepEqual(await second, final);
  assert.equal(h.adapter.calls.length, 1);
  assert.deepEqual((await otherStore.latest('voice-stories-v5-report-dates:gpt-6-luna'))?.catalog, final);
  for (const item of final.items) assert.deepEqual(await h.create(otherStore).getStoryById(item.id), item);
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


test("another worker joins the complete durable refresh without paid or feed work", async t => {
  const gate = deferred<AtlasParsedResponse<unknown>>();
  const polling = deferred<void>();
  const poll = deferred<void>();
  const h = harness(t, new Adapter(async () => gate.promise));
  let feedCalls = 0;
  h.feed.getHeadlines = async () => { feedCalls++; return feedData(); };
  const producerUpdates: StoryCatalogResponse[] = [];
  const producer = h.service.getStories(undefined, catalog => { producerUpdates.push(catalog); });
  while (!h.adapter.calls.length) await new Promise(resolve => setTimeout(resolve, 1));
  const otherStore = new StoryCatalogRepository(createClient({ url: h.url }));
  t.after(() => otherStore.close());
  const followerUpdates: StoryCatalogResponse[] = [];
  const follower = h.create(otherStore, async milliseconds => {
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
  assert.equal(feedCalls, 1, 'the follower reuses the shared refresh instead of refetching the feed');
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
  const followerService = h.create(otherStore, async () => { polling.resolve(); await poll.promise; });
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


test("one available event still needs only one complete curation request", async t => {
  const h = harness(t, new Adapter(async () => {
    const value = response();
    const payload = value.output_parsed as { stories: unknown[] };
    payload.stories = payload.stories.slice(0, 1);
    value.output = [];
    return value;
  }));
  h.feed.getHeadlines = async () => feedData([candidates[0]]);
  const catalog = await h.service.getStories();
  assert.equal(catalog.complete, true);
  assert.equal(catalog.items.length, 1);
  assert.equal(h.adapter.calls.length, 1);
});


test("failed curation keeps a durable cooldown across restarts and model changes", async t => {
  const h = harness(t, new Adapter(async () => { throw new Error("Simulated model outage"); }));
  await h.service.getStories();
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS - 1);
  await createStoryCatalogService({ repository: h.repository, feed: h.feed, adapter: h.adapter, model: "different-model", mode: () => "live", now: () => NOW + STORY_REFRESH_COOLDOWN_MS - 1 }).getStories();
  assert.equal(h.adapter.calls.length, 1);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS + 1);
  await h.create().getStories();
  assert.equal(h.adapter.calls.length, 2);
});


test("a cooldown after an interrupted refresh identifies the prior briefing as saved", async t => {
  const h = harness(t);
  const original = await h.service.getStories();
  const afterExpiry = NOW + STORY_CACHE_TTL_MS + 1;
  h.setNow(afterExpiry);
  assert.equal(await h.repository.claim('interrupted', afterExpiry), true);
  await h.repository.finish('interrupted', afterExpiry, 'voice-stories-v5-report-dates:gpt-6-luna');
  const saved = await h.create().getStories();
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
  h.feed.getHeadlines = async () => { throw new Error("Temporary feed outage"); };
  const result = await h.service.getStories();
  assert.equal(result.curated, true);
  assert.equal(result.stale, true);
  assert.equal(result.fetchedAt, first.fetchedAt);
  assert.equal(result.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.equal(result.reusedBriefing, true);
  assert.deepEqual(result.items, first.items);
  assert.match(result.warning!, /last curated stories/);
  assert.equal(h.adapter.calls.length, 1);
  const shared = await h.create().getStories();
  assert.deepEqual(shared, result);
  assert.equal(shared.nextRefreshAt, new Date(NOW + 2 * STORY_CACHE_TTL_MS + 1).toISOString());
  assert.equal(h.adapter.calls.length, 1);
  h.setNow(NOW + 2 * STORY_CACHE_TTL_MS + 1);
  const failedAgain = await h.create().getStories();
  assert.equal(failedAgain.briefingUpdatedAt, first.briefingUpdatedAt);
  assert.equal(failedAgain.reusedBriefing, true);
  assert.deepEqual((await h.create().getStories()), failedAgain);
  h.setNow(NOW + 3 * STORY_CACHE_TTL_MS + 1);
  h.feed.getHeadlines = async () => feedData();
  const recovered = await h.create().getStories();
  assert.equal(recovered.curated, true);
  assert.equal(recovered.stale, false);
  assert.equal(h.adapter.calls.length, 2);
});


test("repeated same-day curation failures preserve the last curated briefing and its age", async t => {
  const h = harness(t);
  const previous = await h.service.getStories();
  const later = NOW + 12 * 60 * 60 * 1000;
  const headline = { ...candidates[0], id: 'today-headline-new', summary: 'A new development today', publishedAt: new Date(later).toISOString() };
  h.setNow(later);
  h.feed.getHeadlines = async () => ({ ...feedData([headline]), fetchedAt: new Date(later).toISOString() });
  h.adapter.operation = async () => { throw new Error('Curation unavailable'); };
  const current = await h.service.getStories();
  assert.equal(current.curated, true);
  assert.equal(current.stale, true);
  assert.equal(current.reusedBriefing, true);
  assert.equal(current.fetchedAt, previous.fetchedAt);
  assert.equal(current.briefingUpdatedAt, previous.briefingUpdatedAt);
  assert.equal(current.nextRefreshAt, new Date(later + STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(current.items, previous.items);
  assert.equal(h.adapter.calls.length, 2);
  assert.deepEqual(await h.create().getStories(), current);
  assert.equal(h.adapter.calls.length, 2);
  h.setNow(later + STORY_REFRESH_COOLDOWN_MS - 1);
  assert.deepEqual(await h.create().getStories(), current);
  assert.equal(h.adapter.calls.length, 2);
  h.setNow(later + STORY_REFRESH_COOLDOWN_MS);
  const retry = await h.create().getStories();
  assert.equal(retry.curated, true);
  assert.equal(retry.reusedBriefing, true);
  assert.equal(retry.fetchedAt, previous.fetchedAt);
  assert.equal(retry.briefingUpdatedAt, previous.briefingUpdatedAt);
  assert.equal(retry.nextRefreshAt, new Date(later + 2 * STORY_REFRESH_COOLDOWN_MS).toISOString());
  assert.deepEqual(retry.items, previous.items);
  assert.equal(h.adapter.calls.length, 3);
  assert.deepEqual(await h.create().getStoryById(previous.items[0].id), previous.items[0]);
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


test('curation preserves the original feed retrieval time instead of pretending old feeds were updated', async t => {
  const h = harness(t);
  h.setNow(NOW + 60 * 60 * 1000);
  h.feed.getHeadlines = async () => ({ ...feedData(), stale: true });
  const catalog = await h.service.getStories();
  assert.equal(catalog.curated, true);
  assert.equal(catalog.stale, true);
  assert.equal(catalog.fetchedAt, new Date(NOW).toISOString());
  assert.equal(catalog.briefingUpdatedAt, new Date(NOW + 60 * 60 * 1000).toISOString());
  assert.equal(catalog.reusedBriefing, false);
  assert.equal(catalog.warning, null);
  assert.deepEqual(await h.create().getStories(), catalog);
  assert.equal(h.adapter.calls.length, 1);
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
  assert.deepEqual(await h.create().getStories(), ranked);
  assert.equal(h.adapter.calls.length, 1);
});


test('repeated refresh requests retain the real timestamp and shared paid-call cooldown', async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  h.setNow(NOW + 60_000);
  for (let i = 0; i < 4; i++) assert.deepEqual(await h.create().getStories(), first);
  assert.equal(h.adapter.calls.length, 1);
});


test('a five-minute edition is shared across visitors and refreshed once on demand', async t => {
  const h = harness(t);
  const first = await h.service.getStories();
  assert.equal(first.nextRefreshAt, new Date(NOW + 5 * 60_000).toISOString());
  h.setNow(NOW + 5 * 60_000 - 1);
  assert.deepEqual(await h.create().getStories(), first);
  assert.equal(h.adapter.calls.length, 1);

  h.setNow(NOW + 5 * 60_000);
  const gate = deferred<AtlasParsedResponse<unknown>>();
  h.adapter.operation = async () => gate.promise;
  const producer = h.create().getStories();
  while (h.adapter.calls.length < 2) await new Promise(resolve => setTimeout(resolve, 1));
  const polling = deferred<void>();
  const unblock = deferred<void>();
  const follower = h.create(h.repository, async () => { polling.resolve(); await unblock.promise; }).getStories();
  await polling.promise;
  assert.equal(h.adapter.calls.length, 2);
  gate.resolve(response());
  const refreshed = await producer;
  unblock.resolve();
  assert.deepEqual(await follower, refreshed);
  assert.equal(refreshed.nextRefreshAt, new Date(NOW + 10 * 60_000).toISOString());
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

test("a group retains every publisher link and FairGazette credit", async t => {
  const h = harness(t);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: [
    { title: "Reported developments", summary: "Two stories were reported.", whyItMatters: "They could affect people.", scope: "both", memberIds: ["item-001", "item-002"] },
  ] } });
  const result = await h.service.getStories();
  assert.deepEqual(result.items[0].headlines, [...candidates[0].reports, ...candidates[1].reports]);
  assert.deepEqual(result.items[0].contextSources, candidates.slice(0, 2).map(item => ({ title: "FairGazette", url: item.url })));
  assert.equal(result.items[0].id, stableStoryId(candidates.slice(0, 2).map(item => item.id)));
});

test("old Google editions are not served after the provider migration", async t => {
  const h = harness(t);
  const old = await createStoryCatalogService({ repository: h.repository, mode: () => "fixture", now: () => NOW }).getStories();
  const oldTime = NOW;
  assert.equal(await h.repository.claim("old-catalog", oldTime), true);
  await h.repository.finish("old-catalog", oldTime, "voice-stories-v3-complete:gpt-6-luna", old);
  h.setNow(oldTime + STORY_REFRESH_COOLDOWN_MS);
  h.feed.getHeadlines = async () => { throw new Error("FairGazette unavailable"); };
  const result = await h.create().getStories();
  assert.equal(result.curated, false);
  assert.deepEqual(result.items, []);
});

test("an existing FairGazette card stays selectable without serving its old edition on refresh", async t => {
  const h = harness(t);
  const prior = await createStoryCatalogService({ repository: h.repository, mode: () => "fixture", now: () => NOW }).getStories();
  assert.equal(await h.repository.claim("old-lookup", NOW), true);
  await h.repository.finish("old-lookup", NOW, "voice-stories-v4-fairgazette:gpt-6-luna", prior);
  assert.deepEqual(await h.service.getStoryById(prior.items[0].id), prior.items[0]);
  h.setNow(NOW + STORY_REFRESH_COOLDOWN_MS);
  h.feed.getHeadlines = async () => { throw new Error("no current feed"); };
  assert.deepEqual((await h.service.getStories()).items, []);
  assert.equal(h.adapter.calls.length, 0);
});

test("historical Google story IDs are not selectable", async t => {
  const h = harness(t);
  const old = await createStoryCatalogService({ repository: h.repository, mode: () => "fixture", now: () => NOW }).getStories();
  assert.equal(await h.repository.claim("old-lookup", NOW), true);
  await h.repository.finish("old-lookup", NOW, "voice-stories-v3-complete:gpt-6-luna", old);
  assert.equal(await h.create().getStoryById(old.items[0].id), null);
  assert.equal(h.adapter.calls.length, 0);
});

test("a group cannot combine more than four FairGazette stories", async t => {
  const h = harness(t);
  const more = Array.from({ length: 5 }, (_, i) => ({ ...candidates[0], id: `candidate-${i}`, url: `https://fairgazette.com/s/example-${i}` }));
  h.feed.getHeadlines = async () => feedData(more);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: [
    { title: "Original title", summary: "Original summary.", whyItMatters: "This could matter.", scope: "both", memberIds: more.map((_, i) => `item-00${i + 1}`) },
  ] } });
  const result = await h.service.getStories();
  assert.deepEqual(result.items, []);
  assert.equal(h.adapter.calls.length, 1);
});

test("copied publisher titles and source summaries cannot become model output", async t => {
  for (const field of ["title", "summary", "whyItMatters"] as const) {
    for (const original of [candidates[0].publisherTitles[0], candidates[0].summary]) {
      const h = harness(t);
      h.adapter.operation = async () => {
        const r = response();
        const data = r.output_parsed as { stories: Array<Record<string, unknown>> };
        data.stories = [data.stories[0]];
        data.stories[0][field] = original;
        return r;
      };
      const result = await h.service.getStories();
      assert.deepEqual(result.items, [], field);
      assert.equal(h.adapter.calls.length, 1);
    }
  }
});

test("merged coverage uses the latest report even when the model lists the older group first", async t => {
  const h = harness(t);
  h.feed.getHeadlines = async () => feedData([{ ...candidates[0], publishedAt: new Date(NOW - 60_000).toISOString() }, candidates[1]]);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: [
    { title: "Transit updates", summary: "Transit routes will change.", whyItMatters: "This could affect timing.", scope: "us", memberIds: ["item-001", "item-002"] },
  ] } });
  const catalog = await h.service.getStories();
  assert.equal(catalog.items[0].publishedAt, candidates[1].publishedAt);
});

function feedAt(at: number) {
  const publishedAt = new Date(at).toISOString();
  const items = candidates.map(item => ({
    ...item, publishedAt, reports: item.reports.map(report => ({ ...report, publishedAt })),
  }));
  return { ...feedData(items), fetchedAt: publishedAt };
}

test("on a 25-hour day a 24-hour-old report drops out of cache, stream and outage fallback", async t => {
  const h = harness(t);
  const at = Date.parse("2026-11-02T03:59:00Z"); // 10:59 pm on Nov 1 in New York
  h.setNow(at);
  const batch = feedAt(at);
  const reports = batch.items[0].reports;
  reports.push({ ...reports[0], publishedAt: "2026-11-01T04:00:00.000Z", googleNewsUrl: "https://example.org/older" });
  h.feed.getHeadlines = async () => batch;
  const first = await h.service.getStories();
  assert.equal(first.items.length, 2);
  h.setNow(at + 60_000);
  const streamed: StoryCatalogResponse[] = [];
  const cached = await h.service.getStories(undefined, c => streamed.push(c));
  assert.deepEqual(cached.items, [first.items[1]]);
  assert.deepEqual(streamed, [cached]);
  h.setNow(at + STORY_CACHE_TTL_MS + 1);
  h.feed.getHeadlines = async () => { throw new Error("feed outage"); };
  const fallback = await h.create().getStories();
  assert.deepEqual(fallback.items, cached.items);
  assert.equal(fallback.stale, true);
  assert.equal(h.adapter.calls.length, 1);
});

function edition(dates: number[], start = 0) {
  const items = dates.map((at, i) => {
    const publishedAt = new Date(at).toISOString();
    const id = "event-" + (start + i);
    return {
      ...candidates[0], id, publishedAt, url: "https://fairgazette.com/s/" + id,
      reports: [{ ...candidates[0].reports[0], publishedAt, googleNewsUrl: "https://example.org/" + id }],
    };
  });
  const stories = items.map((item, i) => ({
    title: "Development " + item.id, summary: "A new event.", whyItMatters: "It could matter.", scope: "us",
    memberIds: ["item-" + String(i + 1).padStart(3, "0")],
  }));
  return { items, stories };
}

const lastNight = Date.parse("2026-09-05T03:59:59.999Z");
test("supplements only the gap to 15, keeping all of today's ranked stories up to 20", async t => {
  for (const count of [0, 1, 12, 14, 15, 16, 19, 20]) {
    const h = harness(t);
    const { items, stories } = edition([...Array(count).fill(NOW), ...Array(20 - count).fill(lastNight)]);
    h.feed.getHeadlines = async () => feedData(items);
    // The server must enforce the split even if a model returns older stories first.
    const ranking = [...stories.slice(count), ...stories.slice(0, count)];
    h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: ranking } });
    const result = await h.service.getStories();
    assert.deepEqual(result.items.map(i => i.title), stories.slice(0, Math.max(15, count)).map(s => s.title));
    assert.equal(result.items.filter(i => Date.parse(i.publishedAt!) === lastNight).length, Math.max(0, 15 - count));
    const input = JSON.parse(h.adapter.calls[0].request.input[1].content);
    assert.equal(input.candidates.filter((c: { today: boolean }) => c.today).length, count);
    assert.deepEqual(await h.create().getStories(), result);
    assert.equal(h.adapter.calls.length, 1);
  }
});

test("counts after grouping, duplicate removal and validation, including mixed-day groups", async t => {
  const h = harness(t);
  const { items, stories } = edition([...Array(16).fill(NOW), ...Array(5).fill(lastNight)]);
  items[0].reports.push({ ...items[0].reports[0], publishedAt: new Date(lastNight).toISOString(), googleNewsUrl: "https://example.org/night" });
  stories[1].memberIds.push(...stories[2].memberIds);
  stories.splice(2, 1);
  stories[2].title = stories[3].title;
  stories[4].title = "";
  h.feed.getHeadlines = async () => feedData(items);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories } });
  const result = await h.service.getStories();
  assert.equal(result.items.length, 15);
  assert.equal(new Set(result.items.map(i => i.title)).size, 15);
  assert.equal(result.items.filter(i => i.headlines.every(r => Date.parse(r.publishedAt!) === NOW)).length, 12);
  assert.deepEqual(result.items.slice(-3).map(i => i.title), [stories[0].title, stories[15].title, stories[16].title]);
  assert.equal(h.adapter.calls.length, 1);
});

test("a thin ranking can reuse distinct previously curated coverage, never an expired or repeated report", async t => {
  const h = harness(t);
  const prior = edition([NOW - 86400000 + 1000, ...Array(18).fill(lastNight)]);
  h.feed.getHeadlines = async () => feedData(prior.items);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: prior.stories } });
  const first = await h.service.getStories();
  assert.equal(first.items.length, 15);
  const at = NOW + STORY_CACHE_TTL_MS;
  h.setNow(at);
  const fresh = edition(Array(10).fill(at), 50);
  fresh.items[0].url = prior.items[1].url;
  fresh.items[1].reports[0].googleNewsUrl = prior.items[2].reports[0].googleNewsUrl;
  h.feed.getHeadlines = async () => feedData(fresh.items);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories: fresh.stories } });
  const result = await h.create().getStories();
  assert.deepEqual(result.items.map(i => i.title), [...fresh.stories, ...prior.stories.slice(3, 8)].map(s => s.title));
  assert.equal(await h.service.getStoryById(first.items[0].id), null);
  assert.equal(h.adapter.calls.length, 2);
});

test("midnight allows only 15 earlier stories in cache, stream and outage responses, then drops expired cards", async t => {
  const h = harness(t);
  const midnight = Date.parse("2026-12-21T05:00:00Z");
  const at = midnight - 1;
  h.setNow(at);
  const { items, stories } = edition(Array(20).fill(at));
  h.feed.getHeadlines = async () => ({ ...feedData(items), fetchedAt: new Date(at).toISOString() });
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories } });
  const first = await h.service.getStories();
  assert.equal(first.items.length, 20);
  h.setNow(midnight);
  const streamed: StoryCatalogResponse[] = [];
  const cached = await h.create().getStories(undefined, c => streamed.push(c));
  assert.deepEqual(cached.items, first.items.slice(0, 15));
  assert.deepEqual(streamed, [cached]);
  assert.equal(cached.nextRefreshAt, first.nextRefreshAt);
  assert.deepEqual(await h.create().getStoryById(first.items[0].id), first.items[0]);
  h.setNow(midnight + STORY_CACHE_TTL_MS);
  h.feed.getHeadlines = async () => { throw new Error("feed outage"); };
  assert.deepEqual((await h.create().getStories()).items, cached.items);
  h.setNow(at + 86400000);
  assert.deepEqual((await h.create().getStories()).items, []);
  assert.equal(await h.create().getStoryById(first.items[0].id), null);
  assert.equal(h.adapter.calls.length, 1);
});

test("ranking across midnight keeps available prior reports without fabricating missing stories", async t => {
  const h = harness(t);
  const midnight = Date.parse("2026-07-21T04:00:00Z");
  h.setNow(midnight - 1);
  h.feed.getHeadlines = async () => feedAt(midnight - 1);
  h.adapter.operation = async () => { h.setNow(midnight); return response(); };
  const streamed: StoryCatalogResponse[] = [];
  const result = await h.service.getStories(undefined, c => streamed.push(c));
  assert.equal(result.items.length, 2);
  assert.deepEqual(streamed, [result]);
  assert.deepEqual(await h.create().getStories(), result);
  assert.equal(h.adapter.calls.length, 1);
});

test("a ranked alternate replaces an expired report during cooldown without another ranking", async t => {
  const h = harness(t);
  const { items, stories } = edition([...Array(14).fill(NOW), NOW - 86_400_000 + 1000, lastNight]);
  h.feed.getHeadlines = async () => feedData(items);
  h.adapter.operation = async () => ({ status: "completed", output: [], output_parsed: { stories } });
  const initial = await h.service.getStories();
  assert.equal(initial.items.length, 15);
  assert.equal(initial.items[14].title, stories[14].title);
  h.setNow(NOW + 1000);
  const streamed: StoryCatalogResponse[] = [];
  const cached = await h.create().getStories(undefined, c => streamed.push(c));
  assert.equal(cached.items.length, 15);
  assert.equal(cached.items[14].title, stories[15].title);
  assert.deepEqual(streamed, [cached]);
  assert.deepEqual(await h.create().getStoryById(cached.items[14].id), cached.items[14]);
  assert.equal(await h.create().getStoryById(initial.items[14].id), null);
  assert.equal(h.adapter.calls.length, 1);
});
