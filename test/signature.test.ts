import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { computeSignature, parseSignatureHeader, signatureHeader, verifySignature } from '../src/signature.js';

const SECRET = 'whsec_fake_secret_for_tests_only_0001';
const BODY = '{"id":"evt_1","type":"crypto.payment.paid","data":{"amount":"25.000000","currency":"USDT"},"mode":"test"}';
const T = 1766401200;

describe('signature', () => {
  it('matches HMAC-SHA256 of "<t>.<raw body>" (same as the docs and openssl)', () => {
    // printf '%s' "1766401200.<BODY>" | openssl dgst -sha256 -hmac "$SECRET"
    expect(computeSignature(BODY, T, SECRET)).toBe(createHmac('sha256', SECRET).update(`${T}.${BODY}`).digest('hex'));
    expect(computeSignature(Buffer.from(BODY), T, SECRET)).toBe(computeSignature(BODY, T, SECRET));
  });

  it('parses the header, ignores unknown parts, keeps several v1', () => {
    const sig = computeSignature(BODY, T, SECRET);
    expect(parseSignatureHeader(`t=${T},v1=${sig},v0=old,v1=${'a'.repeat(64)}`)).toEqual({ timestamp: T, signatures: [sig, 'a'.repeat(64)] });
    expect(parseSignatureHeader('garbage')).toEqual({ timestamp: null, signatures: [] });
    expect(parseSignatureHeader(undefined)).toEqual({ timestamp: null, signatures: [] });
  });

  it('accepts a valid signature within the tolerance', () => {
    const r = verifySignature(BODY, signatureHeader(BODY, T, SECRET), SECRET, { now: T + 10 });
    expect(r).toEqual({ valid: true, timestamp: T, ageSeconds: 10 });
  });

  it('accepts when one of several v1 matches (secret rotation)', () => {
    const header = `t=${T},v1=${'0'.repeat(64)},v1=${computeSignature(BODY, T, SECRET)}`;
    expect(verifySignature(BODY, header, SECRET, { now: T }).valid).toBe(true);
  });

  it('refuses a changed body, a wrong secret, an old or future timestamp, a malformed header, no secret', () => {
    const header = signatureHeader(BODY, T, SECRET);
    expect(verifySignature(BODY.replace('25', '26'), header, SECRET, { now: T })).toMatchObject({ valid: false, reason: 'signature_mismatch' });
    expect(verifySignature(BODY, header, 'whsec_other', { now: T })).toMatchObject({ valid: false, reason: 'signature_mismatch' });
    expect(verifySignature(BODY, header, SECRET, { now: T + 301 })).toMatchObject({ valid: false, reason: 'timestamp_outside_tolerance', ageSeconds: 301 });
    expect(verifySignature(BODY, header, SECRET, { now: T - 301 })).toMatchObject({ valid: false, reason: 'timestamp_outside_tolerance' });
    expect(verifySignature(BODY, 't=abc,v1=xyz', SECRET, { now: T })).toMatchObject({ valid: false, reason: 'malformed_header' });
    expect(verifySignature(BODY, header, '', { now: T })).toMatchObject({ valid: false, reason: 'missing_secret' });
  });

  it('ignores the age when the tolerance is null', () => {
    expect(verifySignature(BODY, signatureHeader(BODY, T, SECRET), SECRET, { now: T + 86400 * 30, toleranceSeconds: null }).valid).toBe(true);
  });

  it('is not fooled by a trailing newline added by an editor', () => {
    expect(verifySignature(BODY + '\n', signatureHeader(BODY, T, SECRET), SECRET, { now: T }).valid).toBe(false);
  });
});
