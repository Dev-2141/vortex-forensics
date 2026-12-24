/**
 * Faces in the picture, and a comparison of each face with the frame around it.
 *
 * Faces are found with OpenCV's frontal-face Haar cascade (Viola & Jones 2001, Lienhart & Maydt 2002;
 * haarcascade_frontalface_default, Intel License, public/models/HAAR_LICENSE.txt), evaluated here the way
 * OpenCV does: an image pyramid, a 24 × 24 window normalised by its contrast, then overlapping detections
 * grouped. Only faces seen from the front, larger than about 1/30 of the picture's long side, are found.
 *
 * Face-swap tools generate the new face at a low resolution (128 to 256 px is common) and paste it back,
 * so a swapped face is often softer than the hair, ears and background around it. For each face this
 * measures fine detail (mean absolute Laplacian) inside an ellipse on the face and in a ring around it.
 * Measured on 23 emulated swaps (backend/scripts/make_face_swaps.py, 46 pictures with WhatsApp copies):
 * a face below 0.4 of its surroundings was 9 of 41 swapped faces found, and 2 of 158 genuine faces.
 */

export interface Face {
  x: number; y: number; w: number; h: number;
  /** fine detail inside the face over the ring around it (1 = alike) */
  detailRatio: number;
  /** detections that agreed on this face */
  votes: number;
}

export interface FacesOut { faces: Face[]; analysedAt: string; ms: number; error?: string }

/** a face below this share of its surroundings' fine detail is shown as a weak lead */
export const SOFT_FACE = 0.4;

interface Cascade { w: number; h: number; stages: [number, [number, number, number, number][]][]; features: number[][][] }

let cascadeP: Promise<Cascade> | null = null;
export function loadCascade(url: string): Promise<Cascade> {
  cascadeP ??= fetch(url).then((r) => { if (!r.ok) throw new Error(`face model ${r.status}`); return r.json(); });
  cascadeP.catch(() => { cascadeP = null; });
  return cascadeP;
}

function integral(y: Float32Array, w: number, h: number) {
  const W = w + 1;
  const s = new Float64Array(W * (h + 1)), q = new Float64Array(W * (h + 1));
  for (let yy = 0; yy < h; yy++) {
    let rs = 0, rq = 0;
    for (let x = 0; x < w; x++) {
      const v = y[yy * w + x];
      rs += v; rq += v * v;
      s[(yy + 1) * W + x + 1] = s[yy * W + x + 1] + rs;
      q[(yy + 1) * W + x + 1] = q[yy * W + x + 1] + rq;
    }
  }
  return { s, q, W };
}

/** the cascade as flat arrays for one integral-image width: per weak classifier its threshold and leaves, per rect its four corner offsets */
const flatCache = new Map<string, ReturnType<typeof buildFlat>>();
function flat(c: Cascade, W: number) {
  const key = `${W}`;
  let f = flatCache.get(key);
  if (!f || f.c !== c) { f = buildFlat(c, W); flatCache.set(key, f); if (flatCache.size > 64) flatCache.delete(flatCache.keys().next().value!); }
  return f;
}
function buildFlat(c: Cascade, W: number) {
  const weak = c.stages.flatMap(([, ws]) => ws);
  const stageN = Int32Array.from(c.stages.map(([, ws]) => ws.length));
  const stageTh = Float64Array.from(c.stages.map(([t]) => t));
  const th = Float64Array.from(weak.map((x) => x[1])), left = Float64Array.from(weak.map((x) => x[2])), right = Float64Array.from(weak.map((x) => x[3]));
  const rectStart = new Int32Array(weak.length + 1);
  const off: number[] = [], wt: number[] = [];
  weak.forEach((x, i) => {
    rectStart[i] = wt.length;
    for (const [rx, ry, rw, rh, w] of c.features[x[0]]) {
      // top-left, top-right, bottom-left, bottom-right, relative to the window's top-left
      off.push(ry * W + rx, ry * W + rx + rw, (ry + rh) * W + rx, (ry + rh) * W + rx + rw);
      wt.push(w);
    }
  });
  rectStart[weak.length] = wt.length;
  // corner offsets relative to the first corner, so the inner loop adds one base
  const o = Int32Array.from(off);
  for (let r = 0; r < wt.length; r++) { const a = o[r * 4]; o[r * 4 + 1] -= a; o[r * 4 + 2] -= a; o[r * 4 + 3] -= a; }
  return { c, stageN, stageTh, th, left, right, rectStart, off: o, wt: Float64Array.from(wt) };
}

