// Order 35 (SPEC_ETAPPE5 Teil C): retaining wall sliding verification in the base joint (GZ Typ 2).
// Covers SPEC_ETAPPE5 25.1 items 1-6 and Auftrag 35 section 6 items 1-7 + 5a.

import test from 'node:test';
import assert from 'node:assert/strict';
import { ModelError, analyze, analyzeWall, validateModel } from '../../core/index.js';
import { earthPressureK0h, earthPressureKah, earthPressureKh } from '../../core/wall/earth-pressure.js';
import { loadBenchmark, near } from './helpers.js';

const DEG = Math.PI / 180;

/** Base cantilever wall model from Auftrag 35 item 2 (dry sand, horizontal sole, no toe slab). */
function makeCantileverModel(wallOverride = { earthPressure: 'active', deltaWall: 0 }) {
  return {
    ground: [
      [-10, 0],
      [0, 0],
      [0, 4],
      [1, 4],
      [15, 4],
    ],
    bottom: -5,
    layers: [{ material: 'S1', top: null }],
    materials: {
      S1: { name: 'Sand', gamma: 20, gammaSat: 21, model: 'drained', c: 0, phi: 30 },
    },
    water: null,
    loads: [],
    seismic: { kh: 0 },
    structures: [
      {
        id: 'M1',
        name: 'Winkelmauer',
        gamma: 25,
        polygon: [
          [0, 0],
          [3, 0],
          [3, 0.5],
          [1, 0.5],
          [1, 4],
          [0, 4],
        ],
        wall: wallOverride,
      },
    ],
    analysis: {
      mode: 'characteristic',
      methods: ['bishop', 'janbu', 'spencer'],
      direction: 'auto',
      slices: 50,
      tolerance: 0.0001,
      maxIterations: 100,
    },
    search: null,
    surfaces: [],
  };
}

/** Independent mirror helper (x -> -x) for Test 5. */
function mirrorWallModel(model) {
  const m = structuredClone(model);
  const mirrorPts = (pts) => pts.map(([x, z]) => [-x, z]).reverse();
  m.ground = mirrorPts(m.ground);
  m.layers = m.layers.map((l) => (l.top ? { ...l, top: mirrorPts(l.top) } : l));
  if (m.water) m.water = mirrorPts(m.water);
  if (m.loads) m.loads = m.loads.map((ld) => ({ ...ld, x1: -ld.x2, x2: -ld.x1 }));
  if (Array.isArray(m.structures)) {
    m.structures = m.structures.map((st) => {
      const s = { ...st, polygon: mirrorPts(st.polygon) };
      if (s.wall && Array.isArray(s.wall.extraLoads)) {
        s.wall = {
          ...s.wall,
          extraLoads: s.wall.extraLoads.map((ld) => (ld.kind === 'force' ? { ...ld, x: -ld.x, Fx: -ld.Fx } : ld)),
        };
      }
      return s;
    });
  }
  const d = m.analysis.direction;
  m.analysis.direction = d === 'left' ? 'right' : d === 'right' ? 'left' : d;
  return m;
}

// ---------------------------------------------------------------------------
// 1. Earth pressure coefficients against Statik Litti Tab. 8 (SPEC 25.1 #1)
// ---------------------------------------------------------------------------

test('1. Earth pressure coefficients K_ah, K_0h, K_erh against Statik Litti Tab. 8 (tol 0.0005)', () => {
  const phi = 30 * DEG;
  const rows = [
    { betaDeg: 13.6, kah: 0.355, k0h: 0.618, kerh: 0.486 },
    { betaDeg: 17.0, kah: 0.370, k0h: 0.646, kerh: 0.508 },
    { betaDeg: 4.0, kah: 0.335, k0h: 0.535, kerh: 0.435 },
    { betaDeg: 19.0, kah: 0.382, k0h: 0.663, kerh: 0.522 },
    { betaDeg: 0.0, kah: 0.333, k0h: 0.500, kerh: 0.417 },
  ];
  for (const r of rows) {
    const beta = r.betaDeg * DEG;
    const delta = beta; // delta = beta in Statik Litti Tab. 8
    near(assert, earthPressureKah(phi, beta, delta), r.kah, 0.0005, `K_ah at beta=${r.betaDeg}`);
    near(assert, earthPressureK0h(phi, beta), r.k0h, 0.0005, `K_0h at beta=${r.betaDeg}`);
    near(assert, earthPressureKh('increasedActive', phi, beta, delta), r.kerh, 0.0005, `K_erh at beta=${r.betaDeg}`);
  }
  // SIA 261 Fig. 20 spot check: beta = 0, phi' = 30 deg, delta = 20 deg -> K_ah = 0.279
  near(assert, earthPressureKah(30 * DEG, 0, 20 * DEG), 0.279, 0.0005, 'K_ah at beta=0, phi=30, delta=20');
});

// ---------------------------------------------------------------------------
// 2. Hand calculation: cantilever wall without toe slab (Auftrag 35 #2)
// ---------------------------------------------------------------------------

