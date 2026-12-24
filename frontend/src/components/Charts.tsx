/**
 * Small SVG charts for the case page. Every chart draws only numbers that were measured:
 * this photo's own values, or the detector's test-set results in detector_v4.json.
 * Hover any mark for its exact value.
 */
import { useRef, useState, type ReactNode } from 'react';

export const C = {
  real: 'var(--real-glow)',
  ai: 'var(--fake)',
  unclear: 'var(--unclear)',
  ink: 'rgba(255,255,255,0.82)',
  dim: 'rgba(255,255,255,0.55)',
  grid: 'rgba(255,255,255,0.09)',
  axis: 'rgba(255,255,255,0.28)',
  mark: '#ffffff',
};

type Tip = { x: number; y: number; text: string } | null;

/** Frame with a hover tooltip shared by every chart. */
export function Frame({ w, h, label, children, legend, note }: { w: number; h: number; label: string; children: (tip: (e: React.MouseEvent, text: string) => void, clear: () => void) => ReactNode; legend?: { color: string; label: string; dash?: boolean }[]; note?: ReactNode }) {
  const [tip, setTip] = useState<Tip>(null);
  const box = useRef<HTMLDivElement>(null);
  const show = (e: React.MouseEvent, text: string) => {
    const r = box.current!.getBoundingClientRect();
    setTip({ x: e.clientX - r.left, y: e.clientY - r.top, text });
  };
  return (
    <figure style={{ margin: 0, display: 'grid', gap: 6 }}>
      <figcaption style={{ fontSize: 13, fontWeight: 600 }}>{label}</figcaption>
      {legend && (
        <div className="row" style={{ gap: 14, flexWrap: 'wrap', fontSize: 12 }}>
          {legend.map((l) => (
            <span key={l.label} className="row" style={{ gap: 6 }}>
              <svg width="18" height="10" aria-hidden><line x1="1" y1="5" x2="17" y2="5" stroke={l.color} strokeWidth={l.dash ? 2 : 6} strokeDasharray={l.dash ? '3 2' : undefined} strokeLinecap="round" /></svg>
              <span className="dim">{l.label}</span>
            </span>
          ))}
        </div>
      )}
      <div ref={box} style={{ position: 'relative' }} onMouseLeave={() => setTip(null)}>
        <svg viewBox={`0 0 ${w} ${h}`} width="100%" role="img" aria-label={label} style={{ display: 'block', overflow: 'visible', maxWidth: Math.round(w * 1.3) }}>
          {children(show, () => setTip(null))}
        </svg>
        {tip && (
          <div className="glass glass--flat" style={{ position: 'absolute', left: Math.min(tip.x + 12, (box.current?.clientWidth ?? 300) - 190), top: tip.y + 12, pointerEvents: 'none', padding: '6px 10px', borderRadius: 10, fontSize: 12, whiteSpace: 'pre-line', width: 'max-content', maxWidth: 220, zIndex: 3, background: 'rgba(20,6,10,0.92)' }}>
            {tip.text}
          </div>
        )}
      </div>
      {note && <div className="faint" style={{ fontSize: 12 }}>{note}</div>}
    </figure>
  );
}

const PAD = { l: 40, r: 12, t: 10, b: 28 };
const fmt = (x: number, d = 0) => `${(x * 100).toFixed(d)}%`;

function Axes({ w, h, xTicks, yTicks, xLabel, yLabel }: { w: number; h: number; xTicks: { v: number; t: string }[]; yTicks: { v: number; t: string }[]; xLabel?: string; yLabel?: string }) {
  return (
    <g fontSize="10.5" fill={C.dim}>
      {yTicks.map((y) => (
        <g key={`y${y.t}`}>
          <line x1={PAD.l} x2={w - PAD.r} y1={y.v} y2={y.v} stroke={C.grid} />
          <text x={PAD.l - 6} y={y.v + 3.5} textAnchor="end">{y.t}</text>
        </g>
      ))}
      <line x1={PAD.l} x2={w - PAD.r} y1={h - PAD.b} y2={h - PAD.b} stroke={C.axis} />
      {xTicks.map((x) => <text key={`x${x.t}`} x={x.v} y={h - PAD.b + 14} textAnchor="middle">{x.t}</text>)}
      {xLabel && <text x={(PAD.l + w - PAD.r) / 2} y={h - 2} textAnchor="middle">{xLabel}</text>}
      {yLabel && <text x={10} y={(PAD.t + h - PAD.b) / 2} textAnchor="middle" transform={`rotate(-90 10 ${(PAD.t + h - PAD.b) / 2})`}>{yLabel}</text>}
    </g>
  );
}

