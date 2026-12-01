// Wall sliding sketch geometry: base joint, substitute wall, stacked horizontal pressure
// diagram with values from `wallResult.pressure` (SPEC_ETAPPE5 26a.2), and design force arrows.
// Pure functions, no DOM access, no imports from core/wall/* internals, no pressure recalculation.

import { isValidStructurePolygon } from './structures-sketch.js';
import { slopeDirection } from './supports-sketch.js';
import { formatForce } from './numbers.js';
import { hasWall } from './wall-edit.js';

const TOL = 1e-9;
const BASE_TOL = 1e-3; // SPEC_ETAPPE5 2, 19.1: t_B = 0.001 m

// SPEC_ETAPPE5 26a.2: common scale per wall with peak total horizontal pressure = 28% of H_E.
const DIAGRAM_WIDTH_RATIO = 0.28;
const ARROW_MIN_PX = 26;
const ARROW_MAX_PX = 58;
const ARROW_HEAD_LEN = 8;
const ARROW_HEAD_HALF = 4;
/** Minimum vertical separation in pixels between pressure diagram labels (SPEC 26a.2). */
export const PRESSURE_LABEL_LINE_HEIGHT_PX = 15;

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

function distanceToSegment(x, z, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  let t = len2 === 0 ? 0 : ((x - a[0]) * dx + (z - a[1]) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz));
}

/** Height of a polyline at x approaching from side `sign` (+1 = from right / +x, -1 = from left / -x). */
function polylineHeightFromSide(poly, x, sign) {
  if (!Array.isArray(poly) || poly.length < 2) return null;
  for (let i = 0; i < poly.length - 1; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[i + 1];
    if (!isNum(x0) || !isNum(z0) || !isNum(x1) || !isNum(z1)) continue;
    if (x1 - x0 <= 1e-12) continue;
    const match = sign > 0
      ? x0 <= x + 1e-12 && x < x1 - 1e-12
      : x0 < x - 1e-12 && x <= x1 + 1e-12;
    if (match) return z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
  }
  let best = null;
  for (let i = 0; i < poly.length; i++) {
    const [x1, z1] = poly[i];
    if (!isNum(x1) || !isNum(z1)) continue;
    if (Math.abs(x1 - x) <= 1e-12) best = best === null ? z1 : Math.max(best, z1);
    if (i === 0) continue;
    const [x0, z0] = poly[i - 1];
    if (!isNum(x0) || !isNum(z0) || x1 === x0) continue;
    if (x >= Math.min(x0, x1) - 1e-12 && x <= Math.max(x0, x1) + 1e-12) {
      const z = z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
      best = best === null ? z : Math.max(best, z);
    }
  }
  return best;
}

/** Lower convex hull base segment [leftPt, rightPt] if straight within BASE_TOL, else null (SPEC 19.1). */
function lowerBaseSegment(poly) {
  const sorted = poly.map(([x, z]) => [x, z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lowByX = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] - lowByX[lowByX.length - 1][0] > 1e-12) lowByX.push(sorted[i]);
  }
  if (lowByX.length < 2) return null;
  const hull = [];
  for (const pt of lowByX) {
    while (hull.length >= 2) {
      const a = hull[hull.length - 2];
      const b = hull[hull.length - 1];
      const cr = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]);
      if (cr <= 0) hull.pop();
      else break;
    }
    hull.push(pt);
  }
  const a = hull[0];
  const b = hull[hull.length - 1];
  for (let i = 1; i < hull.length - 1; i++) {
    if (distanceToSegment(hull[i][0], hull[i][1], a, b) > BASE_TOL) return null;
  }
  return b[0] - a[0] > TOL ? [a, b] : null;
}

/**
 * Pre-run wall geometry for the sketch (SPEC_ETAPPE5 26): for every structure with `wall`
 * and a valid polygon with an unambiguous base joint, returns the base joint [P, F] and
 * dashed substitute wall [[xF, zF], [xF, zTop]] (null if ground height is unavailable or <= zF).
 */
