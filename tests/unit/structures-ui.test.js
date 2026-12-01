// Order 32 (SPEC_ETAPPE5 Teil B): UI logic for structures, search restrictions,
// sketch rendering, handles, drawing mode "Bauwerk", and file I/O roundtrip.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  DEFAULT_STRUCTURE_GAMMA,
  structureCount,
  nextStructureId,
  insertStructureAfter,
  deleteStructure,
  applyStructureForm,
  parsePointPaste,
} from '../../app/lib/structures-edit.js';
import { setSearchMinWeight, setSearchRange } from '../../app/lib/edit.js';
import { validateAll } from '../../app/lib/validate.js';
import { parseNumber } from '../../app/lib/numbers.js';
import { sectionForPath } from '../../app/lib/paths.js';
import { buildSketch } from '../../app/lib/sketch-model.js';
import {
  isValidStructurePolygon,
  pointInPolygon,
  polygonAreaCentroid,
  interiorLabelPoint,
  drawableStructures,
  hitStructureInterior,
  searchRangeGeometry,
} from '../../app/lib/structures-sketch.js';
import {
  buildHandles,
  pickHandle,
  canDeleteHandle,
  setHandleValues,
  deleteHandlePoint,
  structureTargets,
  hitSegment,
  insertOnSegment,
  snapToNodes,
} from '../../app/lib/handles.js';
import { newDrawing, acceptPoint, previewParts, canFinish, applyDrawing } from '../../app/lib/drawing.js';
import { createHistory, snapshotModel, modelFromSnapshot } from '../../app/lib/history.js';
import { readModel, writeModel } from '../../app/lib/model-io.js';
import { worldToScreen } from '../../app/lib/view.js';
import { loadBenchmark } from './helpers.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const readApp = (...p) => readFileSync(path.join(root, ...p), 'utf8').replaceAll('\r\n', '\n');
const b1 = () => structuredClone(loadBenchmark('B1_homogeneous'));
const w1 = () => structuredClone(loadBenchmark('W1_wall_fixed'));
const w2 = () => structuredClone(loadBenchmark('W2_wall_search'));

const SCALE = 10;
const toScreen = (x, z) => worldToScreen({ scale: SCALE, x0: 0, z0: 50 }, x, z);

// ---------- 1. structures editing & empty list ----------

test('structures-edit: defaults (free ID B1/B2, empty name, gamma 25) and removing empty list', () => {
  const m = b1();
  assert.equal(structureCount(m), 0);
  assert.equal(Object.hasOwn(m, 'structures'), false);

  const first = insertStructureAfter(m, -1);
  assert.deepEqual(first, { index: 0, id: 'B1' });
  assert.deepEqual(m.structures[0], { id: 'B1', name: '', gamma: DEFAULT_STRUCTURE_GAMMA, polygon: [] });
  assert.equal(DEFAULT_STRUCTURE_GAMMA, 25);

  const second = insertStructureAfter(m, -1);
  assert.deepEqual(second, { index: 1, id: 'B2' });
  m.structures[0].id = 'B3';
  assert.equal(nextStructureId(m), 'B1', 'reuses first free gap B1');

  assert.equal(applyStructureForm(m, 0, { id: 'W1', name: 'Wall', gamma: 24 }), true);
  assert.equal(m.structures[0].id, 'W1');
  assert.equal(m.structures[0].name, 'Wall');
  assert.equal(m.structures[0].gamma, 24);

  deleteStructure(m, 1);
  assert.equal(structureCount(m), 1);
  deleteStructure(m, 0);
  assert.equal(structureCount(m), 0);
  assert.equal(Object.hasOwn(m, 'structures'), false, 'empty list removes structures from model');
});

test('parsePointPaste: tabular clipboard text with tab, semicolon or spaces and comma decimals', () => {
  assert.deepEqual(parsePointPaste('23\t0\n24\t0\n24\t8'), [[23, 0], [24, 0], [24, 8]]);
  assert.deepEqual(parsePointPaste('24,6;8\r\n24,6;0\r\n29;-2'), [[24.6, 8], [24.6, 0], [29, -2]]);
  assert.deepEqual(parsePointPaste('10 5'), [[10, 5]]);
  assert.equal(parsePointPaste('24.6'), null, 'single-cell paste falls through to normal input');
  assert.equal(parsePointPaste('10 abc\n20 5'), null, 'unreadable number aborts paste');
});

test('validateAll maps E_STRUCTURE_* errors to the structures section', () => {
  const m = w1();
  m.structures[0].id = '';
  m.structures[0].gamma = -5;
  const res = validateAll(m);
  assert.equal(res.valid, false);
  const codes = new Set(res.errors.map((e) => e.code));
  assert.ok(codes.has('E_STRUCTURE_ID'));
  assert.ok(codes.has('E_STRUCTURE_GAMMA'));
  for (const e of res.errors) assert.equal(sectionForPath(e.path), 'structures');
});

