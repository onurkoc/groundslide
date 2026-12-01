// Result, slice table, export and result document with structures (SPEC_ETAPPE5 6, 13; order 34).

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { analyze, analyzeSurface } from '../../core/index.js';
import { sliceColumnsFor, columnHead, displayRows, sliceTsv, resolveSurface, markStructureWeight, SLICE_COLUMNS } from '../../app/lib/slices-table.js';
import { loadBenchmark } from './helpers.js';
import { MESSAGES, translate } from '../../app/lib/i18n.js';
import { overviewTable, countsView, weightRow } from '../../app/lib/result-view.js';
import { formatForce } from '../../app/lib/numbers.js';
import { standaloneProblems, prefixIds } from '../../app/lib/svg-export.js';
import { documentTable, documentInputs } from '../../app/lib/result-document.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (...p) => readFileSync(path.join(root, ...p), 'utf8').replaceAll('\r\n', '\n');
const t = (lang) => (key, params) => translate(lang, key, params);

// W2 (retaining wall with search) with a coarse grid so that it is short; the file under tests/benchmarks/ is not changed
const wallModel = loadBenchmark('W2_wall_search');
wallModel.analysis.methods = ['bishop', 'janbu', 'spencer'];
wallModel.search = { grid: { xMin: 10, xMax: 40, zMin: 10, zMax: 46, nx: 6, nz: 7 }, radii: 12 };
const wall = analyze(wallModel);

// the same slope without the structure and without restrictions
const plainModel = structuredClone(wallModel);
delete plainModel.structures;
const plain = analyze(plainModel);

// ------------------------------------------------------------ 1 overview

test('weight row: with structures one cell per method of the overview, the weight of its governing surface', () => {
  const row = weightRow(wall, wallModel);
  assert.deepEqual(row.map((c) => c.method), overviewTable(wall).rows.map((r) => r.method));
  for (const cell of row) {
    assert.ok(wall.critical[cell.method].weight > 0);
    assert.equal(cell.weight, wall.critical[cell.method].weight, 'unrounded, as the core gives it');
    assert.match(formatForce(cell.weight), /^\d+\.\d$/);
  }
});

test('weight row: with search.minWeight and no structures it is there; without both it is not', () => {
  assert.equal(weightRow(plain, plainModel), null);
  assert.equal(weightRow(plain, { ...plainModel, structures: [] }), null);
  assert.equal(weightRow(plain, { ...plainModel, structures: null, search: { ...plainModel.search, minWeight: null } }), null);
  const limited = { ...plainModel, search: { ...plainModel.search, minWeight: 100 } };
  assert.equal(weightRow(analyze(limited), limited).length, 3 + 1, 'bishop, janbu, janbu corrected, spencer');
  assert.ok(weightRow(plain, { ...plainModel, search: { ...plainModel.search, minWeight: 0 } }), '0 is a value that was entered');
});

test('weight row: a method without a valid surface has no weight; without a search there is no row', () => {
  const none = { critical: { bishop: null }, surfaces: [] };
  assert.deepEqual(weightRow(none, wallModel), [{ method: 'bishop', weight: null }]);
  assert.equal(weightRow({ critical: {}, surfaces: [] }, wallModel), null);
  assert.equal(weightRow(null, wallModel), null);
  assert.equal(weightRow(wall, null), null);
});

test('the new codes appear in the counters of the search, each with a German and an English text', () => {
  // two runs: a surface counts under the first reason only, so one restriction would hide another
  const codesWith = (restriction) => countsView(analyze({ ...wallModel, search: { ...wallModel.search, ...restriction } })).invalid.map((c) => c.code);
  const codes = [...codesWith({ minWeight: 600 }), ...codesWith({ entry: { xMin: 30, xMax: 45 }, exit: { xMin: 10, xMax: 23 } })];
  for (const code of ['I_THROUGH_STRUCTURE', 'I_TOO_LIGHT', 'I_ENTRY_OUTSIDE', 'I_EXIT_OUTSIDE']) {
    assert.ok(codes.includes(code), `${code} counted`);
    for (const lang of ['de', 'en']) assert.ok(MESSAGES[lang][code] && MESSAGES[lang][code] !== code, `${lang}: text of ${code}`);
  }
});

