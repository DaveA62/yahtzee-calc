// Sanity checks for the rules engine and shipped strategy table.
// Run: node tests/engine.test.mjs
import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { advise, decodeTable, scoreOptions, outcomeOf, stateIndex, CATS } from '../engine.js';
const buf = readFileSync(new URL('../strategy.bin', import.meta.url));
const V = decodeTable(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const bit = (...names) => names.reduce((m, n) => m | (1 << CATS.indexOf(n)), 0);
const best = (mask, upper, flag, dice, left) => advise(V, mask, upper, flag, dice, left)[0];

assert.ok(Math.abs(V[stateIndex(0, 0, 0)] - 254.59) < 0.01, 'perfect-play average is 254.59');
let m = best(0, 0, 0, [6, 6, 6, 6, 6], 2);
assert.deepEqual([m.type, CATS[m.cat], m.score], ['score', 'Yahtzee', 50]);
m = best(0, 0, 0, [1, 2, 3, 4, 5], 2);
assert.deepEqual([m.type, CATS[m.cat], m.score], ['score', 'Large straight', 40]);
m = best(0, 0, 0, [4, 4, 4, 4, 2], 2);
assert.deepEqual([m.type, m.keep], ['reroll', [4, 4, 4, 4]]);
m = best(0, 0, 0, [1, 2, 3, 4, 6], 1);
assert.deepEqual([m.type, m.keep], ['reroll', [1, 2, 3, 4]]); // early on, chase the large straight
// no rerolls left: only scoring moves
assert.ok(advise(V, 0, 0, 0, [1, 1, 2, 3, 6], 0).every((x) => x.type === 'score'));
// last box open: must take it
m = advise(V, 8191 & ~bit('Chance'), 63, 0, [1, 2, 2, 5, 6], 0);
assert.deepEqual([m.length, CATS[m[0].cat], m[0].score], [1, 'Chance', 16]);
// joker: Yahtzee box holds 50, Sixes filled -> lower boxes at full value + 100 bonus
let opts = scoreOptions(bit('Yahtzee', 'Sixes'), 1, outcomeOf([6, 6, 6, 6, 6]));
assert.ok(opts.every((o) => o.cat >= 6 && o.bonus === 100));
assert.equal(opts.find((o) => CATS[o.cat] === 'Large straight').score, 40);
assert.equal(opts.find((o) => CATS[o.cat] === 'Full house').score, 25);
// joker: matching upper box open -> forced there; Yahtzee box zeroed -> no bonus
opts = scoreOptions(bit('Yahtzee'), 0, outcomeOf([3, 3, 3, 3, 3]));
assert.deepEqual(opts.map((o) => [CATS[o.cat], o.score, o.bonus]), [['Threes', 15, 0]]);
// upper bonus is counted: at 60 upper with Threes open, 3-3-3 x x is worth 9 + 35
const withBonus = advise(V, 8191 & ~bit('Threes'), 60, 0, [3, 1, 1, 2, 2], 0)[0];
assert.equal(withBonus.ev, 3 + 35);
// every move's value is consistent: keeping never beats the best overall by definition
for (let i = 0; i < 200; i++) {
  const d = Array.from({ length: 5 }, () => 1 + Math.floor(Math.random() * 6));
  const all = advise(V, 0, 0, 0, d, 2);
  assert.ok(all.every((x, j) => j === 0 || x.ev <= all[j - 1].ev));
}
console.log('engine tests passed');
