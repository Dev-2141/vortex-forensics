/**
 * Full metadata read: EXIF (IFD0, ExifIFD, GPS, IFD1), XMP, IPTC and ICC, kept
 * grouped the way a forensic tool shows them, plus a "device" summary that
 * answers "which phone or camera took this, when and where".
 */
import exifr from 'exifr';

export interface DeviceInfo {
  device?: string; // "Apple iPhone 13 Pro"
  make?: string;
  model?: string;
  lens?: string;
  software?: string;
  hostComputer?: string;
  serial?: string;
  taken?: string;
  /** which tag the capture time came from */
  takenFrom?: string;
  created?: string;
  modified?: string;
  offset?: string;
  gps?: { lat: number; lon: number; alt?: number };
  orientation?: string;
  exifSize?: string;
  focal?: string;
  aperture?: string;
  exposure?: string;
  iso?: string;
  flash?: string;
  colorSpace?: string;
  icc?: string;
  creatorTool?: string;
  history: string[];
  owner?: string;
}

export interface MetaRead {
  groups: Record<string, Record<string, string>>;
  device: DeviceInfo;
  fieldCount: number;
  thumbnail?: Uint8Array;
}

const fmt = (v: unknown): string => {
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return isNaN(v.getTime()) ? '' : v.toISOString().replace('T', ' ').slice(0, 19);
  if (v instanceof Uint8Array || ArrayBuffer.isView(v)) return `(${(v as Uint8Array).byteLength} bytes of binary data)`;
  if (Array.isArray(v)) return v.length > 12 ? `[${v.slice(0, 12).map(fmt).join(', ')}, …] (${v.length} values)` : v.map(fmt).join(', ');
  if (typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if ('value' in o && Object.keys(o).length <= 3) return fmt(o.value);
    return Object.entries(o).slice(0, 8).map(([k, x]) => `${k}: ${fmt(x)}`).join(' · ');
  }
  if (typeof v === 'number') return Number.isInteger(v) ? String(v) : String(Math.round(v * 10000) / 10000);
  return String(v).replace(/\0+$/, '').trim();
};

const GROUP_NAMES: Record<string, string> = { ifd0: 'Image (IFD0)', exif: 'Camera settings (EXIF)', gps: 'Location (GPS)', ifd1: 'Embedded thumbnail (IFD1)', interop: 'Interoperability', iptc: 'IPTC', icc: 'Colour profile (ICC)', xmp: 'XMP', jfif: 'JFIF', ihdr: 'PNG header' };

/** Reads from the whole file in memory (not in chunks), so EXIF stored late in a HEIC or after a large APP segment is still found. */
export async function readAllMetadata(file: Blob | Uint8Array): Promise<MetaRead> {
  let raw: Record<string, Record<string, unknown>> = {};
  try {
    raw = (await exifr.parse(file, { tiff: true, exif: true, gps: true, ifd1: true, interop: true, xmp: true, iptc: true, icc: true, jfif: true, ihdr: true, makerNote: false, userComment: true, mergeOutput: false, multiSegment: true, translateValues: true, reviveValues: true, sanitize: true })) ?? {};
  } catch {
    raw = {};
  }
  const groups: MetaRead['groups'] = {};
  let fieldCount = 0;
  for (const [g, vals] of Object.entries(raw)) {
    if (!vals || typeof vals !== 'object') continue;
    const name = GROUP_NAMES[g] ?? (g.length < 30 ? `XMP · ${g}` : g);
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(vals)) {
      const s = fmt(v);
      if (s) { out[k] = s.length > 400 ? `${s.slice(0, 400)}…` : s; fieldCount++; }
    }
    if (Object.keys(out).length) groups[name] = out;
  }

  const all: Record<string, unknown> = {};
  for (const vals of Object.values(raw)) if (vals && typeof vals === 'object') for (const [k, v] of Object.entries(vals)) if (!(k in all)) all[k] = v;
  const get = (...keys: string[]) => { for (const k of keys) { const s = fmt(all[k]); if (s) return s; } return undefined; };

  const make = get('Make');
  const model = get('Model');
  const device: DeviceInfo = {
    make,
    model,
    device: model ? (make && !model.toLowerCase().startsWith(make.split(' ')[0].toLowerCase()) ? `${make} ${model}` : model) : make,
    lens: get('LensModel', 'Lens', 'LensInfo'),
    software: get('Software'),
    hostComputer: get('HostComputer'),
    serial: get('BodySerialNumber', 'SerialNumber', 'InternalSerialNumber'),
    taken: get('DateTimeOriginal'),
    takenFrom: all.DateTimeOriginal ? 'DateTimeOriginal' : undefined,
    created: get('CreateDate', 'DateCreated'),
    modified: get('ModifyDate', 'MetadataDate'),
    offset: get('OffsetTimeOriginal', 'OffsetTime'),
    orientation: get('Orientation'),
    exifSize: all.ExifImageWidth ? `${fmt(all.ExifImageWidth)} × ${fmt(all.ExifImageHeight)}` : undefined,
    focal: all.FocalLength ? `${fmt(all.FocalLength)} mm${all.FocalLengthIn35mmFormat ? ` (${fmt(all.FocalLengthIn35mmFormat)} mm equivalent)` : ''}` : undefined,
    aperture: all.FNumber ? `f/${fmt(all.FNumber)}` : undefined,
    exposure: typeof all.ExposureTime === 'number' ? (all.ExposureTime < 1 ? `1/${Math.round(1 / all.ExposureTime)} s` : `${all.ExposureTime} s`) : undefined,
    iso: get('ISO', 'ISOSpeedRatings'),
    flash: get('Flash'),
    colorSpace: (() => { const c = get('ColorSpace'); return c === '1' ? 'sRGB' : c === '65535' ? 'Uncalibrated (often Adobe RGB)' : c; })(),
    icc: get('ProfileDescription', 'description'),
    creatorTool: get('CreatorTool'),
    owner: get('OwnerName', 'Artist', 'creator'),
    history: [],
  };
  // Some phones and gallery apps leave DateTimeOriginal out but keep the EXIF CreateDate
  // (DateTimeDigitized); it is the same moment for a camera photo, so use it and say so.
  if (!device.taken && all.CreateDate) { device.taken = fmt(all.CreateDate); device.takenFrom = 'CreateDate (DateTimeDigitized)'; }
  if (!device.taken && all.DateCreated) { device.taken = fmt(all.DateCreated); device.takenFrom = 'XMP DateCreated'; }
  const lat = all.latitude, lon = all.longitude;
  if (typeof lat === 'number' && typeof lon === 'number' && !(lat === 0 && lon === 0)) device.gps = { lat, lon, alt: typeof all.GPSAltitude === 'number' ? all.GPSAltitude : undefined };
  const hist = all.History ?? (raw.xmpMM as Record<string, unknown> | undefined)?.History;
  if (hist) {
    const list = Array.isArray(hist) ? hist : [hist];
    for (const h of list.slice(0, 20)) {
      const o = (h ?? {}) as Record<string, unknown>;
      const parts = [fmt(o.action), fmt(o.softwareAgent), fmt(o.when), fmt(o.changed)].filter(Boolean);
      if (parts.length) device.history.push(parts.join(' · '));
    }
  }

  let thumbnail: Uint8Array | undefined;
  try {
    const t = await exifr.thumbnail(file);
    if (t && t.byteLength > 200) thumbnail = t instanceof Uint8Array ? t : new Uint8Array(t as ArrayBuffer);
  } catch { /* no thumbnail */ }

  return { groups, device, fieldCount, thumbnail };
}
