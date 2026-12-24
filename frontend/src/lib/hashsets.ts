/**
 * Hash lookup against known-file lists that the analyst imports: lists of files to ignore (for example
 * the NIST NSRL reference set, or a company's own stock images) and lists of files of interest (for
 * example hashes shared by another investigator). Lists stay in this browser (IndexedDB).
 *
 * A list is any text or CSV file: every MD5 (32 hex digits), SHA-1 (40) or SHA-256 (64) in it is read,
 * with the rest of its line kept as a note when the list is small enough. An exact hash match means the
 * very same bytes; a list says nothing about a file that differs by one byte.
 */
import { idbGet, idbSet } from './idb';

export type HashSetKind = 'ignore' | 'alert';

export interface HashSet {
  id: string;
  name: string;
  kind: HashSetKind;
  addedAt: string;
  md5: number; sha1: number; sha256: number;
  /** hash (lower case) -> note from its line, or '' */
  hashes: Record<string, string>;
}

export interface HashSetInfo { id: string; name: string; kind: HashSetKind; addedAt: string; md5: number; sha1: number; sha256: number }
export interface HashHit { list: string; listId: string; kind: HashSetKind; algorithm: 'MD5' | 'SHA-1' | 'SHA-256'; hash: string; note: string }

const KEY = 'vx.hashsets.v1';
let cache: HashSet[] | null = null;

export async function loadHashSets(): Promise<HashSet[]> {
  if (cache) return cache;
  try { cache = (await idbGet<HashSet[]>(KEY)) ?? []; } catch { cache = []; }
  return cache;
}

async function save(sets: HashSet[]) {
  cache = sets;
  try { await idbSet(KEY, sets); } catch { /* lists live for this visit only */ }
}

export const infoOf = (s: HashSet): HashSetInfo => ({ id: s.id, name: s.name, kind: s.kind, addedAt: s.addedAt, md5: s.md5, sha1: s.sha1, sha256: s.sha256 });

const NOTE_LIMIT = 200_000;

/** Reads every MD5, SHA-1 and SHA-256 in a text or CSV list. */
export function parseHashList(text: string): { hashes: Record<string, string>; md5: number; sha1: number; sha256: number } {
  const hashes: Record<string, string> = {};
  let md5 = 0, sha1 = 0, sha256 = 0;
  const lines = text.split(/\r?\n/);
  const keepNotes = lines.length <= NOTE_LIMIT;
  for (const line of lines) {
    const found = line.match(/\b[0-9a-fA-F]{64}\b|\b[0-9a-fA-F]{40}\b|\b[0-9a-fA-F]{32}\b/g);
    if (!found) continue;
    const note = keepNotes ? line.replace(/\b[0-9a-fA-F]{32,64}\b/g, '').replace(/["',;\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80) : '';
    for (const h of found) {
      const k = h.toLowerCase();
      if (k in hashes) continue;
      hashes[k] = note;
      if (k.length === 32) md5++; else if (k.length === 40) sha1++; else sha256++;
    }
  }
  return { hashes, md5, sha1, sha256 };
}

export async function addHashSet(name: string, kind: HashSetKind, text: string): Promise<HashSetInfo> {
  const p = parseHashList(text);
  if (!p.md5 && !p.sha1 && !p.sha256) throw new Error('No MD5, SHA-1 or SHA-256 hashes were found in that file');
  const set: HashSet = { id: crypto.randomUUID(), name, kind, addedAt: new Date().toISOString(), ...p };
  await save([...(await loadHashSets()), set]);
  return infoOf(set);
}

export async function removeHashSet(id: string) {
  await save((await loadHashSets()).filter((s) => s.id !== id));
}

export async function lookupHashes(h: { md5: string; sha1?: string; sha256: string }): Promise<HashHit[]> {
  const out: HashHit[] = [];
  for (const s of await loadHashSets()) {
    for (const [algorithm, v] of [['SHA-256', h.sha256], ['SHA-1', h.sha1], ['MD5', h.md5]] as const) {
      if (!v) continue;
      const k = v.toLowerCase();
      if (k in s.hashes) { out.push({ list: s.name, listId: s.id, kind: s.kind, algorithm, hash: k, note: s.hashes[k] }); break; }
    }
  }
  return out;
}
