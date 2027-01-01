/**
 * Minimal iOS translucent-glass tachometer dial (#hud-cluster).
 * - Side BRK/THR and SPD cards removed so the highway stays completely open.
 * - Pre-renders ticks, numerals, and unlit RPM arc segments once on init/resize.
 * - Drives a dt-aware exponentially smoothed displayRpmRatio (lambda = 19)
 *   with zero per-frame allocations and draw-skipping when idle/paused.
 */

const LOGICAL_SIZE = 206;
const CX = LOGICAL_SIZE * 0.5;
const CY = LOGICAL_SIZE * 0.5 + 2;
const DIAL_R = 86;
const SEG_COUNT = 36;
const ARC_START = Math.PI * 0.75; // 135 deg
const ARC_SWEEP = Math.PI * 1.5; // 270 deg sweep to 405 deg
const SEG_GAP = 0.022;
const NEEDLE_LAMBDA = 19; // fast yet fluid damped response (16-22 range)

const COLOR_CYAN_DIM = 'rgba(34, 211, 238, 0.16)';
const COLOR_AMBER_DIM = 'rgba(245, 158, 11, 0.18)';
const COLOR_CRIMSON_DIM = 'rgba(239, 68, 68, 0.22)';
const COLOR_CYAN_LIT = '#22d3ee';
const COLOR_AMBER_LIT = '#f59e0b';
const COLOR_CRIMSON_LIT = '#ff2140';

function segmentColor(index, lit) {
  const frac = (index + 0.5) / SEG_COUNT;
  if (frac < 0.65) return lit ? COLOR_CYAN_LIT : COLOR_CYAN_DIM;
  if (frac < 0.85) return lit ? COLOR_AMBER_LIT : COLOR_AMBER_DIM;
  return lit ? COLOR_CRIMSON_LIT : COLOR_CRIMSON_DIM;
}

