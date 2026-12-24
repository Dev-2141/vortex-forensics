/**
 * Encoder signature database: which cameras wrote a given set of JPEG quantisation tables.
 *
 * encoders.json is built by backend/scripts/build_encoder_db.py from the camera JPEGs in the
 * metadata-extractor-images and digicam collections: every file with a camera make in its EXIF, its
 * tables hashed and listed with the make, model and software. IJG standard tables (written by libjpeg
 * in nearly every app and web service) are left out, because they name no camera.
 *
 * Measured by leaving each file out and looking it up among the others (420 camera files with their own
 * tables): 282 matched tables from the same make, 24 matched only other makes (makers share tables, for
 * example Leica and Panasonic), 114 matched nothing. So a match says which cameras use these tables;
 * a mismatch with the EXIF make is a note, not evidence of a re-save.
 */
import DB from './encoders.json';
import type { QuantTable } from './container';

interface Db { files: number; tables: number; entries: Record<string, [string, string, string, number][]> }
const db = DB as unknown as Db;

export interface EncoderMatch {
  key: string;
  /** cameras and software seen with exactly these tables, most files first */
  seen: { make: string; model: string; software: string; files: number }[];
  /** makes among them */
  makes: string[];
  dbFiles: number;
  dbTables: number;
}

function fnv(s: string, seed: number): number {
  let h = seed >>> 0;
  const b = new TextEncoder().encode(s);
  for (const c of b) { h ^= c; h = Math.imul(h, 0x01000193) >>> 0; }
  return h >>> 0;
}

/** the same hash as build_encoder_db.py: luminance and chrominance tables (index 0 and 1), stored order */
export function tableKey(tables: QuantTable[]): string {
  const s = tables.filter((t) => t.index < 2).sort((a, b) => a.index - b.index).map((t) => t.values.join(',')).join('|');
  const hex = (n: number) => n.toString(16).padStart(8, '0');
  return hex(fnv(s, 0x811c9dc5)) + hex(fnv(s, (0x01000193 ^ 0x5bd1e995) >>> 0));
}

export function lookupEncoder(tables: QuantTable[]): EncoderMatch {
  const key = tableKey(tables);
  const rows = db.entries[key] ?? [];
  const seen = rows.map(([make, model, software, files]) => ({ make, model, software, files }));
  const makes = [...new Set(seen.map((s) => s.make.split(/\s+/)[0].replace(/,$/, '')))];
  return { key, seen, makes, dbFiles: db.files, dbTables: db.tables };
}

/** first word of a make, lower case, for comparing "NIKON CORPORATION" with "Nikon" */
export const makeWord = (m?: string) => (m ?? '').trim().split(/\s+/)[0].toLowerCase().replace(/[^a-z0-9-]/g, '');
