/**
 * Pixel-level analysis that runs in the browser. Each function returns numbers
 * plus a picture (a data URL) so the analyst can see what the number is based on.
 *
 * Methods and where they come from:
 *  - Error level analysis: Krawetz, "A Picture's Worth" (2007); FotoForensics.
 *  - JPEG ghosts: Farid, "Exposing digital forgeries from JPEG ghosts", IEEE TIFS 2009.
 *  - Noise residual: high-pass residual per block, in the spirit of Mahdian & Saic
 *    2009 (noise inconsistencies) and the noise view in Forensically / Amped.
 *  - Frequency spectrum: Durall et al. 2020 and Corvi et al. 2023 show that many
 *    generators leave periodic peaks from up-sampling.
 *  - Copy-move: block matching after Fridrich, Soukal & Lukas 2003, proved by grain correlation (copymove.ts).
 *  - Histogram combing: Stamm & Liu 2010 (contrast enhancement leaves gaps and peaks).
 */
import { findCopyMove, type CopyMoveResult } from './copymove';
import { analyseGrid, type GridOut } from './dq';
import { readWatermark, type WatermarkOut } from './watermark';
import { findAndCompare, SOFT_FACE, type FacesOut } from './faces';

export interface Gray { w: number; h: number; y: Float32Array; rgba: Uint8ClampedArray; scale: number }

export function grab(bitmap: ImageBitmap, maxSide: number, crop?: { x: number; y: number; w: number; h: number }): Gray {
  const sw = crop?.w ?? bitmap.width;
  const sh = crop?.h ?? bitmap.height;
  const scale = Math.min(1, maxSide / Math.max(sw, sh));
  const w = Math.max(1, Math.round(sw * scale));
  const h = Math.max(1, Math.round(sh * scale));
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, crop?.x ?? 0, crop?.y ?? 0, sw, sh, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const y = new Float32Array(w * h);
  for (let i = 0, j = 0; i < y.length; i++, j += 4) y[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
  return { w, h, y, rgba, scale };
}

function toCanvas(w: number, h: number, paint: (d: Uint8ClampedArray) => void): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const img = ctx.createImageData(w, h);
  paint(img.data);
  ctx.putImageData(img, 0, 0);
  return c;
}

function shrinkUrl(c: HTMLCanvasElement, maxSide = 720, q = 0.82): string {
  const s = Math.min(1, maxSide / Math.max(c.width, c.height));
  if (s === 1) return c.toDataURL('image/jpeg', q);
  const d = document.createElement('canvas');
  d.width = Math.round(c.width * s);
  d.height = Math.round(c.height * s);
  d.getContext('2d', { willReadFrequently: true })!.drawImage(c, 0, 0, d.width, d.height);
  return d.toDataURL('image/jpeg', q);
}

/** crimson ramp used by every map: black → #952134 → #ffd5dc */
function ramp(t: number, d: Uint8ClampedArray, i: number) {
  t = Math.max(0, Math.min(1, t));
  d[i] = Math.min(255, t * 2 * 149 + Math.max(0, t - 0.5) * 2 * 106);
  d[i + 1] = Math.min(255, t * 2 * 33 + Math.max(0, t - 0.5) * 2 * 180);
  d[i + 2] = Math.min(255, t * 2 * 52 + Math.max(0, t - 0.5) * 2 * 170);
  d[i + 3] = 255;
}

/** Re-save a canvas as JPEG and decode it again. toBlob + createImageBitmap is
 *  about ten times faster than a data URL through an <img>. */
async function reencode(c: HTMLCanvasElement, q: number): Promise<ImageBitmap> {
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, 'image/jpeg', q));
  if (!blob) throw new Error('This browser could not encode a JPEG');
  return createImageBitmap(blob);
}

const median = (a: ArrayLike<number>) => { const s = Array.from(a).sort((x, y) => x - y); return s.length ? s[s.length >> 1] : 0; };

/** Largest 4-connected group of marked blocks, as a share of all blocks. */
function largestCluster(mask: Uint8Array, bw: number, bh: number): number {
  const seen = new Uint8Array(mask.length);
  let best = 0;
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let n = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const k = stack.pop()!;
      n++;
      const x = k % bw, y = (k / bw) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= bw || ny >= bh) continue;
        const j = ny * bw + nx;
        if (mask[j] && !seen[j]) { seen[j] = 1; stack.push(j); }
      }
    }
    best = Math.max(best, n);
  }
  return best / mask.length;
}

