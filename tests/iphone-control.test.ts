import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import type WebSocket from 'ws';
import { createRealtimeControl } from '../lib/realtime-control';
import { FIXTURE_HEADLINES, type StoryCatalogResponse } from '../lib/story-contracts';
import type { ExplorationBackend, VoiceStatus } from '../lib/voice-tools';
import type { ScreenRequest, ScreenSnapshot } from '../lib/screen-contracts';
import { FakeLiveSocket, flushLive, liveAnswer, liveTool } from './helpers/live-fixture';
import { createFixtureStartResponse } from '../lib/atlas/server/fixtures';

const catalog: StoryCatalogResponse = {
  ok: true, curated: true, fetchedAt: '2026-09-11T00:00:00Z', stale: false, warning: null,
  items: FIXTURE_HEADLINES.map(headline => ({ ...headline, summary: headline.title, whyItMatters: 'A possible development.', scope: 'both', headlines: [headline], contextSources: [] })),
};

async function setup(options: { singleCard?: boolean; storyLimit?: 20 | 30; diagnostics?: boolean; overrides?: Partial<ExplorationBackend>; output?: unknown[]; secondOutput?: unknown[]; briefing?: import('../lib/briefing-guidance').BriefingGuidance } = {}) {
  const socket = new FakeLiveSocket();
  const events: VoiceStatus[] = [];
  const requests: Record<string, unknown>[] = [];
  const control = createRealtimeControl({ callId: 'live_fixture', apiKey: 'synthetic', installationId: 'fixture',
    briefing: options.briefing, storyLimit: options.storyLimit, singleCard: options.singleCard ?? true, diagnostics: options.diagnostics ?? true, onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      const output = [options.output, options.secondOutput][requests.length - 1] ?? [liveAnswer()];
      return Response.json({ status: 'completed', output });
    },
    exploration: { listStories: async () => catalog, getStoryPreview: async id => catalog.items.find(item => item.id === id) ?? null,
      selectStory: async (_installation, id) => ({ headline: FIXTURE_HEADLINES.find(item => item.id === id) }),
      search: async () => ({ answer: 'Verified finding.' }), execute: async () => ({ status: 'ready' }), ...options.overrides },
  });
  control.subscribe(event => events.push(event));
  socket.open(); await control.ready;
  return { control, socket, events, requests };
}
type Harness = Awaited<ReturnType<typeof setup>>;
function lastRequest(h: Harness): ScreenRequest {
  const event = h.events.findLast(item => item.type === 'screen_request');
  assert.ok(event?.type === 'screen_request', 'screen request must be emitted');
  return event;
}
function latestView(h: Harness) {
  const event = h.events.findLast(item => item.type === 'display');
  assert.ok(event?.type === 'display');
  return event.display;
}
function snapshot(request: ScreenRequest, view: ScreenSnapshot['view'], overrides: Partial<ScreenSnapshot> = {}): ScreenSnapshot {
  return { contextKey: request.contextKey, view, width: 390, height: 844, scrollY: 200, atTop: false, atBottom: false,
    hidden: false, visibleStoryIds: view === 'stories' ? [catalog.items[0].id] : [],
    fullyVisibleStoryIds: view === 'stories' ? [catalog.items[0].id] : [],
    visibleSections: view === 'stories' ? ['stories'] : ['StoryOverview'],
    availableSections: view === 'stories' ? ['stories'] : ['StoryOverview', 'EvidencePanel'], ...overrides };
}
function confirm(h: Harness, request: ScreenRequest, view: ScreenSnapshot['view'], overrides: Partial<ScreenSnapshot> = {}) {
  return h.control.reportScreen?.({ requestId: request.requestId, outcome: 'ok', screen: snapshot(request, view, overrides) });
}
const turns = async () => { await flushLive(); await flushLive(); };

test('old 20-cap and updated 30-cap clients both confirm a 30-story edition before voice opens', async t => {
  const edition = { ...catalog, items: Array.from({ length: 30 }, (_, i) => ({ ...catalog.items[0], id: `capacity-story-${i}`, title: `Development ${i}` })) };
  for (const storyLimit of [undefined, 20, 30] as const) {
    const count = storyLimit ?? 20;
    const h = await setup({ storyLimit, overrides: { listStories: async () => edition } });
    t.after(() => h.control.close());
    h.control.act?.({ type: 'start_briefing' }); await turns();
    const request = lastRequest(h);
    assert.equal(request.catalog?.storyIds.length, count);
    assert.equal(latestView(h).stories?.length, count);
    assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 0);
    const ids = request.catalog!.storyIds;
    assert.equal(confirm(h, request, 'stories', { storyCatalogId: request.catalog!.id, renderedStoryIds: ids,
      visibleStoryIds: [ids[0]], fullyVisibleStoryIds: [ids[0]] }), true);
    await turns();
    assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 1);
    assert.equal(edition.items.length, 30, 'the shared edition stays intact');
  }
});

test('an older personalized client can promote a story beyond twenty without losing its complete order', async t => {
  const edition = { ...catalog, items: Array.from({ length: 30 }, (_, i) => ({ ...catalog.items[0], id: `capacity-story-${i}`, title: `Development ${i}` })) };
  const order = [...edition.items.slice(0, 3), edition.items[29], ...edition.items.slice(3, 19)].map(item => item.id);
  const h = await setup({ briefing: { mode: 'personalized', depth: 'deep', minutes: 5, order }, overrides: { listStories: async () => edition } });
  t.after(() => h.control.close());
  h.control.act?.({ type: 'start_briefing' }); await turns();
  const request = lastRequest(h);
  assert.deepEqual(request.catalog?.storyIds, order);
  assert.equal(confirm(h, request, 'stories', { storyCatalogId: request.catalog!.id, renderedStoryIds: order,
    visibleStoryIds: [order[0]], fullyVisibleStoryIds: [order[0]] }), true);
  await turns();
  assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 1);
});

test('spoken headline requests continue after scrolling and a problem question does not scroll again', async t => {
  const h = await setup({ output: [liveTool('scroll_page', { direction: 'down' })], secondOutput: [liveAnswer('More headlines.')] });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('Go back to all the articles', 'list'); await turns();
  confirm(h, lastRequest(h), 'stories'); await turns();
  h.socket.user('Give me more headlines', 'more'); await turns();
  const scroll = lastRequest(h);
  assert.equal(scroll.scroll?.direction, 'down');
  confirm(h, scroll, 'stories'); await turns();
  assert.equal(h.requests.length, 2, 'a spoken headline request continues after the scroll');
  assert.ok(h.requests.every(r => r.model === 'gpt-6-luna' && r.service_tier === 'priority'));
  const before = h.events.filter(event => event.type === 'screen_request' && event.scroll).length;
  h.socket.user("What's the problem?", 'problem'); await turns();
  assert.equal(h.events.filter(event => event.type === 'screen_request' && event.scroll).length, before);
  assert.equal(h.requests.length, 2, 'the repair response does not start another tool call');
  assert.match(JSON.stringify(h.socket.sent), /missed your request for more headlines/i);
  h.socket.user('scroll down', 'plain-scroll'); await turns();
  const plain = lastRequest(h);
  assert.equal(plain.scroll?.direction, 'down');
  const spokenBefore = h.socket.sent.filter(event => event.type === 'session.commentary.append').length;
  confirm(h, plain, 'stories'); await turns();
  assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, spokenBefore);
});

