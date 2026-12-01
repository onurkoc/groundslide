// Editing functions for retaining wall sliding checks (SPEC_ETAPPE5 Teil C, chapters 20 to 22, 26).
// Pure functions, no DOM access. Changes the model in place; default / empty optional fields are
// omitted so clean models stay compact (e.g. `wall: {}` for all defaults).

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Earth pressure modes in UI order (SPEC_ETAPPE5 20.1). */
export const WALL_EARTH_PRESSURE_MODES = Object.freeze(['active', 'increasedActive', 'atRest']);

/** Partial factor keys for wall sliding GZ Typ 2 in SPEC_ETAPPE5 21.3 order. */
export const WALL_FACTOR_KEYS = Object.freeze([
  'G_inf', 'E_sup', 'Q', 'W_sup', 'G_sup', 'G_infExtra', 'phi', 'c', 'cu', 'M', 'R',
]);

/** Default partial factors for wall sliding GZ Typ 2 (SPEC_ETAPPE5 21.3); verified against core in unit tests. */
export const WALL_FACTOR_DEFAULTS = Object.freeze({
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

/** Display symbols for the GZ Typ 2 factors (SPEC_ETAPPE5 21.3). */
export const WALL_FACTOR_SYMBOLS = Object.freeze({
  G_inf: 'γ_G,inf',
  E_sup: 'γ_E,sup',
  Q: 'γ_Q',
  W_sup: 'γ_W,sup',
  G_sup: 'γ_G,sup',
  G_infExtra: 'γ_G,inf,Z',
  phi: 'γ_φ',
  c: 'γ_c',
  cu: 'γ_cu',
  M: 'γ_M',
  R: 'γ_R',
});

export const WALL_SOLE_MODES = Object.freeze(['rough', 'smooth', 'delta']);
export const WALL_EXTRA_KINDS = Object.freeze(['force', 'pressure']);
export const WALL_EXTRA_TYPES = Object.freeze(['G', 'Q']);
export const WALL_EXTRA_EFFECTS = Object.freeze(['unfavourable', 'favourable']);

/** Placeholder text for an empty GZ Typ 2 partial factor field (2 decimals as in SPEC_ETAPPE5 21.3). */
export function wallFactorPlaceholder(key) {
  const value = WALL_FACTOR_DEFAULTS[key];
  return typeof value === 'number' ? value.toFixed(2) : '';
}

/** True when structure `st` has a `wall` sliding check enabled (present and not null). */
export const hasWall = (st) => isObject(st) && st.wall !== undefined && st.wall !== null;

/** Effective earth pressure mode of `wall` (default: 'active', SPEC_ETAPPE5 20.1). */
export const wallEarthPressure = (wall) => (isObject(wall) && typeof wall.earthPressure === 'string' ? wall.earthPressure : 'active');

/** Effective sole friction mode of `wall`: 'rough' (default) | 'smooth' | 'delta' (SPEC_ETAPPE5 22.3). */
export function wallSoleMode(wall) {
  if (!isObject(wall) || !isObject(wall.soleFriction)) return 'rough';
  if (wall.soleFriction.delta !== undefined) return 'delta';
  if (wall.soleFriction.roughness === 'smooth') return 'smooth';
  return 'rough';
}

/** True when passive earth resistance is switched on (SPEC_ETAPPE5 20.7). */
export const wallPassiveOn = (wall) => isObject(wall) && isObject(wall.passive) && wall.passive.on === true;

/** Resolve effective GZ Typ 2 factors of `wall` (entered value or SPEC 21.3 default). */
export function effectiveWallFactors(wall) {
  const out = { ...WALL_FACTOR_DEFAULTS };
  if (isObject(wall) && isObject(wall.factors)) {
    for (const key of WALL_FACTOR_KEYS) {
      const v = wall.factors[key];
      if (typeof v === 'number' && Number.isFinite(v)) out[key] = v;
    }
  }
  return out;
}

function structureAt(model, index) {
  return isObject(model) && Array.isArray(model.structures) && isObject(model.structures[index]) ? model.structures[index] : null;
}

function wallAt(model, index) {
  const st = structureAt(model, index);
  return st && isObject(st.wall) ? st.wall : null;
}

function stashMap(stash, name) {
  if (!(stash[name] instanceof Map)) stash[name] = new Map();
  return stash[name];
}

function stashKey(st, index) {
  return isObject(st) && typeof st.id === 'string' && st.id.trim() !== '' ? st.id : `#${index}`;
}

/**
 * Switch the sliding check (`structure.wall`) on or off.
 * Off: stashes the previous object for this session and deletes `wall`.
 * On: restores a stashed object or creates `{}` (all SPEC defaults, no empty fields written).
 */
export function setWallEnabled(model, index, enabled, stash = {}) {
  const st = structureAt(model, index);
  if (!st) return;
  const map = stashMap(stash, 'wall');
  const key = stashKey(st, index);
  if (enabled) {
    st.wall = map.has(key) ? structuredClone(map.get(key)) : {};
  } else {
    if (isObject(st.wall)) map.set(key, structuredClone(st.wall));
    delete st.wall;
  }
}

/**
 * Set `wall.earthPressure` ('active' | 'increasedActive' | 'atRest').
 * Default 'active' omits the field. Switching to 'atRest' stashes and clears `deltaWall`
 * because delta = beta is fixed for earth pressure at rest (SPEC_ETAPPE5 20.2).
 */
export function setWallEarthPressure(model, index, mode, stash = {}) {
  const st = structureAt(model, index);
  const w = wallAt(model, index);
  if (!w) return;
  const prev = wallEarthPressure(w);
  const map = stashMap(stash, 'wallDelta');
  const key = stashKey(st, index);
  if (mode === 'active') delete w.earthPressure;
  else w.earthPressure = mode;
  if (mode === 'atRest' && prev !== 'atRest') {
    if (w.deltaWall !== undefined) map.set(key, w.deltaWall);
    delete w.deltaWall;
  } else if (prev === 'atRest' && mode !== 'atRest' && w.deltaWall === undefined && map.has(key)) {
    const kept = map.get(key);
    if (kept !== undefined && kept !== null) w.deltaWall = kept;
  }
}

/** Set optional `wall.deltaWall` [deg]; empty input removes the field (default per SPEC 20.2). */
export function setWallDelta(model, index, parsed) {
  const w = wallAt(model, index);
  if (!w) return;
  if (parsed.ok && parsed.value === null) delete w.deltaWall;
  else w.deltaWall = parsed.ok ? parsed.value : null;
}

/**
 * Switch sole friction mode ('rough' | 'smooth' | 'delta', SPEC_ETAPPE5 22.3).
 * Default 'rough' omits `soleFriction`. Values of the previous mode stay in `stash` for this session.
 */
export function setWallSoleMode(model, index, mode, stash = {}) {
  const st = structureAt(model, index);
  const w = wallAt(model, index);
  if (!w) return;
  const map = stashMap(stash, 'wallSole');
  const key = stashKey(st, index);
  const kept = map.get(key) || { ratio: null, delta: null };
  if (isObject(w.soleFriction)) {
    if (w.soleFriction.ratio !== undefined) kept.ratio = w.soleFriction.ratio;
    if (w.soleFriction.delta !== undefined) kept.delta = w.soleFriction.delta;
  }
  map.set(key, kept);
  if (mode === 'rough') {
    delete w.soleFriction;
  } else if (mode === 'smooth') {
    w.soleFriction = { roughness: 'smooth', ratio: kept.ratio ?? null };
  } else if (mode === 'delta') {
    w.soleFriction = { delta: kept.delta ?? null };
  }
}

/** Set ratio for smooth sole friction (SPEC 22.3, 1/2 to 2/3). */
export function setWallSoleRatio(model, index, parsed) {
  const w = wallAt(model, index);
  if (!w) return;
  w.soleFriction = { roughness: 'smooth', ratio: parsed.ok ? parsed.value : null };
}

/** Set direct sole friction angle delta_k [deg] (SPEC 22.3). */
export function setWallSoleDelta(model, index, parsed) {
  const w = wallAt(model, index);
  if (!w) return;
  w.soleFriction = { delta: parsed.ok ? parsed.value : null };
}

/** Set `wall.soleCohesion` (default false -> field omitted, SPEC 22.3). */
export function setWallSoleCohesion(model, index, enabled) {
  const w = wallAt(model, index);
  if (!w) return;
  if (enabled) w.soleCohesion = true;
  else delete w.soleCohesion;
}

/**
 * Switch passive earth resistance (`wall.passive`, SPEC 20.7) on or off.
 * Off: stashes previous values and deletes `passive`.
 * On: restores stashed values or creates `{ on: true }` (eta/deltaA use defaults; Kph mandatory).
 */
export function setWallPassiveEnabled(model, index, enabled, stash = {}) {
  const st = structureAt(model, index);
  const w = wallAt(model, index);
  if (!w) return;
  const map = stashMap(stash, 'wallPassive');
  const key = stashKey(st, index);
  if (enabled) {
    const prev = map.has(key) ? structuredClone(map.get(key)) : {};
    w.passive = { ...prev, on: true };
  } else {
    if (isObject(w.passive)) map.set(key, structuredClone(w.passive));
    delete w.passive;
  }
}

/**
 * Set a field of `wall.passive` ('eta' | 'deltaA' | 'Kph').
 * Optional fields (`eta`, `deltaA`): empty removes the key (core applies default).
 * Mandatory `Kph`: empty stores null (core reports E_WALL_INVALID while passive.on is true).
 */
export function setWallPassiveField(model, index, field, parsed) {
  const w = wallAt(model, index);
  if (!w) return;
  if (!isObject(w.passive)) w.passive = { on: true };
  if (field !== 'Kph' && parsed.ok && parsed.value === null) {
    delete w.passive[field];
  } else {
    w.passive[field] = parsed.ok ? parsed.value : null;
  }
}

/**
 * Set a GZ Typ 2 partial factor `wall.factors[key]` (SPEC 21.3).
 * Empty removes the key (default applies), and removes `wall.factors` when empty.
 */
export function setWallFactor(model, index, key, parsed) {
  const w = wallAt(model, index);
  if (!w) return;
  if (parsed.ok && parsed.value === null) {
    if (isObject(w.factors)) {
      delete w.factors[key];
      if (Object.keys(w.factors).length === 0) delete w.factors;
    }
    return;
  }
  if (!isObject(w.factors)) w.factors = {};
  w.factors[key] = parsed.ok ? parsed.value : null;
}

// ---------- extra loads (SPEC_ETAPPE5 21.2) ----------

/** New empty extra load row of the given kind ('force' or 'pressure'). */
export function emptyWallExtra(kind = 'force') {
  if (kind === 'pressure') {
    return { kind: 'pressure', z1: null, z2: null, e1: null, e2: null, type: 'G', effect: 'unfavourable', name: '' };
  }
  return { kind: 'force', Fx: null, Fz: null, x: null, z: null, type: 'G', effect: 'unfavourable', name: '' };
}

/** Insert a new extra load row after `afterRow` (-1: at the start). Returns the inserted index. */
export function insertWallExtraAfter(model, index, afterRow) {
  const w = wallAt(model, index);
  if (!w) return -1;
  if (!Array.isArray(w.extraLoads)) w.extraLoads = [];
  const at = afterRow >= 0 && afterRow < w.extraLoads.length ? afterRow + 1 : afterRow === -1 ? 0 : w.extraLoads.length;
  w.extraLoads.splice(at, 0, emptyWallExtra('force'));
  return at;
}

/** Delete extra load row `rowIndex`; removes `wall.extraLoads` when the list becomes empty. */
export function deleteWallExtra(model, index, rowIndex) {
  const w = wallAt(model, index);
  if (!w || !Array.isArray(w.extraLoads) || rowIndex < 0 || rowIndex >= w.extraLoads.length) return;
  w.extraLoads.splice(rowIndex, 1);
  if (w.extraLoads.length === 0) delete w.extraLoads;
}

/** Switch extra load row `rowIndex` between 'force' and 'pressure', keeping type, effect and name. */
export function setWallExtraKind(model, index, rowIndex, kind) {
  const w = wallAt(model, index);
  if (!w || !Array.isArray(w.extraLoads) || !isObject(w.extraLoads[rowIndex])) return;
  const cur = w.extraLoads[rowIndex];
  if (cur.kind === kind) return;
  const next = emptyWallExtra(kind);
  if (cur.type === 'G' || cur.type === 'Q') next.type = cur.type;
  if (cur.effect === 'unfavourable' || cur.effect === 'favourable') next.effect = cur.effect;
  if (typeof cur.name === 'string') next.name = cur.name;
  w.extraLoads[rowIndex] = next;
}

/** Set a numeric field of an extra load row (Fx, Fz, x, z, z1, z2, e1, e2). */
export function setWallExtraNumber(model, index, rowIndex, key, parsed) {
  const w = wallAt(model, index);
  if (!w || !Array.isArray(w.extraLoads) || !isObject(w.extraLoads[rowIndex])) return;
  w.extraLoads[rowIndex][key] = parsed.ok ? parsed.value : null;
}

/** Set type ('G' | 'Q'), effect ('unfavourable' | 'favourable') or name of an extra load row. */
export function setWallExtraField(model, index, rowIndex, key, value) {
  const w = wallAt(model, index);
  if (!w || !Array.isArray(w.extraLoads) || !isObject(w.extraLoads[rowIndex])) return;
  w.extraLoads[rowIndex][key] = value;
}
