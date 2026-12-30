import { canonicalizeHttpsUrl } from './provenance';

const MAX_BYTES = 1024 * 1024;
export function reportPublicationTime(html: string): string | null {
  const normalize = (value: unknown) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})$/.test(value)) return null;
    const time = Date.parse(value); return Number.isFinite(time) ? new Date(time).toISOString() : null;
  };
  // Prefer explicit publication metadata, never modified/crawl timestamps.
  for (const tag of html.matchAll(/<meta\b[^>]*>/gi)) {
    const attrs = new Map([...tag[0].matchAll(/([\w:-]+)\s*=\s*["']([^"']*)["']/g)].map(match => [match[1].toLowerCase(), match[2]]));
    if (['article:published_time', 'datepublished', 'datecreated', 'pubdate'].includes((attrs.get('property') ?? attrs.get('name') ?? '').toLowerCase())) {
      const time = normalize(attrs.get('content')); if (time) return time;
    }
  }
  const visit = (value: unknown, depth = 0): string | null => {
    if (depth > 6 || !value || typeof value !== 'object') return null;
    if (Array.isArray(value)) { for (const entry of value.slice(0, 100)) { const time = visit(entry, depth + 1); if (time) return time; } return null; }
    const object = value as Record<string, unknown>;
    const kinds = Array.isArray(object['@type']) ? object['@type'] : [object['@type']];
    if (kinds.some(type => typeof type === 'string' && /^(?:NewsArticle|Article|ReportageNewsArticle|AnalysisNewsArticle|LiveBlogPosting)$/.test(type))) {
      const time = normalize(object.datePublished); if (time) return time;
    }
    return visit(object['@graph'], depth + 1);
  };
  for (const script of html.matchAll(/<script\b[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script\s*>/gi)) {
    try { const time = visit(JSON.parse(script[1])); if (time) return time; } catch { /* Malformed metadata does not supply a publication date. */ }
  }
  return null;
}

export async function loadReportPublishedAt(rawUrl: string, signal: AbortSignal, domains: readonly string[], fetcher: typeof fetch = fetch): Promise<string | null> {
  const approved = (value: string) => {
    const safe = canonicalizeHttpsUrl(value); if (!safe) return false;
    const url = new URL(safe);
    return !url.port && url.pathname !== '/' && domains.some(domain => url.hostname === domain || url.hostname.endsWith('.' + domain));
  };
  if (!approved(rawUrl)) return null;
  try {
    let url = new URL(rawUrl), response: Response | undefined;
    const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(5000)]);
    for (let hop = 0; hop <= 2; hop++) {
      response = await fetcher(url, { signal: requestSignal, redirect: 'manual', cache: 'no-store', headers: { Accept: 'text/html,application/xhtml+xml' } });
      if (![301, 302, 303, 307, 308].includes(response.status)) break;
      const location = response.headers.get('location'); await response.body?.cancel();
      if (!location || hop === 2) return null;
      const next = new URL(location, url); if (!approved(next.href)) return null;
      url = next;
    }
    if (!response) return null;
    if (!response.ok || !response.headers.get('content-type')?.includes('html') || Number(response.headers.get('content-length')) > MAX_BYTES) { await response.body?.cancel(); return null; }
    const reader = response.body?.getReader(); if (!reader) return null;
    const chunks: Uint8Array[] = []; let size = 0;
    try {
      for (;;) { const { done, value } = await reader.read(); if (done) break; size += value.length; if (size > MAX_BYTES) { await reader.cancel(); break; } chunks.push(value); }
    } finally { reader.releaseLock(); }
    return reportPublicationTime(Buffer.concat(chunks).toString('utf8'));
  } catch { return null; }
}
