import { getVoiceHeadlines } from "@/lib/exploration-server";
import { AtlasApiError, errorResponse } from "@/lib/atlas/server/http";
import { localRequest } from "@/lib/local-request";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 120;

const headers = { "Cache-Control": "private, no-store, max-age=0", "CDN-Cache-Control": "no-store", Pragma: "no-cache" };

export async function GET(request: Request) {
  if (!localRequest(request)) return Response.json({ error: "Use this app from localhost." }, { status: 403, headers });
  try {
    return Response.json(await getVoiceHeadlines(), { headers });
  } catch (error) {
    if (error instanceof AtlasApiError) return errorResponse(error);
    return Response.json({ ok: false, error: { code: "headlines_unavailable", message: "Headlines are temporarily unavailable.", retryable: true, callConsumed: false } }, { status: 503, headers });
  }
}