function resize(y: Float32Array, w: number, h: number, nw: number, nh: number): Float32Array {
  // area average, as OpenCV's INTER_AREA does for shrinking
  const out = new Float32Array(nw * nh);
  const fx = w / nw, fy = h / nh;
  for (let j = 0; j < nh; j++) {
    const y0 = Math.floor(j * fy), y1 = Math.max(y0 + 1, Math.floor((j + 1) * fy));
    for (let i = 0; i < nw; i++) {
      const x0 = Math.floor(i * fx), x1 = Math.max(x0 + 1, Math.floor((i + 1) * fx));
      let s = 0;
      for (let yy = y0; yy < y1; yy++) for (let x = x0; x < x1; x++) s += y[yy * w + x];
      out[j * nw + i] = s / ((y1 - y0) * (x1 - x0));
    }
  }
  return out;
}

export function detectFaces(y: Float32Array, w: number, h: number, c: Cascade, opts = { scaleFactor: 1.1, minNeighbors: 3 }): { x: number; y: number; w: number; h: number; votes: number }[] {
  const raw: { x: number; y: number; w: number; h: number }[] = [];
  const WW = c.w, WH = c.h, normArea = (WW - 2) * (WH - 2);
  for (let f = 1; ; f *= opts.scaleFactor) {
    const sw = Math.round(w / f), sh = Math.round(h / f);
    if (sw < WW + 2 || sh < WH + 2) break;
    const img = f === 1 ? y : resize(y, w, h, sw, sh);
    const { s, q, W } = integral(img, sw, sh);
    const sum = (x: number, yy: number, rw: number, rh: number) => s[(yy + rh) * W + x + rw] - s[yy * W + x + rw] - s[(yy + rh) * W + x] + s[yy * W + x];
    const F = flat(c, W);
    const step = f > 2 ? 1 : 2;
    for (let yy = 0; yy + WH <= sh; yy += step) {
      for (let x = 0; x + WW <= sw; x += step) {
        const base = yy * W + x;
        const vs = sum(x + 1, yy + 1, WW - 2, WH - 2);
        const vq = q[(yy + 1 + WH - 2) * W + x + 1 + WW - 2] - q[(yy + 1) * W + x + 1 + WW - 2] - q[(yy + 1 + WH - 2) * W + x + 1] + q[(yy + 1) * W + x + 1];
        let nf = normArea * vq - vs * vs;
        nf = nf > 0 ? Math.sqrt(nf) : 1;
        let ok = true, k = 0;
        for (let si = 0; si < F.stageN.length; si++) {
          let acc = 0;
          const end = k + F.stageN[si];
          for (; k < end; k++) {
            let val = 0;
            const r0 = F.rectStart[k], r1 = F.rectStart[k + 1];
            for (let r = r0; r < r1; r++) {
              const o = base + F.off[r * 4];
              val += F.wt[r] * (s[o + F.off[r * 4 + 3]] - s[o + F.off[r * 4 + 1]] - s[o + F.off[r * 4 + 2]] + s[o]);
            }
            acc += val < F.th[k] * nf ? F.left[k] : F.right[k];
          }
          if (acc < F.stageTh[si]) { ok = false; break; }
        }
        if (ok) raw.push({ x: x * f, y: yy * f, w: WW * f, h: WH * f });
      }
    }
  }
  // group overlapping detections (OpenCV groupRectangles, eps 0.2)
  const n = raw.length, parent = raw.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const a = raw[i], b = raw[j];
    const d = 0.2 * (Math.min(a.w, b.w) + Math.min(a.h, b.h)) * 0.5;
    if (Math.abs(a.x - b.x) <= d && Math.abs(a.y - b.y) <= d && Math.abs(a.x + a.w - b.x - b.w) <= d && Math.abs(a.y + a.h - b.y - b.h) <= d) parent[find(i)] = find(j);
  }
  const groups = new Map<number, { x: number; y: number; w: number; h: number; n: number }>();
  raw.forEach((r, i) => {
    const k = find(i);
    const g = groups.get(k) ?? { x: 0, y: 0, w: 0, h: 0, n: 0 };
    g.x += r.x; g.y += r.y; g.w += r.w; g.h += r.h; g.n++;
    groups.set(k, g);
  });
  let out = [...groups.values()].filter((g) => g.n > opts.minNeighbors).map((g) => ({ x: g.x / g.n, y: g.y / g.n, w: g.w / g.n, h: g.h / g.n, votes: g.n }));
  // drop a detection inside a bigger one
  out = out.filter((a) => !out.some((b) => b !== a && b.w > a.w && a.x >= b.x - 0.2 * b.w && a.y >= b.y - 0.2 * b.h && a.x + a.w <= b.x + 1.2 * b.w && a.y + a.h <= b.y + 1.2 * b.h && b.votes >= a.votes));
  return out.sort((a, b) => b.w - a.w);
}

