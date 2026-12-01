// Input area Structures (SPEC_ETAPPE5 11.1, 26): one block per structure with ID, name,
// unit weight gamma_B, point table (x, z), and optional sliding check (`wall`, Teil C).

import { h, textField, numberField, selectField, numberInput, textInput, selectInput, checkbox, iconButton } from './widgets.js';
import { pointTable } from './sections-model.js';
import { editableTable } from './table.js';
import { setText, setNumber } from '../lib/edit.js';
import { insertStructureAfter, deleteStructure, structurePolygon } from '../lib/structures-edit.js';
import {
  WALL_EARTH_PRESSURE_MODES, WALL_SOLE_MODES, WALL_FACTOR_KEYS, WALL_FACTOR_SYMBOLS,
  WALL_EXTRA_KINDS, WALL_EXTRA_TYPES, WALL_EXTRA_EFFECTS,
  wallFactorPlaceholder, hasWall, wallEarthPressure, wallSoleMode, wallPassiveOn,
  setWallEnabled, setWallEarthPressure, setWallDelta, setWallSoleMode, setWallSoleRatio,
  setWallSoleDelta, setWallSoleCohesion, setWallPassiveEnabled, setWallPassiveField,
  setWallFactor, insertWallExtraAfter, deleteWallExtra, setWallExtraKind,
  setWallExtraNumber, setWallExtraField,
} from '../lib/wall-edit.js';

const isObject = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
const listOf = (value) => (Array.isArray(value) ? value : []);

