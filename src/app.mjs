import { DEFAULTS, simulateBuck } from "./solver.mjs";

const CONTROLS = [
  { key: "Vin", label: "输入电压", symbol: "Vin", unit: "V", min: 5, max: 24, step: 0.1, digits: 1 },
  { key: "D", label: "占空比", symbol: "D", unit: "", min: 0.1, max: 0.9, step: 0.01, digits: 2 },
  { key: "f", label: "开关频率", symbol: "f", unit: "kHz", min: 20, max: 200, step: 1, digits: 0 },
  { key: "L", label: "电感", symbol: "L", unit: "µH", min: 10, max: 470, step: 1, digits: 0 },
  { key: "C", label: "输出电容", symbol: "C", unit: "µF", min: 10, max: 470, step: 1, digits: 0 },
  { key: "R", label: "负载", symbol: "R", unit: "Ω", min: 2, max: 50, step: 0.5, digits: 1 },
  { key: "Ron", label: "开关导通电阻", symbol: "Ron", unit: "mΩ", min: 0, max: 100, step: 1, digits: 0 },
  { key: "RL", label: "电感绕组电阻", symbol: "RL", unit: "mΩ", min: 0, max: 200, step: 1, digits: 0 },
  { key: "Vf", label: "二极管正向压降", symbol: "Vf", unit: "V", min: 0, max: 0.8, step: 0.01, digits: 2 },
];

const PRESETS = {
  default: {
    Vin: 12, D: 0.5, f: 100, L: 100, C: 100, R: 10, Ron: 20, RL: 50, Vf: 0.35,
  },
  dcm: {
    Vin: 12, D: 0.5, f: 100, L: 47, C: 100, R: 50, Ron: 20, RL: 50, Vf: 0.35,
  },
  ideal: {
    Vin: 12, D: 0.5, f: 100, L: 220, C: 100, R: 10, Ron: 0, RL: 0, Vf: 0,
  },
};

const state = { ...PRESETS.default };
let result = null;
let cursor = 0.36;
let frame = 0;

const el = (id) => document.getElementById(id);
const controlsHost = el("controls");
const voltageCanvas = el("voltageChart");
const currentCanvas = el("currentChart");

const fmt = (value, digits = 2) => Number(value).toFixed(digits);
const fmtVolts = (value) => {
  const abs = Math.abs(value);
  if (abs < 1) return `${(value * 1000).toFixed(2)} mV`;
  return `${value.toFixed(3)} V`;
};
const fmtAmps = (value) => {
  const abs = Math.abs(value);
  if (abs < 1) return `${(value * 1000).toFixed(1)} mA`;
  return `${value.toFixed(3)} A`;
};
const fmtWatts = (value) => `${value.toFixed(3)} W`;
const fmtParam = (control, value) =>
  `${Number(value).toFixed(control.digits)}${control.unit ? ` ${control.unit}` : ""}`;

function toSolverParams() {
  return {
    Vin: state.Vin,
    D: state.D,
    f: state.f * 1000,
    L: state.L * 1e-6,
    C: state.C * 1e-6,
    R: state.R,
    Ron: state.Ron * 1e-3,
    RL: state.RL * 1e-3,
    Vf: state.Vf,
  };
}

function makeControls() {
  controlsHost.replaceChildren();
  for (const control of CONTROLS) {
    const wrap = document.createElement("div");
    wrap.className = "control";

    const head = document.createElement("div");
    head.className = "control-head";

    const name = document.createElement("label");
    name.className = "control-name";
    name.htmlFor = `control-${control.key}`;
    name.innerHTML = `${control.label} <code>${control.symbol}</code>`;

    const value = document.createElement("output");
    value.className = "control-value";
    value.htmlFor = `control-${control.key}`;
    value.textContent = fmtParam(control, state[control.key]);

    head.append(name, value);

    const input = document.createElement("input");
    input.id = `control-${control.key}`;
    input.type = "range";
    input.min = control.min;
    input.max = control.max;
    input.step = control.step;
    input.value = state[control.key];
    input.setAttribute("aria-label", `${control.label} ${control.symbol}，单位 ${control.unit || "无"}`);
    input.addEventListener("input", () => {
      state[control.key] = Number(input.value);
      value.textContent = fmtParam(control, state[control.key]);
      document.querySelectorAll(".preset").forEach((button) => button.classList.remove("is-active"));
      schedule();
    });

    wrap.append(head, input);
    controlsHost.append(wrap);
  }
}

