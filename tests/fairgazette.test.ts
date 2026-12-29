import test from "node:test";
import assert from "node:assert/strict";
import { createFairGazetteFeed, todayReport } from "../lib/atlas/server/fairgazette";

const now = Date.parse("2026-12-18T19:15:00Z");
const story = {
  id: "story-1", fairgazette_url: "https://fairgazette.com/s/example",
  summary: "The city council approved new transit funding.", last_updated_at: "2026-12-18T19:00:00Z",
  articles: [
    { source_name: "Outlet A", canonical_url: "https://example.com/a", language: "en", title: "City council expands transit service", published_at: "2026-12-18T18:30:00Z" },
    { source_name: "Outlet B", canonical_url: "https://example.org/b", language: "en", title: "Funding approved for downtown buses", published_at: "2026-12-18T17:30:00Z" },
  ],
};
const mock = (stories: unknown[]) => (async () => new Response(JSON.stringify({ stories }))) as typeof fetch;

test("the briefing starts at New York midnight regardless of server or publisher time zone", () => {
  const at = Date.parse("2026-12-21T19:00:00Z");
  assert.equal(todayReport("2026-12-21T04:59:59.999Z", at), false);
  assert.equal(todayReport("2026-12-21T00:00:00-05:00", at), true);
  assert.equal(todayReport("2026-12-20T21:00:00-08:00", at), true);
  assert.equal(todayReport("2026-12-21T19:00:00.001Z", at), false);
  assert.equal(todayReport("2026-12-21T23:59:59-05:00", Date.parse("2026-12-22T05:00:00Z")), false);
  const summer = Date.parse("2026-07-21T13:00:00Z");
  assert.equal(todayReport("2026-07-21T03:59:59Z", summer), false);
  assert.equal(todayReport("2026-07-21T04:00:00Z", summer), true);
  assert.equal(todayReport("2026-03-08T04:59:59Z", Date.parse("2026-03-08T18:00:00Z")), false);
  assert.equal(todayReport("2026-11-01T04:00:00Z", Date.parse("2026-11-02T04:00:00Z")), false);
});

test("a group with a report from last night ranks behind entirely current groups", async () => {
  const mixed = { ...story, articles: [story.articles[0], { ...story.articles[1], published_at: "2026-12-18T04:59:59Z" }] };
  const valid = { ...story, id: "today", articles: [story.articles[0], { ...story.articles[1], published_at: "2026-12-18T05:00:00Z" }] };
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: mock([mixed, valid]) });
  const batch = await feed.getHeadlines();
  assert.equal(batch.items.length, 2);
  assert.equal(batch.items[0].reports[1].publishedAt, "2026-12-18T05:00:00.000Z");
  assert.equal(batch.items[1].reports[1].publishedAt, "2026-12-18T04:59:59.000Z");
});

test("earlier reports cannot crowd current coverage out of the 90 candidates", async () => {
  const older = Array.from({ length: 99 }, (_, i) => ({
    ...story, id: "old-" + i, last_updated_at: "2026-12-18T04:59:00Z",
    articles: story.articles.map(a => ({ ...a, published_at: "2026-12-18T04:30:00Z" })),
  }));
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: mock([...older, story]) });
  const { items } = await feed.getHeadlines();
  assert.equal(items.length, 90);
  assert.equal(items[0].publishedAt, "2026-12-18T18:30:00.000Z");
  assert.equal(items[1].publishedAt, "2026-12-18T04:30:00.000Z");
});

test("returns stable groups with all publisher links and no publisher headlines in reports", async () => {
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: mock([story, story]) });
  const first = await feed.getHeadlines();
  const second = await feed.getHeadlines();
  assert.equal(first.items.length, 1);
  assert.deepEqual(first.items, second.items);
  assert.deepEqual(first.items[0].reports.map(report => report.googleNewsUrl), ["https://example.com/a", "https://example.org/b"]);
  assert.equal(first.items[0].publishedAt, "2026-12-18T18:30:00.000Z");
  assert.equal(first.items[0].reports[0].title, "Reporting from Outlet A");
});

test("rejects groups with unsafe links, old dates or no English reporting", async () => {
  for (const invalid of [
    { ...story, fairgazette_url: "https://evil.example/s/example" },
    { ...story, last_updated_at: "2025-01-01T00:00:00Z" },
    { ...story, articles: [{ ...story.articles[0], canonical_url: "http://example.com/a" }] },
    { ...story, articles: [{ ...story.articles[0], language: "fr" }] },
    { ...story, summary: "City council expands transit service" },
    { ...story, summary: "LONDON (AP) — an article lead" },
    { ...story, summary: "<p>Publisher excerpt</p>" },
    ...["127.0.0.1", "news.google.com", "localhost", "[::1]"].map(host => ({
      ...story, articles: [...story.articles, { ...story.articles[0], canonical_url: `https://${host}/a` }],
    })),
  ]) {
    await assert.rejects(createFairGazetteFeed({ now: () => now, fetchImpl: mock([invalid]) }).getHeadlines());
  }
});

