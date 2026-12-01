// Retaining wall geometry in the calculation frame (SPEC_ETAPPE5 Teil C, chapters 18, 19).
// Calculation frame (SPEC 3): slope falls to the right, toe/downhill = +x, backfill/uphill = -x.
// Pure functions, no DOM access.

import {
  STRUCTURE_TOUCH_TOL,
  distanceToSegment,
  heightAt,
  linearOn,
  polygonAreaCentroid,
  polygonStripIntervals,
} from '../geometry.js';

const TOL = 1e-9;

function uniqueSorted(values, tol = 1e-12) {
  const s = [...values].sort((a, b) => a - b);
  const out = [s[0]];
  for (let i = 1; i < s.length; i++) {
    if (s[i] - out[out.length - 1] > tol) out.push(s[i]);
  }
  return out;
}

/**
 * Height of a polyline approaching `x` from the left (x-, backfill side in calculation frame).
 * Falls back to heightAt(..., 'max') when `x` is at the left edge of the polyline.
 */
export function polylineHeightLeft(poly, x) {
  for (let i = 0; i < poly.length - 1; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[i + 1];
    if (x1 - x0 <= 1e-12) continue;
    if (x0 < x - 1e-12 && x <= x1 + 1e-12) {
      return z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
    }
  }
  return heightAt(poly, x, 'max');
}

/**
 * Height of a polyline approaching `x` from the right (x+, toe side in calculation frame).
 * Falls back to heightAt(..., 'min') when `x` is at the right edge of the polyline.
 */
export function polylineHeightRight(poly, x) {
  for (let i = 0; i < poly.length - 1; i++) {
    const [x0, z0] = poly[i];
    const [x1, z1] = poly[i + 1];
    if (x1 - x0 <= 1e-12) continue;
    if (x0 <= x + 1e-12 && x < x1 - 1e-12) {
      return z0 + ((z1 - z0) * (x - x0)) / (x1 - x0);
    }
  }
  return heightAt(poly, x, 'min');
}

/** Wall crown K: highest vertex of the polygon; among ties, the most uphill (smallest x). */
export function findWallCrown(poly) {
  let maxZ = -Infinity;
  for (const [, z] of poly) if (z > maxZ) maxZ = z;
  let crown = null;
  for (const p of poly) {
    if (p[1] >= maxZ - TOL) {
      if (crown === null || p[0] < crown[0]) crown = [p[0], p[1]];
    }
  }
  return crown;
}

/** True when all intermediate points of `pts` lie within `tol` of the straight segment pts[0] -> pts[last]. */
function hullIsStraightLine(pts, tol) {
  const a = pts[0];
  const b = pts[pts.length - 1];
  for (let i = 1; i < pts.length - 1; i++) {
    if (distanceToSegment(pts[i][0], pts[i][1], a, b) > tol) return false;
  }
  return true;
}

/**
 * Extract the base joint (Sohlfuge) from the lower convex hull of `poly` between its
 * uphill-most (min x) and downhill-most (max x) vertices, taking the lowest z at equal x
 * (SPEC_ETAPPE5 19.1).
 *
 * Returns `{ valid: true, P, F, B, alpha, mid, zBaseAt }` in the calculation frame,
 * or `{ valid: false, code: 'E_WALL_BASE' | 'E_WALL_HEEL', message }`.
 */
