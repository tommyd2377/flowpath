import { prepareWebNewsGuest } from '@/lib/news-guest';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export function POST(request: Request) { return prepareWebNewsGuest(request); }
