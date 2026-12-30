/*
 * BuckBench probe solver.
 *
 * Model: non-ideal buck converter with high-side switch resistance Ron,
 * inductor winding resistance RL and a constant-drop freewheel diode Vf.
 * The state is x = [iL, vC]. Each conduction mode is an affine ODE
 * x' = A x + b and is advanced analytically (2x2 matrix exponential).
 * The freewheel diode turns off when iL reaches zero; the remaining
 * part of the off interval is the DCM idle mode, in which C discharges
 * into R.
 *
 * This is an independent feasibility probe for a larger benchmark item,
 * not the final deliverable. It intentionally contains no UI framework.
 */

export const DEFAULTS = Object.freeze({
  Vin: 12,
  D: 0.5,
  f: 100_000,
  L: 100e-6,
  C: 100e-6,
  R: 10,
  Ron: 0.02,
  RL: 0.05,
  Vf: 0.35,
});

const NEG = -1e-12;

function det2(m) {
  return m[0][0] * m[1][1] - m[0][1] * m[1][0];
}

function mul2(a, b) {
  return [
    [a[0][0] * b[0][0] + a[0][1] * b[1][0], a[0][0] * b[0][1] + a[0][1] * b[1][1]],
    [a[1][0] * b[0][0] + a[1][1] * b[1][0], a[1][0] * b[0][1] + a[1][1] * b[1][1]],
  ];
}

function apply2(a, v) {
  return [a[0][0] * v[0] + a[0][1] * v[1], a[1][0] * v[0] + a[1][1] * v[1]];
}

function add2(a, b) {
  return [a[0] + b[0], a[1] + b[1]];
}

function sub2(a, b) {
  return [a[0] - b[0], a[1] - b[1]];
}

function expm2(a, t) {
  const tr = a[0][0] + a[1][1];
  const d = det2(a);
  const disc = tr * tr - 4 * d;
  const scale = Math.max(tr * tr, Math.abs(4 * d), 1e-30);

  if (disc < -1e-12 * scale) {
    const sigma = tr / 2;
    const mu = Math.sqrt(-disc) / 2;
    const b = [
      [a[0][0] - sigma, a[0][1]],
      [a[1][0], a[1][1] - sigma],
    ];
    const c = Math.cos(mu * t);
    const s = Math.sin(mu * t) / mu;
    const e = Math.exp(sigma * t);
    return [
      [e * (c + s * b[0][0]), e * s * b[0][1]],
      [e * s * b[1][0], e * (c + s * b[1][1])],
    ];
  }

  if (disc > 1e-12 * scale) {
    const root = Math.sqrt(disc);
    const l1 = (tr + root) / 2;
    const l2 = (tr - root) / 2;
    const e1 = Math.exp(l1 * t);
    const e2 = Math.exp(l2 * t);
    const a1 = [
      [a[0][0] - l2, a[0][1]],
      [a[1][0], a[1][1] - l2],
    ];
    const a2 = [
      [a[0][0] - l1, a[0][1]],
      [a[1][0], a[1][1] - l1],
    ];
    return [
      [
        (e1 * a1[0][0] - e2 * a2[0][0]) / (l1 - l2),
        (e1 * a1[0][1] - e2 * a2[0][1]) / (l1 - l2),
      ],
      [
        (e1 * a1[1][0] - e2 * a2[1][0]) / (l1 - l2),
        (e1 * a1[1][1] - e2 * a2[1][1]) / (l1 - l2),
      ],
    ];
  }

  const lambda = tr / 2;
  const b = [
    [a[0][0] - lambda, a[0][1]],
    [a[1][0], a[1][1] - lambda],
  ];
  const e = Math.exp(lambda * t);
  return [
    [e * (1 + t * b[0][0]), e * t * b[0][1]],
    [e * t * b[1][0], e * (1 + t * b[1][1])],
  ];
}

function matrices(p) {
  const aOn = [
    [-(p.Ron + p.RL) / p.L, -1 / p.L],
    [1 / p.C, -1 / (p.R * p.C)],
  ];
  const aOff = [
    [-p.RL / p.L, -1 / p.L],
    [1 / p.C, -1 / (p.R * p.C)],
  ];
  return {
    aOn,
    bOn: [p.Vin / p.L, 0],
    aOff,
    bOff: [-p.Vf / p.L, 0],
  };
}

/**
 * Exact state transition for x' = A x + b over t.
 */
function flow(x, a, b, t) {
  const d = det2(a);
  const xss = [
    (-b[0] * a[1][1] + a[0][1] * b[1]) / d,
    (-a[0][0] * b[1] + a[1][0] * b[0]) / d,
  ];
  const e = expm2(a, t);
  return add2(xss, apply2(e, sub2(x, xss)));
}

