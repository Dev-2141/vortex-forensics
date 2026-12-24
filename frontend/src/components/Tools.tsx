/**
 * The two analyst tools that run from the case page: the camera sensor fingerprint (PRNU)
 * and the lighting direction check. Both run in this browser and add their result, with a
 * custody entry, to the case.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { Fingerprint, Plus, RotateCcw, Sun, Trash2, Undo2, Upload } from 'lucide-react';
import { Glass } from './Glass';
import { GlassButton } from './GlassButton';
import { StatusBadge } from './VerdictBadge';
import { C, Frame, Polar } from './Charts';
import type { CaseRecord } from '../lib/pipeline';
import { useVortex } from '../lib/store';
import { hashFile } from '../lib/hash';
import { sampleFile } from '../lib/samples';
import { rawPixels, type Pixels } from '../lib/tracenet';
import { PCE_LOW, PCE_THRESHOLD, cropFor, runPrnu, type PrnuResult } from '../lib/prnu';
import { AGREE_DEG, analyseLighting, lumaOf, type Outline } from '../lib/lighting';
import { lightingResult, prnuResult } from '../lib/inapp';

/* ---------------- shared: PCE chart and block map ---------------- */

export function PceChart({ p }: { p: PrnuResult }) {
  const rows = [{ name: 'Evidence photo', pce: p.pce, evidence: true }, ...p.loo.map((x) => ({ name: `${x.name} vs the others`, pce: x.pce, evidence: false }))];
  const w = 520, rh = 26, h = rows.length * rh + 34, L = 190, R = 50;
  // PCE spans orders of magnitude, so the axis is logarithmic from 1 to the largest value
  const top = Math.max(PCE_THRESHOLD * 10, ...rows.map((r) => r.pce));
  const lx = (v: number) => L + (Math.log10(Math.max(1, v)) / Math.log10(top)) * (w - L - R);
  const ticks = [1, PCE_LOW, PCE_THRESHOLD, 1000, 10000, 100000].filter((t) => t <= top);
  return (
    <Frame w={w} h={h} label="Peak-to-correlation energy (PCE), log scale" note={`Above ${PCE_THRESHOLD} counts as a match (Goljan, Fridrich & Filler 2009). Below ${PCE_LOW} there is no trace of the pattern: in Vortex's own small test, four other cameras gave −2.6 to −0.1 and the same drone 53 to 89 with two references. The reference rows show what this camera gives on your own photos.`}>
      {(tip, clear) => (
        <>
          {ticks.map((t) => (
            <g key={t}>
              <line x1={lx(t)} x2={lx(t)} y1={4} y2={h - 20} stroke={t === PCE_THRESHOLD || t === PCE_LOW ? C.ink : C.grid} strokeDasharray={t === PCE_THRESHOLD || t === PCE_LOW ? '3 3' : undefined} />
              <text x={lx(t)} y={h - 6} fontSize="10.5" fill={t === PCE_THRESHOLD || t === PCE_LOW ? C.ink : C.dim} textAnchor="middle">{t === PCE_THRESHOLD ? `${PCE_THRESHOLD} match` : t === PCE_LOW ? `${PCE_LOW} trace` : t.toLocaleString()}</text>
            </g>
          ))}
          {rows.map((r, i) => {
            const y = 6 + i * rh;
            return (
              <g key={r.name} onMouseMove={(e) => tip(e, `${r.name}\nPCE ${r.pce.toFixed(1)} · ${r.pce > PCE_THRESHOLD ? 'match' : r.pce >= PCE_LOW ? 'some trace, below the match line' : 'no trace'}`)} onMouseLeave={clear}>
                <rect x={0} y={y - 3} width={w} height={rh} fill="transparent" />
                <text x={L - 8} y={y + 12} fontSize="11" fill={C.ink} textAnchor="end" fontWeight={r.evidence ? 700 : 400}>{r.name.length > 28 ? `${r.name.slice(0, 27)}…` : r.name}</text>
                <rect x={L} y={y + 2} width={Math.max(2, lx(r.pce) - L)} height={14} rx={3} fill={r.evidence ? C.mark : r.pce > PCE_THRESHOLD ? C.real : r.pce >= PCE_LOW ? C.unclear : C.dim} opacity={0.9} />
                <text x={lx(r.pce) + 6} y={y + 13} fontSize="11" fill={C.ink}>{r.pce.toFixed(0)}</text>
              </g>
            );
          })}
        </>
      )}
    </Frame>
  );
}

