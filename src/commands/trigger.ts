// trigger <event>: through KemyPay (test-event) or locally (--local)
import { str, type Parsed } from '../args.js';
import { CliError, UsageError, type Context } from '../context.js';
import { ALL_EVENT_TYPES, hasSample, sampleEvent, TEST_EVENT_TYPES } from '../events.js';
import { checkForwardUrl, forward, signedHeaders } from '../forward.js';
import { eventAmount, eventLine } from '../output.js';
import { EXIT } from '../version.js';

const AMOUNT = /^\d+(\.\d+)?$/;

function parseData(raw: string | undefined): Record<string, unknown> {
  if (raw === undefined) return {};
  try {
    const v = JSON.parse(raw) as unknown;
    if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error();
    return v as Record<string, unknown>;
  } catch {
    throw new UsageError('--data must be a JSON object, e.g. \'{"order_id":"order-77"}\'.');
  }
}

export async function trigger(ctx: Context, args: Parsed): Promise<number> {
  const type = args.positionals[1];
  if (!type) throw new UsageError('Missing event type.', `kemypay trigger payment_session.completed --endpoint <code>   (documented: ${TEST_EVENT_TYPES.join(', ')})`);
  if (args.positionals.length > 2) throw new UsageError(`Unexpected argument: ${args.positionals[2]}`);

  const reference = str(args.values, 'reference');
  const amount = str(args.values, 'amount');
  if (amount !== undefined && !AMOUNT.test(amount)) throw new UsageError('--amount must be a decimal string, e.g. "49.00".');
  const overrides: Record<string, unknown> = { ...parseData(str(args.values, 'data')) };
  if (reference !== undefined) overrides.reference = reference;
  if (amount !== undefined) overrides.amount = amount;

  return args.values.local === true ? triggerLocal(ctx, args, type, overrides) : triggerRemote(ctx, args, type, overrides);
}

async function triggerRemote(ctx: Context, args: Parsed, type: string, overrides: Record<string, unknown>): Promise<number> {
  if (str(args.values, 'forward-to')) throw new UsageError('--forward-to works with --local only.', 'To receive the event on localhost, run `kemypay listen` behind a tunnel registered as your endpoint.');
  if (str(args.values, 'data')) throw new UsageError('--data works with --local only. With KemyPay, use --reference and --amount.');
  const endpoint = str(args.values, 'endpoint') ?? ctx.config.endpoint;
  if (!endpoint) {
    throw new UsageError('Missing --endpoint <code>.', 'Copy the code from Developers → Webhooks (or `kemypay webhooks list`), or save it: kemypay config set endpoint <code>');
  }
  if (!/^[0-9a-fA-F-]{8,64}$/.test(endpoint)) throw new UsageError(`Not an endpoint code: ${endpoint}`);
  if (!TEST_EVENT_TYPES.includes(type)) {
    ctx.warn(`${type} is not in the documented test events (${TEST_EVENT_TYPES.join(', ')}). Sending anyway; KemyPay will refuse it if unsupported.${hasSample(type) ? ` Tip: kemypay trigger ${type} --local --forward-to <url>` : ''}`);
  }
  const body: Record<string, unknown> = { event: type };
  if (Object.keys(overrides).length > 0) body.data = overrides;

  const res = await ctx.client().post<{ delivery_code?: string; event?: string; mode?: string; url?: string; payload?: unknown; message?: string }>(
    `/webhooks/${encodeURIComponent(endpoint)}/test-event`,
    body,
  );
  if (ctx.flags.json) {
    ctx.json({ ...res.data, request_id: res.requestId });
    return EXIT.OK;
  }
  const p = ctx.paint;
  const d = res.data ?? {};
  ctx.out(`${p.green('✔')} Test event ${p.bold(d.event ?? type)} queued ${p.gray('(signed like a live event, "mode": "test", no money moves)')}`);
  if (d.url) ctx.out(`  ${p.dim('to')}        ${d.url}`);
  if (d.delivery_code) ctx.out(`  ${p.dim('delivery')}  ${d.delivery_code}`);
  if (res.requestId) ctx.out(`  ${p.dim('request')}   ${res.requestId}`);
  ctx.out(p.gray(`  Result: kemypay webhooks deliveries ${endpoint}`));
  return EXIT.OK;
}

async function triggerLocal(ctx: Context, args: Parsed, type: string, overrides: Record<string, unknown>): Promise<number> {
  const target = str(args.values, 'forward-to');
  if (!target) throw new UsageError('--local needs --forward-to <url>, e.g. http://localhost:3000/webhooks/kemypay');
  const urlProblem = checkForwardUrl(target);
  if (urlProblem) throw new UsageError(urlProblem);
  if (!ALL_EVENT_TYPES.includes(type)) throw new UsageError(`Unknown event type: ${type}`, 'See `kemypay events`.');
  if (!hasSample(type) && Object.keys(overrides).length === 0) {
    throw new UsageError(`No sample for ${type} yet.`, 'Pass the fields of data with --data \'{…}\', or use `kemypay replay <file>` with a real event.');
  }
  const secret = ctx.webhookSecret(str(args.values, 'secret'));
  if (!secret) throw new UsageError('Missing signing secret.', 'Pass --secret whsec_…, set KEMYPAY_WEBHOOK_SECRET or run `kemypay config set webhook-secret whsec_…`.');

  const now = ctx.now();
  const event = sampleEvent(type, { now, overrides });
  const raw = JSON.stringify(event);
  const headers = signedHeaders(raw, type, event.id, secret, Math.floor(now.getTime() / 1000));
  const result = await forward(target, raw, headers, { fetch: ctx.io.fetch });

  if (ctx.flags.json) {
    ctx.json({ event, forward: { url: target, status: result.status ?? null, error: result.error ?? null, ms: result.ms } });
  } else {
    ctx.out(
      eventLine(
        {
          time: now,
          type,
          id: event.id,
          amount: eventAmount(event.data),
          status: typeof event.data.status === 'string' ? event.data.status : null,
          mode: event.mode,
          verified: 'signed',
          forward: result,
        },
        ctx.paint,
      ),
    );
  }
  if (result.error && ctx.flags.json) return EXIT.ERROR;
  if (result.error) throw new CliError(`Could not reach ${target}: ${result.error}`, EXIT.ERROR, 'Is your server running?');
  return result.status !== undefined && result.status >= 200 && result.status < 300 ? EXIT.OK : EXIT.ERROR;
}