/* ---------------- 1. Error level analysis ---------------- */

export interface ElaOut { map: string; mean: number; outlierShare: number; cluster: number; blocks: number; size: string;
  /** per-block mean error level: histogram counts over [0, histMax], the median, and the outlier cut-offs */
  hist: number[]; histMax: number; median: number; cutLow: number; cutHigh: number }

export async function ela(bitmap: ImageBitmap, quality = 0.9): Promise<ElaOut> {
  const g = grab(bitmap, 2400);
  const c = document.createElement('canvas');
  c.width = g.w; c.height = g.h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.putImageData(new ImageData(new Uint8ClampedArray(g.rgba), g.w, g.h), 0, 0);
  const re = await reencode(c, quality);
  ctx.drawImage(re, 0, 0);
  re.close();
  const again = ctx.getImageData(0, 0, g.w, g.h).data;
  const B = 16, bw = Math.ceil(g.w / B), bh = Math.ceil(g.h / B);
  const bs = new Float64Array(bw * bh), bn = new Uint32Array(bw * bh);
  let sum = 0;
  const diff = new Float32Array(g.w * g.h);
  for (let y = 0; y < g.h; y++) for (let x = 0; x < g.w; x++) {
    const p = y * g.w + x, i = p * 4;
    const d = (Math.abs(g.rgba[i] - again[i]) + Math.abs(g.rgba[i + 1] - again[i + 1]) + Math.abs(g.rgba[i + 2] - again[i + 2])) / 3;
    diff[p] = d; sum += d;
    const b = ((y / B) | 0) * bw + ((x / B) | 0);
    bs[b] += d; bn[b]++;
  }
  const map = toCanvas(g.w, g.h, (d) => { for (let p = 0; p < diff.length; p++) ramp((diff[p] * 18) / 255, d, p * 4); });
  const means = Array.from(bs, (v, k) => v / Math.max(1, bn[k]));
  const med = median(means);
  const mad = median(means.map((m) => Math.abs(m - med))) * 1.4826 + 0.05;
  const mask = new Uint8Array(means.length);
  let out = 0;
  means.forEach((m, k) => { if (Math.abs(m - med) / mad > 3.5 && Math.abs(m - med) > 0.6) { mask[k] = 1; out++; } });
  const cut = Math.max(3.5 * mad, 0.6);
  const sorted = [...means].sort((a, b) => a - b);
  const histMax = Math.max(med + cut * 1.6, sorted[Math.floor(sorted.length * 0.995)] ?? 1, 1);
  const hist = new Array(30).fill(0);
  for (const m of means) hist[Math.min(29, Math.floor((m / histMax) * 30))]++;
  return { map: shrinkUrl(map), mean: sum / diff.length, outlierShare: out / means.length, cluster: largestCluster(mask, bw, bh), blocks: means.length, size: `${g.w}×${g.h}`, hist, histMax, median: med, cutLow: Math.max(0, med - cut), cutHigh: med + cut };
}

/* ---------------- 2. Noise residual ---------------- */

export interface NoiseOut { map: string; uniformity: number; lowShare: number; highShare: number; cluster: number; medianSigma: number }

