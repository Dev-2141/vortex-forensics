import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Search, Plus, SearchX } from 'lucide-react';
import { Page } from '../components/Motion';
import { Glass } from '../components/Glass';
import { GlassButton } from '../components/GlassButton';
import { Segmented } from '../components/Segmented';
import { CaseTable } from '../components/CaseTable';
import { HashListsView, TeamView, TimelineView } from '../components/CasesExtras';
import { useSearchParams } from 'react-router-dom';
import { useVortex } from '../lib/store';
import type { Verdict } from '../lib/checks';

type Filter = 'all' | Verdict;

export default function Cases() {
  const { cases, ready } = useVortex();
  const [params, setParams] = useSearchParams();
  const view = (['cases', 'timeline', 'lists', 'team'].includes(params.get('tab') ?? '') ? params.get('tab') : 'cases') as 'cases' | 'timeline' | 'lists' | 'team';
  const [q, setQ] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [sort, setSort] = useState<'new' | 'old'>('new');

  const counts = useMemo(() => ({
    all: cases.length,
    ai: cases.filter((c) => c.verdict === 'ai').length,
    fake: cases.filter((c) => c.verdict === 'fake').length,
    real: cases.filter((c) => c.verdict === 'real').length,
    unclear: cases.filter((c) => c.verdict === 'unclear').length,
  }), [cases]);

  const shown = useMemo(() => {
    const term = q.trim().toLowerCase();
    const list = cases.filter((c) =>
      (filter === 'all' || c.verdict === filter) &&
      (!term || c.id.includes(term) || c.fileName.toLowerCase().includes(term) || c.sha256.startsWith(term) || c.md5.startsWith(term)));
    return sort === 'new' ? list : [...list].reverse();
  }, [cases, q, filter, sort]);

  return (
    <Page>
      <div className="spread" style={{ flexWrap: 'wrap', margin: '20px 0 24px' }}>
        <div>
          <div className="eyebrow">Case files</div>
          <h1 className="display" style={{ fontSize: 'clamp(64px, 8vw, 112px)', margin: '6px 0 0' }}>Cases</h1>
        </div>
        <GlassButton variant="primary" to="/new" icon={<Plus size={20} />}>New case</GlassButton>
      </div>

      <div style={{ marginBottom: 16, overflowX: 'auto' }}>
        <Segmented label="Cases view" value={view} onChange={(v) => setParams(v === 'cases' ? {} : { tab: v })} options={[
          { value: 'cases', label: 'Cases', count: cases.length },
          { value: 'timeline', label: 'Timeline' },
          { value: 'lists', label: 'Known-file lists' },
          { value: 'team', label: 'Analysts & sharing' },
        ]} />
      </div>
      {view !== 'cases' ? (
        <Glass className="card-pad">{view === 'timeline' ? <TimelineView /> : view === 'lists' ? <HashListsView /> : <TeamView />}</Glass>
      ) : (
      <Glass className="card-pad" initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.5 }}>
        <div className="spread" style={{ flexWrap: 'wrap', marginBottom: 14 }}>
          <div style={{ position: 'relative', flex: '1 1 280px', maxWidth: 420 }}>
            <Search size={18} style={{ position: 'absolute', left: 16, top: 14, color: 'var(--text-faint)' }} />
            <input className="vx-input" placeholder="Search case, file name or hash" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search cases" />
          </div>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <Segmented
              label="Filter by verdict"
              value={filter}
              onChange={setFilter}
              options={[
                { value: 'all', label: 'All', count: counts.all },
                { value: 'ai', label: 'AI', count: counts.ai },
                { value: 'fake', label: 'Manipulated', count: counts.fake },
                { value: 'real', label: 'No signs', count: counts.real },
                { value: 'unclear', label: 'Inconclusive', count: counts.unclear },
              ]}
            />
            <Segmented label="Sort" value={sort} onChange={setSort} options={[{ value: 'new', label: 'Newest' }, { value: 'old', label: 'Oldest' }]} />
          </div>
        </div>
        <AnimatePresence mode="wait">
          {ready && shown.length === 0 ? (
            <motion.div key="empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} style={{ display: 'grid', justifyItems: 'center', gap: 10, padding: '50px 0' }}>
              <SearchX size={40} color="var(--crimson-400)" />
              <div className="display" style={{ fontSize: 30 }}>No cases match</div>
              <GlassButton size="sm" onClick={() => { setQ(''); setFilter('all'); }}>Clear filters</GlassButton>
            </motion.div>
          ) : (
            <motion.div key={filter + sort + q} initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
              <CaseTable cases={shown} showThumb loading={!ready} />
            </motion.div>
          )}
        </AnimatePresence>
      </Glass>
      )}
    </Page>
  );
}