function loadPreset(name) {
  Object.assign(state, PRESETS[name]);
  makeControls();
  document.querySelectorAll(".preset").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.preset === name);
  });
  schedule();
}

function schedule() {
  if (frame) return;
  frame = requestAnimationFrame(() => {
    frame = 0;
    recompute();
  });
}

function recompute() {
  try {
    result = simulateBuck(toSolverParams());
    render();
  } catch (error) {
    console.error(error);
    el("modeNote").textContent = `当前参数无法求解：${error.message}`;
  }
}

function render() {
  if (!result) return;
  const { metrics: m, mode } = result;
  const isDcm = mode === "DCM";
  const badge = el("modeBadge");
  badge.textContent = isDcm ? "DCM 断续" : "CCM 连续";
  badge.classList.toggle("is-dcm", isDcm);

  el("clockLine").textContent =
    `f ${state.f.toFixed(0)} kHz · T ${(1e6 / (state.f * 1000)).toFixed(2)} µs · D ${state.D.toFixed(2)}`;
  el("vinLabel").textContent = `Vin ${state.Vin.toFixed(1)} V`;
  el("ronLabel").textContent = `Ron ${state.Ron.toFixed(0)} mΩ`;
  el("rlLabel").textContent = `RL ${state.RL.toFixed(0)} mΩ`;
  el("vfLabel").textContent = `D · Vf ${state.Vf.toFixed(2)} V`;
  el("voutLabel").textContent = `Vo ${m.vOutAvg.toFixed(2)} V`;
  el("ilLabel").textContent = `iL ${m.iLAvg.toFixed(2)} A`;

  el("voutAvg").textContent = fmtVolts(m.vOutAvg);
  el("voutRipple").textContent = fmtVolts(m.vOutRipplePkPk);
  el("ilRipple").textContent = fmtAmps(m.iLRipplePkPk);
  el("efficiency").textContent = `${(m.efficiency * 100).toFixed(2)}%`;
  el("pIn").textContent = fmtWatts(m.pIn);
  const idleWhole = isDcm ? (1 - state.D) * (1 - result.event.zeroFraction) : 0;
  el("idlePercent").textContent = `${(idleWhole * 100).toFixed(1)}%`;
  el("residual").textContent = `周期残差 ${m.periodicResidual.toExponential(1)}`;

  el("modeNote").textContent = isDcm
    ? `电感电流在关断段 ${(result.event.zeroFraction * 100).toFixed(1)}% 处回零；其余 ${(idleWhole * 100).toFixed(1)}% 周期为零电流空档。`
    : "连续导通：二极管在整个关断区间续流，电感电流始终大于零。";

  updateCursor();
}

function sampleAt(t) {
  const w = result.waveform;
  let lo = 0;
  let hi = w.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (w[mid].t <= t) lo = mid;
    else hi = mid;
  }
  const a = w[lo];
  const b = w[hi];
  const dt = b.t - a.t;
  const f = dt > 1e-18 ? Math.min(1, Math.max(0, (t - a.t) / dt)) : 0;
  return {
    t,
    iL: a.iL + (b.iL - a.iL) * f,
    vC: a.vC + (b.vC - a.vC) * f,
    vSW: a.vSW + (b.vSW - a.vSW) * f,
    mode: f < 0.5 ? a.mode : b.mode,
  };
}

