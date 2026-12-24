import { motion } from 'framer-motion';
import { useId } from 'react';

/**
 * Segmented control. The selected segment sits under a glass thumb that
 * slides between options with a spring (shared layoutId). Arrow keys move
 * the selection, as in a native radio group.
 */
export function Segmented<T extends string>({ options, value, onChange, label }: {
  options: { value: T; label: string; count?: number }[];
  value: T;
  onChange: (v: T) => void;
  label: string;
}) {
  const id = useId();
  const idx = options.findIndex((o) => o.value === value);
  return (
    <div
      role="radiogroup"
      aria-label={label}
      onKeyDown={(e) => {
        if (e.key === 'ArrowRight') onChange(options[(idx + 1) % options.length].value);
        if (e.key === 'ArrowLeft') onChange(options[(idx - 1 + options.length) % options.length].value);
      }}
      style={{ display: 'inline-flex', flexWrap: 'wrap', gap: 2, padding: 4, borderRadius: 999, background: 'rgba(255,255,255,0.04)', boxShadow: 'inset 0 1px 2px rgba(0,0,0,0.7), inset 0 0 0 1px rgba(255,255,255,0.07)' }}
    >
      {options.map((o) => {
        const active = o.value === value;
        return (
          <button
            key={o.value}
            role="radio"
            aria-checked={active}
            tabIndex={active ? 0 : -1}
            onClick={() => onChange(o.value)}
            style={{ position: 'relative', border: 0, background: 'none', cursor: 'pointer', padding: '8px 16px 6px', borderRadius: 999, fontFamily: 'var(--font-display)', textTransform: 'uppercase', fontSize: 18, letterSpacing: '0.04em', color: active ? '#fff' : 'var(--text-dim)', transition: 'color .25s', whiteSpace: 'nowrap' }}
          >
            {active && (
              <motion.span
                layoutId={`seg-${id}`}
                transition={{ type: 'spring', stiffness: 480, damping: 36 }}
                className="glass glass--crimson"
                style={{ position: 'absolute', inset: 0, borderRadius: 999, zIndex: 0 }}
              />
            )}
            <span style={{ position: 'relative', zIndex: 1 }}>
              {o.label}
              {o.count !== undefined && <span style={{ marginLeft: 6, opacity: 0.6 }}>{o.count}</span>}
            </span>
          </button>
        );
      })}
    </div>
  );
}
