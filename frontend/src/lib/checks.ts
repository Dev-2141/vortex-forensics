/**
 * The check catalogue and the verdict rule.
 *
 * Every check really runs in this browser, or is shown as "Not run". Nothing is
 * simulated, and a check that did not run never counts towards the verdict.
 * PRNU and lighting are analyst tools: they need reference photos or clicks on
 * the picture, so they run from the case page and are added to the case then.
 *
 * Error rates: the AI detector and region map carry the rates measured on held-out
 * test photos (detector_v4.json); the classic checks carry the rates measured in Eval v5 (measured.ts).
 * PRNU and lighting are analyst tools and say "Not measured yet" where no rate exists.
 */

export type CheckFamily = 'provenance' | 'file' | 'pixel' | 'ai' | 'threat';
export type CheckStatus = 'flag' | 'pass' | 'inconclusive' | 'not-run';
export type Strength = 'strong' | 'moderate' | 'weak';
export type Verdict = 'ai' | 'fake' | 'real' | 'unclear';
export type Evidence = 'strong' | 'moderate' | 'weak' | 'none';

export interface CheckDef {
  id: string;
  family: CheckFamily;
  name: string;
  short: string;
  looksFor: string;
  cannot: string; // honest limit
  source: string; // method / paper
  runsIn: 'browser' | 'tool' | 'backend' | 'planned';
  map?: string; // analysis map this check paints
}

export interface CheckResult {
  id: string;
  status: CheckStatus;
  strength?: Strength; // only for flag
  signal?: 'ai' | 'edit' | 'threat'; // what a flag points to
  score?: number; // check-specific measurement, 0..1 when given
  measured?: string; // measured error rate, when this check has one
  summary: string;
  evidence: string[];
  durationMs: number;
}