export function extractWallBase(poly, crown = findWallCrown(poly)) {
  if (!Array.isArray(poly) || poly.length < 3) {
    return { valid: false, code: 'E_WALL_BASE', message: 'Wall polygon has fewer than 3 vertices.' };
  }

  // Group vertices by x (within 1e-12), keeping only the lowest z at each x.
  // This guarantees F (leftmost, lowest) is first and P (rightmost, lowest) is last.
  const sorted = poly.map(([x, z]) => [x, z]).sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const lowByX = [sorted[0]];
  for (let i = 1; i < sorted.length; i++) {
    if (sorted[i][0] - lowByX[lowByX.length - 1][0] > 1e-12) {
      lowByX.push(sorted[i]);
    }
  }
  if (lowByX.length < 2) {
    return { valid: false, code: 'E_WALL_BASE', message: 'Wall base has zero horizontal width.' };
  }

  // Andrew's monotone chain for the lower convex hull from F (min x) to P (max x).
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

  if (!hullIsStraightLine(hull, STRUCTURE_TOUCH_TOL)) {
    // SPEC_ETAPPE5 27a #1: Under literal SPEC 19.1 (F = leftmost vertex of entire polygon),
    // F can never lie downhill of crown K (x_F > x_K). When an overhanging crown on the backfill
    // side sits strictly above a single straight base [hull[1]..hull[last]] whose heel hull[1]
    // lies downhill of K, report E_WALL_HEEL per SPEC 19.3 (v1.1) instead of E_WALL_BASE.
    if (
      crown &&
      hull.length >= 3 &&
      hull[0][1] > hull[1][1] + STRUCTURE_TOUCH_TOL &&
      hullIsStraightLine(hull.slice(1), STRUCTURE_TOUCH_TOL) &&
      hull[1][0] > crown[0] + TOL
    ) {
      return {
        valid: false,
        code: 'E_WALL_HEEL',
        message: 'Wall heel point lies downhill of the crown.',
      };
    }
    return {
      valid: false,
      code: 'E_WALL_BASE',
      message: `Lower convex hull of the wall is not a single straight line within ${STRUCTURE_TOUCH_TOL} m.`,
    };
  }

  const F = hull[0];
  const P = hull[hull.length - 1];
  const dx = P[0] - F[0];
  const dz = P[1] - F[1];
  const B = Math.hypot(dx, dz);
  if (!(B > TOL) || !(dx > TOL)) {
    return { valid: false, code: 'E_WALL_BASE', message: 'Wall base has zero length.' };
  }
  // SPEC 18: alpha positive when F is deeper than P (sole falls uphill, favourable):
  // tan(alpha) = (z_P - z_F) / |x_P - x_F|.
  const alpha = Math.atan2(dz, dx);
  const mid = [0.5 * (F[0] + P[0]), 0.5 * (F[1] + P[1])];
  const zBaseAt = (x) => F[1] + (dz * (x - F[0])) / dx;

  return { valid: true, P, F, B, alpha, mid, zBaseAt };
}

/**
 * Extract the full wall geometry in the calculation frame:
 * base joint (P, F, B, alpha), crown K, substitute wall (xF, zF, zTop, HE),
 * wall self-weight GM (with centroid), and backfill + pocket soil weight GE (with centroid).
 *
 * Expects `m` to be normalized (calculation frame) with effective layer tops.
 */
export function extractWallGeometry(m, structure) {
  const poly = structure.polygon;
  const K = findWallCrown(poly);
  const base = extractWallBase(poly, K);
  if (!base.valid) return base;

  const { P, F, B, alpha, mid, zBaseAt } = base;

  // SPEC 19.3 (v1.1): E_WALL_HEEL when F lies downhill of K or H_E <= 0.
  if (F[0] > K[0] + TOL) {
    return { valid: false, code: 'E_WALL_HEEL', message: 'Wall heel point lies downhill of the crown.' };
  }

  const zTop = polylineHeightLeft(m.ground, F[0]);
  const HE = zTop - F[1];
  if (!Number.isFinite(HE) || !(HE > TOL)) {
    return {
      valid: false,
      code: 'E_WALL_HEEL',
      message: `Substitute wall height H_E must be > 0 (got ${Number.isFinite(HE) ? HE.toFixed(4) : 'NaN'} m).`,
    };
  }

  const wallArea = polygonAreaCentroid(poly);
  const GM = {
    W: wallArea.area * structure.gamma,
    x: wallArea.cx,
    z: wallArea.cz,
  };

  const GE = integrateSoilWeight(m, poly, F[0], K[0], P[0], zBaseAt);

  return {
    valid: true,
    P,
    F,
    K,
    B,
    alpha,
    mid,
    zBaseAt,
    xF: F[0],
    zF: F[1],
    zTop,
    HE,
    GM,
    GE,
  };
}

/**
 * Exact soil weight and centroid of:
 * - Backfill between polygon and ground in [xF, xK] (SPEC 19.2)
 * - Pocket between base joint hull and polygon in [xF, xP] (SPEC 19.1)
 * Soil downhill of K above the polygon (over a toe slab) is excluded (SPEC 19.2).
 * Uses gamma above the water line and gammaSat below (SPEC 19.2, 20.6).
 */
