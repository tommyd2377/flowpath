import test from "node:test";
import assert from "node:assert/strict";
import { createFairGazetteFeed } from "../lib/atlas/server/fairgazette";

const now = Date.parse("2026-12-18T19:15:00Z");
const story = {
  id: "story-1", fairgazette_url: "https://fairgazette.com/s/example",
  summary: "A summary of the event.", last_updated_at: "2026-12-18T19:00:00Z",
  articles: [
    { source_name: "Outlet A", canonical_url: "https://example.com/a", language: "en", title: "Original publisher headline" },
    { source_name: "Outlet B", canonical_url: "https://example.org/b", language: "en", title: "Another headline" },
  ],
};
const mock = (stories: unknown[]) => (async () => new Response(JSON.stringify({ stories }))) as typeof fetch;

test("returns stable groups with all publisher links and no publisher headlines in reports", async () => {
  const feed = createFairGazetteFeed({ now: () => now, fetchImpl: mock([story, story]) });
  const first = await feed.getHeadlines();
  const second = await feed.getHeadlines();
  assert.equal(first.items.length, 1);
  assert.deepEqual(first.items, second.items);
  assert.deepEqual(first.items[0].reports.map(report => report.googleNewsUrl), ["https://example.com/a", "https://example.org/b"]);
  assert.equal(first.items[0].reports[0].title, "Reporting from Outlet A");
});

test("rejects groups with unsafe links, old dates or no English reporting", async () => {
  for (const invalid of [
    { ...story, fairgazette_url: "https://evil.example/s/example" },
    { ...story, last_updated_at: "2025-01-01T00:00:00Z" },
    { ...story, articles: [{ ...story.articles[0], canonical_url: "http://example.com/a" }] },
    { ...story, articles: [{ ...story.articles[0], language: "fr" }] },
    { ...story, summary: "Original publisher headline" },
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
  assert.equal(calls, 1);
});
