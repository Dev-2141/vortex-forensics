import { useEffect, useState } from 'react';
import { NavLink, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { ArrowUpRight, Menu, Plus, X } from 'lucide-react';
import { GlassButton } from './GlassButton';
import type { IntroPhase } from './Splash';
import { Glass } from './Glass';

export const REPO_URL = 'https://github.com/Dev-2141/vortex-forensics';

const LINKS = [
  { to: '/', label: 'Home', end: true },
  { to: '/cases', label: 'Cases' },
  { to: '/reports', label: 'Reports' },
  { to: '/all', label: 'All' },
  { to: '/how-it-works', label: 'How it works' },
];

const EASE = [0.22, 1, 0.36, 1] as const;

/**
 * Top bar from page 3 of the reference: VORTEX wordmark, five links, NEWCASE.
 * The active link carries a glass lozenge that slides between links (layoutId).
 * After 12 px of scroll the bar gains a glass backing so links stay readable.
 * Under 900 px the links fold into a glass drop-down behind a menu button.
 */
export function NavBar({ intro = 'done' }: { intro?: IntroPhase }) {
  const hidden = intro === 'splash' || intro === 'fly';
  const building = intro === 'build';
  const { pathname } = useLocation();
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const on = () => setScrolled(window.scrollY > 12);
    on();
    window.addEventListener('scroll', on, { passive: true });
    return () => window.removeEventListener('scroll', on);
  }, []);
  useEffect(() => setOpen(false), [pathname]);

  const linkStyle = (active: boolean): React.CSSProperties => ({
    position: 'relative',
    padding: '8px 14px 4px',
    fontFamily: 'var(--font-display)',
    textTransform: 'uppercase',
    fontSize: 'clamp(22px, 2.3vw, 34px)',
    letterSpacing: '0.01em',
    lineHeight: 1,
    color: active ? '#fff' : 'rgba(255,255,255,0.86)',
    transition: 'color .25s',
  });

  return (
    <motion.header
      initial={false}
      style={{ position: 'sticky', top: 0, zIndex: 50, padding: '10px 0' }}
    >
      <nav
        className={scrolled ? 'glass glass--strong' : ''}
        style={{ maxWidth: 1360, margin: '0 auto', padding: scrolled ? '8px 26px' : '8px 40px', borderRadius: 26, display: 'flex', alignItems: 'center', gap: 24, transition: 'padding .4s var(--ease-out), background .4s', marginInline: scrolled ? 16 : 'auto' }}
      >
        <NavLink to="/" aria-label="Vortex home" style={{ display: 'block' }}>
          <motion.span data-vx-logo className="display" initial={false} animate={{ opacity: hidden ? 0 : 1 }} transition={{ duration: 0 }} style={{ display: 'block', fontSize: scrolled ? 56 : 'clamp(56px, 6vw, 96px)', lineHeight: 0.9, color: '#fff', transition: 'font-size .4s var(--ease-out)' }}>
            Vortex
          </motion.span>
        </NavLink>

        <div className="nav-links" style={{ display: 'flex', alignItems: 'center', gap: 2, marginLeft: 'clamp(12px, 6vw, 110px)', flex: 1 }}>
          {LINKS.map((l, i) => (
            <motion.div key={l.to} initial={false} animate={hidden ? { opacity: 0, y: -26, filter: 'blur(8px)' } : { opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: building ? 0.55 : 0, delay: building ? 0.05 + i * 0.09 : 0, ease: EASE }}>
            <NavLink to={l.to} end={l.end} style={({ isActive }) => linkStyle(isActive)}>
              {({ isActive }) => (
                <>
                  {isActive && (
                    <motion.span layoutId="nav-active" className="glass glass--crimson" transition={{ type: 'spring', stiffness: 420, damping: 34 }} style={{ position: 'absolute', inset: 0, borderRadius: 16, zIndex: -1 }} />
                  )}
                  <motion.span whileHover={{ y: -2 }} style={{ display: 'inline-block' }}>{l.label}</motion.span>
                </>
              )}
            </NavLink>
            </motion.div>
          ))}
          <motion.a initial={false} animate={hidden ? { opacity: 0, y: -26, filter: 'blur(8px)' } : { opacity: 1, y: 0, filter: 'blur(0px)' }} transition={{ duration: building ? 0.55 : 0, delay: building ? 0.05 + LINKS.length * 0.09 : 0, ease: EASE }} href={REPO_URL} target="_blank" rel="noreferrer noopener" style={{ ...linkStyle(false), display: 'inline-flex', alignItems: 'flex-start', gap: 2 }} title="Open the Vortex repository on GitHub (new tab)">
            <motion.span whileHover={{ y: -2 }} style={{ display: 'inline-block' }}>GitHub</motion.span>
            <ArrowUpRight size={16} style={{ opacity: 0.6, marginTop: 2 }} />
          </motion.a>
        </div>

        <motion.div className="nav-cta" initial={false} animate={hidden ? { opacity: 0, scale: 0.7, x: 40 } : { opacity: 1, scale: 1, x: 0 }} transition={building ? { type: 'spring', stiffness: 260, damping: 18, delay: 0.62 } : { duration: 0 }}>
          <GlassButton to="/new" variant="primary" icon={<Plus size={20} />}>New case</GlassButton>
        </motion.div>
        <motion.div className="nav-burger" style={{ marginLeft: 'auto' }} initial={false} animate={{ opacity: hidden ? 0 : 1 }} transition={{ duration: building ? 0.4 : 0, delay: building ? 0.3 : 0 }}>
          <GlassButton size="icon" ariaLabel={open ? 'Close menu' : 'Open menu'} onClick={() => setOpen((o) => !o)} icon={open ? <X size={20} /> : <Menu size={20} />} />
        </motion.div>
      </nav>

      <AnimatePresence>
        {open && (
          <Glass
            variant="strong"
            initial={{ opacity: 0, y: -14, scale: 0.97 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -10, scale: 0.97 }}
            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
            style={{ position: 'absolute', right: 16, left: 16, top: 84, padding: 14, display: 'grid', gap: 4 }}
            radius={22}
          >
            {[...LINKS, { to: '/new', label: 'New case', end: false }].map((l) => (
              <NavLink key={l.to} to={l.to} end={l.end} className="display" style={({ isActive }) => ({ fontSize: 34, padding: '8px 12px', borderRadius: 14, background: isActive ? 'rgba(149,33,52,0.35)' : 'transparent' })}>
                {l.label}
              </NavLink>
            ))}
            <a className="display" href={REPO_URL} target="_blank" rel="noreferrer noopener" style={{ fontSize: 34, padding: '8px 12px' }}>GitHub ↗</a>
          </Glass>
        )}
      </AnimatePresence>
      <style>{`
        .nav-burger { display: none; }
        @media (max-width: 900px) { .nav-links, .nav-cta { display: none !important; } .nav-burger { display: block; } }
      `}</style>
    </motion.header>
  );
}
