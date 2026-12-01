// Order 36 (SPEC_ETAPPE5 Teil C & 1.3): UI model editing for wall sliding, sketch geometry /
// earth pressure diagram / force arrows, result tab "Mauer", result document section
// "Gleiten (SIA 267, GZ Typ 2)", and single-surface weight column (item 3a).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze } from '../../core/index.js';
import { parseNumber, formatForce, formatFactor } from '../../app/lib/numbers.js';
import { validateAll } from '../../app/lib/validate.js';
import { sectionForPath } from '../../app/lib/paths.js';
import { readModel, writeModel } from '../../app/lib/model-io.js';
import { translate, MESSAGES } from '../../app/lib/i18n.js';
import { buildSketch } from '../../app/lib/sketch-model.js';
import { buildResultOverlay } from '../../app/lib/result-sketch.js';
import { surfacesTable } from '../../app/lib/result-view.js';
import { documentHead, documentWalls } from '../../app/lib/result-document.js';
import {
  WALL_FACTOR_KEYS, WALL_FACTOR_DEFAULTS, wallFactorPlaceholder, hasWall,
  wallEarthPressure, wallSoleMode, wallPassiveOn, effectiveWallFactors,
  setWallEnabled, setWallEarthPressure, setWallDelta, setWallSoleMode, setWallSoleRatio,
  setWallSoleDelta, setWallSoleCohesion, setWallPassiveEnabled, setWallPassiveField,
  setWallFactor, insertWallExtraAfter, deleteWallExtra, setWallExtraKind,
  setWallExtraNumber, setWallExtraField,
} from '../../app/lib/wall-edit.js';
import {
  wallSketchGeometry, wallEarthPressureDiagram, wallForceArrows,
  vectorArrowGeometry, buildWallOverlays,
} from '../../app/lib/wall-sketch.js';
import {
  resultHasWalls, formatWallFactorCell, wallsView,
} from '../../app/lib/wall-result.js';
import { loadBenchmark } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readApp = (...p) => readFileSync(path.join(root, ...p), 'utf8').replaceAll('\r\n', '\n');
const t = (lang) => (key, params) => translate(lang, key, params);

const w1 = () => structuredClone(loadBenchmark('W1_wall_fixed'));
const w3 = () => structuredClone(loadBenchmark('W3_wall_sliding'));
const b1 = () => structuredClone(loadBenchmark('B1_homogeneous'));
const b1Fast = () => {
  const m = b1();
  m.search = { grid: { xMin: 20, xMax: 80, zMin: 40, zMax: 120, nx: 5, nz: 5 }, radii: 8 };
  return m;
};
const b1FastResult = analyze(b1Fast());

// ------------------------------------------------------------ 1. Input editing (SPEC 26)

test('wall-edit: enabling wall writes empty {} (defaults omitted), disabling stashes and deletes wall', () => {
  const m = w1();
  const stash = {};
  assert.equal(hasWall(m.structures[0]), false);
  assert.equal(Object.hasOwn(m.structures[0], 'wall'), false);

  setWallEnabled(m, 0, true, stash);
  assert.equal(hasWall(m.structures[0]), true);
  assert.deepEqual(m.structures[0].wall, {}, 'no default or empty fields written');
  assert.equal(validateAll(m).valid, true);

  setWallEarthPressure(m, 0, 'increasedActive', stash);
  setWallDelta(m, 0, parseNumber('15'));
  assert.deepEqual(m.structures[0].wall, { earthPressure: 'increasedActive', deltaWall: 15 });

  // Switch off -> wall removed, stashed
  setWallEnabled(m, 0, false, stash);
  assert.equal(Object.hasOwn(m.structures[0], 'wall'), false);
  assert.equal(hasWall(m.structures[0]), false);

  // Switch back on -> restored from session stash
  setWallEnabled(m, 0, true, stash);
  assert.deepEqual(m.structures[0].wall, { earthPressure: 'increasedActive', deltaWall: 15 });

  // Returning to default earthPressure / empty deltaWall removes the fields again
  setWallEarthPressure(m, 0, 'active', stash);
  setWallDelta(m, 0, parseNumber(''));
  assert.deepEqual(m.structures[0].wall, {});
});

