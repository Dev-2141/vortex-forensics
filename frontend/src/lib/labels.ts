/**
 * Visible AI labels: reads text printed in the corners and along the bottom edge (where AI apps put
 * "Meta AI", "Imagined with AI", "Made with AI" and similar marks) and matches it against known
 * AI labels. Same regions, patterns and OCR models as the backend check
 * (backend/vortex/checks/watermark.py), run in a web worker (labels.worker.ts).
 *
 * Anyone can add or crop such a label, so a match is evidence about the file's history, not proof
 * about the pixels, and no match means nothing.
 */
import type { LabelDone, LabelJob, LabelText } from './labels.worker';

export type { LabelText };

/*
 * Phrases are matched on the squashed text (lower case, letters and digits only): the OCR often runs
 * words together and reads a capital I as l or 1. Product names are matched as whole words on the text
 * with its spaces, since they also turn up on signs and screens, and count as a weaker lead.
 * backend/vortex/checks/watermark.py keeps the same lists.
 */
const I = '[il1|]';
const PHRASES: [RegExp, string][] = ([
  [`metaa${I}`, 'Meta AI'], [`${I}mag${I}nedw${I}th`, 'Meta AI (Imagined with AI)'], [`madew${I}tha${I}`, 'Made with AI'],
  [`a${I}generated`, 'AI generated'], [`generated(w${I}th|by)a${I}`, 'Generated with AI'], [`ed${I}tedw${I}tha${I}`, 'Edited with AI'],
  [`created(w${I}th|by)a${I}`, 'Created with AI'], ['midjourney', 'Midjourney'], [`${I}deogram`, 'Ideogram'],
  [`leonardoa${I}`, 'Leonardo AI'], ['stablediffusion', 'Stable Diffusion'], [`b${I}ng${I}magecreator`, 'Bing Image Creator'],
  [`galaxya${I}`, 'Samsung Galaxy AI'], ['pixverse', 'PixVerse'], ['nightcafe', 'NightCafe'], [`playgrounda${I}`, 'Playground AI'],
  ['dalle', 'DALL-E'],
] as [string, string][]).map(([p, l]) => [new RegExp(p), l]);
const WORDS: [RegExp, string][] = ([
  ['firefly', 'Adobe Firefly'], ['gemini', 'Google Gemini'], ['imagen', 'Google Imagen'], ['grok', 'xAI Grok'],
  ['copilot', 'Microsoft Copilot'], ['sora', 'OpenAI Sora'], ['openai', 'OpenAI'], ['runway', 'Runway'], ['runwayml', 'Runway'],
  ['kling', 'Kling'], ['hailuo', 'Hailuo'], ['veo', 'Google Veo'], ['canva', 'Canva'],
] as [string, string][]).map(([w, l]) => [new RegExp(`(?<![a-z])${w}(?![a-z])`), l]);

export interface LabelHit { label: string; text: string; where: string; strength: 'strong' | 'moderate'; confidence: number; box: { x0: number; y0: number; x1: number; y1: number } }
export interface LabelResult { texts: LabelText[]; hits: LabelHit[]; ms: number; error?: string }

export function matchLabel(text: string): { label: string; strength: 'strong' | 'moderate' } | null {
  const sq = text.toLowerCase().replace(/[^a-z0-9|]/g, '');
  for (const [re, label] of PHRASES) if (re.test(sq)) return { label, strength: 'strong' };
  const t = text.toLowerCase();
  for (const [re, label] of WORDS) if (re.test(t)) return { label, strength: 'moderate' };
  return null;
}

/** corner and bottom-edge regions, [y0, x0, y1, x1], as in the backend */
export function regions(h: number, w: number): [string, number, number, number, number][] {
  const ch = Math.max(64, Math.floor(h * 0.14)), cw = Math.max(160, Math.floor(w * 0.34));
  return [
    ['bottom-right', h - ch, w - cw, h, w], ['bottom-left', h - ch, 0, h, cw],
    ['top-right', 0, w - cw, ch, w], ['top-left', 0, 0, ch, cw],
    ['bottom-centre', h - ch, Math.floor((w - cw) / 2), h, Math.floor((w + cw) / 2)],
  ];
}