export function wallSketchGeometry(model) {
  if (!isObject(model) || !Array.isArray(model.structures)) return [];
  const dir = slopeDirection(model);
  const ground = Array.isArray(model.ground) ? model.ground : [];
  const out = [];
  model.structures.forEach((st, index) => {
    if (!hasWall(st)) return;
    const poly = isValidStructurePolygon(st.polygon);
    if (!poly) return;
    const seg = lowerBaseSegment(poly);
    if (!seg) return;
    const [leftPt, rightPt] = seg;
    const P = dir === 'left' ? leftPt : rightPt;
    const F = dir === 'left' ? rightPt : leftPt;
    const backfillSign = dir === 'left' ? 1 : -1;
    const zTop = polylineHeightFromSide(ground, F[0], backfillSign);
    const substituteWall = zTop !== null && zTop > F[1] + TOL ? [F, [F[0], zTop]] : null;
    out.push({
      id: typeof st.id === 'string' ? st.id : '',
      index,
      base: [P, F],
      substituteWall,
      backfillSign,
    });
  });
  return out;
}

// ---------- pressure profile evaluation & stacking (SPEC_ETAPPE5 26a.1, 26a.2) ----------

/** Linearly evaluate a descending-z pressure point list on sub-interval [zLo, zHi]. */
export function evalPressureOnInterval(points, zHi, zLo) {
  if (!Array.isArray(points) || points.length < 2) return { eTop: 0, eBot: 0 };
  const zMid = 0.5 * (zHi + zLo);
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i];
    const p1 = points[i + 1];
    if (!isObject(p0) || !isObject(p1) || !isNum(p0.z) || !isNum(p1.z) || !isNum(p0.e) || !isNum(p1.e)) continue;
    const dz = p0.z - p1.z;
    if (!(dz > TOL)) continue; // skip jump segment
    if (zMid <= p0.z + TOL && zMid >= p1.z - TOL) {
      const eTop = p0.e + ((p1.e - p0.e) * (p0.z - zHi)) / dz;
      const eBot = p0.e + ((p1.e - p0.e) * (p0.z - zLo)) / dz;
      return { eTop: Math.max(0, eTop), eBot: Math.max(0, eBot) };
    }
  }
  return { eTop: 0, eBot: 0 };
}

/** Collect all unique descending elevations across all components of `pressure`. */
export function collectPressureElevations(pressure, zTop, zF) {
  const raw = [];
  if (isNum(zTop)) raw.push(zTop);
  if (isNum(zF)) raw.push(zF);
  const addPts = (pts) => {
    if (!Array.isArray(pts)) return;
    for (const p of pts) if (isObject(p) && isNum(p.z)) raw.push(p.z);
  };
  if (isObject(pressure)) {
    addPts(pressure.soil);
    addPts(pressure.surcharge);
    addPts(pressure.water);
    if (Array.isArray(pressure.extra)) {
      for (const ex of pressure.extra) if (isObject(ex)) addPts(ex.points);
    }
  }
  if (!raw.length) return [];
  raw.sort((a, b) => b - a);
  const out = [raw[0]];
  for (let i = 1; i < raw.length; i++) {
    if (out[out.length - 1] - raw[i] > TOL) out.push(raw[i]);
  }
  return out;
}

function dedupePoly(pts) {
  const out = [];
  for (const p of pts) {
    const prev = out[out.length - 1];
    if (!prev || Math.hypot(p[0] - prev[0], p[1] - prev[1]) > 1e-9) out.push(p);
  }
  if (out.length >= 2 && Math.hypot(out[0][0] - out[out.length - 1][0], out[0][1] - out[out.length - 1][1]) <= 1e-9) {
    out.pop();
  }
  return out;
}

/**
 * Build stacked horizontal pressure diagram strictly from `wallResult.pressure` and `wallResult.base`
 * (SPEC_ETAPPE5 26a.1, 26a.2; no recalculation of soil/surcharge/water pressures).
 *
 * Returns { id, base, substituteWall, backfillSign, maxPressure, scale, bands, polygon, labels, title }
 * or null when `pressure` has no positive values.
 */
