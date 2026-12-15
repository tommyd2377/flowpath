import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import type WebSocket from 'ws';
import { createRealtimeControl } from '../lib/realtime-control';
import { FIXTURE_HEADLINES } from '../lib/story-contracts';
import type { VoiceStatus } from '../lib/voice-tools';
import { FakeLiveSocket, flushLive, liveAnswer } from './helpers/live-fixture';

async function setup(singleCard = true) {
  const socket = new FakeLiveSocket();
  const events: VoiceStatus[] = [];
  const control = createRealtimeControl({
    callId: 'fixture', apiKey: 'synthetic', installationId: 'fixture', singleCard, diagnostics: true,
    onFatal() {}, socketFactory: () => socket as unknown as WebSocket,
    fetch: async () => Response.json({ status: 'completed', output: [liveAnswer()] }),
    exploration: {
      getStoryPreview: async id => {
        const item = FIXTURE_HEADLINES.find(item => item.id === id);
        return item ? { ...item, summary: item.title, scope: 'both', whyItMatters: 'Example', headlines: [item], contextSources: [] } : null;
      },
      selectStory: async (_installation, id) => ({ headline: FIXTURE_HEADLINES.find(item => item.id === id) }),
      search: async () => ({ answer: 'fixture' }), execute: async () => ({ status: 'ready' }),
    },
  });
  control.subscribe(event => events.push(event));
  socket.open(); await control.ready;
  return { socket, events, control };
}

function fragment(socket: FakeLiveSocket, role: 'input' | 'output', delta: string, start: number) {
  socket.frame({ type: `session.${role}_transcript.delta`, delta, start_ms: start, end_ms: start + 100 });
}
const settle = async (t: TestContext) => { t.mock.timers.tick(1200); await flushLive(); };

test('interrupted return request executes without delegation and ignores a late delegation', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(FIXTURE_HEADLINES[0].id); await flushLive();
  h.events.length = 0;
  fragment(h.socket, 'input', 'All right, go back to all the', 0);
  fragment(h.socket, 'output', 'Mm-h', 100);
  fragment(h.socket, 'output', 'mm.', 180);
  fragment(h.socket, 'input', ' stories', 200);
  await settle(t);
  assert.equal(h.events.filter(e => e.type === 'screen_request').length, 1);
  const request = h.events.findLast(e => e.type === 'screen_request');
  assert.ok(request?.type === 'screen_request');
  h.control.reportScreen?.({ requestId: request.requestId, outcome: 'ok', screen: {
    contextKey: request.contextKey, view: 'stories', width: 390, height: 844, scrollY: 0, atTop: true,
    atBottom: false, hidden: false, visibleStoryIds: [FIXTURE_HEADLINES[0].id],
    fullyVisibleStoryIds: [FIXTURE_HEADLINES[0].id], visibleSections: ['stories'], availableSections: ['stories'],
  } });
  await flushLive();
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 300, delegation: { id: 'late', target: 'client' } });
  await settle(t);
  assert.equal(h.events.filter(e => e.type === 'screen_request').length, 1);
});

test('negations, ordinary web sessions, and closed sessions do not issue fallback commands', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  for (const singleCard of [true, false]) {
    const h = await setup(singleCard); t.after(() => h.control.close());
    h.control.selectStory(FIXTURE_HEADLINES[0].id); await flushLive(); h.events.length = 0;
    fragment(h.socket, 'input', singleCard ? 'Do not scroll down' : 'scroll down', 0);
    await settle(t);
    assert.equal(h.events.filter(e => e.type === 'screen_request').length, 0);
    fragment(h.socket, 'input', 'scroll down', 3000);
    await h.control.close(); await settle(t);
    assert.equal(h.events.filter(e => e.type === 'screen_request').length, 0);
  }
});

test('an older delayed handoff does not claim the beginning of a new utterance', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(FIXTURE_HEADLINES[0].id); await flushLive();
  fragment(h.socket, 'input', 'scroll down', 100);
  await settle(t);
  fragment(h.socket, 'input', 'scroll', 2300);
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 300, delegation: { id: 'prior', target: 'client' } });
  await flushLive();
  fragment(h.socket, 'input', ' up', 2500);
  await settle(t);
  const requests = h.events.flatMap(e => e.type === 'screen_request' ? [e.scroll?.direction] : []);
  assert.deepEqual(requests, ['down', 'up']);
});

test('the fallback waits for quiet, and changes to the request or manual navigation cancel it', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(FIXTURE_HEADLINES[0].id); await flushLive();
  h.control.observeAudio?.({ inputActive: true, outputActive: true });
  fragment(h.socket, 'input', 'Scroll down', 0);
  await settle(t);
  fragment(h.socket, 'input', ' and explain the first paragraph', 400);
  h.control.observeAudio?.({ inputActive: false, outputActive: true });
  await settle(t);
  fragment(h.socket, 'input', 'go back', 3000);
  h.control.selectStory(FIXTURE_HEADLINES[1].id);
  await settle(t);
  assert.equal(h.events.some(e => e.type === 'screen_request'), false);
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.reason === 'user still speaking'));
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.reason === 'manual story selection'));
});

test('a fresh handoff just before the next transcript still routes a follow-up question', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(FIXTURE_HEADLINES[0].id); await flushLive();
  fragment(h.socket, 'input', 'scroll down', 0);
  await settle(t);
  h.socket.frame({ type: 'session.delegation.created', offset_ms: 2500, delegation: { id: 'question', target: 'client' } });
  fragment(h.socket, 'input', 'What does that mean?', 2400);
  await settle(t);
  assert.ok(h.events.some(e => e.type === 'diagnostic' && e.fields.event === 'speech routed' && e.fields.action === 'analyst'));
  assert.equal(h.events.filter(e => e.type === 'screen_request' && e.scroll).length, 1);
});
