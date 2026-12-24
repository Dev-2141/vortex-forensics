/**
 * File structure parser: reads the raw bytes of a JPEG, PNG, WebP or HEIC the way a
 * forensic file viewer does (Autopsy's hex and file-structure panes, JPEGsnoop,
 * TweakPNG). Nothing here decodes pixels. It lists every segment or chunk with
 * its offset and size, pulls out the quantisation tables, estimates the JPEG
 * quality the file was last saved at, and finds bytes hidden after the image ends.
 */

export type ContainerFormat = 'jpeg' | 'png' | 'webp' | 'heif' | 'unknown';

export interface Segment {
  offset: number;
  length: number; // whole segment including marker / chunk header
  name: string; // e.g. APP1, DQT, IHDR
  label: string; // human description
  id?: string; // payload identity e.g. Exif, http://ns.adobe.com/xap/1.0/
}

export interface QuantTable {
  index: number;
  precision: 8 | 16;
  values: number[]; // 64 values in zig-zag order as stored
  quality: number | null; // estimated IJG quality if the table is a scaled standard table
  standardMatch: number; // 0..1, how close to a scaled IJG table
}

export interface JpegInfo {
  width: number;
  height: number;
  components: { id: number; h: number; v: number; tq: number }[];
  subsampling: string; // 4:4:4, 4:2:0 ...
  process: string; // baseline / progressive / extended
  tables: QuantTable[];
  quality: number | null;
  standardTables: boolean;
  huffman: 'standard' | 'optimised' | 'none';
  restartInterval: number;
  scans: number;
  comments: string[];
  adobe?: { transform: number };
  jfif?: string;
}

export interface Container {
  format: ContainerFormat;
  size: number;
  segments: Segment[];
  jpeg?: JpegInfo;
  /** latin1 text of every metadata segment / chunk (never pixel data), with the offset each piece starts at */
  metaText: { offset: number; source: string; text: string }[];
  /** reassembled JUMBF payload (C2PA) if present */
  jumbf?: Uint8Array;
  xmp: string[];
  iccDescription?: string;
  pngText: Record<string, string>;
  /** bytes after the end of the image (after EOI, IEND or the RIFF length) */
  trailing: { offset: number; length: number; kind: string } | null;
  headHex: string[]; // hex dump of the first 512 bytes, 16 per row
  warnings: string[];
  heif?: HeifInfo;
}

export interface HeifInfo {
  majorBrand: string;
  brands: string[];
  primaryItem?: number;
  items: { id: number; type: string; name?: string; contentType?: string; bytes?: number }[];
  codec: string; // e.g. HEVC (H.265)
  tiles?: number;
  hasExif: boolean;
  hasXmp: boolean;
  hasDepth: boolean;
  hasThumbnail: boolean;
  hasGainMap: boolean;
}

const latin1 = (b: Uint8Array) => {
  let s = '';
  for (let i = 0; i < b.length; i += 8192) s += String.fromCharCode(...b.subarray(i, i + 8192));
  return s;
};
const u16 = (b: Uint8Array, o: number) => (b[o] << 8) | b[o + 1];
const u32 = (b: Uint8Array, o: number) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
const u32le = (b: Uint8Array, o: number) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

export function hexDump(b: Uint8Array, start = 0, len = 512): string[] {
  const rows: string[] = [];
  const end = Math.min(b.length, start + len);
  for (let o = start; o < end; o += 16) {
    const slice = b.subarray(o, Math.min(end, o + 16));
    const hex = Array.from(slice, (x) => x.toString(16).padStart(2, '0')).join(' ').padEnd(47, ' ');
    const asc = Array.from(slice, (x) => (x >= 32 && x < 127 ? String.fromCharCode(x) : '.')).join('');
    rows.push(`${o.toString(16).padStart(8, '0')}  ${hex}  ${asc}`);
  }
  return rows;
}

/* ---------------- JPEG ---------------- */

