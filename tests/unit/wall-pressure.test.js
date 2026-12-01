// Unit tests for wall characteristic pressure profiles, stacked sketch diagrams,
// design force arrow labels, and pressure result tables (SPEC_ETAPPE5 26a, order 37).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

import { analyze, analyzeWall } from '../../core/index.js';
import {
  wallPressureDiagram,
  wallForceArrows,
  filterPressureLabels,
  designForceName,
  buildWallOverlays,
  PRESSURE_LABEL_LINE_HEIGHT_PX,
} from '../../app/lib/wall-sketch.js';
import { wallPressureTable, wallsView } from '../../app/lib/wall-result.js';
import { documentWalls } from '../../app/lib/result-document.js';
import { translate } from '../../app/lib/i18n.js';
import { loadBenchmark } from './helpers.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const readRepo = (...parts) => readFileSync(resolve(ROOT, ...parts), 'utf8');
const clone = (x) => JSON.parse(JSON.stringify(x));

const tDe = (k, p) => translate('de', k, p);
const tEn = (k, p) => translate('en', k, p);

/** Exact trapezoidal integral of a descending-z point list (skips vertical jumps). */
function integratePoints(points) {
  let sum = 0;
  for (let i = 0; i < points.length - 1; i++) {
    const dz = points[i].z - points[i + 1].z;
    if (dz > 1e-12) {
      sum += 0.5 * (points[i].e + points[i + 1].e) * dz;
    }
  }
  return sum;
}

/** Coulomb K_ah = K_a * cos(delta) for vertical wall (alpha_w = 0) to cross-check W3 by hand. */
function coulombKah(phiDeg, deltaDeg, betaDeg) {
  const phi = (phiDeg * Math.PI) / 180;
  const delta = (deltaDeg * Math.PI) / 180;
  const beta = (betaDeg * Math.PI) / 180;
  const root = Math.sqrt((Math.sin(phi + delta) * Math.sin(phi - beta)) / (Math.cos(delta) * Math.cos(beta)));
  return (Math.cos(phi) ** 2) / ((1 + root) ** 2);
}

/** Combined model based on W3 with surcharge (G + Q), compaction extra pressure (25 -> 0 over 2.5 m), water, and 2 layers on substitute wall. */
function buildCombinedModel() {
  const m = clone(loadBenchmark('W3_wall_sliding'));
  // Place M2 boundary at z = 3.0 m so the substitute wall (z = 9.197 to -2.0) crosses two layers (jump at z = 3.0)
  m.layers[1].top = [[0, 3.0], [70, 3.0]];
  // Add water line at z = 2.0 m behind wall (below ground on toe)
  m.water = [[0, -0.5], [24, -0.5], [29, 2.0], [70, 2.0]];
  // Surface strip loads behind substitute wall (wedge zone)
  m.loads = [
    { x1: 29, x2: 45, q: 10, type: 'G', name: 'Strasse G' },
    { x1: 29, x2: 45, q: 5, type: 'Q', name: 'Verkehr Q' },
  ];
  const zTop = 8 + (8 * (29 - 24.6)) / (54 - 24.6);
  const z1 = Math.floor(zTop * 1000) / 1000;
  m.structures[0].wall = {
    earthPressure: 'increasedActive',
    extraLoads: [
      {
        kind: 'pressure',
        z1,
        z2: Number((z1 - 2.5).toFixed(3)),
        e1: 25,
        e2: 0,
        type: 'G',
        effect: 'unfavourable',
        name: 'Verdichtung',
      },
    ],
  };
  return m;
}

// ------------------------------------------------------------ 1. Core pressure profiles (SPEC 26a.1, 26a.4 #1 & #2)

