const test = require('node:test');
const assert = require('node:assert/strict');
const contact = require('../api/contact');

const data = { name: 'Test Visitor', company: 'Example', email: 'visitor@example.org',
  service: 'Bid processing', message: 'Example request', requestId: crypto.randomUUID() };
function submit(body, ip = 'local') {
  return contact({ method: 'POST', headers: { 'content-type': 'application/json',
    'x-vercel-forwarded-for': ip }, body }, {
    setHeader() {},
    status(code) { return { json: result => ({ code, ...result }) }; }
  });
}

test('rejects invalid requests before contacting Resend', async t => {
  const send = t.mock.method(global, 'fetch', async () => { throw Error(); });
  for (const patch of [{ website: 'bot' }, { email: 'invalid' }, { company: '' },
    { message: 'x'.repeat(3001) }, { requestId: 'bad' }, { email: 'a@b.co\nBcc: x@y.co' }]) {
    assert.equal((await submit({ ...data, ...patch })).code, 400);
  }
  delete process.env.RESEND_API_KEY;
  assert.equal((await submit(data)).code, 503);
  assert.equal(send.mock.callCount(), 0);
});

test('uses fixed recipient, safe retries, provider confirmation and throttling', async t => {
  process.env.RESEND_API_KEY = 'mock';
  process.env.CONTACT_TO = 'owner@example.org';
  const send = t.mock.method(global, 'fetch', async () => Response.json({ id: 'mock' }));
  send.mock.mockImplementationOnce(async () => { throw Error('timeout'); });
  send.mock.mockImplementationOnce(async () => Response.json({}), 1);
  const body = { ...data, to: 'ignored@example.org' };
  for (const code of [502, 502, 200, 429]) {
    assert.deepEqual(await submit(body), { code, ok: code === 200 });
  }
  assert.equal(send.mock.callCount(), 3);
  for (const { arguments: [url, options] } of send.mock.calls) {
    assert.equal(url, 'https://api.resend.com/emails');
    assert.equal(options.headers['Idempotency-Key'], 'techmates/' + data.requestId);
    const mail = JSON.parse(options.body);
    assert.deepEqual(mail.to, [process.env.CONTACT_TO]);
    assert.equal(mail.reply_to, data.email);
    assert.ok(mail.text.includes(data.message));
  }
});
