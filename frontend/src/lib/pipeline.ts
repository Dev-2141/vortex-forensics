import { decideVerdict, notRun, type CheckResult, type Evidence, type Verdict } from './checks';
import { analyse, RUN_ORDER, type Analysis, type Progress } from './analysis';
import { DETECTOR, detectV3, rawPixels } from './tracenet';
import { threatScan } from './threats';
import { threatResult, traceResults } from './inapp';
import { appendEntry, type CustodyEntry } from './custody';
import { decodeImage, thumbnail } from './forensics';
import { hashFile } from './hash';
import { lookupHashes, type HashHit } from './hashsets';
import { phashTurns } from './phash';
import { grab as grabPixels } from './pixels';
import { analyzeOnBackend, apiBase, backendEnabled, backendResults, BackendError, health, type BackendRun } from './backend';

export { ACCEPTED, ACCEPT_ATTR, mimeOf, MAX_BYTES, validateFile } from './files';
import { isVideoFile, mimeOf, validateFile } from './files';
import { LEAD_ONLY, MEASURED } from './measured';
export const ANALYST = 'Analyst (this browser)';
/** the name this browser's analyst set on the Cases page (stored here only), or the default */
export function analystName(): string {
  try { return localStorage.getItem('vx.analyst')?.trim() || ANALYST; } catch { return ANALYST; }
}

export interface ReportRecord {
  id: string;
  createdAt: string;
  digest: string;
  signature: string;
  keyFingerprint: string;
  /** the public key that made the signature (reports signed before Dec 2026 lack it and verify only in the browser that signed them) */
  publicKey?: import('./signing').PublicKeyJwk;
  /** the exact text that was signed */
  signedText?: string;
}

export interface CaseRecord {
  id: string;
  fileName: string;
  fileSize: number;
  mime: string;
  width: number;
  height: number;
  sha256: string;
  md5: string;
  /** SHA-1, for hash lists that use it (cases opened before December 24 2026 lack it) */
  sha1?: string;
  /** perceptual hash of the picture and its three quarter turns (phash.ts), for finding the same picture in other cases */
  phash?: string[];
  /** matches in the analyst's known-file lists at intake (hashsets.ts) */
  hashHits?: HashHit[];
  /** a video case: what was read from the video and the keyframes checked (video.ts) */
  video?: import('./video').VideoInfo;
  /** imported from another analyst's case file */
  importedFrom?: { analyst: string; at: string; file: string };
  createdAt: string;
  analyst: string;
  verdict: Verdict;
  evidence: Evidence;
  reasons: string[];
  results: CheckResult[];
  custody: CustodyEntry[];
  thumb: string;
  preview: string;
  analysis: Analysis;
  report?: ReportRecord;
  seeded?: boolean;
  /** the Vortex backend's full report and key maps, when it was reachable */
  backend?: BackendRun;
  /** why the backend checks did not run, when they did not */
  backendNote?: string;
}

export class IntakeError extends Error {}

export interface IntakeResult {
  partial: Omit<CaseRecord, 'verdict' | 'evidence' | 'reasons' | 'results' | 'analysis'>;
  bitmap: ImageBitmap;
  /** a video case: every keyframe, the first of which is `bitmap` */
  frames?: ImageBitmap[];
}

