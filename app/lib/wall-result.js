// What the tab "Wall" and the result document show for wall sliding verification
// (SPEC_ETAPPE5 Teil C, chapters 20 to 24, 26, 27a). Pure functions, no DOM access.

import { formatCoordinate, formatFactor, formatAngle, formatForce, formatPoint, formatNumber } from './numbers.js';
import { WALL_FACTOR_KEYS, WALL_FACTOR_SYMBOLS, wallEarthPressure, wallSoleMode, wallPassiveOn, effectiveWallFactors } from './wall-edit.js';
import { collectPressureElevations, evalPressureOnInterval } from './wall-sketch.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const isNum = (v) => typeof v === 'number' && Number.isFinite(v);

/** True when the analysis result contains at least one wall sliding verification. */
export function resultHasWalls(result) {
  return isObject(result) && Array.isArray(result.walls) && result.walls.length > 0;
}

/** Column alignment flags for the force list table (Name left, numeric columns + point right). */
export const WALL_FORCE_NUMERIC = Object.freeze([false, true, true, true, true, true, true]);

/**
 * Format the partial factor cell of a force row.
 * SPEC_ETAPPE5 27a #6: R_E carries factor 1/gamma_M and displays "1/γ_M".
 */
export function formatWallFactorCell(force) {
  if (!isObject(force) || !isNum(force.factor)) return '–';
  if (force.name === 'R_E') return `1/γ_M (${formatFactor(force.factor)})`;
  return formatFactor(force.factor);
}

/** Force list table data (display strings + unrounded TSV for clipboard). */
export function wallForcesTable(forces, t) {
  const list = Array.isArray(forces) ? forces.filter(isObject) : [];
  const head = [
    t('ui.wallres.name'),
    t('ui.wallres.Hk'),
    t('ui.wallres.Vk'),
    t('ui.wallres.factor'),
    t('ui.wallres.Hd'),
    t('ui.wallres.Vd'),
    t('ui.wallres.point'),
  ];
  const rows = list.map((f) => [
    String(f.name ?? ''),
    formatForce(f.Fx),
    formatForce(f.Fz),
    formatWallFactorCell(f),
    formatForce(f.FxD),
    formatForce(f.FzD),
    formatPoint([f.x, f.z]),
  ]);
  const tsvRows = list.map((f) => [
    String(f.name ?? ''),
    isNum(f.Fx) ? String(f.Fx) : '',
    isNum(f.Fz) ? String(f.Fz) : '',
    isNum(f.factor) ? String(f.factor) : '',
    isNum(f.FxD) ? String(f.FxD) : '',
    isNum(f.FzD) ? String(f.FzD) : '',
    isNum(f.x) && isNum(f.z) ? `(${f.x}; ${f.z})` : '',
  ]);
  const copy = [head.join('\t'), ...tsvRows.map((r) => r.join('\t'))].join('\n');
  return { head, rows, numeric: [...WALL_FORCE_NUMERIC], copy };
}

/**
 * Characteristic horizontal pressure table on the substitute wall (SPEC_ETAPPE5 26a.3).
 * Columns: z [m], active non-empty components (soil, surcharge, water, each extra pressure), sum [kPa].
 * Rows: all support elevations from top to bottom; at jumps (layer boundaries, start/end of extra loads)
 * two rows with equal z are emitted so both above- and below-jump values are shown.
 * Returns null when `pressure` has no non-empty components.
 */
