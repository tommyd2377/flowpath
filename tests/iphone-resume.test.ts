import assert from 'node:assert/strict';
import test from 'node:test';
import type WebSocket from 'ws';
import { createRealtimeControl } from '../lib/realtime-control';
import { FIXTURE_HEADLINES, type StoryCatalogResponse } from '../lib/story-contracts';
import type { VoiceStatus } from '../lib/voice-tools';
import type { ScreenRequest, ScreenSnapshot } from '../lib/screen-contracts';
import { FakeLiveSocket, flushLive, liveAnswer } from './helpers/live-fixture';

const catalog: StoryCatalogResponse = {
  ok: true, curated: true, fetchedAt: '2026-09-11T00:00:00Z', stale: false, warning: null,
  items: FIXTURE_HEADLINES.map(headline => ({ ...headline, summary: headline.title, whyItMatters: 'A possible development.', scope: 'both', headlines: [headline], contextSources: [] })),
};
const flush = async () => { await flushLive(); await flushLive(); };

async function setup(timeout?: number) {
  const socket = new FakeLiveSocket();
  const events: VoiceStatus[] = [];
  const requests: Record<string, unknown>[] = [];
  const continuation = {
    history: [
      { role: 'user' as const, text: 'Explain the trade agreement' },
      { role: 'assistant' as const, text: 'The agreement is under negotiation.' },
    ],
    focusedStoryId: catalog.items[1].id,
    resume: true as const,
    answer: { storyId: catalog.items[1].id, insight: { title: 'Trade', summary: 'A 3% rate was proposed.', points: [], assumptions: [], signals: [] } },
  };
  const control = createRealtimeControl({
    callId: 'live_fixture', apiKey: 'synthetic', installationId: 'fixture', singleCard: true,
    continuation, idleTimeoutMs: timeout, onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async (_url, init) => {
      requests.push(JSON.parse(String(init?.body)));
      return Response.json({ status: 'completed', output: [liveAnswer('Grounded answer.')] });
    },
    exploration: { listStories: async () => catalog,
      getStoryPreview: async id => catalog.items.find(item => item.id === id) ?? null,
      selectStory: async (_installation, id) => ({ headline: FIXTURE_HEADLINES.find(item => item.id === id) }),
      search: async () => ({ answer: 'Finding.' }), execute: async () => ({ status: 'ready' }) },
  });
  control.subscribe(event => events.push(event));
  socket.open(); await control.ready;
  return { socket, events, requests, control, continuation };
}

test('continuing a conversation keeps the selected headline and avoids an opening briefing', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.act?.({ type: 'start_briefing' }); await flush();
  const published = h.events.findLast(event => event.type === 'display');
  assert.ok(published?.type === 'display');
  assert.equal(published.display.view, 'stories');
  assert.equal(published.display.spotlightStoryId, h.continuation.focusedStoryId);
  assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 0);
  h.socket.user('What were we discussing?', 'followup'); await flush();
  const pending = h.events.findLast(event => event.type === 'screen_request') as ScreenRequest | undefined;
  if (pending) {
    const screen: ScreenSnapshot = { contextKey: pending.contextKey, view: 'stories', width: 390, height: 844, scrollY: 0,
      atTop: true, atBottom: false, hidden: false, visibleStoryIds: [h.continuation.focusedStoryId],
      fullyVisibleStoryIds: [h.continuation.focusedStoryId], focusedStoryId: h.continuation.focusedStoryId,
      visibleSections: ['stories'], availableSections: ['stories'], storyCatalogId: pending.catalog?.id };
    h.control.reportScreen?.({ requestId: pending.requestId, outcome: 'ok', screen }); await flush();
  }
  assert.match(JSON.stringify(h.requests), /Explain the trade agreement/);
  assert.match(JSON.stringify(h.requests), /agreement is under negotiation/);
});

test('session-limit close emits a distinct reason', async () => {
  const h = await setup();
  await h.control.close('Limit', 'session_limit');
  const event = h.events.findLast(item => item.type === 'ended');
  assert.ok(event?.type === 'ended');
  assert.equal(event.reason, 'session_limit');
});

test('resuming an open story restores it without another introduction', async t => {
  const h = await setup(); t.after(() => h.control.close());
  h.control.selectStory(h.continuation.focusedStoryId, true); await flush();
  const view = h.events.findLast(event => event.type === 'display');
  assert.ok(view?.type === 'display');
  assert.equal(view.display.view, 'exploration');
  assert.equal(view.display.headline?.id, h.continuation.focusedStoryId);
  assert.deepEqual(view.display.insight, h.continuation.answer.insight);
  assert.equal(h.socket.sent.filter(event => event.type === 'session.commentary.append').length, 0);
  h.socket.user('What rate was on that card?', 'followup'); await flush();
  const pending = h.events.findLast(event => event.type === 'screen_request') as ScreenRequest;
  h.control.reportScreen?.({ requestId: pending.requestId, outcome: 'ok', screen: {
    contextKey: pending.contextKey, view: 'exploration', width: 390, height: 844, scrollY: 0,
    atTop: true, atBottom: false, hidden: false, visibleStoryIds: [], fullyVisibleStoryIds: [],
    visibleSections: ['ConversationInsight'], availableSections: ['StoryOverview', 'ConversationInsight'],
  } }); await flush();
  assert.match(JSON.stringify(h.requests), /A 3% rate was proposed/);
});

test('provider failure emits a distinct reason', async () => {
  const h = await setup();
  h.socket.terminate(); await flush();
  const event = h.events.findLast(item => item.type === 'ended');
  assert.ok(event?.type === 'ended');
  assert.equal(event.reason, 'provider');
});

test('idle closure emits a distinct reason', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'], now: 1_000_000 });
  const h = await setup(1000);
  t.mock.timers.tick(1001); await flush();
  const event = h.events.findLast(item => item.type === 'ended');
  assert.ok(event?.type === 'ended');
  assert.equal(event.reason, 'idle');
});
