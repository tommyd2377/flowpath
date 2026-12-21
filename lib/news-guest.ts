import { randomBytes } from 'node:crypto';
import { localRequest } from './local-request';

const GUEST = '__Host-flowpath_news_guest';
const headers = { 'Cache-Control': 'private, no-store' };

export function readNewsGuest(request: Request): string | undefined {
  const prefix = GUEST + '=';
  const values = (request.headers.get('cookie') ?? '').split(';').map(part => part.trim())
    .filter(part => part.startsWith(prefix)).map(part => part.slice(prefix.length));
  return values.length === 1 && /^[a-f0-9]{64}$/.test(values[0]) ? values[0] : undefined;
}

export function prepareNewsGuest(request: Request, environment: NodeJS.ProcessEnv = process.env) {
  if ((environment.VERCEL !== '1' && environment.K_SERVICE !== 'flowpath-news-voice') || !localRequest(request, true, environment)) {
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
