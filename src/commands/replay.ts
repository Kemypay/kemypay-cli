// replay <file>: send a saved event again, re-signed now.
import { readFileSync } from 'node:fs';
import { str, type Parsed } from '../args.js';
import { CliError, UsageError, type Context } from '../context.js';
import { checkForwardUrl, forward, signedHeaders } from '../forward.js';
import { eventAmount, eventLine } from '../output.js';
import { EXIT } from '../version.js';

/** Returns the raw body to send: the event file itself, or the body of a delivery saved by listen. */
export function extractBody(fileContent: string): { raw: string; savedHeaders: Record<string, string> } {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fileContent);
  } catch {
    throw new CliError('The file is not valid JSON.');
  }
  if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
    const obj = parsed as Record<string, unknown>;
    if (typeof obj.body === 'string' && obj.headers && typeof obj.headers === 'object') {
      return { raw: obj.body, savedHeaders: obj.headers as Record<string, string> };
    }
    if (typeof obj.type === 'string') return { raw: fileContent.replace(/\s+$/, ''), savedHeaders: {} };
  }
  throw new CliError('Not a KemyPay event: expected {"id","type","data",…} or a delivery saved by `kemypay listen --save-dir`.');
}

export async function replay(ctx: Context, args: Parsed): Promise<number> {
  const file = args.positionals[1];
  if (!file) throw new UsageError('Missing event file.', 'kemypay replay event.json --forward-to http://localhost:3000/webhooks/kemypay');
  const target = str(args.values, 'forward-to');
  if (!target) throw new UsageError('Missing --forward-to <url>.');
  const problem = checkForwardUrl(target);
  if (problem) throw new UsageError(problem);
  const secret = ctx.webhookSecret(str(args.values, 'secret'));
  if (!secret) throw new UsageError('Missing signing secret.', 'Pass --secret whsec_…, set KEMYPAY_WEBHOOK_SECRET or run `kemypay config set webhook-secret whsec_…`.');

  let content: string;
  try {
    content = readFileSync(file, 'utf8');
  } catch {
    throw new CliError(`Cannot read ${file}`);
  }
  const { raw, savedHeaders } = extractBody(content);
  let event: Record<string, unknown>;
  try {
    event = JSON.parse(raw) as Record<string, unknown>;
  } catch {
    throw new CliError('The saved body is not valid JSON.');
  }
  const type = typeof event.type === 'string' ? event.type : savedHeaders['x-kemypay-event'] ?? 'unknown';
  const id = typeof event.id === 'string' ? event.id : '';
  const now = ctx.now();
  const headers = signedHeaders(raw, type, id, secret, Math.floor(now.getTime() / 1000), {
    ...(savedHeaders['x-kemypay-idempotency-key'] ? { 'x-kemypay-idempotency-key': savedHeaders['x-kemypay-idempotency-key'] } : {}),
  });
  const result = await forward(target, raw, headers, { fetch: ctx.io.fetch });
  const data = (event.data && typeof event.data === 'object' ? event.data : {}) as Record<string, unknown>;

  if (ctx.flags.json) {
    ctx.json({ id, type, forward: { url: target, status: result.status ?? null, error: result.error ?? null, ms: result.ms } });
  } else {
    ctx.out(
      eventLine(
        {
          time: now,
          type,
          id,
          amount: eventAmount(data),
          status: typeof data.status === 'string' ? data.status : null,
          mode: typeof event.mode === 'string' ? event.mode : null,
          verified: 'signed',
          forward: result,
        },
        ctx.paint,
      ),
    );
    ctx.out(ctx.paint.gray('  Same event id as the original: your server should process it only once.'));
  }
  if (result.error && ctx.flags.json) return EXIT.ERROR;
  if (result.error) throw new CliError(`Could not reach ${target}: ${result.error}`, EXIT.ERROR, 'Is your server running?');
  return result.status !== undefined && result.status >= 200 && result.status < 300 ? EXIT.OK : EXIT.ERROR;
}
