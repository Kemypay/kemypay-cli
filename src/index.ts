// Programmatic use: the same helpers the CLI uses.
export { run } from './main.js';
export { computeSignature, parseSignatureHeader, signatureHeader, verifySignature, DEFAULT_TOLERANCE_SECONDS } from './signature.js';
export type { ParsedSignature, VerifyResult, VerifyFailure } from './signature.js';
export { ALL_EVENT_TYPES, EVENT_GROUPS, TEST_EVENT_TYPES, sampleEvent } from './events.js';
export type { KemyPayEvent } from './events.js';
export { VERSION, EXIT } from './version.js';
