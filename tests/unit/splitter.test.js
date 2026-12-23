// Width of the input panel (SPEC_ETAPPE2 1.3): the width that was chosen comes back when a window that was made narrow is wide again.

import test from 'node:test';
import assert from 'node:assert/strict';
import { initSplitter } from '../../app/ui/splitter.js';

/** The splitter with the few parts of the page that it uses. */
function setup(layoutWidth) {
  const listeners = {};
  const on = (name) => (type, f) => { listeners[`${name}:${type}`] = f; };
  const props = { '--input-width': '420px' };
  const attributes = {};
  const layout = { clientWidth: layoutWidth, style: { setProperty: (k, v) => { props[k] = v; } }, getBoundingClientRect: () => ({ left: 0 }) };
  const splitter = {
    addEventListener: on('splitter'), setAttribute: (k, v) => { attributes[k] = v; }, classList: { add() {}, remove() {} },
    setPointerCapture() {}, hasPointerCapture: () => true, releasePointerCapture() {},
  };
  globalThis.getComputedStyle = () => ({ getPropertyValue: (k) => props[k] });
  globalThis.window = { addEventListener: on('window') };
  initSplitter(splitter, layout);
  return {
    width: () => parseFloat(props['--input-width']),
    attributes,
    resize(w) { layout.clientWidth = w; listeners['window:resize'](); },
    drag: (x) => listeners['splitter:pointermove']({ clientX: x }),
    key: (key) => listeners['splitter:keydown']({ key, preventDefault() {} }),
    dblclick: () => listeners['splitter:dblclick'](),
  };
}

test('splitter: the default width comes back after a narrow window', () => {
  const s = setup(1440);
  assert.equal(s.width(), 420);
  s.resize(375);
  assert.equal(s.width(), 280); // as narrow as allowed
  s.resize(1440);
  assert.equal(s.width(), 420);
  assert.equal(s.attributes['aria-valuenow'], '420');
});

test('splitter: a width set by the user comes back, also over several steps', () => {
  const s = setup(1920);
  s.drag(700);
  for (const [w, expected] of [[1000, 680], [800, 480], [600, 280], [900, 580], [1920, 700]]) {
    s.resize(w);
    assert.equal(s.width(), expected, `window ${w}`);
  }
});

test('splitter: a width set in the narrow window is the new choice; keys start from the visible width', () => {
  const s = setup(1440);
  s.resize(700); // at most 380
  assert.equal(s.width(), 380);
  s.key('ArrowLeft');
  assert.equal(s.width(), 364);
  s.resize(1440);
  assert.equal(s.width(), 364);
  s.key('Home');
  assert.equal(s.width(), 280);
  s.dblclick();
  assert.equal(s.width(), 420);
  s.drag(5000);
  assert.equal(s.width(), 1120); // the output keeps its minimum
});
