// Order 31 (SPEC_ETAPPE5 Teil A): structures in the calculation core and search restrictions.
// Covers SPEC_ETAPPE5 9.1 items 1-7 and Auftrag 31 section 8.

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, analyzeSurface, validateModel } from '../../core/index.js';
import { buildSlices, buildSlicesPolyline, toInputFrame } from '../../core/slices.js';
import { loadBenchmark, near } from './helpers.js';

/** Deep copy of W1 benchmark model. */
const loadW1 = () => loadBenchmark('W1_wall_fixed');

/** Mirror a model including structures (independent of core/model.js). */
function mirrorModelWithStructures(model) {
  const m = structuredClone(model);
  const mirrorPts = (pts) => pts.map(([x, z]) => [-x, z]).reverse();
  m.ground = mirrorPts(m.ground);
  m.layers = m.layers.map((l) => (l.top ? { ...l, top: mirrorPts(l.top) } : l));
  if (m.water) m.water = mirrorPts(m.water);
  if (m.loads) m.loads = m.loads.map((ld) => ({ ...ld, x1: -ld.x2, x2: -ld.x1 }));
  if (Array.isArray(m.structures)) {
    m.structures = m.structures.map((st) => ({ ...st, polygon: mirrorPts(st.polygon) }));
  }
  const d = m.analysis.direction;
  m.analysis.direction = d === 'left' ? 'right' : d === 'right' ? 'left' : d;
  return m;
}

// ---------------------------------------------------------------------------
// 1. Prüfstein (SPEC_ETAPPE5 4.1, 9.1 item 1): structure with gamma_B = gamma_soil
// ---------------------------------------------------------------------------

test('Prüfstein (SPEC_ETAPPE5 4.1): structure with gamma_B = 20 equals soil weight per slice and F with equal slice divisions (circle W1C and polyline)', () => {
  // Single homogeneous dry layer M1 (gamma = 20) down to bottom
  const withStruct = loadW1();
  withStruct.layers = [{ material: 'M1', top: null }];
  withStruct.structures[0].gamma = 20;

  // Same model without structure, with zero strip loads at structure vertex x's [23, 24] and [24.6, 29]
  // so that mandatory slice boundaries are identical to withStruct (SPEC_ETAPPE5 4.2, 4.1 Prüfstein).
  const withoutSameBounds = structuredClone(withStruct);
  withoutSameBounds.structures = null;
  withoutSameBounds.loads = [
    { x1: 23, x2: 24, q: 0, type: 'G' },
    { x1: 24.6, x2: 29, q: 0, type: 'G' },
  ];

  // Plain model without structure and without extra boundaries (to report Delta F from 4.2 boundaries)
  const withoutPlain = structuredClone(withStruct);
  withoutPlain.structures = null;

  const circleW1C = withStruct.surfaces[0]; // { xc: 26, zc: 22, R: 25 }
  const polyUnderSole = {
    type: 'polyline',
    points: [
      [14, 0],
      [22, -2.5],
      [30, -3.0],
      [42, 4.0],
      [51, 15.2],
    ],
  };

  for (const [label, surf, methods] of [
    ['W1C circle', circleW1C, ['bishop', 'janbu', 'janbuCorrected', 'spencer']],
    ['polyline under sole', polyUnderSole, ['janbu', 'janbuCorrected', 'spencer']],
  ]) {
    const rStruct = analyzeSurface(withStruct, surf);
    const rSame = analyzeSurface(withoutSameBounds, surf);
    const rPlain = analyzeSurface(withoutPlain, surf);
    assert.equal(rStruct.valid, true, `${label} with structure must be valid`);
    assert.equal(rSame.valid, true, `${label} without structure (same bounds) must be valid`);
    assert.equal(rPlain.valid, true, `${label} without structure (plain) must be valid`);

    // Exact same slice count and boundaries
    assert.equal(rStruct.slices.length, rSame.slices.length, `${label} slice count`);
    let hasWB = false;
    for (let i = 0; i < rStruct.slices.length; i++) {
      const a = rStruct.slices[i];
      const b = rSame.slices[i];
      near(assert, a.xLeft, b.xLeft, 1e-12, `${label} slice ${i} xLeft`);
      near(assert, a.xRight, b.xRight, 1e-12, `${label} slice ${i} xRight`);
      near(assert, a.W, b.W, 1e-9 * Math.max(1, Math.abs(b.W)), `${label} slice ${i} W`);
      near(assert, a.zG, b.zG, 1e-9 * Math.max(1, Math.abs(b.zG)), `${label} slice ${i} zG`);
      assert.equal(b.WB, 0);
      if (a.WB > 0) hasWB = true;
    }
    assert.equal(hasWB, true, `${label} must have slices with WB > 0`);
    near(assert, rStruct.weight, rSame.weight, 1e-9 * rSame.weight, `${label} total weight`);

    const deltas = [];
    for (const m of methods) {
      const fStruct = rStruct.results[m].F;
      const fSame = rSame.results[m].F;
      const fPlain = rPlain.results[m].F;
      near(assert, fStruct, fSame, 1e-9 * fSame, `${label} ${m} equal bounds`);
      deltas.push(`${m}: F=${fStruct.toFixed(6)} (dF_plain=${(fStruct - fPlain).toExponential(2)})`);
    }
    console.log(`Prüfstein ${label}: ${deltas.join(', ')}`);
  }
});

