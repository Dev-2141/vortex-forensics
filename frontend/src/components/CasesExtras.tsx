/** The Cases page's other views: one timeline of every case, known-file lists, and working with other analysts. */
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { Download, FileUp, Trash2, UserRound } from 'lucide-react';
import { GlassButton } from './GlassButton';
import { useToast } from './Toast';
import { useVortex } from '../lib/store';
import { analystName, ANALYST } from '../lib/pipeline';
import { addHashSet, infoOf, loadHashSets, removeHashSet, type HashSetInfo, type HashSetKind } from '../lib/hashsets';
import { fullTime } from '../lib/format';
import { hamming, PHASH_SIMILAR } from '../lib/phash';

const Note = ({ children }: { children: React.ReactNode }) => <div className="dim" style={{ fontSize: 13.5 }}>{children}</div>;
const H3 = ({ children }: { children: React.ReactNode }) => <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)', margin: 0 }}>{children}</h3>;

/* ---------------- timeline ---------------- */

export function TimelineView() {
  const { cases } = useVortex();
  const [who, setWho] = useState('all');
  const [q, setQ] = useState('');
  const events = useMemo(() => cases.flatMap((c) => c.custody.map((e) => ({ c, e }))).sort((a, b) => b.e.time.localeCompare(a.e.time)), [cases]);
  const actors = useMemo(() => [...new Set(events.map((x) => x.e.actor))].sort(), [events]);
  const term = q.trim().toLowerCase();
  const shown = events.filter((x) => (who === 'all' || x.e.actor === who) && (!term || `${x.c.id} ${x.c.fileName} ${x.e.action} ${x.e.detail}`.toLowerCase().includes(term))).slice(0, 400);
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Note>Every custody entry of every case in this browser, newest first: who did what, to which file, and when. Each line is part of its case's hash chain.</Note>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10 }}>
        <input className="vx-input" style={{ maxWidth: 320, paddingLeft: 16 }} placeholder="Search actions, files or cases" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search the timeline" />
        <select className="vx-input" style={{ maxWidth: 260, paddingLeft: 16 }} value={who} onChange={(e) => setWho(e.target.value)} aria-label="Filter by analyst">
          <option value="all">Everyone ({actors.length})</option>
          {actors.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
      </div>
      <table className="vx-table">
        <thead><tr><th>Time</th><th>Who</th><th>Case</th><th>Action</th><th>Detail</th></tr></thead>
        <tbody>{shown.map(({ c, e }) => (
          <tr key={`${c.id}-${e.seq}`} style={{ cursor: 'default' }}>
            <td style={{ whiteSpace: 'nowrap' }}>{fullTime(e.time)}</td><td>{e.actor}</td>
            <td><Link to={`/cases/${c.id}`} style={{ color: 'var(--crimson-300)' }}>{c.id}</Link><div className="faint" style={{ fontSize: 12 }}>{c.fileName}</div></td>
            <td>{e.action}</td><td className="faint" style={{ fontSize: 12.5, wordBreak: 'break-word' }}>{e.detail.slice(0, 160)}</td>
          </tr>
        ))}</tbody>
      </table>
      {events.length > shown.length && <Note>Showing {shown.length} of {events.length} entries; search to narrow them down.</Note>}
    </div>
  );
}

/* ---------------- known-file lists ---------------- */