test("rejects oversized and unsuccessful responses", async () => {
  for (const response of [
    () => new Response("error", { status: 503 }),
    () => new Response("x", { headers: { "content-length": "9000000" } }),
    () => new Response(new Uint8Array(4 * 1024 * 1024 + 1)),
  ]) {
    await assert.rejects(createFairGazetteFeed({ now: () => now, fetchImpl: (async () => response()) as typeof fetch }).getHeadlines());
  }
});

test("sets a deadline, disables redirects and propagates a timeout without retrying", async () => {
  let calls = 0;
  const feed = createFairGazetteFeed({ fetchImpl: async (_url, init) => {
    calls++;
    assert.ok(init?.signal instanceof AbortSignal);
    assert.equal(init.redirect, "error");
    throw new DOMException("Timed out", "TimeoutError");
  } });
  await assert.rejects(feed.getHeadlines(), { name: "TimeoutError" });
  assert.equal(calls, 3);
});

test("a recent cluster update cannot redate old, invalid, undated or future articles", async () => {
  for (const date of [null, "invalid", "2025-12-18T18:00:00Z", "2026-12-17T19:15:00Z", "2026-12-18T20:00:00Z", "2026-12-18"]) {
    const group = { ...story, articles: [{ ...story.articles[0], published_at: date }, story.articles[1]] };
    await assert.rejects(createFairGazetteFeed({ now: () => now, fetchImpl: mock([group]) }).getHeadlines(), /no usable/);
  }
  const mixed = { ...story, articles: [story.articles[1], story.articles[0]] };
  const result = await createFairGazetteFeed({ now: () => now, fetchImpl: mock([mixed]) }).getHeadlines();
  assert.equal(result.items[0].publishedAt, result.items[0].reports[0].publishedAt);
  assert.equal(result.items[0].reports[0].publisher, "Outlet A");
});

test("rejects background presented as news, promotional material and repeated outlets", async () => {
  const [first, second] = story.articles;
  const unrelated = {
    ...story, summary: "Agents had previously been deployed to Minnesota amid rhetoric targeting Somali communities.",
    articles: [
      { ...first, title: "Secretary announces new ruling on Somali refugees" },
      { ...second, title: "New deportation policy for Somali refugees from overseas" },
    ],
  };
  for (const group of [
    unrelated,
    { ...story, summary: "Transit funding promo code available today." },
    { ...story, articles: [first, { ...second, source_name: first.source_name }] },
    { ...story, articles: [first, { ...second, canonical_url: first.canonical_url }] },
    { ...story, articles: story.articles.map(article => ({ ...article, language: "fr" })) },
  ]) {
    await assert.rejects(createFairGazetteFeed({ now: () => now, fetchImpl: mock([group]) }).getHeadlines(), /no usable/);
  }
});

test("interleaves independent searches, deduplicates groups and shares the deadline and candidate cap", async () => {
  const requests = new Set<string>();
  const signals = new Set<AbortSignal | null | undefined>();
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: async (url, init) => {
    const q = new URL(String(url)).searchParams.get("q")!;
    requests.add(q);
    signals.add(init?.signal);
    assert.match(q, /global_min_sources:2/);
    const page = requests.size;
    const groups = Array.from({ length: 99 }, (_, n) => ({
      ...story, id: page + "-" + n, fairgazette_url: "https://fairgazette.com/s/page-" + page + "-" + n,
    }));
    return mock([story, ...groups])("https://example.org");
  } });
  const result = await feed.getHeadlines();
  assert.equal(requests.size, 3);
  assert.equal(signals.size, 1);
  assert.equal(result.items.length, 90);
  assert.equal(new Set(result.items.map(item => item.id)).size, 90);
  assert.deepEqual(result.items.slice(1, 6).map(item => new URL(item.url).pathname), ["/s/page-2-0", "/s/page-2-1", "/s/page-2-2", "/s/page-1-0", "/s/page-3-0"]);
  const count = (page: number) => result.items.filter(item => item.url.includes(`/s/page-${page}-`)).length;
  assert.ok(count(2) > count(1) && count(2) > count(3));
  assert.ok(count(1) > 0 && count(3) > 0);
});

test("a failed search does not discard other usable coverage", async () => {
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: async url => {
    if (!String(url).includes("source")) throw new Error("feed down");
    return mock([story])(url);
  } });
  assert.equal((await feed.getHeadlines()).items.length, 1);
});
