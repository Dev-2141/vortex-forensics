import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, SearchX } from 'lucide-react';
import { Page, Reveal } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { Segmented } from '../components/Segmented';
import { Chip } from '../components/VerdictBadge';
import { measuredV2, regionMeasured } from '../lib/inapp';

type State = 'working' | 'partial' | 'backend' | 'planned';
interface Feature { name: string; what: string; state: State; from: string[]; where?: string }
interface Group { title: string; blurb: string; items: Feature[] }

const STATE_LABEL: Record<State, string> = { working: 'Working', partial: 'Partial', backend: 'Needs the optional backend', planned: 'Planned' };
const STATE_COLOR: Record<State, string> = { working: 'var(--real-glow)', partial: 'var(--unclear)', backend: 'var(--crimson-300)', planned: 'rgba(255,255,255,0.38)' };

/**
 * Everything Vortex does or will do, in one list. The "from" names are the
 * tools each feature is modelled on: Autopsy, Amped Authenticate,
 * FotoForensics, Forensically, InVID/WeVerify, JPEGsnoop, ExifTool, c2patool.
 * States are honest: Working runs today, Partial runs with a stated gap,
 * Backend needs the optional Vortex backend (only visible watermark OCR now), Planned is not built.
 */
const GROUPS: Group[] = [
  {
    title: 'Intake and integrity',
    blurb: 'Lock the original before anything reads it.',
    items: [
      { name: 'SHA-256 and MD5 on intake', what: 'Both hashes are computed in the browser the moment the file lands.', state: 'working', from: ['Autopsy'], where: 'New case' },
      { name: 'Read-only original', what: 'Every check works on a decoded copy; the original bytes are never changed.', state: 'working', from: ['Autopsy'] },
      { name: 'File type and size checks', what: 'Refuses anything that is not a JPG, PNG, WEBP or HEIC picture (up to 25 MB) or an MP4, MOV or WebM video (up to 200 MB). HEIC from iPhones and Android phones is decoded in the browser.', state: 'working', from: ['Autopsy'] },
      { name: 'Hash lookup against known-file sets', what: 'Import any list of MD5, SHA-1 or SHA-256 hashes (NSRL, your own stock photos, hashes shared by another investigator) as files to ignore or files of interest. Every new case is looked up at intake and a match goes into the custody log.', state: 'working', from: ['Autopsy'], where: 'Cases > Known-file lists' },
    ],
  },
  {
    title: 'Provenance and AI labels',
    blurb: 'What the file itself says about where it came from.',
    items: [
      { name: 'IPTC digital source type', what: 'Reads trainedAlgorithmicMedia, compositeWithTrainedAlgorithmicMedia and the other IPTC source codes.', state: 'working', from: ['ExifTool'], where: 'Provenance & AI tab' },
      { name: 'AI tool labels', what: 'Finds Meta AI, Imagine, Midjourney, DALL-E, Firefly, Gemini, Samsung Galaxy AI, Stable Diffusion and others in the metadata, with byte offsets.', state: 'working', from: ['ExifTool', 'InVID/WeVerify'], where: 'Provenance & AI tab' },
      { name: 'C2PA content credentials', what: 'Reads manifests, actions, ingredients, claim generator and signer names from the JUMBF boxes.', state: 'working', from: ['c2patool'], where: 'Provenance & AI tab' },
      { name: 'C2PA signature validation', what: 'Checks the claim signature and the hash binding to the pixels with the official C2PA SDK, in the browser. A broken binding is reported as manipulation. The signer is shown but not checked against a C2PA trust list.', state: 'working', from: ['c2patool'], where: 'Provenance & AI tab' },
      { name: 'Stable Diffusion and ComfyUI prompts', what: 'Shows generation parameters that PNG files from these tools carry.', state: 'working', from: ['ExifTool'] },
      { name: 'Invisible watermark detection', what: 'Reads the open invisible watermark Stable Diffusion\'s own scripts write (SD 1.x, 2.x and SDXL). Found in 50 of 60 marked PNGs and none of 180 unmarked pictures; a JPEG save erases it. Closed watermarks (Google SynthID, Meta, OpenAI) can only be read by their makers.', state: 'working', from: ['InVID/WeVerify'], where: 'Provenance & AI tab' },
    ],
  },
  {
    title: 'Device and metadata',
    blurb: 'Which phone or camera, when, where and with what software.',
    items: [
      { name: 'Device card', what: 'Make, model, lens, capture time with time zone, software and serial number.', state: 'working', from: ['ExifTool', 'Autopsy'], where: 'Case page' },
      { name: 'GPS location', what: 'Coordinates and altitude with a map link.', state: 'working', from: ['ExifTool', 'Autopsy'], where: 'Case page' },
      { name: 'Every metadata field', what: 'EXIF, GPS, XMP, IPTC, ICC, MakerNote and more in searchable groups, plus the raw XMP packet.', state: 'working', from: ['ExifTool', 'FotoForensics'], where: 'Metadata tab' },
      { name: 'Edit history', what: 'The XMP history list that Photoshop and Lightroom keep.', state: 'working', from: ['ExifTool'], where: 'Case page' },
      { name: 'Consistency checks', what: 'EXIF size against real size, and capture against modify dates.', state: 'working', from: ['Amped Authenticate'], where: 'Findings tab' },
      { name: 'Embedded thumbnail comparison', what: 'Compares the EXIF preview with the picture to catch crops and edits.', state: 'working', from: ['Amped Authenticate', 'Forensically'], where: 'Media processing tab' },
    ],
  },
  {
    title: 'File structure',
    blurb: 'How the bytes are laid out and what saved them last.',
    items: [
      { name: 'Segment map', what: 'Every JPEG marker, PNG chunk or WEBP chunk with offset and length.', state: 'working', from: ['JPEGsnoop', 'Autopsy'], where: 'File structure tab' },
      { name: 'Quantisation tables and quality', what: 'Both 8×8 tables, estimated quality and whether they match the standard libjpeg tables.', state: 'working', from: ['JPEGsnoop', 'Amped Authenticate', 'FotoForensics'], where: 'File structure tab' },
      { name: 'Huffman, sampling and scan details', what: 'Optimised or standard Huffman, chroma subsampling, baseline or progressive.', state: 'working', from: ['JPEGsnoop'], where: 'File structure tab' },
      { name: 'Hex view', what: 'The first 512 bytes in hex and text.', state: 'working', from: ['Autopsy'], where: 'File structure tab' },
      { name: 'Encoder signature database', what: 'Names the cameras seen with this file\'s exact quantisation tables: 171 table sets from 420 camera files. Makers share tables (24 of 306 matched files matched only other makes), so a mismatch with the EXIF make is a note, not evidence.', state: 'working', where: 'File structure tab', from: ['JPEGsnoop', 'Amped Authenticate'] },
    ],
  },
  {
    title: 'Pixel-level forensics',
    blurb: 'What the pixels themselves show.',
    items: [
      { name: 'Error level analysis', what: 'Re-saves at quality 90 and maps the difference, with cluster detection.', state: 'working', from: ['FotoForensics', 'Forensically'], where: 'Media processing tab' },
      { name: 'JPEG ghosts', what: 'Re-save error across qualities 30 to 100, with a curve and a map of blocks that differ.', state: 'working', from: ['Amped Authenticate'], where: 'Media processing tab' },
      { name: 'Noise residual', what: 'High-pass noise map with local smoothness clusters.', state: 'working', from: ['Forensically', 'Amped Authenticate'], where: 'Media processing tab' },
      { name: 'Frequency spectrum', what: 'Log FFT of a native-resolution crop with peak counting.', state: 'working', from: ['Amped Authenticate'], where: 'Media processing tab' },
      { name: 'Copy-move detection', what: 'Finds patches copied within the picture: block matching on a copy up to 1536 px, then proof that the picture and its fine grain both repeat at the same offset. Found 14 of 26 test clones in real scenes and none of 656 genuine photos called a clone. Clones of flat areas (sky, walls, colour-chart squares) have no texture to match and are missed; so are most clones after a WhatsApp-style save (5 of 26).', state: 'working', from: ['Forensically', 'Amped Authenticate'], where: 'Media processing tab' },
      { name: 'Histogram and contrast', what: 'RGB histogram with gap and clipping analysis.', state: 'working', from: ['Forensically'], where: 'Media processing tab' },
      { name: 'Magnifier and level sweep', what: 'A pixel loupe up to 12×, and a level sweep that shows one narrow band of brightness at a time, by hand or animated. Load the original for full detail.', state: 'working', where: 'Magnifier tab', from: ['Forensically', 'InVID/WeVerify'] },
      { name: 'Camera sensor fingerprint (PRNU)', what: 'Builds the camera\'s sensor fingerprint from reference photos (wavelet noise residual, maximum-likelihood estimate) and tests the evidence with peak-to-correlation energy, plus a 64 × 64 block map and a check of the references against each other. In Vortex\'s small test the same drone gave PCE 53 to 89 with two references and four other cameras gave below 3.', state: 'working', from: ['Amped Authenticate'], where: 'Sensor fingerprint tab' },

      { name: 'Lighting and shadow consistency', what: 'Trace the lit edge of two or more objects; Vortex fits the light direction to each outline (Johnson & Farid) and compares them on a dial. The 30° agreement line is a rule of thumb, not measured.', state: 'working', from: ['Amped Authenticate'], where: 'Lighting tab' },

      { name: 'Double JPEG blocking grid (ADQ, BAG)', what: 'Maps patches whose 8×8 grid is shifted (BAG) or that lack the double-save pattern of the rest (ADQ). On pictures it was not tuned on: 31 of 40 splices into shared photos and 8 of 40 into camera originals found; 1 of 465 genuine pictures flagged at moderate.', state: 'working', where: 'Grid view and Findings', from: ['Amped Authenticate', 'InVID/WeVerify'] },
    ],
  },
  {
    title: 'AI detection',
    blurb: 'Telling generated and AI-edited pixels from camera pixels.',
    items: [
      { name: 'AI image detector (Vortex detector v4)', what: `Vortex TraceNet reads every pixel at full resolution in the browser and a calibrated model turns its map into one probability. ${measuredV2() ?? 'Error rates not measured yet.'}`, state: 'working', from: ['InVID/WeVerify'], where: 'Provenance & AI tab and Graphs tab' },

      { name: 'AI region map', what: `Marks each part of the picture red (AI-made or edited), green (camera) or yellow (uncertain). Red is shown only when the verdict is AI. ${regionMeasured() ?? ''}`, state: 'working', from: ['InVID/WeVerify'], where: 'Evidence view' },

      { name: 'Visible AI watermark reading', what: 'Reads text printed in the corners and along the bottom edge (PP-OCRv4, in the browser) and flags known AI labels such as "Meta AI" or "Made with AI". On 60 test photos with a label it found 54 (49 after a WhatsApp-style save); on 691 genuine photos it flagged none. Logo-only marks (the Gemini sparkle, DALL-E squares) are not read.', state: 'working', from: ['InVID/WeVerify'], where: 'Provenance & AI tab' },
      { name: 'Face-swap and face-reenactment check', what: 'Finds frontal faces and marks any face much softer than its surroundings, as a face made at low resolution and pasted back is. Not a trained deepfake detector: measured only on 23 emulated swaps (9 of 41 swapped faces marked, 2 of 158 genuine faces), so a weak lead. Re-enactment is not detected.', state: 'working', where: 'Faces view and Findings', from: ['InVID/WeVerify'] },
    ],
  },
  {
    title: 'Hidden threats',
    blurb: 'Anything hidden inside the file that should not be there.',
    items: [
      { name: 'Appended data', what: 'Bytes after the end of the image, identified as archive, program, script, PDF or another image.', state: 'working', from: ['Autopsy', 'FotoForensics'], where: 'File structure tab' },
      { name: 'Deep threat scan', what: 'Steganography tests (LSB chi-square, RS analysis, DCT chi-square, F5 calibration), embedded payloads, scripts and parser-exploit patterns across every byte, run in the browser.', state: 'working', from: ['Autopsy'], where: 'File structure tab' },

    ],
  },
  {
    title: 'Search and context',
    blurb: 'Where else the picture has been.',
    items: [
      { name: 'Reverse image search', what: 'Copies a clean copy of the picture or a keyframe (no metadata, at most 1,200 px) and opens Google Lens, Bing, TinEye or Yandex to paste it into. The search site receives the picture.', state: 'working', where: 'Reverse search tab', from: ['InVID/WeVerify', 'FotoForensics'] },
      { name: 'Similar-image clustering in a case', what: 'A perceptual hash finds the same picture in other cases, also re-saved, shared, lightly edited or turned sideways: 976 of 978 copies and AI edits matched their original, none of 9,009 pairs of different scenes did.', state: 'working', where: 'Similar & known tab, Cases > Analysts & sharing', from: ['Autopsy'] },
    ],
  },
  {
    title: 'Case management and reporting',
    blurb: 'Keep it defendable.',
    items: [
      { name: 'Cases with search and filters', what: 'Find a case by id, file name or hash prefix.', state: 'working', from: ['Autopsy'], where: 'Cases' },
      { name: 'Hash-chained custody log', what: 'Every action is logged with the hash of the one before; one click verifies the chain.', state: 'working', from: ['Autopsy'], where: 'Custody log tab' },
      { name: 'Signed report', what: 'ECDSA P-256 signature over hashes, findings and custody head. Each report carries its public key, downloads as a signed file, and can be checked in any browser (Reports > Verify a report), with or without the evidence picture. Analysts can import their own key, back it up and share its public half.', state: 'working', from: ['Amped Authenticate'], where: 'Reports' },
      { name: 'Report PDF', what: 'Print to PDF from the report page.', state: 'working', from: ['Amped Authenticate'], where: 'Reports' },
      { name: 'JSON export', what: 'The full case with every finding, for other tools.', state: 'working', from: ['Autopsy'], where: 'Case page' },
      { name: 'Measured error rates', what: 'Every automatic check carries a measured rate: the AI detector and region map from held-out photos, and the classic checks from 1,373 labelled photos run through this app (genuine, AI-edited, spliced and cloned). ELA and JPEG ghosts flagged genuine photos as often as edited ones, so they are shown as leads and no longer decide the verdict.', state: 'working', from: ['Amped Authenticate'] },
      { name: 'Multi-user cases and timeline', what: 'Each analyst signs entries with their own name, adds notes to the hash-chained log and sends cases as case files, whose custody chain is checked on import. One timeline shows every entry of every case. Working on one case at the same moment needs a shared server, which Vortex does not run.', state: 'working', where: 'Notes & sharing tab, Cases > Timeline', from: ['Autopsy'] },
    ],
  },
  {
    title: 'Video',
    blurb: 'Later phases.',
    items: [
      { name: 'Keyframe extraction', what: 'Takes the first frame and the biggest scene changes (up to 8) at the video\'s own size, reads labels on them, and opens any of them as a picture case or a reverse search. The picture checks are measured on photos, not video frames.', state: 'working', where: 'Video tab', from: ['InVID/WeVerify'] },
      { name: 'Video metadata', what: 'MP4, MOV and WebM read box by box: dates, duration, codecs, size, keyframe counts, device, software, location, XMP, C2PA and data hidden after the last box.', state: 'working', where: 'Video and Metadata tabs', from: ['InVID/WeVerify', 'ExifTool'] },
    ],
  },
];

