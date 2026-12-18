import { createHash } from "node:crypto";
import type { HeadlineItem } from "../contracts";

export type FairGazetteCandidate = {
  id: string;
  summary: string;
  publishedAt: string;
  url: string;
  reports: HeadlineItem[];
  publisherTitles: string[];
};

const ENDPOINT = "https://api.fairgazette.com/v1/stories?q=global_min_sources%3A2&limit=100";
const MAX_BYTES = 4 * 1024 * 1024;
const hash = (value: string) => createHash("sha256").update(value).digest("hex").slice(0, 32);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
function safeURL(value: unknown): URL | null {
  if (typeof value !== "string" || value.length > 2048) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== "https:" || url.username || url.password || url.port
      || !/\.[a-z]{2,}$/.test(url.hostname) || /(^|\.)(localhost|local|internal|news\.google\.com)$/.test(url.hostname)) return null;
    return url;
  } catch { return null; }
}
function candidate(value: unknown, now: number): FairGazetteCandidate | null {
  const story = record(value);
  if (!story || typeof story.id !== "string" || !story.id || typeof story.summary !== "string"
    || !story.summary.trim() || story.summary.length > 1000 || !Array.isArray(story.articles)
    || !story.articles.length || story.articles.length > 90) return null;
  const url = safeURL(story.fairgazette_url);
  if (!url || url.hostname !== "fairgazette.com" || !/^\/s\/[a-z0-9-]+$/.test(url.pathname) || url.search || url.hash) return null;
  const updated = typeof story.last_updated_at === "string" ? Date.parse(story.last_updated_at) : NaN;
  if (!Number.isFinite(updated) || updated > now + 300_000 || updated < now - 86_400_000) return null;
  const reports: HeadlineItem[] = [];
  const publisherTitles: string[] = [];
  const seen = new Set<string>();
  let english = false;
  for (const item of story.articles) {
    const article = record(item);
    const link = safeURL(article?.canonical_url);
    const publisher = typeof article?.source_name === "string" ? article.source_name.trim() : "";
    if (!article || !link || !publisher || publisher.length > 100) return null;
    if (article.language === "en") english = true;
    if (typeof article.title === "string") publisherTitles.push(article.title);
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    const date = typeof article.published_at === "string" ? Date.parse(article.published_at) : NaN;
    reports.push({ id: hash(link.href), title: `Reporting from ${publisher}`, publisher,
      publisherUrl: link.origin, googleNewsUrl: link.href,
      publishedAt: Number.isFinite(date) ? new Date(date).toISOString() : null });
  }
  if (!english || !reports.length) return null;
  const summary = story.summary.trim();
  // Some fallback leads echo a publisher headline or a wire-service dateline.
  if (/<\/?[a-z][^>]*>/i.test(summary) || /^[A-Z][A-Z .,\-]{2,45}(?:\s*\([^)]+\))?\s*[—–]/.test(summary)
    || /^(?:.{0,45}\s)?\((?:AP|Reuters|AFP)\)\s*[-—–]/i.test(summary)
    || publisherTitles.some(title => title.trim().length >= 12 && summary.toLowerCase().includes(title.trim().toLowerCase()))) return null;
  return { id: hash(story.id), summary, publishedAt: new Date(updated).toISOString(),
    url: url.href, reports, publisherTitles };
}

export function createFairGazetteFeed(options: { now?: () => number; fetchImpl?: typeof fetch } = {}) {
  const now = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async getHeadlines() {
      const response = await fetchImpl(ENDPOINT, { cache: "no-store", redirect: "error", signal: AbortSignal.timeout(8_000) });
      if (!response.ok || !response.body) throw new Error("FairGazette is unavailable.");
      const declared = Number(response.headers.get("content-length"));
      if (declared > MAX_BYTES) {
        await response.body.cancel().catch(() => {});
        throw new Error("FairGazette response is too large.");
      }
      const reader = response.body.getReader();
      const chunks: Uint8Array[] = [];
      let length = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          length += value.byteLength;
          if (length > MAX_BYTES) throw new Error("FairGazette response is too large.");
          chunks.push(value);
        }
      } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
      const parsed = record(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      if (!parsed || !Array.isArray(parsed.stories)) throw new Error("Invalid FairGazette response.");
      const timestamp = now();
      const seen = new Set<string>();
      const items = parsed.stories.flatMap(value => {
        const item = candidate(value, timestamp);
        if (!item || seen.has(item.id)) return [];
        seen.add(item.id);
        return [item];
      }).slice(0, 90);
      if (!items.length) throw new Error("FairGazette returned no usable stories.");
      return { items, fetchedAt: new Date(timestamp).toISOString(), stale: false };
    },
  };
}
