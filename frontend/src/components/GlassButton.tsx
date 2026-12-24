import { forwardRef, type ReactNode, type MouseEvent, type PointerEvent } from 'react';
import { motion } from 'framer-motion';
import { Link } from 'react-router-dom';
import { LoaderCircle } from 'lucide-react';
import { trackPointer } from './Glass';

const MotionLink = motion.create(Link);

export interface GlassButtonProps {
  children?: ReactNode;
  variant?: 'metal' | 'primary' | 'text' | 'danger';
  size?: 'md' | 'sm' | 'icon';
  icon?: ReactNode;
  iconRight?: ReactNode;
  loading?: boolean;
  disabled?: boolean;
  to?: string;
  href?: string;
  state?: unknown;
  type?: 'button' | 'submit';
  title?: string;
  className?: string;
  ariaLabel?: string;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
}

const spring = { type: 'spring', stiffness: 520, damping: 30, mass: 0.6 } as const;

/**
 * Liquid-metal button.
 * hover: lifts 1px, rim brightens, crimson glow, specular hotspot follows the pointer
 * press: squashes to 0.96 with a spring and springs back on release
 * loading: spinner replaces the icon, clicks are ignored, aria-busy is set
 * disabled: 45% opacity, no hover, no click
 */
export const GlassButton = forwardRef<HTMLElement, GlassButtonProps>(function GlassButton(
  { children, variant = 'metal', size = 'md', icon, iconRight, loading, disabled, to, href, state, type = 'button', title, className = '', ariaLabel, onClick },
  ref,
) {
  const cls = `lbtn ${variant === 'primary' ? 'lbtn--primary' : ''} ${variant === 'text' ? 'lbtn--text' : ''} ${variant === 'danger' ? 'lbtn--danger' : ''} ${size === 'sm' ? 'lbtn--sm' : ''} ${size === 'icon' ? 'lbtn--icon' : ''} ${className}`;
  const inert = disabled || loading;
  const motionProps = {
    whileHover: inert ? undefined : { y: -1.5 },
    whileTap: inert ? undefined : { scale: 0.96, y: 0 },
    transition: spring,
    onPointerMove: (e: PointerEvent<HTMLElement>) => trackPointer(e),
  };
  const content = (
    <>
      {loading ? <LoaderCircle size={18} className="spin" aria-hidden /> : icon}
      {children}
      {iconRight}
    </>
  );
  if (to && !inert) {
    return (
      <MotionLink ref={ref as React.Ref<HTMLAnchorElement>} to={to} state={state} className={cls} title={title} aria-label={ariaLabel} onClick={onClick} {...motionProps}>
        {content}
      </MotionLink>
    );
  }
  if (href && !inert) {
    return (
      <motion.a ref={ref as React.Ref<HTMLAnchorElement>} href={href} target="_blank" rel="noreferrer noopener" className={cls} title={title} aria-label={ariaLabel} onClick={onClick} {...motionProps}>
        {content}
      </motion.a>
    );
  }
  return (
    <motion.button
      ref={ref as React.Ref<HTMLButtonElement>}
      type={type}
      className={cls}
      disabled={disabled}
      aria-busy={loading || undefined}
      aria-label={ariaLabel}
      title={title}
      onClick={(e) => { if (!inert) onClick?.(e); }}
      {...motionProps}
    >
      {content}
    </motion.button>
  );
});
