import { useEffect, useRef, useState } from 'react';
import { motion, useAnimate } from 'framer-motion';

export type IntroPhase = 'splash' | 'fly' | 'build' | 'done';

/**
 * Page 1 → page 3 of the reference.
 *  1. splash: VORTEX alone in the middle, letters rise and settle one by one,
 *     the crimson arcs sweep in from the corners (Background).
 *  2. fly: the wordmark measures where the nav logo sits and glides there,
 *     shrinking as it goes, so page 1 turns into the top-left of page 3.
 *  3. build: the real nav logo takes over in the same spot, the links drop in
 *     left to right and NEW CASE lands last (NavBar), then the page rises.
 * Any click or key skips straight to the end.
 */
export function Splash({ phase, onFly, onLanded, onSkip }: { phase: IntroPhase; onFly: () => void; onLanded: () => void; onSkip: () => void }) {
  const [scope, animate] = useAnimate();
  const word = useRef<HTMLHeadingElement>(null);
  const [hide, setHide] = useState(false);

  useEffect(() => {
    if (phase !== 'splash') return;
    const t = setTimeout(onFly, 1500);
    return () => clearTimeout(t);
  }, [phase, onFly]);

  useEffect(() => {
    const skip = () => onSkip();
    window.addEventListener('keydown', skip);
    return () => window.removeEventListener('keydown', skip);
  }, [onSkip]);

  useEffect(() => {
    if (phase !== 'fly' || !word.current) return;
    const target = document.querySelector<HTMLElement>('[data-vx-logo]');
    const from = word.current.getBoundingClientRect();
    if (!target) { onLanded(); return; }
    const to = target.getBoundingClientRect();
    const scale = to.height / from.height;
    const x = to.left - from.left;
    const y = to.top - from.top;
    let cancelled = false;
    animate(word.current, { x, y, scale }, { duration: 0.95, ease: [0.65, 0, 0.35, 1] }).then(() => {
      if (cancelled) return;
      setHide(true);
      onLanded();
    });
    return () => { cancelled = true; };
  }, [phase, animate, onLanded]);

  return (
    <motion.div
      data-vx-splash
      ref={scope}
      onClick={onSkip}
      style={{ position: 'fixed', inset: 0, zIndex: 60, display: 'grid', placeItems: 'center', cursor: 'pointer', pointerEvents: phase === 'splash' || phase === 'fly' ? 'auto' : 'none' }}
      aria-label="Vortex is loading. Click to skip."
      role="presentation"
    >
      {/* The glow is a plain gradient behind the word, not a text-shadow, so it never
          has to be repainted while the letters move. */}
      <motion.div
        aria-hidden
        initial={{ opacity: 0 }}
        animate={{ opacity: phase === 'splash' ? 1 : 0 }}
        transition={{ duration: phase === 'splash' ? 1.1 : 0.4, delay: phase === 'splash' ? 0.3 : 0 }}
        style={{ gridArea: '1 / 1', width: 'min(90vw, 1100px)', height: 'min(50vw, 520px)', background: 'radial-gradient(closest-side, rgba(149,33,52,0.32), rgba(149,33,52,0) 100%)', pointerEvents: 'none' }}
      />
      <h1
        ref={word}
        className="display"
        style={{ margin: 0, fontSize: 'clamp(120px, 22vw, 360px)', lineHeight: 0.9, color: '#fff', display: 'flex', gridArea: '1 / 1', transformOrigin: '0 0', opacity: hide ? 0 : 1, willChange: 'transform' }}
      >
        {'VORTEX'.split('').map((ch, i) => (
          <motion.span
            key={i}
            initial={{ y: '40%', opacity: 0, scaleY: 1.25 }}
            animate={{ y: 0, opacity: 1, scaleY: 1 }}
            transition={{ delay: 0.25 + i * 0.06, duration: 0.7, ease: [0.22, 1, 0.36, 1] }}
            style={{ display: 'inline-block' }}
          >
            {ch}
          </motion.span>
        ))}
      </h1>
      <motion.span
        initial={{ opacity: 0 }}
        animate={{ opacity: phase === 'splash' ? 0.4 : 0 }}
        transition={{ delay: phase === 'splash' ? 1 : 0, duration: 0.3 }}
        className="display"
        style={{ position: 'absolute', bottom: 28, fontSize: 18, letterSpacing: '0.2em' }}
      >
        Click to skip
      </motion.span>
    </motion.div>
  );
}