function BlockMap({ p, crop }: { p: PrnuResult; crop?: string }) {
  const g = p.blocks.grid;
  const max = Math.max(1e-6, ...p.blocks.rho.map((x) => Math.abs(x)));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <figure style={{ margin: 0, display: 'grid', gap: 6 }}>
      <figcaption style={{ fontSize: 13, fontWeight: 600 }}>Where the pattern is found (64 × 64 pixel blocks)</figcaption>
      <div style={{ position: 'relative', aspectRatio: '1 / 1', borderRadius: 12, overflow: 'hidden', background: '#000' }} onMouseLeave={() => setHover(null)}>
        {crop && <img src={crop} alt="Centre crop of the evidence" style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', opacity: 0.55 }} />}
        <div style={{ position: 'absolute', inset: 0, display: 'grid', gridTemplateColumns: `repeat(${g}, 1fr)`, gap: 1 }}>
          {p.blocks.rho.map((r, i) => (
            <span key={i} onMouseEnter={() => setHover(i)} style={{ background: r > 0 ? `rgba(143,211,189,${Math.min(0.85, (r / max) * 0.85)})` : 'transparent', outline: hover === i ? '2px solid #fff' : undefined }} />
          ))}
        </div>
      </div>
      <div className="faint" style={{ fontSize: 12 }}>
        {hover !== null ? `Block ${Math.floor(hover / g) + 1}, ${(hover % g) + 1}: correlation ${p.blocks.rho[hover].toFixed(4)}` : 'Greener blocks carry more of the camera pattern. Dark, flat or saturated areas carry little, so a single empty block is normal; a large empty patch inside a matching photo is worth a closer look.'}
      </div>
    </figure>
  );
}

/* ---------------- PRNU tool ---------------- */

type Ref = { name: string; px?: Pixels; w?: number; h?: number; problem?: string };

