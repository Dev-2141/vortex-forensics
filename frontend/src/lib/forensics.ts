/** Decoding and thumbnails. The checks themselves live in pixels.ts and analysis.ts. */

import { decodeHeif, heifBrand } from './heif';

export interface Decoded {
  width: number;
  height: number;
  bitmap: ImageBitmap;
  /** how the pixels were obtained: the browser's own decoder, or libheif for HEIC */
  decoder: 'browser' | 'libheif';
}

export async function decodeImage(file: Blob): Promise<Decoded> {
  const head = new Uint8Array(await file.slice(0, 256).arrayBuffer());
  if (heifBrand(head)) {
    const h = await decodeHeif(new Uint8Array(await file.arrayBuffer()));
    return { width: h.width, height: h.height, bitmap: h.bitmap, decoder: 'libheif' };
  }
  const bitmap = await createImageBitmap(file);
  return { width: bitmap.width, height: bitmap.height, bitmap, decoder: 'browser' };
}

export function thumbnail(bitmap: ImageBitmap, maxSide = 360, quality = 0.8): string {
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bitmap.width * scale));
  c.height = Math.max(1, Math.round(bitmap.height * scale));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(bitmap, 0, 0, c.width, c.height);
  return c.toDataURL('image/jpeg', quality);
}
