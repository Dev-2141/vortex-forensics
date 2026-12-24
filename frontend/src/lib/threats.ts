/**
 * Hidden-threat scan, running in this browser. A line-by-line port of the Vortex
 * backend's backend/vortex/threats/scan.py and stego.py, so the app finds the same
 * things with or without the backend.
 *
 * Reads bytes only. Nothing found is ever decoded into code, executed, opened,
 * decompressed without a size cap, or fetched.
 */
import type { Pixels } from './tracenet';

export type Severity = 'info' | 'low' | 'medium' | 'high' | 'critical';
export const SEVERITY_RANK: Record<Severity, number> = { info: 0, low: 1, medium: 2, high: 3, critical: 4 };

export interface Finding { id: string; severity: Severity; title: string; detail: string; offset?: number; length?: number; evidence?: string }

export interface StegoOut {
  method: string;
  indicators: string[];
  verdict: string;
  caveat: string;
  channels?: Record<string, { chi_p: (number | null)[]; rs: number | null }>;
  coefficientChi?: (number | null)[];
  f5?: number;
  lsbHead?: string;
}

export interface ThreatReport {
  overall: 'clean' | Severity;
  counts: Record<Severity, number>;
  fileType: string;
  stats: { size: number; entropy: number; appended?: number; segments?: number; scans?: number; pixelsPerByte?: number; pngChunks?: number; entropyProfile: number[] };
  findings: Finding[];
  stego?: StegoOut;
  note: string;
}

/* ---------------- helpers ---------------- */

const enc = (s: string) => Uint8Array.from(s, (c) => c.charCodeAt(0));
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; };

function startsWith(d: Uint8Array, sig: Uint8Array, at = 0) {
  if (at + sig.length > d.length) return false;
  for (let i = 0; i < sig.length; i++) if (d[at + i] !== sig[i]) return false;
  return true;
}

function find(d: Uint8Array, sig: Uint8Array, from = 0): number {
  const n = d.length - sig.length;
  const f = sig[0];
  for (let i = Math.max(0, from); i <= n; i++) {
    if (d[i] !== f) continue;
    let ok = true;
    for (let j = 1; j < sig.length; j++) if (d[i + j] !== sig[j]) { ok = false; break; }
    if (ok) return i;
  }
  return -1;
}

function rfind(d: Uint8Array, byte: number): number {
  for (let i = d.length - 1; i >= 0; i--) if (d[i] === byte) return i;
  return -1;
}

export function entropy(b: Uint8Array): number {
  const n = Math.min(b.length, 1_000_000);
  if (!n) return 0;
  const c = new Float64Array(256);
  for (let i = 0; i < n; i++) c[b[i]]++;
  let e = 0;
  for (let i = 0; i < 256; i++) if (c[i]) { const p = c[i] / n; e -= p * Math.log2(p); }
  return e;
}

/** Python's unicode_escape view of the first n bytes, safe to show. */
function esc(b: Uint8Array, n = 80): string {
  let s = '';
  for (let i = 0; i < Math.min(n, b.length); i++) {
    const c = b[i];
    if (c === 92) s += '\\\\';
    else if (c === 9) s += '\\t';
    else if (c === 10) s += '\\n';
    else if (c === 13) s += '\\r';
    else if (c >= 32 && c < 127) s += String.fromCharCode(c);
    else s += `\\x${c.toString(16).padStart(2, '0')}`;
  }
  return s.slice(0, n * 4);
}

const MAGIC: [string, string][] = [
  ['\xff\xd8\xff', 'JPEG'], ['\x89PNG\r\n\x1a\n', 'PNG'], ['GIF87a', 'GIF'], ['GIF89a', 'GIF'],
  ['RIFF', 'RIFF'], ['II*\x00', 'TIFF'], ['MM\x00*', 'TIFF'], ['BM', 'BMP'], ['\x00\x00\x00\x0cjP  ', 'JPEG2000'],
];

export function sniff(d: Uint8Array): string {
  for (const [sig, name] of MAGIC) {
    if (startsWith(d, enc(sig))) {
      if (name === 'RIFF') return latin1(d.subarray(8, 12)) === 'WEBP' ? 'WEBP' : 'RIFF';
      return name;
    }
  }
  if (latin1(d.subarray(4, 8)) === 'ftyp') {
    const brand = latin1(d.subarray(8, 12));
    if (['heic', 'heix', 'mif1', 'msf1', 'hevc', 'heim', 'heis', 'avif', 'avis'].includes(brand)) return 'HEIF/AVIF';
    return `ISO-BMFF (${brand})`;
  }
  const head = latin1(d.subarray(0, 512)).trimStart().toLowerCase();
  if (head.startsWith('<svg') || head.includes('<svg')) return 'SVG';
  return 'unknown';
}

export const EMBEDDED: [string, string, Severity][] = [
  ['PK\x03\x04', 'ZIP archive (also JAR, DOCX, APK)', 'high'],
  ['%PDF-', 'PDF document', 'high'],
  ['\x7fELF', 'Linux ELF executable', 'critical'],
  ['\xcf\xfa\xed\xfe', 'macOS Mach-O executable', 'critical'],
  ['\xca\xfe\xba\xbe', 'Java class or Mach-O fat binary', 'high'],
  ['Rar!\x1a\x07', 'RAR archive', 'high'],
  ['7z\xbc\xaf\x27\x1c', '7-Zip archive', 'high'],
  ['\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1', 'Microsoft Office (OLE) document', 'high'],
  ['\x1f\x8b\x08', 'GZIP stream', 'medium'],
  ['MSCF\x00\x00\x00\x00', 'Windows cabinet archive', 'high'],
];

