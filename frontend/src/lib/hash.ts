import SparkMD5 from 'spark-md5';

export interface FileHashes {
  sha256: string;
  md5: string;
  /** for hash lists that use SHA-1, such as the NIST NSRL */
  sha1: string;
}

const CHUNK = 2 * 1024 * 1024; // 2 MB slices so the progress bar moves smoothly

export function toHex(buf: ArrayBuffer): string {
  return Array.from(new Uint8Array(buf), (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function sha256Hex(data: ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data;
  return toHex(await crypto.subtle.digest('SHA-256', bytes));
}

/**
 * Hash a file the moment it lands. SHA-256 comes from the browser's own
 * Web Crypto API; MD5 (not offered by Web Crypto) is computed incrementally
 * with spark-md5. onProgress receives 0..1.
 */
export async function hashFile(file: Blob, onProgress?: (p: number) => void): Promise<FileHashes> {
  const md5 = new SparkMD5.ArrayBuffer();
  const parts: Uint8Array[] = [];
  let read = 0;
  for (let offset = 0; offset < file.size; offset += CHUNK) {
    const slice = await file.slice(offset, offset + CHUNK).arrayBuffer();
    md5.append(slice);
    parts.push(new Uint8Array(slice));
    read += slice.byteLength;
    onProgress?.(Math.min(0.95, read / Math.max(1, file.size)));
    // yield to the browser so the UI can paint the progress
    await new Promise((r) => setTimeout(r, 0));
  }
  const whole = new Uint8Array(read);
  let pos = 0;
  for (const p of parts) { whole.set(p, pos); pos += p.byteLength; }
  const sha256 = await sha256Hex(whole.buffer);
  const sha1 = toHex(await crypto.subtle.digest('SHA-1', whole.buffer));
  onProgress?.(1);
  return { sha256, md5: md5.end(), sha1 };
}