export function noise(bitmap: ImageBitmap): NoiseOut {
  const g = grab(bitmap, 1600);
  const { w, h, y } = g;
  const r = new Float32Array(w * h);
  for (let j = 1; j < h - 1; j++) for (let i = 1; i < w - 1; i++) {
    const p = j * w + i;
    r[p] = y[p] - (y[p - 1] + y[p + 1] + y[p - w] + y[p + w] + y[p - w - 1] + y[p - w + 1] + y[p + w - 1] + y[p + w + 1]) / 8;
  }
  const B = 16, bw = Math.floor(w / B), bh = Math.floor(h / B);
  const sigma = new Float32Array(bw * bh), lum = new Float32Array(bw * bh);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    let s = 0, s2 = 0, l = 0;
    for (let j = 0; j < B; j++) for (let i = 0; i < B; i++) { const p = (by * B + j) * w + bx * B + i; s += r[p]; s2 += r[p] * r[p]; l += y[p]; }
    const n = B * B;
    sigma[by * bw + bx] = Math.sqrt(Math.max(0, s2 / n - (s / n) ** 2));
    lum[by * bw + bx] = l / n;
  }
  // expected noise per brightness band (sensor noise depends on brightness)
  const bands: number[][] = Array.from({ length: 8 }, () => []);
  sigma.forEach((s, k) => { if (lum[k] > 10 && lum[k] < 245) bands[Math.min(7, (lum[k] / 32) | 0)].push(s); });
  const expect = bands.map((b) => (b.length > 8 ? median(b) : NaN));
  const global = median(Array.from(sigma));
  const mask = new Uint8Array(sigma.length);
  let low = 0, high = 0, counted = 0;
  const ratio = new Float32Array(sigma.length);
  sigma.forEach((s, k) => {
    if (lum[k] <= 10 || lum[k] >= 245) { ratio[k] = 1; return; }
    const e = expect[Math.min(7, (lum[k] / 32) | 0)] || global || 1;
    const q = s / Math.max(0.05, e);
    ratio[k] = q;
    counted++;
    if (q < 0.35) { low++; mask[k] = 1; } else if (q > 2.8) { high++; mask[k] = 1; }
  });
  const logs = Array.from(ratio, (q) => Math.log(Math.max(0.05, q)));
  const mean = logs.reduce((a, b) => a + b, 0) / Math.max(1, logs.length);
  const sd = Math.sqrt(logs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, logs.length));
  // picture: residual magnitude, contrast-stretched so noise texture is visible
  const k = 255 / Math.max(1, global * 6);
  const map = toCanvas(w, h, (d) => { for (let p = 0; p < r.length; p++) ramp((Math.abs(r[p]) * k) / 255, d, p * 4); });
  return { map: shrinkUrl(map), uniformity: Math.max(0, 1 - sd / 1.2), lowShare: low / Math.max(1, counted), highShare: high / Math.max(1, counted), cluster: largestCluster(mask, bw, bh), medianSigma: global };
}

/* ---------------- 3. Frequency spectrum ---------------- */

function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang), wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k, b = a + len / 2;
        const xr = re[b] * cr - im[b] * ci, xi = re[b] * ci + im[b] * cr;
        re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        const t = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = t;
      }
    }
  }
}

export interface SpectrumOut { map: string; size: number; peaks: { u: number; v: number; ratio: number }[]; offGridPeaks: number; gridPeaks: number }