const MARKERS: Record<number, [string, string]> = {
  0xd8: ['SOI', 'Start of image'],
  0xc0: ['SOF0', 'Frame header, baseline DCT'],
  0xc1: ['SOF1', 'Frame header, extended sequential'],
  0xc2: ['SOF2', 'Frame header, progressive'],
  0xc3: ['SOF3', 'Frame header, lossless'],
  0xc4: ['DHT', 'Huffman table'],
  0xdb: ['DQT', 'Quantisation table'],
  0xdd: ['DRI', 'Restart interval'],
  0xda: ['SOS', 'Start of scan (compressed pixels follow)'],
  0xd9: ['EOI', 'End of image'],
  0xfe: ['COM', 'Comment'],
};

// IJG standard tables (Annex K), natural order.
const STD_LUMA = [16, 11, 10, 16, 24, 40, 51, 61, 12, 12, 14, 19, 26, 58, 60, 55, 14, 13, 16, 24, 40, 57, 69, 56, 14, 17, 22, 29, 51, 87, 80, 62, 18, 22, 37, 56, 68, 109, 103, 77, 24, 35, 55, 64, 81, 104, 113, 92, 49, 64, 78, 87, 103, 121, 120, 101, 72, 92, 95, 98, 112, 100, 103, 99];
const STD_CHROMA = [17, 18, 24, 47, 99, 99, 99, 99, 18, 21, 26, 66, 99, 99, 99, 99, 24, 26, 56, 99, 99, 99, 99, 99, 47, 66, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99, 99];
const ZIGZAG = [0, 1, 8, 16, 9, 2, 3, 10, 17, 24, 32, 25, 18, 11, 4, 5, 12, 19, 26, 33, 40, 48, 41, 34, 27, 20, 13, 6, 7, 14, 21, 28, 35, 42, 49, 56, 57, 50, 43, 36, 29, 22, 15, 23, 30, 37, 44, 51, 58, 59, 52, 45, 38, 31, 39, 46, 53, 60, 61, 54, 47, 55, 62, 63];

export function ijgTable(base: number[], q: number): number[] {
  const s = q < 50 ? 5000 / q : 200 - q * 2;
  return base.map((v) => Math.min(255, Math.max(1, Math.floor((v * s + 50) / 100))));
}

/** Find the IJG quality whose scaled table best matches; report how good the match is. */
function estimateQuality(zz: number[], chroma: boolean): { quality: number | null; match: number } {
  const natural = new Array(64);
  for (let i = 0; i < 64; i++) natural[ZIGZAG[i]] = zz[i];
  const base = chroma ? STD_CHROMA : STD_LUMA;
  let best = { q: 0, err: Infinity, exact: 0 };
  for (let q = 1; q <= 100; q++) {
    const t = ijgTable(base, q);
    let err = 0;
    let exact = 0;
    for (let i = 0; i < 64; i++) { err += Math.abs(t[i] - natural[i]); if (t[i] === natural[i]) exact++; }
    if (err < best.err) best = { q, err, exact };
  }
  const match = best.exact / 64;
  // Not a scaled standard table: estimate quality from the mean step size instead.
  if (match < 0.9) {
    const mean = natural.reduce((a: number, b: number) => a + b, 0) / 64;
    const stdMean = base.reduce((a, b) => a + b, 0) / 64;
    const s = (mean / stdMean) * 100;
    const q = s <= 100 ? (200 - s) / 2 : 5000 / s;
    return { quality: Math.round(Math.max(1, Math.min(100, q))), match };
  }
  return { quality: best.q, match };
}

// Standard (Annex K) Huffman luminance DC table code counts — if every DHT uses the
// four Annex K tables the encoder did not optimise them (typical of cameras and libjpeg defaults).
const STD_DHT_COUNTS = [
  '0,1,5,1,1,1,1,1,1,0,0,0,0,0,0,0',
  '0,3,1,1,1,1,1,1,1,1,1,0,0,0,0,0',
  '0,2,1,3,3,2,4,3,5,5,4,4,0,0,1,125',
  '0,2,1,2,4,4,3,4,7,5,4,4,0,1,2,119',
];