/** detail and grain inside each face against the ring around it, at full resolution */
export function compareFaces(y: Float32Array, w: number, h: number, boxes: { x: number; y: number; w: number; h: number; votes: number }[]): Face[] {
  return boxes.map((b) => {
    const cx = b.x + b.w / 2, cy = b.y + b.h * 0.55;
    const ax = b.w * 0.36, ay = b.h * 0.46;        // the face itself
    const rx = b.w * 0.95, ry = b.h * 1.05;        // outer edge of the ring (hair, ears, background)
    const x0 = Math.max(1, Math.floor(cx - rx)), x1 = Math.min(w - 2, Math.ceil(cx + rx));
    const y0 = Math.max(1, Math.floor(cy - ry)), y1 = Math.min(h - 2, Math.ceil(cy + ry));
    const inD: number[] = [], outD: number[] = [];
    const stride = Math.max(1, Math.floor(Math.sqrt(((x1 - x0) * (y1 - y0)) / 60000)));
    for (let yy = y0; yy < y1; yy += stride) for (let x = x0; x < x1; x += stride) {
      const e1 = ((x - cx) / ax) ** 2 + ((yy - cy) / ay) ** 2;
      const e2 = ((x - cx) / rx) ** 2 + ((yy - cy) / ry) ** 2;
      const inside = e1 <= 1, ring = e1 > 1.6 && e2 <= 1;
      if (!inside && !ring) continue;
      const i = yy * w + x;
      const lap = Math.abs(4 * y[i] - y[i - 1] - y[i + 1] - y[i - w] - y[i + w]);
      if (inside) inD.push(lap); else outD.push(lap);
    }
    const mean = (a: number[]) => a.reduce((s, v) => s + v, 0) / Math.max(1, a.length);
    return {
      x: b.x, y: b.y, w: b.w, h: b.h, votes: b.votes,
      detailRatio: mean(inD) / Math.max(1e-6, mean(outD)),
    };
  });
}

/** both steps on a full-resolution picture: faces found on a copy at most 800 px across, compared at full size */
export async function findAndCompare(y: Float32Array, w: number, h: number, cascadeUrl: string): Promise<FacesOut> {
  const t0 = performance.now();
  const c = await loadCascade(cascadeUrl);
  const s = Math.min(1, 800 / Math.max(w, h));
  const sw = Math.round(w * s), sh = Math.round(h * s);
  const small = s < 1 ? resize(y, w, h, sw, sh) : y;
  const boxes = detectFaces(small, sw, sh, c).map((b) => ({ ...b, x: b.x / s, y: b.y / s, w: b.w / s, h: b.h / s }));
  return { faces: compareFaces(y, w, h, boxes), analysedAt: `faces found at ${sw}×${sh}, compared at ${w}×${h}`, ms: Math.round(performance.now() - t0) };
}
