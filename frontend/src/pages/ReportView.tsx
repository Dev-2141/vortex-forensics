import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowLeft, BadgeCheck, FileDown, Printer, ShieldAlert, ShieldCheck } from 'lucide-react';
import { Page } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { StatusBadge, VerdictBadge } from '../components/VerdictBadge';
import { signedReportFile, signedTextOf, useVortex } from '../lib/store';
import { checkDef, EVIDENCE_LABEL } from '../lib/checks';
import { measuredLine } from '../lib/backend';
import { signingKeyInfo, verifyText } from '../lib/signing';
import { downloadText } from '../lib/format';
import { formatBytes, fullTime } from '../lib/format';
import { useToast } from '../components/Toast';
import NotFound from './NotFound';
import { MEASURED } from '../lib/measured';

export default function ReportView() {
  const { id = '' } = useParams();
  const { getCase, ready, logAction } = useVortex();
  const toast = useToast();
  const c = getCase(id);
  const [state, setState] = useState<'idle' | 'checking' | 'valid' | 'invalid' | 'changed'>('idle');
  const [own, setOwn] = useState<boolean | null>(null);
  const [showSig, setShowSig] = useState(false);

  if (!ready && !c) return <Page><div className="skeleton" style={{ height: 600, marginTop: 30 }} /></Page>;
  if (!c || !c.report) return <NotFound what={`Report for case ${id}`} />;
  const r = c.report;
  const dev = c.analysis.device;
  const st = c.analysis.structure;
  const file = signedReportFile(c);

  const verify = async () => {
    setState('checking');
    await new Promise((res) => setTimeout(res, 400));
    try {
      const now = signedTextOf(c);
      const ok = await verifyText(r.signedText ?? now, r.signature, r.publicKey);
      const me = await signingKeyInfo();
      setOwn(r.publicKey ? me.publicKey.x === r.publicKey.x && me.publicKey.y === r.publicKey.y : true);
      setState(!ok ? 'invalid' : r.signedText && r.signedText !== now ? 'changed' : 'valid');
    } catch {
      setState('invalid');
    }
  };

  const download = async () => {
    if (!file) return;
    downloadText(`${r.id}.vortex-report.json`, JSON.stringify(file, null, 2), 'application/json');
    await logAction(c.id, 'Signed report file downloaded', `${r.id}.vortex-report.json`);
  };

  const print = async () => {
    await logAction(c.id, 'Report printed or saved as PDF', r.id);
    toast('Choose "Save as PDF" in the print dialog');
    setTimeout(() => window.print(), 300);
  };

  const H = ({ children }: { children: React.ReactNode }) => <h2 className="display" style={{ fontSize: 30, margin: '30px 0 10px', color: 'var(--crimson-300)' }}>{children}</h2>;

  return (
    <Page>
      <div className="spread no-print" style={{ flexWrap: 'wrap', margin: '8px 0 18px' }}>
        <GlassButton variant="text" size="sm" icon={<ArrowLeft size={18} />} to={`/cases/${c.id}`}>Back to case</GlassButton>
        <div className="row">
          <GlassButton icon={<ShieldCheck size={18} />} loading={state === 'checking'} onClick={verify}>Verify signature</GlassButton>
          {file && <GlassButton icon={<FileDown size={18} />} onClick={download}>Signed file</GlassButton>}
          <GlassButton variant="primary" icon={<Printer size={18} />} onClick={print}>Download PDF</GlassButton>
        </div>
      </div>

      <AnimatePresence>
        {(state === 'valid' || state === 'invalid' || state === 'changed') && (
          <motion.div className="no-print" initial={{ opacity: 0, y: -10, height: 0 }} animate={{ opacity: 1, y: 0, height: 'auto' }} exit={{ opacity: 0, height: 0 }} style={{ marginBottom: 16 }}>
            <Glass variant={state === 'valid' ? 'default' : 'crimson'} radius={18} style={{ padding: '14px 18px', display: 'flex', gap: 12, alignItems: 'center' }}>
              {state === 'valid' ? <BadgeCheck color="var(--real-glow)" /> : <ShieldAlert color={state === 'changed' ? 'var(--unclear)' : 'var(--fake)'} />}
              <span>
                {state === 'valid' ? `Signature valid. The report matches the case data it was signed over${r.publicKey ? `, signed with key ${r.keyFingerprint}${own ? ' (this browser\'s key)' : ' (not this browser\'s current key)'}` : ''}.`
                  : state === 'changed' ? 'The signature is valid for the case as it was signed, but the case data in this browser has changed since then.'
                  : r.publicKey ? 'Signature does not match: the signed text or signature was changed.' : 'Signature does not match. The case data changed after signing, or this browser\'s key is not the one that signed it.'}
              </span>
            </Glass>
          </motion.div>
        )}
      </AnimatePresence>

      <Glass variant="strong" className="print-doc" style={{ padding: 'clamp(22px, 4vw, 54px)' }}>
        <div className="spread" style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
          <div>
            <div className="display" style={{ fontSize: 72 }}>Vortex</div>
            <div className="display" style={{ fontSize: 28, color: 'var(--crimson-300)' }}>Image forensic report</div>
          </div>
          <div style={{ textAlign: 'right', fontSize: 13 }} className="dim">
            <div className="display" style={{ fontSize: 30, color: '#fff' }}>{r.id}</div>
            <div>Signed {fullTime(r.createdAt)}</div>
            <div>Case {c.id} · opened {fullTime(c.createdAt)}</div>
          </div>
        </div>

        <H>Summary</H>
        <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(0,1fr)', gap: 18 }}>
          <img src={c.preview} alt="Evidence" style={{ width: '100%', borderRadius: 12 }} />
          {c.backend?.maps.regions ? (
            <figure style={{ margin: 0, position: 'relative' }}>
              <img src={c.preview} alt="" style={{ width: '100%', borderRadius: 12, display: 'block' }} />
              <img src={c.backend.maps.regions} alt="AI region map: red AI-made or edited, green camera, yellow uncertain" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', borderRadius: 12 }} />
            </figure>
          ) : c.analysis.maps.ela ? <img src={c.analysis.maps.ela} alt="Error level map" style={{ width: '100%', borderRadius: 12 }} /> : <div />}
        </div>
        <div className="row" style={{ flexWrap: 'wrap', gap: 24, marginTop: 16 }}>
          <VerdictBadge verdict={c.verdict} large />
          <span>{EVIDENCE_LABEL[c.evidence]}</span>
          <span className="dim">{c.fileName} · {formatBytes(c.fileSize)} · {c.width}×{c.height}</span>
        </div>

        <ul style={{ margin: '14px 0 0', paddingLeft: 18, display: 'grid', gap: 4, fontSize: 14 }}>{c.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>

        <H>Device and file</H>
        <div style={{ display: 'grid', gap: 4, fontSize: 13.5 }}>
          <div><span className="faint">Device </span>{dev.device ?? 'Not recorded in the file'}</div>
          {dev.taken && <div><span className="faint">Taken </span>{dev.taken}{dev.offset ? ` (UTC${dev.offset})` : ''}</div>}
          {dev.software && <div><span className="faint">Software </span>{dev.software}</div>}
          {dev.gps && <div><span className="faint">GPS </span>{dev.gps.lat.toFixed(6)}, {dev.gps.lon.toFixed(6)}</div>}
          {st.jpeg && <div><span className="faint">Last saved </span>JPEG quality ≈{st.jpeg.quality}, {st.jpeg.standardTables ? 'standard IJG tables' : 'custom tables'}, {st.jpeg.subsampling}</div>}
          {c.analysis.markers.length > 0 && <div><span className="faint">Provenance labels </span>{c.analysis.markers.map((m) => m.label).join('; ')}</div>}
        </div>

        <H>Evidence hashes</H>
        <div className="mono" style={{ display: 'grid', gap: 4, wordBreak: 'break-all' }}>
          <div><span className="faint">SHA-256 </span>{c.sha256}</div>
          <div><span className="faint">MD5 </span>{c.md5}</div>
        </div>

        <H>Findings</H>
        <div style={{ overflowX: 'auto' }}>
          <table className="vx-table">
            <thead><tr><th>Check</th><th>Result</th><th>Error rate</th><th>Finding</th></tr></thead>
            <tbody>
              {c.results.map((x) => {
                const d = checkDef(x.id);
                return (
                  <tr key={x.id} style={{ cursor: 'default' }}>
                    <td>{d.name}</td><td><StatusBadge status={x.status} strength={x.strength} /></td><td className="faint" style={{ fontSize: 13 }}>{x.measured ?? MEASURED[x.id] ?? (d.runsIn === 'browser' ? 'Not measured yet' : '—')}</td><td className="dim" style={{ fontSize: 13 }}>{x.summary}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="dim" style={{ fontSize: 12, marginTop: 8 }}>Each browser check carries the error rates measured on labelled test pictures (docs/evaluation.md). The backend checks show the rates measured on its held-out test set. Checks marked Not run did not count towards the verdict.</div>
        {c.backend && (
          <>
            <H>AI analysis (Vortex backend)</H>
            <div style={{ display: 'grid', gap: 4, fontSize: 13.5 }}>
              <div><span className="faint">Result </span>{c.backend.report.verdict.headline}</div>
              {c.backend.report.verdict.probability_ai_or_edited !== null && <div><span className="faint">Probability of AI generation or editing </span>{(c.backend.report.verdict.probability_ai_or_edited * 100).toFixed(1)}%</div>}
              {measuredLine(c.backend.report.verdict.measured) && <div><span className="faint">Measured </span>{measuredLine(c.backend.report.verdict.measured)}</div>}
              {c.backend.report.verdict.caveats.map((x, i) => <div key={i}><span className="faint">Caveat </span>{x}</div>)}
              <div><span className="faint">Hidden threats </span>{c.backend.report.threats.overall}{c.backend.report.threats.findings.length ? `: ${c.backend.report.threats.findings.map((f) => f.title).join('; ')}` : ''}</div>
              <div className="mono faint" style={{ fontSize: 12 }}>Analysis {c.backend.report.id} · version {c.backend.report.version} · {fullTime(c.backend.ranAt)}</div>
            </div>
          </>
        )}
        {!c.backend && c.backendNote && <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>{c.backendNote}.</div>}

        <H>Chain of custody</H>
        <table className="vx-table">
          <thead><tr><th>#</th><th>Time</th><th>Action</th><th>Entry hash</th></tr></thead>
          <tbody>
            {c.custody.map((e) => (
              <tr key={e.seq} style={{ cursor: 'default' }}><td>{e.seq}</td><td style={{ fontSize: 13 }}>{fullTime(e.time)}</td><td>{e.action}</td><td className="mono">{e.hash.slice(0, 20)}…</td></tr>
            ))}
          </tbody>
        </table>

        <H>Signature</H>
        <div style={{ display: 'grid', gap: 6, fontSize: 13.5 }}>
          <div><span className="faint">Algorithm </span>ECDSA P-256 with SHA-256</div>
          <div><span className="faint">Key fingerprint </span><span className="mono">{r.keyFingerprint}</span></div>
          <div className="mono" style={{ wordBreak: 'break-all' }}><span className="faint">Digest </span>{r.digest}</div>
          <div className="mono" style={{ wordBreak: 'break-all' }}>
            <span className="faint">Signature </span>{showSig ? r.signature : `${r.signature.slice(0, 48)}…`}{' '}
            <button className="no-print" onClick={() => setShowSig((s) => !s)} style={{ background: 'none', border: 0, color: 'var(--crimson-300)', cursor: 'pointer' }}>{showSig ? 'less' : 'show all'}</button>
          </div>
          {r.publicKey && <div className="mono" style={{ wordBreak: 'break-all' }}><span className="faint">Public key (JWK) </span>x {r.publicKey.x} · y {r.publicKey.y}</div>}
          <div className="dim" style={{ fontSize: 12, marginTop: 6 }}>
            {r.publicKey
              ? 'Anyone can check this report without Vortex\'s private key: download the signed file and open Reports > Verify a report, or verify the signed text with the public key above using any ECDSA P-256 tool. The fingerprint tells whose key signed it; compare it with the fingerprint the analyst or lab publishes.'
              : 'This report was signed before reports carried their public key, so only the browser that signed it can verify it.'}
          </div>
        </div>
      </Glass>
    </Page>
  );
}
