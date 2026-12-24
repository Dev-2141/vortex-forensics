/// <reference lib="webworker" />
/**
 * Runs Vortex TraceNet (exported to ONNX from backend/vortex/weights/tracenet.pt) on one
 * tile at a time with onnxruntime-web (WebAssembly). Several of these workers run side by
 * side, one tile each, so a 12 MP photo finishes in seconds rather than a minute.
 */
import * as ort from 'onnxruntime-web/wasm';
// The model (150 KB) is inlined into this worker as a data URL, so the app is plain JS, CSS and WebAssembly.
import MODEL_URL from '../assets/tracenet.onnx?url&inline';

let session: Promise<ort.InferenceSession> | null = null;

function open() {
  if (!session) {
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.proxy = false;
    session = fetch(MODEL_URL).then((r) => r.arrayBuffer()).then((b) =>
      ort.InferenceSession.create(new Uint8Array(b), { executionProviders: ['wasm'], graphOptimizationLevel: 'all' }));
  }
  return session;
}

export interface TileJob { id: number; base: string; w: number; h: number; rgba: ArrayBuffer }
export interface TileDone { id: number; prob?: Float32Array; ph?: number; pw?: number; error?: string }

self.onmessage = async (ev: MessageEvent<TileJob>) => {
  const { id, w, h, rgba } = ev.data;
  try {
    const s = await open();
    const px = new Uint8ClampedArray(rgba);
    const n = w * h;
    const chw = new Float32Array(3 * n);
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      chw[i] = px[j];
      chw[n + i] = px[j + 1];
      chw[2 * n + i] = px[j + 2];
    }
    const out = await s.run({ image: new ort.Tensor('float32', chw, [1, 3, h, w]) });
    const t = out.prob ?? Object.values(out)[0];
    const dims = t.dims;
    const prob = new Float32Array(t.data as Float32Array);
    const msg: TileDone = { id, prob, ph: dims[dims.length - 2], pw: dims[dims.length - 1] };
    (self as unknown as Worker).postMessage(msg, [prob.buffer]);
  } catch (e) {
    (self as unknown as Worker).postMessage({ id, error: String(e) } satisfies TileDone);
  }
};