// ---------------------------------------------------------------------------
// 2. Hand calculation of weight: L-polygon slice, dry and with water above sole
// ---------------------------------------------------------------------------

test('Hand calculation: slice with L-shaped structure, dry and with water line above sole (W, WB, zG)', () => {
  // Simple flat ground z = 10 on x in [0, 20], bottom -5.
  // L-shaped structure spanning x in [6, 12]:
  //   stem: [6, 8] x [2, 10] (vertical stem up to ground)
  //   heel: [8, 12] x [2, 4] (horizontal base slab)
  // Soil M1: gamma = 18, gammaSat = 21. Structure B1: gamma = 25.
  // Polyline slip surface running horizontally at z = 0 from x = 5 to x = 13:
  //   points: (4, 10) -> (5, 0) -> (13, 0) -> (14, 10)
  // Mandatory boundaries include x = 5, 6, 8, 12, 13.
  // Use slices = 5 so each section between mandatory boundaries is 1 slice!
  // Inspect the slice on [6, 8] (completely filled by stem above z=2, soil [0..2])
  // and the slice on [8, 12] (soil [0..2], heel [2..4], soil [4..10]):
  // Wait: let's also test a SINGLE slice spanning [7, 10] where the L-step at x = 8 is inside?
  // Note: SPEC 4.2 puts a mandatory boundary at x = 8 (vertex of L-polygon), so slices split at x = 8.
  // For a slice containing BOTH sloped sole and stem/heel, let's give the heel a sloped top (8, 4) -> (12, 3)
  // and sloped sole (6, 2) -> (12, 1)!
  const makeModel = (water) => ({
    ground: [[0, 10], [20, 10]],
    bottom: -5,
    layers: [{ material: 'M1', top: null }],
    materials: { M1: { name: 'Soil', gamma: 18, gammaSat: 21, model: 'drained', c: 10, phi: 30 } },
    water,
    loads: [],
    seismic: { kh: 0 },
    structures: [
      {
        id: 'L1',
        name: 'L-wall',
        gamma: 25,
        polygon: [
          [6, 2],
          [6, 10],
          [8, 10],
          [8, 4],
          [12, 4],
          [12, 2],
        ],
      },
    ],
    analysis: { mode: 'characteristic', methods: ['janbu'], direction: 'right', slices: 4, tolerance: 1e-4, maxIterations: 100 },
  });

  // Polyline entering at (2, 10) and exiting at (18, 9.999) — wait: entry must be higher than exit!
  // Let ground slope slightly: (0, 12) -> (5, 10) -> (15, 10) -> (20, 8)
  const buildHandModel = (water) => {
    const m = makeModel(water);
    m.ground = [[0, 12], [5, 10], [15, 10], [20, 8]];
    return m;
  };
  const surf = {
    type: 'polyline',
    points: [
      [3, 12],
      [6, 0],
      [12, 0],
      [17, 10],
    ],
  };

  // --- Dry case ---
  // On slice x in [8, 12] (width b = 4, base z = 0, ground z = 10):
  //   Wait: slices = 4 over B ~ 13 m -> b_section = 4 m -> n = round(4 * 4 / 13) = 1 slice on [8, 12]!
  //   Soil below heel: [8, 12] x [0, 2] -> A1 = 8, z1 = 1, W1 = 8 * 18 = 144
  //   Structure heel:  [8, 12] x [2, 4] -> AB = 8, zB = 3, WB = 8 * 25 = 200
  //   Soil above heel: [8, 12] x [4, 10] -> A2 = 24, z2 = 7, W2 = 24 * 18 = 432
  //   Total: W = 144 + 200 + 432 = 776 kN/m, WB = 200 kN/m
  //   zG = (144*1 + 200*3 + 432*7) / 776 = (144 + 600 + 3024) / 776 = 3768 / 776
  const dry = buildSlicesPolyline(buildHandModel(null), surf.points);
  assert.equal(dry.valid, true, dry.message);
  const heelDry = dry.slices.find((s) => Math.abs(s.xLeft - 8) < 1e-9 && Math.abs(s.xRight - 12) < 1e-9);
  assert.ok(heelDry, 'slice [8, 12] exists');
  near(assert, heelDry.WB, 200, 1e-9, 'dry WB');
  near(assert, heelDry.W, 776, 1e-9, 'dry W');
  near(assert, heelDry.zG, 3768 / 776, 1e-9, 'dry zG');

  // Stem slice [6, 8] (width 2, base 0, ground 10):
  //   Soil below stem: [6, 8] x [0, 2] -> A = 4, z = 1, W = 72
  //   Structure stem:  [6, 8] x [2, 10] -> A = 16, z = 6, WB = 400
  //   Total: W = 472, WB = 400, zG = (72*1 + 400*6) / 472 = 2472 / 472
  const stemDry = dry.slices.find((s) => Math.abs(s.xLeft - 6) < 1e-9 && Math.abs(s.xRight - 8) < 1e-9);
  assert.ok(stemDry, 'slice [6, 8] exists');
  near(assert, stemDry.WB, 400, 1e-9, 'dry stem WB');
  near(assert, stemDry.W, 472, 1e-9, 'dry stem W');
  near(assert, stemDry.zG, 2472 / 472, 1e-9, 'dry stem zG');

  // --- Wet case: water line at z = 6 (above the sole z = 2 and above the heel top z = 4!) ---
  // On slice [8, 12]:
  //   Soil [0, 2] below water (gammaSat = 21): A = 8, z = 1, W1 = 168
  //   Structure heel [2, 4] (gamma_B = 25, UNCHANGED by water!): A = 8, z = 3, WB = 200
  //   Soil [4, 6] below water (gammaSat = 21): A = 8, z = 5, W2 = 168
  //   Soil [6, 10] above water (gamma = 18):   A = 16, z = 8, W3 = 288
  //   Total: W = 168 + 200 + 168 + 288 = 824 kN/m, WB = 200 kN/m
  //   zG = (168*1 + 200*3 + 168*5 + 288*8) / 824 = (168 + 600 + 840 + 2304) / 824 = 3912 / 824
  const wet = buildSlicesPolyline(buildHandModel([[0, 6], [20, 6]]), surf.points);
  assert.equal(wet.valid, true, wet.message);
  const heelWet = wet.slices.find((s) => Math.abs(s.xLeft - 8) < 1e-9 && Math.abs(s.xRight - 12) < 1e-9);
  assert.ok(heelWet, 'wet slice [8, 12] exists');
  near(assert, heelWet.WB, 200, 1e-9, 'wet WB unchanged by water');
  near(assert, heelWet.W, 824, 1e-9, 'wet W');
  near(assert, heelWet.zG, 3912 / 824, 1e-9, 'wet zG');

  // Stem slice [6, 8] with water at z = 6 (water cuts right through the concrete stem!):
  //   Soil [0, 2] below water (gammaSat = 21): A = 4, z = 1, W1 = 84
  //   Structure stem [2, 10] (gamma_B = 25 both below and above water!): A = 16, z = 6, WB = 400
  //   Total: W = 484, WB = 400, zG = (84*1 + 400*6) / 484 = 2484 / 484
  const stemWet = wet.slices.find((s) => Math.abs(s.xLeft - 6) < 1e-9 && Math.abs(s.xRight - 8) < 1e-9);
  assert.ok(stemWet, 'wet stem slice [6, 8] exists');
  near(assert, stemWet.WB, 400, 1e-9, 'wet stem WB unchanged across water line');
  near(assert, stemWet.W, 484, 1e-9, 'wet stem W');
  near(assert, stemWet.zG, 2484 / 484, 1e-9, 'wet stem zG');
});

