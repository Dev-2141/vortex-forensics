/**
 * Runs every browser check on one file and turns the raw measurements into
 * check results. Thresholds are first settings, tuned on a handful of samples;
 * their error rates were measured afterwards on labelled photos (measured.ts, Eval v5).
 */
import { notRun, type CheckResult, type Strength } from './checks';
import { parseContainer, type Container, type JpegInfo, type Segment } from './container';
import { readAllMetadata, type DeviceInfo } from './metadata';
import { scanProvenance, type Marker } from './provenance';
import type { C2paSummary } from './c2pa';
import { validateC2pa, type C2paValidation } from './c2paVerify';
import { readLabels, type LabelResult } from './labels';
import type { TraceResult } from './tracenet';
import type { ThreatReport } from './threats';
import type { PrnuResult } from './prnu';
import type { LightingResult } from './lighting';
import { naturalOrder } from './dq';
import { lookupEncoder, makeWord, type EncoderMatch } from './encoders';
import type { WatermarkOut } from './watermark';
import { SOFT_FACE } from './faces';
import { compareThumbnail, copyMoveAsync, gridAndWatermarkAsync, type GridMapOut, ela, histogram, jpegGhost, noise, spectrum, type CloneOut, type ElaOut, type GhostOut, type HistOut, type NoiseOut, type SpectrumOut, type ThumbOut } from './pixels';

export interface StructureSummary {
  format: Container['format'];
  size: number;
  segments: Segment[];
  jpeg?: JpegInfo;
  trailing: Container['trailing'];
  headHex: string[];
  warnings: string[];
  icc?: string;
  pngTextKeys: string[];
  xmpBytes: number;
  heif?: Container['heif'];
}

export interface Analysis {
  device: DeviceInfo;
  groups: Record<string, Record<string, string>>;
  fieldCount: number;
  structure: StructureSummary;
  markers: Marker[];
  c2pa?: C2paSummary;
  /** signature and hash-binding check of the content credentials, when the file has them */
  c2paValidation?: C2paValidation;
  /** text read in the corners and the AI labels found in it (labels.ts) */
  visibleLabels?: LabelResult;
  digitalSourceType?: string;
  xmpRaw?: string;
  maps: Partial<Record<'ela' | 'noise' | 'spectrum' | 'ghost' | 'clone' | 'thumb' | 'regions' | 'tracenet' | 'grid' | 'faces', string>>;
  /** double-JPEG grid tests (BAG and ADQ), JPEG files only */
  grid?: GridMapOut['grid'];
  /** the open invisible watermark that Stable Diffusion's scripts write */
  watermark?: WatermarkOut;
  /** faces found and compared with their surroundings (faces.ts) */
  faces?: import('./faces').FacesOut;
  /** cameras seen with this file's quantisation tables (encoders.ts) */
  encoder?: EncoderMatch;
  /** the in-app AI detector (Vortex detector v4) */
  trace?: Omit<TraceResult, 'maps'>;
  /** the in-app hidden-threat scan */
  threats?: ThreatReport;
  /** camera sensor fingerprint test, when the analyst ran it */
  prnu?: PrnuResult;
  /** lighting directions traced by the analyst */
  lighting?: LightingResult;
  ela?: Omit<ElaOut, 'map'>;
  noise?: Omit<NoiseOut, 'map'>;
  spectrum?: Omit<SpectrumOut, 'map'>;
  ghost?: Omit<GhostOut, 'map'>;
  clone?: Omit<CloneOut, 'map'>;
  thumb?: Omit<ThumbOut, 'thumb'>;
  hist?: HistOut;
  cameraIntact: boolean;
  /** which camera fields are absent, and the likely reasons, written for the device card */
  cameraGaps?: { missing: string[]; reasons: string[] };
}

/** Plain reasons for missing camera fields, most likely first, from what the file itself shows. */
export function cameraGapReasons(c: Container, fieldCount: number, d: DeviceInfo, markers: Marker[]): string[] {
  const r: string[] = [];
  const ai = markers.find((m) => m.kind === 'ai-generated' || m.kind === 'ai-edited');
  if (ai) r.push(`An AI tool made or changed it (${ai.label.replace(/\.$/, '')}). AI apps do not record a camera.`);
  if (c.format === 'png') r.push('It is a PNG, the format of screenshots, AI image apps and web exports. Phone cameras save JPEG or HEIC.');
  if (c.format === 'webp') r.push('It is a WEBP, the format websites and some messengers use. Phone cameras save JPEG or HEIC.');
  if (d.software && !d.make) r.push(`It was last saved by "${d.software}", which did not keep the camera fields.`);
  if (c.format === 'jpeg' && fieldCount === 0) r.push(`It was re-encoded without any metadata${c.jpeg?.quality ? ` (standard tables at quality ${c.jpeg.quality})` : ''}. WhatsApp, Telegram, Instagram, Facebook, Snapchat and "save image" from a website all do this.`);
  else if (fieldCount === 0) r.push('The file has no metadata at all, which happens when an app or website re-saves it.');
  r.push('Phones keep the camera fields only in the original file. Sharing with "remove location and metadata" on, sending through a messenger, a screenshot, or an edited and exported copy all lose them.');
  r.push('To keep them on Windows, copy the original over USB (Photos app import or File Explorer), or download it from Google Photos, OneDrive or iCloud as the original, not a shared link or a WhatsApp copy.');
  return r;
}

