/**
 * Panels for the checks that now run in the app: the AI detector and region map (Vortex
 * detector v4), the hidden-threat scan, and the Graphs tab, all drawn from measured data.
 */
import { Glass } from './Glass';
import { Chip } from './VerdictBadge';
import { RegionOverlay, ProbabilityBar } from './Forensics';
import { C, Histogram, Polar, Profile, PushBars, RateRows, Roc } from './Charts';
import { PceChart } from './Tools';
import type { Analysis } from '../lib/analysis';
import type { CheckResult } from '../lib/checks';
import { DETECTOR, FEATURES } from '../lib/tracenet';
import type { ThreatReport } from '../lib/threats';
import { measuredV2, pct, regionMeasured } from '../lib/inapp';
import { formatBytes } from '../lib/format';

const LABEL = { ai: 'AI generation or editing detected', mixed: 'Needs a closer look', original: 'No AI traces found' } as const;
const LCOLOR = { ai: 'var(--ai)', mixed: 'var(--unclear)', original: 'var(--real-glow)' } as const;

const FEATURE_TEXT: Record<string, string> = {
  p99: 'top 1% of the map',
  p999: 'top 0.1% of the map',
  area_over_0_8: 'area scoring over 80%',
  mean: 'mean of the map',
  smooth_max_s2: 'peak, lightly smoothed',
  smooth_max_s6: 'peak, heavily smoothed',
  blob_strength: 'strongest suspect area',
  blob_area: 'size of that area',
  blob_mean: 'score inside that area',
  n_blobs: 'number of suspect areas',
  bits_per_pixel: 'file bits per pixel',
  log_bpp: 'compression (log)',
  p99_x_log_bpp: 'top 1% × compression',
  sharpness: 'image sharpness',
};

export function measuredReady() {
  return !!DETECTOR.measured?.verdict;
}

export function TracePanel({ a, preview }: { a: Analysis; preview?: string }) {
  const t = a.trace;
  if (!t) return <div className="dim" style={{ fontSize: 14 }}>The AI detector did not run for this case.</div>;
  const g = t.regions;
  const m = measuredV2(t.group);
  return (
    <div style={{ display: 'grid', gap: 18 }}>
      <Glass className="card-pad" radius={22} style={{ display: 'grid', gap: 12, borderColor: LCOLOR[t.label] }}>
        <div className="spread" style={{ flexWrap: 'wrap', gap: 10 }}>
          <span className="display" style={{ fontSize: 32, color: LCOLOR[t.label] }}>{LABEL[t.label]}</span>
          <span className="display" style={{ fontSize: 32 }}>{pct(t.probability, 1)}</span>
        </div>
        <ProbabilityBar p={t.probability} lo={t.thresholds.no_ai_below} hi={t.thresholds.ai_above} />
        <div className="dim" style={{ fontSize: 13.5 }}>
          Vortex TraceNet read all {t.width.toLocaleString()} × {t.height.toLocaleString()} stored pixels in {t.tiles} tile{t.tiles === 1 ? '' : 's'} on {t.workers} worker{t.workers === 1 ? '' : 's'} ({(t.ms / 1000).toFixed(1)} s, in this browser). A calibrated model turned its map into the probability above.
        </div>
        {!t.rawDecode && <div style={{ color: 'var(--unclear)', fontSize: 13 }}>This browser could not read the stored pixels directly, so a colour-managed copy was used and the score may shift slightly.</div>}
        {m && <div className="faint" style={{ fontSize: 12.5 }}>{m}</div>}
      </Glass>

      <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18 }}>
        {a.maps.regions && (
          <figure style={{ margin: 0, display: 'grid', gap: 8 }}>
            <RegionOverlay preview={preview} overlay={a.maps.regions} alt="AI region map" />
            <figcaption style={{ fontSize: 12.5, display: 'grid', gap: 4 }}>
              <span className="row" style={{ gap: 14, flexWrap: 'wrap' }}>
                <span><span style={{ color: 'var(--fake)' }}>■</span> AI-made or edited {pct(g.redFraction, 1)}</span>
                <span><span style={{ color: 'var(--real-glow)' }}>■</span> Camera {pct(g.greenFraction, 1)}</span>
                <span><span style={{ color: 'var(--unclear)' }}>■</span> Uncertain {pct(g.yellowFraction, 1)}</span>
              </span>
              {g.heldBack === 'original' && <span className="faint">Nothing is painted red, because the verdict found no AI traces.</span>}
              {g.heldBack === 'mixed' && <span className="faint">Suspect areas are yellow, not red, because the verdict is mixed.</span>}
            </figcaption>
          </figure>
        )}
        {a.maps.tracenet && (
          <figure style={{ margin: 0, display: 'grid', gap: 8 }}>
            <RegionOverlay preview={preview} overlay={a.maps.tracenet} alt="Vortex TraceNet heat map" />
            <figcaption className="faint" style={{ fontSize: 12.5 }}>Vortex TraceNet heat map: bright areas carry the high-frequency traces that AI inpainting leaves. Shown for the analyst whatever the verdict.</figcaption>
          </figure>
        )}
      </div>
      {g.areas.length > 0 && (
        <div style={{ overflowX: 'auto' }}>
          <table className="vx-table"><thead><tr><th>Area</th><th>Status</th><th>Share</th><th>Position (x, y, w × h px)</th><th>Mean score</th></tr></thead><tbody>
            {g.areas.map((x, i) => (
              <tr key={i} style={{ cursor: 'default' }}>
                <td>{i + 1}</td>
                <td style={{ color: x.status === 'possible' ? 'var(--unclear)' : 'var(--fake)' }}>{x.status === 'possible' ? 'Possible' : 'AI-made or edited'}</td>
                <td>{pct(x.areaFraction, 2)}</td>
                <td className="mono" style={{ fontSize: 12 }}>{x.box[0]}, {x.box[1]}, {x.box[2]} × {x.box[3]}</td>
                <td>{pct(x.meanProbability)}</td>
              </tr>
            ))}
          </tbody></table>
        </div>
      )}
      {regionMeasured() && <div className="faint" style={{ fontSize: 12.5 }}>{regionMeasured()}</div>}
      <div className="faint" style={{ fontSize: 12.5 }}>The Graphs tab shows where this photo's score falls among the test photos, and what pushed it up or down.</div>
    </div>
  );
}

