/**
 * Provenance and AI-label scan. Looks only at metadata (EXIF, XMP, IPTC, C2PA,
 * PNG text, comments and bytes after the image), never at compressed pixels,
 * so a match is a label someone or some tool wrote into the file.
 *
 * Sources for the markers:
 *  - IPTC Digital Source Type vocabulary (cv.iptc.org/newscodes/digitalsourcetype),
 *    used by Meta, Google, Adobe, OpenAI and Microsoft for AI labels.
 *  - C2PA 2.x actions (c2pa.created / c2pa.edited with digitalSourceType).
 *  - Generator-specific text: Stable Diffusion WebUI "parameters", ComfyUI
 *    "prompt"/"workflow", NovelAI, Midjourney, DALL-E, Firefly, Imagen, Meta AI.
 */
import type { Container } from './container';
import { readC2pa, type C2paSummary } from './c2pa';

export type Strength = 'strong' | 'moderate' | 'weak';
export type MarkerKind = 'ai-generated' | 'ai-edited' | 'edited' | 'provenance';

export interface Marker {
  kind: MarkerKind;
  strength: Strength;
  label: string;
  where: string;
  offset?: number;
  context?: string;
}

export interface ProvenanceResult {
  markers: Marker[];
  c2pa?: C2paSummary;
  digitalSourceType?: string;
}

const DST: Record<string, { kind: MarkerKind; strength: Strength; text: string }> = {
  trainedalgorithmicmedia: { kind: 'ai-generated', strength: 'strong', text: 'Made entirely by a trained AI model' },
  compositewithtrainedalgorithmicmedia: { kind: 'ai-edited', strength: 'strong', text: 'Real photo combined with AI-generated content' },
  algorithmicallyenhanced: { kind: 'ai-edited', strength: 'moderate', text: 'Enhanced by an algorithm (may include AI)' },
  compositesynthetic: { kind: 'edited', strength: 'moderate', text: 'Composite that includes synthetic elements' },
  algorithmicmedia: { kind: 'ai-generated', strength: 'moderate', text: 'Made by an algorithm (not necessarily trained AI)' },
  digitalcreation: { kind: 'edited', strength: 'weak', text: 'Created with digital software' },
  composite: { kind: 'edited', strength: 'moderate', text: 'Composite of several images' },
  digitalcapture: { kind: 'provenance', strength: 'weak', text: 'Declared as a direct digital capture' },
  minorhumanedits: { kind: 'edited', strength: 'weak', text: 'Declared minor human edits' },
};

