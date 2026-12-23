import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { sampleEvent } from '../src/events.js';
import { computeSignature, signatureHeader, verifySignature } from '../src/signature.js';
import { cli, fakeServer, SECRET, tempDir, type FakeServer, type Recorded } from './helpers.js';

let app: FakeServer;
let dir: string;
let cleanup: () => void;
let env: Record<string, string>;

beforeEach(() => {
  ({ dir, cleanup } = tempDir());
  env = { KEMYPAY_CONFIG_DIR: join(dir, 'cfg') };
});
afterEach(async () => {
  await app?.close();
  cleanup();
});

/** A fake "local app" that verifies the signature like a real handler. */
async function startApp(secret = SECRET, status?: number) {
  app = await fakeServer((req: Recorded) => {
    const sig = req.headers['x-kemypay-signature'];
    const valid = verifySignature(req.body, typeof sig === 'string' ? sig : '', secret).valid;
    return { status: status ?? (valid ? 200 : 400), body: { received: valid } };
  });
}

describe('webhooks verify (offline)', () => {
  const event = JSON.stringify(sampleEvent('crypto.payment.paid', { now: new Date('2026-12-22T10:00:00Z'), id: 'evt_test_1' }));
  const T = Math.floor(new Date('2026-12-22T10:00:00Z').getTime() / 1000);
  const now = () => new Date((T + 30) * 1000);

  it('valid → exit 0, shows the event', async () => {
    const file = join(dir, 'body.json');
    writeFileSync(file, event);
    const r = await cli(['webhooks', 'verify', '--payload', file, '--header', signatureHeader(event, T, SECRET), '--secret', SECRET], { env, io: { now } });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('✔ Valid signature');
    expect(r.stdout).toContain('crypto.payment.paid');
    expect(r.stdout).toContain('26.000000 USDT');
  });

  it('tampered → exit 3', async () => {
    const file = join(dir, 'body.json');
    writeFileSync(file, event.replace('26.000000', '99.000000'));
    const r = await cli(['webhooks', 'verify', '--payload', file, '--header', signatureHeader(event, T, SECRET), '--secret', SECRET, '--json'], { env, io: { now } });
    expect(r.code).toBe(3);
    expect(JSON.parse(r.stdout)).toMatchObject({ valid: false, reason: 'signature_mismatch' });
  });

  it('older than 5 minutes → refused unless --ignore-tolerance', async () => {
    const file = join(dir, 'body.json');
    writeFileSync(file, event);
    const late = () => new Date((T + 3600) * 1000);
    const header = signatureHeader(event, T, SECRET);
    const refused = await cli(['webhooks', 'verify', '--payload', file, '--header', header, '--secret', SECRET], { env, io: { now: late } });
    expect(refused.code).toBe(3);
    expect(refused.stdout).toContain('--ignore-tolerance');
    const accepted = await cli(['webhooks', 'verify', '--payload', file, '--header', header, '--secret', SECRET, '--ignore-tolerance'], { env, io: { now: late } });
    expect(accepted.code).toBe(0);
    const custom = await cli(['webhooks', 'verify', '--payload', file, '--header', header, '--secret', SECRET, '--tolerance', '7200'], { env, io: { now: late } });
    expect(custom.code).toBe(0);
  });

  it('reads the payload from stdin and the secret from the environment', async () => {
    const r = await cli(['webhooks', 'verify', '--payload', '-', '--header', signatureHeader(event, T, SECRET)], { env: { ...env, KEMYPAY_WEBHOOK_SECRET: SECRET }, stdin: event, io: { now } });
    expect(r.code).toBe(0);
  });

  it('usage errors', async () => {
    expect((await cli(['webhooks', 'verify', '--header', 't=1,v1=2', '--secret', SECRET], { env })).code).toBe(2);
    expect((await cli(['webhooks', 'verify', '--payload', 'x', '--secret', SECRET], { env })).code).toBe(2);
    expect((await cli(['webhooks', 'verify', '--payload', 'x', '--header', 't=1'], { env })).stderr).toContain('secret');
    expect((await cli(['webhooks', 'verify', '--payload', join(dir, 'missing.json'), '--header', 't=1', '--secret', SECRET], { env })).code).toBe(1);
  });
});

