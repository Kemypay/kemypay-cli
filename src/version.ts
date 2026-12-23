/** Version of the CLI. Kept equal to package.json by a test. */
export const VERSION = '0.1.0';

/** Sent on every API call. */
export const USER_AGENT = `KemyPay-CLI/${VERSION}`;

/** Production API. Override with --api-base or KEMYPAY_API_BASE (for example to point at a local mock). */
export const DEFAULT_API_BASE = 'https://api.kemypay.com/v1';

/** Process exit codes. */
export const EXIT = {
  OK: 0,
  /** API error, network error, file not found, local server failure… */
  ERROR: 1,
  /** Wrong command, missing or invalid option. */
  USAGE: 2,
  /** A signature was checked and is not valid (webhooks verify). */
  INVALID_SIGNATURE: 3,
} as const;
