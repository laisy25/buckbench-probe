# BuckBench probe

A dependency-free feasibility probe for a planned **expert-level circuit-simulation benchmark item** about a non-ideal step-down (buck) converter.

> This repository is a **probe, not the commissioned deliverable**. It intentionally does not contain the four-part benchmark package: original brief, input assets, rubric, and the final reference implementation. Its purpose is to demonstrate that the numerical core and the interactive presentation approach are feasible.

## What it demonstrates

- A nonlinear switching converter is split into three affine conduction modes: switch ON, diode freewheeling, and DCM idle (inductor current pinned at zero).
- Each mode is advanced with an **exact 2×2 matrix exponential**, not a fixed-step approximation. The diode current zero crossing is located by a bracketed modified-regula-falsi search; the DCM periodic state is solved as a scalar shooting problem.
- CCM uses a periodic affine-map fixed point. DCM uses a period map whose initial inductor current is zero.
- The model includes switch resistance `Ron`, inductor winding resistance `RL`, and a constant diode forward drop `Vf`.
- Metrics are derived from the event-aligned period: average output, output ripple, inductor-current ripple, input power, efficiency, mode, DCM idle fraction, and an energy-balance residual.
- The browser page renders an SVG schematic and two high-DPI canvas scopes with a cursor. It uses no framework, CDN, web font, image, or runtime dependency.
- A clean mobile layout is provided; the schematic becomes horizontally scrollable below 780 px so labels stay readable.

![Desktop probe](docs/screenshot-desktop.png)
![DCM state](docs/screenshot-dcm.png)

## Run

Requires Node.js 20 or newer. There are no npm dependencies.

```sh
npm start
# open http://127.0.0.1:4173/
```

To use another port, pass `PORT` through the environment (`PORT=4177 npm start` on POSIX, `$env:PORT=4177; npm start` in PowerShell).

The page can also be served by any static server; it only needs the files in this repository. Query parameter `?preset=dcm` opens the DCM preset directly.

## Verify

```sh
npm test
```

The suite checks, among other things:

- non-ideal CCM average output against the independent analytic relation
  `Vo [1 + (D·Ron + RL)/R] = D·Vin − (1−D)·Vf`;
- ideal CCM output and inductor ripple against `D·Vin` and volt-second balance;
- ideal DCM output against the closed-form DCM conversion ratio;
- current clamping at zero, presence of an idle interval, energy balance, periodicity, and finite results over a CCM/DCM sweep.

## Model boundary

The probe assumes an ideal capacitor, constant diode drop, instantaneous switching, and fixed-frequency, fixed-duty PWM. It does not model diode reverse recovery, capacitor ESR/ESL, temperature, gate-drive delay, parasitic ringing, or control-loop dynamics.

## Provenance

Original work generated for this feasibility probe with AI assistance and local numerical/visual checks. No third-party code, images, fonts, or data are included. The source in this repository is provided under the MIT license in `LICENSE`.
