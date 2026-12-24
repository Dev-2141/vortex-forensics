/**
 * Vortex detector v4, running in this browser.
 *
 * 1. Vortex TraceNet (backend/vortex/detectors/tracenet.py, exported to ONNX) reads the
 *    photo at its native resolution, in 1024 px tiles with a 64 px margin, exactly as the
 *    backend's predict_q does. Pixels are decoded without applying the EXIF rotation and
 *    without colour conversion, so they are the same numbers the camera stored.
 * 2. The map is summarised into the 14 features of backend/vortex/detectors/tracenet_features.py
 *    (this file mirrors that one line by line).
 * 3. Gradient-boosted trees (one model for camera files, one for shared copies), fitted on the
 *    calibration and test photos of Vortex eval v4, turn the features into a probability, and two
 *    thresholds per group give the verdict. Error rates come from cross-validation grouped by
 *    camera (src/lib/detector_v4.json, "measured"). The backend scores the same file the same way
 *    (backend/vortex/checks/ai_models.py, detector_probability).
 */
import exifr from 'exifr';
import V2 from './detector_v4.json';
import type { TileDone, TileJob } from './tracenet.worker';

const STRIDE = 4;
const TILE = 1024;
const MARGIN = 64;

export interface DetectorV2 {
  weights: GroupWeights & { features: string[]; fitted_on: string; groups?: Record<DetGroup, GroupWeights & { fitted_on: string }>; group_rule?: string };
  measured: MeasuredV2;
}
export interface RateBlock {
  n: number; n_real: number; n_ai: number;
  false_positive_rate: number | null; false_negative_rate: number | null; inconclusive_rate: number;
  ai_flagged_rate: number | null; real_cleared_rate: number | null; mean_probability?: number;
}
export interface MeasuredV2 {
  name: string; dataset: string; fitted_on: string; measured_on: string; protocol?: string;
  verdict: RateBlock & { auc: number; fpr_95ci: [number, number]; fnr_95ci: [number, number]; thresholds: { no_ai_below: number; ai_above: number }; by_group?: Record<DetGroup, RateBlock> };
  by_kind: Record<string, RateBlock>;
  histogram: { bins: number[]; real: number[]; ai_edited: number[] };
  roc: [number, number][];
  localization: { edits: number; mean_inside_edit: number; mean_outside_edit: number; edits_inside_above_outside_p99: number; mean_f1_red_area_vs_true_edit?: number; mean_iou_red_area_vs_true_edit?: number };
  not_measured: string[];
}
export const DETECTOR = V2 as unknown as DetectorV2;

/** camera: the file has a camera make in its EXIF; shared: it has none (messaging copies, screenshots, exports) */
export type DetGroup = 'camera' | 'shared';
/** One tree as plain arrays: node i splits on feature f[i] at t[i] (left when z <= t), leaf[i] marks a leaf, and
 * e[i] is the node's expected score (a leaf's own value), so the changes of e along a path add up to the score. */
export interface Tree { f: number[]; t: number[]; l: number[]; r: number[]; leaf: number[]; e: number[] }
export interface GroupWeights {
  mean: number[]; scale: number[]; t_low: number; t_high: number; bpp_range?: [number, number];
  model?: 'logistic' | 'trees'; coef?: number[]; intercept?: number; base?: number; trees?: Tree[];
}
export function weightsFor(group: DetGroup): GroupWeights {
  return DETECTOR.weights.groups?.[group] ?? DETECTOR.weights;
}

/* ---------------- decoding ---------------- */

export interface Pixels { rgba: Uint8ClampedArray; width: number; height: number; orientation: number; raw: boolean; cameraMake: boolean }

/** The stored pixels: no EXIF rotation, no colour-profile conversion (what the backend reads). */
export async function rawPixels(file: Blob, fallback?: ImageBitmap): Promise<Pixels> {
  let bmp: ImageBitmap | undefined;
  let raw = true;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: 'none' as ImageOrientation, colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  } catch {
    if (!fallback) throw new Error('The image could not be decoded for the AI detector');
    bmp = fallback;
    raw = false;
  }
  const c = new OffscreenCanvas(bmp.width, bmp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true, colorSpace: 'srgb' }) as OffscreenCanvasRenderingContext2D;
  ctx.drawImage(bmp, 0, 0);
  const { data } = ctx.getImageData(0, 0, bmp.width, bmp.height);
  let orientation = 1;
  if (raw) {
    try { orientation = (await exifr.orientation(file)) ?? 1; } catch { orientation = 1; }
  }
  let cameraMake = false;
  try { cameraMake = !!String((await exifr.parse(file, ['Make']))?.Make ?? '').trim(); } catch { cameraMake = false; }
  return { rgba: data, width: bmp.width, height: bmp.height, orientation, raw, cameraMake };
}

