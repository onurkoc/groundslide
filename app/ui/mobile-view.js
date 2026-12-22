// One view at a time on narrow screens: input, graphic or result. The choice is the attribute data-view of the layout;
// style.css uses it only below 900 px, so nothing changes on a wide screen.

/**
 * layout: the element that holds input and output; list: the three buttons; tabs: the tabs of the output (ui/tabs.js);
 * resultTab: id of the tab that shows the result, every other tab counts as graphic.
 */
export function createMobileView({ layout, list, tabs, resultTab }) {
  const buttons = [...list.querySelectorAll('[data-view-choice]')];
  let graphicTab = tabs.current;
  const viewOfTab = () => (tabs.current === resultTab ? 'result' : 'graphic');

  function set(view) {
    layout.dataset.view = view;
    for (const b of buttons) b.setAttribute('aria-pressed', String(b.dataset.viewChoice === view));
  }

  list.addEventListener('click', (e) => {
    const button = e.target.closest('[data-view-choice]');
    if (!button) return;
    const view = button.dataset.viewChoice;
    if (view === 'result') tabs.select(resultTab);
    if (view === 'graphic') tabs.select(graphicTab);
    set(view);
  });
  set(viewOfTab());

  return {
    /** The tab of the output changed. */
    tabChanged(id) {
      if (id !== resultTab) graphicTab = id;
      if (layout.dataset.view !== 'input') set(viewOfTab());
    },
    /** A field of the input is shown (jump from a message). */
    showInput: () => set('input'),
    /** Leave the input for the open tab of the output (new model, run); an open graphic or result stays. */
    leaveInput() {
      if (layout.dataset.view === 'input') set(viewOfTab());
    },
  };
}
