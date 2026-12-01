// Input validation for retaining wall sliding checks (SPEC_ETAPPE5 Teil C,
// chapters 19.3, 20.1, 20.2, 20.7, 21.2, 21.3, 22.3, 24).
// Pure functions, no DOM access. Never throws.

import { DEFAULT_WALL_FACTORS, EARTH_PRESSURE_MODES, resolveWallOptions } from './defaults.js';
import { extractWallGeometry } from './geometry.js';
import { backfillSlope, computeLayerCoefficients, substituteWallLayers } from './earth-pressure.js';

const isNum = (v) => typeof v === 'number' && Number.isFinite(v);
const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const RATIO_TOL = 1e-9;
const Z_TOL = 1e-9;
const FACTOR_KEYS = new Set(Object.keys(DEFAULT_WALL_FACTORS));

/**
 * Validate the syntactic fields of `structure.wall` (E_WALL_INVALID, E_WALL_EXTRA).
 * Returns true if `wall` is an object (so geometry checks may proceed when Teil A is valid).
 */
export function validateWallSyntax(wall, label, path, err) {
  if (wall === undefined || wall === null) return false;
  if (!isObject(wall)) {
    err('E_WALL_INVALID', `${label}: wall must be an object or null.`, path);
    return false;
  }

  // earthPressure: "active" | "increasedActive" | "atRest" (default "active")
  if (wall.earthPressure !== undefined && wall.earthPressure !== null) {
    if (!EARTH_PRESSURE_MODES.includes(wall.earthPressure)) {
      err(
        'E_WALL_INVALID',
        `${label}: wall.earthPressure must be "active", "increasedActive" or "atRest".`,
        `${path}.earthPressure`,
      );
    }
  }

  // deltaWall [deg]: optional finite number in [0, 90). The bound 0 <= delta <= phi' of every layer
  // (SPEC_ETAPPE5 1.2, 20.2 and 27a #2) needs the substitute wall, see validateWallGeometry.
  if (wall.deltaWall !== undefined && wall.deltaWall !== null) {
    if (!isNum(wall.deltaWall) || wall.deltaWall < 0 || !(wall.deltaWall < 90)) {
      err('E_WALL_INVALID', `${label}: wall.deltaWall must be a number in [0, 90).`, `${path}.deltaWall`);
    }
  }

  // soleFriction (SPEC 22.3): { roughness: "rough" } | { roughness: "smooth", ratio in [1/2, 2/3] } | { delta: num }
  if (wall.soleFriction !== undefined && wall.soleFriction !== null) {
    const sf = wall.soleFriction;
    const sfPath = `${path}.soleFriction`;
    if (!isObject(sf)) {
      err('E_WALL_INVALID', `${label}: wall.soleFriction must be an object.`, sfPath);
    } else {
      const hasRough = sf.roughness !== undefined;
      const hasDelta = sf.delta !== undefined;
      if (hasRough === hasDelta) {
        err(
          'E_WALL_INVALID',
          `${label}: wall.soleFriction must specify either roughness or delta (not both or neither).`,
          sfPath,
        );
      } else if (hasDelta) {
        if (!isNum(sf.delta) || sf.delta < 0 || !(sf.delta < 90)) {
          err('E_WALL_INVALID', `${label}: wall.soleFriction.delta must be a number in [0, 90).`, `${sfPath}.delta`);
        }
      } else if (sf.roughness === 'rough') {
        // valid
      } else if (sf.roughness === 'smooth') {
        if (!isNum(sf.ratio) || sf.ratio < 0.5 - RATIO_TOL || sf.ratio > 2 / 3 + RATIO_TOL) {
          err(
            'E_WALL_INVALID',
            `${label}: wall.soleFriction.ratio for smooth sole must be between 1/2 and 2/3.`,
            `${sfPath}.ratio`,
          );
        }
      } else {
        err(
          'E_WALL_INVALID',
          `${label}: wall.soleFriction.roughness must be "rough" or "smooth".`,
          `${sfPath}.roughness`,
        );
      }
    }
  }

  // soleCohesion (SPEC 22.3): optional boolean, default false
  if (wall.soleCohesion !== undefined && wall.soleCohesion !== null && typeof wall.soleCohesion !== 'boolean') {
    err('E_WALL_INVALID', `${label}: wall.soleCohesion must be true or false.`, `${path}.soleCohesion`);
  }

  // passive (SPEC 20.7): { on, eta, deltaA, Kph }
  if (wall.passive !== undefined && wall.passive !== null) {
    const p = wall.passive;
    const pPath = `${path}.passive`;
    if (!isObject(p)) {
      err('E_WALL_INVALID', `${label}: wall.passive must be an object.`, pPath);
    } else {
      let passiveOn = false;
      if (p.on !== undefined && p.on !== null) {
        if (typeof p.on !== 'boolean') {
          err('E_WALL_INVALID', `${label}: wall.passive.on must be true or false.`, `${pPath}.on`);
        } else {
          passiveOn = p.on;
        }
      }
      // SPEC_ETAPPE5 27a #3: passive reduction factor eta in (0, 1].
      if (p.eta !== undefined && p.eta !== null && (!isNum(p.eta) || !(p.eta > 0) || p.eta > 1)) {
        err('E_WALL_INVALID', `${label}: wall.passive.eta must be a number in (0, 1].`, `${pPath}.eta`);
      }
      if (p.deltaA !== undefined && p.deltaA !== null && (!isNum(p.deltaA) || p.deltaA < 0)) {
        err('E_WALL_INVALID', `${label}: wall.passive.deltaA must be null or a number >= 0.`, `${pPath}.deltaA`);
      }
      if (passiveOn) {
        if (!isNum(p.Kph) || !(p.Kph > 0)) {
          err(
            'E_WALL_INVALID',
            `${label}: wall.passive.Kph is mandatory and must be > 0 when passive.on is true.`,
            `${pPath}.Kph`,
          );
        }
      } else if (p.Kph !== undefined && p.Kph !== null && (!isNum(p.Kph) || !(p.Kph > 0))) {
        err('E_WALL_INVALID', `${label}: wall.passive.Kph must be null or a number > 0.`, `${pPath}.Kph`);
      }
    }
  }

  // factors (SPEC 21.3): optional object, all provided factors > 0
  if (wall.factors !== undefined && wall.factors !== null) {
    const f = wall.factors;
    const fPath = `${path}.factors`;
    if (!isObject(f)) {
      err('E_WALL_INVALID', `${label}: wall.factors must be an object.`, fPath);
    } else {
      for (const [key, val] of Object.entries(f)) {
        if (!FACTOR_KEYS.has(key)) {
          err('E_WALL_INVALID', `${label}: unknown wall factor "${key}".`, `${fPath}.${key}`);
        } else if (val !== undefined && val !== null && (!isNum(val) || !(val > 0))) {
          err('E_WALL_INVALID', `${label}: wall.factors.${key} must be a number > 0.`, `${fPath}.${key}`);
        }
      }
    }
  }

  // extraLoads (SPEC 21.2): optional list of force or pressure entries
  if (wall.extraLoads !== undefined && wall.extraLoads !== null) {
    const list = wall.extraLoads;
    const ePath = `${path}.extraLoads`;
    if (!Array.isArray(list)) {
      err('E_WALL_EXTRA', `${label}: wall.extraLoads must be a list or null.`, ePath);
    } else {
      Array.from(list).forEach((ld, j) => {
        const lp = `${ePath}[${j}]`;
        if (!isObject(ld)) {
          err('E_WALL_EXTRA', `${label}: ${lp} must be an object.`, lp);
          return;
        }
        if (ld.type !== 'G' && ld.type !== 'Q') {
          err('E_WALL_EXTRA', `${label}: ${lp}.type must be "G" or "Q".`, `${lp}.type`);
        }
        if (ld.effect !== 'unfavourable' && ld.effect !== 'favourable') {
          err(
            'E_WALL_EXTRA',
            `${label}: ${lp}.effect must be "unfavourable" or "favourable".`,
            `${lp}.effect`,
          );
        }
        if (ld.name !== undefined && ld.name !== null && typeof ld.name !== 'string') {
          err('E_WALL_EXTRA', `${label}: ${lp}.name must be a string.`, `${lp}.name`);
        }
        if (ld.kind === 'force') {
          if (!isNum(ld.Fx) || !isNum(ld.Fz) || !isNum(ld.x) || !isNum(ld.z)) {
            err('E_WALL_EXTRA', `${label}: ${lp} (force) needs finite numeric Fx, Fz, x and z.`, lp);
          }
        } else if (ld.kind === 'pressure') {
          if (!isNum(ld.z1) || !isNum(ld.z2) || !isNum(ld.e1) || !isNum(ld.e2)) {
            err('E_WALL_EXTRA', `${label}: ${lp} (pressure) needs finite numeric z1, z2, e1 and e2.`, lp);
          } else if (!(ld.z1 > ld.z2)) {
            err('E_WALL_EXTRA', `${label}: ${lp} (pressure) needs z1 > z2.`, lp);
          } else if (ld.e1 < 0 || ld.e2 < 0) {
            // SPEC_ETAPPE5 27a #3: trapezoid pressures e1, e2 >= 0 (also avoids the e1 + e2 = 0 singularity).
            err('E_WALL_EXTRA', `${label}: ${lp} (pressure) needs e1 >= 0 and e2 >= 0.`, lp);
          }
        } else {
          err('E_WALL_EXTRA', `${label}: ${lp}.kind must be "force" or "pressure".`, `${lp}.kind`);
        }
      });
    }
  }

  return true;
}