function parseJpeg(b: Uint8Array, c: Container) {
  const info: JpegInfo = { width: 0, height: 0, components: [], subsampling: '', process: '', tables: [], quality: null, standardTables: false, huffman: 'none', restartInterval: 0, scans: 0, comments: [] };
  let o = 2;
  c.segments.push({ offset: 0, length: 2, name: 'SOI', label: 'Start of image' });
  const app11: Uint8Array[] = [];
  let dhtStd = true;
  let dhtCount = 0;
  let eoi = -1;
  while (o < b.length - 1) {
    if (b[o] !== 0xff) {
      c.warnings.push(`Unexpected byte 0x${b[o].toString(16)} at offset ${o}; structure parse stopped here`);
      break;
    }
    const m = b[o + 1];
    if (m === 0xff) { o++; continue; }
    if (m === 0xd9) { eoi = o; c.segments.push({ offset: o, length: 2, name: 'EOI', label: 'End of image' }); break; }
    if (m >= 0xd0 && m <= 0xd7) { o += 2; continue; }
    const len = u16(b, o + 2);
    const p = o + 4;
    const end = o + 2 + len;
    const payload = b.subarray(p, Math.min(end, b.length));
    let name = MARKERS[m]?.[0] ?? `0x${m.toString(16)}`;
    let label = MARKERS[m]?.[1] ?? 'Unknown segment';
    let id: string | undefined;
    if (m >= 0xe0 && m <= 0xef) {
      name = `APP${m - 0xe0}`;
      let z = 0;
      while (z < payload.length && z < 80 && payload[z] !== 0) z++;
      id = latin1(payload.subarray(0, z));
      if (m === 0xeb && payload[0] === 0x4a && payload[1] === 0x50) id = 'JP (JUMBF)';
      label = APP_LABEL(m - 0xe0, id);
      c.metaText.push({ offset: p, source: `${name} ${id}`.trim(), text: latin1(payload) });
      if (m === 0xe1 && id.startsWith('http://ns.adobe.com/xap/1.0/')) c.xmp.push(new TextDecoder().decode(payload.subarray(z + 1)));
      if (m === 0xe1 && id.startsWith('http://ns.adobe.com/xmp/extension/')) c.xmp.push(new TextDecoder().decode(payload.subarray(z + 1 + 40)));
      if (m === 0xe2 && id === 'ICC_PROFILE') c.iccDescription = iccDesc(payload.subarray(z + 3));
      if (m === 0xee && id.startsWith('Adobe')) info.adobe = { transform: payload[11] ?? 0 };
      if (m === 0xe0 && id === 'JFIF') info.jfif = `${payload[5]}.${String(payload[6]).padStart(2, '0')}`;
      if (m === 0xeb && id === 'JP (JUMBF)') app11.push(payload);
    } else if (m === 0xdb) {
      let q = 0;
      while (q < payload.length) {
        const pq = payload[q] >> 4;
        const tq = payload[q] & 15;
        const vals: number[] = [];
        for (let i = 0; i < 64; i++) vals.push(pq ? u16(payload, q + 1 + i * 2) : payload[q + 1 + i]);
        q += 1 + 64 * (pq ? 2 : 1);
        info.tables.push({ index: tq, precision: pq ? 16 : 8, values: vals, quality: null, standardMatch: 0 });
      }
    } else if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) {
      info.process = label.replace('Frame header, ', '');
      info.height = u16(payload, 1);
      info.width = u16(payload, 3);
      const n = payload[5];
      for (let i = 0; i < n; i++) {
        const k = 6 + i * 3;
        info.components.push({ id: payload[k], h: payload[k + 1] >> 4, v: payload[k + 1] & 15, tq: payload[k + 2] });
      }
    } else if (m === 0xc4) {
      let q = 0;
      while (q < payload.length) {
        const counts = Array.from(payload.subarray(q + 1, q + 17));
        const total = counts.reduce((a, x) => a + x, 0);
        dhtCount++;
        if (!STD_DHT_COUNTS.includes(counts.join(','))) dhtStd = false;
        q += 17 + total;
      }
    } else if (m === 0xdd) {
      info.restartInterval = u16(payload, 0);
    } else if (m === 0xfe) {
      const t = latin1(payload);
      info.comments.push(t);
      c.metaText.push({ offset: p, source: 'COM', text: t });
    }
    if (m === 0xda) info.scans++;
    c.segments.push({ offset: o, length: len + 2, name, label, id });
    o = end;
    if (m === 0xda) {
      // skip entropy-coded data: stop at a marker that is not a stuffed 0x00 or a restart marker
      while (o < b.length - 1) {
        if (b[o] === 0xff && b[o + 1] !== 0 && !(b[o + 1] >= 0xd0 && b[o + 1] <= 0xd7)) break;
        o++;
      }
      const prev = c.segments[c.segments.length - 1];
      c.segments.push({ offset: prev.offset + prev.length, length: o - (prev.offset + prev.length), name: 'ECS', label: 'Compressed pixel data' });
    }
  }
  if (eoi >= 0 && eoi + 2 < b.length) {
    const rest = b.subarray(eoi + 2);
    const nonZero = rest.some((x) => x !== 0);
    if (nonZero) {
      c.trailing = { offset: eoi + 2, length: rest.length, kind: identify(rest) };
      c.metaText.push({ offset: eoi + 2, source: 'After end of image', text: latin1(rest.subarray(0, 65536)) });
    }
  } else if (eoi < 0) {
    c.warnings.push('No end-of-image marker found. The file may be cut short.');
  }
  for (const t of info.tables) {
    const e = estimateQuality(t.values, t.index > 0);
    t.quality = e.quality;
    t.standardMatch = e.match;
  }
  const luma = info.tables.find((t) => t.index === 0);
  info.quality = luma?.quality ?? null;
  info.standardTables = info.tables.length > 0 && info.tables.every((t) => t.standardMatch >= 0.97);
  info.huffman = dhtCount === 0 ? 'none' : dhtStd ? 'standard' : 'optimised';
  if (info.components.length === 3) {
    const [y, cb] = info.components;
    const ratio = `${y.h}x${y.v}/${cb.h}x${cb.v}`;
    info.subsampling = ({ '1x1/1x1': '4:4:4', '2x1/1x1': '4:2:2', '2x2/1x1': '4:2:0', '1x2/1x1': '4:4:0', '4x1/1x1': '4:1:1' } as Record<string, string>)[ratio] ?? ratio;
  } else if (info.components.length === 1) info.subsampling = 'greyscale';
  c.jpeg = info;
  if (app11.length) c.jumbf = joinJumbf(app11);
}