// ---------------------------------------------------------------------------
// 3. Validity I_THROUGH_STRUCTURE (circle & polyline, touching vs cutting, supports)
// ---------------------------------------------------------------------------

test('I_THROUGH_STRUCTURE: circle through wall, 0.0005 m under sole (valid), 0.002 m into sole (invalid); same for polyline', () => {
  // Use W1 wall with inclined sole (23, -1) -> (29, -2) and also a horizontal-sole block.
  const m = loadW1();

  // Circle cutting clearly through the wall (R = 20 -> lowest point z = 2, through stem and heel)
  const throughCircle = analyzeSurface(m, { xc: 26, zc: 22, R: 20 });
  assert.equal(throughCircle.valid, false);
  assert.equal(throughCircle.code, 'I_THROUGH_STRUCTURE');

  // Corner (29, -2) is the deepest corner of B1 relative to centre (26, 22): distance = hypot(3, 24) = sqrt(585).
  // R = sqrt(585) + 0.0005 passes 0.0005 m below (29, -2) and below the entire sole -> valid.
  // R = sqrt(585) - 0.003 cuts > 0.001 m into the interior behind (29, -2) -> I_THROUGH_STRUCTURE.
  const rCorner = Math.hypot(29 - 26, -2 - 22);
  const fine = structuredClone(m);
  fine.analysis.slices = 200;
  const underCorner = analyzeSurface(fine, { xc: 26, zc: 22, R: rCorner + 0.0005 });
  assert.equal(underCorner.valid, true, `0.0005 m below sole corner should be valid, got ${underCorner.code}: ${underCorner.message}`);
  const intoCorner = analyzeSurface(fine, { xc: 26, zc: 22, R: rCorner - 0.003 });
  assert.equal(intoCorner.valid, false);
  assert.equal(intoCorner.code, 'I_THROUGH_STRUCTURE');

  // Horizontal sole at z = -1 on a 0.4 m wide pier [25.8, 26.2] centred at xc = 26, zc = 22:
  // R = 23.0005 passes 0.0005 m below at x = 26 and at most 0.00037 m inside at the corners (<= t_B = 0.001 m -> valid).
  // R = 22.998 cuts 0.002 m inside the sole (> t_B = 0.001 m -> I_THROUGH_STRUCTURE).
  const pier = structuredClone(fine);
  pier.structures = [{ id: 'P1', name: 'Pier', gamma: 25, polygon: [[25.8, -1], [26.2, -1], [26.2, 6], [25.8, 6]] }];
  const underSole = analyzeSurface(pier, { xc: 26, zc: 22, R: 23.0005 });
  assert.equal(underSole.valid, true, `0.0005 m under sole should be valid, got ${underSole.code}: ${underSole.message}`);
  const intoSole = analyzeSurface(pier, { xc: 26, zc: 22, R: 22.998 });
  assert.equal(intoSole.valid, false);
  assert.equal(intoSole.code, 'I_THROUGH_STRUCTURE');

  // Polyline cases on a horizontal sole z = -1 spanning x in [23, 29]
  const horiz = loadW1();
  horiz.structures[0].polygon = [
    [23, 0], [24, 0], [24, 8], [24.6, 8], [24.6, 0], [29, 0], [29, -1], [23, -1],
  ];
  const polyThrough = analyzeSurface(horiz, {
    type: 'polyline',
    points: [[15, 0], [22, 1], [27, 2], [45, 14]],
  });
  assert.equal(polyThrough.valid, false);
  assert.equal(polyThrough.code, 'I_THROUGH_STRUCTURE');

  // Polyline 0.0005 m below sole and 0.0005 m inside sole (both <= t_B = 0.001 m -> valid)
  const polyUnder = analyzeSurface(horiz, {
    type: 'polyline',
    points: [[15, 0], [23, -1.0005], [29, -1.0005], [48, 16]],
  });
  assert.equal(polyUnder.valid, true, `polyline 0.0005 m below sole should be valid, got ${polyUnder.code}`);

  const polyTouchInside = analyzeSurface(horiz, {
    type: 'polyline',
    points: [[15, 0], [23, -0.9995], [29, -0.9995], [48, 16]],
  });
  assert.equal(polyTouchInside.valid, true, `polyline 0.0005 m inside sole (<= t_B) should be valid, got ${polyTouchInside.code}`);

  const polyInto = analyzeSurface(horiz, {
    type: 'polyline',
    points: [[15, 0], [23, -0.998], [29, -0.998], [48, 16]],
  });
  assert.equal(polyInto.valid, false);
  assert.equal(polyInto.code, 'I_THROUGH_STRUCTURE');
});

