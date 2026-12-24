/**
 * The checks a video case runs (see video.ts for what is read). None of the picture-level detectors has
 * been measured on video frames, so a video case decides only on what the file and its frames say about
 * their origin: AI labels in the metadata or on the frames, and content credentials. Each keyframe can be
 * opened as a picture case for the full set of checks.
 */
import type { CheckResult, Strength } from './checks';
import type { Analysis } from './analysis';
import type { Container } from './container';
import { scanProvenance, type Marker } from './provenance';
import { validateC2pa } from './c2paVerify';
import { readLabels, type LabelHit } from './labels';
import type { VideoInfo } from './video';
import type { Progress } from './analysis';

const flag = (id: string, strength: Strength, summary: string, evidence: string[], signal: CheckResult['signal']): Omit<CheckResult, 'durationMs'> => ({ id, status: 'flag', strength, signal, summary, evidence });
const pass = (id: string, summary: string, evidence: string[]): Omit<CheckResult, 'durationMs'> => ({ id, status: 'pass', summary, evidence });
const unsure = (id: string, summary: string, evidence: string[]): Omit<CheckResult, 'durationMs'> => ({ id, status: 'inconclusive', summary, evidence });

const EDITORS = /lavf|ffmpeg|handbrake|capcut|premiere|after effects|davinci|final cut|imovie|filmora|kinemaster|inshot|vn video|clipchamp|shotcut|openshot|movavi|vegas|avidemux|mencoder|x264|x265/i;

