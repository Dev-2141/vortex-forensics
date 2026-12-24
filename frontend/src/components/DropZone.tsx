import { useRef, useState, type DragEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUp, TriangleAlert } from 'lucide-react';
import { Glass } from './Glass';
import { ACCEPT_ATTR, validateFile } from '../lib/files';

/**
 * Evidence drop zone (page 5 reference, turned into glass).
 * idle      dashed crimson rim slowly marches; arrow bobs
 * drag over glass lifts and brightens, rim turns solid, arrow scales up
 * drop      file checked for type (JPG/PNG/WEBP/HEIC, MP4/MOV/WebM) and size (≤25 MB, videos ≤200 MB)
 * invalid   card shakes, crimson error line appears for 4 s
 * valid     onFile(file) is called; the caller starts intake
 * click / Enter / Space opens the system file picker
 */
export function DropZone({ onFile, height = 300, compact = false }: { onFile: (f: File) => void; height?: number; compact?: boolean }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [shake, setShake] = useState(0);
  const depth = useRef(0);

  const accept = (f: File | undefined | null) => {
    if (!f) return;
    const err = validateFile(f);
    if (err) {
      setError(err);
      setShake((s) => s + 1);
      setTimeout(() => setError((e) => (e === err ? null : e)), 4000);
      return;
    }
    setError(null);
    onFile(f);
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    depth.current = 0;
    setOver(false);
    const files = e.dataTransfer.files;
    if (files.length > 1) { setError('Drop one image at a time, so each gets its own case and hash.'); setShake((s) => s + 1); return; }
    accept(files[0]);
  };

  return (
    <motion.div key={shake} animate={shake ? { x: [0, -10, 9, -6, 4, 0] } : undefined} transition={{ duration: 0.45 }}>
      <Glass
        variant={over ? 'crimson' : 'default'}
        interactive
        radius={26}
        animate={{ scale: over ? 1.015 : 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 24 }}
        style={{ padding: 16, cursor: 'pointer' }}
        onClick={() => input.current?.click()}
        onDragEnter={(e) => { e.preventDefault(); depth.current++; setOver(true); }}
        onDragOver={(e) => e.preventDefault()}
        onDragLeave={() => { depth.current--; if (depth.current <= 0) setOver(false); }}
        onDrop={onDrop}
        role="button"
        tabIndex={0}
        aria-label="Drop an image here, or press Enter to choose a file"
        onKeyDown={(e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); input.current?.click(); } }}
      >
        <div
          style={{
            position: 'relative',
            height,
            borderRadius: 18,
            display: 'grid',
            placeItems: 'center',
            textAlign: 'center',
            padding: 20,
            background: over ? 'rgba(149,33,52,0.12)' : 'rgba(0,0,0,0.18)',
            transition: 'background .3s',
          }}
        >
          <svg width="100%" height="100%" style={{ position: 'absolute', inset: 0, pointerEvents: 'none' }} aria-hidden>
            <rect x="1" y="1" width="calc(100% - 2px)" height="calc(100% - 2px)" rx="17" fill="none" stroke={over ? '#e0566f' : '#952134'} strokeWidth={over ? 2 : 1.5} strokeDasharray={over ? '0' : '10 8'} className="march" />
          </svg>
          <div style={{ display: 'grid', justifyItems: 'center', gap: compact ? 6 : 10 }}>
            <motion.div
              animate={over ? { scale: 1.2, y: -4 } : { y: [0, -6, 0] }}
              transition={over ? { type: 'spring', stiffness: 400, damping: 18 } : { duration: 2.4, repeat: Infinity, ease: 'easeInOut' }}
              className="glass glass--crimson"
              style={{ width: 64, height: 64, borderRadius: 64, display: 'grid', placeItems: 'center' }}
            >
              <ArrowUp size={28} />
            </motion.div>
            <div className="display" style={{ fontSize: compact ? 30 : 38 }}>{over ? 'Release to lock it in' : 'Drop an image here'}</div>
            <div className="dim" style={{ fontSize: 13 }}>JPG, PNG, WEBP, HEIC up to 25 MB · MP4, MOV, WebM up to 200 MB · or click to browse</div>
            <div style={{ fontSize: 12.5, color: 'var(--crimson-300)' }}>SHA-256 and MD5 are recorded the moment it lands</div>
          </div>
        </div>
        <AnimatePresence>
          {error && (
            <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} style={{ overflow: 'hidden' }}>
              <div role="alert" style={{ display: 'flex', gap: 8, alignItems: 'center', padding: '12px 6px 2px', color: 'var(--fake)', fontSize: 13.5 }}>
                <TriangleAlert size={16} /> {error}
              </div>
            </motion.div>
          )}
        </AnimatePresence>
        <input ref={input} type="file" accept={ACCEPT_ATTR} hidden onChange={(e) => { accept(e.target.files?.[0]); e.target.value = ''; }} />
      </Glass>
      <style>{`.march { animation: march 1.2s linear infinite; } @keyframes march { to { stroke-dashoffset: -36; } }`}</style>
    </motion.div>
  );
}