export function PrnuTool({ c }: { c: CaseRecord }) {
  const { addToolResult } = useVortex();
  const [evidence, setEvidence] = useState<{ px: Pixels; note: string } | null>(null);
  const [evErr, setEvErr] = useState<string | null>(null);
  const [refs, setRefs] = useState<Ref[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [crop, setCrop] = useState<string | undefined>();
  const result = c.analysis.prnu;
  const row = c.results.find((r) => r.id === 'prnu');

  const loadEvidence = async (f: File, note: string) => {
    setEvErr(null);
    setBusy('Checking the file against the case hash');
    try {
      const { sha256 } = await hashFile(f);
      if (sha256 !== c.sha256) { setEvErr(`${f.name} is not the evidence of this case: its SHA-256 differs from the one recorded on intake.`); return; }
      setBusy('Reading the stored pixels');
      const px = await rawPixels(f);
      setEvidence({ px, note });
    } catch (e) {
      setEvErr(`The file could not be read: ${e instanceof Error ? e.message : String(e)}`);
    } finally { setBusy(null); }
  };

  useEffect(() => {
    if (c.seeded && !evidence) void sampleFile(c.fileName).then((f) => loadEvidence(f, 'Sample photo loaded from the app; its SHA-256 matches the case')).catch(() => { /* user can pick it */ });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [c.id]);

  const addRefs = async (files: FileList | null) => {
    if (!files) return;
    setBusy('Reading the reference photos');
    const next: Ref[] = [];
    for (const f of Array.from(files)) {
      try {
        const px = await rawPixels(f);
        const ok = !evidence || (px.width === evidence.px.width && px.height === evidence.px.height);
        next.push({ name: f.name, px: ok ? px : undefined, w: px.width, h: px.height, problem: ok ? undefined : `${px.width} × ${px.height}, but the evidence is ${evidence!.px.width} × ${evidence!.px.height}: references must be full-size photos from the same camera` });
      } catch {
        next.push({ name: f.name, problem: 'could not be read as an image' });
      }
    }
    setRefs((r) => [...r, ...next]);
    setBusy(null);
  };

  const usable = refs.filter((r) => r.px && evidence && r.w === evidence.px.width && r.h === evidence.px.height);

  const run = async () => {
    if (!evidence || !usable.length) return;
    try {
      const p = await runPrnu(evidence.px, usable.map((r) => ({ name: r.name, px: r.px! })), setBusy);
      setCrop(cropImage(evidence.px, p.crop));
      await addToolResult(c.id, prnuResult(p), { prnu: p }, `${usable.length} reference photo${usable.length === 1 ? '' : 's'}: ${usable.map((r) => r.name).join(', ')}`.slice(0, 160));
    } catch (e) {
      setEvErr(e instanceof Error ? e.message : String(e));
    } finally { setBusy(null); }
  };

  useEffect(() => { if (result && evidence && !crop) setCrop(cropImage(evidence.px, result.crop)); }, [result, evidence, crop]);

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="dim" style={{ fontSize: 14 }}>
        Every camera sensor leaves a faint, fixed noise pattern on its photos. Add a few photos you know came from the claimed camera; Vortex builds that camera's fingerprint from them and measures whether this photo carries it. Nothing is uploaded.
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 16 }}>
        <Glass className="card-pad" radius={20} style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <span className="label">1 · Evidence photo</span>
          {evidence ? (
            <div style={{ fontSize: 13.5 }}>{c.fileName} · {evidence.px.width} × {evidence.px.height} stored pixels<div className="faint" style={{ fontSize: 12.5 }}>{evidence.note}</div></div>
          ) : (
            <>
              <div className="dim" style={{ fontSize: 13 }}>The case keeps hashes and results, not the photo itself. Choose {c.fileName} again; its SHA-256 is checked against the case before use.</div>
              <FilePick label="Choose the evidence file" onPick={(fl) => fl?.[0] && loadEvidence(fl[0], 'Chosen by the analyst; its SHA-256 matches the case')} />
            </>
          )}
          {evErr && <div style={{ color: 'var(--fake)', fontSize: 13 }}>{evErr}</div>}
          {evidence && !cropFor(evidence.px.width, evidence.px.height) && <div style={{ color: 'var(--unclear)', fontSize: 13 }}>This photo is too small for a sensor fingerprint.</div>}
        </Glass>
        <Glass className="card-pad" radius={20} style={{ display: 'grid', gap: 10, alignContent: 'start' }}>
          <span className="label">2 · Reference photos from the camera</span>
          <div className="dim" style={{ fontSize: 13 }}>Original, full-size photos straight from the phone or camera, at the same resolution. Five or more, of bright and plain scenes such as sky or a wall, give the best fingerprint.</div>
          <FilePick label="Add reference photos" multiple disabled={!evidence} onPick={addRefs} />
          {refs.length > 0 && (
            <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, display: 'grid', gap: 3 }}>
              {refs.map((r, i) => <li key={i} style={{ color: r.problem ? 'var(--unclear)' : undefined }}>{r.name}{r.problem ? `: ${r.problem}` : ` · ${r.w} × ${r.h}`}</li>)}
            </ul>
          )}
          {refs.length > 0 && <GlassButton size="sm" variant="text" icon={<Trash2 size={16} />} onClick={() => setRefs([])}>Clear references</GlassButton>}
        </Glass>
      </div>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <GlassButton variant="primary" icon={<Fingerprint size={18} />} loading={!!busy} disabled={!evidence || !usable.length || !!busy} onClick={run}>
          {result ? 'Run again' : 'Run sensor fingerprint'}
        </GlassButton>
        {busy && <span className="dim" style={{ fontSize: 13 }}>{busy}…</span>}
        {!busy && evidence && usable.length > 0 && usable.length < 3 && <span className="faint" style={{ fontSize: 12.5 }}>With fewer than 3 references the fingerprint cannot be checked against itself.</span>}
      </div>
      {result && row && (
        <Glass className="card-pad" radius={22} style={{ display: 'grid', gap: 16 }}>
          <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
            <span style={{ fontWeight: 600 }}>{row.summary}</span>
            <StatusBadge status={row.status} strength={row.strength} />
          </div>
          <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.4fr) minmax(220px, 1fr)', gap: 22, alignItems: 'start' }}>
            <PceChart p={result} />
            <BlockMap p={result} crop={crop} />
          </div>
          <ul style={{ margin: 0, paddingLeft: 18, fontSize: 12.5, display: 'grid', gap: 3 }} className="dim">{row.evidence.map((e, i) => <li key={i}>{e}</li>)}</ul>
        </Glass>
      )}
    </div>
  );
}

