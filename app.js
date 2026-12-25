import { CATS, N_CATS, YAHTZEE, ALL_FILLED, advise, scoreOptions, outcomeOf, stateIndex, decodeTable } from './engine.js';
import { detectDice } from './detect.js';

const $ = (id) => document.getElementById(id);
const STORE = 'yahtzee-eye-v1';
const MAX_SCORE = [5, 10, 15, 20, 25, 30, 30, 30, 25, 30, 40, 30, 50];
const PIP_CELLS = { 1: [4], 2: [0, 8], 3: [0, 4, 8], 4: [0, 2, 6, 8], 5: [0, 2, 4, 6, 8], 6: [0, 2, 3, 5, 6, 8] };
const COUNT_WORDS = ['none', 'one', 'two', 'three', 'four', 'five'];

// ---- state ----------------------------------------------------------------
let game = { scores: Array(N_CATS).fill(null), bonus: 0, roll: 1, autoRoll: true };
try {
  const saved = JSON.parse(localStorage.getItem(STORE));
  if (saved && Array.isArray(saved.scores) && saved.scores.length === N_CATS) game = { ...game, ...saved };
} catch { /* start fresh */ }
let dice = [null, null, null, null, null];
let manual = false; // player is editing dice by hand; camera readings wait
let awaitFresh = false; // just scored: ignore the dice still lying on the table
let V = null; // strategy table
let loadError = '';
let moves = []; // current legal moves, best first

function save() {
  try { localStorage.setItem(STORE, JSON.stringify(game)); } catch { /* private mode */ }
}
function position() {
  let mask = 0, upper = 0;
  game.scores.forEach((s, c) => { if (s !== null) { mask |= 1 << c; if (c < 6) upper += s; } });
  return { mask, upper: Math.min(63, upper), rawUpper: upper, flag: game.scores[YAHTZEE] === 50 ? 1 : 0 };
}
function total() {
  const p = position();
  return game.scores.reduce((a, s) => a + (s ?? 0), 0) + (p.rawUpper >= 63 ? 35 : 0) + game.bonus * 100;
}
const diceKnown = () => dice.every((d) => d !== null);

// ---- rendering ------------------------------------------------------------
function dieEl(value, tag = 'span') {
  const el = document.createElement(tag);
  el.className = 'die' + (value ? '' : ' blank');
  const on = PIP_CELLS[value] ?? [];
  for (let i = 0; i < 9; i++) {
    const pip = document.createElement('i');
    if (on.includes(i)) pip.className = 'on';
    el.append(pip);
  }
  return el;
}
function pipWord(values) {
  const span = document.createElement('span');
  span.className = 'pipword';
  span.setAttribute('role', 'img');
  span.setAttribute('aria-label', values.join(' '));
  for (const v of values) span.append(dieEl(v));
  return span;
}
function el(tag, cls, ...children) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}
function describe(m) {
  if (m.type === 'score') {
    const pts = m.score + m.bonus;
    return [pts ? `Take ${CATS[m.cat]} for ${pts}` : `Take a zero in ${CATS[m.cat]}`];
  }
  if (!m.keep.length) return ['Reroll all five'];
  return [`Keep ${m.keep.join(' ')}`];
}
/** Which of the five dice the best move keeps (true) or rerolls (false). */
function keepFlags(values, keep) {
  const left = keep.slice();
  return values.map((v) => {
    const i = left.indexOf(v);
    if (i < 0) return false;
    left.splice(i, 1);
    return true;
  });
}

function render() {
  const pos = position();
  const over = pos.mask === ALL_FILLED;
  moves = V && diceKnown() && !over ? advise(V, pos.mask, pos.upper, pos.flag, dice, 3 - game.roll) : [];
  const best = moves[0];

  $('total').textContent = total();
  let pace = '';
  if (V && !over) {
    const ahead = best ? best.ev : V[stateIndex(pos.mask, pos.upper, pos.flag)];
    pace = `, on pace for ${Math.round(total() + ahead)}`;
  }
  $('pace').textContent = pace;

  // dice row
  const flags = best ? (best.type === 'reroll' ? keepFlags(dice, best.keep) : dice.map(() => true)) : null;
  const row = $('dice');
  row.replaceChildren(...dice.map((v, i) => {
    const d = dieEl(v, 'button');
    d.type = 'button';
    d.dataset.i = i;
    d.setAttribute('aria-label', v ? `Die showing ${v}. Tap to change.` : 'Unknown die. Tap to set.');
    if (flags) d.classList.add(flags[i] ? 'keep' : 'toss');
    return d;
  }));
  document.querySelectorAll('.rolls button').forEach((b) => b.setAttribute('aria-pressed', String(Number(b.dataset.roll) === game.roll)));

  // hint line
  const hint = $('hint');
  hint.replaceChildren();
  if (loadError) hint.append(loadError);
  else if (!V) hint.append('Loading the strategy table…');
  else if (over) hint.append('');
  else if (awaitFresh) {
    const b = el('button', '', 'Read the dice on the table');
    b.type = 'button';
    b.onclick = () => { awaitFresh = false; render(); };
    hint.append('Scored. Roll the dice for your next turn, or ', b, '.');
  } else if (manual) {
    const b = el('button', '', 'Use the camera again');
    b.type = 'button';
    b.onclick = () => { manual = false; render(); };
    hint.append('Camera reading is paused while you edit. ', b, '.');
  } else if (!diceKnown()) hint.append('No dice read yet. You can also tap the dice to enter them.');
  else hint.append('Read wrong? Tap a die to fix it.');

  renderAdvice(best, over);
  renderPad(pos, best);
}

