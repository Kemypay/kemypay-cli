import { readFileSync, statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { checkSecretKey, configDir } from '../src/config.js';
import { maskKey } from '../src/output.js';
import { cli, LIVE_KEY, SECRET, tempDir, TEST_KEY } from './helpers.js';

let dir: string;
let cleanup: () => void;
let env: Record<string, string>;

beforeEach(() => {
  ({ dir, cleanup } = tempDir());
  env = { KEMYPAY_CONFIG_DIR: join(dir, 'kemypay') };
});
afterEach(() => cleanup());

const cfgFile = () => join(dir, 'kemypay', 'config.json');

describe('login', () => {
  it('saves a test key with mode 0600 and never prints it in full', async () => {
    const r = await cli(['login', '--api-key', TEST_KEY], { env });
    expect(r.code).toBe(0);
    expect(r.stdout).toContain('sk_test_…abcd');
    expect(r.stdout + r.stderr).not.toContain(TEST_KEY);
    expect(JSON.parse(readFileSync(cfgFile(), 'utf8')).api_key).toBe(TEST_KEY);
    if (process.platform !== 'win32') {
      expect(statSync(cfgFile()).mode & 0o777).toBe(0o600);
      expect(statSync(join(dir, 'kemypay')).mode & 0o777).toBe(0o700);
    }
  });

  it('reads the key from standard input', async () => {
    const r = await cli(['login'], { env, stdin: `${TEST_KEY}\n` });
    expect(r.code).toBe(0);
    expect(JSON.parse(readFileSync(cfgFile(), 'utf8')).api_key).toBe(TEST_KEY);
  });

  it('refuses a live key without --live', async () => {
    const r = await cli(['login', '--api-key', LIVE_KEY], { env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('Live keys (sk_live_…) are refused');
    expect(r.stderr).not.toContain(LIVE_KEY);
    expect(() => readFileSync(cfgFile())).toThrow();
  });

  it('accepts a live key with --live, with a warning', async () => {
    const r = await cli(['login', '--api-key', LIVE_KEY, '--live'], { env });
    expect(r.code).toBe(0);
    expect(r.stderr).toContain('LIVE key');
    expect(r.stdout).toContain('sk_live_…wxyz');
  });

  it('refuses publishable keys and garbage', async () => {
    expect((await cli(['login', '--api-key', 'pk_test_abcdefghijkl'], { env })).stderr).toContain('publishable key');
    expect((await cli(['login', '--api-key', 'hello'], { env })).code).toBe(2);
  });

  it('json output', async () => {
    const r = await cli(['login', '--api-key', TEST_KEY, '--json'], { env });
    expect(JSON.parse(r.stdout)).toMatchObject({ saved: true, mode: 'test', key: 'sk_test_…abcd' });
  });
});

describe('config', () => {
  it('set / show / unset, secrets masked', async () => {
    await cli(['login', '--api-key', TEST_KEY], { env });
    expect((await cli(['config', 'set', 'webhook-secret', SECRET], { env })).stdout).toContain('whsec_…0001');
    expect((await cli(['config', 'set', 'endpoint', '2b7e5c1a-0000-4000-8000-000000000001'], { env })).code).toBe(0);
    const show = await cli(['config', 'show', '--json'], { env });
    const view = JSON.parse(show.stdout);
    expect(view).toMatchObject({ api_key: 'sk_test_…abcd', webhook_secret: 'whsec_…0001', endpoint: '2b7e5c1a-0000-4000-8000-000000000001' });
    expect(show.stdout).not.toContain(SECRET);
    expect(show.stdout).not.toContain(TEST_KEY);
    await cli(['config', 'unset', 'endpoint'], { env });
    expect(JSON.parse((await cli(['config', 'show', '--json'], { env })).stdout).endpoint).toBeNull();
  });

  it('refuses unknown settings and an http API base', async () => {
    expect((await cli(['config', 'set', 'api-key', TEST_KEY], { env })).code).toBe(2);
    const r = await cli(['config', 'set', 'api-base', 'http://api.example.com/v1'], { env });
    expect(r.code).toBe(2);
    expect(r.stderr).toContain('https://');
  });

  it('warns when the file is readable by others', async () => {
    await cli(['login', '--api-key', TEST_KEY], { env });
    if (process.platform === 'win32') return;
    const { chmodSync } = await import('node:fs');
    chmodSync(cfgFile(), 0o644);
    expect((await cli(['config', 'show'], { env })).stderr).toContain('chmod 600');
  });

  it('reports a broken config file clearly', async () => {
    mkdirSync(join(dir, 'kemypay'), { recursive: true });
    writeFileSync(cfgFile(), '{not json');
    const r = await cli(['config', 'show'], { env });
    expect(r.code).toBe(1);
    expect(r.stderr).toContain('not valid JSON');
  });

  it('path follows XDG_CONFIG_HOME', () => {
    expect(configDir({ XDG_CONFIG_HOME: '/x' })).toBe('/x/kemypay');
    expect(configDir({ HOME: '/home/a' })).toBe('/home/a/.config/kemypay');
  });

  it('logout deletes the file', async () => {
    await cli(['login', '--api-key', TEST_KEY], { env });
    expect((await cli(['logout'], { env })).stdout).toContain('deleted');
    expect(() => readFileSync(cfgFile())).toThrow();
  });
});

describe('helpers', () => {
  it('maskKey', () => {
    expect(maskKey(TEST_KEY)).toBe('sk_test_…abcd');
    expect(maskKey('sk_test_short')).toBe('sk_test_…');
    expect(maskKey(undefined)).toBe('(none)');
  });
  it('checkSecretKey', () => {
    expect(checkSecretKey(TEST_KEY)).toEqual({ ok: true, mode: 'test' });
    expect(checkSecretKey(LIVE_KEY)).toEqual({ ok: true, mode: 'live' });
    expect(checkSecretKey('sk_test_x').ok).toBe(false);
  });
});
