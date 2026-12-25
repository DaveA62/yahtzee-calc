// Yahtzee rules + optimal-play engine. Shared by the browser app and the
// offline solver (tools/solve.mjs) so the two can never disagree on rules.
//
// Rules: standard 13 categories, 35-point upper bonus at 63, 100-point bonus
// for each extra Yahtzee once the Yahtzee box holds 50, forced-joker rule.

export const CATS = [
  'Ones', 'Twos', 'Threes', 'Fours', 'Fives', 'Sixes',
  'Three of a kind', 'Four of a kind', 'Full house',
  'Small straight', 'Large straight', 'Chance', 'Yahtzee',
];
export const N_CATS = 13;
export const YAHTZEE = 12;
export const ALL_FILLED = (1 << N_CATS) - 1;
export const VALUE_SCALE = 200; // table stores expected points * 200 as uint16
export const N_STATES = 12288 * 64;

// ---- dice multisets -------------------------------------------------------
// A "keep" is a multiset of 0..5 dice, stored as counts of faces 1..6.
// Keeps of size 5 are the 252 possible rolls ("outcomes").

const keepCounts = []; // index -> [c1..c6]
const keepIndex = new Map(); // "c1c2c3c4c5c6" -> index
const bySize = [[], [], [], [], [], []];

(function enumerate() {
  const c = [0, 0, 0, 0, 0, 0];
  const rec = (face, left) => {
    if (face === 6) {
      const idx = keepCounts.length;
      keepCounts.push(c.slice());
      keepIndex.set(c.join(''), idx);
      bySize[c.reduce((a, b) => a + b, 0)].push(idx);
      return;
    }
    for (let n = 0; n <= left; n++) {
      c[face] = n;
      rec(face + 1, left - n);
    }
    c[face] = 0;
  };
  rec(0, 5);
})();

export const N_KEEPS = keepCounts.length; // 462
export const OUTCOMES = bySize[5]; // keep indices of the 252 full rolls
export const N_OUT = OUTCOMES.length;

// child[k*6+f] = keep index after adding face f to keep k (size < 5)
const child = new Int32Array(N_KEEPS * 6).fill(-1);
for (let k = 0; k < N_KEEPS; k++) {
  const c = keepCounts[k];
  if (c.reduce((a, b) => a + b, 0) >= 5) continue;
  for (let f = 0; f < 6; f++) {
    c[f]++;
    child[k * 6 + f] = keepIndex.get(c.join(''));
    c[f]--;
  }
}
// Keeps ordered so that every child comes before its parent (size 4 down to 0).
const partialKeeps = Int32Array.from([...bySize[4], ...bySize[3], ...bySize[2], ...bySize[1], ...bySize[0]]);
const EMPTY_KEEP = bySize[0][0];

// For each outcome, the distinct sub-multisets you could hold (flattened).
const subStart = new Int32Array(N_OUT + 1);
const subList = [];
const outOfKeep = new Int32Array(N_KEEPS).fill(-1);
OUTCOMES.forEach((k, o) => {
  outOfKeep[k] = o;
  const c = keepCounts[k];
  const s = [0, 0, 0, 0, 0, 0];
  const rec = (f) => {
    if (f === 6) { subList.push(keepIndex.get(s.join(''))); return; }
    for (let n = 0; n <= c[f]; n++) { s[f] = n; rec(f + 1); }
    s[f] = 0;
  };
  subStart[o] = subList.length;
  rec(0);
});
subStart[N_OUT] = subList.length;
const subKeeps = Int32Array.from(subList);

// ---- scoring --------------------------------------------------------------
const plainScore = new Uint8Array(N_OUT * N_CATS);
const jokerScore = new Uint8Array(N_OUT * N_CATS); // lower-section joker values
const yahtzeeFace = new Int8Array(N_OUT).fill(-1); // 0..5 if the roll is a Yahtzee