// ------------------------------------------------------------ 2 slice table

const critical = { kind: 'critical' };
/** The surface of the tab Slices as main.js stores it: calculated with analyzeSurface, then marked for the model. */
function sliceState(model, result, method = 'bishop') {
  const resolved = resolveSurface(result, method, critical);
  return { key: resolved.key, status: 'ok', result: markStructureWeight(analyzeSurface(model, resolved.surface), model) };
}
const wallSlices = sliceState(wallModel, wall);
const plainSlices = sliceState(plainModel, plain);
const WB_HEAD = 'W_B [kN/m]';

// W1: the fixed circle of the benchmark passes under the sole, so slices carry weight of the structure
const w1Model = loadBenchmark('W1_wall_fixed');
const w1Surface = markStructureWeight(analyzeSurface(w1Model, { xc: 26, zc: 22, R: 25 }), w1Model);

test('slice table with structures: the column W_B stands right after W, 3 decimals, the weight share of the structures', () => {
  const { slices } = w1Surface;
  const heads = sliceColumnsFor(slices, { stresses: true }).map(columnHead);
  assert.equal(heads[heads.indexOf('W [kN/m]') + 1], WB_HEAD);
  assert.equal(heads.filter((x) => x === WB_HEAD).length, 1);
  const iWB = heads.indexOf(WB_HEAD);
  const rows = displayRows(slices, 3, { stresses: true });
  rows.forEach((row, i) => assert.equal(row[iWB], slices[i].WB.toFixed(3)));
  assert.ok(slices.some((s) => s.WB > 0), 'the circle passes under the wall');
  // the other columns are as without the mark, in the same order
  const unmarked = analyzeSurface(w1Model, { xc: 26, zc: 22, R: 25 }).slices;
  assert.deepEqual(heads.filter((x) => x !== WB_HEAD), sliceColumnsFor(unmarked, { stresses: true }).map(columnHead));
});

test('slice table with structures: a surface that passes no structure keeps the column, filled with 0.000', () => {
  const slices = w1Surface.slices.map((s) => ({ ...s, WB: 0 }));
  const heads = sliceColumnsFor(slices).map(columnHead);
  assert.ok(displayRows(slices).every((row) => row[heads.indexOf(WB_HEAD)] === '0.000'));
});

test('slice table without structures: unchanged, although the core gives WB = 0 on every slice', () => {
  const raw = analyzeSurface(plainModel, resolveSurface(plain, 'bishop', critical).surface);
  assert.ok(raw.slices.every((s) => s.WB === 0), 'the premise: the field is always there');
  assert.equal(markStructureWeight(raw, plainModel), raw, 'the very same object');
  assert.equal(markStructureWeight(raw, { ...plainModel, structures: [] }), raw);
  assert.equal(sliceColumnsFor(raw.slices), SLICE_COLUMNS);
  assert.ok(!sliceColumnsFor(plainSlices.result.slices, { stresses: true }).some((c) => c.key === 'WB'));
  assert.ok(!sliceTsv(plainSlices.result.slices, { stresses: true }).includes('W_B'));
});

test('markStructureWeight changes nothing it is given and leaves an invalid surface alone', () => {
  const raw = analyzeSurface(wallModel, resolveSurface(wall, 'bishop', critical).surface);
  const before = structuredClone(raw);
  const marked = markStructureWeight(raw, wallModel);
  assert.notEqual(marked, raw);
  assert.deepEqual(raw, before);
  const invalid = { valid: false, code: 'I_THROUGH_STRUCTURE' };
  assert.equal(markStructureWeight(invalid, wallModel), invalid);
});

test('copy with structures: W_B in the head right after W, the values unrounded', () => {
  const lines = sliceTsv(w1Surface.slices, { stresses: true }).split('\n');
  const head = lines[0].split('\t');
  const iWB = head.indexOf(WB_HEAD);
  assert.equal(head[iWB - 1], 'W [kN/m]');
  w1Surface.slices.forEach((s, i) => assert.equal(lines[i + 1].split('\t')[iWB], String(s.WB)));
});

test('the page marks the slice table with the model it sent to the worker', () => {
  assert.match(read('app', 'main.js'), /const surface = markStructureWeight\(calculated, model\);/);
});