const SEV_COLOR: Record<string, string> = { info: 'rgba(255,255,255,0.55)', low: 'var(--real-glow)', medium: 'var(--unclear)', high: 'var(--fake)', critical: 'var(--fake)', clean: 'var(--real-glow)' };

export function LocalThreatPanel({ t }: { t: ThreatReport }) {
  const st = t.stego;
  return (
    <div style={{ display: 'grid', gap: 12 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Hidden-threat scan</h3>
      <div className="row" style={{ gap: 12, flexWrap: 'wrap' }}>
        <Chip color={SEV_COLOR[t.overall]}>{t.overall}</Chip>
        <span className="dim" style={{ fontSize: 13 }}>{Object.entries(t.counts).filter(([, n]) => n > 0).map(([k, n]) => `${n} ${k}`).join(' · ') || 'No findings'}</span>
        <span className="faint" style={{ fontSize: 13 }}>{t.fileType} · {formatBytes(t.stats.size)} · entropy {t.stats.entropy.toFixed(2)} bits per byte{t.stats.appended ? ` · ${t.stats.appended.toLocaleString()} bytes after the image end` : ''}</span>
      </div>
      {t.findings.map((f, i) => (
        <div key={i} className="glass glass--flat" style={{ borderRadius: 16, padding: '12px 16px', display: 'grid', gap: 4 }}>
          <div className="spread" style={{ flexWrap: 'wrap', gap: 8 }}>
            <span style={{ fontWeight: 600 }}>{f.title}</span>
            <Chip color={SEV_COLOR[f.severity]}>{f.severity}</Chip>
          </div>
          {f.detail && <div className="dim" style={{ fontSize: 13 }}>{f.detail}</div>}
          {f.offset !== undefined && <div className="mono faint" style={{ fontSize: 12 }}>offset 0x{f.offset.toString(16)}{f.length !== undefined ? ` · ${f.length.toLocaleString()} bytes` : ''}</div>}
        </div>
      ))}
      {st && (
        <div className="dim" style={{ fontSize: 13, display: 'grid', gap: 4 }}>
          <div><span className="faint">Steganography ({st.method}) </span>{st.verdict}</div>
          {st.indicators.length > 0 && <div>{st.indicators.join('; ')}</div>}
          <div className="faint" style={{ fontSize: 12.5 }}>{st.caveat}</div>
        </div>
      )}
      <Profile label="Entropy across the file" values={t.stats.entropyProfile} yMax={8} yFmt={(v) => `${v.toFixed(1)} bits`} xFmt={(f) => (f === 0 ? 'start' : f === 1 ? 'end' : `${Math.round(f * 100)}%`)}
        hlines={[{ v: 7.9, label: 'encrypted or compressed data' }]}
        note="Bits per byte in 64 equal slices of the file. Image data sits high; a sudden change near the end can be data added after the picture." />
      <div className="faint" style={{ fontSize: 12.5 }}>{t.note}</div>
    </div>
  );
}

/** Every graph for this case, from its own measurements and the detector's test results. */
export function GraphsPanel({ a, results }: { a: Analysis; results: CheckResult[] }) {
  const t = a.trace;
  const M = DETECTOR.measured;
  const v = M?.verdict;
  const ela = a.ela;
  const out = (
    <div style={{ display: 'grid', gap: 26 }}>
      <div className="dim" style={{ fontSize: 13.5 }}>
        Every graph here is drawn from measured numbers: this photo's own values, or the results of the AI detector on {v ? `${v.n} held-out test images` : 'its test photos'}{M?.protocol ? ', each judged by a model that never saw its camera model' : ''}. Hover a bar or a point for its value.
      </div>

      {t && (
        <section style={{ display: 'grid', gap: 18 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>AI detector</h3>
          {v && M.histogram ? (
            <Histogram
              label="Where this photo falls among the test photos"
              counts={[M.histogram.real, M.histogram.ai_edited]}
              names={[`Genuine test photos (${v.n_real})`, `AI-edited test photos (${v.n_ai})`]}
              colors={[C.real, C.ai]}
              normalise
              vlines={[{ v: t.thresholds.no_ai_below, label: 'no AI below' }, { v: t.thresholds.ai_above, label: 'AI above' }]}
              marker={{ v: t.probability, label: `This photo ${pct(t.probability, 1)}` }}
              xLabel="probability of AI editing"
              note="Bars are the share of each group in each score band. Photos between the two dashed lines are reported as needing a closer look."
            />
          ) : (
            <div className="faint" style={{ fontSize: 13 }}>Test-set results are not available in this build, so only this photo's own values are drawn.</div>
          )}
          {v && M.roc?.length > 1 && (
            <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: 22, alignItems: 'start' }}>
              <Roc points={M.roc} auc={v.auc} ops={opPoints()} />
              <RateRows rows={[
                { label: 'Genuine photos flagged as AI', v: v.false_positive_rate, ci: v.fpr_95ci, color: C.ai, detail: `of ${v.n_real} genuine test photos` },
                { label: 'AI edits cleared as genuine', v: v.false_negative_rate, ci: v.fnr_95ci, color: C.ai, detail: `of ${v.n_ai} AI-edited test photos` },
                { label: 'Left inconclusive', v: v.inconclusive_rate, color: C.unclear, detail: `of all ${v.n} test photos` },
                { label: 'AI edits caught', v: v.ai_flagged_rate, color: C.real },
                { label: 'Genuine photos cleared', v: v.real_cleared_rate, color: C.real },
              ]} />
            </div>
          )}
          {v && M.by_kind && <KindRows by={M.by_kind} />}
          <PushBars
            label="What pushed this photo's score"
            rows={[...t.contributions].sort((x, y) => Math.abs(y.push) - Math.abs(x.push)).map((c) => ({ name: FEATURE_TEXT[c.name] ?? c.name, v: c.push, detail: `measured value ${fmtFeature(c.name, c.value)}` }))}
            posLabel="towards AI" negLabel="towards camera"
            note="Each bar is how far one measurement of the TraceNet map or the file moved the calibrated model's score (in log-odds). Their sum, plus a constant, gives the probability."
          />
          <Histogram
            label="TraceNet scores across this photo"
            counts={[t.regions.qHist]}
            names={['map cells']}
            colors={[C.ai]}
            normalise
            vlines={[{ v: 0.2, label: 'green below' }, { v: 0.6, label: 'red from' }]}
            xLabel="TraceNet score per map cell"
            note="Share of the map in each score band. A camera photo sits almost entirely near 0; an edit adds a tail on the right."
          />
        </section>
      )}

      {ela && ela.hist && (
        <section style={{ display: 'grid', gap: 12 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Error level analysis</h3>
          <Histogram
            label={`Error level of the ${ela.blocks.toLocaleString()} blocks of 16 × 16 pixels`}
            counts={[ela.hist]}
            names={['blocks']}
            colors={[C.unclear]}
            x0={0} x1={ela.histMax}
            xFmt={(x) => x.toFixed(1)}
            vlines={[{ v: ela.cutLow, label: 'low cut-off' }, { v: ela.cutHigh, label: 'high cut-off' }]}
            marker={{ v: ela.median, label: `median ${ela.median.toFixed(2)}` }}
            xLabel="mean change after re-saving at 90% (0–255 scale)"
            note={`${pct(ela.outlierShare, 1)} of blocks fall outside the cut-offs (median ± 3.5 robust deviations). Edges and text also stand out, so read this with the ELA map.`}
          />
        </section>
      )}

      {a.threats && (
        <section style={{ display: 'grid', gap: 12 }}>
          <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Hidden threats</h3>
          <Profile label="Entropy across the file" values={a.threats.stats.entropyProfile} yMax={8} yFmt={(x) => `${x.toFixed(1)} bits`} xFmt={(f) => (f === 0 ? 'start' : f === 1 ? 'end' : `${Math.round(f * 100)}%`)} hlines={[{ v: 7.9, label: 'encrypted or compressed data' }]} />
          {a.threats.stego?.channels && <ChiRows ch={a.threats.stego.channels} />}
        </section>
      )}

      {a.prnu && <PrnuGraph a={a} />}
      {a.lighting && <LightGraph a={a} />}
      {(!a.prnu || !a.lighting) && <div className="faint" style={{ fontSize: 13 }}>{!a.prnu && !a.lighting ? 'Sensor fingerprint and lighting graphs appear' : !a.prnu ? 'The sensor fingerprint graph appears' : 'The lighting graph appears'} here once that tool is run from its tab.</div>}
      <div className="faint" style={{ fontSize: 12 }}>{results.length} checks in this case.</div>
    </div>
  );
  return out;

  function opPoints() {
    const vv = M.verdict;
    const pts: { fpr: number; tpr: number; label: string }[] = [];
    if (vv.false_positive_rate !== null && vv.ai_flagged_rate !== null) pts.push({ fpr: vv.false_positive_rate, tpr: vv.ai_flagged_rate, label: 'AI above' });
    if (vv.real_cleared_rate !== null && vv.false_negative_rate !== null) pts.push({ fpr: 1 - vv.real_cleared_rate, tpr: 1 - vv.false_negative_rate, label: 'no AI below' });
    return pts;
  }
}

function fmtFeature(name: string, v: number) {
  if (['n_blobs'].includes(name)) return String(Math.round(v));
  if (['bits_per_pixel', 'log_bpp', 'p99_x_log_bpp', 'sharpness', 'blob_strength'].includes(name)) return v.toFixed(3);
  return pct(v, 2);
}

const GEN_TEXT: Record<string, string> = { lama: 'LaMa', mat: 'MAT', migan: 'MI-GAN', ldm: 'latent diffusion', fcf: 'FCF', zits: 'ZITS' };
/** editors TraceNet v2 never saw in training */
const UNSEEN = new Set(['zits']);

function kindText(k: string): string {
  const [gen, save] = k.split('_');
  const saved = save === 'orig' ? 'camera original' : save === 'q92' ? 're-saved at 92%' : save === 'wa' ? 'WhatsApp-style copy' : save;
  if (gen === 'real') return `Genuine, ${saved}`;
  return `AI edit (${GEN_TEXT[gen] ?? gen}${UNSEEN.has(gen) ? ', not seen in training' : ''}), ${save === 'wa' ? 'WhatsApp-style copy' : 'saved at 92%'}`;
}

function KindRows({ by }: { by: Record<string, { n: number; ai_flagged_rate: number | null; real_cleared_rate: number | null; inconclusive_rate: number; false_positive_rate: number | null; false_negative_rate: number | null }> }) {
  const rows = Object.entries(by).map(([k, b]) => {
    const isAi = !k.startsWith('real');
    const right = isAi ? b.ai_flagged_rate : b.real_cleared_rate;
    const wrong = isAi ? b.false_negative_rate : b.false_positive_rate;
    return { k, n: b.n, right: right ?? 0, wrong: wrong ?? 0, unc: b.inconclusive_rate, isAi };
  });
  return (
    <figure style={{ margin: 0, display: 'grid', gap: 6 }}>
      <figcaption style={{ fontSize: 13, fontWeight: 600 }}>Results by kind of test photo</figcaption>
      <div className="row" style={{ gap: 14, flexWrap: 'wrap', fontSize: 12 }}>
        <span><span style={{ color: C.real }}>■</span> <span className="dim">right</span></span>
        <span><span style={{ color: C.unclear }}>■</span> <span className="dim">inconclusive</span></span>
        <span><span style={{ color: C.ai }}>■</span> <span className="dim">wrong</span></span>
      </div>
      <div style={{ display: 'grid', gap: 6 }}>
        {rows.map((r) => (
          <div key={r.k} style={{ display: 'grid', gridTemplateColumns: 'minmax(150px, 220px) 1fr', gap: 10, alignItems: 'center', fontSize: 12.5 }}>
            <span>{kindText(r.k)} <span className="faint">({r.n})</span></span>
            <div style={{ display: 'flex', height: 14, borderRadius: 4, overflow: 'hidden', gap: 2 }} title={`${pct(r.right, 1)} right · ${pct(r.unc, 1)} inconclusive · ${pct(r.wrong, 1)} wrong`}>
              {r.right > 0 && <span style={{ width: `${r.right * 100}%`, background: C.real }} />}
              {r.unc > 0 && <span style={{ width: `${r.unc * 100}%`, background: C.unclear }} />}
              {r.wrong > 0 && <span style={{ width: `${r.wrong * 100}%`, background: C.ai }} />}
            </div>
          </div>
        ))}
      </div>
    </figure>
  );
}

function ChiRows({ ch }: { ch: Record<string, { chi_p: (number | null)[]; rs: number | null }> }) {
  const series = Object.entries(ch).filter(([, c]) => c.chi_p.some((x) => x !== null));
  if (!series.length) return null;
  return (
    <div className="grid" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 18 }}>
      {series.map(([name, c]) => (
        <Profile key={name} label={`LSB chi-square, ${name} channel${c.rs !== null ? ` (RS estimate ${pct(c.rs, 1)})` : ''}`}
          values={c.chi_p.map((x) => x ?? 0)} yMax={1} yFmt={(x) => pct(x)} xFmt={(f) => `${Math.round(f * 100)}% of the pixels`}
          hlines={[{ v: 0.95, label: 'suspicious above' }]} color={C.unclear}
          note="Probability of an embedded message, read cumulatively from the top of the picture. Clean photos stay near 0." />
      ))}
    </div>
  );
}

function PrnuGraph({ a }: { a: Analysis }) {
  const p = a.prnu!;
  return (
    <section style={{ display: 'grid', gap: 12 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Camera sensor fingerprint</h3>
      <PceChart p={p} />
    </section>
  );
}

function LightGraph({ a }: { a: Analysis }) {
  const l = a.lighting!;
  const cols = ['#8fd3bd', '#e9a85b', '#d68cff', '#7fb2ff', '#ff8f8f', '#f1e27a'];
  return (
    <section style={{ display: 'grid', gap: 12, maxWidth: 360 }}>
      <h3 className="section-title" style={{ fontSize: 24, color: 'var(--crimson-300)' }}>Lighting</h3>
      <Polar label={`Light direction per traced object (largest difference ${l.spreadDeg.toFixed(0)}°)`} arrows={l.objects.map((o, i) => ({ deg: o.deg, label: o.name, color: cols[i % cols.length], detail: `fit R² ${o.r2.toFixed(2)}` }))} />
    </section>
  );
}

export { FEATURES };
