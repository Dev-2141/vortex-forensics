/**
 * Case tools beyond the checks: the video panel, the magnifier with level sweep, reverse image search,
 * similar pictures in other cases, known-file lists, notes and case files for other analysts.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { Copy, Download, ExternalLink, FileUp, ScanSearch, StickyNote, Upload, Play, Pause } from 'lucide-react';
import { GlassButton } from './GlassButton';
import { useToast } from './Toast';
import { useVortex } from '../lib/store';
import type { CaseRecord } from '../lib/pipeline';
import { analystName } from '../lib/pipeline';
import { hamming, PHASH_RELATED, PHASH_SIMILAR } from '../lib/phash';
import { lookupHashes } from '../lib/hashsets';
import { appendEntry } from '../lib/custody';
import { sha256Hex } from '../lib/hash';
import { formatBytes, fullTime } from '../lib/format';
import { VerdictBadge } from './VerdictBadge';
import { keyframeFile, type VideoKeyframe } from '../lib/video';

const H3 = ({ children }: { children: React.ReactNode }) => <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)', margin: 0 }}>{children}</h3>;
const Note = ({ children }: { children: React.ReactNode }) => <div className="dim" style={{ fontSize: 13.5 }}>{children}</div>;

function download(name: string, blob: Blob) {
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------------- video ---------------- */

