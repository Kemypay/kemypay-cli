// Argument parsing on top of node:util parseArgs (no dependency).
import { parseArgs } from 'node:util';
import { UsageError, type GlobalFlags } from './context.js';

type OptionSpec = { type: 'string' | 'boolean'; short?: string; multiple?: boolean };
export type OptionSpecs = Record<string, OptionSpec>;

export const GLOBAL_OPTIONS = {
  help: { type: 'boolean', short: 'h' },
  version: { type: 'boolean', short: 'v' },
  json: { type: 'boolean' },
  'no-color': { type: 'boolean' },
  'api-key': { type: 'string' },
  'api-base': { type: 'string' },
  live: { type: 'boolean' },
} satisfies OptionSpecs;

export interface Parsed {
  values: Record<string, string | boolean | string[] | undefined>;
  positionals: string[];
}

export function parse(argv: string[], options: OptionSpecs = {}): Parsed {
  try {
    const { values, positionals } = parseArgs({
      args: argv,
      options: { ...GLOBAL_OPTIONS, ...options },
      allowPositionals: true,
      strict: true,
    });
    return { values: values as Parsed['values'], positionals };
  } catch (e) {
    const msg = (e as Error).message.replace(/\. To specify a positional argument.*$/s, '.');
    throw new UsageError(msg, 'Run `kemypay <command> --help` to see the options.');
  }
}

export function globalFlags(values: Parsed['values']): GlobalFlags {
  return {
    json: values.json === true,
    noColor: values['no-color'] === true,
    apiKey: typeof values['api-key'] === 'string' ? values['api-key'] : undefined,
    apiBase: typeof values['api-base'] === 'string' ? values['api-base'] : undefined,
    live: values.live === true,
  };
}

export function str(values: Parsed['values'], name: string): string | undefined {
  const v = values[name];
  return typeof v === 'string' ? v : undefined;
}

export function int(values: Parsed['values'], name: string, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}): number | undefined {
  const v = str(values, name);
  if (v === undefined) return undefined;
  if (!/^\d+$/.test(v) || Number(v) < min || Number(v) > max) throw new UsageError(`--${name} must be a whole number between ${min} and ${max}.`);
  return Number(v);
}
