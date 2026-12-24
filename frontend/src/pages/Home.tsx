import { useEffect, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Upload, FlaskConical, ArrowRight } from 'lucide-react';
import { Page, rise, stagger } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { DropZone } from '../components/DropZone';
import { StatCard } from '../components/StatCard';
import { CaseTable } from '../components/CaseTable';
import { useVortex } from '../lib/store';
import { ACCEPT_ATTR, validateFile } from '../lib/files';
import { useToast } from '../components/Toast';

export const STEPS = [
  { n: 1, title: 'Lock the evidence', text: 'File hashed, original kept read only' },
  { n: 2, title: 'Run every check', text: 'Provenance, metadata and pixel tests' },
  { n: 3, title: 'See the reasons', text: 'Each finding shows its own proof' },
  { n: 4, title: 'Download the report', text: 'Signed, with every finding listed' },
];

export function StepList() {
  return (
    <ol style={{ listStyle: 'none', padding: 0, margin: '14px 0 0', display: 'grid', gap: 6 }}>
      {STEPS.map((s) => (
        <motion.li key={s.n} whileHover={{ x: 4 }} transition={{ type: 'spring', stiffness: 400, damping: 26 }} style={{ display: 'flex', gap: 14, alignItems: 'center', padding: '10px 8px', borderRadius: 14 }}>
          <span className="glass glass--crimson" style={{ width: 38, height: 38, borderRadius: 38, display: 'grid', placeItems: 'center', fontFamily: 'var(--font-display)', fontSize: 22, flex: 'none' }}>{s.n}</span>
          <span>
            <span className="display" style={{ fontSize: 24, display: 'block' }}>{s.title}</span>
            <span className="dim" style={{ fontSize: 13 }}>{s.text}</span>
          </span>
        </motion.li>
      ))}
    </ol>
  );
}

export default function Home() {
  const nav = useNavigate();
  const toast = useToast();
  const { cases, ready, stats } = useVortex();
  const picker = useRef<HTMLInputElement>(null);

  const start = (file: File) => nav('/new', { state: { file } });

  // Paste an image from the clipboard anywhere on the home page
  useEffect(() => {
    const onPaste = (e: ClipboardEvent) => {
      const f = Array.from(e.clipboardData?.files ?? [])[0];
      if (!f) return;
      const err = validateFile(f);
      if (err) toast(err, 'error');
      else start(f);
    };
    window.addEventListener('paste', onPaste);
    return () => window.removeEventListener('paste', onPaste);
  });

  return (
    <Page>
      <motion.section variants={stagger} initial="hidden" animate="show" style={{ padding: '28px 0 34px' }}>
        <motion.div variants={rise} className="eyebrow">Open source image forensics</motion.div>
        <motion.h1 variants={rise} className="display hero-title" style={{ fontSize: 'clamp(64px, 8.6vw, 132px)', margin: '12px 0 10px', color: '#fff', whiteSpace: 'nowrap' }}>
          Is this image real?
        </motion.h1>
        <motion.p variants={rise} className="display" style={{ color: 'var(--crimson-500)', fontSize: 'clamp(28px, 3.2vw, 46px)', margin: 0, lineHeight: 0.98 }}>
          Get evidence you can defend.
        </motion.p>
        <motion.p variants={rise} className="display" style={{ color: 'var(--crimson-500)', fontSize: 'clamp(22px, 2.4vw, 34px)', margin: '6px 0 28px', lineHeight: 1.02, maxWidth: 900 }}>
          AI labels and content credentials, full metadata, file structure and pixel-level forensics, a tamper-evident custody log and a signed report. Free and open source.
        </motion.p>
        <motion.div variants={rise} className="row" style={{ flexWrap: 'wrap', gap: 14 }}>
          <GlassButton variant="primary" icon={<Upload size={20} />} onClick={() => picker.current?.click()}>Upload an image</GlassButton>
          <GlassButton icon={<FlaskConical size={20} />} to="/new" state={{ sample: true }}>Try a sample</GlassButton>
          <input ref={picker} type="file" accept={ACCEPT_ATTR} hidden onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            const err = validateFile(f);
            if (err) toast(err, 'error'); else start(f);
          }} />
        </motion.div>
      </motion.section>

      {/* Glass panel row, laid out like the widget row on page 4 of the design */}
      <motion.section variants={stagger} initial="hidden" animate="show" className="grid bento" style={{ gridTemplateColumns: 'minmax(0, 1.6fr) repeat(2, minmax(0, 1fr))', gridTemplateRows: 'auto auto', marginBottom: 20 }}>
        <motion.div variants={rise} style={{ gridRow: 'span 2' }} className="bento-drop">
          <DropZone onFile={start} height={262} />
        </motion.div>
        <StatCard value={stats.total} label="Cases checked" />
        <StatCard value={stats.ai} label="AI-generated or edited" color="var(--ai)" />
        <StatCard value={stats.fake} label="Likely manipulated" color="var(--fake)" />
        <StatCard value={stats.unclear} label="Inconclusive" color="var(--unclear)" />
      </motion.section>

      <section className="grid lower" style={{ gridTemplateColumns: 'minmax(0, 1.75fr) minmax(280px, 1fr)' }}>
        <Glass initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6 }} className="card-pad">
          <div className="spread">
            <h2 className="section-title">Recent cases</h2>
            <GlassButton variant="text" size="sm" to="/cases" iconRight={<ArrowRight size={16} />}>View all</GlassButton>
          </div>
          <CaseTable cases={cases.slice(0, 5)} loading={!ready} />
        </Glass>
        <Glass initial={{ opacity: 0, y: 24 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true }} transition={{ duration: 0.6, delay: 0.1 }} className="card-pad">
          <div className="spread">
            <h2 className="section-title">How it works</h2>
            <GlassButton variant="text" size="sm" to="/how-it-works" iconRight={<ArrowRight size={16} />}>Details</GlassButton>
          </div>
          <StepList />
        </Glass>
      </section>
      <style>{`
        @media (max-width: 1000px) { .lower { grid-template-columns: 1fr !important; } .bento { grid-template-columns: repeat(2, minmax(0,1fr)) !important; } .bento-drop { grid-column: 1 / -1; grid-row: auto !important; } }
        @media (max-width: 720px) { .hero-title { white-space: normal !important; } }
      `}</style>
    </Page>
  );
}
