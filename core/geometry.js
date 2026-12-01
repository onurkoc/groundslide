// Plane geometry helpers for the slope-stability core.
// Pure functions, no DOM or browser access (SPEC chapter 11).
// Points are [x, z] pairs; a polyline is an array of points with
// non-decreasing x (vertical segments are allowed).

const T_TOL = 1e-9;

/** Touch tolerance (m) for structures (SPEC_ETAPPE5 2, 3.2.3, 4.3). */
export const STRUCTURE_TOUCH_TOL = 0.001;

/**
 * Height of a polyline at x.
 * At a vertical segment the highest (mode "max") or lowest ("min") value is
 * returned. Outside the x-range of the polyline the result is NaN.
 */
export function heightAt(poly, x, mode = 'max') {
  const n = poly.length;
  if (n === 0) return NaN;
  const eps = 1e-12;
  if (x < poly[0][0] - eps || x > poly[n - 1][0] + eps) return NaN;
  let best = NaN;
  for (let i = 0; i < n - 1; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[i + 1];
    if (x < x0 - eps || x > x1 + eps) continue;
    let z;
    if (x1 - x0 < eps) {
      z = mode === 'min' ? Math.min(z0, z1) : Math.max(z0, z1);
    } else {
      z = z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
    }
    if (Number.isNaN(best)) best = z;
    else best = mode === 'min' ? Math.min(best, z) : Math.max(best, z);
  }
  if (Number.isNaN(best) && n === 1 && Math.abs(x - poly[0][0]) < eps) best = poly[0][1];
  return best;
}

/**
 * Linear piece of a polyline over the interval [xa, xb] that contains no
 * polyline vertex in its interior. Returns [z(xa), z(xb)] taken from the
 * non-vertical segment that covers the interval midpoint.
 */
export function linearOn(poly, xa, xb) {
  const xm = 0.5 * (xa + xb);
  for (let i = 0; i < poly.length - 1; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[i + 1];
    if (x1 - x0 < 1e-12) continue;
    if (xm >= x0 && xm <= x1) {
      const s = (z1 - z0) / (x1 - x0);
      return [z0 + s * (xa - x0), z0 + s * (xb - x0)];
    }
  }
  return [NaN, NaN];
}

/** Height of the lower arc of a circle at x (NaN outside the circle). */
export function arcHeight(circle, x) {
  const dx = x - circle.xc;
  const d2 = circle.R * circle.R - dx * dx;
  if (d2 < 0) return NaN;
  return circle.zc - Math.sqrt(d2);
}

/**
 * Intersections of a circle with the segment p -> q.
 * Roots are accepted for the parameter range [-tol, 1 - tol) so that a
 * circle passing exactly through a polyline vertex is counted once. With
 * `includeEnd` the end point of the segment is accepted too (last segment).
 * Tangent contacts (discriminant <= 0) are not counted.
 */
export function circleSegmentIntersections(circle, p, q, includeEnd = false) {
  const { xc, zc, R } = circle;
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const fx = p[0] - xc;
  const fz = p[1] - zc;
  const a = dx * dx + dz * dz;
  if (a === 0) return [];
  const b = 2 * (fx * dx + fz * dz);
  const c = fx * fx + fz * fz - R * R;
  const disc = b * b - 4 * a * c;
  if (disc <= 0) return [];
  const sq = Math.sqrt(disc);
  const out = [];
  const hi = includeEnd ? 1 + T_TOL : 1 - T_TOL;
  for (const t of [(-b - sq) / (2 * a), (-b + sq) / (2 * a)]) {
    if (t >= -T_TOL && t < hi) {
      out.push({ t, x: p[0] + t * dx, z: p[1] + t * dz });
    }
  }
  return out;
}

/**
 * All intersections of a circle with a polyline, sorted by x.
 * Each entry: { x, z, seg, t }.
 */
export function circlePolylineIntersections(circle, poly) {
  const out = [];
  const n = poly.length;
  for (let i = 0; i < n - 1; i++) {
    const hits = circleSegmentIntersections(circle, poly[i], poly[i + 1], i === n - 2);
    for (const h of hits) out.push({ x: h.x, z: h.z, seg: i, t: h.t });
  }
  out.sort((a, b) => a.x - b.x || a.z - b.z);
  return out;
}

