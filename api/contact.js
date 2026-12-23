const limits = { name: 120, company: 160, email: 254, phone: 40, service: 100, volume: 60, message: 3000 };
const recent = new Map();

module.exports = async function contact(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  const finish = status => res.status(status).json({ ok: status === 200 });
  if (req.method !== 'POST') return finish(405);
  if (req.headers['sec-fetch-site'] && req.headers['sec-fetch-site'] !== 'same-origin') return finish(403);
  if (req.headers['content-type']?.split(';')[0] !== 'application/json') return finish(415);
  const body = req.body;
  if (!body || body.website) return finish(400);
  if (body.requestId !== undefined && (typeof body.requestId !== 'string' ||
      !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(body.requestId))) return finish(400);
  const fields = {};
  for (const [key, limit] of Object.entries(limits)) {
    const value = body[key] ?? '';
    if (typeof value !== 'string' || value.length > limit ||
        (key !== 'message' && /[\r\n]/.test(value))) return finish(400);
    fields[key] = value.trim();
  }
  if (fields.name.length < 2 || fields.company.length < 2 || !fields.service ||
      !/^[^\s@<>,;]+@[^\s@<>,;]+\.[^\s@<>,;]{2,}$/.test(fields.email)) return finish(400);

  const { RESEND_API_KEY, CONTACT_TO, CONTACT_FROM } = process.env;
  if (!RESEND_API_KEY || !CONTACT_TO) return finish(503);

  // Best-effort per-instance throttling for the demo.
  const now = Date.now();
  const ip = req.headers['x-vercel-forwarded-for'] || req.socket.remoteAddress;
  for (const [key, entry] of recent) if (entry.until <= now) recent.delete(key);
  const entry = recent.get(ip) || { count: 0, until: now + 60000 };
  if (++entry.count > 3) return finish(429);
  recent.set(ip, entry);

  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      signal: AbortSignal.timeout(10000),
      headers: {
        Authorization: 'Bearer ' + RESEND_API_KEY.trim(),
        'Content-Type': 'application/json',
        ...(body.requestId && { 'Idempotency-Key': 'techmates/' + body.requestId })
      },
      body: JSON.stringify({
        from: CONTACT_FROM || 'Techmates <onboarding@resend.dev>',
        to: [CONTACT_TO.trim()],
        reply_to: fields.email,
        subject: 'Techmates website | New call request',
        text: Object.entries(fields).map(([key, value]) => key + ': ' + (value || '—')).join('\n\n')
      })
    });
    if (!response.ok || !(await response.json()).id) return finish(502);
    return finish(200);
  } catch {
    return finish(502);
  }
};
