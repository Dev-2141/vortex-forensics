/**
 * Camera sensor fingerprint (PRNU), after Lukas, Fridrich & Goljan 2006, Chen et al. 2008 and
 * Goljan, Fridrich & Filler 2009.
 *
 *  1. Noise residual W on luma from a wavelet denoiser (Daubechies-4, 4 levels, local Wiener).
 *     Row and column means are removed to cancel JPEG and readout patterns shared by all cameras.
 *  2. Fingerprint from the reference photos: K = Σ Wᵢ·Iᵢ / Σ Iᵢ² (maximum-likelihood estimate),
 *     then zero-meaned the same way. Saturated pixels are left out.
 *  3. Test: normalised cross-correlation of the evidence residual with I·K over a centre crop,
 *     computed with a 2-D FFT, and the peak-to-correlation energy (PCE) at zero shift.
 *     PCE above 60 is the usual match threshold in the literature (not measured by Vortex).
 *
 * Everything runs on the stored pixel grid (no EXIF rotation), so the evidence and the
 * references must have the same stored width and height.
 */
import type { Pixels } from './tracenet';

export const PCE_THRESHOLD = 60;
/**
 * Below this a photo shows no trace of the fingerprint. Set from Vortex's own small test
 * (docs/evaluation.md): four other cameras gave PCE −2.6 to −0.1 against a DJI Phantom 4
 * fingerprint, and the same drone gave 53 to 89 with only two reference photos.
 */
export const PCE_LOW = 10;

export interface PrnuResult {
  pce: number;
  /** largest PCE anywhere on the correlation surface, and where it is */
  maxPce: number;
  peakShift: [number, number];
  match: boolean;
  references: number;
  refNames: string[];
  crop: { x: number; y: number; size: number };
  width: number;
  height: number;
  /** correlation of the evidence residual with the fingerprint in 64 × 64 blocks, row by row */
  blocks: { grid: number; rho: number[] };
  /** each reference tested against a fingerprint built from the others */
  loo: { name: string; pce: number }[];
  ms: number;
}

/* ---------------- residual ---------------- */

function luma(px: Pixels, x0: number, y0: number, S: number): Float64Array {
  const out = new Float64Array(S * S);
  const { rgba, width } = px;
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const i = ((y + y0) * width + (x + x0)) * 4;
    out[y * S + x] = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
  }
  return out;
}

/* Daubechies-4 (8 taps), orthonormal; periodised so the transform is exactly invertible. */
const DB4 = [0.2303778133088965, 0.7148465705529157, 0.6308807679298589, -0.027983769416859854,
  -0.18703481171909309, 0.030841381835560764, 0.0328830116668852, -0.010597401785069032];
const DB4_HI = DB4.map((_, j) => (j % 2 ? -1 : 1) * DB4[DB4.length - 1 - j]);

function dwt1(x: Float64Array, a: Float64Array, d: Float64Array) {
  const N = x.length, h = N >> 1, L = DB4.length;
  for (let k = 0; k < h; k++) {
    let sa = 0, sd = 0;
    for (let j = 0; j < L; j++) { const v = x[(2 * k + j) % N]; sa += DB4[j] * v; sd += DB4_HI[j] * v; }
    a[k] = sa; d[k] = sd;
  }
}
function idwt1(a: Float64Array, d: Float64Array, x: Float64Array) {
  const h = a.length, N = h * 2, L = DB4.length;
  x.fill(0);
  for (let k = 0; k < h; k++) for (let j = 0; j < L; j++) x[(2 * k + j) % N] += DB4[j] * a[k] + DB4_HI[j] * d[k];
}
/** One 2-D level on the top-left n × n block of a S-wide array, in place (LL | HL / LH | HH). */
function dwt2(A: Float64Array, S: number, n: number, inverse: boolean) {
  const h = n >> 1, x = new Float64Array(n), a = new Float64Array(h), d = new Float64Array(h);
  const rows = () => {
    for (let y = 0; y < n; y++) {
      const o = y * S;
      if (!inverse) { x.set(A.subarray(o, o + n)); dwt1(x, a, d); A.set(a, o); A.set(d, o + h); }
      else { a.set(A.subarray(o, o + h)); d.set(A.subarray(o + h, o + n)); idwt1(a, d, x); A.set(x, o); }
    }
  };
  const cols = () => {
    for (let c = 0; c < n; c++) {
      if (!inverse) { for (let y = 0; y < n; y++) x[y] = A[y * S + c]; dwt1(x, a, d); for (let y = 0; y < h; y++) { A[y * S + c] = a[y]; A[(y + h) * S + c] = d[y]; } }
      else { for (let y = 0; y < h; y++) { a[y] = A[y * S + c]; d[y] = A[(y + h) * S + c]; } idwt1(a, d, x); for (let y = 0; y < n; y++) A[y * S + c] = x[y]; }
    }
  };
  if (!inverse) { rows(); cols(); } else { cols(); rows(); }
}

