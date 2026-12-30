import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import type { VoiceDatabaseClient } from '../../voice-database';
import { canonicalizeHttpsUrl } from './provenance';
import { withinReportWindow } from './report-dates';
import { CuratedStorySchema } from '../../story-contracts';
const NATIONAL = ['apnews.com', 'reuters.com', 'npr.org', 'pbs.org', 'cbsnews.com', 'abcnews.com', 'nbcnews.com', 'cnn.com', 'nytimes.com', 'washingtonpost.com', 'wsj.com', 'bloomberg.com', 'ft.com', 'axios.com', 'politico.com', 'propublica.org', 'usatoday.com'];
const INDUSTRY = ['statnews.com', 'kffhealthnews.org', 'scientificamerican.com', 'sciencenews.org', 'arstechnica.com', 'technologyreview.com', 'techcrunch.com', 'variety.com', 'hollywoodreporter.com', 'deadline.com'];
const WORLD = ['bbc.com', 'bbc.co.uk', 'theguardian.com', 'aljazeera.com', 'dw.com', 'france24.com'];
const METRO = ['gothamist.com', 'thecity.nyc', 'ny1.com', 'sfchronicle.com', 'latimes.com', 'bostonglobe.com', 'wbur.org', 'wbez.org', 'chicagotribune.com', 'inquirer.com', 'seattletimes.com', 'calmatters.org', 'texastribune.org', 'kqed.org', 'mercurynews.com', 'boston.com', 'gbh.org', 'washingtonpost.com', 'washingtoncitypaper.com', 'dcist.com', 'laist.com', 'opb.org', 'miamiherald.com', 'ajc.com'];
export const NEWS_SOURCES = [...new Set([...NATIONAL, ...INDUSTRY, ...WORLD, ...METRO])];
export const NEWS_SOURCE_TTL_MS = 60 * 60 * 1000;
export const NEWS_DAILY_CREDITS = 240;
export const NEWS_ROLLING_CREDITS = 8000;
export const NEWS_QUERIES = [
    { name: 'us-national', q: 'Major national US developments in government, law, public policy and public safety affecting Americans broadly. Exclude municipal news and isolated local incidents.', sources: NATIONAL },
    { name: 'major-world', q: 'Major world developments in diplomacy, conflict, trade, international institutions and global economic security. Exclude minor foreign local news.', sources: [...NATIONAL, ...WORLD] },
    { name: 'business', q: 'Consequential national and global business reporting: major companies, industry, competition, manufacturing, corporate strategy and employment. Exclude local business openings.', sources: NATIONAL },
    { name: 'economics', q: 'Substantive US and global economics: inflation, interest rates, employment, wages, productivity, trade, national housing trends and household costs. Exclude individual property listings.', sources: NATIONAL },
    { name: 'technology', q: 'Important national and global technology developments: artificial intelligence, semiconductors, software, cybersecurity, privacy and technology regulation.', sources: [...NATIONAL, ...INDUSTRY] },
    { name: 'science-health-work', q: 'Major scientific discoveries and research findings in medicine, space, biology, physics and climate with broad public significance. Distinguish preliminary research from established findings.', sources: [...NATIONAL, ...INDUSTRY] },
    { name: 'health-medicine', q: 'Consequential national and global healthcare, medicine, drug development, public health, health insurance and medical regulation. Exclude isolated local incidents.', sources: [...NATIONAL, ...INDUSTRY] },
    { name: 'markets-finance', q: 'Substantive national and global finance: banking, financial regulation, systemic risk, capital markets and major investment developments. Exclude routine intraday price updates.', sources: ['reuters.com', 'bloomberg.com', 'ft.com', 'wsj.com', 'nytimes.com', 'washingtonpost.com', 'apnews.com'] },
    { name: 'energy-climate', q: 'National and global developments in energy, climate, infrastructure, supply chains and environmental policy. Local events qualify only when they have demonstrable wider consequences.', sources: [...NATIONAL, ...WORLD, ...INDUSTRY] },
    { name: 'culture-education', q: 'Substantive national and international reporting on arts, media industries, higher education, culture and society with broad significance. Exclude local events, municipal disputes, celebrity gossip and campus-only incidents.', sources: [...NATIONAL, ...INDUSTRY, ...WORLD] },
] as const;
export const NewsCandidateSchema = z.object({ id: z.string().length(64), url: z.string().url().startsWith('https://'), title: z.string().min(1).max(300), summary: z.string().min(1).max(800), publisher: z.string().min(1).max(100), publishedAt: z.string().datetime({ offset: true }), storyId: z.string().max(128).nullable(), lane: z.string().max(64) }).strict();
export type NewsCandidate = z.infer<typeof NewsCandidateSchema>;
const CandidateList = z.array(NewsCandidateSchema).max(500);
const CurationSchema = z.object({ stories: z.array(CuratedStorySchema).min(1).max(30), preparedAt: z.number(), sourceFetchedAt: z.number(), skipped: z.boolean() });
export type SavedNewsCuration = z.infer<typeof CurationSchema>;
export const publisherFamily = (hostname: string) => NEWS_SOURCES.find(domain => hostname === domain || hostname.endsWith('.' + domain)) ?? hostname;
export function reportIdentity(raw: string) { const canonical = canonicalizeHttpsUrl(raw); if (!canonical)
    return null; const url = new URL(canonical); return publisherFamily(url.hostname) + url.pathname + url.search; }