export function wallPressureDiagram(wallResult) {
  if (!isObject(wallResult) || !isObject(wallResult.base) || !isObject(wallResult.pressure)) return null;
  const { P, F } = wallResult.base;
  if (!Array.isArray(P) || !Array.isArray(F) || !isNum(P[0]) || !isNum(P[1]) || !isNum(F[0]) || !isNum(F[1])) return null;
  const xF = F[0];
  const zF = F[1];
  const pr = wallResult.pressure;

  // Determine substitute wall top zTop from pressure points (falling back to Kh[0].zTop)
  const khTop = Array.isArray(wallResult.Kh) && wallResult.Kh.length && isNum(wallResult.Kh[0].zTop) ? wallResult.Kh[0].zTop : null;
  const zsInit = collectPressureElevations(pr, khTop, zF);
  if (zsInit.length < 2) return null;
  const zTop = zsInit[0];
  const zBot = zsInit[zsInit.length - 1];
  const HE = zTop - zBot;
  if (!(HE > TOL)) return null;

  const backfillSign = F[0] >= P[0] ? 1 : -1;

  // Components in SPEC 26a.2 stacking order from substitute wall outwards: soil, surcharge, water, extra[i]
  const components = [];
  if (Array.isArray(pr.soil) && pr.soil.length >= 2) {
    components.push({ kind: 'soil', name: null, points: pr.soil });
  }
  if (Array.isArray(pr.surcharge) && pr.surcharge.length >= 2) {
    components.push({ kind: 'surcharge', name: null, points: pr.surcharge });
  }
  if (Array.isArray(pr.water) && pr.water.length >= 2) {
    components.push({ kind: 'water', name: null, points: pr.water });
  }
  if (Array.isArray(pr.extra)) {
    pr.extra.forEach((ex, idx) => {
      if (isObject(ex) && Array.isArray(ex.points) && ex.points.length >= 2) {
        components.push({ kind: 'extra', name: String(ex.name ?? ''), index: idx, points: ex.points });
      }
    });
  }
  if (!components.length) return null;

  // Evaluate and stack every component on every elementary interval [zLo, zHi]
  const intervals = [];
  let maxPressure = 0;
  for (let i = 0; i < zsInit.length - 1; i++) {
    const zHi = zsInit[i];
    const zLo = zsInit[i + 1];
    let curTop = 0;
    let curBot = 0;
    const slices = components.map((comp) => {
      const { eTop, eBot } = evalPressureOnInterval(comp.points, zHi, zLo);
      const slice = {
        inTop: curTop,
        inBot: curBot,
        outTop: curTop + eTop,
        outBot: curBot + eBot,
        eTop,
        eBot,
      };
      curTop = slice.outTop;
      curBot = slice.outBot;
      return slice;
    });
    if (curTop > maxPressure) maxPressure = curTop;
    if (curBot > maxPressure) maxPressure = curBot;
    intervals.push({ zHi, zLo, sumTop: curTop, sumBot: curBot, slices });
  }
  if (!(maxPressure > TOL)) return null;

  const scale = (DIAGRAM_WIDTH_RATIO * HE) / maxPressure;
  const xAt = (e) => xF + backfillSign * e * scale;

  // Build closed polygon(s) for each component (splitting at gaps where the component is zero)
  const bands = components.map((comp, cIdx) => {
    const polygons = [];
    let run = [];
    const flush = () => {
      if (!run.length) return;
      const outer = [];
      const inner = [];
      for (const seg of run) {
        outer.push([xAt(seg.outTop), seg.zHi], [xAt(seg.outBot), seg.zLo]);
        inner.push([xAt(seg.inTop), seg.zHi], [xAt(seg.inBot), seg.zLo]);
      }
      const poly = dedupePoly([...outer, ...inner.reverse()]);
      if (poly.length >= 3) polygons.push(poly);
      run = [];
    };
    for (const iv of intervals) {
      const s = iv.slices[cIdx];
      if (s.eTop > TOL || s.eBot > TOL) run.push({ zHi: iv.zHi, zLo: iv.zLo, ...s });
      else flush();
    }
    flush();
    return { kind: comp.kind, ...(comp.name !== null ? { name: comp.name } : {}), polygons };
  }).filter((b) => b.polygons.length > 0);

  // Outer sum envelope polygon (starts at [xF, zTop] and ends at [xF, zBot], matching order 36 shape)
  const polygon = [[xF, zTop]];
  for (const iv of intervals) polygon.push([xAt(iv.sumTop), iv.zHi], [xAt(iv.sumBot), iv.zLo]);
  polygon.push([xF, zBot]);

  // ---- Value labels along the outer side of the diagram (SPEC 26a.2) ----
  // Priority: 1. top and bottom sum, 2. sum kinks/jumps, 3. extra pressure "Name e1 / e2 kPa"
  const labels = [];
  const first = intervals[0];
  const last = intervals[intervals.length - 1];
  labels.push({
    kind: 'sum',
    x: xAt(first.sumTop),
    z: first.zHi,
    text: formatForce(first.sumTop),
  });
  labels.push({
    kind: 'sum',
    x: xAt(last.sumBot),
    z: last.zLo,
    text: formatForce(last.sumBot),
  });

  // Intermediate kinks or jumps of the sum
  for (let i = 1; i < intervals.length; i++) {
    const prev = intervals[i - 1];
    const curr = intervals[i];
    const jump = Math.abs(curr.sumTop - prev.sumBot) > 1e-4;
    if (jump) {
      labels.push({
        kind: 'sum',
        x: xAt(Math.max(prev.sumBot, curr.sumTop)),
        z: curr.zHi,
        text: `${formatForce(prev.sumBot)} / ${formatForce(curr.sumTop)}`,
      });
    } else {
      const sPrev = (prev.sumBot - prev.sumTop) / (prev.zHi - prev.zLo);
      const sCurr = (curr.sumBot - curr.sumTop) / (curr.zHi - curr.zLo);
      if (Math.abs(sCurr - sPrev) > 1e-4) {
        labels.push({
          kind: 'sum',
          x: xAt(curr.sumTop),
          z: curr.zHi,
          text: formatForce(curr.sumTop),
        });
      }
    }
  }

  // Extra pressure annotations: "Name e1 / e2 kPa" at mid-elevation of the extra load (SPEC 26a.2)
  if (Array.isArray(pr.extra)) {
    for (const ex of pr.extra) {
      if (!isObject(ex) || !Array.isArray(ex.points) || ex.points.length < 2) continue;
      const pTop = ex.points[0];
      const pBot = ex.points[ex.points.length - 1];
      if (!isNum(pTop.z) || !isNum(pBot.z) || !isNum(pTop.e) || !isNum(pBot.e)) continue;
      const zMid = 0.5 * (pTop.z + pBot.z);
      // Outer x of the total sum at zMid
      const iv = intervals.find((seg) => zMid <= seg.zHi + TOL && zMid >= seg.zLo - TOL) || intervals[0];
      const frac = iv.zHi - iv.zLo > TOL ? (iv.zHi - zMid) / (iv.zHi - iv.zLo) : 0.5;
      const sumMid = iv.sumTop + (iv.sumBot - iv.sumTop) * frac;
      const name = String(ex.name ?? '').trim();
      const text = `${name ? `${name} ` : ''}${formatForce(pTop.e)} / ${formatForce(pBot.e)} kPa`;
      labels.push({ kind: 'extra', x: xAt(sumMid), z: zMid, text });
    }
  }

  // Short title above the figure: "e_h,k [kPa]" (SPEC 26a.2)
  const title = {
    x: xF + backfillSign * 0.5 * DIAGRAM_WIDTH_RATIO * HE,
    z: zTop,
    text: 'e_h,k [kPa]',
  };

  return {
    id: wallResult.id,
    base: [P, F],
    substituteWall: [[xF, zBot], [xF, zTop]],
    backfillSign,
    maxPressure,
    scale,
    bands,
    polygon,
    labels,
    title,
  };
}

