// Retaining wall sliding verification in the base joint (GZ Typ 2, SIA 267 8.5.3.4)
// (SPEC_ETAPPE5 Teil C, chapters 21 to 23). Pure functions, no DOM access.

import { heightAt } from '../geometry.js';
import { withEffectiveLayerTops } from '../layers.js';
import { ModelError, assertValidModel, normalizeModel, pointToInput, xToInput } from '../model.js';
import { WALL_DELTA_LIMIT_DEG, resolveWallOptions } from './defaults.js';
import { extractWallGeometry } from './geometry.js';
import { computeSoilEarthPressure, profileSegmentsToPoints, trapezoidResultant } from './earth-pressure.js';
import { computePassiveResistance, computeSurchargeEarthPressure, computeWaterForces } from './loads-passive.js';

const DEG = Math.PI / 180;
const EPS = 1e-12;

const cleanZero = (v) => (Object.is(v, -0) || Math.abs(v) < 1e-15 ? 0 : v);

/** True when the model has at least one structure with a `wall` sliding check. */
export function hasWallChecks(model) {
  return (
    Array.isArray(model.structures) &&
    model.structures.some((st) => st && st.wall !== undefined && st.wall !== null)
  );
}

function extraLoadFactor(ld, factors) {
  if (ld.type === 'G') {
    return ld.effect === 'unfavourable' ? factors.G_sup : factors.G_infExtra;
  }
  return ld.effect === 'unfavourable' ? factors.Q : 0;
}

/**
 * Run the sliding check for one structure on an unfactored, normalized model
 * (calculation frame, effective layer tops). Maps coordinates and Fx back to the input frame.
 */