function idle(x, p, t) {
  return [0, x[1] * Math.exp(-t / (p.R * p.C))];
}

function paramsValid(p) {
  return Object.entries(p).every(([, v]) => Number.isFinite(v)) &&
    p.Vin > 0 && p.D > 0 && p.D < 1 && p.f > 0 && p.L > 0 &&
    p.C > 0 && p.R > 0 && p.Ron >= 0 && p.RL >= 0 && p.Vf >= 0;
}

/**
 * Find iL=0 inside the diode-conducting part of the off interval.
 * iL is monotone decreasing while the diode conducts, so bisection is safe.
 */
function findCurrentZero(xOffStart, p, tOff, m = matrices(p)) {
  let lo = 0;
  let hi = tOff;
  let fLo = xOffStart[0];
  let fHi = flow(xOffStart, m.aOff, m.bOff, hi)[0];
  // Illinois (modified regula falsi): retains a bracket and converges in
  // far fewer evaluations than plain bisection for a smooth current tail.
  for (let i = 0; i < 24; i++) {
    const candidate = (lo * fHi - hi * fLo) / (fHi - fLo);
    const t =
      Number.isFinite(candidate) && candidate > lo + 1e-18 && candidate < hi - 1e-18
        ? candidate
        : (lo + hi) / 2;
    const ft = flow(xOffStart, m.aOff, m.bOff, t)[0];
    if (Math.abs(ft) < 1e-13 || hi - lo < tOff * 1e-12) return t;
    if (ft > 0) {
      lo = t;
      fLo = ft;
      fHi /= 2;
    } else {
      hi = t;
      fHi = ft;
      fLo /= 2;
    }
  }
  return (lo + hi) / 2;
}

function simulateOnePeriod(x0, p, opts = {}) {
  const T = 1 / p.f;
  const tOn = p.D * T;
  const tOff = T - tOn;
  const m = matrices(p);
  const segments = [];
  const onStart = [x0[0], x0[1]];
  const onEnd = flow(x0, m.aOn, m.bOn, tOn);
  segments.push({
    mode: "ON",
    t0: 0,
    t1: tOn,
    x0: onStart,
    x1: onEnd,
  });

  let xEnd;
  let mode = "DCM";
  let zeroFraction = 1;
  if (onEnd[0] <= 1e-15) {
    xEnd = idle([0, onEnd[1]], p, tOff);
    segments.push({
      mode: "IDLE",
      t0: tOn,
      t1: T,
      x0: [0, onEnd[1]],
      x1: xEnd,
    });
    zeroFraction = 0;
  } else {
    const fullOff = flow(onEnd, m.aOff, m.bOff, tOff);
    if (fullOff[0] >= -1e-12) {
      mode = "CCM";
      xEnd = fullOff;
      segments.push({
        mode: "OFF",
        t0: tOn,
        t1: T,
        x0: onEnd,
        x1: xEnd,
      });
    } else {
      const tz = findCurrentZero(onEnd, p, tOff, m);
      zeroFraction = tz / tOff;
      const xZero = flow(onEnd, m.aOff, m.bOff, tz);
      xZero[0] = 0;
      segments.push({
        mode: "OFF",
        t0: tOn,
        t1: tOn + tz,
        x0: onEnd,
        x1: xZero,
      });
      const rem = tOff - tz;
      const vEnd = idle(xZero, p, rem);
      if (rem > 1e-15) {
        segments.push({
          mode: "IDLE",
          t0: tOn + tz,
          t1: T,
          x0: xZero,
          x1: vEnd,
        });
      }
      xEnd = vEnd;
    }
  }

  return { xEnd, segments, mode, zeroFraction, T, tOn, tOff, matrices: m };
}

function ccmFixedPoint(p) {
  const T = 1 / p.f;
  const tOn = p.D * T;
  const tOff = T - tOn;
  const m = matrices(p);
  const eOn = expm2(m.aOn, tOn);
  const eOff = expm2(m.aOff, tOff);
  const cOn = flow([0, 0], m.aOn, m.bOn, tOn);
  const cOff = flow([0, 0], m.aOff, m.bOff, tOff);
  const pMap = mul2(eOff, eOn);
  const q = add2(apply2(eOff, cOn), cOff);
  const at = [
    [1 - pMap[0][0], -pMap[0][1]],
    [-pMap[1][0], 1 - pMap[1][1]],
  ];
  const d = det2(at);
  if (Math.abs(d) < 1e-15) return null;
  const x0 = [
    (q[0] * at[1][1] - at[0][1] * q[1]) / d,
    (at[0][0] * q[1] - at[1][0] * q[0]) / d,
  ];
  const onEnd = flow(x0, m.aOn, m.bOn, tOn);
  const offEnd = flow(onEnd, m.aOff, m.bOff, tOff);
  return { x0, onEnd, offEnd };
}

