import { randomUUID } from 'node:crypto';
import type { WebSocket, RawData } from 'ws';
import { z } from 'zod';
import type { createSessionService } from './session-server';
import type { GenerationCacheRepository } from './atlas/server/generation-cache';
import { SESSION_SECONDS } from './session-config';
import { BriefingGuidanceSchema } from './briefing-guidance';
import { VoiceContinuationSchema } from './voice-continuation';

export const HOSTED_CONNECTION_MS = SESSION_SECONDS * 1000;
export const MAX_HOSTED_CONNECTION_MS = 2 * HOSTED_CONNECTION_MS;
const Frame = z.object({
  id: z.string().uuid(),
  operation: z.enum(['GET', 'POST', 'DELETE', 'STORY', 'ACTION', 'SCREEN', 'EVENTS', 'EXTEND']),
  sessionId: z.string().uuid(),
  installationId: z.string().uuid(),
  voice: z.string().regex(/^[a-z]{1,20}$/).optional(),
  captions: z.boolean().optional(),
  newsMode: z.literal('single_card').optional(),
  storyLimit: z.union([z.literal(20), z.literal(30)]).optional(),
  diagnostics: z.boolean().optional(),
  briefing: BriefingGuidanceSchema.optional(),
  continuation: VoiceContinuationSchema.optional(),
  body: z.string().max(32_768).optional(),
}).strict().refine(frame => !frame.briefing || (frame.operation === 'POST' && frame.newsMode === 'single_card'))
  .refine(frame => !frame.storyLimit || (frame.operation === 'POST' && frame.newsMode === 'single_card'))
  .refine(frame => !frame.continuation || (frame.operation === 'POST' && frame.newsMode === 'single_card' && frame.briefing?.mode !== 'interview'));
const Cancel = z.object({ cancel: z.string().uuid() }).strict();
type Service = ReturnType<typeof createSessionService>;
type LeaseRepository = Pick<GenerationCacheRepository, 'acquireLease' | 'releaseLease'>;

// Track only this session for exploration routing and duplicate-ID protection.
// Other visitors and fresh sessions never compete for the same lease.
export async function claimHostedSession(repository: LeaseRepository, installationId: string, sessionId: string, now = Date.now(), canExtend = false) {
  const ownerToken = randomUUID();
  const key = `hosted-installation:${installationId}:${sessionId}`;
  const limit = canExtend ? MAX_HOSTED_CONNECTION_MS : HOSTED_CONNECTION_MS;
  const active = await repository.acquireLease({ key, ownerToken, now, ttlMs: limit + 30_000 });
  if (!active) return null;
  return () => repository.releaseLease(key, ownerToken);
}