/* ---------------- TraceNet map, tiled over a pool of workers ---------------- */

export interface TraceMap { q: Float32Array; hs: number; ws: number; ms: number; workers: number; tiles: number }

export async function traceMap(px: Pixels, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<TraceMap> {
  const t0 = performance.now();
  const { rgba, width: w, height: h } = px;
  const hs = Math.ceil(h / STRIDE), ws = Math.ceil(w / STRIDE);
  const q = new Float32Array(hs * ws);
  type Job = { y0: number; x0: number; ya: number; xa: number; yb: number; xb: number };
  const jobs: Job[] = [];
  for (let y0 = 0; y0 < h; y0 += TILE) {
    for (let x0 = 0; x0 < w; x0 += TILE) {
      jobs.push({ y0, x0, ya: Math.max(0, y0 - MARGIN), xa: Math.max(0, x0 - MARGIN), yb: Math.min(h, y0 + TILE + MARGIN), xb: Math.min(w, x0 + TILE + MARGIN) });
    }
  }
  const cores = typeof navigator !== 'undefined' && navigator.hardwareConcurrency ? navigator.hardwareConcurrency : 4;
  const nWorkers = Math.max(1, Math.min(jobs.length, Math.min(4, cores - 1 || 1)));
  const base = new URL(import.meta.env.BASE_URL, window.location.href).href;
  const workers = Array.from({ length: nWorkers }, () => new Worker(new URL('./tracenet.worker.ts', import.meta.url), { type: 'module' }));
  let done = 0;
  try {
    let next = 0;
    const runOne = (wk: Worker): Promise<void> => new Promise((resolve, reject) => {
      const go = () => {
        if (signal?.aborted) { reject(new DOMException('Aborted', 'AbortError')); return; }
        if (next >= jobs.length) { resolve(); return; }
        const id = next++;
        const j = jobs[id];
        const tw = j.xb - j.xa, th = j.yb - j.ya;
        const sub = new Uint8ClampedArray(tw * th * 4);
        for (let y = 0; y < th; y++) sub.set(rgba.subarray(((j.ya + y) * w + j.xa) * 4, ((j.ya + y) * w + j.xb) * 4), y * tw * 4);
        wk.onmessage = (ev: MessageEvent<TileDone>) => {
          const r = ev.data;
          if (r.error || !r.prob || !r.pw) { reject(new Error(r.error ?? 'TraceNet returned nothing')); return; }
          const oy = (j.y0 - j.ya) / STRIDE, ox = (j.x0 - j.xa) / STRIDE;
          const ty = Math.ceil((Math.min(j.y0 + TILE, h) - j.y0) / STRIDE), tx = Math.ceil((Math.min(j.x0 + TILE, w) - j.x0) / STRIDE);
          const by = Math.min(ty, (r.ph ?? 0) - oy), bx = Math.min(tx, r.pw - ox);
          const qy0 = j.y0 / STRIDE, qx0 = j.x0 / STRIDE;
          for (let y = 0; y < by && qy0 + y < hs; y++) {
            const src = (oy + y) * r.pw + ox;
            const len = Math.min(bx, ws - qx0);
            q.set(r.prob.subarray(src, src + len), (qy0 + y) * ws + qx0);
          }
          done++;
          onProgress?.(done, jobs.length);
          go();
        };
        wk.onerror = (e) => reject(new Error(e.message || 'TraceNet worker failed'));
        const msg: TileJob = { id, base, w: tw, h: th, rgba: sub.buffer };
        wk.postMessage(msg, [sub.buffer]);
      };
      go();
    });
    await Promise.all(workers.map(runOne));
  } finally {
    workers.forEach((wk) => wk.terminate());
  }
  return { q, hs, ws, ms: Math.round(performance.now() - t0), workers: nWorkers, tiles: jobs.length };
}

/* ---------------- features (mirror of tracenet_features.py) ---------------- */

export const FEATURES = ['p99', 'p999', 'area_over_0_8', 'mean', 'smooth_max_s2', 'smooth_max_s6', 'blob_strength', 'blob_area', 'blob_mean', 'n_blobs', 'bits_per_pixel', 'log_bpp', 'p99_x_log_bpp', 'sharpness'] as const;
export type Features = Record<(typeof FEATURES)[number], number>;

function percentileSorted(s: Float64Array, q: number): number {
  const pos = ((s.length - 1) * q) / 100;
  const lo = Math.floor(pos);
  const hi = Math.min(lo + 1, s.length - 1);
  return s[lo] + (s[hi] - s[lo]) * (pos - lo);
}

function gaussKernel(sigma: number): Float64Array {
  const r = Math.ceil(3 * sigma);
  const k = new Float64Array(2 * r + 1);
  let sum = 0;
  for (let i = -r; i <= r; i++) { k[i + r] = Math.exp(-(i * i) / (2 * sigma * sigma)); sum += k[i + r]; }
  for (let i = 0; i < k.length; i++) k[i] /= sum;
  return k;
}

/** Separable Gaussian with numpy 'reflect' edges; samples past a too-small image clamp to the edge. */
export function blur(a: Float64Array, h: number, w: number, sigma: number): Float64Array {
  const k = gaussKernel(sigma);
  const r = (k.length - 1) / 2;
  const pass = (src: Float64Array, n: number, stride: number, lines: number, lineStride: number) => {
    const out = new Float64Array(src.length);
    const rr = Math.min(r, n - 1);
    const idx = new Int32Array(k.length * n);
    for (let i = 0; i < n; i++) {
      for (let t = 0; t < k.length; t++) {
        const off = t - r;
        let j = i + off;
        if (Math.abs(off) > rr) j = Math.max(0, Math.min(n - 1, j));
        else if (j < 0) j = -j;
        else if (j >= n) j = 2 * (n - 1) - j;
        idx[i * k.length + t] = j;
      }
    }
    for (let l = 0; l < lines; l++) {
      const b = l * lineStride;
      for (let i = 0; i < n; i++) {
        let acc = 0;
        const ib = i * k.length;
        for (let t = 0; t < k.length; t++) acc += k[t] * src[b + idx[ib + t] * stride];
        out[b + i * stride] = acc;
      }
    }
    return out;
  };
  const v = pass(a, h, w, w, 1); // axis 0 (down the columns)
  return pass(v, w, 1, h, w); // axis 1 (along the rows)
}

/** 8-connected components of mask; returns per-component pixel count and sum of q. */
function components(mask: Uint8Array, q: Float32Array, h: number, w: number) {
  const lab = new Int32Array(h * w);
  const parent: number[] = [0];
  const find = (x: number) => { while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; } return x; };
  let nxt = 1;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!mask[i]) continue;
      let m = 0;
      const ns: number[] = [];
      if (y > 0) {
        if (x > 0 && lab[i - w - 1]) ns.push(lab[i - w - 1]);
        if (lab[i - w]) ns.push(lab[i - w]);
        if (x < w - 1 && lab[i - w + 1]) ns.push(lab[i - w + 1]);
      }
      if (x > 0 && lab[i - 1]) ns.push(lab[i - 1]);
      if (!ns.length) { parent.push(nxt); lab[i] = nxt++; continue; }
      m = Math.min(...ns.map(find));
      lab[i] = m;
      for (const v of ns) { const rv = find(v); if (rv !== m) parent[Math.max(rv, m)] = Math.min(rv, m); }
    }
  }
  const root = new Map<number, number>();
  const area: number[] = [], sum: number[] = [], minX: number[] = [], minY: number[] = [], maxX: number[] = [], maxY: number[] = [];
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      if (!lab[i]) continue;
      const r = find(lab[i]);
      let k = root.get(r);
      if (k === undefined) { k = area.length; root.set(r, k); area.push(0); sum.push(0); minX.push(x); minY.push(y); maxX.push(x); maxY.push(y); }
      lab[i] = k + 1;
      area[k]++; sum[k] += q[i];
      if (x < minX[k]) minX[k] = x; if (x > maxX[k]) maxX[k] = x;
      if (y < minY[k]) minY[k] = y; if (y > maxY[k]) maxY[k] = y;
    }
  }
  return { lab, area, sum, box: area.map((_, k) => [minX[k], minY[k], maxX[k] - minX[k] + 1, maxY[k] - minY[k] + 1] as [number, number, number, number]) };
}

