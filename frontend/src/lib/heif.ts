/**
 * HEIC / HEIF support. Phones (every iPhone since iOS 11, many Samsung, Xiaomi,
 * Vivo and Oppo models) save photos as HEIC: HEVC-compressed pictures inside an
 * ISO base media (MP4-style) container. Chrome, Edge and Firefox cannot decode
 * HEVC stills, so the pixel checks need their own decoder. libheif (LGPL-3.0)
 * compiled to WebAssembly is loaded only when a HEIC file arrives.
 */

const HEIF_BRANDS = ['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'mif1', 'msf1', 'mif2', 'heif'];

export function heifBrand(b: Uint8Array): string | null {
  if (b.length < 16) return null;
  const s = String.fromCharCode(...b.subarray(4, 8));
  if (s !== 'ftyp') return null;
  const major = String.fromCharCode(...b.subarray(8, 12));
  if (major === 'avif' || major === 'avis') return null;
  const size = Math.min(b.length, ((b[0] << 24) >>> 0) + (b[1] << 16) + (b[2] << 8) + b[3]);
  const brands = [major];
  for (let o = 16; o + 4 <= size; o += 4) brands.push(String.fromCharCode(...b.subarray(o, o + 4)));
  return brands.some((x) => HEIF_BRANDS.includes(x)) ? major : null;
}

export const HEIF_NAME = /\.(heic|heif|hif)$/i;
export const HEIF_MIME = ['image/heic', 'image/heif', 'image/heic-sequence', 'image/heif-sequence'];

interface HeifImage {
  get_width(): number;
  get_height(): number;
  display(img: { data: Uint8ClampedArray; width: number; height: number }, cb: (d: unknown) => void): void;
  free?(): void;
}
interface LibHeif { HeifDecoder: new () => { decode(b: Uint8Array): HeifImage[] } }

let lib: Promise<LibHeif> | null = null;
function load(): Promise<LibHeif> {
  if (!lib) {
    lib = import('libheif-js/libheif-wasm/libheif-bundle.mjs').then(async (m) => {
      const made = (m as unknown as { default: () => LibHeif | Promise<LibHeif> }).default();
      const l = await made;
      const ready = (l as unknown as { ready?: Promise<unknown> }).ready;
      if (ready) await ready;
      return l;
    });
    lib.catch(() => { lib = null; });
  }
  return lib;
}

export interface HeifDecoded {
  bitmap: ImageBitmap;
  width: number;
  height: number;
  images: number; // top-level images in the file (most phones store one; bursts and live photos more)
}

/** Decodes the primary image, with the file's rotation and mirroring applied as a phone gallery shows it. */
export async function decodeHeif(bytes: Uint8Array): Promise<HeifDecoded> {
  const l = await load();
  const dec = new l.HeifDecoder();
  const imgs = dec.decode(bytes);
  if (!imgs.length) throw new Error('No image found inside the HEIC file');
  const im = imgs[0];
  const width = im.get_width();
  const height = im.get_height();
  const data = new ImageData(width, height);
  await new Promise<void>((res, rej) => im.display(data, (d) => (d ? res() : rej(new Error('The HEVC picture could not be decoded')))));
  const bitmap = await createImageBitmap(data);
  for (const i of imgs) i.free?.();
  return { bitmap, width, height, images: imgs.length };
}