function APP_LABEL(n: number, id: string): string {
  if (n === 0 && id === 'JFIF') return 'JFIF header';
  if (n === 1 && id === 'Exif') return 'EXIF camera metadata';
  if (n === 1 && id.startsWith('http://ns.adobe.com/xap')) return 'XMP metadata';
  if (n === 1 && id.startsWith('http://ns.adobe.com/xmp/extension')) return 'Extended XMP';
  if (n === 2 && id === 'ICC_PROFILE') return 'ICC colour profile';
  if (n === 2 && id === 'MPF') return 'Multi-picture format (extra images)';
  if (n === 13) return 'Photoshop resources / IPTC';
  if (n === 14 && id.startsWith('Adobe')) return 'Adobe colour transform';
  if (n === 11) return 'JUMBF box (C2PA content credentials)';
  if (n === 15) return 'Application data';
  return `Application segment ${n}`;
}

/** APP11 JUMBF packets: 'JP' + instance(2) + seq(4) + box. Packets after the first repeat the 8-byte box header. */
function joinJumbf(parts: Uint8Array[]): Uint8Array {
  const byInstance = new Map<number, { seq: number; data: Uint8Array }[]>();
  for (const p of parts) {
    const inst = u16(p, 2);
    const seq = u32(p, 4);
    const arr = byInstance.get(inst) ?? [];
    arr.push({ seq, data: p.subarray(8) });
    byInstance.set(inst, arr);
  }
  const out: number[] = [];
  for (const arr of byInstance.values()) {
    arr.sort((a, b) => a.seq - b.seq);
    arr.forEach((x, i) => out.push(...(i === 0 ? x.data : x.data.subarray(8))));
  }
  return new Uint8Array(out);
}

