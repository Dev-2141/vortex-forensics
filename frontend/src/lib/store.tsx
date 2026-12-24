import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { idbDel, idbGet, idbSet } from './idb';
import type { CaseRecord, ReportRecord } from './pipeline';
import { sampleFile } from './samples';
import { appendEntry } from './custody';
import { checkDef, decideVerdict, type CheckResult } from './checks';
import type { Analysis } from './analysis';
import { fingerprintOf, REPORT_FORMAT, signText, type SignedReportFile } from './signing';

const STORAGE = 'vx.cases.v2';
const SEED_KEY = 'vx.seeds.v10';

/* The five cases from the reference table (page 5 of the Canva file), now real phone
 * photos from public/samples/ (sources and the truth about each in CREDITS.md). Their
 * verdicts are computed by the real checks, not set by hand. */
type Seed = { id: string; file: string; at: string; report: boolean };
const SEEDS: Seed[] = [
  { id: '2026-014', file: 'beach_cloned.jpg', at: '2026-12-15T17:43:00+05:30', report: true },
  { id: '2026-013', file: 'flowers_export.png', at: '2026-12-15T15:10:00+05:30', report: false },
  { id: '2026-012', file: 'capitol_whatsapp.jpg', at: '2026-12-14T11:26:00+05:30', report: false },
  { id: '2026-011', file: 'beach_ai_label.jpg', at: '2026-12-14T09:02:00+05:30', report: true },
  { id: '2026-010', file: 'capitol_pixel2.jpg', at: '2026-12-13T16:48:00+05:30', report: true },
];

export function reportText(c: CaseRecord): string {
  return JSON.stringify({
    case: c.id,
    file: c.fileName,
    sha256: c.sha256,
    md5: c.md5,
    verdict: c.verdict,
    evidence: c.evidence,
    reasons: c.reasons,
    checks: c.results.map((r) => [r.id, r.status, r.strength ?? null]),
    backend: c.backend ? { analysis: c.backend.report.id, version: c.backend.report.version, verdict: c.backend.report.verdict.label, probability: c.backend.report.verdict.probability_ai_or_edited, threats: c.backend.report.threats.overall } : null,
    custodyHead: c.custody[c.custody.length - 1]?.hash,
  });
}

/** The case as it stood when its report was signed (the custody log up to the signing entry). */
export function signedTextOf(c: CaseRecord): string {
  const i = c.custody.findIndex((e) => e.action === 'Report signed');
  return reportText({ ...c, custody: i >= 0 ? c.custody.slice(0, i) : c.custody });
}

/** A report as a stand-alone file anyone can check with the key inside it (Reports > Verify a report). */
export function signedReportFile(c: CaseRecord): SignedReportFile | null {
  const r = c.report;
  if (!r?.publicKey) return null;
  return {
    format: REPORT_FORMAT, report: r.id, createdAt: r.createdAt, signedText: r.signedText ?? signedTextOf(c), digest: r.digest,
    signature: r.signature, algorithm: 'ECDSA P-256 with SHA-256 (IEEE P1363 r||s)', publicKey: r.publicKey, keyFingerprint: r.keyFingerprint,
  };
}

/** Analyses one sample photo for real, in this browser. */
async function analyseSeed(s: Seed): Promise<CaseRecord> {
  const file = await sampleFile(s.file);
  const at = new Date(s.at);
  // the analysis engine is loaded only when it is needed, so the first page opens without it
  const { intake, finalize, runChecks } = await import('./pipeline');
  const ir = await intake(file, s.id, () => {}, at);
  const run = await runChecks(file, ir, () => {}, { useBackend: false });
  const c = await finalize(ir.partial, run, at);
  c.seeded = true;
  return c;
}

/** Reports are signed with this browser's own key, so they are added here, never shipped. */
async function signSeed(s: Seed, c: CaseRecord): Promise<CaseRecord> {
  return s.report ? attachReport(c, new Date(new Date(s.at).getTime() + 15 * 60000)) : c;
}

/**
 * The sample cases ship pre-analysed in public/seeds/cases.json, made by running exactly this
 * code on the sample photos (scripts/build_seeds.mjs), so they open at once instead of after a
 * minute of analysis. If the file is missing or out of date, they are analysed here instead.
 */