/** Wall sliding check block inside one structure card (SPEC_ETAPPE5 26, 20 to 22). */
function buildWallBlock(ctx, st, i) {
  const scope = ['structures'];
  const basePath = `structures[${i}].wall`;
  const on = hasWall(st);

  const toggle = checkbox({
    label: ctx.t('ui.wall.enable'),
    checked: on,
    path: `${basePath}:switch`,
    onChange: (checked) => ctx.edit((m) => setWallEnabled(m, i, checked, ctx.stash), {
      structural: true,
      scope,
      clearInvalid: [`${basePath}`],
      focus: [`${basePath}:switch`],
    }),
  });

  if (!on) {
    return h('div', { class: 'wall-section' }, [toggle]);
  }

  const w = st.wall;
  // malformed non-object `wall` from a hand-edited file: still expose the block so E_WALL_INVALID is visible
  if (!isObject(w)) {
    return h('div', { class: 'wall-section' }, [
      toggle,
      h('div', { class: 'wall-block', 'data-path': basePath }, [
        h('span', { class: 'field-error', hidden: true }),
      ]),
    ]);
  }

  const epMode = wallEarthPressure(w);
  const deltaPlaceholder = epMode === 'atRest'
    ? ctx.t('ui.wall.deltaPlaceholderAtRest')
    : epMode === 'increasedActive'
      ? ctx.t('ui.wall.deltaPlaceholderBeta')
      : ctx.t('ui.wall.deltaPlaceholderActive');
  const deltaReadonly = epMode === 'atRest' && w.deltaWall === undefined;

  const epSelect = selectField(ctx, {
    label: ctx.t('ui.wall.earthPressure'),
    path: `${basePath}.earthPressure`,
    options: WALL_EARTH_PRESSURE_MODES.map((m) => ({ value: m, label: ctx.t(`ui.wall.ep.${m}`) })),
    value: epMode,
    onChange: (v) => ctx.edit((m) => setWallEarthPressure(m, i, v, ctx.stash), {
      structural: true,
      scope,
      clearInvalid: [`${basePath}.deltaWall`],
      focus: [`${basePath}.earthPressure`],
    }),
  });

  const deltaField = numberField(ctx, {
    label: ctx.t('ui.wall.deltaWall'),
    unit: '°',
    path: `${basePath}.deltaWall`,
    placeholder: deltaPlaceholder,
    readonly: deltaReadonly,
    get: (m) => m.structures?.[i]?.wall?.deltaWall,
    set: (m, p) => setWallDelta(m, i, p),
  });

  // ---- sole friction (SPEC 22.3) ----
  const soleMode = wallSoleMode(w);
  const soleParts = [
    selectField(ctx, {
      label: ctx.t('ui.wall.soleFriction'),
      path: `${basePath}.soleFriction.roughness`,
      options: WALL_SOLE_MODES.map((m) => ({ value: m, label: ctx.t(`ui.wall.sole.${m}`) })),
      value: soleMode,
      onChange: (v) => ctx.edit((m) => setWallSoleMode(m, i, v, ctx.stash), {
        structural: true,
        scope,
        clearInvalid: [`${basePath}.soleFriction`],
        focus: [v === 'smooth' ? `${basePath}.soleFriction.ratio` : v === 'delta' ? `${basePath}.soleFriction.delta` : `${basePath}.soleFriction.roughness`],
      }),
    }),
  ];
  if (soleMode === 'smooth') {
    soleParts.push(
      numberField(ctx, {
        label: ctx.t('ui.wall.soleRatio'),
        path: `${basePath}.soleFriction.ratio`,
        placeholder: '0.5 … 0.66',
        get: (m) => m.structures?.[i]?.wall?.soleFriction?.ratio,
        set: (m, p) => setWallSoleRatio(m, i, p),
      }),
      h('p', { class: 'hint', text: ctx.t('ui.wall.soleRatioHint') }),
    );
  } else if (soleMode === 'delta') {
    soleParts.push(
      numberField(ctx, {
        label: ctx.t('ui.wall.soleDelta'),
        unit: '°',
        path: `${basePath}.soleFriction.delta`,
        get: (m) => m.structures?.[i]?.wall?.soleFriction?.delta,
        set: (m, p) => setWallSoleDelta(m, i, p),
      }),
    );
  }
  soleParts.push(h('span', { class: 'field-error', hidden: true }));
  const soleGroup = h('div', { class: 'wall-group', 'data-path': `${basePath}.soleFriction` }, soleParts);

  const cohesionCheck = checkbox({
    label: ctx.t('ui.wall.soleCohesion'),
    checked: w.soleCohesion === true,
    path: `${basePath}.soleCohesion`,
    onChange: (checked) => ctx.edit((m) => setWallSoleCohesion(m, i, checked)),
  });

  // ---- passive earth resistance (SPEC 20.7) ----
  const passiveOn = wallPassiveOn(w);
  const passiveParts = [
    checkbox({
      label: ctx.t('ui.wall.passiveOn'),
      checked: passiveOn,
      path: `${basePath}.passive.on`,
      onChange: (checked) => ctx.edit((m) => setWallPassiveEnabled(m, i, checked, ctx.stash), {
        structural: true,
        scope,
        clearInvalid: [`${basePath}.passive`],
        focus: [checked ? `${basePath}.passive.Kph` : `${basePath}.passive.on`],
      }),
    }),
  ];
  if (passiveOn) {
    passiveParts.push(
      h('div', { class: 'grid-fields' }, [
        numberField(ctx, {
          label: ctx.t('ui.wall.passiveEta'),
          path: `${basePath}.passive.eta`,
          placeholder: '1.0',
          get: (m) => m.structures?.[i]?.wall?.passive?.eta,
          set: (m, p) => setWallPassiveField(m, i, 'eta', p),
        }),
        numberField(ctx, {
          label: ctx.t('ui.wall.passiveDeltaA'),
          unit: 'm',
          path: `${basePath}.passive.deltaA`,
          placeholder: ctx.t('ui.wall.passiveDeltaAPlaceholder'),
          get: (m) => m.structures?.[i]?.wall?.passive?.deltaA,
          set: (m, p) => setWallPassiveField(m, i, 'deltaA', p),
        }),
        numberField(ctx, {
          label: ctx.t('ui.wall.passiveKph'),
          path: `${basePath}.passive.Kph`,
          get: (m) => m.structures?.[i]?.wall?.passive?.Kph,
          set: (m, p) => setWallPassiveField(m, i, 'Kph', p),
        }),
        h('p', { class: 'hint', text: ctx.t('ui.wall.passiveKphHint') }),
      ]),
    );
  }
  passiveParts.push(h('span', { class: 'field-error', hidden: true }));
  const passiveGroup = h('div', { class: 'wall-group', 'data-path': `${basePath}.passive` }, passiveParts);

  // ---- extra loads table (SPEC 21.2) ----
  const extraBlock = buildWallExtraTable(ctx, w, i, basePath);

  // ---- GZ Typ 2 factors, collapsible (SPEC 21.3, 26) ----
  const factorsOpenSet = ctx.stash.wallFactorsOpen instanceof Set ? ctx.stash.wallFactorsOpen : (ctx.stash.wallFactorsOpen = new Set());
  const factorsKey = `${i}`;
  const hasFactorError = ctx.errors().some((e) => String(e.path).startsWith(`${basePath}.factors`));
  const factorsDetails = h('details', {
    class: 'wall-factors',
    'data-path': `${basePath}.factors`,
    open: factorsOpenSet.has(factorsKey) || hasFactorError,
    onToggle: (e) => {
      if (e.currentTarget.open) factorsOpenSet.add(factorsKey);
      else factorsOpenSet.delete(factorsKey);
    },
  }, [
    h('summary', { text: ctx.t('ui.wall.factorsTitle') }),
    h('p', { class: 'hint', text: ctx.t('ui.wall.factorsHint') }),
    h('div', { class: 'grid-fields' }, WALL_FACTOR_KEYS.map((key) => numberField(ctx, {
      label: `${ctx.t(`ui.wall.factor.${key}`)} (${WALL_FACTOR_SYMBOLS[key]})`,
      path: `${basePath}.factors.${key}`,
      placeholder: wallFactorPlaceholder(key),
      get: (m) => m.structures?.[i]?.wall?.factors?.[key],
      set: (m, p) => setWallFactor(m, i, key, p),
    }))),
    h('span', { class: 'field-error', hidden: true }),
  ]);

  return h('div', { class: 'wall-section' }, [
    toggle,
    h('div', { class: 'wall-block', 'data-path': basePath }, [
      h('span', { class: 'field-error', hidden: true }),
      h('div', { class: 'grid-fields' }, [epSelect, deltaField]),
      soleGroup,
      cohesionCheck,
      passiveGroup,
      extraBlock,
      factorsDetails,
    ]),
  ]);
}