test('SPEC 26a.4 #1: W3 pressure.soil matches hand calculation and integral equals E_h to 1e-6; W3 eta unchanged', () => {
  const m = loadBenchmark('W3_wall_sliding');
  const res = analyze(m);
  const w = res.walls[0];
  assert.deepEqual(analyzeWall(m, 'B1'), w);

  // Existing W3 benchmark value must remain completely unchanged
  assert.ok(Math.abs(w.utilisation - 0.546944) < 1e-6, `W3 eta = ${w.utilisation}`);

  // Hand check for W3 substitute wall at x = 29, z = zTop .. -2.0 in M1 (gamma = 20, phi = 30, delta = 20, c = 0)
  const zTop = 8 + (8 * (29 - 24.6)) / (54 - 24.6);
  const zF = -2.0;
  const HE = zTop - zF;
  const betaDeg = (Math.atan(8 / 29.4) * 180) / Math.PI;
  const Kah = coulombKah(30, 20, betaDeg);
  const eBotHand = Kah * 20 * HE;

  assert.ok(w.pressure && typeof w.pressure === 'object');
  assert.equal(w.pressure.soil.length, 2);
  assert.ok(Math.abs(w.pressure.soil[0].z - zTop) < 1e-9);
  assert.ok(Math.abs(w.pressure.soil[0].e - 0) < 1e-9);
  assert.ok(Math.abs(w.pressure.soil[1].z - zF) < 1e-9);
  assert.ok(Math.abs(w.pressure.soil[1].e - eBotHand) < 1e-6, `eBot=${w.pressure.soil[1].e}, hand=${eBotHand}`);

  // Empty components are empty arrays
  assert.deepEqual(w.pressure.surcharge, []);
  assert.deepEqual(w.pressure.water, []);
  assert.deepEqual(w.pressure.extra, []);

  // Integral of pressure.soil == |E_h| in forces to 1e-6
  const ehForce = w.forces.find((f) => f.name === 'E_h');
  assert.ok(ehForce);
  const intSoil = integratePoints(w.pressure.soil);
  assert.ok(Math.abs(intSoil - Math.abs(ehForce.Fx)) < 1e-6, `intSoil=${intSoil}, |Eh|=${Math.abs(ehForce.Fx)}`);
});

test('SPEC 26a.4 #2: combined model (surcharge, 25->0 kPa extra over 2.5 m, water, 2 layers): every integral matches forces to 1e-6', () => {
  const m = buildCombinedModel();
  const res = analyze(m);
  const w = res.walls[0];
  assert.equal(w.valid, true);

  const pr = w.pressure;
  assert.ok(pr.soil.length >= 4, 'soil has points at top, layer boundary jump (2 pts), water line, and bottom');
  assert.ok(pr.surcharge.length >= 4, 'surcharge has jump at layer boundary');
  assert.equal(pr.water.length, 2, 'water triangle from z=2.0 to z=-2.0');
  assert.equal(pr.extra.length, 1);
  assert.equal(pr.extra[0].name, 'Verdichtung');
  assert.equal(pr.extra[0].type, 'G');
  assert.equal(pr.extra[0].points.length, 2);
  assert.equal(pr.extra[0].points[0].e, 25);
  assert.equal(pr.extra[0].points[1].e, 0);

  // Descending z order check across all components
  for (const pts of [pr.soil, pr.surcharge, pr.water, pr.extra[0].points]) {
    for (let i = 0; i < pts.length - 1; i++) {
      assert.ok(pts[i].z >= pts[i + 1].z - 1e-12, 'z must be non-increasing');
    }
  }

  // Layer boundary jump at z = 3.0 emits two consecutive points with equal z in soil and surcharge
  const soilJumpIdx = pr.soil.findIndex((p, i) => i < pr.soil.length - 1 && Math.abs(p.z - pr.soil[i + 1].z) < 1e-9);
  assert.ok(soilJumpIdx >= 0, 'soil profile represents layer boundary jump with two equal-z points');
  assert.ok(Math.abs(pr.soil[soilJumpIdx].z - 3.0) < 1e-6);

  // Verify every component's integral equals its force in `forces` within 1e-6
  const forceAbsFx = (name) => {
    const f = w.forces.find((x) => x.name === name);
    assert.ok(f, `force ${name} must exist`);
    return Math.abs(f.Fx);
  };

  assert.ok(Math.abs(integratePoints(pr.soil) - forceAbsFx('E_h')) < 1e-6);
  const ehqTotal = forceAbsFx('E_h,q (G)') + forceAbsFx('E_h,q (Q)');
  assert.ok(Math.abs(integratePoints(pr.surcharge) - ehqTotal) < 1e-6);
  assert.ok(Math.abs(integratePoints(pr.water) - forceAbsFx('W_h')) < 1e-6);
  const extraInt = integratePoints(pr.extra[0].points);
  assert.ok(Math.abs(extraInt - 31.25) < 1e-6, '25 -> 0 kPa over 2.5 m integrates to 31.25 kN/m');
  assert.ok(Math.abs(extraInt - forceAbsFx('Verdichtung')) < 1e-6);
});

// ------------------------------------------------------------ 2. Sketch stacked bands, scale, labels, non-overlap & ,d arrows (SPEC 26a.4 #3 & #4)

