/// <reference lib="webworker" />
/** Runs the copy-move search (copymove.ts) off the main thread, so the other checks and the AI detector's tiles keep going. */
import { findCopyMove } from './copymove';

self.onmessage = (ev: MessageEvent<{ y: Float32Array; w: number; h: number }>) => {
  const { y, w, h } = ev.data;
  try {
    const r = findCopyMove(y, w, h);
    (self as unknown as Worker).postMessage({ ok: r }, r.matchMask ? [r.matchMask.buffer] : []);
  } catch (e) {
    (self as unknown as Worker).postMessage({ error: String(e) });
  }
};