test('Entry on structure edge on ground line allowed when surface leaves outward; supports through structure allowed', () => {
  const m = loadW1();
  // Surface exiting at (24.6, 8) on the wall-backfill corner and staying in the backfill x >= 24.6
  const backfillPoly = analyzeSurface(m, {
    type: 'polyline',
    points: [[24.6, 8], [35, 6], [48, 15]],
  });
  assert.equal(backfillPoly.valid, true, `exit on wall edge going into backfill should be valid, got ${backfillPoly.code}`);

  // Support (nail) passing right through the concrete wall stem into the backfill
  const withNail = loadW1();
  withNail.analysis.methods = ['spencer'];
  withNail.supports = [
    {
      id: 'N1',
      type: 'nail',
      x: 24.0,
      z: 5.0,
      angle: 15,
      length: 25,
      spacing: 2,
      bond: { q: 80 },
      tensile: 200,
      hasHead: true,
    },
  ];
  assert.equal(validateModel(withNail).valid, true);
  const resWithNail = analyzeSurface(withNail, withNail.surfaces[0]);
  assert.equal(resWithNail.valid, true);
  assert.equal(resWithNail.results.spencer.valid, true);
  assert.equal(resWithNail.supports[0].intersects, true);
});

// ---------------------------------------------------------------------------
// 4. Mirroring (SPEC_ETAPPE5 3.4, 9.1 item 4)
// ---------------------------------------------------------------------------

test('Mirroring W1 at x -> -x gives identical F, weight, and mirrored slices (all methods)', () => {
  const a = loadW1();
  const b = mirrorModelWithStructures(a);
  const cA = a.surfaces[0];
  const cB = { xc: -cA.xc, zc: cA.zc, R: cA.R };

  const ra = analyzeSurface(a, cA);
  const rb = analyzeSurface(b, cB);
  assert.equal(ra.valid, true);
  assert.equal(rb.valid, true);
  for (const method of ['bishop', 'janbu', 'janbuCorrected', 'spencer']) {
    near(assert, rb.results[method].F, ra.results[method].F, a.analysis.tolerance, `mirrored ${method} F`);
  }
  near(assert, rb.weight, ra.weight, 1e-9 * ra.weight, 'mirrored weight');
  assert.equal(rb.slices.length, ra.slices.length);
  for (let i = 0; i < ra.slices.length; i++) {
    const sa = ra.slices[i];
    const sb = rb.slices[rb.slices.length - 1 - i];
    near(assert, sb.W, sa.W, 1e-9, `slice ${i} W`);
    near(assert, sb.WB, sa.WB, 1e-9, `slice ${i} WB`);
    near(assert, sb.xm, -sa.xm, 1e-9, `slice ${i} xm`);
  }
});

