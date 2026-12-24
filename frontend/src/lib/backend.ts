/**
 * Client for the Vortex backend (FastAPI, see docs/api.md).
 *
 * The browser checks always run. When the backend answers, it adds the three
 * checks the browser cannot do: the AI detector (calibrated fusion of NPR, SAFE,
 * PSCC-Net and Vortex TraceNet), the pixel-level AI region map, and the deep
 * hidden-threat scan. Its measured error rates travel with every result.
 *
 * Nothing here is simulated: if the backend is not reachable the three checks
 * stay "Not run" and say why.
 */
import type { CheckResult, Strength } from './checks';

const KEY = 'vx.api.v1';
export const DEFAULT_API = (import.meta.env.VITE_VORTEX_API as string | undefined) || 'http://127.0.0.1:8000';

const ON_KEY = 'vx.backend.on';
/** The backend is an optional cross-check, off unless the analyst turns it on. */
export function backendEnabled(): boolean {
  try { return localStorage.getItem(ON_KEY) === '1'; } catch { return false; }
}
export function setBackendEnabled(on: boolean) {
  try { if (on) localStorage.setItem(ON_KEY, '1'); else localStorage.removeItem(ON_KEY); } catch { /* blocked */ }
}

export function apiBase(): string {
  try {
    return (localStorage.getItem(KEY) || DEFAULT_API).replace(/\/+$/, '');
  } catch {
    return DEFAULT_API;
  }
}

export function setApiBase(url: string) {
  try {
    const v = url.trim().replace(/\/+$/, '');
    if (!v || v === DEFAULT_API) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, v);
  } catch { /* storage blocked: the default stays */ }
}

/* ---------------- report shape (the fields the UI reads) ---------------- */

export type BackendLabel = 'ai_declared' | 'ai_or_edited' | 'no_ai_traces' | 'inconclusive' | 'not_an_image';

export interface Measured {
  test_images: number; real: number; ai_edited: number; auc: number;
  inconclusive_rate: number; false_positive_rate: number; false_negative_rate: number;
  accuracy_when_decided: number; fpr_95ci?: [number, number]; fnr_95ci?: [number, number];
}

export interface CheckMeasured {
  n: number; auc: number; flag_rate_on_real?: number; flag_rate_on_ai?: number;
  pass_rate_on_ai?: number; inconclusive_share?: number; status_rule?: string;
}

export interface BackendCheck {
  id: string;
  name: string;
  category: string;
  status: 'flag' | 'pass' | 'inconclusive' | 'not_applicable' | 'error';
  score: number | null;
  summary: string;
  details?: Record<string, unknown>;
  maps?: string[];
  runtime_ms?: number;
  measured?: CheckMeasured | null;
}

export interface RegionItem { bbox: [number, number, number, number]; area_fraction: number; mean_probability: number; status?: 'ai_or_edited' | 'possible' }

export interface ThreatFinding { id: string; severity: 'info' | 'low' | 'medium' | 'high' | 'critical'; title: string; detail?: string; offset?: number; length?: number }

export interface BackendReport {
  id: string;
  version: string;
  file: { name: string; bytes: number; sha256: string; md5: string };
  decodable: boolean;
  image?: { width: number; height: number; format: string };
  verdict: {
    label: BackendLabel;
    headline: string;
    confidence: number | null;
    probability_ai_or_edited: number | null;
    thresholds?: { no_ai_below: number; ai_above: number };
    reasons: string[];
    flagged_checks?: string[];
    caveats: string[];
    measured?: Measured;
    /** Set when the backend gives no verdict because its AI checks were never measured on this kind of file (e.g. 'heif'). */
    not_measured?: string;
  };
  regions: null | {
    ai_or_edited_fraction: number; original_fraction: number; uncertain_fraction: number;
    regions: RegionItem[]; source?: string;
    not_measured?: string;
    suppressed_because_image_looks_original?: boolean;
    red_held_back_because_verdict_is_mixed?: boolean;
  };
  device: string | null;
  checks: BackendCheck[];
  maps: string[];
  map_urls?: Record<string, string>;
  threats: {
    overall: 'clean' | 'low' | 'medium' | 'high' | 'critical';
    counts: Record<string, number>;
    file_type?: string;
    stats?: Record<string, unknown>;
    findings: ThreatFinding[];
    steganography?: { method?: string; indicators?: string[]; caveat?: string; verdict?: string };
    note?: string;
  };
  evaluation?: { dataset?: string };
  runtime_ms: number;
}