export function spectrum(bitmap: ImageBitmap): SpectrumOut {
  const N = Math.min(512, 1 << Math.floor(Math.log2(Math.min(bitmap.width, bitmap.height))));
  const x0 = Math.max(0, ((bitmap.width - N) / 2) & ~7), y0 = Math.max(0, ((bitmap.height - N) / 2) & ~7);
  const g = grab(bitmap, N, { x: x0, y: y0, w: N, h: N });
  // high-pass residual first so image content does not swamp periodic traces
  const re: Float64Array[] = [], im: Float64Array[] = [];
  for (let j = 0; j < N; j++) {
    const r = new Float64Array(N), i = new Float64Array(N);
    const wy = 0.5 - 0.5 * Math.cos((2 * Math.PI * j) / (N - 1));
    for (let x = 0; x < N; x++) {
      const p = j * N + x;
      const c = g.y[p];
      const nb = x > 0 && x < N - 1 && j > 0 && j < N - 1 ? (g.y[p - 1] + g.y[p + 1] + g.y[p - N] + g.y[p + N]) / 4 : c;
      r[x] = (c - nb) * wy * (0.5 - 0.5 * Math.cos((2 * Math.PI * x) / (N - 1)));
    }
    fft(r, i);
    re.push(r); im.push(i);
  }
  const mag = new Float32Array(N * N);
  const colR = new Float64Array(N), colI = new Float64Array(N);
  for (let x = 0; x < N; x++) {
    for (let j = 0; j < N; j++) { colR[j] = re[j][x]; colI[j] = im[j][x]; }
    fft(colR, colI);
    for (let j = 0; j < N; j++) {
      const u = (x + N / 2) % N, v = (j + N / 2) % N; // fftshift
      mag[v * N + u] = Math.log1p(Math.hypot(colR[j], colI[j]));
    }
  }
  let lo = Infinity, hi = -Infinity;
  for (const m of mag) { if (m < lo) lo = m; if (m > hi) hi = m; }
  const map = toCanvas(N, N, (d) => { for (let p = 0; p < mag.length; p++) ramp((mag[p] - lo) / Math.max(1e-6, hi - lo), d, p * 4); });
  // peaks: a frequency much brighter than its 9×9 neighbourhood, away from the centre and the axes
  const peaks: SpectrumOut['peaks'] = [];
  const R = 4;
  for (let v = R; v < N - R; v++) for (let u = R; u < N - R; u++) {
    const du = u - N / 2, dv = v - N / 2;
    if (Math.hypot(du, dv) < N / 16 || Math.abs(du) < 2 || Math.abs(dv) < 2) continue;
    const c = mag[v * N + u];
    let s = 0, n = 0, isMax = true;
    for (let j = -R; j <= R; j++) for (let i = -R; i <= R; i++) {
      if (!i && !j) continue;
      const m = mag[(v + j) * N + u + i];
      if (m > c) isMax = false;
      s += m; n++;
    }
    const ratio = c - s / n; // log domain difference
    if (isMax && ratio > 2.3) peaks.push({ u: du, v: dv, ratio });
  }
  peaks.sort((a, b) => b.ratio - a.ratio);
  // JPEG's 8×8 blocks put harmonics at multiples of N/8 on either axis
  const near = (a: number) => { const m = Math.abs(a) % (N / 8); return Math.min(m, N / 8 - m) <= 1; };
  const onGrid = (p: { u: number; v: number }) => near(p.u) || near(p.v);
  const grid = peaks.filter(onGrid).length;
  return { map: map.toDataURL('image/jpeg', 0.85), size: N, peaks: peaks.slice(0, 24), offGridPeaks: peaks.length - grid, gridPeaks: grid };
}

/* ---------------- 4. Histogram ---------------- */

export interface HistOut { r: number[]; g: number[]; b: number[]; l: number[]; gaps: number; range: [number, number]; combScore: number; clipLow: number; clipHigh: number }

export function histogram(bitmap: ImageBitmap): HistOut {
  const g = grab(bitmap, 1600);
  const r = new Array(256).fill(0), gg = new Array(256).fill(0), b = new Array(256).fill(0), l = new Array(256).fill(0);
  for (let i = 0, p = 0; i < g.rgba.length; i += 4, p++) { r[g.rgba[i]]++; gg[g.rgba[i + 1]]++; b[g.rgba[i + 2]]++; l[Math.round(g.y[p])]++; }
  const n = g.y.length;
  // occupied range = 0.5th..99.5th percentile
  let acc = 0, lo = 0, hi = 255;
  for (let i = 0; i < 256; i++) { acc += l[i]; if (acc > n * 0.005) { lo = i; break; } }
  acc = 0;
  for (let i = 255; i >= 0; i--) { acc += l[i]; if (acc > n * 0.005) { hi = i; break; } }
  // combing measured on each colour channel (luma is a mix and hides it)
  let gaps = 0, spikes = 0, span = 0;
  for (const ch of [r, gg, b]) for (let i = Math.max(1, lo); i < Math.min(255, hi); i++) {
    span++;
    if (ch[i] === 0 && ch[i - 1] > 0 && ch[i + 1] > 0) gaps++;
    if (ch[i] > 2.2 * ((ch[i - 1] + ch[i + 1]) / 2) && ch[i] > n / 2000) spikes++;
  }
  return { r, g: gg, b, l, gaps, range: [lo, hi], combScore: (gaps + spikes * 0.5) / Math.max(1, span), clipLow: l[0] / n, clipHigh: l[255] / n };
}

/* ---------------- 5. JPEG ghosts (double compression) ---------------- */

export interface GhostOut { curve: { q: number; d: number }[]; dips: number[]; map: string; offShare: number; cluster: number; crop: string }