// ---------------------------------------------------------------------------
// 5. Search restrictions: minWeight, entry, exit & E_SEARCH_INVALID
// ---------------------------------------------------------------------------

test('Search restrictions: minWeight, entry, exit boundary checks, counts, single surfaces exempt, optimization A', () => {
  // Small search on B1 (slope falls to left, entry on right x ~ 80..95, exit on left x ~ 40..55)
  const base = loadBenchmark('B1_homogeneous');
  base.analysis.methods = ['bishop', 'janbu', 'spencer'];
  base.search = { grid: { xMin: 40, xMax: 60, zMin: 70, zMax: 90, nx: 3, nz: 3 }, radii: 8 };
  const plain = analyze(base);
  const critB = plain.critical.bishop;
  assert.ok(critB && critB.weight > 0);
  const entryX = critB.entry[0];
  const exitX = critB.exit[0];
  const critW = critB.weight;

  // --- Exact tight boundaries (+/- 0.001 m and +/- 0.01 kN/m) on a known grid circle ---
  // Pick a single grid centre (50, 80) and its knee radius at (50, 30) so grid phase evaluates that exact circle.
  const one = loadBenchmark('B1_homogeneous');
  one.analysis.methods = ['bishop'];
  // With grid 1x1 at (50, 80) and radii = 1, the grid evaluates R_min (~25.06) and the two knee radii (~50.0 and ~42.43).
  // Evaluate the grid circle directly via radiiFor-equivalent: at (50, 80), knee at (50, 30) has R = 50 - 0.0001 = 49.9999.
  const kneeCircle = { xc: 50, zc: 80, R: 49.9999 };
  const kneeRef = analyzeSurface(one, kneeCircle);
  assert.equal(kneeRef.valid, true);
  one.search = { grid: { xMin: 50, xMax: 50, zMin: 80, zMax: 80, nx: 1, nz: 1 }, radii: 1 };

  // entry tightly bracketing kneeRef.entry[0] (+/- 0.001 m) -> accepted; shifted past by +0.001 m -> rejected
  const mEntryTightIn = structuredClone(one);
  mEntryTightIn.search.entry = { xMin: kneeRef.entry[0] - 0.001, xMax: kneeRef.entry[0] + 0.001 };
  const rEntryTightIn = analyze(mEntryTightIn);
  assert.ok(rEntryTightIn.critical.bishop !== null, 'entry within +/- 0.001 m accepted');
  assert.ok(rEntryTightIn.critical.bishop.entry[0] >= mEntryTightIn.search.entry.xMin - 1e-9);
  assert.ok(rEntryTightIn.critical.bishop.entry[0] <= mEntryTightIn.search.entry.xMax + 1e-9);

  const mEntryTightOut = structuredClone(one);
  mEntryTightOut.search.entry = { xMin: kneeRef.entry[0] + 0.001, xMax: 130 };
  const rEntryTightOut = analyze(mEntryTightOut);
  assert.equal(rEntryTightOut.critical.bishop, null, 'entry 0.001 m outside rejected');
  assert.ok((rEntryTightOut.counts.invalid.I_ENTRY_OUTSIDE || 0) > 0);

  // exit tightly bracketing kneeRef.exit[0] (+/- 0.001 m) -> accepted; shifted below by -0.001 m -> rejected
  const mExitTightIn = structuredClone(one);
  mExitTightIn.search.exit = { xMin: kneeRef.exit[0] - 0.001, xMax: kneeRef.exit[0] + 0.001 };
  const rExitTightIn = analyze(mExitTightIn);
  assert.ok(rExitTightIn.critical.bishop !== null, 'exit within +/- 0.001 m accepted');

  const mExitTightOut = structuredClone(one);
  mExitTightOut.search.exit = { xMin: 0, xMax: kneeRef.exit[0] - 0.001 };
  const rExitTightOut = analyze(mExitTightOut);
  assert.equal(rExitTightOut.critical.bishop, null, 'exit 0.001 m outside rejected');
  assert.ok((rExitTightOut.counts.invalid.I_EXIT_OUTSIDE || 0) > 0);

  // minWeight tightly below kneeRef.weight (-0.01) -> accepted; tightly above (+0.01) -> rejected
  const mWeightTightIn = structuredClone(one);
  mWeightTightIn.search.minWeight = kneeRef.weight - 0.01;
  assert.ok(analyze(mWeightTightIn).critical.bishop !== null, 'minWeight 0.01 kN/m below weight accepted');

  const mWeightTightOut = structuredClone(one);
  mWeightTightOut.search.minWeight = kneeRef.weight + 0.01;
  const rWeightTightOut = analyze(mWeightTightOut);
  assert.equal(rWeightTightOut.critical.bishop, null, 'minWeight 0.01 kN/m above weight rejected');
  assert.ok((rWeightTightOut.counts.invalid.I_TOO_LIGHT || 0) > 0);

  // --- minWeight on multi-point grid ---
  const mLightOk = structuredClone(base);
  mLightOk.search.minWeight = critW - 1;
  const rLightOk = analyze(mLightOk);
  assert.ok(rLightOk.critical.bishop !== null);
  assert.ok(rLightOk.critical.bishop.weight >= mLightOk.search.minWeight);
  assert.ok((rLightOk.counts.invalid.I_TOO_LIGHT || 0) > 0);

  // Above every circle in the grid -> all rejected with I_TOO_LIGHT, recorded in counts.invalid
  const mTooHeavy = structuredClone(base);
  mTooHeavy.search.minWeight = 1e9;
  const rTooHeavy = analyze(mTooHeavy);
  assert.equal(rTooHeavy.critical.bishop, null);
  assert.ok((rTooHeavy.counts.invalid.I_TOO_LIGHT || 0) > 0, 'I_TOO_LIGHT counted in counts.invalid');
  // Single surface C1 in model.surfaces is NOT restricted by search.minWeight (SPEC_ETAPPE5 5)
  assert.equal(rTooHeavy.surfaces[0].valid, true, 'single surface exempt from search.minWeight');
  assert.ok(rTooHeavy.surfaces[0].weight > 0);

  // minWeight ignores surcharge loads Q (uses W only, SPEC_ETAPPE5 5)
  const b5 = loadBenchmark('B5_surcharge');
  const c1Res = analyzeSurface(b5, b5.surfaces[0]);
  const sumW = c1Res.slices.reduce((s, sl) => s + sl.W, 0);
  const sumQ = c1Res.slices.reduce((s, sl) => s + sl.Q, 0);
  assert.ok(sumQ > 0);
  near(assert, c1Res.weight, sumW, 1e-9, 'surface.weight equals sum(W) without Q');

  // --- entry (in input frame, tested on left-falling B1!) ---
  const mEntryOk = structuredClone(base);
  mEntryOk.search.entry = { xMin: entryX - 5, xMax: entryX + 5 };
  const rEntryOk = analyze(mEntryOk);
  assert.ok(rEntryOk.critical.bishop !== null);
  assert.ok(rEntryOk.critical.bishop.entry[0] >= mEntryOk.search.entry.xMin - 1e-9);
  assert.ok(rEntryOk.critical.bishop.entry[0] <= mEntryOk.search.entry.xMax + 1e-9);
  assert.ok((rEntryOk.counts.invalid.I_ENTRY_OUTSIDE || 0) > 0, 'I_ENTRY_OUTSIDE counted');

  // Range strictly outside all entries -> all rejected with I_ENTRY_OUTSIDE
  const mEntryOut = structuredClone(base);
  mEntryOut.search.entry = { xMin: 0, xMax: 10 };
  const rEntryOut = analyze(mEntryOut);
  assert.equal(rEntryOut.critical.bishop, null);
  assert.ok((rEntryOut.counts.invalid.I_ENTRY_OUTSIDE || 0) > 0);
  assert.equal(rEntryOut.surfaces[0].valid, true, 'single surface exempt from search.entry');

  // --- exit ---
  const mExitOk = structuredClone(base);
  mExitOk.search.exit = { xMin: exitX - 5, xMax: exitX + 5 };
  const rExitOk = analyze(mExitOk);
  assert.ok(rExitOk.critical.bishop !== null);
  assert.ok(rExitOk.critical.bishop.exit[0] >= mExitOk.search.exit.xMin - 1e-9);
  assert.ok(rExitOk.critical.bishop.exit[0] <= mExitOk.search.exit.xMax + 1e-9);
  assert.ok((rExitOk.counts.invalid.I_EXIT_OUTSIDE || 0) > 0, 'I_EXIT_OUTSIDE counted');

  const mExitOut = structuredClone(base);
  mExitOut.search.exit = { xMin: 110, xMax: 120 };
  const rExitOut = analyze(mExitOut);
  assert.equal(rExitOut.critical.bishop, null);
  assert.ok((rExitOut.counts.invalid.I_EXIT_OUTSIDE || 0) > 0);
  assert.equal(rExitOut.surfaces[0].valid, true, 'single surface exempt from search.exit');

  // --- Optimization A respects restrictions ---
  const mOpt = structuredClone(base);
  mOpt.analysis.methods = ['janbu'];
  mOpt.search.optimize = { points: 7 };
  mOpt.search.entry = { xMin: 80, xMax: 92 };
  mOpt.search.exit = { xMin: 40, xMax: 55 };
  mOpt.search.minWeight = 2000;
  const rOpt = analyze(mOpt);
  const cOpt = rOpt.critical.janbu;
  assert.ok(cOpt !== null);
  assert.ok(cOpt.entry[0] >= 80 - 1e-9 && cOpt.entry[0] <= 92 + 1e-9, `opt entry ${cOpt.entry[0]}`);
  assert.ok(cOpt.exit[0] >= 40 - 1e-9 && cOpt.exit[0] <= 55 + 1e-9, `opt exit ${cOpt.exit[0]}`);
  assert.ok(cOpt.weight >= 2000, `opt weight ${cOpt.weight}`);
});

