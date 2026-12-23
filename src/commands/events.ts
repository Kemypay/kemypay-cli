// events: catalogue of documented event types
import type { Context } from '../context.js';
import { EVENT_GROUPS, hasSample, TEST_EVENT_TYPES } from '../events.js';
import { EXIT } from '../version.js';

export async function events(ctx: Context): Promise<number> {
  if (ctx.flags.json) {
    ctx.json(
      EVENT_GROUPS.map((g) => ({
        group: g.name,
        destination: g.destination,
        types: g.types.map((t) => ({ type: t, test_event: TEST_EVENT_TYPES.includes(t), local_sample: hasSample(t) })),
      })),
    );
    return EXIT.OK;
  }
  const p = ctx.paint;
  for (const g of EVENT_GROUPS) {
    ctx.out(`${p.bold(g.name)}  ${p.gray('→ ' + g.destination)}`);
    for (const t of g.types) {
      const tags = [TEST_EVENT_TYPES.includes(t) ? p.green('trigger') : '', hasSample(t) ? p.cyan('--local') : ''].filter(Boolean).join(' ');
      ctx.out(`  ${t}${tags ? '  ' + tags : ''}`);
    }
    ctx.out();
  }
  ctx.out(p.gray(`${p.green('trigger')} = kemypay trigger <event> --endpoint <code> (sent by KemyPay)   ${p.cyan('--local')} = sample signed on your machine`));
  return EXIT.OK;
}
