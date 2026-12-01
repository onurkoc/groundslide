// Input field of a structure in the sketch (SPEC_ETAPPE5 12, double click inside the polygon
// or after drawing a new structure): ID, Name and unit weight gamma_B [kN/m^3].
// Enter takes the values over (one step of the history, done by the caller); Esc or a click
// beside it discards them. Numbers follow SPEC_ETAPPE2 5.3 (point or comma).

import { parseNumber, formatNumber } from '../lib/numbers.js';
import { translate } from '../lib/i18n.js';
import { h } from './widgets.js';

/**
 * host            element the field is placed in (position: relative); `anchor` { x, y } in px
 * structure       the structure object in the model (read only here)
 * lang            language of the texts
 * onApply(form)   Enter with a readable gamma: { id, name, gamma }
 * onClose()       the field is gone
 * Returns { close() }.
 */
export function openStructureEditor({ host, anchor, structure, lang, onApply, onClose }) {
  const t = (key, params) => translate(lang, key, params);
  let closed = false;

  const makeText = (value) => {
    const input = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false' });
    input.value = typeof value === 'string' ? value : '';
    return input;
  };
  const makeNumber = (value) => {
    const input = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', spellcheck: 'false' });
    input.value = formatNumber(value);
    return input;
  };

  function mark(input, error, bad) {
    input.classList.toggle('is-invalid', bad);
    if (bad) input.setAttribute('aria-invalid', 'true');
    else input.removeAttribute('aria-invalid');
    error.hidden = !bad;
    error.textContent = bad ? t('APP_NUMBER_INVALID') : '';
  }

  const row = (name, control, unit = '') => {
    const error = h('span', { class: 'node-editor-error', hidden: true });
    const el = h('div', { class: 'node-editor-row support-editor-row' }, [
      h('label', { class: 'node-editor-label' }, [
        h('span', { class: 'support-editor-key', text: name }),
        control,
        h('span', { class: 'node-editor-unit', text: unit }),
      ]),
      error,
    ]);
    return { el, control, error };
  };

  const idInput = makeText(structure?.id);
  const nameInput = makeText(structure?.name);
  const gammaInput = makeNumber(structure?.gamma);
  const idRow = row(t('ui.col.id'), idInput);
  const nameRow = row(t('ui.col.name'), nameInput);
  const gammaRow = row(t('ui.struct.gamma'), gammaInput, 'kN/m³');
  gammaInput.addEventListener('input', () => mark(gammaInput, gammaRow.error, false));

  const box = h('form', { class: 'node-editor support-editor', role: 'dialog', 'aria-label': t('ui.struct.dialog'), novalidate: true }, [
    h('strong', { class: 'support-editor-title', text: t('ui.struct.dialog') }),
    h('div', { class: 'support-editor-fields' }, [idRow.el, nameRow.el, gammaRow.el]),
    h('p', { class: 'hint node-editor-hint', text: t('ui.edit.hint') }),
  ]);

  // what happens in the field stays in the field: no panning, zooming or key commands of the sketch
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'dblclick', 'click', 'wheel', 'keydown', 'keyup']) {
    box.addEventListener(type, (e) => { if (type !== 'keydown' || e.key !== 'Escape') e.stopPropagation(); });
  }

  function apply() {
    const parsed = parseNumber(gammaInput.value);
    if (!parsed.ok) {
      mark(gammaInput, gammaRow.error, true);
      gammaInput.focus();
      return;
    }
    mark(gammaInput, gammaRow.error, false);
    const form = { id: idInput.value, name: nameInput.value, gamma: parsed.value };
    finish();
    onApply(form);
  }

  box.addEventListener('submit', (e) => e.preventDefault());
  box.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      finish();
    } else if (e.key === 'Enter' && e.target.matches('input')) {
      e.preventDefault();
      apply();
    }
  });

  const outside = (e) => { if (!box.contains(e.target)) finish(); };
  document.addEventListener('pointerdown', outside, true);
  box.addEventListener('focusout', (e) => { if (e.relatedTarget && !box.contains(e.relatedTarget)) finish(); });

  function finish() {
    if (closed) return;
    closed = true;
    document.removeEventListener('pointerdown', outside, true);
    box.remove();
    onClose();
  }

  host.append(box);
  const width = box.offsetWidth;
  const height = box.offsetHeight;
  box.style.left = `${Math.max(4, Math.min(anchor.x + 12, host.clientWidth - width - 4))}px`;
  box.style.top = `${Math.max(4, Math.min(anchor.y + 12, host.clientHeight - height - 4))}px`;
  nameInput.focus();

  return { close: finish };
}
