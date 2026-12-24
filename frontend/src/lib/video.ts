/**
 * Video cases: what the file says about itself, and keyframes to check as pictures.
 *
 * MP4, MOV and M4V (ISO base media / QuickTime) are walked box by box: brands, the movie and track
 * headers (dates, duration, size), codecs, sync-sample tables (how many real keyframes the stream has),
 * Apple and Android metadata (make, model, software, location), XMP and C2PA boxes, and bytes after the
 * last box. WebM and MKV (EBML) give the muxing and writing apps, date, duration, codecs and size.
 *
 * Keyframes are taken in the browser: the video is sampled at up to 60 points, the frames where the
 * picture changes most (scene cuts) are kept with the first frame, up to 8 in all, and each is kept at
 * the video's own size as a quality-95 JPEG (a PNG of every frame would fill the browser's storage). Each one can be opened as a picture case for the full set of checks,
 * or searched for elsewhere (reverse image search), as InVID does.
 */
import type { Segment } from './container';

export interface VideoTrack { kind: string; codec: string; width?: number; height?: number; duration?: number; frames?: number; keyframes?: number; fps?: number; language?: string; handler?: string }
export interface VideoKeyframe { time: number; change: number; /** data URL of the frame (JPEG, quality 95) */ png: string; width: number; height: number; why: string }

export interface VideoInfo {
  container: 'mp4' | 'mov' | 'webm' | 'unknown';
  brands: string[];
  duration?: number;
  created?: string;
  modified?: string;
  tracks: VideoTrack[];
  /** metadata by group, as read from the file */
  groups: Record<string, Record<string, string>>;
  make?: string;
  model?: string;
  software?: string;
  location?: { lat: number; lon: number; alt?: number; raw: string };
  xmp?: string;
  hasC2pa: boolean;
  boxes: Segment[];
  trailing: { offset: number; length: number; kind: string } | null;
  warnings: string[];
  keyframes: VideoKeyframe[];
  /** why keyframes could not be taken, when they could not */
  frameError?: string;
  /** how many points were sampled to find scene cuts */
  sampled: number;
}

export const VIDEO_MIME = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska', 'video/x-m4v'];
export const VIDEO_NAME = /\.(mp4|m4v|mov|webm|mkv)$/i;
export const isVideo = (f: { type: string; name: string }) => VIDEO_MIME.includes(f.type) || (!f.type.startsWith('image/') && VIDEO_NAME.test(f.name));

const MAC_EPOCH = Date.UTC(1904, 0, 1);
const fourcc = (b: Uint8Array, o: number) => String.fromCharCode(b[o], b[o + 1], b[o + 2], b[o + 3]);
const hex = (b: Uint8Array, o: number, n: number) => Array.from(b.subarray(o, o + n), (x) => x.toString(16).padStart(2, '0')).join('');
const latin1 = (b: Uint8Array) => { let s = ''; for (let i = 0; i < b.length; i++) s += String.fromCharCode(b[i]); return s; };
const utf8 = (b: Uint8Array) => new TextDecoder('utf-8', { fatal: false }).decode(b).replace(/\0+$/, '');

const XMP_UUID = 'be7acfcb97a942e89c71999491e3afac';
const C2PA_UUID = 'd8fec3d61b0e483c92975828877ec481';

const BOX_LABEL: Record<string, string> = {
  ftyp: 'File type and compatible brands', moov: 'Movie: headers, tracks and metadata', mdat: 'Media data (the encoded video and audio)', free: 'Free space', skip: 'Free space', wide: 'Padding (QuickTime)',
  uuid: 'Vendor box (XMP, C2PA or other)', meta: 'Metadata', moof: 'Movie fragment (streamed MP4)', mfra: 'Fragment index', sidx: 'Segment index', styp: 'Segment type', pdin: 'Progressive download info', emsg: 'Event message',
};
const CONTAINERS = new Set(['moov', 'trak', 'mdia', 'minf', 'stbl', 'udta', 'edts', 'dinf', 'mvex', 'moof', 'traf']);