test('iPhone voice returns immediately without requesting news and confirms the actual briefing', async t => {
  let catalogCalls = 0;
  const h = await setup({ overrides: { listStories: async () => { catalogCalls++; throw new Error('Should use the phone’s existing catalog'); } } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.sent.length = 0; h.events.length = 0;
  h.socket.user('Go back, take me back to all the articles.', 'return-1'); await turns();
  assert.equal(catalogCalls, 0);
  assert.equal(h.requests.length, 0, 'direct navigation should not require a model call');
  assert.equal(latestView(h).view, 'stories');
  const request = lastRequest(h);
  assert.equal(request.catalog, undefined);
  assert.equal(confirm(h, request, 'stories'), true);
  await turns();
  assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 0);
});

test('repeated conversational scroll commands each request a full move and wait for screen receipts', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  for (const [index, [phrase, direction, section]] of [
    ['scroll down', 'down', undefined], ['no, scroll down further', 'down', undefined], ['scroll up', 'up', undefined],
    ['go to the bottom', 'bottom', undefined], ['show me the sources', 'section', 'EvidencePanel'],
  ].entries()) {
    const before = h.events.filter(event => event.type === 'screen_request').length;
    h.socket.user(phrase!, `turn-${index}`); await turns();
    const request = lastRequest(h);
    assert.equal(h.events.filter(event => event.type === 'screen_request').length, before + 1, phrase);
    assert.equal(request.scroll?.direction, direction, phrase);
    assert.equal(request.scroll?.section, section, phrase);
    assert.equal(confirm(h, request, 'exploration'), true);
    await turns();
  }
  assert.equal(h.requests.length, 0);
});

test('a command split into speech fragments is interpreted as one request', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Scroll ', start_ms: 0, end_ms: 80 });
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'down', start_ms: 80, end_ms: 150 });
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 150, delegation: { id: 'split-scroll', target: 'client' } });
  await turns();
  const request = lastRequest(h);
  assert.equal(request.scroll?.direction, 'down');
  assert.equal(h.requests.length, 0);
  assert.equal(confirm(h, request, 'exploration'), true);
});

test('a newer spoken action cancels the older pending screen receipt', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('scroll down', 'first'); await turns();
  const first = lastRequest(h);
  h.socket.user('scroll up', 'second'); await turns();
  const second = lastRequest(h);
  assert.notEqual(second.requestId, first.requestId);
  assert.equal(confirm(h, first, 'exploration'), false);
  assert.equal(confirm(h, second, 'exploration'), true);
});

test('switching stories invalidates an outstanding scroll receipt', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('scroll down', 'scroll-old-story'); await turns();
  const pending = lastRequest(h);
  h.control.selectStory(catalog.items[1].id); await turns();
  assert.equal(confirm(h, pending, 'exploration'), false);
  assert.equal(latestView(h).headline?.id, catalog.items[1].id);
});

test('an unsuccessful screen receipt cannot be reported as a completed scroll', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.sent.length = 0;
  h.socket.user('scroll down', 'hidden-scroll'); await turns();
  const request = lastRequest(h);
  assert.equal(h.control.reportScreen?.({ requestId: request.requestId, outcome: 'hidden', screen: snapshot(request, 'exploration', { hidden: true }) }), true);
  await turns();
  const content = h.socket.sent.filter(event => event.type === 'session.commentary.append').map(event => String(event.content)).join(' ');
  assert.doesNotMatch(content, /(?:scrolled|moved|showing|done)/i);
});

test('questions and negations do not silently trigger a navigation action', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  for (const [index, phrase] of ['Did you take me back to all the articles?', 'Do not scroll down', 'Should I go back to the articles?'].entries()) {
    const before = h.events.filter(event => event.type === 'screen_request' && event.scroll).length;
    const priorRequests = h.events.filter(event => event.type === 'screen_request').length;
    h.socket.user(phrase, `question-${index}`); await turns();
    const fresh = h.events.filter(event => event.type === 'screen_request').slice(priorRequests);
    if (fresh.length) {
      const preflight = lastRequest(h);
      assert.equal(preflight.scroll, undefined);
      assert.equal(confirm(h, preflight, 'exploration'), true); await turns();
    }
    assert.equal(h.events.filter(event => event.type === 'screen_request' && event.scroll).length, before, phrase);
    assert.equal(latestView(h).view, 'exploration', phrase);
  }
  assert.equal(h.requests.length, 3);
});

test('unrecognized navigation wording uses the tool and waits for the screen', async t => {
  const h = await setup({ output: [liveTool('show_stories', {})] }); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('Could you bring back the headlines list for me?', 'tool-nav'); await turns();
  const preflight = lastRequest(h);
  assert.equal(confirm(h, preflight, 'exploration'), true); await turns();
  assert.equal(h.requests.length, 1);
  assert.equal(latestView(h).view, 'stories');
  const request = lastRequest(h);
  assert.equal(confirm(h, request, 'stories'), true);
  await turns();
});

test('return to briefing is unsuccessful when the phone reports no visible articles or remains on the story', async t => {
  for (const remainingOnStory of [false, true]) {
    const h = await setup(); t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.sent.length = 0;
    h.socket.user('Go back to all the articles', `bad-receipt-${remainingOnStory}`); await turns();
    const request = lastRequest(h);
    const screen = remainingOnStory ? snapshot(request, 'exploration') : snapshot(request, 'stories', { visibleStoryIds: [], fullyVisibleStoryIds: [] });
    assert.equal(h.control.reportScreen?.({ requestId: request.requestId, outcome: 'ok', screen }), true);
    await turns();
    assert.match(h.socket.sent.filter(event => event.type === 'session.commentary.append').map(event => String(event.content)).join(' '), /couldn.t confirm/i);
  }
});

test('diagnostic events are emitted only for opted-in iPhone sessions', async t => {
  for (const diagnostics of [false, true]) {
    const h = await setup({ diagnostics });
    t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.user('scroll down', `diag-${diagnostics}`); await turns();
    assert.equal(h.events.some(event => event.type === 'diagnostic'), diagnostics);
    const request = lastRequest(h); confirm(h, request, 'exploration');
  }
});