function cropImage(px: Pixels, c: { x: number; y: number; size: number }): string {
  const cv = document.createElement('canvas');
  const k = Math.min(1, 512 / c.size);
  cv.width = cv.height = Math.round(c.size * k);
  const ctx = cv.getContext('2d')!;
  const tmp = document.createElement('canvas');
  tmp.width = tmp.height = c.size;
  const t = tmp.getContext('2d')!;
  const img = t.createImageData(c.size, c.size);
  for (let y = 0; y < c.size; y++) img.data.set(px.rgba.subarray(((y + c.y) * px.width + c.x) * 4, ((y + c.y) * px.width + c.x + c.size) * 4), y * c.size * 4);
  t.putImageData(img, 0, 0);
  ctx.drawImage(tmp, 0, 0, cv.width, cv.height);
  return cv.toDataURL('image/jpeg', 0.8);
}

function FilePick({ label, onPick, multiple, disabled }: { label: string; onPick: (f: FileList | null) => void; multiple?: boolean; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input ref={ref} type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif,.jpg,.jpeg,.png,.heic,.heif" multiple={multiple} hidden onChange={(e) => { onPick(e.target.files); e.target.value = ''; }} />
      <GlassButton size="sm" icon={<Upload size={16} />} disabled={disabled} onClick={() => ref.current?.click()}>{label}</GlassButton>
    </>
  );
}

/* ---------------- lighting tool ---------------- */

const OBJ_COLORS = ['#8fd3bd', '#e9a85b', '#d68cff', '#7fb2ff', '#ff8f8f', '#f1e27a'];

