// Earth pressure coefficients, backfill slope beta, wedge kink check,
// and soil earth pressure integration along the substitute wall
// (SPEC_ETAPPE5 Teil C, chapter 20.1 to 20.4).
// Pure functions, no DOM access.

import { DEFAULT_GAMMA_W } from '../model.js';
import { polylineHeightLeft } from './geometry.js';

const DEG = Math.PI / 180;
const TOL = 1e-9;

/**
 * Horizontal active earth pressure coefficient K_ah for a vertical wall
 * after Coulomb (SPEC_ETAPPE5 20.2, SIA 261 Fig. 20). Angles in radians.
 */
export function earthPressureKah(phi, beta, delta) {
  const cosD = Math.cos(delta);
  const cosB = Math.cos(beta);
  if (!(cosD > 0) || !(cosB > 0)) return NaN;
  const num = Math.sin(phi + delta) * Math.sin(phi - beta);
  const ratio = num / (cosD * cosB);
  if (ratio < -1e-12) return NaN;
  const denom = 1 + Math.sqrt(Math.max(0, ratio));
  const cPhi = Math.cos(phi);
  return (cPhi * cPhi) / (denom * denom);
}

/**
 * Horizontal earth pressure coefficient at rest K_0h (SPEC_ETAPPE5 20.2, SIA 261 eq. 5).
 * Angles in radians.
 */
export function earthPressureK0h(phi, beta) {
  return (1 - Math.sin(phi)) * (1 + Math.sin(beta));
}

/**
 * Effective wall friction angle delta (radians) for a layer (SPEC_ETAPPE5 20.2):
 * - atRest: fixed delta = beta (SIA 267 eq. 75)
 * - active: user deltaWall if given, else (2/3) * phi
 * - increasedActive: user deltaWall if given, else beta for both parts
 */
export function layerWallDelta(mode, phi, beta, deltaWallDeg) {
  if (mode === 'atRest') return beta;
  if (deltaWallDeg !== null && deltaWallDeg !== undefined) return deltaWallDeg * DEG;
  if (mode === 'increasedActive') return beta;
  return (2 / 3) * phi;
}

/**
 * Horizontal earth pressure coefficient K_h for mode "active" | "atRest" | "increasedActive"
 * (SPEC_ETAPPE5 20.2). Angles in radians.
 */
export function earthPressureKh(mode, phi, beta, delta) {
  if (mode === 'atRest') return earthPressureK0h(phi, beta);
  const kah = earthPressureKah(phi, beta, delta);
  if (mode === 'active') return kah;
  return 0.5 * (kah + earthPressureK0h(phi, beta));
}

/**
 * Backfill ground inclination beta (radians, positive rising uphill / towards -x in calc frame)
 * of the ground segment immediately uphill of xF (SPEC_ETAPPE5 20.4).
 */
export function backfillSlope(ground, xF) {
  for (let i = 0; i < ground.length - 1; i++) {
    const [x0, z0] = ground[i];
    const [x1, z1] = ground[i + 1];
    if (x1 - x0 <= 1e-12) continue;
    if (x0 < xF - 1e-12 && xF <= x1 + 1e-12) {
      return Math.atan2(z0 - z1, x1 - x0);
    }
  }
  return 0;
}

/**
 * Active wedge width H_E * cot(45 deg + phi'/2) behind the substitute wall
 * using phi' of the topmost layer on the substitute wall (SPEC_ETAPPE5 20.4).
 */
export function backfillWedgeWidth(HE, phiTopRad) {
  return HE / Math.tan(Math.PI / 4 + 0.5 * phiTopRad);
}

/**
 * True when the ground line changes inclination strictly within the wedge width
 * [xF - wedgeWidth, xF] uphill of the substitute wall (SPEC_ETAPPE5 20.4, W_WALL_BETA_KINK).
 */