// ------------------------------------------------------------ 3 sketch after the run, graphic export

test('export and document graphic: paint() draws the structures and their hatch, but no handles and no entry / exit brackets', () => {
  const sketch = read('app', 'ui', 'sketch.js');
  const paint = sketch.slice(sketch.indexOf('function paint(svg, view, size)'), sketch.indexOf('function setSize('));
  assert.ok(paint.length > 100);
  assert.match(paint, /drawStructures\(svg, view, structureLabels\)/);
  assert.match(paint, /id: 'sk-structure-hatch'/, 'the pattern travels with the picture');
  assert.doesNotMatch(paint, /drawHandles|buildHandles|drawSearchRanges|drawPreview/);
  // the structure stays after a run: it does not depend on the overlay of the result
  const draw = sketch.slice(sketch.indexOf('function drawStructures('), sketch.indexOf('function drawSearchRanges('));
  assert.doesNotMatch(draw, /overlay/);
});

test('export: the reference to the hatch stays inside the file, also with the id prefix of the result document', () => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10" viewBox="0 0 10 10"><defs><pattern id="sk-structure-hatch"><rect fill="#cfd5df"/></pattern></defs><polygon fill="url(#sk-structure-hatch)"/></svg>';
  assert.deepEqual(standaloneProblems(svg), []);
  const prefixed = prefixIds(svg, 'pd-');
  assert.match(prefixed, /id="pd-sk-structure-hatch"/);
  assert.match(prefixed, /fill="url\(#pd-sk-structure-hatch\)"/);
  assert.match(read('app', 'ui', 'sketch-export.js'), /const fillOk = tag === 'line' \|\| isInternalFill \|\|/, 'the pattern fill is not turned into a colour');
});

// ------------------------------------------------------------ 4 result document

const docTable = (result, slices, lang = 'de') => documentTable({ result, method: 'bishop', target: critical, slices, t: t(lang) });
/** The wall model with all three search restrictions. */
const restricted = { ...wallModel, search: { ...wallModel.search, minWeight: 512.5, entry: { xMin: 30, xMax: 50 }, exit: { xMin: -2.125, xMax: 23 } } };

test('result document: table "Bauwerke" with id, name, gamma_B and the corners x / z of every structure', () => {
  const two = { ...wallModel, structures: [...wallModel.structures, { id: 'B2', name: '', gamma: 23.5, polygon: [[40, 1], [41, 1], [41, 2.126]] }] };
  const { structures, restrictions } = documentInputs({ model: two, t: t('de') });
  assert.deepEqual(structures.head, ['ID', 'Name', 'γ_B [kN/m³]', 'Ecken (x; z) [m]']);
  assert.equal(structures.rows.length, 2);
  assert.deepEqual(structures.rows[1], ['B2', '', '23.5', '(40.00; 1.00), (41.00; 1.00), (41.00; 2.13)']);
  assert.deepEqual(structures.rows[0].slice(0, 3), ['B1', 'Winkelmauer', '25']);
  assert.ok(structures.rows[0][3].startsWith('(23.00; 0.00), (24.00; 0.00), (24.00; 8.00)'));
  assert.equal(structures.rows[0][3].split('), (').length, wallModel.structures[0].polygon.length, 'every corner as entered');
  assert.deepEqual(structures.numeric, [false, false, true, false]);
  assert.deepEqual(restrictions, []);
  assert.deepEqual(documentInputs({ model: two, t: t('en') }).structures.head, ['ID', 'Name', 'γ_B [kN/m³]', 'Corners (x; z) [m]']);
});

test('result document: the search restrictions, each only when it is set; gamma and weight as entered, x ranges with 2 decimals', () => {
  assert.deepEqual(documentInputs({ model: restricted, t: t('de') }).restrictions, [
    { label: 'Mindestgewicht Gleitkörper [kN/m]', value: '512.5' },
    { label: 'Eintritt x [m]', value: '30.00 bis 50.00' },
    { label: 'Austritt x [m]', value: '-2.13 bis 23.00' },
  ]);
  const only = { ...plainModel, search: { ...plainModel.search, minWeight: null, entry: null, exit: { xMin: 1, xMax: 2 } } };
  const inputs = documentInputs({ model: only, t: t('en') });
  assert.equal(inputs.structures, null, 'restrictions without structures: no table "Structures"');
  assert.deepEqual(inputs.restrictions, [{ label: 'Exit x [m]', value: '1.00 to 2.00' }]);
});

