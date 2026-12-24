import { useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, Download, FileSignature, FileText, ShieldCheck, ShieldAlert, Link2, Undo2, Info } from 'lucide-react';
import { Page } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { Segmented } from '../components/Segmented';
import { CopyField } from '../components/CopyField';
import { VerdictBadge, VERDICT_COLOR } from '../components/VerdictBadge';
import { CheckCard, DeviceCard, MetadataPanel, PixelPanel, ProvenancePanel, StructurePanel } from '../components/Forensics';
import { GraphsPanel } from '../components/InApp';
import { LightingTool, PrnuTool } from '../components/Tools';
import { MagnifierTool, NotesAndSharing, ReverseSearch, SimilarAndKnown, VideoPanel } from '../components/CaseExtras';
import { useVortex } from '../lib/store';
import { CHECKS, EVIDENCE_LABEL, type CheckFamily, type CheckResult } from '../lib/checks';
import { verifyChain, type ChainCheck, type CustodyEntry } from '../lib/custody';
import { formatBytes, fullTime } from '../lib/format';
import { useToast } from '../components/Toast';
import type { CaseRecord } from '../lib/pipeline';
import NotFound from './NotFound';
import { SAMPLE_TRUTH } from '../lib/samples';

type ViewMode = 'original' | 'regions' | 'tracenet' | 'ela' | 'noise' | 'ghost' | 'grid' | 'clone' | 'faces' | 'spectrum' | 'compare';
const MODE_INFO: Record<ViewMode, string> = {
  original: '',
  regions: 'AI region map: red with a white outline is AI-made or edited, faint green is consistent with the camera original, yellow is uncertain. Red is drawn only when the verdict says AI.',
  tracenet: 'Vortex TraceNet heat map: bright areas carry the high-frequency traces AI inpainting leaves. Shown whatever the verdict, for the analyst to judge.',
  ela: 'Error level: bright crimson areas changed more on re-saving than the rest. Edges and text are always bright, so look for one surface that glows unlike similar surfaces.',
  noise: 'Noise residual: the fine grain left after removing the picture. Camera grain is even; pasted, inpainted or AI-filled areas often look smooth or blotchy.',
  ghost: 'JPEG ghost: lit blocks have a different compression history from the rest of the image.',
  grid: 'Double JPEG grid: lit areas carry a block grid shifted against the rest (BAG) or lack the double-save pattern of the rest of the picture (ADQ).',
  faces: 'Faces found in the picture, each outlined and compared with the rest of the frame for sharpness and grain.',
  clone: 'Clone map: matching block pairs, coloured by copy direction.',
  spectrum: 'Frequency spectrum of a native-resolution crop. A regular grid of bright dots means periodic resampling.',
  compare: 'Drag the divider, or focus it and use the arrow keys.',
};
const MODE_LABEL: Record<ViewMode, string> = { original: 'Original', regions: 'AI map', tracenet: 'TraceNet', ela: 'ELA', noise: 'Noise', ghost: 'Ghost', grid: 'Grid', clone: 'Clones', faces: 'Faces', spectrum: 'Spectrum', compare: 'Compare' };

