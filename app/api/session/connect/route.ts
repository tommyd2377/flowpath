import { readNewsGuest } from '@/lib/news-guest';
import { experimental_upgradeWebSocket, getDeadline } from '@vercel/functions';
import { createSessionService } from '@/lib/session-server';
import { createRealtimeControl } from '@/lib/realtime-control';
import { explorationService } from '@/lib/exploration-server';
import { getGenerationCacheRepository } from '@/lib/atlas/server/generation-cache';
import { claimHostedSession, HOSTED_CONNECTION_MS, MAX_HOSTED_CONNECTION_MS, serveHostedSession } from '@/lib/hosted-session';
import { HOSTED_SESSION_SECONDS } from '@/lib/session-config';
import { localRequest } from '@/lib/local-request';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// The current hosting plan permits at most five minutes; deadline checks
// keep the extension unavailable when the host cannot support it.
export const maxDuration = 300;

export async function GET(request: Request) {
  if (process.env.VERCEL !== '1' || !localRequest(request, true)) return new Response(null, { status: 403 });
  if (request.headers.get('upgrade')?.toLowerCase() !== 'websocket') return new Response(null, { status: 426 });
  if (!readNewsGuest(request)) return new Response(null, { status: 403 });
  const deadline = getDeadline()?.getTime();
  // Budget against the actual function deadline, including time spent upgrading.
  const remaining = () => deadline ? Math.min(MAX_HOSTED_CONNECTION_MS, deadline - Date.now() - 15_000) : HOSTED_CONNECTION_MS;
  if (remaining() < 60_000) return new Response(null, { status: 503 });
  return experimental_upgradeWebSocket(socket => serveHostedSession(socket, {
    origin: request.headers.get('origin')!, lifetimeMs: remaining(),
    claim: (installationId, sessionId, canExtend) => claimHostedSession(getGenerationCacheRepository(), installationId, sessionId, Date.now(), canExtend),
    service: createSessionService({
      hostedConnection: true,
      durationMs: HOSTED_SESSION_SECONDS * 1000,
      fixtureMode: process.env.VOICE_FIXTURE_MODE === '1',
      apiKey: () => process.env.VOICE_FIXTURE_MODE === '1' ? undefined : process.env.OPENAI_API_KEY,
      controlFactory: options => createRealtimeControl({ ...options, exploration: explorationService }),
    }),
  }), { maxPayload: 65_536 });
}
