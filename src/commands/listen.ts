// listen: local server that receives webhooks, verifies them, prints them and forwards them.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { join } from 'node:path';
import { int, str, type Parsed } from '../args.js';
import { CliError, UsageError, type Context } from '../context.js';
import { checkForwardUrl, forward, pickHeaders, type ForwardResult } from '../forward.js';
import { eventAmount, eventLine, maskKey } from '../output.js';
import { SIGNATURE_HEADER, verifySignature } from '../signature.js';
import { EXIT } from '../version.js';

const MAX_BODY_BYTES = 1024 * 1024;

export function matchesFilter(type: string, filters: string[]): boolean {
  if (filters.length === 0) return true;
  return filters.some((f) => (f.endsWith('*') ? type.startsWith(f.slice(0, -1)) : f === type));
}

function readBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BODY_BYTES) {
        reject(new Error('body too large'));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

export async function listen(ctx: Context, args: Parsed): Promise<number> {
  const target = str(args.values, 'forward-to');
  if (target) {
    const problem = checkForwardUrl(target);
    if (problem) throw new UsageError(problem);
  }
  const port = int(args.values, 'port', { min: 0, max: 65535 }) ?? 4242;
  const host = str(args.values, 'host') ?? '127.0.0.1';
  const secret = ctx.webhookSecret(str(args.values, 'secret'));
  const filters = (str(args.values, 'events') ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  const saveDir = str(args.values, 'save-dir');
  const printJson = args.values['print-json'] === true;
  if (saveDir) mkdirSync(saveDir, { recursive: true });
  const p = ctx.paint;
  let count = 0;

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    if (req.method !== 'POST') {
      res.writeHead(405, { 'content-type': 'text/plain', allow: 'POST' }).end('kemypay listen: POST webhooks here\n');
      return;
    }
    let raw: Buffer;
    try {
      raw = await readBody(req);
    } catch {
      res.writeHead(413).end();
      return;
    }
    const received = ctx.now();
    let event: Record<string, unknown> | null = null;
    try {
      event = JSON.parse(raw.toString('utf8')) as Record<string, unknown>;
    } catch {
      event = null;
    }
    const headerType = typeof req.headers['x-kemypay-event'] === 'string' ? req.headers['x-kemypay-event'] : null;
    const type = (typeof event?.type === 'string' ? event.type : null) ?? headerType ?? '(unknown)';
    if (!matchesFilter(type, filters)) {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true,"skipped":true}');
      return;
    }
    count++;
    const sig = req.headers[SIGNATURE_HEADER];
    const verification = secret ? verifySignature(raw, typeof sig === 'string' ? sig : undefined, secret, { now: received.getTime() / 1000 }) : null;
    const data = (event?.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>;

    let fwd: ForwardResult | null = null;
    if (target) fwd = await forward(target, raw, pickHeaders(req.headers), { fetch: ctx.io.fetch });

    if (saveDir) {
      const id = typeof event?.id === 'string' ? event.id.replace(/[^A-Za-z0-9_.-]/g, '_') : `delivery_${count}`;
      const file = join(saveDir, `${received.toISOString().replace(/[:.]/g, '-')}_${id}.json`);
      writeFileSync(file, JSON.stringify({ received_at: received.toISOString(), headers: pickHeaders(req.headers), body: raw.toString('utf8') }, null, 2) + '\n', { mode: 0o600 });
    }

    if (ctx.flags.json) {
      ctx.out(
        JSON.stringify({
          received_at: received.toISOString(),
          type,
          id: event?.id ?? null,
          mode: event?.mode ?? null,
          amount: eventAmount(data),
          status: typeof data.status === 'string' ? data.status : null,
          verified: verification ? verification.valid : null,
          reason: verification && !verification.valid ? verification.reason : null,
          forward: fwd ? { status: fwd.status ?? null, error: fwd.error ?? null, ms: fwd.ms } : null,
          ...(printJson ? { event } : {}),
        }),
      );
    } else {
      ctx.out(
        eventLine(
          {
            time: received,
            type,
            id: typeof event?.id === 'string' ? event.id : '',
            amount: eventAmount(data),
            status: typeof data.status === 'string' ? data.status : null,
            mode: typeof event?.mode === 'string' ? event.mode : null,
            verified: verification ? verification.valid : null,
            verifyMessage: verification && !verification.valid ? verification.message : undefined,
            forward: fwd,
          },
          p,
        ),
      );
      if (printJson) ctx.out(p.gray(event ? JSON.stringify(event, null, 2) : raw.toString('utf8')));
    }

    if (!fwd) {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"received":true}');
    } else if (fwd.error) {
      res.writeHead(502, { 'content-type': 'text/plain' }).end(`kemypay listen: could not reach your server (${fwd.error})\n`);
    } else {
      res.writeHead(fwd.status ?? 502, { 'content-type': 'text/plain; charset=utf-8' }).end(fwd.body ?? '');
    }
  };

  const server = createServer((req, res) => {
    handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500).end();
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (e: NodeJS.ErrnoException) =>
      reject(new CliError(e.code === 'EADDRINUSE' ? `Port ${port} is already in use.` : `Cannot listen on ${host}:${port}: ${e.message}`, EXIT.ERROR, e.code === 'EADDRINUSE' ? 'Pick another one: --port 4243' : undefined)),
    );
    server.listen(port, host, () => resolve());
  });
  const address = server.address();
  const actualPort = typeof address === 'object' && address ? address.port : port;
  const url = `http://${host.includes(':') ? `[${host}]` : host}:${actualPort}`;

  if (!ctx.flags.json) {
    ctx.out(`${p.green('Ready!')} Listening on ${p.bold(url)} ${p.gray('(Ctrl+C to stop)')}`);
    ctx.out(`  ${p.dim('forward to')}  ${target ?? p.gray('(nothing: events are printed and answered 200)')}`);
    ctx.out(`  ${p.dim('secret')}      ${secret ? maskKey(secret) : p.yellow('none — signatures will not be checked (--secret whsec_…)')}`);
    if (filters.length) ctx.out(`  ${p.dim('events')}      ${filters.join(', ')}`);
    ctx.out(p.gray(`  KemyPay cannot reach ${host}: expose this port with a tunnel (cloudflared tunnel --url ${url}, or ngrok http ${actualPort})`));
    ctx.out(p.gray('  and add the tunnel URL in Developers → Webhooks. Then: kemypay trigger payment_session.completed --endpoint <code>'));
  } else {
    ctx.out(JSON.stringify({ listening: url, forward_to: target ?? null, verifying: Boolean(secret) }));
  }
  ctx.io.onListening?.({ host, port: actualPort, url });

  await new Promise<void>((resolve) => {
    const stop = () => resolve();
    if (ctx.io.signal) {
      if (ctx.io.signal.aborted) return resolve();
      ctx.io.signal.addEventListener('abort', stop, { once: true });
    } else {
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
    }
  });
  await new Promise<void>((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections?.();
  });
  if (!ctx.flags.json) ctx.out(p.gray(`Stopped. ${count} event${count === 1 ? '' : 's'} received.`));
  return EXIT.OK;
}
