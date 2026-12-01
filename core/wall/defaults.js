// Default settings and constants for retaining wall sliding verification
// (SPEC_ETAPPE5 Teil C, chapters 20 to 22). Pure data/functions, no DOM access.

export const EARTH_PRESSURE_MODES = Object.freeze(['active', 'increasedActive', 'atRest']);

/** Upper limit (degrees) of characteristic sole friction angle delta_k (SPEC_ETAPPE5 22.3). */
export const WALL_DELTA_LIMIT_DEG = 35;

/** Default partial factors for wall sliding, GZ Typ 2 (SPEC_ETAPPE5 21.3). */
export const DEFAULT_WALL_FACTORS = Object.freeze({
  G_inf: 1.0,
  E_sup: 1.35,
  Q: 1.5,
  W_sup: 1.2,
  G_sup: 1.35,
  G_infExtra: 0.8,
  phi: 1.2,
  c: 1.5,
  cu: 1.5,
  M: 1.4,
  R: 1.0,
});

/** Default passive earth resistance settings (SPEC_ETAPPE5 20.7). */
export const DEFAULT_WALL_PASSIVE = Object.freeze({
  on: false,
  eta: 1.0,
  deltaA: null,
  Kph: null,
});

/** Default sole friction settings (SPEC_ETAPPE5 22.3). */
export const DEFAULT_WALL_SOLE_FRICTION = Object.freeze({
  roughness: 'rough',
});

/**
 * Resolve a validated `wall` object into complete effective options with all
 * SPEC_ETAPPE5 defaults applied. Does not mutate the input object.
 */
export function resolveWallOptions(wall) {
  const w = wall || {};
  const earthPressure = w.earthPressure === undefined || w.earthPressure === null ? 'active' : w.earthPressure;
  const deltaWall = w.deltaWall === undefined || w.deltaWall === null ? null : w.deltaWall;

  let soleFriction;
  if (w.soleFriction === undefined || w.soleFriction === null) {
    soleFriction = { ...DEFAULT_WALL_SOLE_FRICTION };
  } else if (w.soleFriction.delta !== undefined) {
    soleFriction = { delta: w.soleFriction.delta };
  } else if (w.soleFriction.roughness === 'smooth') {
    soleFriction = { roughness: 'smooth', ratio: w.soleFriction.ratio };
  } else {
    soleFriction = { roughness: 'rough' };
  }

  const soleCohesion = w.soleCohesion === undefined || w.soleCohesion === null ? false : w.soleCohesion;

  const p = w.passive || {};
  const passive = {
    on: p.on === undefined || p.on === null ? false : p.on,
    eta: p.eta === undefined || p.eta === null ? 1.0 : p.eta,
    deltaA: p.deltaA === undefined ? null : p.deltaA,
    Kph: p.Kph === undefined ? null : p.Kph,
  };

  const factors = { ...DEFAULT_WALL_FACTORS };
  if (w.factors && typeof w.factors === 'object') {
    for (const key of Object.keys(DEFAULT_WALL_FACTORS)) {
      if (w.factors[key] !== undefined && w.factors[key] !== null) {
        factors[key] = w.factors[key];
      }
    }
  }

  const extraLoads = Array.isArray(w.extraLoads) ? w.extraLoads : [];

  return { earthPressure, deltaWall, soleFriction, soleCohesion, passive, factors, extraLoads };
}