// Python bytes regexes, rewritten for latin1 strings ((?i) becomes the i flag)
const TEXT_PATTERNS: [RegExp, string, Severity][] = [
  [/<script[\s>]/g, 'HTML script tag', 'high'],
  [/javascript:/g, 'javascript: URL', 'high'],
  [/<\?php/g, 'PHP code', 'critical'],
  [/<%[@=]?\s/g, 'server-side template code', 'high'],
  [/\beval\s*\(/g, 'eval() call', 'medium'],
  [/document\.(cookie|write)/g, 'browser DOM access', 'high'],
  [/powershell(\.exe)?\s+-/gi, 'PowerShell command line', 'critical'],
  [/-enc(odedcommand)?\s+[A-Za-z0-9+/=]{20,}/gi, 'PowerShell encoded command', 'critical'],
  [/cmd(\.exe)?\s+\/c\s/gi, 'Windows shell command', 'critical'],
  [/#!\/(usr\/)?bin\/(ba|z)?sh/g, 'Unix shell script', 'high'],
  [/\b(curl|wget)\s+(-\w+\s+)*https?:\/\//gi, 'download command', 'high'],
  [/push\s+graphic-context/gi, 'ImageMagick MVG payload (ImageTragick)', 'critical'],
  [/<image\s+authenticate=|msl:/gi, 'ImageMagick MSL payload', 'critical'],
  [/\bunion\s+select\b|'\s*or\s+'1'\s*=\s*'1/gi, 'SQL injection string', 'medium'],
  [/\.\.\/\.\.\//g, 'path traversal sequence', 'medium'],
  [/%n%n|%s%s%s%s/g, 'format-string attack pattern', 'medium'],
  [/<!ENTITY/gi, 'XML entity declaration (XXE)', 'high'],
];
const URL_RE = /\b(?:https?|ftp|file|smb):\/\/[\x21-\x7e]{4,200}/gi;
const B64_RE = /[A-Za-z0-9+/]{240,}={0,2}/g;
const BENIGN_URL_HOSTS = ['ns.adobe.com', 'www.w3.org', 'purl.org', 'iptc.org', 'cv.iptc.org', 'ns.google.com',
  'www.metadataworkinggroup.com', 'ns.microsoft.com', 'c2pa.org', 'cipa.jp', 'www.npes.org',
  'schemas.microsoft.com', 'www.apple.com', 'ns.apple.com', 'www.iec.ch', 'color.org',
  'www.color.org', 'ns.useplus.org', 'creativecommons.org', 'contentauthenticity.org',
  'xmp.gettyimages.com', 'pdf.ns.adobe.com', 'crs.adobe.com', 'meta.com'];

/* ---------------- JPEG marker walk (mirror of backend/vortex/jpegparse.py) ---------------- */

const SOF = new Set([0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb]);
const MARKER_NAMES: Record<number, string> = { 0xd8: 'SOI', 0xd9: 'EOI', 0xda: 'SOS', 0xdb: 'DQT', 0xc4: 'DHT', 0xdd: 'DRI', 0xfe: 'COM', 0xcc: 'DAC', 0xdc: 'DNL', 0xde: 'DHP', 0xdf: 'EXP' };
export const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21,
  28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61,
  54, 47, 55, 62, 63];
const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29,
  51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121,
  120, 101, 72, 92, 95, 98, 112, 100, 103, 99];

interface JSeg { marker: number; name: string; offset: number; length: number; ident: string }
interface JStruct { segments: JSeg[]; sof: { width: number; height: number } | null; dqt: Record<number, number[]>; scans: number; eoi: number | null; problems: string[]; appIdents: string[] }

function ident(p: Uint8Array): string {
  const end = p.indexOf(0);
  if (end > 0 && end <= 40) return latin1(p.subarray(0, end));
  return latin1(p.subarray(0, 12));
}

export function parseJpeg(d: Uint8Array, maxSegments = 4000): JStruct {
  const s: JStruct = { segments: [], sof: null, dqt: {}, scans: 0, eoi: null, problems: [], appIdents: [] };
  const n = d.length;
  if (n < 4 || d[0] !== 0xff || d[1] !== 0xd8) { s.problems.push('does not start with a JPEG SOI marker'); return s; }
  s.segments.push({ marker: 0xd8, name: 'SOI', offset: 0, length: 0, ident: '' });
  let i = 2;
  while (i < n && s.segments.length < maxSegments) {
    if (d[i] !== 0xff) { s.problems.push(`expected a marker at offset ${i}, found 0x${d[i].toString(16).padStart(2, '0')}`); break; }
    while (i < n && d[i] === 0xff) i++;
    if (i >= n) break;
    const m = d[i];
    const mo = i - 1;
    i++;
    if (m === 0xd9) { s.segments.push({ marker: m, name: 'EOI', offset: mo, length: 0, ident: '' }); s.eoi = mo; break; }
    if ((m >= 0xd0 && m <= 0xd7) || m === 0x01) { s.segments.push({ marker: m, name: m === 1 ? 'TEM' : `RST${m - 0xd0}`, offset: mo, length: 0, ident: '' }); continue; }
    if (i + 2 > n) { s.problems.push('truncated segment length'); break; }
    const ln = (d[i] << 8) | d[i + 1];
    if (ln < 2 || i + ln > n) { s.problems.push(`segment 0x${m.toString(16).padStart(2, '0')} at ${mo} declares length ${ln} beyond the end of the file`); break; }
    const payload = d.subarray(i + 2, i + ln);
    const name = MARKER_NAMES[m] ?? (m >= 0xe0 && m <= 0xef ? `APP${m - 0xe0}` : SOF.has(m) ? `SOF${m - 0xc0}` : `0x${m.toString(16).toUpperCase()}`);
    const seg: JSeg = { marker: m, name, offset: mo, length: ln, ident: '' };
    if (m >= 0xe0 && m <= 0xef) {
      seg.ident = ident(payload);
      s.appIdents.push(`${name}:${seg.ident}`);
    } else if (SOF.has(m)) {
      if (payload.length >= 6) {
        s.sof = { height: (payload[1] << 8) | payload[2], width: (payload[3] << 8) | payload[4] };
        if (!s.sof.width || !s.sof.height) s.problems.push('frame header declares a zero dimension');
      } else s.problems.push('frame header too short');
    } else if (m === 0xdb) {
      let p = 0;
      while (p < payload.length) {
        const pq = payload[p] >> 4, tq = payload[p] & 15;
        const size = pq ? 128 : 64;
        const vals = payload.subarray(p + 1, p + 1 + size);
        if (vals.length < size) { s.problems.push('truncated quantization table'); break; }
        const tab: number[] = [];
        for (let k = 0; k < 64; k++) tab.push(pq ? (vals[2 * k] << 8) | vals[2 * k + 1] : vals[k]);
        if (tab.includes(0)) s.problems.push(`quantization table ${tq} contains a zero (invalid; can crash decoders)`);
        s.dqt[tq] = tab;
        p += 1 + size;
      }
    }
    s.segments.push(seg);
    i += ln;
    if (m === 0xda) {
      s.scans++;
      while (i < n - 1) {
        if (d[i] === 0xff && d[i + 1] !== 0x00 && !(d[i + 1] >= 0xd0 && d[i + 1] <= 0xd7) && d[i + 1] !== 0xff) break;
        i++;
      }
      if (i >= n - 1) { s.problems.push('entropy-coded data runs to the end of the file with no EOI marker'); break; }
    }
  }
  if (s.eoi === null) s.problems.push('no EOI end marker');
  return s;
}

export function zigzagToNatural(z: number[]): number[] {
  const nat = new Array(64).fill(0);
  z.slice(0, 64).forEach((v, i) => { nat[ZIGZAG[i]] = v; });
  return nat;
}

export function estimateQuality(lumaNat: number[]): number {
  let best = 1, err = Infinity;
  for (let q = 1; q <= 100; q++) {
    const scale = q < 50 ? 5000 / q : 200 - 2 * q;
    let e = 0;
    for (let k = 0; k < 64; k++) { const t = Math.max(1, Math.min(255, Math.floor((STD_LUMA[k] * scale + 50) / 100))); e += (t - lumaNat[k]) ** 2; }
    if (e < err) { err = e; best = q; }
  }
  return best;
}

/* ---------------- the scan ---------------- */

type MetaRange = [number, number, string];

function region(i: number, imageEnd: number | null, meta: MetaRange[]): string {
  if (imageEnd !== null && i >= imageEnd) return 'after the image end marker';
  for (const [a, b, name] of meta) if (a <= i && i < b) return `inside ${name}`;
  return 'inside the image data';
}

function validZip(d: Uint8Array, i: number) {
  if (i + 30 > d.length) return false;
  const dv = new DataView(d.buffer, d.byteOffset);
  const ver = dv.getUint16(i + 4, true), method = dv.getUint16(i + 8, true);
  const nlen = dv.getUint16(i + 26, true), xlen = dv.getUint16(i + 28, true);
  return ver <= 63 && [0, 8, 9, 12, 14, 93, 95, 98, 99].includes(method) && nlen > 0 && nlen < 1024 && xlen < 65535 && i + 30 + nlen <= d.length;
}

function validPe(d: Uint8Array, i: number) {
  if (i + 64 > d.length) return false;
  const off = new DataView(d.buffer, d.byteOffset).getUint32(i + 60, true);
  return off > 0 && off < 4096 && startsWith(d, enc('PE\x00\x00'), i + off);
}

const crcTable = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
function crc32(parts: Uint8Array[]): number { let c = 0xffffffff; for (const p of parts) for (let i = 0; i < p.length; i++) c = crcTable[(c ^ p[i]) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; }

function base64Head(s: string): Uint8Array {
  const t = s.slice(0, Math.floor(s.length / 4) * 4).slice(0, 4096);
  try { return Uint8Array.from(atob(t), (c) => c.charCodeAt(0)); } catch { return new Uint8Array(0); }
}

/** at least 24 of the 32 characters after the match (or before it, at the end of a text) are printable ASCII */
export function textAround(s: string, at: number, len: number): boolean {
  const printable = (a: number, b: number) => {
    let p = 0;
    for (let i = Math.max(0, a); i < Math.min(s.length, b); i++) { const c = s.charCodeAt(i); if ((c >= 32 && c < 127) || c === 9 || c === 10 || c === 13) p++; }
    return p;
  };
  return printable(at + len, at + len + 32) >= 24 || printable(at - 32, at) >= 24;
}

export function scanBytes(data: Uint8Array, filename?: string): ThreatReport {
  const findings: Finding[] = [];
  const add = (id: string, severity: Severity, title: string, detail: string, extra: Partial<Finding> = {}) => findings.push({ id, severity, title, detail, ...extra });
  const n = data.length;
  const ft = sniff(data);
  const stats: ThreatReport['stats'] = { size: n, entropy: Math.round(entropy(data) * 1000) / 1000, entropyProfile: [] };
  // entropy across the file in 64 slices, for the graph
  const slices = Math.min(64, Math.max(1, Math.floor(n / 512)));
  for (let k = 0; k < slices; k++) stats.entropyProfile.push(Math.round(entropy(data.subarray(Math.floor((k * n) / slices), Math.floor(((k + 1) * n) / slices))) * 100) / 100);

  const ext = filename && filename.includes('.') ? filename.split('.').pop()!.toLowerCase() : null;
  const extMap: Record<string, string> = { jpg: 'JPEG', jpeg: 'JPEG', jfif: 'JPEG', png: 'PNG', gif: 'GIF', webp: 'WEBP', tif: 'TIFF', tiff: 'TIFF', bmp: 'BMP', heic: 'HEIF/AVIF', heif: 'HEIF/AVIF', avif: 'HEIF/AVIF' };
  if (ext && extMap[ext] && extMap[ext] !== ft) add('type_mismatch', 'medium', 'File extension does not match its content', `Named .${ext} but the bytes are ${ft}. Spoofed extensions are used to slip files past filters.`);
  if (ft === 'SVG') add('svg', 'high', 'SVG image', 'SVG files can carry scripts and external references; Vortex does not render them.');
  if (ft === 'unknown') add('unknown_type', 'high', 'Not a recognised image format', `First bytes: ${esc(data.subarray(0, 16))}`);

  let imageEnd: number | null = null;
  const meta: MetaRange[] = [];
  let st: JStruct | null = null;

  const reportTrailer = (end: number, known: string | null) => {
    const tail = data.subarray(end);
    let k = 0; while (k < tail.length && tail[k] === 0) k++;
    const kind = sniff(tail.subarray(k));
    const ent = entropy(tail);
    stats.appended = tail.length;
    if (known) { add('appended_known', 'info', 'Data after the image end marker (known format)', `${tail.length} bytes: ${known}.`, { offset: end, length: tail.length }); return; }
    // Measured on 154 camera originals (Dec 2026): cameras put a second JPEG (a preview or a full-size copy) right
    // after the main picture, and older cameras pad files with zeros followed by leftover memory-card data. Both
    // are noted, not alarmed; executables, archives and scripts in that data are still reported on their own.
    const soi = find(tail.subarray(0, 64), new Uint8Array([0xff, 0xd8, 0xff]));
    if (soi >= 0) { add('appended_jpeg', 'low', 'A second JPEG picture after the main one', `${tail.length} bytes starting with a JPEG at +${soi}. Many cameras store a preview or a full-size copy here; it can also hide a picture, so open it if it matters.`, { offset: end, length: tail.length, evidence: esc(tail.subarray(0, 48)) }); return; }
    if (k >= 128) { add('appended_padding', 'low', 'Zero padding after the image, then leftover data', `${tail.length} bytes: ${k} zero bytes, then ${tail.length - k} bytes of other data. Older cameras fill files to a fixed size and can leave old memory-card data there.`, { offset: end, length: tail.length, evidence: esc(tail.subarray(k, k + 48)) }); return; }
    const sev: Severity = tail.length > 64 ? 'high' : 'medium';
    let detail = ent > 7.5 && tail.length > 1024
      ? `${tail.length} bytes of high-entropy data (${ent.toFixed(2)} bits/byte): encrypted or compressed hidden content`
      : `${tail.length} bytes, entropy ${ent.toFixed(2)} bits/byte`;
    if (kind !== 'unknown') detail += `; starts with a ${kind} header`;
    add('appended_data', sev, 'Hidden data after the image end marker', `${detail}. Image viewers ignore it.`, { offset: end, length: tail.length, evidence: esc(tail.subarray(0, 48)) });
  };

  if (ft === 'JPEG') {
    st = parseJpeg(data);
    stats.segments = st.segments.length;
    stats.scans = st.scans;
    for (const seg of st.segments) if (seg.length) meta.push([seg.offset, seg.offset + 2 + seg.length, `${seg.name} ${seg.ident}`.trim()]);
    for (const p of st.problems) add('jpeg_structure', p.includes('beyond') || p.includes('zero') ? 'high' : 'medium', 'Malformed JPEG structure', p);
    if (st.scans > 64) add('jpeg_scans', 'high', 'Excessive progressive scans', `${st.scans} scans; crafted progressive JPEGs with hundreds of scans are a known decoder DoS.`);
    if (st.sof && st.sof.width * st.sof.height > 0) {
      const ratio = (st.sof.width * st.sof.height) / Math.max(n, 1);
      stats.pixelsPerByte = Math.round(ratio * 10) / 10;
      if (ratio > 2000) add('bomb', 'high', 'Decompression bomb shape', `Declares ${st.sof.width}x${st.sof.height} pixels from only ${n} bytes.`);
    }
    if (st.eoi !== null) {
      imageEnd = st.eoi + 2;
      if (imageEnd < n) {
        const tail = data.subarray(imageEnd);
        const head200k = latin1(data.subarray(0, 200_000));
        let known: string | null = null;
        let z = 0; while (z < tail.length && tail[z] === 0) z++;
        const mpf = st.appIdents.some((a) => a.startsWith('APP2:MPF'));
        if (mpf && tail[z] === 0xff && tail[z + 1] === 0xd8 && tail[z + 2] === 0xff) known = 'secondary images declared by the Multi-Picture Format (CIPA DC-007), used by phones for depth and previews';
        else if (latin1(tail.subarray(0, 64)).includes('ftyp') && /MicroVideo|Container:Directory|MotionPhoto/.test(head200k)) known = 'Google/Android Motion Photo video declared in XMP';
        else if (latin1(tail.subarray(Math.max(0, tail.length - 4))) === 'SEFT' || latin1(tail.subarray(Math.max(0, tail.length - 4096))).includes('SEFH')) known = 'Samsung camera trailer (SEFT), written by Samsung phones';
        else if (/FocusShot_Meta|Image_UTC_Data|MCC_Data/.test(latin1(tail.subarray(0, 65536)))) known = 'Samsung camera data (focus and capture records), written by Samsung phones';
        else if (tail.every((b) => b === 0 || b === 0xff || b === 0x20 || b === 13 || b === 10 || b === 9) || (tail.filter((b) => b !== 0 && b !== 0xff).length <= 2 && tail[tail.length - 1] === 0xd9)) known = 'padding only';
        reportTrailer(imageEnd, known);
      }
    }
  } else if (ft === 'PNG') {
    let i = 8, chunks = 0, idat = 0, end: number | null = null, w = 0, h = 0;
    const dv = new DataView(data.buffer, data.byteOffset);
    while (i + 8 <= n && chunks < 100_000) {
      const ln = dv.getUint32(i), typ = data.subarray(i + 4, i + 8), t = latin1(typ);
      if (i + 12 + ln > n) { add('png_chunk', 'high', 'Malformed PNG', `chunk ${esc(typ)} at ${i} runs past the end of the file`); break; }
      const body = data.subarray(i + 8, i + 8 + ln);
      if (crc32([typ, body]) !== dv.getUint32(i + 8 + ln)) add('png_crc', 'medium', 'PNG checksum error', `chunk ${esc(typ)} at ${i} has a bad CRC`, { offset: i });
      if (t === 'IHDR' && ln >= 8) { w = dv.getUint32(i + 8); h = dv.getUint32(i + 12); }
      if (['tEXt', 'iTXt', 'zTXt', 'eXIf', 'iCCP'].includes(t)) meta.push([i, i + 12 + ln, t]);
      if (t === 'IDAT') idat++;
      if (!(typ[0] & 0x20) && !['IHDR', 'PLTE', 'IDAT', 'IEND'].includes(t)) add('png_critical', 'medium', 'Unknown critical PNG chunk', `${esc(typ)} at ${i}`, { offset: i });
      chunks++;
      i += 12 + ln;
      if (t === 'IEND') { end = i; break; }
    }
    stats.pngChunks = chunks;
    void idat;
    if (w && h && (w * h) / Math.max(n, 1) > 5000) add('bomb', 'high', 'Decompression bomb shape', `Declares ${w}x${h} pixels from only ${n} bytes.`);
    if (end === null) add('png_end', 'medium', 'No IEND chunk', 'The PNG has no proper end marker.');
    else if (end < n) reportTrailer(end, null);
    imageEnd = end;
  } else if (ft === 'GIF') {
    const k = rfind(data, 0x3b);
    imageEnd = k > 0 ? k + 1 : null;
    if (imageEnd && imageEnd < n) reportTrailer(imageEnd, null);
  } else if (ft === 'WEBP' && n >= 12) {
    const riff = new DataView(data.buffer, data.byteOffset).getUint32(4, true) + 8;
    imageEnd = riff;
    if (riff > n) add('riff_size', 'medium', 'Malformed WebP', `RIFF header declares ${riff} bytes, file has ${n}.`);
    else if (riff < n) reportTrailer(riff, null);
  }

  /* embedded files and polyglots */
  for (const [sigS, name, sev] of EMBEDDED) {
    const sig = enc(sigS);
    let i = find(data, sig, startsWith(data, sig) ? 1 : 0);
    let hits = 0;
    while (i >= 0 && hits < 5) {
      const ok = sigS === 'PK\x03\x04' ? validZip(data, i) : true;
      if (ok) {
        const where = region(i, imageEnd, meta);
        let s2: Severity = where.includes('after') || where.includes('inside APP') || where.includes('inside COM') ? sev : SEVERITY_RANK[sev] >= 3 ? 'medium' : 'low';
        if (sigS === '\x1f\x8b\x08' && !where.includes('after')) s2 = 'low';
        add('embedded_file', s2, `Embedded ${name}`, `Signature found ${where}.`, { offset: i, evidence: esc(data.subarray(i, i + 24)) });
        hits++;
      }
      i = find(data, sig, i + 1);
    }
  }
  {
    const mz = enc('MZ');
    let i = find(data, mz), seen = 0;
    while (i >= 0 && seen < 3) {
      if (validPe(data, i)) { add('embedded_file', 'critical', 'Embedded Windows executable (PE)', `MZ/PE header ${region(i, imageEnd, meta)}.`, { offset: i }); seen++; }
      i = find(data, mz, i + 1);
    }
  }

  /* text payloads */
  const space = latin1(n <= 64_000_000 ? data : data.subarray(0, 64_000_000));
  for (const [re, name, sev] of TEXT_PATTERNS) {
    re.lastIndex = 0;
    let m: RegExpExecArray | null, k = 0;
    while ((m = re.exec(space)) && k < 3) {
      if (m.index === re.lastIndex) re.lastIndex++;
      // real code is text: skip matches inside binary data (measured: random hits in camera maker data)
      if (!textAround(space, m.index, m[0].length)) continue;
      const where = region(m.index, imageEnd, meta);
      const s2: Severity = /inside APP|inside COM|after|tEXt|iTXt|zTXt/.test(where) ? sev : 'low';
      add('payload', s2, `Suspicious text: ${name}`, `Found ${where}.`, { offset: m.index, evidence: esc(data.subarray(Math.max(0, m.index - 10), m.index + 70)) });
      k++;
    }
  }
  URL_RE.lastIndex = 0;
  let um: RegExpExecArray | null, urls = 0;
  while ((um = URL_RE.exec(space)) && urls < 20) {
    const u = um[0];
    const host = u.split('://')[1].split('/')[0].toLowerCase();
    if (BENIGN_URL_HOSTS.some((h) => host.endsWith(h))) continue;
    urls++;
    const where = region(um.index, imageEnd, meta);
    add('url', /^(file|smb):/i.test(u) ? 'medium' : 'low', 'Embedded URL', `A web address ${where}. Vortex never opens it.`, { offset: um.index, evidence: esc(enc(u), 120) });
  }
  B64_RE.lastIndex = 0;
  let bm: RegExpExecArray | null, b64 = 0;
  while ((bm = B64_RE.exec(space)) && b64 < 5) {
    b64++;
    const where = region(bm.index, imageEnd, meta);
    if (where.includes('image data')) continue;
    const dec = base64Head(bm[0]);
    const kind = dec.length ? sniff(dec) : 'unknown';
    const exe = EMBEDDED.some(([s]) => startsWith(dec, enc(s))) || startsWith(dec, enc('MZ'));
    add('base64', exe ? 'high' : 'low', 'Long base64 blob', `${bm[0].length} characters ${where}${kind !== 'unknown' ? `; decodes to ${kind}` : ''}${exe ? '; decodes to an executable or archive header' : ''}`, { offset: bm.index, evidence: bm[0].slice(0, 60) });
  }
  for (const [a, b, name] of meta) {
    if (b - a > 65536 && !['APP1 http', 'APP2 ICC', 'APP1 Exif', 'APP2 MPF'].some((p) => name.startsWith(p))) add('oversized_field', 'low', 'Oversized metadata segment', `${name}: ${b - a} bytes.`, { offset: a });
  }

  return finish(findings, ft, stats);
}

function finish(findings: Finding[], fileType: string, stats: ThreatReport['stats'], stego?: StegoOut): ThreatReport {
  const worst = findings.reduce((m, f) => Math.max(m, SEVERITY_RANK[f.severity]), 0);
  const level = (Object.keys(SEVERITY_RANK) as Severity[]).find((k) => SEVERITY_RANK[k] === worst)!;
  const counts = { info: 0, low: 0, medium: 0, high: 0, critical: 0 } as Record<Severity, number>;
  findings.forEach((f) => counts[f.severity]++);
  return { overall: worst <= 0 ? 'clean' : level, counts, fileType, stats, findings: [...findings].sort((a, b) => SEVERITY_RANK[b.severity] - SEVERITY_RANK[a.severity]), stego, note: 'Bytes were only read. Nothing in the file was executed, opened or fetched.' };
}

/* ---------------- steganography indicators (mirror of stego.py) ---------------- */

/** Regularised lower incomplete gamma P(a, x), for the chi-square CDF. */
function gammaP(a: number, x: number): number {
  if (x <= 0) return 0;
  const lg = lgamma(a);
  if (x < a + 1) {
    let sum = 1 / a, del = sum, ap = a;
    for (let k = 0; k < 500; k++) { ap++; del *= x / ap; sum += del; if (Math.abs(del) < Math.abs(sum) * 1e-14) break; }
    return sum * Math.exp(-x + a * Math.log(x) - lg);
  }
  let b = x + 1 - a, c = 1e300, d = 1 / b, h = d;
  for (let i = 1; i < 500; i++) {
    const an = -i * (i - a);
    b += 2;
    d = an * d + b; if (Math.abs(d) < 1e-300) d = 1e-300;
    c = b + an / c; if (Math.abs(c) < 1e-300) c = 1e-300;
    d = 1 / d;
    const del = d * c;
    h *= del;
    if (Math.abs(del - 1) < 1e-14) break;
  }
  return 1 - Math.exp(-x + a * Math.log(x) - lg) * h;
}
function lgamma(z: number): number {
  const g = 7, c = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
  if (z < 0.5) return Math.log(Math.PI / Math.sin(Math.PI * z)) - lgamma(1 - z);
  z -= 1;
  let x = c[0];
  for (let i = 1; i < g + 2; i++) x += c[i] / (z + i);
  const t = z + g + 0.5;
  return 0.5 * Math.log(2 * Math.PI) + (z + 0.5) * Math.log(t) - t + Math.log(x);
}
const chi2cdf = (x: number, k: number) => gammaP(k / 2, x / 2);

export function chiSquareLsb(v: Int32Array | Uint8Array, steps = 10) {
  const out: (number | null)[] = [];
  for (let k = 1; k <= steps; k++) {
    const len = Math.max(256, Math.floor((v.length * k) / steps));
    const h = new Float64Array(256);
    for (let i = 0; i < Math.min(len, v.length); i++) h[v[i]]++;
    let chi = 0, ok = 0;
    for (let j = 0; j < 128; j++) {
      const e = (h[2 * j] + h[2 * j + 1]) / 2;
      if (e > 4) { chi += (h[2 * j] - e) ** 2 / e; ok++; }
    }
    out.push(ok < 3 ? null : 1 - chi2cdf(chi, ok - 1));
  }
  const first = out.find((p) => p !== null) ?? 0;
  const est = out.filter((p) => p !== null && p > 0.95).length / steps;
  return { p: out.map((p) => (p === null ? null : Math.round(p * 1e4) / 1e4)), first: first ?? 0, est };
}

function rsAnalysis(ch: Uint8Array, w: number, h: number): number | null {
  const w4 = Math.floor(w / 4) * 4;
  const groups = (h * w4) / 4;
  if (groups < 1000) return null;
  const flip = (x: number, m: number) => (m === 1 ? x ^ 1 : m === -1 ? ((x + 1) ^ 1) - 1 : x);
  const smooth = (g: number[]) => Math.abs(g[1] - g[0]) + Math.abs(g[2] - g[1]) + Math.abs(g[3] - g[2]);
  const counts = (inv: boolean) => {
    const res = [0, 0, 0, 0]; // rm, sm, rmn, smn
    const g = [0, 0, 0, 0], f = [0, 0, 0, 0], fn = [0, 0, 0, 0];
    const M = [0, 1, 1, 0];
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w4; x += 4) {
        for (let k = 0; k < 4; k++) { const v = ch[y * w + x + k]; g[k] = inv ? v ^ 1 : v; }
        for (let k = 0; k < 4; k++) { f[k] = flip(g[k], M[k]); fn[k] = flip(g[k], -M[k]); }
        const s0 = smooth(g), s1 = smooth(f), s2 = smooth(fn);
        if (s1 > s0) res[0]++; else if (s1 < s0) res[1]++;
        if (s2 > s0) res[2]++; else if (s2 < s0) res[3]++;
      }
    }
    return res.map((r) => r / groups);
  };
  const [r0, s0, rn0, sn0] = counts(false);
  const [r1, s1, rn1, sn1] = counts(true);
  const d0 = r0 - s0, d1 = r1 - s1, dn0 = rn0 - sn0, dn1 = rn1 - sn1;
  const a = 2 * (d1 + d0), b = dn0 - dn1 - d1 - 3 * d0, c = d0 - dn0;
  if (Math.abs(a) < 1e-9) return null;
  const disc = b * b - 4 * a * c;
  if (disc < 0) return null;
  const roots = [1, -1].map((s) => (-b + s * Math.sqrt(disc)) / (2 * a));
  const z = Math.abs(roots[0]) <= Math.abs(roots[1]) ? roots[0] : roots[1];
  return Math.min(1, Math.max(0, z / (z - 0.5)));
}

function lsbStream(px: Pixels, nBytes = 4096): Uint8Array {
  // R, G, B of each pixel in order, like rgb.reshape(-1)
  const out = new Uint8Array(nBytes);
  let bit = 0, byte = 0, o = 0;
  for (let i = 0; i < px.rgba.length && o < nBytes; i++) {
    if ((i & 3) === 3) continue;
    byte = (byte << 1) | (px.rgba[i] & 1);
    if (++bit === 8) { out[o++] = byte; bit = 0; byte = 0; }
  }
  return out.subarray(0, o);
}

function streamFindings(s: Uint8Array): string[] {
  const out: string[] = [];
  for (const [sig, name] of EMBEDDED) if (startsWith(s, enc(sig)) || startsWith(s, enc(sig), 4)) out.push(`least-significant bits begin with a ${name} header`);
  const kind = sniff(s);
  if (kind !== 'unknown') out.push(`least-significant bits begin with a ${kind} image header`);
  const head = s.subarray(0, 256);
  let pr = 0;
  for (const c of head) if ((c >= 32 && c < 127) || c === 9 || c === 10 || c === 13) pr++;
  if (pr / Math.max(head.length, 1) > 0.9) out.push(`least-significant bits begin with readable text: ${esc(head.subarray(0, 60)).slice(0, 120)}`);
  return out;
}

const CAVEAT = 'Classic tests catch simple LSB, JSteg-style and F5-style hiding. Adaptive modern embedding can evade them, so no indicators is not proof that nothing is hidden.';

function crop(px: Pixels, max = 4096): Pixels {
  if (px.width <= max && px.height <= max) return px;
  const w = Math.min(px.width, max), h = Math.min(px.height, max);
  const rgba = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y++) rgba.set(px.rgba.subarray(y * px.width * 4, (y * px.width + w) * 4), y * w * 4);
  return { ...px, rgba, width: w, height: h };
}