function gDcm(v0, p) {
  const T = 1 / p.f;
  const tOn = p.D * T;
  const tOff = T - tOn;
  const m = matrices(p);
  const onEnd = flow([0, v0], m.aOn, m.bOn, tOn);
  let xEnd;
  if (onEnd[0] <= 1e-15) {
    xEnd = idle([0, onEnd[1]], p, tOff);
  } else {
    const fullOff = flow(onEnd, m.aOff, m.bOff, tOff);
    if (fullOff[0] <= 0) {
      const tz = findCurrentZero(onEnd, p, tOff, m);
      const xz = flow(onEnd, m.aOff, m.bOff, tz);
      xz[0] = 0;
      xEnd = idle(xz, p, tOff - tz);
    } else {
      // The candidate starts with zero current but is still in CCM,
      // so it is not a valid DCM steady state.
      xEnd = fullOff;
    }
  }
  return xEnd;
}

function dcmFixedPoint(p) {
  const g = (v) => {
    const out = gDcm(v, p);
    return { g: out[1] - v, iEnd: out[0] };
  };
  let lo = Math.min(p.Vin * 1e-5, p.D * p.Vin * 1e-4);
  let hi = p.Vin * (1 - 1e-8);
  let gLo = g(lo);
  let gHi = g(hi);

  // Usually the physical positive root is isolated by these two bounds.
  // If an extreme diode drop bends the curve, find a bracket on a log grid.
  if (!(gLo.g > 0 && gHi.g < 0)) {
    const points = [];
    for (let i = 0; i < 14; i++) {
      const v = p.Vin * 10 ** (-5 + (4.999 * i) / 13);
      points.push({ v, ...g(v) });
    }
    let found = false;
    for (let i = 0; i < points.length - 1; i++) {
      if (points[i].g >= 0 && points[i + 1].g <= 0) {
        lo = points[i].v;
        hi = points[i + 1].v;
        gLo = points[i];
        gHi = points[i + 1];
        found = true;
        break;
      }
    }
    if (!found) return null;
  }

  // Illinois iteration. Each residual requires an inner current-zero event.
  for (let i = 0; i < 40; i++) {
    const candidate = (lo * gHi.g - hi * gLo.g) / (gHi.g - gLo.g);
    const v =
      Number.isFinite(candidate) && candidate > lo + 1e-18 && candidate < hi - 1e-18
        ? candidate
        : (lo + hi) / 2;
    const out = g(v);
    if (Math.abs(out.g) < 1e-11 || hi - lo < p.Vin * 1e-12) {
      return { x0: [0, v], xEnd: [0, v], iEnd: out.iEnd };
    }
    if (out.g > 0) {
      lo = v;
      gLo = out;
      gHi.g /= 2;
    } else {
      hi = v;
      gHi = out;
      gLo.g /= 2;
    }
  }
  return null;
}

function solveOperatingPoint(p) {
  const ccm = ccmFixedPoint(p);
  if (ccm && ccm.x0[0] > 1e-9 && ccm.offEnd[0] >= -1e-9) {
    return { mode: "CCM", x0: ccm.x0 };
  }
  const dcm = dcmFixedPoint(p);
  if (dcm && dcm.iEnd <= 1e-7) return { mode: "DCM", x0: dcm.x0 };
  // Last-resort fallback: a long transient run. Useful near a boundary
  // where neither closed-form check is well conditioned.
  let x = [0, 0];
  const T = 1 / p.f;
  const steps = 200_000;
  for (let i = 0; i < steps; i++) x = simulateOnePeriod(x, p).xEnd;
  return { mode: simulateOnePeriod(x, p).mode, x0: x };
}

function switchNodeValue(x, p, mode) {
  if (mode === "ON") return p.Vin - x[0] * p.Ron;
  if (mode === "OFF") return -p.Vf;
  if (mode === "IDLE") return x[1];
  return NaN;
}

/**
 * Build one steady-state period with a dense, event-aligned sample array.
 */