export function VideoPanel({ c }: { c: CaseRecord }) {
  const v = c.video!;
  const nav = useNavigate();
  const { logAction } = useVortex();
  const toast = useToast();
  const open = async (k: VideoKeyframe) => {
    const f = await keyframeFile(k, c.fileName);
    await logAction(c.id, 'Keyframe opened as a picture case', `${f.name} · frame at ${k.time.toFixed(2)} s`);
    nav('/new', { state: { file: f } });
  };
  const facts: [string, string][] = [
    ['Container', `${v.container.toUpperCase()}${v.brands.length ? ` · brands ${v.brands.join(', ')}` : ''}`],
    ['Duration', v.duration ? `${v.duration.toFixed(2)} s` : 'not given'],
    ['Created', v.created ?? 'not given'], ['Modified', v.modified ?? 'not given'],
    ['Device', [v.make, v.model].filter(Boolean).join(' ') || 'not given'],
    ['Software', v.software ?? 'not given'],
    ['Location', v.location ? `${v.location.lat.toFixed(5)}, ${v.location.lon.toFixed(5)}${v.location.alt !== undefined ? ` · ${v.location.alt} m` : ''}` : 'not given'],
    ['Content credentials', v.hasC2pa ? 'C2PA manifest present (see Provenance)' : 'none'],
  ];
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <table className="vx-table"><tbody>{facts.map(([k, x]) => <tr key={k} style={{ cursor: 'default' }}><td className="faint" style={{ width: 170 }}>{k}</td><td>{x}</td></tr>)}</tbody></table>
      {v.tracks.length > 0 && (
        <table className="vx-table">
          <thead><tr><th>Track</th><th>Codec</th><th>Size</th><th>Frames</th><th>Sync (I) frames</th><th>Rate</th><th>Language</th></tr></thead>
          <tbody>{v.tracks.map((t, i) => (
            <tr key={i} style={{ cursor: 'default' }}>
              <td>{t.kind}{t.handler ? <span className="faint"> · {t.handler}</span> : null}</td><td className="mono">{t.codec || '—'}</td><td>{t.width ? `${t.width}×${t.height}` : '—'}</td>
              <td>{t.frames?.toLocaleString() ?? '—'}</td><td>{t.keyframes?.toLocaleString() ?? (t.kind === 'video' ? 'every frame' : '—')}</td><td>{t.fps ? `${t.fps} fps` : '—'}</td><td>{t.language ?? '—'}</td>
            </tr>
          ))}</tbody>
        </table>
      )}
      <H3>Keyframes</H3>
      {v.frameError ? <Note>No keyframes: {v.frameError}. The metadata above was still read from the file.</Note> : (
        <Note>{v.keyframes.length} frames from {v.sampled} sampled points: the first frame and the biggest scene changes. Open one as a picture case to run every picture check on it (those checks are measured on photos, not on video frames), or search for it elsewhere.</Note>
      )}
      <div style={{ display: 'grid', gap: 14, gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))' }}>
        {v.keyframes.map((k, i) => (
          <div key={i} className="glass glass--flat" style={{ borderRadius: 16, padding: 10, display: 'grid', gap: 8 }}>
            <img src={k.png} alt={`Keyframe at ${k.time.toFixed(2)} seconds`} style={{ width: '100%', borderRadius: 10, aspectRatio: `${k.width} / ${k.height}`, objectFit: 'cover', background: '#000' }} />
            <div className="spread" style={{ fontSize: 13 }}><b>{k.time.toFixed(2)} s</b><span className="faint">{k.why.split(' (')[0]}</span></div>
            <div className="row" style={{ flexWrap: 'wrap', gap: 6 }}>
              <GlassButton size="sm" variant="primary" icon={<ScanSearch size={15} />} onClick={() => open(k)}>Check frame</GlassButton>
              <GlassButton size="sm" icon={<Download size={15} />} onClick={async () => { const f = await keyframeFile(k, c.fileName); download(f.name, f); toast('Frame downloaded'); }}>Save</GlassButton>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ---------------- magnifier and level sweep ---------------- */

export function MagnifierTool({ c }: { c: CaseRecord }) {
  const toast = useToast();
  const [src, setSrc] = useState(c.video?.keyframes[0]?.png ?? c.preview);
  const [full, setFull] = useState(false);
  const [zoom, setZoom] = useState(4);
  const [sweep, setSweep] = useState(false);
  const [level, setLevel] = useState(128);
  const [width, setWidth] = useState(24);
  const [auto, setAuto] = useState(false);
  const [lens, setLens] = useState<{ x: number; y: number } | null>(null);
  const base = useRef<HTMLCanvasElement>(null);
  const loupe = useRef<HTMLCanvasElement>(null);
  const pix = useRef<{ data: ImageData; img: HTMLImageElement } | null>(null);

  // load the picture once into an off-screen copy
  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const s = Math.min(1, 1600 / Math.max(img.naturalWidth, img.naturalHeight));
      const w = Math.round(img.naturalWidth * s), h = Math.round(img.naturalHeight * s);
      const cv = base.current!;
      cv.width = w; cv.height = h;
      const x = cv.getContext('2d', { willReadFrequently: true })!;
      x.drawImage(img, 0, 0, w, h);
      pix.current = { data: x.getImageData(0, 0, w, h), img };
      draw();
    };
    img.src = src;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [src]);

  const draw = () => {
    const p = pix.current, cv = base.current;
    if (!p || !cv) return;
    const x = cv.getContext('2d', { willReadFrequently: true })!;
    if (!sweep) { x.putImageData(p.data, 0, 0); return; }
    // level sweep: stretch a narrow band of brightness to the full range, dim the rest
    const out = x.createImageData(p.data.width, p.data.height);
    const d = p.data.data, o = out.data;
    const lo = level - width / 2, hi = level + width / 2;
    for (let i = 0; i < d.length; i += 4) {
      const yv = 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
      const t = yv < lo || yv > hi ? -1 : (yv - lo) / (hi - lo);
      const g = t < 0 ? yv * 0.12 : 255 * t;
      o[i] = g; o[i + 1] = t < 0 ? g : g * 0.82; o[i + 2] = t < 0 ? g : g * 0.86; o[i + 3] = 255;
    }
    x.putImageData(out, 0, 0);
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(draw, [sweep, level, width]);

  useEffect(() => {
    if (!auto) return;
    setSweep(true);
    const t = setInterval(() => setLevel((l) => (l >= 250 ? 5 : l + 3)), 60);
    return () => clearInterval(t);
  }, [auto]);

  useEffect(() => {
    const p = pix.current, l = loupe.current, cv = base.current;
    if (!p || !l || !cv || !lens) return;
    const S = 220;
    l.width = S; l.height = S;
    const x = l.getContext('2d')!;
    x.imageSmoothingEnabled = false;
    // from the picture itself (the original when loaded), or the swept canvas
    const img = p.img;
    const scale = img.naturalWidth / cv.width;
    const r = S / zoom;
    if (sweep) x.drawImage(cv, lens.x - r / 2, lens.y - r / 2, r, r, 0, 0, S, S);
    else x.drawImage(img, (lens.x - r / 2) * scale, (lens.y - r / 2) * scale, r * scale, r * scale, 0, 0, S, S);
  }, [lens, zoom, sweep, level, width]);

  const onMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    setLens({ x: ((e.clientX - r.left) / r.width) * e.currentTarget.width, y: ((e.clientY - r.top) / r.height) * e.currentTarget.height });
  };

  const loadOriginal = async (f?: File) => {
    if (!f) return;
    const h = await sha256Hex(await f.arrayBuffer());
    if (h !== c.sha256) { toast(`${f.name} is not this case's evidence (its SHA-256 differs)`, 'error'); return; }
    if (c.video) { toast('For a video, the magnifier reads the keyframes', 'error'); return; }
    setSrc(URL.createObjectURL(f)); setFull(true);
    toast('Original loaded: the magnifier now reads every pixel');
  };

  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Note>Move over the picture to magnify it, pixel by pixel. Level sweep shows only one narrow band of brightness at a time and stretches it: a pasted or retouched area often stands out as a patch whose tones jump while the band moves. {full ? 'Reading the original file.' : 'The case keeps a 1,200 px copy; load the original for full detail.'}</Note>
      <div className="row" style={{ flexWrap: 'wrap', gap: 14, alignItems: 'center' }}>
        <label className="row" style={{ gap: 8, fontSize: 13.5 }}>Zoom {zoom}×<input type="range" min={2} max={12} value={zoom} onChange={(e) => setZoom(+e.target.value)} aria-label="Magnifier zoom" /></label>
        <label className="row" style={{ gap: 8, fontSize: 13.5 }}><input type="checkbox" checked={sweep} onChange={(e) => { setSweep(e.target.checked); if (!e.target.checked) setAuto(false); }} /> Level sweep</label>
        <label className="row" style={{ gap: 8, fontSize: 13.5, opacity: sweep ? 1 : 0.5 }}>Level {level}<input type="range" min={0} max={255} value={level} disabled={!sweep} onChange={(e) => setLevel(+e.target.value)} aria-label="Sweep level" /></label>
        <label className="row" style={{ gap: 8, fontSize: 13.5, opacity: sweep ? 1 : 0.5 }}>Band {width}<input type="range" min={4} max={96} value={width} disabled={!sweep} onChange={(e) => setWidth(+e.target.value)} aria-label="Sweep band width" /></label>
        <GlassButton size="sm" icon={auto ? <Pause size={15} /> : <Play size={15} />} onClick={() => setAuto((a) => !a)}>{auto ? 'Stop sweep' : 'Auto sweep'}</GlassButton>
        {!c.video && <span><GlassButton size="sm" icon={<FileUp size={15} />} onClick={(e) => ((e.currentTarget as HTMLElement).parentElement!.querySelector('input') as HTMLInputElement).click()}>Load original</GlassButton><input type="file" hidden onChange={(e) => loadOriginal(e.target.files?.[0])} /></span>}
      </div>
      <div style={{ position: 'relative' }}>
        <canvas ref={base} onPointerMove={onMove} onPointerLeave={() => setLens(null)} style={{ width: '100%', borderRadius: 14, cursor: 'crosshair', background: '#000', display: 'block' }} aria-label="Picture under the magnifier" />
        {lens && <canvas ref={loupe} style={{ position: 'absolute', right: 12, top: 12, width: 220, height: 220, borderRadius: 220, border: '2px solid var(--crimson-300)', boxShadow: '0 0 30px rgba(0,0,0,0.6)', pointerEvents: 'none', imageRendering: 'pixelated' }} />}
      </div>
    </div>
  );
}

/* ---------------- reverse image search ---------------- */

const ENGINES = [
  { name: 'Google Lens', url: 'https://lens.google.com/' },
  { name: 'Bing Visual Search', url: 'https://www.bing.com/visualsearch' },
  { name: 'TinEye', url: 'https://tineye.com/' },
  { name: 'Yandex Images', url: 'https://yandex.com/images/' },
];

export function ReverseSearch({ c }: { c: CaseRecord }) {
  const toast = useToast();
  const { logAction } = useVortex();
  const pics = c.video ? c.video.keyframes.map((k, i) => ({ label: `Keyframe ${i + 1} (${k.time.toFixed(2)} s)`, src: k.png })) : [{ label: 'The picture', src: c.preview }];
  const [pick, setPick] = useState(0);
  const copyPng = async () => {
    const img = new Image();
    img.src = pics[pick].src;
    await img.decode();
    const cv = document.createElement('canvas'); cv.width = img.naturalWidth; cv.height = img.naturalHeight;
    cv.getContext('2d')!.drawImage(img, 0, 0);
    const blob = await new Promise<Blob>((r) => cv.toBlob((b) => r(b!), 'image/png'));
    return blob;
  };
  const go = async (e: (typeof ENGINES)[number]) => {
    try {
      const blob = await copyPng();
      await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
      toast(`Copied. Paste it into ${e.name} with Ctrl+V`);
    } catch {
      toast('Your browser would not copy a picture; use Save copy and upload it', 'error');
    }
    window.open(e.url, '_blank', 'noopener,noreferrer');
    await logAction(c.id, 'Reverse image search', `${pics[pick].label} copied for ${e.name} (a copy without metadata, at most 1,200 px)`);
  };
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <H3>Reverse image search</H3>
      <Note>Finds where else a picture appears online: the original before an edit, an older copy, the real context of a recycled photo. Vortex copies a clean version (no metadata, so no location, at most 1,200 px) to your clipboard and opens the search site; paste it there. This sends the picture to that company, so leave it out for evidence that must stay private.</Note>
      {pics.length > 1 && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>{pics.map((p, i) => <GlassButton key={i} size="sm" variant={i === pick ? 'primary' : undefined} onClick={() => setPick(i)}>{p.label}</GlassButton>)}</div>
      )}
      <img src={pics[pick].src} alt={pics[pick].label} style={{ maxWidth: 320, borderRadius: 12 }} />
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        {ENGINES.map((e) => <GlassButton key={e.name} size="sm" icon={<ExternalLink size={15} />} onClick={() => go(e)}>{e.name}</GlassButton>)}
        <GlassButton size="sm" icon={<Download size={15} />} onClick={async () => download(`${c.id}-search-copy.png`, await copyPng())}>Save copy</GlassButton>
      </div>
    </div>
  );
}

