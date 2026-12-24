import { useCallback, useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { Lock, LockOpen, FlaskConical, X, ArrowRight, FileSignature, RotateCcw, TriangleAlert, LoaderCircle, Check, Cpu, Microscope } from 'lucide-react';
import { Page } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { DropZone } from '../components/DropZone';
import { StatusBadge, VERDICT_COLOR } from '../components/VerdictBadge';
import { CHECKS, EVIDENCE_LABEL, VERDICT_LABEL, type CheckResult } from '../lib/checks';
import { finalize, intake, IntakeError, runChecks, type CaseRecord, type IntakeResult } from '../lib/pipeline';
import { SAMPLE_FILE, sampleFile } from '../lib/samples';
import { formatBytes, pct } from '../lib/format';
import { useVortex } from '../lib/store';
import { useToast } from '../components/Toast';
import type { CustodyEntry } from '../lib/custody';
import { BackendStatus } from '../components/BackendStatus';
import { RegionOverlay } from '../components/Forensics';

type Stage = 'drop' | 'lock' | 'check' | 'verdict' | 'error';
const STAGES: { key: Stage; label: string }[] = [
  { key: 'drop', label: 'Drop' },
  { key: 'lock', label: 'Lock' },
  { key: 'check', label: 'Check' },
  { key: 'verdict', label: 'Verdict' },
];

function Stepper({ stage }: { stage: Stage }) {
  const idx = STAGES.findIndex((s) => s.key === stage);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: `repeat(${STAGES.length}, 1fr)`, gap: 10, margin: '0 0 26px' }} aria-label="Progress">
      {STAGES.map((s, i) => {
        const done = idx > i;
        const active = idx === i;
        return (
          <div key={s.key} style={{ display: 'grid', gap: 8 }} aria-current={active ? 'step' : undefined}>
            <div style={{ height: 4, borderRadius: 4, background: 'rgba(255,255,255,0.08)', overflow: 'hidden' }}>
              <motion.div initial={false} animate={{ width: done || active ? '100%' : '0%' }} transition={{ duration: 0.6, ease: [0.22, 1, 0.36, 1] }} style={{ height: '100%', background: active ? 'linear-gradient(90deg,#952134,#e0566f)' : '#952134', boxShadow: '0 0 12px #952134' }} />
            </div>
            <span className="display" style={{ fontSize: 22, color: done || active ? '#fff' : 'var(--text-faint)' }}>
              {String(i + 1).padStart(2, '0')} {s.label}
            </span>
          </div>
        );
      })}
    </div>
  );
}

function TypedHash({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="label">{label}</div>
      <div className="mono" style={{ wordBreak: 'break-all', marginTop: 4 }}>
        {value.split('').map((ch, i) => (
          <motion.span key={i} initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: i * 0.008 }}>{ch}</motion.span>
        ))}
      </div>
    </div>
  );
}

function CustodyTicker({ entries }: { entries: CustodyEntry[] }) {
  return (
    <div style={{ display: 'grid', gap: 6 }}>
      <AnimatePresence initial={false}>
        {entries.map((e) => (
          <motion.div key={e.seq} initial={{ opacity: 0, x: -12, height: 0 }} animate={{ opacity: 1, x: 0, height: 'auto' }} style={{ display: 'flex', gap: 10, fontSize: 13 }}>
            <span className="mono faint">#{e.seq}</span>
            <span>{e.action}</span>
            <span className="mono faint" style={{ marginLeft: 'auto' }}>{e.hash.slice(0, 10)}…</span>
          </motion.div>
        ))}
      </AnimatePresence>
    </div>
  );
}

