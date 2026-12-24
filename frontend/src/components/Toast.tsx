import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Check, TriangleAlert, Info, X } from 'lucide-react';

type Tone = 'ok' | 'error' | 'info';
interface Toast { id: number; text: string; tone: Tone }

const Ctx = createContext<(text: string, tone?: Tone) => void>(() => {});

/** Toasts slide up from the bottom right, stay 3.2 s (errors 5 s), and can be dismissed early. */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const dismiss = useCallback((id: number) => setItems((s) => s.filter((t) => t.id !== id)), []);
  const push = useCallback((text: string, tone: Tone = 'ok') => {
    const id = Date.now() + Math.random();
    setItems((s) => [...s.slice(-3), { id, text, tone }]);
    setTimeout(() => dismiss(id), tone === 'error' ? 5000 : 3200);
  }, [dismiss]);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div aria-live="polite" style={{ position: 'fixed', right: 22, bottom: 22, zIndex: 80, display: 'grid', gap: 10, width: 'min(380px, calc(100vw - 44px))' }}>
        <AnimatePresence initial={false}>
          {items.map((t) => (
            <motion.div
              key={t.id}
              layout
              initial={{ opacity: 0, y: 24, scale: 0.94, filter: 'blur(6px)' }}
              animate={{ opacity: 1, y: 0, scale: 1, filter: 'blur(0px)' }}
              exit={{ opacity: 0, x: 60, transition: { duration: 0.22 } }}
              transition={{ type: 'spring', stiffness: 420, damping: 32 }}
              className={`glass glass--strong ${t.tone === 'error' ? 'glass--crimson' : ''}`}
              style={{ borderRadius: 18, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'center' }}
              role="status"
            >
              {t.tone === 'ok' ? <Check size={18} color="var(--real-glow)" /> : t.tone === 'error' ? <TriangleAlert size={18} color="var(--fake)" /> : <Info size={18} />}
              <span style={{ flex: 1, fontSize: 14 }}>{t.text}</span>
              <button onClick={() => dismiss(t.id)} aria-label="Dismiss" style={{ background: 'none', border: 0, cursor: 'pointer', color: 'var(--text-faint)', display: 'grid' }}><X size={16} /></button>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>
    </Ctx.Provider>
  );
}

export const useToast = () => useContext(Ctx);
