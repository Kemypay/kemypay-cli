// Help texts. Kept short, with real examples.

export const MAIN_HELP = `kemypay — the KemyPay command line

Build and debug your webhooks locally: send test events, listen and forward
signed events to your server, verify and replay signatures.

Usage
  kemypay <command> [options]

Account
  login                 Save a test secret key (sk_test_…) on this machine
  logout                Delete the saved key and settings
  config                Show or change the settings (webhook secret, endpoint…)

Webhooks
  trigger <event>       Send a signed test event to your webhook endpoint
  listen                Receive webhooks, verify them and forward them to localhost
  replay <file>         Send a saved event again, re-signed, to your server
  webhooks list         List the webhook endpoints of your account
  webhooks deliveries   Show the latest deliveries of an endpoint
  webhooks rotate-secret  Create a new signing secret for an endpoint
  webhooks verify       Check a signature offline
  events                List the event types

Global options
  --json                Machine-readable output
  --no-color            No colours (also: NO_COLOR=1)
  --api-key <key>       Use this key instead of the saved one (or KEMYPAY_API_KEY)
  --live                Allow a live key (sk_live_…). Real money: be careful
  -h, --help            Help of a command: kemypay trigger --help
  -v, --version         Version

Examples
  kemypay login
  kemypay trigger payment_session.completed --endpoint 2b7e…
  kemypay listen --forward-to http://localhost:3000/webhooks/kemypay
  kemypay trigger crypto.payment.paid --local --forward-to http://localhost:3000/webhooks/kemypay

Docs: https://docs.kemypay.com/guides/webhooks   Support: hi@kemypay.com
`;

export const HELP: Record<string, string> = {
  login: `Save a secret key on this machine.

Usage
  kemypay login [--api-key sk_test_…] [--live]

The key is read from --api-key, or typed (hidden) when you run the command, or
read from standard input:  echo "$KEMYPAY_SECRET_KEY" | kemypay login

It is stored in ~/.config/kemypay/config.json, readable by you only (0600),
and is never printed in full. Live keys (sk_live_…) are refused unless you add
--live, and then every command that uses it needs --live too.
`,
  logout: `Delete the saved key and settings.

Usage
  kemypay logout
`,
  config: `Show or change the settings.

Usage
  kemypay config show
  kemypay config path
  kemypay config set <name> <value>
  kemypay config unset <name>

Names
  webhook-secret   Signing secret of your endpoint (whsec_…), used by listen,
                   replay, verify and trigger --local
  endpoint         Default webhook endpoint code for trigger
  api-base         API base URL (default https://api.kemypay.com/v1)

Environment variables override the file: KEMYPAY_API_KEY,
KEMYPAY_WEBHOOK_SECRET, KEMYPAY_API_BASE, KEMYPAY_CONFIG_DIR.
`,
  trigger: `Send a signed test event.

Usage
  kemypay trigger <event> [--endpoint <code>] [--reference <ref>] [--amount <amount>]
  kemypay trigger <event> --local --forward-to <url> [--secret <whsec_…>]

Through KemyPay (default)
  Calls POST /v1/webhooks/{code}/test-event. KemyPay signs a sample event
  ("mode": "test", no money moves) and delivers it to that endpoint, with the
  usual retries. Documented events:
    payment_session.completed
    payment_session.expired
    payment_session.cancelled
  --endpoint      Code of the endpoint (Developers → Webhooks), or
                  \`kemypay config set endpoint <code>\`
  --reference     Your order reference, to match one of your orders
  --amount        Amount of the sample, as a string: "49.00"

Locally (--local)
  Builds a sample event, signs it with your secret and POSTs it to --forward-to.
  No network call to KemyPay: perfect to test your handler offline. Works for
  every event with a sample: crypto.payment.*, crypto.withdrawal.*,
  payment_session.*, mobile_money.*  (see \`kemypay events\`).
  --data '<json>' Merge fields into data, e.g. '{"order_id":"order-77"}'

Examples
  kemypay trigger payment_session.completed --endpoint 2b7e5c1a-… --reference order-1042 --amount 49.00
  kemypay trigger crypto.payment.paid --local --forward-to http://localhost:3000/webhooks/kemypay
`,
  listen: `Receive webhooks, verify them and forward them to your local server.

Usage
  kemypay listen [--forward-to <url>] [--port 4242] [--host 127.0.0.1]
                 [--secret <whsec_…>] [--events <type,…>] [--save-dir <dir>] [--print-json]

Starts a small HTTP server. Every POST is checked against your signing secret
(✔ verified / ✘ invalid), printed, and forwarded to --forward-to with the
signed headers unchanged. The answer of your server (status and body) goes back
to the sender, so retries behave as in production.

KemyPay sends webhooks over the Internet: it cannot reach localhost by itself.
Expose the listen port with a tunnel and register the tunnel URL in
Developers → Webhooks:
  cloudflared tunnel --url http://localhost:4242
  ngrok http 4242

  --events        Only show and forward these types (crypto.payment.* allowed)
  --save-dir      Save each delivery (headers + raw body) as a JSON file, for replay
  --print-json    Print the full event body
`,
  replay: `Send a saved event again, re-signed now, to your server.

Usage
  kemypay replay <file> --forward-to <url> [--secret <whsec_…>]

<file> is either an event ({"id","type","data",…}) or a delivery saved by
\`kemypay listen --save-dir\`. The raw body is kept byte for byte; only the
timestamp and the signature are new. The event id is unchanged, so your
"process once" logic should ignore it: a good test.
`,
  webhooks: `Manage and debug webhook endpoints.

Usage
  kemypay webhooks list
  kemypay webhooks deliveries <code> [--limit 20] [--page 1]
  kemypay webhooks rotate-secret <code> [--save]
  kemypay webhooks verify --payload <file|-> --header "t=…,v1=…" [--secret <whsec_…>]
                          [--tolerance 300] [--ignore-tolerance]

verify checks a signature offline: HMAC-SHA256 of "<t>.<raw body>". Deliveries
older than 5 minutes are refused, like in production, unless --ignore-tolerance.
Exit code 0 = valid, 3 = invalid.
rotate-secret: the old secret stops working at once. --save stores the new one
as your webhook-secret.
`,
  events: `List the webhook event types.

Usage
  kemypay events [--json]
`,
};