function integrateSoilWeight(m, poly, xF, xK, xP, zBaseAt) {
  const tops = [m.ground, ...m.layers.slice(1).map((l) => l.top)];
  const water = m.water || null;
  const polys = water ? [...tops, water] : tops;

  // Stage 1: break at xF, xK, xP and all polyline / polygon vertices strictly inside (xF, xP)
  const xs1 = [xF, xP];
  if (xK > xF + 1e-12 && xK < xP - 1e-12) xs1.push(xK);
  for (const line of polys) {
    for (const pt of line) if (pt[0] > xF + 1e-12 && pt[0] < xP - 1e-12) xs1.push(pt[0]);
  }
  for (const pt of poly) {
    if (pt[0] > xF + 1e-12 && pt[0] < xP - 1e-12) xs1.push(pt[0]);
  }
  const stage1 = uniqueSorted(xs1, 1e-12);

  // Stage 2: add all pairwise crossings between base line, layer tops, water, and polygon edges
  const xs2 = [...stage1];
  for (let i = 0; i < stage1.length - 1; i++) {
    const p = stage1[i];
    const q = stage1[i + 1];
    const f = [[zBaseAt(p), zBaseAt(q)], ...polys.map((line) => linearOn(line, p, q))];
    for (const iv of polygonStripIntervals(poly, p, q)) {
      f.push(iv.lo, iv.hi);
    }
    for (let a = 0; a < f.length; a++) {
      for (let b = a + 1; b < f.length; b++) {
        const d0 = f[a][0] - f[b][0];
        const d1 = f[a][1] - f[b][1];
        if (d0 * d1 < 0) xs2.push(p + ((q - p) * d0) / (d0 - d1));
      }
    }
  }
  const xs = uniqueSorted(xs2, 1e-12);

  let W = 0;
  let Mx = 0;
  let Mz = 0;
  const mid = (pair) => 0.5 * (pair[0] + pair[1]);
  const addTrap = (p, q, lo, hi, gamma) => {
    const trap = [
      [p, lo[0]],
      [q, lo[1]],
      [q, Math.max(lo[1], hi[1])],
      [p, Math.max(lo[0], hi[0])],
    ];
    const { area, cx, cz } = polygonAreaCentroid(trap);
    if (!(area > 0)) return;
    const w = gamma * area;
    W += w;
    Mx += w * cx;
    Mz += w * cz;
  };

  for (let i = 0; i < xs.length - 1; i++) {
    const p = xs[i];
    const q = xs[i + 1];
    if (!(q - p > 1e-14)) continue;
    const xm = 0.5 * (p + q);
    const inBackfillStrip = xm < xK;

    const basePair = [zBaseAt(p), zBaseAt(q)];
    const topLin = tops.map((line) => linearOn(line, p, q));
    const groundPair = topLin[0];
    const wLin = water ? linearOn(water, p, q) : null;
    const polyIvs = polygonStripIntervals(poly, p, q);

    // Collect soil intervals [lo, hi] in this slab
    const soilIvs = [];
    if (inBackfillStrip) {
      let cur = basePair;
      for (const iv of polyIvs) {
        const ivLo = [Math.max(cur[0], Math.min(groundPair[0], iv.lo[0])), Math.max(cur[1], Math.min(groundPair[1], iv.lo[1]))];
        const ivHi = [Math.max(ivLo[0], Math.min(groundPair[0], iv.hi[0])), Math.max(ivLo[1], Math.min(groundPair[1], iv.hi[1]))];
        if (mid(ivLo) - mid(cur) > 1e-14) {
          soilIvs.push({ lo: cur, hi: ivLo });
        }
        cur = ivHi;
      }
      if (mid(groundPair) - mid(cur) > 1e-14) {
        soilIvs.push({ lo: cur, hi: groundPair });
      }
    } else if (polyIvs.length > 0) {
      // Downhill of crown K: only pocket between base hull and lowest polygon boundary (SPEC 19.1, 19.2)
      const pocketTop = [Math.min(groundPair[0], polyIvs[0].lo[0]), Math.min(groundPair[1], polyIvs[0].lo[1])];
      if (mid(pocketTop) - mid(basePair) > 1e-14) {
        soilIvs.push({ lo: basePair, hi: pocketTop });
      }
    }

    if (soilIvs.length === 0) continue;

    for (const sIv of soilIvs) {
      for (let k = 0; k < tops.length; k++) {
        const mat = m.materials[m.layers[k].material];
        const layerHi = topLin[k];
        const layerLo = k < tops.length - 1 ? topLin[k + 1] : [-Infinity, -Infinity];
        const hi = [Math.min(sIv.hi[0], layerHi[0]), Math.min(sIv.hi[1], layerHi[1])];
        const lo = [Math.max(sIv.lo[0], layerLo[0]), Math.max(sIv.lo[1], layerLo[1])];
        if (mid(hi) - mid(lo) <= 1e-14) continue;
        const hiC = [Math.max(lo[0], hi[0]), Math.max(lo[1], hi[1])];

        if (!wLin || mid(wLin) <= mid(lo)) {
          addTrap(p, q, lo, hiC, mat.gamma);
        } else if (mid(wLin) >= mid(hiC)) {
          addTrap(p, q, lo, hiC, mat.gammaSat);
        } else {
          addTrap(p, q, lo, wLin, mat.gammaSat);
          addTrap(p, q, wLin, hiC, mat.gamma);
        }
      }
    }
  }

  return W > 0 ? { W, x: Mx / W, z: Mz / W } : { W: 0, x: 0, z: 0 };
}
