import { useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown, Cpu, Microscope, FileCode2, Fingerprint, ServerOff, Smartphone, MapPin, Clock, Search, ShieldQuestion } from 'lucide-react';
import { Glass } from './Glass';
import { Chip, StatusBadge, STATUS_COLOR, STRENGTH_COLOR } from './VerdictBadge';
import { checkDef, type CheckResult } from '../lib/checks';
import type { Analysis } from '../lib/analysis';
import { HEIF_ITEM_LABEL, ZIGZAG } from '../lib/container';
import { formatBytes } from '../lib/format';
import { checkMeasuredLine, measuredLine, pct, type BackendRun } from '../lib/backend';
import { LocalThreatPanel, TracePanel } from './InApp';
import { MEASURED } from '../lib/measured';

const FAMILY_ICON = { provenance: Fingerprint, file: FileCode2, pixel: Microscope, ai: Cpu, threat: ShieldQuestion } as const;
const RUNS_IN = { browser: 'Runs in this browser', tool: 'Analyst tool in this browser, run from the case page', backend: 'Runs on the Vortex backend', planned: 'Planned' } as const;

/* ---------------- one check, expandable ---------------- */
export function CheckCard({ r }: { r: CheckResult }) {
  const [open, setOpen] = useState(false);
  const d = checkDef(r.id);
  const Icon = FAMILY_ICON[d.family];
  const color = r.status === 'flag' && r.strength ? STRENGTH_COLOR[r.strength] : STATUS_COLOR[r.status];
  return (
    <Glass layout radius={20} interactive style={{ padding: 0, overflow: 'hidden', opacity: r.status === 'not-run' ? 0.72 : 1 }}>
      <button
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        style={{ width: '100%', display: 'grid', gridTemplateColumns: 'auto 1fr auto auto', gap: 14, alignItems: 'center', padding: '14px 18px', background: 'none', border: 0, cursor: 'pointer', textAlign: 'left', color: 'inherit' }}
      >
        <span style={{ color }}>{r.status === 'not-run' ? <ServerOff size={20} /> : <Icon size={20} />}</span>
        <span style={{ minWidth: 0 }}>
          <span className="display" style={{ fontSize: 23, display: 'block' }}>{d.name}</span>
          <span className="dim" style={{ fontSize: 13 }}>{r.summary}</span>
        </span>
        <StatusBadge status={r.status} strength={r.strength} />
        <motion.span animate={{ rotate: open ? 180 : 0 }} style={{ display: 'grid', color: 'var(--text-faint)' }}><ChevronDown size={18} /></motion.span>
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} transition={{ duration: 0.35, ease: [0.22, 1, 0.36, 1] }} style={{ overflow: 'hidden' }}>
            <div style={{ padding: '4px 18px 18px', display: 'grid', gap: 10, fontSize: 13.5 }}>
              <div><span className="faint">Looks for </span>{d.looksFor}</div>
              <div><span className="faint">Cannot tell you </span>{d.cannot}</div>
              {r.status !== 'not-run' && (
                <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4 }} className="mono">
                  {r.evidence.map((e, i) => <li key={i} style={{ fontSize: 12.5, wordBreak: 'break-word' }}>{e}</li>)}
                </ul>
              )}
              <div className="row" style={{ flexWrap: 'wrap', gap: 18, fontSize: 12.5 }}>
                <span><span className="faint">Method </span>{d.source}</span>
                <span><span className="faint">Error rate </span>{r.measured ?? MEASURED[r.id] ?? 'Not measured yet'}</span>
                <span><span className="faint">Where </span>{RUNS_IN[d.runsIn]}</span>
                {r.durationMs > 0 && <span><span className="faint">Took </span>{r.durationMs >= 2000 ? `${(r.durationMs / 1000).toFixed(1)} s` : `${Math.round(r.durationMs)} ms`}</span>}
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </Glass>
  );
}