test('wall-edit: earthPressure atRest stashes/clears deltaWall and restores when leaving atRest', () => {
  const m = w3();
  const stash = {};
  setWallDelta(m, 0, parseNumber('18'));
  assert.equal(m.structures[0].wall.deltaWall, 18);

  setWallEarthPressure(m, 0, 'atRest', stash);
  assert.equal(wallEarthPressure(m.structures[0].wall), 'atRest');
  assert.equal(Object.hasOwn(m.structures[0].wall, 'deltaWall'), false);
  assert.equal(validateAll(m).valid, true);

  setWallEarthPressure(m, 0, 'active', stash);
  assert.equal(Object.hasOwn(m.structures[0].wall, 'earthPressure'), false);
  assert.equal(m.structures[0].wall.deltaWall, 18);
});

test('wall-edit: soleFriction rough/smooth/delta, soleCohesion, passive with mandatory Kph', () => {
  const m = w3();
  const stash = {};
  assert.equal(wallSoleMode(m.structures[0].wall), 'rough');
  assert.equal(wallPassiveOn(m.structures[0].wall), false);

  // Smooth sole: ratio empty -> E_WALL_INVALID until in [1/2, 2/3]
  setWallSoleMode(m, 0, 'smooth', stash);
  assert.deepEqual(m.structures[0].wall.soleFriction, { roughness: 'smooth', ratio: null });
  let v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_WALL_INVALID' && e.path === 'structures[0].wall.soleFriction.ratio'));

  setWallSoleRatio(m, 0, parseNumber('0.6'));
  assert.equal(validateAll(m).valid, true);

  // Direct delta
  setWallSoleMode(m, 0, 'delta', stash);
  setWallSoleDelta(m, 0, parseNumber('24'));
  assert.deepEqual(m.structures[0].wall.soleFriction, { delta: 24 });
  assert.equal(validateAll(m).valid, true);

  // Switching back to smooth restores 0.6; rough omits soleFriction
  setWallSoleMode(m, 0, 'smooth', stash);
  assert.equal(m.structures[0].wall.soleFriction.ratio, 0.6);
  setWallSoleMode(m, 0, 'rough', stash);
  assert.equal(Object.hasOwn(m.structures[0].wall, 'soleFriction'), false);

  // Sole cohesion
  setWallSoleCohesion(m, 0, true);
  assert.equal(m.structures[0].wall.soleCohesion, true);
  setWallSoleCohesion(m, 0, false);
  assert.equal(Object.hasOwn(m.structures[0].wall, 'soleCohesion'), false);

  // Passive resistance: on requires Kph; empty eta/deltaA stay omitted
  setWallPassiveEnabled(m, 0, true, stash);
  assert.deepEqual(m.structures[0].wall.passive, { on: true });
  v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_WALL_INVALID' && e.path === 'structures[0].wall.passive.Kph'));

  setWallPassiveField(m, 0, 'Kph', parseNumber('3.2'));
  setWallPassiveField(m, 0, 'eta', parseNumber('0.8'));
  setWallPassiveField(m, 0, 'deltaA', parseNumber('0.3'));
  assert.equal(validateAll(m).valid, true);
  assert.deepEqual(m.structures[0].wall.passive, { on: true, Kph: 3.2, eta: 0.8, deltaA: 0.3 });

  // Clearing optional eta/deltaA omits them
  setWallPassiveField(m, 0, 'eta', parseNumber(''));
  setWallPassiveField(m, 0, 'deltaA', parseNumber(''));
  assert.deepEqual(m.structures[0].wall.passive, { on: true, Kph: 3.2 });

  // Switching off deletes passive and stashes values
  setWallPassiveEnabled(m, 0, false, stash);
  assert.equal(Object.hasOwn(m.structures[0].wall, 'passive'), false);
  setWallPassiveEnabled(m, 0, true, stash);
  assert.deepEqual(m.structures[0].wall.passive, { on: true, Kph: 3.2 });
});