/**
 * Validate geometry-dependent wall rules (E_WALL_BASE, E_WALL_HEEL, E_WALL_EXTRA z-range on
 * substitute wall, E_WALL_UNDRAINED_BACKFILL, E_WALL_BETA, deltaWall <= phi') on a normalized model with effective
 * layer tops and a structure that passed Teil A validation (SPEC_ETAPPE5 19.3, 20.2, 20.3, 21.2, 24).
 */
export function validateWallGeometry(normModel, normStruct, label, path, err) {
  const geom = extractWallGeometry(normModel, normStruct);
  if (!geom.valid) {
    err(geom.code, `${label}: ${geom.message}`, path);
    return;
  }

  // SPEC 21.2: extraLoads pressure z1, z2 must both lie on the substitute wall [zF, zTop]
  const wall = normStruct.wall;
  if (Array.isArray(wall.extraLoads)) {
    Array.from(wall.extraLoads).forEach((ld, j) => {
      if (!isObject(ld) || ld.kind !== 'pressure') return;
      if (!isNum(ld.z1) || !isNum(ld.z2) || !(ld.z1 > ld.z2)) return;
      if (ld.z2 < geom.zF - Z_TOL || ld.z1 > geom.zTop + Z_TOL) {
        err(
          'E_WALL_EXTRA',
          `${label}: ${path}.extraLoads[${j}] (pressure) [${ld.z2}, ${ld.z1}] lies outside the substitute wall [${geom.zF.toFixed(4)}, ${geom.zTop.toFixed(4)}].`,
          `${path}.extraLoads[${j}]`,
        );
      }
    });
  }

  // SPEC 20.3: undrained backfill on substitute wall -> E_WALL_UNDRAINED_BACKFILL
  const layerRes = substituteWallLayers(normModel, geom.xF, geom.zF, geom.zTop);
  if (!layerRes.valid) {
    err(layerRes.code, `${label}: ${layerRes.message}`, path);
    return;
  }

  // SPEC 20.2: beta < phi' -> E_WALL_BETA, entered deltaWall <= phi' -> E_WALL_INVALID
  const opts = resolveWallOptions(wall);
  const beta = backfillSlope(normModel.ground, geom.xF);
  const coeffRes = computeLayerCoefficients(layerRes.layers, beta, opts.earthPressure, opts.deltaWall);
  if (!coeffRes.valid) {
    err(coeffRes.code, `${label}: ${coeffRes.message}`, coeffRes.field ? `${path}.${coeffRes.field}` : path);
  }
}