test('ordinary web sessions retain existing model-mediated navigation', async t => {
  const h = await setup({ singleCard: false, diagnostics: false, output: [liveAnswer('Okay.')] });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('scroll down', 'legacy'); await turns();
  assert.equal(h.requests.length, 1);
  h.socket.user('Go deeper', 'legacy-depth'); await turns();
  assert.equal(h.requests[1].model, 'gpt-6-luna');
  assert.equal(h.events.some(event => event.type === 'screen_request'), false);
});

test('a deeper question inside an open story selects Astra only for that turn', async t => {
  const h = await setup({ diagnostics: false }); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('Go deeper', 'deep'); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  h.socket.user('Give me a quick summary', 'recap'); await turns();
  assert.deepEqual(h.requests.map(r => [r.model, r.service_tier]), [
    ['gpt-6.3-astra', 'default'], ['gpt-6-luna', 'priority'],
  ]);
});

test('a stale screen is refreshed before an answer uses it', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 1_000_000 });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  // The client observation reflects a stationary detail view at the start.
  const shown = latestView(h);
  const key = [shown.revision, shown.view, shown.headline?.id ?? '', shown.pendingPathId ?? shown.exploration?.currentNode?.id ?? ''].join(':');
  const first: ScreenSnapshot = { contextKey: key, view: 'exploration', width: 390, height: 844, scrollY: 0,
    atTop: true, atBottom: false, hidden: false, visibleStoryIds: [], fullyVisibleStoryIds: [],
    visibleSections: ['StoryOverview'], availableSections: ['StoryOverview', 'EvidencePanel'] };
  assert.equal(h.control.observeScreen?.(first, 1), true);
  t.mock.timers.tick(8_001);
  h.socket.user('What is visible on the screen?', 'stale'); await turns();
  assert.equal(h.requests.length, 0, 'the backend should wait for the current screen');
  const request = lastRequest(h);
  assert.equal(request.scroll, undefined);
  const updated = snapshot(request, 'exploration', { visibleSections: ['EvidencePanel'], primarySection: 'EvidencePanel' });
  assert.equal(h.control.reportScreen?.({ requestId: request.requestId, outcome: 'ok', screen: updated }), true);
  await turns();
  assert.equal(h.requests.length, 1);
  assert.match(JSON.stringify(h.requests[0].input), /EvidencePanel/);
});

test('late story research retains newer conversational analysis', async t => {
  let finish!: (value: object) => void;
  const pending = new Promise<object>(resolve => { finish = resolve; });
  const insight = { title: 'Potential outcomes', summary: 'Possible next developments.', points: ['One possibility'], assumptions: [], signals: [] };
  const h = await setup({ overrides: { selectStory: async () => pending }, output: [liveTool('show_analysis', insight)] });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('What might happen next?', 'analysis'); await turns();
  const preflight = h.events.findLast(event => event.type === 'screen_request');
  if (preflight?.type === 'screen_request') { confirm(h, preflight, 'exploration'); await turns(); }
  assert.equal(latestView(h).insight?.title, insight.title);
  assert.equal(h.requests.length, 1, 'the approved summary needs no rewrite');
  assert.equal(h.requests[0].model, 'gpt-6.3-astra');
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && e.content === insight.summary));
  const graphId = randomUUID();
  const start = createFixtureStartResponse({ graphId, installationId: randomUUID(), headline: FIXTURE_HEADLINES[0] });
  assert.equal(start.kind, 'atlas');
  if (start.kind !== 'atlas') return;
  finish({ kind: 'exploration', headline: FIXTURE_HEADLINES[0], graphId,
    snapshot: start.snapshot, currentNode: null, lineage: [], choices: start.nodes });
  await turns();
  assert.equal(latestView(h).insight?.title, insight.title);
});

test('rejected or overlong analysis still receives a bounded spoken answer', async t => {
  for (const summary of ['', 'More detail. '.repeat(40)]) {
    const h = await setup({ output: [liveTool('show_analysis', {
      title: 'The impact', summary, points: [], assumptions: [], signals: [],
    })], secondOutput: [liveAnswer('Concise answer.')] });
    t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.user('Go deeper'); await turns();
    confirm(h, lastRequest(h), 'exploration'); await turns();
    assert.equal(h.requests.length, 2);
    assert.ok(h.requests.every(r => r.model === 'gpt-6.3-astra'));
    assert.equal(h.requests[1].max_output_tokens, 500);
    assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && e.content === 'Concise answer.'));
    assert.equal(latestView(h).insight?.summary, summary || undefined);
  }
});

test('the next command stands alone after small talk handled without delegation', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Hi there', start_ms: 0, end_ms: 100 });
  h.socket.frame({ type: 'session.output_transcript.delta', delta: 'Hi!', start_ms: 130, end_ms: 250 });
  h.socket.user('scroll down', 'new-turn');
  await turns();
  assert.equal(lastRequest(h).scroll?.direction, 'down');
  assert.equal(h.requests.length, 0);
});

test('the single analysis card keeps sources from its own follow-up search', async t => {
  const question = 'What might happen next?';
  const source = { id: 's01', title: 'Test report', url: 'https://example.com/article', domain: 'example.com' };
  const h = await setup({
    output: [liveTool('search_web', { question })],
    secondOutput: [liveTool('show_analysis', { title: 'Two outcomes', summary: 'A conditional answer.', points: [], assumptions: [], signals: [] })],
    overrides: { search: async () => ({ kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
      findings: [{ text: 'Test fact', sourceIds: [source.id] }], implications: [], uncertainties: [], sources: [source] }) },
  });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  const beforeFollowUp = h.events.length;
  h.socket.user(question); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  assert.equal(h.requests.length, 2, 'search and synthesis need no separate spoken rewrite');
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && e.content === 'A conditional answer.'));
  assert.equal(latestView(h).insight?.title, 'Two outcomes');
  assert.deepEqual(latestView(h).research?.sources, [source]);
  const cards = h.events.slice(beforeFollowUp).filter(e => e.type === 'display' &&
    (e.display.insight || e.display.research?.kind === 'web_research'));
  assert.equal(cards.length, 1, 'research and synthesis appear together once');
});