test('result document without structures and restrictions: no inputs section; the table "Bauwerke" only with structures', () => {
  assert.equal(documentInputs({ model: plainModel, t: t('de') }), null);
  assert.equal(documentInputs({ model: { ...plainModel, structures: [] }, t: t('de') }), null);
  assert.equal(documentInputs({ model: { ...plainModel, structures: null, search: null }, t: t('de') }), null);
  assert.equal(documentInputs({ model: loadBenchmark('B1_homogeneous'), t: t('de') }), null);
  assert.equal(documentInputs({ model: null, t: t('de') }), null);
  assert.ok(documentInputs({ model: w1Model, t: t('de') }).structures, 'W1: without a search, the structures are listed');
  assert.deepEqual(documentInputs({ model: w1Model, t: t('de') }).restrictions, []);
});

test('result document: the slice table has W_B with structures; without them head and rows are as before', () => {
  const withWall = docTable(wall, wallSlices);
  assert.equal(withWall.head[withWall.head.indexOf('W [kN/m]') + 1], WB_HEAD);
  assert.ok(withWall.rows.every((row) => row.length === withWall.head.length));
  const without = docTable(plain, plainSlices);
  const raw = analyzeSurface(plainModel, resolveSurface(plain, 'bishop', critical).surface);
  assert.deepEqual(without, docTable(plain, { ...plainSlices, result: raw }), 'the same document as with the slices of the core');
  assert.deepEqual(without.head.slice(0, SLICE_COLUMNS.length + 1), ['#', ...SLICE_COLUMNS.map(columnHead)]);
});

test('result document: only the slice table with W_B is set narrower, so that the extra column fits into 180 mm', () => {
  assert.equal(docTable(wall, wallSlices).narrow, true);
  assert.equal(Object.hasOwn(docTable(plain, plainSlices), 'narrow'), false, 'without structures: the table as before');
  assert.match(read('app', 'ui', 'print-doc.js'), /class: table\.narrow \? 'pd-table pd-narrow' : 'pd-table'/);
  const css = read('app', 'style.css');
  assert.match(css, /\.pd-table\.pd-narrow th,\s*\.pd-table\.pd-narrow td \{ padding-left: 1\.2mm; padding-right: 1\.2mm; \}/);
});

test('result document page: the inputs stand at the end, only when there are some; headings in both languages', () => {
  const printDoc = read('app', 'ui', 'print-doc.js');
  assert.match(printDoc, /supports \? supportsSection\(supports, texts\) : null\];[\s\S]*if \(inputs\) parts\.push\(inputsSection\(inputs, texts\)\);/);
  assert.match(printDoc, /if \(inputs\.structures\)/);
  assert.match(printDoc, /if \(inputs\.restrictions\.length\)/);
  const main = read('app', 'main.js');
  assert.match(main, /inputs: documentInputs\(\{ model: state\.model, t \}\)/);
  assert.match(main, /structures: t\('ui\.doc\.structures'\), restrictions: t\('ui\.doc\.restrictions'\)/);
  assert.deepEqual([t('de')('ui.doc.structures'), t('de')('ui.doc.restrictions')], ['Bauwerke', 'Sucheinschränkungen']);
  assert.deepEqual([t('en')('ui.doc.structures'), t('en')('ui.doc.restrictions')], ['Structures', 'Search restrictions']);
});

// ------------------------------------------------------------ 1 overview (page)

test('overview page: the weight row is drawn from weightRow with its label in both languages', () => {
  assert.equal(t('de')('ui.result.weight'), 'Gewicht Gleitkörper [kN/m]');
  assert.equal(t('en')('ui.result.weight'), 'Slip body weight [kN/m]');
  const page = read('app', 'ui', 'result-overview.js');
  assert.match(page, /weightRow\(result, model\)/);
  assert.match(page, /ui\.result\.weight/);
  assert.match(read('app', 'main.js'), /renderOverview\(\$\('panel-overview'\), \{\s*result: state\.result,\s*model: state\.model,/);
});