export const newsHash = (value: string) => createHash('sha256').update(value).digest('hex');
export function parseNewsCandidates(payload: unknown, lane: string, domains: readonly string[], at: number): NewsCandidate[] {
    const envelope = z.object({ results: z.array(z.unknown()).max(50) }).safeParse(payload);
    if (!envelope.success)
        throw new Error('news_invalid_response');
    const itemSchema = z.object({ title: z.string().min(1).max(2000), summary: z.string().min(1).max(10000), url: z.string().max(4096), published_at: z.string().datetime({ offset: true }), language: z.string(), content_type: z.string(), source: z.object({ name: z.string().nullish(), domain: z.string() }), story: z.object({ id: z.string().max(128) }).nullish() });
    return envelope.data.results.flatMap(raw => {
        const result = itemSchema.safeParse(raw);
        if (!result.success)
            return [];
        const item = result.data, url = canonicalizeHttpsUrl(item.url);
        if (!url)
            return [];
        const parsed = new URL(url);
        if (parsed.port || parsed.pathname === '/' || !domains.some(d => parsed.hostname === d || parsed.hostname.endsWith('.' + d)) || !withinReportWindow(item.published_at, at) || item.language !== 'en' || !['news_report', 'analysis', 'interview'].includes(item.content_type))
            return [];
        // Routine scores and match previews do not belong in the shared briefing.
        if (/\/(?:sports?|athletic)\//i.test(parsed.pathname) && !/\b(?:labor|lawsuit|settlement|ownership|bankrupt|rights|policy)\b/i.test(item.title + ' ' + item.summary))
            return [];
        const clean = (text: string, max: number) => text.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
        const summary = clean(item.summary, 800);
        if (!summary)
            return [];
        return [{ id: newsHash(reportIdentity(url)!), url, title: clean(item.title, 300), summary, publisher: clean(item.source.name ?? publisherFamily(parsed.hostname), 100), publishedAt: new Date(item.published_at).toISOString(), storyId: item.story?.id ?? null, lane }];
    });
}
export function candidatePool(lanes: NewsCandidate[][], at: number, limit = 120) {
    const result: NewsCandidate[] = [], seen = new Set<string>();
    for (let row = 0; row < 50 && result.length < limit; row++)
        for (const lane of lanes) {
            const item = lane[row];
            if (!item || !withinReportWindow(item.publishedAt, at))
                continue;
            const keys = [item.id, ...(item.storyId ? ['story:' + item.storyId] : [])];
            if (keys.some(key => seen.has(key)))
                continue;
            keys.forEach(key => seen.add(key));
            result.push(item);
            if (result.length === limit)
                break;
        }
    return result;
}
const MIGRATION = `
CREATE TABLE IF NOT EXISTS voice_news_sources(lane TEXT PRIMARY KEY,payload_json TEXT NOT NULL,fetched_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS voice_news_source_guard(singleton INTEGER PRIMARY KEY CHECK(singleton=1),owner_token TEXT NOT NULL,lease_expires_at INTEGER NOT NULL,next_allowed_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS voice_news_usage(id TEXT PRIMARY KEY,requested_at INTEGER NOT NULL,credits INTEGER NOT NULL CHECK(credits=1));
CREATE INDEX IF NOT EXISTS voice_news_usage_by_time ON voice_news_usage(requested_at);
CREATE TABLE IF NOT EXISTS voice_news_curation(singleton INTEGER PRIMARY KEY CHECK(singleton=1),fingerprint TEXT NOT NULL,payload_json TEXT NOT NULL);`;
export class NewsSourceRepository {
    private ready: Promise<void> | null = null;
    constructor(private client: VoiceDatabaseClient) { }
    private initialize() { return this.ready ??= this.client.executeMultiple(MIGRATION).catch(error => { this.ready = null; throw error; }); }
    async cached(at: number) { await this.initialize(); const rows = await this.client.execute('SELECT lane,payload_json,fetched_at FROM voice_news_sources'); return rows.rows.flatMap(row => { try {
        const parsed = CandidateList.safeParse(JSON.parse(String(row.payload_json)));
        return parsed.success ? [{ lane: String(row.lane), reports: parsed.data.filter(r => withinReportWindow(r.publishedAt, at)), fetchedAt: Number(row.fetched_at) }] : [];
    }
    catch {
        return [];
    } }); }
    async claim(owner: string, at: number) { await this.initialize(); const r = await this.client.execute({ sql: `INSERT INTO voice_news_source_guard VALUES(1,?,?,?) ON CONFLICT(singleton) DO UPDATE SET owner_token=excluded.owner_token,lease_expires_at=excluded.lease_expires_at,next_allowed_at=excluded.next_allowed_at WHERE voice_news_source_guard.lease_expires_at<=? AND voice_news_source_guard.next_allowed_at<=?`, args: [owner, at + 90000, at + NEWS_SOURCE_TTL_MS, at, at] }); return r.rowsAffected === 1; }
    async reserve(at: number) { await this.initialize(); const day = Math.floor(at / 86400000) * 86400000; const r = await this.client.execute({ sql: `INSERT INTO voice_news_usage(id,requested_at,credits) SELECT ?,?,1 WHERE (SELECT COALESCE(SUM(credits),0) FROM voice_news_usage WHERE requested_at>=?)<? AND (SELECT COALESCE(SUM(credits),0) FROM voice_news_usage WHERE requested_at>=?)<?`, args: [randomUUID(), at, day, NEWS_DAILY_CREDITS, at - 31 * 86400000, NEWS_ROLLING_CREDITS] }); return r.rowsAffected === 1; }
    async saveLane(lane: string, reports: NewsCandidate[], at: number) { await this.client.execute({ sql: 'INSERT INTO voice_news_sources VALUES(?,?,?) ON CONFLICT(lane) DO UPDATE SET payload_json=excluded.payload_json,fetched_at=excluded.fetched_at', args: [lane, JSON.stringify(reports), at] }); }
    async finish(owner: string, at: number) { await this.client.batch([{ sql: "UPDATE voice_news_source_guard SET owner_token='',lease_expires_at=0 WHERE singleton=1 AND owner_token=?", args: [owner] }, { sql: 'DELETE FROM voice_news_usage WHERE requested_at<?', args: [at - 32 * 86400000] }], 'write'); }
    async curation(key: string) { await this.initialize(); const r = await this.client.execute({ sql: 'SELECT payload_json FROM voice_news_curation WHERE singleton=1 AND fingerprint=?', args: [key] }); try {
        const parsed = CurationSchema.safeParse(JSON.parse(String(r.rows[0]?.payload_json)));
        return parsed.success ? parsed.data : null;
    }
    catch {
        return null;
    } }
    async saveCuration(key: string, value: SavedNewsCuration) { await this.initialize(); await this.client.execute({ sql: 'INSERT INTO voice_news_curation VALUES(1,?,?) ON CONFLICT(singleton) DO UPDATE SET fingerprint=excluded.fingerprint,payload_json=excluded.payload_json', args: [key, JSON.stringify(value)] }); }
}
export async function fetchNewsCandidates(options: {
    repository: NewsSourceRepository;
    signal: AbortSignal;
    now: () => number;
    fetcher?: typeof fetch;
    apiKey?: string;
    timeout?: number;
    wait?: (ms: number) => Promise<void>;
}) {
    const { repository, signal, now } = options, at = now(), owner = randomUUID(), apiKey = options.apiKey ?? process.env.NEWSCATCHER_API_KEY;
    const deadline = Date.now() + (options.timeout ?? 60000), wait = options.wait ?? (ms => new Promise(resolve => setTimeout(resolve, ms)));
    const claimed = apiKey ? await repository.claim(owner, at) : false;
    let partial = false;
    if (claimed)
        try {
            // This endpoint is explicitly free. Fail closed if the account ceases to be
            // the free plan or the provider changes the one-credit search contract.
            const subscription = await (options.fetcher ?? fetch)('https://api.newscatcherapi.com/news-api/subscription', { redirect: 'error', headers: { 'x-api-key': apiKey! }, signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]) });
            if (!subscription.ok) {
                await subscription.body?.cancel();
                throw new Error('news_plan_unavailable');
            }
            const plan = z.object({ plan: z.literal('platform_free'), credits_balance: z.number().min(NEWS_QUERIES.length), credits_per_search: z.object({ low: z.literal(1) }), max_articles_per_page: z.number().min(50) }).safeParse(await subscription.json());
            if (!plan.success)
                throw new Error('news_free_plan_required');
            let previousStart = Date.now();
            for (const lane of NEWS_QUERIES) {
                if (signal.aborted || Date.now() > deadline - 4000) {
                    partial = true;
                    break;
                }
                const delay = 1100 - (Date.now() - previousStart);
                if (delay > 0)
                    await wait(delay);
                signal.throwIfAborted();
                if (!await repository.reserve(now())) {
                    partial = true;
                    break;
                }
                previousStart = Date.now();
                try {
                    const response = await (options.fetcher ?? fetch)('https://api.newscatcherapi.com/news-api/search', { method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(Math.min(12000, Math.max(1, deadline - Date.now())))]), headers: { 'Content-Type': 'application/json', 'x-api-key': apiKey! }, body: JSON.stringify({ q: lane.q, languages: ['en'], sources: [...lane.sources], search_window: '24h', effort: 'low', content_type: 'news', collapse: 'story', limit: 50 }) });
                    if (!response.ok) {
                        await response.body?.cancel();
                        throw new Error('news_http_' + response.status);
                    }
                    const reader = response.body?.getReader();
                    if (!reader)
                        throw new Error('news_empty_response');
                    let size = 0;
                    const chunks: Uint8Array[] = [];
                    try {
                        for (;;) {
                            const { value, done } = await reader.read();
                            if (done)
                                break;
                            size += value.length;
                            if (size > 2 * 1024 * 1024) {
                                await reader.cancel();
                                throw new Error('news_response_too_large');
                            }
                            chunks.push(value);
                        }
                    }
                    finally {
                        reader.releaseLock();
                    }
                    const reports = parseNewsCandidates(JSON.parse(Buffer.concat(chunks).toString('utf8')), lane.name, lane.sources, now());
                    await repository.saveLane(lane.name, reports, now());
                }
                catch (error) {
                    partial = true;
                    console.error('[story-catalog] news lane unavailable', JSON.stringify({ lane: lane.name, issue: error instanceof Error && /^news_[a-z0-9_]+$/.test(error.message) ? error.message : 'request_failed' }));
                }
            }
        }
        catch {
            partial = true;
            console.error('[story-catalog] news free-plan check unavailable');
        }
        finally {
            await repository.finish(owner, now());
        }
    const cached = await repository.cached(now());
    const ordered = NEWS_QUERIES.map(lane => cached.find(c => c.lane === lane.name)?.reports ?? []);
    const reports = candidatePool(ordered, now());
    if (!reports.length)
        throw new Error('news_no_current_candidates');
    const used = cached.filter(c => c.reports.length && NEWS_QUERIES.some(lane => lane.name === c.lane));
    const fetchedAt = Math.min(...used.map(c => c.fetchedAt));
    console.info('[story-catalog] news candidates', JSON.stringify({ reports: reports.length, lanes: used.length, refreshed: claimed, partial }));
    return { reports, fetchedAt, partial };
}