export function HashListsView() {
  const toast = useToast();
  const [sets, setSets] = useState<HashSetInfo[]>([]);
  const [kind, setKind] = useState<HashSetKind>('alert');
  const [busy, setBusy] = useState(false);
  useEffect(() => { loadHashSets().then((s) => setSets(s.map(infoOf))); }, []);
  const add = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      const info = await addHashSet(f.name.replace(/\.[^.]+$/, ''), kind, await f.text());
      setSets((s) => [...s, info]);
      toast(`${info.name}: ${(info.md5 + info.sha1 + info.sha256).toLocaleString()} hashes added`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <Note>Import lists of file hashes. Every new case is looked up in them when it is hashed, and a match goes into its custody log. A list is any text or CSV file: every MD5, SHA-1 and SHA-256 in it is read (a reference set such as the NIST NSRL, a company's stock photos, or hashes another investigator shared). Lists stay in this browser.</Note>
      <div className="row" style={{ flexWrap: 'wrap', gap: 10, alignItems: 'center' }}>
        <select className="vx-input" style={{ maxWidth: 300, paddingLeft: 16 }} value={kind} onChange={(e) => setKind(e.target.value as HashSetKind)} aria-label="Kind of list">
          <option value="alert">Files of interest (a match is flagged)</option>
          <option value="ignore">Known files to ignore (a match is noted)</option>
        </select>
        <span><GlassButton size="sm" variant="primary" icon={<FileUp size={15} />} loading={busy} onClick={(e) => ((e.currentTarget as HTMLElement).parentElement!.querySelector('input') as HTMLInputElement).click()}>Import a list</GlassButton><input type="file" accept=".txt,.csv,.tsv,.hash,.md5,.sha1,.sha256,text/plain,text/csv" hidden onChange={(e) => { add(e.target.files?.[0]); e.target.value = ''; }} /></span>
      </div>
      {sets.length === 0 ? <Note>No lists yet.</Note> : (
        <table className="vx-table"><thead><tr><th>List</th><th>Kind</th><th>MD5</th><th>SHA-1</th><th>SHA-256</th><th>Added</th><th /></tr></thead><tbody>
          {sets.map((s) => (
            <tr key={s.id} style={{ cursor: 'default' }}>
              <td>{s.name}</td><td style={{ color: s.kind === 'alert' ? 'var(--fake)' : undefined }}>{s.kind === 'alert' ? 'Of interest' : 'Ignore'}</td>
              <td>{s.md5.toLocaleString()}</td><td>{s.sha1.toLocaleString()}</td><td>{s.sha256.toLocaleString()}</td><td>{fullTime(s.addedAt)}</td>
              <td><GlassButton size="sm" variant="text" icon={<Trash2 size={15} />} ariaLabel={`Remove ${s.name}`} onClick={async () => { await removeHashSet(s.id); setSets((x) => x.filter((y) => y.id !== s.id)); }}>Remove</GlassButton></td>
            </tr>
          ))}
        </tbody></table>
      )}
    </div>
  );
}

/* ---------------- analysts ---------------- */

export function TeamView() {
  const toast = useToast();
  const nav = useNavigate();
  const { cases, addCase, nextId } = useVortex();
  const [name, setName] = useState(analystName() === ANALYST ? '' : analystName());
  const [busy, setBusy] = useState(false);
  const save = () => {
    try { localStorage.setItem('vx.analyst', name.trim()); } catch { /* blocked */ }
    toast(name.trim() ? `New entries will be signed ${name.trim()}` : 'Back to the default name');
  };
  const importFile = async (f?: File) => {
    if (!f) return;
    setBusy(true);
    try {
      const { readCaseFile, importedCase } = await import('../lib/casefile');
      const chk = await readCaseFile(await f.text());
      if (!chk.chainOk && !window.confirm(`The custody chain in this case file is broken at entry #${chk.brokenAt}: something in its log was changed after it was written. Import it anyway, with that noted?`)) return;
      if (chk.file.original && !chk.originalOk && !window.confirm('The original file inside does not match the case\'s SHA-256. Import it anyway, with that noted?')) return;
      const taken = cases.some((c) => c.id === chk.file.case.id);
      const c = await importedCase(chk, taken ? nextId() : chk.file.case.id, analystName());
      addCase(c);
      toast(`Case ${c.id} imported from ${chk.file.exportedBy}${chk.chainOk ? '; custody chain verified' : ''}`);
      nav(`/cases/${c.id}`);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };
  const groups = useMemo(() => {
    // pictures that appear in more than one case
    const withHash = cases.filter((c) => c.phash?.length);
    const seen = new Set<string>();
    const out: { ids: string[]; names: string[] }[] = [];
    for (const c of withHash) {
      if (seen.has(c.id)) continue;
      const g = withHash.filter((o) => o.id === c.id || Math.min(...o.phash!.map((t) => hamming(c.phash![0], t))) <= PHASH_SIMILAR);
      if (g.length > 1) { g.forEach((x) => seen.add(x.id)); out.push({ ids: g.map((x) => x.id), names: g.map((x) => x.fileName) }); }
    }
    return out;
  }, [cases]);
  return (
    <div style={{ display: 'grid', gap: 22 }}>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Your name</H3>
        <Note>Every custody entry you make (new cases, notes, reports, exports) carries this name. It is kept in this browser.</Note>
        <div className="row" style={{ gap: 10, flexWrap: 'wrap' }}>
          <input className="vx-input" style={{ maxWidth: 320, paddingLeft: 16 }} value={name} onChange={(e) => setName(e.target.value)} placeholder={ANALYST} aria-label="Analyst name" />
          <GlassButton size="sm" variant="primary" icon={<UserRound size={15} />} onClick={save}>Save name</GlassButton>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>Import a case from another analyst</H3>
        <Note>Open a case file another analyst exported (Notes & sharing on their case). Its custody chain is checked link by link, and an original file inside is checked against the case's SHA-256, before it is added here with your name on the import.</Note>
        <span><GlassButton size="sm" icon={<Download size={15} />} loading={busy} onClick={(e) => ((e.currentTarget as HTMLElement).parentElement!.querySelector('input') as HTMLInputElement).click()}>Import a case file</GlassButton><input type="file" accept=".json,application/json" hidden onChange={(e) => { importFile(e.target.files?.[0]); e.target.value = ''; }} /></span>
        <Note>Several analysts share work this way, one file at a time. Working on the same case at the same moment needs a shared server, which Vortex does not run.</Note>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <H3>The same picture in several cases</H3>
        {groups.length === 0 ? <Note>No picture appears in more than one case.</Note> : groups.map((g, i) => (
          <div key={i} className="glass glass--flat" style={{ borderRadius: 14, padding: '10px 14px', fontSize: 13.5 }}>
            {g.ids.map((id, k) => <span key={id}>{k ? ' · ' : ''}<Link to={`/cases/${id}`} style={{ color: 'var(--crimson-300)' }}>{id}</Link> <span className="faint">{g.names[k]}</span></span>)}
          </div>
        ))}
      </div>
    </div>
  );
}
