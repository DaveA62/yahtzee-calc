// Finds dice in a camera frame by looking for pips: small round blobs that
// contrast with an evenly coloured face around them. Pips are then grouped
// into dice. Works for dark pips on light dice and light pips on dark dice.
// No ML model, no dependencies; a 640px frame takes a few milliseconds.

const TWO_PI = Math.PI * 2;
const RING_N = 16;
const RING_COS = Array.from({ length: RING_N }, (_, i) => Math.cos((i / RING_N) * TWO_PI));
const RING_SIN = Array.from({ length: RING_N }, (_, i) => Math.sin((i / RING_N) * TWO_PI));

let cache = null;
function buffers(w, h) {
  if (!cache || cache.w !== w || cache.h !== h) {
    const n = w * h;
    cache = {
      w, h,
      gray: new Uint8Array(n),
      integral: new Float64Array((w + 1) * (h + 1)),
      mean: new Float32Array(n),
      labels: new Int32Array(n),
      ownerDark: new Int32Array(n),
      ownerLight: new Int32Array(n),
      grown: new Int32Array(n),
      stack: new Int32Array(n),
    };
  }
  return cache;
}

/**
 * @param {{data: Uint8ClampedArray, width: number, height: number}} image RGBA
 * @returns {{dice: Array<{value:number,x:number,y:number,r:number,pips:Array}>}}
 */
export function detectDice(image) {
  const { data, width: w, height: h } = image;
  const B = buffers(w, h);
  const { gray, integral, mean } = B;

  for (let i = 0, p = 0; i < w * h; i++, p += 4) {
    gray[i] = (data[p] * 77 + data[p + 1] * 150 + data[p + 2] * 29) >> 8;
  }
  // Local mean brightness from an integral image.
  const W1 = w + 1;
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += gray[y * w + x];
      integral[(y + 1) * W1 + x + 1] = integral[y * W1 + x + 1] + row;
    }
  }
  const rad = Math.max(8, Math.round(Math.max(w, h) / 18));
  for (let y = 0; y < h; y++) {
    const y0 = Math.max(0, y - rad), y1 = Math.min(h, y + rad + 1);
    for (let x = 0; x < w; x++) {
      const x0 = Math.max(0, x - rad), x1 = Math.min(w, x + rad + 1);
      const s = integral[y1 * W1 + x1] - integral[y0 * W1 + x1] - integral[y1 * W1 + x0] + integral[y0 * W1 + x0];
      mean[y * w + x] = s / ((x1 - x0) * (y1 - y0));
    }
  }

  const found = [findPips(B, true, B.ownerDark), findPips(B, false, B.ownerLight)];
  // A whole die face can look like one big pip of the opposite colour
  // (white die on a dark table). Real pips never contain other pips.
  const all = [...found[0], ...found[1]];
  const dice = [];
  found.forEach((pips, k) => {
    const real = pips.filter((p) => !all.some((q) => q !== p && q.r < p.r && Math.hypot(q.x - p.x, q.y - p.y) < p.r * 1.15));
    for (const d of groupPips(B, real, k === 0, k === 0 ? B.ownerDark : B.ownerLight)) dice.push(d);
  });
  return { dice: dropOverlaps(dice) };
}