test('wall-edit: GZ Typ 2 factors match core defaults and empty fields remove keys and wall.factors', () => {
  const mDefaults = w3();
  const mExplicit = w3();
  for (const key of WALL_FACTOR_KEYS) {
    assert.match(wallFactorPlaceholder(key), /^\d+\.\d{2}$/);
    setWallFactor(mExplicit, 0, key, parseNumber(String(WALL_FACTOR_DEFAULTS[key])));
  }
  assert.deepEqual(effectiveWallFactors(mDefaults.structures[0].wall), WALL_FACTOR_DEFAULTS);
  assert.deepEqual(analyze(mExplicit).walls, analyze(mDefaults).walls, 'UI defaults match core defaults exactly');

  // Clearing all factors removes wall.factors completely
  for (const key of WALL_FACTOR_KEYS) setWallFactor(mExplicit, 0, key, parseNumber(''));
  assert.equal(Object.hasOwn(mExplicit.structures[0].wall, 'factors'), false);
});

test('wall-edit: extraLoads force and pressure, validation E_WALL_EXTRA, delete removes empty list', () => {
  const m = w3();
  const i0 = insertWallExtraAfter(m, 0, -1);
  assert.equal(i0, 0);
  assert.equal(m.structures[0].wall.extraLoads.length, 1);
  assert.equal(m.structures[0].wall.extraLoads[0].kind, 'force');

  // Empty numeric values -> E_WALL_EXTRA mapped to structures section
  let v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_WALL_EXTRA' && e.path === 'structures[0].wall.extraLoads[0]'));
  for (const e of v.errors) assert.equal(sectionForPath(e.path), 'structures');

  // Fill force row
  setWallExtraNumber(m, 0, 0, 'Fx', parseNumber('-20'));
  setWallExtraNumber(m, 0, 0, 'Fz', parseNumber('-10'));
  setWallExtraNumber(m, 0, 0, 'x', parseNumber('26'));
  setWallExtraNumber(m, 0, 0, 'z', parseNumber('4'));
  setWallExtraField(m, 0, 0, 'type', 'Q');
  setWallExtraField(m, 0, 0, 'effect', 'unfavourable');
  setWallExtraField(m, 0, 0, 'name', 'Anprall');
  assert.equal(validateAll(m).valid, true);

  // Add second row, switch to pressure (compaction earth pressure on substitute wall [zF=-2, zTop~9.19])
  const i1 = insertWallExtraAfter(m, 0, 0);
  assert.equal(i1, 1);
  setWallExtraKind(m, 0, 1, 'pressure');
  setWallExtraNumber(m, 0, 1, 'z1', parseNumber('8'));
  setWallExtraNumber(m, 0, 1, 'z2', parseNumber('4'));
  setWallExtraNumber(m, 0, 1, 'e1', parseNumber('12'));
  setWallExtraNumber(m, 0, 1, 'e2', parseNumber('12'));
  setWallExtraField(m, 0, 1, 'name', 'Verdichtung');
  assert.equal(validateAll(m).valid, true);

  // Save/load roundtrip preserves wall and extraLoads
  const text = writeModel(m);
  const loaded = readModel(text);
  assert.equal(loaded.ok, true);
  assert.deepEqual(loaded.model.structures[0].wall, m.structures[0].wall);

  // Delete both rows -> extraLoads removed
  deleteWallExtra(m, 0, 1);
  deleteWallExtra(m, 0, 0);
  assert.equal(Object.hasOwn(m.structures[0].wall, 'extraLoads'), false);
});

// ------------------------------------------------------------ 2. Sketch (geometry, earth pressure, arrows)

test('wall-sketch: base joint and substitute wall derived before run; absent without wall', () => {
  const m = w3();
  const geom = wallSketchGeometry(m);
  assert.equal(geom.length, 1);
  assert.equal(geom[0].id, 'B1');
  assert.deepEqual(geom[0].base, [[23, -1], [29, -2]]);
  assert.equal(geom[0].substituteWall[0][0], 29);
  assert.equal(geom[0].substituteWall[0][1], -2);
  assert.ok(geom[0].substituteWall[1][1] > 9 && geom[0].substituteWall[1][1] < 9.3, 'zTop on ground at x=29');
  assert.equal(buildSketch(m).wallGeom.length, 1);

  // Without wall field -> no wall geometry
  assert.deepEqual(wallSketchGeometry(w1()), []);
  assert.deepEqual(buildSketch(w1()).wallGeom, []);
});

