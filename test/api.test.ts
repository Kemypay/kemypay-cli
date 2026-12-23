import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VERSION } from '../src/version.js';
import { apiError, cli, fakeServer, LIVE_KEY, ok, tempDir, TEST_KEY, type FakeServer } from './helpers.js';

const EP = '2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21';
let server: FakeServer;
let env: Record<string, string>;
let cleanup: () => void;
let dir: string;

beforeEach(() => {
  ({ dir, cleanup } = tempDir());
});
afterEach(async () => {
  await server?.close();
  cleanup();
});

async function withServer(responder: Parameters<typeof fakeServer>[0]) {
  server = await fakeServer(responder);
  env = { KEMYPAY_CONFIG_DIR: join(dir, 'cfg'), KEMYPAY_API_KEY: TEST_KEY, KEMYPAY_API_BASE: `${server.url}/v1` };
}

describe('webhooks list', () => {
  it('calls GET /v1/webhooks with the key and the CLI user agent', async () => {
    await withServer(() =>
      ok([
        { code: EP, url: 'https://api.acmeshop.example/kemypay/webhooks', events: ['crypto.payment.paid', 'payment_session.completed'], is_active: true, consecutive_failures: 0 },
        { code: '9f8e7d6c-0000-4000-8000-000000000002', url: 'https://staging.acmeshop.example/hooks', events: ['*'], is_active: false, consecutive_failures: 4 },
      ]),
    );
    const r = await cli(['webhooks', 'list'], { env });
    expect(r.code).toBe(0);
    const req = server.requests[0]!;
    expect(req.method).toBe('GET');
    expect(req.url).toBe('/v1/webhooks');
    expect(req.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
    expect(req.headers['user-agent']).toBe(`KemyPay-CLI/${VERSION}`);
    expect(r.stdout).toContain(EP);
    expect(r.stdout).toContain('disabled');
    expect(r.stdout).toContain('all');
    expect(r.stdout + r.stderr).not.toContain(TEST_KEY);
  });

  it('--json prints the raw list', async () => {
    await withServer(() => ok([{ code: EP, url: 'https://x.example/h', events: [], is_active: true }]));
    const r = await cli(['webhooks', 'list', '--json'], { env });
    expect(JSON.parse(r.stdout)).toEqual([{ code: EP, url: 'https://x.example/h', events: [], is_active: true }]);
  });

  it('empty list explains what to do', async () => {
    await withServer(() => ok([]));
    expect((await cli(['webhooks', 'list'], { env })).stdout).toContain('Developers → Webhooks');
  });
});

describe('API errors', () => {
  it('shows code, message, details and request id, never the key, exit 1', async () => {
    await withServer(() => apiError(403, 'IP_NOT_ALLOWED', 'The call does not come from an allowed IP address.', { ip: '203.0.113.7' }));
    const r = await cli(['webhooks', 'list'], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('IP_NOT_ALLOWED');
    expect(r.stderr).toContain('HTTP 403');
    expect(r.stderr).toContain('203.0.113.7');
    expect(r.stderr).toContain('Request ID: a4f8e2c1b3d97056');
    expect(r.stderr).toContain('Hint:');
    expect(r.stdout + r.stderr).not.toContain(TEST_KEY);
  });

  it('--json error object', async () => {
    await withServer(() => apiError(401, 'AUTHENTICATION_FAILED', 'Invalid API key.'));
    const r = await cli(['webhooks', 'list', '--json'], { env });
    expect(JSON.parse(r.stdout)).toEqual({ error: { status: 401, code: 'AUTHENTICATION_FAILED', message: 'Invalid API key.', details: {}, request_id: 'a4f8e2c1b3d97056' } });
  });

  it('non-JSON answer and X-Request-ID header', async () => {
    await withServer(() => ({ status: 502, body: '<html>bad gateway</html>', headers: { 'content-type': 'text/html', 'x-request-id': 'req_hdr_1' } }));
    const r = await cli(['webhooks', 'list'], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('HTTP_502');
    expect(r.stderr).toContain('req_hdr_1');
  });

  it('network error is readable', async () => {
    await withServer(() => ok([]));
    await server.close();
    const r = await cli(['webhooks', 'list'], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('Could not reach 127.0.0.1');
    expect(r.stderr).not.toContain(TEST_KEY);
  });

  it('a key that appears in an error message is scrubbed', async () => {
    await withServer(() => apiError(401, 'AUTHENTICATION_FAILED', `Key ${TEST_KEY} is revoked.`));
    const r = await cli(['webhooks', 'list'], { env });
    expect(r.stderr).not.toContain(TEST_KEY);
    expect(r.stderr).toContain('sk_…');
  });
});

describe('keys and base URL', () => {
  it('no key: clear message, exit 2', async () => {
    await withServer(() => ok([]));
    const r = await cli(['webhooks', 'list'], { env: { ...env, KEMYPAY_API_KEY: undefined } });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('kemypay login');
    expect(server.requests).toHaveLength(0);
  });

  it('live key refused without --live, accepted with a warning', async () => {
    await withServer(() => ok([]));
    const refused = await cli(['webhooks', 'list'], { env: { ...env, KEMYPAY_API_KEY: LIVE_KEY } });
    expect(refused.code).toBe(2);
    expect(server.requests).toHaveLength(0);
    const accepted = await cli(['webhooks', 'list', '--live'], { env: { ...env, KEMYPAY_API_KEY: LIVE_KEY } });
    expect(accepted.code).toBe(0);
    expect(accepted.stderr).toContain('LIVE key');
    expect(accepted.stderr + accepted.stdout).not.toContain(LIVE_KEY);
  });

  it('refuses an http:// API base that is not local', async () => {
    const r = await cli(['webhooks', 'list'], { env: { KEMYPAY_API_KEY: TEST_KEY, KEMYPAY_API_BASE: 'http://api.kemypay.com/v1', KEMYPAY_CONFIG_DIR: join(dir, 'c') } });
    expect(r.code).toBe(2);
  });

  it('--api-key before the command is not taken for the command', async () => {
    await withServer(() => ok([]));
    const r = await cli(['--api-key', TEST_KEY, 'webhooks', 'list'], { env: { ...env, KEMYPAY_API_KEY: undefined } });
    expect(r.code).toBe(0);
    expect(server.requests[0]!.headers.authorization).toBe(`Bearer ${TEST_KEY}`);
  });
});

describe('webhooks deliveries', () => {
  it('passes limit and page and prints a table', async () => {
    await withServer(() =>
      ok([
        { code: 'd1', event_type: 'payment_session.completed', status: 'delivered', attempt: 1, response_status: 200, duration_ms: 84, created_at: '2026-12-22T10:07:42+00:00' },
        { code: 'd2', event_type: 'crypto.payment.paid', status: 'failed', attempt: 3, response_status: 500, duration_ms: 1200, created_at: '2026-12-22T09:00:00+00:00' },
      ]),
    );
    const r = await cli(['webhooks', 'deliveries', EP, '--limit', '5', '--page', '2'], { env });
    expect(r.code).toBe(0);
    expect(server.requests[0]!.url).toBe(`/v1/webhooks/${EP}/deliveries?limit=5&page=2`);
    expect(r.stdout).toContain('payment_session.completed');
    expect(r.stdout).toContain('2026-12-22 10:07:42');
  });

  it('validates the code and the limit', async () => {
    await withServer(() => ok([]));
    expect((await cli(['webhooks', 'deliveries'], { env })).code).toBe(2);
    expect((await cli(['webhooks', 'deliveries', 'not a code!'], { env })).code).toBe(2);
    expect((await cli(['webhooks', 'deliveries', EP, '--limit', '500'], { env })).code).toBe(2);
    expect(server.requests).toHaveLength(0);
  });
});

describe('webhooks rotate-secret', () => {
  it('prints the new secret once and can save it', async () => {
    await withServer(() => ok({ code: EP, secret: 'whsec_new_rotated_secret_0042', message: 'Secret rotated successfully.' }));
    const r = await cli(['webhooks', 'rotate-secret', EP, '--save'], { env });
    expect(r.code).toBe(0);
    expect(server.requests[0]!.method).toBe('POST');
    expect(server.requests[0]!.url).toBe(`/v1/webhooks/${EP}/rotate-secret`);
    expect(r.stdout).toContain('whsec_new_rotated_secret_0042');
    expect(r.stdout).toContain('no longer works');
    expect(JSON.parse(readFileSync(join(dir, 'cfg', 'config.json'), 'utf8')).webhook_secret).toBe('whsec_new_rotated_secret_0042');
  });
});

describe('trigger (through KemyPay)', () => {
  it('POSTs {event, data} to /webhooks/{code}/test-event', async () => {
    await withServer(() =>
      ok({ delivery_code: 'dlv_1', event: 'payment_session.completed', mode: 'test', url: 'https://api.acmeshop.example/kemypay/webhooks', payload: {}, message: 'Test event queued.' }, 'req_trig_1', 202),
    );
    const r = await cli(['trigger', 'payment_session.completed', '--endpoint', EP, '--reference', 'order-1042', '--amount', '49.00'], { env });
    expect(r.code).toBe(0);
    const req = server.requests[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe(`/v1/webhooks/${EP}/test-event`);
    expect(req.headers['content-type']).toBe('application/json');
    expect(JSON.parse(req.body)).toEqual({ event: 'payment_session.completed', data: { reference: 'order-1042', amount: '49.00' } });
    expect(r.stdout).toContain('queued');
    expect(r.stdout).toContain('dlv_1');
    expect(r.stdout).toContain('req_trig_1');
  });

  it('uses the saved endpoint and sends no data when there is no override', async () => {
    await withServer(() => ok({ delivery_code: 'dlv_2', event: 'payment_session.expired' }, 'r', 202));
    await cli(['config', 'set', 'endpoint', EP], { env });
    const r = await cli(['trigger', 'payment_session.expired'], { env });
    expect(r.code).toBe(0);
    expect(JSON.parse(server.requests[0]!.body)).toEqual({ event: 'payment_session.expired' });
  });

  it('warns for an undocumented event and shows the API refusal', async () => {
    await withServer(() => apiError(422, 'VALIDATION_ERROR', 'Unsupported event.', { supported_events: ['payment_session.completed'] }));
    const r = await cli(['trigger', 'crypto.payment.paid', '--endpoint', EP], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('not in the documented test events');
    expect(r.stderr).toContain('--local');
    expect(r.stderr).toContain('supported_events');
  });

  it('usage errors: no event, no endpoint, bad amount, --data without --local', async () => {
    await withServer(() => ok({}));
    expect((await cli(['trigger'], { env })).code).toBe(2);
    expect((await cli(['trigger', 'payment_session.completed'], { env })).stderr).toContain('--endpoint');
    expect((await cli(['trigger', 'payment_session.completed', '-e', EP, '--amount', '49,00'], { env })).code).toBe(2);
    expect((await cli(['trigger', 'payment_session.completed', '-e', EP, '--data', '{}'], { env })).code).toBe(2);
    expect(server.requests).toHaveLength(0);
  });

  it('rate limit gets a hint', async () => {
    await withServer(() => apiError(429, 'RATE_LIMIT_EXCEEDED', 'Too many test events.', { retry_after: 42 }));
    const r = await cli(['trigger', 'payment_session.completed', '-e', EP], { env });
    expect(r.stderr).toContain('10 test events per minute');
    expect(r.stderr).toContain('retry_after: 42');
  });
});