export function serveHostedSession(socket: WebSocket, options: {
  origin: string;
  service: Service;
  claim: (installationId: string, sessionId: string, canExtend: boolean) => Promise<(() => Promise<void>) | null>;
  lifetimeMs?: number;
}) {
  const { service, origin } = options;
  const pending = new Map<string, AbortController>();
  const jobs = new Set<Promise<void>>();
  const seen = new Set<string>();
  let identity: { sessionId: string; installationId: string } | undefined;
  let postStarted = false;
  let eventsStarted = false;
  let continuity = false;
  let eventStreamId: string | undefined;
  let closing = false;
  let release: (() => Promise<void>) | undefined;
  let startJob: Promise<void> | undefined;
  let finished!: () => void;
  const done = new Promise<void>(resolve => { finished = resolve; });
  const send = (value: object) => {
    if (!closing && socket.readyState === 1) {
      if (socket.bufferedAmount > 2_000_000) { socket.close(1008, 'Slow connection'); void close(); return; }
      socket.send(JSON.stringify(value));
    }
  };
  const startedAt = Date.now();
  const lifetime = options.lifetimeMs ?? HOSTED_CONNECTION_MS;
  let canExtend = lifetime >= MAX_HOSTED_CONNECTION_MS;
  let deadline = startedAt + Math.min(lifetime, HOSTED_CONNECTION_MS);
  let timer = setTimeout(expire, deadline - startedAt);
  function expire() {
    // The hosted socket can expire before the provider's later session timer.
    if (continuity && eventStreamId) {
      const event = { type: 'ended', message: 'This voice session reached its time limit.', reason: 'session_limit' };
      send({ id: eventStreamId, chunk: 'data: ' + JSON.stringify(event) + '\n\n' });
    }
    socket.close(1000, 'Session limit');
    void close();
  }
  const setupTimer = setTimeout(() => { if (!postStarted) { socket.close(1000, 'Connection expired'); void close(); } }, 35_000);
  let pong = true;
  const heartbeat = setInterval(() => {
    if (!pong) { socket.terminate(); void close(); return; }
    pong = false;
    socket.ping();
  }, 20_000);
  socket.on('pong', () => { pong = true; });

  async function close() {
    if (closing) return done;
    closing = true;
    clearTimeout(timer); clearTimeout(setupTimer); clearInterval(heartbeat);
    for (const controller of pending.values()) controller.abort();
    await Promise.allSettled([...jobs]);
    try {
      const cleaned = await service.shutdown();
      if (cleaned) await release?.();
    } catch { /* Retain the durable lease if cleanup could not be confirmed. */ }
    finally { finished(); }
    return done;
  }

  async function handle(frame: z.infer<typeof Frame>, controller: AbortController) {
    const { id, operation } = frame;
    try {
      if (operation === 'EXTEND') {
        const now = Date.now();
        const remainingMs = startedAt + MAX_HOSTED_CONNECTION_MS - now;
        // Commit both timers synchronously. Late, duplicate and cross-call
        // requests must never open another call or reset the usage counters.
        if (Object.keys(frame).length !== 4 || !canExtend || !release || now < deadline - 30_000 || now >= deadline
            || !service.extendHostedSession(frame.sessionId, frame.installationId, remainingMs)) {
          send({ id, status: 409, body: '{"error":"This session cannot be extended."}' });
          return;
        }
        canExtend = false;
        deadline = startedAt + MAX_HOSTED_CONNECTION_MS;
        clearTimeout(timer);
        timer = setTimeout(expire, remainingMs);
        send({ id, status: 200, body: JSON.stringify({ ok: true, extended: true, remainingMs }) });
        return;
      }
      if (operation === 'POST') {
        if (postStarted) { send({ id, status: 409, body: '{"error":"This connection already started a conversation."}' }); return; }
        postStarted = true;
        clearTimeout(setupTimer);
        continuity = !!frame.continuation;
        canExtend = canExtend && frame.newsMode === 'single_card' && frame.briefing?.mode !== 'interview';
        release = (await options.claim(frame.installationId, frame.sessionId, canExtend)) ?? undefined;
        if (!release) { send({ id, status: 409, body: '{"error":"This voice session is already open. Refresh the page to start a fresh session."}' }); return; }
      }
      // A canceled handshake can still be waiting for its provider ID. Its job
      // must finish cleanup before DELETE confirms that a restart is safe.
      if (operation === 'DELETE') { canExtend = false; await startJob; }
      if (closing || controller.signal.aborted) return;
      if (operation === 'EVENTS') {
        if (eventsStarted) { send({ id, status: 409, body: '{"error":"The event stream is already open."}' }); return; }
        eventsStarted = true;
      }
      const method = ['GET', 'EVENTS'].includes(operation) ? 'GET' : operation === 'DELETE' ? 'DELETE' : 'POST';
      const headers = {
        origin, host: new URL(origin).host,
        'x-voice-session': frame.sessionId, 'x-voice-installation': frame.installationId,
        ...(operation === 'POST' && frame.voice ? { 'x-news-voice': frame.voice } : {}),
        ...(operation === 'POST' && frame.captions ? { 'x-news-captions': 'true' } : {}),
        ...(operation === 'POST' && frame.newsMode === 'single_card' ? { 'x-news-mode': 'single_card' } : {}),
        ...(operation === 'POST' && frame.storyLimit ? { 'x-news-story-limit': String(frame.storyLimit) } : {}),
        ...(operation === 'POST' && frame.newsMode === 'single_card' && frame.briefing?.mode !== 'interview' && frame.diagnostics ? { 'x-news-diagnostics': 'true' } : {}),
        ...(operation === 'POST' && frame.newsMode === 'single_card' && frame.briefing ? { 'x-news-briefing': JSON.stringify(frame.briefing) } : {}),
        'content-type': operation === 'POST' ? 'application/sdp' : 'application/json',
      };
      const request = new Request(`${origin}/api/session`, {
        method, headers, signal: controller.signal,
        ...(method === 'POST' ? { body: frame.body ?? '' } : {}),
      });
      const response = operation === 'POST'
        ? await service.POST(request, frame.continuation)
        : await service[operation](request);
      // Release admission before acknowledging a confirmed hangup, rather than
      // making the next connection race this WebSocket's close event.
      if (operation === 'DELETE' && response.ok) {
        if (!await service.shutdown()) {
          send({ id, status: 502, body: '{"error":"The previous voice connection could not be closed. Wait for the session limit before reconnecting."}' });
          return;
        }
        await release?.(); release = undefined;
      }
      if (operation !== 'EVENTS' || !response.ok || !response.body) {
        let body = await response.text();
        if (operation === 'GET' && response.ok) {
          try {
            const value = JSON.parse(body);
            if (value && typeof value === 'object' && !Array.isArray(value)) {
              body = JSON.stringify({ ...value, remainingMs: Math.max(0, deadline - Date.now()),
                ...(canExtend && value.ready ? { canExtend: true } : {}) });
            }
          } catch { /* Preserve the service response when it is not JSON. */ }
        }
        send({ id, status: response.status, headers: Object.fromEntries(response.headers), body });
        return;
      }
      eventStreamId = id;
      send({ id, status: response.status, headers: Object.fromEntries(response.headers), stream: true });
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      try {
        while (!closing && !controller.signal.aborted) {
          const chunk = await reader.read();
          if (chunk.done) break;
          send({ id, chunk: decoder.decode(chunk.value, { stream: true }) });
        }
        send({ id, end: true });
      } finally { eventStreamId = undefined; await reader.cancel().catch(() => {}); reader.releaseLock(); }
    } catch {
      send({ id, status: 503, body: '{"error":"The hosted connection is temporarily unavailable."}' });
    }
  }

  socket.on('message', (raw: RawData, binary: boolean) => {
    if (closing) return;
    let data: unknown;
    try { if (binary || raw.toString().length > 65_536) throw new Error(); data = JSON.parse(raw.toString()); }
    catch { socket.close(1008, 'Invalid request'); void close(); return; }
    const cancel = Cancel.safeParse(data);
    if (cancel.success) { pending.get(cancel.data.cancel)?.abort(); return; }
    const parsed = Frame.safeParse(data);
    if (!parsed.success) { socket.close(1008, 'Invalid request'); void close(); return; }
    const frame = parsed.data;
    if (seen.has(frame.id)) return; // An RPC is never executed twice.
    if (seen.size >= 4096 || pending.size >= 16 || (identity && (identity.sessionId !== frame.sessionId || identity.installationId !== frame.installationId))) {
      socket.close(1008, 'Connection limit'); void close(); return;
    }
    identity ??= { sessionId: frame.sessionId, installationId: frame.installationId };
    seen.add(frame.id);
    const controller = new AbortController();
    pending.set(frame.id, controller);
    const job = handle(frame, controller).finally(() => { pending.delete(frame.id); jobs.delete(job); });
    if (frame.operation === 'POST' && !startJob) startJob = job;
    jobs.add(job);
  });
  socket.on('close', () => { void close(); });
  socket.on('error', () => { socket.terminate(); void close(); });
  return done;
}