/** What a case keeps from a backend run. Maps are copied in as data URLs so the case still opens offline. */
export interface BackendRun {
  api: string;
  ranAt: string;
  report: BackendReport;
  maps: Partial<Record<'regions' | 'regions_prob' | 'tracenet', string>>;
}

export interface Health {
  status: string;
  version: string;
  deep_models?: Record<string, boolean>;
  deep_enabled?: boolean;
  fusion_fitted?: boolean;
  max_upload_bytes?: number;
}

/* ---------------- calls ---------------- */

function timeout(ms: number, outer?: AbortSignal): AbortSignal {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(new DOMException('Timed out', 'TimeoutError')), ms);
  outer?.addEventListener('abort', () => { clearTimeout(t); ctrl.abort(outer.reason); });
  return ctrl.signal;
}

export async function health(base = apiBase(), signal?: AbortSignal): Promise<Health | null> {
  try {
    const res = await fetch(`${base}/api/v1/health`, { signal: timeout(3500, signal) });
    if (!res.ok) return null;
    const h = (await res.json()) as Health;
    return h && h.status === 'ok' ? h : null;
  } catch {
    return null;
  }
}

export class BackendError extends Error {}

/** Heat maps come as full-size PNGs (up to 1.5 MB). Re-encode big ones as WEBP at 1024 px so a case stays small. */
async function shrink(blob: Blob): Promise<Blob> {
  if (blob.size < 400_000 || typeof createImageBitmap === 'undefined' || typeof OffscreenCanvas === 'undefined') return blob;
  try {
    const bmp = await createImageBitmap(blob);
    const k = Math.min(1, 1024 / Math.max(bmp.width, bmp.height));
    const c = new OffscreenCanvas(Math.round(bmp.width * k), Math.round(bmp.height * k));
    c.getContext('2d')!.drawImage(bmp, 0, 0, c.width, c.height);
    const out = await c.convertToBlob({ type: 'image/webp', quality: 0.82 });
    return out.size < blob.size ? out : blob;
  } catch {
    return blob;
  }
}

async function toDataUrl(url: string, signal?: AbortSignal): Promise<string | undefined> {
  try {
    const res = await fetch(url, { signal });
    if (!res.ok) return undefined;
    const blob = await shrink(await res.blob());
    return await new Promise<string>((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result));
      r.onerror = () => reject(r.error);
      r.readAsDataURL(blob);
    });
  } catch {
    return undefined;
  }
}

/** Uploads the original bytes, waits for the full analysis (15 to 40 s on a laptop CPU), and copies the key maps in. */
export async function analyzeOnBackend(file: File, signal?: AbortSignal, base = apiBase()): Promise<BackendRun> {
  const form = new FormData();
  form.append('file', file, file.name);
  let res: Response;
  try {
    res = await fetch(`${base}/api/v1/analyze`, { method: 'POST', body: form, signal: timeout(240_000, signal) });
  } catch (e) {
    if (signal?.aborted) throw e;
    throw new BackendError(`The backend at ${base} did not answer.`);
  }
  if (!res.ok) {
    let detail = `${res.status} ${res.statusText}`;
    try { detail = ((await res.json()) as { detail?: string }).detail ?? detail; } catch { /* not JSON */ }
    throw new BackendError(`The backend refused the file: ${detail}`);
  }
  const report = (await res.json()) as BackendReport;
  const urls = report.map_urls ?? {};
  const mapUrl = (name: string) => urls[name] ?? `${base}/api/v1/analyses/${report.id}/maps/${name}.png`;
  const want = (['regions', 'regions_prob', 'tracenet'] as const).filter((m) => report.maps.includes(m));
  const got = await Promise.all(want.map((m) => toDataUrl(mapUrl(m), signal)));
  const maps: BackendRun['maps'] = {};
  want.forEach((m, i) => { if (got[i]) maps[m] = got[i]; });
  // Keep the stored case small: drop the full tag dump (the browser already lists every field).
  report.checks = report.checks.map((c) => {
    if (!c.details) return c;
    const { exif_all: _a, histogram: _h, ...rest } = c.details as Record<string, unknown>;
    void _a; void _h;
    return { ...c, details: rest };
  });
  delete report.map_urls;
  return { api: base, ranAt: new Date().toISOString(), report, maps };
}