/**
 * Histogram of one or two series over the same bins, drawn side by side in each bin,
 * with optional vertical lines (thresholds) and one marker (this photo).
 */
export function Histogram({ label, counts, names, colors, x0 = 0, x1 = 1, xFmt = (v: number) => fmt(v), vlines = [], marker, normalise, note, xLabel }: {
  label: string; counts: number[][]; names: string[]; colors: string[]; x0?: number; x1?: number; xFmt?: (v: number) => string;
  vlines?: { v: number; label: string }[]; marker?: { v: number; label: string }; normalise?: boolean; note?: ReactNode; xLabel?: string;
}) {
  const w = 520, h = 200;
  const nb = counts[0].length;
  const shares = counts.map((s) => { const t = s.reduce((a, b) => a + b, 0) || 1; return normalise ? s.map((v) => v / t) : s; });
  const max = Math.max(1e-9, ...shares.flat());
  const X = (v: number) => PAD.l + ((v - x0) / (x1 - x0)) * (w - PAD.l - PAD.r);
  const Y = (v: number) => h - PAD.b - (v / max) * (h - PAD.t - PAD.b);
  const bw = (w - PAD.l - PAD.r) / nb;
  const k = counts.length;
  const barW = Math.max(1.5, (bw - 2) / k - (k > 1 ? 1 : 0));
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => ({ v: X(x0 + f * (x1 - x0)), t: xFmt(x0 + f * (x1 - x0)) }));
  const yt = [0, 0.5, 1].map((f) => ({ v: Y(max * f), t: normalise ? fmt(max * f) : String(Math.round(max * f)) }));
  return (
    <Frame w={w} h={h} label={label} note={note} legend={legendFor(names, colors, marker)}>
      {(tip, clear) => (
        <>
          <Axes w={w} h={h} xTicks={ticks} yTicks={yt} xLabel={xLabel} yLabel={normalise ? 'share' : 'count'} />
          {shares.map((s, si) => s.map((v, i) => {
            const x = PAD.l + i * bw + 1 + si * (barW + 1);
            const y = Y(v);
            const lo = x0 + (i / nb) * (x1 - x0), hi = x0 + ((i + 1) / nb) * (x1 - x0);
            const text = `${names[si]}\n${xFmt(lo)} to ${xFmt(hi)}: ${normalise ? `${fmt(v, 1)} (${counts[si][i]})` : counts[si][i]}`;
            return (
              <g key={`${si}-${i}`} onMouseMove={(e) => tip(e, text)} onMouseLeave={clear}>
                <rect x={PAD.l + i * bw} y={PAD.t} width={bw} height={h - PAD.t - PAD.b} fill="transparent" />
                {v > 0 && <rect x={x} y={y} width={barW} height={Math.max(1, h - PAD.b - y)} rx={Math.min(3, barW / 2)} fill={colors[si]} opacity={0.9} />}
              </g>
            );
          }))}
          {vlines.map((l) => (
            <g key={l.label}>
              <line x1={X(l.v)} x2={X(l.v)} y1={PAD.t} y2={h - PAD.b} stroke={C.ink} strokeDasharray="2 3" />
              <text x={X(l.v) + 4} y={PAD.t + 10} fontSize="10" fill={C.ink}>{l.label}</text>
            </g>
          ))}
          {marker && (
            <g onMouseMove={(e) => tip(e, `${marker.label}: ${xFmt(marker.v)}`)} onMouseLeave={clear}>
              <line x1={X(Math.min(x1, Math.max(x0, marker.v)))} x2={X(Math.min(x1, Math.max(x0, marker.v)))} y1={PAD.t - 4} y2={h - PAD.b} stroke={C.mark} strokeWidth={2} strokeDasharray="5 3" />
              <circle cx={X(Math.min(x1, Math.max(x0, marker.v)))} cy={PAD.t - 4} r={5} fill={C.mark} stroke="rgba(0,0,0,0.6)" strokeWidth={2} />
            </g>
          )}
        </>
      )}
    </Frame>
  );
}

