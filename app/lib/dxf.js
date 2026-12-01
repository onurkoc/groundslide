// Structure polygons from a DXF file (SPEC_ETAPPE5 11.3), without DOM.
// Origin: copied and adapted from RockWedge/app/lib/dxf.js on 2026-11-30 (no dependency between repos).
//
// Text DXF only (pairs of group code and value). Reads closed LWPOLYLINE and POLYLINE/VERTEX (group 70 bit 1,
// or open whose last point equals the first within 1e-9 * extent). With extrusion direction z < 0 (groups 210/220/230)
// X is mirrored and the bulge multiplied by -1 (object coordinates). Arcs (group 42) are divided into equal chords
// with central angle at most 5 degrees; output polygons are [[x, z], ...] without bulge, preserving the winding of the file.

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const DEG = Math.PI / 180;

/** Maximum central angle (degrees) per chord when tessellating DXF bulge arcs (SPEC_ETAPPE5 11.3). */
export const ARC_MAX_DEG = 5;

/** Factor from the unit of the file to metres. */
export const UNIT_FACTOR = { m: 1, mm: 1 / 1000 };

/** App error codes of this module (DE/EN texts in app/lib/i18n.js). */
export const APP_DXF_INVALID = 'APP_DXF_INVALID';
export const APP_DXF_NONE = 'APP_DXF_NONE';

const cleanZero = (v) => (v === 0 ? 0 : v);

/** Pairs [code, value] of a DXF text (CRLF/LF, spaces around the values). null when not text DXF. */
function readPairs(text) {
  const lines = String(text).replace(/^\uFEFF/, '').split(/\r?\n/);
  const pairs = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = lines[i].trim();
    if (!/^\d{1,4}$/.test(code)) return null;
    pairs.push([Number(code), lines[i + 1].trim()]);
  }
  return pairs.length > 0 ? pairs : null;
}

/** Signed area of a closed polygon [[x, z], ...] (counter-clockwise positive). */
export function polygonSignedArea(points) {
  let a = 0;
  const n = points.length;
  for (let i = 0; i < n; i++) {
    const [x0, z0] = points[i];
    const [x1, z1] = points[(i + 1) % n];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

/**
 * Convert raw closed corners [[x, z] | [x, z, bulge]] into a plain polygon [[x, z], ...]
 * without bulge, dividing each arc into equal chords of at most `maxDeg` degrees and
 * preserving the winding order of the input.
 */
export function tessellateOutline(corners, maxDeg = ARC_MAX_DEG) {
  const poly = [];
  const n = corners.length;
  for (let i = 0; i < n; i++) {
    const p = corners[i];
    const q = corners[(i + 1) % n];
    poly.push([cleanZero(p[0]), cleanZero(p[1])]);
    const b = isNum(p[2]) ? p[2] : 0;
    const chord = Math.hypot(q[0] - p[0], q[1] - p[1]);
    if (b === 0 || !(chord > 0)) continue;
    const theta = 4 * Math.atan(b);
    const halfSin = Math.sin(Math.abs(theta) / 2);
    if (!(halfSin > 0)) continue;
    const radius = chord / (2 * halfSin);
    const mx = (p[0] + q[0]) / 2;
    const mz = (p[1] + q[1]) / 2;
    const lx = -(q[1] - p[1]) / chord;
    const lz = (q[0] - p[0]) / chord;
    const k = (chord / 2) / Math.tan(theta / 2);
    const cx = mx + lx * k;
    const cz = mz + lz * k;
    const steps = Math.max(1, Math.ceil(Math.abs(theta) / DEG / maxDeg - 1e-9));
    const phi0 = Math.atan2(p[1] - cz, p[0] - cx);
    for (let j = 1; j < steps; j++) {
      const phi = phi0 + (j * theta) / steps;
      poly.push([cleanZero(cx + radius * Math.cos(phi)), cleanZero(cz + radius * Math.sin(phi))]);
    }
  }
  return poly;
}

/** One candidate from the raw vertices of an entity, or null (too few corners, open, degenerate). */
function toCandidate(raw, index) {
  let vs = raw.vertices.filter((v) => !v.skip && isNum(v.x) && isNum(v.y));
  if (vs.length < 2) return null;
  const xs = vs.map((v) => v.x);
  const ys = vs.map((v) => v.y);
  const extent = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys));
  if (!(extent > 0)) return null;
  const first = vs[0];
  const last = vs[vs.length - 1];
  const sameEnd = Math.hypot(last.x - first.x, last.y - first.y) <= 1e-9 * extent;
  if (!raw.closed && !sameEnd) return null;
  if (sameEnd) vs = vs.slice(0, -1); // closing vertex duplicates the first
  const mirror = raw.extrusionZ < 0;
  const corners = vs.map((v) => {
    const x = cleanZero(mirror ? -v.x : v.x);
    let b = isNum(v.b) ? v.b : 0;
    if (mirror) b = -b;
    b = cleanZero(b);
    return b === 0 ? [x, cleanZero(v.y)] : [x, cleanZero(v.y), b];
  });
  // two corners make a closed line only when at least one segment is an arc
  if (corners.length < 3 && !(corners.length === 2 && corners.some((c) => c.length > 2))) return null;
  const points = tessellateOutline(corners, ARC_MAX_DEG);
  // open question (order 33): area reported per DXF line is the area of the tessellated polygon that GroundSlide imports
  const area = Math.abs(polygonSignedArea(points));
  if (points.length < 3 || !(area > 0)) return null;
  return { index, layer: raw.layer, points, corners: points.length, area };
}

