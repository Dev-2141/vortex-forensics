/**
 * Copy-move (clone) detection, v2.
 *
 * v1 matched 16 px blocks on a 640 px copy of the photo. Shrinking moves a copied patch by a
 * fraction of a pixel, so the two copies stopped matching and a soft-edged clone in a large photo
 * (the beach_cloned example) slipped through. v2 works in two stages on a copy up to 1536 px:
 *
 * 1. Candidates (Fridrich, Soukal & Lukas 2003 block matching): every textured 16 px block is
 *    described by the shape of its 4x4 sub-block means (brightness and contrast removed), the
 *    blocks are sorted, neighbours with nearly the same shape vote for the offset between them,
 *    and the most voted offsets become candidates.
 * 2. Proof: for each candidate offset (and its neighbours within one pixel) the picture is laid
 *    over a shifted copy of itself and two local correlations are measured in 24 px windows:
 *    of the pixels, and of the high-pass residual (the fine grain and sensor noise left after a
 *    3x3 blur is subtracted). A cloned patch carries its own grain with it, so both correlations
 *    are high over a connected area. Natural look-alikes (waves, foliage, brick) match in shape
 *    but not in grain, and JPEG block noise in flat areas matches in grain but has no texture.
 * 3. Repeating objects (colour charts, printed patterns, window rows) also match at twice or half
 *    the offset; a clone does not. Matches that repeat that way are not counted.
 *
 * Measured on Dec 17 2026 (docs/evaluation.md): on 656 genuine camera JPEGs, none called a clone
 * and 2 a possible clone (a printed repeating pattern, a strip of sky); of 60 synthetic clones,
 * 14 found at quality 90 (8 clone, 6 possible) and 5 after a WhatsApp-style save. Clones of
 * smooth areas (sky, walls) carry no texture to match and are missed by design.
 */

export interface CopyMoveResult {
  /** best offset in pixels of the analysed copy, null if no candidate */
  shift: { dx: number; dy: number } | null;
  /** pixels (of the analysed copy) in the largest patch that matches in both picture and grain */
  area: number;
  /** that area per 10 000 pixels of the picture */
  perTenThousand: number;
  /** largest matching patch at twice or half the offset (repeating pattern test) */
  repeatArea: number;
  votes: number;
  secondVotes: number;
  blocks: number;
  /** source and destination patch masks, w*h, 1 = matched */
  matchMask: Uint8Array | null;
  verdict: 'clone' | 'possible' | 'none';
}

const B = 16;
const S = 3;
const K = 6;
const W = 24;

/** box mean over [x, x+k) x [y, y+k) for every top-left corner (zero outside), like cv2.boxFilter anchor (0,0) */
function boxAnchored(src: Float32Array, w: number, h: number, k: number): Float32Array {
  const ii = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++) {
    let row = 0;
    for (let x = 0; x < w; x++) {
      row += src[y * w + x];
      ii[(y + 1) * (w + 1) + x + 1] = ii[y * (w + 1) + x + 1] + row;
    }
  }
  const out = new Float32Array(w * h);
  const n = k * k;
  for (let y = 0; y < h; y++) {
    const y1 = Math.min(h, y + k);
    for (let x = 0; x < w; x++) {
      const x1 = Math.min(w, x + k);
      out[y * w + x] = (ii[y1 * (w + 1) + x1] - ii[y * (w + 1) + x1] - ii[y1 * (w + 1) + x] + ii[y * (w + 1) + x]) / n;
    }
  }
  return out;
}

/** centred box mean with reflected borders (cv2.blur default, BORDER_REFLECT_101).
 *  Rows first, then all columns at once row by row (one running sum per column), so memory is read in order;
 *  each sum is built in the same order as a plain column loop, so the result is the same to the bit. */
function reflIndex(n: number, k: number, r0: number) {
  const refl = (i: number) => {
    if (n === 1) return 0;
    while (i < 0 || i >= n) i = i < 0 ? -i : 2 * n - 2 - i;
    return i;
  };
  const init = new Int32Array(k), add = new Int32Array(n), sub = new Int32Array(n);
  for (let i = -r0; i < k - r0; i++) init[i + r0] = refl(i);
  for (let x = 0; x < n; x++) { add[x] = refl(x + k - r0); sub[x] = refl(x - r0); }
  return { init, add, sub };
}