/* ---------------- "which device took this" ---------------- */
const NOT_RECORDED = 'Not recorded in this file';
export function DeviceCard({ a }: { a: Analysis }) {
  const d = a.device;
  const j = a.structure.jpeg;
  const gaps = a.cameraGaps;
  const rows: [string, string | undefined, boolean?][] = [
    ['Camera make', d.make ?? NOT_RECORDED, !d.make], ['Camera model', d.model ?? NOT_RECORDED, !d.model],
    ['Lens', d.lens], ['Taken', d.taken ? `${d.taken}${d.offset ? ` (UTC${d.offset})` : ''}${d.takenFrom && d.takenFrom !== 'DateTimeOriginal' ? ` · from ${d.takenFrom}` : ''}` : NOT_RECORDED, !d.taken],
    ['Created', d.created !== d.taken ? d.created : undefined], ['Modified', d.modified],
    ['Location (GPS)', d.gps ? undefined : 'Not recorded. Phones save it only when location tagging is on in the camera app, and most sharing removes it.', !d.gps],
    ['Software', d.software], ['Host computer', d.hostComputer], ['Creator tool', d.creatorTool], ['Serial number', d.serial], ['Owner / artist', d.owner],
    ['Exposure', [d.exposure, d.aperture, d.iso && `ISO ${d.iso}`, d.focal].filter(Boolean).join(' · ') || undefined], ['Flash', d.flash],
    ['Size in EXIF', d.exifSize], ['Orientation', d.orientation], ['Colour', [d.colorSpace, a.structure.icc].filter(Boolean).join(' · ') || undefined],
    ['File format', a.structure.format === 'heif' ? `HEIC with ${a.structure.heif?.codec ?? 'HEVC'} pictures, decoded in the browser with libheif` : undefined],
  ];
  const shown = rows.filter(([, v]) => v);
  return (
    <Glass className="card-pad" style={{ display: 'grid', gap: 14 }}>
      <div className="row" style={{ gap: 12 }}>
        <Smartphone size={22} style={{ color: 'var(--crimson-300)' }} />
        <span className="label">Device and capture</span>
      </div>
      {d.device ? (
        <div className="display" style={{ fontSize: 'clamp(34px, 4vw, 52px)', lineHeight: 0.95 }}>{d.device}</div>
      ) : (
        <div>
          <div className="display" style={{ fontSize: 34, lineHeight: 1 }}>No camera recorded in this file</div>
          <div className="dim" style={{ fontSize: 13.5, marginTop: 6 }}>
            The file does not carry a camera make or model, so no tool can name the phone from it.
            {j && ` It was last saved ${j.standardTables ? `by a standard libjpeg-style encoder at quality ${j.quality}` : `with custom tables at quality about ${j.quality}`}, ${j.subsampling} colour, ${j.process}.`}
          </div>
        </div>
      )}
      {gaps && gaps.reasons.length > 0 && (
        <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6 }}>
          <span className="label" style={{ color: 'var(--unclear)' }}>Missing: {gaps.missing.join(', ')}. Likely reasons</span>
          <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 13 }}>{gaps.reasons.map((r, i) => <li key={i}>{r}</li>)}</ul>
        </div>
      )}
      {shown.length > 0 && (
        <table className="vx-table"><tbody>
          {shown.map(([k, v, missing]) => <tr key={k} style={{ cursor: 'default' }}><td className="faint" style={{ width: 150 }}>{k}</td><td style={{ wordBreak: 'break-word', color: missing ? 'var(--text-faint)' : undefined, fontStyle: missing ? 'italic' : undefined }}>{v}</td></tr>)}
        </tbody></table>
      )}
      {d.gps && (
        <div className="row" style={{ gap: 10, fontSize: 13.5, flexWrap: 'wrap' }}>
          <MapPin size={16} style={{ color: 'var(--crimson-300)' }} />
          <span className="mono">{d.gps.lat.toFixed(6)}, {d.gps.lon.toFixed(6)}{d.gps.alt !== undefined ? ` · ${Math.round(d.gps.alt)} m` : ''}</span>
          <a href={`https://www.openstreetmap.org/?mlat=${d.gps.lat}&mlon=${d.gps.lon}#map=16/${d.gps.lat}/${d.gps.lon}`} target="_blank" rel="noreferrer noopener" style={{ color: 'var(--crimson-300)' }}>Open in OpenStreetMap ↗</a>
        </div>
      )}
      {d.history.length > 0 && (
        <div style={{ display: 'grid', gap: 6 }}>
          <div className="row" style={{ gap: 8 }}><Clock size={15} /><span className="label">Edit history (XMP)</span></div>
          <ol className="mono" style={{ margin: 0, paddingLeft: 20, fontSize: 12 }}>{d.history.map((h, i) => <li key={i}>{h}</li>)}</ol>
        </div>
      )}
    </Glass>
  );
}

/* ---------------- backend placeholder ---------------- */
export function BackendState({ title, body, note }: { title: string; body: string; note?: string }) {
  return (
    <div className="glass glass--flat" style={{ borderRadius: 18, padding: '16px 18px', display: 'grid', gridTemplateColumns: 'auto 1fr', gap: 14, alignItems: 'start', borderStyle: 'dashed' }}>
      <ServerOff size={22} style={{ color: 'var(--text-faint)', marginTop: 2 }} />
      <div>
        <div className="display" style={{ fontSize: 22 }}>{title}</div>
        <div className="dim" style={{ fontSize: 13.5 }}>{body}</div>
        <div style={{ marginTop: 8 }}><Chip color="rgba(255,255,255,0.5)">Not run</Chip></div>
        {note && <div className="faint" style={{ fontSize: 12.5, marginTop: 6 }}>{note}.</div>}
      </div>
    </div>
  );
}

