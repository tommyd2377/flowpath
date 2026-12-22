import { z } from 'zod';
import { randomUUID } from 'node:crypto';
import { HOSTED_CONNECTION_MS, MAX_HOSTED_CONNECTION_MS } from './hosted-session';
import type { GenerationCacheRepository } from './atlas/server/generation-cache';
import type { explorationService } from './exploration-server';

const uuid = z.string().uuid();
const headline = z.string().min(8).max(64);
const base = { installationId: uuid, sessionId: uuid, ownerToken: uuid };
const requestSchema = z.discriminatedUnion('op', [
  z.object({ ...base, op: z.literal('claim'), canExtend: z.boolean() }).strict(),
  z.object({ ...base, op: z.literal('release') }).strict(),
  z.object({ ...base, op: z.literal('listStories') }).strict(),
  z.object({ ...base, op: z.literal('getStoryPreview'), headlineId: headline }).strict(),
  z.object({ ...base, op: z.literal('selectStory'), headlineId: headline }).strict(),
  z.object({ ...base, op: z.literal('search'), question: z.string().trim().min(1).max(1200), expectedHeadlineId: headline.optional(), deepAnalysis: z.boolean().optional() }).strict(),
  z.object({ ...base, op: z.literal('execute'), name: z.string().min(1).max(80), args: z.record(z.string(), z.unknown()), expectedHeadlineId: headline.optional() }).strict(),
]);

type Dependencies = {
  verify: (request: Request) => Promise<boolean>;
  repository: Pick<GenerationCacheRepository, 'acquireLease' | 'hasOwnedLease' | 'releaseLease'>;
  exploration: typeof explorationService;
  hosted: boolean;
  now?: () => number;
  wait?: (milliseconds: number) => Promise<void>;
};

export async function handleVoiceData(request: Request, deps: Dependencies): Promise<Response> {
  if (!deps.hosted || new URL(request.url).host !== 'flowpathapp.com' || !await deps.verify(request)) {
    return new Response(null, { status: 403 });
  }
  if (!request.headers.get('content-type')?.toLowerCase().startsWith('application/json') ||
      Number(request.headers.get('content-length') ?? 0) > 16_384 || !request.body) return new Response(null, { status: 400 });
  const reader = request.body.getReader();
  let size = 0;
  const chunks: Uint8Array[] = [];
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > 16_384) { await reader.cancel(); return new Response(null, { status: 413 }); }
      chunks.push(chunk.value);
    }
  } catch { return new Response(null, { status: 400 }); }
  let parsed: z.infer<typeof requestSchema>;
  try {
    const bytes = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
    parsed = requestSchema.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
  } catch { return new Response(null, { status: 400 }); }
  const { installationId, sessionId, ownerToken } = parsed;
  const key = `hosted-installation:${installationId}:${sessionId}`;
  const encoder = new TextEncoder();
  // The voice relay may close its response reader before the host reports
  // an aborted request. Propagate either signal without releasing a live lease early.
  const disconnected = new AbortController();
  const signal = AbortSignal.any([request.signal, disconnected.signal]);
  const stream = new ReadableStream({
    cancel() { disconnected.abort(); },
    async start(controller) {
      const write = (value: object) => { try { controller.enqueue(encoder.encode(JSON.stringify(value) + '\n')); } catch { /* Client disconnected. */ } };
      try {
        let result: unknown;
        if (parsed.op === 'claim') {
          result = await deps.repository.acquireLease({ key, ownerToken, now: Date.now(), ttlMs: (parsed.canExtend ? MAX_HOSTED_CONNECTION_MS : HOSTED_CONNECTION_MS) + 30_000 });
        } else if (parsed.op === 'release') {
          await deps.repository.releaseLease(key, ownerToken);
          result = true;
        } else {
          if (!await deps.repository.hasOwnedLease(key, ownerToken, Date.now())) throw new Error();
          const stateful = parsed.op === 'selectStory' || parsed.op === 'search' || parsed.op === 'execute';
          const lockKey = `hosted-voice-operation:${installationId}`;
          const lockOwner = randomUUID();
          let locked = false;
          try {
            if (stateful) {
              const now = deps.now ?? Date.now;
              const wait = deps.wait ?? (milliseconds => new Promise<void>(resolve => setTimeout(resolve, milliseconds)));
              // A canceled search can still be releasing its lease remotely.
              const started = now();
              const deadline = started + (parsed.op === 'search' ? 15_000 : 4_000);
              while (!signal.aborted && now() < deadline) {
                locked = await deps.repository.acquireLease({ key: lockKey, ownerToken: lockOwner, now: now(), ttlMs: 330_000 });
                if (locked) break;
                // Back off during long cleanup to bound database traffic.
                const elapsed = now() - started;
                await wait(Math.min(elapsed < 1_000 ? 100 : 500, Math.max(0, deadline - now())));
              }
              if (!locked || signal.aborted || !await deps.repository.hasOwnedLease(key, ownerToken, now())) throw new Error();
              signal.throwIfAborted();
            }
            switch (parsed.op) {
              case 'listStories': result = await deps.exploration.listStories(signal, update => write({ update })); break;
              case 'getStoryPreview': result = await deps.exploration.getStoryPreview(parsed.headlineId, signal); break;
              case 'selectStory': result = await deps.exploration.selectStory(installationId, parsed.headlineId, signal, update => write({ update })); break;
              case 'search': result = await deps.exploration.search(installationId, parsed.question, signal, parsed.expectedHeadlineId, parsed.deepAnalysis); break;
              case 'execute': result = await deps.exploration.execute(installationId, parsed.name, parsed.args, signal, parsed.expectedHeadlineId); break;
            }
          } finally {
            if (locked) await deps.repository.releaseLease(lockKey, lockOwner);
          }
        }
        write({ result: result ?? null });
      } catch { write({ error: true }); }
      try { controller.close(); } catch { /* Already canceled. */ }
    },
  });
  return new Response(stream, { headers: { 'Content-Type': 'application/x-ndjson', 'Cache-Control': 'no-store' } });
}