/**
 * Area and centroid of a simple polygon (shoelace formula).
 * The area is returned positive regardless of the vertex order.
 * Degenerate polygons (area 0) return the mean of the vertices as centroid.
 */
export function polygonAreaCentroid(points) {
  const n = points.length;
  let a2 = 0;
  let cx = 0;
  let cz = 0;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    const cr = x0 * z1 - x1 * z0;
    a2 += cr;
    cx += (x0 + x1) * cr;
    cz += (z0 + z1) * cr;
  }
  if (Math.abs(a2) < 1e-300) {
    let mx = 0;
    let mz = 0;
    for (const [x, z] of points) {
      mx += x;
      mz += z;
    }
    return { area: 0, cx: mx / (n || 1), cz: mz / (n || 1) };
  }
  return { area: Math.abs(a2) / 2, cx: cx / (3 * a2), cz: cz / (3 * a2) };
}

/** Distance from point (x, z) to the segment p -> q. */
export function distanceToSegment(x, z, p, q) {
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const len2 = dx * dx + dz * dz;
  let t = len2 === 0 ? 0 : ((x - p[0]) * dx + (z - p[1]) * dz) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(x - (p[0] + t * dx), z - (p[1] + t * dz));
}

/** Smallest distance from point (x, z) to a polyline (over its segments). */
export function distanceToPolyline(poly, x, z) {
  let best = Infinity;
  for (let i = 0; i < poly.length - 1; i++) {
    best = Math.min(best, distanceToSegment(x, z, poly[i], poly[i + 1]));
  }
  return best;
}

/** Largest distance from point (x, z) to any vertex of a polyline. */
export function maxVertexDistance(poly, x, z) {
  let best = 0;
  for (const p of poly) best = Math.max(best, Math.hypot(x - p[0], z - p[1]));
  return best;
}

// ---------------------------------------------------------------------------
// Simple polygons (SPEC_ETAPPE5: structure bodies, non-convex allowed)
// ---------------------------------------------------------------------------

/**
 * Return a copy of a polygon's vertices without a duplicate closing point
 * (SPEC_ETAPPE5 3.1: if last point is within `tol` of the first, drop it).
 */
export function closePolygon(points, tol = 1e-9) {
  const pts = points.map(([x, z]) => [x, z]);
  if (pts.length >= 2) {
    const first = pts[0];
    const last = pts[pts.length - 1];
    if (Math.hypot(last[0] - first[0], last[1] - first[1]) <= tol) pts.pop();
  }
  return pts;
}

/** Axis-aligned bounding box of a polygon. */
export function polygonBounds(poly) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const [x, z] of poly) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  return { minX, maxX, minZ, maxZ };
}

/** 2D cross product (q - p) x (r - p). */
const cross2 = (p, q, r) => (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]);

/** True when segments ab and cd intersect or come within `tol` of each other. */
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
 * Simple polygon check (SPEC_ETAPPE5 3.2.1): at least 3 vertices, no zero-length edges,
 * adjacent edges do not fold back onto each other, and no two non-adjacent edges
 * intersect or touch. Expects a polygon already cleaned by `closePolygon`.
 */
export function isSimplePolygon(poly, tol = 1e-9) {
  const n = poly.length;
  if (n < 3) return false;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) <= tol) return false;
  }
  // adjacent edges must not overlap (0-degree fold-back)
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
    const dot = ux * vx + uz * vz;
    if (dot > 0) {
      // check whether the shorter edge endpoint touches the longer edge
      const d1 = distanceToSegment(prev[0], prev[1], curr, next);
      const d2 = distanceToSegment(next[0], next[1], curr, prev);
      if (Math.min(d1, d2) <= tol) return false;
      if (Math.abs(ux * vz - uz * vx) <= tol * lu * lv) return false;
    }
  }
  // non-adjacent edges must not intersect or touch
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue; // adjacent across wrap-around
      const c = poly[j];
      const d = poly[(j + 1) % n];
      if (segmentsIntersectOrTouch(a, b, c, d, tol)) return false;
    }
  }
  return true;
}