/* ---------------- provenance ---------------- */
export function ProvenancePanel({ a, run, note, preview }: { a: Analysis; run?: BackendRun; note?: string; preview?: string }) {
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div style={{ display: 'grid', gap: 10 }}>
        <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Labels found in the file</h3>
        {a.markers.length === 0 ? (
          <div className="dim" style={{ fontSize: 14 }}>
            No AI label, IPTC source type, content credential or editing tool is recorded in this file. Most apps remove these when an image is shared or screenshotted, so this does not show the image is genuine.
          </div>
        ) : (
          a.markers.map((m, i) => (
            <div key={i} className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6 }}>
              <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
                <span style={{ fontWeight: 600 }}>{m.label}</span>
                <span className="row" style={{ gap: 6 }}>
                  <Chip color={m.kind.startsWith('ai') ? 'var(--ai)' : m.kind === 'edited' ? 'var(--unclear)' : 'rgba(255,255,255,0.6)'}>{m.kind.replace('-', ' ')}</Chip>
                  <Chip color={STRENGTH_COLOR[m.strength]}>{m.strength}</Chip>
                </span>
              </div>
              <div className="faint" style={{ fontSize: 12.5 }}>{m.where}{m.offset !== undefined && <span className="mono"> · offset 0x{m.offset.toString(16)}</span>}</div>
              {m.context && <div className="mono" style={{ fontSize: 12, wordBreak: 'break-word', color: 'var(--text-dim)' }}>{m.context}</div>}
            </div>
          ))
        )}
      </div>
      {a.c2pa && a.c2pa.manifests.length > 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Content credentials (C2PA)</h3>
          <C2paValidity v={a.c2paValidation} />
          {a.c2pa.manifests.map((m, i) => (
            <div key={i} className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6, fontSize: 13.5 }}>
              <div className="mono faint" style={{ fontSize: 11.5, wordBreak: 'break-all' }}>{m.label}{m === a.c2pa!.active ? ' · active manifest' : ''}</div>
              {m.claimGenerator && <div><span className="faint">Written by </span>{m.claimGenerator}</div>}
              {m.signers.length > 0 && <div><span className="faint">Certificate names </span>{m.signers.join(', ')}</div>}
              {m.title && <div><span className="faint">Title </span>{m.title} {m.format && <span className="faint">({m.format})</span>}</div>}
              {m.actions.length > 0 && <div><span className="faint">Actions </span>{m.actions.map((x) => `${x.action.replace('c2pa.', '')}${x.digitalSourceType ? ` [${x.digitalSourceType.split('/').pop()}]` : ''}${x.softwareAgent ? ` by ${x.softwareAgent}` : ''}`).join(' → ')}</div>}
              {m.ingredients.length > 0 && <div><span className="faint">Ingredients </span>{m.ingredients.join(', ')}</div>}
              <div className="faint" style={{ fontSize: 12 }}>{m.assertions.length} assertions: {m.assertions.slice(0, 8).join(', ')}{m.assertions.length > 8 ? '…' : ''}</div>
            </div>
          ))}
        </div>
      )}
      {a.visibleLabels && <VisibleLabels v={a.visibleLabels} />}
      {a.watermark && <InvisibleWatermark w={a.watermark} />}
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>AI analysis of the pixels</h3>
      {a.trace ? <TracePanel a={a} preview={preview} /> : run ? <AiPanel run={run} preview={preview} /> : (
        <BackendState title="AI image detector and region map" body="Vortex TraceNet reads every pixel and marks which parts were made or changed by AI. It did not run for this case." note={note} />
      )}
      {a.trace && run && (
        <details>
          <summary className="dim" style={{ cursor: 'pointer', fontSize: 13 }}>Cross-check from the Vortex backend</summary>
          <div style={{ marginTop: 12 }}><AiPanel run={run} preview={preview} /></div>
        </details>
      )}
    </div>
  );
}