export function hasBackfillKink(ground, xF, wedgeWidth, beta) {
  const xLo = xF - wedgeWidth;
  const xHi = xF;
  for (let i = 0; i < ground.length - 1; i++) {
    const [x0, z0] = ground[i];
    const [x1, z1] = ground[i + 1];
    if (x1 - x0 <= 1e-12) {
      if (x0 > xLo + TOL && x0 < xHi - TOL) return true;
      continue;
    }
    const overlap = Math.min(x1, xHi) - Math.max(x0, xLo);
    if (overlap <= TOL) continue;
    const segBeta = Math.atan2(z0 - z1, x1 - x0);
    if (Math.abs(segBeta - beta) > 1e-6) return true;
  }
  return false;
}

/**
 * Layers intersecting the vertical substitute wall at x = xF over [zF, zTop],
 * ordered from top (zTop) down to bottom (zF).
 * Rejects any undrained layer on the substitute wall with E_WALL_UNDRAINED_BACKFILL (SPEC 20.3).
 */
export function substituteWallLayers(m, xF, zF, zTop) {
  const layers = [];
  const n = m.layers.length;
  for (let k = 0; k < n; k++) {
    const topZ = k === 0 ? zTop : polylineHeightLeft(m.layers[k].top, xF);
    const botZ = k < n - 1 ? polylineHeightLeft(m.layers[k + 1].top, xF) : m.bottom;
    const hi = Math.min(zTop, topZ);
    const lo = Math.max(zF, botZ);
    if (!(hi - lo > TOL)) continue;
    const matId = m.layers[k].material;
    const mat = m.materials[matId];
    if (mat.model === 'undrained') {
      return {
        valid: false,
        code: 'E_WALL_UNDRAINED_BACKFILL',
        message: `Undrained layer "${matId}" on the substitute wall is not supported.`,
      };
    }
    layers.push({ layerIndex: k, material: matId, mat, zTop: hi, zBottom: lo });
  }
  if (layers.length === 0) {
    return {
      valid: false,
      code: 'E_WALL_UNDRAINED_BACKFILL',
      message: 'No valid soil layer found along the substitute wall.',
    };
  }
  return { valid: true, layers };
}

/**
 * Compute earth pressure coefficients K_h per layer on the substitute wall and check
 * beta < phi' (E_WALL_BETA) and an entered deltaWall <= phi' (E_WALL_INVALID, not for atRest)
 * for every layer (SPEC_ETAPPE5 1.2, 20.2 and 27a). A failure may name the wall field at fault.
 */
export function computeLayerCoefficients(wallLayers, beta, mode, deltaWallDeg) {
  const khList = [];
  for (let i = 0; i < wallLayers.length; i++) {
    const lyr = wallLayers[i];
    const phi = lyr.mat.phi * DEG;
    // SPEC_ETAPPE5 20.2 and 27a #4: beta < phi' of every layer on the substitute wall, else E_WALL_BETA.
    if (beta >= phi - 1e-12) {
      return {
        valid: false,
        code: 'E_WALL_BETA',
        message: `Backfill slope beta (${(beta / DEG).toFixed(2)} deg) must be < phi' (${lyr.mat.phi} deg) of layer "${lyr.material}".`,
      };
    }
    // SPEC_ETAPPE5 1.2, 20.2 and 27a #2: entered deltaWall <= phi' of every layer (unused for atRest).
    if (mode !== 'atRest' && typeof deltaWallDeg === 'number' && deltaWallDeg > lyr.mat.phi) {
      return {
        valid: false,
        code: 'E_WALL_INVALID',
        field: 'deltaWall',
        message: `wall.deltaWall (${deltaWallDeg} deg) must be <= phi' (${lyr.mat.phi} deg) of layer "${lyr.material}".`,
      };
    }
    const delta = layerWallDelta(mode, phi, beta, deltaWallDeg);
    const Kh = earthPressureKh(mode, phi, beta, delta);
    if (!Number.isFinite(Kh)) {
      return {
        valid: false,
        code: 'E_WALL_BETA',
        message: `Earth pressure coefficient K_h is undefined for beta = ${(beta / DEG).toFixed(2)} deg and phi' = ${lyr.mat.phi} deg.`,
      };
    }
    khList.push({
      material: lyr.material,
      zTop: lyr.zTop,
      zBottom: lyr.zBottom,
      phi: lyr.mat.phi,
      delta: delta / DEG,
      deltaRad: delta,
      Kh,
      mat: lyr.mat,
    });
  }
  return { valid: true, khList };
}