export default function NewCase() {
  const loc = useLocation() as { state?: { file?: File; sample?: boolean } };
  const nav = useNavigate();
  const toast = useToast();
  const { nextId, addCase, generateReport } = useVortex();

  const [stage, setStage] = useState<Stage>('drop');
  const [file, setFile] = useState<File | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [hashP, setHashP] = useState(0);
  const [intakeRes, setIntakeRes] = useState<IntakeResult | null>(null);
  const [running, setRunning] = useState<Record<string, 'running' | CheckResult>>({});
  const [aiProgress, setAiProgress] = useState<{ p: number; note?: string } | null>(null);
  const [result, setResult] = useState<CaseRecord | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [signing, setSigning] = useState(false);
  const abort = useRef<AbortController | null>(null);
  const started = useRef(false);

  const reset = useCallback(() => {
    abort.current?.abort();
    setStage('drop'); setFile(null); setHashP(0); setIntakeRes(null); setRunning({}); setResult(null); setError(null);
    setPreviewUrl((u) => { if (u) URL.revokeObjectURL(u); return null; });
  }, []);

  const begin = useCallback(async (f: File) => {
    abort.current?.abort();
    const ctrl = new AbortController();
    abort.current = ctrl;
    setFile(f);
    setPreviewUrl((u) => { if (u) URL.revokeObjectURL(u); return URL.createObjectURL(f); });
    setStage('lock');
    setHashP(0);
    setRunning({});
    setResult(null);
    try {
      const id = nextId();
      const ir = await intake(f, id, setHashP);
      if (ctrl.signal.aborted) return;
      setIntakeRes(ir);
      await new Promise((r) => setTimeout(r, 1100)); // let the lock animation land
      if (ctrl.signal.aborted) return;
      setStage('check');
      const run = await runChecks(f, ir, (e) => {
        setRunning((s) => ({ ...s, [e.id]: e.state === 'running' ? 'running' : e.result }));
        if (e.id === 'ai-detector') setAiProgress(e.state === 'running' && e.progress !== undefined ? { p: e.progress, note: e.note } : null);
      }, { signal: ctrl.signal });
      const c = await finalize(ir.partial, run);
      if (ctrl.signal.aborted) return;
      addCase(c);
      setResult(c);
      setStage('verdict');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      setError(e instanceof IntakeError ? e.message : 'Something went wrong while analysing this file. Try again or pick another image.');
      setStage('error');
      console.error(e);
    }
  }, [nextId, addCase]);

  const sample = useCallback(async () => {
    try {
      begin(await sampleFile(SAMPLE_FILE));
    } catch (e) {
      console.error(e);
      setError('The sample photo could not be loaded. Check your connection and try again.');
      setStage('error');
    }
  }, [begin]);

  // Arrive with a file (from Home) or a sample request
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (loc.state?.file) begin(loc.state.file);
    else if (loc.state?.sample) sample();
    nav('.', { replace: true, state: null });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => () => abort.current?.abort(), []);

  const doneCount = Object.values(running).filter((v) => v !== 'running').length;
  const VIDEO_IDS = ['provenance', 'video-meta', 'video-structure', 'keyframes'];
  const isVid = !!intakeRes?.partial.video;
  const shownChecks = CHECKS.filter((c) => (isVid ? VIDEO_IDS.includes(c.id) : !c.id.startsWith('video-') && c.id !== 'keyframes'));
  const locked = hashP >= 1 && !!intakeRes;

  return (
    <Page>
      <div className="spread" style={{ flexWrap: 'wrap', margin: '20px 0 22px' }}>
        <div>
          <div className="eyebrow">New case</div>
          <h1 className="display" style={{ fontSize: 'clamp(56px, 7vw, 100px)', margin: '6px 0 0' }}>
            {stage === 'drop' ? 'Add the evidence' : stage === 'lock' ? 'Locking the evidence' : stage === 'check' ? 'Running every check' : stage === 'verdict' ? 'The verdict' : 'This file was refused'}
          </h1>
        </div>
        {(stage === 'lock' || stage === 'check') && (
          <GlassButton variant="danger" icon={<X size={18} />} onClick={() => { reset(); toast('Analysis cancelled. Nothing was saved.', 'info'); }}>Cancel</GlassButton>
        )}
      </div>

      {stage !== 'error' && <Stepper stage={stage} />}

      <AnimatePresence mode="wait">
        {stage === 'drop' && (
          <motion.div key="drop" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} style={{ display: 'grid', gap: 16 }}>
            <DropZone onFile={begin} height={340} />
            <BackendStatus />
            <div className="row" style={{ justifyContent: 'center' }}>
              <span className="dim">No image to hand?</span>
              <GlassButton size="sm" icon={<FlaskConical size={18} />} onClick={sample}>Try a sample</GlassButton>
            </div>
          </motion.div>
        )}

        {stage === 'lock' && file && (
          <motion.div key="lock" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="grid two" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1.1fr)' }}>
            <Glass className="card-pad" style={{ display: 'grid', gap: 12 }}>
              {previewUrl && (/^video\//.test(file.type) || /\.(mp4|m4v|mov|webm|mkv)$/i.test(file.name) ? <video src={previewUrl} muted playsInline style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 16, background: '#000' }} /> : <img src={previewUrl} alt={file.name} style={{ width: '100%', maxHeight: 360, objectFit: 'contain', borderRadius: 16, background: '#000' }} />)}
              <div className="spread"><span>{file.name}</span><span className="dim">{formatBytes(file.size)}</span></div>
            </Glass>
            <Glass className="card-pad" style={{ display: 'grid', gap: 18, alignContent: 'start' }}>
              <div className="row">
                <motion.div
                  className="glass glass--crimson"
                  animate={locked ? { scale: [1, 1.18, 1], rotate: [0, -8, 0] } : {}}
                  transition={{ duration: 0.6 }}
                  style={{ width: 64, height: 64, borderRadius: 64, display: 'grid', placeItems: 'center', flex: 'none' }}
                >
                  <AnimatePresence mode="wait" initial={false}>
                    <motion.span key={locked ? 'l' : 'u'} initial={{ y: 8, opacity: 0 }} animate={{ y: 0, opacity: 1 }} exit={{ y: -8, opacity: 0 }}>
                      {locked ? <Lock size={28} /> : <LockOpen size={28} />}
                    </motion.span>
                  </AnimatePresence>
                </motion.div>
                <div style={{ flex: 1 }}>
                  <div className="display" style={{ fontSize: 30 }}>{locked ? 'Original locked read-only' : `Hashing ${pct(hashP)}`}</div>
                  <div style={{ height: 6, borderRadius: 6, background: 'rgba(255,255,255,0.08)', marginTop: 8, overflow: 'hidden' }}>
                    <motion.div animate={{ width: `${hashP * 100}%` }} transition={{ ease: 'easeOut', duration: 0.3 }} style={{ height: '100%', background: 'linear-gradient(90deg,#5f1521,#e0566f)', boxShadow: '0 0 12px #952134' }} />
                  </div>
                </div>
              </div>
              {intakeRes ? (
                <>
                  <TypedHash label="SHA-256" value={intakeRes.partial.sha256} />
                  <TypedHash label="MD5" value={intakeRes.partial.md5} />
                  <div>
                    <div className="label" style={{ marginBottom: 6 }}>Custody log</div>
                    <CustodyTicker entries={intakeRes.partial.custody} />
                  </div>
                </>
              ) : (
                <div style={{ display: 'grid', gap: 10 }}>
                  <div className="skeleton" style={{ height: 38 }} />
                  <div className="skeleton" style={{ height: 22, width: '70%' }} />
                </div>
              )}
            </Glass>
          </motion.div>
        )}

        {stage === 'check' && (
          <motion.div key="check" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }}>
            <Glass className="card-pad">
              <div className="spread" style={{ marginBottom: 12 }}>
                <span className="display" style={{ fontSize: 28 }}>{doneCount} of {shownChecks.length} done</span>
                <span className="mono faint">{intakeRes?.partial.sha256.slice(0, 16)}…</span>
              </div>
              <div style={{ height: 6, borderRadius: 6, background: 'rgba(255,255,255,0.08)', marginBottom: 16, overflow: 'hidden' }}>
                <motion.div animate={{ width: `${(doneCount / shownChecks.length) * 100}%` }} transition={{ duration: 0.4 }} style={{ height: '100%', background: 'linear-gradient(90deg,#5f1521,#e0566f)', boxShadow: '0 0 12px #952134' }} />
              </div>
              {running['ai-detector'] === 'running' && (
                <div className="row dim" style={{ gap: 8, fontSize: 13, marginBottom: 12 }}>
                  <LoaderCircle size={15} style={{ animation: 'spin .9s linear infinite' }} />
                  The AI detector is reading every pixel at full resolution in this browser{aiProgress?.note ? ` (${aiProgress.note})` : ''}. Large phone photos take a while; nothing is uploaded.
                </div>
              )}
              <div className="grid two" style={{ gridTemplateColumns: '1fr 1fr', gap: 8 }}>
                {shownChecks.map((c) => {
                  const st = running[c.id];
                  return (
                    <motion.div
                      key={c.id}
                      layout
                      animate={{ opacity: st ? 1 : 0.45 }}
                      style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '11px 14px', borderRadius: 14, background: st === 'running' ? 'rgba(149,33,52,0.18)' : 'rgba(255,255,255,0.03)', boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.06)' }}
                    >
                      <span style={{ width: 24, display: 'grid', placeItems: 'center', color: 'var(--crimson-300)' }}>
                        {st === 'running' ? <LoaderCircle size={18} className="spin" style={{ animation: 'spin .9s linear infinite' }} /> : st ? <Check size={18} color="var(--real-glow)" /> : c.runsIn !== 'browser' ? <Cpu size={18} /> : <Microscope size={18} />}
                      </span>
                      <span style={{ flex: 1 }}>{c.name}</span>
                      {st && st !== 'running' && <StatusBadge status={st.status} strength={st.strength} />}
                    </motion.div>
                  );
                })}
              </div>
            </Glass>
          </motion.div>
        )}

        {stage === 'verdict' && result && (
          <motion.div key="verdict" initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} transition={{ type: 'spring', stiffness: 200, damping: 22 }}>
            <Glass variant="strong" className="card-pad two" style={{ display: 'grid', gridTemplateColumns: 'minmax(0,0.9fr) minmax(0,1.1fr)', gap: 30, alignItems: 'center' }}>
              <div style={{ display: 'grid', gap: 8 }}>
                <div style={{ borderRadius: 18, overflow: 'hidden', boxShadow: `0 0 0 1px rgba(255,255,255,0.12), 0 0 60px -12px ${VERDICT_COLOR[result.verdict]}` }}>
                  {result.backend?.maps.regions
                    ? <RegionOverlay preview={result.preview} overlay={result.backend.maps.regions} alt="AI region map" />
                    : <img src={result.preview} alt={result.fileName} style={{ width: '100%', display: 'block' }} />}
                </div>
                {result.backend?.maps.regions && <span className="faint" style={{ fontSize: 12.5 }}>Red: AI-made or edited · green: camera · yellow: uncertain</span>}
              </div>
              <div style={{ display: 'grid', gap: 14 }}>
                <span className="label">Case {result.id}</span>
                <motion.div initial={{ opacity: 0, y: 20, filter: 'blur(10px)' }} animate={{ opacity: 1, y: 0, filter: 'blur(0)' }} transition={{ delay: 0.2, duration: 0.7 }} className="display" style={{ fontSize: 'clamp(64px, 8vw, 120px)', color: VERDICT_COLOR[result.verdict], textShadow: `0 0 40px ${VERDICT_COLOR[result.verdict]}66` }}>
                  {VERDICT_LABEL[result.verdict]}
                </motion.div>
                <div className="dim">
                  {EVIDENCE_LABEL[result.evidence]}. {result.results.filter((r) => r.status === 'flag').length} flagged, {result.results.filter((r) => r.status === 'pass').length} passed, {result.results.filter((r) => r.status === 'inconclusive').length} inconclusive, {result.results.filter((r) => r.status === 'not-run').length} not run.
                </div>
                <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 14 }}>{result.reasons.slice(0, 4).map((r, i) => <li key={i}>{r}</li>)}</ul>
                {result.analysis.device.device && <div className="dim" style={{ fontSize: 13.5 }}>Device in metadata: {result.analysis.device.device}</div>}
                {!result.backend && result.backendNote && <div className="faint" style={{ fontSize: 12.5 }}>{result.backendNote}.</div>}
                <div className="row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
                  <GlassButton variant="primary" iconRight={<ArrowRight size={18} />} to={`/cases/${result.id}`}>Open case</GlassButton>
                  <GlassButton
                    icon={<FileSignature size={18} />}
                    loading={signing}
                    onClick={async () => {
                      setSigning(true);
                      try { await generateReport(result.id); toast('Report signed'); nav(`/reports/${result.id}`); } catch { toast('Could not sign the report', 'error'); } finally { setSigning(false); }
                    }}
                  >
                    Sign report
                  </GlassButton>
                  <GlassButton variant="text" icon={<RotateCcw size={18} />} onClick={reset}>Check another</GlassButton>
                </div>
              </div>
            </Glass>
          </motion.div>
        )}

        {stage === 'error' && (
          <motion.div key="error" initial={{ opacity: 0, y: 16 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0 }}>
            <Glass variant="crimson" className="card-pad" style={{ display: 'grid', justifyItems: 'center', gap: 14, textAlign: 'center', padding: 50 }}>
              <TriangleAlert size={44} color="var(--fake)" />
              <div style={{ maxWidth: 520 }}>{error}</div>
              <span className="dim" style={{ fontSize: 13 }}>No case was opened and nothing was saved.</span>
              <GlassButton variant="primary" icon={<RotateCcw size={18} />} onClick={reset}>Choose another file</GlassButton>
            </Glass>
          </motion.div>
        )}
      </AnimatePresence>
      <style>{`@media (max-width: 860px) { .two { grid-template-columns: 1fr !important; } }`}</style>
    </Page>
  );
}
