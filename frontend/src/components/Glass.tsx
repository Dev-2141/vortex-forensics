import { forwardRef, useCallback, useEffect, useId, useImperativeHandle, useRef, useState, type CSSProperties, type HTMLAttributes, type PointerEvent, type ReactNode } from 'react';
import { motion, type HTMLMotionProps } from 'framer-motion';

/* ------------------------------------------------------------------
   Lensing: a per-element SVG displacement filter.
   The map is a red (x) / blue (y) gradient field that is neutral grey in
   the middle and strong at the rim, so the backdrop bends only near the
   edges, the way a thick glass slab refracts. Chromium alone can apply an
   SVG filter inside backdrop-filter, so the effect is switched on with the
   .lens-on class on <html>; other browsers keep the blur-and-rim glass.
------------------------------------------------------------------- */

export function enableLensIfSupported() {
  const brands = (navigator as Navigator & { userAgentData?: { brands: { brand: string }[] } }).userAgentData?.brands ?? [];
  const chromium = brands.some((b) => /Chromium|Google Chrome|Microsoft Edge/.test(b.brand));
  if (chromium) document.documentElement.classList.add('lens-on');
}

function displacementMap(w: number, h: number, radius: number, edge: number): string {
  const r = Math.min(radius, w / 2, h / 2);
  const inner = Math.max(2, Math.min(edge, w / 3, h / 3));
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">
<defs>
<linearGradient id="r" x1="0" x2="1" y1="0" y2="0"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#f00"/></linearGradient>
<linearGradient id="b" x1="0" x2="0" y1="0" y2="1"><stop offset="0" stop-color="#000"/><stop offset="1" stop-color="#00f"/></linearGradient>
<filter id="f" x="-20%" y="-20%" width="140%" height="140%"><feGaussianBlur stdDeviation="${(inner / 2.2).toFixed(1)}"/></filter>
</defs>
<rect width="${w}" height="${h}" fill="#000"/>
<rect width="${w}" height="${h}" rx="${r}" fill="url(#r)"/>
<rect width="${w}" height="${h}" rx="${r}" fill="url(#b)" style="mix-blend-mode:difference"/>
<rect x="${inner}" y="${inner}" width="${w - inner * 2}" height="${h - inner * 2}" rx="${Math.max(0, r - inner)}" fill="#808080" filter="url(#f)"/>
</svg>`;
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`;
}

function useLens(ref: React.RefObject<HTMLElement | null>, enabled: boolean, radius: number, strength: number) {
  const id = useId().replace(/:/g, '');
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    if (!enabled || !ref.current) return;
    const el = ref.current;
    const ro = new ResizeObserver(([e]) => {
      const w = Math.round(e.contentRect.width + parseFloat(getComputedStyle(el).paddingLeft) + parseFloat(getComputedStyle(el).paddingRight));
      const h = Math.round(e.contentRect.height + parseFloat(getComputedStyle(el).paddingTop) + parseFloat(getComputedStyle(el).paddingBottom));
      setSize((s) => (s && Math.abs(s.w - w) < 2 && Math.abs(s.h - h) < 2 ? s : { w, h }));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [enabled, ref]);
  const filterId = `vxlens${id}`;
  const node = enabled && size && size.w > 8 && size.h > 8 ? (
    <svg width="0" height="0" style={{ position: 'absolute', pointerEvents: 'none' }} aria-hidden>
      <filter id={filterId} x="0" y="0" width={size.w} height={size.h} filterUnits="userSpaceOnUse" colorInterpolationFilters="sRGB">
        <feImage href={displacementMap(size.w, size.h, radius, Math.min(36, Math.min(size.w, size.h) * 0.22))} x="0" y="0" width={size.w} height={size.h} result="map" preserveAspectRatio="none" />
        <feDisplacementMap in="SourceGraphic" in2="map" scale={-strength} xChannelSelector="R" yChannelSelector="B" />
      </filter>
    </svg>
  ) : null;
  return { node, style: node ? ({ ['--lens-filter' as string]: `url(#${filterId})` } as CSSProperties) : undefined };
}

/** Sets --mx/--my on the element so the rim and sheen follow the pointer. */
export function trackPointer(e: PointerEvent<HTMLElement>) {
  const el = e.currentTarget;
  const r = el.getBoundingClientRect();
  el.style.setProperty('--mx', `${((e.clientX - r.left) / r.width) * 100}%`);
  el.style.setProperty('--my', `${((e.clientY - r.top) / r.height) * 100}%`);
}

type GlassProps = Omit<HTMLMotionProps<'div'>, 'children'> & {
  children?: ReactNode;
  variant?: 'default' | 'strong' | 'crimson';
  interactive?: boolean;
  lens?: boolean;
  radius?: number;
  lensStrength?: number;
  as?: 'div' | 'section' | 'article';
};

export const Glass = forwardRef<HTMLDivElement, GlassProps>(function Glass(
  { children, className = '', variant = 'default', interactive = false, lens = true, radius = 28, lensStrength = 46, style, onPointerMove, as = 'div', ...rest },
  ref,
) {
  const inner = useRef<HTMLDivElement>(null);
  useImperativeHandle(ref, () => inner.current as HTMLDivElement);
  const { node, style: lensStyle } = useLens(inner, lens, radius, lensStrength);
  const Comp = as === 'section' ? motion.section : as === 'article' ? motion.article : motion.div;
  const move = useCallback((e: PointerEvent<HTMLDivElement>) => { trackPointer(e); onPointerMove?.(e); }, [onPointerMove]);
  return (
    <Comp
      ref={inner}
      data-lens={node ? '' : undefined}
      className={`glass ${variant !== 'default' ? `glass--${variant}` : ''} ${interactive ? 'is-interactive' : ''} ${className}`}
      style={{ borderRadius: radius, ...lensStyle, ...(style as CSSProperties) }}
      onPointerMove={move}
      {...rest}
    >
      {node}
      {children}
    </Comp>
  );
});

export type { HTMLAttributes };