test('E_SEARCH_INVALID for invalid minWeight, entry, exit; valid null/undefined/boundary values', () => {
  const base = loadBenchmark('B1_homogeneous');
  const check = (patch) => {
    const m = structuredClone(base);
    Object.assign(m.search, patch);
    return validateModel(m);
  };

  for (const bad of [
    { minWeight: -1 },
    { minWeight: '100' },
    { minWeight: NaN },
    { minWeight: Infinity },
    { entry: { xMin: 50, xMax: 40 } },
    { entry: { xMin: 50 } },
    { entry: { xMax: 50 } },
    { entry: 50 },
    { exit: { xMin: 50, xMax: 40 } },
    { exit: { xMin: 'a', xMax: 50 } },
    { exit: [] },
  ]) {
    const r = check(bad);
    assert.equal(r.valid, false, JSON.stringify(bad));
    assert.ok(r.errors.some((e) => e.code === 'E_SEARCH_INVALID'), JSON.stringify(bad));
  }

  for (const good of [
    { minWeight: null, entry: null, exit: null },
    { minWeight: 0 },
    { minWeight: 1000 },
    { entry: { xMin: 50, xMax: 50 } },
    { exit: { xMin: 0, xMax: 100 } },
  ]) {
    assert.equal(check(good).valid, true, JSON.stringify(good));
  }
});