// ---- pip candidates -------------------------------------------------------
// 1. Adaptive threshold finds the core of anything darker (or lighter) than
//    its surroundings. 2. For each small core, estimate the colour of the
//    face around it and re-grow the blob at the half-way level, which gives
//    the pip's true outline. 3. Keep blobs that are filled ellipses sitting
//    on an evenly coloured face.
function findPips(B, dark, owner) {
  const { w, h, gray, mean, labels, stack, grown } = B;
  const n = w * h;
  // labels: 0 = not in mask, -1 = in mask and unvisited, >0 = core id
  for (let i = 0; i < n; i++) {
    const g = gray[i], m = mean[i];
    labels[i] = (dark ? g < m * 0.86 - 4 : g > m * 1.22 + 8) ? -1 : 0;
  }
  owner.fill(0);
  const maxArea = Math.pow(Math.max(w, h) / 11, 2);
  const samples = new Float32Array(RING_N * 2);
  const pips = [];
  const byId = new Map(), dead = new Set();
  let nextId = 1;
  for (let start = 0; start < n; start++) {
    if (labels[start] !== -1) continue;
    const id = nextId++;
    let sp = 0, area = 0, sx = 0, sy = 0, sg = 0;
    let minX = w, maxX = 0, minY = h, maxY = 0;
    stack[sp++] = start;
    labels[start] = id;
    while (sp) {
      const i = stack[--sp];
      const x = i % w, y = (i - x) / w;
      area++; sx += x; sy += y; sg += gray[i];
      if (x < minX) minX = x; if (x > maxX) maxX = x;
      if (y < minY) minY = y; if (y > maxY) maxY = y;
      if (x > 0 && labels[i - 1] === -1) { labels[i - 1] = id; stack[sp++] = i - 1; }
      if (x < w - 1 && labels[i + 1] === -1) { labels[i + 1] = id; stack[sp++] = i + 1; }
      if (y > 0 && labels[i - w] === -1) { labels[i - w] = id; stack[sp++] = i - w; }
      if (y < h - 1 && labels[i + w] === -1) { labels[i + w] = id; stack[sp++] = i + w; }
    }
    if (area < 4 || area > maxArea) continue;
    const bw = maxX - minX + 1, bh = maxY - minY + 1;
    if (bw > bh * 3 || bh > bw * 3) continue;
    const seed = Math.round(sy / area) * w + Math.round(sx / area);
    if (labels[seed] !== id) continue;
    // Sitting inside a bigger accepted blob? Then that blob was a die face,
    // not a pip: retire it and carry on with this one.
    const host = owner[seed];
    if (host && !dead.has(host)) {
      const hp = byId.get(host);
      if (!hp || hp.area < area * 4) continue;
      dead.add(host);
    }
    const inside = sg / area;

    // Face colour: the brighter (for dark pips) side of what surrounds the core.
    const r0 = Math.sqrt(area / Math.PI);
    let ns = 0;
    for (let ring = 0; ring < 2; ring++) {
      const rr = r0 * (2 + ring) + 2 + ring;
      for (let k = 0; k < RING_N; k++) {
        const px = Math.round(sx / area + RING_COS[k] * rr), py = Math.round(sy / area + RING_SIN[k] * rr);
        if (px < 0 || py < 0 || px >= w || py >= h) continue;
        samples[ns++] = gray[py * w + px];
      }
    }
    if (ns < RING_N) continue;
    const sorted = samples.subarray(0, ns).sort();
    const face = sorted[Math.floor(ns * (dark ? 0.85 : 0.15))];
    if (dark ? face < inside * 1.12 + 22 : inside < face * 1.12 + 22) continue;
    const mid = (inside + face) / 2;

    // Re-grow at the half-way level.
    let gp = 0, gn = 0, leaked = false;
    let gx = 0, gy = 0, gxx = 0, gyy = 0, gxy = 0, gg = 0;
    stack[gp++] = seed; owner[seed] = id; grown[gn++] = seed;
    while (gp) {
      const i = stack[--gp];
      const x = i % w, y = (i - x) / w;
      if (x === 0 || y === 0 || x === w - 1 || y === h - 1 || gn > maxArea) { leaked = true; break; }
      gx += x; gy += y; gxx += x * x; gyy += y * y; gxy += x * y; gg += gray[i];
      for (const j of [i - 1, i + 1, i - w, i + w]) {
        const ow = owner[j];
        if (ow === id) continue;
        if (ow && !dead.has(ow)) { leaked = true; continue; }
        if (dark ? gray[j] < mid : gray[j] > mid) { owner[j] = id; stack[gp++] = j; grown[gn++] = j; }
      }
      if (leaked) break;
    }
    const release = () => { for (let k = 0; k < gn; k++) owner[grown[k]] = 0; };
    if (leaked || gn < 9) { release(); continue; }
    const A = gn, cx = gx / A, cy = gy / A;
    // Second moments (+1/12 for pixel size). A filled ellipse has
    // area = 4*pi*sqrt(det(cov)); anything hollow or ragged scores lower.
    const vxx = gxx / A - cx * cx + 1 / 12;
    const vyy = gyy / A - cy * cy + 1 / 12;
    const vxy = gxy / A - cx * cy;
    const det = vxx * vyy - vxy * vxy;
    const ellipticity = det > 0 ? A / (4 * Math.PI * Math.sqrt(det)) : 0;
    const tr = vxx + vyy;
    const disc = Math.sqrt(Math.max(0, tr * tr / 4 - det));
    const l1 = tr / 2 + disc, l2 = tr / 2 - disc;
    if (ellipticity < 0.9 || ellipticity > 1.1 || l2 <= 0 || l1 / l2 > 3) { release(); continue; }
    const r = Math.sqrt(A / Math.PI);
    const core = gg / A;

    // Just outside the outline should be face colour most of the way round
    // (neighbouring pips on a 6 take a bite out of the ring).
    const rr = r * 1.25 + 1.3, tol = Math.abs(face - core) * 0.38;
    let ringOk = 0;
    for (let k = 0; k < RING_N; k++) {
      const px = Math.round(cx + RING_COS[k] * rr), py = Math.round(cy + RING_SIN[k] * rr);
      if (px < 0 || py < 0 || px >= w || py >= h) continue;
      if (Math.abs(gray[py * w + px] - face) < tol) ringOk++;
    }
    if (ringOk < 11) { release(); continue; }
    const pip = { id, x: cx, y: cy, r, area: A, ring: face, inside: core, elong: Math.sqrt(l1 / l2) };
    pips.push(pip); byId.set(id, pip);
  }
  const live = pips.filter((p) => !dead.has(p.id));
  if (live.length < 2) return live;
  // Pips on one set of dice are all about the same size.
  const areas = live.map((p) => p.area).sort((a, b) => a - b);
  const med = areas[areas.length >> 1];
  return live.filter((p) => p.area > med * 0.4 && p.area < med * 2.6);
}

