/**
 * Perceptual hash for finding the same picture across cases: a re-saved copy, a WhatsApp copy, a lightly
 * edited version or the original of an edit.
 *
 * pHash (after Zauner 2010): the picture's luminance averaged into 32 × 32 cells, a 2-D DCT, and the 8 × 8
 * lowest frequencies (without the DC term) compared with their median: 63 bits. Two pictures are compared
 * by how many bits differ (Hamming distance). The averaging is done here, not by a resizer, so the hash is
 * the same in every browser and in Node.
 * Threshold and rates: docs/evaluation.md (similar pictures).
 */

export const PHASH_SIMILAR = 10;   // at most this many bits differ: shown as the same picture
export const PHASH_RELATED = 16;   // up to this: shown as possibly related

function cells(y: Float32Array, w: number, h: number, n = 32): Float64Array {
  const out = new Float64Array(n * n);
  const cnt = new Float64Array(n * n);
  for (let yy = 0; yy < h; yy++) {
    const cy = Math.min(n - 1, ((yy * n) / h) | 0);
    for (let x = 0; x < w; x++) {
      const k = cy * n + Math.min(n - 1, ((x * n) / w) | 0);
      out[k] += y[yy * w + x];
      cnt[k]++;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] /= cnt[i] || 1;
  return out;
}

/** 63-bit hash as 16 hex digits (the top bit is always 0) */
export function phash(y: Float32Array, w: number, h: number): string {
  return hashCells(cells(y, w, h, 32));
}

/**
 * The hash of the picture as it is and turned a quarter, a half and three quarters, so a copy saved
 * sideways (a phone photo whose rotation flag was lost) still matches.
 */
export function phashTurns(y: Float32Array, w: number, h: number): string[] {
  const N = 32;
  let a = cells(y, w, h, N);
  const out: string[] = [];
  for (let t = 0; t < 4; t++) {
    out.push(hashCells(a));
    const b = new Float64Array(N * N);
    for (let r = 0; r < N; r++) for (let c = 0; c < N; c++) b[c * N + (N - 1 - r)] = a[r * N + c]; // clockwise
    a = b;
  }
  return out;
}

/** smallest distance between a picture's hash and any turn of another's */
export function turnDistance(a: string, turns: string[]): number {
  return Math.min(...turns.map((t) => hamming(a, t)));
}

function hashCells(a: Float64Array): string {
  const N = 32;
  const cos = new Float64Array(8 * N);
  for (let u = 0; u < 8; u++) for (let x = 0; x < N; x++) cos[u * N + x] = Math.cos(((2 * x + 1) * u * Math.PI) / (2 * N));
  const rows = new Float64Array(N * 8);
  for (let r = 0; r < N; r++) for (let u = 0; u < 8; u++) { let s = 0; for (let x = 0; x < N; x++) s += cos[u * N + x] * a[r * N + x]; rows[r * 8 + u] = s; }
  const d = new Float64Array(64);
  for (let v = 0; v < 8; v++) for (let u = 0; u < 8; u++) { let s = 0; for (let r = 0; r < N; r++) s += cos[v * N + r] * rows[r * 8 + u]; d[v * 8 + u] = s; }
  const ac = Array.from(d).slice(1);
  const med = [...ac].sort((p, q) => p - q)[31];
  let hi = 0, lo = 0;
  ac.forEach((v, i) => {
    if (v <= med) return;
    if (i < 31) hi |= 1 << i; else lo |= 1 << (i - 31);
  });
  return (hi >>> 0).toString(16).padStart(8, '0') + (lo >>> 0).toString(16).padStart(8, '0');
}

export function hamming(a: string, b: string): number {
  if (a.length !== 16 || b.length !== 16) return 64;
  let d = 0;
  for (let i = 0; i < 16; i += 8) {
    let x = (parseInt(a.slice(i, i + 8), 16) ^ parseInt(b.slice(i, i + 8), 16)) >>> 0;
    while (x) { d += x & 1; x >>>= 1; }
  }
  return d;
}