test('2. Hand calculation: cantilever wall without toe slab, horizontal sole, dry sand, active delta=0', () => {
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  const r = analyzeWall(model, 'M1');

  assert.equal(r.valid, true);
  assert.equal(r.code, null);
  assert.equal(r.earthPressure, 'active');
  assert.deepEqual(r.warnings, []);

  // Geometry: F_P = (0, 0), F_F = (3, 0), B = 3, alpha = 0, beta = 0, H_E = 4
  assert.deepEqual(r.base.P, [0, 0]);
  assert.deepEqual(r.base.F, [3, 0]);
  near(assert, r.base.B, 3, 1e-12, 'B');
  near(assert, r.base.alpha, 0, 1e-12, 'alpha');
  near(assert, r.beta, 0, 1e-12, 'beta');

  // K_ah(30, 0, 0) = 1/3
  const Kah = 1 / 3;
  assert.equal(r.Kh.length, 1);
  near(assert, r.Kh[0].Kh, Kah, 1e-12, 'Kh');

  // Wall self-weight G_M: stem [0,1]x[0,4] (A=4, W=100, x=0.5, z=2) + heel [1,3]x[0,0.5] (A=1, W=25, x=2, z=0.25)
  // G_M = 125 kN/m at (0.8, 1.65), factor G_inf = 1.0
  const GM = 125;
  const xGM = (100 * 0.5 + 25 * 2.0) / 125; // 0.8
  const zGM = (100 * 2.0 + 25 * 0.25) / 125; // 1.65

  // Backfill G_E on [1, 3] x [0.5, 4]: 2 * 3.5 * 20 = 140 kN/m at (2.0, 2.25), factor G_inf = 1.0
  const GE = 2 * 3.5 * 20; // 140
  const xGE = 2.0;
  const zGE = 2.25;

  // Active earth pressure E_h: 0.5 * 20 * 4^2 * (1/3) = 160/3 kN/m at (3, 4/3), factor E_sup = 1.35 -> 72 kN/m
  const EhK = 0.5 * 20 * 4 * 4 * Kah; // 160 / 3
  const EhD = 1.35 * EhK; // 72

  const V = GM + GE; // 265
  const H = EhD; // 72
  const EN = V; // 265
  const ET = H; // 72

  // Moment about sole midpoint (1.5, 0), positive shifting resultant towards toe (x = 0):
  // E_h acts downhill (-x in input) at z = 4/3 -> lever +4/3 -> +72 * (4/3) = +96
  // G_M at x = 0.8 (0.7 m towards toe from 1.5) -> +125 * 0.7 = +87.5
  // G_E at x = 2.0 (0.5 m towards heel from 1.5) -> -140 * 0.5 = -70
  const Md = (4 / 3) * EhD + (1.5 - xGM) * GM + (1.5 - xGE) * GE; // 113.5
  const e = Md / EN; // 113.5 / 265
  const Aeff = 3 - 2 * Math.abs(e); // 568 / 265

  // Sole resistance: rough -> delta_k = 30 deg, tan(delta_d) = tan(30)/1.2, c = 0, gamma_R = 1.0
  const tanDeltaD = Math.tan(30 * DEG) / 1.2;
  const RT = EN * tanDeltaD;
  const eta = ET / RT;

  near(assert, r.V, V, 1e-9, 'V');
  near(assert, r.H, H, 1e-9, 'H');
  near(assert, r.U, 0, 1e-12, 'U');
  near(assert, r.EN, EN, 1e-9, 'EN');
  near(assert, r.ET, ET, 1e-9, 'ET');
  near(assert, r.e, e, 1e-9, 'e');
  near(assert, r.Aeff, Aeff, 1e-9, 'Aeff');
  near(assert, r.deltaK, 30, 1e-12, 'deltaK');
  near(assert, r.deltaD, Math.atan(tanDeltaD) / DEG, 1e-9, 'deltaD');
  near(assert, r.RT, RT, 1e-9, 'RT');
  near(assert, r.RE, 0, 1e-12, 'RE');
  near(assert, r.utilisation, eta, 1e-9, 'utilisation');
  assert.equal(r.ok, true);

  // Force list in input frame (downhill is -x in input, so Fx of E_h is negative)
  const fGM = r.forces.find((f) => f.name === 'G_M');
  const fGE = r.forces.find((f) => f.name === 'G_E');
  const fEh = r.forces.find((f) => f.name === 'E_h');
  assert.equal(r.forces.length, 3);
  near(assert, fGM.Fz, -GM, 1e-9);
  near(assert, fGM.x, xGM, 1e-9);
  near(assert, fGM.z, zGM, 1e-9);
  near(assert, fGE.Fz, -GE, 1e-9);
  near(assert, fGE.x, xGE, 1e-9);
  near(assert, fGE.z, zGE, 1e-9);
  near(assert, fEh.Fx, -EhK, 1e-9);
  near(assert, fEh.FxD, -EhD, 1e-9);
  near(assert, fEh.x, 3, 1e-9);
  near(assert, fEh.z, 4 / 3, 1e-9);

  // SPEC 21.3: wall factors are independent of analysis.mode ("sia" yields identical result)
  const siaModel = structuredClone(model);
  siaModel.analysis.mode = 'sia';
  const rSia = analyzeWall(siaModel, 'M1');
  assert.deepEqual(rSia, r);
});

// ---------------------------------------------------------------------------
// 3. Hand calculation: uphill-sloping sole (F_F = (3, -0.529), alpha ~ 10 deg)
// ---------------------------------------------------------------------------

