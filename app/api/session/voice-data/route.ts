import { getGenerationCacheRepository } from '@/lib/atlas/server/generation-cache';
import { explorationService } from '@/lib/exploration-server';
import { handleVoiceData } from '@/lib/news-voice-data';
import { verifyVoiceIdentity } from '@/lib/voice-identity';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 300;

// Check the whole identity path without creating a session or invoking a model.
export async function HEAD(request: Request) {
  const ok = process.env.VERCEL === '1' && await verifyVoiceIdentity(request);
  return new Response(null, { status: ok ? 204 : 403, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request: Request) {
  return handleVoiceData(request, {
    verify: verifyVoiceIdentity,
    repository: {
      acquireLease: input => getGenerationCacheRepository().acquireLease(input),
      hasOwnedLease: (key, owner, now) => getGenerationCacheRepository().hasOwnedLease(key, owner, now),
      releaseLease: (key, owner) => getGenerationCacheRepository().releaseLease(key, owner),
    },
    exploration: explorationService,
    hosted: process.env.VERCEL === '1',
  });
}