/* ---------------- turning the report into the three checks ---------------- */

export const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(d)}%`);

export function measuredLine(m?: Measured): string | undefined {
  if (!m) return undefined;
  return `Measured on ${m.test_images} held-out test images (${m.real} genuine, ${m.ai_edited} AI-edited): ${pct(m.false_positive_rate, 1)} of genuine photos wrongly flagged, ${pct(m.false_negative_rate, 1)} of AI edits missed, ${pct(m.inconclusive_rate, 0)} left inconclusive.`;
}

export function checkMeasuredLine(m?: CheckMeasured | null): string | undefined {
  if (!m) return undefined;
  const parts = [`AUC ${m.auc.toFixed(2)} on ${m.n} test images`];
  if (m.flag_rate_on_real !== undefined) parts.push(`flags ${pct(m.flag_rate_on_real)} of genuine photos`);
  if (m.flag_rate_on_ai !== undefined) parts.push(`${pct(m.flag_rate_on_ai)} of AI edits`);
  return parts.join(', ');
}

const MODEL_IDS = ['tracenet', 'npr', 'safe', 'pscc', 'freqnet', 'mantranet'];

export function backendResults(run: BackendRun): CheckResult[] {
  const r = run.report;
  const v = r.verdict;
  const p = v.probability_ai_or_edited;
  const th = v.thresholds;
  const models = r.checks.filter((c) => MODEL_IDS.includes(c.id));
  const modelLines = models.map((c) => `${c.name}: ${c.status}${c.score !== null ? ` (score ${c.score.toFixed(2)})` : ''}`);
  const measured = measuredLine(v.measured);
  const base = [
    ...(p !== null ? [`Fused probability of AI generation or editing: ${pct(p, 1)}${th ? ` (no AI below ${pct(th.no_ai_below)}, AI above ${pct(th.ai_above)})` : ''}`] : []),
    ...v.reasons,
    ...modelLines,
    ...v.caveats.map((c) => `Caveat: ${c}`),
    `Backend analysis ${r.id}, version ${r.version}, ${(r.runtime_ms / 1000).toFixed(1)} s`,
  ];

  /* AI detector */
  let detector: CheckResult;
  const d = { id: 'ai-detector', durationMs: r.runtime_ms, score: p ?? undefined, measured };
  switch (v.label) {
    case 'ai_declared':
      detector = { ...d, status: 'flag', strength: 'strong', signal: 'ai', summary: `The file says AI made or edited it: ${v.reasons[0] ?? v.headline}`, evidence: base };
      break;
    case 'ai_or_edited': {
      const strength: Strength = p !== null && p >= 0.9 ? 'strong' : 'moderate';
      detector = { ...d, status: 'flag', strength, signal: 'ai', summary: `AI generation or editing detected (${pct(p)} probability)`, evidence: base };
      break;
    }
    case 'no_ai_traces':
      detector = { ...d, status: 'pass', summary: `No AI traces found (${pct(p)} probability). This is not proof the image is original.`, evidence: base };
      break;
    case 'not_an_image':
      detector = { ...d, status: 'inconclusive', summary: 'The backend could not decode the pixels, so only the threat scan ran', evidence: base };
      break;
    default:
      detector = v.not_measured
        ? { ...d, status: 'inconclusive', summary: v.headline, evidence: base }
        : { ...d, status: 'inconclusive', summary: `Mixed evidence (${pct(p)} probability, between the two thresholds): needs a closer look`, evidence: base };
  }

  /* Region map */
  const g = r.regions;
  let regions: CheckResult;
  const rd = { id: 'ai-regions', durationMs: 0, measured: 'Region map on the test set: mean F1 0.49, pixel AUC 0.83 before the verdict gate (see docs/evaluation.md)' };
  if (g?.not_measured) {
    regions = { ...rd, status: 'inconclusive', summary: 'No region map for HEIC photos yet: the map was measured on JPEG photos only', evidence: ['The probability map is kept as evidence, but no area is marked'] };
  } else if (!g) {
    regions = { ...rd, status: 'inconclusive', summary: 'No region map could be made for this file', evidence: ['The image could not be decoded at a size the models accept'] };
  } else {
    const red = g.regions.filter((x) => x.status !== 'possible');
    const possible = g.regions.filter((x) => x.status === 'possible');
    const ev = [
      `Red (AI-made or edited): ${pct(g.ai_or_edited_fraction, 1)} of pixels · green (consistent with the camera): ${pct(g.original_fraction, 1)} · yellow (uncertain): ${pct(g.uncertain_fraction, 1)}`,
      ...g.regions.slice(0, 6).map((x, i) => `Area ${i + 1}: ${x.status === 'possible' ? 'possible' : 'AI-made or edited'}, ${pct(x.area_fraction, 1)} of the image at x ${x.bbox[0]}, y ${x.bbox[1]}, ${x.bbox[2]}×${x.bbox[3]} px, mean probability ${pct(x.mean_probability)}`),
      ...(g.suppressed_because_image_looks_original ? ['Nothing is painted red because the verdict says no AI traces were found'] : []),
      ...(g.red_held_back_because_verdict_is_mixed ? ['Suspect areas are painted yellow, not red, because the overall verdict is mixed'] : []),
    ];
    if (g.ai_or_edited_fraction > 0 && red.length) {
      regions = { ...rd, status: 'flag', strength: 'moderate', signal: 'ai', score: g.ai_or_edited_fraction, summary: `${pct(g.ai_or_edited_fraction, 1)} of the image marked AI-made or edited in ${red.length} area${red.length === 1 ? '' : 's'}`, evidence: ev };
    } else if (possible.length) {
      regions = { ...rd, status: 'inconclusive', summary: `${possible.length} possible area${possible.length === 1 ? '' : 's'} marked yellow for a closer look`, evidence: ev };
    } else {
      regions = { ...rd, status: 'pass', summary: 'No area of the image was marked as AI-made', evidence: ev };
    }
  }

  /* Threat scan */
  const t = r.threats;
  const tev = [
    ...t.findings.map((f) => `${f.severity.toUpperCase()}: ${f.title}${f.detail ? `. ${f.detail}` : ''}${f.offset !== undefined ? ` (offset 0x${f.offset.toString(16)})` : ''}`),
    ...(t.steganography?.caveat ? [t.steganography.caveat] : []),
    ...(t.note ? [t.note] : []),
  ];
  const td = { id: 'threats', durationMs: 0, measured: 'On clean test photos the steganography indicator fires on about 8% of images, so a medium finding alone is a lead, not proof' };
  let threats: CheckResult;
  if (t.overall === 'high' || t.overall === 'critical') {
    threats = { ...td, status: 'flag', strength: 'strong', signal: 'threat', summary: t.findings.find((f) => f.severity === t.overall)?.title ?? `${t.overall} threat found`, evidence: tev };
  } else if (t.overall === 'medium') {
    // The medium findings are statistical (steganography tests) and fire on about 8% of clean photos,
    // so they are shown as a lead for the analyst, not as a warning on the verdict.
    const m = t.findings.find((f) => f.severity === 'medium');
    threats = { ...td, status: 'inconclusive', summary: `${m?.title ?? 'Medium-level finding'}: a lead to check, not proof (it fires on about 8% of clean photos)`, evidence: tev };
  } else {
    threats = { ...td, status: 'pass', summary: t.findings.length ? `Only low-level notes (${t.findings.length})` : 'No hidden payload, appended data or steganography indicator found', evidence: tev.length ? tev : ['Every byte was read; nothing was executed'] };
  }

  return [detector, regions, threats];
}
