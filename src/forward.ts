// Sends a webhook body to your local server, with the signed KemyPay headers.
import { randomUUID } from 'node:crypto';
import type { FetchLike } from './api.js';
import { signatureHeader } from './signature.js';

/** Headers kept when forwarding a delivery: the signed ones, untouched. */
export const FORWARDED_HEADERS = [
  'content-type',
  'user-agent',
  'x-kemypay-signature',
  'x-kemypay-timestamp',
  'x-kemypay-event',
  'x-kemypay-delivery-id',
  'x-kemypay-idempotency-key',
];

export interface ForwardResult {
  status?: number;
  body?: string;
  error?: string;
  ms: number;
}

export function checkForwardUrl(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '--forward-to must be an http:// or https:// URL.';
    return null;
  } catch {
    return `--forward-to is not a valid URL: ${url}`;
  }
}

export function pickHeaders(headers: Record<string, string | string[] | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of FORWARDED_HEADERS) {
    const v = headers[name];
    if (typeof v === 'string') out[name] = v;
    else if (Array.isArray(v) && v[0] !== undefined) out[name] = v[0];
  }
  if (!out['content-type']) out['content-type'] = 'application/json';
  return out;
}

export async function forward(url: string, rawBody: Buffer | string, headers: Record<string, string>, { fetch: f = fetch as FetchLike, timeoutMs = 15_000 } = {}): Promise<ForwardResult> {
  const started = Date.now();
  try {
    const res = await f(url, { method: 'POST', headers, body: rawBody, signal: AbortSignal.timeout(timeoutMs), redirect: 'manual' });
    const body = await res.text();
    return { status: res.status, body, ms: Date.now() - started };
  } catch (err) {
    const e = err as Error;
    const reason = e.name === 'TimeoutError' ? `no answer within ${timeoutMs / 1000} s` : (e.cause as Error | undefined)?.message ?? e.message;
    return { error: reason, ms: Date.now() - started };
  }
}

/** Headers of a delivery signed now with `secret`, like KemyPay builds them. */
export function signedHeaders(rawBody: string, eventType: string, eventId: string, secret: string, timestamp: number, extra: Record<string, string> = {}): Record<string, string> {
  return {
    'content-type': 'application/json',
    'user-agent': 'KemyPay-CLI',
    'x-kemypay-signature': signatureHeader(rawBody, timestamp, secret),
    'x-kemypay-timestamp': String(timestamp),
    'x-kemypay-event': eventType,
    'x-kemypay-delivery-id': extra['x-kemypay-delivery-id'] ?? `cli_${randomUUID()}`,
    'x-kemypay-idempotency-key': extra['x-kemypay-idempotency-key'] ?? eventId,
  };
}
