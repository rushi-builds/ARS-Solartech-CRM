export default { fetch(req: Request) {
  const u = new URL(req.url);
  u.protocol = 'https:';
  return new Response(null, { status: 308, headers: { location: u.toString(), 'x-probe-url': req.url } });
} };