// ---------- 2. search restrictions (minWeight, entry, exit) ----------

test('search fields: minWeight empty -> null, valid >= 0, negative -> E_SEARCH_INVALID', () => {
  const m = b1();
  setSearchMinWeight(m, parseNumber('150'));
  assert.equal(m.search.minWeight, 150);
  assert.equal(validateAll(m).valid, true);

  setSearchMinWeight(m, parseNumber('0'));
  assert.equal(m.search.minWeight, 0);
  assert.equal(validateAll(m).valid, true);

  setSearchMinWeight(m, parseNumber('-10'));
  const neg = validateAll(m);
  assert.equal(neg.valid, false);
  assert.ok(neg.errors.some((e) => e.code === 'E_SEARCH_INVALID' && e.path === 'search.minWeight'));

  setSearchMinWeight(m, parseNumber(''));
  assert.equal(m.search.minWeight, null);
  assert.equal(validateAll(m).valid, true);
});

test('search entry/exit: both empty -> null, half empty -> E_SEARCH_INVALID, full valid / inverted', () => {
  const m = b1();

  // half empty: xMin set, xMax empty -> E_SEARCH_INVALID on search.entry
  setSearchRange(m, 'entry', 'xMin', parseNumber('75'));
  assert.deepEqual(m.search.entry, { xMin: 75, xMax: null });
  let v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_SEARCH_INVALID' && e.path === 'search.entry'));

  // complete range -> valid
  setSearchRange(m, 'entry', 'xMax', parseNumber('110'));
  assert.deepEqual(m.search.entry, { xMin: 75, xMax: 110 });
  assert.equal(validateAll(m).valid, true);

  // inverted range -> E_SEARCH_INVALID
  setSearchRange(m, 'exit', 'xMin', parseNumber('55'));
  setSearchRange(m, 'exit', 'xMax', parseNumber('30'));
  v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_SEARCH_INVALID' && e.path === 'search.exit'));

  // clear xMin -> half empty -> still E_SEARCH_INVALID
  setSearchRange(m, 'exit', 'xMin', parseNumber(''));
  assert.deepEqual(m.search.exit, { xMin: null, xMax: 30 });
  v = validateAll(m);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((e) => e.code === 'E_SEARCH_INVALID' && e.path === 'search.exit'));

  // clear xMax too -> both empty -> null -> valid
  setSearchRange(m, 'exit', 'xMax', parseNumber(''));
  assert.equal(m.search.exit, null);
  assert.equal(validateAll(m).valid, true);
});

// ---------- 3. sketch rendering, validity rules, L-wall label & search ranges ----------

test('sketch-model: structures drawn whenever 3.2.1 holds, regardless of ID, gamma, OUTSIDE, ABOVE_GROUND, OVERLAP', () => {
  const m = w1();
  // break ID, gamma, place second overlapping polygon above ground and outside width
  m.structures[0].id = '';
  m.structures[0].gamma = -1;
  m.structures.push({
    id: 'B2',
    name: 'Above & Outside',
    gamma: 0,
    polygon: [[-5, 25], [30, 25], [30, -1], [-5, -1], [-5, 25]], // trailing duplicate closing point
  });
  // add an invalid 3.2.1 bowtie polygon (must NOT be drawn)
  m.structures.push({
    id: 'BAD',
    name: 'Self-intersecting',
    gamma: 25,
    polygon: [[0, 0], [10, 10], [10, 0], [0, 10]],
  });

  const v = validateAll(m);
  assert.equal(v.valid, false);
  const sk = buildSketch(m);
  assert.equal(sk.structures.length, 2, 'only the two 3.2.1-valid polygons are drawn');
  assert.equal(sk.structures[1].points.length, 4, 'duplicate closing point dropped');
  assert.equal(isValidStructurePolygon([[0, 0], [10, 10], [10, 0], [0, 10]]), null);
  assert.ok(sk.bounds.xMin <= -5 && sk.bounds.zMax >= 25, 'bounds include drawn structures');
});

test('interiorLabelPoint lies strictly inside non-convex L-wall W1 even when centroid is outside', () => {
  const m = w1();
  const [st] = drawableStructures(m);
  const { cx, cz } = polygonAreaCentroid(st.points);
  assert.equal(pointInPolygon(st.points, cx, cz), false, 'W1 centroid lies outside the L-wall');
  const [lx, lz] = interiorLabelPoint(st.points);
  assert.equal(pointInPolygon(st.points, lx, lz), true, 'label point lies strictly inside W1');
});