/* ---------------- image viewer with every forensic map ---------------- */
function Viewer({ c }: { c: CaseRecord }) {
  const maps = c.analysis.maps;
  const bmaps = { regions: maps.regions ?? c.backend?.maps.regions, tracenet: maps.tracenet ?? c.backend?.maps.tracenet };
  const overlay = (m: ViewMode) => (m === 'regions' ? bmaps.regions : m === 'tracenet' ? bmaps.tracenet : m === 'faces' ? maps.faces : undefined);
  const modes = (['original', 'regions', 'tracenet', 'ela', 'noise', 'ghost', 'grid', 'clone', 'faces', 'spectrum', 'compare'] as ViewMode[]).filter((m) => m === 'original' || (m === 'regions' || m === 'tracenet' || m === 'faces' ? !!overlay(m) : m === 'compare' ? !!maps.ela : !!maps[m]));
  const [mode, setMode] = useState<ViewMode>(bmaps.regions ? 'regions' : 'original');
  const [split, setSplit] = useState(50);
  const box = useRef<HTMLDivElement>(null);
  const drag = (clientX: number) => {
    const r = box.current!.getBoundingClientRect();
    setSplit(Math.max(0, Math.min(100, ((clientX - r.left) / r.width) * 100)));
  };
  const ov = overlay(mode);
  const src = mode === 'original' || mode === 'compare' || ov ? c.preview : maps[mode as keyof typeof maps];
  const square = mode === 'spectrum';
  return (
    <Glass className="card-pad" style={{ display: 'grid', gap: 14 }}>
      <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
        <span className="label">Evidence view</span>
        <Segmented label="Image view" value={mode} onChange={setMode} options={modes.map((m) => ({ value: m, label: MODE_LABEL[m] }))} />
      </div>
      <div
        ref={box}
        style={{ position: 'relative', borderRadius: 16, overflow: 'hidden', background: '#000', aspectRatio: square ? '1 / 1' : `${c.width} / ${c.height}`, maxHeight: 540, touchAction: 'none', cursor: mode === 'compare' ? 'ew-resize' : 'default', margin: square ? '0 auto' : undefined, width: square ? 'min(100%, 540px)' : undefined }}
        onPointerDown={(e) => { if (mode !== 'compare') return; (e.target as HTMLElement).setPointerCapture(e.pointerId); drag(e.clientX); }}
        onPointerMove={(e) => { if (mode === 'compare' && e.buttons === 1) drag(e.clientX); }}
      >
        <AnimatePresence initial={false}>
          <motion.img key={mode === 'compare' || ov ? 'original' : mode} src={src} alt={mode === 'original' ? c.fileName : `${MODE_LABEL[mode]} map`} initial={{ opacity: 0, scale: 1.015 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.4, ease: [0.22, 1, 0.36, 1] }} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} draggable={false} />
        </AnimatePresence>
        <AnimatePresence>
          {ov && <motion.img key={`ov-${mode}`} src={ov} alt={`${MODE_LABEL[mode]} overlay`} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.45 }} draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain' }} />}
        </AnimatePresence>
        {mode === 'compare' && maps.ela && (
          <>
            <img src={maps.ela} alt="" draggable={false} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', clipPath: `inset(0 0 0 ${split}%)` }} />
            <div style={{ position: 'absolute', top: 0, bottom: 0, left: `${split}%`, width: 2, background: '#fff', boxShadow: '0 0 12px #e0566f', transform: 'translateX(-1px)' }}>
              <div
                className="glass glass--strong"
                role="slider"
                aria-label="Comparison divider"
                aria-valuenow={Math.round(split)}
                aria-valuemin={0}
                aria-valuemax={100}
                tabIndex={0}
                onKeyDown={(e) => { if (e.key === 'ArrowLeft') setSplit((s) => Math.max(0, s - 5)); if (e.key === 'ArrowRight') setSplit((s) => Math.min(100, s + 5)); }}
                style={{ position: 'absolute', top: '50%', left: '50%', width: 40, height: 40, borderRadius: 40, transform: 'translate(-50%,-50%)', display: 'grid', placeItems: 'center', fontFamily: 'var(--font-display)', fontSize: 18 }}
              >
                ‹›
              </div>
            </div>
            <span className="display" style={{ position: 'absolute', left: 12, bottom: 10, fontSize: 18, opacity: 0.8 }}>Original</span>
            <span className="display" style={{ position: 'absolute', right: 12, bottom: 10, fontSize: 18, opacity: 0.8 }}>ELA</span>
          </>
        )}
      </div>
      <div className="dim" style={{ fontSize: 13 }}>
        {mode === 'original' ? `${c.width} × ${c.height} px · ${formatBytes(c.fileSize)} · ${c.mime}` : MODE_INFO[mode]}
      </div>
    </Glass>
  );
}