/**
 * Read closed polylines of a DXF text.
 * Returns { ok: true, lines: [{ index, layer, points, corners, area }] } (in file units; area positive),
 * or { ok: false, code: 'APP_DXF_INVALID' } (binary DXF or not DXF) or { ok: false, code: 'APP_DXF_NONE' }.
 */
export function parseDxf(text) {
  if (typeof text !== 'string' || /^\s*AutoCAD Binary DXF/.test(text) || text.includes('\u0000')) {
    return { ok: false, code: APP_DXF_INVALID };
  }
  const pairs = readPairs(text);
  if (!pairs) return { ok: false, code: APP_DXF_INVALID };

  const found = [];
  let section = null;
  let current = null;
  let vertex = null;
  const finish = () => {
    if (current && current.keep) {
      const c = toCandidate(current, found.length);
      if (c) found.push(c);
    }
    current = null;
    vertex = null;
  };

  for (let i = 0; i < pairs.length; i++) {
    const [code, value] = pairs[i];
    if (code === 0) {
      if (value === 'SECTION' || value === 'ENDSEC') { finish(); section = null; continue; }
      if (section !== 'ENTITIES') continue;
      if (value === 'VERTEX' && current && current.type === 'POLYLINE') {
        vertex = { x: NaN, y: NaN, b: 0, skip: false };
        current.vertices.push(vertex);
        continue;
      }
      if (value === 'SEQEND') { finish(); continue; }
      finish();
      if (value === 'LWPOLYLINE' || value === 'POLYLINE') {
        current = { type: value, layer: '0', closed: false, vertices: [], extrusionZ: 1, keep: true };
      }
      continue;
    }
    if (code === 2 && section === null && i > 0 && pairs[i - 1][0] === 0 && pairs[i - 1][1] === 'SECTION') {
      section = value;
      continue;
    }
    if (!current) continue;
    if (current.type === 'LWPOLYLINE') {
      if (code === 8) current.layer = value;
      else if (code === 70) current.closed = (Number(value) & 1) === 1;
      else if (code === 210 || code === 220) { /* x and y of extrusion direction unused */ }
      else if (code === 230) current.extrusionZ = Number(value);
      else if (code === 10) { vertex = { x: Number(value), y: NaN, b: 0 }; current.vertices.push(vertex); }
      else if (code === 20 && vertex) vertex.y = Number(value);
      else if (code === 42 && vertex) vertex.b = Number(value);
    } else if (vertex) {
      if (code === 10) vertex.x = Number(value);
      else if (code === 20) vertex.y = Number(value);
      else if (code === 42) vertex.b = Number(value);
      else if (code === 70 && (Number(value) & 16) === 16) vertex.skip = true; // spline control point
    } else {
      if (code === 8) current.layer = value;
      else if (code === 70) {
        const flags = Number(value);
        current.closed = (flags & 1) === 1;
        if (flags & (8 | 16 | 64)) current.keep = false; // 3D polyline, mesh, polyface
      } else if (code === 230) current.extrusionZ = Number(value);
    }
  }
  finish();

  if (found.length === 0) return { ok: false, code: APP_DXF_NONE };
  return { ok: true, lines: found };
}

/**
 * Transform a polygon from file units into model coordinates (m) with optional shift (dx, dz) in metres
 * (SPEC_ETAPPE5 11.3: "as in the file" with shift Delta x, Delta z [m]).
 */
export function placePolygon(points, { unit = 'm', dx = 0, dz = 0 } = {}) {
  const scale = UNIT_FACTOR[unit] ?? 1;
  const ox = isNum(dx) ? dx : 0;
  const oz = isNum(dz) ? dz : 0;
  return points.map(([x, z]) => [cleanZero(x * scale + ox), cleanZero(z * scale + oz)]);
}

/**
 * Text of the bytes of a DXF file: UTF-8, falling back to windows-1252 for older ANSI files.
 * @param {Uint8Array | ArrayBuffer} bytes
 */
export function decodeDxfBytes(bytes) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/**
 * SVG path `d` attribute for a small preview of `points` ([[x, z], ...]) inside a box of width x height
 * (z up in world, y down on screen), filling the box inside margin `pad`. Empty without extent.
 */
export function previewPath(points, width, height, pad = 3) {
  if (!Array.isArray(points) || points.length < 3) return '';
  const xs = points.map((p) => p[0]);
  const zs = points.map((p) => p[1]);
  const x0 = Math.min(...xs);
  const z0 = Math.min(...zs);
  const dx = Math.max(...xs) - x0;
  const dz = Math.max(...zs) - z0;
  if (!(dx > 0) && !(dz > 0)) return '';
  const k = Math.min(dx > 0 ? (width - 2 * pad) / dx : Infinity, dz > 0 ? (height - 2 * pad) / dz : Infinity);
  const ox = (width - dx * k) / 2;
  const oy = (height - dz * k) / 2;
  const f = (v) => (Math.round(v * 100) / 100).toString();
  return `${points.map((p, i) => `${i === 0 ? 'M' : 'L'}${f(ox + (p[0] - x0) * k)} ${f(height - oy - (p[1] - z0) * k)}`).join('')}Z`;
}
