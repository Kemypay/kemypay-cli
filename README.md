# KemyPay CLI

Build, test and debug your KemyPay webhooks from the terminal.

- **`kemypay trigger`** sends a signed test event to your endpoint: no payment, no money moves.
- **`kemypay listen`** receives webhooks, checks every signature and forwards them to your local server.
- **`kemypay webhooks verify`** tells you, offline, why a signature does not match.
- **`kemypay replay`** sends a saved event again, re-signed, to test your "process once" logic.

KemyPay lets you get paid in crypto anywhere in the world (USDT, USDC, BTC, ETH…) and by mobile money where people
pay by phone, through one API. The CLI works for every webhook event: crypto payments and withdrawals, payment
sessions, cards and mobile money.

Zero runtime dependencies. Node.js 18.3 or newer. MIT licensed.

<p align="center"><img src="docs/screenshots/cli-listen-trigger.png" alt="kemypay listen verifies and forwards signed events; kemypay trigger --local sends crypto and payment session test events" width="900"></p>
<p align="center"><sub>Real output. Terminal 1: <code>kemypay listen</code> checks each signature and forwards the event to your app (here on port 3001).
Terminal 2: <code>kemypay trigger --local</code> signs sample events (crypto first) and posts them, with no call to KemyPay. The last one uses a wrong secret on purpose: refused, and your app answers 400.</sub></p>

## Contents

