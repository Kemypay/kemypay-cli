// Shared state of one CLI run: streams, environment, config, colours, API client.
import { ApiClient, ApiError, checkApiBase, NetworkError, type FetchLike } from './api.js';
import { ConfigError, keyMode, loadConfig, type Config, type Env } from './config.js';
import { painter, useColour, type Paint, type Writable } from './output.js';
import { DEFAULT_API_BASE, EXIT } from './version.js';

export interface Io {
  stdout: Writable;
  stderr: Writable;
  stdin?: NodeJS.ReadableStream & { isTTY?: boolean; setRawMode?: (mode: boolean) => unknown };
  env?: Env;
  /** Replaces global fetch (tests). */
  fetch?: FetchLike;
  now?: () => Date;
  /** Stops long-running commands (`listen`). Defaults to SIGINT / SIGTERM. */
  signal?: AbortSignal;
  /** Called once `listen` accepts connections. */
  onListening?: (info: { host: string; port: number; url: string }) => void;
}

export interface GlobalFlags {
  json: boolean;
  noColor: boolean;
  apiKey?: string;
  apiBase?: string;
  live: boolean;
}

/** An error to show and the exit code to return. */
export class CliError extends Error {
  constructor(
    message: string,
    readonly exitCode: number = EXIT.ERROR,
    readonly hint?: string,
  ) {
    super(message);
  }
}

export class UsageError extends CliError {
  constructor(message: string, hint?: string) {
    super(message, EXIT.USAGE, hint);
  }
}

export class Context {
  readonly env: Env;
  readonly paint: Paint;
  readonly errPaint: Paint;
  private cachedConfig: Config | null = null;

  constructor(
    readonly io: Io,
    readonly flags: GlobalFlags,
  ) {
    this.env = io.env ?? process.env;
    this.paint = painter(useColour(io.stdout, this.env, flags));
    this.errPaint = painter(useColour(io.stderr, this.env, { noColor: flags.noColor }));
  }

  get config(): Config {
    if (!this.cachedConfig) {
      try {
        this.cachedConfig = loadConfig(this.env);
      } catch (e) {
        if (e instanceof ConfigError) throw new CliError(e.message);
        throw e;
      }
    }
    return this.cachedConfig;
  }

  now(): Date {
    return this.io.now ? this.io.now() : new Date();
  }

  out(text = ''): void {
    this.io.stdout.write(text + '\n');
  }

  err(text = ''): void {
    this.io.stderr.write(text + '\n');
  }

  json(value: unknown): void {
    this.io.stdout.write(JSON.stringify(value, null, 2) + '\n');
  }

  warn(text: string): void {
    this.err(`${this.errPaint.yellow('Warning:')} ${text}`);
  }

  apiBase(): string {
    const base = this.flags.apiBase ?? this.env.KEMYPAY_API_BASE ?? this.config.api_base ?? DEFAULT_API_BASE;
    const problem = checkApiBase(base);
    if (problem) throw new UsageError(problem);
    return base;
  }

  /** --api-key, then KEMYPAY_API_KEY, then the config file. A live key needs --live. */
  apiKey(): string {
    const key = this.flags.apiKey ?? this.env.KEMYPAY_API_KEY ?? this.config.api_key;
    if (!key) {
      throw new CliError('No API key.', EXIT.USAGE, 'Run `kemypay login`, or set KEMYPAY_API_KEY=sk_test_…');
    }
    const mode = keyMode(key);
    if (mode === null) throw new CliError('The API key is not a secret key (sk_test_… or sk_live_…).', EXIT.USAGE);
    if (mode === 'live') {
      if (!this.flags.live) {
        throw new CliError('This is a live key (sk_live_…). Real money is at stake.', EXIT.USAGE, 'Use a sk_test_ key, or add --live if you really mean it.');
      }
      this.warn('using a LIVE key (sk_live_…).');
    }
    return key;
  }

  client(): ApiClient {
    return new ApiClient({ apiKey: this.apiKey(), apiBase: this.apiBase(), fetch: this.io.fetch });
  }

  /** --secret, then KEMYPAY_WEBHOOK_SECRET, then the config file. */
  webhookSecret(flag?: string): string | undefined {
    return flag ?? this.env.KEMYPAY_WEBHOOK_SECRET ?? this.config.webhook_secret ?? undefined;
  }

  /** Prints an error the user can act on. Never prints the API key. */
  report(error: unknown): number {
    const p = this.errPaint;
    if (error instanceof ApiError) {
      if (this.flags.json) {
        this.json({ error: { status: error.status, code: error.code, message: error.message, details: error.details, request_id: error.requestId } });
      } else {
        this.err(`${p.red('Error')} ${p.bold(error.code)} (HTTP ${error.status}): ${error.message}`);
        if (error.details && typeof error.details === 'object' && Object.keys(error.details).length > 0) {
          for (const [k, v] of Object.entries(error.details as Record<string, unknown>)) {
            this.err(`  ${p.dim(k + ':')} ${typeof v === 'string' ? v : JSON.stringify(v)}`);
          }
        }
        if (error.requestId) this.err(`  ${p.dim('Request ID:')} ${error.requestId}  ${p.gray('(give it to support: hi@kemypay.com)')}`);
        const hint = hintFor(error.code);
        if (hint) this.err(`  ${p.cyan('Hint:')} ${hint}`);
      }
      return EXIT.ERROR;
    }
    if (error instanceof CliError) {
      if (this.flags.json) this.json({ error: { code: error.exitCode === EXIT.USAGE ? 'USAGE' : 'ERROR', message: error.message, hint: error.hint ?? null } });
      else {
        this.err(`${p.red('Error:')} ${error.message}`);
        if (error.hint) this.err(`  ${p.cyan('Hint:')} ${error.hint}`);
      }
      return error.exitCode;
    }
    if (error instanceof NetworkError) {
      if (this.flags.json) this.json({ error: { code: 'NETWORK_ERROR', message: error.message } });
      else this.err(`${p.red('Error:')} ${error.message}`);
      return EXIT.ERROR;
    }
    const e = error as Error;
    const key = this.flags.apiKey ?? this.env.KEMYPAY_API_KEY;
    const msg = key ? String(e?.message ?? e).split(key).join('sk_…') : String(e?.message ?? e);
    this.err(`${p.red('Error:')} ${msg}`);
    return EXIT.ERROR;
  }
}

function hintFor(code: string): string | null {
  switch (code) {
    case 'AUTHENTICATION_REQUIRED':
    case 'AUTHENTICATION_FAILED':
      return 'Check your key (`kemypay config show`) and its mode: test keys only see test data.';
    case 'IP_NOT_ALLOWED':
      return 'Add the public IP of this machine to the allowed IPs of your key in your dashboard.';
    case 'RESOURCE_NOT_FOUND':
      return 'Check the endpoint code (Developers → Webhooks) and the key mode (test or live).';
    case 'RATE_LIMIT_EXCEEDED':
      return 'Up to 10 test events per minute. Wait a moment and try again.';
    default:
      return null;
  }
}