// open question (order 37): SPEC 26a.3 specifies one row per support point from 26a.1 without prescribing
// jump formatting; emitting two consecutive rows at equal z matches the jump representation of 26a.1.
export function wallPressureTable(pressure, t) {
  if (!isObject(pressure)) return null;
  const cols = [];
  if (Array.isArray(pressure.soil) && pressure.soil.length >= 2) {
    cols.push({ label: t('ui.wallres.pSoil'), points: pressure.soil });
  }
  if (Array.isArray(pressure.surcharge) && pressure.surcharge.length >= 2) {
    cols.push({ label: t('ui.wallres.pSurcharge'), points: pressure.surcharge });
  }
  if (Array.isArray(pressure.water) && pressure.water.length >= 2) {
    cols.push({ label: t('ui.wallres.pWater'), points: pressure.water });
  }
  if (Array.isArray(pressure.extra)) {
    for (const ex of pressure.extra) {
      if (isObject(ex) && Array.isArray(ex.points) && ex.points.length >= 2) {
        const name = typeof ex.name === 'string' && ex.name.trim() !== '' ? ex.name.trim() : t('ui.wallres.pExtra');
        cols.push({ label: `${name} [kPa]`, points: ex.points });
      }
    }
  }
  if (!cols.length) return null;

  const zs = collectPressureElevations(pressure);
  if (zs.length < 2) return null;

  const intervals = [];
  for (let i = 0; i < zs.length - 1; i++) {
    const zHi = zs[i];
    const zLo = zs[i + 1];
    const topVals = [];
    const botVals = [];
    for (const c of cols) {
      const { eTop, eBot } = evalPressureOnInterval(c.points, zHi, zLo);
      topVals.push(eTop);
      botVals.push(eBot);
    }
    intervals.push({ zHi, zLo, topVals, botVals });
  }

  const rawRows = [];
  const pushRow = (z, vals) => {
    const sum = vals.reduce((acc, v) => acc + v, 0);
    rawRows.push({ z, vals, sum });
  };

  pushRow(intervals[0].zHi, intervals[0].topVals);
  for (let i = 1; i < intervals.length; i++) {
    const prev = intervals[i - 1];
    const curr = intervals[i];
    const hasJump = prev.botVals.some((v, idx) => Math.abs(v - curr.topVals[idx]) > 1e-6);
    if (hasJump) {
      pushRow(curr.zHi, prev.botVals);
      pushRow(curr.zHi, curr.topVals);
    } else {
      pushRow(curr.zHi, curr.topVals);
    }
  }
  const last = intervals[intervals.length - 1];
  pushRow(last.zLo, last.botVals);

  const head = ['z [m]', ...cols.map((c) => c.label), t('ui.wallres.pSum')];
  const rows = rawRows.map((r) => [
    formatCoordinate(r.z),
    ...r.vals.map((v) => formatForce(v)),
    formatForce(r.sum),
  ]);
  const tsvRows = rawRows.map((r) => [
    String(r.z),
    ...r.vals.map((v) => String(v)),
    String(r.sum),
  ]);
  const copy = [head.join('\t'), ...tsvRows.map((r) => r.join('\t'))].join('\n');
  return { head, rows, numeric: head.map(() => true), copy };
}

/** Earth pressure coefficients K_h per layer on the substitute wall (SPEC 27a #8). */
export function wallKhTable(khList, t) {
  const list = Array.isArray(khList) ? khList.filter(isObject) : [];
  if (!list.length) return null;
  return {
    head: [t('ui.layer.material'), 'z [m]', 'φ′ [°]', 'δ [°]', 'K_h'],
    rows: list.map((k) => [
      String(k.material ?? ''),
      `${formatCoordinate(k.zTop)} – ${formatCoordinate(k.zBottom)}`,
      formatAngle(k.phi),
      formatAngle(k.delta),
      formatFactor(k.Kh),
    ]),
    numeric: [false, true, true, true, true],
  };
}

/** Base joint and sliding verification values for one wall result (SPEC 22, 23, 26). */
export function wallSummary(w, t) {
  const base = isObject(w.base) ? w.base : {};
  const utilText = !w.valid
    ? '–'
    : w.utilisation === Infinity
      ? '∞'
      : isNum(w.utilisation)
        ? formatFactor(w.utilisation)
        : '–';
  const entries = [
    { label: 'B [m]', value: isNum(base.B) ? formatCoordinate(base.B) : '–' },
    { label: 'α [°]', value: isNum(base.alpha) ? formatAngle(base.alpha) : '–' },
    { label: 'e [m]', value: isNum(w.e) ? formatCoordinate(w.e) : '–' },
    { label: 'A′ [m²/m]', value: isNum(w.Aeff) ? formatCoordinate(w.Aeff) : '–' },
    { label: 'δ_k [°]', value: isNum(w.deltaK) ? formatAngle(w.deltaK) : '–' },
    { label: 'δ_d [°]', value: isNum(w.deltaD) ? formatAngle(w.deltaD) : '–' },
    { label: 'E_N,d [kN/m]', value: isNum(w.EN) ? formatForce(w.EN) : '–' },
    { label: 'E_T,d [kN/m]', value: isNum(w.ET) ? formatForce(w.ET) : '–' },
    { label: 'R_T,d [kN/m]', value: isNum(w.RT) ? formatForce(w.RT) : '–' },
    { label: 'R_E,d [kN/m]', value: isNum(w.RE) ? formatForce(w.RE) : '–' },
    { label: `${t('ui.col.utilisation')} η`, value: utilText },
  ];
  const verdict = w.valid === true
    ? { ok: w.ok === true, text: t(w.ok ? 'ui.verdict.ok' : 'ui.verdict.fail') }
    : null;
  return { entries, verdict };
}