type Filter = 'all' | State;

export default function AllMenu() {
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const all = GROUPS.flatMap((g) => g.items);
  const counts = (s: State) => all.filter((f) => f.state === s).length;

  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return GROUPS.map((g) => ({
      ...g,
      items: g.items.filter((f) => (filter === 'all' || f.state === filter) && (!t || `${f.name} ${f.what} ${f.from.join(' ')} ${g.title}`.toLowerCase().includes(t))),
    })).filter((g) => g.items.length);
  }, [q, filter]);

  return (
    <Page>
      <div className="spread" style={{ flexWrap: 'wrap', margin: '20px 0 24px', alignItems: 'flex-end' }}>
        <div>
          <div className="eyebrow">Every feature, and where it stands</div>
          <h1 className="display" style={{ fontSize: 'clamp(64px, 8vw, 112px)', margin: '6px 0 0' }}>All</h1>
        </div>
        <div className="dim" style={{ maxWidth: 460, fontSize: 14 }}>
          Modelled on Autopsy, Amped Authenticate, FotoForensics, Forensically, InVID/WeVerify, JPEGsnoop, ExifTool and c2patool. {counts('working')} working, {counts('partial')} partial, {counts('backend')} on the Vortex backend, {counts('planned')} planned.
        </div>
      </div>

      <Glass className="card-pad" style={{ marginBottom: 22 }}>
        <div className="spread" style={{ flexWrap: 'wrap', gap: 12 }}>
          <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
            <Search size={18} style={{ position: 'absolute', left: 16, top: 14, color: 'var(--text-faint)' }} />
            <input className="vx-input" placeholder="Search features or tools" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search features" />
          </div>
          <Segmented label="Filter by status" value={filter} onChange={setFilter} options={[
            { value: 'all', label: 'All', count: all.length },
            { value: 'working', label: 'Working', count: counts('working') },
            { value: 'partial', label: 'Partial', count: counts('partial') },
            { value: 'backend', label: 'Backend', count: counts('backend') },
            { value: 'planned', label: 'Planned', count: counts('planned') },
          ]} />
        </div>
      </Glass>

      <AnimatePresence mode="wait">
        {shown.length === 0 ? (
          <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ display: 'grid', justifyItems: 'center', gap: 10, padding: '50px 0' }}>
            <SearchX size={40} color="var(--crimson-400)" />
            <div className="display" style={{ fontSize: 30 }}>Nothing matches</div>
            <GlassButton size="sm" onClick={() => { setQ(''); setFilter('all'); }}>Clear filters</GlassButton>
          </motion.div>
        ) : (
          <motion.div key={filter + q} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }} style={{ display: 'grid', gap: 26 }}>
            {shown.map((g, gi) => (
              <Reveal key={g.title} delay={Math.min(gi, 4) * 0.04}>
                <section style={{ display: 'grid', gap: 12 }}>
                  <div className="row" style={{ gap: 14, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <h2 className="section-title" style={{ margin: 0 }}>{g.title}</h2>
                    <span className="dim" style={{ fontSize: 14 }}>{g.blurb}</span>
                  </div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 14 }}>
                    {g.items.map((f) => (
                      <Glass key={f.name} interactive radius={20} className="card-pad" style={{ display: 'grid', gap: 8, alignContent: 'start', opacity: f.state === 'planned' ? 0.75 : 1 }}>
                        <div className="spread" style={{ gap: 10, alignItems: 'flex-start' }}>
                          <span className="display" style={{ fontSize: 24, lineHeight: 1 }}>{f.name}</span>
                          <Chip color={STATE_COLOR[f.state]}>{STATE_LABEL[f.state]}</Chip>
                        </div>
                        <div className="dim" style={{ fontSize: 13.5 }}>{f.what}</div>
                        <div className="faint" style={{ fontSize: 12 }}>
                          Like {f.from.join(', ')}{f.where ? ` · Find it in: ${f.where}` : ''}
                        </div>
                      </Glass>
                    ))}
                  </div>
                </section>
              </Reveal>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </Page>
  );
}