test('search ranges: brackets computed at ground height and drawn only on screen (not in paint/export)', () => {
  const m = w2();
  m.search.entry = { xMin: 40, xMax: 60 };
  m.search.exit = { xMin: 10, xMax: 23 };
  const ranges = searchRangeGeometry(m.search, m.ground);
  assert.equal(ranges.length, 2);
  assert.equal(ranges[0].kind, 'entry');
  assert.equal(ranges[0].z, 16, 'highest ground point on [40, 60] is z = 16');
  assert.equal(ranges[1].kind, 'exit');
  assert.equal(ranges[1].z, 0, 'ground height on [10, 23] is z = 0');

  // half-empty range is ignored for drawing
  m.search.exit = { xMin: 10, xMax: null };
  assert.equal(searchRangeGeometry(m.search, m.ground).length, 1);

  // screen-only check: drawSearchRanges is in render(), NOT in paint() (which export uses)
  const sketchSrc = readApp('app', 'ui', 'sketch.js');
  const paintSrc = sketchSrc.slice(sketchSrc.indexOf('function paint('), sketchSrc.indexOf('function setSize'));
  const renderSrc = sketchSrc.slice(sketchSrc.indexOf('function render('), sketchSrc.indexOf('function drawPreview'));
  assert.doesNotMatch(paintSrc, /drawSearchRanges/);
  assert.match(renderSrc, /drawSearchRanges/);
});

// ---------- 4. handles, tie priority, node snapping, edge insertion & interior hit ----------

test('handles: structure corner wins tie over ground node; support wins tie over structure corner', () => {
  const m = w1();
  // W1 has both ground vertex (24, 8) and structure corner (24, 8)
  const handles = buildHandles(m);
  const [sx, sy] = toScreen(24, 8);
  const picked = pickHandle(handles, sx, sy, toScreen);
  assert.equal(picked.type, 'structure', 'structure corner wins tie over ground node');
  assert.equal(picked.x, 24);
  assert.equal(picked.z, 8);

  // Add a nail whose head is also at (24, 8): support wins over structure corner
  m.supports = [{ id: 'N1', type: 'nail', x: 24, z: 8, angle: 15, length: 6, spacing: 2, tensile: 200, bond: { q: 40 }, hasHead: true }];
  const pickedWithSupport = pickHandle(buildHandles(m), sx, sy, toScreen);
  assert.equal(pickedWithSupport.type, 'support', 'support handle wins tie over structure corner');
});

test('handles: snapToNodes snaps to ground, layer and other structure corners while excluding self', () => {
  const m = w1();
  // Layer 2 starts at (0, -2.5) and ends at (70, -2.5)
  const [gx, gy] = toScreen(24, 8);
  assert.deepEqual(snapToNodes(m, gx + 2, gy - 2, toScreen), [24, 8]);

  const [lx, ly] = toScreen(0, -2.5);
  assert.deepEqual(snapToNodes(m, lx + 1, ly, toScreen), [0, -2.5]);

  // Excluding the only vertex at (29, -2) (structure corner index 6) yields null
  const [sx, sy] = toScreen(29, -2);
  assert.deepEqual(snapToNodes(m, sx, sy, toScreen), [29, -2]);
  assert.equal(snapToNodes(m, sx, sy, toScreen, { exclude: { structure: 0, index: 6 } }), null);
});

test('handles: insert corner on vertical structure edge and closing edge, edit and delete corner', () => {
  const m = w1();
  const initialLen = m.structures[0].polygon.length; // 8

  // Vertical wall front face: vertex 1 (24, 0) -> vertex 2 (24, 8)
  const [vx, vy] = toScreen(24, 4);
  const hitVert = hitSegment(structureTargets(m), vx, vy, toScreen);
  assert.ok(hitVert && hitVert.target.type === 'structure' && hitVert.index === 1);
  const insertedVert = insertOnSegment(hitVert, 24.05, 0.5, 4.1);
  assert.deepEqual(insertedVert, [24, 4], 'vertical edge snaps z and keeps x = 24');
  assert.equal(m.structures[0].polygon.length, initialLen + 1);

  // Closing edge: last vertex (23, -1) -> first vertex (23, 0)
  const [cx, cy] = toScreen(23, -0.5);
  const hitClose = hitSegment(structureTargets(m), cx, cy, toScreen);
  assert.ok(hitClose && hitClose.index === initialLen);
  const insertedClose = insertOnSegment(hitClose, 23, null, -0.5);
  assert.deepEqual(insertedClose, [23, -0.5]);
  assert.equal(m.structures[0].polygon.length, initialLen + 2);

  // Edit and delete the inserted handle
  const h = buildHandles(m).find((hd) => hd.type === 'structure' && hd.x === 24 && hd.z === 4);
  assert.ok(h && canDeleteHandle(h));
  assert.equal(setHandleValues(m, h, { x: 24.1, z: 4.2 }), true);
  assert.deepEqual(m.structures[0].polygon[h.index], [24.1, 4.2]);
  assert.equal(deleteHandlePoint(m, h), true);
  assert.equal(m.structures[0].polygon.length, initialLen + 1);
});