export const RUN_ORDER = ['provenance', 'metadata', 'structure', 'thumbnail', 'ela', 'ghost', 'dq', 'noise', 'spectrum', 'copy-move', 'faces', 'histogram', 'ai-detector', 'ai-regions', 'threats', 'prnu', 'lighting'];

const flag = (id: string, strength: Strength, summary: string, evidence: string[], signal: CheckResult['signal'] = 'edit', score?: number): Omit<CheckResult, 'durationMs'> => ({ id, status: 'flag', strength, signal, summary, evidence, score });
const pass = (id: string, summary: string, evidence: string[], score?: number): Omit<CheckResult, 'durationMs'> => ({ id, status: 'pass', summary, evidence, score });
const unsure = (id: string, summary: string, evidence: string[], score?: number): Omit<CheckResult, 'durationMs'> => ({ id, status: 'inconclusive', summary, evidence, score });
const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;

export type Progress = (e: { id: string; state: 'running'; progress?: number; note?: string } | { id: string; state: 'done'; result: CheckResult }) => void;

export async function analyse(file: File, bitmap: ImageBitmap, onEvent: Progress, signal?: AbortSignal): Promise<{ results: CheckResult[]; analysis: Analysis }> {
  // the two slowest checks run in workers from the start; their steps wait for them in turn
  const cloneP = copyMoveAsync(bitmap);
  const labelsP = readLabels(bitmap);
  const bytes = new Uint8Array(await file.arrayBuffer());
  const container0 = parseContainer(bytes);
  const luma = container0.jpeg?.tables.find((t) => t.index === 0);
  const gridP = gridAndWatermarkAsync(bitmap, container0.format === 'jpeg' && luma ? naturalOrder(luma.values) : undefined).catch((e) => ({ error: String(e) }));
  const results: CheckResult[] = [];
  const A: Partial<Analysis> = { maps: {} };
  const yieldUi = () => new Promise((r) => setTimeout(r, 0));

  let container!: Container;
  let meta!: Awaited<ReturnType<typeof readAllMetadata>>;

  const step = async (id: string, fn: () => Promise<Omit<CheckResult, 'durationMs'>> | Omit<CheckResult, 'durationMs'>) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    onEvent({ id, state: 'running' });
    await yieldUi();
    const t0 = performance.now();
    let r: CheckResult;
    try {
      r = { ...(await fn()), durationMs: Math.round(performance.now() - t0) };
    } catch (e) {
      r = { id, status: 'inconclusive', summary: 'This check failed to run on this file', evidence: [String((e as Error)?.message ?? e)], durationMs: Math.round(performance.now() - t0) };
    }
    results.push(r);
    onEvent({ id, state: 'done', result: r });
  };

  container = container0;
  const prov = scanProvenance(container);
  meta = await readAllMetadata(bytes);
  A.device = meta.device;
  A.groups = meta.groups;
  A.fieldCount = meta.fieldCount;
  A.markers = prov.markers;
  A.c2pa = prov.c2pa;
  // content credentials are checked with the C2PA SDK (loaded only for files that carry them)
  const c2v = prov.c2pa?.manifests.length ? await validateC2pa(file, container.format) : undefined;
  A.c2paValidation = c2v;
  if (c2v) {
    const who = [c2v.commonName, c2v.issuer && c2v.issuer !== c2v.commonName ? `issued by ${c2v.issuer}` : ''].filter(Boolean).join(', ');
    if (c2v.tampered.length) {
      prov.markers.unshift({ kind: 'edited', strength: 'strong', label: 'C2PA content credentials are broken: the picture or its record changed after it was signed', where: 'C2PA hash binding', context: c2v.tampered.map((t) => t.explanation ?? t.code).slice(0, 3).join('; ') });
    } else if (c2v.validity === 'invalid') {
      prov.markers.unshift({ kind: 'provenance', strength: 'moderate', label: 'C2PA content credentials do not verify', where: 'C2PA signature', context: c2v.failures.map((t) => t.explanation ?? t.code).slice(0, 3).join('; ') });
    } else if (c2v.validity === 'valid') {
      prov.markers.push({ kind: 'provenance', strength: 'weak', label: 'C2PA signature and hash binding verified', where: 'C2PA SDK (c2pa-rs)', context: `${who ? `Signed by ${who}. ` : ''}The signer was not checked against a C2PA trust list.` });
    } else {
      prov.markers.push({ kind: 'provenance', strength: 'weak', label: 'The C2PA signature could not be checked in this browser', where: 'C2PA SDK', context: c2v.error });
    }
  }
  A.digitalSourceType = prov.digitalSourceType;
  A.xmpRaw = container.xmp.join('\n').slice(0, 20000) || undefined;
  A.structure = {
    format: container.format, size: container.size, segments: container.segments.slice(0, 120), jpeg: container.jpeg, trailing: container.trailing,
    headHex: container.headHex, warnings: container.warnings, icc: container.iccDescription, pngTextKeys: Object.keys(container.pngText), xmpBytes: container.xmp.reduce((a, x) => a + x.length, 0), heif: container.heif,
  };

  /* 1. provenance */
  await step('provenance', async () => {
    onEvent({ id: 'provenance', state: 'running', note: 'Reading text in the corners for visible AI labels' });
    const vl = await labelsP;
    A.visibleLabels = vl;
    for (const h of vl.hits.slice(0, 3)) {
      prov.markers.unshift({ kind: 'ai-generated', strength: h.strength, label: `Visible AI label "${h.text}" (${h.label}) printed at the ${h.where.replace('-', ' ')}`, where: 'Text on the picture (OCR)', context: `Read with ${Math.round(h.confidence * 100)}% confidence. Anyone can add or crop such a label, so it shows the file's history, not what the pixels are.` });
    }
    if (vl.error) prov.markers.push({ kind: 'provenance', strength: 'weak', label: 'The visible-label reader could not run', where: 'Text on the picture (OCR)', context: vl.error });
    onEvent({ id: 'provenance', state: 'running', note: 'Reading the invisible watermark Stable Diffusion writes' });
    const gw = await gridP;
    if ('wm' in gw) {
      A.watermark = gw.wm;
      for (const hit of gw.wm.hits) {
        prov.markers.unshift({ kind: 'ai-generated', strength: 'strong', label: `Invisible ${hit.name} watermark`, where: 'Invisible watermark (invisible-watermark dwtDct)', context: `${hit.agree} of ${hit.bits} hidden bits match the message, a chance of about 1 in ${Math.round(1 / Math.max(hit.chance, 1e-15)).toExponential(1)} on an unmarked picture. Stable Diffusion's own scripts write this mark on every picture they save.` });
      }
    }
    const ai = prov.markers.filter((m) => m.kind === 'ai-generated' || m.kind === 'ai-edited');
    const strongAi = ai.filter((m) => m.strength === 'strong');
    const ev = prov.markers.map((m) => `${m.label} — ${m.where}${m.offset !== undefined ? ` @ 0x${m.offset.toString(16)}` : ''}`);
    if (strongAi.length) return flag('provenance', 'strong', strongAi[0].label, ev, 'ai');
    if (ai.length) return flag('provenance', ai[0].strength, ai[0].label, ev, 'ai');
    if (c2v?.tampered.length) return flag('provenance', 'strong', 'Content credentials are broken: the picture or its record changed after it was signed', ev, 'edit');
    if (c2v?.validity === 'invalid') return flag('provenance', 'moderate', 'Content credentials are present but their signature does not verify', ev, 'edit');
    const edits = prov.markers.filter((m) => m.kind === 'edited');
    if (edits.length) return flag('provenance', 'weak', `${edits[0].label}. Opening and saving in an editor is not proof of manipulation on its own`, ev, 'edit');
    if (prov.c2pa?.active && c2v?.validity === 'valid') return pass('provenance', 'Content credentials verified (signature and hash binding intact) with no AI action recorded', ev);
    if (prov.c2pa?.active) return pass('provenance', 'Content credentials present with no AI action recorded; their signature could not be checked', ev);
    return unsure('provenance', 'No AI labels or content credentials in the file', ['Most apps and messengers strip these labels, so their absence is not evidence either way.', ...ev]);
  });

  /* 2. metadata */
  const d = meta.device;
  let cameraIntact = false;
  await step('metadata', () => {
    const ev: string[] = [`${meta.fieldCount} metadata fields read across ${Object.keys(meta.groups).length} groups`];
    const missing = [
      !d.make && !d.model ? 'camera make and model' : !d.make ? 'camera make' : !d.model ? 'camera model' : '',
      !d.taken ? 'capture date' : '',
    ].filter(Boolean);
    if (missing.length) A.cameraGaps = { missing, reasons: cameraGapReasons(container, meta.fieldCount, d, prov.markers) };
    if (container.format === 'heif') ev.push(`Read from the HEIC EXIF item${container.heif?.hasXmp ? ' and XMP item' : ''}`);
    if (!d.make && !d.model && !d.taken) return unsure('metadata', meta.fieldCount ? `No camera details in this file: no make, model or capture date (${meta.fieldCount} other fields)` : 'No metadata at all in this file, so no camera can be named', [...ev, ...A.cameraGaps!.reasons.slice(0, -2)]);
    if (d.device) ev.push(`Device: ${d.device}`);
    if (d.taken) ev.push(`Taken: ${d.taken}${d.offset ? ` (UTC${d.offset})` : ''}${d.takenFrom && d.takenFrom !== 'DateTimeOriginal' ? `, from ${d.takenFrom} because DateTimeOriginal is missing` : ''}`);
    if (d.lens) ev.push(`Lens: ${d.lens}`);
    if (d.gps) ev.push(`GPS: ${d.gps.lat.toFixed(5)}, ${d.gps.lon.toFixed(5)}`);
    if (d.software) ev.push(`Software: ${d.software}`);
    const notes: string[] = [];
    if (d.exifSize) {
      const [ew, eh] = d.exifSize.split('×').map((s) => parseInt(s));
      const same = (ew === bitmap.width && eh === bitmap.height) || (ew === bitmap.height && eh === bitmap.width);
      if (!same && ew && eh) notes.push(`EXIF says ${ew}×${eh} but the image is ${bitmap.width}×${bitmap.height} (resized or cropped after capture)`);
    }
    if (d.taken && d.modified) {
      // A date with no time (some cameras write only the day) is compared by day alone.
      const dayOnly = d.taken.length <= 10 || d.modified.length <= 10;
      const norm = (x: string) => (dayOnly ? x.slice(0, 10) : x).replace(' ', 'T');
      const t = Date.parse(norm(d.taken)), m = Date.parse(norm(d.modified));
      if (!isNaN(t) && !isNaN(m) && m - t > 120000) notes.push(`Modified ${d.modified}, after capture at ${d.taken}`);
      if (!isNaN(t) && !isNaN(m) && t - m > 120000) notes.push(`Modify date ${d.modified} is before the capture date ${d.taken}`);
    }
    if (d.history.length) notes.push(`XMP edit history lists ${d.history.length} step(s)`);
    if (missing.length) {
      const named = d.device ? `Camera named (${d.device})` : d.taken ? `Capture date present (${d.taken})` : 'Some camera fields present';
      return unsure('metadata', `${named}, but no ${missing.join(' and no ')}`, [...ev, `Missing: ${missing.join(', ')}`, ...notes]);
    }
    // A later modify date alone is common (in-camera edits, rotation, phone gallery apps),
    // so it stays a note and does not void the camera record. A size change or an edit
    // history does.
    const serious = notes.filter((n) => !/^Modified /.test(n));
    const editor = prov.markers.find((m) => m.kind === 'edited' && m.where !== 'C2PA manifest' && !m.where.startsWith('C2PA'));
    if (editor) ev.push(`${editor.label}, so this is not the camera's original file`);
    if (!serious.length && !editor) cameraIntact = true;
    if (notes.length) return flag('metadata', 'weak', notes[0], [...ev, ...notes]);
    return pass('metadata', `Consistent camera metadata from ${d.device}`, ev);
  });

  /* 3. structure */
  await step('structure', () => {
    const j = container.jpeg;
    const ev: string[] = [`${container.format.toUpperCase()} · ${container.segments.length} segments · ${container.size.toLocaleString()} bytes`];
    container.warnings.forEach((w) => ev.push(w));
    const h = container.heif;
    if (h) {
      ev.push(`Brand ${h.majorBrand} (compatible: ${h.brands.join(', ')}) · ${h.codec}`);
      ev.push(`${h.items.length} items: ${Object.entries(h.items.reduce<Record<string, number>>((a, i) => ({ ...a, [i.type]: (a[i.type] ?? 0) + 1 }), {})).map(([k, n]) => `${n} × ${k}`).join(', ')}`);
      if (h.tiles) ev.push(`Primary picture is a grid of ${h.tiles} tiles, as iPhone and Samsung cameras write`);
      ev.push(`EXIF item ${h.hasExif ? 'present' : 'absent'} · XMP item ${h.hasXmp ? 'present' : 'absent'} · thumbnail ${h.hasThumbnail ? 'present' : 'absent'} · depth or auxiliary image ${h.hasDepth ? 'present' : 'absent'}${h.hasGainMap ? ' · HDR gain map present' : ''}`);
    }
    if (j) {
      ev.push(`${j.width}×${j.height}, ${j.process}, ${j.subsampling}, ${j.huffman} Huffman tables`);
      ev.push(`Quantisation tables: ${j.tables.length}, ${j.standardTables ? `standard IJG tables at quality ${j.quality}` : `custom tables, estimated quality ${j.quality}`}`);
      if (!j.standardTables && j.tables.length) {
        const enc = lookupEncoder(j.tables);
        A.encoder = enc;
        if (enc.seen.length) {
          const names = enc.seen.slice(0, 3).map((x) => `${x.make} ${x.model}`.trim()).join(', ');
          ev.push(`Encoder database: these exact tables were written by ${names}${enc.seen.length > 3 ? ` and ${enc.seen.length - 3} more` : ''} (${enc.seen.reduce((a, x) => a + x.files, 0)} reference files)`);
          const exif = makeWord(meta.device.make);
          if (exif && !enc.makes.some((m) => makeWord(m) === exif)) ev.push(`The EXIF names ${meta.device.make}, but these tables were seen only from ${enc.makes.join(', ')}. Makers share tables (in the reference set, 24 of 306 matched files matched only other makes), so this is a note, not evidence of a re-save`);
        } else ev.push(`Encoder database: these tables are not among the ${enc.dbTables} camera table sets in the database (${enc.dbFiles} reference files); many phones compute new tables for every photo`);
      }
    }
    const t = container.trailing;
    if (t) {
      const head = bytes.subarray(t.offset, t.offset + 64);
      const txt = String.fromCharCode(...bytes.subarray(t.offset, Math.min(bytes.length, t.offset + 4096)));
      const mpf = container.segments.some((s) => s.id === 'MPF');
      ev.push(`${t.length.toLocaleString()} bytes after the end of the image: ${t.kind}`);
      if (mpf && head[0] === 0xff && head[1] === 0xd8) return pass('structure', 'Extra images after the main one are declared by MPF (depth map or HDR gain map)', ev);
      if (/SEFH|SEFT/.test(String.fromCharCode(...bytes.subarray(Math.max(t.offset, bytes.length - 64))))) return pass('structure', 'Samsung camera trailer after the image (normal for Galaxy phones)', ev);
      if (/executable|archive|script|PDF/i.test(t.kind)) return flag('structure', 'strong', `${t.kind.charAt(0).toUpperCase()}${t.kind.slice(1)} is hidden after the end of the image data`, ev, 'threat');
      // measured on 154 camera originals: a second JPEG (preview or full-size copy) and zero padding with leftover
      // memory-card data are what cameras themselves leave after the picture
      let zeros = 0;
      while (zeros < t.length && bytes[t.offset + zeros] === 0) zeros++;
      const soi = head.findIndex((b, i) => b === 0xff && head[i + 1] === 0xd8 && head[i + 2] === 0xff);
      if (soi >= 0) { ev.push('Many cameras store a preview or a full-size copy as a second JPEG after the main picture; it can also hide a picture, so open it if it matters'); return pass('structure', 'A second JPEG picture follows the main one (common for camera previews)', ev); }
      const after = String.fromCharCode(...bytes.subarray(t.offset + zeros, t.offset + zeros + 8));
      if (zeros >= 128 && /^(PK\x03\x04|MZ|%PDF|\x7fELF|Rar!|7z\xbc\xaf|<\?php|<script)/.test(after)) return flag('structure', 'strong', 'An executable, archive or script is hidden after zero padding at the end of the image', ev, 'threat');
      if (zeros >= 128) { ev.push(`${zeros.toLocaleString()} zero bytes, then other data: older cameras pad files to a fixed size and can leave old memory-card data there`); return pass('structure', 'Zero padding after the image, as older cameras write', ev); }
      if (t.length > 2048 && !/^\0+$/.test(txt)) return flag('structure', 'moderate', `${t.length.toLocaleString()} bytes of ${t.kind} hidden after the image`, ev, 'threat');
    }
    // Many cameras (several Nikon, Canon and phone models) use scaled standard tables, so
    // standard tables next to camera EXIF are recorded, not flagged.
    if (j && cameraIntact && j.standardTables) ev.push('Standard tables next to camera metadata: some cameras use these; others point to a re-save by an app');
    if (h) {
      if (container.warnings.length) return unsure('structure', container.warnings[0], ev);
      const camLike = h.tiles && h.hasExif;
      return pass('structure', camLike ? 'HEIC laid out the way phone cameras write it (tiled HEVC picture with an EXIF item)' : `HEIC structure is well formed${h.hasExif ? '' : ', but it has no EXIF item, so it is not a camera original'}`, ev);
    }
    if (!j) return pass('structure', `${container.format.toUpperCase()} structure is well formed`, ev);
    return pass('structure', j.standardTables ? `Last saved by a libjpeg-style encoder at quality ${j.quality} (most apps and web services)` : `Last saved with custom tables at quality ≈${j.quality} (camera firmware or an editor)`, ev);
  });

  /* 4. thumbnail */
  await step('thumbnail', async () => {
    if (!meta.thumbnail && container.format === 'heif') return unsure('thumbnail', container.heif?.hasThumbnail ? 'This HEIC stores its thumbnail as a separate HEVC picture; comparing it is not built yet' : 'No thumbnail inside this HEIC', ['HEIC keeps thumbnails as their own items, not inside the EXIF block']);
    if (!meta.thumbnail) return unsure('thumbnail', 'No embedded thumbnail to compare', [meta.fieldCount ? 'The EXIF block has no IFD1 thumbnail. Phones write one, and most apps drop it when they re-save.' : 'The file has no EXIF block, so there is no thumbnail to compare.']);
    const t = await compareThumbnail(bitmap, meta.thumbnail);
    if (!t) return unsure('thumbnail', 'Embedded thumbnail could not be decoded', []);
    A.maps!.thumb = t.thumb;
    A.thumb = { similarity: t.similarity, aspectMatch: t.aspectMatch, size: t.size, flat: t.flat };
    if (t.flat) return unsure('thumbnail', 'The picture is almost uniformly dark or flat, so the thumbnail cannot be compared', [`Thumbnail ${t.size}`, 'Too little detail in the main image or the thumbnail for a correlation to mean anything']);
    const ev = [`Thumbnail ${t.size}`, `Correlation with the main image: ${t.similarity.toFixed(3)}`, `Aspect ratio ${t.aspectMatch ? 'matches' : 'differs'}`];
    if (t.similarity < 0.55) return flag('thumbnail', 'strong', 'The embedded thumbnail shows a different picture from the main image', ev, 'edit', 1 - t.similarity);
    if (!t.aspectMatch) return flag('thumbnail', 'moderate', 'The embedded thumbnail has a different shape: the image was cropped after capture', ev, 'edit', 1 - t.similarity);
    if (t.similarity < 0.8) return flag('thumbnail', 'weak', 'The thumbnail differs a little from the main image', ev, 'edit', 1 - t.similarity);
    return pass('thumbnail', 'Embedded thumbnail matches the main image', ev, 1 - t.similarity);
  });

  /* 5. ELA */
  await step('ela', async () => {
    const e = await ela(bitmap);
    A.maps!.ela = e.map;
    const { map: _m, ...rest } = e; void _m;
    A.ela = rest;
    const ev = [...(container.format === 'heif' ? ['Run on the decoded HEIC pictures, so it shows the first JPEG-style save of an HEVC image'] : []), `Re-saved at JPEG quality 90 and compared, analysed at ${e.size} px`, `Mean error level ${e.mean.toFixed(2)} (0–255)`, `${p1(e.outlierShare)} of ${e.blocks.toLocaleString()} blocks stand out; largest connected patch ${p1(e.cluster)} of the frame`];
    if (e.outlierShare >= 0.15) return unsure('ela', 'Error levels vary across the whole frame (busy or heavily recompressed image)', ev, e.cluster);
    if (e.cluster >= 0.01) return flag('ela', 'moderate', `One patch (${p1(e.cluster)} of the frame) has a different error level from the rest`, ev, 'edit', e.cluster);
    if (e.cluster >= 0.004) return flag('ela', 'weak', 'A small patch has a different error level', ev, 'edit', e.cluster);
    return pass('ela', 'Error levels are even across the frame', ev, e.cluster);
  });

  /* 6. ghost */
  await step('ghost', async () => {
    if (container.format === 'heif') return unsure('ghost', 'Not run: HEIC uses HEVC compression, and JPEG ghosts only exist in JPEG files', ['Convert-and-compare tests for HEVC are not built yet']);
    if (container.format !== 'jpeg') return unsure('ghost', `Not run: a ${container.format.toUpperCase()} has no JPEG compression history to test`, ['This test needs a JPEG file']);
    const g = await jpegGhost(bitmap);
    A.maps!.ghost = g.map;
    const { map: _m, ...rest } = g; void _m;
    A.ghost = rest;
    const q2 = container.jpeg?.quality;
    const ev = [`Crop ${g.crop} re-saved at 15 qualities (30–100)`, `Current save quality ≈${q2 ?? '?'}`, g.dips.length ? `Error dips at quality ${g.dips.join(', ')}: a sign of an earlier save at that quality` : 'No dip below the current quality', `${p1(g.offShare)} of textured blocks have a different compression history; largest patch ${p1(g.cluster)}`];
    if (g.offShare > 0.02 && g.offShare < 0.3 && g.cluster >= 0.012) return flag('ghost', 'moderate', `A patch (${p1(g.cluster)} of the crop) was compressed differently from the rest`, ev, 'edit', g.cluster);
    if (g.dips.length) return unsure('ghost', `Saved at least twice; an earlier save at about quality ${g.dips[0]}`, ev, g.cluster);
    return pass('ghost', 'One consistent compression history across the crop', ev, g.cluster);
  });

  /* 6b. double JPEG grid */
  await step('dq', async () => {
    if (container.format !== 'jpeg') return unsure('dq', `Not run: a ${container.format.toUpperCase()} has no JPEG block grid to test`, ['These tests need a JPEG file']);
    const gw = await gridP;
    if (!('grid' in gw)) return unsure('dq', 'The grid tests could not run on this file', [gw.error]);
    const g = gw.grid;
    if (gw.map) A.maps!.grid = gw.map;
    A.grid = g;
    const ev = [
      `Main 8 × 8 grid at column phase ${g.phase[0]}, row phase ${g.phase[1]}; it stands out ${g.gridStrength.toFixed(2)}× over the other phases`,
      `Block artifact grid (BAG): ${g.windows.toLocaleString()} windows of 64 × 64 px judged, ${p1(g.shiftedShare)} with a shifted grid; largest patch with one shift ${p1(g.shiftedCluster)} of the frame`,
    ];
    const a = g.adq;
    if (a && a.periodic >= 2) ev.push(`Aligned double quantisation (ADQ): ${a.periodic} of 15 DCT frequencies show the pattern of an earlier, coarser save (step ratios ${a.periods.slice(0, 6).join(', ')}); ${p1(a.singleShare)} of textured blocks look saved only once; largest such patch ${p1(a.singleCluster)} of the frame`);
    else ev.push('Aligned double quantisation (ADQ): no sign of an earlier, coarser save on the same grid, so this test does not apply (camera originals and pictures first saved at a higher quality look like this)');
    if (a && a.periodic >= 2 && a.singleCluster >= 0.01) return flag('dq', 'moderate', `A patch (${p1(a.singleCluster)} of the frame) lacks the double-save pattern of the rest of the picture: it was pasted or painted in after the first save`, ev, 'edit', Math.min(1, a.singleCluster * 20));
    if (g.shiftedCluster >= 0.02) return flag('dq', 'weak', `A patch (${p1(g.shiftedCluster)} of the frame) carries a JPEG grid shifted against the rest: it may come from another JPEG`, ev, 'edit', Math.min(1, g.shiftedCluster * 20));
    if (a && a.periodic >= 2) return pass('dq', 'Saved twice on the same grid, and the whole picture shares that history', ev, a.singleCluster * 20);
    return pass('dq', 'One JPEG grid across the picture; no patch with a shifted grid', ev, g.shiftedCluster * 20);
  });

  /* 7. noise */
  await step('noise', () => {
    const n = noise(bitmap);
    A.maps!.noise = n.map;
    const { map: _m, ...rest } = n; void _m;
    A.noise = rest;
    const ev = [`Median noise level σ ${n.medianSigma.toFixed(2)}`, `Uniformity ${n.uniformity.toFixed(2)} (1 = even)`, `${p1(n.lowShare)} of blocks much smoother than expected, ${p1(n.highShare)} much rougher; largest patch ${p1(n.cluster)}`];
    if (n.cluster >= 0.03 && n.lowShare + n.highShare < 0.35) return flag('noise', 'weak', `A region (${p1(n.cluster)} of the frame) has a different noise level`, ev, 'edit', n.cluster);
    return pass('noise', 'Noise level is consistent for each brightness', ev, n.cluster);
  });

  /* 8. spectrum */
  await step('spectrum', () => {
    const s = spectrum(bitmap);
    A.maps!.spectrum = s.map;
    const { map: _m, ...rest } = s; void _m;
    A.spectrum = rest;
    const ev = [`${s.size}×${s.size} native-resolution crop, high-pass residual, Hann window`, `${s.offGridPeaks} periodic peaks off the 8×8 JPEG grid, ${s.gridPeaks} on it`];
    if (s.offGridPeaks >= 8) return flag('spectrum', 'weak', `${s.offGridPeaks} periodic peaks: resampling or generator up-sampling`, ev, 'ai', Math.min(1, s.offGridPeaks / 20));
    return pass('spectrum', 'No strong periodic pattern beyond the JPEG grid', ev, Math.min(1, s.offGridPeaks / 20));
  });

  /* 9. copy-move */
  await step('copy-move', async () => {
    const c = await cloneP;
    A.maps!.clone = c.map;
    const { map: _m, ...rest } = c; void _m;
    A.clone = rest;
    const t = c.topShift;
    const ev = [
      `${c.blocks.toLocaleString()} textured blocks compared on a ${c.analysedAt} copy`,
      t ? `Best candidate offset (${t.dx}, ${t.dy}) px with ${t.count} block pairs (next offset ${c.second}); the patch that matches in both picture and fine grain covers ${c.perTenThousand.toFixed(1)} per 10 000 pixels` : 'No repeated blocks',
    ];
    if (t && c.repeatShare >= 0.1) ev.push('The same match appears at twice or half the offset, which is what a repeating object (a chart, a printed pattern, a row of windows) does, so it is not counted as a clone');
    if (c.verdict === 'clone') return flag('copy-move', 'strong', `A region was copied ${Math.round(Math.hypot(t!.dx, t!.dy))} px across the image (its fine grain was copied with it)`, ev, 'edit', Math.min(1, c.perTenThousand / 60));
    if (c.verdict === 'possible') {
      ev.push('Other offsets got nearly as many block matches, so this may be a repeating pattern in the scene rather than a clone');
      return flag('copy-move', 'moderate', 'Possible cloned region: a patch matches another part of the picture, grain included', ev, 'edit', Math.min(1, c.perTenThousand / 60));
    }
    ev.push('Limit: a copy of a smooth area (sky, a wall) carries no texture to match, and a copy that was scaled, rotated or blurred is not searched for');
    return pass('copy-move', 'No copied region found', ev, Math.min(1, c.perTenThousand / 60));
  });

  /* 9b. faces */
  await step('faces', async () => {
    const gw = await gridP;
    if (!('faces' in gw)) return unsure('faces', 'The face check could not run on this file', [gw.error]);
    const f = gw.faces;
    A.faces = f;
    if (gw.facesMap) A.maps!.faces = gw.facesMap;
    if (f.error) return unsure('faces', 'The face finder could not run in this browser', [f.error]);
    if (!f.faces.length) return unsure('faces', 'No frontal face found', ['Only faces seen from the front, larger than about 1/30 of the picture, are found (Haar cascade).']);
    const ev = [`${f.faces.length} face${f.faces.length > 1 ? 's' : ''} found (${f.analysedAt})`, ...f.faces.slice(0, 8).map((x, i) => `Face ${i + 1}: ${Math.round(x.w)} px wide, fine detail ${x.detailRatio.toFixed(2)}× its surroundings`)];
    const soft = f.faces.filter((x) => x.detailRatio < SOFT_FACE);
    ev.push('Face-swap tools make the new face at a low resolution and paste it back, so a swapped face is often softer than the hair and background around it. Make-up, portrait blur and a face in shade do the same, so this is a lead for the analyst.');
    if (soft.length) return flag('faces', 'weak', `${soft.length === 1 ? 'A face is' : `${soft.length} faces are`} much softer than ${soft.length === 1 ? 'its' : 'their'} surroundings (${soft.map((x) => x.detailRatio.toFixed(2)).join(', ')}× the detail): look at ${soft.length === 1 ? 'it' : 'them'} for a pasted face`, ev, 'ai', Math.min(1, 1 - soft[0].detailRatio));
    return pass('faces', `${f.faces.length} face${f.faces.length > 1 ? 's' : ''} as sharp as ${f.faces.length > 1 ? 'their' : 'its'} surroundings`, ev);
  });

  /* 10. histogram */
  await step('histogram', () => {
    const h = histogram(bitmap);
    A.hist = h;
    const ev = [`Tonal range ${h.range[0]}–${h.range[1]}`, `Comb score ${h.combScore.toFixed(3)} (${h.gaps} empty levels inside the range)`, `Clipped: ${p1(h.clipLow)} black, ${p1(h.clipHigh)} white`];
    if (h.combScore > 0.08) return flag('histogram', 'weak', 'Gaps and spikes in the histogram: levels or contrast were adjusted', ev, 'edit', Math.min(1, h.combScore * 4));
    return pass('histogram', 'Smooth histogram with no sign of a tone edit', ev, Math.min(1, h.combScore * 4));
  });

  /* tools the analyst runs from the case page */
  for (const id of ['prnu', 'lighting']) {
    const r = notRun(id);
    results.push(r);
    onEvent({ id, state: 'done', result: r });
  }

  A.cameraIntact = cameraIntact;
  return { results, analysis: A as Analysis };
}