type LegendItem = { color: string; label: string; dash?: boolean };
function legendFor(names: string[], colors: string[], marker?: { label: string }): LegendItem[] | undefined {
  const items: LegendItem[] = names.length > 1 || marker ? names.map((n, i) => ({ color: colors[i], label: n })) : [];
  if (marker) items.push({ color: C.mark, label: marker.label, dash: true });
  return items.length ? items : undefined;
}

/** ROC curve with the operating points of the two thresholds. */
export function Roc({ points, ops, auc }: { points: [number, number][]; ops: { fpr: number; tpr: number; label: string }[]; auc: number }) {
  const w = 300, h = 260;
  const X = (v: number) => PAD.l + v * (w - PAD.l - PAD.r);
  const Y = (v: number) => h - PAD.b - v * (h - PAD.t - PAD.b);
  const d = points.map(([f, t], i) => `${i ? 'L' : 'M'}${X(f).toFixed(1)},${Y(t).toFixed(1)}`).join('');
  const ticks = [0, 0.5, 1].map((v) => ({ v: X(v), t: fmt(v) }));
  const yt = [0, 0.5, 1].map((v) => ({ v: Y(v), t: fmt(v) }));
  return (
    <Frame w={w} h={h} label={`ROC on the test photos (AUC ${auc.toFixed(2)})`} note="Each point is a possible cut-off. Up and to the left is better; the diagonal is guessing.">
      {(tip, clear) => (
        <>
          <Axes w={w} h={h} xTicks={ticks} yTicks={yt} xLabel="genuine photos flagged" yLabel="AI edits caught" />
          <line x1={X(0)} y1={Y(0)} x2={X(1)} y2={Y(1)} stroke={C.axis} strokeDasharray="3 3" />
          <path d={d} fill="none" stroke={C.ai} strokeWidth={2} strokeLinejoin="round" />
          {points.map(([f, t], i) => (
            <circle key={i} cx={X(f)} cy={Y(t)} r={7} fill="transparent" onMouseMove={(e) => tip(e, `${fmt(f, 1)} of genuine photos flagged\n${fmt(t, 1)} of AI edits caught`)} onMouseLeave={clear} />
          ))}
          {ops.map((o) => (
            <g key={o.label} onMouseMove={(e) => tip(e, `${o.label}\n${fmt(o.fpr, 1)} genuine flagged, ${fmt(o.tpr, 1)} edits caught`)} onMouseLeave={clear}>
              <circle cx={X(o.fpr)} cy={Y(o.tpr)} r={5} fill={C.mark} stroke="rgba(0,0,0,0.6)" strokeWidth={2} />
              <text x={X(o.fpr) + 8} y={Y(o.tpr) + 4} fontSize="10" fill={C.ink}>{o.label}</text>
            </g>
          ))}
        </>
      )}
    </Frame>
  );
}

/** Rates with 95% intervals: one row per rate. */
export function RateRows({ rows }: { rows: { label: string; v: number | null; ci?: [number, number]; color: string; detail?: string }[] }) {
  const w = 520, rh = 30, h = rows.length * rh + 24;
  const L = 170, R = 60;
  const X = (v: number) => L + v * (w - L - R);
  return (
    <Frame w={w} h={h} label="Error rates on the held-out test photos" note="Bars are the measured rate; the thin line is its 95% bootstrap interval.">
      {(tip, clear) => (
        <>
          {[0, 0.25, 0.5, 0.75, 1].map((v) => (
            <g key={v}>
              <line x1={X(v)} x2={X(v)} y1={4} y2={h - 18} stroke={C.grid} />
              <text x={X(v)} y={h - 4} fontSize="10.5" fill={C.dim} textAnchor="middle">{fmt(v)}</text>
            </g>
          ))}
          {rows.map((r, i) => {
            const y = 8 + i * rh;
            const v = r.v ?? 0;
            return (
              <g key={r.label} onMouseMove={(e) => tip(e, `${r.label}: ${r.v === null ? 'n/a' : fmt(v, 1)}${r.ci ? `\n95% interval ${fmt(r.ci[0], 1)} to ${fmt(r.ci[1], 1)}` : ''}${r.detail ? `\n${r.detail}` : ''}`)} onMouseLeave={clear}>
                <rect x={0} y={y - 4} width={w} height={rh} fill="transparent" />
                <text x={L - 8} y={y + 11} fontSize="11.5" fill={C.ink} textAnchor="end">{r.label}</text>
                <rect x={L} y={y + 2} width={Math.max(2, X(v) - L)} height={14} rx={3} fill={r.color} opacity={0.9} />
                {r.ci && <line x1={X(r.ci[0])} x2={X(r.ci[1])} y1={y + 9} y2={y + 9} stroke={C.mark} strokeWidth={1.5} />}
                <text x={X(Math.max(v, r.ci?.[1] ?? 0)) + 6} y={y + 13} fontSize="11" fill={C.ink}>{r.v === null ? 'n/a' : fmt(v, 1)}</text>
              </g>
            );
          })}
        </>
      )}
    </Frame>
  );
}