/** Wall input parameters for the result document (SPEC_ETAPPE5 26, order 36). */
export function wallInputsSummary(structure, t) {
  const w = isObject(structure) && isObject(structure.wall) ? structure.wall : {};
  const epMode = wallEarthPressure(w);
  const deltaText = epMode === 'atRest'
    ? t('ui.wall.deltaPlaceholderAtRest')
    : isNum(w.deltaWall)
      ? `${formatAngle(w.deltaWall)} °`
      : epMode === 'increasedActive'
        ? t('ui.wall.deltaPlaceholderBeta')
        : t('ui.wall.deltaPlaceholderActive');

  const soleMode = wallSoleMode(w);
  let soleText;
  if (soleMode === 'smooth') {
    soleText = `${t('ui.wall.sole.smooth')} (${isNum(w.soleFriction?.ratio) ? formatNumber(w.soleFriction.ratio) : '–'})`;
  } else if (soleMode === 'delta') {
    soleText = `δ = ${isNum(w.soleFriction?.delta) ? formatAngle(w.soleFriction.delta) : '–'} °`;
  } else {
    soleText = t('ui.wall.sole.rough');
  }

  let passiveText;
  if (wallPassiveOn(w)) {
    const p = w.passive;
    const eta = isNum(p.eta) ? formatNumber(p.eta) : '1.0';
    const dA = isNum(p.deltaA) ? `${formatCoordinate(p.deltaA)} m` : t('ui.wall.passiveDeltaAPlaceholder');
    const kph = isNum(p.Kph) ? formatNumber(p.Kph) : '–';
    passiveText = `η = ${eta}, Δa = ${dA}, K_ph = ${kph}`;
  } else {
    passiveText = t('ui.sum.off');
  }

  const entries = [
    { label: t('ui.wall.earthPressure'), value: t(`ui.wall.ep.${epMode}`) },
    { label: t('ui.wall.deltaWall'), value: deltaText },
    { label: t('ui.wall.soleFriction'), value: soleText },
    { label: t('ui.wall.soleCohesion'), value: t(w.soleCohesion === true ? 'ui.sup.yes' : 'ui.sup.no') },
    { label: t('ui.wall.passiveOn'), value: passiveText },
  ];

  const eff = effectiveWallFactors(w);
  const factors = {
    head: WALL_FACTOR_KEYS.map((k) => WALL_FACTOR_SYMBOLS[k]),
    values: WALL_FACTOR_KEYS.map((k) => formatFactor(eff[k])),
  };

  const extraList = Array.isArray(w.extraLoads) ? w.extraLoads.filter(isObject) : [];
  const extraLoads = extraList.length ? {
    head: [t('ui.wall.extra.kind'), t('ui.wallres.extraValues'), t('ui.col.type'), t('ui.wall.extra.effect'), t('ui.col.name')],
    rows: extraList.map((ld) => {
      const vals = ld.kind === 'pressure'
        ? `z_1 = ${formatCoordinate(ld.z1)} m, z_2 = ${formatCoordinate(ld.z2)} m, e_1 = ${formatForce(ld.e1)} kPa, e_2 = ${formatForce(ld.e2)} kPa`
        : `F_x = ${formatForce(ld.Fx)} kN/m, F_z = ${formatForce(ld.Fz)} kN/m, ${formatPoint([ld.x, ld.z])} m`;
      return [
        t(`ui.wall.extra.kind.${ld.kind === 'pressure' ? 'pressure' : 'force'}`),
        vals,
        String(ld.type ?? ''),
        t(`ui.wall.extra.effect.${ld.effect === 'favourable' ? 'favourable' : 'unfavourable'}`),
        String(ld.name ?? ''),
      ];
    }),
    numeric: [false, false, false, false, false],
  } : null;

  return { entries, factors, extraLoads };
}

/**
 * Full view model for all walls in `result.walls` (used by the "Wall" result tab and result document).
 * Returns [] when the result has no walls.
 */
export function wallsView({ result, model, t }) {
  if (!resultHasWalls(result)) return [];
  const structs = isObject(model) && Array.isArray(model.structures) ? model.structures : [];
  return result.walls.filter(isObject).map((w) => {
    const st = structs.find((s) => isObject(s) && s.id === w.id) || null;
    const name = st && typeof st.name === 'string' && st.name.trim() !== '' ? st.name.trim() : '';
    const epText = typeof w.earthPressure === 'string' ? t(`ui.wall.ep.${w.earthPressure}`) : '';
    const betaText = isNum(w.beta) ? `${formatAngle(w.beta)} °` : '–';
    const warnings = (Array.isArray(w.warnings) ? w.warnings : []).map((code) => ({
      code,
      text: t(code),
    }));
    const issue = !w.valid && typeof w.code === 'string' ? { code: w.code, text: t(w.code) } : null;
    return {
      id: String(w.id ?? ''),
      name,
      valid: w.valid === true,
      ok: w.ok === true,
      earthPressureText: epText,
      betaText,
      kh: wallKhTable(w.Kh, t),
      pressure: wallPressureTable(w.pressure, t),
      forces: Array.isArray(w.forces) && w.forces.length ? wallForcesTable(w.forces, t) : null,
      summary: wallSummary(w, t),
      inputs: wallInputsSummary(st, t),
      issue,
      warnings,
    };
  });
}