describe('trigger --local', () => {
  it('signs a crypto sample and posts it to the local app (USDT, amounts as strings)', async () => {
    await startApp();
    const r = await cli(['trigger', 'crypto.payment.paid', '--local', '--forward-to', `${app.url}/webhooks/kemypay`, '--secret', SECRET], { env });
    expect(r.code).toBe(0);
    const req = app.requests[0]!;
    expect(req.url).toBe('/webhooks/kemypay');
    expect(req.headers['x-kemypay-event']).toBe('crypto.payment.paid');
    const body = JSON.parse(req.body);
    expect(body).toMatchObject({ type: 'crypto.payment.paid', mode: 'test', data: { status: 'paid', currency: 'USDT', amount_received: '26.000000' } });
    expect(req.headers['x-kemypay-idempotency-key']).toBe(body.id);
    expect(req.headers['x-kemypay-timestamp']).toMatch(/^\d+$/);
    expect(r.stdout).toContain('→ signed');
    expect(r.stdout).toContain('200');
  });

  it('merges --data, --reference and --amount', async () => {
    await startApp();
    await cli(['trigger', 'payment_session.completed', '--local', '-f', app.url, '--secret', SECRET, '--reference', 'order-77', '--amount', '120.00', '--data', '{"metadata":{"order_id":"77"}}'], { env });
    expect(JSON.parse(app.requests[0]!.body).data).toMatchObject({ reference: 'order-77', amount: '120.00', currency: 'USD', metadata: { order_id: '77' } });
  });

  it('your server refusing → exit 1; server down → exit 1 with a hint', async () => {
    await startApp('whsec_a_different_secret');
    const refused = await cli(['trigger', 'crypto.payment.paid', '--local', '-f', app.url, '--secret', SECRET], { env });
    expect(refused.code).toBe(1);
    expect(refused.stdout).toContain('400');
    const url = app.url;
    await app.close();
    const down = await cli(['trigger', 'crypto.payment.paid', '--local', '-f', url, '--secret', SECRET], { env });
    expect(down.code).toBe(1);
    expect(down.stderr).toContain('Is your server running?');
  });

  it('usage errors: no target, no secret, unknown type, no sample without --data', async () => {
    expect((await cli(['trigger', 'crypto.payment.paid', '--local', '--secret', SECRET], { env })).code).toBe(2);
    expect((await cli(['trigger', 'crypto.payment.paid', '--local', '-f', 'http://127.0.0.1:9'], { env })).stderr).toContain('secret');
    expect((await cli(['trigger', 'nope.event', '--local', '-f', 'http://127.0.0.1:9', '--secret', SECRET], { env })).code).toBe(2);
    expect((await cli(['trigger', 'card.frozen', '--local', '-f', 'http://127.0.0.1:9', '--secret', SECRET], { env })).stderr).toContain('No sample');
    expect((await cli(['trigger', 'crypto.payment.paid', '--local', '-f', 'ftp://x', '--secret', SECRET], { env })).code).toBe(2);
  });
});

describe('replay', () => {
  it('re-signs a saved event now, keeps the raw body and the id', async () => {
    await startApp();
    const raw = JSON.stringify(sampleEvent('payment_session.completed', { id: 'evt_ps_saved_1', now: new Date('2026-12-01T00:00:00Z') }), null, 2);
    const file = join(dir, 'event.json');
    writeFileSync(file, raw + '\n');
    const r = await cli(['replay', file, '--forward-to', app.url, '--secret', SECRET], { env });
    expect(r.code).toBe(0);
    const req = app.requests[0]!;
    expect(req.body).toBe(raw);
    expect(req.headers['x-kemypay-idempotency-key']).toBe('evt_ps_saved_1');
    expect(r.stdout).toContain('Same event id');
  });

  it('refuses a file that is not an event', async () => {
    const file = join(dir, 'x.json');
    writeFileSync(file, '[1,2]');
    expect((await cli(['replay', file, '-f', 'http://127.0.0.1:9', '--secret', SECRET], { env })).stderr).toContain('Not a KemyPay event');
    writeFileSync(file, 'nope');
    expect((await cli(['replay', file, '-f', 'http://127.0.0.1:9', '--secret', SECRET], { env })).code).toBe(1);
    expect((await cli(['replay', '-f', 'http://127.0.0.1:9', '--secret', SECRET], { env })).code).toBe(2);
  });
});

