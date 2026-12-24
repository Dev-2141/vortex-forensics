/**
 * Light direction from occluding contours, after Johnson & Farid 2005 ("Exposing digital
 * forgeries by detecting inconsistencies in lighting").
 *
 * Along the outline of a matte, curved object the surface normal lies in the image plane, so
 * the brightness just inside the outline follows I = N·L + A, with N the outward normal, L the
 * 2-D light direction and A the ambient term. The analyst clicks points along an outline; we
 * resample it every few pixels, read the brightness a few pixels inside, and solve for L by
 * least squares. Objects lit by the same light should give directions that agree.
 * The 30° agreement limit is a rule of thumb, not measured by Vortex.
 */

export const AGREE_DEG = 30;

export interface Outline { name: string; points: [number, number][] } // in preview pixels
export interface LightFit { name: string; deg: number; strength: number; ambient: number; r2: number; samples: number }
export interface LightingResult {
  objects: LightFit[];
  /** largest angle between any two objects */
  spreadDeg: number;
  agree: boolean;
  imageSize: [number, number];
  outlines: Outline[];
}

export function lumaOf(img: ImageData) {
  const { data, width, height } = img;
  const y = new Float32Array(width * height);
  for (let p = 0, i = 0; p < y.length; p++, i += 4) y[p] = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
  return { y, width, height };
}

function sample(L: { y: Float32Array; width: number; height: number }, x: number, y: number) {
  let s = 0, n = 0;
  for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
    const xx = Math.round(x + dx), yy = Math.round(y + dy);
    if (xx < 0 || yy < 0 || xx >= L.width || yy >= L.height) continue;
    s += L.y[yy * L.width + xx]; n++;
  }
  return n ? s / n : NaN;
}

/** Resample the clicked polyline every `step` pixels. */
function resample(pts: [number, number][], step = 4): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x0, y0] = pts[i], [x1, y1] = pts[i + 1];
    const d = Math.hypot(x1 - x0, y1 - y0);
    const n = Math.max(1, Math.floor(d / step));
    for (let k = 0; k < n; k++) out.push([x0 + ((x1 - x0) * k) / n, y0 + ((y1 - y0) * k) / n]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

export function fitOutline(L: { y: Float32Array; width: number; height: number }, o: Outline, inset = 3): LightFit | null {
  if (o.points.length < 3) return null;
  const pts = resample(o.points);
  // outward = away from the centre of the object; the centre is taken as the centroid of the clicks
  const cx = o.points.reduce((s, p) => s + p[0], 0) / o.points.length;
  const cy = o.points.reduce((s, p) => s + p[1], 0) / o.points.length;
  let rows: [number, number, number][] = [];
  for (let i = 1; i < pts.length - 1; i++) {
    const tx = pts[i + 1][0] - pts[i - 1][0], ty = pts[i + 1][1] - pts[i - 1][1];
    const tl = Math.hypot(tx, ty); if (!tl) continue;
    let nx = ty / tl, ny = -tx / tl;
    if ((pts[i][0] - cx) * nx + (pts[i][1] - cy) * ny < 0) { nx = -nx; ny = -ny; }
    const I = sample(L, pts[i][0] - nx * inset, pts[i][1] - ny * inset);
    if (!Number.isFinite(I) || I > 250 || I < 3) continue; // clipped pixels carry no shading
    // image y points down; turn it so that up is positive
    rows.push([nx, -ny, I]);
  }
  if (rows.length < 6) return null;
  // least squares for [Lx, Ly, A]: (MᵀM) v = Mᵀb
  const fit = (rs: [number, number, number][]) => {
    const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
    for (const [nx, ny, I] of rs) {
      const r = [nx, ny, 1];
      for (let a = 0; a < 3; a++) { b[a] += r[a] * I; for (let c = 0; c < 3; c++) M[a][c] += r[a] * r[c]; }
    }
    return solve3(M, b);
  };
  let v = fit(rows);
  if (!v) return null;
  // Points facing away from the light sit in attached shadow, where the brightness stops
  // following N·L; leave out those that face away and are darker than average, then refit.
  for (let it = 0; it < 3; it++) {
    const m = rows.reduce((s, r) => s + r[2], 0) / rows.length;
    const kept = rows.filter(([nx, ny, I]) => v![0] * nx + v![1] * ny > 0 || I >= m);
    if (kept.length === rows.length || kept.length < 6) break;
    const v2 = fit(kept);
    if (!v2) break;
    rows = kept; v = v2;
  }
  const mean = rows.reduce((s, r) => s + r[2], 0) / rows.length;
  let ssr = 0, sst = 0;
  for (const [nx, ny, I] of rows) { const f = v[0] * nx + v[1] * ny + v[2]; ssr += (I - f) ** 2; sst += (I - mean) ** 2; }
  let deg = (Math.atan2(v[1], v[0]) * 180) / Math.PI;
  if (deg < 0) deg += 360;
  return { name: o.name, deg, strength: Math.hypot(v[0], v[1]), ambient: v[2], r2: sst > 0 ? 1 - ssr / sst : 0, samples: rows.length };
}

function solve3(M: number[][], b: number[]): number[] | null {
  const A = M.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-9) return null;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 3; r++) if (r !== c) {
      const f = A[r][c] / A[c][c];
      for (let k = c; k < 4; k++) A[r][k] -= f * A[c][k];
    }
  }
  return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
}

export function angleBetween(a: number, b: number) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

export function analyseLighting(L: { y: Float32Array; width: number; height: number }, outlines: Outline[]): LightingResult {
  const objects = outlines.map((o) => fitOutline(L, o)).filter(Boolean) as LightFit[];
  let spread = 0;
  for (let i = 0; i < objects.length; i++) for (let j = i + 1; j < objects.length; j++) spread = Math.max(spread, angleBetween(objects[i].deg, objects[j].deg));
  return { objects, spreadDeg: spread, agree: spread <= AGREE_DEG, imageSize: [L.width, L.height], outlines };
}
