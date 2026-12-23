import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ALL_EVENT_TYPES, EVENT_GROUPS, sampleEvent, TEST_EVENT_TYPES } from '../src/events.js';
import { eventAmount, painter, useColour } from '../src/output.js';
import { VERSION } from '../src/version.js';
import { cli } from './helpers.js';

// Internal names are checked by their SHA-256 fingerprint, so this public file never spells them out.
const FORBIDDEN_FINGERPRINTS = new Set<string>(["7f9f0fee24a32d38","32c002a10b29b0e3","e0cdb825437213f3","6fc5dc837b912078","697e7458abc07661","e112c4b7454aa135","95a5bde3268419e6","cb4043b2b7f31179","7584adda721543c1"]);
const fingerprint = (w: string): string => createHash('sha256').update(w).digest('hex').slice(0, 16);
const forbiddenWords = (text: string): string[] =>
  (text.toLowerCase().match(/[a-z0-9]+(?:\.[a-z0-9]+)*/g) ?? []).filter((w) => FORBIDDEN_FINGERPRINTS.has(fingerprint(w)));


const root = join(__dirname, '..');

describe('cli', () => {
  it('--help and no arguments print the main help, exit 0', async () => {
    for (const argv of [[], ['--help'], ['-h']]) {
      const r = await cli(argv);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain('kemypay <command>');
      expect(r.stdout).toContain('listen');
    }
  });

  it('every command has its own help', async () => {
    for (const c of ['login', 'logout', 'config', 'trigger', 'listen', 'replay', 'webhooks', 'events']) {
      const r = await cli([c, '--help']);
      expect(r.code).toBe(0);
      expect(r.stdout).toContain('Usage');
    }
  });

  it('--version matches package.json', async () => {
    const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    expect(VERSION).toBe(pkg.version);
    expect((await cli(['--version'])).stdout.trim()).toBe(`kemypay ${pkg.version}`);
    expect(JSON.parse((await cli(['--version', '--json'])).stdout)).toEqual({ version: pkg.version });
  });

  it('unknown command / option / subcommand → exit 2', async () => {
    expect((await cli(['frobnicate'])).code).toBe(2);
    const opt = await cli(['trigger', 'payment_session.completed', '--bogus']);
    expect(opt.code).toBe(2);
    expect(opt.stderr).toContain('--bogus');
    expect((await cli(['webhooks', 'explode'])).code).toBe(2);
    expect((await cli(['webhooks'])).code).toBe(2);
  });

  it('events lists every group, crypto first, json too', async () => {
    const r = await cli(['events']);
    expect(r.stdout.indexOf('crypto.payment.paid')).toBeLessThan(r.stdout.indexOf('mobile_money.collection.completed'));
    const json = JSON.parse((await cli(['events', '--json'])).stdout);
    expect(json[0].group).toBe('Crypto payments');
    expect(json.flatMap((g: { types: { type: string }[] }) => g.types.map((t) => t.type))).toEqual(ALL_EVENT_TYPES);
  });
});

describe('samples', () => {
  it('every amount is a string and every sample is in test mode', () => {
    for (const t of ALL_EVENT_TYPES.filter((x) => !x.startsWith('card.'))) {
      const e = sampleEvent(t);
      expect(e.mode).toBe('test');
      expect(e.type).toBe(t);
      for (const [k, v] of Object.entries(e.data)) {
        if (/amount|fee|value|net|total/.test(k) && v !== null && typeof v !== 'object') expect(typeof v, `${t}.${k}`).toBe('string');
      }
    }
  });

  it('payment sessions default to USD, the test-event list is documented', () => {
    expect(sampleEvent('payment_session.completed').data).toMatchObject({ currency: 'USD', amount: '49.00' });
    expect(TEST_EVENT_TYPES).toEqual(['payment_session.completed', 'payment_session.expired', 'payment_session.cancelled']);
    expect(EVENT_GROUPS[0]!.name).toBe('Crypto payments');
  });

  it('eventAmount picks the right field', () => {
    expect(eventAmount({ amount_received: '26.000000', amount: '25.000000', currency: 'USDT' })).toBe('26.000000 USDT');
    expect(eventAmount({ amount_received: '0.000000', amount: '25.000000', currency: 'USDT' })).toBe('25.000000 USDT');
    expect(eventAmount({})).toBeNull();
  });
});

describe('output', () => {
  it('colours only on a TTY, never with NO_COLOR, --no-color or --json', () => {
    expect(useColour({ write: () => 0, isTTY: true }, {}, {})).toBe(true);
    expect(useColour({ write: () => 0, isTTY: false }, {}, {})).toBe(false);
    expect(useColour({ write: () => 0, isTTY: true }, { NO_COLOR: '1' }, {})).toBe(false);
    expect(useColour({ write: () => 0, isTTY: true }, {}, { noColor: true })).toBe(false);
    expect(useColour({ write: () => 0, isTTY: true }, {}, { json: true })).toBe(false);
    expect(useColour({ write: () => 0, isTTY: false }, { FORCE_COLOR: '1' }, {})).toBe(true);
    expect(painter(true).green('x')).toBe('\u001b[32mx\u001b[39m');
    expect(painter(false).green('x')).toBe('x');
  });
});

describe('hygiene', () => {
  function files(dir: string): string[] {
    return readdirSync(dir).flatMap((f) => {
      const p = join(dir, f);
      return statSync(p).isDirectory() ? files(p) : [p];
    });
  }
  const published = [...files(join(root, 'src')), join(root, 'README.md'), join(root, 'package.json'), join(root, 'CHANGELOG.md')];

  it('no internal provider names, no regional positioning in what we publish', () => {
    for (const f of published) {
      const text = readFileSync(f, 'utf8');
      expect(forbiddenWords(text), f).toEqual([]);
      expect(text, f).not.toMatch(/africa|diaspora|afrique/i);
    }
  });

  it('only the public contact address', () => {
    for (const f of published) {
      const emails = readFileSync(f, 'utf8').match(/[\w.+-]+@[\w-]+\.[\w.]+/g) ?? [];
      for (const e of emails) expect(e, f).toBe('hi@kemypay.com');
    }
  });
});
