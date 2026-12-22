import { Store } from '../src/store.js';
import { Tipoff } from '../src/core.js';
import * as sim from '../src/sim.js';

export const NOW = sim.DEMO_NOW;
/** Tipoff with the demo agency's list, checked against the pretend job boards, news and websites. */
export async function demo({ setup = true, now = NOW } = {}) {
  const clock = { t: now };
  const t = await Tipoff.create({ store: new Store({ now: () => clock.t }), now: () => clock.t, secret: 'test', demo: true, fetch: sim.fakeFetch(clock), wait: async () => {} });
  if (setup) await sim.demoSetup(t, clock);
  t.demo = false;
  return { t, clock };
}
