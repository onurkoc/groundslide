// Editing functions for structures (SPEC_ETAPPE5 11.1, 12). No DOM access.
// Changes the model in place; when the list becomes empty the `structures` field
// is removed so old files without structures stay unchanged.

import { parseNumber } from './numbers.js';

/** Default unit weight of a new structure in kN/m^3 (reinforced concrete, SPEC_ETAPPE5 11.1). */
export const DEFAULT_STRUCTURE_GAMMA = 25;

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** Number of structure entries in the model (0 when missing, null or empty). */
export const structureCount = (model) => (isObject(model) && Array.isArray(model.structures) ? model.structures.length : 0);

/** First free id of the form B1, B2, ... among the structures of the model. */
export function nextStructureId(model) {
  const list = isObject(model) && Array.isArray(model.structures) ? model.structures : [];
  const used = new Set(list.map((s) => (isObject(s) ? s.id : undefined)));
  let n = 1;
  while (used.has(`B${n}`)) n += 1;
  return `B${n}`;
}

/**
 * Insert a new structure after `index` (negative or beyond end: append at the end).
 * New structure: free id B1/B2..., empty name, gamma = 25, empty polygon (SPEC_ETAPPE5 11.1).
 * Returns { index, id }.
 */
export function insertStructureAfter(model, index = -1) {
  if (!Array.isArray(model.structures)) model.structures = [];
  const id = nextStructureId(model);
  const entry = { id, name: '', gamma: DEFAULT_STRUCTURE_GAMMA, polygon: [] };
  const at = index >= 0 && index < model.structures.length ? index + 1 : model.structures.length;
  model.structures.splice(at, 0, entry);
  return { index: at, id };
}

/**
 * Delete structure at `index`. When the list becomes empty, remove the structures
 * property so the field is not written to the model (SPEC_ETAPPE5 11.1).
 */
export function deleteStructure(model, index) {
  if (!Array.isArray(model.structures) || index < 0 || index >= model.structures.length) return;
  model.structures.splice(index, 1);
  if (model.structures.length === 0) delete model.structures;
}

/** Polygon list of structure `index`; created empty when missing. */
export function structurePolygon(model, index) {
  if (!Array.isArray(model.structures)) model.structures = [];
  if (!isObject(model.structures[index])) model.structures[index] = { id: '', name: '', gamma: DEFAULT_STRUCTURE_GAMMA, polygon: [] };
  if (!Array.isArray(model.structures[index].polygon)) model.structures[index].polygon = [];
  return model.structures[index].polygon;
}

/**
 * Apply values { id, name, gamma } from the sketch editor to structure `index`.
 * Returns true if applied.
 */
export function applyStructureForm(model, index, form) {
  if (!Array.isArray(model.structures) || !isObject(model.structures[index])) return false;
  const st = model.structures[index];
  st.id = typeof form.id === 'string' ? form.id : '';
  st.name = typeof form.name === 'string' ? form.name : '';
  st.gamma = form.gamma;
  return true;
}

/**
 * Append DXF-imported polygons as new structures (SPEC_ETAPPE5 11.3):
 * free IDs B1, B2..., gamma = 25, name = layer name. Returns [{ index, id }].
 */
export function appendDxfStructures(model, items) {
  const created = [];
  for (const item of items) {
    const next = insertStructureAfter(model, -1);
    const st = model.structures[next.index];
    st.name = typeof item.layer === 'string' ? item.layer : '';
    st.polygon = item.points.map(([x, z]) => [x, z]);
    created.push(next);
  }
  return created;
}

/**
 * Parse tabular clipboard text into [x, z] points (SPEC_ETAPPE5 11.1).
 * Recognises multi-line pastes or single-line two-column pastes (tab, semicolon, or whitespace
 * separated; numbers follow parseNumber: dot or comma). Returns null for ordinary single-cell text
 * so normal input pasting keeps working.
 */
export function parsePointPaste(text) {
  if (typeof text !== 'string') return null;
  const lines = text.replace(/\r\n?/g, '\n').split('\n').map((l) => l.trim()).filter(Boolean);
  if (lines.length === 0) return null;
  const splitLine = (line) => {
    if (line.includes('\t')) return line.split('\t').map((s) => s.trim()).filter(Boolean);
    if (line.includes(';')) return line.split(';').map((s) => s.trim()).filter(Boolean);
    return line.split(/\s+/).filter(Boolean);
  };
  // Single line with a single token -> let normal input paste handle it
  if (lines.length === 1 && splitLine(lines[0]).length < 2) return null;
  const points = [];
  for (const line of lines) {
    const parts = splitLine(line);
    if (parts.length < 2) return null;
    const x = parseNumber(parts[0]);
    const z = parseNumber(parts[1]);
    if (!x.ok || !z.ok || x.value === null || z.value === null) return null;
    points.push([x.value, z.value]);
  }
  return points.length > 0 ? points : null;
}
