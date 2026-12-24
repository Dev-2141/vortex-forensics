import { motion, useMotionValue, useSpring, useTransform } from 'framer-motion';
import { useEffect, useState } from 'react';

/** Film grain, drawn once into a small tile. (An SVG feTurbulence filter over the
 *  whole screen was repainted on every frame of the arc animation and stalled it.) */
let grainUrl: string | null = null;
function makeGrain(): string {
  if (grainUrl) return grainUrl;
  const n = 160;
  const c = document.createElement('canvas');
  c.width = n; c.height = n;
  const ctx = c.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(n, n);
  for (let i = 0; i < n * n; i++) {
    const v = Math.random() * 255;
    img.data[i * 4] = v; img.data[i * 4 + 1] = v; img.data[i * 4 + 2] = v;
    img.data[i * 4 + 3] = 9;
  }
  ctx.putImageData(img, 0, 0);
  grainUrl = c.toDataURL('image/png');
  return grainUrl;
}

/**
 * The crimson arcs from pages 1–4 of the reference, redrawn as vector
 * shapes on the same 1500×1067 grid so they stay sharp at any size.
 * They drift a few pixels against the pointer for depth, and slide in
 * from their corners on first load.
 */
export function Background({ entering = false }: { entering?: boolean }) {
  const mx = useMotionValue(0);
  const my = useMotionValue(0);
  const sx = useSpring(mx, { stiffness: 40, damping: 18 });
  const sy = useSpring(my, { stiffness: 40, damping: 18 });
  const tx1 = useTransform(sx, (v) => v * -14);
  const ty1 = useTransform(sy, (v) => v * -10);
  const tx2 = useTransform(sx, (v) => v * 12);
  const ty2 = useTransform(sy, (v) => v * 9);

  useEffect(() => {
    const on = (e: PointerEvent) => {
      mx.set(e.clientX / window.innerWidth - 0.5);
      my.set(e.clientY / window.innerHeight - 0.5);
    };
    window.addEventListener('pointermove', on);
    return () => window.removeEventListener('pointermove', on);
  }, [mx, my]);

  const [grain] = useState(makeGrain);
  const ease = [0.22, 1, 0.36, 1] as const;
  return (
    <div className="vx-bg" aria-hidden style={{ position: 'fixed', inset: 0, zIndex: 0, overflow: 'hidden', background: '#000' }}>
      <svg viewBox="0 0 1500 1067" preserveAspectRatio="xMidYMid slice" style={{ width: '100%', height: '100%', display: 'block' }}>
        <defs>
          {/* band gradient: brightest on the outer and inner rims, dark through the middle */}
          <radialGradient id="tr-band" cx="1300" cy="110" r="460" gradientUnits="userSpaceOnUse">
            <stop offset="0.5" stopColor="#5f1521" />
            <stop offset="0.66" stopColor="#1f0609" />
            <stop offset="0.8" stopColor="#3a0c14" />
            <stop offset="1" stopColor="#651724" />
          </radialGradient>
          <radialGradient id="tr-core" cx="1450" cy="40" r="360" gradientUnits="userSpaceOnUse">
            <stop offset="0.25" stopColor="#000" />
            <stop offset="1" stopColor="#1c0508" />
          </radialGradient>
          <radialGradient id="bl-band" cx="154" cy="950" r="460" gradientUnits="userSpaceOnUse">
            <stop offset="0.5" stopColor="#5f1521" />
            <stop offset="0.66" stopColor="#1f0609" />
            <stop offset="0.8" stopColor="#3a0c14" />
            <stop offset="1" stopColor="#651724" />
          </radialGradient>
          <radialGradient id="bl-core" cx="40" cy="1040" r="360" gradientUnits="userSpaceOnUse">
            <stop offset="0.25" stopColor="#000" />
            <stop offset="1" stopColor="#1c0508" />
          </radialGradient>
        </defs>

        <motion.g
          style={{ x: tx1, y: ty1 }}
          initial={entering ? { x: 420, y: -420, opacity: 0 } : false}
          animate={{ opacity: 1 }}
          transition={{ duration: 1.3, ease }}
        >
          <motion.g initial={entering ? { x: 420, y: -420 } : false} animate={{ x: 0, y: 0 }} transition={{ duration: 1.3, ease }}>
            {/* outer band: rounded corner with r≈440, inner cut r≈255 */}
            <path
              fillRule="evenodd"
              fill="url(#tr-band)"
              d="M860 -200 H1700 V551 H1300 A440 440 0 0 1 860 111 Z M1048 -200 V107 A255 255 0 0 0 1303 362 H1700 V-200 Z"
            />
            <path fill="url(#tr-core)" d="M1110 -200 V110 A190 190 0 0 0 1300 300 H1700 V-200 Z" />
          </motion.g>
        </motion.g>

        <motion.g style={{ x: tx2, y: ty2 }} initial={entering ? { opacity: 0 } : false} animate={{ opacity: 1 }} transition={{ duration: 1.3, ease }}>
          <motion.g initial={entering ? { x: -420, y: 420 } : false} animate={{ x: 0, y: 0 }} transition={{ duration: 1.3, ease, delay: 0.08 }}>
            <path
              fillRule="evenodd"
              fill="url(#bl-band)"
              d="M-200 509 H154 A440 440 0 0 1 594 949 V1300 H-200 Z M-200 697 V1300 H406 V952 A255 255 0 0 0 151 697 Z"
            />
            <path fill="url(#bl-core)" d="M-200 760 H152 A190 190 0 0 1 342 950 V1300 H-200 Z" />
          </motion.g>
        </motion.g>
      </svg>
      {grain && <div style={{ position: 'absolute', inset: 0, backgroundImage: `url(${grain})`, pointerEvents: 'none' }} />}
    </div>
  );
}