/** Step 1: lock the evidence. Hash first, before anything else touches the file. */
export async function intake(
  file: File,
  id: string,
  onHashProgress: (p: number) => void,
  at = new Date(),
): Promise<IntakeResult> {
  const err = validateFile(file);
  if (err) throw new IntakeError(err);
  const t = (s: number) => new Date(at.getTime() + s * 1000).toISOString();
  let custody: CustodyEntry[] = [];
  const who = analystName();
  custody = await appendEntry(custody, { actor: who, action: 'Evidence received', detail: `${file.name} · ${file.size} bytes · ${file.type || `no type given, treated as ${mimeOf(file)} from the name`}`, time: t(0) });
  const { sha256, md5, sha1 } = await hashFile(file, onHashProgress);
  custody = await appendEntry(custody, { actor: 'Vortex', action: 'Hashed on intake', detail: `SHA-256 ${sha256} · MD5 ${md5} · SHA-1 ${sha1}`, time: t(1) });
  const hashHits = await lookupHashes({ md5, sha1, sha256 }).catch(() => [] as HashHit[]);
  if (hashHits.length) custody = await appendEntry(custody, { actor: 'Vortex', action: 'Known-file list match', detail: hashHits.map((h) => `${h.kind === 'alert' ? 'Of interest' : 'Known file'}: ${h.list} (${h.algorithm}${h.note ? `, ${h.note}` : ''})`).join(' · ').slice(0, 300), time: t(1.5) });
  if (isVideoFile(file)) return intakeVideo(file, id, custody, { sha256, md5, sha1, hashHits }, who, at, t);
  let decoded;
  try {
    decoded = await decodeImage(file);
  } catch {
    throw new IntakeError(`${file.name} could not be opened as an image. The file may be damaged, or it may be a HEIC variant the decoder does not support.`);
  }
  custody = await appendEntry(custody, { actor: 'Vortex', action: 'Original locked read-only', detail: decoded.decoder === 'libheif' ? 'HEIC pictures decoded with libheif into a working copy; hashes, metadata and structure read the original bytes; pixel checks read the copy' : 'Working copy created; all checks read the copy', time: t(2) });
  return {
    bitmap: decoded.bitmap,
    partial: {
      id,
      fileName: file.name,
      fileSize: file.size,
      mime: mimeOf(file),
      width: decoded.width,
      height: decoded.height,
      sha256,
      md5,
      sha1,
      phash: (() => { const g = grabPixels(decoded.bitmap, 1024); return phashTurns(g.y, g.w, g.h); })(),
      hashHits,
      createdAt: at.toISOString(),
      analyst: who,
      custody,
      thumb: thumbnail(decoded.bitmap, 360, 0.78),
      preview: thumbnail(decoded.bitmap, 1200, 0.85),
    },
  };
}

async function intakeVideo(file: File, id: string, custody0: CustodyEntry[], h: { sha256: string; md5: string; sha1: string; hashHits: HashHit[] }, who: string, at: Date, t: (s: number) => string): Promise<IntakeResult> {
  const { parseVideo, takeKeyframes } = await import('./video');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const info = parseVideo(bytes);
  let grab: Awaited<ReturnType<typeof takeKeyframes>> | null = null;
  let frameError: string | undefined;
  try { grab = await takeKeyframes(file, 8); } catch (e) { frameError = e instanceof Error ? e.message : String(e); }
  const vt = info.tracks.find((x) => x.kind === 'video');
  let bitmap: ImageBitmap;
  if (grab?.bitmaps.length) bitmap = grab.bitmaps[0];
  else {
    // no frame could be decoded here: a dark placeholder keeps the case page working
    const c = document.createElement('canvas');
    c.width = vt?.width || 640; c.height = vt?.height || 360;
    const x = c.getContext('2d')!; x.fillStyle = '#1a0507'; x.fillRect(0, 0, c.width, c.height);
    bitmap = await createImageBitmap(c);
  }
  const custody = await appendEntry(custody0, { actor: 'Vortex', action: 'Original locked read-only', detail: grab ? `Video read box by box from the original bytes; ${grab.keyframes.length} keyframes taken in this browser (${grab.width}×${grab.height}) at ${grab.keyframes.map((k) => `${k.time.toFixed(2)} s`).join(', ')}` : `Video read box by box from the original bytes; no keyframes could be taken here (${frameError})`, time: t(2) });
  return {
    bitmap,
    frames: grab?.bitmaps,
    partial: {
      id, fileName: file.name, fileSize: file.size, mime: mimeOf(file),
      width: grab?.width || vt?.width || bitmap.width, height: grab?.height || vt?.height || bitmap.height,
      sha256: h.sha256, md5: h.md5, sha1: h.sha1, hashHits: h.hashHits,
      phash: (() => { const g = grabPixels(bitmap, 1024); return phashTurns(g.y, g.w, g.h); })(),
      createdAt: at.toISOString(), analyst: who, custody,
      thumb: thumbnail(bitmap, 360, 0.78), preview: thumbnail(bitmap, 1200, 0.85),
      video: { ...info, keyframes: grab?.keyframes ?? [], sampled: grab?.sampled ?? 0, frameError },
    },
  };
}

