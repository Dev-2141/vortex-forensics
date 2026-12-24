/**
 * Two tools on the Reports page: check a signed report file (from any browser, with the public key
 * it carries), and see, back up or replace the key this browser signs with.
 */
import { useEffect, useState } from 'react';
import { BadgeCheck, KeyRound, ShieldAlert, Upload } from 'lucide-react';
import { Glass } from './Glass';
import { GlassButton } from './GlassButton';
import { useToast } from './Toast';
import { exportPrivateKey, exportPublicKey, importPrivateKey, signingKeyInfo, verifySignedReport, type VerifyOutcome } from '../lib/signing';
import { downloadText } from '../lib/format';
import { EVIDENCE_LABEL, VERDICT_LABEL, type Evidence, type Verdict } from '../lib/checks';

function pick(accept: string, cb: (f: File) => void) {
  const i = document.createElement('input');
  i.type = 'file';
  i.accept = accept;
  i.onchange = () => { if (i.files?.[0]) cb(i.files[0]); };
  i.click();
}

export function VerifyReport() {
  const [report, setReport] = useState<File | null>(null);
  const [evidence, setEvidence] = useState<File | null>(null);
  const [out, setOut] = useState<VerifyOutcome | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async (r: File | null, e: File | null) => {
    if (!r) return;
    setBusy(true);
    try { setOut(await verifySignedReport(await r.text(), e ? await e.arrayBuffer() : undefined)); } finally { setBusy(false); }
  };
  return (
    <Glass className="card-pad" style={{ display: 'grid', gap: 12 }}>
      <h2 className="section-title" style={{ margin: 0 }}>Verify a report</h2>
      <div className="dim" style={{ fontSize: 13.5 }}>
        Open a signed report file (<span className="mono">.vortex-report.json</span>, from Download on a report). The signature is checked against the public key inside the file, so a report from any analyst or browser can be checked here. Add the evidence picture to check that it is the file the report was signed over.
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <GlassButton size="sm" icon={<Upload size={16} />} loading={busy} onClick={() => pick('.json,application/json', (f) => { setReport(f); setEvidence(null); void run(f, null); })}>{report ? report.name : 'Open report file'}</GlassButton>
        <GlassButton size="sm" variant="text" onClick={() => pick('image/*,.heic,.heif', (f) => { setEvidence(f); void run(report, f); })}>{evidence ? `Evidence: ${evidence.name}` : 'Add the evidence picture (optional)'}</GlassButton>
      </div>
      {out && (
        <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6, fontSize: 13.5 }} data-testid="verify-result">
          <div className="row" style={{ gap: 8, fontWeight: 600, color: out.valid ? 'var(--real-glow)' : 'var(--fake)' }}>
            {out.valid ? <BadgeCheck size={18} /> : <ShieldAlert size={18} />}
            {out.valid ? 'Valid signature: the report is unchanged since it was signed' : 'Not valid'}
          </div>
          {out.summary && <div><span className="faint">Report says </span>case {out.summary.case} · {out.summary.file} · {VERDICT_LABEL[out.summary.verdict as Verdict] ?? out.summary.verdict}{out.summary.evidence ? ` (${(EVIDENCE_LABEL[out.summary.evidence as Evidence] ?? out.summary.evidence).toLowerCase()})` : ''}</div>}
          {out.summary?.sha256 && <div className="mono" style={{ fontSize: 12, wordBreak: 'break-all' }}><span className="faint">Evidence SHA-256 </span>{out.summary.sha256}</div>}
          {out.evidenceMatches !== undefined && <div style={{ color: out.evidenceMatches ? 'var(--real-glow)' : 'var(--fake)' }}>{out.evidenceMatches ? 'The evidence picture matches the hash in the report.' : 'The evidence picture does not match the hash in the report.'}</div>}
          {out.fingerprint && <div><span className="faint">Signed with key </span><span className="mono">{out.fingerprint}</span>{out.ownKey ? ' (this browser\'s key)' : ' (another key: compare this fingerprint with the one its analyst or lab publishes)'}</div>}
          {out.problems.map((p, i) => <div key={i} style={{ color: 'var(--fake)' }}>{p}</div>)}
        </div>
      )}
    </Glass>
  );
}

export function SigningKey() {
  const toast = useToast();
  const [info, setInfo] = useState<Awaited<ReturnType<typeof signingKeyInfo>> | null>(null);
  const [confirmExport, setConfirmExport] = useState(false);
  const refresh = () => { void signingKeyInfo().then(setInfo); };
  useEffect(refresh, []);
  return (
    <Glass className="card-pad" style={{ display: 'grid', gap: 12 }}>
      <h2 className="section-title" style={{ margin: 0 }}>Signing key</h2>
      <div className="dim" style={{ fontSize: 13.5 }}>
        Reports are signed with an ECDSA P-256 key kept in this browser. {info?.imported ? `This key was imported${info.label ? ` (${info.label})` : ''}.` : 'This browser made it on its own.'} To sign as yourself or your lab, import your own key; reports signed before keep their old key and still verify.
      </div>
      <div><span className="faint">Fingerprint </span><span className="mono" data-testid="key-fingerprint">{info?.fingerprint ?? '…'}</span></div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <GlassButton size="sm" icon={<KeyRound size={16} />} onClick={async () => { downloadText('vortex-public-key.json', await exportPublicKey(), 'application/json'); }}>Share public key</GlassButton>
        <GlassButton size="sm" onClick={() => pick('.json,.jwk,application/json', async (f) => {
          try {
            const fp = await importPrivateKey(await f.text(), f.name.replace(/\.(json|jwk)$/i, ''));
            toast(`Key imported. New fingerprint ${fp}`);
            refresh();
          } catch (e) { toast(String((e as Error).message ?? e), 'error'); }
        })}>Import my key</GlassButton>
        {!confirmExport ? (
          <GlassButton size="sm" variant="text" onClick={() => setConfirmExport(true)}>Back up private key</GlassButton>
        ) : (
          <GlassButton size="sm" variant="danger" onClick={async () => {
            try { downloadText('vortex-signing-key.private.json', await exportPrivateKey(), 'application/json'); } catch (e) { toast(String((e as Error).message ?? e), 'error'); }
            setConfirmExport(false);
          }}>Download private key</GlassButton>
        )}
      </div>
      {confirmExport && <div style={{ color: 'var(--unclear)', fontSize: 13 }}>Anyone with this file can sign reports in your name. Keep it offline, and never send it with a report.</div>}
      <div className="faint" style={{ fontSize: 12 }}>
        A key file is a JSON Web Key with kty EC, crv P-256 and d, x, y (for example from <span className="mono">openssl ecparam -name prime256v1 -genkey</span> converted to JWK). The key never leaves this browser unless you back it up.
      </div>
    </Glass>
  );
}