function iccDesc(icc: Uint8Array): string | undefined {
  if (icc.length < 132) return undefined;
  const n = u32(icc, 128);
  for (let i = 0; i < n && 132 + i * 12 + 12 <= icc.length; i++) {
    const k = 132 + i * 12;
    if (latin1(icc.subarray(k, k + 4)) !== 'desc') continue;
    const off = u32(icc, k + 4);
    const type = latin1(icc.subarray(off, off + 4));
    if (type === 'desc') {
      const len = u32(icc, off + 8);
      return latin1(icc.subarray(off + 12, off + 12 + len - 1)).trim();
    }
    if (type === 'mluc') {
      const recLen = u32(icc, off + 12);
      void recLen;
      const sl = u32(icc, off + 20);
      const so = u32(icc, off + 24);
      const raw = icc.subarray(off + so, off + so + sl);
      let s = '';
      for (let j = 0; j + 1 < raw.length; j += 2) s += String.fromCharCode((raw[j] << 8) | raw[j + 1]);
      return s.trim();
    }
  }
  return undefined;
}

/** Name a blob of trailing bytes by its signature. */
export function identify(b: Uint8Array): string {
  const s = latin1(b.subarray(0, 16));
  if (b[0] === 0xff && b[1] === 0xd8) return 'another JPEG image';
  if (s.startsWith('\x89PNG')) return 'a PNG image';
  if (s.startsWith('PK\x03\x04')) return 'a ZIP archive';
  if (s.startsWith('%PDF')) return 'a PDF document';
  if (s.startsWith('MZ')) return 'a Windows executable';
  if (s.startsWith('\x7fELF')) return 'a Linux executable';
  if (s.startsWith('Rar!')) return 'a RAR archive';
  if (s.startsWith('7z')) return 'a 7-Zip archive';
  if (/^<\?php|<script|<html/i.test(s)) return 'script or web code';
  return 'unidentified data';
}

/* ---------------- PNG ---------------- */

function parsePng(b: Uint8Array, c: Container) {
  let o = 8;
  c.segments.push({ offset: 0, length: 8, name: 'SIG', label: 'PNG signature' });
  let idat = { first: -1, bytes: 0, count: 0 };
  while (o + 8 <= b.length) {
    const len = u32(b, o);
    const type = latin1(b.subarray(o + 4, o + 8));
    const data = b.subarray(o + 8, Math.min(b.length, o + 8 + len));
    if (type === 'IDAT') {
      if (idat.first < 0) idat.first = o;
      idat.bytes += len + 12;
      idat.count++;
    } else {
      if (idat.count) { c.segments.push({ offset: idat.first, length: idat.bytes, name: 'IDAT', label: `Compressed pixel data (${idat.count} chunks)` }); idat = { first: -1, bytes: 0, count: 0 }; }
      c.segments.push({ offset: o, length: len + 12, name: type, label: PNG_LABEL[type] ?? 'Ancillary chunk' });
      if (type === 'tEXt' || type === 'iTXt' || type === 'zTXt') {
        const z = data.indexOf(0);
        const key = latin1(data.subarray(0, z));
        let val: string;
        if (type === 'tEXt') val = latin1(data.subarray(z + 1));
        else if (type === 'iTXt') {
          // keyword\0 compFlag compMethod lang\0 transKey\0 text
          let k = z + 3;
          k = data.indexOf(0, k) + 1;
          k = data.indexOf(0, k) + 1;
          val = data[z + 1] ? '(compressed text)' : new TextDecoder().decode(data.subarray(k));
        } else val = '(compressed text)';
        c.pngText[key] = val;
        if (key === 'XML:com.adobe.xmp') c.xmp.push(val);
      }
      if (type === 'eXIf' || type === 'tEXt' || type === 'iTXt' || type === 'zTXt' || type === 'caBX' || type === 'iCCP') c.metaText.push({ offset: o + 8, source: `PNG ${type}`, text: latin1(data) });
      if (type === 'caBX') c.jumbf = data;
      if (type === 'IHDR') c.jpeg = undefined;
    }
    o += 12 + len;
    if (type === 'IEND') {
      if (o < b.length && b.subarray(o).some((x) => x !== 0)) {
        c.trailing = { offset: o, length: b.length - o, kind: identify(b.subarray(o)) };
        c.metaText.push({ offset: o, source: 'After end of image', text: latin1(b.subarray(o, o + 65536)) });
      }
      break;
    }
  }
}