test('hitStructureInterior: detects interior of L-wall W1 (stem and base) and rejects backfill pocket', () => {
  const sts = drawableStructures(w1());
  assert.equal(hitStructureInterior(sts, 24.3, 4)?.index, 0, 'inside wall stem');
  assert.equal(hitStructureInterior(sts, 26, -0.5)?.index, 0, 'inside base heel');
  assert.equal(hitStructureInterior(sts, 27, 4), null, 'in backfill behind stem is outside');
});

// ---------- 5. drawing mode "Bauwerk" ----------

test('drawing mode structure: preview with closing line, min 3 corners, apply, cancel and 1 undo step', () => {
  const m = b1();
  const before = snapshotModel(m);
  const d = newDrawing('structure');

  // 2 corners are not enough to finish
  assert.equal(acceptPoint(d, [40, 30], m).ok, true);
  d.points.push([40, 30]);
  assert.equal(acceptPoint(d, [40, 30], m).reason, 'same', 'consecutive duplicate rejected');
  assert.equal(acceptPoint(d, [45, 30], m).ok, true);
  d.points.push([45, 30]);
  assert.deepEqual(canFinish(d, m), { ok: false, reason: 'min3' });

  // Preview with 2 corners + cursor includes closing line back to vertex 0
  const preview = previewParts(d, [45, 26], m);
  assert.equal(preview.length, 3, 'placed edge + edge to cursor + closing line to vertex 0');
  assert.deepEqual(preview[2], { points: [[45, 26], [40, 30]], cls: 'line' });

  // 3rd and 4th corner (arbitrary direction, going left) -> can finish
  for (const pt of [[45, 26], [40, 26]]) {
    const r = acceptPoint(d, pt, m);
    assert.equal(r.ok, true);
    d.points.push(r.point);
  }
  assert.deepEqual(canFinish(d, m), { ok: true });

  // Apply -> creates B1 with gamma 25, returns { structure: 0 }, undo in 1 step
  const history = createHistory();
  const next = applyDrawing(d, m);
  assert.deepEqual(next, { structure: 0 });
  assert.equal(m.structures.length, 1);
  assert.deepEqual(m.structures[0], {
    id: 'B1',
    name: '',
    gamma: 25,
    polygon: [[40, 30], [45, 30], [45, 26], [40, 26]],
  });
  const after = snapshotModel(m);
  history.record(before);
  assert.equal(history.undoSteps, 1);
  const back = history.undo(after);
  assert.equal(back, before);
  assert.deepEqual(modelFromSnapshot(back), JSON.parse(before));
  assert.equal(history.redo(back), after);
});

// ---------- 6. model-io roundtrip with and without structures ----------

test('model-io: roundtrip with structures & search restrictions, and old file stays identical JSON', () => {
  // With structures + search restrictions
  const withStruct = w2();
  withStruct.search.minWeight = 250;
  withStruct.search.entry = { xMin: 35, xMax: 60 };
  withStruct.search.exit = { xMin: 10, xMax: 24 };
  const text1 = writeModel(withStruct);
  const read1 = readModel(text1);
  assert.equal(read1.ok, true);
  assert.deepEqual(read1.model.structures, withStruct.structures);
  assert.equal(read1.model.search.minWeight, 250);
  assert.deepEqual(read1.model.search.entry, { xMin: 35, xMax: 60 });
  assert.deepEqual(read1.model.search.exit, { xMin: 10, xMax: 24 });
  assert.equal(writeModel(read1.model), text1);

  // Old file without structures / minWeight / entry / exit -> exact same JSON
  const oldModel = b1();
  assert.equal(Object.hasOwn(oldModel, 'structures'), false);
  const oldJson = writeModel(oldModel);
  const opened = readModel(oldJson);
  assert.equal(opened.ok, true);
  assert.equal(Object.hasOwn(opened.model, 'structures'), false);
  assert.equal(Object.hasOwn(opened.model.search, 'minWeight'), false);
  assert.equal(Object.hasOwn(opened.model.search, 'entry'), false);
  assert.equal(Object.hasOwn(opened.model.search, 'exit'), false);
  assert.equal(writeModel(opened.model), oldJson, 'opening and saving an old file produces identical JSON');
});