/* ---------------- similar pictures and known-file lists ---------------- */

export function SimilarAndKnown({ c }: { c: CaseRecord }) {
  const { cases, updateCase } = useVortex();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const similar = useMemo(() => {
    if (!c.phash?.length) return [];
    return cases.filter((o) => o.id !== c.id && o.phash?.length)
      .map((o) => ({ o, d: Math.min(...o.phash!.map((t) => hamming(c.phash![0], t))), same: o.sha256 === c.sha256 }))
      .filter((x) => x.same || x.d <= PHASH_RELATED)
      .sort((a, b) => a.d - b.d);
  }, [cases, c]);
  const recheck = async () => {
    setBusy(true);
    try {
      const hits = await lookupHashes({ md5: c.md5, sha1: c.sha1, sha256: c.sha256 });
      const custody = await appendEntry(c.custody, { actor: analystName(), action: 'Known-file lists checked', detail: hits.length ? hits.map((h) => `${h.kind === 'alert' ? 'Of interest' : 'Known file'}: ${h.list} (${h.algorithm})`).join(' · ').slice(0, 300) : 'No match in any list' });
      updateCase({ ...c, hashHits: hits, custody });
      toast(hits.length ? `${hits.length} list match${hits.length > 1 ? 'es' : ''}` : 'No match in your lists');
    } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Same picture in other cases</H3>
        <Note>Matched by perceptual hash, so re-saved and WhatsApp copies, lightly edited versions and copies turned sideways are found. Tested on 155 photos: every re-saved and WhatsApp copy and 666 of 668 AI edits were within {PHASH_SIMILAR} bits of their original, and none of 9,009 pairs of different scenes was. Photos of the same flat subject (a colour chart, a document) can match each other.</Note>
        {!c.phash?.length ? <Note>This case was opened before Vortex kept perceptual hashes; open the file again to compare it.</Note> : similar.length === 0 ? <Note>No other case shows this picture.</Note> : (
          <table className="vx-table"><thead><tr><th>Case</th><th>File</th><th>Match</th><th>Verdict</th></tr></thead><tbody>
            {similar.map(({ o, d, same }) => (
              <tr key={o.id}><td><Link to={`/cases/${o.id}`} style={{ color: 'var(--crimson-300)' }}>{o.id}</Link></td><td>{o.fileName}</td><td>{same ? 'the very same file (SHA-256)' : d <= PHASH_SIMILAR ? `same picture (${d} of 63 bits differ)` : `possibly related (${d} bits differ)`}</td><td><VerdictBadge verdict={o.verdict} /></td></tr>
            ))}
          </tbody></table>
        )}
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Known-file lists</H3>
        <Note>Your own lists of hashes, imported on the Cases page (files to ignore, such as a reference set, and files of interest). An exact match means the very same bytes.</Note>
        {(c.hashHits ?? []).length === 0 ? <Note>No match in your lists when this case was opened.</Note> : (
          <table className="vx-table"><thead><tr><th>List</th><th>Kind</th><th>Hash</th><th>Note</th></tr></thead><tbody>
            {c.hashHits!.map((h, i) => <tr key={i} style={{ cursor: 'default' }}><td>{h.list}</td><td style={{ color: h.kind === 'alert' ? 'var(--fake)' : undefined }}>{h.kind === 'alert' ? 'Of interest' : 'Known file'}</td><td className="mono">{h.algorithm} {h.hash.slice(0, 16)}…</td><td className="faint">{h.note || '—'}</td></tr>)}
          </tbody></table>
        )}
        <div><GlassButton size="sm" loading={busy} onClick={recheck}>Check against my lists now</GlassButton> <Link to="/cases?tab=lists" style={{ color: 'var(--crimson-300)', fontSize: 13, marginLeft: 10 }}>Manage lists →</Link></div>
      </div>
    </div>
  );
}

