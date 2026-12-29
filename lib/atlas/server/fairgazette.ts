import { createHash } from "node:crypto";
import { z } from "zod";
import type { HeadlineItem } from "../contracts";

export type FairGazetteCandidate = {
  id: string;
  summary: string;
  publishedAt: string;
  url: string;
  reports: HeadlineItem[];
  publisherTitles: string[];
};

// The newest 100 worldwide groups can span less than an hour. Supplement them
// with two source searches so a busy news cycle doesn't crowd out earlier reporting.
const ENDPOINTS = [
  [],
  ["PBS NewsHour", "The New York Times", "ABC News", "CBS News", "NBC News", "NPR News", "CNBC Top News"],
  ["The Guardian", "Al Jazeera English", "BBC World", "France 24", "Deutsche Welle", "CTV News"],
].map(sources => {
  const query = ["global_min_sources:2", ...sources.map(name => `source:"${name}"`)].join(" ");
  return `https://api.fairgazette.com/v1/stories?q=${encodeURIComponent(query)}&limit=100`;
});
const timestamp = z.string().datetime({ offset: true });
// The app and voice service share one edition. Use New York's calendar even
// when the worker runs in UTC, and retain the 24-hour ceiling on fall-back day.
const editionDate = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", year: "numeric", month: "2-digit", day: "2-digit",
});
const REPORT_WINDOW_MS = 24 * 60 * 60 * 1000;
export function withinReportWindow(value: unknown, now: number): value is string {
  if (typeof value !== "string" || !timestamp.safeParse(value).success) return false;
  const age = now - Date.parse(value);
  return age >= 0 && age < REPORT_WINDOW_MS;
}

export function todayReport(value: unknown, now: number): value is string {
  return withinReportWindow(value, now) && editionDate.format(Date.parse(value)) === editionDate.format(now);
}

// A feed excerpt can be a caption or a background paragraph. Require a topical
// match with a current English headline locally, without sending that title to AI.
const commonWords = new Set(("about after against amid before could during first from have into just last more most over " +
  "said says some than that their there they this time under week were what when which will with would year " +
  "monday tuesday wednesday thursday friday saturday sunday today").split(" "));
function keywords(text: string) {
  return new Set((text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? []).filter(word => !commonWords.has(word)));
}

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
  if (!withinReportWindow(story.last_updated_at, now)) return null;
  const summary = story.summary.trim();
  if (/\b(?:promo codes?|sportsbook bonus|lotto results|free to watch)\b/i.test(summary)) return null;
  const terms = keywords(summary);
  const reports: (HeadlineItem & { publishedAt: string; publisher: string })[] = [];
  const publisherTitles: string[] = [];
  const seen = new Set<string>();
  let matchesHeadline = false;
  for (const item of story.articles) {
    const article = record(item);
    const link = safeURL(article?.canonical_url);
    const publisher = typeof article?.source_name === "string" ? article.source_name.trim() : "";
    if (!article || !link || !publisher || publisher.length > 100) return null;
    // Keep each credited group intact. A cluster update cannot refresh an old article.
    if (!withinReportWindow(article.published_at, now)) return null;
    if (typeof article.title === "string") {
      publisherTitles.push(article.title);
      if (article.language === "en" && [...keywords(article.title)].filter(word => terms.has(word)).length >= 2) {
        matchesHeadline = true;
      }
    }
    if (seen.has(link.href)) continue;
    seen.add(link.href);
    reports.push({ id: hash(link.href), title: `Reporting from ${publisher}`, publisher,
      publisherUrl: link.origin, googleNewsUrl: link.href,
      publishedAt: new Date(article.published_at).toISOString() });
  }
  if (!matchesHeadline || new Set(reports.map(r => r.publisher.toLowerCase())).size < 2) return null;
  reports.sort((a, b) => b.publishedAt.localeCompare(a.publishedAt));
  // Some fallback leads echo a publisher headline or a wire-service dateline.
  if (/<\/?[a-z][^>]*>/i.test(summary) || /^[A-Z][A-Z .,\-]{2,45}(?:\s*\([^)]+\))?\s*[—–]/.test(summary)
    || /^(?:.{0,45}\s)?\((?:AP|Reuters|AFP)\)\s*[-—–]/i.test(summary)
    || publisherTitles.some(title => title.trim().length >= 12 && summary.toLowerCase().includes(title.trim().toLowerCase()))) return null;
  return { id: hash(story.id), summary, publishedAt: reports[0].publishedAt,
    url: url.href, reports, publisherTitles };
}

async function loadPage(endpoint: string, fetchImpl: typeof fetch, signal: AbortSignal): Promise<unknown[]> {
  const response = await fetchImpl(endpoint, { cache: "no-store", redirect: "error", signal });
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
  return parsed.stories.slice(0, 100);
}

export function createFairGazetteFeed(options: { now?: () => number; fetchImpl?: typeof fetch } = {}) {
  const now = options.now ?? Date.now;
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async getHeadlines() {
      const signal = AbortSignal.timeout(8_000);
      const results = await Promise.allSettled(ENDPOINTS.map(endpoint => loadPage(endpoint, fetchImpl, signal)));
      const pages = results.map(result => result.status === "fulfilled" ? result.value : []);
      if (!pages.some(page => page.length) && results[0].status === "rejected") throw results[0].reason;
      const timestamp = now();
      const seen = new Set<string>();
      const today: FairGazetteCandidate[] = [];
      const earlier: FairGazetteCandidate[] = [];
      // Prioritize complete same-day groups before applying the ranking budget.
      // Give US publishers two places per round, retaining both worldwide searches.
      // This changes the candidate mix without additional feed or model requests.
      for (let row = 0; row < 100 && today.length < 90; row++) {
        for (const value of [pages[1][row * 2], pages[1][row * 2 + 1], pages[0][row], pages[2][row]]) {
          const item = candidate(value, timestamp);
          if (!item || seen.has(item.id)) continue;
          seen.add(item.id);
          if (item.reports.every(report => todayReport(report.publishedAt, timestamp))) today.push(item);
          else earlier.push(item);
          if (today.length === 90) break;
        }
      }
      const items = today.concat(earlier).slice(0, 90);
      if (!items.length) throw new Error("FairGazette returned no usable stories.");
      return { items, fetchedAt: new Date(timestamp).toISOString(), stale: false };
    },
  };
}