OUTCOMES.forEach((k, o) => {
  const c = keepCounts[k];
  const sum = c.reduce((a, n, f) => a + n * (f + 1), 0);
  const max = Math.max(...c);
  const has = (f) => c[f] > 0;
  const run4 = (has(0) && has(1) && has(2) && has(3)) || (has(1) && has(2) && has(3) && has(4)) ||
    (has(2) && has(3) && has(4) && has(5));
  const run5 = (has(0) || has(5)) && has(1) && has(2) && has(3) && has(4);
  const p = o * N_CATS;
  for (let f = 0; f < 6; f++) plainScore[p + f] = c[f] * (f + 1);
  plainScore[p + 6] = max >= 3 ? sum : 0;
  plainScore[p + 7] = max >= 4 ? sum : 0;
  plainScore[p + 8] = c.includes(3) && c.includes(2) ? 25 : 0;
  plainScore[p + 9] = run4 ? 30 : 0;
  plainScore[p + 10] = run5 ? 40 : 0;
  plainScore[p + 11] = sum;
  plainScore[p + 12] = max === 5 ? 50 : 0;
  if (max === 5) {
    yahtzeeFace[o] = c.indexOf(5);
    jokerScore[p + 6] = sum; jokerScore[p + 7] = sum; jokerScore[p + 8] = 25;
    jokerScore[p + 9] = 30; jokerScore[p + 10] = 40; jokerScore[p + 11] = sum;
  }
});

// ---- game state -----------------------------------------------------------
// mask: bit c set when category c is filled. upper: upper-section total capped
// at 63. flag: 1 when the Yahtzee box holds 50 (extra Yahtzees earn 100).
export function stateIndex(mask, upper, flag) {
  return (mask + (flag << 12)) * 64 + upper;
}

/** Which categories may this roll be scored in, and for how much? */
export function scoreOptions(mask, flag, o) {
  const opts = [];
  const p = o * N_CATS;
  const yf = yahtzeeFace[o];
  if (yf >= 0 && (mask >> YAHTZEE) & 1) {
    const bonus = flag ? 100 : 0;
    if (!((mask >> yf) & 1)) {
      opts.push({ cat: yf, score: plainScore[p + yf], bonus, joker: true });
    } else if ((mask & 0xfc0) !== 0xfc0) {
      for (let c = 6; c < 12; c++) if (!((mask >> c) & 1)) opts.push({ cat: c, score: jokerScore[p + c], bonus, joker: true });
    } else {
      for (let c = 0; c < 6; c++) if (!((mask >> c) & 1)) opts.push({ cat: c, score: 0, bonus, joker: true });
    }
    return opts;
  }
  for (let c = 0; c < N_CATS; c++) if (!((mask >> c) & 1)) opts.push({ cat: c, score: plainScore[p + c], bonus: 0, joker: false });
  return opts;
}

// Value of stopping on each roll: best (points now + future value) over
// the categories it may be scored in. Fills F[0..251].
function fillFinal(F, V, mask, upper, flag) {
  const yFilled = (mask >> YAHTZEE) & 1;
  const lowerOpen = (mask & 0xfc0) !== 0xfc0;
  for (let o = 0; o < N_OUT; o++) {
    const p = o * N_CATS;
    const yf = yahtzeeFace[o];
    let best = -1;
    if (yf >= 0 && yFilled) {
      const bonus = flag ? 100 : 0;
      if (!((mask >> yf) & 1)) {
        best = upperGain(V, mask, upper, flag, yf, plainScore[p + yf]);
      } else if (lowerOpen) {
        for (let c = 6; c < 12; c++) {
          if ((mask >> c) & 1) continue;
          const v = jokerScore[p + c] + V[stateIndex(mask | (1 << c), upper, flag)];
          if (v > best) best = v;
        }
      } else {
        for (let c = 0; c < 6; c++) {
          if ((mask >> c) & 1) continue;
          const v = upperGain(V, mask, upper, flag, c, 0);
          if (v > best) best = v;
        }
      }
      best += bonus;
    } else {
      for (let c = 0; c < 6; c++) {
        if ((mask >> c) & 1) continue;
        const v = upperGain(V, mask, upper, flag, c, plainScore[p + c]);
        if (v > best) best = v;
      }
      for (let c = 6; c < 12; c++) {
        if ((mask >> c) & 1) continue;
        const v = plainScore[p + c] + V[stateIndex(mask | (1 << c), upper, flag)];
        if (v > best) best = v;
      }
      if (!yFilled) {
        const s = plainScore[p + YAHTZEE];
        const v = s + V[stateIndex(mask | (1 << YAHTZEE), upper, s === 50 ? 1 : 0)];
        if (v > best) best = v;
      }
    }
    F[o] = best;
  }
}

