/**
 * Turns the in-app AI detector (tracenet.ts) and threat scan (threats.ts) into check results.
 * These run in every browser; the Vortex backend is no longer needed for them.
 */
import type { CheckResult, Strength } from './checks';
import { DETECTOR, type TraceResult } from './tracenet';
import type { ThreatReport } from './threats';
import { PCE_LOW, PCE_THRESHOLD, type PrnuResult } from './prnu';
import { AGREE_DEG, type LightingResult } from './lighting';

export const pct = (x: number | null | undefined, d = 0) => (x === null || x === undefined ? 'n/a' : `${(x * 100).toFixed(d)}%`);

export function measuredV2(group?: 'camera' | 'shared'): string | undefined {
  const m = DETECTOR.measured;
  if (!m?.verdict) return undefined;
  const v = m.verdict;
  const where = m.protocol
    ? `Measured by cross-validation on ${v.n} images from ${m.measured_on.replace(/^\d+ images from (\d+) photos.*$/, '$1')} photos, each judged by a model that had never seen its camera model`
    : `Measured on ${v.n} held-out test images from ${m.measured_on.replace(/^\d+ test images from /, '')}`;
  const all = `${where} (${v.n_real} genuine, ${v.n_ai} AI-edited): ${pct(v.false_positive_rate, 1)} of genuine photos wrongly flagged, ${pct(v.false_negative_rate, 1)} of AI edits cleared, ${pct(v.inconclusive_rate, 0)} left inconclusive, AUC ${v.auc.toFixed(2)}.`;
  const g = group ? v.by_group?.[group] : undefined;
  if (!g) return all;
  const what = group === 'camera' ? 'files with camera metadata, like this one' : 'copies with no camera metadata (in the tests, WhatsApp-style copies), like this one';
  return `${all} On ${what}: ${pct(g.false_positive_rate, 1)} of genuine ones wrongly flagged, ${pct(g.false_negative_rate, 1)} of AI edits cleared, ${pct(g.inconclusive_rate, 0)} inconclusive (${g.n} images).`;
}

export function regionMeasured(): string | undefined {
  const l = DETECTOR.measured?.localization;
  if (!l) return undefined;
  const parts = [`On ${l.edits} AI edits in the test set the edited area averaged ${pct(l.mean_inside_edit)} on the TraceNet map against ${pct(l.mean_outside_edit, 1)} elsewhere`];
  if (l.mean_f1_red_area_vs_true_edit !== undefined) parts.push(`the red area overlapped the true edit with mean F1 ${l.mean_f1_red_area_vs_true_edit.toFixed(2)} (before the verdict gate)`);
  return `${parts.join('; ')}.`;
}

