const franklinDemo = 'https://flowpath.studio/w/c538ac44-883b-4d96-8785-4ddf8a151efb';

export function GET(request: Request) {
  if (request.headers.get('host')?.toLowerCase() !== 'flowpathapp.com') {
    return new Response(null, { status: 404 });
  }

  return new Response(null, {
    status: 307,
    headers: { Location: franklinDemo, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' },
  });
}