test('3. Hand calculation: uphill-falling sole F_F = (3, -0.529), alpha ~ 10 deg (SPEC 22.1)', () => {
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  model.structures[0].polygon = [
    [0, 0],
    [3, -0.529],
    [3, 0.5],
    [1, 0.5],
    [1, 4],
    [0, 4],
  ];
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);

  const zF = -0.529;
  const B = Math.hypot(3, -zF);
  const alpha = Math.atan2(-zF, 3); // positive, uphill-falling sole
  const HE = 4 - zF; // 4.529
  const Kah = 1 / 3;

  // Wall = L-wall (W=125, x=0.8, z=1.65) + bottom triangle (0,0)-(3,0)-(3,-0.529)
  const wTri = 0.5 * 3 * 0.529 * 25;
  const xTri = (0 + 3 + 3) / 3; // 2.0
  const zTri = (0 + 0 + zF) / 3;
  const GM = 125 + wTri;
  const xGM = (125 * 0.8 + wTri * xTri) / GM;
  const zGM = (125 * 1.65 + wTri * zTri) / GM;

  const GE = 140;
  const xGE = 2.0;
  const zGE = 2.25;

  const EhK = 0.5 * 20 * HE * HE * Kah;
  const EhD = 1.35 * EhK;
  const zEh = zF + HE / 3;

  const V = GM + GE;
  const H = EhD;

  // SPEC 22.1 decomposition
  const EN = V * Math.cos(alpha) + H * Math.sin(alpha);
  const ET = H * Math.cos(alpha) - V * Math.sin(alpha);

  // Moment about sole midpoint (1.5, zF/2) in calc frame (x -> -x):
  // x0_c = -1.5, z0 = zF/2; x_c - x0_c = 1.5 - x_input
  const z0 = 0.5 * zF;
  const Md = (zEh - z0) * EhD + (1.5 - xGM) * GM + (1.5 - xGE) * GE;
  const e = Md / EN;
  const Aeff = B - 2 * Math.abs(e);
  const RT = EN * (Math.tan(30 * DEG) / 1.2);
  const eta = ET / RT;

  near(assert, r.base.B, B, 1e-9, 'B');
  near(assert, r.base.alpha, alpha / DEG, 1e-9, 'alpha deg');
  near(assert, r.V, V, 1e-9, 'V');
  near(assert, r.H, H, 1e-9, 'H');
  near(assert, r.EN, EN, 1e-9, 'EN');
  near(assert, r.ET, ET, 1e-9, 'ET');
  near(assert, r.e, e, 1e-9, 'e');
  near(assert, r.Aeff, Aeff, 1e-9, 'Aeff');
  near(assert, r.RT, RT, 1e-9, 'RT');
  near(assert, r.utilisation, eta, 1e-9, 'utilisation');
  assert.ok(r.base.alpha > 9.99 && r.base.alpha < 10.01);
});

// ---------------------------------------------------------------------------
// 4. Individual features: two layers, water, surcharges, extraLoads, passive,
//    pocket in front of shear key, undrained sole, soleFriction & cohesion
// ---------------------------------------------------------------------------

test('4a. Two layers with cohesion tension cut-off on substitute wall', () => {
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  model.materials = {
    L1: { name: 'Top cohesive', gamma: 18, gammaSat: 20, model: 'drained', c: 10, phi: 30 },
    L2: { name: 'Bottom gravel', gamma: 20, gammaSat: 21, model: 'drained', c: 0, phi: 35 },
  };
  model.layers = [
    { material: 'L1', top: null },
    { material: 'L2', top: [[-10, 2], [15, 2]] },
  ];
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);
  assert.equal(r.Kh.length, 2);

  // Layer 1 on [2, 4] (dz = 2): K_ah1 = 1/3, 2*c*sqrt(K_ah1) = 20 / sqrt(3) = 11.547005
  // sigma_v runs 0 at z=4 to 36 at z=2 -> K_ah1*sigma_v runs 0 to 12.
  // Zero crossing at sigma_v = 20*sqrt(3) = 34.641016 -> depth = 34.641016/18 = 1.924501 m -> zZero = 4 - 1.924501 = 2.075499
  // Positive triangle on [2, zZero]: height = 2.075499 - 2, base = 12 - 20/sqrt(3) = 0.452995
  const k1 = 1 / 3;
  const coh1 = 2 * 10 * Math.sqrt(k1);
  const e1Top = -coh1;
  const e1Bot = k1 * 36 - coh1;
  const zZero = 4 - (2 * -e1Top) / (e1Bot - e1Top);
  const Eh1 = 0.5 * e1Bot * (zZero - 2);
  const z1 = 2 + (zZero - 2) / 3;

  // Layer 2 on [0, 2] (dz = 2): K_ah2 = tan^2(45 - 17.5) = tan^2(27.5 deg), c = 0
  // sigma_v runs 36 at z=2 to 36 + 40 = 76 at z=0
  const k2 = earthPressureKah(35 * DEG, 0, 0);
  const e2Top = k2 * 36;
  const e2Bot = k2 * 76;
  const Eh2 = 0.5 * (e2Top + e2Bot) * 2;
  const z2 = 0 + (2 / 3) * ((2 * e2Top + e2Bot) / (e2Top + e2Bot));

  const EhK = Eh1 + Eh2;
  const zEh = (Eh1 * z1 + Eh2 * z2) / EhK;
  const fEh = r.forces.find((f) => f.name === 'E_h');
  near(assert, -fEh.Fx, EhK, 1e-9, 'two-layer Eh');
  near(assert, fEh.z, zEh, 1e-9, 'two-layer zEh');

  // Sole midpoint at z=0 is in L2 (phi = 35 deg) -> deltaK = 35 deg (not capped)
  near(assert, r.deltaK, 35, 1e-12, 'sole in L2');
});

