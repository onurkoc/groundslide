// Order 33 (SPEC_ETAPPE5 11.3): DXF reader without DOM (app/lib/dxf.js).
// Covers L-polygon, quarter-circle arc (R = 1 m, <= 5 deg, sagitta < 1 mm), mm POLYLINE/VERTEX,
// mirrored extrusion z < 0, two layers, open polyline with same end point, binary DXF, none,
// shift Delta x / Delta z, winding preservation, byte decoding and preview path.

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ARC_MAX_DEG,
  APP_DXF_INVALID,
  APP_DXF_NONE,
  parseDxf,
  placePolygon,
  polygonSignedArea,
  decodeDxfBytes,
  previewPath,
} from '../../app/lib/dxf.js';
import { appendDxfStructures, DEFAULT_STRUCTURE_GAMMA } from '../../app/lib/structures-edit.js';
import { createHistory, snapshotModel, modelFromSnapshot } from '../../app/lib/history.js';
import { validateModel } from '../../core/index.js';
import { loadBenchmark } from './helpers.js';

const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'fixtures', 'dxf');
const readText = (name) => readFileSync(path.join(dir, name)).toString('latin1');
const parse = (name) => parseDxf(readText(name));
const close = (a, b, tol = 1e-9) => assert.ok(Math.abs(a - b) <= tol, `${a} vs ${b} (tol ${tol})`);

