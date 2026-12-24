import { lazy, Suspense, useCallback, useEffect, useState } from 'react';
import { HashRouter, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, MotionConfig } from 'framer-motion';
import { Background } from './components/Background';
import { NavBar } from './components/NavBar';
import { Splash, type IntroPhase } from './components/Splash';
import { ToastProvider } from './components/Toast';
import { VortexProvider } from './lib/store';
import Home from './pages/Home';
const Cases = lazy(() => import('./pages/Cases'));
const CaseDetail = lazy(() => import('./pages/CaseDetail'));
const NewCase = lazy(() => import('./pages/NewCase'));
const Reports = lazy(() => import('./pages/Reports'));
const ReportView = lazy(() => import('./pages/ReportView'));
const HowItWorks = lazy(() => import('./pages/HowItWorks'));
const AllMenu = lazy(() => import('./pages/AllMenu'));
import NotFound from './pages/NotFound';

function ScrollTop() {
  const { pathname } = useLocation();
  useEffect(() => { window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior }); }, [pathname]);
  return null;
}

function AnimatedRoutes() {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <Suspense key={location.pathname} fallback={<div className="page"><div className="skeleton" style={{ height: 420, marginTop: 30, borderRadius: 26 }} /></div>}>
      <Routes location={location} key={location.pathname}>
        <Route path="/" element={<Home />} />
        <Route path="/cases" element={<Cases />} />
        <Route path="/cases/:id" element={<CaseDetail />} />
        <Route path="/new" element={<NewCase />} />
        <Route path="/reports" element={<Reports />} />
        <Route path="/reports/:id" element={<ReportView />} />
        <Route path="/how-it-works" element={<HowItWorks />} />
        <Route path="/all" element={<AllMenu />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
      </Suspense>
    </AnimatePresence>
  );
}

const INTRO_KEY = 'vx.intro-seen';

export default function App() {
  const [phase, setPhase] = useState<IntroPhase>(() => {
    try { return sessionStorage.getItem(INTRO_KEY) === '1' ? 'done' : 'splash'; } catch { return 'splash'; }
  });
  const [entering] = useState(phase !== 'done');
  const remember = () => { try { sessionStorage.setItem(INTRO_KEY, '1'); } catch { /* storage blocked */ } };
  const fly = useCallback(() => setPhase((p) => (p === 'splash' ? 'fly' : p)), []);
  const landed = useCallback(() => { remember(); setPhase('build'); }, []);
  const skip = useCallback(() => { remember(); setPhase('done'); }, []);

  // The nav takes about 1.1 s to build in after the logo lands.
  useEffect(() => {
    if (phase === 'done') window.dispatchEvent(new Event('vx:intro-done'));
  }, [phase]);

  useEffect(() => {
    if (phase !== 'build') return;
    const t = setTimeout(() => setPhase('done'), 1150);
    return () => clearTimeout(t);
  }, [phase]);

  const showSplash = phase === 'splash' || phase === 'fly';
  return (
    <MotionConfig reducedMotion="user">
      <VortexProvider>
        <ToastProvider>
          <HashRouter>
            <ScrollTop />
            <Background entering={entering} />
            <AnimatePresence>{showSplash && <Splash key="splash" phase={phase} onFly={fly} onLanded={landed} onSkip={skip} />}</AnimatePresence>
            <div className="app-shell">
              <NavBar intro={phase} />
              {(phase === 'build' || phase === 'done') && <AnimatedRoutes />}
            </div>
          </HashRouter>
        </ToastProvider>
      </VortexProvider>
    </MotionConfig>
  );
}