/** Backwards-compatible alias (order 36 tests); delegates strictly to `wallPressureDiagram`. */
export const wallEarthPressureDiagram = (wallResult) => wallPressureDiagram(wallResult);

/**
 * Filter screen-space pressure labels so no two labels lie closer than `lineHeightPx` vertically
 * (SPEC_ETAPPE5 26a.2: when two labels are closer than one line height, the second is dropped).
 * Input: [{ x, y, text, kind }], returns the kept subset in input order.
 */
export function filterPressureLabels(screenLabels, lineHeightPx = PRESSURE_LABEL_LINE_HEIGHT_PX) {
  if (!Array.isArray(screenLabels)) return [];
  const kept = [];
  for (const lbl of screenLabels) {
    if (!lbl || !isNum(lbl.x) || !isNum(lbl.y)) continue;
    if (kept.some((k) => Math.abs(k.y - lbl.y) < lineHeightPx)) continue;
    kept.push(lbl);
  }
  return kept;
}

/**
 * Format a force name with design index ",d" (SPEC_ETAPPE5 26a.2):
 * "E_h" -> "E_h,d", "G_M" -> "G_M,d", "E_h,q (G)" -> "E_h,q,d (G)", "Verdichtung" -> "Verdichtung,d".
 */
export function designForceName(name) {
  const s = String(name ?? '').trim();
  if (!s) return ',d';
  const paren = s.indexOf(' (');
  if (paren > 0) return `${s.slice(0, paren)},d${s.slice(paren)}`;
  return `${s},d`;
}