export type CheckEvent = Parameters<Progress>[0];

/**
 * Step 2: run every check, all in this browser. The pixel checks run on the main thread while the
 * AI detector (Vortex TraceNet, ONNX in Web Workers) reads the stored pixels at full resolution
 * and the threat scan reads the original bytes. If a Vortex backend happens to be reachable, its
 * result is added as a cross-check line; nothing depends on it.
 */
export async function runChecks(
  file: File,
  intakeResult: IntakeResult,
  onEvent: Progress,
  opts: { signal?: AbortSignal; useBackend?: boolean; /** measurement runs of the other checks only */ skipDetector?: boolean } = {},
): Promise<{ results: CheckResult[]; analysis: Analysis; backend?: BackendRun; backendNote?: string }> {
  if (intakeResult.partial.video) {
    const { runVideoChecks } = await import('./videoChecks');
    return runVideoChecks(file, intakeResult.partial.video, intakeResult.frames ?? [], onEvent, opts.signal);
  }
  const base = apiBase();
  const backendP: Promise<BackendRun | string> = (opts.useBackend ?? backendEnabled()) === false
    ? Promise.resolve('')
    : health(base, opts.signal).then(async (h) => {
        if (!h) return '';
        try {
          return await analyzeOnBackend(file, opts.signal, base);
        } catch (e) {
          if (opts.signal?.aborted) throw e;
          return e instanceof BackendError ? e.message : `The backend cross-check failed: ${String(e)}`;
        }
      });
  const IN_APP = ['ai-detector', 'ai-regions', 'threats'];
  for (const id of IN_APP) onEvent({ id, state: 'running', progress: 0 });

  const bytesP = file.arrayBuffer().then((b) => new Uint8Array(b));
  const pxP = rawPixels(file, intakeResult.bitmap);

  // Until the detector's calibration has been measured, its probability would mean nothing, so it is not run.
  const calibrated = !!DETECTOR.measured?.verdict && !opts.skipDetector;
  const traceP = calibrated ? pxP.then((px) => detectV3(px, file.size, (done, total) => {
    onEvent({ id: 'ai-detector', state: 'running', progress: done / total, note: `${done} of ${total} tiles` });
  }, opts.signal)) : Promise.resolve(null);

  const threatP = Promise.all([bytesP, pxP]).then(async ([bytes, px]) => {
    const t0 = performance.now();
    const rep = await threatScan(bytes, file.name, px);
    return { rep, ms: performance.now() - t0 };
  });

  const browser = await analyse(file, intakeResult.bitmap, (e) => {
    if (!IN_APP.includes(e.id)) onEvent(e);
  }, opts.signal);

  // measured error rates, and the measured leads capped so they cannot decide the verdict (measured.ts)
  const results = browser.results.filter((r) => !IN_APP.includes(r.id)).map((r) => {
    const out = { ...r, measured: r.measured ?? MEASURED[r.id] };
    if (LEAD_ONLY.has(r.id) && r.status === 'flag' && r.strength !== 'weak') {
      out.evidence = [...r.evidence, `Shown as a weak lead (the check said ${r.strength}): measured, this check flags genuine photos about as often as edited ones`];
      out.strength = 'weak';
    }
    return out;
  });
  const analysis = browser.analysis;

  let threatRes: CheckResult;
  try {
    const { rep, ms } = await threatP;
    analysis.threats = rep;
    threatRes = threatResult(rep, ms);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    threatRes = { ...notRun('threats'), summary: 'The threat scan could not read this file', evidence: [String(e)] };
  }
  onEvent({ id: 'threats', state: 'done', result: threatRes });

  let traceRes: CheckResult[];
  try {
    const t = await traceP;
    if (!t) throw new Error('UNCALIBRATED');
    const { maps, ...rest } = t;
    analysis.trace = rest;
    analysis.maps.regions = maps.regions;
    analysis.maps.tracenet = maps.tracenet;
    traceRes = traceResults(t);
  } catch (e) {
    if (opts.signal?.aborted) throw e;
    if (e instanceof Error && e.message === 'UNCALIBRATED') {
      traceRes = ['ai-detector', 'ai-regions'].map((id) => ({ ...notRun(id), summary: 'Being calibrated: no result from this check until its error rates are measured', evidence: ['The detector runs in this browser, but its probability scale is still being fitted and tested on labelled photos. It stays off until then rather than show a number nobody has checked.'] }));
    } else {
      const why = `The AI detector could not run in this browser: ${e instanceof Error ? e.message : String(e)}`;
      traceRes = ['ai-detector', 'ai-regions'].map((id) => ({ ...notRun(id), summary: 'Could not run in this browser', evidence: [why] }));
    }
  }
  for (const r of traceRes) onEvent({ id: r.id, state: 'done', result: r });

  const b = await backendP;
  let backend: BackendRun | undefined;
  let backendNote: string | undefined;
  if (typeof b === 'string') backendNote = b || undefined;
  else if (b.report.file.sha256 !== intakeResult.partial.sha256) backendNote = 'A Vortex backend answered but received different bytes (SHA-256 mismatch), so its cross-check was ignored';
  else {
    backend = b;
    const extra = backendResults(b);
    for (const r of [...traceRes, threatRes]) {
      const x = extra.find((y) => y.id === r.id);
      if (x) r.evidence = [...r.evidence, `Cross-check by the Vortex backend at ${b.api}: ${x.summary}`];
    }
  }

  const order = (id: string) => RUN_ORDER.indexOf(id);
  const all = [...results, ...traceRes, threatRes].sort((a, b2) => order(a.id) - order(b2.id));
  return { results: all, analysis, backend, backendNote };
}