/* ---------------- custody chain with verify and tamper demo ---------------- */
function CustodyChain({ c }: { c: CaseRecord }) {
  const toast = useToast();
  const [log, setLog] = useState<CustodyEntry[]>(c.custody);
  const [checks, setChecks] = useState<ChainCheck[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [tampered, setTampered] = useState(false);
  const shown = tampered ? log : c.custody;

  const verify = async (entries: CustodyEntry[]) => {
    setBusy(true);
    setChecks(null);
    const res = await verifyChain(entries);
    for (let i = 1; i <= res.length; i++) {
      await new Promise((r) => setTimeout(r, 120));
      setChecks(res.slice(0, i));
    }
    setBusy(false);
    const bad = res.find((x) => !x.ok);
    toast(bad ? `Chain broken at entry #${bad.seq}` : `All ${res.length} links verified`, bad ? 'error' : 'ok');
  };

  const tamper = () => {
    const copy = c.custody.map((e) => ({ ...e }));
    if (copy[1]) copy[1].detail = copy[1].detail.replace(/[0-9a-f]{6}/, 'deadbe');
    setLog(copy);
    setTampered(true);
    verify(copy);
  };

  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <GlassButton size="sm" variant="primary" icon={<ShieldCheck size={18} />} loading={busy} onClick={() => verify(shown)}>Verify chain</GlassButton>
        {!tampered ? (
          <GlassButton size="sm" icon={<ShieldAlert size={18} />} disabled={busy} onClick={tamper} title="Edits a copy of entry #2 in memory to show how the chain breaks. The real log is not touched.">Simulate tampering</GlassButton>
        ) : (
          <GlassButton size="sm" icon={<Undo2 size={18} />} disabled={busy} onClick={() => { setTampered(false); setChecks(null); }}>Restore real log</GlassButton>
        )}
        {tampered && <span style={{ color: 'var(--unclear)', fontSize: 13 }}>Showing an edited copy. The stored log is unchanged.</span>}
      </div>
      <ol style={{ listStyle: 'none', margin: 0, padding: 0, display: 'grid', gap: 0 }}>
        {shown.map((e, i) => {
          const ck = checks?.find((x) => x.seq === e.seq);
          const color = ck ? (ck.ok ? 'var(--real-glow)' : 'var(--fake)') : 'var(--crimson-400)';
          return (
            <motion.li key={e.seq} initial={{ opacity: 0, x: -10 }} animate={{ opacity: 1, x: 0 }} transition={{ delay: i * 0.05 }} style={{ display: 'grid', gridTemplateColumns: '34px 1fr', gap: 14 }}>
              <div style={{ display: 'grid', justifyItems: 'center' }}>
                <motion.span animate={{ scale: ck ? [1, 1.35, 1] : 1, background: color }} transition={{ duration: 0.35 }} style={{ width: 14, height: 14, borderRadius: 14, marginTop: 18, boxShadow: `0 0 12px ${color}` }} />
                {i < shown.length - 1 && <span style={{ width: 2, flex: 1, minHeight: 30, background: `linear-gradient(${color}, rgba(255,255,255,0.08))` }} />}
              </div>
              <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', marginBottom: 10, background: ck && !ck.ok ? 'rgba(255,77,103,0.08)' : undefined }}>
                <div className="spread" style={{ flexWrap: 'wrap' }}>
                  <span className="display" style={{ fontSize: 22 }}>#{e.seq} {e.action}</span>
                  <span className="dim" style={{ fontSize: 12.5 }}>{fullTime(e.time)} · {e.actor}</span>
                </div>
                <div style={{ fontSize: 13, margin: '4px 0 6px', wordBreak: 'break-word' }}>{e.detail}</div>
                <div className="mono faint" style={{ display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 11.5 }}>
                  <span><Link2 size={11} /> prev {e.prevHash.slice(0, 14)}…</span>
                  <span>hash {e.hash.slice(0, 14)}…</span>
                </div>
                {ck && !ck.ok && <div style={{ color: 'var(--fake)', fontSize: 12.5, marginTop: 6 }}>{ck.reason}</div>}
              </div>
            </motion.li>
          );
        })}
      </ol>
    </div>
  );
}

type Tab = 'findings' | 'video' | 'graphs' | 'provenance' | 'device' | 'structure' | 'pixels' | 'magnifier' | 'prnu' | 'lighting' | 'search' | 'similar' | 'notes' | 'custody';
const FAMILY_TITLE: Record<CheckFamily, string> = {
  provenance: 'Provenance and AI labels',
  file: 'File and metadata',
  pixel: 'Pixel-level checks',
  ai: 'AI detection',
  threat: 'Hidden threats',
};