test('4b. Water line: submerged backfill gamma_sat, effective stress gamma_prime, W_h and uplift U', () => {
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  model.gammaW = 10; // clean numbers for hand calculation
  model.water = [[-10, 0], [0, 0], [0.001, 2], [15, 2]];
  // Wait: water must be strictly increasing in x and <= ground (at x=0 ground drops 4->0).
  // Put flat water at z = 2? No, water cannot exceed ground z=0 on [-10, 0]!
  // So set water sloping linearly from (0, 0) to (3, 2) to (15, 2):
  //   At toe F_P = (0, 0): z_w = 0 -> u_P = 0
  //   At heel F_F = (3, 0): z_w = 2 -> u_F = 10 * 2 = 20 kPa, h_w = 2 m on substitute wall!
  model.water = [
    [-10, 0],
    [0, 0],
    [3, 2],
    [15, 2],
  ];
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);

  // Backfill on [1, 3] x [0.5, 4]:
  // Water runs from (1, 2/3) to (3, 2), always above heel top z = 0.5!
  // Submerged trapezoid area in [1, 3] between z=0.5 and water z(x) = (2/3)*x:
  //   heights at x=1: 2/3 - 0.5 = 1/6; at x=3: 2 - 0.5 = 1.5 -> A_sub = 0.5*(1/6 + 1.5)*2 = 5/3 m^2
  // Dry area above water: total 7 - 5/3 = 16/3 m^2
  // G_E = (16/3)*20 + (5/3)*21 = 140 + 5/3 = 425/3 kN/m
  const GE = 140 + 5 / 3;
  const fGE = r.forces.find((f) => f.name === 'G_E');
  near(assert, -fGE.Fz, GE, 1e-9, 'submerged G_E');

  // Substitute wall x = 3, z in [0, 4], water at z = 2:
  // [2, 4]: gamma = 20 -> sigma'_v(2) = 40
  // [0, 2]: gamma' = 21 - 10 = 11 -> sigma'_v(0) = 40 + 22 = 62
  // K_ah = 1/3 -> EhK = (1/3) * [ 0.5*(0+40)*2 + 0.5*(40+62)*2 ] = (1/3) * (40 + 102) = 142/3
  const EhK = 142 / 3;
  const fEh = r.forces.find((f) => f.name === 'E_h');
  near(assert, -fEh.Fx, EhK, 1e-9, 'effective-stress Eh');

  // Water force on substitute wall: Wh = 0.5 * 10 * 2^2 = 20 kN/m at z = 2/3, factor W_sup = 1.2 -> 24 kN/m
  const fWh = r.forces.find((f) => f.name === 'W_h');
  assert.ok(fWh, 'W_h present');
  near(assert, -fWh.Fx, 20, 1e-9, 'Wh char');
  near(assert, -fWh.FxD, 24, 1e-9, 'Wh design');
  near(assert, fWh.z, 2 / 3, 1e-9, 'zWh');

  // Uplift U: u_P = 0, u_F = 20, B = 3 -> Uk = 0.5 * 20 * 3 = 30 kN/m, design U = 1.2 * 30 = 36 kN/m
  // Centroid: B/3 = 1 m from F_F(3, 0) -> x_U = 2.0, z_U = 0
  const fU = r.forces.find((f) => f.name === 'U');
  assert.ok(fU, 'U present');
  near(assert, fU.Fz, 30, 1e-9, 'Uk');
  near(assert, fU.FzD, 36, 1e-9, 'Ud');
  near(assert, fU.x, 2, 1e-9, 'xU');
  near(assert, r.U, 36, 1e-9, 'scalar U');
  near(assert, r.EN, r.V - 36, 1e-9, 'EN = V - U');
});

test('4c. Surcharges inside wedge, over heel (ignored), and outside wedge (ignored)', () => {
  // Wedge behind x_F = 3 has width H_E * cot(60 deg) = 4 / sqrt(3) = 2.309401 m -> x in [3, 5.309401]
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  model.loads = [
    { x1: 1, x2: 3, q: 100, type: 'G' }, // over heel backfill -> MUST be ignored (SPEC 20.5)
    { x1: 3.5, x2: 4.5, q: 12, type: 'G' }, // inside wedge (G -> factor 1.35)
    { x1: 5.0, x2: 8.0, q: 10, type: 'Q' }, // partially inside wedge (Q -> factor 1.50)
    { x1: 6.0, x2: 10.0, q: 50, type: 'Q' }, // outside wedge (> 5.3094) -> MUST be ignored
  ];
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);

  const Kah = 1 / 3;
  const fG = r.forces.find((f) => f.name === 'E_h,q (G)');
  const fQ = r.forces.find((f) => f.name === 'E_h,q (Q)');
  assert.ok(fG && fQ, 'both G and Q surcharge earth pressures present');

  near(assert, -fG.Fx, Kah * 12 * 4, 1e-9, 'Eh,q (G) char');
  near(assert, fG.factor, 1.35, 1e-12, 'G surcharge factor');
  near(assert, -fG.FxD, 1.35 * Kah * 12 * 4, 1e-9, 'Eh,q (G) design');
  near(assert, fG.z, 2, 1e-9, 'uniform surcharge centroid z = H_E/2');

  near(assert, -fQ.Fx, Kah * 10 * 4, 1e-9, 'Eh,q (Q) char');
  near(assert, fQ.factor, 1.5, 1e-12, 'Q surcharge factor');
  near(assert, -fQ.FxD, 1.5 * Kah * 10 * 4, 1e-9, 'Eh,q (Q) design');
  // V unchanged (loads over heel ignored, delta=0)
  near(assert, r.V, 265, 1e-9, 'V unaffected by heel surcharge');
});

test('4d. Extra loads: force (G/Q, favourable/unfavourable) and pressure trapezoid', () => {
  const model = makeCantileverModel({
    earthPressure: 'active',
    deltaWall: 0,
    extraLoads: [
      { kind: 'force', Fx: -10, Fz: -20, x: 0.5, z: 4, type: 'G', effect: 'unfavourable', name: 'Guardrail' },
      { kind: 'force', Fx: 0, Fz: -10, x: 2, z: 4, type: 'G', effect: 'favourable', name: 'DeadFav' },
      { kind: 'force', Fx: 0, Fz: -50, x: 2, z: 4, type: 'Q', effect: 'favourable', name: 'LiveFav' },
      { kind: 'pressure', z1: 3.5, z2: 1.5, e1: 20, e2: 10, type: 'Q', effect: 'unfavourable', name: 'Compaction' },
    ],
  });
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);

  const fGuard = r.forces.find((f) => f.name === 'Guardrail');
  const fDead = r.forces.find((f) => f.name === 'DeadFav');
  const fLive = r.forces.find((f) => f.name === 'LiveFav');
  const fComp = r.forces.find((f) => f.name === 'Compaction');

  // Guardrail: G unfavourable (1.35), Fx = -10 (downhill in input), Fz = -20 (downward)
  near(assert, fGuard.factor, 1.35, 1e-12);
  near(assert, fGuard.FxD, -13.5, 1e-9);
  near(assert, fGuard.FzD, -27, 1e-9);

  // DeadFav: G favourable (0.80)
  near(assert, fDead.factor, 0.8, 1e-12);
  near(assert, fDead.FzD, -8, 1e-9);

  // LiveFav: Q favourable (0)
  near(assert, fLive.factor, 0, 1e-12);
  near(assert, fLive.FzD, 0, 1e-9);

  // Compaction trapezoid: h = 2, e1 = 20 (at 3.5), e2 = 10 (at 1.5) -> F = 30 kN/m downhill (-x in input),
  // z = 1.5 + (2/3)*(40+10)/30 = 1.5 + 10/9 = 23.5/9 = 2.611111, Q unfavourable (1.50) -> 45 kN/m
  near(assert, fComp.factor, 1.5, 1e-12);
  near(assert, -fComp.Fx, 30, 1e-9);
  near(assert, -fComp.FxD, 45, 1e-9);
  near(assert, fComp.z, 1.5 + (2 / 3) * (50 / 30), 1e-9);

  // Total V = 265 + 27 + 8 + 0 = 300; Total H = 72 + 13.5 + 45 = 130.5
  near(assert, r.V, 300, 1e-9, 'V with extraLoads');
  near(assert, r.H, 130.5, 1e-9, 'H with extraLoads');
});