async function prebuilt(): Promise<CaseRecord[] | null> {
  try {
    if (new URLSearchParams(location.search).has('rebuild-seeds')) return null;
    const res = await fetch(`${import.meta.env.BASE_URL}seeds/cases.json`);
    if (!res.ok) return null;
    const data = (await res.json()) as { key: string; cases: CaseRecord[] };
    if (data.key !== SEED_KEY || !SEEDS.every((s) => data.cases.some((c) => c.id === s.id))) return null;
    return SEEDS.map((s) => data.cases.find((c) => c.id === s.id)!);
  } catch {
    return null;
  }
}

async function attachReport(c: CaseRecord, at = new Date()): Promise<CaseRecord> {
  const text = reportText(c);
  const { digest, signature, publicKey } = await signText(text);
  const report: ReportRecord = {
    id: `R-${c.id}`,
    createdAt: at.toISOString(),
    digest,
    signature,
    keyFingerprint: await fingerprintOf(publicKey),
    publicKey,
    signedText: text,
  };
  const custody = await appendEntry(c.custody, {
    actor: c.analyst,
    action: 'Report signed',
    detail: `${report.id} · digest ${digest.slice(0, 16)}…`,
    time: at.toISOString(),
  });
  return { ...c, custody, report };
}

interface Store {
  ready: boolean;
  cases: CaseRecord[];
  getCase: (id: string) => CaseRecord | undefined;
  nextId: () => string;
  addCase: (c: CaseRecord) => void;
  generateReport: (id: string) => Promise<CaseRecord>;
  logAction: (id: string, action: string, detail: string) => Promise<void>;
  addToolResult: (id: string, result: CheckResult, patch: Partial<Analysis>, detail: string) => Promise<void>;
  resetDemo: () => void;
  /** replaces a case with an edited copy (notes, a list re-check), logging is up to the caller */
  updateCase: (c: CaseRecord) => void;
  stats: { total: number; ai: number; fake: number; real: number; unclear: number; checks: number };
}

const Ctx = createContext<Store | null>(null);

function loadLocal(): CaseRecord[] {
  try { return JSON.parse(localStorage.getItem(STORAGE) ?? '[]') as CaseRecord[]; } catch { return []; }
}

async function loadSaved(): Promise<CaseRecord[]> {
  try {
    const v = await idbGet<CaseRecord[]>(STORAGE);
    if (v) return v;
    const old = loadLocal(); // carry over cases saved before IndexedDB was used
    return old;
  } catch {
    return loadLocal();
  }
}

async function persist(cases: CaseRecord[]) {
  try {
    await idbSet(STORAGE, cases);
    try { localStorage.removeItem(STORAGE); } catch { /* blocked */ }
  } catch {
    try { localStorage.setItem(STORAGE, JSON.stringify(cases)); } catch {
      // storage full or blocked: keep the newest five; otherwise cases live for this visit only
      try { localStorage.setItem(STORAGE, JSON.stringify(cases.slice(0, 5))); } catch { /* blocked */ }
    }
  }
}

/** The demo cases are analysed for real, one after another, then cached so the
 *  next visit opens instantly. */
/** Pixel checks are heavy work on the main thread, so building the demo cases waits
 *  until the opening animation has finished; otherwise it would stutter. */
function afterIntro(): Promise<void> {
  let seen = false;
  try { seen = sessionStorage.getItem('vx.intro-seen') === '1'; } catch { seen = true; }
  if (seen && !document.querySelector('[data-vx-splash]')) return Promise.resolve();
  return new Promise((res) => {
    const go = () => { window.removeEventListener('vx:intro-done', go); setTimeout(res, 600); };
    window.addEventListener('vx:intro-done', go);
    setTimeout(go, 10000);
  });
}

async function loadSeeds(): Promise<CaseRecord[]> {
  try {
    const cached = await idbGet<CaseRecord[]>(SEED_KEY);
    if (cached?.length === SEEDS.length && !new URLSearchParams(location.search).has('rebuild-seeds')) return cached;
  } catch { /* not cached */ }
  let unsigned = await prebuilt();
  if (!unsigned) {
    await afterIntro();
    unsigned = [];
    for (const s of SEEDS) unsigned.push(await analyseSeed(s));
    (window as unknown as { __vxSeeds?: unknown }).__vxSeeds = { key: SEED_KEY, cases: unsigned };
  }
  const built: CaseRecord[] = [];
  for (const [i, s] of SEEDS.entries()) built.push(await signSeed(s, unsigned[i]));
  idbSet(SEED_KEY, built).catch(() => { /* cache is optional */ });
  return built;
}