function upperGain(V, mask, upper, flag, c, s) {
  const nu = upper + s;
  if (nu >= 63) return s + (upper < 63 ? 35 : 0) + V[stateIndex(mask | (1 << c), 63, flag)];
  return s + V[stateIndex(mask | (1 << c), nu, flag)];
}

// E[keep] = expected value of W after rerolling the dice not kept.
function expectKeeps(E, W) {
  for (let o = 0; o < N_OUT; o++) E[OUTCOMES[o]] = W[o];
  for (let i = 0; i < partialKeeps.length; i++) {
    const k = partialKeeps[i];
    const b = k * 6;
    E[k] = (E[child[b]] + E[child[b + 1]] + E[child[b + 2]] + E[child[b + 3]] + E[child[b + 4]] + E[child[b + 5]]) / 6;
  }
}

// W[o] = best E over everything you could keep from roll o.
function bestKeeps(W, E) {
  for (let o = 0; o < N_OUT; o++) {
    let best = -1;
    for (let i = subStart[o], e = subStart[o + 1]; i < e; i++) {
      const v = E[subKeeps[i]];
      if (v > best) best = v;
    }
    W[o] = best;
  }
}

const bufF = new Float64Array(N_OUT);
const bufW = new Float64Array(N_OUT);
const bufE1 = new Float64Array(N_KEEPS);
const bufE2 = new Float64Array(N_KEEPS);

/** Expected remaining points at the start of a turn (used by the solver). */
export function turnValue(V, mask, upper, flag) {
  fillFinal(bufF, V, mask, upper, flag);
  expectKeeps(bufE1, bufF);
  bestKeeps(bufW, bufE1);
  expectKeeps(bufE2, bufW);
  bestKeeps(bufW, bufE2);
  expectKeeps(bufE1, bufW);
  return bufE1[EMPTY_KEEP];
}

export function outcomeOf(dice) {
  const c = [0, 0, 0, 0, 0, 0];
  for (const d of dice) c[d - 1]++;
  return outOfKeep[keepIndex.get(c.join(''))];
}

/**
 * Every legal move for the dice on the table, best first.
 * V: value table (expected future points per state, real numbers).
 * Each move's `ev` is expected points from now to the end of the game.
 */
export function advise(V, mask, upper, flag, dice, rollsLeft) {
  const o = outcomeOf(dice);
  const moves = [];
  for (const opt of scoreOptions(mask, flag, o)) {
    const c = opt.cat;
    let ev;
    if (c < 6) ev = upperGain(V, mask, upper, flag, c, opt.score);
    else if (c === YAHTZEE) ev = opt.score + V[stateIndex(mask | (1 << c), upper, opt.score === 50 ? 1 : 0)];
    else ev = opt.score + V[stateIndex(mask | (1 << c), upper, flag)];
    moves.push({ type: 'score', cat: c, score: opt.score, bonus: opt.bonus, joker: opt.joker, ev: ev + opt.bonus });
  }
  if (rollsLeft > 0) {
    fillFinal(bufF, V, mask, upper, flag);
    expectKeeps(bufE1, bufF);
    let E = bufE1;
    if (rollsLeft > 1) {
      bestKeeps(bufW, bufE1);
      expectKeeps(bufE2, bufW);
      E = bufE2;
    }
    const full = OUTCOMES[o];
    for (let i = subStart[o], e = subStart[o + 1]; i < e; i++) {
      const k = subKeeps[i];
      if (k === full) continue;
      const keep = [];
      keepCounts[k].forEach((n, f) => { for (let j = 0; j < n; j++) keep.push(f + 1); });
      moves.push({ type: 'reroll', keep, ev: E[k] });
    }
  }
  moves.sort((a, b) => b.ev - a.ev);
  return moves;
}

/** Decode the shipped uint16 table into real expected values. */
export function decodeTable(buffer) {
  const raw = new Uint16Array(buffer);
  if (raw.length !== N_STATES) throw new Error('Strategy table has the wrong size');
  const V = new Float32Array(N_STATES);
  for (let i = 0; i < N_STATES; i++) V[i] = raw[i] / VALUE_SCALE;
  return V;
}