export async function jpegGhost(bitmap: ImageBitmap): Promise<GhostOut> {
  // native-resolution crop aligned to the 8×8 grid of the original file
  const W = Math.min(bitmap.width, 768) & ~15, H = Math.min(bitmap.height, 768) & ~15;
  const x0 = ((bitmap.width - W) / 2) & ~15, y0 = ((bitmap.height - H) / 2) & ~15;
  const g = grab(bitmap, Math.max(W, H), { x: x0, y: y0, w: W, h: H });
  const c = document.createElement('canvas');
  c.width = W; c.height = H;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  const src = new ImageData(new Uint8ClampedArray(g.rgba), W, H);
  const B = 16, bw = W / B, bh = H / B;
  const qs: number[] = [];
  for (let q = 30; q <= 100; q += 5) qs.push(q);
  const blockD: Float32Array[] = [];
  const curve: GhostOut['curve'] = [];
  for (const q of qs) {
    ctx.putImageData(src, 0, 0);
    const im = await reencode(c, q / 100);
    ctx.drawImage(im, 0, 0);
    im.close();
    const d = ctx.getImageData(0, 0, W, H).data;
    const bd = new Float32Array(bw * bh);
    let tot = 0;
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = (y * W + x) * 4;
      const e = ((g.rgba[i] - d[i]) ** 2 + (g.rgba[i + 1] - d[i + 1]) ** 2 + (g.rgba[i + 2] - d[i + 2]) ** 2) / 3;
      tot += e;
      bd[((y / B) | 0) * bw + ((x / B) | 0)] += e;
    }
    blockD.push(bd);
    curve.push({ q, d: tot / (W * H) });
  }
  // dips: a quality below 95 where the error is lower than at qualities either side
  const dips: number[] = [];
  for (let k = 1; k < curve.length - 2; k++) {
    const left = Math.max(...curve.slice(Math.max(0, k - 2), k).map((p) => p.d));
    const right = Math.max(...curve.slice(k + 1, k + 3).map((p) => p.d));
    if (curve[k].d < 0.85 * left && curve[k].d < 0.9 * right && curve[k].q < 95) dips.push(curve[k].q);
  }
  // per-block: normalise each block's curve, find its own minimum below q95
  const nb = bw * bh;
  const argmin = new Int16Array(nb);
  const texture = new Float32Array(nb);
  for (let k = 0; k < nb; k++) {
    let best = Infinity, bq = -1;
    for (let s = 0; s < qs.length - 1; s++) if (blockD[s][k] < best) { best = blockD[s][k]; bq = s; }
    argmin[k] = bq;
    texture[k] = blockD[0][k];
  }
  const texMed = median(Array.from(texture));
  const counts = new Map<number, number>();
  argmin.forEach((a, k) => { if (texture[k] > texMed * 0.25) counts.set(a, (counts.get(a) ?? 0) + 1); });
  const major = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? -1;
  const mask = new Uint8Array(nb);
  let off = 0, counted = 0;
  argmin.forEach((a, k) => {
    if (texture[k] <= texMed * 0.25) return;
    counted++;
    if (Math.abs(a - major) >= 3) { mask[k] = 1; off++; }
  });
  const map = toCanvas(W, H, (d) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const k = ((y / B) | 0) * bw + ((x / B) | 0);
      const i = (y * W + x) * 4;
      const base = g.y[y * W + x] / 255 * 0.35;
      if (mask[k]) ramp(0.75 + base * 0.5, d, i); else { const v = base * 255; d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255; }
    }
  });
  return { curve, dips, map: shrinkUrl(map), offShare: off / Math.max(1, counted), cluster: largestCluster(mask, bw, bh), crop: `${W}×${H} at (${x0}, ${y0})` };
}

/* ---------------- 6. Copy-move (clone) detection ---------------- */

export interface CloneOut {
  map: string;
  /** offset in pixels of the original photo */
  topShift: { dx: number; dy: number; count: number } | null;
  /** largest patch matching in picture and grain, per 10 000 pixels */
  perTenThousand: number;
  /** same patch at twice or half the offset, as a share of it (repeating-pattern test) */
  repeatShare: number;
  second: number;
  blocks: number;
  analysedAt: string;
  verdict: 'clone' | 'possible' | 'none';
}