/** Step 3: apply the verdict rule, and write the outcome into the custody log. */
export async function finalize(
  partial: IntakeResult['partial'],
  run: Awaited<ReturnType<typeof runChecks>>,
  at?: Date,
): Promise<CaseRecord> {
  const d = decideVerdict(run.results, { cameraIntact: run.analysis.cameraIntact, device: run.analysis.device.device });
  const { verdict, evidence } = d;
  // a video is never judged by the picture detectors (not measured on video), so say that instead of "could not run"
  const reasons = partial.video ? [...d.reasons.filter((r) => !/AI detector/.test(r)), ...(verdict === 'ai' ? [] : ['The AI detector is measured on photos, not on video frames, so it is not run on videos. Open a keyframe as a picture case to run every picture check on it.'])] : d.reasons;
  const base = at ? at.getTime() : Date.now();
  const ran = run.results.filter((r) => r.status !== 'not-run');
  let custody = await appendEntry(partial.custody, {
    actor: 'Vortex',
    action: 'Checks run',
    detail: `${ran.length} checks run · ${run.results.filter((r) => r.status === 'flag').length} flagged · ${run.results.length - ran.length} not run`,
    time: new Date(base + 9000).toISOString(),
  });
  if (run.backend) {
    const r = run.backend.report;
    custody = await appendEntry(custody, {
      actor: 'Vortex backend',
      action: 'Backend analysis',
      detail: `Analysis ${r.id} at ${run.backend.api} · version ${r.version} · received SHA-256 matches · ${r.verdict.label} · threats ${r.threats.overall}`,
      time: new Date(base + 9500).toISOString(),
    });
  }
  custody = await appendEntry(custody, {
    actor: 'Vortex',
    action: 'Verdict recorded',
    detail: `${verdict.toUpperCase()} · ${evidence} evidence · ${reasons[0] ?? ''}`.slice(0, 220),
    time: new Date(base + 10000).toISOString(),
  });
  return { ...partial, custody, results: run.results, analysis: run.analysis, verdict, evidence, reasons, backend: run.backend, backendNote: run.backendNote };
}