function updateCursor() {
  if (!result) return;
  const T = result.event.tOn + result.event.tOff;
  const t = cursor * T;
  const s = sampleAt(t);
  el("cursorTime").textContent = `${(t * 1e6).toFixed(2)} µs`;
  el("cursorVsw").textContent = `${s.vSW.toFixed(2)} V`;
  el("cursorVout").textContent = `${s.vC.toFixed(2)} V`;
  el("cursorIl").textContent = `${s.iL.toFixed(2)} A`;
  el("cursorMode").textContent = s.mode;
  drawCharts();
}

function setupCanvas(canvas) {
  const dpr = window.devicePixelRatio || 1;
  const rect = canvas.getBoundingClientRect();
  const width = Math.max(280, Math.round(rect.width));
  const height = Math.max(140, Math.round(rect.height));
  if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
  }
  const ctx = canvas.getContext("2d");
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);
  return { ctx, width, height };
}

function drawAxes(ctx, width, height, yMin, yMax, yLabel, xTicks, xMax, yDigits) {
  const pad = { l: 53, r: 13, t: 15, b: 26 };
  const plotW = width - pad.l - pad.r;
  const plotH = height - pad.t - pad.b;
  const xOf = (t) => pad.l + (t / xMax) * plotW;
  const yOf = (v) => pad.t + ((yMax - v) / (yMax - yMin)) * plotH;

  ctx.save();
  ctx.font = '10px "Cascadia Mono", Consolas, monospace';
  ctx.textBaseline = "middle";
  ctx.strokeStyle = "#1d281f";
  ctx.lineWidth = 1;
  ctx.fillStyle = "#6b766b";
  ctx.textAlign = "right";

  for (let i = 0; i <= 4; i++) {
    const value = yMin + ((yMax - yMin) * i) / 4;
    const y = yOf(value);
    ctx.beginPath();
    ctx.moveTo(pad.l, y);
    ctx.lineTo(width - pad.r, y);
    ctx.stroke();
    ctx.fillText(value.toFixed(yDigits), pad.l - 8, y);
  }

  ctx.strokeStyle = "#334036";
  ctx.beginPath();
  ctx.moveTo(pad.l, pad.t);
  ctx.lineTo(pad.l, height - pad.b);
  ctx.lineTo(width - pad.r, height - pad.b);
  ctx.stroke();

  ctx.fillStyle = "#7a8679";
  for (const tick of xTicks) {
    ctx.textAlign = tick.value >= xMax ? "right" : tick.value === 0 ? "left" : "center";
    ctx.fillText(tick.label, xOf(tick.value), height - 9);
  }
  ctx.textAlign = "center";

  ctx.save();
  ctx.translate(13, pad.t + plotH / 2);
  ctx.rotate(-Math.PI / 2);
  ctx.fillStyle = "#8a9689";
  ctx.textAlign = "center";
  ctx.fillText(yLabel, 0, 0);
  ctx.restore();

  return { xOf, yOf, pad, plotW, plotH };
}