test('4e. Passive earth resistance in front of toe (explicit and default deltaA)', () => {
  // Embed the toe 1.5 m below ground z = 0: wall base at z = -1.5, crown at z = 4 (wallHeight = 5.5 -> default deltaA = min(0.5, 0.55) = 0.5)
  const model = makeCantileverModel({
    earthPressure: 'active',
    deltaWall: 0,
    passive: { on: true, eta: 0.5, deltaA: null, Kph: 3.0 },
  });
  model.structures[0].polygon = [
    [0, -1.5],
    [3, -1.5],
    [3, 0.5],
    [1, 0.5],
    [1, 4],
    [0, 4],
  ];
  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);
  assert.ok(r.warnings.includes('W_WALL_PASSIVE'));

  // z_front = 0, deltaA = 0.5 -> zPassTop = -0.5, zP = -1.5 -> H_p = 1.0 m
  // Rraw = 0.5 * 20 * 1^2 * 3.0 = 30 kN/m -> REk = eta * 30 = 15 kN/m -> RE = 15 / 1.4
  near(assert, r.RE, 15 / 1.4, 1e-9, 'RE with default deltaA = 0.5');
  const fRE = r.forces.find((f) => f.name === 'R_E');
  assert.ok(fRE, 'R_E row present');
  near(assert, fRE.Fx, 15, 1e-9, 'R_E acts uphill (+x in input)');
  near(assert, fRE.z, -1.5 + 1 / 3, 1e-9, 'zRE');
  near(assert, r.utilisation, r.ET / (r.RT + r.RE), 1e-9, 'utilisation includes RE');

  // With explicit deltaA = 0.2 -> H_p = 1.3 m -> Rraw = 0.5 * 20 * 1.69 * 3 = 50.7 -> REk = 25.35 -> RE = 25.35 / 1.4
  const m2 = structuredClone(model);
  m2.structures[0].wall.passive.deltaA = 0.2;
  const r2 = analyzeWall(m2, 'M1');
  near(assert, r2.RE, 25.35 / 1.4, 1e-9, 'RE with explicit deltaA = 0.2');
});

test('4f. Pocket in front of shear key, undrained sole, smooth sole friction, and sole cohesion', () => {
  // Shear key at heel (3, -1) with flat slab bottom (0, 0) -> (2, 0) -> (3, -1):
  // Lower hull is straight line (0, 0) -> (3, -1); triangle (0,0)-(2,0)-(3,-1) has area 0.5*2*1 = 1 m^2 -> soil pocket 20 kN/m!
  const pocketModel = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  pocketModel.structures[0].polygon = [
    [0, 0],
    [2, 0],
    [3, -1],
    [3, 0.5],
    [1, 0.5],
    [1, 4],
    [0, 4],
  ];
  const rPocket = analyzeWall(pocketModel, 'M1');
  assert.equal(rPocket.valid, true);
  // Pocket triangle area = 1 m^2 (W=20) + backfill 7 m^2 (W=140) = 160 kN/m!
  const fGE = rPocket.forces.find((f) => f.name === 'G_E');
  near(assert, -fGE.Fz, 160, 1e-9, 'G_E includes pocket in front of shear key');

  // Undrained sole (below z = 0) with drained backfill above z = 0
  const undrModel = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  undrModel.materials.CLAY = { name: 'Clay', gamma: 19, gammaSat: 19, model: 'undrained', cu: 60 };
  // Put CLAY top at z = 0.0001? Wait: if sole is at z=0 and CLAY starts at z=0, upper layer wins on boundary;
  // so place sole at z = -0.1 and CLAY top at z = 0 (strictly below z_F? No, z_F = -0.1 would intersect CLAY on substitute wall!).
  // Use inclined sole with F_P=(0,-0.5), F_F=(3,0) -> mid at z=-0.25 in CLAY? Better: CLAY top slopes under F_F!
  // CLAY top: (-10, 0) -> (2, 0) -> (3, -0.5) -> (15, -0.5): at x_F = 3, CLAY is at -0.5 (below z_F = 0, so substitute wall is 100% drained S1!),
  // while at sole midpoint (1.5, 0), shift sole down? Actually put sole at z = -0.1, CLAY top (-10, 0) -> (2.5, 0) -> (3, -0.2) -> (15, -0.2):
  // At x_F = 3: z_F = -0.1 > -0.2 (substitute wall 100% drained S1!). At mid x = 1.5: z_mid = -0.1 < 0 (sole in undrained CLAY!).
  undrModel.structures[0].polygon = [
    [0, -0.1],
    [3, -0.1],
    [3, 0.5],
    [1, 0.5],
    [1, 4],
    [0, 4],
  ];
  undrModel.layers = [
    { material: 'S1', top: null },
    { material: 'CLAY', top: [[-10, 0], [2.5, 0], [3, -0.2], [15, -0.2]] },
  ];
  const rUndr = analyzeWall(undrModel, 'M1');
  assert.equal(rUndr.valid, true);
  near(assert, rUndr.deltaK, 0, 1e-12);
  near(assert, rUndr.RT, (rUndr.Aeff * (60 / 1.5)) / 1.0, 1e-9, 'undrained R_T,d');

  // Smooth sole friction (ratio 0.6) and soleCohesion: true
  const smoothModel = makeCantileverModel({
    earthPressure: 'active',
    deltaWall: 0,
    soleFriction: { roughness: 'smooth', ratio: 0.6 },
    soleCohesion: true,
  });
  smoothModel.materials.S1.c = 6;
  const rSmooth = analyzeWall(smoothModel, 'M1');
  assert.equal(rSmooth.valid, true);
  near(assert, rSmooth.deltaK, 18, 1e-12, 'smooth deltaK = 0.6 * 30');
  const expectedRT = rSmooth.EN * (Math.tan(18 * DEG) / 1.2) + rSmooth.Aeff * (6 / 1.5);
  near(assert, rSmooth.RT, expectedRT, 1e-9, 'smooth sole + cohesion R_T,d');
});

