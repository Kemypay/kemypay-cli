#!/usr/bin/env node
// Binary `kemypay`.
import { run } from './main.js';

const [major = 0, minor = 0] = process.versions.node.split('.').map(Number);
if (major < 18 || (major === 18 && minor < 3)) {
  process.stderr.write(`kemypay needs Node.js 18.3 or newer (you have ${process.versions.node}).\n`);
  process.exit(1);
}

run(process.argv.slice(2), { stdout: process.stdout, stderr: process.stderr, stdin: process.stdin }).then(
  (code) => {
    process.exitCode = code;
  },
  (err: unknown) => {
    process.stderr.write(`Unexpected error: ${(err as Error)?.message ?? String(err)}\n`);
    process.exitCode = 1;
  },
);
