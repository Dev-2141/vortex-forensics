/**
 * Double JPEG blocking grid: two classic tests for a patch that came from another JPEG.
 *
 * BAG (block artifact grid, after Li, Yuan & Yu 2009): every JPEG save leaves faint edges along an
 * 8 × 8 grid. A patch cut from another JPEG and pasted at an offset that is not a multiple of 8 keeps
 * its own grid, shifted against the grid of the last save. For each 64 × 64 window this measures which
 * of the 8 column and row phases carries the block edges, and marks windows whose grid is shifted.
 *
 * ADQ (aligned double quantisation, after Lin, He, Tang & Tang 2009): when the whole picture was saved
 * twice on the same grid, the DCT coefficients of the second save show a periodic histogram left by
 * the first save. A pasted patch, or a region painted after the first save, lacks that pattern. For
 * each 8 × 8 block this gives the likelihood that the block was compressed only once.
 *
 * Both read the luminance of the decoded picture at full resolution. Pure functions on a luminance
 * array, so they run in a worker (dq.worker.ts) and in Node for measurement.
 */

export interface GridOut {
  w: number;
  h: number;
  /** column (x) and row (y) phase of the main grid, 0..7: block edges fall between phase and phase + 1 */
  phase: [number, number];
  /** how clearly the main grid stands out over the other phases (1 = no grid) */
  gridStrength: number;
  /** windows (64 × 64, step 32) that had enough block edges to judge */
  windows: number;
  /** share of judged windows whose grid is shifted against the main grid */
  shiftedShare: number;
  /** largest connected patch of shifted windows, as a share of the frame */
  shiftedCluster: number;
  /** misalignment score per window, 0..1, row-major (gw × gh) */
  bagMap: Float32Array;
  gw: number;
  gh: number;
  /** aligned double quantisation, when the file is a JPEG whose luminance table is known */
  adq?: {
    /** DCT frequencies (of the first 15 AC) that show the periodic pattern of an earlier save */
    periodic: number;
    /** estimated step ratio of the earlier save for those frequencies */
    periods: number[];
    /** share of textured blocks that look compressed once only */
    singleShare: number;
    /** largest connected patch of such blocks, as a share of the frame */
    singleCluster: number;
    /** per-block probability of single compression, 0..1 (bw × bh), smoothed */
    map: Float32Array;
    bw: number;
    bh: number;
  };
  ms: number;
}

const BAG_T = 0.3;
const STEP = 32;

/** natural-order index of the first 15 AC coefficients, in zig-zag order */
const AC_POS = [1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5];

/**
 * @param y luminance, row-major
 * @param lumaQ the file's luminance quantisation table in natural order (64 values), for ADQ
 */