function linePath(ctx, waveform, xOf, yOf, pick, color, width, dash = []) {
  if (!waveform.length) return;
  ctx.save();
  ctx.beginPath();
  ctx.rect(53, 15, ctx.canvas.clientWidth - 66, ctx.canvas.clientHeight - 41);
  ctx.clip();
  ctx.beginPath();
  for (let i = 0; i < waveform.length; i++) {
    const p = waveform[i];
    const x = xOf(p.t);
    const y = yOf(pick(p));
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.setLineDash(dash);
  ctx.lineJoin = "round";
  ctx.lineCap = "round";
  ctx.stroke();
  ctx.restore();
}

function drawCharts() {
  if (!result) return;
  const waveform = result.waveform;
  const T = result.event.tOn + result.event.tOff;
  const { Vin } = state;

  const voltage = setupCanvas(voltageCanvas);
  const vMin = Math.min(-Math.max(0.8, state.Vf + 0.3), result.metrics.vOutMin - 0.5);
  const vMax = Math.max(Vin + 0.5, result.metrics.vOutMax + 0.5);
  const vAxes = drawAxes(
    voltage.ctx,
    voltage.width,
    voltage.height,
    Math.floor(vMin),
    Math.ceil(vMax),
    "电压 / V",
    [
      { value: 0, label: "0" },
      { value: T / 2, label: `${(T * 5e5).toFixed(1)} µs` },
      { value: T, label: `${(T * 1e6).toFixed(1)} µs` },
    ],
    T,
    0,
  );

  linePath(voltage.ctx, waveform, vAxes.xOf, vAxes.yOf, (s) => s.vSW, "#9ca79a", 1.4, [4, 3]);
  linePath(voltage.ctx, waveform, vAxes.xOf, vAxes.yOf, (s) => s.vC, "#c8ff46", 2);

  const current = setupCanvas(currentCanvas);
  const iMin = Math.min(-0.02, result.metrics.iLMin);
  const iMax = Math.max(0.05, result.metrics.iLMax);
  const pad = (iMax - iMin) * 0.16;
  const iAxes = drawAxes(
    current.ctx,
    current.width,
    current.height,
    iMin - pad,
    iMax + pad,
    "电流 / A",
    [
      { value: 0, label: "0" },
      { value: T / 2, label: `${(T * 5e5).toFixed(1)} µs` },
      { value: T, label: `${(T * 1e6).toFixed(1)} µs` },
    ],
    T,
    2,
  );

  // zero reference
  current.ctx.save();
  current.ctx.strokeStyle = "rgba(255, 180, 84, 0.26)";
  current.ctx.lineWidth = 1;
  current.ctx.beginPath();
  current.ctx.moveTo(iAxes.pad.l, iAxes.yOf(0));
  current.ctx.lineTo(current.width - iAxes.pad.r, iAxes.yOf(0));
  current.ctx.stroke();
  current.ctx.restore();
  linePath(current.ctx, waveform, iAxes.xOf, iAxes.yOf, (s) => s.iL, "#ffb454", 2);

  const cT = cursor * T;
  for (const [canvas, axes] of [
    [voltageCanvas, vAxes],
    [currentCanvas, iAxes],
  ]) {
    const ctx = canvas.getContext("2d");
    const x = axes.xOf(cT);
    ctx.save();
    ctx.strokeStyle = "rgba(200, 255, 70, 0.5)";
    ctx.lineWidth = 1;
    ctx.setLineDash([2, 3]);
    ctx.beginPath();
    ctx.moveTo(x, axes.pad.t);
    ctx.lineTo(x, canvas.clientHeight - axes.pad.b);
    ctx.stroke();
    ctx.restore();
  }
}

function bind() {
  el("resetBtn").addEventListener("click", () => loadPreset("default"));
  for (const button of document.querySelectorAll(".preset")) {
    button.addEventListener("click", () => loadPreset(button.dataset.preset));
  }
  el("cursorInput").addEventListener("input", () => {
    cursor = Number(el("cursorInput").value);
    updateCursor();
  });

  if ("ResizeObserver" in window) {
    const observer = new ResizeObserver(() => {
      if (result) drawCharts();
    });
    observer.observe(voltageCanvas);
    observer.observe(currentCanvas);
  } else {
    window.addEventListener("resize", () => {
      if (result) drawCharts();
    });
  }
}

makeControls();
bind();
const requestedPreset = new URLSearchParams(window.location.search).get("preset");
const initialPreset = requestedPreset && PRESETS[requestedPreset] ? requestedPreset : "default";
loadPreset(initialPreset);
// Keep the preset selected after the initial load.
document.querySelector(`.preset[data-preset="${initialPreset}"]`)?.classList.add("is-active");