export interface MapStats { features: Omit<Features, 'bits_per_pixel' | 'log_bpp' | 'p99_x_log_bpp' | 'sharpness'>; s2: Float64Array; blobs: { box: [number, number, number, number]; area: number; mean: number; strength: number }[] }

export function mapFeatures(t: TraceMap): MapStats {
  const { q, hs: h, ws: w } = t;
  const a = Float64Array.from(q);
  const s2 = blur(a, h, w, 2);
  const s6 = blur(a, h, w, 6);
  const sorted = Float64Array.from(a).sort();
  let over = 0, sum = 0, m2 = -Infinity, m6 = -Infinity;
  for (let i = 0; i < a.length; i++) { if (a[i] > 0.8) over++; sum += a[i]; if (s2[i] > m2) m2 = s2[i]; if (s6[i] > m6) m6 = s6[i]; }
  const mask = new Uint8Array(a.length);
  for (let i = 0; i < a.length; i++) mask[i] = s2[i] > 0.6 ? 1 : 0;
  const cc = components(mask, q, h, w);
  const blobs = cc.area.map((ar, k) => {
    const area = ar / a.length;
    const mean = cc.sum[k] / Math.max(1, ar);
    return { box: cc.box[k], area, mean, strength: mean * Math.sqrt(area) };
  });
  let best = { strength: 0, area: 0, mean: 0 };
  for (const b of blobs) if (b.strength > best.strength) best = b;
  return {
    s2,
    blobs: blobs.sort((x, y) => y.strength - x.strength),
    features: {
      p99: percentileSorted(sorted, 99), p999: percentileSorted(sorted, 99.9), area_over_0_8: over / a.length, mean: sum / a.length,
      smooth_max_s2: m2, smooth_max_s6: m6, blob_strength: best.strength, blob_area: best.area, blob_mean: best.mean,
      n_blobs: blobs.filter((b) => b.area >= 0.0005).length,
    },
  };
}