test('wall-sketch: post-run earth pressure diagram and force arrows on W3, and Forces switch in sketch.js', () => {
  const m = w3();
  const res = analyze(m);
  const overlays = buildWallOverlays(res, m);
  assert.equal(overlays.length, 1);
  const ov = overlays[0];

  // Earth pressure polygon sits on backfill side (x >= 29) and spans substitute wall height
  assert.ok(ov.diagram && ov.diagram.polygon.length >= 4);
  assert.ok(ov.diagram.maxPressure > 60, 'non-zero peak earth pressure on W3');
  assert.ok(ov.diagram.polygon.every(([x]) => x >= 29 - 1e-9), 'diagram extends into backfill (+x for left-falling slope)');
  assert.ok(ov.diagram.polygon.some(([x]) => x > 31), 'diagram has visible horizontal width');

  // Force arrows: G_M, G_E, E_h, E_v
  assert.deepEqual(ov.arrows.map((a) => a.name), ['G_M', 'G_E', 'E_h', 'E_v']);
  const eh = ov.arrows.find((a) => a.name === 'E_h');
  assert.equal(eh.ux, -1, 'E_h points downhill (-x)');
  assert.equal(eh.uz, 0);
  assert.match(eh.label, /^E_h,d = \d+\.\d kN\/m$/);

  const arrow = vectorArrowGeometry(100, 100, -1, 0, 40);
  assert.deepEqual(arrow.tail, [140, 100]);
  assert.deepEqual(arrow.head[0], [100, 100]);

  // Overlay integrated into buildResultOverlay
  const fullOverlay = buildResultOverlay(res, { method: null, contour: false, grid: null, model: m });
  assert.equal(fullOverlay.walls.length, 1);
  assert.equal(buildResultOverlay(b1FastResult, { method: 'bishop', contour: false, grid: null, model: b1Fast() }).walls.length, 0);

  // Mirrored slope (falls right): backfill is on the left (-x)
  const mirrored = w3();
  const flip = (x) => 70 - x;
  mirrored.ground = mirrored.ground.map(([x, z]) => [flip(x), z]).reverse();
  mirrored.layers[1].top = mirrored.layers[1].top.map(([x, z]) => [flip(x), z]).reverse();
  mirrored.structures[0].polygon = mirrored.structures[0].polygon.map(([x, z]) => [flip(x), z]);
  const resMir = analyze(mirrored);
  const diagMir = wallEarthPressureDiagram(resMir.walls[0], mirrored);
  assert.ok(diagMir && diagMir.backfillSign === -1);
  assert.ok(diagMir.polygon.every(([x]) => x <= 41 + 1e-9), 'mirrored diagram extends to the left (-x)');

  // sketch.js draws wall geometry and earth pressure inside paint() (so export & document include them),
  // and gates force arrows on `showForces` (default false)
  const sketchSrc = readApp('app', 'ui', 'sketch.js');
  const paintSrc = sketchSrc.slice(sketchSrc.indexOf('function paint('), sketchSrc.indexOf('function setSize('));
  assert.match(paintSrc, /drawWallGeometry\(svg, view\)/);
  assert.match(paintSrc, /drawWallResult\(svg, view, labels\)/);
  assert.match(sketchSrc, /let showForces = false;/);
  const wallResSrc = sketchSrc.slice(sketchSrc.indexOf('function drawWallResult('), sketchSrc.indexOf('function render('));
  assert.match(wallResSrc, /if \(showForces && Array\.isArray\(w\.arrows\)\)/);
});

// ------------------------------------------------------------ 3. Result tab "Mauer" & document section