function boxCentred(src: Float32Array, w: number, h: number, k: number): Float32Array {
  const r0 = Math.floor(k / 2);
  const tmp = new Float32Array(w * h);
  const out = new Float32Array(w * h);
  const X = reflIndex(w, k, r0), Y = reflIndex(h, k, r0);
  for (let y = 0, row = 0; y < h; y++, row += w) {
    let acc = 0;
    for (let i = 0; i < k; i++) acc += src[row + X.init[i]];
    for (let x = 0; x < w; x++) {
      tmp[row + x] = acc / k;
      acc += src[row + X.add[x]] - src[row + X.sub[x]];
    }
  }
  const acc = new Float64Array(w);
  for (let i = 0; i < k; i++) {
    const r = Y.init[i] * w;
    for (let x = 0; x < w; x++) acc[x] += tmp[r + x];
  }
  for (let y = 0, row = 0; y < h; y++, row += w) {
    const ra = Y.add[y] * w, rs = Y.sub[y] * w;
    for (let x = 0; x < w; x++) {
      out[row + x] = acc[x] / k;
      acc[x] += tmp[ra + x] - tmp[rs + x];
    }
  }
  return out;
}

function crop(src: Float32Array, w: number, x0: number, y0: number, cw: number, ch: number): Float32Array {
  const out = new Float32Array(cw * ch);
  for (let y = 0; y < ch; y++) out.set(src.subarray((y0 + y) * w + x0, (y0 + y) * w + x0 + cw), y * cw);
  return out;
}

/** local means and mean squares of a in WxW windows */
function stats(a: Float32Array, w: number, h: number) {
  const aa = new Float32Array(a.length);
  for (let i = 0; i < a.length; i++) aa[i] = a[i] * a[i];
  return { m: boxCentred(a, w, h, W), s2: boxCentred(aa, w, h, W) };
}

/** local NCC of a and b in WxW windows, plus min of the two local variances (sa: stats of a, reused across offsets) */
function ncc(a: Float32Array, b: Float32Array, w: number, h: number, sa = stats(a, w, h)) {
  const n = a.length;
  const ab = new Float32Array(n);
  for (let i = 0; i < n; i++) ab[i] = a[i] * b[i];
  const sb = stats(b, w, h), sab = boxCentred(ab, w, h, W);
  const ma = sa.m, saa = sa.s2, mb = sb.m, sbb = sb.s2;
  const corr = new Float32Array(n), vmin = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const va = saa[i] - ma[i] * ma[i], vb = sbb[i] - mb[i] * mb[i];
    corr[i] = (sab[i] - ma[i] * mb[i]) / Math.sqrt(Math.max(va * vb, 1e-6));
    vmin[i] = Math.min(va, vb);
  }
  return { corr, vmin };
}

/** largest 8-connected component; returns its size and its pixels */
function largest(mask: Uint8Array, w: number, h: number): { size: number; pixels: Int32Array } {
  const lab = new Int32Array(mask.length);
  let best = 0, bestLab = 0, next = 0;
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || lab[i]) continue;
    next++;
    let n = 0;
    stack.push(i);
    lab[i] = next;
    while (stack.length) {
      const k = stack.pop()!;
      n++;
      const x = k % w, y = (k / w) | 0;
      for (let oy = -1; oy <= 1; oy++) for (let ox = -1; ox <= 1; ox++) {
        const nx = x + ox, ny = y + oy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const j = ny * w + nx;
        if (mask[j] && !lab[j]) { lab[j] = next; stack.push(j); }
      }
    }
    if (n > best) { best = n; bestLab = next; }
  }
  const px: number[] = [];
  if (best) for (let i = 0; i < lab.length; i++) if (lab[i] === bestLab) px.push(i);
  return { size: best, pixels: Int32Array.from(px) };
}

type StatsCache = Map<string, { y: ReturnType<typeof stats>; r: ReturnType<typeof stats> }>;

/** Largest patch that matches in picture and grain when the region (x0,y0)-(x1,y1) is shifted by (dx,dy).
 *  The unshifted side's window statistics are kept in `cache`, since neighbouring offsets share that region. */