function samplePeriod(x0, p, period) {
  const n = 900;
  const samples = [];
  const segments = period.segments;
  for (let s = 0; s < segments.length; s++) {
    const seg = segments[s];
    const count = Math.max(24, Math.round(n * ((seg.t1 - seg.t0) / period.T)));
    for (let i = 0; i <= count; i++) {
      if (s > 0 && i === 0) continue;
      const u = i / count;
      const t = seg.t0 + (seg.t1 - seg.t0) * u;
      let x;
      if (seg.mode === "ON") {
        x = flow(seg.x0, period.matrices.aOn, period.matrices.bOn, t - seg.t0);
      } else if (seg.mode === "OFF") {
        x = flow(seg.x0, period.matrices.aOff, period.matrices.bOff, t - seg.t0);
      } else {
        x = idle(seg.x0, p, t - seg.t0);
      }
      const sample = {
        t,
        iL: x[0],
        vC: x[1],
        vSW: switchNodeValue(x, p, seg.mode),
        iD: seg.mode === "OFF" ? x[0] : 0,
        iS: seg.mode === "ON" ? x[0] : 0,
        mode: seg.mode,
      };
      samples.push(sample);
    }
  }

  // Deduplicate event-boundary duplicates by time and mode.
  const clean = [];
  for (const s of samples) {
    const last = clean[clean.length - 1];
    if (last && Math.abs(last.t - s.t) < 1e-16 && last.mode === s.mode) continue;
    clean.push(s);
  }

  // Integrate over the period with the dense samples. Event boundaries are
  // included, so trapezoidal integration does not smear a conduction change.
  let energyIn = 0;
  let energyOut = 0;
  let energyRon = 0;
  let energyRL = 0;
  let energyVf = 0;
  let intV = 0;
  let intI = 0;
  for (let i = 1; i < clean.length; i++) {
    const a = clean[i - 1];
    const b = clean[i];
    const dt = b.t - a.t;
    if (dt <= 0) continue;
    const ia = (a.iS + b.iS) / 2;
    const id = (a.iD + b.iD) / 2;
    const il = (a.iL + b.iL) / 2;
    const v = (a.vC + b.vC) / 2;
    energyIn += p.Vin * ia * dt;
    energyOut += (v * v) / p.R * dt;
    energyRon += p.Ron * ia * ia * dt;
    energyRL += p.RL * il * il * dt;
    energyVf += p.Vf * id * dt;
    intV += v * dt;
    intI += il * dt;
  }
  const T = period.T;
  const waveform = clean;
  const metrics = {
    vOutAvg: intV / T,
    iLAvg: intI / T,
    vOutRipplePkPk: Math.max(...clean.map((s) => s.vC)) - Math.min(...clean.map((s) => s.vC)),
    iLRipplePkPk: Math.max(...clean.map((s) => s.iL)) - Math.min(...clean.map((s) => s.iL)),
    iLMin: Math.min(...clean.map((s) => s.iL)),
    iLMax: Math.max(...clean.map((s) => s.iL)),
    vOutMin: Math.min(...clean.map((s) => s.vC)),
    vOutMax: Math.max(...clean.map((s) => s.vC)),
    pIn: energyIn / T,
    pOut: energyOut / T,
    pRon: energyRon / T,
    pRL: energyRL / T,
    pVf: energyVf / T,
    efficiency: energyOut / energyIn,
    energyResidual: (energyIn - energyOut - energyRon - energyRL - energyVf) / energyIn,
  };
  return { waveform, metrics };
}

export function validParams(p) {
  return paramsValid(p);
}

export function simulateBuck(params) {
  if (!paramsValid(params)) throw new Error("Invalid buck converter parameters");
  const p = { ...DEFAULTS, ...params };
  const op = solveOperatingPoint(p);
  const period = simulateOnePeriod(op.x0, p);
  const { waveform, metrics } = samplePeriod(op.x0, p, period);
  const residual = Math.max(
    Math.abs(period.xEnd[0] - op.x0[0]) / Math.max(1e-9, Math.abs(metrics.iLMax - metrics.iLMin) + 1e-12),
    Math.abs(period.xEnd[1] - op.x0[1]) / Math.max(1e-9, metrics.vOutMax - metrics.vOutMin + 1e-12),
  );
  return {
    params: p,
    mode: period.mode,
    waveform,
    metrics: {
      ...metrics,
      periodicResidual: residual,
      duty: p.D,
      switchingFrequency: p.f,
      period: 1 / p.f,
    },
    event: {
      tOn: period.tOn,
      tOff: period.tOff,
      zeroFraction: period.zeroFraction,
    },
  };
}

export function analyticCcm(p) {
  // Exact ideal CCM voltage relation extended with series drops and a
  // constant diode forward voltage. Useful as an independent CCM check.
  // Vo [1 + (D*Ron + RL)/R] = D*Vin - (1-D)*Vf
  const q = p.D * p.Vin - (1 - p.D) * p.Vf;
  const denom = 1 + (p.D * p.Ron + p.RL) / p.R;
  return q / denom;
}

export const testUtils = {
  flow,
  expm2,
  simulateOnePeriod,
  gDcm,
  ccmFixedPoint,
  dcmFixedPoint,
};