test('SPEC 26a.4 #3: stacked pressure bands, shared 28% H_E scale, value labels, and non-overlap filter', () => {
  const m = buildCombinedModel();
  const res = analyze(m);
  const w = res.walls[0];
  const diag = wallPressureDiagram(w);
  assert.ok(diag);

  // All 4 component bands present in stacking order (soil -> surcharge -> water -> extra)
  assert.deepEqual(diag.bands.map((b) => b.kind), ['soil', 'surcharge', 'water', 'extra']);
  assert.equal(diag.bands[3].name, 'Verdichtung');
  for (const band of diag.bands) {
    assert.ok(band.polygons.length >= 1, `${band.kind} has at least one closed polygon`);
    for (const poly of band.polygons) assert.ok(poly.length >= 3);
  }

  // Single common scale per wall: maxPressure * scale == 0.28 * H_E
  const HE = diag.substituteWall[1][1] - diag.substituteWall[0][1];
  assert.ok(Math.abs(diag.maxPressure * diag.scale - 0.28 * HE) < 1e-9);

  // Short title "e_h,k [kPa]"
  assert.equal(diag.title.text, 'e_h,k [kPa]');

  // Sum labels at top, bottom, and kinks/jumps, plus extra annotation "Verdichtung 25.0 / 0.0 kPa"
  const sumLabels = diag.labels.filter((l) => l.kind === 'sum');
  assert.ok(sumLabels.length >= 4, 'top, bottom, plus kinks/jumps');
  assert.ok(sumLabels.some((l) => l.text.includes('/')), 'layer boundary jump formatted as above / below');
  const extraLabel = diag.labels.find((l) => l.kind === 'extra');
  assert.ok(extraLabel);
  assert.equal(extraLabel.text, 'Verdichtung 25.0 / 0.0 kPa');

  // Non-overlap filtering drops any second label closer than one line height
  const rawScreen = [
    { x: 200, y: 100, text: 'A', kind: 'sum' },
    { x: 200, y: 105, text: 'B (too close)', kind: 'sum' },
    { x: 200, y: 100 + PRESSURE_LABEL_LINE_HEIGHT_PX, text: 'C (exact spacing)', kind: 'sum' },
    { x: 200, y: 100 + PRESSURE_LABEL_LINE_HEIGHT_PX + 4, text: 'D (too close to C)', kind: 'extra' },
    { x: 200, y: 160, text: 'E (far)', kind: 'sum' },
  ];
  const kept = filterPressureLabels(rawScreen);
  assert.deepEqual(kept.map((l) => l.text), ['A', 'C (exact spacing)', 'E (far)']);
  for (let i = 0; i < kept.length; i++) {
    for (let j = i + 1; j < kept.length; j++) {
      assert.ok(Math.abs(kept[i].y - kept[j].y) >= PRESSURE_LABEL_LINE_HEIGHT_PX);
    }
  }

  // Static check: sketch.js draws bands, hatch pattern, title, and filtered labels inside paint();
  // wall-sketch.js does not recalculate earth pressure; CSS variables live in :root
  const sketchSrc = readRepo('app', 'ui', 'sketch.js');
  const paintSrc = sketchSrc.slice(sketchSrc.indexOf('function paint('), sketchSrc.indexOf('function setSize('));
  assert.match(paintSrc, /sk-wall-extra-hatch/);
  assert.match(paintSrc, /drawWallResult\(svg, view, labels\)/);
  assert.match(sketchSrc, /filterPressureLabels/);
  assert.match(sketchSrc, /sk-wall-ep-\$\{band\.kind\}/);

  const css = readRepo('app', 'style.css');
  for (const v of [
    '--sketch-wall-ep-surcharge-fill',
    '--sketch-wall-ep-water-fill',
    '--sketch-wall-ep-extra-fill',
    '--sketch-wall-ep-extra-hatch',
  ]) {
    assert.match(css, new RegExp(v), `CSS variable ${v} present`);
  }
});

test('SPEC 26a.4 #4: force arrow labels carry design index ",d"', () => {
  assert.equal(designForceName('E_h'), 'E_h,d');
  assert.equal(designForceName('G_M'), 'G_M,d');
  assert.equal(designForceName('E_h,q (G)'), 'E_h,q,d (G)');
  assert.equal(designForceName('Verdichtung'), 'Verdichtung,d');
  assert.equal(designForceName('R_E'), 'R_E,d');

  const m = buildCombinedModel();
  const res = analyze(m);
  const arrows = wallForceArrows(res.walls[0]);
  assert.ok(arrows.length >= 6);
  for (const a of arrows) {
    assert.match(a.label, /,d(\s\([GQ]\))?\s=\s\d+\.\d\skN\/m$/, `arrow label has ,d: ${a.label}`);
  }
  const compArrow = arrows.find((a) => a.name === 'Verdichtung');
  assert.ok(compArrow);
  assert.match(compArrow.label, /^Verdichtung,d = \d+\.\d kN\/m$/);
});

