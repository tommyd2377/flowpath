import assert from 'node:assert/strict';
import test from 'node:test';
import { createInterviewControl, runInterviewTurn } from '../lib/briefing-interview';
import { FakeLiveSocket, flushLive } from './helpers/live-fixture';
import type WebSocket from 'ws';

test('interview proposes only a validated profile for phone confirmation', async () => {
  const drafts: unknown[] = [];
  const response = await runInterviewTurn({ apiKey: 'synthetic', signal: new AbortController().signal, transcripts: [], onUsage() {}, onDraft: draft => drafts.push(draft),
    fetch: async () => Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify({ interests: ['science'], depth: 'deep', minutes: 10 }) }] }) });
  assert.equal(drafts.length, 1);
  assert.deepEqual(drafts[0], { name: '', background: '', region: '', interests: ['science'], depth: 'deep', minutes: 10, perspective: '' });
  assert.match(response.text, /review/i);
});

test('invalid profile cannot reach the phone', async () => {
  const drafts: unknown[] = [];
  await runInterviewTurn({ apiKey: 'synthetic', signal: new AbortController().signal, transcripts: [], onUsage() {}, onDraft: draft => drafts.push(draft),
    fetch: async () => Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: JSON.stringify({ minutes: 300 }) }] }) });
  assert.equal(drafts.length, 0);
});

test('manual finish proposes one draft without a model delegation', async () => {
  const socket = new FakeLiveSocket();
  const events: string[] = [];
  let calls = 0;
  const control = createInterviewControl({ apiKey: 'synthetic', callId: 'fixture', installationId: 'fixture', onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async () => { calls++; return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: '{}' }] }); },
  });
  control.subscribe(event => events.push(event.type));
  socket.open(); await control.ready;
  control.interview?.('start_interview');
  control.interview?.('finish_interview');
  control.interview?.('finish_interview');
  await flushLive(); await flushLive();
  assert.equal(calls, 1);
  assert.equal(events.filter(event => event === 'briefing_draft').length, 1);
  assert.equal(events.includes('diagnostic'), false);
  await control.close();
});

test('correcting an answer during review invalidates the previous draft and permits another review', async t => {
  const socket = new FakeLiveSocket();
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  let calls = 0;
  const events: string[] = [];
  const control = createInterviewControl({ apiKey: 'synthetic', callId: 'fixture', installationId: 'fixture', onFatal() {},
    socketFactory: () => socket as unknown as WebSocket,
    fetch: async (_url, init) => {
      assert.deepEqual(JSON.parse(String(init?.body)).tool_choice, { type: 'function', name: 'propose_profile' });
      if (++calls === 1) await blocked;
      return Response.json({ status: 'completed', output: [{ type: 'function_call', name: 'propose_profile', call_id: 'fixture', arguments: '{}' }] });
    },
  });
  t.after(() => control.close());
  control.subscribe(event => events.push(event.type === 'research' ? String(event.busy) : event.type));
  socket.open(); await control.ready;
  assert.throws(() => control.interview?.('finish_interview'));
  control.interview?.('start_interview');
  control.interview?.('finish_interview');
  control.observeAudio?.({ inputActive: true, outputActive: false });
  release(); await flushLive(); await flushLive();
  assert.equal(events.includes('briefing_draft'), false);
  assert.equal(events.at(-1), 'false');
  control.observeAudio?.({ inputActive: false, outputActive: false });
  control.interview?.('finish_interview');
  await flushLive(); await flushLive();
  assert.equal(events.filter(event => event === 'briefing_draft').length, 1);
});
