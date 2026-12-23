import { mkdtempSync, rmSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { run } from '../src/main.js';
import type { Io } from '../src/context.js';

export const TEST_KEY = 'sk_test_fake_FAKEKEY0000000000000000abcd';
export const LIVE_KEY = 'sk_live_fake_FAKEKEY0000000000000000wxyz';
export const SECRET = 'whsec_fake_secret_for_tests_only_0001';

export class Capture {
  chunks: string[] = [];
  isTTY = false;
  write(c: string): boolean {
    this.chunks.push(c);
    return true;
  }
  get text(): string {
    return this.chunks.join('');
  }
}

export interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

export function tempDir(): { dir: string; cleanup: () => void } {
  const dir = mkdtempSync(join(tmpdir(), 'kemypay-cli-test-'));
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

export async function cli(argv: string[], opts: { env?: Record<string, string | undefined>; stdin?: string; io?: Partial<Io> } = {}): Promise<RunResult> {
  const stdout = new Capture();
  const stderr = new Capture();
  const stdin = opts.stdin !== undefined ? (Readable.from([Buffer.from(opts.stdin)]) as unknown as Io['stdin']) : undefined;
  const code = await run(argv, {
    stdout,
    stderr,
    stdin,
    env: { NO_COLOR: '1', ...opts.env },
    ...opts.io,
  });
  return { code, stdout: stdout.text, stderr: stderr.text };
}

export interface Recorded {
  method: string;
  url: string;
  headers: IncomingMessage['headers'];
  body: string;
}

export interface FakeServer {
  url: string;
  requests: Recorded[];
  close: () => Promise<void>;
}

export type Responder = (req: Recorded) => { status?: number; body?: unknown; headers?: Record<string, string> } | Promise<{ status?: number; body?: unknown; headers?: Record<string, string> }>;

/** A local HTTP server that records every request. */
export async function fakeServer(responder: Responder): Promise<FakeServer> {
  const requests: Recorded[] = [];
  const server: Server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', async () => {
      const rec: Recorded = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') };
      requests.push(rec);
      const out = await responder(rec);
      const body = typeof out.body === 'string' ? out.body : JSON.stringify(out.body ?? {});
      res.writeHead(out.status ?? 200, { 'content-type': 'application/json', ...out.headers });
      res.end(body);
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', () => r()));
  const addr = server.address();
  const port = typeof addr === 'object' && addr ? addr.port : 0;
  return {
    url: `http://127.0.0.1:${port}`,
    requests,
    close: () =>
      new Promise<void>((r) => {
        server.closeAllConnections();
        server.close(() => r());
      }),
  };
}

export function ok(data: unknown, requestId = 'req_test_0001', status = 200) {
  return { status, body: { success: true, data, meta: { request_id: requestId, timestamp: '2026-12-22T10:00:00+00:00', mode: 'test' } } };
}

export function apiError(status: number, code: string, message: string, details: unknown = {}, requestId = 'a4f8e2c1b3d97056') {
  return { status, body: { success: false, error: { code, message, details }, meta: { request_id: requestId } } };
}