function renderAdvice(best, over) {
  const box = $('advice');
  if (over) {
    const again = el('button', 'btn btn-gold', 'Start a new game');
    again.onclick = newGame;
    box.replaceChildren(el('div', 'verdict', el('h2', '', `Game over: ${total()} points`), again));
    return;
  }
  if (!best) { box.replaceChildren(); return; }
  const card = el('div', 'verdict');
  const h = el('h2', '');
  const why = el('p', 'why');
  if (best.type === 'reroll') {
    const n = 5 - best.keep.length;
    if (!best.keep.length) h.append('Reroll all five dice');
    else h.append('Keep ', pipWord(best.keep), ` and reroll the other ${COUNT_WORDS[n]}`);
    const left = 3 - game.roll;
    why.append(left === 2 ? 'Two rerolls left this turn.' : 'This is your last reroll.');
    const next = el('button', 'btn btn-gold', 'I rolled again');
    next.onclick = () => { game.roll = Math.min(3, game.roll + 1); save(); render(); };
    card.append(h, why, next);
  } else {
    const pts = best.score + best.bonus;
    h.append(pts ? `Take ${CATS[best.cat]} for ${pts}` : `Take a zero in ${CATS[best.cat]}`);
    if (best.bonus) why.append(`${best.score} in the box plus a 100-point Yahtzee bonus. `);
    else if (best.joker) why.append('Your Yahtzee counts as a joker here. ');
    why.append(game.roll < 3 ? 'Stop here: rerolling would cost you points on average.' : 'No rerolls left, and this is the best box.');
    const take = el('button', 'btn btn-gold', 'Write it down');
    take.onclick = () => applyMove(best);
    card.append(h, why, take);
  }
  const rest = moves.slice(1, 4);
  if (rest.length) {
    const list = el('ol', 'others');
    list.setAttribute('aria-label', 'Next best options and how many points worse they are on average');
    for (const m of rest) {
      const lost = best.ev - m.ev;
      list.append(el('li', '', el('span', '', ...describe(m)), el('span', 'gap', lost < 0.05 ? 'about the same' : `${lost.toFixed(1)} worse`)));
    }
    card.append(list);
  }
  box.replaceChildren(card);
}

function renderPad(pos, best) {
  const options = diceKnown() && pos.mask !== ALL_FILLED ? scoreOptions(pos.mask, pos.flag, outcomeOf(dice)) : [];
  const rows = [];
  for (let c = 0; c < N_CATS; c++) {
    const b = el('button', 'row');
    b.type = 'button';
    b.dataset.cat = c;
    const filled = game.scores[c] !== null;
    const opt = options.find((o) => o.cat === c);
    const val = el('span', 'val' + (filled ? '' : ' maybe'), filled ? String(game.scores[c]) : opt ? String(opt.score) : '');
    if (best && best.type === 'score' && best.cat === c) b.classList.add('best');
    b.append(el('span', 'name', CATS[c]), val);
    b.setAttribute('aria-label', filled ? `${CATS[c]}: ${game.scores[c]}. Tap to edit.` : opt ? `${CATS[c]}: open, your dice score ${opt.score}.` : `${CATS[c]}: open.`);
    rows.push(el('li', '', b));
    if (c === 5) {
      const need = 63 - pos.rawUpper;
      const li = el('li', 'sum rule', el('span', '', need > 0 ? `Upper bonus: ${pos.rawUpper} of 63` : 'Upper bonus earned'), el('b', '', need > 0 ? '' : '+35'));
      rows.push(li);
    }
  }
  const minus = el('button', '', '−'), plus = el('button', '', '+');
  minus.type = plus.type = 'button';
  minus.setAttribute('aria-label', 'One fewer extra Yahtzee');
  plus.setAttribute('aria-label', 'One more extra Yahtzee');
  minus.onclick = () => { game.bonus = Math.max(0, game.bonus - 1); save(); render(); };
  plus.onclick = () => { game.bonus++; save(); render(); };
  rows.push(el('li', 'sum', el('span', '', `Extra Yahtzees: ${game.bonus} × 100`), el('span', 'steps', minus, plus)));
  rows.push(el('li', 'sum', el('span', '', 'Total'), el('b', '', String(total()))));
  $('rows').replaceChildren(...rows);
}

