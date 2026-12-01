// Benchmark W3 (SPEC_ETAPPE5 25.3): sliding check of W1 wall B1 with defaults.
// Pending expected value (null) is reported as todo and never fails (CLAUDE.md 3).

import test from 'node:test';
import assert from 'node:assert/strict';
import { analyze, analyzeWall } from '../../core/index.js';
import { loadBenchmark } from './helpers.js';

const model = loadBenchmark('W3_wall_sliding');
const full = analyze(model);
const single = analyzeWall(model, 'B1');
const w = full.walls.find((x) => x.id === 'B1');

test('W3_wall_sliding: analyze() and analyzeWall() produce identical valid result for B1', () => {
  assert.equal(full.walls.length, 1);
  assert.deepEqual(single, w);
  assert.equal(w.valid, true);
  assert.equal(w.code, null);
  assert.equal(w.earthPressure, 'active');
  assert.ok(Number.isFinite(w.utilisation) && w.utilisation > 0);
});

const expUtil = model.expected?.walls?.B1?.utilisation;
if (expUtil === null || expUtil === undefined) {
  test('W3_wall_sliding.json wall B1 utilisation', { todo: 'expected value pending (null)' }, (t) => {
    t.diagnostic(`calculated utilisation = ${w.utilisation.toFixed(6)} (${(w.utilisation * 100).toFixed(2)}%), ok = ${w.ok}`);
  });
} else {
  test('W3_wall_sliding.json wall B1 utilisation', () => {
    assert.ok(Math.abs(w.utilisation - expUtil) <= 0.001, `got ${w.utilisation}, expected ${expUtil}`);
  });
}
