// Solves solitaire Yahtzee exactly by backward induction and writes
// strategy.bin (expected future points for every game state, uint16 * 200).
// Run: node tools/solve.mjs   (takes a minute or two)
import { writeFileSync } from 'node:fs';
import { turnValue, stateIndex, N_STATES, VALUE_SCALE, ALL_FILLED } from '../engine.js';

const V = new Float64Array(N_STATES);
const t0 = Date.now();
// A move only ever adds a category, so descending mask order visits every
// successor first. Yahtzee-box-holds-50 states (flag 1) come before flag 0.
for (const flag of [1, 0]) {
  for (let mask = ALL_FILLED - 1; mask >= 0; mask--) {
    if (flag && !(mask & 4096)) continue;
    for (let upper = 0; upper < 64; upper++) V[stateIndex(mask, upper, flag)] = turnValue(V, mask, upper, flag);
  }
}
const start = V[stateIndex(0, 0, 0)];
console.log(`expected score with perfect play: ${start.toFixed(4)} (published: 254.5896) in ${(Date.now() - t0) / 1000}s`);
const out = new Uint16Array(N_STATES);
let max = 0;
for (let i = 0; i < N_STATES; i++) { max = Math.max(max, V[i]); out[i] = Math.round(V[i] * VALUE_SCALE); }
if (max * VALUE_SCALE > 65535) throw new Error('value overflow');
writeFileSync(new URL('../strategy.bin', import.meta.url), Buffer.from(out.buffer));
console.log('max state value', max.toFixed(2), '- wrote strategy.bin');