test('main story returns from the Answer tab or the list without discarding the answer or fetching news', async t => {
  const insight = { title: 'More detail', summary: 'Earlier answer.', points: [], assumptions: [], signals: [] };
  let catalogCalls = 0;
  const h = await setup({ output: [liveTool('show_analysis', insight)],
    overrides: { listStories: async () => { catalogCalls++; return catalog; } } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[1].id); await turns();
  h.socket.user('Tell me more'); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  const count = h.requests.length;
  h.socket.sent.length = 0;
  for (const [index, phrase] of ['Return to the main story', 'Go back to all the headlines', 'No, I meant go back to the article',
    'Let me read some other stories', 'Could you bring it up please?'].entries()) {
    h.socket.user(phrase, 'return-' + index); await turns();
    const req = lastRequest(h);
    assert.equal(latestView(h).view, index % 2 ? 'stories' : 'exploration');
    assert.deepEqual(req.scroll, index % 2 ? undefined : { direction: 'section', section: 'StoryOverview' });
    assert.equal(confirm(h, req, latestView(h).view!), true);
    await turns();
    assert.equal(latestView(h).headline?.id, catalog.items[1].id);
    assert.deepEqual(latestView(h).insight, insight);
  }
  assert.equal(catalogCalls, 0);
  assert.equal(h.requests.length, count);
  assert.equal(h.socket.sent.some(e => e.type === 'session.commentary.append'), false);
  assert.equal(h.events.filter(e => e.type === 'story').length, 1);
});

test('ambiguous go back returns to the previous story from headlines and to headlines from a story', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[1].id); await turns();
  h.socket.user('Go back', 'go-list'); await turns();
  assert.equal(latestView(h).view, 'stories');
  assert.equal(confirm(h, lastRequest(h), 'stories'), true); await turns();
  h.socket.user('Oh, what happened? Can you go back?', 'go-story'); await turns();
  assert.equal(latestView(h).view, 'exploration');
  assert.equal(latestView(h).headline?.id, catalog.items[1].id);
  assert.equal(confirm(h, lastRequest(h), 'exploration'), true); await turns();
});

test('ambiguous go back with no previous story does not open an arbitrary headline', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.socket.user('Can you go back?', 'empty-back'); await turns();
  assert.equal(h.events.some(e => e.type === 'story' || e.type === 'screen_request'), false);
});

test('an Answer receipt cannot confirm a return to Story, and a missing story never selects an arbitrary article', async t => {
  const h = await setup();
  t.after(() => h.control.close());
  h.socket.user('Go back to the main story', 'empty'); await turns();
  assert.equal(h.events.some(e => e.type === 'story' || e.type === 'screen_request'), false);
  h.control.selectStory(catalog.items[1].id); await turns();
  h.socket.sent.length = 0;
  h.socket.user('Go back to the main story', 'wrong-face'); await turns();
  confirm(h, lastRequest(h), 'exploration', { visibleSections: ['ConversationInsight'] }); await turns();
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && /confirm/i.test(String(e.content))));
});

test('a wider annual comparison uses one search and delivers all cited years instead of the earlier two-year summary', async t => {
  const source = { id: 's01', title: 'Annual series', url: 'https://example.com/report', domain: 'example.com' };
  const question = 'Compare the annual city budgets for 2010 through 2019';
  const findings = Array.from({ length: 10 }, (_, i) => ({ text: (2010 + i) + ' — ' + (400 + i) + ' million dollars', sourceIds: ['s01'] }));
  let calls = 0;
  const h = await setup({ output: [liveTool('search_web', { question })],
    overrides: { search: async (_installation, query, _signal, id) => {
      calls++;
      assert.equal(query, question);
      assert.equal(id, catalog.items[0].id);
      return { kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
        findings, implications: [], uncertainties: [], sources: [source] };
    } } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user(question); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  assert.deepEqual(h.requests[0].tool_choice, { type: 'function', name: 'search_web' });
  assert.deepEqual(h.requests[1].tools, []);
  assert.ok(h.requests.every(r => r.model === 'gpt-6.3-astra'));
  assert.equal(calls, 1);
  assert.deepEqual(latestView(h).research?.findings, findings);
  assert.equal(latestView(h).research?.annual, true);
  assert.deepEqual(latestView(h).research?.uncertainties, []);
  assert.equal(latestView(h).insight, null);
  const stages = h.events.filter(e => e.type === 'research');
  assert.ok(stages.some(e => e.busy && e.stage === 'searching'));
  assert.ok(stages.some(e => e.busy && e.stage === 'summarizing'));
  assert.equal(stages.at(-1)?.stage, undefined);
});

test('a pause in a wider request keeps the comparison, excludes code-only rows and names gaps in speech and on screen', async t => {
  const question = 'City budget totals by year';
  const h = await setup({ output: [liveTool('search_web', { question })],
    overrides: { search: async () => ({
      kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
      findings: ['FY2020 — Function 050', 'FY2021 — $40 million', 'FY2022 — $51 million'].map(text => ({ text, sourceIds: ['s01'] })),
      implications: [], uncertainties: [], sources: [{ id: 's01', title: 'Report', url: 'https://example.com/doc', domain: 'example.com' }],
    }) } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Compare the city budgets ', start_ms: 0, end_ms: 150 });
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'for 2020 through 2023', start_ms: 2100, end_ms: 2500 });
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 2500, delegation: { id: 'range', target: 'client' } });
  await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  assert.deepEqual(h.requests[0].tool_choice, { type: 'function', name: 'search_web' });
  const card = latestView(h).research;
  assert.equal(card?.status, 'partial');
  assert.deepEqual(card?.findings.map(row => row.text), ['FY2021 — $40 million', 'FY2022 — $51 million']);
  assert.match(card!.uncertainties[0], /2020, 2023/);
  assert.match(JSON.stringify(h.requests[1].input), /2020, 2023/);
});

test('delegated and unprompted check-ins preserve one search while actual navigation cancels it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const leave of [false, true]) {
    const question = 'What changed in the proposal?';
    const result = { kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
      findings: [{ text: 'New evidence', sourceIds: [] }], implications: [], uncertainties: [], sources: [] };
    let finish!: (value: typeof result) => void, signal!: AbortSignal;
    const pending = new Promise<typeof result>(resolve => { finish = resolve; });
    const h = await setup({ diagnostics: false, output: [liveTool('search_web', { question })],
      overrides: { search: async (_, _query, task) => { signal = task!; return pending; } } });
    t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.user(question); await turns();
    confirm(h, lastRequest(h), 'exploration'); await turns();
    h.socket.sent.length = 0;
    const say = (delta: string, start: number) => h.socket.frame({ type: 'session.input_transcript.delta', delta, start_ms: start, end_ms: start + 100 });
    say('I’m still waiting.', 3000); say(' What did you find?', 3300);
    t.mock.timers.tick(1500); await turns();
    assert.ok(h.socket.sent.some(e => String(e.content).includes('checking the sources')));
    say('Hello?', 6000);
    h.socket.frame({ type: 'session.delegation.created', offset_ms: 6100, delegation: { id: 'check', target: 'client' } });
    await turns();
    assert.ok(h.socket.sent.some(e => e.delegation_id === 'check' && String(e.content).includes('checking the sources')));
    h.socket.frame({ type: 'session.delegation.created', offset_ms: 8200, delegation: { id: 'early', target: 'client' } });
    t.mock.timers.tick(500); await turns();
    say('? Are you there', 8000); t.mock.timers.tick(410); await turns();
    assert.ok(h.socket.sent.some(e => e.delegation_id === 'early' && String(e.content).includes('checking the sources')));
    assert.equal(signal.aborted, false);
    assert.equal(h.requests.length, 1);
    if (leave) {
      h.control.observeAudio?.({ inputActive: true, outputActive: false });
      say('Hey', 15000);
      h.socket.frame({ type: 'session.delegation.created', offset_ms: 15100, delegation: { id: 'change', target: 'client' } });
      t.mock.timers.tick(200); await turns();
      assert.equal(signal.aborted, false);
      say(', can you at least go back to all the articles', 15300);
      h.control.observeAudio?.({ inputActive: false, outputActive: false });
      t.mock.timers.tick(700); await turns();
      assert.equal(signal.aborted, true);
      assert.equal(confirm(h, lastRequest(h), 'stories'), true);
    }
    finish(result); await turns();
    assert.equal(h.requests.length, leave ? 1 : 2);
    assert.equal(latestView(h).view, leave ? 'stories' : 'exploration');
    assert.deepEqual(latestView(h).research, leave ? null : result);
  }
});