// ---- grouping pips into dice ---------------------------------------------
// Two pips can share a die when they are close enough and the straight line
// between them stays on face-coloured pixels (no edge, shadow or table).
function groupPips(B, pips, dark, owner) {
  const { w, gray } = B;
  const n = pips.length;
  if (!n) return [];
  const pipIds = new Set(pips.map((p) => p.id));
  const isPip = (id) => id > 0 && pipIds.has(id);
  const linked = new Uint8Array(n * n);
  const pairs = [];
  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      const a = pips[i], b = pips[j];
      const dx = b.x - a.x, dy = b.y - a.y;
      const dist = Math.hypot(dx, dy);
      const diam = a.r + b.r;
      if (dist > diam * 4.7 || dist < diam * 0.9) continue;
      const face = (a.ring + b.ring) / 2;
      const pipLevel = (a.inside + b.inside) / 2;
      const limit = face + (pipLevel - face) * 0.45; // 45% of the way to pip colour
      const steps = Math.ceil(dist);
      let clear = true;
      for (let s = 1; s < steps; s++) {
        const t = s / steps;
        const j2 = Math.round(a.y + dy * t) * w + Math.round(a.x + dx * t);
        // Skip pixels on or touching a pip (its soft edge is not an obstacle).
        if (isPip(owner[j2]) || isPip(owner[j2 - 1]) || isPip(owner[j2 + 1]) || isPip(owner[j2 - w]) || isPip(owner[j2 + w])) continue;
        if (dark ? gray[j2] < limit : gray[j2] > limit) { clear = false; break; }
      }
      if (!clear) continue;
      linked[i * n + j] = linked[j * n + i] = 1;
      pairs.push([dist / diam, i, j]);
    }
  }
  pairs.sort((p, q) => p[0] - q[0]);
  // Complete-linkage clustering: merge only if every pip pair is compatible.
  const groupOf = pips.map((_, i) => i);
  const groups = pips.map((_, i) => [i]);
  for (const [, i, j] of pairs) {
    const ga = groupOf[i], gb = groupOf[j];
    if (ga === gb) continue;
    const A = groups[ga], Bg = groups[gb];
    if (A.length + Bg.length > 6) continue;
    let ok = true;
    for (const p of A) { for (const q of Bg) if (!linked[p * n + q]) { ok = false; break; } if (!ok) break; }
    if (!ok) continue;
    for (const q of Bg) { groupOf[q] = ga; A.push(q); }
    groups[gb] = null;
  }
  const dice = [];
  for (const g of groups) {
    if (!g) continue;
    const members = g.map((i) => pips[i]);
    let x = 0, y = 0, r = 0;
    for (const p of members) { x += p.x; y += p.y; r += p.r; }
    x /= members.length; y /= members.length; r /= members.length;
    let reach = 0;
    for (const p of members) reach = Math.max(reach, Math.hypot(p.x - x, p.y - y));
    dice.push({ value: members.length, x, y, r: reach + r * 2.6, pipR: r, pips: members, dark });
  }
  return dice;
}

// The same die can be picked up in both polarities (e.g. glare); keep the
// reading with more pips.
function dropOverlaps(dice) {
  dice.sort((a, b) => b.value - a.value);
  const out = [];
  for (const d of dice) {
    if (out.some((o) => Math.hypot(o.x - d.x, o.y - d.y) < Math.max(o.r, d.r) * 0.8)) continue;
    out.push(d);
  }
  return out;
}