/**
 * Force arrow descriptors for one wall result (drawn only when the sketch "Forces" switch is on).
 * Each arrow points in the direction of the design force (FxD, FzD) with its tip at (x, z),
 * labelled with design index ",d" (SPEC_ETAPPE5 26a.2).
 */
export function wallForceArrows(wallResult) {
  if (!isObject(wallResult) || !Array.isArray(wallResult.forces)) return [];
  const items = [];
  let maxMag = 0;
  for (const f of wallResult.forces) {
    if (!isObject(f) || !isNum(f.x) || !isNum(f.z) || !isNum(f.FxD) || !isNum(f.FzD)) continue;
    const mag = Math.hypot(f.FxD, f.FzD);
    if (!(mag > 1e-6)) continue;
    if (mag > maxMag) maxMag = mag;
    const kind = f.name === 'R_E' ? 'resistance' : (f.name === 'W_h' || f.name === 'U') ? 'water' : 'action';
    items.push({
      id: wallResult.id,
      name: f.name,
      x: f.x,
      z: f.z,
      ux: f.FxD / mag,
      uz: f.FzD / mag,
      magnitude: mag,
      kind,
      label: `${designForceName(f.name)} = ${formatForce(mag)} kN/m`,
    });
  }
  if (!items.length || !(maxMag > 0)) return [];
  return items.map((it) => ({
    ...it,
    lengthPx: ARROW_MIN_PX + ((ARROW_MAX_PX - ARROW_MIN_PX) * it.magnitude) / maxMag,
  }));
}

/**
 * Screen-space geometry of a vector arrow pointing INTO (tipX, tipY) along unit screen direction (dx, dy).
 * Returns { shaft: [[tailX, tailY], [tipX, tipY]], head: [tip, left, right], tail: [tailX, tailY] }.
 */
export function vectorArrowGeometry(tipX, tipY, dx, dy, lengthPx) {
  const len = Math.max(lengthPx, ARROW_HEAD_LEN + 4);
  const tailX = tipX - dx * len;
  const tailY = tipY - dy * len;
  const baseX = tipX - dx * ARROW_HEAD_LEN;
  const baseY = tipY - dy * ARROW_HEAD_LEN;
  const px = -dy * ARROW_HEAD_HALF;
  const py = dx * ARROW_HEAD_HALF;
  return {
    shaft: [[tailX, tailY], [baseX, baseY]],
    head: [[tipX, tipY], [baseX + px, baseY + py], [baseX - px, baseY - py]],
    tail: [tailX, tailY],
  };
}

/**
 * All wall overlays for a finished result: stacked pressure diagrams (from `result.walls[i].pressure`)
 * and design force arrows per wall. Returns [] when the result has no `walls`.
 */
export function buildWallOverlays(result) {
  if (!isObject(result) || !Array.isArray(result.walls) || !result.walls.length) return [];
  return result.walls.map((w) => {
    const diagram = wallPressureDiagram(w);
    const arrows = wallForceArrows(w);
    const base = isObject(w.base) && Array.isArray(w.base.P) && Array.isArray(w.base.F) ? [w.base.P, w.base.F] : null;
    return { id: w.id, base, diagram, arrows };
  });
}