// ---------------------------------------------------------------------------
// 6. Input validation: every error code from SPEC_ETAPPE5 3.3
// ---------------------------------------------------------------------------

test('Validation codes of SPEC_ETAPPE5 3.3: every code triggered, messages name id, non-throwing', () => {
  const check = (mutate) => {
    const m = loadW1();
    mutate(m);
    const before = JSON.stringify(m);
    let r;
    assert.doesNotThrow(() => { r = validateModel(m); });
    assert.equal(JSON.stringify(m), before, 'validateModel must not mutate input');
    return r;
  };

  // Valid baseline, empty [], null, missing, and closed polygon with duplicate end point
  assert.equal(validateModel(loadW1()).valid, true);
  assert.equal(check((m) => { m.structures = []; }).valid, true);
  assert.equal(check((m) => { m.structures = null; }).valid, true);
  assert.equal(check((m) => { delete m.structures; }).valid, true);
  assert.equal(check((m) => { m.structures[0].polygon.push([23, 0]); }).valid, true, 'duplicate closing point accepted');

  // E_STRUCTURES_INVALID
  for (const bad of ['nope', 42, {}, [null]]) {
    const r = check((m) => { m.structures = bad; });
    assert.equal(r.valid, false);
    assert.ok(r.errors.some((e) => e.code === 'E_STRUCTURES_INVALID'), JSON.stringify(bad));
  }

  // E_STRUCTURE_ID: missing, empty, whitespace, duplicate
  for (const badId of [undefined, null, '', '   ', 123]) {
    const r = check((m) => { m.structures[0].id = badId; });
    assert.ok(r.errors.some((e) => e.code === 'E_STRUCTURE_ID'), String(badId));
  }
  {
    const r = check((m) => {
      m.structures.push({
        id: 'B1',
        name: 'second',
        gamma: 24,
        polygon: [[5, -1], [10, -1], [10, -3], [5, -3]],
      });
    });
    assert.ok(r.errors.some((e) => e.code === 'E_STRUCTURE_ID' && e.message.includes('B1')));
  }

  // E_STRUCTURE_GAMMA: missing, 0, negative, non-numeric
  for (const badGamma of [undefined, null, 0, -5, '25', NaN]) {
    const r = check((m) => { m.structures[0].gamma = badGamma; });
    assert.ok(r.errors.some((e) => e.code === 'E_STRUCTURE_GAMMA' && e.message.includes('B1')), String(badGamma));
  }

  // E_STRUCTURE_POLYGON: <3 pts, self-intersecting bowtie, tiny area <= 1e-6, non-numeric
  for (const badPoly of [
    null,
    [],
    [[23, 0], [24, 0]],
    [[23, 0], [24, 0], [23, 0]], // duplicate end leaves only 2 points
    [[23, -1], [29, -3], [29, -1], [23, -3]], // self-intersecting bowtie
    [[23, -1], [23.001, -1], [23.001, -1.0005]], // area 2.5e-7 <= 1e-6
    [[23, -1], ['x', -1], [25, -2]],
  ]) {
    const r = check((m) => { m.structures[0].polygon = badPoly; });
    assert.ok(r.errors.some((e) => e.code === 'E_STRUCTURE_POLYGON' && e.message.includes('B1')), JSON.stringify(badPoly));
  }

  // E_STRUCTURE_OUTSIDE: outside x range, or z <= bottom
  {
    const rLeft = check((m) => { m.structures[0].polygon = [[-1, -1], [5, -1], [5, -3], [-1, -3]]; });
    assert.ok(rLeft.errors.some((e) => e.code === 'E_STRUCTURE_OUTSIDE' && e.message.includes('B1')));
    const rRight = check((m) => { m.structures[0].polygon = [[65, 0], [71, 0], [71, -2], [65, -2]]; });
    assert.ok(rRight.errors.some((e) => e.code === 'E_STRUCTURE_OUTSIDE' && e.message.includes('B1')));
    const rBot = check((m) => { m.structures[0].polygon = [[10, -1], [15, -1], [15, -15], [10, -15]]; });
    assert.ok(rBot.errors.some((e) => e.code === 'E_STRUCTURE_OUTSIDE' && e.message.includes('B1')));
  }

  // E_STRUCTURE_ABOVE_GROUND:
  // (a) vertex 0.002 m above ground -> error; 0.0005 m above ground -> valid
  {
    const rOk = check((m) => { m.structures[0].polygon[2] = [24, 8.0005]; m.structures[0].polygon[3] = [24.6, 8.0005]; });
    assert.equal(rOk.valid, true, 'within t_B = 0.001 m allowed');
    const rHigh = check((m) => { m.structures[0].polygon[2] = [24, 8.002]; m.structures[0].polygon[3] = [24.6, 8.002]; });
    assert.ok(rHigh.errors.some((e) => e.code === 'E_STRUCTURE_ABOVE_GROUND' && e.message.includes('B1')));
  }
  // (b) edge bridging across a ground valley (all vertices on ground, edge interior > 0.001 m above ground)
  {
    const rBridge = check((m) => {
      m.ground = [[0, 10], [10, 10], [15, 5], [20, 10], [30, 10]];
      m.analysis.direction = 'right';
      m.structures = [{ id: 'BR', name: '', gamma: 25, polygon: [[10, 10], [20, 10], [20, 0], [10, 0]] }];
    });
    assert.ok(rBridge.errors.some((e) => e.code === 'E_STRUCTURE_ABOVE_GROUND' && e.message.includes('BR')));
  }
  // (c) non-vertical edge sticking into open air on low side of vertical ground step at x = 24
  {
    const rAir = check((m) => {
      m.structures = [{ id: 'AIR', name: '', gamma: 25, polygon: [[23, 0], [24, 8], [24.6, 8], [24.6, -1], [23, -1]] }];
    });
    assert.ok(rAir.errors.some((e) => e.code === 'E_STRUCTURE_ABOVE_GROUND' && e.message.includes('AIR')));
  }

  // E_STRUCTURE_OVERLAP: overlapping pair rejected, shared edge allowed
  {
    const rShared = check((m) => {
      m.structures.push({
        id: 'B2',
        name: 'adjacent block',
        gamma: 24,
        polygon: [[20, 0], [23, 0], [23, -1], [20, -1]], // shares edge x=23, z in [-1, 0]
      });
    });
    assert.equal(rShared.valid, true, 'shared edge between two structures allowed');

    const rOverlap = check((m) => {
      m.structures.push({
        id: 'B2',
        name: 'overlapping block',
        gamma: 24,
        polygon: [[22, -0.2], [25, -0.2], [25, -1.5], [22, -1.5]],
      });
    });
    assert.ok(rOverlap.errors.some((e) => e.code === 'E_STRUCTURE_OVERLAP' && e.message.includes('B1') && e.message.includes('B2')));
  }
});