export function analyseLossless(px0: Pixels): StegoOut {
  const px = crop(px0);
  const { width: w, height: h } = px;
  const flags: string[] = [];
  const channels: NonNullable<StegoOut['channels']> = {};
  const rates: number[] = [];
  ['R', 'G', 'B'].forEach((name, c) => {
    const ch = new Uint8Array(w * h);
    for (let i = 0; i < ch.length; i++) ch[i] = px.rgba[i * 4 + c];
    const cs = chiSquareLsb(ch);
    const rs = rsAnalysis(ch, w, h);
    channels[name] = { chi_p: cs.p, rs: rs === null ? null : Math.round(rs * 1e4) / 1e4 };
    const pv = cs.p.filter((p): p is number => p !== null);
    const partial = pv.length > 0 && pv[0] > 0.99 && Math.min(...pv) < 0.2;
    const full = pv.length > 0 && Math.min(...pv) > 0.99 && rs !== null && rs > 0.3;
    if (partial || full) flags.push(`${name}: chi-square attack indicates sequential LSB embedding (about ${Math.round(cs.est * 100)}% of the pixels)`);
    if (rs !== null) rates.push(rs);
  });
  if (rates.length === 3) {
    const med = [...rates].sort((a, b) => a - b)[1];
    if (med > 0.25) flags.push(`RS analysis estimates about ${Math.round(med * 100)}% of pixel LSBs were replaced in all channels`);
  }
  const s = lsbStream(px);
  flags.push(...streamFindings(s));
  return { method: 'lossless pixel LSB tests', indicators: flags, verdict: flags.length ? 'indicators found' : 'no indicators', caveat: CAVEAT, channels, lsbHead: esc(s.subarray(0, 32)) };
}