const PNG_LABEL: Record<string, string> = {
  IHDR: 'Image header', PLTE: 'Palette', IEND: 'End of image', tEXt: 'Text', iTXt: 'International text', zTXt: 'Compressed text', eXIf: 'EXIF metadata', iCCP: 'ICC colour profile', sRGB: 'sRGB colour space', gAMA: 'Gamma', pHYs: 'Pixel size', tIME: 'Last modified time', caBX: 'C2PA content credentials', cHRM: 'Chromaticities', bKGD: 'Background colour', tRNS: 'Transparency',
};

/* ---------------- WebP ---------------- */

function parseWebp(b: Uint8Array, c: Container) {
  const riffLen = u32le(b, 4) + 8;
  c.segments.push({ offset: 0, length: 12, name: 'RIFF', label: 'RIFF WEBP header' });
  let o = 12;
  while (o + 8 <= Math.min(riffLen, b.length)) {
    const type = latin1(b.subarray(o, o + 4));
    const len = u32le(b, o + 4);
    const data = b.subarray(o + 8, o + 8 + len);
    c.segments.push({ offset: o, length: len + 8 + (len & 1), name: type.trim(), label: ({ 'VP8 ': 'Lossy pixel data', VP8L: 'Lossless pixel data', VP8X: 'Extended header', EXIF: 'EXIF metadata', 'XMP ': 'XMP metadata', ICCP: 'ICC colour profile', ANIM: 'Animation', ANMF: 'Animation frame', ALPH: 'Alpha channel', C2PA: 'C2PA content credentials' } as Record<string, string>)[type] ?? 'Chunk' });
    if (type === 'EXIF' || type === 'XMP ' || type === 'C2PA') c.metaText.push({ offset: o + 8, source: `WebP ${type.trim()}`, text: latin1(data) });
    if (type === 'XMP ') c.xmp.push(new TextDecoder().decode(data));
    if (type === 'C2PA') c.jumbf = data;
    o += 8 + len + (len & 1);
  }
  if (riffLen < b.length && b.subarray(riffLen).some((x) => x !== 0)) {
    c.trailing = { offset: riffLen, length: b.length - riffLen, kind: identify(b.subarray(riffLen)) };
    c.metaText.push({ offset: riffLen, source: 'After end of image', text: latin1(b.subarray(riffLen, riffLen + 65536)) });
  }
}


/* ---------------- HEIC / HEIF (ISO base media file format) ---------------- */

const HEIF_BOX_LABEL: Record<string, string> = {
  ftyp: 'File type and brands', meta: 'Metadata box (item list, locations, properties)', mdat: 'Media data (compressed pictures, EXIF, XMP)', moov: 'Movie header (image sequence or Live Photo)', free: 'Free space', skip: 'Free space', uuid: 'Vendor box', idat: 'Item data stored in the meta box',
  hdlr: 'Handler', pitm: 'Primary item', iloc: 'Item locations', iinf: 'Item list', iref: 'Item references (thumbnails, depth, EXIF links)', iprp: 'Item properties (size, rotation, colour, codec setup)', dinf: 'Data information', grpl: 'Groups',
};
export const HEIF_ITEM_LABEL: Record<string, string> = {
  hvc1: 'HEVC picture', av01: 'AV1 picture', grid: 'Tiled grid (assembles the full picture)', iovl: 'Overlay', iden: 'Derived image', Exif: 'EXIF metadata', mime: 'MIME item', jpeg: 'JPEG picture', tmap: 'Tone map (HDR gain map)', unci: 'Uncompressed picture',
};
const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';

function readUint(b: Uint8Array, o: number, n: number): number {
  let v = 0;
  for (let i = 0; i < n; i++) v = v * 256 + b[o + i];
  return v;
}

interface Box { type: string; start: number; size: number; body: number; end: number }
function boxes(b: Uint8Array, start: number, end: number): Box[] {
  const out: Box[] = [];
  let o = start;
  while (o + 8 <= end) {
    let size = u32(b, o);
    const type = latin1(b.subarray(o + 4, o + 8));
    let body = o + 8;
    if (size === 1) { size = readUint(b, o + 8, 8); body = o + 16; }
    else if (size === 0) size = end - o;
    if (size < 8 || o + size > end + 0) { if (size < 8) break; size = end - o; }
    out.push({ type, start: o, size, body, end: o + size });
    o += size;
  }
  return out;
}