describe('listen', () => {
  async function startListen(args: string[], extraEnv: Record<string, string> = {}) {
    const controller = new AbortController();
    let resolveReady!: (url: string) => void;
    const ready = new Promise<string>((r) => (resolveReady = r));
    const done = cli(['listen', '--port', '0', ...args], { env: { ...env, ...extraEnv }, io: { signal: controller.signal, onListening: (i) => resolveReady(i.url) } });
    const url = await Promise.race([ready, done.then((r) => Promise.reject(new Error(r.stderr)))]);
    return { url, stop: async () => (controller.abort(), done) };
  }

  it('verifies, prints and forwards with the signed headers unchanged; returns the app status', async () => {
    await startApp();
    const l = await startListen(['--forward-to', `${app.url}/webhooks/kemypay`, '--secret', SECRET]);
    const event = sampleEvent('crypto.payment.paid', { id: 'evt_listen_1' });
    const raw = JSON.stringify(event);
    const t = Math.floor(Date.now() / 1000);
    const headers = {
      'content-type': 'application/json',
      'user-agent': 'KemyPay-Webhook/1.0',
      'x-kemypay-signature': `t=${t},v1=${computeSignature(raw, t, SECRET)}`,
      'x-kemypay-timestamp': String(t),
      'x-kemypay-event': event.type,
      'x-kemypay-delivery-id': 'dlv_abc',
      'x-kemypay-idempotency-key': 'idem_abc',
    };
    const res = await fetch(l.url + '/', { method: 'POST', headers, body: raw });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true });

    const fwd = app.requests[0]!;
    expect(fwd.url).toBe('/webhooks/kemypay');
    expect(fwd.body).toBe(raw);
    for (const [k, v] of Object.entries(headers)) expect(fwd.headers[k]).toBe(v);

    // A forged one: forwarded too (so your app can show it refuses it), marked invalid.
    const forged = await fetch(l.url, { method: 'POST', headers: { ...headers, 'x-kemypay-signature': `t=${t},v1=${'0'.repeat(64)}` }, body: raw });
    expect(forged.status).toBe(400);

    const out = await l.stop();
    expect(out.code).toBe(0);
    expect(out.stdout).toContain('Ready!');
    expect(out.stdout).toContain('cloudflared');
    expect(out.stdout).toContain('✔ verified  crypto.payment.paid  evt_listen_1  26.000000 USDT  status=paid  test');
    expect(out.stdout).toContain('✘ invalid signature');
    expect(out.stdout).toContain('2 events received');
  });

  it('without --forward-to answers 200; without secret marks events unverified', async () => {
    const l = await startListen([]);
    const raw = JSON.stringify(sampleEvent('mobile_money.collection.completed', { id: 'evt_mm_1' }));
    const res = await fetch(l.url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: raw });
    expect(res.status).toBe(200);
    const get = await fetch(l.url);
    expect(get.status).toBe(405);
    const out = await l.stop();
    expect(out.stdout).toContain('? unverified');
    expect(out.stdout).toContain('1000.00 XAF');
  });

  it('--events filters, --json prints one line per event, --save-dir saves deliveries that replay accepts', async () => {
    await startApp();
    const saveDir = join(dir, 'saved');
    const l = await startListen(['--events', 'crypto.payment.*', '--json', '--save-dir', saveDir, '--secret', SECRET]);
    const t = Math.floor(Date.now() / 1000);
    for (const type of ['payment_session.completed', 'crypto.payment.seen']) {
      const raw = JSON.stringify(sampleEvent(type, { id: `evt_${type}` }));
      await fetch(l.url, { method: 'POST', headers: { 'content-type': 'application/json', 'x-kemypay-signature': signatureHeader(raw, t, SECRET) }, body: raw });
    }
    const out = await l.stop();
    const lines = out.stdout.trim().split('\n').map((x) => JSON.parse(x));
    expect(lines[0]).toHaveProperty('listening');
    const events = lines.filter((x) => x.type);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ type: 'crypto.payment.seen', verified: true, forward: null });

    const files = readdirSync(saveDir);
    expect(files).toHaveLength(1);
    const saved = JSON.parse(readFileSync(join(saveDir, files[0]!), 'utf8'));
    expect(saved.headers['x-kemypay-signature']).toMatch(/^t=\d+,v1=/);

    const r = await cli(['replay', join(saveDir, files[0]!), '-f', app.url, '--secret', SECRET], { env });
    expect(r.code).toBe(0);
    expect(app.requests[0]!.body).toBe(saved.body);
  });

  it('forward target down → 502 to the sender', async () => {
    const l = await startListen(['--forward-to', 'http://127.0.0.1:9/hooks']);
    const res = await fetch(l.url, { method: 'POST', body: '{"type":"crypto.payment.paid","id":"e"}' });
    expect(res.status).toBe(502);
    const out = await l.stop();
    expect(out.stdout).toContain('forward failed');
  });

  it('port already in use → clear error', async () => {
    await startApp();
    const port = new URL(app.url).port;
    const r = await cli(['listen', '--port', port], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('already in use');
  });
});