/** Smallest distance from point (x, z) to the boundary edges of a closed polygon. */
export function distanceToPolygonBoundary(x, z, poly) {
  let best = Infinity;
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    best = Math.min(best, distanceToSegment(x, z, poly[i], poly[(i + 1) % n]));
  }
  return best;
}

/** Ray-casting point-in-polygon test (reliable for points strictly away from the boundary). */
export function pointInPolygon(x, z, poly) {
  let inside = false;
  const n = poly.length;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const [xi, zi] = poly[i];
    const [xj, zj] = poly[j];
    if ((zi > z) !== (zj > z) && x < xi + ((xj - xi) * (z - zi)) / (zj - zi)) {
      inside = !inside;
    }
  }
  return inside;
}

/**
 * Decompose the intersection of a simple polygon `poly` with the vertical strip [p, q]
 * into sorted disjoint linear z-intervals `[{ lo: [zp, zq], hi: [zp, zq] }]`.
 * Assumes no polygon vertex lies strictly inside (p, q).
 */
export function polygonStripIntervals(poly, p, q) {
  const xm = 0.5 * (p + q);
  const edges = [];
  const n = poly.length;
  for (let i = 0; i < n; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % n];
    const x0 = Math.min(a[0], b[0]);
    const x1 = Math.max(a[0], b[0]);
    if (!(x0 < xm && x1 > xm)) continue;
    const dx = b[0] - a[0];
    const dz = b[1] - a[1];
    const zp = a[1] + (dz * (p - a[0])) / dx;
    const zq = a[1] + (dz * (q - a[0])) / dx;
    edges.push({ pair: [zp, zq], zm: 0.5 * (zp + zq) });
  }
  edges.sort((e1, e2) => e1.zm - e2.zm);
  const intervals = [];
  for (let i = 0; i + 1 < edges.length; i += 2) {
    intervals.push({ lo: edges[i].pair, hi: edges[i + 1].pair });
  }
  return intervals;
}

/** Parameter t in [0, 1] of the intersection of segments ab and cd (null if parallel or disjoint). */
function segmentIntersectionParam(a, b, c, d) {
  const rX = b[0] - a[0];
  const rZ = b[1] - a[1];
  const sX = d[0] - c[0];
  const sZ = d[1] - c[1];
  const denom = rX * sZ - rZ * sX;
  if (Math.abs(denom) < 1e-15) return null;
  const qpX = c[0] - a[0];
  const qpZ = c[1] - a[1];
  const t = (qpX * sZ - qpZ * sX) / denom;
  const u = (qpX * rZ - qpZ * rX) / denom;
  if (t >= -1e-12 && t <= 1 + 1e-12 && u >= -1e-12 && u <= 1 + 1e-12) {
    return Math.max(0, Math.min(1, t));
  }
  return null;
}

function uniqueSortedNums(values, tol = 1e-12) {
  const s = [...values].sort((a, b) => a - b);
  const out = [s[0]];
  for (let i = 1; i < s.length; i++) {
    if (s[i] - out[out.length - 1] > tol) out.push(s[i]);
  }
  return out;
}

/**
 * Exact area and centroid of the intersection of two simple (possibly non-convex) polygons,
 * computed by vertical slab decomposition (SPEC_ETAPPE5 4.1, 3.2.4).
 * Returns { area, cx, cz } with area >= 0.
 */
