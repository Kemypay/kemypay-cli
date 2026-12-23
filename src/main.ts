// Entry point of a CLI run: run(argv, io) → exit code. No process.exit here (testable).
import { GLOBAL_OPTIONS, globalFlags, parse, type OptionSpecs } from './args.js';
import { config, login, logout } from './commands/account.js';
import { events } from './commands/events.js';
import { listen } from './commands/listen.js';
import { replay } from './commands/replay.js';
import { trigger } from './commands/trigger.js';
import { deliveries, list, rotateSecret, verify } from './commands/webhooks.js';
import { Context, UsageError, type Io } from './context.js';
import { HELP, MAIN_HELP } from './help.js';
import { EXIT, VERSION } from './version.js';

const COMMAND_OPTIONS: Record<string, OptionSpecs> = {
  login: {},
  logout: {},
  config: {},
  events: {},
  trigger: {
    endpoint: { type: 'string', short: 'e' },
    reference: { type: 'string' },
    amount: { type: 'string' },
    local: { type: 'boolean' },
    'forward-to': { type: 'string', short: 'f' },
    secret: { type: 'string' },
    data: { type: 'string' },
  },
  listen: {
    'forward-to': { type: 'string', short: 'f' },
    port: { type: 'string', short: 'p' },
    host: { type: 'string' },
    secret: { type: 'string' },
    events: { type: 'string' },
    'save-dir': { type: 'string' },
    'print-json': { type: 'boolean' },
  },
  replay: {
    'forward-to': { type: 'string', short: 'f' },
    secret: { type: 'string' },
  },
  webhooks: {
    limit: { type: 'string' },
    page: { type: 'string' },
    save: { type: 'boolean' },
    payload: { type: 'string' },
    header: { type: 'string' },
    secret: { type: 'string' },
    tolerance: { type: 'string' },
    'ignore-tolerance': { type: 'boolean' },
  },
};

const ALIASES: Record<string, string> = { webhook: 'webhooks', event: 'events' };

/** First positional argument, skipping the values of string options (`--api-key sk_test_… webhooks list`). */
function firstPositional(argv: string[]): string | undefined {
  const stringOptions = new Set<string>();
  const shortString = new Set<string>();
  for (const specs of [GLOBAL_OPTIONS as OptionSpecs, ...Object.values(COMMAND_OPTIONS)]) {
    for (const [name, spec] of Object.entries(specs)) {
      if (spec.type === 'string') {
        stringOptions.add(`--${name}`);
        if (spec.short) shortString.add(`-${spec.short}`);
      }
    }
  }
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--') return argv[i + 1];
    if (a.startsWith('-')) {
      if (!a.includes('=') && (stringOptions.has(a) || shortString.has(a))) i++;
      continue;
    }
    return a;
  }
  return undefined;
}

export async function run(argv: string[], io: Io): Promise<number> {
  const first = firstPositional(argv);
  const command = first ? ALIASES[first] ?? first : undefined;
  const writeOut = (t: string) => io.stdout.write(t.endsWith('\n') ? t : t + '\n');

  // Parse with the options of the command (or only the global ones).
  let ctx: Context | null = null;
  try {
    if (command && !(command in COMMAND_OPTIONS)) {
      const fallback = new Context(io, globalFlags({}));
      return fallback.report(new UsageError(`Unknown command: ${first}`, 'Run `kemypay --help` to see the commands.'));
    }
    const args = parse(argv, command ? COMMAND_OPTIONS[command] : {});
    if (first && command !== first) args.positionals[0] = command!;
    ctx = new Context(io, globalFlags(args.values));

    if (args.values.version === true && !command) {
      writeOut(ctx.flags.json ? JSON.stringify({ version: VERSION }) : `kemypay ${VERSION}`);
      return EXIT.OK;
    }
    if (!command) {
      writeOut(MAIN_HELP);
      return args.values.help === true || argv.length === 0 ? EXIT.OK : EXIT.USAGE;
    }
    if (args.values.help === true) {
      writeOut(HELP[command] ?? MAIN_HELP);
      return EXIT.OK;
    }

    switch (command) {
      case 'login':
        return await login(ctx);
      case 'logout':
        return await logout(ctx);
      case 'config':
        return await config(ctx, args);
      case 'events':
        return await events(ctx);
      case 'trigger':
        return await trigger(ctx, args);
      case 'listen':
        return await listen(ctx, args);
      case 'replay':
        return await replay(ctx, args);
      case 'webhooks': {
        const sub = args.positionals[1];
        switch (sub) {
          case 'list':
          case 'ls':
            return await list(ctx);
          case 'deliveries':
            return await deliveries(ctx, args);
          case 'rotate-secret':
            return await rotateSecret(ctx, args);
          case 'verify':
            return await verify(ctx, args);
          case undefined:
            writeOut(HELP.webhooks!);
            return EXIT.USAGE;
          default:
            throw new UsageError(`Unknown webhooks command: ${sub}`, 'kemypay webhooks list | deliveries | rotate-secret | verify');
        }
      }
      default:
        throw new UsageError(`Unknown command: ${command}`);
    }
  } catch (error) {
    return (ctx ?? new Context(io, globalFlags({}))).report(error);
  }
}