export function analyseGrid(y: Float32Array, w: number, h: number, lumaQ?: number[]): GridOut {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  // excess edge energy at each column boundary (x | x+1) and row boundary (y | y+1):
  // the step across the boundary, minus the mean step on either side, so smooth gradients and
  // ordinary edges (which spread over several pixels) cancel out
  const cw = Math.ceil(w / STEP), ch = Math.ceil(h / STEP);
  const cellH = new Float64Array(cw * ch * 8);
  const cellV = new Float64Array(cw * ch * 8);
  for (let yy = 0; yy < h; yy++) {
    const row = yy * w;
    const cy = (yy / STEP) | 0;
    for (let x = 1; x < w - 2; x++) {
      const a = Math.abs(y[row + x + 1] - y[row + x]);
      const b = 0.5 * (Math.abs(y[row + x + 2] - y[row + x + 1]) + Math.abs(y[row + x] - y[row + x - 1]));
      const g = a - b;
      if (g > 0 && a < 40) cellH[((cy * cw) + ((x / STEP) | 0)) * 8 + (x & 7)] += g;
    }
  }
  for (let yy = 1; yy < h - 2; yy++) {
    const cy = (yy / STEP) | 0;
    const p = yy & 7;
    for (let x = 0; x < w; x++) {
      const i = yy * w + x;
      const a = Math.abs(y[i + w] - y[i]);
      const b = 0.5 * (Math.abs(y[i + 2 * w] - y[i + w]) + Math.abs(y[i] - y[i - w]));
      const g = a - b;
      if (g > 0 && a < 40) cellV[((cy * cw) + ((x / STEP) | 0)) * 8 + p] += g;
    }
  }
  const tot = (cells: Float64Array) => {
    const s = new Float64Array(8);
    for (let i = 0; i < cells.length; i++) s[i & 7] += cells[i];
    return s;
  };
  const argmax = (v: ArrayLike<number>) => { let k = 0; for (let i = 1; i < 8; i++) if (v[i] > v[k]) k = i; return k; };
  const median8 = (v: ArrayLike<number>) => Array.from(v).sort((a, b) => a - b)[3.5 | 0] * 0.5 + Array.from(v).sort((a, b) => a - b)[4] * 0.5;
  const TH = tot(cellH), TV = tot(cellV);
  const ph = argmax(TH), pv = argmax(TV);
  const gridStrength = Math.min(TH[ph] / (median8(TH) + 1e-9), TV[pv] / (median8(TV) + 1e-9));

  // windows of 2 × 2 cells
  const gw = Math.max(1, cw - 1), gh = Math.max(1, ch - 1);
  const bagMap = new Float32Array(gw * gh);
  const flagged = new Uint8Array(gw * gh);
  let judged = 0, shifted = 0;
  const hv = new Float64Array(8), vv = new Float64Array(8);
  for (let wy = 0; wy < gh; wy++) {
    for (let wx = 0; wx < gw; wx++) {
      hv.fill(0); vv.fill(0);
      for (let dy = 0; dy < 2; dy++) for (let dx = 0; dx < 2; dx++) {
        const cx = Math.min(cw - 1, wx + dx), cy = Math.min(ch - 1, wy + dy);
        const o = (cy * cw + cx) * 8;
        for (let p = 0; p < 8; p++) { hv[p] += cellH[o + p]; vv[p] += cellV[o + p]; }
      }
      const score = (v: Float64Array, main: number) => {
        const med = median8(v) + 1e-9;
        const k = argmax(v);
        const local = v[k] / med; // how strong this window's own grid is
        if (local < 1.5) return { judged: v[main] / med > 1.25, s: 0, k: main };
        if (k === main) return { judged: true, s: 0, k };
        // a grid at another phase, clearly stronger than any trace at the main phase
        const s = Math.min(1, Math.max(0, (v[k] - Math.max(v[main], med)) / (v[k] + 1e-9)) * 1.6);
        return { judged: true, s, k };
      };
      const a = score(hv, ph), b = score(vv, pv);
      if (!a.judged && !b.judged) continue;
      judged++;
      const s = Math.max(a.s, b.s) * (a.s > 0 && b.s > 0 ? 1 : 0.75);
      bagMap[wy * gw + wx] = s;
      // the shift of this window's grid (column phase, row phase): a pasted patch has one shift throughout
      if (s >= BAG_T) { flagged[wy * gw + wx] = 1 + ((a.s > 0 ? a.k : ph) * 8 + (b.s > 0 ? b.k : pv)); shifted++; }
    }
  }
  // neighbouring windows count as one patch only when their grids are shifted the same way
  const shiftedCluster = largestComponent(flagged, gw, gh, true) * (STEP * STEP) / (w * h);

  let adq: GridOut['adq'];
  if (lumaQ && lumaQ.length === 64) adq = alignedDq(y, w, h, (ph + 1) & 7, (pv + 1) & 7, lumaQ);

  const t1 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  return { w, h, phase: [ph, pv], gridStrength, windows: judged, shiftedShare: judged ? shifted / judged : 0, shiftedCluster, bagMap, gw, gh, adq, ms: Math.round(t1 - t0) };
}

function largestComponent(m: Uint8Array, gw: number, gh: number, sameLabel = false): number {
  const seen = new Uint8Array(m.length);
  let best = 0;
  const stack: number[] = [];
  for (let i = 0; i < m.length; i++) {
    if (!m[i] || seen[i]) continue;
    let n = 0;
    stack.push(i); seen[i] = 1;
    while (stack.length) {
      const j = stack.pop()!;
      n++;
      const x = j % gw, yy = (j / gw) | 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nx = x + dx, ny = yy + dy;
        if (nx < 0 || ny < 0 || nx >= gw || ny >= gh) continue;
        const k = ny * gw + nx;
        if (m[k] && !seen[k] && (!sameLabel || m[k] === m[j])) { seen[k] = 1; stack.push(k); }
      }
    }
    if (n > best) best = n;
  }
  return best;
}

/* ---------------- aligned double quantisation ---------------- */

const C8 = (() => {
  const c = new Float64Array(64);
  for (let u = 0; u < 8; u++) for (let x = 0; x < 8; x++) c[u * 8 + x] = (u === 0 ? Math.SQRT1_2 : 1) * 0.5 * Math.cos(((2 * x + 1) * u * Math.PI) / 16);
  return c;
})();

