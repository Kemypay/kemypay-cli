// webhooks list | deliveries | rotate-secret | verify
import { readFileSync } from 'node:fs';
import { int, str, type Parsed } from '../args.js';
import { saveConfig } from '../config.js';
import { CliError, UsageError, type Context } from '../context.js';
import { eventAmount, maskKey, table } from '../output.js';
import { DEFAULT_TOLERANCE_SECONDS, verifySignature } from '../signature.js';
import { EXIT } from '../version.js';

interface Endpoint {
  code: string;
  url: string;
  events?: string[];
  description?: string | null;
  is_active?: boolean;
  consecutive_failures?: number;
  last_success_at?: string | null;
  last_failure_at?: string | null;
}

interface Delivery {
  code: string;
  event_type: string;
  status: string;
  attempt?: number;
  response_status?: number | null;
  duration_ms?: number | null;
  next_retry_at?: string | null;
  created_at?: string | null;
}

const UUIDISH = /^[0-9a-fA-F-]{8,64}$/;

function endpointCode(args: Parsed, index: number, usage: string): string {
  const code = args.positionals[index];
  if (!code) throw new UsageError('Missing endpoint code.', usage);
  if (!UUIDISH.test(code)) throw new UsageError(`Not an endpoint code: ${code}`, 'Copy the code from Developers → Webhooks, or run `kemypay webhooks list`.');
  return code;
}

export async function list(ctx: Context): Promise<number> {
  const res = await ctx.client().get<Endpoint[]>('/webhooks');
  const endpoints = Array.isArray(res.data) ? res.data : [];
  if (ctx.flags.json) {
    ctx.json(endpoints);
    return EXIT.OK;
  }
  const p = ctx.paint;
  if (endpoints.length === 0) {
    ctx.out('No webhook endpoint yet. Add one in Developers → Webhooks (https:// URL, tick the events you want).');
    return EXIT.OK;
  }
  const rows = [['CODE', 'STATUS', 'EVENTS', 'FAILURES', 'URL']];
  for (const e of endpoints) {
    const events = e.events ?? [];
    rows.push([
      e.code,
      e.is_active === false ? p.red('disabled') : p.green('active'),
      events.includes('*') ? 'all' : String(events.length),
      String(e.consecutive_failures ?? 0),
      e.url,
    ]);
  }
  ctx.out(table(rows, p));
  if (res.requestId) ctx.out(p.gray(`request ${res.requestId}`));
  return EXIT.OK;
}

export async function deliveries(ctx: Context, args: Parsed): Promise<number> {
  const code = endpointCode(args, 2, 'kemypay webhooks deliveries <code>');
  const limit = int(args.values, 'limit', { min: 1, max: 100 });
  const page = int(args.values, 'page', { min: 1 });
  const res = await ctx.client().get<Delivery[]>(`/webhooks/${encodeURIComponent(code)}/deliveries`, { limit, page });
  const items = Array.isArray(res.data) ? res.data : [];
  if (ctx.flags.json) {
    ctx.json({ data: items, meta: res.meta });
    return EXIT.OK;
  }
  const p = ctx.paint;
  if (items.length === 0) {
    ctx.out('No delivery yet for this endpoint. Send one: kemypay trigger payment_session.completed --endpoint ' + code);
    return EXIT.OK;
  }
  const rows = [['CREATED', 'EVENT', 'STATUS', 'HTTP', 'ATTEMPT', 'MS', 'DELIVERY']];
  for (const d of items) {
    const ok = d.status === 'delivered' || d.status === 'success' || (d.response_status !== undefined && d.response_status !== null && d.response_status >= 200 && d.response_status < 300);
    rows.push([
      (d.created_at ?? '').replace('T', ' ').slice(0, 19),
      d.event_type,
      (ok ? p.green : d.status === 'pending' ? p.yellow : p.red)(d.status),
      d.response_status === null || d.response_status === undefined ? '—' : String(d.response_status),
      String(d.attempt ?? '—'),
      d.duration_ms === null || d.duration_ms === undefined ? '—' : String(d.duration_ms),
      d.code,
    ]);
  }
  ctx.out(table(rows, p));
  return EXIT.OK;
}