export function traceResults(t: TraceResult): CheckResult[] {
  const p = t.probability;
  const th = t.thresholds;
  const measured = t.outsideRange ? undefined : measuredV2(t.group);
  const top = [...t.contributions].sort((a, b) => Math.abs(b.push) - Math.abs(a.push)).slice(0, 4);
  const ev = [
    `Probability of AI generation or editing: ${pct(p, 1)} (no AI below ${pct(th.no_ai_below, 1)}, AI above ${pct(th.ai_above, 1)}; both thresholds fitted on measured photos that were not used to fit the model)`,
    ...(t.group ? [t.group === 'camera' ? 'Judged with the model for files that carry camera metadata' : 'Judged with the model for shared copies with no camera metadata (messaging apps, screenshots, exports), which is more cautious: recompression looks like the traces the detector reads'] : []),
    `Vortex TraceNet read all ${t.width} × ${t.height} pixels at native resolution in ${t.tiles} tile${t.tiles === 1 ? '' : 's'} on ${t.workers} worker${t.workers === 1 ? '' : 's'}, ${(t.ms / 1000).toFixed(1)} s`,
    `Strongest suspect area: ${pct(t.features.blob_area, 2)} of the image at mean score ${pct(t.features.blob_mean)}; top 1% of the map scores above ${pct(t.features.p99)}`,
    `Biggest pushes: ${top.map((c) => `${c.name.replace(/_/g, ' ')} ${c.push >= 0 ? 'towards AI' : 'towards camera'} (${c.push >= 0 ? '+' : ''}${c.push.toFixed(2)})`).join(', ')}`,
    ...(t.rawDecode ? [] : ['This browser could not read the stored pixels directly, so a colour-managed copy was used and the score may shift slightly']),
    'Runs in this browser: the photo never leaves the device',
  ];
  const d = { id: 'ai-detector', durationMs: Math.round(t.ms), score: p, measured };
  let detector: CheckResult;
  if (t.label === 'ai') {
    const strength: Strength = p >= 0.9 ? 'strong' : 'moderate';
    detector = { ...d, status: 'flag', strength, signal: 'ai', summary: `AI editing or generation detected (${pct(p)} probability)`, evidence: ev };
  } else if (t.label === 'original') {
    detector = { ...d, status: 'pass', summary: `No AI traces found (${pct(p)} probability). This is not proof the image is original.`, evidence: ev };
  } else if (t.outsideRange) {
    detector = { ...d, status: 'inconclusive', summary: `No verdict: this file is compressed unlike any photo the detector was measured on (${t.features.bits_per_pixel.toFixed(2)} bits per pixel, for example a PNG or TIFF), so its ${pct(p)} score is not trusted`, evidence: ev };
  } else {
    detector = { ...d, status: 'inconclusive', summary: `Mixed evidence (${pct(p)} probability, between the two thresholds): needs a closer look`, evidence: ev };
  }

  const g = t.regions;
  const rev = [
    `Red (AI-made or edited): ${pct(g.redFraction, 1)} of the image · green (consistent with the camera): ${pct(g.greenFraction, 1)} · yellow (uncertain): ${pct(g.yellowFraction, 1)}`,
    ...g.areas.slice(0, 6).map((x, i) => `Area ${i + 1}: ${x.status === 'possible' ? 'possible' : 'AI-made or edited'}, ${pct(x.areaFraction, 2)} of the image at x ${x.box[0]}, y ${x.box[1]}, ${x.box[2]}×${x.box[3]} px (stored pixel grid), mean score ${pct(x.meanProbability)}`),
    ...(g.heldBack === 'original' ? ['Nothing is painted red because the verdict says no AI traces were found'] : []),
    ...(g.heldBack === 'mixed' ? ['Suspect areas are painted yellow, not red, because the overall verdict is mixed'] : []),
  ];
  const rd = { id: 'ai-regions', durationMs: 0, measured: regionMeasured() };
  let regions: CheckResult;
  const red = g.areas.filter((x) => x.status === 'ai_or_edited');
  if (t.label === 'ai' && red.length) regions = { ...rd, status: 'flag', strength: 'moderate', signal: 'ai', score: g.redFraction, summary: `${pct(g.redFraction, 1)} of the image marked AI-made or edited in ${red.length} area${red.length === 1 ? '' : 's'}`, evidence: rev };
  else if (g.areas.length && t.label !== 'original') regions = { ...rd, status: 'inconclusive', summary: `${g.areas.length} possible area${g.areas.length === 1 ? '' : 's'} marked yellow for a closer look`, evidence: rev };
  else regions = { ...rd, status: 'pass', summary: 'No area of the image was marked as AI-made', evidence: rev };
  return [detector, regions];
}

export function threatResult(t: ThreatReport, ms: number): CheckResult {
  const tev = [
    ...t.findings.map((f) => `${f.severity.toUpperCase()}: ${f.title}${f.detail ? `. ${f.detail}` : ''}${f.offset !== undefined ? ` (offset 0x${f.offset.toString(16)})` : ''}`),
    `File type from its bytes: ${t.fileType} · ${t.stats.size.toLocaleString()} bytes · entropy ${t.stats.entropy.toFixed(2)} bits per byte`,
    ...(t.stego ? [`Steganography (${t.stego.method}): ${t.stego.verdict}. ${t.stego.caveat}`] : []),
    t.note,
  ];
  const d = { id: 'threats', durationMs: Math.round(ms), measured: 'On clean test photos the steganography indicator fires on about 8% of images (measured for the same tests in the Vortex backend), so a medium finding alone is a lead, not proof' };
  if (t.overall === 'high' || t.overall === 'critical') return { ...d, status: 'flag', strength: 'strong', signal: 'threat', summary: t.findings.find((f) => f.severity === t.overall)?.title ?? `${t.overall} threat found`, evidence: tev };
  if (t.overall === 'medium') {
    const m = t.findings.find((f) => f.severity === 'medium');
    return { ...d, status: 'inconclusive', summary: `${m?.title ?? 'Medium-level finding'}: a lead to check, not proof`, evidence: tev };
  }
  return { ...d, status: 'pass', summary: t.findings.length ? `Only low-level notes (${t.findings.length})` : 'No hidden payload, appended data or steganography indicator found', evidence: tev };
}

