import { motion } from 'framer-motion';
import { Lock, Microscope, Eye, FileSignature, ArrowRight } from 'lucide-react';
import { Page, Reveal } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { CHECKS } from '../lib/checks';
import { STEPS } from './Home';

const DETAIL = [
  { icon: Lock, body: 'The second a file lands, Vortex computes SHA-256 and MD5 in your browser, before anything else reads it. The original is kept read-only and every check works on a copy. Each action goes into a custody log where every entry carries the hash of the one before it.' },
  { icon: Microscope, body: 'Ten checks run in your browser today: AI labels and content credentials, camera metadata, file structure, the embedded thumbnail, and six pixel-level tests. The AI detector, the AI region map and the deep threat scan run on the Vortex backend, which gets the original file at the same time. If the backend is not reachable those three show as Not run, and a check that did not run never counts.' },
  { icon: Eye, body: 'Every finding comes with its own proof: the error level map, the matched regions, the metadata field, the model probability. You can see why, not only what.' },
  { icon: FileSignature, body: 'One click signs a report over the hashes, findings and custody head. Anyone with the public key can check it later. Each check lists the error rate measured for it on labelled test photos, and says Not measured yet where there is none.' },
];

const FAMILY = { provenance: 'Provenance', file: 'File', pixel: 'Pixel', ai: 'AI', threat: 'Threat' } as const;

export default function HowItWorks() {
  return (
    <Page>
      <div style={{ margin: '20px 0 30px' }}>
        <div className="eyebrow">From upload to signed report</div>
        <h1 className="display" style={{ fontSize: 'clamp(64px, 8vw, 112px)', margin: '6px 0 0' }}>How it works</h1>
      </div>

      <div style={{ position: 'relative', display: 'grid', gap: 22, marginBottom: 40 }}>
        <div aria-hidden style={{ position: 'absolute', left: 39, top: 40, bottom: 40, width: 2, background: 'linear-gradient(#952134, rgba(149,33,52,0.1))' }} />
        {STEPS.map((s, i) => {
          const Icon = DETAIL[i].icon;
          return (
            <Reveal key={s.n} delay={i * 0.05}>
              <div style={{ display: 'grid', gridTemplateColumns: '80px 1fr', gap: 18, alignItems: 'start' }}>
                <motion.div whileHover={{ scale: 1.08, rotate: -4 }} className="glass glass--crimson" style={{ width: 80, height: 80, borderRadius: 80, display: 'grid', placeItems: 'center', fontFamily: 'var(--font-display)', fontSize: 40 }}>{s.n}</motion.div>
                <Glass interactive className="card-pad">
                  <div className="row"><Icon size={22} color="var(--crimson-300)" /><span className="display" style={{ fontSize: 38 }}>{s.title}</span></div>
                  <p className="dim" style={{ margin: '8px 0 0', maxWidth: 780 }}>{DETAIL[i].body}</p>
                </Glass>
              </div>
            </Reveal>
          );
        })}
      </div>

      <Reveal>
        <Glass className="card-pad">
          <div className="spread" style={{ flexWrap: 'wrap', marginBottom: 10 }}>
            <h2 className="section-title">Every check and its limits</h2>
            <span className="dim" style={{ fontSize: 13 }}>Error rates are not measured yet</span>
          </div>
          <div style={{ overflowX: 'auto' }}>
            <table className="vx-table">
              <thead><tr><th>Check</th><th>Family</th><th>Looks for</th><th>Cannot tell you</th><th>Where it runs</th></tr></thead>
              <tbody>
                {CHECKS.map((c) => (
                  <tr key={c.id} style={{ cursor: 'default' }}>
                    <td>{c.name}</td>
                    <td className="dim">{FAMILY[c.family]}</td>
                    <td className="dim" style={{ fontSize: 13 }}>{c.looksFor}</td>
                    <td className="dim" style={{ fontSize: 13 }}>{c.cannot}</td>
                    <td style={{ color: c.runsIn === 'browser' || c.runsIn === 'tool' ? 'var(--real-glow)' : c.runsIn === 'backend' ? 'var(--unclear)' : 'var(--text-faint)', fontSize: 13 }}>{c.runsIn === 'browser' ? 'This browser' : c.runsIn === 'tool' ? 'This browser (analyst tool)' : c.runsIn === 'backend' ? 'Vortex backend' : 'Planned'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Glass>
      </Reveal>

      <div style={{ display: 'flex', justifyContent: 'center', marginTop: 34 }}>
        <GlassButton variant="primary" to="/new" iconRight={<ArrowRight size={20} />}>Start a case</GlassButton>
      </div>
    </Page>
  );
}