function matchAt(y: Float32Array, r: Float32Array, w: number, h: number, dx: number, dy: number,
  x0 = 0, y0 = 0, x1 = w, y1 = h, cache?: StatsCache) {
  const X0 = Math.max(x0, -dx), Y0 = Math.max(y0, -dy), X1 = Math.min(x1, w - dx), Y1 = Math.min(y1, h - dy);
  const cw = X1 - X0, ch = Y1 - Y0;
  if (cw < 32 || ch < 32) return { size: 0, pixels: new Int32Array(0), X0, Y0, cw };
  const A = crop(y, w, X0, Y0, cw, ch), Bb = crop(y, w, X0 + dx, Y0 + dy, cw, ch);
  const Ar = crop(r, w, X0, Y0, cw, ch), Br = crop(r, w, X0 + dx, Y0 + dy, cw, ch);
  const key = `${X0},${Y0},${cw},${ch}`;
  let sa = cache?.get(key);
  if (!sa) { sa = { y: stats(A, cw, ch), r: stats(Ar, cw, ch) }; cache?.set(key, sa); }
  const pi = ncc(A, Bb, cw, ch, sa.y), pr = ncc(Ar, Br, cw, ch, sa.r);
  const good = new Uint8Array(cw * ch);
  for (let i = 0; i < good.length; i++) good[i] = pr.corr[i] >= 0.6 && pi.corr[i] >= 0.95 && pi.vmin[i] >= 64 && pr.vmin[i] > 1 ? 1 : 0;
  return { ...largest(good, cw, ch), X0, Y0, cw };
}