/** Variance of the 4-neighbour Laplacian of OpenCV's integer luma, with mirrored edges. */
export function sharpness(rgba: Uint8ClampedArray, w: number, h: number): number {
  const y = new Float32Array(w * h);
  for (let i = 0, j = 0; i < y.length; i++, j += 4) y[i] = (rgba[j] * 4899 + rgba[j + 1] * 9617 + rgba[j + 2] * 1868 + 8192) >> 14;
  const at = (yy: number, xx: number) => y[(yy < 0 ? -yy : yy >= h ? 2 * (h - 1) - yy : yy) * w + (xx < 0 ? -xx : xx >= w ? 2 * (w - 1) - xx : xx)];
  let s = 0, s2 = 0;
  const n = w * h;
  for (let r = 0; r < h; r++) {
    const inner = r > 0 && r < h - 1;
    for (let c = 0; c < w; c++) {
      const i = r * w + c;
      const v = inner && c > 0 && c < w - 1
        ? y[i - w] + y[i + w] + y[i - 1] + y[i + 1] - 4 * y[i]
        : at(r - 1, c) + at(r + 1, c) + at(r, c - 1) + at(r, c + 1) - 4 * y[i];
      s += v; s2 += v * v;
    }
  }
  const mean = s / n;
  return s2 / n - mean * mean;
}

export function imageFeatures(ms: MapStats, px: Pixels, fileBytes: number): Features {
  const bpp = (fileBytes * 8) / (px.width * px.height);
  const lb = Math.log(bpp + 1e-3);
  return { ...ms.features, bits_per_pixel: bpp, log_bpp: lb, p99_x_log_bpp: ms.features.p99 * lb, sharpness: sharpness(px.rgba, px.width, px.height) };
}

function standardised(f: Features, W: GroupWeights): number[] {
  return DETECTOR.weights.features.map((name, i) => (f[name as keyof Features] - W.mean[i]) / W.scale[i]);
}

/** The model's score in logit units, and each feature's share of it (a path decomposition for trees). */
function score(f: Features, W: GroupWeights): { z: number; push: number[] } {
  const z = standardised(f, W);
  const push = z.map(() => 0);
  if (W.model === 'trees' && W.trees) {
    let s = W.base ?? 0;
    for (const t of W.trees) {
      let i = 0;
      s += t.e[0];
      while (!t.leaf[i]) {
        const j = z[t.f[i]] <= t.t[i] ? t.l[i] : t.r[i];
        push[t.f[i]] += t.e[j] - t.e[i];
        s += t.e[j] - t.e[i];
        i = j;
      }
    }
    return { z: s, push };
  }
  let s = W.intercept ?? 0;
  z.forEach((v, i) => { push[i] = v * (W.coef?.[i] ?? 0); s += push[i]; });
  return { z: s, push };
}

