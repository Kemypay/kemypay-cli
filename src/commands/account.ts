// login, logout, config
import { createInterface } from 'node:readline';
import type { Parsed } from '../args.js';
import { checkSecretKey, CONFIG_KEYS, configPath, configTooOpen, deleteConfig, saveConfig, type Config } from '../config.js';
import { UsageError, type Context } from '../context.js';
import { maskKey } from '../output.js';
import { EXIT } from '../version.js';

async function readAll(stream: NodeJS.ReadableStream): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of stream) chunks.push(Buffer.isBuffer(c) ? c : Buffer.from(String(c)));
  return Buffer.concat(chunks).toString('utf8');
}

/** Reads a line without echoing it (TTY only). */
function readHidden(ctx: Context, prompt: string): Promise<string> {
  const stdin = ctx.io.stdin as NodeJS.ReadStream;
  return new Promise((resolve) => {
    const rl = createInterface({ input: stdin, output: process.stderr, terminal: true });
    const rlAny = rl as unknown as { _writeToOutput: (s: string) => void; output: NodeJS.WritableStream };
    let prompted = false;
    rlAny._writeToOutput = (s: string) => {
      if (!prompted) {
        prompted = true;
        rlAny.output.write(s);
      } else if (s.includes('\n') || s.includes('\r')) rlAny.output.write('\n');
    };
    rl.question(prompt, (answer) => {
      rl.close();
      resolve(answer);
    });
  });
}

export async function login(ctx: Context): Promise<number> {
  let key = ctx.flags.apiKey;
  if (!key) {
    const stdin = ctx.io.stdin;
    if (!stdin) throw new UsageError('No key given.', 'kemypay login --api-key sk_test_…');
    if (stdin.isTTY) {
      ctx.err('Paste your secret key from Developers → API keys (it will not be shown).');
      key = await readHidden(ctx, 'Secret key (sk_test_…): ');
    } else {
      key = (await readAll(stdin)).trim();
    }
  }
  key = key.trim();
  const check = checkSecretKey(key);
  if (!check.ok) throw new UsageError(check.message);
  if (check.mode === 'live') {
    if (!ctx.flags.live) {
      throw new UsageError('Live keys (sk_live_…) are refused by default: the CLI is a development tool.', 'Use a sk_test_ key. If you really need it: kemypay login --live');
    }
    ctx.warn('saving a LIVE key. Anyone who can read your user files can move real money. Prefer a sk_test_ key.');
  }
  const config: Config = { ...ctx.config, api_key: key };
  const path = saveConfig(ctx.env, config);
  if (ctx.flags.json) ctx.json({ saved: true, mode: check.mode, key: maskKey(key), path });
  else ctx.out(`${ctx.paint.green('✔')} Key ${ctx.paint.bold(maskKey(key))} (${check.mode}) saved in ${path} ${ctx.paint.gray('(0600)')}`);
  return EXIT.OK;
}

export async function logout(ctx: Context): Promise<number> {
  const removed = deleteConfig(ctx.env);
  if (ctx.flags.json) ctx.json({ removed });
  else ctx.out(removed ? `${ctx.paint.green('✔')} Settings deleted.` : 'Nothing to delete.');
  return EXIT.OK;
}

export async function config(ctx: Context, args: Parsed): Promise<number> {
  const [, action = 'show', name, value] = args.positionals;
  const p = ctx.paint;
  switch (action) {
    case 'path':
      if (ctx.flags.json) ctx.json({ path: configPath(ctx.env) });
      else ctx.out(configPath(ctx.env));
      return EXIT.OK;
    case 'show': {
      const c = ctx.config;
      const view = {
        path: configPath(ctx.env),
        api_key: c.api_key ? maskKey(c.api_key) : null,
        webhook_secret: c.webhook_secret ? maskKey(c.webhook_secret) : null,
        endpoint: c.endpoint ?? null,
        api_base: c.api_base ?? null,
        overridden_by_env: ['KEMYPAY_API_KEY', 'KEMYPAY_WEBHOOK_SECRET', 'KEMYPAY_API_BASE'].filter((k) => ctx.env[k]),
      };
      if (ctx.flags.json) ctx.json(view);
      else {
        ctx.out(`${p.dim('file')}            ${view.path}`);
        ctx.out(`${p.dim('api key')}         ${view.api_key ?? p.gray('(not set — run kemypay login)')}`);
        ctx.out(`${p.dim('webhook secret')}  ${view.webhook_secret ?? p.gray('(not set)')}`);
        ctx.out(`${p.dim('endpoint')}        ${view.endpoint ?? p.gray('(not set)')}`);
        ctx.out(`${p.dim('api base')}        ${view.api_base ?? p.gray('https://api.kemypay.com/v1 (default)')}`);
        if (view.overridden_by_env.length) ctx.out(p.yellow(`Overridden by environment: ${view.overridden_by_env.join(', ')}`));
      }
      if (configTooOpen(ctx.env)) ctx.warn(`${view.path} can be read by other users. Run: chmod 600 "${view.path}"`);
      return EXIT.OK;
    }
    case 'set':
    case 'unset': {
      if (!name || !(name in CONFIG_KEYS)) {
        throw new UsageError(`Unknown setting${name ? `: ${name}` : ''}.`, `Settings: ${Object.keys(CONFIG_KEYS).join(', ')}. The API key is set with \`kemypay login\`.`);
      }
      const field = CONFIG_KEYS[name as keyof typeof CONFIG_KEYS];
      if (action === 'set' && (value === undefined || value === '')) throw new UsageError(`Missing value: kemypay config set ${name} <value>`);
      if (action === 'set' && field === 'api_base') {
        const { checkApiBase } = await import('../api.js');
        const problem = checkApiBase(value!);
        if (problem) throw new UsageError(problem);
      }
      const next: Config = { ...ctx.config, [field]: action === 'set' ? value : undefined };
      saveConfig(ctx.env, next);
      const shown = action === 'unset' ? null : field === 'webhook_secret' ? maskKey(value) : value;
      if (ctx.flags.json) ctx.json({ [name]: shown });
      else ctx.out(action === 'set' ? `${p.green('✔')} ${name} = ${shown}` : `${p.green('✔')} ${name} removed`);
      return EXIT.OK;
    }
    default:
      throw new UsageError(`Unknown config action: ${action}`, 'kemypay config show | path | set <name> <value> | unset <name>');
  }
}

export function requireNoExtra(args: Parsed, count: number, usage: string): void {
  if (args.positionals.length > count) throw new UsageError(`Unexpected argument: ${args.positionals[count]}`, usage);
}