export function prnuResult(p: PrnuResult): CheckResult {
  const loo = p.loo.length ? p.loo : null;
  const odd = loo ? loo.filter((x) => x.pce < PCE_LOW) : [];
  const ev = [
    `PCE ${p.pce.toFixed(1)} at zero shift against a fingerprint from ${p.references} reference photo${p.references === 1 ? '' : 's'} (match above ${PCE_THRESHOLD}, the threshold in Goljan, Fridrich & Filler 2009)`,
    `Vortex's own small test (3 photos from one DJI Phantom 4, 4 other cameras): the same drone gave PCE 53 to 89 with two references, the other cameras −2.6 to −0.1`,
    `Tested on the centre ${p.crop.size} × ${p.crop.size} pixels of the ${p.width} × ${p.height} stored image`,
    ...(loo ? [`Each reference against the others: PCE ${loo.map((x) => `${x.name} ${x.pce.toFixed(0)}`).join(', ')}`] : ['With fewer than 3 references the fingerprint cannot be checked against itself']),
    ...(p.maxPce > p.pce * 1.5 && p.maxPce > PCE_THRESHOLD ? [`The strongest peak is shifted by ${p.peakShift[0]}, ${p.peakShift[1]} pixels (PCE ${p.maxPce.toFixed(0)}), which points to a crop or shift`] : []),
    `References: ${p.refNames.join(', ')}`,
  ];
  const d = { id: 'prnu', durationMs: p.ms, score: Math.min(1, Math.max(0, p.pce / (PCE_THRESHOLD * 4))) };
  if (odd.length) {
    return { ...d, status: 'inconclusive', summary: `${odd.map((x) => x.name).join(', ')} does not look like the same camera as the other references, so this test cannot decide (evidence PCE ${p.pce.toFixed(0)})`, evidence: ev };
  }
  if (p.match) return { ...d, status: 'pass', summary: `The sensor pattern matches the reference camera (PCE ${p.pce.toFixed(0)}, above ${PCE_THRESHOLD})`, evidence: ev };
  if (p.pce >= PCE_LOW) return { ...d, status: 'inconclusive', summary: `Leans towards the reference camera (PCE ${p.pce.toFixed(0)}) but is below the ${PCE_THRESHOLD} match line; add more reference photos from that camera`, evidence: ev };
  return { ...d, status: 'inconclusive', summary: `No trace of the reference camera's pattern (PCE ${p.pce.toFixed(1)}): a different camera, or the pattern was removed by resizing, cropping or heavy compression`, evidence: ev };
}

export function lightingResult(l: LightingResult): CheckResult {
  const ev = [
    ...l.objects.map((o) => `${o.name}: light from ${o.deg.toFixed(0)}° (0° = right, 90° = up), fit R² ${o.r2.toFixed(2)} on ${o.samples} samples`),
    `Largest difference between objects: ${l.spreadDeg.toFixed(0)}° (rule of thumb: over ${AGREE_DEG}° disagrees; not measured by Vortex)`,
    'Traced by the analyst on the case preview; directions are in the picture plane only',
  ];
  const weakFit = l.objects.some((o) => o.r2 < 0.3);
  const d = { id: 'lighting', durationMs: 0, score: Math.min(1, l.spreadDeg / 180) };
  if (l.objects.length < 2) return { ...d, status: 'inconclusive', summary: 'Only one object traced: trace at least two to compare light directions', evidence: ev };
  if (!l.agree && !weakFit) return { ...d, status: 'flag', strength: 'weak', signal: 'edit', summary: `Light directions disagree by ${l.spreadDeg.toFixed(0)}° across the traced objects`, evidence: ev };
  if (!l.agree) return { ...d, status: 'inconclusive', summary: `Directions differ by ${l.spreadDeg.toFixed(0)}°, but at least one outline fits poorly, so this is not reliable`, evidence: ev };
  return { ...d, status: 'pass', summary: `Light directions agree within ${l.spreadDeg.toFixed(0)}° across ${l.objects.length} objects`, evidence: ev };
}