export function probability(f: Features, group: DetGroup = 'camera'): number {
  return 1 / (1 + Math.exp(-score(f, weightsFor(group)).z));
}

/** Each feature's push towards "AI" (positive) or "camera original" (negative), in logit units. */
export function contributions(f: Features, group: DetGroup = 'camera'): { name: string; value: number; push: number }[] {
  const { push } = score(f, weightsFor(group));
  return DETECTOR.weights.features.map((name, i) => ({ name, value: f[name as keyof Features], push: push[i] }));
}

/* ---------------- region map ---------------- */

export type Label = 'ai' | 'mixed' | 'original';
export const RED_AT = 0.6;
export const GREEN_BELOW = 0.2;
const MIN_AREA = 0.0005;

export interface RegionOut {
  png: string; heat: string;
  redFraction: number; greenFraction: number; yellowFraction: number;
  areas: { box: [number, number, number, number]; areaFraction: number; meanProbability: number; status: 'ai_or_edited' | 'possible' }[];
  heldBack: 'original' | 'mixed' | null;
  qHist: number[];
}

/** Draws a map made on the stored (unrotated) pixels the way the photo is displayed. */
function oriented(src: OffscreenCanvas, orientation: number, maxSide = 1024): string {
  const swap = orientation >= 5 && orientation <= 8;
  const W = swap ? src.height : src.width, H = swap ? src.width : src.height;
  const k = Math.min(1, maxSide / Math.max(W, H));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(W * k));
  c.height = Math.max(1, Math.round(H * k));
  const ctx = c.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  ctx.scale(k, k);
  switch (orientation) {
    case 2: ctx.transform(-1, 0, 0, 1, src.width, 0); break;
    case 3: ctx.transform(-1, 0, 0, -1, src.width, src.height); break;
    case 4: ctx.transform(1, 0, 0, -1, 0, src.height); break;
    case 5: ctx.transform(0, 1, 1, 0, 0, 0); break;
    case 6: ctx.transform(0, 1, -1, 0, src.height, 0); break;
    case 7: ctx.transform(0, -1, -1, 0, src.height, src.width); break;
    case 8: ctx.transform(0, -1, 1, 0, 0, src.width); break;
    default: break;
  }
  ctx.drawImage(src, 0, 0);
  return c.toDataURL('image/png');
}

