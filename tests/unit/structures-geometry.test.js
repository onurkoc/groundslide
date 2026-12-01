// Unit tests for polygon geometry helpers added in core/geometry.js (SPEC_ETAPPE5 3, 4).

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STRUCTURE_TOUCH_TOL,
  closePolygon,
  distanceToPolygonBoundary,
  isSimplePolygon,
  pointInPolygon,
  polygonAreaCentroid,
  polygonIntersectionAreaCentroid,
  polygonStripIntervals,
  segmentEntersPolygonInterior,
} from '../../core/geometry.js';
import { near } from './helpers.js';

const L_WALL = [
  [0, 0],
  [5, 0],
  [5, 1],
  [1, 1],
  [1, 6],
  [0, 6],
];

test('closePolygon drops duplicate closing vertex within 1e-9 without mutating input', () => {
  const closed = [[0, 0], [4, 0], [4, 2], [0, 2], [0, 0]];
  const before = JSON.stringify(closed);
  const res = closePolygon(closed);
  assert.equal(res.length, 4);
  assert.equal(JSON.stringify(closed), before);

  const nearClosed = [[0, 0], [4, 0], [4, 2], [1e-10, -1e-10]];
  assert.equal(closePolygon(nearClosed).length, 3);

  const open = [[0, 0], [4, 0], [4, 2]];
  assert.equal(closePolygon(open).length, 3);
});

test('isSimplePolygon accepts convex and non-convex polygons, rejects self-intersections and degeneracies', () => {
  assert.equal(isSimplePolygon(L_WALL), true);
  assert.equal(isSimplePolygon([...L_WALL].reverse()), true, 'clockwise order allowed');
  // collinear straight vertex along an edge is simple (adjacent edges only meet at common vertex)
  assert.equal(isSimplePolygon([[0, 0], [2, 0], [4, 0], [4, 2], [0, 2]]), true);

  // < 3 points
  assert.equal(isSimplePolygon([[0, 0], [1, 0]]), false);
  // bowtie (crossing edges)
  assert.equal(isSimplePolygon([[0, 0], [4, 4], [4, 0], [0, 4]]), false);
  // non-adjacent vertex touching an edge
  assert.equal(isSimplePolygon([[0, 0], [4, 0], [4, 4], [2, 0], [0, 4]]), false);
  // duplicate consecutive vertex (zero-length edge)
  assert.equal(isSimplePolygon([[0, 0], [4, 0], [4, 0], [4, 2]]), false);
  // 0-degree fold-back spike (adjacent edges overlap)
  assert.equal(isSimplePolygon([[0, 0], [4, 0], [2, 0], [4, 2], [0, 2]]), false);
});

test('polygonStripIntervals handles C-shaped polygon (two intervals per strip)', () => {
  const C_SHAPE = [
    [0, 0], [4, 0], [4, 1], [1, 1], [1, 3], [4, 3], [4, 4], [0, 4],
  ];
  const left = polygonStripIntervals(C_SHAPE, 0, 1);
  assert.equal(left.length, 1);
  near(assert, left[0].lo[0], 0, 1e-12);
  near(assert, left[0].hi[0], 4, 1e-12);

  const right = polygonStripIntervals(C_SHAPE, 1, 4);
  assert.equal(right.length, 2);
  near(assert, right[0].lo[0], 0, 1e-12);
  near(assert, right[0].hi[0], 1, 1e-12);
  near(assert, right[1].lo[0], 3, 1e-12);
  near(assert, right[1].hi[0], 4, 1e-12);
});