export async function rotateSecret(ctx: Context, args: Parsed): Promise<number> {
  const code = endpointCode(args, 2, 'kemypay webhooks rotate-secret <code>');
  const res = await ctx.client().post<{ code: string; secret: string; message?: string }>(`/webhooks/${encodeURIComponent(code)}/rotate-secret`);
  const secret = res.data?.secret;
  if (typeof secret !== 'string' || secret === '') throw new CliError('The API did not return a new secret.');
  const save = args.values.save === true;
  if (save) saveConfig(ctx.env, { ...ctx.config, webhook_secret: secret });
  if (ctx.flags.json) {
    ctx.json({ code: res.data.code ?? code, secret, saved: save });
    return EXIT.OK;
  }
  const p = ctx.paint;
  ctx.out(`${p.green('✔')} New signing secret for ${code}:`);
  ctx.out(`  ${p.bold(secret)}`);
  ctx.out(p.yellow('The previous secret no longer works. Put this one on your server now; it is shown only once.'));
  if (save) ctx.out(`${p.green('✔')} Saved as your webhook-secret (${maskKey(secret)}).`);
  return EXIT.OK;
}

async function readPayload(ctx: Context, source: string): Promise<Buffer> {
  if (source === '-') {
    if (!ctx.io.stdin) throw new UsageError('No standard input to read the payload from.');
    const chunks: Buffer[] = [];
    for await (const c of ctx.io.stdin) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
    return Buffer.concat(chunks);
  }
  try {
    return readFileSync(source);
  } catch {
    throw new CliError(`Cannot read the payload file: ${source}`);
  }
}

export async function verify(ctx: Context, args: Parsed): Promise<number> {
  const usage = 'kemypay webhooks verify --payload body.json --header "t=…,v1=…" --secret whsec_…';
  const source = str(args.values, 'payload');
  const header = str(args.values, 'header');
  if (!source) throw new UsageError('Missing --payload <file> (or - for standard input).', usage);
  if (!header) throw new UsageError('Missing --header "t=<timestamp>,v1=<signature>" (the X-KemyPay-Signature value).', usage);
  const secret = ctx.webhookSecret(str(args.values, 'secret'));
  if (!secret) throw new UsageError('Missing signing secret.', 'Pass --secret whsec_…, set KEMYPAY_WEBHOOK_SECRET or run `kemypay config set webhook-secret whsec_…`.');
  const ignore = args.values['ignore-tolerance'] === true;
  const tolerance = int(args.values, 'tolerance', { min: 0 }) ?? DEFAULT_TOLERANCE_SECONDS;

  const body = await readPayload(ctx, source);
  const result = verifySignature(body, header, secret, { toleranceSeconds: ignore ? null : tolerance, now: ctx.now().getTime() / 1000 });

  let event: Record<string, unknown> | null = null;
  try {
    event = JSON.parse(body.toString('utf8')) as Record<string, unknown>;
  } catch {
    event = null;
  }
  const summary = event
    ? { id: event.id ?? null, type: event.type ?? null, mode: event.mode ?? null, amount: eventAmount(event.data as Record<string, unknown>) }
    : null;

  if (ctx.flags.json) {
    ctx.json(
      result.valid
        ? { valid: true, timestamp: result.timestamp, age_seconds: result.ageSeconds, event: summary }
        : { valid: false, reason: result.reason, message: result.message, timestamp: result.timestamp, age_seconds: result.ageSeconds, event: summary },
    );
  } else {
    const p = ctx.paint;
    if (result.valid) {
      ctx.out(`${p.green('✔ Valid signature')}  ${p.gray(`signed ${result.ageSeconds}s ago${ignore ? ' (age not checked)' : ''}`)}`);
    } else {
      ctx.out(`${p.red('✘ Invalid')}  ${result.message}`);
      if (result.reason === 'timestamp_outside_tolerance') ctx.out(p.gray(`  signed ${result.ageSeconds}s ago; tolerance ${tolerance}s. Debugging an old delivery? Add --ignore-tolerance.`));
      if (result.reason === 'signature_mismatch') ctx.out(p.gray('  Use the raw body exactly as received (no re-encoded JSON, no added newline) and the secret of this endpoint.'));
    }
    if (summary?.type) ctx.out(p.gray(`  ${summary.type}  ${summary.id ?? ''}${summary.amount ? '  ' + summary.amount : ''}${summary.mode ? '  ' + summary.mode : ''}`));
  }
  return result.valid ? EXIT.OK : EXIT.INVALID_SIGNATURE;
}