// ---------------------------------------------------------------------------
// 5. Mirroring: identical scalar results, mirrored coordinates and Fx
// ---------------------------------------------------------------------------

test('5. Mirroring: identical verification scalars, mirrored base points and force Fx/x', () => {
  const model = makeCantileverModel({
    earthPressure: 'increasedActive',
    passive: { on: true, eta: 0.8, deltaA: 0.2, Kph: 2.5 },
    extraLoads: [
      { kind: 'force', Fx: -15, Fz: -25, x: 0.5, z: 4, type: 'G', effect: 'unfavourable', name: 'F1' },
      { kind: 'pressure', z1: 3, z2: 1, e1: 12, e2: 8, type: 'Q', effect: 'unfavourable', name: 'P1' },
    ],
  });
  model.structures[0].polygon = [
    [0, -1],
    [4, -1.5],
    [4, 0.5],
    [1, 0.5],
    [1, 4],
    [0, 4],
  ];
  model.water = [[-10, -0.5], [0, -0.5], [4, 1.0], [15, 1.0]];
  model.loads = [{ x1: 4.2, x2: 6, q: 10, type: 'Q' }];

  const mirrored = mirrorWallModel(model);
  const r1 = analyzeWall(model, 'M1');
  const r2 = analyzeWall(mirrored, 'M1');

  assert.equal(r1.valid, true);
  assert.equal(r2.valid, true);
  assert.deepEqual(r2.warnings, r1.warnings);

  for (const key of ['beta', 'V', 'H', 'U', 'EN', 'ET', 'e', 'Aeff', 'deltaK', 'deltaD', 'RT', 'RE', 'utilisation']) {
    near(assert, r2[key], r1[key], 1e-9, `mirrored ${key}`);
  }
  near(assert, r2.base.B, r1.base.B, 1e-9, 'mirrored B');
  near(assert, r2.base.alpha, r1.base.alpha, 1e-9, 'mirrored alpha');
  near(assert, r2.base.P[0], -r1.base.P[0], 1e-9, 'mirrored P.x');
  near(assert, r2.base.P[1], r1.base.P[1], 1e-9, 'mirrored P.z');
  near(assert, r2.base.F[0], -r1.base.F[0], 1e-9, 'mirrored F.x');
  near(assert, r2.base.F[1], r1.base.F[1], 1e-9, 'mirrored F.z');

  assert.equal(r2.forces.length, r1.forces.length);
  for (let i = 0; i < r1.forces.length; i++) {
    const a = r1.forces[i];
    const b = r2.forces[i];
    assert.equal(b.name, a.name);
    near(assert, b.Fx, -a.Fx, 1e-9, `force ${a.name} Fx`);
    near(assert, b.Fz, a.Fz, 1e-9, `force ${a.name} Fz`);
    near(assert, b.x, -a.x, 1e-9, `force ${a.name} x`);
    near(assert, b.z, a.z, 1e-9, `force ${a.name} z`);
    near(assert, b.factor, a.factor, 1e-12, `force ${a.name} factor`);
    near(assert, b.FxD, -a.FxD, 1e-9, `force ${a.name} FxD`);
    near(assert, b.FzD, a.FzD, 1e-9, `force ${a.name} FzD`);
  }
});

// ---------------------------------------------------------------------------
// 5a. Gravity wall without heel (SPEC 1.1, 19.3) and heel downhill of crown
// ---------------------------------------------------------------------------

test('5a. Gravity wall without heel (rectangle) is valid by hand; heel downhill of crown -> E_WALL_HEEL', () => {
  const model = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
  model.ground = [[-10, 0], [0, 0], [0, 4], [15, 4]];
  model.structures[0].polygon = [
    [0, 0],
    [2, 0],
    [2, 4],
    [0, 4],
  ];

  const r = analyzeWall(model, 'M1');
  assert.equal(r.valid, true);
  assert.deepEqual(r.base.P, [0, 0]);
  assert.deepEqual(r.base.F, [2, 0]);
  near(assert, r.base.B, 2, 1e-12);
  assert.equal(r.forces.find((f) => f.name === 'G_E'), undefined, 'no backfill G_E on gravity wall');

  // Hand calculation: G_M = 2*4*25 = 200 at (1, 2); E_h,k = 0.5*20*16*(1/3) = 160/3 -> E_h,d = 72 at (2, 4/3)
  const V = 200;
  const H = 72;
  const Md = (4 / 3) * 72; // 96 (G_M is centered at x=1 = sole midpoint)
  const e = Md / V; // 0.48
  const Aeff = 2 - 2 * e; // 1.04
  const RT = V * (Math.tan(30 * DEG) / 1.2);
  near(assert, r.V, V, 1e-9);
  near(assert, r.H, H, 1e-9);
  near(assert, r.e, e, 1e-9);
  near(assert, r.Aeff, Aeff, 1e-9);
  near(assert, r.RT, RT, 1e-9);
  near(assert, r.utilisation, H / RT, 1e-9);

  // Overhanging crown: heel at (2, 0) lies downhill of crown (3, 4) -> E_WALL_HEEL
  const overhang = structuredClone(model);
  overhang.structures[0].polygon = [
    [0, 0],
    [2, 0],
    [3, 4],
    [0, 4],
  ];
  const v = validateModel(overhang);
  assert.equal(v.valid, false);
  assert.ok(v.errors.some((err) => err.code === 'E_WALL_HEEL'), `expected E_WALL_HEEL, got ${JSON.stringify(v.errors)}`);
});