export function polygonIntersectionAreaCentroid(polyA, polyB) {
  if (polyA.length < 3 || polyB.length < 3) return { area: 0, cx: 0, cz: 0 };
  const bA = polygonBounds(polyA);
  const bB = polygonBounds(polyB);
  const xLo = Math.max(bA.minX, bB.minX);
  const xHi = Math.min(bA.maxX, bB.maxX);
  if (!(xHi - xLo > 1e-12) || bA.maxZ <= bB.minZ || bB.maxZ <= bA.minZ) {
    return { area: 0, cx: 0, cz: 0 };
  }

  const xs = [xLo, xHi];
  for (const p of polyA) if (p[0] > xLo && p[0] < xHi) xs.push(p[0]);
  for (const p of polyB) if (p[0] > xLo && p[0] < xHi) xs.push(p[0]);
  const nA = polyA.length;
  const nB = polyB.length;
  for (let i = 0; i < nA; i++) {
    const a = polyA[i];
    const b = polyA[(i + 1) % nA];
    const minAX = Math.min(a[0], b[0]);
    const maxAX = Math.max(a[0], b[0]);
    if (maxAX < xLo || minAX > xHi) continue;
    for (let j = 0; j < nB; j++) {
      const c = polyB[j];
      const d = polyB[(j + 1) % nB];
      const t = segmentIntersectionParam(a, b, c, d);
      if (t !== null) {
        const x = a[0] + t * (b[0] - a[0]);
        if (x > xLo && x < xHi) xs.push(x);
      }
    }
  }

  const slabs = uniqueSortedNums(xs, 1e-12);
  let area = 0;
  let mx = 0;
  let mz = 0;
  const mid = (pair) => 0.5 * (pair[0] + pair[1]);
  for (let i = 0; i < slabs.length - 1; i++) {
    const p = slabs[i];
    const q = slabs[i + 1];
    if (!(q - p > 1e-14)) continue;
    const ivA = polygonStripIntervals(polyA, p, q);
    if (ivA.length === 0) continue;
    const ivB = polygonStripIntervals(polyB, p, q);
    if (ivB.length === 0) continue;
    for (const a of ivA) {
      for (const b of ivB) {
        const lo0 = Math.max(a.lo[0], b.lo[0]);
        const lo1 = Math.max(a.lo[1], b.lo[1]);
        const hi0 = Math.min(a.hi[0], b.hi[0]);
        const hi1 = Math.min(a.hi[1], b.hi[1]);
        if (mid([hi0, hi1]) - mid([lo0, lo1]) <= 1e-14) continue;
        const trap = [
          [p, lo0],
          [q, lo1],
          [q, Math.max(lo1, hi1)],
          [p, Math.max(lo0, hi0)],
        ];
        const res = polygonAreaCentroid(trap);
        area += res.area;
        mx += res.area * res.cx;
        mz += res.area * res.cz;
      }
    }
  }
  return area > 0 ? { area, cx: mx / area, cz: mz / area } : { area: 0, cx: 0, cz: 0 };
}

/**
 * Interval [sLo, sHi] in [0, 1] where X(s) = A + s*(B - A) lies within distance `tol`
 * of segment u -> v (exact intersection with the convex capsule of u -> v), or null.
 */
function segmentCapsuleInterval(A, B, u, v, tol) {
  const dx = B[0] - A[0];
  const dz = B[1] - A[1];
  const a = dx * dx + dz * dz;
  if (a < 1e-30) {
    return distanceToSegment(A[0], A[1], u, v) <= tol ? [0, 1] : null;
  }
  const tol2 = tol * tol;
  let lo = Infinity;
  let hi = -Infinity;
  const include = (s0, s1) => {
    const c0 = Math.max(0, s0);
    const c1 = Math.min(1, s1);
    if (c0 <= c1) {
      if (c0 < lo) lo = c0;
      if (c1 > hi) hi = c1;
    }
  };
  // disk around endpoint cPt
  const addDisk = (cPt) => {
    const fx = A[0] - cPt[0];
    const fz = A[1] - cPt[1];
    const b = 2 * (fx * dx + fz * dz);
    const c = fx * fx + fz * fz - tol2;
    const disc = b * b - 4 * a * c;
    if (disc < 0) return;
    const sq = Math.sqrt(disc);
    include((-b - sq) / (2 * a), (-b + sq) / (2 * a));
  };
  addDisk(u);
  addDisk(v);

  // rectangular strip along u -> v of half-width tol
  const ex = v[0] - u[0];
  const ez = v[1] - u[1];
  const len = Math.hypot(ex, ez);
  if (len > 1e-15) {
    const tx = ex / len;
    const tz = ez / len;
    const nx = -tz;
    const nz = tx;
    const linearRange = (val0, rate, minV, maxV) => {
      if (Math.abs(rate) < 1e-15) return val0 >= minV && val0 <= maxV ? [0, 1] : null;
      const t1 = (minV - val0) / rate;
      const t2 = (maxV - val0) / rate;
      return [Math.min(t1, t2), Math.max(t1, t2)];
    };
    const rLong = linearRange((A[0] - u[0]) * tx + (A[1] - u[1]) * tz, dx * tx + dz * tz, 0, len);
    const rTrans = linearRange((A[0] - u[0]) * nx + (A[1] - u[1]) * nz, dx * nx + dz * nz, -tol, tol);
    if (rLong && rTrans) {
      include(Math.max(rLong[0], rTrans[0]), Math.min(rLong[1], rTrans[1]));
    }
  }
  return lo <= hi ? [lo, hi] : null;
}