for (const delta of ['How will this affect commuters?', 'Go deeper']) {
  test('an unanswered question is handled once, even when a late delegation follows: ' + delta, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] });
    const h = await setup({ diagnostics: false }); t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.frame({ type: 'session.input_transcript.delta', delta, start_ms: 10, end_ms: 1200 });
    t.mock.timers.tick(3300); await turns();
    assert.equal(confirm(h, lastRequest(h), 'exploration'), true); await turns();
    assert.equal(h.requests.length, 1);
    assert.equal(h.requests[0].model, 'gpt-6.3-astra');
    h.socket.frame({ type: 'session.delegation.created', offset_ms: 1300, delegation: { id: 'late', target: 'client' } });
    t.mock.timers.tick(5000); await turns();
    assert.equal(h.requests.length, 1);
    assert.equal(h.socket.sent.filter(e => e.content === 'Grounded answer.').length, 1);
  });
}

test('an answer or a manual navigation cancels recovery for an unanswered question', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const manual of [true, false]) {
    const h = await setup(); t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Why is the ferry late?', start_ms: 10, end_ms: 1200 });
    t.mock.timers.tick(2000); await turns();
    if (manual) h.control.selectStory(catalog.items[1].id);
    else h.socket.frame({ type: 'session.output_transcript.delta', delta: 'There are delays due to fog.', start_ms: 1800, end_ms: 2300 });
    await turns(); t.mock.timers.tick(5000); await turns();
    assert.equal(h.events.filter(e => e.type === 'screen_request').length, 0);
    assert.equal(h.requests.length, 0);
  }
});

test('idle check-ins get a response and a reconnect hint only when output stays silent', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const mode of ['speech', 'caption', 'silent']) {
    const h = await setup(); t.after(() => h.control.close());
    h.socket.frame({ type: 'session.input_transcript.delta', delta: '? Are you still there?', start_ms: 0, end_ms: 400 });
    t.mock.timers.tick(1300); await turns();
    assert.equal(h.requests.length, 0);
    assert.ok(h.socket.sent.some(e => String(e.content).includes('I’m here')));
    if (mode === 'caption') h.socket.frame({ type: 'session.output_transcript.delta', delta: 'Yes', start_ms: 1900, end_ms: 2100 });
    if (mode === 'speech') {
      h.control.observeAudio?.({ inputActive: false, outputActive: true });
      h.control.observeAudio?.({ inputActive: false, outputActive: false });
    }
    t.mock.timers.tick(6100); await turns();
    assert.equal(h.events.some(e => e.type === 'research' && e.message.includes('reconnect')), mode === 'silent');
  }
});

test('a search-only answer appears once and a cancelled search cannot replace the briefing', async t => {
  const question = 'What changed recently?';
  for (const cancel of [false, true]) {
    const result = { kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
      findings: [{ text: 'A finding', sourceIds: [] }], implications: [], uncertainties: [], sources: [] };
    let finish!: (value: typeof result) => void;
    const pending = new Promise<typeof result>(resolve => { finish = resolve; });
    const h = await setup({ output: [liveTool('search_web', { question })], overrides: { search: async () => pending } });
    t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.user(question); await turns();
    confirm(h, lastRequest(h), 'exploration'); await turns();
    assert.equal(h.requests.length, 1);
    assert.equal(h.events.filter(e => e.type === 'research').at(-1)?.stage, 'searching');
    if (cancel) h.control.act?.({ type: 'show_stories' });
    finish(result); await turns();
    assert.equal(h.events.filter(e => e.type === 'research').at(-1)?.stage, undefined);
    assert.equal(latestView(h).view, cancel ? 'stories' : 'exploration');
    assert.equal(h.events.filter(e => e.type === 'display' && e.display.research).length, cancel ? 0 : 1);
    assert.deepEqual(latestView(h).research, cancel ? null : result);
  }
});