export function findCopyMove(y: Float32Array, w: number, h: number): CopyMoveResult {
  const L = Math.max(w, h);
  const minShift = Math.max(64, 0.06 * L);
  const sub = boxAnchored(y, w, h, 4);
  const m = boxAnchored(y, w, h, B);
  const y2 = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) y2[i] = y[i] * y[i];
  const m2 = boxAnchored(y2, w, h, B);
  const g = new Float32Array(y.length);
  for (let yy = 0; yy < h; yy++) for (let x = 0; x < w; x++) {
    const i = yy * w + x;
    g[i] = (x + 1 < w ? Math.abs(y[i + 1] - y[i]) : 0) + (yy + 1 < h ? Math.abs(y[i + w] - y[i]) : 0);
  }
  const hf = boxAnchored(g, w, h, B);

  // 1. block shapes
  const xs: number[] = [], ys: number[] = [];
  for (let by = 0; by + B <= h; by += S) for (let bx = 0; bx + B <= w; bx += S) {
    const i = by * w + bx;
    const sd = Math.sqrt(Math.max(m2[i] - m[i] * m[i], 0));
    if (sd >= 6 && hf[i] / 2 >= 2.0) { xs.push(bx); ys.push(by); }
  }
  const n = xs.length;
  const F = new Float32Array(n * 16);
  const Q = new Int16Array(n * 16);
  for (let k = 0; k < n; k++) {
    const i = ys[k] * w + xs[k];
    const sd = Math.sqrt(Math.max(m2[i] - m[i] * m[i], 0)) + 1e-3;
    for (let j = 0; j < 4; j++) for (let q = 0; q < 4; q++) {
      const v = (sub[(ys[k] + 4 * j) * w + xs[k] + 4 * q] - m[i]) / sd;
      F[k * 16 + j * 4 + q] = v;
      Q[k * 16 + j * 4 + q] = Math.round(v * 2);
    }
  }
  const order = Array.from({ length: n }, (_, k) => k).sort((a, b) => {
    for (let z = 0; z < 16; z++) { const d = Q[a * 16 + z] - Q[b * 16 + z]; if (d) return d; }
    return 0;
  });
  const buckets = new Map<string, { ax: number[]; ay: number[]; dx: number[]; dy: number[] }>();
  for (let p = 0; p < n; p++) for (let k = 1; k <= K && p + k < n; k++) {
    const a = order[p], b = order[p + k];
    let d = 0;
    for (let z = 0; z < 16; z++) d += Math.abs(F[a * 16 + z] - F[b * 16 + z]);
    if (d / 16 >= 0.12) continue;
    let ax = xs[a], ay = ys[a], bx = xs[b], by = ys[b];
    if (bx < ax || (bx === ax && by < ay)) { [ax, bx] = [bx, ax]; [ay, by] = [by, ay]; }
    const dx = bx - ax, dy = by - ay;
    if (Math.hypot(dx, dy) < minShift) continue;
    const key = `${Math.floor(dx / 4)},${Math.floor(dy / 4)}`;
    let e = buckets.get(key);
    if (!e) { e = { ax: [], ay: [], dx: [], dy: [] }; buckets.set(key, e); }
    e.ax.push(ax); e.ay.push(ay); e.dx.push(dx); e.dy.push(dy);
  }
  const ranked = [...buckets.values()].sort((a, b) => b.dx.length - a.dx.length);
  const second = ranked[1]?.dx.length ?? 0;

  // 2. proof by picture and grain correlation
  const blur3 = boxCentred(y, w, h, 3);
  const r = new Float32Array(y.length);
  for (let i = 0; i < y.length; i++) r[i] = y[i] - blur3[i];
  const median = (a: number[]) => { const s = [...a].sort((p, q) => p - q); return s[Math.floor(s.length / 2)]; };
  let best = { size: 0, dx: 0, dy: 0, votes: 0, pixels: new Int32Array(0), X0: 0, Y0: 0, cw: 1 };
  for (const e of ranked.slice(0, 4)) {
    if (e.dx.length < 12) break;
    const dx0 = median(e.dx), dy0 = median(e.dy);
    const x0 = Math.max(0, Math.min(...e.ax) - 32), y0 = Math.max(0, Math.min(...e.ay) - 32);
    const x1 = Math.min(w, Math.max(...e.ax) + B + 32), y1 = Math.min(h, Math.max(...e.ay) + B + 32);
    const cache: StatsCache = new Map();
    for (let ox = -1; ox <= 1; ox++) for (let oy = -1; oy <= 1; oy++) {
      const res = matchAt(y, r, w, h, dx0 + ox, dy0 + oy, x0, y0, x1, y1, cache);
      if (res.size > best.size) best = { size: res.size, dx: dx0 + ox, dy: dy0 + oy, votes: e.dx.length, pixels: res.pixels, X0: res.X0, Y0: res.Y0, cw: res.cw };
    }
  }
  if (!best.size) {
    return { shift: null, area: 0, perTenThousand: 0, repeatArea: 0, votes: ranked[0]?.dx.length ?? 0, secondVotes: second, blocks: n, matchMask: null, verdict: 'none' };
  }

  // 3. repeating-pattern test at twice and half the offset
  const { dx, dy } = best;
  const hx = Math.floor(dx / 2), hy = Math.floor(dy / 2);
  const per = (best.size / (w * h)) * 1e4;
  // The repeat test can only matter for a patch big enough to be a clone, and it is settled as soon
  // as one offset repeats (a skipped test leaves repeatArea at 0, which the verdict does not use then).
  let repeat = 0;
  if (per >= 20 && best.size >= 2000) {
    for (const ex of [2 * dx, hx, dx - hx]) for (const ey of [2 * dy, hy, dy - hy]) {
      if ((ex === dx && ey === dy) || Math.abs(ex) + Math.abs(ey) <= 8 || repeat >= 0.1 * best.size) continue;
      repeat = Math.max(repeat, matchAt(y, r, w, h, ex, ey).size);
    }
  }
  const isMatch = per >= 20 && best.size >= 2000 && repeat < 0.1 * best.size;
  const verdict = !isMatch ? 'none' : best.votes >= 1.7 * Math.max(1, second) ? 'clone' : 'possible';
  const mask = new Uint8Array(w * h);
  for (const p of best.pixels) {
    const px = best.X0 + (p % best.cw), py = best.Y0 + ((p / best.cw) | 0);
    mask[py * w + px] = 1;
    const qx = px + dx, qy = py + dy;
    if (qx >= 0 && qy >= 0 && qx < w && qy < h) mask[qy * w + qx] = 2;
  }
  return { shift: { dx, dy }, area: best.size, perTenThousand: per, repeatArea: repeat, votes: best.votes, secondVotes: second, blocks: n, matchMask: mask, verdict };
}
