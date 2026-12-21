import { randomUUID } from 'node:crypto';
import type { ExplorationBackend } from './voice-tools';
import type { StoryCatalogResponse, CuratedStory } from './story-contracts';
import type { EventSnapshot } from './atlas/contracts';
import { VOICE_DATA_URL as DESTINATION } from './voice-data-url';

const LIMIT = 2_000_000;

/** One client belongs to one hosted socket. The owner token is never sent to the phone. */
export function createVoiceDataClient(identity: () => Promise<string>, fetcher: typeof fetch = fetch) {
  const ownerToken = randomUUID();
  let scope: { installationId: string; sessionId: string } | undefined;
  let released = false;
  const lifetime = new AbortController();
  let tail: Promise<unknown> = Promise.resolve();
  let selection: { headlineId: string; controller: AbortController; result: Promise<object> } | undefined;
  function serial<T>(operation: () => Promise<T>): Promise<T> {
    const job = tail.catch(() => {}).then(() => {
      if (released) throw new Error('Voice session closed');
      return operation();
    });
    tail = job;
    return job;
  }
  async function request(op: string, data: Record<string, unknown> = {}, signal?: AbortSignal, update?: (value: unknown) => void): Promise<unknown> {
    if (!scope || (released && op !== 'release')) throw new Error('Voice session not claimed');
    const payload = JSON.stringify({ ...scope, ownerToken, op, ...data });
    if (Buffer.byteLength(payload) > 16_384) throw new Error('Voice data request too large');
    const timeout = AbortSignal.timeout(op === 'claim' || op === 'release' ? 6_000 : 120_000);
    const combined = op === 'release' ? timeout : AbortSignal.any([lifetime.signal, timeout, ...(signal ? [signal] : [])]);
    const token = await Promise.race([identity(), new Promise<never>((_, reject) => {
      if (combined.aborted) reject(new Error('Voice data request canceled'));
      else combined.addEventListener('abort', () => reject(new Error('Voice data request canceled')), { once: true });
    })]);
    if (!token || combined.aborted) throw new Error('Voice data identity unavailable');
    const response = await fetcher(DESTINATION, { method: 'POST', redirect: 'error', signal: combined,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', accept: 'application/x-ndjson' }, body: payload });
    if (!response.ok || response.headers.get('content-type')?.split(';')[0].trim() !== 'application/x-ndjson' || !response.body) throw new Error('Voice data unavailable');
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '', size = 0, result: unknown, completed = false;
    function line(raw: string) {
      if (!raw.trim()) return;
      const value: unknown = JSON.parse(raw);
      if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid voice data');
      const object = value as Record<string, unknown>;
      if (completed || Object.keys(object).length !== 1) throw new Error('Invalid voice data');
      if ('update' in object) { update?.(object.update); return; }
      if ('error' in object) throw new Error('Voice data unavailable');
      if (!('result' in object)) throw new Error('Invalid voice data');
      result = object.result; completed = true;
    }
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.byteLength;
        if (size > LIMIT) throw new Error('Voice data response too large');
        buffer += decoder.decode(part.value, { stream: true });
        const lines = buffer.split('\n'); buffer = lines.pop() ?? '';
        for (const item of lines) line(item);
      }
      buffer += decoder.decode();
      if (buffer.trim()) line(buffer);
      if (!completed) throw new Error('Incomplete voice data');
      return result;
    } finally { await reader.cancel().catch(() => {}); reader.releaseLock(); }
  }
  const checkScope = (installationId: string) => { if (!scope || scope.installationId !== installationId) throw new Error('Voice session mismatch'); };
  const exploration: ExplorationBackend = {
    listStories: async (signal, onUpdate) => await request('listStories', {}, signal, value => onUpdate?.(value as StoryCatalogResponse)) as StoryCatalogResponse,
    getStoryPreview: async (headlineId, signal) => await request('getStoryPreview', { headlineId }, signal) as CuratedStory | null,
    selectStory: (installationId, headlineId, signal, onResearch) => {
      checkScope(installationId);
      if (selection?.headlineId === headlineId) return selection.result;
      selection?.controller.abort();
      const controller = new AbortController();
      const combined = signal ? AbortSignal.any([signal, controller.signal]) : controller.signal;
      const result = serial(async () => await request('selectStory', { headlineId }, combined, value => onResearch?.(value as EventSnapshot)) as object);
      selection = { headlineId, controller, result };
      void result.finally(() => { if (selection?.result === result) selection = undefined; }).catch(() => {});
      return result;
    },
    search: async (installationId, question, signal, expectedHeadlineId, deepAnalysis) => { checkScope(installationId); return await serial(async () => await request('search', { question, expectedHeadlineId, deepAnalysis }, signal) as object); },
    execute: async (installationId, name, args, signal, expectedHeadlineId) => { checkScope(installationId); return await serial(async () => await request('execute', { name, args, expectedHeadlineId }, signal) as object); },
  };
  return { exploration, async claim(installationId: string, sessionId: string, canExtend: boolean) {
    if (scope) throw new Error('Voice session already claimed');
    scope = { installationId, sessionId };
    if (await request('claim', { canExtend }) !== true) { scope = undefined; return null; }
    return async () => {
      released = true;
      lifetime.abort();
      await tail.catch(() => {});
      if (await request('release') !== true) throw new Error('Voice release unconfirmed');
    };
  } };
}