function cloneOut(g: Gray, r: CopyMoveResult): CloneOut {
  const { w, h, y } = g;
  const map = toCanvas(w, h, (d) => {
    for (let p = 0; p < y.length; p++) {
      const v = y[p] * 0.35;
      const m = r.verdict !== 'none' ? r.matchMask?.[p] ?? 0 : 0;
      const col = m === 1 ? [255, 77, 103] : m === 2 ? [143, 211, 189] : null;
      d[p * 4] = col ? (v + col[0]) / 2 : v; d[p * 4 + 1] = col ? (v + col[1]) / 2 : v; d[p * 4 + 2] = col ? (v + col[2]) / 2 : v; d[p * 4 + 3] = 255;
    }
  });
  return {
    map: shrinkUrl(map),
    topShift: r.shift ? { dx: Math.round(r.shift.dx / g.scale), dy: Math.round(r.shift.dy / g.scale), count: r.votes } : null,
    perTenThousand: r.perTenThousand,
    repeatShare: r.area ? r.repeatArea / r.area : 0,
    second: r.secondVotes,
    blocks: r.blocks,
    analysedAt: `${w}×${h}`,
    verdict: r.verdict,
  };
}

export function copyMove(bitmap: ImageBitmap): CloneOut {
  const g = grab(bitmap, 1536);
  return cloneOut(g, findCopyMove(g.y, g.w, g.h));
}