export function createTelemetryCluster(canvas) {
  if (!canvas || typeof canvas.getContext !== 'function') {
    return {
      update() {},
      reset() {},
      resize() {},
      dispose() {},
    };
  }

  const ctx = canvas.getContext('2d', { alpha: true });
  const staticCanvas = document.createElement('canvas');
  const sCtx = staticCanvas.getContext('2d', { alpha: true });

  let dpr = 1;
  let dialMaxTick = 8; // updated dynamically from active car's redlineRpm (e.g. 7, 8, 9, 10)
  let displayRpmRatio = 0.12;
  let flutterPhase = 0;

  // Cached draw-skip state (zero redundant redraws while paused or unchanged).
  let lastDrawRatioBin = -1;
  let lastDrawGear = '';
  let lastDrawSpeed = -1;
  let lastDrawRpmText = -1;
  let lastDrawRedline = false;
  let hasDrawnOnce = false;

  // Precomputed segment angle bounds (zero trig inside update()).
  const segStarts = new Float32Array(SEG_COUNT);
  const segEnds = new Float32Array(SEG_COUNT);
  const segStep = ARC_SWEEP / SEG_COUNT;
  for (let i = 0; i < SEG_COUNT; i++) {
    segStarts[i] = ARC_START + i * segStep + SEG_GAP * 0.5;
    segEnds[i] = ARC_START + (i + 1) * segStep - SEG_GAP * 0.5;
  }

  let needleGrad = null;

  function rebuildStaticLayer() {
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(LOGICAL_SIZE * dpr);
    canvas.height = Math.round(LOGICAL_SIZE * dpr);
    staticCanvas.width = canvas.width;
    staticCanvas.height = canvas.height;

    sCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
    sCtx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    // Subtle hairline inner arc ring (housing glass comes cleanly from CSS backdrop-filter).
    sCtx.beginPath();
    sCtx.arc(CX, CY, DIAL_R - 14, ARC_START - 0.04, ARC_START + ARC_SWEEP + 0.04);
    sCtx.strokeStyle = 'rgba(255, 255, 255, 0.1)';
    sCtx.lineWidth = 1;
    sCtx.stroke();

    // Unlit segmented RPM arc (0..8 scale, minimal translucent tint).
    sCtx.lineWidth = 8.5;
    sCtx.lineCap = 'butt';
    for (let i = 0; i < SEG_COUNT; i++) {
      sCtx.beginPath();
      sCtx.arc(CX, CY, DIAL_R - 6, segStarts[i], segEnds[i]);
      sCtx.strokeStyle = segmentColor(i, false);
      sCtx.stroke();
    }

    // Minimal major ticks/numerals (0..dialMaxTick) + subtle minor ticks.
    sCtx.font = '600 9.5px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    sCtx.textAlign = 'center';
    sCtx.textBaseline = 'middle';
    const totalHalfSteps = dialMaxTick * 2;
    for (let t = 0; t <= totalHalfSteps; t++) {
      const frac = t / totalHalfSteps;
      const angle = ARC_START + frac * ARC_SWEEP;
      const cos = Math.cos(angle);
      const sin = Math.sin(angle);
      const isMajor = t % 2 === 0;
      const rOuter = DIAL_R - 13;
      const rInner = isMajor ? DIAL_R - 20 : DIAL_R - 16.5;

      sCtx.beginPath();
      sCtx.moveTo(CX + cos * rInner, CY + sin * rInner);
      sCtx.lineTo(CX + cos * rOuter, CY + sin * rOuter);
      sCtx.strokeStyle =
        frac >= 0.85
          ? 'rgba(255, 65, 84, 0.78)'
          : isMajor
            ? 'rgba(255, 255, 255, 0.62)'
            : 'rgba(255, 255, 255, 0.24)';
      sCtx.lineWidth = isMajor ? 1.4 : 0.9;
      sCtx.stroke();

      if (isMajor) {
        const rNum = DIAL_R - 29;
        sCtx.fillStyle = frac >= 0.85 ? '#ff5a6c' : 'rgba(241, 245, 249, 0.72)';
        sCtx.fillText(String(t / 2), CX + cos * rNum, CY + sin * rNum);
      }
    }

    // Pre-cache needle gradient once per resize.
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    needleGrad = ctx.createLinearGradient(0, -12, 0, -(DIAL_R - 5));
    needleGrad.addColorStop(0, '#ffffff');
    needleGrad.addColorStop(0.35, '#ff3352');
    needleGrad.addColorStop(1, '#ff7086');

    hasDrawnOnce = false;
  }

  function renderFrame(normRatio, shownRpm, gearText, speedKmh, isRedline) {
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, LOGICAL_SIZE, LOGICAL_SIZE);
    ctx.drawImage(staticCanvas, 0, 0, LOGICAL_SIZE, LOGICAL_SIZE);

    // Lit segmented RPM arc up to current damped displayRpmRatio.
    const litCount = Math.round(normRatio * SEG_COUNT);
    ctx.lineWidth = 8.5;
    ctx.lineCap = 'butt';
    for (let i = 0; i < litCount && i < SEG_COUNT; i++) {
      ctx.beginPath();
      ctx.arc(CX, CY, DIAL_R - 6, segStarts[i], segEnds[i]);
      ctx.strokeStyle = segmentColor(i, true);
      ctx.stroke();
    }

    if (isRedline) {
      ctx.beginPath();
      ctx.arc(CX, CY, DIAL_R + 2, ARC_START + ARC_SWEEP * 0.85, ARC_START + ARC_SWEEP);
      ctx.strokeStyle = 'rgba(255, 33, 64, 0.44)';
      ctx.lineWidth = 3;
      ctx.stroke();
    }

    // Fluid damped RPM needle.
    const needleAngle = ARC_START + normRatio * ARC_SWEEP;
    ctx.save();
    ctx.translate(CX, CY);
    ctx.rotate(needleAngle + Math.PI * 0.5);

    ctx.beginPath();
    ctx.moveTo(-2, 10);
    ctx.lineTo(-0.65, -(DIAL_R - 6));
    ctx.lineTo(0.65, -(DIAL_R - 6));
    ctx.lineTo(2, 10);
    ctx.closePath();
    ctx.fillStyle = needleGrad;
    ctx.fill();
    ctx.restore();

    // Subtle translucent inner hub mask so center text reads crisply without opaque slab.
    ctx.beginPath();
    ctx.arc(CX, CY, 30, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(10, 14, 22, 0.58)';
    ctx.fill();
    ctx.strokeStyle = isRedline ? 'rgba(255, 33, 64, 0.5)' : 'rgba(255, 255, 255, 0.14)';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Prominent GEAR indicator at center.
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = isRedline ? '#ff3352' : '#ffffff';
    ctx.fillText(gearText, CX, CY - 2);

    // Bold KM/H speed readout directly beneath center gear.
    ctx.font = '700 22px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = '#f8fafc';
    ctx.fillText(String(speedKmh), CX, CY + 41);

    ctx.font = '600 8px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = 'rgba(226, 232, 240, 0.62)';
    ctx.fillText('KM/H', CX, CY + 55);

    // Compact RPM label beneath KM/H.
    ctx.font = '600 9px ui-monospace, SFMono-Regular, Menlo, Consolas, monospace';
    ctx.fillStyle = isRedline ? '#ff5a6c' : 'rgba(125, 211, 252, 0.88)';
    ctx.fillText(`${shownRpm} RPM`, CX, CY + 68);
  }

  function update(
    rpm = 900,
    maxRpm = 7400,
    gear = 1,
    speedKmh = 0,
    shiftState = 'none',
    dt = 0.016,
    isActive = true
  ) {
    if (!isActive) return;

    const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0.016;
    const safeMaxRpm = Number.isFinite(maxRpm) && maxRpm > 1000 ? maxRpm : 7400;
    const safeRpm = Number.isFinite(rpm) ? rpm : 0;
    const targetRatio = Math.max(0, Math.min(1, safeRpm / safeMaxRpm));

    // Smooth dt-aware exponential needle damping (lambda = 19).
    const blend = 1 - Math.exp(-NEEDLE_LAMBDA * safeDt);
    displayRpmRatio += (targetRatio - displayRpmRatio) * blend;

    let drawnRatio = Math.max(0, Math.min(1, displayRpmRatio));
    const isRedline = drawnRatio >= 0.94 || shiftState === 'limiter';
    if (drawnRatio >= 0.96 || shiftState === 'limiter') {
      flutterPhase += safeDt * 25 * Math.PI * 2;
      drawnRatio = Math.max(0, Math.min(1, drawnRatio + Math.sin(flutterPhase) * 0.018));
    }

    const gearText = String(gear);
    const spdInt = Math.max(0, Math.round(Number.isFinite(speedKmh) ? speedKmh : 0));
    const shownRpmInt = Math.round(drawnRatio * safeMaxRpm);
    const ratioBin = Math.round(drawnRatio * 400); // silky 0.25% precision without redundant idle repaints
    const rpmBin = Math.round(shownRpmInt / 25) * 25;

    if (
      hasDrawnOnce &&
      ratioBin === lastDrawRatioBin &&
      gearText === lastDrawGear &&
      spdInt === lastDrawSpeed &&
      rpmBin === lastDrawRpmText &&
      isRedline === lastDrawRedline
    ) {
      return;
    }

    hasDrawnOnce = true;
    lastDrawRatioBin = ratioBin;
    lastDrawGear = gearText;
    lastDrawSpeed = spdInt;
    lastDrawRpmText = rpmBin;
    lastDrawRedline = isRedline;

    renderFrame(drawnRatio, shownRpmInt, gearText, spdInt, isRedline);
  }

  function setMaxRpm(maxRpm = 7400) {
    const safeMax = Number.isFinite(maxRpm) && maxRpm > 2000 ? maxRpm : 7400;
    const nextTick = Math.max(6, Math.min(12, Math.ceil(safeMax / 1000)));
    if (nextTick !== dialMaxTick) {
      dialMaxTick = nextTick;
      rebuildStaticLayer();
    }
  }

  function reset() {
    displayRpmRatio = 900 / 7400;
    flutterPhase = 0;
    hasDrawnOnce = false;
  }

  function resize() {
    rebuildStaticLayer();
  }

  function dispose() {
    needleGrad = null;
    staticCanvas.width = 0;
    staticCanvas.height = 0;
  }

  rebuildStaticLayer();

  return {
    update,
    setMaxRpm,
    reset,
    resize,
    dispose,
  };
}