test('wall-result: tab "Mauer" only with wall; W3 shows force list, base joint, verdict, and R_E 1/gamma_M', () => {
  const m = w3();
  const res = analyze(m);
  assert.equal(resultHasWalls(res), true);
  assert.equal(resultHasWalls(analyze(w1())), false);
  assert.equal(resultHasWalls(b1FastResult), false);

  const [view] = wallsView({ result: res, model: m, t: t('de') });
  assert.equal(view.id, 'B1');
  assert.equal(view.name, 'Winkelmauer');
  assert.equal(view.valid, true);
  assert.equal(view.ok, true);
  assert.equal(view.issue, null);
  assert.deepEqual(view.forces.rows.map((r) => r[0]), ['G_M', 'G_E', 'E_h', 'E_v']);
  assert.equal(view.forces.rows[0][2], '-345.0');
  assert.equal(view.forces.rows[2][1], '-438.6');
  assert.equal(view.forces.rows[2][3], '1.350');
  assert.equal(view.forces.rows[2][4], '-592.1');
  assert.ok(view.forces.copy.includes('\t'), 'TSV copy uses tabs');

  const getSum = (label) => view.summary.entries.find((e) => e.label === label)?.value;
  assert.equal(getSum('B [m]'), '6.08');
  assert.equal(getSum('α [°]'), '9.46');
  assert.equal(getSum('E_N,d [kN/m]'), '1396.6');
  assert.equal(getSum('E_T,d [kN/m]'), '367.5');
  assert.equal(getSum('R_T,d [kN/m]'), '671.9');
  assert.equal(getSum('R_E,d [kN/m]'), '0.0');
  assert.equal(getSum('δ_k [°]'), '30.00');
  assert.equal(getSum('δ_d [°]'), '25.69');
  assert.equal(getSum('Ausnutzung η'), formatFactor(res.walls[0].utilisation));
  assert.equal(view.summary.verdict.text, 'Erfüllt');

  // With passive resistance -> R_E displays "1/γ_M (...)" and W_WALL_PASSIVE warning
  const mp = w3();
  mp.structures[0].wall = { passive: { on: true, Kph: 3.0, deltaA: 0 } };
  const resp = analyze(mp);
  const [vp] = wallsView({ result: resp, model: mp, t: t('de') });
  const reRow = vp.forces.rows.find((r) => r[0] === 'R_E');
  assert.ok(reRow, 'R_E present in force list');
  assert.match(reRow[3], /^1\/γ_M \(0\.714\)$/);
  assert.equal(formatWallFactorCell({ name: 'R_E', factor: 1 / 1.4 }), '1/γ_M (0.714)');
  assert.ok(vp.warnings.some((w) => w.code === 'W_WALL_PASSIVE' && w.text === MESSAGES.de.W_WALL_PASSIVE));

  // Invalid wall result (I_WALL_ECCENTRIC / I_WALL_NO_CONTACT) shows code + text and '–' for missing values
  const badWall = { walls: [{ id: 'B1', valid: false, code: 'I_WALL_NO_CONTACT', earthPressure: 'active', beta: 0, base: { P: [0, 0], F: [4, 0], B: 4, alpha: 0 }, forces: [], EN: -10, ET: 50, RE: 0, e: null, Aeff: 0, deltaK: null, deltaD: null, RT: null, utilisation: null, ok: false, warnings: ['W_WALL_SEISMIC'] }] };
  const [vBad] = wallsView({ result: badWall, model: m, t: t('en') });
  assert.deepEqual(vBad.issue, { code: 'I_WALL_NO_CONTACT', text: MESSAGES.en.I_WALL_NO_CONTACT });
  assert.equal(vBad.summary.verdict, null);
  assert.equal(vBad.summary.entries.find((e) => e.label === 'e [m]').value, '–');
  assert.equal(vBad.warnings[0].code, 'W_WALL_SEISMIC');

  // main.js hides tab-wall when no walls exist, and style.css honours [hidden] on .tab
  const mainSrc = readApp('app', 'main.js');
  assert.match(mainSrc, /const has = resultHasWalls\(state\.result\);/);
  assert.match(mainSrc, /\$\('tab-wall'\)\.hidden = !has;/);
  assert.match(readApp('app', 'style.css'), /\.tab\[hidden\]\s*\{\s*display:\s*none;\s*\}/);
});

