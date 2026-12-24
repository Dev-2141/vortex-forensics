import { useCallback, useEffect, useState } from 'react';
import { Server, ServerOff, RefreshCw, Pencil } from 'lucide-react';
import { apiBase, backendEnabled, DEFAULT_API, health, setApiBase, setBackendEnabled, type Health } from '../lib/backend';

/** Every check runs in this browser. A Vortex backend is an optional cross-check, off by default. */
export function BackendStatus({ compact = false }: { compact?: boolean }) {
  const [on, setOn] = useState(backendEnabled());
  if (!on) {
    return (
      <div className="glass glass--flat" style={{ borderRadius: 18, padding: compact ? '10px 14px' : '14px 18px', display: 'grid', gap: 6, fontSize: 13.5 }}>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <Server size={18} style={{ color: 'var(--real-glow)' }} />
          <span style={{ color: 'var(--real-glow)', fontWeight: 600 }}>Every check runs in this browser</span>
          <button className="label" onClick={() => { setBackendEnabled(true); setOn(true); }} style={{ background: 'none', border: 0, color: 'var(--text-faint)', cursor: 'pointer', marginLeft: 'auto' }}>Add a backend cross-check</button>
        </div>
        {!compact && <div className="dim" style={{ fontSize: 12.5 }}>The AI detector, region map and threat scan run here too. The photo never leaves this device.</div>}
      </div>
    );
  }
  return <BackendOn compact={compact} off={() => { setBackendEnabled(false); setOn(false); }} />;
}

function BackendOn({ compact, off }: { compact: boolean; off: () => void }) {
  const [base, setBase] = useState(apiBase());
  const [h, setH] = useState<Health | null | 'checking'>('checking');
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(base);

  const check = useCallback(async (url: string) => {
    setH('checking');
    setH(await health(url));
  }, []);

  useEffect(() => { check(base); }, [base, check]);

  const ok = h && h !== 'checking';
  const color = h === 'checking' ? 'var(--text-faint)' : ok ? 'var(--real-glow)' : 'var(--unclear)';
  const models = ok && h.deep_models ? Object.entries(h.deep_models).filter(([, on]) => on).map(([k]) => k) : [];

  return (
    <div className="glass glass--flat" style={{ borderRadius: 18, padding: compact ? '10px 14px' : '14px 18px', display: 'grid', gap: 8, fontSize: 13.5 }}>
      <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
        {ok ? <Server size={18} style={{ color }} /> : <ServerOff size={18} style={{ color }} />}
        <span style={{ color, fontWeight: 600 }}>
          {h === 'checking' ? 'Checking the Vortex backend…' : ok ? `Backend cross-check on · version ${h.version}` : 'Backend cross-check: not reachable'}
        </span>
        <span className="mono faint" style={{ fontSize: 12 }}>{base}</span>
        <button onClick={() => check(base)} aria-label="Check again" title="Check again" style={{ background: 'none', border: 0, color: 'var(--text-faint)', cursor: 'pointer', display: 'grid' }}><RefreshCw size={15} /></button>
        <button onClick={() => { setDraft(base); setEditing((e) => !e); }} aria-label="Change backend address" title="Change backend address" style={{ background: 'none', border: 0, color: 'var(--text-faint)', cursor: 'pointer', display: 'grid' }}><Pencil size={15} /></button>
        <button className="label" onClick={off} style={{ background: 'none', border: 0, color: 'var(--text-faint)', cursor: 'pointer', marginLeft: 'auto' }}>Turn off</button>
      </div>
      {!compact && (
        <div className="dim" style={{ fontSize: 12.5 }}>
          {ok
            ? `Its result is added to the AI detector and threat scan as a second opinion${models.length ? ` (${models.join(', ')})` : ''}. It adds about 15 to 40 seconds per image.`
            : h === 'checking'
              ? ' '
              : 'Every check still runs in this browser. To add the cross-check, start the backend (cd backend, then uvicorn vortex.app:app --port 8000).'}
        </div>
      )}
      {editing && (
        <form
          className="row"
          style={{ gap: 8, flexWrap: 'wrap' }}
          onSubmit={(e) => { e.preventDefault(); setApiBase(draft); setBase(apiBase()); setEditing(false); }}
        >
          <input value={draft} onChange={(e) => setDraft(e.target.value)} aria-label="Backend address" spellCheck={false} className="mono" style={{ flex: 1, minWidth: 220, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.15)', borderRadius: 10, color: 'inherit', padding: '6px 10px', fontSize: 12.5 }} />
          <button type="submit" className="label" style={{ background: 'none', border: 0, color: 'var(--crimson-300)', cursor: 'pointer' }}>Save</button>
          <button type="button" className="label" onClick={() => { setApiBase(DEFAULT_API); setBase(apiBase()); setEditing(false); }} style={{ background: 'none', border: 0, color: 'var(--text-faint)', cursor: 'pointer' }}>Reset</button>
        </form>
      )}
    </div>
  );
}