/** Resultant and centroid elevation of a non-negative pressure trapezoid on [zLo, zHi]. */
export function trapezoidResultant(zLo, zHi, eTop, eBot) {
  const h = zHi - zLo;
  if (!(h > 0)) return { F: 0, z: 0.5 * (zLo + zHi) };
  const sum = eTop + eBot;
  if (!(sum > 0)) return { F: 0, z: 0.5 * (zLo + zHi) };
  const F = 0.5 * sum * h;
  const z = zLo + (h / 3) * ((2 * eTop + eBot) / sum);
  return { F, z };
}

/**
 * Convert piecewise-linear pressure segments [{ zTop, zBottom, eTop, eBot }] (z descending)
 * into the SPEC_ETAPPE5 26a.1 point list [{ z, e }, ...]. Preserves every segment boundary
 * (layer boundaries, water line, tension zero-crossing) and emits two points with equal z
 * whenever a pressure jump occurs.
 */
export function profileSegmentsToPoints(segments) {
  if (!Array.isArray(segments) || segments.length === 0) return [];
  const clean = (v) => (Object.is(v, -0) || Math.abs(v) < 1e-15 ? 0 : v);
  const out = [];
  for (const seg of segments) {
    if (!(seg.zTop - seg.zBottom > TOL)) continue;
    const zTop = clean(seg.zTop);
    const zBot = clean(seg.zBottom);
    const eTop = clean(seg.eTop);
    const eBot = clean(seg.eBot);
    if (out.length === 0) {
      out.push({ z: zTop, e: eTop }, { z: zBot, e: eBot });
    } else {
      const prev = out[out.length - 1];
      if (Math.abs(zTop - prev.z) > TOL || Math.abs(eTop - prev.e) > TOL) {
        out.push({ z: zTop, e: eTop });
      }
      out.push({ z: zBot, e: eBot });
    }
  }
  return out;
}

/**
 * Integrate piecewise-linear soil earth pressure e_h(z) = max(0, K_h * sigma'_v(z) - 2*c'*sqrt(K_h))
 * and e_v(z) = e_h(z) * tan(delta) over the substitute wall [zF, zTop] (SPEC_ETAPPE5 20.3).
 */