/** ISO 6709 location, as phones write it: +12.3456+078.9012+123.000/ */
function iso6709(s: string): VideoInfo['location'] | undefined {
  const m = /([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)([+-]\d+(?:\.\d+)?)?/.exec(s);
  if (!m) return undefined;
  const lat = parseFloat(m[1]), lon = parseFloat(m[2]);
  if (Math.abs(lat) > 90 || Math.abs(lon) > 180) return undefined;
  return { lat, lon, alt: m[3] ? parseFloat(m[3]) : undefined, raw: s.trim() };
}

function macTime(secs: number): string | undefined {
  if (!secs) return undefined;
  const t = MAC_EPOCH + secs * 1000;
  if (t < Date.UTC(1990, 0, 1) || t > Date.UTC(2100, 0, 1)) return undefined;
  return new Date(t).toISOString().replace('.000Z', 'Z');
}

export function parseVideo(b: Uint8Array): Omit<VideoInfo, 'keyframes' | 'sampled'> {
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return parseEbml(b);
  const info: Omit<VideoInfo, 'keyframes' | 'sampled'> = { container: 'unknown', brands: [], tracks: [], groups: {}, hasC2pa: false, boxes: [], trailing: null, warnings: [] };
  const g = (group: string, k: string, v: string | number | undefined) => { if (v === undefined || v === '') return; (info.groups[group] ??= {})[k] = String(v); };
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let track: VideoTrack | null = null;
  let keysList: string[] = [];
  let mvhdScale = 0;

  const walk = (start: number, end: number, depth: number, path: string) => {
    let o = start;
    while (o + 8 <= end) {
      let size = dv.getUint32(o);
      const type = fourcc(b, o + 4);
      let head = 8;
      if (size === 1 && o + 16 <= end) { size = Number(dv.getBigUint64(o + 8)); head = 16; }
      else if (size === 0) size = end - o;
      if (size < head || o + size > end + 8) { if (depth === 0) info.warnings.push(`Box "${type.replace(/[^\x20-\x7e]/g, '?')}" at 0x${o.toString(16)} has an impossible size (${size})`); break; }
      const body = o + head, boxEnd = Math.min(end, o + size);
      if (depth === 0) info.boxes.push({ offset: o, length: size, name: type, label: BOX_LABEL[type] ?? 'Box' });
      try {
        visit(type, body, boxEnd, depth, path);
      } catch { info.warnings.push(`Could not read the ${type} box at 0x${o.toString(16)}`); }
      if (CONTAINERS.has(type)) {
        if (type === 'trak') { track = { kind: 'unknown', codec: '' }; info.tracks.push(track); }
        walk(body, boxEnd, depth + 1, `${path}/${type}`);
      }
      if (type === 'meta' && depth > 0) {
        // QuickTime meta has no version field, ISO meta does
        const isoMeta = b[body] === 0 && fourcc(b, body + 8) === 'hdlr';
        walk(isoMeta ? body + 4 : body, boxEnd, depth + 1, `${path}/meta`);
      }
      if (type === 'ilst') walkIlst(body, boxEnd);
      o += size;
    }
    return o;
  };

  const visit = (type: string, p: number, e: number, depth: number, path: string) => {
    if (type === 'ftyp') {
      const major = fourcc(b, p);
      info.brands = [major, ...Array.from({ length: Math.max(0, (e - p - 8) / 4) }, (_, i) => fourcc(b, p + 8 + 4 * i))].map((x) => x.trim()).filter((x, i, a) => x && a.indexOf(x) === i);
      info.container = /^qt/.test(major) ? 'mov' : 'mp4';
      g('File type', 'Major brand', major); g('File type', 'Compatible brands', info.brands.slice(1).join(', '));
    } else if (type === 'mvhd') {
      const v = b[p];
      const ct = v ? Number(dv.getBigUint64(p + 4)) : dv.getUint32(p + 4);
      const mt = v ? Number(dv.getBigUint64(p + 12)) : dv.getUint32(p + 8);
      mvhdScale = v ? dv.getUint32(p + 20) : dv.getUint32(p + 12);
      const dur = v ? Number(dv.getBigUint64(p + 24)) : dv.getUint32(p + 16);
      info.created = macTime(ct); info.modified = macTime(mt);
      if (mvhdScale) info.duration = dur / mvhdScale;
      g('Movie header', 'Created (UTC)', info.created ?? (ct ? `${ct} (not a valid date)` : 'not set'));
      g('Movie header', 'Modified (UTC)', info.modified ?? (mt ? `${mt} (not a valid date)` : 'not set'));
      g('Movie header', 'Duration', info.duration ? `${info.duration.toFixed(2)} s` : undefined);
      g('Movie header', 'Time scale', mvhdScale);
    } else if (type === 'tkhd' && track) {
      const v = b[p];
      const wo = p + (v ? 88 : 76);
      const w = dv.getUint32(wo) / 65536, h = dv.getUint32(wo + 4) / 65536;
      if (w && h) { track.width = Math.round(w); track.height = Math.round(h); }
    } else if (type === 'mdhd' && track) {
      const v = b[p];
      const scale = v ? dv.getUint32(p + 20) : dv.getUint32(p + 12);
      const dur = v ? Number(dv.getBigUint64(p + 24)) : dv.getUint32(p + 16);
      if (scale) track.duration = dur / scale;
      const lang = dv.getUint16(p + (v ? 32 : 20));
      const l = String.fromCharCode(((lang >> 10) & 31) + 0x60, ((lang >> 5) & 31) + 0x60, (lang & 31) + 0x60);
      if (/^[a-z]{3}$/.test(l) && l !== 'und') track.language = l;
    } else if (type === 'hdlr') {
      const h = fourcc(b, p + 8);
      // QuickTime writes the name as a Pascal string (a length byte first), MP4 as a C string
      const pascal = b[p + 24] > 0 && b[p + 24] === e - p - 25;
      const name = utf8(b.subarray(p + (pascal ? 25 : 24), e)).replace(/^[\x00-\x1f]/, '');
      // the media handler sits in mdia; QuickTime also puts a data handler (alis, url) in minf, which is not the track kind
      if (track && path.endsWith('/mdia')) {
        track.kind = h === 'vide' ? 'video' : h === 'soun' ? 'audio' : h === 'meta' || h === 'mdta' ? 'metadata' : h === 'text' || h === 'sbtl' || h === 'subt' ? 'text' : h === 'tmcd' ? 'timecode' : h;
        if (name) track.handler = name;
      }
      if (name && /lavf|ffmpeg|gpac|handbrake|premiere|adobe|davinci|capcut|final cut|imovie|apple|core media|google|samsung|android/i.test(name)) g('Tools named in the file', `Handler (${h})`, name);
    } else if (type === 'stsd' && track) {
      const c = fourcc(b, p + 12);
      track.codec = c.trim();
      if (track.kind === 'video' || /avc|hvc|hev|vp0|av01|mp4v|apcn|apch|ap4h|jpeg/.test(c)) {
        const w = dv.getUint16(p + 8 + 32), h = dv.getUint16(p + 8 + 34);
        if (w && h && !track.width) { track.width = w; track.height = h; }
        // compressor name: a Pascal string in the visual sample entry, often the encoder
        const cn = b[p + 8 + 50];
        if (cn > 0 && cn < 32) { const s = latin1(b.subarray(p + 8 + 51, p + 8 + 51 + cn)).trim(); if (s) g('Tools named in the file', 'Compressor name', s); }
      }
    } else if (type === 'stsz' && track) {
      track.frames = dv.getUint32(p + 8);
    } else if (type === 'stss' && track) {
      track.keyframes = dv.getUint32(p + 4);
    } else if (type === 'stts' && track && track.kind === 'video') {
      const n = dv.getUint32(p + 4);
      if (n >= 1) {
        const count = dv.getUint32(p + 8), delta = dv.getUint32(p + 12);
        // fps from the first run and this track's time scale, filled in once mdhd is known
        (track as VideoTrack & { _delta?: number; _count?: number })._delta = delta;
        (track as VideoTrack & { _delta?: number; _count?: number })._count = count;
      }
    } else if (type === 'uuid') {
      const id = hex(b, p, 16);
      if (id === XMP_UUID) { info.xmp = utf8(b.subarray(p + 16, e)); g('XMP', 'XMP packet', `${(e - p - 16).toLocaleString()} bytes`); }
      else if (id === C2PA_UUID) { info.hasC2pa = true; g('Content credentials', 'C2PA manifest box', `${(e - p).toLocaleString()} bytes`); }
      else g('Vendor boxes', `uuid ${id.slice(0, 8)}…`, `${(e - p).toLocaleString()} bytes`);
    } else if (type === 'keys') {
      const n = dv.getUint32(p + 4);
      keysList = [];
      let q = p + 8;
      for (let i = 0; i < n && q + 8 <= e; i++) {
        const ks = dv.getUint32(q);
        keysList.push(latin1(b.subarray(q + 8, q + ks)));
        q += ks;
      }
    } else if (depth > 0 && path.endsWith('udta') && type.charCodeAt(0) === 0xa9) {
      // QuickTime user data text: 16-bit length, 16-bit language, text
      const len = dv.getUint16(p);
      const txt = len && p + 4 + len <= e ? utf8(b.subarray(p + 4, p + 4 + len)) : utf8(b.subarray(p, e)).replace(/^[\x00-\x1f]+/, '');
      udta(type, txt);
    } else if (depth > 0 && path.endsWith('udta') && /^[a-z]{4}$/i.test(type) && !CONTAINERS.has(type) && type !== 'meta') {
      const txt = utf8(b.subarray(p, Math.min(e, p + 200))).replace(/[^\x20-\x7e]/g, '').trim();
      if (txt.length >= 3) g('User data', type, txt.slice(0, 120));
    }
  };

  const udta = (type: string, txt: string) => {
    const k = type.slice(1);
    const names: Record<string, string> = { xyz: 'Location (ISO 6709)', too: 'Encoder', swr: 'Software', day: 'Date', mak: 'Make', mod: 'Model', nam: 'Title', cmt: 'Comment', des: 'Description', inf: 'Information', ART: 'Artist', fmt: 'Format', req: 'Requirements', src: 'Source' };
    g('QuickTime user data', names[k] ?? `©${k}`, txt);
    if (k === 'xyz') info.location ??= iso6709(txt);
    if (k === 'mak') info.make ??= txt;
    if (k === 'mod') info.model ??= txt;
    if (k === 'too' || k === 'swr') info.software ??= txt;
  };

  const walkIlst = (start: number, end: number) => {
    let o = start;
    while (o + 8 <= end) {
      const size = dv.getUint32(o);
      if (size < 8) break;
      const t = dv.getUint32(o + 4);
      // the item's data box: type indicator, locale, value
      let q = o + 8;
      while (q + 16 <= o + size) {
        const ds = dv.getUint32(q);
        if (ds < 16) break;
        if (fourcc(b, q + 4) === 'data') {
          const val = utf8(b.subarray(q + 16, q + ds));
          const key = t >= 1 && t <= keysList.length ? keysList[t - 1] : fourcc(b, o + 4);
          const short = key.replace(/^mdta/, '').replace(/^com\.apple\.quicktime\./, '').replace(/^com\.android\./, 'android.');
          g('QuickTime metadata', short, val.replace(/[^\x20-\x7e\u00a0-\uffff]/g, '').slice(0, 200));
          if (/location\.ISO6709|\.xyz$|^©xyz/i.test(key)) info.location ??= iso6709(val);
          if (/\.make$/i.test(key)) info.make ??= val;
          if (/\.model$/i.test(key)) info.model ??= val;
          if (/\.software$/i.test(key)) info.software ??= val;
          if (/creationdate$/i.test(key)) g('Movie header', 'Creation date (metadata)', val);
        }
        q += ds;
      }
      o += size;
    }
  };

  const last = walk(0, b.length, 0, '');
  for (const t of info.tracks as (VideoTrack & { _delta?: number })[]) {
    if (t._delta && t.duration && t.frames) t.fps = Math.round((t.frames / t.duration) * 100) / 100;
    delete t._delta; delete (t as { _count?: number })._count;
  }
  if (last < b.length) {
    const rest = b.length - last;
    const head = latin1(b.subarray(last, last + 8));
    const kind = /^PK\x03\x04/.test(head) ? 'a ZIP archive' : /^MZ/.test(head) ? 'a Windows executable' : /^%PDF/.test(head) ? 'a PDF document' : /^\x7fELF/.test(head) ? 'a Linux executable' : /^Rar!/.test(head) ? 'a RAR archive' : /^\0+$/.test(latin1(b.subarray(last, Math.min(b.length, last + 256)))) ? 'zero padding' : 'unidentified data';
    info.trailing = { offset: last, length: rest, kind };
  }
  const v = info.tracks.find((t) => t.kind === 'video');
  if (!info.brands.length) info.warnings.push('No file type box at the start: not a standard MP4 or MOV');
  if (!v) info.warnings.push('No video track was found');
  return info;
}

/* ---------------- WebM / Matroska ---------------- */

function parseEbml(b: Uint8Array): Omit<VideoInfo, 'keyframes' | 'sampled'> {
  const info: Omit<VideoInfo, 'keyframes' | 'sampled'> = { container: 'webm', brands: [], tracks: [], groups: {}, hasC2pa: false, boxes: [], trailing: null, warnings: [] };
  const g = (group: string, k: string, v: string | number | undefined) => { if (v === undefined || v === '') return; (info.groups[group] ??= {})[k] = String(v); };
  const vint = (o: number, keepMarker: boolean): [number, number] => {
    const first = b[o];
    let len = 1, mask = 0x80;
    while (len <= 8 && !(first & mask)) { len++; mask >>= 1; }
    if (len > 8) return [-1, 1];
    let v = keepMarker ? first : first & (mask - 1);
    for (let i = 1; i < len; i++) v = v * 256 + b[o + i];
    return [v, len];
  };
  let timecodeScale = 1e6, duration = 0;
  let track: VideoTrack | null = null;
  const MASTER = new Set([0x18538067, 0x1549a966, 0x1654ae6b, 0xae, 0xe0, 0xe1, 0x1a45dfa3]);
  const walk = (start: number, end: number, depth: number) => {
    let o = start;
    while (o < end && o < b.length) {
      const [id, il] = vint(o, true);
      const [size, sl] = vint(o + il, false);
      if (id < 0 || size < 0) break;
      const p = o + il + sl;
      const unknownSize = size === 2 ** (7 * sl) - 1;
      const e = unknownSize ? end : Math.min(end, p + size);
      if (depth === 0) info.boxes.push({ offset: o, length: e - o, name: id === 0x1a45dfa3 ? 'EBML' : id === 0x18538067 ? 'Segment' : `0x${id.toString(16)}`, label: id === 0x1a45dfa3 ? 'EBML header' : id === 0x18538067 ? 'Segment: info, tracks, clusters' : 'Element' });
      const str = () => utf8(b.subarray(p, e));
      const uint = () => { let v = 0; for (let i = p; i < e; i++) v = v * 256 + b[i]; return v; };
      const flt = () => (e - p === 4 ? new DataView(b.buffer, b.byteOffset + p, 4).getFloat32(0) : new DataView(b.buffer, b.byteOffset + p, 8).getFloat64(0));
      switch (id) {
        case 0x4282: g('EBML header', 'Doc type', str()); if (str() === 'matroska') info.container = 'webm'; info.brands = [str()]; break;
        case 0x2ad7b1: timecodeScale = uint(); break;
        case 0x4489: duration = flt(); break;
        case 0x4d80: g('Segment info', 'Muxing app', str()); info.software ??= str(); break;
        case 0x5741: g('Segment info', 'Writing app', str()); info.software = str(); break;
        case 0x7ba9: g('Segment info', 'Title', str()); break;
        case 0x4461: {
          const ns = Number(new DataView(b.buffer, b.byteOffset + p, 8).getBigInt64(0));
          const d = new Date(Date.UTC(2001, 0, 1) + ns / 1e6);
          info.created = d.toISOString().replace('.000Z', 'Z');
          g('Segment info', 'Date (UTC)', info.created);
          break;
        }
        case 0xae: track = { kind: 'unknown', codec: '' }; info.tracks.push(track); break;
        case 0x83: if (track) { const t = uint(); track.kind = t === 1 ? 'video' : t === 2 ? 'audio' : t === 17 ? 'text' : `type ${t}`; } break;
        case 0x86: if (track) track.codec = str(); break;
        case 0xb0: if (track) track.width = uint(); break;
        case 0xba: if (track) track.height = uint(); break;
        case 0x22b59c: if (track) track.language = str(); break;
        case 0x1f43b675: return; // first cluster: media data follows, metadata is done
      }
      if (MASTER.has(id)) walk(p, e, depth + 1);
      if (unknownSize) return;
      o = e;
    }
  };
  walk(0, Math.min(b.length, 4 * 1024 * 1024), 0);
  if (duration) { info.duration = (duration * timecodeScale) / 1e9; g('Segment info', 'Duration', `${info.duration.toFixed(2)} s`); }
  if (!info.tracks.some((t) => t.kind === 'video')) info.warnings.push('No video track was found');
  return info;
}

/* ---------------- keyframes, in the browser ---------------- */

const wait = (el: HTMLMediaElement, ev: string, ms: number) => new Promise<void>((res, rej) => {
  const t = setTimeout(() => { el.removeEventListener(ev, ok); rej(new Error(`the browser did not answer (${ev})`)); }, ms);
  const ok = () => { clearTimeout(t); el.removeEventListener(ev, ok); res(); };
  el.addEventListener(ev, ok, { once: true });
});

export interface FrameGrab { keyframes: VideoKeyframe[]; sampled: number; width: number; height: number; duration: number; bitmaps: ImageBitmap[] }

/** Samples the video for scene cuts and keeps the first frame and the biggest cuts, up to `max` frames. */
export async function takeKeyframes(file: Blob, max = 8, onProgress?: (p: number) => void): Promise<FrameGrab> {
  const url = URL.createObjectURL(file);
  const v = document.createElement('video');
  v.muted = true; v.preload = 'auto'; v.playsInline = true; v.crossOrigin = 'anonymous';
  v.src = url;
  try {
    await Promise.race([wait(v, 'loadeddata', 20000), new Promise((_, rej) => v.addEventListener('error', () => rej(new Error(v.error?.message || 'this browser cannot decode the video (its codec may not be supported here)')), { once: true }))]);
    const W = v.videoWidth, H = v.videoHeight;
    if (!W || !H) throw new Error('the video has no picture this browser can show');
    const duration = isFinite(v.duration) ? v.duration : 0;
    const seek = async (t: number) => {
      if (Math.abs(v.currentTime - t) < 1e-3 && v.readyState >= 2) return;
      v.currentTime = t;
      await wait(v, 'seeked', 15000);
    };
    // small grey frames to find where the picture changes
    const N = duration > 0 ? Math.max(2, Math.min(60, Math.ceil(duration * 2))) : 1;
    const sw = 48, sh = Math.max(8, Math.round((48 * H) / W));
    const sc = document.createElement('canvas'); sc.width = sw; sc.height = sh;
    const sx = sc.getContext('2d', { willReadFrequently: true })!;
    const times: number[] = [], sigs: Float32Array[] = [];
    for (let i = 0; i < N; i++) {
      const t = N === 1 ? 0 : Math.min(duration - 0.05, (duration * i) / (N - 1));
      await seek(Math.max(0, t));
      sx.drawImage(v, 0, 0, sw, sh);
      const d = sx.getImageData(0, 0, sw, sh).data;
      const s = new Float32Array(sw * sh);
      for (let k = 0, j = 0; k < s.length; k++, j += 4) s[k] = 0.299 * d[j] + 0.587 * d[j + 1] + 0.114 * d[j + 2];
      times.push(Math.max(0, t)); sigs.push(s);
      onProgress?.((i + 1) / (N + max));
    }
    const change = sigs.map((s, i) => {
      if (!i) return 0;
      const p = sigs[i - 1];
      let a = 0;
      for (let k = 0; k < s.length; k++) a += Math.abs(s[k] - p[k]);
      return a / s.length;
    });
    // the first frame, then the biggest changes (scene cuts), at least two samples apart
    const pick: { i: number; why: string }[] = [{ i: 0, why: 'First frame' }];
    const order = change.map((c, i) => [c, i] as const).filter(([c, i]) => i > 0 && c > 8).sort((a, b) => b[0] - a[0]);
    for (const [, i] of order) {
      if (pick.length >= max) break;
      if (pick.every((p) => Math.abs(p.i - i) >= 2)) pick.push({ i, why: `Scene change (${change[i].toFixed(0)} grey levels on average)` });
    }
    // too few cuts: fill in evenly spread frames
    for (let k = 1; pick.length < Math.min(max, N) && k < N; k++) {
      const i = Math.round((k * (N - 1)) / Math.min(max, N - 1));
      if (pick.every((p) => Math.abs(p.i - i) >= 1)) pick.push({ i, why: 'Evenly spaced' });
      if (k > 3 * max) break;
    }
    pick.sort((a, b) => a.i - b.i);
    const fc = document.createElement('canvas'); fc.width = W; fc.height = H;
    const fx = fc.getContext('2d', { willReadFrequently: true })!;
    const keyframes: VideoKeyframe[] = [], bitmaps: ImageBitmap[] = [];
    for (const [n, p] of pick.entries()) {
      await seek(times[p.i]);
      fx.drawImage(v, 0, 0, W, H);
      keyframes.push({ time: times[p.i], change: change[p.i], png: fc.toDataURL('image/jpeg', 0.95), width: W, height: H, why: p.why });
      bitmaps.push(await createImageBitmap(fc));
      onProgress?.((N + n + 1) / (N + max));
    }
    return { keyframes, sampled: N, width: W, height: H, duration, bitmaps };
  } finally {
    v.removeAttribute('src'); v.load();
    URL.revokeObjectURL(url);
  }
}

/** a keyframe as a JPEG file, to open as a picture case or send to a reverse image search */
export async function keyframeFile(k: VideoKeyframe, videoName: string): Promise<File> {
  const blob = await (await fetch(k.png)).blob();
  const base = videoName.replace(/\.[^.]+$/, '');
  return new File([blob], `${base}_frame_${k.time.toFixed(2).replace('.', '-')}s.jpg`, { type: 'image/jpeg' });
}
