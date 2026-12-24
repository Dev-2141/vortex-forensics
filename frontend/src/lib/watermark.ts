/**
 * Invisible AI watermark reader for the open watermark that Stable Diffusion's reference code writes.
 *
 * The open-source `invisible-watermark` library (MIT) hides bits in the U colour channel: one Haar wavelet
 * step, then 4 × 4 blocks of the low band, where the largest value after the block's first is moved onto a
 * grid of step 36 (bit 1 in the upper half of a step, 0 in the lower). Despite the method's name
 * ("dwtDct"), the library's code applies no DCT to the blocks, and this reader follows the code. Stable Diffusion's own scripts and the diffusers
 * pipelines for SDXL use it with fixed messages, so a picture saved straight from those tools carries one:
 *   SD 1.x  "StableDiffusionV1" (136 bits)    SD 2.x  "SDV2" (32 bits)
 *   SDXL    a fixed 48-bit pattern (diffusers passes RGB where the library expects BGR, so it is read both ways)
 * This reads the bits back and counts how many agree with each message. On a picture without the mark the
 * bits are coin flips, so the chance of the agreement asked for here is below one in ten million.
 *
 * Other generators (Google SynthID, Meta, OpenAI, Adobe) use closed watermarks that only their makers can
 * read. The mark does not survive resizing or cropping off the 4-pixel grid; JPEG saves weaken it.
 */

export interface WatermarkHit {
  /** which known message was found */
  name: string;
  /** bits that agree, out of the message length */
  agree: number;
  bits: number;
  /** probability of that much agreement on a picture with no mark */
  chance: number;
  /** colour order it was found in */
  order: 'rgb' | 'bgr';
}

export interface WatermarkOut {
  hits: WatermarkHit[];
  /** the best agreement for each message, found or not, for the record */
  best: { name: string; agree: number; bits: number }[];
  analysedAt: string;
  ms: number;
}

const bitsOf = (s: string) => Array.from(new TextEncoder().encode(s)).flatMap((b) => Array.from({ length: 8 }, (_, i) => (b >> (7 - i)) & 1));
const SDXL = '101100111110110010010000011110111011000110011110'.split('').map(Number);
export const MESSAGES: { name: string; bits: number[]; need: number }[] = [
  { name: 'Stable Diffusion XL (diffusers)', bits: SDXL, need: 44 },
  { name: 'Stable Diffusion 1.x ("StableDiffusionV1")', bits: bitsOf('StableDiffusionV1'), need: 110 },
  { name: 'Stable Diffusion 2.x ("SDV2")', bits: bitsOf('SDV2'), need: 30 },
];

/** P(X >= k) for X ~ Binomial(n, 1/2) */
export function tail(n: number, k: number): number {
  let p = 0;
  let c = 1; // C(n, 0)
  for (let i = 0; i <= n; i++) {
    if (i >= k) p += c;
    c = (c * (n - i)) / (i + 1);
  }
  return p / 2 ** n;
}

/**
 * Per-block bit scores of the dwtDct method: 1 where the block's largest value (after its first) sits in the upper
 * half of its step of 36, in the order the encoder assigns message bits (row by row).
 */
function blockBits(rgba: Uint8ClampedArray, w: number, h: number, order: 'rgb' | 'bgr'): Uint8Array {
  const W = (w >> 2) << 2, H = (h >> 2) << 2;
  const cw = W >> 1, chh = H >> 1;
  // the U channel the way OpenCV computes it from what it believes is BGR, rounded to 8 bits as cvtColor does
  const ca = new Float32Array(cw * chh);
  const u = (i: number) => {
    const r = order === 'bgr' ? rgba[i] : rgba[i + 2]; // the channel OpenCV takes as blue
    const b = order === 'bgr' ? rgba[i + 2] : rgba[i];
    const y = 0.299 * b + 0.587 * rgba[i + 1] + 0.114 * r;
    return Math.min(255, Math.max(0, Math.round((r - y) * 0.492 + 128)));
  };
  for (let yy = 0; yy < chh; yy++) for (let xx = 0; xx < cw; xx++) {
    const i0 = ((2 * yy) * w + 2 * xx) * 4, i1 = i0 + 4, i2 = i0 + w * 4, i3 = i2 + 4;
    ca[yy * cw + xx] = (u(i0) + u(i1) + u(i2) + u(i3)) / 2; // Haar approximation band (pywt scaling)
  }
  const bw = cw >> 2, bh = chh >> 2;
  const out = new Uint8Array(bw * bh);
  const d = new Float64Array(16);
  for (let by = 0; by < bh; by++) for (let bx = 0; bx < bw; bx++) {
    for (let r = 0; r < 4; r++) for (let c = 0; c < 4; c++) d[r * 4 + c] = ca[(by * 4 + r) * cw + bx * 4 + c];
    let pos = 1;
    for (let i = 2; i < 16; i++) if (Math.abs(d[i]) > Math.abs(d[pos])) pos = i;
    const v = Math.abs(d[pos]);
    out[by * bw + bx] = v % 36 > 18 ? 1 : 0;
  }
  return out;
}

export function readWatermark(rgba: Uint8ClampedArray, w: number, h: number): WatermarkOut {
  const t0 = performance.now();
  const hits: WatermarkHit[] = [];
  const best = MESSAGES.map((m) => ({ name: m.name, agree: 0, bits: m.bits.length }));
  if (w >= 64 && h >= 64) {
    for (const order of ['rgb', 'bgr'] as const) {
      const bb = blockBits(rgba, w, h, order);
      MESSAGES.forEach((m, mi) => {
        const L = m.bits.length;
        const ones = new Float64Array(L), n = new Float64Array(L);
        for (let i = 0; i < bb.length; i++) { ones[i % L] += bb[i]; n[i % L]++; }
        let agree = 0;
        for (let k = 0; k < L; k++) if ((n[k] ? ones[k] / n[k] : 0.5) * 255 > 127 ? m.bits[k] === 1 : m.bits[k] === 0) agree++;
        if (agree > best[mi].agree) best[mi].agree = agree;
        if (agree >= m.need && !hits.some((x) => x.name === m.name)) hits.push({ name: m.name, agree, bits: L, chance: tail(L, agree), order });
      });
    }
  }
  return { hits, best, analysedAt: `${w}×${h} (full resolution)`, ms: Math.round(performance.now() - t0) };
}