export function VortexProvider({ children }: { children: ReactNode }) {
  const [seeds, setSeeds] = useState<CaseRecord[]>([]);
  const [mine, setMine] = useState<CaseRecord[]>([]);
  const [ready, setReady] = useState(false);
  const loaded = useRef(false);

  useEffect(() => {
    let alive = true;
    (async () => {
      const saved = await loadSaved();
      if (!alive) return;
      setMine((m) => [...m, ...saved.filter((x) => !m.some((y) => y.id === x.id))]);
      loaded.current = true;
      const built = await loadSeeds();
      if (alive) { setSeeds(built); setReady(true); }
    })().catch((e) => { console.error(e); loaded.current = true; if (alive) setReady(true); });
    return () => { alive = false; };
  }, []);

  useEffect(() => {
    if (loaded.current) void persist(mine);
  }, [mine]);

  // Seeds change when a report is signed on one; keep the cache in step.
  useEffect(() => {
    if (seeds.length === SEEDS.length) idbSet(SEED_KEY, seeds).catch(() => { /* optional */ });
  }, [seeds]);

  const cases = useMemo(() => [...mine, ...seeds].sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [mine, seeds]);

  const getCase = useCallback((id: string) => cases.find((c) => c.id === id), [cases]);

  const nextId = useCallback(() => {
    const max = cases.reduce((m, c) => Math.max(m, Number(c.id.split('-')[1]) || 0), 14);
    return `2026-${String(max + 1).padStart(3, '0')}`;
  }, [cases]);

  const replace = useCallback((c: CaseRecord) => {
    if (c.seeded) setSeeds((s) => s.map((x) => (x.id === c.id ? c : x)));
    else setMine((m) => m.map((x) => (x.id === c.id ? c : x)));
  }, []);

  const addCase = useCallback((c: CaseRecord) => setMine((m) => [c, ...m.filter((x) => x.id !== c.id)]), []);

  const generateReport = useCallback(async (id: string) => {
    const c = cases.find((x) => x.id === id);
    if (!c) throw new Error('Case not found');
    const next = await attachReport(c);
    replace(next);
    return next;
  }, [cases, replace]);

  const logAction = useCallback(async (id: string, action: string, detail: string) => {
    const c = cases.find((x) => x.id === id);
    if (!c) return;
    const custody = await appendEntry(c.custody, { actor: c.analyst, action, detail });
    replace({ ...c, custody });
  }, [cases, replace]);

  /** Adds the result of an analyst tool (PRNU, lighting) to a case, re-applies the verdict rule and logs both. */
  const addToolResult = useCallback(async (id: string, result: CheckResult, patch: Partial<Analysis>, detail: string) => {
    const c = cases.find((x) => x.id === id);
    if (!c) return;
    const results = c.results.map((r) => (r.id === result.id ? result : r));
    const analysis = { ...c.analysis, ...patch };
    const v = decideVerdict(results, { cameraIntact: analysis.cameraIntact, device: analysis.device.device });
    let custody = await appendEntry(c.custody, { actor: c.analyst, action: `${checkDef(result.id).name} run`, detail: `${detail} · ${result.summary}`.slice(0, 240) });
    if (v.verdict !== c.verdict) {
      custody = await appendEntry(custody, { actor: 'Vortex', action: 'Verdict updated', detail: `${c.verdict.toUpperCase()} → ${v.verdict.toUpperCase()}${c.report ? ' · the signed report keeps the earlier verdict' : ''}` });
    }
    replace({ ...c, results, analysis, custody, ...v });
  }, [cases, replace]);

  const resetDemo = useCallback(() => {
    setMine([]);
    try { localStorage.removeItem(STORAGE); } catch { /* blocked */ }
    idbDel(STORAGE).catch(() => { /* blocked */ });
  }, []);

  const stats = useMemo(() => ({
    total: cases.length,
    ai: cases.filter((c) => c.verdict === 'ai').length,
    fake: cases.filter((c) => c.verdict === 'fake').length,
    real: cases.filter((c) => c.verdict === 'real').length,
    unclear: cases.filter((c) => c.verdict === 'unclear').length,
    checks: 10,
  }), [cases]);

  const value: Store = { ready, cases, getCase, nextId, addCase, generateReport, logAction, addToolResult, resetDemo, updateCase: replace, stats };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useVortex(): Store {
  const v = useContext(Ctx);
  if (!v) throw new Error('useVortex outside provider');
  return v;
}

export { attachReport };
