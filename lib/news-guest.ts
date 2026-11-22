import { createHash, randomBytes } from 'node:crypto';
import { localRequest } from './local-request';
import type { GenerationCacheRepository } from './atlas/server/generation-cache';

const GUEST = '__Host-flowpath_news_guest';
const DAY = 86_400_000;
export const NEWS_VOICE_STARTS_PER_DAY = 8;
export const NEWS_VOICE_STARTS_PER_MONTH = 60;
const headers = { 'Cache-Control': 'private, no-store' };
type LeaseStore = Pick<GenerationCacheRepository, 'reserveNewsVoiceStart'>;

export function readNewsGuest(request: Request): string | undefined {
  const prefix = GUEST + '=';
  const values = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(prefix)).map(part => part.slice(prefix.length));
  return values.length === 1 && /^[a-f0-9]{64}$/.test(values[0]) ? values[0] : undefined;
}

export function prepareNewsGuest(request: Request, environment: NodeJS.ProcessEnv = process.env) {
  if (environment.VERCEL !== '1' || !localRequest(request, true, environment)) {
    return Response.json({ error: 'Only same-origin hosted requests are allowed.' }, { status: 403, headers });
  }
  const existing = readNewsGuest(request);
  if (existing) return new Response(null, { status: 204, headers });
  const id = randomBytes(32).toString('hex');
  return new Response(null, { status: 204, headers: {
    ...headers,
    'Set-Cookie': `${GUEST}=${id}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=2592000`,
  } });
}

/** Only called after validating an actual provider start. All starts consume their
 * place conservatively, even if provider setup ambiguously fails. A cookie is not
 * proof of a person: only the aggregate limits bound starts after cookie clearing. */
export async function reserveNewsVoice(store: () => LeaseStore, guest: string, time = Date.now()) {
  const unavailable = () => Response.json({ error: 'Public voice is temporarily unavailable. You can still explore a story without voice.' }, { status: 503, headers });
  const full = (error: string) => Response.json({ error }, { status: 429, headers });
  try {
    const db = store();
    const day = Math.floor(time / DAY);
    const date = new Date(time);
    const month = date.getUTCFullYear() * 12 + date.getUTCMonth();
    const nextMonth = Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1);
    const visitor = createHash('sha256').update(guest).digest('hex');
    const admitted = await db.reserveNewsVoiceStart({
      month, day, visitor, now: time, expiresAt: nextMonth,
      dayLimit: NEWS_VOICE_STARTS_PER_DAY, monthLimit: NEWS_VOICE_STARTS_PER_MONTH,
    });
    return admitted ? null : full('Your browser or the public demo has reached its voice limit. You can still explore with the story cards.');
  } catch { return unavailable(); }
}