/** Literal strings that tools write into metadata. Case-insensitive. */
const TEXT_MARKERS: { re: RegExp; kind: MarkerKind; strength: Strength; label: string }[] = [
  { re: /imagined with ai/i, kind: 'ai-generated', strength: 'strong', label: 'Meta "Imagined with AI" label' },
  { re: /made with ai|ai[- ]generated|generated (?:by|with) ai|created (?:by|with) ai/i, kind: 'ai-generated', strength: 'strong', label: 'AI-generated label in metadata' },
  { re: /edited with (?:google )?ai|ai[- ]edited|\bai info\b|edited with ai/i, kind: 'ai-edited', strength: 'strong', label: 'AI-edit label in metadata' },
  { re: /\bmeta ai\b/i, kind: 'ai-edited', strength: 'strong', label: 'Meta AI named in metadata' },
  { re: /midjourney/i, kind: 'ai-generated', strength: 'strong', label: 'Midjourney named in metadata' },
  { re: /dall[·\-· ]?e/i, kind: 'ai-generated', strength: 'strong', label: 'DALL-E named in metadata' },
  { re: /openai|chatgpt|gpt-4o|gpt-image/i, kind: 'ai-generated', strength: 'strong', label: 'OpenAI named in metadata' },
  { re: /adobe firefly|firefly/i, kind: 'ai-generated', strength: 'strong', label: 'Adobe Firefly named in metadata' },
  { re: /generative (?:fill|expand|edit)/i, kind: 'ai-edited', strength: 'strong', label: 'Generative fill / edit named in metadata' },
  { re: /stable[- ]?diffusion|sdxl|automatic1111|invokeai|fooocus/i, kind: 'ai-generated', strength: 'strong', label: 'Stable Diffusion tool named in metadata' },
  { re: /comfyui/i, kind: 'ai-generated', strength: 'strong', label: 'ComfyUI named in metadata' },
  { re: /novelai/i, kind: 'ai-generated', strength: 'strong', label: 'NovelAI named in metadata' },
  { re: /\bimagen\b|\bgemini\b|google ai|synthid/i, kind: 'ai-generated', strength: 'strong', label: 'Google AI image tool named in metadata' },
  { re: /bing image creator|microsoft designer|designer\.microsoft/i, kind: 'ai-generated', strength: 'strong', label: 'Microsoft image creator named in metadata' },
  { re: /galaxy ai|samsung generative/i, kind: 'ai-edited', strength: 'strong', label: 'Samsung Galaxy AI named in metadata' },
  { re: /image playground|apple intelligence|clean ?up tool/i, kind: 'ai-edited', strength: 'strong', label: 'Apple AI image tool named in metadata' },
  { re: /\bopenai sora\b|\bsora (?:app|video)\b|google veo|\bveo [234]\b|kling ai|klingai|luma dream machine|hailuo ai|synthesia|heygen|runway gen-?\d|pika labs|pixverse/i, kind: 'ai-generated', strength: 'strong', label: 'AI video service named in metadata' },
  { re: /leonardo\.ai|ideogram|flux\.1|black forest labs|runway(?:ml)?|playground ai|nightcafe|craiyon|krea\.ai/i, kind: 'ai-generated', strength: 'strong', label: 'AI image service named in metadata' },
  { re: /canva(?:'s)? (?:magic|ai)|magic (?:edit|eraser|media)/i, kind: 'ai-edited', strength: 'strong', label: 'AI editing feature named in metadata' },
  { re: /\bphotoshop\b|\blightroom\b|\bgimp\b|affinity photo|pixelmator|snapseed|picsart|facetune|photopea|paint\.net|capture one|luminar|\bremini\b/i, kind: 'edited', strength: 'weak', label: 'Editing software named in metadata' },
];

/**
 * Text that names an editor without meaning the file was edited by it:
 *  - "Photoshop 3.0" is the standard header of the APP13 block that carries IPTC
 *    captions; cameras, phones and news tools all write it.
 *  - XMP namespaces such as photoshop:DateCreated and ns.adobe.com/lightroom are
 *    used by many non-Adobe programs.
 * Blanked out (same length, so offsets stay right) before looking for editors.
 */
function scrubBenign(text: string): string {
  return text.replace(/Photoshop 3\.0|8BIM|photoshop:[A-Za-z]+|xmlns:photoshop="[^"]*"|ns\.adobe\.com\/(?:photoshop|lightroom)\/[0-9.]+\/?|xmlns:lr="[^"]*"|lr:[A-Za-z]+/gi, (m) => ' '.repeat(m.length));
}

function contextAround(text: string, idx: number, n: number): string {
  return text.slice(Math.max(0, idx - 40), Math.min(text.length, idx + n + 60)).replace(/[^\x20-\x7e]+/g, ' ').replace(/\s+/g, ' ').trim();
}

export function scanProvenance(c: Container): ProvenanceResult {
  const markers: Marker[] = [];
  const seen = new Set<string>();
  const add = (m: Marker) => {
    const key = `${m.label}|${m.where}`;
    if (seen.has(key)) return;
    seen.add(key);
    markers.push(m);
  };
  let dstFound: string | undefined;

  // 1. IPTC digital source type, wherever it appears (XMP, IPTC, C2PA text)
  for (const part of c.metaText) {
    let m: RegExpExecArray | null;
    const url = /cv\.iptc\.org\/newscodes\/digitalsourcetype\/([a-z]+)/gi;
    while ((m = url.exec(part.text))) {
      const code = m[1].toLowerCase();
      const d = DST[code];
      if (!d) continue;
      dstFound ??= code;
      add({ kind: d.kind, strength: d.strength, label: `IPTC digital source type: ${m[1]} (${d.text})`, where: part.source, offset: part.offset + m.index, context: contextAround(part.text, m.index, m[0].length) });
    }
  }

  // 2. Literal tool names and labels
  for (const part of c.metaText) {
    const clean = scrubBenign(part.text);
    for (const t of TEXT_MARKERS) {
      const m = t.re.exec(t.kind === 'edited' ? clean : part.text);
      if (!m) continue;
      add({ kind: t.kind, strength: t.strength, label: t.kind === 'edited' ? `${t.label}: ${m[0]}` : t.label, where: part.source, offset: part.offset + m.index, context: contextAround(part.text, m.index, m[0].length) });
    }
  }

  // 3. PNG generator parameters
  const params = c.pngText['parameters'];
  if (params && /steps:\s*\d+.*sampler:/is.test(params)) add({ kind: 'ai-generated', strength: 'strong', label: 'Stable Diffusion generation settings (prompt, steps, sampler) in PNG text', where: 'PNG tEXt "parameters"', context: params.slice(0, 160) });
  if (c.pngText['prompt'] || c.pngText['workflow']) add({ kind: 'ai-generated', strength: 'strong', label: 'ComfyUI prompt or workflow stored in PNG text', where: 'PNG tEXt "prompt"/"workflow"', context: (c.pngText['prompt'] ?? c.pngText['workflow']).slice(0, 160) });
  if (/novelai/i.test(c.pngText['Software'] ?? '') || c.pngText['Comment']?.includes('"steps"')) add({ kind: 'ai-generated', strength: 'strong', label: 'NovelAI generation record in PNG text', where: 'PNG tEXt', context: (c.pngText['Comment'] ?? '').slice(0, 160) });

  // 4. C2PA content credentials
  let c2pa: C2paSummary | undefined;
  if (c.jumbf) {
    c2pa = readC2pa(c.jumbf);
    const act = c2pa.active;
    if (act) {
      add({ kind: 'provenance', strength: 'weak', label: `C2PA content credentials present${act.claimGenerator ? `, written by ${act.claimGenerator}` : ''}`, where: 'C2PA manifest', context: act.signers.length ? `Signer certificate names: ${act.signers.join(', ')}` : undefined });
      for (const man of c2pa.manifests) {
        for (const a of man.actions) {
          const dst = a.digitalSourceType?.split('/').pop()?.toLowerCase();
          if (dst && DST[dst]) {
            dstFound ??= dst;
            add({ kind: DST[dst].kind, strength: DST[dst].strength, label: `C2PA action ${a.action} with source type ${dst} (${DST[dst].text})`, where: `C2PA manifest ${man.label.slice(-12)}`, context: [a.softwareAgent && `by ${a.softwareAgent}`, a.description].filter(Boolean).join(' · ') });
          } else if (/edited|color_adjust|cropped|resized|drawing|filtered|placed|removed|converted/.test(a.action)) {
            add({ kind: 'edited', strength: 'weak', label: `C2PA records an edit: ${a.action.replace('c2pa.', '')}`, where: `C2PA manifest ${man.label.slice(-12)}`, context: a.softwareAgent ? `by ${a.softwareAgent}` : undefined });
          }
          const agent = `${a.softwareAgent ?? ''} ${man.claimGenerator ?? ''}`;
          for (const t of TEXT_MARKERS) if (t.kind !== 'edited' && t.re.test(agent)) add({ kind: t.kind, strength: t.strength, label: `${t.label} (C2PA software agent)`, where: `C2PA manifest ${man.label.slice(-12)}`, context: agent.trim() });
        }
      }
    }
    if (c2pa.errors.length) add({ kind: 'provenance', strength: 'weak', label: 'Parts of the C2PA manifest could not be read', where: 'C2PA manifest', context: c2pa.errors.slice(0, 2).join('; ') });
  }

  const order: Record<Strength, number> = { strong: 0, moderate: 1, weak: 2 };
  markers.sort((a, b) => order[a.strength] - order[b.strength]);
  return { markers, c2pa, digitalSourceType: dstFound };
}