// ---------------------------------------------------------------------------
// 6. Every single code from SPEC 24 (all 13 codes) with an example
// ---------------------------------------------------------------------------

test('6. All 13 error, invalid, and warning codes from SPEC 24', () => {
  // 1) E_WALL_INVALID
  for (const badWall of [
    'not-an-object',
    { earthPressure: 'invalid' },
    { deltaWall: -5 },
    { deltaWall: 90 },
    { soleFriction: { roughness: 'smooth', ratio: 0.3 } },
    { soleFriction: { roughness: 'rough', delta: 20 } },
    { soleCohesion: 'yes' },
    { passive: { on: true } }, // missing Kph
    { passive: { on: true, Kph: 2, eta: 0 } },
    { factors: { R: 0 } },
    { factors: { phi: -1 } },
  ]) {
    const m = makeCantileverModel(badWall);
    const v = validateModel(m);
    assert.equal(v.valid, false);
    assert.ok(v.errors.some((e) => e.code === 'E_WALL_INVALID'), `expected E_WALL_INVALID for ${JSON.stringify(badWall)}`);
  }

  // 2) E_WALL_BASE (V-shaped base with mid-sole shear key dipping below F_P -> F_F)
  {
    const m = makeCantileverModel({});
    m.structures[0].polygon = [[0, 0], [1.5, -1], [3, 0], [3, 0.5], [1, 0.5], [1, 4], [0, 4]];
    const v = validateModel(m);
    assert.equal(v.valid, false);
    assert.ok(v.errors.some((e) => e.code === 'E_WALL_BASE'));
  }

  // 3) E_WALL_HEEL (H_E <= 0, e.g. triangle whose heel lies on ground line z = 4)
  {
    const m = makeCantileverModel({});
    m.structures[0].polygon = [[0, 0], [3, 4], [0, 4]];
    const v = validateModel(m);
    assert.equal(v.valid, false);
    assert.ok(v.errors.some((e) => e.code === 'E_WALL_HEEL'));
  }

  // 4) E_WALL_BETA (beta >= phi')
  {
    const m = makeCantileverModel({});
    // Slope behind x = 1 rises at 35 deg > phi' = 30 deg
    const dz = 14 * Math.tan(35 * DEG);
    m.ground = [[-10, 0], [0, 0], [0, 4], [1, 4], [15, 4 + dz]];
    const v = validateModel(m);
    assert.equal(v.valid, false);
    assert.ok(v.errors.some((e) => e.code === 'E_WALL_BETA'));
  }

  // 5) E_WALL_EXTRA (syntax and pressure outside substitute wall)
  {
    const m1 = makeCantileverModel({ extraLoads: [{ kind: 'pressure', z1: 2, z2: 3, e1: 5, e2: 5, type: 'G', effect: 'unfavourable' }] });
    assert.ok(validateModel(m1).errors.some((e) => e.code === 'E_WALL_EXTRA'));

    const m2 = makeCantileverModel({ extraLoads: [{ kind: 'pressure', z1: 5, z2: 1, e1: 5, e2: 5, type: 'G', effect: 'unfavourable' }] });
    assert.ok(validateModel(m2).errors.some((e) => e.code === 'E_WALL_EXTRA'));
  }

  // 6) E_WALL_UNDRAINED_BACKFILL
  {
    const m = makeCantileverModel({});
    m.materials.S1 = { name: 'Clay', gamma: 19, gammaSat: 19, model: 'undrained', cu: 50 };
    const v = validateModel(m);
    assert.equal(v.valid, false);
    assert.ok(v.errors.some((e) => e.code === 'E_WALL_UNDRAINED_BACKFILL'));
  }

  // 7) I_WALL_NO_CONTACT (huge upward force -> E_N,d <= 0)
  {
    const m = makeCantileverModel({
      earthPressure: 'active',
      deltaWall: 0,
      extraLoads: [{ kind: 'force', Fx: 0, Fz: 500, x: 1.5, z: 0, type: 'G', effect: 'unfavourable', name: 'Lift' }],
    });
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, false);
    assert.equal(r.code, 'I_WALL_NO_CONTACT');
    assert.equal(r.ok, false);
  }

  // 8) I_WALL_ECCENTRIC (large overturning horizontal force at top -> |e| >= B/2 while EN > 0)
  {
    const m = makeCantileverModel({
      earthPressure: 'active',
      deltaWall: 0,
      extraLoads: [{ kind: 'force', Fx: -200, Fz: 0, x: 0.5, z: 4, type: 'Q', effect: 'unfavourable', name: 'Push' }],
    });
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, false);
    assert.equal(r.code, 'I_WALL_ECCENTRIC');
    assert.ok(Math.abs(r.e) >= r.base.B / 2);
    assert.equal(r.ok, false);
  }

  // 9) W_WALL_BETA_KINK (ground slope changes inside wedge width [3, 5.31])
  {
    const m = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
    m.ground = [[-10, 0], [0, 0], [0, 4], [1, 4], [4, 4], [15, 6]];
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, true);
    assert.ok(r.warnings.includes('W_WALL_BETA_KINK'));
  }

  // 10) W_WALL_PASSIVE
  {
    const m = makeCantileverModel({ earthPressure: 'active', deltaWall: 0, passive: { on: true, Kph: 3 } });
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, true);
    assert.ok(r.warnings.includes('W_WALL_PASSIVE'));
  }

  // 11) W_WALL_DELTA_LIMIT (phi = 40 deg rough -> capped at 35 deg)
  {
    const m = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
    m.materials.S1.phi = 40;
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, true);
    near(assert, r.deltaK, 35, 1e-12);
    assert.ok(r.warnings.includes('W_WALL_DELTA_LIMIT'));
  }

  // 12) W_WALL_NO_DRIVING (resisting horizontal extra force -> E_T,d <= 0)
  {
    const m = makeCantileverModel({
      earthPressure: 'active',
      deltaWall: 0,
      extraLoads: [{ kind: 'force', Fx: 200, Fz: 0, x: 1.5, z: 1, type: 'G', effect: 'favourable', name: 'Anchor' }],
    });
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, true);
    assert.equal(r.ok, true);
    assert.equal(r.utilisation, 0);
    assert.ok(r.warnings.includes('W_WALL_NO_DRIVING'));
  }

  // 13) W_WALL_SEISMIC (kh > 0)
  {
    const m = makeCantileverModel({ earthPressure: 'active', deltaWall: 0 });
    m.seismic = { kh: 0.1 };
    const r = analyzeWall(m, 'M1');
    assert.equal(r.valid, true);
    assert.ok(r.warnings.includes('W_WALL_SEISMIC'));
  }

  // Unknown structure id in analyzeWall throws ModelError(E_WALL_INVALID)
  assert.throws(() => analyzeWall(makeCantileverModel({}), 'NO_SUCH_WALL'), (err) => {
    return err instanceof ModelError && err.code === 'E_WALL_INVALID';
  });
});