export function analyzeWallNormalized(m, info, structure) {
  const id = structure.id;
  const opts = resolveWallOptions(structure.wall);
  const factors = opts.factors;
  const warnings = [];

  const geom = extractWallGeometry(m, structure);
  if (!geom.valid) {
    return { id, valid: false, code: geom.code, message: geom.message, warnings };
  }

  const ep = computeSoilEarthPressure(m, geom, opts);
  if (!ep.valid) {
    return { id, valid: false, code: ep.code, message: ep.message, warnings };
  }

  const surcharge = computeSurchargeEarthPressure(m, geom, ep.khList, ep.wedgeWidth);
  const water = computeWaterForces(m, geom);
  const passive = computePassiveResistance(m, geom, opts);

  if (ep.betaKink) warnings.push('W_WALL_BETA_KINK');
  if (passive.warning) warnings.push('W_WALL_PASSIVE');
  if (m.seismic && m.seismic.kh > 0) warnings.push('W_WALL_SEISMIC');

  // ---- Build force list in calculation frame (Fx downhill +, Fz upwards +) ----
  const forces = [];
  const pushForce = (name, Fx, Fz, x, z, factor, kind, FxD = Fx * factor, FzD = Fz * factor) => {
    forces.push({ name, Fx, Fz, x, z, factor, FxD, FzD, kind });
  };

  // G_M: wall self-weight (downwards)
  pushForce('G_M', 0, -geom.GM.W, geom.GM.x, geom.GM.z, factors.G_inf, 'action');

  // G_E: backfill + pocket soil weight (downwards)
  if (geom.GE.W > EPS) {
    pushForce('G_E', 0, -geom.GE.W, geom.GE.x, geom.GE.z, factors.G_inf, 'action');
  }

  // E_h, E_v: earth pressure from soil on substitute wall
  pushForce('E_h', ep.soil.Eh, 0, geom.xF, ep.soil.zEh, factors.E_sup, 'action');
  if (Math.abs(ep.soil.Ev) > EPS) {
    pushForce('E_v', 0, -ep.soil.Ev, geom.xF, ep.soil.zEv, factors.E_sup, 'action');
  }

  // E_h,q, E_v,q: earth pressure from surface surcharges in the wedge (SPEC 20.5)
  const bothSurcharges = surcharge.G.g0 > 0 && surcharge.Q.g0 > 0;
  if (surcharge.G.g0 > 0) {
    const hName = bothSurcharges ? 'E_h,q (G)' : 'E_h,q';
    const vName = bothSurcharges ? 'E_v,q (G)' : 'E_v,q';
    pushForce(hName, surcharge.G.Eh, 0, geom.xF, surcharge.G.zEh, factors.E_sup, 'action');
    if (Math.abs(surcharge.G.Ev) > EPS) {
      pushForce(vName, 0, -surcharge.G.Ev, geom.xF, surcharge.G.zEv, factors.E_sup, 'action');
    }
  }
  if (surcharge.Q.g0 > 0) {
    const hName = bothSurcharges ? 'E_h,q (Q)' : 'E_h,q';
    const vName = bothSurcharges ? 'E_v,q (Q)' : 'E_v,q';
    pushForce(hName, surcharge.Q.Eh, 0, geom.xF, surcharge.Q.zEh, factors.Q, 'action');
    if (Math.abs(surcharge.Q.Ev) > EPS) {
      pushForce(vName, 0, -surcharge.Q.Ev, geom.xF, surcharge.Q.zEv, factors.Q, 'action');
    }
  }

  // W_h: water pressure on substitute wall (SPEC 20.6)
  if (water.Wh > EPS) {
    pushForce('W_h', water.Wh, 0, geom.xF, water.zWh, factors.W_sup, 'action');
  }

  // U: sole uplift water pressure, perpendicular to sole, upwards (SPEC 20.6)
  if (water.Uk > EPS) {
    const ux = -water.Uk * Math.sin(geom.alpha);
    const uz = water.Uk * Math.cos(geom.alpha);
    pushForce('U', ux, uz, water.xU, water.zU, factors.W_sup, 'uplift');
  }

  // Z_i: user extra loads (SPEC 21.2) and characteristic pressure profiles (SPEC 26a.1)
  const extraPressures = [];
  opts.extraLoads.forEach((ld, i) => {
    const name = ld.name && ld.name.trim() !== '' ? ld.name.trim() : `Z_${i + 1}`;
    const factor = extraLoadFactor(ld, factors);
    if (ld.kind === 'force') {
      pushForce(name, ld.Fx, ld.Fz, ld.x, ld.z, factor, 'action');
    } else {
      const { F, z } = trapezoidResultant(ld.z2, ld.z1, ld.e1, ld.e2);
      pushForce(name, F, 0, geom.xF, z, factor, 'action');
      extraPressures.push({
        name,
        type: ld.type,
        points: [
          { z: cleanZero(ld.z1), e: cleanZero(ld.e1) },
          { z: cleanZero(ld.z2), e: cleanZero(ld.e2) },
        ],
      });
    }
  });

  // R_E: passive earth resistance in front of the toe (SPEC 20.7), uphill (-x)
  const RE = passive.on ? passive.REk / factors.M : 0;
  if (passive.on && passive.REk > EPS) {
    // SPEC_ETAPPE5 27a #6: R_E uses factor = 1 / factors.M so FxD = Fx * factor holds uniformly.
    pushForce('R_E', -passive.REk, 0, geom.P[0], passive.zRE, 1 / factors.M, 'passive', -RE, 0);
  }

  // ---- Design sums V (downwards +), H (downhill +), U (design uplift), moment M_d (SPEC 21.4, 22.1, 22.2) ----
  const [x0, z0] = geom.mid;
  let V = 0;
  let H = 0;
  let Md = 0;
  for (const f of forces) {
    if (f.kind === 'action') {
      V += -f.FzD;
      H += f.FxD;
    }
    if (f.kind === 'action' || f.kind === 'uplift') {
      // Clockwise positive moment about sole midpoint M_0 (positive e shifts resultant towards toe F_P)
      Md += (f.z - z0) * f.FxD - (f.x - x0) * f.FzD;
    }
  }
  const U = water.Uk * factors.W_sup;

  const cosA = Math.cos(geom.alpha);
  const sinA = Math.sin(geom.alpha);
  const EN = V * cosA + H * sinA - U;
  const ET = H * cosA - V * sinA;

  // ---- Map output geometry and forces to input frame (SPEC 18, 23) ----
  const baseOut = {
    P: pointToInput(geom.P, info).map(cleanZero),
    F: pointToInput(geom.F, info).map(cleanZero),
    B: geom.B,
    alpha: cleanZero(geom.alpha / DEG),
  };
  const khOut = ep.khList.map(({ material, zTop, zBottom, phi, delta, Kh }) => ({
    material,
    zTop,
    zBottom,
    phi,
    delta: cleanZero(delta),
    Kh,
  }));
  const forcesOut = forces.map((f) => ({
    name: f.name,
    Fx: cleanZero(info.mirrored ? -f.Fx : f.Fx),
    Fz: cleanZero(f.Fz),
    x: cleanZero(xToInput(f.x, info)),
    z: cleanZero(f.z),
    factor: f.factor,
    FxD: cleanZero(info.mirrored ? -f.FxD : f.FxD),
    FzD: cleanZero(f.FzD),
  }));

  const pressureOut = {
    soil: profileSegmentsToPoints(ep.soil.profile),
    surcharge: surcharge.profile,
    water: water.profile,
    extra: extraPressures,
  };

  const common = {
    id,
    earthPressure: opts.earthPressure,
    beta: cleanZero(ep.beta / DEG),
    Kh: khOut,
    base: baseOut,
    pressure: pressureOut,
    forces: forcesOut,
    V: cleanZero(V),
    H: cleanZero(H),
    U: cleanZero(U),
    EN: cleanZero(EN),
    ET: cleanZero(ET),
    RE: cleanZero(RE),
  };

  // ---- Contact check (SPEC 22.1) ----
  if (!(EN > 0)) {
    return {
      ...common,
      valid: false,
      code: 'I_WALL_NO_CONTACT',
      message: 'Design normal force EN <= 0 (no contact in the base joint).',
      e: null,
      Aeff: 0,
      deltaK: null,
      deltaD: null,
      RT: null,
      utilisation: null,
      ok: false,
      warnings,
    };
  }

  // ---- Eccentricity and effective width A' (SPEC 22.2) ----
  const e = Md / EN;
  const Aeff = geom.B - 2 * Math.abs(e);
  if (Math.abs(e) >= geom.B / 2 || !(Aeff > 0)) {
    return {
      ...common,
      valid: false,
      code: 'I_WALL_ECCENTRIC',
      message: `Resultant eccentricity |e| = ${Math.abs(e).toFixed(4)} m >= B/2 = ${(geom.B / 2).toFixed(4)} m.`,
      e: cleanZero(e),
      Aeff: 0,
      deltaK: null,
      deltaD: null,
      RT: null,
      utilisation: null,
      ok: false,
      warnings,
    };
  }

  // ---- Sole sliding resistance R_T,d (SPEC 22.3) ----
  const tops = [m.ground, ...m.layers.slice(1).map((l) => l.top)];
  let kSole = 0;
  while (kSole < tops.length - 1 && z0 < heightAt(tops[kSole + 1], x0)) kSole++;
  const soleMat = m.materials[m.layers[kSole].material];

  let deltaK = 0;
  let deltaD = 0;
  let RT = 0;
  if (soleMat.model === 'undrained') {
    const cuD = soleMat.cu / factors.cu;
    RT = (Aeff * cuD) / factors.R;
  } else {
    if (opts.soleFriction.delta !== undefined) {
      deltaK = opts.soleFriction.delta;
    } else if (opts.soleFriction.roughness === 'smooth') {
      deltaK = opts.soleFriction.ratio * soleMat.phi;
    } else {
      deltaK = soleMat.phi;
    }
    if (deltaK > WALL_DELTA_LIMIT_DEG) {
      deltaK = WALL_DELTA_LIMIT_DEG;
      warnings.push('W_WALL_DELTA_LIMIT');
    }
    const tanDeltaD = Math.tan(deltaK * DEG) / factors.phi;
    deltaD = Math.atan(tanDeltaD) / DEG;
    const cD = opts.soleCohesion ? soleMat.c / factors.c : 0;
    RT = (EN * tanDeltaD + Aeff * cD) / factors.R;
  }

  // ---- Sliding verification (SPEC 22.4) ----
  const Rtot = RT + RE;
  let utilisation;
  let ok;
  if (ET <= 0) {
    ok = true;
    utilisation = 0;
    warnings.push('W_WALL_NO_DRIVING');
  } else {
    ok = ET <= Rtot;
    utilisation = Rtot > 0 ? ET / Rtot : Infinity;
  }

  return {
    ...common,
    valid: true,
    code: null,
    e: cleanZero(e),
    Aeff: cleanZero(Aeff),
    deltaK: cleanZero(deltaK),
    deltaD: cleanZero(deltaD),
    RT: cleanZero(RT),
    utilisation: cleanZero(utilisation),
    ok,
    warnings,
  };
}