// ---- actions --------------------------------------------------------------
function applyMove(m) {
  game.scores[m.cat] = m.score;
  if (m.bonus) game.bonus++;
  game.roll = 1;
  dice = [null, null, null, null, null];
  manual = false;
  awaitFresh = true;
  history.length = 0;
  save();
  render();
}
function newGame() {
  game.scores = Array(N_CATS).fill(null);
  game.bonus = 0;
  game.roll = 1;
  dice = [null, null, null, null, null];
  manual = false;
  awaitFresh = false;
  save();
  render();
}

$('dice').addEventListener('click', (e) => {
  const d = e.target.closest('.die');
  if (!d) return;
  const i = Number(d.dataset.i);
  dice[i] = dice[i] ? (dice[i] % 6) + 1 : 1;
  manual = true;
  awaitFresh = false;
  render();
  $('dice').children[i].focus({ preventScroll: true });
});
document.querySelector('.rolls').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  game.roll = Number(b.dataset.roll);
  save();
  render();
});
$('autoRoll').checked = game.autoRoll;
$('autoRoll').addEventListener('change', (e) => { game.autoRoll = e.target.checked; save(); });

let armed = 0;
$('newGame').addEventListener('click', () => {
  const btn = $('newGame');
  if (!game.scores.some((s) => s !== null) || Date.now() < armed) {
    armed = 0;
    btn.textContent = 'Start a new game';
    newGame();
    return;
  }
  armed = Date.now() + 4000;
  btn.textContent = 'Tap again to erase this game';
  setTimeout(() => { if (armed && Date.now() >= armed) { armed = 0; btn.textContent = 'Start a new game'; } }, 4100);
});

// score-card sheet
let sheetCat = -1;
$('rows').addEventListener('click', (e) => {
  const b = e.target.closest('.row');
  if (!b) return;
  sheetCat = Number(b.dataset.cat);
  const filled = game.scores[sheetCat] !== null;
  const opt = moves.find((m) => m.type === 'score' && m.cat === sheetCat);
  $('sheetTitle').textContent = CATS[sheetCat];
  $('sheetNote').textContent = filled ? 'Change or erase this score.'
    : opt ? `Your dice score ${opt.score} here${opt.bonus ? ', plus a 100-point Yahtzee bonus' : ''}.` : 'Enter the score you wrote down.';
  $('sheetValue').max = MAX_SCORE[sheetCat];
  $('sheetValue').value = filled ? game.scores[sheetCat] : opt ? opt.score : '';
  $('sheetErase').hidden = !filled;
  $('sheet').hidden = false;
});
const closeSheet = () => { $('sheet').hidden = true; };
$('sheetCancel').addEventListener('click', closeSheet);
$('sheet').addEventListener('click', (e) => { if (e.target === $('sheet')) closeSheet(); });
$('sheetErase').addEventListener('click', () => { game.scores[sheetCat] = null; save(); closeSheet(); render(); });
$('sheetForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const raw = $('sheetValue').value;
  if (raw === '') return;
  const value = Math.max(0, Math.min(MAX_SCORE[sheetCat], Math.round(Number(raw))));
  const opt = moves.find((m) => m.type === 'score' && m.cat === sheetCat);
  closeSheet();
  if (game.scores[sheetCat] === null && opt && opt.score === value) { applyMove(opt); return; }
  game.scores[sheetCat] = value;
  save();
  render();
});

// ---- camera ---------------------------------------------------------------
const video = $('video');
const overlay = $('overlay');
const octx = overlay.getContext('2d');
const PW = 800, PH = 600;
const proc = document.createElement('canvas');
proc.width = PW; proc.height = PH;
const pctx = proc.getContext('2d', { willReadFrequently: true });
const history = []; // last few frames: sorted dice string, or null
let gapStart = performance.now(); // when five dice stopped being visible
let lastRun = 0;