test('a local briefing can focus its second story by saved ID after returning from detail', async t => {
  const second = catalog.items[1];
  const h = await setup({ output: [liveTool('spotlight_story', { storyId: second.id })],
    overrides: { listStories: async () => { throw new Error('Unexpected refresh'); } } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user('Go back', 'back'); await turns();
  const request = lastRequest(h);
  confirm(h, request, 'stories', { visibleStoryIds: [second.id], fullyVisibleStoryIds: [second.id],
    renderedStoryIds: catalog.items.map(item => item.id),
    visibleContent: [{ section: 'stories', kind: 'text', storyId: second.id, text: second.title }] });
  await turns();
  h.socket.user('Tell me about the second one', 'second'); await turns();
  const input = h.requests[0].input as {content: string}[];
  assert.deepEqual(JSON.parse(input[0].content).currentScreen.visibleStories, [{ storyId: second.id, number: 2, title: second.title }]);
  assert.equal(latestView(h).spotlightStoryId, second.id);
});

test('general research and analysis cannot reopen a previous article or invent a detail screen', async t => {
  for (const afterBack of [false, true]) {
    for (const tool of ['search_web', 'show_analysis']) {
      const searches: (string | undefined)[] = [];
      const h = await setup({ output: [liveTool(tool, tool === 'search_web' ? { question: 'What is new?' } :
        { title: 'Outlook', summary: 'Two alternatives', points: [], assumptions: [], signals: [] })],
        overrides: { search: async (_installation, _question, _signal, id) => {
          searches.push(id);
          return { kind: 'web_research', status: 'supported', question: 'What is new?', researchedAt: new Date().toISOString(),
            findings: [], implications: [], uncertainties: [], sources: [] };
        } } });
      t.after(() => h.control.close());
      if (afterBack) {
        h.control.selectStory(catalog.items[0].id); await turns();
        h.socket.user('go back', 'back'); await turns();
        confirm(h, lastRequest(h), 'stories'); await turns();
      }
      h.events.length = 0;
      h.socket.user('What is new?', 'ask'); await turns();
      if (!afterBack) { confirm(h, lastRequest(h), 'stories'); await turns(); }
      const input = JSON.parse((h.requests[0].input as { content: string }[])[0].content);
      assert.equal(input.display.view, 'stories');
      assert.equal(input.display.headline, undefined);
      assert.equal(input.selectionContext, undefined);
      assert.deepEqual(searches, tool === 'search_web' ? [undefined] : []);
      assert.equal(h.events.some(e => e.type === 'display' && e.display.view === 'exploration'), false);
      assert.equal(h.requests.length, 2);
    }
  }
});

test('a longer session keeps returning, scrolling and receiving the right screen after story changes', async t => {
  const h = await setup(); t.after(() => h.control.close());
  const ids = new Set<string>();
  for (let i = 0; i < 10; i++) {
    const item = catalog.items[i % 2];
    h.control.selectStory(item.id); await turns();
    for (const [n, command] of ['scroll down', 'scroll down further', 'go back to the articles', 'scroll up'].entries()) {
      h.socket.user(command, 'command-' + ids.size); await turns();
      const request = lastRequest(h);
      assert.ok(!ids.has(request.requestId));
      ids.add(request.requestId);
      assert.equal(request.scroll?.direction, n === 2 ? undefined : n === 3 ? 'up' : 'down');
      assert.equal(latestView(h).view, n < 2 ? 'exploration' : 'stories');
      assert.equal(confirm(h, request, n < 2 ? 'exploration' : 'stories', { scrollY: n < 2 ? (n + 1) * 600 : 0 }), true);
      await turns();
    }
  }
  assert.equal(ids.size, 40);
  assert.equal(h.requests.length, 0);
  assert.equal(h.events.filter(e => e.type === 'diagnostic' && e.fields.event === 'screen receipt' && e.fields.result === 'ok').length, 40);
});

async function highlightFirst(h: Harness) {
  h.control.act?.({ type: 'start_briefing' });
  await turns();
  const request = lastRequest(h);
  const focus = { storyCatalogId: request.catalog!.id, renderedStoryIds: catalog.items.map(item => item.id),
    focusedStoryId: catalog.items[0].id };
  assert.equal(confirm(h, request, 'stories', focus), true);
  await turns();
  assert.equal(latestView(h).spotlightStoryId, focus.focusedStoryId);
  return { request, focus };
}

test('a named headline still gets Astra after browsing clears focus, without guessing which story to open', async t => {
  const h = await setup(); t.after(() => h.control.close());
  await highlightFirst(h);
  h.socket.user('Let me browse', 'browse'); await turns();
  assert.equal(latestView(h).spotlightStoryId, null);
  h.socket.user('Explain the implications of the transit plan', 'by-title'); await turns();
  assert.equal(h.requests[0].model, 'gpt-6.3-astra');
  assert.equal(latestView(h).view, 'stories');
});

test('a deeper request opens and confirms the focused story before research', async t => {
  const question = 'Look up more about this story';
  const h = await setup({ output: [liveTool('search_web', { question })], overrides: {
    search: async (_installation, _question, _signal, id, deepAnalysis) => {
      assert.equal(deepAnalysis, true);
      assert.equal(id, catalog.items[0].id);
      return { kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
        findings: [{ text: 'A finding', sourceIds: [] }], implications: [], uncertainties: [], sources: [] };
    },
  } });
  t.after(() => h.control.close());
  await highlightFirst(h);
  h.socket.user(question); await turns();
  assert.equal(latestView(h).view, 'exploration');
  assert.equal(h.requests.length, 0);
  assert.equal(confirm(h, lastRequest(h), 'exploration'), true);
  await turns();
  assert.equal(h.requests.length, 2);
  assert.ok(h.requests.every(r => r.model === 'gpt-6.3-astra' && r.service_tier === 'default'));
  assert.equal(latestView(h).research?.findings[0]?.text, 'A finding');
  assert.ok(h.events.some(event => event.type === 'research' && event.busy && event.stage === 'searching'));
});

test('a numbered follow-up opens the requested story instead of the previous highlight', async t => {
  const h = await setup(); t.after(() => h.control.close());
  await highlightFirst(h);
  h.socket.user('Go deeper on story two'); await turns();
  assert.equal(latestView(h).headline?.id, catalog.items[1].id);
  assert.equal(confirm(h, lastRequest(h), 'exploration'), true);
  await turns();
  assert.equal(h.requests.length, 1);
  assert.equal(h.requests[0].model, 'gpt-6.3-astra');
});

test('asking for sources opens the focused story and confirms the sources panel', async t => {
  const h = await setup(); t.after(() => h.control.close());
  await highlightFirst(h);
  h.socket.user('Show me the sources'); await turns();
  assert.equal(latestView(h).view, 'exploration');
  assert.equal(confirm(h, lastRequest(h), 'exploration'), true); await turns();
  const sources = lastRequest(h);
  assert.equal(sources.scroll?.section, 'EvidencePanel');
  assert.equal(confirm(h, sources, 'exploration', { visibleSections: ['EvidencePanel'] }), true);
  await turns();
  assert.equal(h.requests.length, 0);
});

test('an explicit request to stay on the list does not open a story', async t => {
  const h = await setup({ output: [liveTool('choose_story', { storyId: catalog.items[0].id })] }); t.after(() => h.control.close());
  await highlightFirst(h);
  h.socket.user("Don't open this story, explain the background"); await turns();
  assert.equal(latestView(h).view, 'stories');
  assert.equal(h.requests[0].model, 'gpt-6.3-astra');
});

test('a voice scroll does not change the subject of the briefing', async t => {
  const h = await setup(); t.after(() => h.control.close());
  const { focus } = await highlightFirst(h);
  h.socket.user('Please scroll back up.'); await turns();
  const request = lastRequest(h);
  assert.equal(request.scroll?.direction, 'up');
  assert.equal(confirm(h, request, 'stories', focus), true);
  await turns();
  assert.equal(latestView(h).spotlightStoryId, focus.focusedStoryId);
});

test('ordinary questions preserve the highlight until a standalone request to browse', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup({ diagnostics: false });
  t.after(() => h.control.close());
  const { focus } = await highlightFirst(h);
  const cues = () => h.events.filter(e => e.type === 'narration').map(e => e.storyId);
  assert.deepEqual(cues(), [focus.focusedStoryId]);
  h.control.observeAudio?.({ inputActive: true, outputActive: true });
  for (const delta of ['[breath]', '[bre', 'ath]']) {
    h.socket.frame({ type: 'session.input_transcript.delta', delta, start_ms: 0, end_ms: 30 });
  }
  assert.deepEqual(cues(), [focus.focusedStoryId]);
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'And why?', start_ms: 30, end_ms: 90 });
  h.control.observeAudio?.({ inputActive: false, outputActive: false });
  t.mock.timers.tick(3000); await turns();
  assert.equal(latestView(h).spotlightStoryId, focus.focusedStoryId);
  for (const delta of ['Let me', ' read', ' some other stories']) {
    h.socket.frame({ type: 'session.input_transcript.delta', delta, start_ms: 3000, end_ms: 3100 });
  }
  assert.deepEqual(cues(), [focus.focusedStoryId]);
  t.mock.timers.tick(700); await turns();
  assert.equal(latestView(h).spotlightStoryId, null);
  assert.equal(h.requests.length, 0);
});

