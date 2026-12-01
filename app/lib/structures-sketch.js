// Geometry helpers for drawing and picking structures and search ranges in the sketch
// (SPEC_ETAPPE5 3.2.1, 12). Pure functions, no DOM access, no imports from core/geometry.js.

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isPoint = (p) => Array.isArray(p) && p.length >= 2 && isNum(p[0]) && isNum(p[1]);

const cross2 = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

/** Distance from point (x, z) to segment a -> b. */
function distanceToSegment(x, z, a, b) {
  const dx = b[0] - a[0];
  const dz = b[1] - a[1];
  const len2 = dx * dx + dz * dz;
  let t = len2 === 0 ? 0 : ((x - a[0]) * dx + (z - a[1]) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (a[0] + t * dx), z - (a[1] + t * dz));
}

function segmentsIntersectOrTouch(a, b, c, d, tol = 1e-9) {
  if (
    Math.max(a[0], b[0]) < Math.min(c[0], d[0]) - tol ||
    Math.max(c[0], d[0]) < Math.min(a[0], b[0]) - tol ||
    Math.max(a[1], b[1]) < Math.min(c[1], d[1]) - tol ||
    Math.max(c[1], d[1]) < Math.min(a[1], b[1]) - tol
  ) {
    return false;
  }
  const o1 = cross2(a, b, c);
  const o2 = cross2(a, b, d);
  const o3 = cross2(c, d, a);
  const o4 = cross2(c, d, b);
  if (((o1 > 0 && o2 < 0) || (o1 < 0 && o2 > 0)) && ((o3 > 0 && o4 < 0) || (o3 < 0 && o4 > 0))) {
    return true;
  }
  return (
    distanceToSegment(a[0], a[1], c, d) <= tol ||
    distanceToSegment(b[0], b[1], c, d) <= tol ||
    distanceToSegment(c[0], c[1], a, b) <= tol ||
    distanceToSegment(d[0], d[1], a, b) <= tol
  );
}

/**
 * Copy of a raw polygon without a trailing duplicate closing vertex (SPEC_ETAPPE5 3.1).
 * Returns null if the raw list is not a list of finite [x, z] points.
 */
export function cleanStructurePolygon(raw, tol = 1e-9) {
  if (!Array.isArray(raw) || raw.length === 0 || !raw.every(isPoint)) return null;
  const pts = raw.map(([x, z]) => [x, z]);
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(last[0] - first[0], last[1] - first[1]) <= tol) pts.pop();
  }
  return pts;
}

/** Area (>= 0) and centroid of a simple polygon. */
export function polygonAreaCentroid(poly) {
  const n = poly.length;
  let a2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[(i + 1) % n];
    const cr = x0 * z1 - x1 * z0;
    a2 += cr;
    cx += (x0 + x1) * cr;
    cz += (z0 + z1) * cr;
  }
  if (Math.abs(a2) < 1e-300) {
    let mx = 0;
    let mz = 0;
    for (const [x, z] of poly) {
      mx += x;
      mz += z;
    }
    return { area: 0, cx: mx / (n || 1), cz: mz / (n || 1) };
  }
  return { area: Math.abs(a2) / 2, cx: cx / (3 * a2), cz: cz / (3 * a2) };
}

/** Simple polygon check matching SPEC_ETAPPE5 3.2.1. */
export function isSimplePolygon(poly, tol = 1e-9) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= tol) return false;
  }
  // adjacent edges must not fold back onto each other
  for (let i = 0; i < n; i++) {
    const prev = poly[(i + n - 1) % n];
    const curr = poly[i];
    const next = poly[(i + 1) % n];
    const ux = prev[0] - curr[0];
    const uz = prev[1] - curr[1];
    const vx = next[0] - curr[0];
    const vz = next[1] - curr[1];
    const lu = Math.hypot(ux, uz);
    const lv = Math.hypot(vx, vz);
    const sinA = Math.abs(ux * vz - uz * vx) / (lu * lv);
    const cosA = (ux * vx + uz * vz) / (lu * lv);
    if (sinA <= 1e-9 && cosA > 0) return false;
  }
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue;
      if (segmentsIntersectOrTouch(a, b, poly[j], poly[(j + 1) % n], tol)) return false;
    }
  }
  return true;
}

/**
 * Valid polygon per SPEC_ETAPPE5 3.2.1: >= 3 finite corners, simple, area > 1e-6 m^2.
 * Returns the cleaned polygon when valid, or null otherwise.
 */
export function isValidStructurePolygon(raw) {
  const poly = cleanStructurePolygon(raw);
  if (!poly || poly.length < 3) return null;
  if (!isSimplePolygon(poly)) return null;
  if (!(polygonAreaCentroid(poly).area > 1e-6)) return null;
  return poly;
}

/** Strict ray-casting test for whether (x, z) lies inside `poly`. */
export function pointInPolygon(poly, x, z) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z)) {
      const xHit = xi + ((z - zi) * (xj - xi)) / (zj - zi);
      if (x < xHit) inside = !inside;
    }
  }
  return inside;
}

/** Minimum distance from (x, z) to the edges of `poly`. */
export function distanceToPolygonBoundary(poly, x, z) {
  let best = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const d = distanceToSegment(x, z, poly[i], poly[(i + 1) % n]);
    if (d < best) best = d;
  }
  return best;
}

/**
 * Interior point well inside `poly` for placing the structure ID label,
 * working reliably for both convex and non-convex shapes (such as L-shaped retaining walls).
 */
