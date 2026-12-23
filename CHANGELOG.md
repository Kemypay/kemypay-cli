# Changelog

## 0.1.1 — 2026-12-23

- Docs: README with real terminal screenshots (install and login, `listen` + `trigger --local`, `verify` + `replay`), in `docs/screenshots/`.

## 0.1.0 — 2026-12-23
First version of the KemyPay CLI.

- `kemypay login`, `logout`, `config`: test secret key saved in a file readable by you only (0600), never printed in full; live keys refused unless `--live`.
- `kemypay trigger <event>`: signed test events sent by KemyPay to your endpoint (`POST /v1/webhooks/{code}/test-event`), or signed on your machine with `--local`.
- `kemypay listen`: local server that verifies every delivery, prints it and forwards it to your app with the signed headers unchanged.
- `kemypay replay <file>`: send a saved event again, re-signed.
- `kemypay webhooks list | deliveries | rotate-secret | verify`.
- `kemypay events`: every documented event type.
- `--json` on every command, colours on a terminal only (`NO_COLOR`, `--no-color`), exit codes 0 / 1 / 2 / 3.
- Zero runtime dependencies. Node.js 18.3 or newer.