export const CHECKS: CheckDef[] = [
  { id: 'provenance', family: 'provenance', name: 'AI labels and content credentials', short: 'PROV', looksFor: 'IPTC digital source type, C2PA actions and signatures, AI tool names that apps such as Meta AI, Google, OpenAI, Adobe and Midjourney write into the file, and AI labels printed in the corners of the picture', cannot: 'Labels are removed when an image is screenshotted, cropped or re-saved by most apps, so a missing label says nothing either way. A C2PA signer is not checked against a trust list. Logo-only marks (the Gemini sparkle, DALL-E squares) are not read.', source: 'IPTC NewsCodes digital source type; C2PA 2.1 specification', runsIn: 'browser' },
  { id: 'metadata', family: 'file', name: 'Camera metadata consistency', short: 'EXIF', looksFor: 'Device, dates, size and software fields that do not agree with each other', cannot: 'Metadata is easy to edit and is stripped by WhatsApp, Instagram and most messengers, so missing metadata is normal.', source: 'EXIF 2.32 / CIPA DC-008; exifr', runsIn: 'browser' },
  { id: 'structure', family: 'file', name: 'File structure and compression', short: 'JPEG', looksFor: 'Which encoder last saved the file (quantisation tables, quality, Huffman tables), and bytes hidden after the image ends', cannot: 'Shows how the file was last saved, not what happened to the picture before that.', source: 'ITU T.81 (JPEG), ISO/IEC 23008-12 (HEIF); JPEGsnoop-style table matching', runsIn: 'browser' },
  { id: 'thumbnail', family: 'file', name: 'Embedded thumbnail', short: 'THUMB', looksFor: 'A preview inside the EXIF block that shows a different or uncropped picture', cannot: 'Only works when the file still has its camera thumbnail, which most shared images do not.', source: 'Kee & Farid 2010, thumbnail forensics', runsIn: 'browser', map: 'thumb' },
  { id: 'ela', family: 'pixel', name: 'Error level analysis', short: 'ELA', looksFor: 'A region that was saved a different number of times from the rest', cannot: 'Edges, text and smooth areas are naturally brighter. Heavy recompression (WhatsApp) hides differences. Not an AI detector.', source: 'Krawetz 2007; FotoForensics', runsIn: 'browser', map: 'ela' },
  { id: 'ghost', family: 'pixel', name: 'Double compression (JPEG ghosts)', short: 'GHOST', looksFor: 'An earlier save at a different quality, and patches whose compression history differs from the rest', cannot: 'Any shared image is double-compressed, so only a local difference counts. Needs a JPEG.', source: 'Farid 2009, JPEG ghosts', runsIn: 'browser', map: 'ghost' },
  { id: 'dq', family: 'pixel', name: 'Double JPEG blocking grid (ADQ, BAG)', short: 'GRID', looksFor: 'A patch that came from another JPEG: its 8 × 8 block grid shifted against the rest (BAG), or, in a picture saved twice, a patch without the double-save pattern of its DCT coefficients (ADQ)', cannot: 'Needs a JPEG. ADQ only applies when the picture was saved at a lower quality before the last save (a shared copy, a download), not to camera originals. A patch that was resized, blurred or saved at a high quality carries no grid to find. Measured on made-up splices, not on real Photoshop work.', source: 'Li, Yuan & Yu 2009 (block artifact grid); Lin, He, Tang & Tang 2009 (aligned double quantisation)', runsIn: 'browser', map: 'grid' },
  { id: 'noise', family: 'pixel', name: 'Noise residual', short: 'NOISE', looksFor: 'Regions whose fine-grain noise is much smoother or rougher than the rest, as left by pasting, inpainting or AI fill', cannot: 'Portrait-mode blur, beauty filters and noise reduction cause the same pattern, so this is a pointer for the analyst, not a finding.', source: 'Mahdian & Saic 2009, noise inconsistency', runsIn: 'browser', map: 'noise' },
  { id: 'spectrum', family: 'pixel', name: 'Frequency spectrum', short: 'FFT', looksFor: 'Periodic peaks from up-sampling, which many AI generators and resizers leave', cannot: 'JPEG blocks and ordinary resizing also make peaks. Read with the AI detectors, not alone.', source: 'Durall et al. 2020; Corvi et al. 2023', runsIn: 'browser', map: 'spectrum' },
  { id: 'copy-move', family: 'pixel', name: 'Copy-move (clone) detection', short: 'CLONE', looksFor: 'A patch copied from one place in the picture to another, matched in both picture and fine grain', cannot: 'Misses clones of smooth areas (sky, walls) and clones that were rotated, scaled or blurred. On Vortex tests it found 14 of 60 test clones in full-size photos (8 as a clone, 6 as possible) and 5 of 60 after a WhatsApp-style save; on 656 genuine camera photos it called none a clone and 2 a possible clone (a printed repeating pattern and a strip of sky). A pass is weak evidence.', source: 'Fridrich, Soukal & Lukas 2003 (block matching); grain correlation after Lukas, Fridrich & Goljan 2006', runsIn: 'browser', map: 'clone' },
  { id: 'histogram', family: 'pixel', name: 'Histogram and contrast', short: 'HIST', looksFor: 'Gaps and spikes left by levels, curves or contrast edits', cannot: 'Shows that tones were adjusted, which most phones do anyway; it is not proof of manipulation.', source: 'Stamm & Liu 2010', runsIn: 'browser' },
  { id: 'ai-detector', family: 'ai', name: 'AI image detector (Vortex detector v4)', short: 'AI', looksFor: 'AI generation or AI editing anywhere in the picture. Vortex TraceNet reads every stored pixel at full resolution, and a calibrated model turns its map into one probability, with thresholds fitted on photos the model was not fitted on', cannot: 'Measured on object removals by six open AI inpainting models (one of them, ZITS, never seen in training), some pasted back with a soft edge, in real phone and camera photos, as originals and as WhatsApp-style copies. Edits by commercial apps (Meta AI, Gemini, Photoshop generative fill, phone erasers) and pictures generated from a text prompt are not measured, so a pass on those is weak evidence.', source: 'Vortex TraceNet v3 (SRM high-pass CNN, after Fridrich & Kodovsky 2012 and Zhou et al. 2018); gradient-boosted trees (Friedman 2001)', runsIn: 'browser' },
  { id: 'ai-regions', family: 'ai', name: 'AI region map', short: 'REGION', looksFor: 'Which parts of a real photo were changed or filled in by AI, marked in red, with camera pixels in green and uncertain areas in yellow', cannot: 'Red is painted only when the overall verdict says AI. The map is at a quarter of the stored resolution, and on WhatsApp-style copies it is much less exact.', source: 'Vortex TraceNet probability map, smoothed and thresholded (red at 0.6, green below 0.2)', runsIn: 'browser', map: 'regions' },
  { id: 'threats', family: 'threat', name: 'Hidden threat scan', short: 'THREAT', looksFor: 'Appended archives and executables, embedded scripts, malformed segments aimed at image parsers, and steganography (LSB chi-square, RS analysis, JSteg and F5-style tests)', cannot: 'Modern adaptive steganography can evade these tests, so a clean result is not proof nothing is hidden.', source: 'Westfeld & Pfitzmann 1999 (chi-square); Fridrich, Goljan & Du 2001 (RS); Fridrich, Goljan & Hogea 2002 (F5 calibration); file-format parsing', runsIn: 'browser' },
  { id: 'faces', family: 'ai', name: 'Face-swap and face-reenactment check', short: 'FACE', looksFor: 'Frontal faces, and whether each face is much softer than the hair, ears and background around it, as a face generated at low resolution and pasted back is', cannot: 'Not a trained deepfake detector: no face-swap model or face-swap test set could be obtained where Vortex is built. Measured only on 23 emulated swaps (a face passed through 128 px and pasted), where it marked 9 of 41 swapped faces and 2 of 158 genuine faces. Profile faces, small faces, make-up, portrait blur and shade all affect it, and face re-enactment (a real face made to move or speak) is not detected.', source: 'Viola & Jones 2001 and Lienhart & Maydt 2002 (Haar cascade face finder); resolution mismatch of pasted faces, after Li & Lyu 2019 (FWA)', runsIn: 'browser', map: 'faces' },
  { id: 'video-meta', family: 'file', name: 'Video metadata', short: 'VMETA', looksFor: 'Device, dates, location and the software that wrote the video, from the movie and track headers, QuickTime and Android metadata, XMP and WebM segment info', cannot: 'Metadata is easy to edit, and messengers and editors drop or rewrite most of it when they re-encode a video, so missing metadata is normal.', source: 'ISO/IEC 14496-12 (ISO base media file format); Apple QuickTime file format; Matroska / WebM (EBML)', runsIn: 'browser' },
  { id: 'video-structure', family: 'file', name: 'Video file structure', short: 'VBOX', looksFor: 'How the file is laid out (which boxes, in which order, streaming layout or camera layout), and bytes hidden after the last box', cannot: 'Shows how the file was last written, not what happened to the pictures before that.', source: 'ISO/IEC 14496-12; QuickTime; EBML', runsIn: 'browser' },
  { id: 'keyframes', family: 'ai', name: 'Keyframe extraction', short: 'FRAMES', looksFor: 'The frames where the picture changes most (scene cuts), with the first frame, to read labels on, search for elsewhere and open as picture cases', cannot: 'The picture checks and the AI detector are measured on photos, not on video frames, so a keyframe case is a lead for the analyst. Frames are kept as quality-95 JPEG. Codecs this browser cannot decode (often HEVC on Windows without the extension) give no frames.', source: 'Scene-change sampling, after the InVID keyframe tool', runsIn: 'browser' },
  { id: 'prnu', family: 'pixel', name: 'Camera sensor fingerprint (PRNU)', short: 'PRNU', looksFor: "Whether the photo carries the sensor noise pattern of a given camera, by building that camera's fingerprint from reference photos and measuring the match (PCE)", cannot: 'Needs several reference photos from the same phone at the same resolution. Resizing, heavy compression and digital zoom weaken the pattern, so a missing match is weak evidence. The PCE 60 match threshold is from the literature, not measured by Vortex.', source: 'Lukas, Fridrich & Goljan 2006; Chen et al. 2008; Goljan, Fridrich & Filler 2009 (PCE)', runsIn: 'tool' },
  { id: 'lighting', family: 'pixel', name: 'Lighting and shadow consistency', short: 'LIGHT', looksFor: 'Light directions that disagree across the scene, estimated from the shading along object outlines the analyst traces', cannot: 'Needs outlines of matte, curved objects lit by the same main light. Shiny or flat surfaces and mixed light give poor estimates. The agreement threshold is a rule of thumb, not measured by Vortex.', source: 'Johnson & Farid 2005, lighting from occluding contours', runsIn: 'tool' },
];