/** Signed horizontal bars around zero, for what pushed a score up or down. */
export function PushBars({ label, rows, posLabel, negLabel, note }: { label: string; rows: { name: string; v: number; detail?: string }[]; posLabel: string; negLabel: string; note?: ReactNode }) {
  const w = 520, rh = 22, h = rows.length * rh + 30;
  const L = 150, R = 16;
  const m = Math.max(0.01, ...rows.map((r) => Math.abs(r.v)));
  const mid = L + (w - L - R) / 2;
  const X = (v: number) => mid + (v / m) * ((w - L - R) / 2);
  return (
    <Frame w={w} h={h} label={label} note={note} legend={[{ color: C.ai, label: posLabel }, { color: C.real, label: negLabel }]}>
      {(tip, clear) => (
        <>
          <line x1={mid} x2={mid} y1={2} y2={h - 18} stroke={C.axis} />
          <text x={X(-m)} y={h - 4} fontSize="10.5" fill={C.dim}>{(-m).toFixed(2)}</text>
          <text x={mid} y={h - 4} fontSize="10.5" fill={C.dim} textAnchor="middle">0</text>
          <text x={X(m)} y={h - 4} fontSize="10.5" fill={C.dim} textAnchor="end">+{m.toFixed(2)}</text>
          {rows.map((r, i) => {
            const y = 4 + i * rh;
            return (
              <g key={r.name} onMouseMove={(e) => tip(e, `${r.name}: ${r.v >= 0 ? '+' : ''}${r.v.toFixed(3)}${r.detail ? `\n${r.detail}` : ''}`)} onMouseLeave={clear}>
                <rect x={0} y={y - 2} width={w} height={rh} fill="transparent" />
                <text x={L - 8} y={y + 12} fontSize="11" fill={C.ink} textAnchor="end">{r.name}</text>
                <rect x={Math.min(mid, X(r.v))} y={y + 3} width={Math.max(1.5, Math.abs(X(r.v) - mid))} height={12} rx={3} fill={r.v >= 0 ? C.ai : C.real} opacity={0.9} />
              </g>
            );
          })}
        </>
      )}
    </Frame>
  );
}