export function integrateSoilEarthPressure(m, geom, khList) {
  const gammaW = typeof m.gammaW === 'number' ? m.gammaW : DEFAULT_GAMMA_W;
  const { xF, zF, zTop } = geom;
  const zWater = m.water ? polylineHeightLeft(m.water, xF) : -Infinity;

  // Break points from zTop down to zF
  const zsRaw = [zTop, zF];
  for (const item of khList) {
    if (item.zTop < zTop - TOL && item.zTop > zF + TOL) zsRaw.push(item.zTop);
    if (item.zBottom < zTop - TOL && item.zBottom > zF + TOL) zsRaw.push(item.zBottom);
  }
  if (Number.isFinite(zWater) && zWater < zTop - TOL && zWater > zF + TOL) {
    zsRaw.push(zWater);
  }
  zsRaw.sort((a, b) => b - a);
  const zs = [zsRaw[0]];
  for (let i = 1; i < zsRaw.length; i++) {
    if (zs[zs.length - 1] - zsRaw[i] > TOL) zs.push(zsRaw[i]);
  }

  let sigmaV = 0;
  let Eh = 0;
  let Mh = 0;
  let Ev = 0;
  let Mv = 0;
  const profile = [];

  const addPositivePiece = (zLo, zHi, eTop, eBot, tanDelta) => {
    const { F, z } = trapezoidResultant(zLo, zHi, eTop, eBot);
    if (!(F > 0)) return;
    Eh += F;
    Mh += F * z;
    const fv = F * tanDelta;
    Ev += fv;
    Mv += fv * z;
    profile.push({ zTop: zHi, zBottom: zLo, eTop, eBot });
  };

  for (let i = 0; i < zs.length - 1; i++) {
    const zHi = zs[i];
    const zLo = zs[i + 1];
    const dz = zHi - zLo;
    const zMid = 0.5 * (zHi + zLo);

    const item = khList.find((k) => zMid <= k.zTop + TOL && zMid >= k.zBottom - TOL) || khList[khList.length - 1];
    const mat = item.mat;
    const belowWater = Number.isFinite(zWater) && zMid < zWater;
    const gammaEff = belowWater ? mat.gammaSat - gammaW : mat.gamma;

    const svTop = sigmaV;
    const svBot = sigmaV + gammaEff * dz;
    sigmaV = svBot;

    const Kh = item.Kh;
    const coh = 2 * mat.c * Math.sqrt(Kh);
    const eTopRaw = Kh * svTop - coh;
    const eBotRaw = Kh * svBot - coh;
    const tanDelta = Math.tan(item.deltaRad);

    if (eTopRaw <= 0 && eBotRaw <= 0) {
      profile.push({ zTop: zHi, zBottom: zLo, eTop: 0, eBot: 0 });
    } else if (eTopRaw >= 0 && eBotRaw >= 0) {
      addPositivePiece(zLo, zHi, eTopRaw, eBotRaw, tanDelta);
    } else if (eTopRaw < 0 && eBotRaw > 0) {
      // Zero crossing inside segment (tension zone above zZero)
      const zZero = zHi - (dz * -eTopRaw) / (eBotRaw - eTopRaw);
      profile.push({ zTop: zHi, zBottom: zZero, eTop: 0, eBot: 0 });
      addPositivePiece(zLo, zZero, 0, eBotRaw, tanDelta);
    } else {
      const zZero = zHi - (dz * eTopRaw) / (eTopRaw - eBotRaw);
      addPositivePiece(zZero, zHi, eTopRaw, 0, tanDelta);
      profile.push({ zTop: zZero, zBottom: zLo, eTop: 0, eBot: 0 });
    }
  }

  return {
    Eh,
    zEh: Eh > 0 ? Mh / Eh : zF + (zTop - zF) / 3,
    Ev,
    zEv: Math.abs(Ev) > 1e-12 ? Mv / Ev : zF + (zTop - zF) / 3,
    profile,
  };
}

/**
 * Full earth pressure calculation from soil on the substitute wall (SPEC 20.1 to 20.4).
 * Returns `{ valid: true, beta, wedgeWidth, betaKink, khList, soil }` or `{ valid: false, code, message }`.
 */
export function computeSoilEarthPressure(m, geom, opts) {
  const layerRes = substituteWallLayers(m, geom.xF, geom.zF, geom.zTop);
  if (!layerRes.valid) return layerRes;

  const beta = backfillSlope(m.ground, geom.xF);
  const coeffRes = computeLayerCoefficients(layerRes.layers, beta, opts.earthPressure, opts.deltaWall);
  if (!coeffRes.valid) return coeffRes;

  const phiTop = layerRes.layers[0].mat.phi * DEG;
  const wedgeWidth = backfillWedgeWidth(geom.HE, phiTop);
  const betaKink = hasBackfillKink(m.ground, geom.xF, wedgeWidth, beta);
  const soil = integrateSoilEarthPressure(m, geom, coeffRes.khList);

  return {
    valid: true,
    beta,
    wedgeWidth,
    betaKink,
    khList: coeffRes.khList,
    soil,
  };
}
