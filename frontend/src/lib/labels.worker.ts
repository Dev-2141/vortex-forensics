/// <reference lib="webworker" />
/**
 * Reads text in the corners of a picture with PP-OCRv4 (the same detection and recognition models
 * the backend's RapidOCR uses, Apache-2.0), run with onnxruntime-web. The models (15 MB) are
 * fetched from /models/ the first time a picture is checked and then come from the browser cache.
 *
 * Detection: the crop is scaled so its short side is DET_MIN px (a multiple of 32), the network
 * gives a text-probability map, pixels above 0.3 are grouped into boxes (axis-aligned DB
 * post-processing: AI labels are printed straight), boxes with a mean probability under 0.5 are
 * dropped and the rest grown by area x 1.6 / perimeter, as PaddleOCR does.
 * Recognition: each box is scaled to 48 px high and decoded greedily (CTC).
 * backend/scripts/eval_labels.py is a line-for-line Python copy used to measure it.
 */
import * as ort from 'onnxruntime-web/wasm';

const DET_MIN = 480;
let models: Promise<{ det: ort.InferenceSession; rec: ort.InferenceSession; keys: string[] }> | null = null;

function open(base: string) {
  if (!models) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    const opt: ort.InferenceSession.SessionOptions = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    const get = (f: string) => fetch(base + f).then((r) => {
      if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`);
      return r;
    });
    models = Promise.all([
      get('ppocr_v4_det.onnx').then((r) => r.arrayBuffer()).then((b) => ort.InferenceSession.create(new Uint8Array(b), opt)),
      get('ppocr_v4_rec.onnx').then((r) => r.arrayBuffer()).then((b) => ort.InferenceSession.create(new Uint8Array(b), opt)),
      get('ppocr_v4_keys.json').then((r) => r.json() as Promise<string[]>),
    ]).then(([det, rec, keys]) => ({ det, rec, keys }));
    models.catch(() => { models = null; });
  }
  return models;
}

/** bilinear resize of an RGBA crop to w x h, as normalised BGR planes ((x/255 - 0.5) / 0.5) */
function toTensor(bmp: ImageBitmap | OffscreenCanvas, sx: number, sy: number, sw: number, sh: number, w: number, h: number): Float32Array {
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  g.drawImage(bmp, sx, sy, sw, sh, 0, 0, w, h);
  const px = g.getImageData(0, 0, w, h).data;
  const n = w * h;
  const out = new Float32Array(3 * n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    out[i] = px[j + 2] / 127.5 - 1;
    out[n + i] = px[j + 1] / 127.5 - 1;
    out[2 * n + i] = px[j] / 127.5 - 1;
  }
  return out;
}

interface Box { x0: number; y0: number; x1: number; y1: number }

function boxes(p: Float32Array, pw: number, ph: number, cw: number, ch: number): Box[] {
  // threshold and 2x2 dilation (cv2.dilate with a 2x2 kernel reaches one pixel up and left)
  const raw = new Uint8Array(pw * ph);
  for (let i = 0; i < raw.length; i++) raw[i] = p[i] > 0.3 ? 1 : 0;
  const bm = new Uint8Array(pw * ph);
  for (let y = 0; y < ph; y++) {
    for (let x = 0; x < pw; x++) {
      const i = y * pw + x;
      bm[i] = raw[i] | (x + 1 < pw ? raw[i + 1] : 0) | (y + 1 < ph ? raw[i + pw] : 0) | (x + 1 < pw && y + 1 < ph ? raw[i + pw + 1] : 0);
    }
  }
  // 8-connected components
  const lab = new Int32Array(pw * ph);
  const stack: number[] = [];
  const out: Box[] = [];
  let next = 0;
  for (let s = 0; s < bm.length; s++) {
    if (!bm[s] || lab[s]) continue;
    next++;
    lab[s] = next;
    stack.push(s);
    let x0 = pw, y0 = ph, x1 = -1, y1 = -1, sum = 0, cnt = 0;
    while (stack.length) {
      const i = stack.pop()!;
      const x = i % pw, y = (i - x) / pw;
      if (x < x0) x0 = x;
      if (x > x1) x1 = x;
      if (y < y0) y0 = y;
      if (y > y1) y1 = y;
      sum += p[i];
      cnt++;
      for (let dy = -1; dy <= 1; dy++) {
        const yy = y + dy;
        if (yy < 0 || yy >= ph) continue;
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx;
          if (xx < 0 || xx >= pw) continue;
          const j = yy * pw + xx;
          if (bm[j] && !lab[j]) { lab[j] = next; stack.push(j); }
        }
      }
    }
    const bw = x1 - x0 + 1, bh = y1 - y0 + 1;
    if (Math.min(bw, bh) < 3 || sum / cnt < 0.5) continue;
    const d = (bw * bh * 1.6) / (2 * (bw + bh));
    const sx = cw / pw, sy = ch / ph;
    const b = {
      x0: Math.max(0, Math.floor((x0 - d) * sx)), y0: Math.max(0, Math.floor((y0 - d) * sy)),
      x1: Math.min(cw, Math.ceil((x0 + bw + d) * sx)), y1: Math.min(ch, Math.ceil((y0 + bh + d) * sy)),
    };
    if (b.x1 - b.x0 >= 4 && b.y1 - b.y0 >= 4) out.push(b);
  }
  return out;
}

export interface LabelJob { id: number; base: string; crops: { name: string; bitmap: ImageBitmap }[] }
export interface LabelText { where: string; text: string; confidence: number; box: Box }
export interface LabelDone { id: number; texts?: LabelText[]; ms?: number; error?: string }

self.onmessage = async (ev: MessageEvent<LabelJob>) => {
  const { id, base, crops } = ev.data;
  const t0 = performance.now();
  try {
    const { det, rec, keys } = await open(base);
    const texts: LabelText[] = [];
    for (const { name, bitmap } of crops) {
      const cw = bitmap.width, ch = bitmap.height;
      const r = DET_MIN / Math.min(cw, ch);
      const ph = Math.max(32, Math.round((ch * r) / 32) * 32), pw = Math.max(32, Math.round((cw * r) / 32) * 32);
      const o = await det.run({ x: new ort.Tensor('float32', toTensor(bitmap, 0, 0, cw, ch, pw, ph), [1, 3, ph, pw]) });
      const prob = Object.values(o)[0].data as Float32Array;
      for (const b of boxes(prob, pw, ph, cw, ch)) {
        const bw = b.x1 - b.x0, bh = b.y1 - b.y0;
        const W = Math.min(1600, Math.max(1, Math.ceil((48 * bw) / bh)));
        const ro = await rec.run({ x: new ort.Tensor('float32', toTensor(bitmap, b.x0, b.y0, bw, bh, W, 48), [1, 3, 48, W]) });
        const t = Object.values(ro)[0];
        const [, T, C] = t.dims as number[];
        const d = t.data as Float32Array;
        let s = '', last = 0, ps = 0, np = 0;
        for (let k = 0; k < T; k++) {
          let best = 0, bp = -1;
          for (let c = 0; c < C; c++) if (d[k * C + c] > bp) { bp = d[k * C + c]; best = c; }
          if (best !== 0 && best !== last) { s += keys[best] ?? ''; ps += bp; np++; }
          last = best;
        }
        const conf = np ? ps / np : 0;
        if (s && conf >= 0.5) texts.push({ where: name, text: s.slice(0, 80), confidence: Math.round(conf * 1000) / 1000, box: b });
      }
      bitmap.close();
    }
    (self as unknown as Worker).postMessage({ id, texts, ms: Math.round(performance.now() - t0) } satisfies LabelDone);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: String(e) } satisfies LabelDone);
  }
};