const C8 = (() => { const c: number[][] = []; for (let u = 0; u < 8; u++) { c.push([]); for (let x = 0; x < 8; x++) c[u].push(Math.sqrt((u === 0 ? 1 : 2) / 8) * Math.cos(((2 * x + 1) * u * Math.PI) / 16)); } return c; })();

/** Orthonormal 8x8 DCT of luma (0.299/0.587/0.114, minus 128), quantised by q (natural order). */
function quantisedDct(px: Pixels, qNat: number[]): { coef: Int32Array; by: number; bx: number } {
  const w = px.width, bh = Math.floor(px.height / 8), bw = Math.floor(px.width / 8);
  const coef = new Int32Array(bh * bw * 64);
  const blk = new Float64Array(64), tmp = new Float64Array(64);
  for (let by = 0; by < bh; by++) {
    for (let bx = 0; bx < bw; bx++) {
      for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
        const o = ((by * 8 + y) * w + bx * 8 + x) * 4;
        blk[y * 8 + x] = 0.299 * px.rgba[o] + 0.587 * px.rgba[o + 1] + 0.114 * px.rgba[o + 2] - 128;
      }
      for (let u = 0; u < 8; u++) for (let y = 0; y < 8; y++) { let s = 0; for (let x = 0; x < 8; x++) s += C8[u][x] * blk[x * 8 + y]; tmp[u * 8 + y] = s; }
      const base = (by * bw + bx) * 64;
      for (let u = 0; u < 8; u++) for (let v = 0; v < 8; v++) {
        let s = 0;
        for (let y = 0; y < 8; y++) s += tmp[u * 8 + y] * C8[v][y];
        coef[base + u * 8 + v] = Math.round(s / qNat[u * 8 + v]);
      }
    }
  }
  return { coef, by: bh, bx: bw };
}