export function LightingTool({ c }: { c: CaseRecord }) {
  const { addToolResult } = useVortex();
  const saved = c.analysis.lighting;
  const [outlines, setOutlines] = useState<Outline[]>(saved?.outlines ?? []);
  const [current, setCurrent] = useState<[number, number][]>([]);
  const [lum, setLum] = useState<ReturnType<typeof lumaOf> | null>(null);
  const [saving, setSaving] = useState(false);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const img = new Image();
    img.onload = () => {
      const cv = document.createElement('canvas');
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const ctx = cv.getContext('2d', { willReadFrequently: true })!;
      ctx.drawImage(img, 0, 0);
      setLum(lumaOf(ctx.getImageData(0, 0, cv.width, cv.height)));
    };
    img.src = c.preview;
  }, [c.preview]);

  const analysis = useMemo(() => (lum && outlines.length ? analyseLighting(lum, outlines) : null), [lum, outlines]);

  const click = (e: React.MouseEvent) => {
    if (!lum || !box.current) return;
    const r = box.current.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * lum.width, y = ((e.clientY - r.top) / r.height) * lum.height;
    setCurrent((p) => [...p, [x, y]]);
  };
  const finish = () => {
    if (current.length < 3) return;
    setOutlines((o) => [...o, { name: `Object ${o.length + 1}`, points: current }]);
    setCurrent([]);
  };
  const save = async () => {
    if (!analysis) return;
    setSaving(true);
    try { await addToolResult(c.id, lightingResult(analysis), { lighting: analysis }, `${analysis.objects.length} outlines traced`); }
    finally { setSaving(false); }
  };
  const row = c.results.find((r) => r.id === 'lighting');
  const W = lum?.width ?? c.width, H = lum?.height ?? c.height;

  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <div className="dim" style={{ fontSize: 14 }}>
        Click points along the edge of an object where it turns away from you (a face, an arm, a ball, a car's curved side), on the side where the light falls and round to the shadow side. Press Finish object, then trace another object. Vortex reads the shading just inside each outline and estimates where the light comes from. Objects lit by the same sun or lamp should agree.
      </div>
      <div className="grid" style={{ gridTemplateColumns: 'minmax(0, 1.5fr) minmax(260px, 1fr)', gap: 20, alignItems: 'start' }}>
        <div style={{ display: 'grid', gap: 10 }}>
          <div ref={box} onClick={click} style={{ position: 'relative', borderRadius: 14, overflow: 'hidden', background: '#000', cursor: 'crosshair', aspectRatio: `${W} / ${H}` }}>
            <img src={c.preview} alt="Evidence preview for tracing" style={{ width: '100%', height: '100%', display: 'block' }} draggable={false} />
            <svg viewBox={`0 0 ${W} ${H}`} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%' }}>
              {outlines.map((o, i) => {
                const fit = analysis?.objects.find((f) => f.name === o.name);
                const cx = o.points.reduce((s, p) => s + p[0], 0) / o.points.length, cy = o.points.reduce((s, p) => s + p[1], 0) / o.points.length;
                const len = Math.max(W, H) * 0.08;
                const col = OBJ_COLORS[i % OBJ_COLORS.length];
                return (
                  <g key={o.name}>
                    <polyline points={o.points.map((p) => p.join(',')).join(' ')} fill="none" stroke={col} strokeWidth={Math.max(2, W / 300)} strokeLinejoin="round" />
                    {fit && (
                      <line x1={cx} y1={cy} x2={cx + len * Math.cos((fit.deg * Math.PI) / 180)} y2={cy - len * Math.sin((fit.deg * Math.PI) / 180)} stroke={col} strokeWidth={Math.max(3, W / 200)} strokeLinecap="round" markerEnd="url(#vx-arrow)" />
                    )}
                  </g>
                );
              })}
              {current.length > 0 && <polyline points={current.map((p) => p.join(',')).join(' ')} fill="none" stroke="#fff" strokeWidth={Math.max(2, W / 300)} strokeDasharray="6 4" />}
              {current.map((p, i) => <circle key={i} cx={p[0]} cy={p[1]} r={Math.max(3, W / 200)} fill="#fff" />)}
            </svg>
          </div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <GlassButton size="sm" variant="primary" icon={<Plus size={16} />} disabled={current.length < 3} onClick={finish}>Finish object</GlassButton>
            <GlassButton size="sm" icon={<Undo2 size={16} />} disabled={!current.length} onClick={() => setCurrent((p) => p.slice(0, -1))}>Undo point</GlassButton>
            <GlassButton size="sm" icon={<RotateCcw size={16} />} disabled={!outlines.length && !current.length} onClick={() => { setOutlines([]); setCurrent([]); }}>Start over</GlassButton>
            <span className="faint" style={{ fontSize: 12.5, alignSelf: 'center' }}>{current.length ? `${current.length} points on this outline` : 'Click on the picture to start an outline'}</span>
          </div>
        </div>
        <div style={{ display: 'grid', gap: 14 }}>
          {analysis && analysis.objects.length > 0 ? (
            <>
              <Polar label="Light direction per object" arrows={analysis.objects.map((o) => ({ deg: o.deg, label: o.name, color: OBJ_COLORS[outlines.findIndex((x) => x.name === o.name) % OBJ_COLORS.length], detail: `fit R² ${o.r2.toFixed(2)} · ${o.samples} samples` }))}
                note={`Directions are in the picture plane: 0° is light from the right, 90° from above. Largest difference ${analysis.spreadDeg.toFixed(0)}°; over ${AGREE_DEG}° is a rule of thumb for disagreement, not measured by Vortex.`} />
              <table className="vx-table"><thead><tr><th>Object</th><th>Light from</th><th>Fit R²</th><th>Samples</th></tr></thead><tbody>
                {analysis.objects.map((o) => <tr key={o.name} style={{ cursor: 'default' }}><td>{o.name}</td><td>{o.deg.toFixed(0)}°</td><td style={{ color: o.r2 < 0.3 ? 'var(--unclear)' : undefined }}>{o.r2.toFixed(2)}</td><td>{o.samples}</td></tr>)}
              </tbody></table>
              {outlines.length > analysis.objects.length && <div style={{ color: 'var(--unclear)', fontSize: 12.5 }}>Some outlines were too short or too clipped to fit; trace them longer, inside the lit and shaded edge.</div>}
              <GlassButton variant="primary" icon={<Sun size={18} />} loading={saving} disabled={analysis.objects.length < 2} onClick={save}>Add to the case</GlassButton>
              {analysis.objects.length < 2 && <span className="faint" style={{ fontSize: 12.5 }}>Trace at least two objects to compare them.</span>}
            </>
          ) : (
            <div className="faint" style={{ fontSize: 13 }}>Trace an outline to see its light direction here.</div>
          )}
          {row && row.status !== 'not-run' && (
            <div className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 6 }}>
              <div className="spread" style={{ gap: 8 }}><span style={{ fontWeight: 600, fontSize: 13.5 }}>Saved to the case</span><StatusBadge status={row.status} strength={row.strength} /></div>
              <div className="dim" style={{ fontSize: 13 }}>{row.summary}</div>
            </div>
          )}
        </div>
      </div>
      <svg width="0" height="0" style={{ position: 'absolute' }}>
        <defs><marker id="vx-arrow" viewBox="0 0 10 10" refX="5" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0,0 L10,5 L0,10 z" fill="context-stroke" /></marker></defs>
      </svg>
    </div>
  );
}
