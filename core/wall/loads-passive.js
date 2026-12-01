// Water pressure, surface surcharges, and passive earth resistance for
// retaining wall sliding verification (SPEC_ETAPPE5 Teil C, chapters 20.5 to 20.7).
// Pure functions, no DOM access.

import { DEFAULT_GAMMA_W } from '../model.js';
import { polylineHeightLeft, polylineHeightRight } from './geometry.js';
import { profileSegmentsToPoints, trapezoidResultant } from './earth-pressure.js';

const TOL = 1e-9;

/**
 * Earth pressure from surface strip loads `m.loads` acting on the active wedge
 * [xF - wedgeWidth, xF] behind the substitute wall (SPEC_ETAPPE5 20.5).
 *
 * Each load overlapping the wedge acts as uniform g_0 = q over the full H_E;
 * loads outside (including loads over the backfill on the heel [xF, xK]) do not count.
 * Separated by load type G and Q so each gets its own partial factor (SPEC 21.3).
 *
 * SPEC_ETAPPE5 27a #5: when c' > 0 and g_0 > 0, surcharge earth pressure K_h * g_0
 * is integrated independently of cohesion reduction so G and Q surcharges keep separate
 * partial factors (when c' = 0 this is identical to combined clamping).
 */
export function computeSurchargeEarthPressure(m, geom, khList, wedgeWidth) {
  const xLo = geom.xF - wedgeWidth;
  const xHi = geom.xF;
  let g0G = 0;
  let g0Q = 0;
  for (const ld of m.loads || []) {
    if (!(ld.q > 0)) continue;
    const overlap = Math.min(ld.x2, xHi) - Math.max(ld.x1, xLo);
    if (overlap > TOL) {
      if (ld.type === 'Q') g0Q += ld.q;
      else g0G += ld.q;
    }
  }

  const integrateUniform = (g0) => {
    if (!(g0 > 0)) return { g0: 0, Eh: 0, zEh: 0, Ev: 0, zEv: 0 };
    let Eh = 0;
    let Mh = 0;
    let Ev = 0;
    let Mv = 0;
    for (const item of khList) {
      const dz = item.zTop - item.zBottom;
      if (!(dz > TOL)) continue;
      const e = item.Kh * g0;
      const dEh = e * dz;
      const zMid = 0.5 * (item.zTop + item.zBottom);
      const dEv = dEh * Math.tan(item.deltaRad);
      Eh += dEh;
      Mh += dEh * zMid;
      Ev += dEv;
      Mv += dEv * zMid;
    }
    return {
      g0,
      Eh,
      zEh: Eh > 0 ? Mh / Eh : 0.5 * (geom.zF + geom.zTop),
      Ev,
      zEv: Math.abs(Ev) > 1e-12 ? Mv / Ev : 0.5 * (geom.zF + geom.zTop),
    };
  };

  const g0Tot = g0G + g0Q;
  const profileSegments = [];
  if (g0Tot > 0) {
    for (const item of khList) {
      const dz = item.zTop - item.zBottom;
      if (!(dz > TOL)) continue;
      const e = item.Kh * g0Tot;
      profileSegments.push({ zTop: item.zTop, zBottom: item.zBottom, eTop: e, eBot: e });
    }
  }

  return {
    G: integrateUniform(g0G),
    Q: integrateUniform(g0Q),
    profile: profileSegmentsToPoints(profileSegments),
  };
}

/**
 * Water pressure on the substitute wall (W_h, horizontal downhill) and linear
 * uplift water pressure along the sole (U, perpendicular to sole, upwards)
 * (SPEC_ETAPPE5 20.6).
 */
export function computeWaterForces(m, geom) {
  if (!m.water) {
    return { Wh: 0, zWh: geom.zF, Uk: 0, xU: geom.mid[0], zU: geom.mid[1], uF: 0, uP: 0, profile: [] };
  }
  const gammaW = typeof m.gammaW === 'number' ? m.gammaW : DEFAULT_GAMMA_W;

  // Water pressure on substitute wall at x = xF
  const zWF = polylineHeightLeft(m.water, geom.xF);
  const hw = Number.isFinite(zWF) ? Math.max(0, Math.min(zWF, geom.zTop) - geom.zF) : 0;
  const Wh = 0.5 * gammaW * hw * hw;
  const zWh = geom.zF + hw / 3;
  const profile = hw > TOL
    ? profileSegmentsToPoints([{ zTop: geom.zF + hw, zBottom: geom.zF, eTop: 0, eBot: gammaW * hw }])
    : [];

  // Sole uplift water pressure linear between u_F at heel F and u_P at toe P
  const zWP = polylineHeightRight(m.water, geom.P[0]);
  const uF = Number.isFinite(zWF) ? gammaW * Math.max(0, zWF - geom.F[1]) : 0;
  const uP = Number.isFinite(zWP) ? gammaW * Math.max(0, zWP - geom.P[1]) : 0;
  const Uk = 0.5 * (uF + uP) * geom.B;
  const sU = uF + uP > 0 ? (geom.B / 3) * ((uF + 2 * uP) / (uF + uP)) : 0.5 * geom.B;
  const frac = sU / geom.B;
  const xU = geom.F[0] + frac * (geom.P[0] - geom.F[0]);
  const zU = geom.F[1] + frac * (geom.P[1] - geom.F[1]);

  return { Wh, zWh, Uk, xU, zU, uF, uP, profile };
}