export async function runVideoChecks(file: File, v: VideoInfo, bitmaps: ImageBitmap[], onEvent: Progress, signal?: AbortSignal): Promise<{ results: CheckResult[]; analysis: Analysis }> {
  const results: CheckResult[] = [];
  const step = async (id: string, fn: () => Promise<Omit<CheckResult, 'durationMs'>> | Omit<CheckResult, 'durationMs'>) => {
    if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    onEvent({ id, state: 'running' });
    const t0 = performance.now();
    let r: CheckResult;
    try { r = { ...(await fn()), durationMs: Math.round(performance.now() - t0) }; }
    catch (e) { r = { id, status: 'inconclusive', summary: 'This check failed to run on this file', evidence: [String((e as Error)?.message ?? e)], durationMs: Math.round(performance.now() - t0) }; }
    results.push(r);
    onEvent({ id, state: 'done', result: r });
  };

  // the metadata text, as the picture provenance scan reads it
  const text = Object.entries(v.groups).map(([g, kv]) => `${g}: ${Object.entries(kv).map(([k, x]) => `${k}=${x}`).join('; ')}`).join('\n');
  const container: Container = { format: 'unknown', size: file.size, segments: v.boxes, metaText: [{ offset: 0, source: 'Video metadata', text }, ...(v.xmp ? [{ offset: 0, source: 'XMP (video)', text: v.xmp }] : [])], xmp: v.xmp ? [v.xmp] : [], pngText: {}, trailing: v.trailing, headHex: [], warnings: v.warnings };
  const prov = scanProvenance(container);
  const fieldCount = Object.values(v.groups).reduce((a, g) => a + Object.keys(g).length, 0);
  const A: Analysis = {
    device: { make: v.make, model: v.model, device: [v.make, v.model].filter(Boolean).join(' ') || undefined, software: v.software, taken: v.created, takenFrom: v.created ? 'movie header' : undefined, modified: v.modified, gps: v.location ? { lat: v.location.lat, lon: v.location.lon, alt: v.location.alt } : undefined, history: [] },
    groups: v.groups, fieldCount,
    structure: { format: 'unknown', size: file.size, segments: v.boxes, trailing: v.trailing, headHex: [], warnings: v.warnings, pngTextKeys: [], xmpBytes: v.xmp?.length ?? 0 },
    markers: prov.markers, digitalSourceType: prov.digitalSourceType, xmpRaw: v.xmp?.slice(0, 20000), maps: {}, cameraIntact: false,
  };

  await step('provenance', async () => {
    if (v.hasC2pa) {
      onEvent({ id: 'provenance', state: 'running', note: 'Checking the content credentials' });
      const c2v = await validateC2pa(file, v.container === 'mov' ? 'mov' : 'mp4');
      A.c2paValidation = c2v;
      if (c2v.tampered.length) prov.markers.unshift({ kind: 'edited', strength: 'strong', label: 'C2PA content credentials are broken: the video or its record changed after it was signed', where: 'C2PA hash binding', context: c2v.tampered.map((t) => t.explanation ?? t.code).slice(0, 3).join('; ') });
      else if (c2v.validity === 'invalid') prov.markers.unshift({ kind: 'provenance', strength: 'moderate', label: 'C2PA content credentials do not verify', where: 'C2PA signature', context: c2v.failures.map((t) => t.explanation ?? t.code).slice(0, 3).join('; ') });
      else if (c2v.validity === 'valid') prov.markers.push({ kind: 'provenance', strength: 'weak', label: 'C2PA signature and hash binding verified', where: 'C2PA SDK (c2pa-rs)', context: `${c2v.commonName ? `Signed by ${c2v.commonName}. ` : ''}The signer was not checked against a C2PA trust list.` });
      else prov.markers.push({ kind: 'provenance', strength: 'weak', label: 'The C2PA manifest could not be checked in this browser', where: 'C2PA SDK', context: c2v.error });
    }
    // visible AI labels on the keyframes (Sora, Veo, Kling and others print one on the picture)
    const hits: (LabelHit & { frame: number })[] = [];
    const lines: string[] = [];
    for (const [i, bm] of bitmaps.entries()) {
      onEvent({ id: 'provenance', state: 'running', note: `Reading text on keyframe ${i + 1} of ${bitmaps.length}` });
      const r = await readLabels(bm);
      if (r.error) { lines.push(`Keyframe ${i + 1}: the label reader could not run (${r.error})`); continue; }
      for (const h of r.hits) hits.push({ ...h, frame: i });
    }
    const best = hits.sort((a, b) => (a.strength === b.strength ? b.confidence - a.confidence : a.strength === 'strong' ? -1 : 1))[0];
    if (best) {
      const frames = [...new Set(hits.filter((h) => h.label === best.label).map((h) => h.frame + 1))];
      prov.markers.unshift({ kind: 'ai-generated', strength: best.strength, label: `Visible AI label "${best.text}" (${best.label}) on keyframe${frames.length > 1 ? 's' : ''} ${frames.join(', ')}`, where: 'Text on the video frames (OCR)', context: `Read with ${Math.round(best.confidence * 100)}% confidence at the ${best.where.replace('-', ' ')}. Anyone can add or crop such a label, so it shows the file's history, not what the pixels are.` });
    }
    A.visibleLabels = { hits: hits.map(({ frame: _f, ...h }) => { void _f; return h; }), texts: [], ms: 0 };
    const ev = [...prov.markers.map((m) => `${m.label} — ${m.where}`), ...lines];
    const ai = prov.markers.filter((m) => m.kind === 'ai-generated' || m.kind === 'ai-edited');
    const strongAi = ai.find((m) => m.strength === 'strong');
    if (strongAi) return flag('provenance', 'strong', strongAi.label, ev, 'ai');
    if (ai.length) return flag('provenance', ai[0].strength as Strength, ai[0].label, ev, 'ai');
    const broken = prov.markers.find((m: Marker) => m.kind === 'edited' && m.strength === 'strong');
    if (broken) return flag('provenance', 'strong', broken.label, ev, 'edit');
    if (A.c2paValidation?.validity === 'valid') return pass('provenance', 'Content credentials verified with no AI action recorded', ev);
    return unsure('provenance', 'No AI labels or content credentials in the video or on its keyframes', ['Most apps and messengers strip these labels when they re-encode a video, so their absence is not evidence either way.', ...ev]);
  });

  await step('video-meta', () => {
    const ev: string[] = [`${fieldCount} metadata fields in ${Object.keys(v.groups).length} groups`];
    const vt = v.tracks.find((t) => t.kind === 'video');
    if (vt) ev.push(`Video: ${vt.codec || 'unknown codec'}${vt.width ? `, ${vt.width}×${vt.height}` : ''}${vt.fps ? `, ${vt.fps} frames a second` : ''}${vt.duration ? `, ${vt.duration.toFixed(2)} s` : ''}`);
    const au = v.tracks.filter((t) => t.kind === 'audio');
    if (au.length) ev.push(`Audio: ${au.map((t) => t.codec || 'unknown').join(', ')}`);
    if (v.make || v.model) ev.push(`Device: ${[v.make, v.model].filter(Boolean).join(' ')}`);
    if (v.created) ev.push(`Created ${v.created} (movie header)`);
    if (v.location) ev.push(`Location ${v.location.lat.toFixed(5)}, ${v.location.lon.toFixed(5)}`);
    const tools = [v.software, ...Object.values(v.groups['Tools named in the file'] ?? {})].filter(Boolean) as string[];
    if (tools.length) ev.push(`Software named: ${[...new Set(tools)].join(', ')}`);
    const editor = tools.find((t) => EDITORS.test(t));
    const notes: string[] = [];
    if (v.created && v.modified) {
      const c = Date.parse(v.created), m = Date.parse(v.modified);
      if (m - c > 120000) notes.push(`Modified ${v.modified}, after it was created at ${v.created}`);
    }
    if (editor) notes.push(`Written by ${editor}, an editor or converter, so this is not the camera's original file`);
    if (!v.make && !v.model && !v.created) return unsure('video-meta', 'No device or capture date in this video', [...ev, 'Messengers and editors usually drop these when they re-encode a video.', ...notes]);
    if (notes.length) return flag('video-meta', 'weak', notes[0], [...ev, ...notes], 'edit');
    if (v.make || v.model) return pass('video-meta', `Device metadata from ${[v.make, v.model].filter(Boolean).join(' ')} with no editor named`, ev);
    return unsure('video-meta', 'A capture date but no device in this video', ev);
  });

  await step('video-structure', () => {
    const ev = [`${v.container.toUpperCase()} · ${v.boxes.length} top-level ${v.container === 'webm' ? 'elements' : 'boxes'}: ${v.boxes.slice(0, 12).map((b) => b.name).join(', ')}`];
    if (v.brands.length) ev.push(`Brands: ${v.brands.join(', ')}`);
    v.warnings.forEach((w) => ev.push(w));
    const mdat = v.boxes.findIndex((b) => b.name === 'mdat'), moov = v.boxes.findIndex((b) => b.name === 'moov');
    if (mdat >= 0 && moov >= 0) ev.push(moov < mdat ? 'Headers before the media data (set for streaming: typical of editors, converters and web uploads)' : 'Media data before the headers (typical of phone and camera recordings)');
    if (v.boxes.some((b) => b.name === 'moof')) ev.push('Fragmented MP4 (as streaming services and screen recorders write it)');
    const t = v.trailing;
    if (t) {
      ev.push(`${t.length.toLocaleString()} bytes after the last box: ${t.kind}`);
      if (/executable|archive|PDF/.test(t.kind)) return flag('video-structure', 'strong', `${t.kind.charAt(0).toUpperCase()}${t.kind.slice(1)} is hidden after the end of the video`, ev, 'threat');
      if (t.kind !== 'zero padding' && t.length > 2048) return flag('video-structure', 'moderate', `${t.length.toLocaleString()} bytes of unidentified data hidden after the video`, ev, 'threat');
    }
    if (v.warnings.length) return unsure('video-structure', v.warnings[0], ev);
    return pass('video-structure', `${v.container.toUpperCase()} structure is well formed`, ev);
  });

  await step('keyframes', () => {
    const vt = v.tracks.find((t) => t.kind === 'video');
    const ev = [
      `${v.keyframes.length} keyframes taken from ${v.sampled} sampled points: ${v.keyframes.map((k) => `${k.time.toFixed(2)} s`).join(', ')}`,
      ...(vt?.keyframes !== undefined ? [`The stream itself has ${vt.keyframes.toLocaleString()} sync (I) frames out of ${vt.frames?.toLocaleString() ?? '?'}`] : []),
      'Open a keyframe as a picture case to run every picture check on it, or search for it elsewhere. The picture checks are measured on photos, not on video frames.',
    ];
    if (v.frameError) return unsure('keyframes', `Keyframes could not be taken: ${v.frameError}`, ev);
    const cuts = v.keyframes.filter((k) => k.why.startsWith('Scene')).length;
    return unsure('keyframes', `${v.keyframes.length} keyframes ready to check (${cuts} at scene changes)`, ev);
  });

  return { results, analysis: A };
}