function alignedDq(y: Float32Array, w: number, h: number, ox: number, oy: number, q: number[]): GridOut['adq'] {
  const bw = Math.floor((w - ox) / 8), bh = Math.floor((h - oy) / 8);
  const nb = bw * bh;
  const K = 64; // histogram range of quantised values: -K..K
  const NF = AC_POS.length;
  const coef = new Int16Array(nb * NF);
  const textured = new Uint8Array(nb);
  const hist = Array.from({ length: NF }, () => new Float64Array(2 * K + 1));
  const blk = new Float64Array(64), tmp = new Float64Array(64);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      const x0 = ox + bx * 8, y0 = oy + by * 8;
      let mn = 255, mx = 0;
      for (let r = 0; r < 8; r++) for (let c = 0; c < 8; c++) {
        const v = y[(y0 + r) * w + x0 + c];
        blk[r * 8 + c] = v - 128;
        if (v < mn) mn = v; if (v > mx) mx = v;
      }
      const b = by * bw + bx;
      // clipped blocks (pure black or white) carry no quantisation history
      textured[b] = mn > 2 && mx < 253 && mx - mn > 6 ? 1 : 0;
      // separable DCT: rows, then the columns needed
      for (let r = 0; r < 8; r++) for (let u = 0; u < 8; u++) {
        let s = 0;
        for (let x = 0; x < 8; x++) s += C8[u * 8 + x] * blk[r * 8 + x];
        tmp[r * 8 + u] = s;
      }
      for (let f = 0; f < NF; f++) {
        const pos = AC_POS[f];
        const v = (pos / 8) | 0, u = pos & 7;
        let s = 0;
        for (let r = 0; r < 8; r++) s += C8[v * 8 + r] * tmp[r * 8 + u];
        const k = Math.round(s / q[pos]);
        coef[b * NF + f] = k;
        if (textured[b] && k !== 0 && Math.abs(k) <= K) hist[f][k + K]++;
      }
    }
  }
  // the period left by an earlier save: for each frequency, the period p (2..8) whose phase-folded
  // histogram is most uneven, compared with the evenness expected by chance
  const periods: number[] = [];
  const useF: { f: number; p: number; fold: Float64Array }[] = [];
  for (let f = 0; f < NF; f++) {
    const hh = hist[f];
    let total = 0;
    for (let k = -K; k <= K; k++) if (k !== 0) total += hh[k + K];
    if (total < 400) continue;
    let best = { p: 0, score: 0, fold: new Float64Array(0) };
    for (let p = 2; p <= 8; p++) {
      // only the range where the histogram has mass
      const fold = new Float64Array(p);
      let n = 0;
      for (let k = 1; k <= K; k++) {
        const c = hh[k + K] + hh[-k + K];
        fold[k % p] += c; n += c;
      }
      if (n < 400) continue;
      const mean = n / p;
      let chi = 0;
      for (let i = 0; i < p; i++) chi += ((fold[i] - mean) ** 2) / mean;
      // chi-square per degree of freedom, normalised by count so big pictures are not favoured
      const score = chi / (p - 1) / Math.sqrt(n);
      if (score > best.score) best = { p, score, fold };
    }
    // an earlier, coarser save leaves near-empty bins between full ones; a single save leaves a smooth,
    // falling histogram with no such dips, however uneven its folded counts look
    let dips = 0;
    for (let k = 2; k < K; k++) {
      const c = hh[k + K] + hh[-k + K];
      const nb = 0.5 * (hh[k - 1 + K] + hh[-(k - 1) + K] + hh[k + 1 + K] + hh[-(k + 1) + K]);
      if (nb >= 40 && c < 0.3 * nb) dips++;
    }
    if (best.p && best.score > 3 && dips >= 2) {
      const mn = Math.min(...best.fold), mxv = Math.max(...best.fold);
      if (mn < 0.35 * mxv) { periods.push(best.p); useF.push({ f, p: best.p, fold: best.fold }); }
    }
  }
  const map = new Float32Array(nb);
  if (useF.length < 2) return { periodic: useF.length, periods, singleShare: 0, singleCluster: 0, map, bw, bh };
  // per block: log-likelihood ratio of single compression (uniform over the period) against double
  // compression (the phase-folded histogram)
  const llr = new Float32Array(nb);
  for (let b = 0; b < nb; b++) {
    if (!textured[b]) continue;
    let s = 0, n = 0;
    for (const u of useF) {
      const k = Math.abs(coef[b * NF + u.f]);
      if (k === 0 || k > K) continue;
      let tot = 0;
      for (let i = 0; i < u.p; i++) tot += u.fold[i];
      const pd = (u.fold[k % u.p] + 1) / (tot + u.p); // double: probability of this phase
      const ps = 1 / u.p;                              // single: every phase alike
      s += Math.log(ps / pd); n++;
    }
    llr[b] = n ? s : 0;
  }
  // smooth over 5 × 5 blocks (a 40 px patch) so single noisy blocks do not count
  const flagged = new Uint8Array(nb);
  let single = 0, tex = 0;
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0, n = 0;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) {
      const xx = bx + dx, yy = by + dy;
      if (xx < 0 || yy < 0 || xx >= bw || yy >= bh) continue;
      const k = yy * bw + xx;
      if (textured[k]) { s += llr[k]; n++; }
    }
    const b = by * bw + bx;
    const m = n >= 8 ? s / n : 0;
    map[b] = 1 / (1 + Math.exp(-3 * m));
    if (textured[b]) { tex++; if (m > 0.35) { flagged[b] = 1; single++; } }
  }
  const singleCluster = largestComponent(flagged, bw, bh) * 64 / (w * h);
  return { periodic: useF.length, periods, singleShare: tex ? single / tex : 0, singleCluster, map, bw, bh };
}

/** the file's luminance table in natural order, from the zig-zag order it is stored in */
export function naturalOrder(zz: number[]): number[] {
  const ZZ = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];
  const out = new Array(64).fill(1);
  for (let i = 0; i < 64; i++) out[ZZ[i]] = zz[i];
  return out;
}