function trayMessage(text, showButton) {
  $('trayText').textContent = text;
  $('startCam').hidden = !showButton;
  $('trayMsg').hidden = false;
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    trayMessage('The camera only works on a secure (https) page. You can still tap the dice below to enter your roll.', false);
    return;
  }
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
    });
    video.srcObject = stream;
    await video.play();
    $('trayMsg').hidden = true;
    $('seen').hidden = false;
    requestAnimationFrame(tick);
  } catch (err) {
    const denied = err && (err.name === 'NotAllowedError' || err.name === 'SecurityError');
    trayMessage(denied
      ? 'Camera access is blocked. Allow the camera for this site in your browser settings, then try again. You can still tap the dice below.'
      : 'No camera could be started. You can still tap the dice below to enter your roll.', true);
  }
}
$('startCam').addEventListener('click', startCamera);

function tick(now) {
  requestAnimationFrame(tick);
  if (now - lastRun < 90 || video.readyState < 2 || document.hidden || !video.videoWidth) return;
  lastRun = now;
  // Same centre crop the 4:3 tray shows on screen.
  const vw = video.videoWidth, vh = video.videoHeight;
  const sw = Math.min(vw, vh * PW / PH), sh = sw * PH / PW;
  pctx.drawImage(video, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, PW, PH);
  const found = detectDice(pctx.getImageData(0, 0, PW, PH)).dice;
  onFrame(found, now);
}

function onFrame(found, now) {
  const reading = found.length === 5 ? found.map((d) => d.value).sort().join('') : null;
  history.push(reading);
  if (history.length > 8) history.shift();
  const votes = {};
  let fives = 0, top = null;
  for (const r of history) {
    if (!r) continue;
    fives++;
    votes[r] = (votes[r] ?? 0) + 1;
    if (!top || votes[r] > votes[top]) top = r;
  }
  if (fives <= 2 && history.length >= 4 && gapStart === null) gapStart = now;

  if (top && votes[top] >= 5) {
    const hadGap = gapStart !== null && now - gapStart > 900;
    gapStart = null;
    const values = top.split('').map(Number);
    const changed = values.join('') !== dice.join('');
    if (awaitFresh || manual) {
      // Old dice still on the table, or the player is editing: wait for a new roll.
      if (hadGap) { awaitFresh = false; manual = false; dice = values; render(); }
    } else if (hadGap && diceKnown()) {
      if (game.autoRoll && game.roll < 3) { game.roll++; save(); }
      dice = values;
      render();
    } else if (changed) {
      dice = values;
      render();
    }
  }
  drawOverlay(found, reading);
  $('seen').textContent = found.length === 5 ? 'Five dice in view' : found.length === 0 ? 'Looking for dice…' : `${found.length} ${found.length === 1 ? 'die' : 'dice'} in view, need five`;
}

function drawOverlay(found, reading) {
  octx.clearRect(0, 0, PW, PH);
  const best = moves[0];
  const matches = best && reading === dice.slice().sort().join('');
  const flags = matches ? (best.type === 'reroll' ? keepFlags(found.map((d) => d.value), best.keep) : found.map(() => true)) : null;
  octx.font = '700 30px Rubik, system-ui, sans-serif';
  octx.textAlign = 'center';
  octx.textBaseline = 'middle';
  found.forEach((d, i) => {
    const keep = flags ? flags[i] : null;
    octx.beginPath();
    octx.arc(d.x, d.y, d.r, 0, Math.PI * 2);
    octx.lineWidth = keep ? 7 : 4;
    octx.setLineDash(keep === false ? [10, 9] : []);
    octx.strokeStyle = keep ? '#f4c64f' : 'rgba(255,255,255,0.85)';
    octx.stroke();
    octx.setLineDash([]);
    const tx = d.x + d.r * 0.78, ty = d.y - d.r * 0.78;
    octx.beginPath();
    octx.arc(tx, ty, 19, 0, Math.PI * 2);
    octx.fillStyle = keep ? '#f4c64f' : 'rgba(20,20,20,0.75)';
    octx.fill();
    octx.fillStyle = keep ? '#1d1c1a' : '#fff';
    octx.fillText(String(d.value), tx, ty + 1);
  });
}

// ---- boot -----------------------------------------------------------------
render();
fetch('strategy.bin')
  .then((r) => { if (!r.ok) throw new Error(String(r.status)); return r.arrayBuffer(); })
  .then((buf) => { V = decodeTable(buf); render(); })
  .catch(() => { loadError = 'The strategy table could not be loaded. Check your connection and reload.'; render(); });