/** Box mean over a w × w window of a sub-block (mirror edges, as scipy's 'reflect'). */
function boxMean(B: Float64Array, W: number, H: number, w: number): Float64Array {
  const r = w >> 1, tmp = new Float64Array(W * H), out = new Float64Array(W * H);
  const ref = (i: number, n: number) => (i < 0 ? -i - 1 : i >= n ? 2 * n - i - 1 : i);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0; for (let k = -r; k <= r; k++) s += B[y * W + ref(x + k, W)]; tmp[y * W + x] = s / w;
  }
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    let s = 0; for (let k = -r; k <= r; k++) s += tmp[ref(y + k, H) * W + x]; out[y * W + x] = s / w;
  }
  return out;
}

const SIGMA = 5;
const LEVELS = 4;

/**
 * Noise residual W, after Lukáš, Fridrich & Goljan 2006 and Mihçak et al. 1999: a 4-level
 * Daubechies-4 wavelet transform, and in every detail band the part a local Wiener filter
 * (variance from 3, 5, 7 and 9 pixel windows, the smallest kept) would remove. The coarse
 * band is dropped. Rebuilding from those parts gives the noise itself.
 */
function residual(I: Float64Array, S: number): Float64Array {
  const A = Float64Array.from(I);
  for (let l = 0, n = S; l < LEVELS; l++, n >>= 1) dwt2(A, S, n, false);
  const s2 = SIGMA * SIGMA;
  for (let l = 0, n = S; l < LEVELS; l++, n >>= 1) {
    const h = n >> 1;
    for (const [ox, oy] of [[h, 0], [0, h], [h, h]]) {
      const B = new Float64Array(h * h), B2 = new Float64Array(h * h);
      for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) { const v = A[(y + oy) * S + x + ox]; B[y * h + x] = v; B2[y * h + x] = v * v; }
      let best: Float64Array | null = null;
      for (const w of [3, 5, 7, 9]) {
        const m = boxMean(B2, h, h, w);
        if (!best) best = m; else for (let p = 0; p < m.length; p++) if (m[p] < best[p]) best[p] = m[p];
      }
      for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
        const v = Math.max(best![y * h + x] - s2, 0);
        A[(y + oy) * S + x + ox] = B[y * h + x] * s2 / (v + s2);
      }
    }
  }
  const c = S >> LEVELS;
  for (let y = 0; y < c; y++) for (let x = 0; x < c; x++) A[y * S + x] = 0;
  for (let l = LEVELS - 1; l >= 0; l--) dwt2(A, S, S >> l, true);
  zeroMean(A, S);
  return A;
}

function zeroMean(A: Float64Array, S: number) {
  for (let y = 0; y < S; y++) {
    let s = 0; for (let x = 0; x < S; x++) s += A[y * S + x];
    s /= S; for (let x = 0; x < S; x++) A[y * S + x] -= s;
  }
  for (let x = 0; x < S; x++) {
    let s = 0; for (let y = 0; y < S; y++) s += A[y * S + x];
    s /= S; for (let y = 0; y < S; y++) A[y * S + x] -= s;
  }
}

/* ---------------- FFT ---------------- */

function fft1(re: Float64Array, im: Float64Array, inverse: boolean) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (2 * Math.PI) / len * (inverse ? 1 : -1);
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti;
        re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
  if (inverse) for (let i = 0; i < n; i++) { re[i] /= n; im[i] /= n; }
}

function fft2(re: Float64Array, im: Float64Array, S: number, inverse = false) {
  const r = new Float64Array(S), i = new Float64Array(S);
  for (let y = 0; y < S; y++) {
    r.set(re.subarray(y * S, y * S + S)); i.set(im.subarray(y * S, y * S + S));
    fft1(r, i, inverse);
    re.set(r, y * S); im.set(i, y * S);
  }
  for (let x = 0; x < S; x++) {
    for (let y = 0; y < S; y++) { r[y] = re[y * S + x]; i[y] = im[y * S + x]; }
    fft1(r, i, inverse);
    for (let y = 0; y < S; y++) { re[y * S + x] = r[y]; im[y * S + x] = i[y]; }
  }
}

/** Circular cross-correlation of A and B (same size), normalised; returns the surface. */
function xcorr(A: Float64Array, B: Float64Array, S: number): Float64Array {
  const ar = Float64Array.from(A), ai = new Float64Array(S * S);
  const br = Float64Array.from(B), bi = new Float64Array(S * S);
  fft2(ar, ai, S); fft2(br, bi, S);
  for (let p = 0; p < S * S; p++) {
    const r = ar[p] * br[p] + ai[p] * bi[p];
    const i = ai[p] * br[p] - ar[p] * bi[p];
    ar[p] = r; ai[p] = i;
  }
  fft2(ar, ai, S, true);
  let na = 0, nb = 0;
  for (let p = 0; p < S * S; p++) { na += A[p] * A[p]; nb += B[p] * B[p]; }
  const k = 1 / Math.sqrt(na * nb || 1);
  for (let p = 0; p < S * S; p++) ar[p] *= k;
  return ar;
}