/**
 * Calculate sliding verification for all structures with a `wall` field in `model`.
 * Assumes `model` is already validated. Uses characteristic (unfactored) soil parameters
 * and loads regardless of `analysis.mode` (SPEC 21.3).
 */
export function analyzeWalls(model) {
  const info = normalizeModel(model);
  const m = withEffectiveLayerTops(info.model);
  const out = [];
  for (const st of m.structures || []) {
    if (st && st.wall !== undefined && st.wall !== null) {
      out.push(analyzeWallNormalized(m, info, st));
    }
  }
  return out;
}

/**
 * Public entry point: run the wall sliding verification for structure `id`
 * without running slope stability analysis (SPEC_ETAPPE5 23).
 */
export function analyzeWall(model, id) {
  assertValidModel(model);
  const info = normalizeModel(model);
  const m = withEffectiveLayerTops(info.model);
  const st = (m.structures || []).find((s) => s && s.id === id);
  if (!st || st.wall === undefined || st.wall === null) {
    // SPEC_ETAPPE5 27a #7: unknown structure id or structure without wall throws ModelError(E_WALL_INVALID).
    throw new ModelError([
      {
        code: 'E_WALL_INVALID',
        message: `Structure "${id}" not found or has no wall check.`,
        path: 'structures',
      },
    ]);
  }
  return analyzeWallNormalized(m, info, st);
}