test('L-polygon: 8 corners, exact area 10.2 m^2, preserves file winding', () => {
  const r = parse('l_polygon.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.equal(line.layer, 'WINKELMAUER');
  assert.equal(line.corners, 8);
  assert.equal(line.points.length, 8);
  assert.deepEqual(line.points, [[0, 0], [6, 0], [6, 1], [1.6, 1], [1.6, 8], [1, 8], [1, 1], [0, 1]]);
  close(line.area, 10.2);
  assert.ok(polygonSignedArea(line.points) > 0, 'counter-clockwise winding preserved');
});

test('quarter-circle arc (R = 1 m): chords <= 5 deg, equal steps, sagitta < 1 mm, plain [x, z] points', () => {
  assert.equal(ARC_MAX_DEG, 5);
  const r = parse('arc_quarter.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.equal(line.layer, 'BOGEN');
  // 3 raw vertices: 90 deg / 5 deg = 18 equal chords -> 17 intermediate points -> 20 corners total
  assert.equal(line.corners, 20);
  assert.equal(line.points.length, 20);
  for (const pt of line.points) assert.equal(pt.length, 2, 'no bulge in output polygon');

  // Vertices 1..19 lie on the unit quarter-circle around (0, 0) from angle 0 to 90 deg
  const arcPts = line.points.slice(1);
  assert.equal(arcPts.length, 19);
  for (let i = 0; i < arcPts.length; i++) {
    const [x, z] = arcPts[i];
    close(Math.hypot(x, z), 1, 1e-12);
    const expectedAngle = (i * Math.PI) / 2 / 18;
    close(Math.atan2(z, x), expectedAngle, 1e-12);
  }
  // Check chord angle <= 5 deg and sagitta < 1 mm (0.001 m) on every arc chord
  for (let i = 0; i + 1 < arcPts.length; i++) {
    const chord = Math.hypot(arcPts[i + 1][0] - arcPts[i][0], arcPts[i + 1][1] - arcPts[i][1]);
    const centralDeg = (2 * Math.asin(chord / 2) * 180) / Math.PI;
    assert.ok(centralDeg <= 5 + 1e-9, `chord angle ${centralDeg} deg > 5 deg`);
    const sagitta = 1 - Math.sqrt(1 - (chord / 2) ** 2);
    assert.ok(sagitta < 0.001, `sagitta ${sagitta} m >= 1 mm`);
  }
  // Tessellated area matches 18-sector polygon area of unit quarter-circle: 18 * 0.5 * sin(5 deg)
  const expectedPolyArea = 18 * 0.5 * Math.sin((5 * Math.PI) / 180);
  close(line.area, expectedPolyArea, 1e-12);
  assert.ok(Math.abs(line.area - Math.PI / 4) < 0.001);
});

test('POLYLINE/VERTEX in mm: unit mm divides by 1000, shift Delta x / Delta z applied in metres', () => {
  const r = parse('rectangle_mm.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.equal(line.layer, 'MM');
  assert.equal(line.corners, 4);
  close(line.area, 10_000_000); // file units^2 (mm^2)

  const inMetres = placePolygon(line.points, { unit: 'mm' });
  assert.deepEqual(inMetres, [[0, 0], [4, 0], [4, 2.5], [0, 2.5]]);
  close(Math.abs(polygonSignedArea(inMetres)), 10);

  const shifted = placePolygon(line.points, { unit: 'mm', dx: 20, dz: -2.5 });
  assert.deepEqual(shifted, [[20, -2.5], [24, -2.5], [24, 0], [20, 0]]);
  close(Math.abs(polygonSignedArea(shifted)), 10);

  // unit 'm' with shift
  const mShifted = placePolygon([[0, 0], [2, 0], [2, 3], [0, 3]], { unit: 'm', dx: -5, dz: 1.5 });
  assert.deepEqual(mShifted, [[-5, 1.5], [-3, 1.5], [-3, 4.5], [-5, 4.5]]);
});

test('mirrored extrusion (z = -1): X mirrored and bulge multiplied by -1', () => {
  const r = parse('mirrored.dxf');
  const ref = parse('arc_quarter.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.equal(line.layer, 'SPIEGEL');
  assert.equal(line.corners, ref.lines[0].corners);
  close(line.area, ref.lines[0].area, 1e-12);
  for (let i = 0; i < line.points.length; i++) {
    assert.ok(!Object.is(line.points[i][0], -0));
    close(line.points[i][0], ref.lines[0].points[i][0], 1e-12);
    close(line.points[i][1], ref.lines[0].points[i][1], 1e-12);
  }
});

test('two lines on two layers: both returned in file order, LINE and CIRCLE skipped, winding preserved', () => {
  const r = parse('two_layers.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 2);
  assert.deepEqual(r.lines.map((l) => l.layer), ['MAUER', 'FUNDAMENT']);
  assert.deepEqual(r.lines.map((l) => l.index), [0, 1]);
  assert.deepEqual(r.lines.map((l) => l.corners), [8, 4]);
  close(r.lines[0].area, 13.8);
  close(r.lines[1].area, 12);
  // MAUER is CW in the file (matches W1_wall_fixed.json), FUNDAMENT is also CW
  assert.ok(polygonSignedArea(r.lines[0].points) < 0, 'clockwise winding preserved as in the file');
  assert.ok(polygonSignedArea(r.lines[1].points) < 0);
});

test('open polyline whose last point equals the first: treated as closed, duplicate end dropped', () => {
  const r = parse('open_same_end.dxf');
  assert.equal(r.ok, true);
  assert.equal(r.lines.length, 1);
  const [line] = r.lines;
  assert.equal(line.layer, 'OFFEN');
  assert.equal(line.corners, 4);
  assert.deepEqual(line.points, [[0, 0], [5, 0], [5, 3], [0, 3]]);
  close(line.area, 15);
});

test('binary DXF and non-DXF return APP_DXF_INVALID; DXF without closed polyline returns APP_DXF_NONE', () => {
  assert.deepEqual(parse('binary.dxf'), { ok: false, code: APP_DXF_INVALID });
  const binBytes = readFileSync(path.join(dir, 'binary.dxf'));
  assert.deepEqual(parseDxf(decodeDxfBytes(binBytes)), { ok: false, code: APP_DXF_INVALID });

  for (const bad of ['', 'not a dxf file\n', null, undefined]) {
    assert.deepEqual(parseDxf(bad), { ok: false, code: APP_DXF_INVALID });
  }
  assert.deepEqual(parse('none.dxf'), { ok: false, code: APP_DXF_NONE });

  // Entities outside ENTITIES (e.g. BLOCKS) are ignored -> APP_DXF_NONE
  const onlyBlocks = [
    '0', 'SECTION', '2', 'BLOCKS',
    '0', 'LWPOLYLINE', '8', 'B', '70', '1', '10', '0', '20', '0', '10', '2', '20', '0', '10', '2', '20', '2',
    '0', 'ENDSEC', '0', 'EOF',
  ].join('\n');
  assert.deepEqual(parseDxf(onlyBlocks), { ok: false, code: APP_DXF_NONE });
});

test('decodeDxfBytes handles UTF-8 and windows-1252; previewPath fits box with z up', () => {
  assert.equal(decodeDxfBytes(new TextEncoder().encode('Winkelmauer äöü')), 'Winkelmauer äöü');
  assert.equal(decodeDxfBytes(new Uint8Array([0x53, 0xc4, 0xd6])), 'SÄÖ');

  const d = previewPath([[0, 0], [10, 0], [10, 5], [0, 5]], 72, 48, 3);
  assert.match(d, /^M[\d.]+ [\d.]+(L[\d.]+ [\d.]+)+Z$/);
  const nums = [...d.matchAll(/(-?[\d.]+) (-?[\d.]+)/g)].map((m) => [Number(m[1]), Number(m[2])]);
  for (const [x, y] of nums) assert.ok(x >= 3 - 1e-9 && x <= 69 + 1e-9 && y >= 3 - 1e-9 && y <= 45 + 1e-9);
  assert.equal(previewPath([[0, 0], [0, 0], [0, 0]], 72, 48), '');
});

test('appendDxfStructures: multiple DXF lines added as B1/B2 with gamma 25, name = layer, 1 undo step and core check', () => {
  const m = structuredClone(loadBenchmark('W1_wall_fixed'));
  delete m.structures;
  const before = snapshotModel(m);
  const parsed = parse('two_layers.dxf');
  assert.equal(parsed.ok, true);
  const items = parsed.lines.map((l) => ({ layer: l.layer, points: placePolygon(l.points, { unit: 'm', dx: 0, dz: 0 }) }));

  const history = createHistory();
  const created = appendDxfStructures(m, items);
  assert.deepEqual(created, [{ index: 0, id: 'B1' }, { index: 1, id: 'B2' }]);
  assert.equal(m.structures.length, 2);
  assert.equal(m.structures[0].name, 'MAUER');
  assert.equal(m.structures[1].name, 'FUNDAMENT');
  assert.equal(m.structures[0].gamma, DEFAULT_STRUCTURE_GAMMA);
  assert.equal(m.structures[1].gamma, DEFAULT_STRUCTURE_GAMMA);
  assert.equal(validateModel(m).valid, true, 'both imported structures pass core validation on W1');

  const after = snapshotModel(m);
  history.record(before);
  assert.equal(history.undoSteps, 1);
  const undone = history.undo(after);
  assert.equal(undone, before);
  assert.equal(Object.hasOwn(modelFromSnapshot(undone), 'structures'), false);
});