/**
 * True if the closed segment p -> q contains any point strictly inside `poly`
 * with distance to the polygon boundary strictly greater than `tol` (SPEC_ETAPPE5 2, 4.3).
 * Segments touching the boundary (distance <= tol everywhere inside) return false.
 */
export function segmentEntersPolygonInterior(p, q, poly, tol = STRUCTURE_TOUCH_TOL) {
  const n = poly.length;
  if (n < 3) return false;
  const bb = polygonBounds(poly);
  if (
    Math.max(p[0], q[0]) < bb.minX ||
    Math.min(p[0], q[0]) > bb.maxX ||
    Math.max(p[1], q[1]) < bb.minZ ||
    Math.min(p[1], q[1]) > bb.maxZ
  ) {
    return false;
  }
  const dx = q[0] - p[0];
  const dz = q[1] - p[1];
  const len2 = dx * dx + dz * dz;
  if (len2 < 1e-24) {
    return pointInPolygon(p[0], p[1], poly) && distanceToPolygonBoundary(p[0], p[1], poly) > tol;
  }

  // split segment at all boundary crossings and vertices lying on the segment
  const ts = [0, 1];
  for (let i = 0; i < n; i++) {
    const u = poly[i];
    const v = poly[(i + 1) % n];
    const t = segmentIntersectionParam(p, q, u, v);
    if (t !== null) ts.push(t);
    if (distanceToSegment(u[0], u[1], p, q) <= 1e-9) {
      const proj = ((u[0] - p[0]) * dx + (u[1] - p[1]) * dz) / len2;
      if (proj >= 0 && proj <= 1) ts.push(proj);
    }
  }
  const splits = uniqueSortedNums(ts, 1e-12);
  const at = (t) => [p[0] + t * dx, p[1] + t * dz];

  for (let i = 0; i < splits.length - 1; i++) {
    const ta = splits[i];
    const tb = splits[i + 1];
    if (tb - ta <= 1e-12) continue;
    const tm = 0.5 * (ta + tb);
    const M = at(tm);
    if (!pointInPolygon(M[0], M[1], poly)) continue;
    if (distanceToPolygonBoundary(M[0], M[1], poly) > tol) return true;

    // Exact coverage check: is the entire sub-segment A -> B within `tol` of the boundary?
    const A = at(ta);
    const B = at(tb);
    const covered = [];
    for (let k = 0; k < n; k++) {
      const iv = segmentCapsuleInterval(A, B, poly[k], poly[(k + 1) % n], tol);
      if (iv) covered.push(iv);
    }
    covered.sort((a, b) => a[0] - b[0]);
    let reach = 0;
    const checkGap = (g0, g1) => {
      if (g1 - g0 <= 1e-12) return false;
      const sm = 0.5 * (g0 + g1);
      const X = [A[0] + sm * (B[0] - A[0]), A[1] + sm * (B[1] - A[1])];
      return pointInPolygon(X[0], X[1], poly) && distanceToPolygonBoundary(X[0], X[1], poly) > tol;
    };
    for (const [c0, c1] of covered) {
      if (c0 > reach + 1e-12 && checkGap(reach, c0)) return true;
      if (c1 > reach) reach = c1;
    }
    if (reach < 1 - 1e-12 && checkGap(reach, 1)) return true;
  }
  return false;
}