/** Same colours and rules as the backend's region map: red only when the verdict says AI. */
export function regionMap(t: TraceMap, ms: MapStats, label: Label, orientation: number): RegionOut {
  const { hs: h, ws: w, q } = t;
  const s2 = ms.s2;
  const n = h * w;
  const lab = new Uint8Array(n); // 0 original, 1 uncertain, 2 ai
  for (let i = 0; i < n; i++) lab[i] = s2[i] >= RED_AT ? 2 : s2[i] <= GREEN_BELOW ? 0 : 1;
  const mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = lab[i] === 2 ? 1 : 0;
  const cc = components(mask, q, h, w);
  const areas: RegionOut['areas'] = [];
  const keep = new Uint8Array(cc.area.length);
  cc.area.forEach((ar, k) => {
    if (ar / n < MIN_AREA) return;
    keep[k] = 1;
    const [x, y, bw, bh] = cc.box[k];
    areas.push({ box: [x * STRIDE, y * STRIDE, bw * STRIDE, bh * STRIDE], areaFraction: ar / n, meanProbability: cc.sum[k] / ar, status: label === 'ai' ? 'ai_or_edited' : 'possible' });
  });
  for (let i = 0; i < n; i++) if (lab[i] === 2 && (!cc.lab[i] || !keep[cc.lab[i] - 1] || label !== 'ai')) lab[i] = 1;
  areas.sort((a, b) => b.areaFraction - a.areaFraction);
  // paint
  const c = new OffscreenCanvas(w, h);
  const ctx = c.getContext('2d')!;
  const img = ctx.createImageData(w, h);
  const d = img.data;
  let red = 0, green = 0;
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    if (lab[i] === 2) {
      red++;
      const edge = (i % w > 0 && lab[i - 1] !== 2) || (i % w < w - 1 && lab[i + 1] !== 2) || (i >= w && lab[i - w] !== 2) || (i < n - w && lab[i + w] !== 2);
      if (edge) { d[o] = 255; d[o + 1] = 255; d[o + 2] = 255; d[o + 3] = 255; }
      else { d[o] = 230; d[o + 1] = 30; d[o + 2] = 50; d[o + 3] = 110 + 120 * Math.min(1, Math.max(0, q[i])); }
    } else if (lab[i] === 0) { green++; d[o] = 40; d[o + 1] = 200; d[o + 2] = 120; d[o + 3] = 45; }
    else { d[o] = 250; d[o + 1] = 200; d[o + 2] = 60; d[o + 3] = 60 + (s2[i] >= RED_AT ? 70 : 0); }
  }
  ctx.putImageData(img, 0, 0);
  // heat map of the raw TraceNet probability (dark → crimson → white)
  const hc = new OffscreenCanvas(w, h);
  const hctx = hc.getContext('2d')!;
  const him = hctx.createImageData(w, h);
  const hd = him.data;
  const qHist = new Array(20).fill(0);
  for (let i = 0; i < n; i++) {
    const v = Math.min(1, Math.max(0, q[i]));
    qHist[Math.min(19, Math.floor(v * 20))]++;
    const o = i * 4;
    hd[o] = Math.round(255 * Math.min(1, v * 1.6));
    hd[o + 1] = Math.round(255 * Math.max(0, v - 0.55) * 2.2);
    hd[o + 2] = Math.round(255 * Math.max(0, v - 0.75) * 4 * 0.9 + 40 * (1 - v));
    hd[o + 3] = Math.round(70 + 185 * v);
  }
  hctx.putImageData(him, 0, 0);
  return {
    png: oriented(c, orientation), heat: oriented(hc, orientation),
    redFraction: red / n, greenFraction: green / n, yellowFraction: 1 - (red + green) / n,
    areas: areas.slice(0, 20),
    heldBack: label === 'original' ? 'original' : label === 'mixed' ? 'mixed' : null,
    qHist: qHist.map((x) => x / n),
  };
}

/* ---------------- one call for the pipeline ---------------- */

export interface TraceResult {
  probability: number;
  label: Label;
  thresholds: { no_ai_below: number; ai_above: number };
  /** which fitted model decided: camera files, or shared copies with no camera metadata */
  group: DetGroup;
  /** compression outside the range the detector was measured on, so no verdict is given */
  outsideRange?: boolean;
  features: Features;
  contributions: { name: string; value: number; push: number }[];
  regions: Omit<RegionOut, 'png' | 'heat'>;
  maps: { regions: string; tracenet: string };
  width: number; height: number; orientation: number; rawDecode: boolean;
  ms: number; workers: number; tiles: number;
}

export async function detectV3(px: Pixels, fileBytes: number, onProgress?: (done: number, total: number) => void, signal?: AbortSignal): Promise<TraceResult> {
  const t0 = performance.now();
  const t = await traceMap(px, onProgress, signal);
  const ms = mapFeatures(t);
  const f = imageFeatures(ms, px, fileBytes);
  const group: DetGroup = px.cameraMake ? 'camera' : 'shared';
  const p = probability(f, group);
  const W = weightsFor(group);
  // A file compressed unlike anything in calibration (a PNG, a TIFF, a very heavy JPEG) gets no verdict:
  // the model has never been measured there and can be confidently wrong (a genuine PNG scored 100%).
  const [lo, hi] = W.bpp_range ?? [0, Infinity];
  const outsideRange = !(f.bits_per_pixel >= lo && f.bits_per_pixel <= hi);
  const label: Label = outsideRange ? 'mixed' : p >= W.t_high ? 'ai' : p <= W.t_low ? 'original' : 'mixed';
  const reg = regionMap(t, ms, label, px.orientation);
  const { png, heat, ...regions } = reg;
  return {
    probability: p, label, thresholds: { no_ai_below: W.t_low, ai_above: W.t_high }, group, outsideRange, features: f, contributions: contributions(f, group),
    regions, maps: { regions: png, tracenet: heat },
    width: px.width, height: px.height, orientation: px.orientation, rawDecode: px.raw,
    ms: Math.round(performance.now() - t0), workers: t.workers, tiles: t.tiles,
  };
}