export function checkDef(id: string): CheckDef {
  return CHECKS.find((c) => c.id === id) ?? { id, family: 'pixel', name: id, short: id, looksFor: '', cannot: '', source: '', runsIn: 'planned' };
}

export function notRun(id: string): CheckResult {
  const d = checkDef(id);
  return { id, status: 'not-run', summary: d.runsIn === 'tool' ? 'Not run yet: open it from the case page' : d.runsIn === 'backend' ? 'Vortex backend not reachable' : 'Not built yet', evidence: [d.cannot], durationMs: 0 };
}

export interface VerdictOut { verdict: Verdict; evidence: Evidence; reasons: string[] }

/**
 * The rule, in order:
 *  1. A strong AI label (IPTC trainedAlgorithmicMedia / composite…, C2PA AI action, generator record) → AI.
 *  2. A strong manipulation finding, or two moderate ones from different checks → manipulated.
 *  3. Intact camera metadata, nothing flagged above weak, no AI labels → no signs of manipulation.
 *     The AI detector's own result and its measured error rates are listed with it.
 *  A flag from the AI detector (calibrated, error rates measured) decides "AI" on its own,
 *  before rule 2.
 *  4. Everything else → inconclusive. Never "likely real" by default.
 */
export function decideVerdict(results: CheckResult[], ctx: { cameraIntact: boolean; device?: string }): VerdictOut {
  // Hidden content is a security warning, not a sign of image editing, so it rides
  // on top of whatever verdict the image itself gets.
  const threats = results.filter((r) => r.status === 'flag' && r.signal === 'threat').map((r) => `Warning: ${r.summary}`);
  const out = decideImage(results, ctx);
  return threats.length ? { ...out, reasons: [...threats, ...out.reasons] } : out;
}