/* ---------------- notes and case files ---------------- */

export function NotesAndSharing({ c }: { c: CaseRecord }) {
  const { updateCase } = useVortex();
  const toast = useToast();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const notes = c.custody.filter((e) => e.action === 'Analyst note');
  const add = async () => {
    const t = text.trim();
    if (!t) return;
    const custody = await appendEntry(c.custody, { actor: analystName(), action: 'Analyst note', detail: t.slice(0, 1000) });
    updateCase({ ...c, custody });
    setText('');
    toast('Note added to the custody log');
  };
  const exportFile = async (original?: File) => {
    setBusy(true);
    try {
      const { makeCaseFile } = await import('../lib/casefile');
      const by = analystName();
      const custody = await appendEntry(c.custody, { actor: by, action: 'Case file exported', detail: `vortex-case-${c.id}.json${original ? ` · original file included (${formatBytes(original.size)})` : ' · without the original file'}` });
      const withLog = { ...c, custody };
      const f = await makeCaseFile(withLog, by, original);
      updateCase(withLog);
      download(`vortex-case-${c.id}.json`, new Blob([JSON.stringify(f)], { type: 'application/json' }));
      toast('Case file downloaded and logged');
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      {c.importedFrom && <Note>Imported from a case file exported by <b>{c.importedFrom.analyst}</b> on {fullTime(c.importedFrom.at)}.</Note>}
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Analyst notes</H3>
        <Note>Each note goes into the hash-chained custody log with your name ({analystName()}), so it cannot be changed later without breaking the chain. Set your name on the Cases page.</Note>
        {notes.map((n) => (
          <div key={n.seq} className="glass glass--flat" style={{ borderRadius: 14, padding: '10px 14px', fontSize: 13.5 }}>
            <div className="faint" style={{ fontSize: 12 }}>{n.actor} · {fullTime(n.time)}</div>
            <div style={{ whiteSpace: 'pre-wrap' }}>{n.detail}</div>
          </div>
        ))}
        <textarea className="vx-input" rows={3} value={text} onChange={(e) => setText(e.target.value)} placeholder="Add a note for the record" aria-label="New analyst note" style={{ resize: 'vertical', paddingLeft: 16 }} />
        <div><GlassButton size="sm" variant="primary" icon={<StickyNote size={15} />} onClick={add} disabled={!text.trim()}>Add note</GlassButton></div>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Send this case to another analyst</H3>
        <Note>A case file carries the whole case: results, maps, notes, the signed report and the custody log. The other analyst imports it on the Cases page, where the custody chain is checked link by link. Add the original file to let them re-check it; its SHA-256 must match this case.</Note>
        <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
          <GlassButton size="sm" icon={<Upload size={15} />} loading={busy} onClick={() => exportFile()}>Case file</GlassButton>
          <span><GlassButton size="sm" icon={<Copy size={15} />} loading={busy} onClick={(e) => ((e.currentTarget as HTMLElement).parentElement!.querySelector('input') as HTMLInputElement).click()}>Case file with the original</GlassButton><input type="file" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) exportFile(f); }} /></span>
        </div>
      </div>
    </div>
  );
}