/**
 * Passive earth resistance R_E,k in front of the toe along the vertical through F_P,
 * from z_P up to z_ground(x_P+) - deltaA (SPEC_ETAPPE5 20.7, W_WALL_PASSIVE).
 * Acts horizontally uphill (-x in calculation frame).
 */
export function computePassiveResistance(m, geom, opts) {
  const p = opts.passive;
  if (!p.on) {
    return { on: false, REk: 0, zRE: geom.P[1], deltaA: 0, warning: false };
  }
  const gammaW = typeof m.gammaW === 'number' ? m.gammaW : DEFAULT_GAMMA_W;
  const xP = geom.P[0];
  const zP = geom.P[1];
  const zFront = polylineHeightRight(m.ground, xP);
  const wallHeight = geom.K[1] - zP;
  const deltaA = p.deltaA !== null ? p.deltaA : Math.min(0.5, 0.1 * Math.max(0, wallHeight));
  const zPassTop = zFront - deltaA;

  if (!Number.isFinite(zPassTop) || !(zPassTop > zP + TOL)) {
    return { on: true, REk: 0, zRE: zP, deltaA, warning: true };
  }

  // Layers along vertical through xP (toe / downhill side) over [zP, zPassTop]
  const n = m.layers.length;
  const passLayers = [];
  for (let k = 0; k < n; k++) {
    const topZ = k === 0 ? zFront : polylineHeightRight(m.layers[k].top, xP);
    const botZ = k < n - 1 ? polylineHeightRight(m.layers[k + 1].top, xP) : m.bottom;
    const hi = Math.min(zPassTop, topZ);
    const lo = Math.max(zP, botZ);
    if (!(hi - lo > TOL)) continue;
    passLayers.push({ zTop: hi, zBottom: lo, mat: m.materials[m.layers[k].material] });
  }
  if (passLayers.length === 0) {
    return { on: true, REk: 0, zRE: zP, deltaA, warning: true };
  }

  const zWater = m.water ? polylineHeightRight(m.water, xP) : -Infinity;
  const zsRaw = [zPassTop, zP];
  for (const lyr of passLayers) {
    if (lyr.zTop < zPassTop - TOL && lyr.zTop > zP + TOL) zsRaw.push(lyr.zTop);
    if (lyr.zBottom < zPassTop - TOL && lyr.zBottom > zP + TOL) zsRaw.push(lyr.zBottom);
  }
  if (Number.isFinite(zWater) && zWater < zPassTop - TOL && zWater > zP + TOL) {
    zsRaw.push(zWater);
  }
  zsRaw.sort((a, b) => b - a);
  const zs = [zsRaw[0]];
  for (let i = 1; i < zsRaw.length; i++) {
    if (zs[zs.length - 1] - zsRaw[i] > TOL) zs.push(zsRaw[i]);
  }

  const Kph = p.Kph;
  const sqrtKph = Math.sqrt(Kph);
  let sigmaV = 0;
  let Rraw = 0;
  let MR = 0;

  for (let i = 0; i < zs.length - 1; i++) {
    const zHi = zs[i];
    const zLo = zs[i + 1];
    const dz = zHi - zLo;
    const zMid = 0.5 * (zHi + zLo);
    const lyr = passLayers.find((l) => zMid <= l.zTop + TOL && zMid >= l.zBottom - TOL) || passLayers[passLayers.length - 1];
    const mat = lyr.mat;
    const belowWater = Number.isFinite(zWater) && zMid < zWater;
    const gammaEff = belowWater ? mat.gammaSat - gammaW : mat.gamma;
    const svTop = sigmaV;
    const svBot = sigmaV + gammaEff * dz;
    sigmaV = svBot;

    const c = mat.model === 'undrained' ? mat.cu : mat.c;
    const eTop = Kph * svTop + 2 * c * sqrtKph;
    const eBot = Kph * svBot + 2 * c * sqrtKph;
    const { F, z } = trapezoidResultant(zLo, zHi, eTop, eBot);
    if (F > 0) {
      Rraw += F;
      MR += F * z;
    }
  }

  const REk = p.eta * Rraw;
  const zRE = Rraw > 0 ? MR / Rraw : zP + (zPassTop - zP) / 3;
  return { on: true, REk, zRE, deltaA, warning: true };
}
