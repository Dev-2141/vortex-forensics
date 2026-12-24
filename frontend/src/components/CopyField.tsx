import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, Copy } from 'lucide-react';
import { useToast } from './Toast';

/** A read-only hash value. Click (or Enter) copies it; the icon morphs to a tick for 1.6 s. */
export function CopyField({ label, value }: { label: string; value: string }) {
  const [done, setDone] = useState(false);
  const toast = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      toast(`${label} copied`);
      setTimeout(() => setDone(false), 1600);
    } catch {
      toast('Copy is blocked in this browser. Select the text instead.', 'error');
    }
  };
  return (
    <div>
      <div className="label" style={{ marginBottom: 6 }}>{label}</div>
      <button
        onClick={copy}
        title={`Copy ${label}`}
        style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, textAlign: 'left', cursor: 'copy', border: 0, padding: '10px 12px', borderRadius: 12, background: 'rgba(0,0,0,0.35)', boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.8), inset 0 0 0 1px rgba(255,255,255,0.07)', color: 'var(--text)' }}
      >
        <span className="mono" style={{ flex: 1, wordBreak: 'break-all', lineHeight: 1.45 }}>{value}</span>
        <AnimatePresence mode="wait" initial={false}>
          <motion.span key={done ? 'y' : 'n'} initial={{ scale: 0.4, opacity: 0, rotate: -30 }} animate={{ scale: 1, opacity: 1, rotate: 0 }} exit={{ scale: 0.4, opacity: 0 }} transition={{ duration: 0.18 }} style={{ display: 'grid', color: done ? 'var(--real-glow)' : 'var(--text-faint)' }}>
            {done ? <Check size={16} /> : <Copy size={16} />}
          </motion.span>
        </AnimatePresence>
      </button>
    </div>
  );
}