/** The same check in a web worker (falls back to the main thread if workers are unavailable). Start it early and await it later. */
export function copyMoveAsync(bitmap: ImageBitmap): Promise<CloneOut> {
  const g = grab(bitmap, 1536);
  if (typeof Worker === 'undefined') return Promise.resolve(cloneOut(g, findCopyMove(g.y, g.w, g.h)));
  return new Promise((resolve) => {
    let wk: Worker;
    try {
      wk = new Worker(new URL('./copymove.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      resolve(cloneOut(g, findCopyMove(g.y, g.w, g.h)));
      return;
    }
    const fallback = () => { wk.terminate(); resolve(cloneOut(g, findCopyMove(g.y, g.w, g.h))); };
    wk.onmessage = (ev: MessageEvent<{ ok?: CopyMoveResult; error?: string }>) => {
      if (!ev.data.ok) { fallback(); return; }
      wk.terminate();
      resolve(cloneOut(g, ev.data.ok));
    };
    wk.onerror = fallback;
    const y = g.y.slice();
    wk.postMessage({ y, w: g.w, h: g.h }, [y.buffer]);
  });
}

/* ---------------- 7. Embedded thumbnail ---------------- */

export interface ThumbOut { similarity: number; aspectMatch: boolean; thumb: string; size: string; /** both pictures are almost flat (e.g. a lens-cap or night shot), so the comparison means nothing */ flat: boolean }

export async function compareThumbnail(bitmap: ImageBitmap, thumbBytes: Uint8Array): Promise<ThumbOut | null> {
  let tb: ImageBitmap;
  try { tb = await createImageBitmap(new Blob([thumbBytes as BlobPart], { type: 'image/jpeg' })); } catch { return null; }
  const S = 48;
  // Draw the thumbnail once (CPU-backed canvas, so the read-back does not stall the GPU).
  const c = document.createElement('canvas');
  c.width = tb.width; c.height = tb.height;
  const tctx = c.getContext('2d', { willReadFrequently: true })!;
  tctx.drawImage(tb, 0, 0);
  // Canon, Nikon and some phones letterbox a 3:2 or 16:9 picture inside a 4:3 thumbnail
  // with black bars. Measure the bars and compare only the picture inside them.
  const td = tctx.getImageData(0, 0, tb.width, tb.height).data;
  const dark = (x0: number, y0: number, x1: number, y1: number) => {
    let sum = 0, max = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * tb.width + x) * 4; const l = (td[i] + td[i + 1] + td[i + 2]) / 3; sum += l; max = Math.max(max, l); n++; }
    return n > 0 && sum / n < 10 && max < 40;
  };
  let top = 0, bottom = tb.height, left = 0, right = tb.width;
  while (top < tb.height / 3 && dark(0, top, tb.width, top + 1)) top++;
  while (bottom > tb.height * 2 / 3 && dark(0, bottom - 1, tb.width, bottom)) bottom--;
  while (left < tb.width / 3 && dark(left, top, left + 1, bottom)) left++;
  while (right > tb.width * 2 / 3 && dark(right - 1, top, right, bottom)) right--;
  // A dark picture (night shot, lens cap) looks like one big bar: keep the whole thumbnail then.
  if ((right - left) * (bottom - top) < tb.width * tb.height * 0.5) { top = 0; bottom = tb.height; left = 0; right = tb.width; }
  const cw = right - left, ch = bottom - top;
  const sample = (src: CanvasImageSource, sx: number, sy: number, sw: number, sh: number, rot: number) => {
    const k = document.createElement('canvas');
    k.width = S; k.height = S;
    const ctx = k.getContext('2d', { willReadFrequently: true })!;
    ctx.translate(S / 2, S / 2);
    ctx.rotate((rot * Math.PI) / 2);
    ctx.drawImage(src, sx, sy, sw, sh, -S / 2, -S / 2, S, S);
    const d = ctx.getImageData(0, 0, S, S).data;
    const v = new Float32Array(S * S);
    for (let i = 0; i < v.length; i++) v[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2];
    return v;
  };
  const corr = (a: Float32Array, b: Float32Array) => {
    let ma = 0, mb = 0;
    for (let i = 0; i < a.length; i++) { ma += a[i]; mb += b[i]; }
    ma /= a.length; mb /= b.length;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < a.length; i++) { num += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
    return num / Math.sqrt(Math.max(1e-9, da * db));
  };
  const main = sample(bitmap, 0, 0, bitmap.width, bitmap.height, 0);
  const sd = (v: Float32Array) => { let m = 0; for (const x of v) m += x; m /= v.length; let q = 0; for (const x of v) q += (x - m) ** 2; return Math.sqrt(q / v.length); };
  const flat = sd(main) < 4 || sd(sample(c, left, top, cw, ch, 0)) < 4;
  // Compare with the bars cut off and with the whole thumbnail, and keep the better match: in a night shot the
  // dark sky looks like a black bar (measured: three genuine night photos were called "a different picture").
  const ar1 = bitmap.width / bitmap.height;
  const fits = (w: number, h: number) => Math.abs(ar1 - w / h) / ar1 < 0.06 || Math.abs(ar1 - h / w) * (w / h) < 0.06;
  const crops: [number, number, number, number][] = [[left, top, cw, ch]];
  if (cw !== tb.width || ch !== tb.height) crops.push([0, 0, tb.width, tb.height]);
  let best = -1, aspectMatch = false;
  for (const [x, y, w, h] of crops) {
    let b = -1;
    for (let rot = 0; rot < 4; rot++) b = Math.max(b, corr(main, sample(c, x, y, w, h, rot)));
    if (b > best) best = b;
    if (fits(w, h)) aspectMatch = true;
  }
  const letterbox = cw < tb.width - 2 || ch < tb.height - 2 ? `${cw}×${ch} picture inside black bars` : undefined;
  return { similarity: best, aspectMatch, flat, thumb: c.toDataURL("image/jpeg", 0.85), size: `${tb.width}×${tb.height}${letterbox ? ` (${letterbox})` : ""}` };
}

/* ---------------- 8. Double JPEG grid (BAG, ADQ) and the open invisible watermark ---------------- */

export interface GridMapOut {
  grid: Omit<GridOut, 'bagMap' | 'adq'> & { adq?: Omit<NonNullable<GridOut['adq']>, 'map'> };
  wm: WatermarkOut;
  /** shifted grids and single-compressed blocks on the crimson ramp, at preview size */
  map?: string;
  faces: FacesOut;
  /** face outlines over a transparent background, at preview size */
  facesMap?: string;
}

