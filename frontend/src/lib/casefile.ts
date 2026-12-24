/**
 * Case files for working with other analysts: one JSON file that carries a whole case (results, maps,
 * custody log, signed report) and, if the analyst adds it, the original evidence file. Importing checks
 * the custody chain link by link and, when the original is inside, that its SHA-256 still matches, then
 * adds the case with a custody entry naming who imported it and from whom.
 */
import { appendEntry, verifyChain } from './custody';
import { sha256Hex } from './hash';
import type { CaseRecord } from './pipeline';

export const CASE_FORMAT = 'vortex-case/1';

export interface CaseFile {
  format: typeof CASE_FORMAT;
  exportedAt: string;
  exportedBy: string;
  case: CaseRecord;
  /** the original evidence file, base64, when it was added at export */
  original?: { name: string; type: string; size: number; base64: string };
}

const toB64 = async (b: Blob) => {
  const bytes = new Uint8Array(await b.arrayBuffer());
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
};

export async function makeCaseFile(c: CaseRecord, by: string, original?: File): Promise<CaseFile> {
  let orig: CaseFile['original'];
  if (original) {
    const h = await sha256Hex(await original.arrayBuffer());
    if (h !== c.sha256) throw new Error(`${original.name} is not this case's evidence: its SHA-256 is ${h.slice(0, 16)}…, the case's is ${c.sha256.slice(0, 16)}…`);
    orig = { name: original.name, type: original.type, size: original.size, base64: await toB64(original) };
  }
  return { format: CASE_FORMAT, exportedAt: new Date().toISOString(), exportedBy: by, case: c, original: orig };
}

export interface ImportCheck {
  file: CaseFile;
  chainOk: boolean;
  brokenAt?: number;
  originalOk?: boolean;
  originalFile?: File;
}

export async function readCaseFile(text: string): Promise<ImportCheck> {
  let f: CaseFile;
  try { f = JSON.parse(text); } catch { throw new Error('This is not a Vortex case file (it is not JSON)'); }
  if (f?.format !== CASE_FORMAT || !f.case?.id || !Array.isArray(f.case.custody)) throw new Error('This is not a Vortex case file (format vortex-case/1)');
  const chain = await verifyChain(f.case.custody);
  const bad = chain.find((x) => !x.ok);
  let originalOk: boolean | undefined, originalFile: File | undefined;
  if (f.original) {
    const bin = Uint8Array.from(atob(f.original.base64), (ch) => ch.charCodeAt(0));
    originalOk = (await sha256Hex(bin.buffer)) === f.case.sha256;
    originalFile = new File([bin], f.original.name, { type: f.original.type });
  }
  return { file: f, chainOk: !bad, brokenAt: bad?.seq, originalOk, originalFile };
}

/** the imported case, with its own id if the old one is taken here, and the import in its log */
export async function importedCase(chk: ImportCheck, newId: string, by: string): Promise<CaseRecord> {
  const c = { ...chk.file.case };
  const renamed = newId !== c.id;
  const custody = await appendEntry(c.custody, {
    actor: by,
    action: 'Case imported',
    detail: `From a case file exported by ${chk.file.exportedBy} on ${chk.file.exportedAt.slice(0, 10)} · custody chain ${chk.chainOk ? 'verified' : `broken at entry #${chk.brokenAt}`}${chk.file.original ? ` · original file ${chk.originalOk ? 'included, SHA-256 matches' : 'included, SHA-256 does NOT match'}` : ' · original file not included'}${renamed ? ` · was case ${c.id}` : ''}`,
  });
  return { ...c, id: newId, custody, seeded: false, importedFrom: { analyst: chk.file.exportedBy, at: chk.file.exportedAt, file: c.fileName } };
}