test('a spoken open command needs no delegation, opens the visible highlight once and waits for the phone', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  const { focus } = await highlightFirst(h);
  h.events.length = 0;
  h.socket.sent.length = 0;
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Okay, open up the story.', start_ms: 0, end_ms: 500 });
  h.socket.frame({ type: 'session.output_transcript.delta', delta: 'Okay.', start_ms: 510, end_ms: 600 });
  t.mock.timers.tick(700); await turns();
  const request = lastRequest(h);
  assert.equal(latestView(h).headline?.id, focus.focusedStoryId);
  assert.equal(latestView(h).view, 'exploration');
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 600, delegation: { id: 'late-open', target: 'client' } });
  await turns();
  assert.equal(confirm(h, request, 'exploration'), true);
  await turns();
  assert.equal(h.events.filter(e => e.type === 'story').length, 1);
  assert.equal(h.events.filter(e => e.type === 'screen_request').length, 1);
  assert.equal(h.requests.length, 0);
  assert.equal(h.socket.sent.some(e => e.type === 'session.commentary.append'), false);
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.event === 'handoff ignored'));
});

test('no visible highlight prompts for clarification without choosing an arbitrary item', async t => {
  const h = await setup(); t.after(() => h.control.close());
  const { request, focus } = await highlightFirst(h);
  h.control.observeScreen?.(snapshot(request, 'stories', { ...focus, focusedStoryId: null }), 1);
  h.socket.user('Open it'); await turns();
  assert.equal(latestView(h).view, 'stories');
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && String(e.content).includes('Which story')));
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.reason === 'no matching visible highlight'));
  assert.equal(h.requests.length, 0);
});

test('a follow-up opens the same highlighted story with one synthesis and the follow-up sources', async t => {
  const source = { id: 's01', title: 'Example report', url: 'https://example.com/article', domain: 'example.com' };
  const question = 'What is the political background?';
  const card = { title: 'The politics', summary: 'A closer look.', points: [], assumptions: [], signals: [] };
  for (const explicitTarget of [false, true]) {
    let searches = 0;
    const h = await setup({
      output: [liveTool('search_web', { question })],
      secondOutput: [liveTool('show_analysis', { ...card, ...(explicitTarget ? { storyId: catalog.items[0].id } : {}) })],
      overrides: { search: async () => {
        searches++;
        return { kind: 'web_research', status: 'supported', question, researchedAt: new Date().toISOString(),
          findings: [{ text: 'Example fact', sourceIds: [source.id] }], implications: [], uncertainties: [], sources: [source] };
      } },
    });
    t.after(() => h.control.close());
    const { focus } = await highlightFirst(h);
    h.socket.user('The politics'); await turns();
    assert.equal(latestView(h).view, 'exploration');
    assert.equal(latestView(h).headline?.id, focus.focusedStoryId);
    assert.deepEqual(latestView(h).insight, card);
    assert.deepEqual(latestView(h).research?.sources, [source]);
    assert.equal(h.events.filter(e => e.type === 'story').length, 1);
    assert.equal(searches, 1);
  }
});

test('a delayed analysis cannot open a story after a scroll removes the highlight', async t => {
  let finish!: (value: object) => void;
  const pending = new Promise<object>(resolve => { finish = resolve; });
  const h = await setup({ output: [liveTool('search_web', { question: 'What next?' })],
    secondOutput: [liveTool('show_analysis', { title: 'Example', summary: 'Analysis', points: [], assumptions: [], signals: [] })],
    overrides: { search: async () => pending } });
  t.after(() => h.control.close());
  const { request, focus } = await highlightFirst(h);
  h.socket.user('What next?'); await turns();
  assert.equal(h.control.observeScreen?.(snapshot(request, 'stories', { ...focus, focusedStoryId: null,
    visibleStoryIds: [catalog.items[1].id], fullyVisibleStoryIds: [catalog.items[1].id] }), 1), true);
  finish({ answer: 'Example answer' }); await turns();
  assert.equal(latestView(h).view, 'stories');
  assert.equal(h.events.some(e => e.type === 'story'), false);
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.reason === 'no matching visible highlight'));
});


test('numbered open uses the rendered order and waits for a phone receipt without an analyst call', async t => {
  const items = Array.from({ length: 5 }, (_, i) => ({ ...catalog.items[i % catalog.items.length], id: `fixture-${i + 1}` }));
  const h = await setup({ overrides: { listStories: async () => ({ ...catalog, items }),
    getStoryPreview: async id => items.find(item => item.id === id) ?? null,
    selectStory: async (_installation, id) => ({ headline: items.find(item => item.id === id) }) } });
  t.after(() => h.control.close());
  h.control.act?.({ type: 'start_briefing' }); await turns();
  const first = lastRequest(h);
  assert.equal(confirm(h, first, 'stories', { storyCatalogId: first.catalog!.id, renderedStoryIds: items.map(x => x.id),
    visibleStoryIds: [items[0].id], fullyVisibleStoryIds: [items[0].id], focusedStoryId: items[0].id }), true);
  await turns(); h.events.length = 0; h.socket.sent.length = 0;
  h.socket.user('Open up number five'); await turns();
  assert.equal(latestView(h).headline?.id, items[4].id);
  const request = lastRequest(h);
  assert.equal(request.scroll, undefined);
  assert.equal(h.requests.length, 0);
  assert.equal(confirm(h, request, 'exploration'), true); await turns();
  assert.equal(h.socket.sent.some(e => e.type === 'session.commentary.append'), false);
});

test('a nonexistent story number requests clarification without changing the screen', async t => {
  const h = await setup(); t.after(() => h.control.close());
  await highlightFirst(h); h.socket.sent.length = 0;
  h.socket.user('Open number twenty'); await turns();
  assert.equal(latestView(h).view, 'stories');
  assert.equal(h.events.some(e => e.type === 'story'), false);
  assert.equal(h.requests.length, 0);
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append'));
});

test('hey alone never dispatches navigation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns(); h.events.length = 0;
  h.socket.frame({ type: 'session.input_transcript.delta', delta: 'Hey', start_ms: 0, end_ms: 100 });
  t.mock.timers.tick(1200); await turns();
  assert.equal(h.events.some(e => e.type === 'screen_request'), false);
  assert.equal(h.requests.length, 0);
});