/** Editable table of extra loads (`wall.extraLoads`, SPEC_ETAPPE5 21.2). */
function buildWallExtraTable(ctx, w, i, basePath) {
  const scope = ['structures'];
  const list = listOf(w.extraLoads);
  const path = `${basePath}.extraLoads`;
  const hasForce = list.some((ld) => !isObject(ld) || ld.kind !== 'pressure');
  const hasPressure = list.some((ld) => isObject(ld) && ld.kind === 'pressure');
  const showForceCols = hasForce || !hasPressure;
  const showPressureCols = hasPressure;

  const columns = [
    { label: ctx.t('ui.wall.extra.kind'), cls: 'col-choice' },
    ...(showForceCols ? [
      { label: 'F_x (kN/m)', num: true },
      { label: 'F_z (kN/m)', num: true },
      { label: 'x (m)', num: true },
      { label: 'z (m)', num: true },
    ] : []),
    ...(showPressureCols ? [
      { label: 'z_1 (m)', num: true },
      { label: 'z_2 (m)', num: true },
      { label: 'e_1 (kPa)', num: true },
      { label: 'e_2 (kPa)', num: true },
    ] : []),
    { label: ctx.t('ui.col.type'), cls: 'col-choice' },
    { label: ctx.t('ui.wall.extra.effect'), cls: 'col-choice' },
    { label: ctx.t('ui.col.name') },
  ];

  const num = (j, key, label) => numberInput(ctx, {
    path: `${path}[${j}].${key}`,
    ariaLabel: `${label} ${j + 1}`,
    get: (m) => m.structures?.[i]?.wall?.extraLoads?.[j]?.[key],
    set: (m, p) => setWallExtraNumber(m, i, j, key, p),
  });

  const table = editableTable(ctx, {
    path,
    ariaLabel: ctx.t('ui.wall.extraLoads'),
    columns,
    count: list.length,
    rowPath: (j) => `${path}[${j}]`,
    cells: (j) => {
      const ld = isObject(list[j]) ? list[j] : {};
      const kind = ld.kind === 'pressure' ? 'pressure' : 'force';
      const isForce = kind === 'force';
      return [
        selectInput(ctx, {
          path: `${path}[${j}].kind`,
          ariaLabel: `${ctx.t('ui.wall.extra.kind')} ${j + 1}`,
          options: WALL_EXTRA_KINDS.map((k) => ({ value: k, label: ctx.t(`ui.wall.extra.kind.${k}`) })),
          value: ld.kind ?? 'force',
          onChange: (v) => ctx.edit((m) => setWallExtraKind(m, i, j, v), {
            structural: true,
            scope,
            clearInvalid: [`${path}[${j}]`],
            focus: [`${path}[${j}].kind`],
          }),
        }),
        ...(showForceCols ? (isForce
          ? [num(j, 'Fx', 'Fx'), num(j, 'Fz', 'Fz'), num(j, 'x', 'x'), num(j, 'z', 'z')]
          : [null, null, null, null]) : []),
        ...(showPressureCols ? (!isForce
          ? [num(j, 'z1', 'z1'), num(j, 'z2', 'z2'), num(j, 'e1', 'e1'), num(j, 'e2', 'e2')]
          : [null, null, null, null]) : []),
        selectInput(ctx, {
          path: `${path}[${j}].type`,
          ariaLabel: `${ctx.t('ui.col.type')} ${j + 1}`,
          options: WALL_EXTRA_TYPES.map((tp) => ({ value: tp, label: tp })),
          value: ld.type,
          onChange: (v) => ctx.edit((m) => setWallExtraField(m, i, j, 'type', v)),
        }),
        selectInput(ctx, {
          path: `${path}[${j}].effect`,
          ariaLabel: `${ctx.t('ui.wall.extra.effect')} ${j + 1}`,
          options: WALL_EXTRA_EFFECTS.map((ef) => ({ value: ef, label: ctx.t(`ui.wall.extra.effect.${ef}`) })),
          value: ld.effect,
          onChange: (v) => ctx.edit((m) => setWallExtraField(m, i, j, 'effect', v)),
        }),
        textInput(ctx, {
          path: `${path}[${j}].name`,
          ariaLabel: `${ctx.t('ui.col.name')} ${j + 1}`,
          get: (m) => (typeof m.structures?.[i]?.wall?.extraLoads?.[j]?.name === 'string' ? m.structures[i].wall.extraLoads[j].name : ''),
          set: (m, v) => setWallExtraField(m, i, j, 'name', v),
        }),
      ];
    },
    onInsert: (j) => {
      let at = 0;
      ctx.edit((m) => { at = insertWallExtraAfter(m, i, j); }, {
        structural: true,
        scope,
        clearInvalid: [`${path}[`],
        focus: () => [`${path}[${at}].Fx`],
      });
    },
    onDelete: (j) => ctx.edit((m) => deleteWallExtra(m, i, j), {
      structural: true,
      scope,
      clearInvalid: [`${path}[`],
      focus: [`${path}[${Math.min(j, list.length - 2)}].kind`, `${path}:add`],
    }),
    addLabel: ctx.t('ui.table.add'),
  });

  return h('div', { class: 'wall-group' }, [
    h('p', { class: 'hint wall-group-title', text: ctx.t('ui.wall.extraLoads') }),
    table,
    h('p', { class: 'hint', text: ctx.t('ui.wall.extraHint') }),
  ]);
}