export function interiorLabelPoint(poly) {
  const { cx, cz } = polygonAreaCentroid(poly);
  const candidates = [[cx, cz]];

  const uniqueSorted = (vals) => {
    const s = [...vals].sort((a, b) => a - b);
    const out = [];
    for (const v of s) if (out.length === 0 || v - out[out.length - 1] > 1e-9) out.push(v);
    return out;
  };
  const midpoints = (sorted) => {
    const out = [];
    for (let i = 0; i < sorted.length - 1; i++) out.push((sorted[i] + sorted[i + 1]) / 2);
    return out;
  };

  const zs = midpoints(uniqueSorted(poly.map((p) => p[1])));
  zs.push(cz);
  for (const z of zs) {
    const xs = [];
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      if ((z0 > z) !== (z1 > z)) xs.push(x0 + ((z - z0) * (x1 - x0)) / (z1 - z0));
    }
    xs.sort((a, b) => a - b);
    for (let i = 0; i + 1 < xs.length; i += 2) candidates.push([(xs[i] + xs[i + 1]) / 2, z]);
  }

  const xs = midpoints(uniqueSorted(poly.map((p) => p[0])));
  xs.push(cx);
  for (const x of xs) {
    const hits = [];
    for (let i = 0; i < poly.length; i++) {
      const [x0, z0] = poly[i];
      const [x1, z1] = poly[(i + 1) % poly.length];
      if ((x0 > x) !== (x1 > x)) hits.push(z0 + ((x - x0) * (z1 - z0)) / (x1 - x0));
    }
    hits.sort((a, b) => a - b);
    for (let i = 0; i + 1 < hits.length; i += 2) candidates.push([x, (hits[i] + hits[i + 1]) / 2]);
  }

  let best = null;
  let bestDist = -1;
  let bestCent = Infinity;
  for (const pt of candidates) {
    if (!pointInPolygon(poly, pt[0], pt[1])) continue;
    const d = distanceToPolygonBoundary(poly, pt[0], pt[1]);
    const dc = Math.hypot(pt[0] - cx, pt[1] - cz);
    if (d > bestDist + 1e-9 || (Math.abs(d - bestDist) <= 1e-9 && dc < bestCent)) {
      best = pt;
      bestDist = d;
      bestCent = dc;
    }
  }
  return best || [cx, cz];
}

/**
 * Drawable structures of a model (SPEC_ETAPPE5 12): every structure whose polygon satisfies
 * rule 3.2.1 is drawn, even if ID, gamma, OUTSIDE, ABOVE_GROUND or OVERLAP has an error.
 */
export function drawableStructures(model) {
  if (!isObject(model) || !Array.isArray(model.structures)) return [];
  const out = [];
  model.structures.forEach((st, index) => {
    if (!isObject(st)) return;
    const poly = isValidStructurePolygon(st.polygon);
    if (!poly) return;
    out.push({
      index,
      id: typeof st.id === 'string' ? st.id : '',
      name: typeof st.name === 'string' ? st.name : '',
      points: poly,
      labelPoint: interiorLabelPoint(poly),
    });
  });
  return out;
}

/**
 * Find the topmost drawable structure containing (x, z) in its interior, or null.
 * Used for double-click editing of structure properties (SPEC_ETAPPE5 12).
 */
export function hitStructureInterior(structures, x, z) {
  if (!Array.isArray(structures)) return null;
  for (let i = structures.length - 1; i >= 0; i--) {
    if (pointInPolygon(structures[i].points, x, z)) return structures[i];
  }
  return null;
}

/** Height of a polyline at x (higher value at vertical steps), or null outside its x span. */
function groundHeightAt(ground, x) {
  let best = null;
  for (let i = 0; i < ground.length; i++) {
    const [x1, z1] = ground[i];
    if (x1 === x) best = best === null ? z1 : Math.max(best, z1);
    if (i === 0) continue;
    const [x0, z0] = ground[i - 1];
    if (x0 !== x1 && x >= Math.min(x0, x1) && x <= Math.max(x0, x1)) {
      const z = z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
      best = best === null ? z : Math.max(best, z);
    }
  }
  return best;
}

/**
 * Horizontal bracket descriptors for search.entry and search.exit at ground level
 * (SPEC_ETAPPE5 12: shown only while the Search panel is open, never in export).
 */
export function searchRangeGeometry(search, ground) {
  if (!isObject(search) || !Array.isArray(ground) || ground.length < 2) return [];
  const gxMin = Math.min(...ground.map((p) => p[0]));
  const gxMax = Math.max(...ground.map((p) => p[0]));
  const out = [];
  for (const kind of ['entry', 'exit']) {
    const r = search[kind];
    if (!isObject(r) || !isNum(r.xMin) || !isNum(r.xMax) || !(r.xMin <= r.xMax)) continue;
    let zMax = -Infinity;
    const a = Math.max(r.xMin, gxMin);
    const b = Math.min(r.xMax, gxMax);
    if (a <= b) {
      const za = groundHeightAt(ground, a);
      const zb = groundHeightAt(ground, b);
      if (za !== null) zMax = Math.max(zMax, za);
      if (zb !== null) zMax = Math.max(zMax, zb);
      for (const [gx, gz] of ground) {
        if (gx >= a && gx <= b) zMax = Math.max(zMax, gz);
      }
    } else {
      // range lies completely outside the ground span: place at the nearest ground end height
      const nearest = r.xMax < gxMin ? ground[0][1] : ground[ground.length - 1][1];
      zMax = nearest;
    }
    if (Number.isFinite(zMax)) out.push({ kind, xMin: r.xMin, xMax: r.xMax, z: zMax });
  }
  return out;
}