function cstr(b: Uint8Array, o: number, end: number): [string, number] {
  let z = o;
  while (z < end && b[z] !== 0) z++;
  return [new TextDecoder().decode(b.subarray(o, z)), z + 1];
}

function parseHeif(b: Uint8Array, c: Container) {
  const top = boxes(b, 0, b.length);
  const info: HeifInfo = { majorBrand: '', brands: [], items: [], codec: 'unknown', hasExif: false, hasXmp: false, hasDepth: false, hasThumbnail: false, hasGainMap: false };
  const locs = new Map<number, { method: number; extents: [number, number][]; base: number }>();
  let idat: Box | undefined;
  for (const bx of top) {
    c.segments.push({ offset: bx.start, length: bx.size, name: bx.type, label: HEIF_BOX_LABEL[bx.type] ?? 'Box' });
    if (bx.type === 'ftyp') {
      info.majorBrand = latin1(b.subarray(bx.body, bx.body + 4));
      for (let o = bx.body + 8; o + 4 <= bx.end; o += 4) info.brands.push(latin1(b.subarray(o, o + 4)));
      c.metaText.push({ offset: bx.body, source: 'HEIF ftyp', text: latin1(b.subarray(bx.body, bx.end)) });
    }
    if (bx.type === 'uuid') {
      const id = Array.from(b.subarray(bx.body, bx.body + 16), (x) => x.toString(16).padStart(2, '0')).join('');
      if (id === C2PA_UUID) {
        c.segments[c.segments.length - 1].label = 'C2PA content credentials';
        // uuid(16) version/flags(4) purpose\0 [merkle offset(8) for "manifest"] then JUMBF
        let [purpose, o] = cstr(b, bx.body + 20, bx.end);
        if (purpose === 'manifest') o += 8;
        c.jumbf = b.subarray(o, bx.end);
        c.metaText.push({ offset: o, source: 'HEIF C2PA box', text: latin1(c.jumbf) });
      } else c.segments[c.segments.length - 1].id = id;
    }
    if (bx.type !== 'meta') continue;
    for (const m of boxes(b, bx.body + 4, bx.end)) {
      c.segments.push({ offset: m.start, length: m.size, name: `↳ ${m.type}`, label: HEIF_BOX_LABEL[m.type] ?? 'Box' });
      const ver = b[m.body];
      const p = m.body + 4;
      if (m.type === 'pitm') info.primaryItem = ver === 0 ? u16(b, p) : u32(b, p);
      if (m.type === 'idat') idat = m;
      if (m.type === 'iinf') {
        const first = ver === 0 ? p + 2 : p + 4;
        for (const e of boxes(b, first, m.end)) {
          if (e.type !== 'infe') continue;
          const ev = b[e.body];
          let o = e.body + 4;
          if (ev < 2) continue;
          const id = ev === 2 ? u16(b, o) : u32(b, o);
          o += ev === 2 ? 2 : 4;
          o += 2; // protection index
          const type = latin1(b.subarray(o, o + 4));
          o += 4;
          const [name, o2] = cstr(b, o, e.end);
          const item: HeifInfo['items'][number] = { id, type, name: name || undefined };
          if (type === 'mime') item.contentType = cstr(b, o2, e.end)[0];
          info.items.push(item);
        }
      }
      if (m.type === 'iloc') {
        const offSize = b[p] >> 4, lenSize = b[p] & 15, baseSize = b[p + 1] >> 4, idxSize = ver > 0 ? b[p + 1] & 15 : 0;
        let o = p + 2;
        const count = ver < 2 ? u16(b, o) : u32(b, o);
        o += ver < 2 ? 2 : 4;
        for (let i = 0; i < count && o < m.end; i++) {
          const id = ver < 2 ? u16(b, o) : u32(b, o);
          o += ver < 2 ? 2 : 4;
          let method = 0;
          if (ver > 0) { method = u16(b, o) & 15; o += 2; }
          o += 2; // data reference index
          const base = readUint(b, o, baseSize);
          o += baseSize;
          const n = u16(b, o);
          o += 2;
          const extents: [number, number][] = [];
          for (let k = 0; k < n; k++) {
            o += idxSize;
            const off = readUint(b, o, offSize); o += offSize;
            const len = readUint(b, o, lenSize); o += lenSize;
            extents.push([base + off, len]);
          }
          locs.set(id, { method, extents, base });
        }
      }
      if (m.type === 'iref') {
        for (const r of boxes(b, p, m.end)) {
          if (r.type === 'thmb') info.hasThumbnail = true;
          if (r.type === 'auxl') info.hasDepth = true;
          if (r.type === 'dimg') info.tiles = Math.max(info.tiles ?? 0, u16(b, r.body + (ver === 0 ? 2 : 4)));
        }
      }
    }
  }
  // pull EXIF and XMP bytes out of the file by their item locations
  const itemBytes = (id: number): Uint8Array | null => {
    const l = locs.get(id);
    if (!l) return null;
    const parts: Uint8Array[] = [];
    for (const [off, len] of l.extents) {
      const start = l.method === 1 && idat ? idat.body + off : off;
      const n = len || (l.method === 1 && idat ? idat.end - start : b.length - start);
      if (start < 0 || start + n > b.length) return null;
      parts.push(b.subarray(start, start + n));
    }
    if (parts.length === 1) return parts[0];
    const out = new Uint8Array(parts.reduce((a, x) => a + x.length, 0));
    let k = 0;
    for (const x of parts) { out.set(x, k); k += x.length; }
    return out;
  };
  for (const it of info.items) {
    const l = locs.get(it.id);
    if (l) it.bytes = l.extents.reduce((a, [, n]) => a + n, 0);
    if (it.type === 'hvc1') info.codec = 'HEVC (H.265)';
    if (it.type === 'av01' && info.codec === 'unknown') info.codec = 'AV1';
    if (it.type === 'tmap') info.hasGainMap = true;
    if (it.type === 'Exif') {
      info.hasExif = true;
      const d = itemBytes(it.id);
      if (d) c.metaText.push({ offset: locs.get(it.id)!.extents[0]?.[0] ?? 0, source: 'HEIF EXIF item', text: latin1(d.subarray(0, 262144)) });
    }
    if (it.type === 'mime') {
      const d = itemBytes(it.id);
      if (d && /rdf\+xml|xmp/i.test(it.contentType ?? '')) { info.hasXmp = true; c.xmp.push(new TextDecoder().decode(d)); c.metaText.push({ offset: locs.get(it.id)!.extents[0]?.[0] ?? 0, source: 'HEIF XMP item', text: latin1(d) }); }
    }
  }
  // anything after the last box, or a box that runs past the end
  const last = top[top.length - 1];
  if (last && last.end < b.length && b.subarray(last.end).some((x) => x !== 0)) {
    c.trailing = { offset: last.end, length: b.length - last.end, kind: identify(b.subarray(last.end)) };
    c.metaText.push({ offset: last.end, source: 'After end of image', text: latin1(b.subarray(last.end, last.end + 65536)) });
  }
  if (top.some((x) => x.start + x.size > b.length)) c.warnings.push('A box claims to run past the end of the file: the file was cut short or edited by hand.');
  if (!top.some((x) => x.type === 'meta')) c.warnings.push('No meta box: this HEIF has no item list, which phones always write.');
  c.heif = info;
}

export function parseContainer(b: Uint8Array): Container {
  const c: Container = { format: 'unknown', size: b.length, segments: [], metaText: [], xmp: [], pngText: {}, trailing: null, headHex: hexDump(b, 0, 512), warnings: [] };
  try {
    if (b[0] === 0xff && b[1] === 0xd8) { c.format = 'jpeg'; parseJpeg(b, c); }
    else if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) { c.format = 'png'; parsePng(b, c); }
    else if (latin1(b.subarray(0, 4)) === 'RIFF' && latin1(b.subarray(8, 12)) === 'WEBP') { c.format = 'webp'; parseWebp(b, c); }
    else if (latin1(b.subarray(4, 8)) === 'ftyp') { c.format = 'heif'; parseHeif(b, c); }
    else c.warnings.push('File signature is not JPEG, PNG, WebP or HEIC. The extension may be wrong.');
  } catch (e) {
    c.warnings.push(`Structure parse stopped early: ${(e as Error).message}`);
  }
  return c;
}

export { latin1, ZIGZAG };