let worker: Worker | null = null;
let seq = 0;

export async function readLabels(bitmap: ImageBitmap): Promise<LabelResult> {
  const t0 = performance.now();
  try {
    const f = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * f), h = Math.round(bitmap.height * f);
    const crops: LabelJob['crops'] = [];
    const where: Record<string, [number, number]> = {};
    for (const [name, y0, x0, y1, x1] of regions(h, w)) {
      if (x1 <= x0 || y1 <= y0) continue;
      const cw = x1 - x0, ch = y1 - y0;
      crops.push({ name, bitmap: await createImageBitmap(bitmap, x0 / f, y0 / f, cw / f, ch / f, { resizeWidth: cw, resizeHeight: ch, resizeQuality: 'high' }) });
      where[name] = [x0 / f, y0 / f];
    }
    worker ??= new Worker(new URL('./labels.worker.ts', import.meta.url), { type: 'module' });
    const id = ++seq;
    // an absolute address: the worker resolves relative ones against its own script, under /assets/
    const base = new URL(`${import.meta.env.BASE_URL}models/`, document.baseURI).href;
    const done = await new Promise<LabelDone>((resolve) => {
      const w0 = worker!;
      const on = (ev: MessageEvent<LabelDone>) => {
        if (ev.data.id !== id) return;
        w0.removeEventListener('message', on);
        resolve(ev.data);
      };
      w0.addEventListener('message', on);
      w0.addEventListener('error', (e) => resolve({ id, error: e.message || 'the label reader stopped' }), { once: true });
      w0.postMessage({ id, base, crops } satisfies LabelJob, crops.map((c) => c.bitmap));
    });
    if (done.error || !done.texts) return { texts: [], hits: [], ms: Math.round(performance.now() - t0), error: done.error ?? 'no answer' };
    // boxes back to the original picture's pixels
    const texts = done.texts.map((t) => {
      const [ox, oy] = where[t.where];
      return { ...t, box: { x0: ox + t.box.x0 / f, y0: oy + t.box.y0 / f, x1: ox + t.box.x1 / f, y1: oy + t.box.y1 / f } };
    });
    const hits: LabelHit[] = [];
    for (const name of Object.keys(where)) {
      // each line alone, then the region's lines joined in reading order (a label split in two boxes)
      const lines = texts.filter((t) => t.where === name);
      if (!lines.length) continue;
      const hs = lines.map((t) => t.box.y1 - t.box.y0).sort((x, y) => x - y);
      const lh = Math.max(8, hs[hs.length >> 1]);
      lines.sort((p, q) => Math.floor(p.box.y0 / lh) - Math.floor(q.box.y0 / lh) || p.box.x0 - q.box.x0);
      const cands = lines.map((t) => ({ text: t.text, conf: t.confidence, box: t.box }));
      if (lines.length > 1) {
        cands.push({
          text: lines.map((t) => t.text).join(' '), conf: Math.min(...lines.map((t) => t.confidence)),
          box: { x0: Math.min(...lines.map((t) => t.box.x0)), y0: Math.min(...lines.map((t) => t.box.y0)), x1: Math.max(...lines.map((t) => t.box.x1)), y1: Math.max(...lines.map((t) => t.box.y1)) },
        });
      }
      for (const c of cands) {
        const m = matchLabel(c.text);
        if (m) { hits.push({ ...m, text: c.text, where: name, confidence: c.conf, box: c.box }); break; }
      }
    }
    hits.sort((a, b) => (a.strength === b.strength ? b.confidence - a.confidence : a.strength === 'strong' ? -1 : 1));
    return { texts, hits, ms: Math.round(performance.now() - t0) };
  } catch (e) {
    return { texts: [], hits: [], ms: Math.round(performance.now() - t0), error: String(e) };
  }
}
