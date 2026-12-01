// Tab "Wall" ("Mauer") of the result (SPEC_ETAPPE5 26, order 36): per wall with `wall` check,
// shows the force list (with copy as TSV), base joint & sliding verification summary, verdict,
// invalid code and warnings with translated text.

import { translate } from '../lib/i18n.js';
import { wallsView } from '../lib/wall-result.js';
import { copyText } from './result-slices.js';
import { h, icon } from './widgets.js';

let copiedTimer = null;

/** Render the Wall result tab into `panel`. */
export function renderWallResult(panel, { result, model, lang }) {
  const t = (key, params) => translate(lang, key, params);
  if (!result) {
    panel.replaceChildren(h('p', { class: 'hint', text: t('ui.result.none') }));
    return;
  }
  const walls = wallsView({ result, model, t });
  if (!walls.length) {
    panel.replaceChildren(h('p', { class: 'hint', text: t('ui.wallres.none') }));
    return;
  }
  panel.replaceChildren(...walls.map((w) => wallCard(w, t)));
}

function wallCard(w, t) {
  const heading = w.name ? `${w.id} – ${w.name}` : w.id;
  const parts = [
    h('div', { class: 'wall-res-head' }, [
      h('h3', { text: heading }),
      w.summary.verdict
        ? h('span', { class: `verdict ${w.summary.verdict.ok ? 'verdict-ok' : 'verdict-fail'}`, text: w.summary.verdict.text })
        : null,
    ]),
  ];

  if (w.earthPressureText) {
    parts.push(h('p', { class: 'hint num', text: t('ui.wallres.approach', { mode: w.earthPressureText, beta: w.betaText }) }));
  }

  if (w.issue) {
    parts.push(h('ul', { class: 'messages-list' }, [
      h('li', { class: 'notice notice-error' }, [
        h('span', { class: 'code', text: w.issue.code }),
        h('span', { class: 'notice-text', text: w.issue.text }),
      ]),
    ]));
  }

  // ---- Force list (SPEC 23, 26) ----
  if (w.forces) {
    const status = h('span', { class: 'hint copy-status', role: 'status' });
    const copy = h('button', {
      type: 'button',
      class: 'btn btn-small',
      onClick: async () => {
        const ok = await copyText(w.forces.copy);
        status.textContent = t(ok ? 'ui.slices.copied' : 'ui.slices.copyFailed');
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => { status.textContent = ''; }, 4000);
      },
    }, [icon('copy'), h('span', { text: t('ui.slices.copy') })]);

    parts.push(
      h('div', { class: 'result-section' }, [
        h('h4', { text: t('ui.wallres.forces') }),
        h('div', { class: 'table-actions' }, [copy, status, h('span', { class: 'hint', text: t('ui.wallres.signHint') })]),
        h('div', { class: 'table-wrap result-table' }, [
          h('table', { class: 'compact', 'aria-label': `${t('ui.wallres.forces')} ${w.id}` }, [
            h('thead', {}, [h('tr', {}, w.forces.head.map((text, idx) => h('th', { scope: 'col', class: w.forces.numeric[idx] ? 'num' : '', text })))]),
            h('tbody', {}, w.forces.rows.map((row) => h('tr', {}, row.map((text, idx) => h('td', { class: w.forces.numeric[idx] ? 'num' : '', text }))))),
          ]),
        ]),
      ]),
    );
  }

  // ---- Characteristic horizontal pressure table (SPEC 26a.3) ----
  if (w.pressure) {
    const pStatus = h('span', { class: 'hint copy-status', role: 'status' });
    const pCopy = h('button', {
      type: 'button',
      class: 'btn btn-small',
      onClick: async () => {
        const ok = await copyText(w.pressure.copy);
        pStatus.textContent = t(ok ? 'ui.slices.copied' : 'ui.slices.copyFailed');
        clearTimeout(copiedTimer);
        copiedTimer = setTimeout(() => { pStatus.textContent = ''; }, 4000);
      },
    }, [icon('copy'), h('span', { text: t('ui.slices.copy') })]);

    parts.push(
      h('div', { class: 'result-section wall-pressure-section' }, [
        h('h4', { text: t('ui.wallres.pressureTitle') }),
        h('div', { class: 'table-actions' }, [pCopy, pStatus]),
        h('div', { class: 'table-wrap result-table' }, [
          h('table', { class: 'compact', 'aria-label': `${t('ui.wallres.pressureTitle')} ${w.id}` }, [
            h('thead', {}, [h('tr', {}, w.pressure.head.map((text, idx) => h('th', { scope: 'col', class: w.pressure.numeric[idx] ? 'num' : '', text })))]),
            h('tbody', {}, w.pressure.rows.map((row) => h('tr', {}, row.map((text, idx) => h('td', { class: w.pressure.numeric[idx] ? 'num' : '', text }))))),
          ]),
        ]),
      ]),
    );
  }

  // ---- Base joint & sliding verification ----
  const dl = h('dl', { class: 'wall-summary' });
  for (const entry of w.summary.entries) {
    dl.append(h('dt', { text: entry.label }), h('dd', { class: 'num', text: entry.value }));
  }
  if (w.summary.verdict) {
    dl.append(
      h('dt', { text: t('ui.col.verdict') }),
      h('dd', {}, [h('span', { class: `verdict ${w.summary.verdict.ok ? 'verdict-ok' : 'verdict-fail'}`, text: w.summary.verdict.text })]),
    );
  }
  parts.push(
    h('div', { class: 'result-section' }, [
      h('h4', { text: t('ui.wallres.verification') }),
      dl,
    ]),
  );

  // ---- Earth pressure coefficients K_h per layer ----
  if (w.kh) {
    parts.push(
      h('details', { class: 'wall-kh-details' }, [
        h('summary', { text: t('ui.wallres.khTitle') }),
        h('div', { class: 'table-wrap result-table' }, [
          h('table', { class: 'compact', 'aria-label': `${t('ui.wallres.khTitle')} ${w.id}` }, [
            h('thead', {}, [h('tr', {}, w.kh.head.map((text, idx) => h('th', { scope: 'col', class: w.kh.numeric[idx] ? 'num' : '', text })))]),
            h('tbody', {}, w.kh.rows.map((row) => h('tr', {}, row.map((text, idx) => h('td', { class: w.kh.numeric[idx] ? 'num' : '', text }))))),
          ]),
        ]),
      ]),
    );
  }

  // ---- Warnings ----
  if (w.warnings.length) {
    parts.push(
      h('div', { class: 'result-section' }, [
        h('h4', { text: t('ui.warnings.title') }),
        h('ul', { class: 'messages-list' }, w.warnings.map((item) => h('li', { class: 'notice notice-warn' }, [
          h('span', { class: 'code', text: item.code }),
          h('span', { class: 'notice-text', text: item.text }),
        ]))),
      ]),
    );
  }

  return h('section', { class: 'wall-result-card', 'data-wall-id': w.id }, parts);
}
