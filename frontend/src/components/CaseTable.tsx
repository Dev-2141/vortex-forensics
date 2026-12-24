import { useNavigate } from 'react-router-dom';
import { motion } from 'framer-motion';
import type { CaseRecord } from '../lib/pipeline';
import { relativeDay } from '../lib/format';
import { VerdictBadge } from './VerdictBadge';

/** Case rows. Hover washes the row crimson; click or Enter opens the case. */
export function CaseTable({ cases, showThumb = false, loading = false }: { cases: CaseRecord[]; showThumb?: boolean; loading?: boolean }) {
  const nav = useNavigate();
  if (loading) {
    return (
      <div style={{ display: 'grid', gap: 12, padding: '8px 0' }}>
        {Array.from({ length: 5 }).map((_, i) => <div key={i} className="skeleton" style={{ height: 34 }} />)}
      </div>
    );
  }
  return (
    <div style={{ overflowX: 'auto' }}>
      <table className="vx-table">
        <thead>
          <tr>
            {showThumb && <th style={{ width: 70 }} />}
            <th>Case</th>
            <th>File</th>
            <th>Verdict</th>
            <th>Checked</th>
          </tr>
        </thead>
        <tbody>
          {cases.map((c, i) => (
            <motion.tr
              key={c.id}
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              transition={{ delay: i * 0.04, duration: 0.4 }}
              onClick={() => nav(`/cases/${c.id}`)}
              onKeyDown={(e) => { if (e.key === 'Enter') nav(`/cases/${c.id}`); }}
              tabIndex={0}
              aria-label={`Open case ${c.id}, ${c.fileName}`}
            >
              {showThumb && (
                <td>
                  <img src={c.thumb} alt="" style={{ width: 56, height: 40, objectFit: 'cover', borderRadius: 8, boxShadow: '0 0 0 1px rgba(255,255,255,0.12)' }} />
                </td>
              )}
              <td className="mono">{c.id}</td>
              <td>{c.fileName}</td>
              <td><VerdictBadge verdict={c.verdict} /></td>
              <td className="dim">{relativeDay(c.createdAt)}</td>
            </motion.tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
