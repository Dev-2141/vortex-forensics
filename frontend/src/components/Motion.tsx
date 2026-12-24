import { animate, motion, useInView, useMotionValue, useTransform } from 'framer-motion';
import { useEffect, useRef, type ReactNode } from 'react';

const ease = [0.22, 1, 0.36, 1] as const;

/** Route wrapper: pages fade in from a slight blur and lift, and leave the same way. */
export function Page({ children }: { children: ReactNode }) {
  return (
    <motion.main
      className="page"
      initial={{ opacity: 0, y: 18, filter: 'blur(8px)' }}
      animate={{ opacity: 1, y: 0, filter: 'blur(0px)' }}
      exit={{ opacity: 0, y: -12, filter: 'blur(6px)' }}
      transition={{ duration: 0.5, ease }}
    >
      {children}
    </motion.main>
  );
}

/** Children of a Stagger fade up one after another, 70 ms apart. */
export const stagger = {
  hidden: {},
  show: { transition: { staggerChildren: 0.07, delayChildren: 0.05 } },
};
export const rise = {
  hidden: { opacity: 0, y: 22, filter: 'blur(6px)' },
  show: { opacity: 1, y: 0, filter: 'blur(0px)', transition: { duration: 0.6, ease } },
};

/** Reveals once when it scrolls into view. */
export function Reveal({ children, delay = 0, style }: { children: ReactNode; delay?: number; style?: React.CSSProperties }) {
  return (
    <motion.div style={style} initial={{ opacity: 0, y: 28 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-60px' }} transition={{ duration: 0.7, ease, delay }}>
      {children}
    </motion.div>
  );
}

/** Number that counts up from 0 when first seen, over 1.2 s. */
export function CountUp({ value, style }: { value: number; style?: React.CSSProperties }) {
  const ref = useRef<HTMLSpanElement>(null);
  const inView = useInView(ref, { once: true });
  const mv = useMotionValue(0);
  const rounded = useTransform(mv, (v) => Math.round(v).toString());
  useEffect(() => {
    if (!inView) return;
    const c = animate(mv, value, { duration: 1.2, ease });
    return () => c.stop();
  }, [inView, value, mv]);
  return <motion.span ref={ref} style={style}>{rounded}</motion.span>;
}