- [Install](#install)
- [Log in](#log-in)
- [Receive webhooks on your laptop](#receive-webhooks-on-your-laptop)
- [Send a test event](#send-a-test-event)
- [Test offline, without KemyPay](#test-offline-without-kemypay)
- [Verify a signature](#verify-a-signature)
- [Replay an event](#replay-an-event)
- [Endpoints and deliveries](#endpoints-and-deliveries)
- [Event types](#event-types)
- [Scripts and CI](#scripts-and-ci)
- [Configuration](#configuration)
- [Security](#security)
- [Exit codes](#exit-codes)

## Install

```bash
npm install -g @kemypay/cli
kemypay --version
```

Or without installing:

```bash
npx @kemypay/cli --help
```

## Log in

Copy a **test** secret key (`sk_test_…`) from your dashboard, **Developers → API keys**, then:

```text
$ kemypay login
Paste your secret key from Developers → API keys (it will not be shown).
Secret key (sk_test_…):
✔ Key sk_test_…k3Xz (test) saved in /Users/you/.config/kemypay/config.json (0600)
```

In a script, pipe it: `echo "$KEMYPAY_SECRET_KEY" | kemypay login`, or skip the file and set `KEMYPAY_API_KEY`.

<p align="center"><img src="docs/screenshots/cli-install-login.png" alt="Install the CLI, check the version, log in with a test key, save the webhook signing secret" width="760"></p>
<p align="center"><sub>Install, log in with a test key, save the signing secret of your endpoint. Keys and secrets are always masked.</sub></p>

Live keys (`sk_live_…`) are refused: the CLI is a development tool. If you really need one, add `--live` to
`login` **and** to every command that uses it; the CLI warns you each time.

API calls need your key **and** an allowed IP address: if you get `IP_NOT_ALLOWED`, add the public IP of your
machine to the key in your dashboard.

## Receive webhooks on your laptop

KemyPay delivers webhooks over the Internet, to an `https://` URL. **It cannot reach `localhost` by itself**, and
there is no KemyPay relay yet: use a tunnel of your choice.

**1. Start the listener**, in front of your app:

```bash
kemypay config set webhook-secret whsec_…   # the signing secret of your test endpoint
kemypay listen --forward-to http://localhost:3000/webhooks/kemypay
```

**2. Expose it** with a tunnel (any one works):

```bash
cloudflared tunnel --url http://localhost:4242
# or
ngrok http 4242
```

**3. Register the tunnel URL** in **Developers → Webhooks** (test mode), for example
`https://quiet-river-1234.trycloudflare.com`, and tick the events you want (`crypto.*`, `payment_session.*`…).
Copy its signing secret into step 1.

**4. Make something happen**: pay a test crypto payment on a test network, complete a test payment session, or run
`kemypay trigger` (below).

For every delivery, `listen`:

1. checks the signature with your secret (`✔ verified`, `✘ invalid signature`, or `? unverified` without a secret);
2. prints the type, event id, amount (always a string, as in the API), status and mode;
3. forwards the **exact raw body** to `--forward-to` with the signed headers unchanged (`X-KemyPay-Signature`,
   `X-KemyPay-Timestamp`, `X-KemyPay-Event`, `X-KemyPay-Delivery-Id`, `X-KemyPay-Idempotency-Key`), so your own
   verification code runs as in production;
4. returns your app's answer (status and body) to KemyPay, so retries behave as in production. If your app is down,
   it answers `502`.

A delivery with an invalid signature is still forwarded: your app should refuse it, and you will see it does.

| Option | |
|---|---|
| `--forward-to <url>` | Your local handler. Without it, events are printed and answered `200` |
| `--port <n>` / `--host <ip>` | Default `4242` on `127.0.0.1` |
| `--secret <whsec_…>` | Signing secret (or `KEMYPAY_WEBHOOK_SECRET`, or `config set webhook-secret`) |
| `--events <list>` | Only these types: `crypto.payment.*,payment_session.completed` |
| `--save-dir <dir>` | Save each delivery (headers + raw body) as a JSON file, for `replay` |
| `--print-json` | Print the full body of each event |
| `--json` | One JSON line per event, for scripts |

> Without the CLI, you can also point the tunnel straight at your app. `listen` adds the signature check, the
> readable log, the filter and the saved deliveries.

## Send a test event

KemyPay can send a signed sample event to one of your endpoints, without any payment:

```text
$ kemypay trigger payment_session.completed --endpoint 2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21 --reference order-1042 --amount 49.00
✔ Test event payment_session.completed queued (signed like a live event, "mode": "test", no money moves)
  to        https://quiet-river-1234.trycloudflare.com
  delivery  6c0e2f4a-8b1d-4e3f-a5c7-9d2b4f6e8a10
  request   a4f8e2c1b3d97056
  Result: kemypay webhooks deliveries 2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21
```

- Calls `POST /v1/webhooks/{code}/test-event`. The endpoint code is in **Developers → Webhooks**; save it once with
  `kemypay config set endpoint <code>`.
- Documented test events: `payment_session.completed`, `payment_session.expired`, `payment_session.cancelled`.
- `--reference` and `--amount` (a string, `"49.00"`) let the sample match one of your orders.
- Up to 10 test events per minute. With a live key the event is still marked `"mode": "test"`.

## Test offline, without KemyPay

`--local` builds a sample event (from the payloads shown in the docs), signs it with **your** secret and posts it
straight to your server. No network call to KemyPay, no key needed: ideal while you write your handler, on a plane,
or in CI.

```text
$ kemypay trigger crypto.payment.paid --local --forward-to http://localhost:3000/webhooks/kemypay
10:04:12  → signed  crypto.payment.paid  evt_local_1798006947_e91fb314  26.000000 USDT  status=paid  test
         → 200 from your server (39 ms)
```

Every crypto, payment session and mobile money event has a sample (`kemypay events` shows which). Change any field of
`data`:

```bash
kemypay trigger crypto.payment.paid_over --local -f http://localhost:3000/webhooks/kemypay \
  --data '{"order_id":"order-2026-12-20-0042"}'

kemypay trigger payment_session.completed --local -f http://localhost:3000/webhooks/kemypay \
  --reference order-1042 --amount 120.00
```

## Verify a signature

Something does not match? Check a delivery offline:

```text
$ kemypay webhooks verify --payload body.json --header "t=1766401200,v1=5f0c…" --secret whsec_…
✘ Invalid  Signature mismatch: wrong secret, or the body was changed after signing.
  Use the raw body exactly as received (no re-encoded JSON, no added newline) and the secret of this endpoint.
  crypto.payment.paid  evt_0d9b8a71-3c2e-4f5a-9b1d-7e6f5a4b3c2d  26.000000 USDT  test
```

- The signature is an HMAC-SHA256 of `"<t>.<raw body>"` with the signing secret.
- Like production, a delivery signed more than 5 minutes ago is refused. To debug an old one, add
  `--ignore-tolerance` (or `--tolerance <seconds>`).
- `--payload -` reads the body from standard input.
- Exit code `0` when valid, `3` when not: usable in a script.

Most common causes: the body was parsed and re-encoded by a framework before the check, a newline was added when the
body was saved to a file, or the secret belongs to another endpoint (test vs live).

## Replay an event

```bash
kemypay listen --forward-to http://localhost:3000/webhooks/kemypay --save-dir ./kemypay-events
# … later
kemypay replay ./kemypay-events/2026-12-22T10-07-41-000Z_evt_ps_6f1c….json --forward-to http://localhost:3000/webhooks/kemypay
```

`replay` takes a delivery saved by `listen`, or any event file (`{"id","type","data",…}`). The raw body is sent byte
for byte with a new timestamp and signature. The event `id` is unchanged: your handler should recognise it and
**not** deliver the order twice. That is exactly what you want to test.

<p align="center"><img src="docs/screenshots/cli-verify-replay.png" alt="kemypay webhooks verify: valid, then invalid with the wrong secret; kemypay replay sends a saved delivery again" width="900"></p>
<p align="center"><sub>Real output: a valid signature, the same delivery checked with the wrong secret (exit code 3), then the delivery replayed to your app with the same event id.</sub></p>

## Endpoints and deliveries

```text
$ kemypay webhooks list
CODE                                  STATUS    EVENTS  FAILURES  URL
2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21  active    6       0         https://quiet-river-1234.trycloudflare.com
9f8e7d6c-1a2b-4c3d-8e5f-6a7b8c9d0e1f  disabled  all     4         https://staging.acmeshop.example/kemypay/webhooks

$ kemypay webhooks deliveries 2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21 --limit 3
CREATED              EVENT                      STATUS     HTTP  ATTEMPT  MS    DELIVERY
2026-12-22 10:07:42  payment_session.completed  delivered  200   1        84    6c0e2f4a-8b1d-4e3f-a5c7-9d2b4f6e8a10
2026-12-22 10:04:13  crypto.payment.paid        delivered  200   1        22    1d3f5b7a-9c2e-4a6b-8d0f-2e4a6c8b0d12
2026-12-22 09:58:01  crypto.payment.seen        failed     500   3        1204  8a0c2e4f-6b8d-4f1a-9c3e-5a7b9d1f3e50

$ kemypay webhooks rotate-secret 2b7e5c1a-4d3f-4e2a-9b8c-7d6e5f4a3b21 --save
```

`rotate-secret` prints the new secret once; the previous one stops working at once. `--save` stores it as your
`webhook-secret`.

## Event types

```bash
kemypay events
```

| Group | Events | Sent to |
|---|---|---|
| Crypto payments | `crypto.payment.created`, `.seen`, `.accepted`, `.reversed`, `.wrong_amount_waiting`, `.paid`, `.paid_over`, `.wrong_amount`, `.expired`, `.paid_late`, `.cancelled`, `.received`, `.under_review` | Webhook endpoints of your account |
| Crypto withdrawals | `crypto.withdrawal.requested`, `.completed`, `.failed` | Webhook endpoints of your account |
| Payment sessions | `payment_session.completed`, `.expired`, `.cancelled`, `.payment_failed` | Webhook endpoints of your account |
| Cards | `card.activated`, `card.topup.completed`, `card.frozen`… (14 events) | Webhook endpoints of your account |
| Mobile money | `mobile_money.collection.completed`, `.failed`, `mobile_money.payout.completed`, `.failed` | `webhook_url` of the payment or its service, signed with the service's `webhook_secret` |

Full reference: [docs.kemypay.com/guides/webhooks](https://docs.kemypay.com/guides/webhooks) and
[Crypto webhooks](https://docs.kemypay.com/guides/crypto/webhooks).

## Scripts and CI

Every command accepts `--json` and prints one JSON document (one JSON line per event for `listen`). Errors keep the
API fields:

```text
$ kemypay webhooks list --json
{
  "error": {
    "status": 403,
    "code": "IP_NOT_ALLOWED",
    "message": "The call does not come from an allowed IP address.",
    "details": {},
    "request_id": "a4f8e2c1b3d97056"
  }
}
```

Check your handler in CI, without any network call to KemyPay:

```bash
npm start &                                        # your app on :3000
export KEMYPAY_WEBHOOK_SECRET=whsec_test_ci_only
for e in crypto.payment.paid crypto.payment.expired payment_session.completed; do
  npx @kemypay/cli trigger "$e" --local -f http://localhost:3000/webhooks/kemypay --json || exit 1
done
```

## Configuration

Settings live in `~/.config/kemypay/config.json` (or `$XDG_CONFIG_HOME/kemypay`, or `$KEMYPAY_CONFIG_DIR`).

```bash
kemypay config show                         # key and secret masked
kemypay config set webhook-secret whsec_…
kemypay config set endpoint 2b7e5c1a-…
kemypay config unset endpoint
kemypay config path
kemypay logout                              # delete everything
```

Order of precedence: command option, then environment variable, then the file.

| Option | Variable | Setting |
|---|---|---|
| `--api-key` | `KEMYPAY_API_KEY` | `kemypay login` |
| `--secret` | `KEMYPAY_WEBHOOK_SECRET` | `webhook-secret` |
| `--endpoint` | — | `endpoint` |
| `--api-base` | `KEMYPAY_API_BASE` | `api-base` (default `https://api.kemypay.com/v1`) |

Colours are used on a terminal only; turn them off with `--no-color` or `NO_COLOR=1`.

## Security

- The config file is created readable by you only (`0600`, folder `0700`); `config show` warns if it is not.
- Keys and secrets are never printed in full (`sk_test_…k3Xz`), and never appear in error messages.
- Live keys need `--live` every time.
- The API base must be `https://` (`http://` only for `localhost`).
- `listen` binds to `127.0.0.1` by default and accepts bodies up to 1 MB.
- Every request to the API carries `User-Agent: KemyPay-CLI/<version>`.

## Exit codes

| Code | Meaning |
|---|---|
| `0` | Success |
| `1` | API error, network error, your server answered non-2xx, file not found |
| `2` | Wrong command or option, missing key or secret |
| `3` | `webhooks verify`: the signature is not valid |

## Development

```bash
npm install
npm test          # Vitest, local mock servers only: no network, no real key
npm run typecheck
npm run build     # dist/
```

## Support

[docs.kemypay.com](https://docs.kemypay.com) · hi@kemypay.com

MIT © Kemite Group, LLC