test('polygonIntersectionAreaCentroid: exact area and centroid for non-convex L-wall x trapezoid', () => {
  // L-wall: vertical stem [0..1] x [0..6] (area 6, cz 3) + horizontal foot [1..5] x [0..1] (area 4, cz 0.5)
  // Full intersection with bounding box [0..5] x [0..6]: area = 10, cz = (6*3 + 4*0.5)/10 = 2.0, cx = (6*0.5 + 4*3)/10 = 1.5
  const box = [[0, 0], [5, 0], [5, 6], [0, 6]];
  const full = polygonIntersectionAreaCentroid(L_WALL, box);
  near(assert, full.area, 10, 1e-12, 'L-wall total area');
  near(assert, full.cx, 1.5, 1e-12, 'L-wall cx');
  near(assert, full.cz, 2.0, 1e-12, 'L-wall cz');

  // Slice trapezoid [0.5 .. 3.0], bottom z = -1 + 0.2*x (below 0 everywhere), top z = 4
  // Inside L-wall:
  //   x in [0.5, 1.0]: z in [0, 4] -> rect 0.5 x 4 = area 2.0, cx = 0.75, cz = 2.0
  //   x in [1.0, 3.0]: z in [0, 1] -> rect 2.0 x 1 = area 2.0, cx = 2.0, cz = 0.5
  // Total: area = 4.0, cx = (2*0.75 + 2*2.0)/4 = 1.375, cz = (2*2.0 + 2*0.5)/4 = 1.25
  const sliceTrap = [[0.5, -0.9], [3.0, -0.4], [3.0, 4.0], [0.5, 4.0]];
  const hit = polygonIntersectionAreaCentroid(L_WALL, sliceTrap);
  near(assert, hit.area, 4.0, 1e-12, 'L-wall x slice area');
  near(assert, hit.cx, 1.375, 1e-12, 'L-wall x slice cx');
  near(assert, hit.cz, 1.25, 1e-12, 'L-wall x slice cz');

  // Identical polygon: area equals polygon area
  const selfHit = polygonIntersectionAreaCentroid(L_WALL, L_WALL);
  near(assert, selfHit.area, polygonAreaCentroid(L_WALL).area, 1e-12, 'identical polygon');

  // Shared edge only: area = 0
  const adjacent = [[5, 0], [8, 0], [8, 2], [5, 2]];
  near(assert, polygonIntersectionAreaCentroid(L_WALL, adjacent).area, 0, 1e-12, 'shared edge area 0');

  // Disjoint polygons: area = 0
  const far = [[10, 0], [12, 0], [12, 2], [10, 2]];
  assert.equal(polygonIntersectionAreaCentroid(L_WALL, far).area, 0);
});

test('segmentEntersPolygonInterior: tolerance t_B = 0.001 m, touching vs cutting interior', () => {
  const rect = [[0, 0], [10, 0], [10, 4], [0, 4]];
  assert.equal(STRUCTURE_TOUCH_TOL, 0.001);

  // outside
  assert.equal(segmentEntersPolygonInterior([-2, -0.0005], [12, -0.0005], rect), false);
  // exact boundary edge
  assert.equal(segmentEntersPolygonInterior([0, 0], [10, 0], rect), false);
  // inside within tolerance (0.0005 m <= 0.001 m)
  assert.equal(segmentEntersPolygonInterior([0, 0.0005], [10, 0.0005], rect), false);
  // inside beyond tolerance (0.002 m > 0.001 m)
  assert.equal(segmentEntersPolygonInterior([0, 0.002], [10, 0.002], rect), true);
  // passes through corner: reaches 0.002 m inside asymmetrically near x = 0.004
  assert.equal(segmentEntersPolygonInterior([-1, 0.003], [1, 0.003], rect), true);
  // starts on top edge (5, 4) and leaves outward (up/right) -> allowed
  assert.equal(segmentEntersPolygonInterior([5, 4], [8, 6], rect), false);
  // starts on top edge (5, 4) and enters downward -> blocked
  assert.equal(segmentEntersPolygonInterior([5, 4], [5, 2], rect), true);
  // vertical segment inside L-wall stem
  assert.equal(segmentEntersPolygonInterior([0.5, 6], [0.5, 3], L_WALL), true);
  // vertical segment along outer edge of L-wall stem
  assert.equal(segmentEntersPolygonInterior([0, 6], [0, 0], L_WALL), false);

  // pointInPolygon & distanceToPolygonBoundary sanity
  assert.equal(pointInPolygon(0.5, 3, L_WALL), true);
  assert.equal(pointInPolygon(3, 3, L_WALL), false);
  near(assert, distanceToPolygonBoundary(0.5, 3, L_WALL), 0.5, 1e-12);
});
