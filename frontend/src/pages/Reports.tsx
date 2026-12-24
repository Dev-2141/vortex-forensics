import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { FileSignature, FileText } from 'lucide-react';
import { Page, rise, stagger } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { VerdictBadge } from '../components/VerdictBadge';
import { useVortex } from '../lib/store';
import { relativeDay } from '../lib/format';
import { useToast } from '../components/Toast';
import { SigningKey, VerifyReport } from '../components/ReportTools';

export default function Reports() {
  const { cases, ready, generateReport } = useVortex();
  const nav = useNavigate();
  const toast = useToast();
  const [busy, setBusy] = useState<string | null>(null);
  const signed = cases.filter((c) => c.report);
  const unsigned = cases.filter((c) => !c.report);

  return (
    <Page>
      <div style={{ margin: '20px 0 24px' }}>
        <div className="eyebrow">Signed reports</div>
        <h1 className="display" style={{ fontSize: 'clamp(64px, 8vw, 112px)', margin: '6px 0 0' }}>Reports</h1>
      </div>

      {!ready ? (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px,1fr))' }}>{[0, 1, 2].map((i) => <div key={i} className="skeleton" style={{ height: 300, borderRadius: 26 }} />)}</div>
      ) : (
        <motion.div variants={stagger} initial="hidden" animate="show" className="grid" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(280px,1fr))', marginBottom: 34 }}>
          {signed.map((c) => (
            <Glass
              key={c.id}
              variants={rise}
              interactive
              whileHover={{ y: -6, rotateX: 2 }}
              whileTap={{ scale: 0.98 }}
              onClick={() => nav(`/reports/${c.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter') nav(`/reports/${c.id}`); }}
              tabIndex={0}
              role="link"
              aria-label={`Open report ${c.report!.id}`}
              style={{ padding: 14, cursor: 'pointer', display: 'grid', gap: 12 }}
            >
              <div style={{ position: 'relative' }}>
                <img src={c.thumb} alt="" style={{ width: '100%', aspectRatio: '3/2', objectFit: 'cover', borderRadius: 16 }} />
                <span className="glass glass--strong" style={{ position: 'absolute', top: 10, left: 10, borderRadius: 999, padding: '5px 12px 3px', fontFamily: 'var(--font-display)', fontSize: 16, display: 'inline-flex', gap: 6, alignItems: 'center' }}>
                  <FileSignature size={14} /> Signed
                </span>
              </div>
              <div className="spread" style={{ padding: '0 6px' }}>
                <span className="display" style={{ fontSize: 28 }}>{c.report!.id}</span>
                <VerdictBadge verdict={c.verdict} />
              </div>
              <div className="spread dim" style={{ padding: '0 6px 6px', fontSize: 13 }}>
                <span>{c.fileName}</span><span>{relativeDay(c.report!.createdAt)}</span>
              </div>
            </Glass>
          ))}
        </motion.div>
      )}

      {ready && unsigned.length > 0 && (
        <Glass className="card-pad">
          <h2 className="section-title" style={{ marginBottom: 10 }}>Cases without a report</h2>
          <div style={{ display: 'grid', gap: 6 }}>
            {unsigned.map((c) => (
              <div key={c.id} className="spread" style={{ padding: '10px 6px', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
                <span className="row"><FileText size={16} className="faint" /><span className="mono">{c.id}</span><span>{c.fileName}</span></span>
                <span className="row">
                  <VerdictBadge verdict={c.verdict} />
                  <GlassButton size="sm" loading={busy === c.id} disabled={!!busy && busy !== c.id} onClick={async () => {
                    setBusy(c.id);
                    try { await generateReport(c.id); toast(`Report R-${c.id} signed`); nav(`/reports/${c.id}`); }
                    catch { toast('Could not sign the report', 'error'); }
                    finally { setBusy(null); }
                  }}>Sign</GlassButton>
                </span>
              </div>
            ))}
          </div>
        </Glass>
      )}

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(340px, 1fr))', gap: 18, marginTop: 24 }}>
        <VerifyReport />
        <SigningKey />
      </div>
    </Page>
  );
}
