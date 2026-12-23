// User configuration: ~/.config/kemypay/config.json (or $XDG_CONFIG_HOME/kemypay, or $KEMYPAY_CONFIG_DIR),
// readable by the owner only (0600, folder 0700).
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export interface Config {
  /** Secret API key, sk_test_… (sk_live_… only with --live). */
  api_key?: string;
  /** Signing secret of your webhook endpoint (whsec_…) or of a service. */
  webhook_secret?: string;
  /** Default webhook endpoint code for `trigger`. */
  endpoint?: string;
  /** Override of the API base URL. */
  api_base?: string;
}

export const CONFIG_KEYS = {
  'webhook-secret': 'webhook_secret',
  endpoint: 'endpoint',
  'api-base': 'api_base',
} as const satisfies Record<string, keyof Config>;

export type Env = Record<string, string | undefined>;

export function configDir(env: Env): string {
  if (env.KEMYPAY_CONFIG_DIR) return env.KEMYPAY_CONFIG_DIR;
  const base = env.XDG_CONFIG_HOME || join(env.HOME || homedir(), '.config');
  return join(base, 'kemypay');
}

export function configPath(env: Env): string {
  return join(configDir(env), 'config.json');
}

export class ConfigError extends Error {
  override name = 'ConfigError';
}

export function loadConfig(env: Env): Config {
  const path = configPath(env);
  if (!existsSync(path)) return {};
  try {
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Config) : {};
  } catch {
    throw new ConfigError(`The config file ${path} is not valid JSON. Fix it or delete it, then run \`kemypay login\` again.`);
  }
}

export function saveConfig(env: Env, config: Config): string {
  const dir = configDir(env);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try {
    chmodSync(dir, 0o700);
  } catch {
    /* not our folder (e.g. a shared XDG dir): the file mode below still protects the key */
  }
  const path = configPath(env);
  const clean = Object.fromEntries(Object.entries(config).filter(([, v]) => v !== undefined && v !== ''));
  writeFileSync(path, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
  chmodSync(path, 0o600);
  return path;
}

export function deleteConfig(env: Env): boolean {
  const path = configPath(env);
  if (!existsSync(path)) return false;
  rmSync(path);
  return true;
}

/** True if the file can be read by the group or others. */
export function configTooOpen(env: Env): boolean {
  const path = configPath(env);
  if (!existsSync(path) || process.platform === 'win32') return false;
  return (statSync(path).mode & 0o077) !== 0;
}

export type KeyKind = 'test' | 'live';

/** Validates the shape of a secret key. Returns its mode, or an error message. */
export function checkSecretKey(key: string): { ok: true; mode: KeyKind } | { ok: false; message: string } {
  const k = key.trim();
  if (/^pk_(test|live)_/.test(k)) {
    return { ok: false, message: 'This is a publishable key (pk_…). The CLI needs a secret key: sk_test_… from Developers → API keys.' };
  }
  const m = /^sk_(test|live)_[A-Za-z0-9_-]{8,}$/.exec(k);
  if (!m) return { ok: false, message: 'Not a KemyPay secret key. Expected sk_test_… (or sk_live_… with --live).' };
  return { ok: true, mode: m[1] as KeyKind };
}

export function keyMode(key: string | undefined): KeyKind | null {
  if (!key) return null;
  return key.startsWith('sk_live_') ? 'live' : key.startsWith('sk_test_') ? 'test' : null;
}
