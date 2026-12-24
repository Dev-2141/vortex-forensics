/// <reference lib="webworker" />
/** Runs the double-JPEG grid tests (dq.ts), the invisible-watermark reader (watermark.ts) and the face check (faces.ts) off the main thread, at full resolution. */
import { analyseGrid } from './dq';
import { readWatermark } from './watermark';
import { findAndCompare } from './faces';

self.onmessage = async (ev: MessageEvent<{ rgba: Uint8ClampedArray; w: number; h: number; lumaQ?: number[]; cascadeUrl: string }>) => {
  const { rgba, w, h, lumaQ, cascadeUrl } = ev.data;
  try {
    const wm = readWatermark(rgba, w, h);
    const y = new Float32Array(w * h);
    for (let i = 0, j = 0; i < y.length; i++, j += 4) y[i] = 0.299 * rgba[j] + 0.587 * rgba[j + 1] + 0.114 * rgba[j + 2];
    const grid = analyseGrid(y, w, h, lumaQ);
    const faces = await findAndCompare(y, w, h, cascadeUrl).catch((e) => ({ faces: [], analysedAt: '', ms: 0, error: String(e) }));
    (self as unknown as Worker).postMessage({ ok: { grid, wm, faces } });
  } catch (e) {
    (self as unknown as Worker).postMessage({ error: String(e) });
  }
};