test('result document: section "Gleiten (SIA 267, GZ Typ 2)" only with wall, contains inputs, factors, forces and check', () => {
  const m = w3();
  setWallExtraKind(m, 0, insertWallExtraAfter(m, 0, -1), 'pressure');
  setWallExtraNumber(m, 0, 0, 'z1', parseNumber('8'));
  setWallExtraNumber(m, 0, 0, 'z2', parseNumber('4'));
  setWallExtraNumber(m, 0, 0, 'e1', parseNumber('10'));
  setWallExtraNumber(m, 0, 0, 'e2', parseNumber('10'));
  setWallExtraField(m, 0, 0, 'name', 'Verdichtung');
  const res = analyze(m);

  // Without wall -> null
  assert.equal(documentWalls({ model: b1Fast(), result: b1FastResult, t: t('de') }), null);
  assert.equal(documentWalls({ model: w1(), result: analyze(w1()), t: t('de') }), null);

  // With wall -> DE and EN sections
  const docDe = documentWalls({ model: m, result: res, t: t('de') });
  const docEn = documentWalls({ model: m, result: res, t: t('en') });
  assert.equal(docDe.title, 'Gleiten (SIA 267, GZ Typ 2)');
  assert.equal(docEn.title, 'Sliding (SIA 267, ULS Type 2)');
  assert.equal(docDe.walls.length, 1);
  const wDoc = docDe.walls[0];
  assert.equal(wDoc.inputs.entries.length, 5);
  assert.equal(wDoc.inputs.factors.head.length, 11);
  assert.equal(wDoc.inputs.factors.values.length, 11);
  assert.ok(wDoc.inputs.extraLoads && wDoc.inputs.extraLoads.rows.length === 1);
  assert.ok(wDoc.forces && wDoc.forces.rows.some((r) => r[0] === 'Verdichtung'));
  assert.equal(wDoc.summary.verdict.text, 'Erfüllt');

  // print-doc.js renders wallsSection only when walls is provided
  const printDocSrc = readApp('app', 'ui', 'print-doc.js');
  assert.match(printDocSrc, /if \(walls\) parts\.push\(wallsSection\(walls\)\);/);
});

// ------------------------------------------------------------ 3a. Single-surface weight column (SPEC 1.3, 13)

test('item 3a: weight column in single-surface table only with structures or search.minWeight, never in document head', () => {
  const mW1 = w1();
  const rW1 = analyze(mW1);
  const tblW1 = surfacesTable(rW1, mW1);
  assert.equal(tblW1.hasWeight, true);
  assert.equal(tblW1.rows.length, 1);
  assert.equal(tblW1.rows[0].weight, rW1.surfaces[0].weight);
  assert.match(formatForce(tblW1.rows[0].weight), /^\d+\.\d$/);

  // With search.minWeight and no structures -> weight column shown
  const mLim = b1Fast();
  mLim.search = { ...mLim.search, minWeight: 100 };
  const rLim = analyze(mLim);
  const tblLim = surfacesTable(rLim, mLim);
  assert.equal(tblLim.hasWeight, true);
  assert.equal(tblLim.rows[0].weight, rLim.surfaces[0].weight);

  // Without structures and without minWeight -> completely unchanged (no hasWeight, no weight key)
  const mPlain = b1Fast();
  const rPlain = b1FastResult;
  const tblPlain = surfacesTable(rPlain, mPlain);
  assert.equal(Object.hasOwn(tblPlain, 'hasWeight'), false);
  assert.equal(Object.hasOwn(tblPlain.rows[0], 'weight'), false);
  assert.deepEqual(tblPlain, surfacesTable(rPlain));

  // Document head for single surface W1C must NOT include weight
  const head = documentHead({ model: mW1, result: rW1, method: null, target: { kind: 'single', id: 'W1C' }, now: new Date(2026, 10, 30, 12, 0), t: t('de') });
  assert.ok(!head.entries.some((e) => /Gewicht|Weight/i.test(e.label)), 'weight is not in the document head');

  // Overview page passes model to surfacesTable and renders ui.col.weight
  const ovSrc = readApp('app', 'ui', 'result-overview.js');
  assert.match(ovSrc, /const singles = surfacesTable\(result, model\);/);
  assert.match(ovSrc, /ui\.col\.weight/);
  assert.equal(t('de')('ui.col.weight'), 'Gewicht [kN/m]');
  assert.equal(t('en')('ui.col.weight'), 'Weight [kN/m]');
});
