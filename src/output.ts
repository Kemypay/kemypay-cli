// Terminal output: colours (optional), JSON mode, tables and event lines.

export interface Writable {
  write(chunk: string): unknown;
  isTTY?: boolean;
}

const CODES = {
  bold: [1, 22],
  dim: [2, 22],
  red: [31, 39],
  green: [32, 39],
  yellow: [33, 39],
  blue: [34, 39],
  magenta: [35, 39],
  cyan: [36, 39],
  gray: [90, 39],
} as const;

export type Colour = keyof typeof CODES;
export type Paint = Record<Colour, (text: string) => string>;

export function painter(enabled: boolean): Paint {
  const out = {} as Paint;
  for (const [name, [open, close]] of Object.entries(CODES)) {
    out[name as Colour] = enabled ? (t: string) => `\u001b[${open}m${t}\u001b[${close}m` : (t: string) => t;
  }
  return out;
}

/** Colours on a TTY, unless NO_COLOR / --no-color / --json; FORCE_COLOR forces them. */
export function useColour(stream: Writable, env: Record<string, string | undefined>, flags: { noColor?: boolean; json?: boolean }): boolean {
  if (flags.noColor || flags.json) return false;
  if (env.NO_COLOR !== undefined && env.NO_COLOR !== '') return false;
  if (env.FORCE_COLOR !== undefined && env.FORCE_COLOR !== '0') return true;
  return Boolean(stream.isTTY) && env.TERM !== 'dumb';
}

/** sk_test_…k3Xz : prefix and last 4 characters only. Never print a key in full. */
export function maskKey(key: string | undefined | null): string {
  if (!key) return '(none)';
  const m = /^((?:sk|pk|rk)_(?:test|live)_)/.exec(key);
  const prefix = m?.[1] ?? (key.startsWith('whsec_') ? 'whsec_' : '');
  const tail = key.length > prefix.length + 8 ? key.slice(-4) : '';
  return `${prefix}…${tail}`;
}

export function table(rows: string[][], paint?: Paint): string {
  if (rows.length === 0) return '';
  const strip = (s: string) => s.replace(/\u001b\[\d+m/g, '');
  const widths: number[] = [];
  for (const row of rows) row.forEach((cell, i) => (widths[i] = Math.max(widths[i] ?? 0, strip(cell).length)));
  return rows
    .map((row, r) => {
      const line = row.map((cell, i) => (i === row.length - 1 ? cell : cell + ' '.repeat((widths[i] ?? 0) - strip(cell).length))).join('  ');
      return r === 0 && paint ? paint.bold(line) : line;
    })
    .join('\n');
}

/** Picks the main amount of an event, as a string (amounts are always strings in KemyPay). */
export function eventAmount(data: Record<string, unknown> | undefined): string | null {
  if (!data || typeof data !== 'object') return null;
  const currency = typeof data.currency === 'string' ? data.currency : '';
  for (const key of ['amount_received', 'amount', 'net_amount', 'value']) {
    const v = data[key];
    if (typeof v === 'string' && v !== '' && !(key === 'amount_received' && Number(v) === 0)) {
      return `${v}${currency ? ' ' + currency : ''}`;
    }
  }
  return null;
}

export interface EventLineInput {
  time: Date;
  type: string;
  id: string;
  amount: string | null;
  status: string | null;
  mode: string | null;
  /** true/false = checked against the secret; null = no secret; 'signed' = signed here by the CLI. */
  verified: boolean | null | 'signed';
  verifyMessage?: string;
  forward?: { status?: number; error?: string; ms?: number } | null;
}

export function eventLine(e: EventLineInput, p: Paint): string {
  const time = p.gray(e.time.toISOString().slice(11, 19));
  const mark =
    e.verified === 'signed' ? p.blue('→ signed') : e.verified === null ? p.yellow('? unverified') : e.verified ? p.green('✔ verified') : p.red('✘ invalid signature');
  const bits = [time, mark, p.bold(e.type), p.dim(e.id)];
  if (e.amount) bits.push(e.amount);
  if (e.status) bits.push(`status=${e.status}`);
  if (e.mode) bits.push(e.mode === 'live' ? p.magenta('live') : p.cyan('test'));
  let line = bits.join('  ');
  if (e.forward) {
    if (e.forward.error) line += `\n         ${p.red('→ forward failed:')} ${e.forward.error}`;
    else if (e.forward.status !== undefined) {
      const ok = e.forward.status >= 200 && e.forward.status < 300;
      line += `\n         → ${(ok ? p.green : p.red)(String(e.forward.status))} from your server${e.forward.ms !== undefined ? p.gray(` (${e.forward.ms} ms)`) : ''}`;
    }
  }
  if (e.verified === false && e.verifyMessage) line += `\n         ${p.red(e.verifyMessage)}`;
  return line;
}