function decideImage(results: CheckResult[], ctx: { cameraIntact: boolean; device?: string }): VerdictOut {
  const ran = results.filter((r) => r.status !== 'not-run');
  const flags = ran.filter((r) => r.status === 'flag');
  const aiStrong = flags.filter((r) => r.signal === 'ai' && r.strength === 'strong');
  if (aiStrong.length) {
    return { verdict: 'ai', evidence: 'strong', reasons: aiStrong.map((r) => r.summary) };
  }
  // The AI detector is calibrated on a labelled set, so its moderate AI flag decides on its own.
  const detector = flags.find((r) => r.id === 'ai-detector' && r.signal === 'ai');
  if (detector) {
    const extra = flags.filter((r) => r !== detector && r.signal !== 'threat').map((r) => `${checkDef(r.id).name}: ${r.summary}`);
    return { verdict: 'ai', evidence: detector.strength === 'strong' ? 'strong' : 'moderate', reasons: [detector.summary, ...extra, ...(detector.measured ? [detector.measured] : [])] };
  }
  const strong = flags.filter((r) => r.strength === 'strong' && r.signal !== 'threat');
  const moderate = flags.filter((r) => r.strength === 'moderate' && r.signal !== 'threat');
  const aiModerate = moderate.filter((r) => r.signal === 'ai');
  if (aiModerate.length && !strong.length && moderate.length >= 2) {
    return { verdict: 'ai', evidence: 'moderate', reasons: moderate.map((r) => `${checkDef(r.id).name}: ${r.summary}`) };
  }
  if (strong.length) return { verdict: 'fake', evidence: 'strong', reasons: [...strong, ...moderate].map((r) => `${checkDef(r.id).name}: ${r.summary}`) };
  if (new Set(moderate.map((r) => r.id)).size >= 2) return { verdict: 'fake', evidence: 'moderate', reasons: moderate.map((r) => `${checkDef(r.id).name}: ${r.summary}`) };
  const notes = flags.filter((r) => r.signal !== 'threat').map((r) => `${checkDef(r.id).name}: ${r.summary}`);
  const skipped = results.filter((r) => r.status === 'not-run').length;
  const det = results.find((r) => r.id === 'ai-detector');
  const aiRan = !!det && det.status !== 'not-run';
  const aiNote = !aiRan
    ? det?.summary.startsWith('Being calibrated')
      ? 'The AI detector is still being calibrated, so AI editing is not ruled out'
      : `The AI detector could not run (${skipped} checks did not run), so AI editing is not ruled out`
    : `AI detector: ${det!.summary}`;
  // A mixed result from the AI detector keeps the verdict at inconclusive even with intact camera metadata,
  // and so does a detector that did not run: AI editors often keep the camera's EXIF, so intact metadata
  // alone cannot rule AI editing out.
  if (ctx.cameraIntact && moderate.length === 0 && aiRan && det!.status === 'pass') {
    return {
      verdict: 'real',
      evidence: 'moderate',
      reasons: [
        `Camera metadata from ${ctx.device ?? 'the device'} is intact and consistent`,
        `${ran.filter((r) => r.status === 'pass').length} checks passed; nothing was flagged above a weak note`,
        ...notes,
        aiNote,
        ...(aiRan && det!.measured ? [det!.measured] : []),
      ],
    };
  }
  return {
    verdict: 'unclear',
    evidence: moderate.length ? 'weak' : 'none',
    reasons: [
      ...(aiRan ? [aiNote] : []),
      ...(notes.length ? notes : aiRan ? [] : ['No check found strong evidence of AI or manipulation']),
      ...(ctx.cameraIntact ? [] : ['No intact camera metadata to vouch for the original capture']),
      ...(aiRan ? (det!.measured ? [det!.measured] : []) : [aiNote]),
    ],
  };
}

export const VERDICT_LABEL: Record<Verdict, string> = { ai: 'AI-generated or AI-edited', fake: 'Likely manipulated', real: 'No signs of manipulation', unclear: 'Inconclusive' };
export const VERDICT_SHORT: Record<Verdict, string> = { ai: 'AI', fake: 'Manipulated', real: 'No signs', unclear: 'Inconclusive' };
export const STATUS_LABEL: Record<CheckStatus, string> = { flag: 'Flagged', pass: 'Passed', inconclusive: 'Inconclusive', 'not-run': 'Not run' };
export const EVIDENCE_LABEL: Record<Evidence, string> = { strong: 'Strong evidence', moderate: 'Moderate evidence', weak: 'Weak evidence', none: 'No decisive evidence' };
