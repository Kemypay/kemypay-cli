// Signature of KemyPay webhooks.
//
// Every delivery carries:  X-KemyPay-Signature: t=<unix timestamp>,v1=<hex>
// where v1 = HMAC_SHA256(key = the signing secret, message = "<timestamp>." + <raw body>).
// Always verify the RAW body (the exact bytes received), never a re-encoded JSON.
import { createHmac, timingSafeEqual } from 'node:crypto';

/** Deliveries older (or newer) than this are refused, to block replayed requests. */
export const DEFAULT_TOLERANCE_SECONDS = 300;

export const SIGNATURE_HEADER = 'x-kemypay-signature';

export interface ParsedSignature {
  timestamp: number | null;
  signatures: string[];
}

export type VerifyFailure = 'missing_secret' | 'malformed_header' | 'timestamp_outside_tolerance' | 'signature_mismatch';

export type VerifyResult =
  | { valid: true; timestamp: number; ageSeconds: number }
  | { valid: false; reason: VerifyFailure; message: string; timestamp: number | null; ageSeconds: number | null };

/** Parses "t=1766401200,v1=abc…" into { timestamp, signatures }. Unknown parts are ignored. */
export function parseSignatureHeader(header: string | undefined | null): ParsedSignature {
  const parts: ParsedSignature = { timestamp: null, signatures: [] };
  for (const item of String(header ?? '').split(',')) {
    const [key, ...rest] = item.trim().split('=');
    const value = rest.join('=');
    if (key === 't' && /^\d+$/.test(value)) parts.timestamp = Number(value);
    if (key === 'v1' && /^[0-9a-f]{64}$/i.test(value)) parts.signatures.push(value.toLowerCase());
  }
  return parts;
}

/** The v1 signature KemyPay computes for this body and timestamp. */
export function computeSignature(rawBody: Buffer | string, timestamp: number, secret: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.`).update(rawBody).digest('hex');
}

/** Builds a full header value, as KemyPay sends it. */
export function signatureHeader(rawBody: Buffer | string, timestamp: number, secret: string): string {
  return `t=${timestamp},v1=${computeSignature(rawBody, timestamp, secret)}`;
}

const MESSAGES: Record<VerifyFailure, string> = {
  missing_secret: 'No signing secret: pass --secret, set KEMYPAY_WEBHOOK_SECRET or run `kemypay config set webhook-secret`.',
  malformed_header: 'Missing or malformed X-KemyPay-Signature header (expected t=<timestamp>,v1=<hex>).',
  timestamp_outside_tolerance: 'Timestamp outside the tolerance: replayed or delayed delivery.',
  signature_mismatch: 'Signature mismatch: wrong secret, or the body was changed after signing.',
};

/**
 * Checks a delivery. Never throws.
 * @param toleranceSeconds null = do not check the age (offline debugging only).
 */
export function verifySignature(
  rawBody: Buffer | string,
  header: string | undefined | null,
  secret: string | undefined | null,
  { toleranceSeconds = DEFAULT_TOLERANCE_SECONDS as number | null, now = Date.now() / 1000 } = {},
): VerifyResult {
  const { timestamp, signatures } = parseSignatureHeader(header);
  const fail = (reason: VerifyFailure): VerifyResult => ({
    valid: false,
    reason,
    message: MESSAGES[reason],
    timestamp,
    ageSeconds: timestamp === null ? null : Math.round(now - timestamp),
  });
  if (!secret) return fail('missing_secret');
  if (timestamp === null || signatures.length === 0) return fail('malformed_header');
  if (toleranceSeconds !== null && Math.abs(now - timestamp) > toleranceSeconds) return fail('timestamp_outside_tolerance');

  const expected = Buffer.from(computeSignature(rawBody, timestamp, secret), 'hex');
  const ok = signatures.some((sig) => {
    const given = Buffer.from(sig, 'hex');
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
  if (!ok) return fail('signature_mismatch');
  return { valid: true, timestamp, ageSeconds: Math.round(now - timestamp) };
}
