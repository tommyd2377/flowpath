import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { createClient } from '@libsql/client';
import { voiceDatabaseClient } from '../lib/voice-database';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { NewsSourceRepository, NEWS_DAILY_CREDITS, NEWS_ROLLING_CREDITS, NEWS_QUERIES, NEWS_SOURCE_TTL_MS, candidatePool, fetchNewsCandidates, parseNewsCandidates } from '../lib/atlas/server/newscatcher';
const NOW = Date.parse('2026-12-30T15:00:00Z');
const freePlan = () => Response.json({ plan: 'platform_free', credits_balance: 9000, credits_per_search: { low: 1 }, max_articles_per_page: 50 });
const article = (changes: Record<string, unknown> = {}) => ({ title: 'US housing policy changes', summary: 'Officials adopted a housing proposal.', url: 'https://apnews.com/article/housing', published_at: new Date(NOW).toISOString(), language: 'en', content_type: 'news_report', source: { name: 'AP', domain: 'apnews.com' }, story: { id: 'event' }, ...changes });
function harness(t: TestContext) { const directory = mkdtempSync(path.join(tmpdir(), 'news-source-test-')), url = `file:${path.join(directory, 'news.db')}`, client = createClient({ url }), repository = new NewsSourceRepository(client); t.after(() => { client.close(); rmSync(directory, { recursive: true, force: true }); }); return { repository, client, url }; }
test('only current, approved English reporting with a generated summary enters the pool', () => {
    const rejected = [{ url: 'https://apnews.com.evil.example/article/x' }, { url: 'http://apnews.com/article/x' }, { url: 'https://localhost/article/x' }, { url: 'https://apnews.com/' }, { published_at: new Date(NOW + 1).toISOString() }, { published_at: new Date(NOW - 86400000).toISOString() }, { published_at: '2026-12-30' }, { language: 'fr' }, { content_type: 'opinion' }, { summary: null }, { summary: '<p> </p>' }, { url: 'https://apnews.com/sports/game', title: 'Team wins game' }];
    assert.equal(parseNewsCandidates({ results: rejected.map(article) }, 'us', ['apnews.com'], NOW).length, 0);
    const good = parseNewsCandidates({ results: [article({ summary: '<b>Officials</b> adopted a proposal.' })] }, 'us', ['apnews.com'], NOW);
    assert.equal(good.length, 1);
    assert.equal(good[0].summary, 'Officials adopted a proposal.');
    assert.equal(parseNewsCandidates({ results: [article({ url: 'https://apnews.com/sports/labor', title: 'Players reach labor settlement' })] }, 'us', ['apnews.com'], NOW).length, 1);
});
test('round-robin preserves lane breadth and deduplicates publisher variants and provider story IDs', () => {
    const a = parseNewsCandidates({ results: [article({ url: 'https://reuters.com/world/x' })] }, 'world', ['reuters.com'], NOW);
    const b = parseNewsCandidates({ results: [article({ url: 'https://www.reuters.com/world/x', story: { id: 'different' } }), article({ url: 'https://apnews.com/article/duplicate' }), article({ url: 'https://apnews.com/article/local', story: { id: 'local' } })] }, 'local', ['reuters.com', 'apnews.com'], NOW);
    assert.equal(candidatePool([a, b], NOW).length, 2);
    assert.equal(candidatePool([a, b], NOW)[1].lane, 'local');
});
test('durable hourly source claim survives another process and has a fixed expiry', async (t) => {
    const h = harness(t), otherClient = createClient({ url: h.url }), other = new NewsSourceRepository(otherClient);
    t.after(() => otherClient.close());
    assert.equal(await h.repository.claim('a', NOW), true);
    assert.equal(await other.claim('b', NOW), false);
    await h.repository.finish('a', NOW);
    assert.equal(await other.claim('b', NOW + NEWS_SOURCE_TTL_MS - 1), false);
    assert.equal(await other.claim('b', NOW + NEWS_SOURCE_TTL_MS), true);
});
test('atomic credit reservations enforce daily and rolling limits, including uncertain requests', async (t) => {
    const h = harness(t);
    await h.repository.claim('a', NOW);
    const day = Math.floor(NOW / 86400000) * 86400000;
    await h.client.batch(Array.from({ length: NEWS_DAILY_CREDITS - 1 }, (_, i) => ({ sql: 'INSERT INTO voice_news_usage VALUES(?,?,1)', args: ['d' + i, day] })), 'write');
    const reservations = await Promise.all([h.repository.reserve(NOW), h.repository.reserve(NOW)]);
    assert.equal(reservations.filter(Boolean).length, 1);
    await h.client.execute('DELETE FROM voice_news_usage');
    await h.client.batch(Array.from({ length: NEWS_ROLLING_CREDITS }, (_, i) => ({ sql: 'INSERT INTO voice_news_usage VALUES(?,?,1)', args: ['m' + i, NOW - 86400000] })), 'write');
    assert.equal(await h.repository.reserve(NOW), false);
    assert.equal(await h.repository.reserve(NOW + 32 * 86400000), true);
});
test('ten one-credit requests use the current API safely; cached refresh makes no further requests', async (t) => {
    const h = harness(t);
    let calls = 0;
    const fetcher: typeof fetch = async (input, init) => { if (String(input).endsWith('/subscription'))
        return freePlan(); calls++; assert.equal(input, 'https://api.newscatcherapi.com/news-api/search'); assert.equal(init?.redirect, 'error'); assert.equal(new Headers(init?.headers).get('x-api-key'), 'fake-test-key'); const body = JSON.parse(String(init?.body)); assert.equal(body.effort, 'low'); assert.equal(body.limit, 50); assert.equal(body.search_window, '24h'); assert.equal(body.content_type, 'news'); const domain = body.sources[0]; return Response.json({ effort: 'low', results: [article({ url: `https://${domain}/article/${calls}`, source: { domain, name: domain }, story: { id: String(calls) } })] }); };
    const options = { repository: h.repository, signal: new AbortController().signal, now: () => NOW, apiKey: 'fake-test-key', fetcher, wait: async () => { } };
    const first = await fetchNewsCandidates(options);
    assert.equal(calls, NEWS_QUERIES.length);
    assert.equal(first.reports.length, 10);
    assert.equal(first.partial, false);
    const next = await fetchNewsCandidates(options);
    assert.deepEqual(next.reports, first.reports);
    assert.equal(calls, 10);
    assert.equal((await h.client.execute('SELECT COUNT(*) AS n FROM voice_news_usage')).rows[0].n, 10);
});
test('a failed lane retains saved reports, reserves its credit and does not retry', async (t) => {
    const h = harness(t);
    await h.repository.claim('seed', NOW - NEWS_SOURCE_TTL_MS);
    await h.repository.saveLane('us-national', parseNewsCandidates({ results: [article()] }, 'us-national', ['apnews.com'], NOW), NOW - 1000);
    await h.repository.finish('seed', NOW - NEWS_SOURCE_TTL_MS);
    let calls = 0;
    const result = await fetchNewsCandidates({ repository: h.repository, signal: new AbortController().signal, now: () => NOW, apiKey: 'fake', wait: async () => { }, fetcher: async (input) => { if (String(input).endsWith('/subscription'))
            return freePlan(); calls++; return new Response('', { status: 503 }); } });
    assert.equal(calls, 10);
    assert.equal(result.reports.length, 1);
    assert.equal(result.partial, true);
    assert.equal((await h.client.execute('SELECT COUNT(*) AS n FROM voice_news_usage')).rows[0].n, 10);
});
test('empty or unavailable providers never fabricate articles', async (t) => {
    const h = harness(t);
    await assert.rejects(fetchNewsCandidates({ repository: h.repository, signal: new AbortController().signal, now: () => NOW, apiKey: 'fake', wait: async () => { }, fetcher: async (input) => String(input).endsWith('/subscription') ? freePlan() : Response.json({ results: [] }) }), /news_no_current_candidates/);
});
test('paid or changed plans fail closed before any search or credit reservation', async (t) => {
    for (const plan of ['pay_as_you_go', 'unknown']) {
        const h = harness(t);
        let searches = 0;
        await assert.rejects(fetchNewsCandidates({ repository: h.repository, signal: new AbortController().signal, now: () => NOW, apiKey: 'fake', fetcher: async (input) => { if (!String(input).endsWith('/subscription'))
                searches++; return Response.json({ plan, credits_balance: 9000, credits_per_search: { low: 1 }, max_articles_per_page: 50 }); } }), /news_no_current_candidates/);
        assert.equal(searches, 0);
        assert.equal((await h.client.execute('SELECT COUNT(*) AS n FROM voice_news_usage')).rows[0].n, 0);
    }
});
test('hosted news tables and credit guards use the existing isolated namespace', async (t) => {
    const h = harness(t), repository = new NewsSourceRepository(voiceDatabaseClient(h.client, true));
    await repository.claim('hosted', NOW);
    await repository.reserve(NOW);
    const tables = (await h.client.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE '%news%'")).rows.map(row => String(row.name));
    assert.equal(tables.length, 4);
    assert.ok(tables.every(name => name.startsWith('the_voice_v1_')));
    const reports = parseNewsCandidates({ results: [article({ summary: 'voice_news_usage is text, not SQL.' })] }, 'us', ['apnews.com'], NOW);
    await repository.saveLane('us', reports, NOW);
    assert.equal((await repository.cached(NOW))[0].reports[0].summary, 'voice_news_usage is text, not SQL.');
});

test('shared retrieval covers substantive subjects without city-specific source lanes',()=>{
 assert.equal(NEWS_QUERIES.length,10);assert.ok(NEWS_QUERIES.some(l=>l.name==='business'));assert.ok(NEWS_QUERIES.some(l=>l.name==='economics'));assert.ok(NEWS_QUERIES.some(l=>l.name==='technology'));assert.ok(NEWS_QUERIES.some(l=>l.name==='science-health-work'));
 assert.equal(NEWS_QUERIES.some(l=>/new-york|san-francisco|boston|chicago|washington|us-regional/.test(l.name)),false);
 assert.equal(NEWS_QUERIES.some(l=>l.sources.some(s=>['gothamist.com','bostonglobe.com','wbez.org','ny1.com','sfchronicle.com'].includes(s))),false);
});
