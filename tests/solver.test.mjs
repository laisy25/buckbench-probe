import test from "node:test";
import assert from "node:assert/strict";
import { simulateBuck, analyticCcm } from "../src/solver.mjs";

const DEFAULT = {
  Vin: 12, D: 0.5, f: 100_000, L: 100e-6, C: 100e-6, R: 10,
  Ron: 0.02, RL: 0.05, Vf: 0.35,
};

const rel = (a, b) => Math.abs(a - b) / Math.max(Math.abs(b), 1e-12);

test("non-ideal CCM average output matches the independent analytic relation", () => {
  const r = simulateBuck(DEFAULT);
  assert.equal(r.mode, "CCM");
  assert.ok(
    rel(r.metrics.vOutAvg, analyticCcm(DEFAULT)) < 5e-4,
    `Vo=${r.metrics.vOutAvg}, analytic=${analyticCcm(DEFAULT)}`,
  );
});

test("ideal CCM output equals D*Vin and inductor ripple matches volt-second balance", () => {
  const p = { ...DEFAULT, D: 0.37, L: 220e-6, C: 220e-6, R: 12, Ron: 0, RL: 0, Vf: 0 };
  const r = simulateBuck(p);
  assert.equal(r.mode, "CCM");
  assert.ok(rel(r.metrics.vOutAvg, p.D * p.Vin) < 2e-4);
  const expectedRipple = (p.Vin * (1 - p.D) * p.D) / (p.f * p.L);
  assert.ok(rel(r.metrics.iLRipplePkPk, expectedRipple) < 0.02);
});

test("ideal DCM output agrees with the closed-form DCM conversion ratio", () => {
  const p = {
    Vin: 12, D: 0.5, f: 100_000, L: 22e-6, C: 100e-6, R: 10,
    Ron: 0, RL: 0, Vf: 0,
  };
  const r = simulateBuck(p);
  assert.equal(r.mode, "DCM");
  const k = (2 * p.L) / (p.R * (1 / p.f));
  const m = 2 / (1 + Math.sqrt(1 + (4 * k) / (p.D * p.D)));
  assert.ok(rel(r.metrics.vOutAvg, m * p.Vin) < 0.01);
});

test("DCM clamps inductor current at zero and reports an idle interval", () => {
  const p = { ...DEFAULT, L: 47e-6, R: 50 };
  const r = simulateBuck(p);
  assert.equal(r.mode, "DCM");
  assert.ok(r.metrics.iLMin >= -1e-9);
  assert.ok(r.event.zeroFraction > 0 && r.event.zeroFraction < 1);
});

test("DCM light-load output rises above D*Vin while efficiency stays physical", () => {
  const p = { ...DEFAULT, L: 47e-6, R: 50 };
  const r = simulateBuck(p);
  assert.equal(r.mode, "DCM");
  assert.ok(r.metrics.vOutAvg > p.D * p.Vin);
  assert.ok(r.metrics.efficiency > 0 && r.metrics.efficiency < 1);
});

test("reported period is periodic and energy closes to within 0.6 percent", () => {
  const cases = [DEFAULT, { ...DEFAULT, L: 47e-6, R: 50 }];
  for (const p of cases) {
    const r = simulateBuck(p);
    assert.ok(r.metrics.periodicResidual < 1e-8, `periodicResidual=${r.metrics.periodicResidual}`);
    assert.ok(Math.abs(r.metrics.energyResidual) < 0.006, `energyResidual=${r.metrics.energyResidual}`);
  }
});

test("sweep across CCM/DCM settings returns finite states and physical waveforms", () => {
  for (const L of [22e-6, 47e-6, 100e-6, 220e-6]) {
    for (const R of [5, 10, 25, 50]) {
      const r = simulateBuck({ ...DEFAULT, L, R });
      assert.ok(["CCM", "DCM"].includes(r.mode));
      assert.ok(Number.isFinite(r.metrics.vOutAvg));
      assert.ok(r.metrics.iLMin >= -1e-9, `L=${L}, R=${R}, iLmin=${r.metrics.iLMin}`);
      assert.ok(Number.isFinite(r.metrics.efficiency));
      assert.ok(r.metrics.efficiency > 0 && r.metrics.efficiency <= 1 + 1e-9);
      assert.ok(r.metrics.periodicResidual < 1e-7);
    }
  }
});

test("graphical samples are ordered and cover one full period", () => {
  const r = simulateBuck(DEFAULT);
  const first = r.waveform[0];
  const last = r.waveform[r.waveform.length - 1];
  assert.equal(first.t, 0);
  assert.ok(rel(last.t, 1 / DEFAULT.f) < 1e-9);
  for (let i = 1; i < r.waveform.length; i++) {
    assert.ok(r.waveform[i].t >= r.waveform[i - 1].t);
  }
});