function facesOverlay(f: FacesOut, w: number, h: number): string | undefined {
  if (!f.faces.length) return undefined;
  const s = Math.min(1, 1200 / Math.max(w, h));
  const c = document.createElement('canvas');
  c.width = Math.round(w * s); c.height = Math.round(h * s);
  const x = c.getContext('2d')!;
  x.lineWidth = Math.max(2, c.width / 400);
  f.faces.forEach((fc, i) => {
    const soft = fc.detailRatio < SOFT_FACE;
    x.strokeStyle = soft ? '#ff4d67' : '#7be3a1';
    x.beginPath();
    x.ellipse((fc.x + fc.w / 2) * s, (fc.y + fc.h * 0.55) * s, fc.w * 0.36 * s, fc.h * 0.46 * s, 0, 0, Math.PI * 2);
    x.stroke();
    x.setLineDash([6, 6]);
    x.beginPath();
    x.ellipse((fc.x + fc.w / 2) * s, (fc.y + fc.h * 0.55) * s, fc.w * 0.95 * s, fc.h * 1.05 * s, 0, 0, Math.PI * 2);
    x.stroke();
    x.setLineDash([]);
    x.fillStyle = soft ? '#ff4d67' : '#7be3a1';
    x.font = `${Math.max(12, Math.round(c.width / 60))}px sans-serif`;
    x.fillText(`${i + 1} · ${fc.detailRatio.toFixed(2)}`, fc.x * s, Math.max(14, fc.y * s - 6));
  });
  return c.toDataURL('image/png');
}

/** Both read every pixel at full resolution, in a worker (grid.worker.ts). */
export function gridAndWatermarkAsync(bitmap: ImageBitmap, lumaQ?: number[]): Promise<GridMapOut> {
  const w = bitmap.width, h = bitmap.height;
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(bitmap, 0, 0);
  const rgba = ctx.getImageData(0, 0, w, h).data;
  const cascadeUrl = new URL(`${import.meta.env.BASE_URL}models/haar_frontalface.json`, document.baseURI).href;
  const finish = (r: { grid: GridOut; wm: WatermarkOut; faces: FacesOut }): GridMapOut => {
    const { bagMap, adq, ...g } = r.grid;
    const { map: adqMap, ...adqRest } = adq ?? ({} as NonNullable<GridOut['adq']>);
    // one map at 8-px block resolution: the stronger of the two signals
    const bw = adq && adq.periodic >= 2 ? adq.bw : Math.ceil(w / 8), bh = adq && adq.periodic >= 2 ? adq.bh : Math.ceil(h / 8);
    const mc = toCanvas(bw, bh, (d) => {
      for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
        const px = bx * 8, py = by * 8;
        const wx = Math.min(r.grid.gw - 1, Math.max(0, Math.floor(px / 32) - 0)), wy = Math.min(r.grid.gh - 1, Math.max(0, Math.floor(py / 32)));
        // only windows with a clearly shifted grid, so the scattered weak ones do not draw the eye
        const b0 = bagMap[wy * r.grid.gw + wx] ?? 0;
        const bag = b0 >= 0.3 ? b0 : 0;
        const single = adq && adq.periodic >= 2 ? Math.max(0, (adqMap[by * bw + bx] - 0.5) * 2) : 0;
        ramp(Math.max(bag, single), d, (by * bw + bx) * 4);
      }
    });
    return { grid: { ...g, ...(adq ? { adq: adqRest } : {}) }, wm: r.wm, map: shrinkUrl(mc, 720), faces: r.faces, facesMap: facesOverlay(r.faces, w, h) };
  };
  const local = async () => {
    const y = new Float32Array(w * h);
    for (let i = 0, j = 0; i < y.length; i++, j += 4) y[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    const faces = await findAndCompare(y, w, h, cascadeUrl).catch((e) => ({ faces: [], analysedAt: '', ms: 0, error: String(e) }));
    return finish({ grid: analyseGrid(y, w, h, lumaQ), wm: readWatermark(rgba, w, h), faces });
  };
  if (typeof Worker === 'undefined') return local();
  return new Promise((resolve, reject) => {
    let wk: Worker;
    try { wk = new Worker(new URL('./grid.worker.ts', import.meta.url), { type: 'module' }); } catch { local().then(resolve, reject); return; }
    wk.onmessage = (ev: MessageEvent<{ ok?: { grid: GridOut; wm: WatermarkOut; faces: FacesOut }; error?: string }>) => {
      wk.terminate();
      if (ev.data.ok) resolve(finish(ev.data.ok));
      else local().then(resolve, reject);
    };
    wk.onerror = () => { wk.terminate(); local().then(resolve, reject); };
    const copy = new Uint8ClampedArray(rgba);
    wk.postMessage({ rgba: copy, w, h, lumaQ, cascadeUrl }, [copy.buffer]);
  });
}
