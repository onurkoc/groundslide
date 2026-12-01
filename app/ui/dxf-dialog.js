// Dialog "From DXF ..." for importing structure polygons (SPEC_ETAPPE5 11.3).
// Modeled on RockWedge/app/ui/dxf-dialog.js: lists all closed polylines with layer,
// corner count (after <= 5 deg arc division), area and small SVG preview; multiple lines
// can be checked, unit m (default) or mm (/ 1000), position as in file with shift Delta x, Delta z [m].

import { translate } from '../lib/i18n.js';
import { parseDxf, decodeDxfBytes, placePolygon, previewPath } from '../lib/dxf.js';
import { parseNumber, formatCoordinate } from '../lib/numbers.js';
import { h } from './widgets.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const PREVIEW = { width: 72, height: 48 };

/**
 * getLang   current language
 * onApply   (items) append chosen [{ layer, points }] as new structures (one undo step)
 */
export function createDxfDialog({ getLang, onApply }) {
  const t = (key, params) => translate(getLang(), key, params);
  const dialog = h('dialog', { class: 'dxf-dialog', 'aria-labelledby': 'dxf-title' });
  document.body.append(dialog);

  let state = freshState();

  function freshState() {
    return { lines: [], code: null, selected: new Set(), unit: 'm', dxText: '0', dzText: '0', dxBad: false, dzBad: false, fileName: '' };
  }

  const areaInM2 = (line) => line.area * (state.unit === 'mm' ? 1e-6 : 1);

  function preview(line) {
    const svg = document.createElementNS(SVG_NS, 'svg');
    svg.setAttribute('class', 'dxf-preview');
    svg.setAttribute('width', String(PREVIEW.width));
    svg.setAttribute('height', String(PREVIEW.height));
    svg.setAttribute('viewBox', `0 0 ${PREVIEW.width} ${PREVIEW.height}`);
    svg.setAttribute('role', 'img');
    svg.setAttribute('aria-label', t('ui.dxf.preview'));
    const path = document.createElementNS(SVG_NS, 'path');
    path.setAttribute('d', previewPath(line.points, PREVIEW.width, PREVIEW.height));
    svg.append(path);
    return svg;
  }

  function radio(name, value, label, checked, onChange) {
    const input = h('input', { type: 'radio', name, value, 'data-value': value });
    input.checked = checked;
    input.addEventListener('change', () => { if (input.checked) onChange(value); });
    return h('label', { class: 'dxf-choice' }, [input, h('span', { text: label })]);
  }

  function loadParsed(parsed, fileName) {
    const lines = parsed.ok ? parsed.lines : [];
    // open question (order 33): all matching polylines start checked when a DXF file is loaded so single- and multi-structure imports work immediately
    state = {
      ...state,
      fileName,
      lines,
      code: parsed.ok ? null : parsed.code,
      selected: new Set(lines.map((_, i) => i)),
      dxBad: false,
      dzBad: false,
    };
    render();
  }

  async function readFile(file) {
    const text = decodeDxfBytes(new Uint8Array(await file.arrayBuffer()));
    loadParsed(parseDxf(text), file.name);
  }

  function shiftField(key, labelText, textVal, isBad, onText) {
    const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false', 'data-shift': key });
    input.value = textVal;
    if (isBad) input.setAttribute('aria-invalid', 'true');
    input.addEventListener('input', () => {
      onText(input.value);
      const wrap = input.closest('.field');
      if (wrap && wrap.classList.contains('is-invalid')) {
        wrap.classList.remove('is-invalid');
        input.removeAttribute('aria-invalid');
        const err = wrap.querySelector('.field-error');
        if (err) { err.hidden = true; err.textContent = ''; }
      }
    });
    return h('div', { class: isBad ? 'field is-invalid' : 'field' }, [
      h('label', { text: labelText }),
      h('div', { class: 'field-control' }, [input, h('span', { class: 'field-unit', text: 'm' })]),
      h('span', { class: 'field-error', hidden: !isBad, text: isBad ? t('APP_NUMBER_INVALID') : '' }),
    ]);
  }

  function render() {
    const fileInput = h('input', { type: 'file', accept: '.dxf,.DXF', 'data-action': 'dxf-file', 'aria-label': t('ui.dxf.file') });
    fileInput.addEventListener('change', () => { if (fileInput.files && fileInput.files[0]) readFile(fileInput.files[0]); });

    const has = state.lines.length > 0;
    const rows = state.lines.map((line, i) => {
      const checked = state.selected.has(i);
      const cb = h('input', { type: 'checkbox', 'data-line-check': String(i), 'aria-label': `${line.layer} #${i + 1}` });
      cb.checked = checked;
      cb.addEventListener('change', () => {
        if (cb.checked) state.selected.add(i);
        else state.selected.delete(i);
        render();
      });
      return h('tr', { 'data-line': String(i), class: checked ? 'is-selected' : null }, [
        h('td', {}, [cb]),
        h('th', { scope: 'row', text: line.layer }),
        h('td', { class: 'num', text: String(line.corners) }),
        h('td', { class: 'num', text: `${formatCoordinate(areaInM2(line))} m²` }),
        h('td', {}, [preview(line)]),
      ]);
    });

    const canApply = has && state.selected.size > 0;

    dialog.replaceChildren(
      h('form', { method: 'dialog', class: 'dxf-form', onSubmit: (e) => e.preventDefault() }, [
        h('h2', { id: 'dxf-title', text: t('ui.dxf.title') }),
        h('div', { class: 'field' }, [
          h('label', { text: t('ui.dxf.file') }),
          fileInput,
          state.fileName ? h('span', { class: 'hint', 'data-role': 'file-name', text: state.fileName }) : null,
        ]),
        state.code ? h('p', { class: 'notice notice-error', 'data-error': state.code }, [
          h('span', { class: 'code', text: state.code }), ' ',
          h('span', { class: 'notice-text', text: t(state.code) }),
        ]) : null,
        !has && !state.code ? h('p', { class: 'hint', text: t('ui.dxf.chooseHint') }) : null,
        has ? h('div', { class: 'table-wrap' }, [
          h('table', { class: 'compact dxf-table', 'aria-label': t('ui.dxf.lines') }, [
            h('thead', {}, [h('tr', {}, [
              h('th', { class: 'visually-hidden', text: t('ui.dxf.select') }),
              h('th', { text: t('ui.dxf.layer'), scope: 'col' }),
              h('th', { class: 'num', text: t('ui.dxf.corners'), scope: 'col' }),
              h('th', { class: 'num', text: t('ui.dxf.area'), scope: 'col' }),
              h('th', { text: t('ui.dxf.preview'), scope: 'col' }),
            ])]),
            h('tbody', {}, rows),
          ]),
        ]) : null,
        has ? h('fieldset', { class: 'dxf-group', 'data-group': 'unit' }, [
          h('legend', { text: t('ui.dxf.unit') }),
          radio('dxf-unit', 'm', 'm', state.unit === 'm', (v) => { state.unit = v; render(); }),
          radio('dxf-unit', 'mm', t('ui.dxf.unitMm'), state.unit === 'mm', (v) => { state.unit = v; render(); }),
        ]) : null,
        has ? h('fieldset', { class: 'grid-fields', 'data-group': 'shift' }, [
          h('legend', { text: t('ui.dxf.position') }),
          shiftField('dx', 'Δx', state.dxText, state.dxBad, (v) => { state.dxText = v; state.dxBad = false; }),
          shiftField('dz', 'Δz', state.dzText, state.dzBad, (v) => { state.dzText = v; state.dzBad = false; }),
          h('p', { class: 'hint', text: t('ui.dxf.positionHint') }),
        ]) : null,
        h('div', { class: 'dialog-actions' }, [
          h('button', { type: 'button', class: 'btn', 'data-action': 'cancel', text: t('ui.dxf.cancel'), onClick: () => dialog.close() }),
          h('button', { type: 'button', class: 'btn btn-primary', 'data-action': 'apply', text: t('ui.dxf.apply'), disabled: !canApply, onClick: apply }),
        ]),
      ]),
    );
  }

  function apply() {
    if (state.selected.size === 0) return;
    const pdx = parseNumber(state.dxText);
    const pdz = parseNumber(state.dzText);
    state.dxBad = !pdx.ok;
    state.dzBad = !pdz.ok;
    if (state.dxBad || state.dzBad) {
      render();
      const firstBad = dialog.querySelector('input[aria-invalid="true"]');
      if (firstBad) firstBad.focus();
      return;
    }
    const dx = pdx.value ?? 0;
    const dz = pdz.value ?? 0;
    const items = state.lines
      .filter((_, i) => state.selected.has(i))
      .map((line) => ({ layer: line.layer, points: placePolygon(line.points, { unit: state.unit, dx, dz }) }));
    dialog.close();
    onApply(items);
  }

  return {
    open() {
      state = freshState();
      render();
      dialog.showModal();
    },
    /** Load DXF text directly (useful for automated checks and screenshots). */
    loadText(text, name = 'test.dxf') {
      loadParsed(parseDxf(text), name);
    },
    /** Re-render if the language changed while open. */
    refresh() {
      if (dialog.open) render();
    },
  };
}