export default function CaseDetail() {
  const { id = '' } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const { getCase, ready, generateReport, logAction } = useVortex();
  const c = getCase(id);
  const [tab, setTab] = useState<Tab>('findings');
  const [signing, setSigning] = useState(false);

  const families = useMemo(() => {
    if (!c) return [] as [CheckFamily, CheckResult[]][];
    const order: CheckFamily[] = ['provenance', 'file', 'pixel', 'ai', 'threat'];
    return order
      .map((fam) => [fam, CHECKS.filter((d) => d.family === fam).map((d) => c.results.find((r) => r.id === d.id)).filter(Boolean) as CheckResult[]] as [CheckFamily, CheckResult[]])
      .filter(([, rs]) => rs.length);
  }, [c]);

  if (!ready && !c) {
    return <Page><div style={{ display: 'grid', gap: 16, marginTop: 30 }}><div className="skeleton" style={{ height: 90, width: '40%' }} /><div className="skeleton" style={{ height: 420 }} /></div></Page>;
  }
  if (!c) return <NotFound what={`Case ${id}`} />;
  const a = c.analysis;
  const count = (s: CheckResult['status']) => c.results.filter((r) => r.status === s).length;

  const exportBundle = async () => {
    const { thumb, preview, analysis, ...rest } = c;
    void thumb; void preview;
    const { maps, ...analysisData } = analysis;
    void maps;
    const blob = new Blob([JSON.stringify({ ...rest, analysis: analysisData }, null, 2)], { type: 'application/json' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `vortex-case-${c.id}.json`;
    link.click();
    URL.revokeObjectURL(link.href);
    await logAction(c.id, 'Evidence bundle exported', `vortex-case-${c.id}.json`);
    toast('Case bundle downloaded and logged');
  };

  return (
    <Page>
      <GlassButton variant="text" size="sm" icon={<ArrowLeft size={18} />} onClick={() => (window.history.length > 2 ? nav(-1) : nav('/cases'))}>Back</GlassButton>
      <div className="spread" style={{ flexWrap: 'wrap', margin: '6px 0 22px', alignItems: 'flex-end' }}>
        <div>
          <div className="eyebrow">Case {c.id}</div>
          <h1 className="display" style={{ fontSize: 'clamp(48px, 6vw, 90px)', margin: '6px 0 10px', wordBreak: 'break-all' }}>{c.fileName}</h1>
          <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
            <VerdictBadge verdict={c.verdict} large />
            <span className="dim" style={{ fontSize: 14 }}>{EVIDENCE_LABEL[c.evidence]}</span>
          </div>
          {SAMPLE_TRUTH[c.sha256] && (
            <div className="row faint" style={{ gap: 8, marginTop: 12, maxWidth: 720, fontSize: 13.5, alignItems: 'flex-start' }}>
              <Info size={16} style={{ flex: 'none', marginTop: 2 }} aria-hidden />
              <span><b>Answer key.</b> {SAMPLE_TRUTH[c.sha256]}</span>
            </div>
          )}
        </div>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <GlassButton icon={<Download size={18} />} onClick={exportBundle}>Export JSON</GlassButton>
          {c.report ? (
            <GlassButton variant="primary" icon={<FileText size={18} />} to={`/reports/${c.id}`}>View report</GlassButton>
          ) : (
            <GlassButton
              variant="primary"
              icon={<FileSignature size={18} />}
              loading={signing}
              onClick={async () => {
                setSigning(true);
                try { await generateReport(c.id); toast('Report signed and added to the custody log'); nav(`/reports/${c.id}`); }
                catch { toast('Could not sign the report', 'error'); }
                finally { setSigning(false); }
              }}
            >
              Sign report
            </GlassButton>
          )}
        </div>
      </div>

      <div className="grid two" style={{ gridTemplateColumns: 'minmax(0,1.5fr) minmax(300px,1fr)', marginBottom: 20 }}>
        <Viewer c={c} />
        <div style={{ display: 'grid', gap: 20, alignContent: 'start' }}>
          <Glass className="card-pad" style={{ display: 'grid', gap: 14, alignContent: 'start', borderColor: VERDICT_COLOR[c.verdict] }}>
            <span className="label">Why this verdict</span>
            <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 6, fontSize: 14 }}>
              {c.reasons.map((r, i) => <li key={i}>{r}</li>)}
            </ul>
            <div className="row" style={{ gap: 16, flexWrap: 'wrap', fontSize: 13 }} >
              <span><b>{count('flag')}</b> <span className="faint">flagged</span></span>
              <span><b>{count('pass')}</b> <span className="faint">passed</span></span>
              <span><b>{count('inconclusive')}</b> <span className="faint">inconclusive</span></span>
              <span><b>{count('not-run')}</b> <span className="faint">not run</span></span>
            </div>
            <div className="row faint" style={{ gap: 8, fontSize: 12.5, alignItems: 'flex-start' }}>
              <Info size={14} style={{ flexShrink: 0, marginTop: 2 }} />
              <span>Every check ran in this browser. Each check shows the error rates measured on labelled test pictures (open a finding to see them). A check that did not run never counts.{c.backend ? ' A Vortex backend also cross-checked this file.' : ''}</span>
            </div>
          </Glass>
          <Glass className="card-pad" style={{ display: 'grid', gap: 12 }}>
            <CopyField label="SHA-256" value={c.sha256} />
            <CopyField label="MD5" value={c.md5} />
            <div className="dim" style={{ fontSize: 12.5 }}>Opened {fullTime(c.createdAt)} by {c.analyst}</div>
            {c.report && <Link to={`/reports/${c.id}`} style={{ color: 'var(--crimson-300)', fontSize: 13 }}>Signed report {c.report.id} →</Link>}
          </Glass>
        </div>
      </div>

      <div style={{ marginBottom: 20 }}><DeviceCard a={a} /></div>

      <Glass className="card-pad">
        <div style={{ marginBottom: 18, overflowX: 'auto' }}>
          <Segmented label="Case section" value={tab} onChange={setTab} options={[
            { value: 'findings', label: 'Findings', count: c.results.length },
            ...(c.video ? [{ value: 'video' as Tab, label: 'Video', count: c.video.keyframes.length }] : [{ value: 'graphs' as Tab, label: 'Graphs' }]),
            { value: 'provenance', label: 'Provenance & AI', count: a.markers.length },
            { value: 'device', label: 'Metadata', count: a.fieldCount },
            { value: 'structure', label: 'File structure', count: a.structure.segments.length },
            ...(c.video ? [] : [{ value: 'pixels' as Tab, label: 'Media processing' }]),
            { value: 'magnifier', label: 'Magnifier' },
            ...(c.video ? [] : [{ value: 'prnu' as Tab, label: 'Sensor fingerprint' }, { value: 'lighting' as Tab, label: 'Lighting' }]),
            { value: 'search', label: 'Reverse search' },
            { value: 'similar', label: 'Similar & known', count: (c.hashHits?.length ?? 0) || undefined },
            { value: 'notes', label: 'Notes & sharing', count: c.custody.filter((e) => e.action === 'Analyst note').length || undefined },
            { value: 'custody', label: 'Custody log', count: c.custody.length },
          ]} />
        </div>
        <AnimatePresence mode="wait">
          <motion.div key={tab} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.25 }}>
            {tab === 'findings' && (
              <div style={{ display: 'grid', gap: 22 }}>
                {families.map(([fam, rs]) => (
                  <div key={fam} style={{ display: 'grid', gap: 10 }}>
                    <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>{FAMILY_TITLE[fam]}</h3>
                    {rs.map((r) => <CheckCard key={r.id} r={r} />)}
                  </div>
                ))}
              </div>
            )}
            {tab === 'video' && c.video && <VideoPanel c={c} />}
            {tab === 'graphs' && <GraphsPanel a={a} results={c.results} />}
            {tab === 'magnifier' && <MagnifierTool c={c} />}
            {tab === 'search' && <ReverseSearch c={c} />}
            {tab === 'similar' && <SimilarAndKnown c={c} />}
            {tab === 'notes' && <NotesAndSharing c={c} />}
            {tab === 'provenance' && <ProvenancePanel a={a} run={c.backend} note={c.backendNote} preview={c.preview} />}
            {tab === 'device' && <MetadataPanel a={a} />}
            {tab === 'structure' && <StructurePanel a={a} run={c.backend} note={c.backendNote} />}
            {tab === 'pixels' && <PixelPanel a={a} results={c.results} />}
            {tab === 'prnu' && <PrnuTool c={c} />}
            {tab === 'lighting' && <LightingTool c={c} />}
            {tab === 'custody' && <CustodyChain c={c} />}
          </motion.div>
        </AnimatePresence>
      </Glass>
      <style>{`@media (max-width: 960px) { .two { grid-template-columns: 1fr !important; } }`}</style>
    </Page>
  );
}