/* ---------------- searchable metadata tree ---------------- */
export function MetadataPanel({ a }: { a: Analysis }) {
  const [q, setQ] = useState('');
  const [raw, setRaw] = useState(false);
  const groups = useMemo(() => {
    const s = q.trim().toLowerCase();
    return Object.entries(a.groups).map(([g, kv]) => [g, Object.entries(kv).filter(([k, v]) => !s || k.toLowerCase().includes(s) || v.toLowerCase().includes(s))] as const).filter(([, kv]) => kv.length);
  }, [a.groups, q]);
  if (a.fieldCount === 0) return (
    <div style={{ padding: '18px 0', display: 'grid', gap: 8 }}>
      <div className="display" style={{ fontSize: 26 }}>This file has no metadata</div>
      <div className="dim" style={{ fontSize: 13.5 }}>No EXIF, XMP, IPTC or ICC block was found when every byte of the file was read, so there is nothing to list here. Why that usually happens:</div>
      <ul className="dim" style={{ margin: 0, paddingLeft: 18, fontSize: 13.5, display: 'grid', gap: 4 }}>{(a.cameraGaps?.reasons ?? ['It was re-saved by an app or website that removes metadata.']).map((r, i) => <li key={i}>{r}</li>)}</ul>
    </div>
  );
  return (
    <div style={{ display: 'grid', gap: 14 }}>
      <label className="glass glass--flat" style={{ display: 'flex', alignItems: 'center', gap: 10, borderRadius: 999, padding: '8px 16px', maxWidth: 420 }}>
        <Search size={16} style={{ opacity: 0.6 }} />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${a.fieldCount} fields`} aria-label="Search metadata" style={{ background: 'none', border: 0, outline: 'none', color: 'inherit', flex: 1, fontSize: 14 }} />
      </label>
      {groups.map(([g, kv]) => (
        <details key={g} open className="glass glass--flat" style={{ borderRadius: 16, padding: '10px 16px' }}>
          <summary className="display" style={{ fontSize: 21, cursor: 'pointer' }}>{g} <span className="faint" style={{ fontSize: 16 }}>{kv.length}</span></summary>
          <table className="vx-table" style={{ marginTop: 6 }}><tbody>
            {kv.map(([k, v]) => <tr key={k} style={{ cursor: 'default' }}><td className="faint mono" style={{ width: 220, fontSize: 12 }}>{k}</td><td style={{ wordBreak: 'break-word', fontSize: 13 }}>{v}</td></tr>)}
          </tbody></table>
        </details>
      ))}
      {a.xmpRaw && (
        <div>
          <button className="label" onClick={() => setRaw((r) => !r)} style={{ background: 'none', border: 0, color: 'var(--crimson-300)', cursor: 'pointer', padding: 0 }}>{raw ? 'Hide' : 'Show'} raw XMP packet</button>
          {raw && <pre className="mono glass glass--flat" style={{ borderRadius: 14, padding: 14, maxHeight: 360, overflow: 'auto', whiteSpace: 'pre-wrap', wordBreak: 'break-all', fontSize: 11.5 }}>{a.xmpRaw}</pre>}
        </div>
      )}
    </div>
  );
}

/* ---------------- file structure (Autopsy / JPEGsnoop style) ---------------- */
function QuantGrid({ values }: { values: number[] }) {
  const nat = new Array(64);
  values.forEach((v, i) => { nat[ZIGZAG[i]] = v; });
  const max = Math.max(...nat);
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(8, 1fr)', gap: 2, width: 'min(100%, 260px)' }}>
      {nat.map((v: number, i: number) => (
        <div key={i} className="mono" style={{ aspectRatio: '1', display: 'grid', placeItems: 'center', fontSize: 10, borderRadius: 4, background: `rgba(149,33,52,${0.12 + 0.8 * (v / max)})` }}>{v}</div>
      ))}
    </div>
  );
}

export function StructurePanel({ a, run, note }: { a: Analysis; run?: BackendRun; note?: string }) {
  const s = a.structure;
  const j = s.jpeg;
  const facts: [string, string][] = [
    ['Format', s.format.toUpperCase()], ['Size', `${formatBytes(s.size)} (${s.size.toLocaleString()} bytes)`],
    ...(j ? ([
      ['Frame', `${j.width}×${j.height} · ${j.process}`], ['Colour sampling', `${j.subsampling} · ${j.components.length} components`],
      ['Save quality', `≈${j.quality} (${j.standardTables ? 'standard IJG tables, as libjpeg and most apps use' : 'custom tables, as cameras and editors use'})`],
      ['Huffman tables', j.huffman], ['Scans', String(j.scans)], ...(j.restartInterval ? [['Restart interval', String(j.restartInterval)]] : []), ...(j.jfif ? [['JFIF version', j.jfif]] : []),
      ...(j.comments.length ? [['Comment', j.comments.join(' | ').slice(0, 200)]] : []),
    ] as [string, string][]) : []),
    ...(s.heif ? ([
      ['Brands', `${s.heif.majorBrand} · compatible ${s.heif.brands.join(', ')}`], ['Picture codec', s.heif.codec],
      ['Primary picture', s.heif.tiles ? `grid of ${s.heif.tiles} tiles (item ${s.heif.primaryItem})` : `item ${s.heif.primaryItem ?? '?'}`],
      ['Items', s.heif.items.length ? Object.entries(s.heif.items.reduce<Record<string, number>>((acc, i) => ({ ...acc, [i.type]: (acc[i.type] ?? 0) + 1 }), {})).map(([k, n]) => `${n} × ${HEIF_ITEM_LABEL[k] ?? k}`).join(' · ') : 'none'],
      ['EXIF / XMP', `${s.heif.hasExif ? 'EXIF item present' : 'no EXIF item'} · ${s.heif.hasXmp ? 'XMP item present' : 'no XMP item'}`],
      ['Extras', [s.heif.hasThumbnail && 'thumbnail', s.heif.hasDepth && 'depth or auxiliary image', s.heif.hasGainMap && 'HDR gain map'].filter(Boolean).join(' · ') || 'none'],
      ['Quantisation tables', 'Not applicable: HEIC pictures are HEVC-coded, not JPEG'],
    ] as [string, string][]) : []),
    ...(s.icc ? [['ICC profile', s.icc] as [string, string]] : []),
    ...(a.grid ? [['8 × 8 grid', `column phase ${a.grid.phase[0]}, row phase ${a.grid.phase[1]} · stands out ${a.grid.gridStrength.toFixed(2)}×${a.grid.adq && a.grid.adq.periodic >= 2 ? ` · saved twice on this grid (${a.grid.adq.periodic} frequencies show it)` : ''}`] as [string, string]] : []),
    ...(s.pngTextKeys.length ? [['PNG text keys', s.pngTextKeys.join(', ')] as [string, string]] : []),
  ];
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <table className="vx-table"><tbody>{facts.map(([k, v]) => <tr key={k} style={{ cursor: 'default' }}><td className="faint" style={{ width: 170 }}>{k}</td><td>{v}</td></tr>)}</tbody></table>
      {s.warnings.map((w, i) => <div key={i} style={{ color: 'var(--unclear)', fontSize: 13.5 }}>{w}</div>)}
      {s.trailing && <div className="glass glass--flat" style={{ borderRadius: 14, padding: '12px 16px', fontSize: 13.5 }}><b>{s.trailing.length.toLocaleString()} bytes after the end of the image</b> at offset <span className="mono">0x{s.trailing.offset.toString(16)}</span>: {s.trailing.kind}.</div>}
      {j && j.tables.length > 0 && (
        <div style={{ display: 'grid', gap: 8 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Encoder signature database</h3>
          {j.standardTables ? (
            <div className="dim" style={{ fontSize: 13.5 }}>Standard IJG tables at quality {j.quality}: written by libjpeg and nearly every app, editor and web service, so they name no camera.</div>
          ) : a.encoder?.seen.length ? (
            <>
              <div className="dim" style={{ fontSize: 13.5 }}>These exact tables were seen in {a.encoder.seen.reduce((n, x) => n + x.files, 0)} of the {a.encoder.dbFiles} reference camera files. Makers share tables, so a match names the cameras that use them, not the camera that took this file.</div>
              <table className="vx-table"><thead><tr><th>Make</th><th>Model</th><th>Software</th><th>Files</th></tr></thead><tbody>
                {a.encoder.seen.slice(0, 12).map((x, i) => <tr key={i} style={{ cursor: 'default' }}><td>{x.make}</td><td>{x.model}</td><td className="faint">{x.software || '—'}</td><td>{x.files}</td></tr>)}
              </tbody></table>
            </>
          ) : (
            <div className="dim" style={{ fontSize: 13.5 }}>Not among the {a.encoder?.dbTables ?? 171} camera table sets in the database ({a.encoder?.dbFiles ?? 420} reference files). Many phones compute new tables for every photo, so no match is common.</div>
          )}
        </div>
      )}
      {j && j.tables.length > 0 && (
        <div style={{ display: 'grid', gap: 10 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Quantisation tables</h3>
          <div className="dim" style={{ fontSize: 13 }}>The step sizes the encoder used for each 8×8 frequency. Cameras, phones, apps and editors each use their own tables, so these identify the last program that saved the file.</div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 24, alignItems: 'flex-start' }}>
            {j.tables.map((t, i) => (
              <div key={i} style={{ display: 'grid', gap: 6 }}>
                <span className="faint" style={{ fontSize: 12.5 }}>Table {t.index} ({t.index === 0 ? 'brightness' : 'colour'}) · quality ≈{t.quality} · {Math.round(t.standardMatch * 100)}% standard</span>
                <QuantGrid values={t.values} />
              </div>
            ))}
          </div>
        </div>
      )}
      <div style={{ display: 'grid', gap: 10 }}>
        <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Segments</h3>
        <div style={{ overflowX: 'auto' }}>
          <table className="vx-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Offset</th><th>Length</th><th>Marker</th><th>Content</th></tr></thead>
            <tbody>{s.segments.map((g, i) => <tr key={i} style={{ cursor: 'default' }}><td className="mono">0x{g.offset.toString(16).padStart(6, '0')}</td><td className="mono">{g.length.toLocaleString()}</td><td className="display" style={{ fontSize: 18 }}>{g.name}</td><td style={{ fontSize: 13 }}>{g.label}{g.id && g.id !== g.label ? <span className="faint mono"> · {g.id.slice(0, 48)}</span> : null}</td></tr>)}</tbody>
          </table>
        </div>
      </div>
      <div style={{ display: 'grid', gap: 10 }}>
        <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>First 512 bytes</h3>
        <pre className="mono glass glass--flat" style={{ borderRadius: 14, padding: 14, overflowX: 'auto', fontSize: 11.5, lineHeight: 1.5, margin: 0 }}>{s.headHex.join('\n')}</pre>
      </div>
      {a.threats ? <LocalThreatPanel t={a.threats} /> : run ? <ThreatPanel run={run} /> : <BackendState title="Hidden-threat scan" body="Steganography tests, embedded payloads and parser-exploit patterns across the whole file. It did not run for this case." note={note} />}
    </div>
  );
}

/* ---------------- media processing (pixel level) ---------------- */
function MapFigure({ src, alt, caption }: { src?: string; alt: string; caption: string }) {
  if (!src) return null;
  return (
    <figure style={{ margin: 0, display: 'grid', gap: 6 }}>
      <img src={src} alt={alt} style={{ width: '100%', borderRadius: 14, background: '#000', maxHeight: 380, objectFit: 'contain' }} />
      <figcaption className="faint" style={{ fontSize: 12.5 }}>{caption}</figcaption>
    </figure>
  );
}

function GhostChart({ curve, dips }: { curve: { q: number; d: number }[]; dips: number[] }) {
  const W = 420, H = 150, P = 26;
  const max = Math.max(...curve.map((c) => c.d), 1);
  const x = (q: number) => P + ((q - 30) / 70) * (W - P * 2);
  const y = (d: number) => H - P - (d / max) * (H - P * 2);
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 520 }} role="img" aria-label="Re-save error by JPEG quality">
      <line x1={P} y1={H - P} x2={W - P} y2={H - P} stroke="rgba(255,255,255,0.15)" />
      {[30, 50, 70, 90, 100].map((q) => <text key={q} x={x(q)} y={H - 8} fill="rgba(255,255,255,0.45)" fontSize="10" textAnchor="middle">{q}</text>)}
      <polyline fill="none" stroke="var(--crimson-300)" strokeWidth="2" points={curve.map((c) => `${x(c.q)},${y(c.d)}`).join(' ')} />
      {curve.map((c) => <circle key={c.q} cx={x(c.q)} cy={y(c.d)} r={dips.includes(c.q) ? 5 : 2.5} fill={dips.includes(c.q) ? 'var(--unclear)' : 'var(--crimson-300)'} />)}
      <text x={P} y={14} fill="rgba(255,255,255,0.45)" fontSize="10">error after re-saving at quality →</text>
    </svg>
  );
}

function HistChart({ h }: { h: NonNullable<Analysis['hist']> }) {
  const W = 512, H = 150;
  const max = Math.max(...h.r.slice(1, 255), ...h.g.slice(1, 255), ...h.b.slice(1, 255), 1);
  const path = (arr: number[]) => arr.map((v, i) => `${i === 0 ? 'M' : 'L'}${(i / 255) * W},${H - Math.min(1, v / max) * (H - 4)}`).join('') + `L${W},${H}L0,${H}Z`;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', maxWidth: 560, background: 'rgba(0,0,0,0.35)', borderRadius: 12 }} role="img" aria-label="RGB histogram">
      <path d={path(h.r)} fill="rgba(255,77,103,0.35)" style={{ mixBlendMode: 'screen' }} />
      <path d={path(h.g)} fill="rgba(143,211,189,0.35)" style={{ mixBlendMode: 'screen' }} />
      <path d={path(h.b)} fill="rgba(120,150,255,0.35)" style={{ mixBlendMode: 'screen' }} />
    </svg>
  );
}

export function PixelPanel({ a, results }: { a: Analysis; results: CheckResult[] }) {
  const r = (id: string) => results.find((x) => x.id === id);
  const Block = ({ id, children }: { id: string; children: React.ReactNode }) => {
    const res = r(id);
    return (
      <Glass className="card-pad" radius={22} style={{ display: 'grid', gap: 12, alignContent: 'start' }}>
        <div className="spread" style={{ gap: 10, flexWrap: 'wrap' }}>
          <span className="display" style={{ fontSize: 26 }}>{checkDef(id).name}</span>
          {res && <StatusBadge status={res.status} strength={res.strength} />}
        </div>
        {res && <div className="dim" style={{ fontSize: 13.5 }}>{res.summary}</div>}
        {children}
        {res && res.status !== 'not-run' && <ul className="mono" style={{ margin: 0, paddingLeft: 18, fontSize: 12 }}>{res.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>}
      </Glass>
    );
  };
  return (
    <div style={{ display: 'grid', gap: 16 }}>
      <div className="dim" style={{ fontSize: 13.5 }}>Every picture below was computed from this file's pixels in your browser. Brighter crimson means a stronger response.</div>
      <div className="pix-grid" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 16 }}>
        <Block id="ela"><MapFigure src={a.maps.ela} alt="Error level map" caption="Difference after re-saving at quality 90, amplified 18×. Look for one area that glows unlike similar surfaces." /></Block>
        <Block id="ghost">
          {a.ghost && <GhostChart curve={a.ghost.curve} dips={a.ghost.dips} />}
          <MapFigure src={a.maps.ghost} alt="JPEG ghost map" caption="Blocks whose best re-save quality differs from the rest are lit." />
        </Block>
        <Block id="noise"><MapFigure src={a.maps.noise} alt="Noise residual" caption="High-pass residual. Camera noise looks like even grain; pasted or AI-filled areas often look smooth or blotchy." /></Block>
        <Block id="spectrum"><MapFigure src={a.maps.spectrum} alt="Frequency spectrum" caption="Log magnitude spectrum of a native-resolution crop. Bright dots in a regular grid mean periodic resampling." /></Block>
        <Block id="copy-move"><MapFigure src={a.maps.clone} alt="Clone map" caption="Matching block pairs. Each colour is one copy direction." /></Block>
        <Block id="histogram">{a.hist && <HistChart h={a.hist} />}</Block>
        <Block id="thumbnail"><MapFigure src={a.maps.thumb} alt="Embedded thumbnail" caption={`Thumbnail stored inside the EXIF block (${a.thumb?.size}).`} /></Block>
      </div>
    </div>
  );
}

/* ---------------- AI analysis from the Vortex backend ---------------- */
const LABEL_TEXT: Record<string, string> = {
  ai_declared: 'Labelled as AI',
  ai_or_edited: 'AI generation or editing detected',
  no_ai_traces: 'No AI traces found',
  inconclusive: 'Needs a closer look',
  not_an_image: 'Pixels could not be read',
};
const LABEL_COLOR: Record<string, string> = { ai_declared: 'var(--ai)', ai_or_edited: 'var(--ai)', no_ai_traces: 'var(--real-glow)', inconclusive: 'var(--unclear)', not_an_image: 'rgba(255,255,255,0.6)' };

export function RegionOverlay({ preview, overlay, alt }: { preview?: string; overlay?: string; alt: string }) {
  if (!preview || !overlay) return null;
  return (
    <div style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#000' }}>
      <img src={preview} alt="" style={{ width: '100%', display: 'block' }} />
      <img src={overlay} alt={alt} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }} />
    </div>
  );
}

export function ProbabilityBar({ p, lo, hi }: { p: number; lo?: number; hi?: number }) {
  return (
    <div style={{ display: 'grid', gap: 4 }}>
      <div style={{ position: 'relative', height: 10, borderRadius: 10, background: 'linear-gradient(90deg, rgba(143,211,189,0.35), rgba(233,168,91,0.35) 50%, rgba(214,140,255,0.45))' }}>
        {lo !== undefined && <span title="No AI below this" style={{ position: 'absolute', left: `${lo * 100}%`, top: -3, bottom: -3, width: 2, background: 'rgba(255,255,255,0.6)' }} />}
        {hi !== undefined && <span title="AI above this" style={{ position: 'absolute', left: `${hi * 100}%`, top: -3, bottom: -3, width: 2, background: 'rgba(255,255,255,0.6)' }} />}
        <span style={{ position: 'absolute', left: `calc(${p * 100}% - 7px)`, top: -2, width: 14, height: 14, borderRadius: 14, background: '#fff', boxShadow: '0 0 10px #fff' }} />
      </div>
      <div className="spread faint" style={{ fontSize: 11.5 }}>
        <span>0% · no AI traces{lo !== undefined ? ` below ${pct(lo)}` : ''}</span>
        <span>{hi !== undefined ? `AI above ${pct(hi)} · ` : ''}100%</span>
      </div>
    </div>
  );
}

export function AiPanel({ run, preview }: { run: BackendRun; preview?: string }) {
  const r = run.report;
  const v = r.verdict;
  const g = r.regions;
  const models = r.checks.filter((c) => c.category === 'ai_model');
  const wm = r.checks.find((c) => c.id === 'watermark');
  const wmText = ((wm?.details?.text_found as ({ text: string } | string)[] | undefined) ?? []).map((t) => (typeof t === 'string' ? t : t.text));
  const m = measuredLine(v.measured);
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <Glass className="card-pad" radius={22} style={{ display: 'grid', gap: 12, borderColor: LABEL_COLOR[v.label] }}>
        <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
          <span className="display" style={{ fontSize: 32, color: LABEL_COLOR[v.label] }}>{LABEL_TEXT[v.label] ?? v.label}</span>
          {v.probability_ai_or_edited !== null && <span className="display" style={{ fontSize: 32 }}>{pct(v.probability_ai_or_edited, 1)}</span>}
        </div>
        <div className="dim" style={{ fontSize: 14 }}>{v.headline}</div>
        {v.probability_ai_or_edited !== null && <ProbabilityBar p={v.probability_ai_or_edited} lo={v.thresholds?.no_ai_below} hi={v.thresholds?.ai_above} />}
        {v.reasons.length > 0 && <ul style={{ margin: 0, paddingLeft: 18, display: 'grid', gap: 4, fontSize: 13.5 }}>{v.reasons.map((x, i) => <li key={i}>{x}</li>)}</ul>}
        {v.caveats.map((x, i) => <div key={i} style={{ color: 'var(--unclear)', fontSize: 13 }}>{x}</div>)}
        {m && <div className="faint" style={{ fontSize: 12.5 }}>{m}</div>}
      </Glass>

      {g && (
        <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18 }}>
          <figure style={{ margin: 0, display: 'grid', gap: 8 }}>
            <RegionOverlay preview={preview} overlay={run.maps.regions} alt="AI region map" />
            <figcaption style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>
              <span className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
                <span><span style={{ color: 'var(--fake)' }}>■</span> AI-made or edited {pct(g.ai_or_edited_fraction, 1)}</span>
                <span><span style={{ color: 'var(--real-glow)' }}>■</span> Camera {pct(g.original_fraction, 1)}</span>
                <span><span style={{ color: 'var(--unclear)' }}>■</span> Uncertain {pct(g.uncertain_fraction, 1)}</span>
              </span>
              {g.suppressed_because_image_looks_original && <span className="faint">Nothing is painted red, because the verdict found no AI traces.</span>}
              {g.red_held_back_because_verdict_is_mixed && <span className="faint">Suspect areas are yellow, not red, because the verdict is mixed.</span>}
            </figcaption>
          </figure>
          {run.maps.tracenet && (
            <figure style={{ margin: 0, display: 'grid', gap: 8 }}>
              <RegionOverlay preview={preview} overlay={run.maps.tracenet} alt="Vortex TraceNet heat map" />
              <figcaption className="faint" style={{ fontSize: 12.5 }}>Vortex TraceNet heat map: bright areas carry the high-frequency traces that AI inpainting leaves. Shown for the analyst whatever the verdict.</figcaption>
            </figure>
          )}
        </div>
      )}
      {g && g.regions.length > 0 && (
        <table className="vx-table"><thead><tr><th>Area</th><th>Status</th><th>Share</th><th>Position (x, y, w × h px)</th><th>Mean probability</th></tr></thead><tbody>
          {g.regions.map((x, i) => (
            <tr key={i} style={{ cursor: 'default' }}>
              <td>{i + 1}</td>
              <td style={{ color: x.status === 'possible' ? 'var(--unclear)' : 'var(--fake)' }}>{x.status === 'possible' ? 'Possible' : 'AI-made or edited'}</td>
              <td>{pct(x.area_fraction, 1)}</td>
              <td className="mono" style={{ fontSize: 12 }}>{x.bbox[0]}, {x.bbox[1]}, {x.bbox[2]} × {x.bbox[3]}</td>
              <td>{pct(x.mean_probability)}</td>
            </tr>
          ))}
        </tbody></table>
      )}

      <div style={{ display: 'grid', gap: 8 }}>
        <span className="label">Models and detectors</span>
        <div style={{ overflowX: 'auto' }}>
          <table className="vx-table" style={{ minWidth: 560 }}>
            <thead><tr><th>Model</th><th>Result</th><th>Score</th><th>Measured</th></tr></thead>
            <tbody>
              {models.map((c) => (
                <tr key={c.id} style={{ cursor: 'default' }}>
                  <td>{c.name}<div className="faint" style={{ fontSize: 12 }}>{c.summary}</div></td>
                  <td style={{ textTransform: 'capitalize' }}>{c.status.replace('_', ' ')}</td>
                  <td className="mono">{c.score === null ? '—' : c.score.toFixed(2)}</td>
                  <td className="faint" style={{ fontSize: 12 }}>{checkMeasuredLine(c.measured) ?? '—'}{c.measured?.status_rule?.includes('weak') ? ' · weak, never counted as a flag' : ''}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
      {wm && (
        <div className="dim" style={{ fontSize: 13 }}>
          <span className="faint">Visible text read on the picture (OCR) </span>
          {wmText.length ? wmText.join(' · ') : 'none'}{wm.status === 'flag' ? ' · an AI label was found' : ''}
        </div>
      )}
      <div className="mono faint" style={{ fontSize: 11.5 }}>Analysis {r.id} · backend version {r.version} · {(r.runtime_ms / 1000).toFixed(1)} s · {run.api}</div>
    </div>
  );
}

/* ---------------- hidden threats from the Vortex backend ---------------- */
const SEVERITY_COLOR: Record<string, string> = { info: 'rgba(255,255,255,0.55)', low: 'var(--real-glow)', medium: 'var(--unclear)', high: 'var(--fake)', critical: 'var(--fake)', clean: 'var(--real-glow)' };

export function ThreatPanel({ run }: { run: BackendRun }) {
  const t = run.report.threats;
  const st = t.steganography;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Deep hidden-threat scan</h3>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <Chip color={SEVERITY_COLOR[t.overall]}>{t.overall}</Chip>
        <span className="dim" style={{ fontSize: 13 }}>{Object.entries(t.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(' · ') || 'No findings'}</span>
      </div>
      {t.findings.map((f, i) => (
        <div key={i} className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 4 }}>
          <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontWeight: 600 }}>{f.title}</span>
            <Chip color={SEVERITY_COLOR[f.severity]}>{f.severity}</Chip>
          </div>
          {f.detail && <div className="dim" style={{ fontSize: 13 }}>{f.detail}</div>}
          {f.offset !== undefined && <div className="mono faint" style={{ fontSize: 12 }}>offset 0x{f.offset.toString(16)}{f.length !== undefined ? ` · ${f.length.toLocaleString()} bytes` : ''}</div>}
        </div>
      ))}
      {st && (
        <div className="dim" style={{ fontSize: 13 }}>
          <span className="faint">Steganography ({st.method ?? 'tests'}) </span>{st.indicators && st.indicators.length ? st.indicators.join('; ') : 'no indicators'}
          {st.caveat && <div className="faint" style={{ fontSize: 12.5, marginTop: 4 }}>{st.caveat}</div>}
        </div>
      )}
      <div className="faint" style={{ fontSize: 12.5 }}>On clean test photos the steganography indicator fired on about 8% of images, so a medium finding alone is a lead to check, not proof.</div>
      {t.note && <div className="faint" style={{ fontSize: 12.5 }}>{t.note}</div>}
    </div>
  );
}

/** The result of checking the content credentials with the C2PA SDK. */
function C2paValidity({ v }: { v?: import('../lib/c2paVerify').C2paValidation }) {
  if (!v) return <div className="dim" style={{ fontSize: 13 }}>Read from the file's JUMBF boxes. The signature was not checked for this case, so treat these as claims.</div>;
  const bad = v.tampered.length > 0 || v.validity === 'invalid';
  const color = bad ? 'var(--crimson-300)' : v.validity === 'valid' ? 'var(--ok, #7fd1a8)' : 'var(--text-dim)';
  const head = v.tampered.length ? 'Broken: the picture or its record changed after signing'
    : v.validity === 'invalid' ? 'The signature does not verify'
    : v.validity === 'valid' ? 'Signature and hash binding verified'
    : 'The signature could not be checked in this browser';
  const issues = [...v.tampered, ...v.failures];
  return (
    <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6, fontSize: 13.5 }}>
      <div style={{ color, fontWeight: 600 }}>{head}</div>
      {(v.commonName || v.issuer) && <div><span className="faint">Signed by </span>{[v.commonName, v.issuer && v.issuer !== v.commonName ? `issued by ${v.issuer}` : ''].filter(Boolean).join(', ')}{v.signedAt ? <span className="faint"> · {v.signedAt}</span> : null}</div>}
      {issues.length > 0 && <div className="mono" style={{ fontSize: 12, color: 'var(--text-dim)', wordBreak: 'break-word' }}>{issues.slice(0, 6).map((i) => `${i.code}${i.explanation ? `: ${i.explanation}` : ''}`).join(' · ')}</div>}
      {v.error && <div className="mono faint" style={{ fontSize: 12 }}>{v.error}</div>}
      <div className="faint" style={{ fontSize: 12 }}>Checked in this browser with the Content Authenticity Initiative's C2PA SDK in {(v.ms / 1000).toFixed(1)} s. Whether the signer's certificate comes from an authority on a C2PA trust list is not checked.</div>
    </div>
  );
}

function InvisibleWatermark({ w }: { w: import('../lib/watermark').WatermarkOut }) {
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Invisible watermark</h3>
      <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6, fontSize: 13.5 }}>
        <div style={{ fontWeight: 600, color: w.hits.length ? 'var(--ai)' : 'inherit' }}>
          {w.hits.length ? `Found: ${w.hits.map((h) => `${h.name}, ${h.agree} of ${h.bits} bits`).join('; ')}` : 'No Stable Diffusion watermark'}
        </div>
        <div><span className="faint">Best agreement </span>{w.best.map((b) => `${b.name.split(' (')[0]} ${b.agree}/${b.bits}`).join(' · ')}</div>
        <div className="faint" style={{ fontSize: 12 }}>Read at {w.analysedAt} in {(w.ms / 1000).toFixed(1)} s. This is the open watermark Stable Diffusion's own scripts write; on unmarked pictures about half the bits agree by chance. It is lost when the picture is saved as JPEG, resized or cropped, so finding none means nothing. Closed watermarks (Google SynthID, Meta, OpenAI) can only be read by their makers.</div>
      </div>
    </div>
  );
}

function VisibleLabels({ v }: { v: import('../lib/labels').LabelResult }) {
  return (
    <div style={{ display: 'grid', gap: 10 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Text printed on the picture</h3>
      <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6, fontSize: 13.5 }}>
        <div style={{ fontWeight: 600, color: v.hits.length ? 'var(--ai)' : 'inherit' }}>
          {v.error ? 'The label reader could not run' : v.hits.length ? `AI label found: ${v.hits.map((h) => `"${h.text}" (${h.label})`).join(', ')}` : 'No AI label in the corners or along the bottom edge'}
        </div>
        {v.texts.length > 0 && <div><span className="faint">Text read </span>{v.texts.slice(0, 12).map((t) => `${t.text} (${t.where.replace('-', ' ')})`).join(' · ')}</div>}
        {v.error && <div className="mono faint" style={{ fontSize: 12 }}>{v.error}</div>}
        <div className="faint" style={{ fontSize: 12 }}>Read in this browser with PP-OCRv4 in {(v.ms / 1000).toFixed(1)} s. Anyone can add or crop such a label, so finding none means nothing.</div>
      </div>
    </div>
  );
}