// ---------------------------------------------------------------------------
// 7. Tension crack inside a structure -> I_THROUGH_STRUCTURE (SPEC_ETAPPE5 4.3)
// ---------------------------------------------------------------------------

test('Tension crack inside a structure yields I_THROUGH_STRUCTURE (circle and polyline)', () => {
  // Place a concrete block near the crest of B1 where the crack of C1 falls (around x = 90.165, z = 47..50).
  const b1 = loadBenchmark('B1_homogeneous');
  b1.tensionCrack = { depth: 3, waterFill: 0 };
  b1.structures = [
    {
      id: 'CREST_BLOCK',
      name: 'Crest slab',
      gamma: 25,
      polygon: [[88, 50], [93, 50], [93, 47.5], [88, 47.5]],
    },
  ];
  const circleC1 = { xc: 50, zc: 80, R: 52 };
  const rCircle = analyzeSurface(b1, circleC1);
  assert.equal(rCircle.valid, false);
  assert.equal(rCircle.code, 'I_THROUGH_STRUCTURE');

  const c1p = loadBenchmark('T1a_crack_dry').surfaces[0];
  const rPoly = analyzeSurface(b1, c1p);
  assert.equal(rPoly.valid, false);
  assert.equal(rPoly.code, 'I_THROUGH_STRUCTURE');

  // Move the block to x in [105, 110] (outside the crack and slip body) -> valid
  b1.structures[0].polygon = [[105, 50], [110, 50], [110, 47.5], [105, 47.5]];
  assert.equal(analyzeSurface(b1, circleC1).valid, true);
  assert.equal(analyzeSurface(b1, c1p).valid, true);
});