/** A line over position, for profiles such as entropy across the file. */
export function Profile({ label, values, yMax, yFmt, xFmt, hlines = [], note, color = C.ai }: { label: string; values: number[]; yMax: number; yFmt: (v: number) => string; xFmt: (f: number) => string; hlines?: { v: number; label: string }[]; note?: ReactNode; color?: string }) {
  const w = 520, h = 170;
  const n = values.length;
  const X = (i: number) => PAD.l + (n <= 1 ? 0 : (i / (n - 1)) * (w - PAD.l - PAD.r));
  const Y = (v: number) => h - PAD.b - (Math.min(v, yMax) / yMax) * (h - PAD.t - PAD.b);
  const d = values.map((v, i) => `${i ? 'L' : 'M'}${X(i).toFixed(1)},${Y(v).toFixed(1)}`).join('');
  const ticks = [0, 0.5, 1].map((f) => ({ v: PAD.l + f * (w - PAD.l - PAD.r), t: xFmt(f) }));
  const yt = [0, 0.5, 1].map((f) => ({ v: Y(yMax * f), t: yFmt(yMax * f) }));
  const [hover, setHover] = useState<number | null>(null);
  return (
    <Frame w={w} h={h} label={label} note={note}>
      {(tip, clear) => (
        <>
          <Axes w={w} h={h} xTicks={ticks} yTicks={yt} />
          {hlines.map((l) => (
            <g key={l.label}>
              <line x1={PAD.l} x2={w - PAD.r} y1={Y(l.v)} y2={Y(l.v)} stroke={C.ink} strokeDasharray="2 3" />
              <text x={w - PAD.r} y={Y(l.v) - 4} fontSize="10" fill={C.ink} textAnchor="end">{l.label}</text>
            </g>
          ))}
          <path d={d} fill="none" stroke={color} strokeWidth={2} strokeLinejoin="round" />
          {hover !== null && (
            <>
              <line x1={X(hover)} x2={X(hover)} y1={PAD.t} y2={h - PAD.b} stroke={C.axis} />
              <circle cx={X(hover)} cy={Y(values[hover])} r={4} fill={color} stroke="rgba(0,0,0,0.6)" strokeWidth={2} />
            </>
          )}
          <rect x={PAD.l} y={PAD.t} width={w - PAD.l - PAD.r} height={h - PAD.t - PAD.b} fill="transparent"
            onMouseMove={(e) => {
              const svg = (e.currentTarget.ownerSVGElement as SVGSVGElement).getBoundingClientRect();
              const fx = ((e.clientX - svg.left) / svg.width) * w;
              const i = Math.max(0, Math.min(n - 1, Math.round(((fx - PAD.l) / (w - PAD.l - PAD.r)) * (n - 1))));
              setHover(i);
              tip(e, `${xFmt(n <= 1 ? 0 : i / (n - 1))}: ${yFmt(values[i])}`);
            }}
            onMouseLeave={() => { setHover(null); clear(); }} />
        </>
      )}
    </Frame>
  );
}

/** Light directions on a compass: one arrow per traced object. */
export function Polar({ label, arrows, note }: { label: string; arrows: { deg: number; label: string; color: string; detail?: string }[]; note?: ReactNode }) {
  const w = 280, h = 280, cx = w / 2, cy = h / 2, r = 105;
  return (
    <Frame w={w} h={h} label={label} note={note}>
      {(tip, clear) => (
        <>
          {[0.33, 0.66, 1].map((f) => <circle key={f} cx={cx} cy={cy} r={r * f} fill="none" stroke={C.grid} />)}
          {[0, 90, 180, 270].map((a) => {
            const rad = (a * Math.PI) / 180;
            return (
              <g key={a}>
                <line x1={cx} y1={cy} x2={cx + r * Math.cos(rad)} y2={cy - r * Math.sin(rad)} stroke={C.grid} />
                <text x={cx + (r + 14) * Math.cos(rad)} y={cy - (r + 14) * Math.sin(rad) + 4} fontSize="10.5" fill={C.dim} textAnchor="middle">{a === 0 ? 'right' : a === 90 ? 'up' : a === 180 ? 'left' : 'down'}</text>
              </g>
            );
          })}
          {arrows.map((a) => {
            const rad = (a.deg * Math.PI) / 180;
            const x = cx + r * Math.cos(rad), y = cy - r * Math.sin(rad);
            return (
              <g key={a.label} onMouseMove={(e) => tip(e, `${a.label}: light from ${a.deg.toFixed(0)}°${a.detail ? `\n${a.detail}` : ''}`)} onMouseLeave={clear}>
                <line x1={cx} y1={cy} x2={x} y2={y} stroke={a.color} strokeWidth={2.5} strokeLinecap="round" />
                <circle cx={x} cy={y} r={6} fill={a.color} stroke="rgba(0,0,0,0.6)" strokeWidth={2} />
                <text x={x + (Math.cos(rad) >= 0 ? 9 : -9)} y={y - 8} fontSize="11" fill={C.ink} textAnchor={Math.cos(rad) >= 0 ? 'start' : 'end'}>{a.label}</text>
              </g>
            );
          })}
        </>
      )}
    </Frame>
  );
}