export function buildStructures(ctx) {
  const structures = listOf(ctx.model().structures);
  const scope = ['structures'];
  const cards = structures.map((st, i) => {
    const n = i + 1;
    const validObj = isObject(st);
    const idLabel = validObj && typeof st.id === 'string' && st.id.trim() !== '' ? st.id : `#${n}`;
    const head = h('div', { class: 'layer-head' }, [
      h('strong', { text: ctx.t('ui.struct.title', { id: idLabel }) }),
      h('span', { class: 'structure-head-spacer' }),
      iconButton({
        name: 'trash',
        label: ctx.t('ui.struct.delete', { id: idLabel }),
        danger: true,
        onClick: () => ctx.edit((m) => deleteStructure(m, i), {
          structural: true,
          scope,
          clearInvalid: ['structures['],
          focus: [`structures[${Math.min(i, structures.length - 2)}].id`, 'structures:add'],
        }),
      }),
    ]);

    if (!validObj) {
      return h('div', { class: 'layer structure', 'data-path': `structures[${i}]` }, [
        head,
        h('span', { class: 'field-error', hidden: true }),
      ]);
    }

    const meta = h('div', { class: 'structure-fields' }, [
      textField(ctx, {
        label: ctx.t('ui.col.id'),
        path: `structures[${i}].id`,
        get: (m) => (typeof m.structures?.[i]?.id === 'string' ? m.structures[i].id : ''),
        set: (m, v) => setText(m, ['structures', i, 'id'], v),
      }),
      textField(ctx, {
        label: ctx.t('ui.col.name'),
        path: `structures[${i}].name`,
        get: (m) => (typeof m.structures?.[i]?.name === 'string' ? m.structures[i].name : ''),
        set: (m, v) => setText(m, ['structures', i, 'name'], v),
      }),
      numberField(ctx, {
        label: ctx.t('ui.struct.gamma'),
        unit: 'kN/m³',
        path: `structures[${i}].gamma`,
        get: (m) => m.structures?.[i]?.gamma,
        set: (m, p) => setNumber(m, ['structures', i, 'gamma'], p),
      }),
    ]);

    const table = pointTable(ctx, {
      path: `structures[${i}].polygon`,
      section: 'structures',
      ariaLabel: `${ctx.t('ui.struct.polygon')} ${idLabel}`,
      read: (m) => m.structures?.[i]?.polygon,
      list: (m) => structurePolygon(m, i),
    });

    return h('div', { class: 'layer structure', 'data-path': `structures[${i}]` }, [
      head,
      meta,
      h('p', { class: 'hint', text: ctx.t('ui.struct.polygon') }),
      table,
      buildWallBlock(ctx, st, i),
      h('span', { class: 'field-error', hidden: true }),
    ]);
  });

  const add = h('button', {
    type: 'button',
    class: 'btn btn-small',
    'data-path': 'structures:add',
    onClick: () => {
      let created;
      ctx.edit((m) => { created = insertStructureAfter(m, -1); }, {
        structural: true,
        scope,
        clearInvalid: ['structures['],
        focus: () => [`structures[${created.index}].id`],
      });
    },
  }, [h('span', { text: `+ ${ctx.t('ui.struct.add')}` })]);

  const fromDxf = h('button', {
    type: 'button',
    class: 'btn btn-small',
    'data-path': 'structures:dxf',
    onClick: () => ctx.onImportDxf && ctx.onImportDxf(),
  }, [h('span', { text: ctx.t('ui.dxf.button') })]);

  return [
    h('div', { class: 'layers structures', 'data-path': 'structures' }, [
      ...cards,
      h('span', { class: 'field-error', hidden: true }),
    ]),
    h('div', { class: 'table-actions' }, [add, fromDxf]),
  ];
}