// ------------------------------------------------------------ 3. Result table in Wall tab & result document (SPEC 26a.3)

test('SPEC 26a.3: wallPressureTable omits empty columns (W3) and shows all active columns + jump rows (combined)', () => {
  // W3: only soil is non-empty -> columns: z [m], Boden [kPa], Summe [kPa]
  const w3 = loadBenchmark('W3_wall_sliding');
  const resW3 = analyze(w3);
  const tblW3De = wallPressureTable(resW3.walls[0].pressure, tDe);
  assert.deepEqual(tblW3De.head, ['z [m]', 'Boden [kPa]', 'Summe [kPa]']);
  assert.equal(tblW3De.rows.length, 2);
  assert.equal(tblW3De.rows[0][1], '0.0');
  assert.equal(tblW3De.rows[0][2], '0.0');
  assert.equal(tblW3De.rows[1][1], tblW3De.rows[1][2]);

  const tblW3En = wallPressureTable(resW3.walls[0].pressure, tEn);
  assert.deepEqual(tblW3En.head, ['z [m]', 'Soil [kPa]', 'Total [kPa]']);

  // Combined model: soil, surcharge, water, Verdichtung, sum
  const comb = buildCombinedModel();
  const resComb = analyze(comb);
  const tblComb = wallPressureTable(resComb.walls[0].pressure, tDe);
  assert.deepEqual(tblComb.head, [
    'z [m]',
    'Boden [kPa]',
    'Auflast [kPa]',
    'Wasser [kPa]',
    'Verdichtung [kPa]',
    'Summe [kPa]',
  ]);
  // Layer boundary at z = 3.00 produces two consecutive rows at z = "3.00"
  const z3Rows = tblComb.rows.filter((r) => r[0] === '3.00');
  assert.equal(z3Rows.length, 2, 'two rows at layer boundary jump z = 3.00');
  assert.notEqual(z3Rows[0][1], z3Rows[1][1], 'soil pressure jumps at layer boundary');
  // Every row's total matches sum of component cells within rounding tolerance
  for (const row of tblComb.rows) {
    const partsSum = row.slice(1, -1).reduce((s, v) => s + Number(v), 0);
    assert.ok(Math.abs(partsSum - Number(row[row.length - 1])) <= 0.25, `row sum consistent: ${row.join(' | ')}`);
  }

  // Included in wallsView and documentWalls (document version strips copy)
  const view = wallsView({ result: resComb, model: comb, t: tDe });
  assert.equal(view.length, 1);
  assert.ok(view[0].pressure && view[0].pressure.copy.includes('\t'));

  const doc = documentWalls({ result: resComb, model: comb, t: tDe });
  assert.equal(doc.labels.pressure, 'Horizontaldruck an der Ersatzwand (charakteristisch)');
  assert.deepEqual(doc.walls[0].pressure.head, tblComb.head);
  assert.equal(Object.hasOwn(doc.walls[0].pressure, 'copy'), false);

  // UI wiring checks
  assert.match(readRepo('app', 'ui', 'result-wall.js'), /ui\.wallres\.pressureTitle/);
  assert.match(readRepo('app', 'ui', 'print-doc.js'), /w\.pressure/);
});

// ------------------------------------------------------------ 4. Without wall / without run (SPEC 26a.4 #5)

test('SPEC 26a.4 #5: without wall or without calculation, no pressure diagrams or tables appear', () => {
  const w1 = loadBenchmark('W1_wall_fixed');
  const resW1 = analyze(w1);
  assert.equal(resW1.walls, undefined);
  assert.deepEqual(buildWallOverlays(resW1), []);
  assert.deepEqual(wallsView({ result: resW1, model: w1, t: tDe }), []);
  assert.equal(documentWalls({ result: resW1, model: w1, t: tDe }), null);

  // Before calculation (result = null)
  assert.deepEqual(buildWallOverlays(null), []);
  assert.deepEqual(wallsView({ result: null, model: loadBenchmark('W3_wall_sliding'), t: tDe }), []);
  assert.equal(documentWalls({ result: null, model: loadBenchmark('W3_wall_sliding'), t: tDe }), null);
});