test('personalized briefing uses the locally supplied order and adapts its opening guidance', async t => {
  const order = [catalog.items[2].id, catalog.items[0].id, catalog.items[1].id];
  const h = await setup({ briefing: { mode: 'personalized', depth: 'deep', minutes: 12, order } });
  t.after(() => h.control.close());
  h.control.act?.({ type: 'start_briefing' }); await turns();
  const request = lastRequest(h);
  assert.deepEqual(request.catalog?.storyIds, order);
  assert.equal(confirm(h, request, 'stories', { storyCatalogId: request.catalog!.id, renderedStoryIds: order,
    visibleStoryIds: [order[0]], fullyVisibleStoryIds: [order[0]], focusedStoryId: order[0] }), true);
  await turns();
  const instructions = h.socket.sent.filter(e => e.type === 'session.instructions.append').map(e => String(e.content)).join(' ');
  assert.match(instructions, /deep/i);
  assert.match(instructions, /12/);
  assert.equal(latestView(h).spotlightStoryId, order[0]);
});

test('a greeting handed off from voice asks for clarification without acting on a previous story', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.events.length = 0; h.socket.sent.length = 0;
  h.socket.user('Hey.'); await turns();
  assert.equal(h.events.some(e => ['screen_request', 'story', 'display'].includes(e.type)), false);
  assert.equal(h.requests.length, 0);
  assert.ok(h.socket.sent.some(e => e.type === 'session.commentary.append' && /what would you like/i.test(String(e.content))));
});

test('a changed edition ignores stale personal ordering without dropping or adding headlines', async t => {
  const order = [catalog.items[2].id, 'stale-item', catalog.items[0].id];
  const h = await setup({ briefing: { mode: 'personalized', depth: 'quick', minutes: 1, order } });
  t.after(() => h.control.close());
  await highlightFirst(h);
  assert.deepEqual(lastRequest(h).catalog?.storyIds, catalog.items.map(item => item.id));
});

test('fragmented conversational return executes without a model handoff', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.events.length = 0;
  h.control.observeAudio?.({ inputActive: true, outputActive: false });
  const fragments = ['[breath', '] You know', ' let’s go', ' back to', ' all the', ' stories'];
  fragments.forEach((delta, i) => h.socket.frame({ type: 'session.input_transcript.delta', delta, start_ms: i * 100, end_ms: (i + 1) * 100 }));
  h.control.observeAudio?.({ inputActive: false, outputActive: false });
  h.socket.frame({ type: 'session.output_transcript.delta', delta: 'Back to all stories.', start_ms: 650, end_ms: 1000 });
  t.mock.timers.tick(1200); await turns();
  assert.equal(h.requests.length, 0);
  assert.equal(latestView(h).view, 'stories');
  const request = lastRequest(h);
  assert.equal(confirm(h, request, 'stories'), true);
  await turns();
});

test('a revised question replaces an active search, even if the old response arrives last', async t => {
  const first = 'Search for changes to the rail service';
  const revised = 'Specifically, what happens to weekend trains?';
  const result = (question: string) => ({ kind: 'web_research', status: 'supported', question,
    researchedAt: new Date().toISOString(), findings: [{ text: 'Service details', sourceIds: [] }],
    implications: [], uncertainties: [], sources: [] });
  let finish!: (value: object) => void;
  const delayed = new Promise<object>(resolve => { finish = resolve; });
  const queries: string[] = [];
  let initialSignal: AbortSignal | undefined;
  const h = await setup({ output: [liveTool('search_web', { question: first })],
    secondOutput: [liveTool('search_web', { question: revised })], overrides: {
      search: async (_id, query, signal) => {
        queries.push(query);
        if (query === first) { initialSignal = signal; return delayed; }
        return result(query);
      },
    } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user(first, 'first'); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  assert.deepEqual(queries, [first]);
  h.socket.user(revised, 'second'); await turns();
  assert.ok(initialSignal?.aborted);
  assert.deepEqual(queries, [first, revised]);
  finish(result(first)); await turns();
  assert.equal(latestView(h).research?.question, revised);
  assert.equal(h.events.filter(e => e.type === 'display' && e.display.research).length, 1);
  const stages = h.events.filter(e => e.type === 'research');
  assert.ok(stages.some(e => e.stage === 'superseded'));
  assert.ok(!stages.some(e => e.stage === 'unavailable'));
  assert.equal(stages.at(-1)?.busy, false);
});

test('failed or empty searches finish with a single honest card, without a false preparing status or a retry', async t => {
  const question = 'What changed in the rail plan?';
  for (const mode of ['reject', 'unavailable', 'empty']) {
    let calls = 0;
    const h = await setup({ output: [liveTool('search_web', { question })],
      overrides: { search: async () => {
        calls++;
        if (mode === 'reject') throw new Error('private failure');
        return { kind: 'web_research', status: mode === 'empty' ? 'partial' : 'unavailable', question,
          researchedAt: new Date().toISOString(), findings: [], implications: [], uncertainties: [], sources: [] };
      } } });
    t.after(() => h.control.close());
    h.control.selectStory(catalog.items[0].id); await turns();
    h.socket.user(question); await turns();
    confirm(h, lastRequest(h), 'exploration'); await turns();
    const statuses = h.events.filter(e => e.type === 'research');
    assert.ok(statuses.some(e => e.stage === 'unavailable'));
    assert.ok(!statuses.some(e => e.stage === 'summarizing'));
    assert.equal(statuses.at(-1)?.busy, false);
    assert.equal(latestView(h).research?.status, 'unavailable');
    assert.match(latestView(h).research!.uncertainties[0], /try again|different question/i);
    assert.equal(h.events.filter(e => e.type === 'display' && e.display.research).length, 1);
    assert.equal(calls, 1);
    assert.equal(h.requests.length, 1);
    assert.doesNotMatch(JSON.stringify([h.socket.sent, h.events]), /private failure/);
  }
});

test('a failed spoken summary still shows the validated research once', async t => {
  const question = 'Check the new weekend timetable';
  const h = await setup({ output: [liveTool('search_web', { question })], secondOutput: [],
    overrides: { search: async () => ({ kind: 'web_research', status: 'supported', question,
      researchedAt: new Date().toISOString(), findings: [{ text: 'One later train.', sourceIds: ['s01'] }],
      implications: [], uncertainties: [], sources: [{ id: 's01', title: 'Schedule', url: 'https://example.com/train', domain: 'example.com' }] }) } });
  t.after(() => h.control.close());
  h.control.selectStory(catalog.items[0].id); await turns();
  h.socket.user(question); await turns();
  confirm(h, lastRequest(h), 'exploration'); await turns();
  assert.equal(h.requests.length, 2);
  assert.equal(latestView(h).research?.findings[0].text, 'One later train.');
  assert.equal(latestView(h).research?.sources[0].id, 's01');
  assert.equal(latestView(h).insight, null);
  assert.equal(h.events.filter(e => e.type === 'display' && e.display.research).length, 1);
  assert.equal(h.events.filter(e => e.type === 'research').at(-1)?.busy, false);
});