async function recompress(px: Pixels, quality: number): Promise<Pixels> {
  const c = new OffscreenCanvas(px.width - 4, px.height - 4);
  const ctx = c.getContext('2d')!;
  const img = new ImageData(px.width - 4, px.height - 4);
  for (let y = 0; y < c.height; y++) img.data.set(px.rgba.subarray(((y + 4) * px.width + 4) * 4, ((y + 4) * px.width + px.width) * 4), y * c.width * 4);
  for (let i = 3; i < img.data.length; i += 4) img.data[i] = 255;
  ctx.putImageData(img, 0, 0);
  const blob = await c.convertToBlob({ type: 'image/jpeg', quality: quality / 100 });
  const bmp = await createImageBitmap(blob, { colorSpaceConversion: 'none' });
  const c2 = new OffscreenCanvas(bmp.width, bmp.height);
  const x2 = c2.getContext('2d', { willReadFrequently: true })!;
  x2.drawImage(bmp, 0, 0);
  return { rgba: x2.getImageData(0, 0, bmp.width, bmp.height).data, width: bmp.width, height: bmp.height, orientation: 1, raw: true, cameraMake: false };
}

export async function analyseJpeg(px0: Pixels, lumaNat: number[] | null, quality: number | null): Promise<StegoOut> {
  const flags: string[] = [];
  if (!lumaNat) return { method: 'JPEG DCT-domain tests', indicators: [], verdict: 'no indicators', caveat: CAVEAT };
  const px = crop(px0);
  const { coef } = quantisedDct(px, lumaNat);
  const ac: number[] = [];
  for (let b = 0; b < coef.length; b += 64) for (let k = 1; k < 64; k++) { const v = coef[b + k]; if (v !== 0 && v !== 1) ac.push(Math.max(-128, Math.min(127, v)) + 128); }
  const cs = chiSquareLsb(Int32Array.from(ac));
  if (cs.first > 0.95) flags.push('DCT coefficient pairs are equalised (JSteg-style embedding)');
  let f5: number | undefined;
  if (quality) {
    try {
      const cal = quantisedDct(await recompress(px, quality), lumaNat);
      const betas: number[] = [];
      for (const [u, v] of [[0, 1], [1, 0], [1, 1]]) {
        const ho = [0, 0, 0], hc = [0, 0, 0];
        for (let b = 0; b < coef.length; b += 64) { const a = Math.abs(coef[b + u * 8 + v]); if (a < 3) ho[a]++; }
        for (let b = 0; b < cal.coef.length; b += 64) { const a = Math.abs(cal.coef[b + u * 8 + v]); if (a < 3) hc[a]++; }
        // numpy: bincount(...)[:3] then hc *= ho.sum()/hc.sum() over those three bins
        const sho = ho[0] + ho[1] + ho[2], shc = Math.max(hc[0] + hc[1] + hc[2], 1);
        for (let k = 0; k < 3; k++) hc[k] *= sho / shc;
        const num = hc[1] * (ho[0] - hc[0]) + (ho[1] - hc[1]) * (hc[2] - hc[1]);
        const den = hc[1] ** 2 + (hc[2] - hc[1]) ** 2;
        if (den > 0) betas.push(num / den);
      }
      if (betas.length) {
        f5 = Math.max(-1, Math.min(1, betas.reduce((a, b) => a + b, 0) / betas.length));
        if (f5 > 0.15) flags.push(`calibrated histogram shows F5-style coefficient shrinkage (estimate ${f5.toFixed(2)})`);
      }
    } catch { /* the browser could not re-encode: skip the calibration */ }
  }
  return { method: 'JPEG DCT-domain tests', indicators: flags, verdict: flags.length ? 'indicators found' : 'no indicators', caveat: CAVEAT, coefficientChi: cs.p, f5: f5 === undefined ? undefined : Math.round(f5 * 1e4) / 1e4 };
}

/** The whole scan: bytes first, then the steganography tests on the stored pixels. */
export async function threatScan(bytes: Uint8Array, filename: string, px: Pixels | null): Promise<ThreatReport> {
  const rep = scanBytes(bytes, filename);
  if (!px) return rep;
  let stego: StegoOut | undefined;
  try {
    if (rep.fileType === 'JPEG') {
      const st = parseJpeg(bytes);
      const luma = st.dqt[0] ? zigzagToNatural(st.dqt[0]) : null;
      stego = await analyseJpeg(px, luma, luma ? estimateQuality(luma) : null);
    } else if (rep.fileType !== 'HEIF/AVIF') {
      stego = analyseLossless(px);
    }
  } catch (e) {
    stego = { method: 'not run', indicators: [], verdict: 'error', caveat: String(e).slice(0, 200) };
  }
  const findings = [...rep.findings];
  for (const ind of stego?.indicators ?? []) findings.push({ id: 'stego', severity: 'medium', title: 'Steganography indicator', detail: ind });
  return finish(findings, rep.fileType, rep.stats, stego);
}