function pceAt(C: Float64Array, S: number, py: number, px: number, excl = 5): number {
  let e = 0, n = 0;
  for (let y = 0; y < S; y++) {
    const dy = Math.min(Math.abs(y - py), S - Math.abs(y - py));
    for (let x = 0; x < S; x++) {
      const dx = Math.min(Math.abs(x - px), S - Math.abs(x - px));
      if (dy <= excl && dx <= excl) continue;
      e += C[y * S + x] ** 2; n++;
    }
  }
  const peak = C[py * S + px];
  return (Math.sign(peak) * peak * peak) / (e / n || 1e-30);
}

/* ---------------- fingerprint and test ---------------- */

export function cropFor(w: number, h: number): { x: number; y: number; size: number } | null {
  let size = 2048;
  while (size > Math.min(w, h)) size >>= 1;
  if (size < 256) return null;
  return { x: ((w - size) >> 1), y: ((h - size) >> 1), size };
}

interface Prepared { I: Float64Array; W: Float64Array }

function prepare(px: Pixels, c: { x: number; y: number; size: number }): Prepared {
  const I = luma(px, c.x, c.y, c.size);
  return { I, W: residual(I, c.size) };
}

function fingerprint(refs: Prepared[], S: number): Float64Array {
  const num = new Float64Array(S * S), den = new Float64Array(S * S);
  for (const r of refs) for (let p = 0; p < S * S; p++) {
    const i = r.I[p];
    if (i >= 250) continue; // saturated pixels carry no PRNU
    num[p] += r.W[p] * i; den[p] += i * i;
  }
  const K = new Float64Array(S * S);
  for (let p = 0; p < S * S; p++) K[p] = den[p] > 0 ? num[p] / den[p] : 0;
  zeroMean(K, S);
  return K;
}

function test(e: Prepared, K: Float64Array, S: number) {
  const X = new Float64Array(S * S);
  for (let p = 0; p < S * S; p++) X[p] = e.I[p] * K[p];
  const C = xcorr(e.W, X, S);
  let best = 0, by = 0, bx = 0;
  for (let p = 0; p < S * S; p++) if (C[p] > best) { best = C[p]; by = (p / S) | 0; bx = p % S; }
  return { pce: pceAt(C, S, 0, 0), maxPce: pceAt(C, S, by, bx), shift: [by > S / 2 ? by - S : by, bx > S / 2 ? bx - S : bx] as [number, number], X };
}

function blockRho(W: Float64Array, X: Float64Array, S: number, B = 64) {
  const g = S / B, rho: number[] = [];
  for (let by = 0; by < g; by++) for (let bx = 0; bx < g; bx++) {
    let sa = 0, sb = 0, saa = 0, sbb = 0, sab = 0, n = 0;
    for (let y = by * B; y < by * B + B; y++) for (let x = bx * B; x < bx * B + B; x++) {
      const a = W[y * S + x], b = X[y * S + x];
      sa += a; sb += b; saa += a * a; sbb += b * b; sab += a * b; n++;
    }
    const cov = sab / n - (sa / n) * (sb / n);
    const va = saa / n - (sa / n) ** 2, vb = sbb / n - (sb / n) ** 2;
    rho.push(va > 0 && vb > 0 ? cov / Math.sqrt(va * vb) : 0);
  }
  return { grid: g, rho };
}

export async function runPrnu(evidence: Pixels, refs: { name: string; px: Pixels }[], onStep?: (s: string) => void): Promise<PrnuResult> {
  const t0 = performance.now();
  const c = cropFor(evidence.width, evidence.height);
  if (!c) throw new Error('The photo is too small for a sensor fingerprint (needs at least 256 × 256 pixels).');
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const prepared: { name: string; p: Prepared }[] = [];
  for (const [i, r] of refs.entries()) {
    onStep?.(`Reading the noise of reference ${i + 1} of ${refs.length}`);
    await tick();
    prepared.push({ name: r.name, p: prepare(r.px, c) });
  }
  onStep?.('Building the camera fingerprint');
  await tick();
  const S = c.size;
  const K = fingerprint(prepared.map((x) => x.p), S);
  onStep?.('Testing the evidence photo');
  await tick();
  const e = prepare(evidence, c);
  const t = test(e, K, S);
  const loo: { name: string; pce: number }[] = [];
  if (prepared.length >= 3) {
    for (const [i, r] of prepared.entries()) {
      onStep?.(`Checking reference ${i + 1} against the others`);
      await tick();
      const Ki = fingerprint(prepared.filter((_, j) => j !== i).map((x) => x.p), S);
      loo.push({ name: r.name, pce: test(r.p, Ki, S).pce });
    }
  }
  return {
    pce: t.pce, maxPce: t.maxPce, peakShift: t.shift, match: t.pce > PCE_THRESHOLD,
    references: refs.length, refNames: refs.map((r) => r.name), crop: c, width: evidence.width, height: evidence.height,
    blocks: blockRho(e.W, t.X, S), loo, ms: performance.now() - t0,
  };
}