// ---------------------------------------------------------------------------
// 7. Models without `wall`: analyze() bit-identical, no `walls` field;
//    adding `wall` does not alter slope stability results (SPEC 17)
// ---------------------------------------------------------------------------

test('7. Models without wall have no walls field; adding wall leaves slope analysis bit-identical', () => {
  const w1 = loadBenchmark('W1_wall_fixed');
  const rWithout = analyze(w1);
  assert.equal('walls' in rWithout, false, 'analyze() without wall must not have walls field');

  const w1WithWall = structuredClone(w1);
  w1WithWall.structures[0].wall = {};
  const rWith = analyze(w1WithWall);
  assert.equal(Array.isArray(rWith.walls), true);
  assert.equal(rWith.walls.length, 1);

  // Strip walls and assert bit-identical slope stability output
  const { walls: _ignored, ...slopeOnly } = rWith;
  assert.deepEqual(slopeOnly, rWithout);
});

// ---------------------------------------------------------------------------
// 8. Bounds of an entered deltaWall (order 35 addendum 1; SPEC 1.2, 20.2, 27a #2)
// ---------------------------------------------------------------------------

/** Validation errors for deltaWall on the path of the wall field. */
function deltaWallErrors(model) {
  return validateModel(model).errors.filter(
    (e) => e.code === 'E_WALL_INVALID' && e.path === 'structures[0].wall.deltaWall',
  );
}

/** Cantilever wall with two layers on the substitute wall, boundary at z = 2. */
function makeTwoLayerModel(phiUpper, phiLower, wallOverride) {
  const m = makeCantileverModel(wallOverride);
  const sand = m.materials.S1;
  m.materials = { S1: { ...sand, phi: phiUpper }, S2: { ...sand, phi: phiLower } };
  m.layers = [
    { material: 'S1', top: null },
    { material: 'S2', top: [[-10, 2], [15, 2]] },
  ];
  return m;
}

test('8a. deltaWall = phi\' is valid; phi\' + 0.1 is E_WALL_INVALID', () => {
  for (const earthPressure of ['active', 'increasedActive']) {
    const atPhi = makeCantileverModel({ earthPressure, deltaWall: 30 });
    assert.deepEqual(validateModel(atPhi).errors, [], `${earthPressure}: deltaWall = phi'`);
    assert.equal(analyzeWall(atPhi, 'M1').valid, true);

    const above = makeCantileverModel({ earthPressure, deltaWall: 30.1 });
    assert.equal(deltaWallErrors(above).length, 1, `${earthPressure}: deltaWall = phi' + 0.1`);
    assert.throws(
      () => analyzeWall(above, 'M1'),
      (err) => err instanceof ModelError && err.code === 'E_WALL_INVALID',
    );
  }
});

test('8b. deltaWall must not exceed phi\' of any layer on the substitute wall', () => {
  for (const [upper, lower] of [[30, 35], [35, 30]]) {
    const ok = makeTwoLayerModel(upper, lower, { earthPressure: 'active', deltaWall: 30 });
    assert.deepEqual(validateModel(ok).errors, [], `phi' ${upper}/${lower}, deltaWall 30`);
    assert.equal(analyzeWall(ok, 'M1').Kh.length, 2, 'both layers lie on the substitute wall');

    const bad = makeTwoLayerModel(upper, lower, { earthPressure: 'active', deltaWall: 32 });
    assert.equal(deltaWallErrors(bad).length, 1, `phi' ${upper}/${lower}, deltaWall 32`);
  }
});

test('8c. atRest ignores an entered deltaWall (delta = beta), no check against phi\'', () => {
  const m = makeCantileverModel({ earthPressure: 'atRest', deltaWall: 32 });
  assert.deepEqual(validateModel(m).errors, []);
  assert.equal(analyzeWall(m, 'M1').Kh[0].delta, 0);
});
