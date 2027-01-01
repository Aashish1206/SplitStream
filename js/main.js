import {
  AUDIO_CONFIG,
  CAR_MODELS,
  DEBUG_HITBOXES,
  DEFAULT_CAR_FILE,
  DEFAULT_PAINT_COLOR,
  DEFAULT_PRESET,
  EFFECTS_CONFIG,
  ENVIRONMENT_CONFIG,
  GRAPHICS_PRESETS,
  INNER_GUARDRAIL_X,
  PAINT_COLORS,
  PLAYER_CONFIG,
  SCORE_CONFIG,
  SIMULATION_CONFIG,
  SPEED_CONFIG,
  STORAGE_KEYS,
  getCarSpec,
  getPreset,
} from './config.js';
import { createSceneContext } from './scene.js';
import { createEndlessRoad } from './road.js';
import { createEnvironmentController } from './environment.js';
import { createCityscape } from './cityscape.js';
import { createPlayer } from './player.js';
import { createTraffic } from './traffic.js';
import { createAudio } from './audio.js';
import { createCrashFX } from './fx.js';
import { createTelemetryCluster } from './hud.js';

const FIXED_DT = SIMULATION_CONFIG.fixedDt;
const MAX_FRAME_DT = SIMULATION_CONFIG.maxFrameDt;
const MAX_SUB_STEPS = SIMULATION_CONFIG.maxSubSteps;
const FPS_SAMPLE_INTERVAL_MS = 400;
const DEBUG_UPDATE_INTERVAL_MS = 180;
const STREAK_LINE_COUNT = 22;

function readStorage(key, fallback) {
  try {
    const value = window.localStorage.getItem(key);
    return value === null ? fallback : value;
  } catch {
    return fallback;
  }
}

function writeStorage(key, value) {
  try {
    window.localStorage.setItem(key, String(value));
  } catch {
    // Ignore storage quota or private-mode errors.
  }
}

function loadBestScore() {
  const raw = Number(readStorage(STORAGE_KEYS.bestScore, '0'));
  return Number.isFinite(raw) && raw > 0 ? Math.floor(raw) : 0;
}

function loadPlayerName() {
  const raw = String(readStorage(STORAGE_KEYS.playerName, '')).trim().slice(0, 16);
  return raw;
}

function loadSelectedCar() {
  const saved = readStorage(STORAGE_KEYS.selectedCar, DEFAULT_CAR_FILE);
  if (CAR_MODELS.some((m) => m.file === saved && !m.temporary)) return saved;
  // Gracefully fall back to default italia.glb if saved car is removed or temporary (e.g. elva.glb).
  writeStorage(STORAGE_KEYS.selectedCar, DEFAULT_CAR_FILE);
  return DEFAULT_CAR_FILE;
}

function loadSelectedColor() {
  const saved = readStorage(STORAGE_KEYS.selectedColor, DEFAULT_PAINT_COLOR);
  if (PAINT_COLORS.some((c) => c.hex === saved)) {
    return saved;
  }
  writeStorage(STORAGE_KEYS.selectedColor, DEFAULT_PAINT_COLOR);
  return DEFAULT_PAINT_COLOR;
}

function isTypingInInput() {
  const el = document.activeElement;
  if (!el) return false;
  const tag = el.tagName;
  return tag === 'INPUT' || tag === 'TEXTAREA' || el.isContentEditable;
}

function loadGraphicsTier() {
  const saved = readStorage(STORAGE_KEYS.graphicsTier, DEFAULT_PRESET);
  return GRAPHICS_PRESETS[saved] ? saved : DEFAULT_PRESET;
}

function loadTimeOfDay() {
  const saved = readStorage(STORAGE_KEYS.timeOfDay, 'auto');
  return ENVIRONMENT_CONFIG.modes.includes(saved) ? saved : 'auto';
}

function loadMuted() {
  return readStorage(STORAGE_KEYS.muted, '0') === '1';
}

function loadVolume() {
  const raw = Number(readStorage(STORAGE_KEYS.masterVolume, String(AUDIO_CONFIG.masterVolume)));
  if (!Number.isFinite(raw)) return AUDIO_CONFIG.masterVolume;
  return Math.max(0, Math.min(1, raw));
}

function hideLoadingOverlay(overlay) {
  if (!overlay) return;
  overlay.classList.add('is-hidden');
}

function showLoadingError(overlay, message) {
  if (!overlay) return;
  const spinner = overlay.querySelector('.loading-spinner');
  const text = overlay.querySelector('.loading-text');
  if (spinner) spinner.style.display = 'none';
  if (text) {
    text.textContent = message;
    text.classList.add('is-error');
  }
}

function computeScore(stats) {
  return (
    Math.floor(stats.distance * SCORE_CONFIG.pointsPerMeter) +
    stats.passedCount * SCORE_CONFIG.pointsPerPass +
    stats.nearMissCount * SCORE_CONFIG.pointsPerNearMiss
  );
}

/**
 * Zero-allocation 2D XZ Oriented Bounding Box (OBB) SAT minimum translation vector.
 * Writes MTV normal oriented from B -> A into `out` and returns true if overlapping.
 */
function computeObbMtv(ax, az, aHalfW, aHalfL, aRotY, bx, bz, bHalfW, bHalfL, bRotY, out) {
  const aCos = Math.cos(aRotY);
  const aSin = Math.sin(aRotY);
  const bCos = Math.cos(bRotY);
  const bSin = Math.sin(bRotY);

  const arx = aCos;
  const arz = -aSin;
  const afx = -aSin;
  const afz = -aCos;

  const brx = bCos;
  const brz = -bSin;
  const bfx = -bSin;
  const bfz = -bCos;

  const dx = ax - bx;
  const dz = az - bz;

  let minOverlap = Infinity;
  let bestNx = 0;
  let bestNz = 0;

  for (let axis = 0; axis < 4; axis++) {
    let ux = 0;
    let uz = 0;
    if (axis === 0) {
      ux = arx;
      uz = arz;
    } else if (axis === 1) {
      ux = afx;
      uz = afz;
    } else if (axis === 2) {
      ux = brx;
      uz = brz;
    } else {
      ux = bfx;
      uz = bfz;
    }

    const rA =
      aHalfW * Math.abs(ux * arx + uz * arz) +
      aHalfL * Math.abs(ux * afx + uz * afz);
    const rB =
      bHalfW * Math.abs(ux * brx + uz * brz) +
      bHalfL * Math.abs(ux * bfx + uz * bfz);

    const centerProj = dx * ux + dz * uz;
    const overlap = rA + rB - Math.abs(centerProj);
    if (overlap <= 0) {
      out.hit = false;
      return false;
    }

    if (overlap < minOverlap) {
      minOverlap = overlap;
      if (centerProj < 0) {
        bestNx = -ux;
        bestNz = -uz;
      } else {
        bestNx = ux;
        bestNz = uz;
      }
    }
  }

  out.hit = true;
  out.overlap = minOverlap;
  out.nx = bestNx;
  out.nz = bestNz;
  return true;
}

/**
 * Lightweight pre-allocated peripheral wind-streak renderer (high-speed presence).
 */
function createSpeedLines(canvas) {
  if (!canvas) {
    return { resize: () => {}, update: () => {}, clear: () => {} };
  }
  const ctx = canvas.getContext('2d');
  let width = 0;
  let height = 0;

  const side = new Int8Array(STREAK_LINE_COUNT);
  const yNorm = new Float32Array(STREAK_LINE_COUNT);
  const progress = new Float32Array(STREAK_LINE_COUNT);
  const lineLen = new Float32Array(STREAK_LINE_COUNT);
  const lineSpeed = new Float32Array(STREAK_LINE_COUNT);
  const alphaBase = new Float32Array(STREAK_LINE_COUNT);

  for (let i = 0; i < STREAK_LINE_COUNT; i++) {
    side[i] = i % 2 === 0 ? -1 : 1;
    yNorm[i] = 0.06 + Math.random() * 0.88;
    progress[i] = Math.random();
    lineLen[i] = 64 + Math.random() * 92; // longer, sleeker outer-edge streaks
    lineSpeed[i] = 0.95 + Math.random() * 1.1;
    alphaBase[i] = 0.08 + Math.random() * 0.1; // capped <= 0.18
  }

  let wasClear = true;

  function resize() {
    width = canvas.clientWidth || window.innerWidth;
    height = canvas.clientHeight || window.innerHeight;
    canvas.width = width;
    canvas.height = height;
  }

  function clear() {
    if (wasClear) return;
    ctx.clearRect(0, 0, width, height);
    wasClear = true;
  }

  function update(dt, speedRatio, active) {
    if (!active || speedRatio <= EFFECTS_CONFIG.speedLinesStart) {
      clear();
      return;
    }

    const strength = Math.min(
      1,
      (speedRatio - EFFECTS_CONFIG.speedLinesStart) /
        (1 - EFFECTS_CONFIG.speedLinesStart)
    );

    ctx.clearRect(0, 0, width, height);
    wasClear = false;
    ctx.lineCap = 'round';
    ctx.lineWidth = 1.0;

    const halfW = width * 0.5;
    for (let i = 0; i < STREAK_LINE_COUNT; i++) {
      progress[i] += dt * lineSpeed[i] * (0.85 + strength * 1.45);
      if (progress[i] > 1) {
        progress[i] -= 1;
        yNorm[i] = 0.06 + Math.random() * 0.88;
      }

      const p = progress[i];
      // Keep strictly along outer edges so the highway and horizon stay crisp.
      const xDist = halfW * (0.78 + p * 0.24);
      const xStart = halfW + side[i] * xDist;
      const len = lineLen[i] * (0.55 + strength * 0.7);
      const xEnd = xStart + side[i] * len;
      const y = yNorm[i] * height;

      const fade = Math.sin(p * Math.PI);
      const alpha = Math.min(0.18, alphaBase[i] * fade * strength);
      if (alpha < 0.006) continue;

      const tailGrad = ctx.createLinearGradient(xStart, y, xEnd, y);
      tailGrad.addColorStop(0, 'rgba(226, 236, 250, 0)');
      tailGrad.addColorStop(1, `rgba(226, 236, 250, ${alpha.toFixed(3)})`);
      ctx.strokeStyle = tailGrad;
      ctx.beginPath();
      ctx.moveTo(xStart, y);
      ctx.lineTo(xEnd, y);
      ctx.stroke();
    }
  }

  resize();
  return { resize, update, clear };
}

function init() {
  const container = document.getElementById('canvas-container');
  const speedBlurRingEl = document.getElementById('speed-blur-ring');
  const speedVignetteEl = document.getElementById('speed-vignette');
  const speedLinesCanvas = document.getElementById('speed-lines');
  const loadingOverlay = document.getElementById('loading-overlay');
  const contextLostNotice = document.getElementById('context-lost-notice');
  const debugTelemetryEl = document.getElementById('debug-telemetry');
  const impactFlash = document.getElementById('impact-flash');
  const hudTick = document.getElementById('hud-tick');

  const fpsEl = document.getElementById('fps-value');
  const hudScoreEl = document.getElementById('hud-score');
  const hudStreakEl = document.getElementById('hud-streak');
  const hudBestEl = document.getElementById('hud-best');
  const tachometerCanvas = document.getElementById('tachometer-canvas');

  const titleBestEl = document.getElementById('title-best-value');
  const inputPlayerName = document.getElementById('input-player-name');
  const titleCarNameEl = document.getElementById('title-car-name');
  const titleCarPillsEl = document.getElementById('title-car-pills');
  const titleColorSwatchesEl = document.getElementById('title-color-swatches');
  const titlePaintNoteEl = document.getElementById('title-paint-note');
  const pauseCarNameEl = document.getElementById('pause-car-name');
  const pauseColorSwatchesEl = document.getElementById('pause-color-swatches');
  const pausePaintNoteEl = document.getElementById('pause-paint-note');
  const btnCarPrev = document.getElementById('btn-car-prev');
  const btnCarNext = document.getElementById('btn-car-next');
  const btnPauseCarPrev = document.getElementById('btn-pause-car-prev');
  const btnPauseCarNext = document.getElementById('btn-pause-car-next');
  const psDriverEl = document.getElementById('ps-driver');
  const goScoreEl = document.getElementById('go-score');
  const goBestEl = document.getElementById('go-best');
  const goDistanceEl = document.getElementById('go-distance');
  const goNearEl = document.getElementById('go-near');
  const goPassedEl = document.getElementById('go-passed');
  const newBestBadge = document.getElementById('new-best-badge');

  const psDistanceEl = document.getElementById('ps-distance');
  const psSpeedEl = document.getElementById('ps-speed');
  const psStreakEl = document.getElementById('ps-streak');
  const psBestEl = document.getElementById('ps-best');

  const btnPlay = document.getElementById('btn-play');
  const btnMute = document.getElementById('btn-mute');
  const btnPauseMute = document.getElementById('btn-pause-mute');
  const btnPause = document.getElementById('btn-pause');
  const btnResume = document.getElementById('btn-resume');
  const btnResumeTop = document.getElementById('btn-resume-top');
  const btnPauseRestart = document.getElementById('btn-pause-restart');
  const btnRestart = document.getElementById('btn-restart');
  const btnTitle = document.getElementById('btn-title');
  const btnGas = document.getElementById('btn-gas');
  const btnBrake = document.getElementById('btn-brake');
  const btnDebugHitboxes = document.getElementById('btn-debug-hitboxes');
  const volumeSlider = document.getElementById('volume-slider');
  const volumeReadout = document.getElementById('volume-readout');

  const tierButtons = document.querySelectorAll('.tier-btn');
  const camButtons = document.querySelectorAll('.cam-btn');
  const todButtons = document.querySelectorAll('.tod-btn');
  const tabButtons = document.querySelectorAll('.tab-btn');
  const tabPanes = document.querySelectorAll('.tab-pane');
  const tabIndicator = document.getElementById('tab-indicator');

  if (!container) {
    throw new Error('Missing #canvas-container element.');
  }

  let currentTier = loadGraphicsTier();
  let bestScore = loadBestScore();
  let playerName = loadPlayerName();
  let selectedCar = loadSelectedCar();
  let selectedColor = loadSelectedColor();
  let debugHitboxesOn = DEBUG_HITBOXES;
  let state = 'title'; // 'title' | 'playing' | 'paused' | 'crashing' | 'gameover'
  let wasPlayingBeforeContextLoss = false;
  let debugTelemetryVisible = false;
  let pauseTimeScale = 1; // GTA-style smooth simulation slowdown on pause

  const preset = getPreset(currentTier);
  const sceneCtx = createSceneContext(container, preset);
  const environment = createEnvironmentController(loadTimeOfDay(), sceneCtx.scene);
  const road = createEndlessRoad(sceneCtx.scene, sceneCtx.renderer, preset);
  const cityscape = createCityscape(sceneCtx.scene, preset);
  const player = createPlayer(sceneCtx.scene);
  const traffic = createTraffic(sceneCtx.scene);
  const crashFX = createCrashFX(sceneCtx.scene);
  const speedLines = createSpeedLines(speedLinesCanvas);
  const telemetryCluster = createTelemetryCluster(tachometerCanvas);
  const audio = createAudio(loadMuted(), loadVolume());

  const playerExtents = player.getHalfExtents();
  const obbMtv = { hit: false, overlap: 0, nx: 0, nz: 0 };
  const lastCrashNormal = { valid: false, x: 0, z: 0 };
  let crashTimer = 0;
  let crashElapsed = 0;
  let hitstopTimer = 0;
  let simTimeScale = 1.0;
  let collidedVehicle = null;
  let accumulator = 0;

  // Reused zero-alloc callback for launched traffic scraping/bouncing off guardrails.
  function handleTrafficRailScrape(v, railSide) {
    const spd = Math.max(8, Math.abs(v.crashVx) + Math.abs(v.crashVz) * 0.45 + player.getSpeed() * 0.3);
    crashFX.emitGuardrailSparks(
      FIXED_DT,
      railSide * INNER_GUARDRAIL_X,
      0.56,
      v.z,
      railSide,
      spd,
      Math.min(1, Math.max(0.35, Math.abs(v.crashVx) / 9))
    );
  }

  // Apply initial environment cleanly across all layers.
  sceneCtx.applyEnvironment(environment.state);
  road.applyEnvironment(environment.state);
  cityscape.applyEnvironment(environment.state);
  player.setAmbientDarkness(environment.state.darkness);
  traffic.setAmbientDarkness(environment.state.darkness);
  player.setInputEnabled(false);

  // Apply initial car spec cleanly to drivetrain, audio synth, and tachometer scale.
  function syncActiveCarSpec(carFile, logSpec = false) {
    const spec = getCarSpec(carFile);
    player.setCarSpec(carFile);
    audio.setCarSpec(spec);
    telemetryCluster.setMaxRpm(spec.redlineRpm);
    if (logSpec) {
      console.info('[SplitStream] Active CAR_SPECS:', carFile, spec);
    }
    return spec;
  }
  syncActiveCarSpec(selectedCar, false);

  // One-time startup diagnostic log for draw distance, fog cutoff & chunk recycle Z bounds.
  console.info('[SplitStream] Render bounds:', {
    cameraFar: sceneCtx.camera.far,
    fogType: sceneCtx.scene.fog?.isFogExp2 ? 'FogExp2' : 'Fog',
    fogDensity: Number((sceneCtx.scene.fog?.density ?? 0).toFixed(5)),
    fogColor: `#${sceneCtx.scene.fog?.color.getHexString() ?? '000000'}`,
    roadRecycle: road.recycleBounds,
    cityRecycle: cityscape.recycleBounds,
  });

  sceneCtx.setPointerLockLostHandler(() => {
    if (state === 'playing') {
      togglePause();
    }
  });

  sceneCtx.setContextHandlers(
    () => {
      if (contextLostNotice) contextLostNotice.hidden = false;
      wasPlayingBeforeContextLoss = state === 'playing';
      if (state === 'playing') setState('paused');
      accumulator = 0;
    },
    () => {
      if (contextLostNotice) contextLostNotice.hidden = true;
      lastTime = performance.now();
      accumulator = 0;
      if (wasPlayingBeforeContextLoss && state === 'paused') {
        wasPlayingBeforeContextLoss = false;
      }
    }
  );

  // Cached DOM values for minimal writes.
  let shownScore = -1;
  let shownBest = -1;
  let shownStreak = -1;
  let lastNearMissCount = 0;
  let lastVignetteOpacity = -1;
  let lastBlurOpacity = -1;
  let currentFps = 0;
  let lastFrameMs = 0;

  function syncMuteUI() {
    const isMuted = audio.isMuted();
    if (btnMute) {
      btnMute.classList.toggle('is-muted', isMuted);
      btnMute.setAttribute('aria-pressed', String(isMuted));
    }
    if (btnPauseMute) {
      btnPauseMute.classList.toggle('is-active', isMuted);
      btnPauseMute.textContent = isMuted ? 'MUTED' : 'MUTE';
    }
  }

  function syncVolumeUI() {
    const pct = Math.round(audio.getMasterVolume() * 100);
    if (volumeSlider) volumeSlider.value = String(pct);
    if (volumeReadout) volumeReadout.textContent = `${pct}%`;
  }

  function syncTierButtons() {
    document.body.dataset.tier = currentTier;
    for (let i = 0; i < tierButtons.length; i++) {
      tierButtons[i].classList.toggle(
        'is-active',
        tierButtons[i].dataset.tier === currentTier
      );
    }
  }

  function syncCamButtons() {
    const activeId = sceneCtx.getCameraMode().id;
    for (let i = 0; i < camButtons.length; i++) {
      camButtons[i].classList.toggle(
        'is-active',
        camButtons[i].dataset.cam === activeId
      );
    }
  }

  function syncTodButtons() {
    const activeTod = environment.getMode();
    for (let i = 0; i < todButtons.length; i++) {
      todButtons[i].classList.toggle(
        'is-active',
        todButtons[i].dataset.tod === activeTod
      );
    }
  }

  function syncHitboxToggle() {
    if (!btnDebugHitboxes) return;
    btnDebugHitboxes.classList.toggle('is-active', debugHitboxesOn);
    btnDebugHitboxes.setAttribute('aria-pressed', String(debugHitboxesOn));
    btnDebugHitboxes.textContent = debugHitboxesOn ? 'ON' : 'OFF';
  }

  function syncPauseStats() {
    const stats = traffic.getStats();
    if (psDriverEl) psDriverEl.textContent = playerName || 'DRIVER';
    if (psDistanceEl) psDistanceEl.textContent = `${Math.floor(stats.distance)}m`;
    if (psSpeedEl) {
      psSpeedEl.textContent = `${Math.round(player.getSpeed() * SCORE_CONFIG.speedToKmh)} KM/H`;
    }
    if (psStreakEl) psStreakEl.textContent = `\u00d7${stats.maxNearMissStreak}`;
    if (psBestEl) psBestEl.textContent = String(bestScore);
  }

  // --- Persistent Driver Profile, Live GLB Car & Color Swatches ---
  const carPillButtons = [];
  const swatchButtons = [];

  function syncCarAndColorUI(tintSupported = player.isTintSupported(), tintNote = player.getTintNote()) {
    const model = CAR_MODELS.find((m) => m.file === selectedCar) || CAR_MODELS[0];
    if (titleCarNameEl) titleCarNameEl.textContent = model.label;
    if (pauseCarNameEl) pauseCarNameEl.textContent = model.label;

    for (let i = 0; i < carPillButtons.length; i++) {
      carPillButtons[i].classList.toggle(
        'is-active',
        carPillButtons[i].dataset.car === selectedCar
      );
    }
    for (let i = 0; i < swatchButtons.length; i++) {
      const btn = swatchButtons[i];
      btn.classList.toggle('is-active', btn.dataset.color === selectedColor);
      btn.classList.toggle('is-disabled', !tintSupported);
    }

    const noteText = tintSupported ? '' : tintNote || '';
    if (titlePaintNoteEl) titlePaintNoteEl.textContent = noteText;
    if (pausePaintNoteEl) pausePaintNoteEl.textContent = noteText;
  }

  // --- Garage Drive-In / Drive-Out Showcase Swap (~1.56s total, quadratic ease, rapid-click safe) ---
  const SHOWCASE_OUT_DUR = 0.78;
  const SHOWCASE_IN_DUR = 0.78;
  const SHOWCASE_OUT_DIST = 24;
  const SHOWCASE_IN_DIST = 24;
  let showcasePhase = 'idle'; // 'idle' | 'driveOut' | 'driveIn'
  let showcaseTimer = 0;
  let showcasePendingFile = null;
  let showcaseWheelSpeed = 0;
  let showcaseLoadSeq = 0;

  function beginShowcaseSwap(file) {
    showcasePendingFile = file;
    if (showcasePhase === 'driveOut') {
      // Already accelerating out — just retarget pending car cleanly (zero overlap!).
      return;
    }
    const departingCar = player.getSelectedCar() || selectedCar;
    audio.triggerDriveAway(getCarSpec(departingCar), SHOWCASE_OUT_DUR);
    showcasePhase = 'driveOut';
    showcaseTimer = 0;
  }

  function stepShowcaseAnimation(dt) {
    if (showcasePhase === 'idle') {
      showcaseWheelSpeed = 0;
      player.setShowcasePose(0, 0);
      return;
    }
    showcaseTimer += dt;
    if (showcasePhase === 'driveOut') {
      const t = Math.min(1, showcaseTimer / SHOWCASE_OUT_DUR);
      // Quadratic ease-in: brisk, natural acceleration from standstill with subtle rear squat.
      const easeIn = t * t;
      const zOff = -SHOWCASE_OUT_DIST * easeIn;
      const squat = 0.022 * Math.sin(t * Math.PI);
      showcaseWheelSpeed = 18 * t;
      player.setShowcasePose(zOff, squat);

      if (t >= 1) {
        const nextFile = showcasePendingFile || selectedCar;
        showcasePendingFile = null;
        const reqSeq = ++showcaseLoadSeq;
        showcasePhase = 'driveIn';
        showcaseTimer = 0;
        showcaseWheelSpeed = 18;
        player.setShowcasePose(SHOWCASE_IN_DIST, 0);
        syncActiveCarSpec(nextFile, true);
        player.loadCarModel(nextFile).then((res) => {
          if (!res || reqSeq !== showcaseLoadSeq) return;
          syncCarAndColorUI(res.tintSupported, res.tintNote);
        });
      }
    } else if (showcasePhase === 'driveIn') {
      const t = Math.min(1, showcaseTimer / SHOWCASE_IN_DUR);
      const inv = 1 - t;
      // Quadratic ease-out: smooth roll-in with gentle nose-dive brake stop.
      const easeOut = 1 - inv * inv;
      const zOff = SHOWCASE_IN_DIST * (1 - easeOut);
      const dive = -0.028 * Math.sin(t * Math.PI) * (0.45 + 0.55 * t);
      showcaseWheelSpeed = 18 * inv;
      player.setShowcasePose(zOff, dive);

      if (t >= 1) {
        if (showcasePendingFile && showcasePendingFile !== player.getSelectedCar()) {
          const departingCar = player.getSelectedCar() || selectedCar;
          audio.triggerDriveAway(getCarSpec(departingCar), SHOWCASE_OUT_DUR);
          showcasePhase = 'driveOut';
          showcaseTimer = 0;
        } else {
          showcasePendingFile = null;
          showcasePhase = 'idle';
          showcaseTimer = 0;
          showcaseWheelSpeed = 0;
          player.setShowcasePose(0, 0);
        }
      }
    }
  }

  function applySelectedCar(file) {
    const entry = CAR_MODELS.find((m) => m.file === file);
    if (!entry) return;
    audio.unlock();
    selectedCar = file;
    // Never persist temporary test slots (e.g. elva.glb) as the saved default car.
    if (!entry.temporary) {
      writeStorage(STORAGE_KEYS.selectedCar, selectedCar);
    }
    syncCarAndColorUI(true, '');
    if (state === 'title') {
      beginShowcaseSwap(selectedCar);
    } else {
      syncActiveCarSpec(selectedCar, true);
      player.loadCarModel(selectedCar).then((res) => {
        if (!res) return;
        syncCarAndColorUI(res.tintSupported, res.tintNote);
      });
    }
  }

  function cycleCarModel(delta) {
    const idx = CAR_MODELS.findIndex((m) => m.file === selectedCar);
    const nextIdx = (idx + delta + CAR_MODELS.length) % CAR_MODELS.length;
    applySelectedCar(CAR_MODELS[nextIdx].file);
  }

  function applySelectedColor(hex) {
    if (!PAINT_COLORS.some((c) => c.hex === hex)) return;
    selectedColor = hex;
    writeStorage(STORAGE_KEYS.selectedColor, selectedColor);
    const res = player.setPaintColor(selectedColor);
    syncCarAndColorUI(res.tintSupported, res.tintNote);
  }

  if (inputPlayerName) {
    inputPlayerName.value = playerName;
    inputPlayerName.addEventListener('input', () => {
      playerName = inputPlayerName.value.trim().slice(0, 16);
      writeStorage(STORAGE_KEYS.playerName, playerName);
      if (psDriverEl) psDriverEl.textContent = playerName || 'DRIVER';
    });
    inputPlayerName.addEventListener('keydown', (e) => {
      if (e.code === 'Enter') {
        e.preventDefault();
        inputPlayerName.blur();
        if (state === 'title') startRun();
      }
      e.stopPropagation();
    });
  }

  if (titleCarPillsEl) {
    for (let i = 0; i < CAR_MODELS.length; i++) {
      const m = CAR_MODELS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'car-pill';
      btn.dataset.car = m.file;
      btn.textContent = m.label;
      btn.addEventListener('click', () => applySelectedCar(m.file));
      titleCarPillsEl.appendChild(btn);
      carPillButtons.push(btn);
    }
  }

  function mountSwatchesInto(container) {
    if (!container) return;
    for (let i = 0; i < PAINT_COLORS.length; i++) {
      const p = PAINT_COLORS[i];
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'swatch-btn';
      btn.dataset.color = p.hex;
      btn.style.backgroundColor = p.hex;
      btn.title = p.label;
      btn.setAttribute('aria-label', p.label);
      btn.addEventListener('click', () => applySelectedColor(p.hex));
      container.appendChild(btn);
      swatchButtons.push(btn);
    }
  }
  mountSwatchesInto(titleColorSwatchesEl);
  mountSwatchesInto(pauseColorSwatchesEl);

  // Defer async GLB model loads until after renderer/scene/camera are live.
  player.setPaintColor(selectedColor);
  syncCarAndColorUI(true, '');

  function activateTab(tabName) {
    const order = ['drive', 'system', 'stats'];
    const idx = Math.max(0, order.indexOf(tabName));
    if (tabIndicator) {
      tabIndicator.style.transform = `translateX(${idx * 100}%)`;
    }
    for (let i = 0; i < tabButtons.length; i++) {
      const btn = tabButtons[i];
      const active = btn.dataset.tab === tabName;
      btn.classList.toggle('is-active', active);
      btn.setAttribute('aria-selected', String(active));
    }
    for (let i = 0; i < tabPanes.length; i++) {
      tabPanes[i].classList.toggle('is-active', tabPanes[i].dataset.pane === tabName);
    }
    if (tabName === 'stats') {
      syncPauseStats();
    }
  }

  function handleToggleMute() {
    const nextMuted = audio.toggleMute();
    writeStorage(STORAGE_KEYS.muted, nextMuted ? '1' : '0');
    syncMuteUI();
  }

  function handleVolumeInput() {
    if (!volumeSlider) return;
    audio.unlock();
    const vol = Number(volumeSlider.value) / 100;
    audio.setMasterVolume(vol);
    if (audio.isMuted() && vol > 0) {
      audio.setMuted(false);
      writeStorage(STORAGE_KEYS.muted, '0');
      syncMuteUI();
    }
    writeStorage(STORAGE_KEYS.masterVolume, vol.toFixed(2));
    syncVolumeUI();
  }

  function applyGraphicsTier(tier) {
    if (!GRAPHICS_PRESETS[tier] || tier === currentTier) return;
    currentTier = tier;
    writeStorage(STORAGE_KEYS.graphicsTier, currentTier);
    const nextPreset = getPreset(currentTier);
    sceneCtx.applyPreset(nextPreset);
    road.applyPreset(nextPreset);
    cityscape.applyPreset(nextPreset);
    sceneCtx.applyEnvironment(environment.state);
    road.applyEnvironment(environment.state);
    cityscape.applyEnvironment(environment.state);
    syncTierButtons();
  }

  function setTimeOfDayMode(mode) {
    environment.setMode(mode);
    writeStorage(STORAGE_KEYS.timeOfDay, mode);
    syncTodButtons();
  }

  function selectCameraMode(targetId) {
    let guard = 0;
    while (sceneCtx.getCameraMode().id !== targetId && guard < 4) {
      sceneCtx.cycleCameraMode();
      guard += 1;
    }
    syncCamButtons();
  }

  function toggleDebugHitboxes() {
    debugHitboxesOn = !debugHitboxesOn;
    player.setDebugHitboxesVisible(debugHitboxesOn);
    traffic.setDebugHitboxesVisible(debugHitboxesOn);
    syncHitboxToggle();
  }

  function syncTitleBest() {
    if (!titleBestEl) return;
    titleBestEl.textContent = String(bestScore);
  }

  function clearHitEffects() {
    if (impactFlash) impactFlash.classList.remove('is-flashing');
    if (hudTick) hudTick.classList.remove('is-visible');
    lastCrashNormal.valid = false;
    lastCrashNormal.x = 0;
    lastCrashNormal.z = 0;
    crashTimer = 0;
    crashElapsed = 0;
    hitstopTimer = 0;
    simTimeScale = 1.0;
    collidedVehicle = null;
    sceneCtx.resetEffects();
  }

  function triggerImpactFlash() {
    if (!impactFlash) return;
    impactFlash.classList.remove('is-flashing');
    void impactFlash.offsetWidth;
    impactFlash.classList.add('is-flashing');
  }

  function showDiegeticTick(text) {
    if (!hudTick) return;
    hudTick.textContent = text;
    hudTick.classList.remove('is-visible');
    void hudTick.offsetWidth;
    hudTick.classList.add('is-visible');
  }

  function setState(nextState) {
    state = nextState;
    document.body.dataset.state = nextState;
    const isPlaying = nextState === 'playing';
    player.setInputEnabled(isPlaying);
    sceneCtx.setGameplayActive(isPlaying);
    if (!isPlaying) {
      sceneCtx.exitPointerLock();
      if (btnGas) btnGas.classList.remove('is-pressed');
      if (btnBrake) btnBrake.classList.remove('is-pressed');
    }
    if (nextState === 'paused') {
      syncPauseStats();
      syncCamButtons();
      syncTodButtons();
    }
  }

  function resetHudCache() {
    shownScore = -1;
    shownBest = -1;
    shownStreak = -1;
    lastNearMissCount = 0;
    if (hudScoreEl) hudScoreEl.textContent = '0';
    if (hudBestEl) hudBestEl.textContent = String(bestScore);
    if (hudStreakEl) hudStreakEl.hidden = true;
    telemetryCluster.reset();
    telemetryCluster.update(
      player.getRpm(),
      player.getMaxRpm(),
      player.getGear(),
      Math.round(SPEED_CONFIG.startSpeed * SCORE_CONFIG.speedToKmh),
      'none',
      0.016,
      true
    );
  }

  function startRun() {
    if (inputPlayerName && document.activeElement === inputPlayerName) {
      inputPlayerName.blur();
    }
    audio.unlock();
    clearHitEffects();
    crashFX.reset();
    crashTimer = 0;
    hitstopTimer = 0;
    collidedVehicle = null;
    accumulator = 0;
    pauseTimeScale = 1;
    // Cancel any active garage drive-out/in animation cleanly before starting the run.
    showcasePhase = 'idle';
    showcaseTimer = 0;
    showcasePendingFile = null;
    showcaseWheelSpeed = 0;
    player.setShowcasePose(0, 0);
    // Allow calm smooth transition from showroom orbit into CHASE camera.
    syncActiveCarSpec(selectedCar, true);
    traffic.setCenterLaneBlocked(false);
    environment.reset(true);
    traffic.reset(false);
    player.reset();
    road.setSpeed(SPEED_CONFIG.startSpeed);
    cityscape.reset();
    cityscape.setSpeed(SPEED_CONFIG.startSpeed);
    resetHudCache();
    setState('playing');
    sceneCtx.requestPointerLock();
    lastTime = performance.now();
  }

  function returnToTitle() {
    clearHitEffects();
    crashFX.reset();
    crashTimer = 0;
    hitstopTimer = 0;
    collidedVehicle = null;
    accumulator = 0;
    pauseTimeScale = 1;
    traffic.setCenterLaneBlocked(true);
    traffic.reset(true);
    player.reset();
    road.setSpeed(0);
    cityscape.reset();
    cityscape.setSpeed(0);
    syncTitleBest();
    syncCarAndColorUI();
    setState('title');
    lastTime = performance.now();
  }

  function togglePause() {
    if (state === 'playing') {
      setState('paused');
    } else if (state === 'paused') {
      setState('playing');
      sceneCtx.requestPointerLock();
      accumulator = 0;
      lastTime = performance.now();
    }
  }

  function finalizeGameOver() {
    const stats = traffic.getStats();
    const finalScore = computeScore(stats);
    const isNewBest = finalScore > bestScore;

    if (isNewBest) {
      bestScore = finalScore;
      writeStorage(STORAGE_KEYS.bestScore, bestScore);
    }

    if (goScoreEl) goScoreEl.textContent = String(finalScore);
    if (goBestEl) goBestEl.textContent = String(bestScore);
    if (goDistanceEl) goDistanceEl.textContent = `${Math.floor(stats.distance)}m`;
    if (goNearEl) goNearEl.textContent = String(stats.nearMissCount);
    if (goPassedEl) goPassedEl.textContent = String(stats.passedCount);
    if (newBestBadge) newBestBadge.hidden = !isNewBest;

    road.setSpeed(0);
    cityscape.setSpeed(0);
    collidedVehicle = null;
    hitstopTimer = 0;
    crashTimer = 0;
    setState('gameover');
  }

  function resolveAllCrashContacts() {
    const invMp = 1 / PLAYER_CONFIG.mass;
    const pZ = PLAYER_CONFIG.zPosition;
    const activeVehicles = traffic.getActiveVehicles();
    const count = activeVehicles.length;

    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < count; i++) {
        const v = activeVehicles[i];
        if (Math.abs(pZ - v.z) > playerExtents.halfL + v.halfLength + 1.5) continue;

        const pX = player.getX();
        const pRotY = player.getChassisYaw();
        if (
          !computeObbMtv(
            pX,
            pZ,
            playerExtents.halfW,
            playerExtents.halfL,
            pRotY,
            v.x,
            v.z,
            v.hitboxHalfW,
            v.hitboxHalfL,
            v.crashYaw,
            obbMtv
          )
        ) {
          continue;
        }

        const nx = obbMtv.nx;
        const nz = obbMtv.nz;
        const sep = obbMtv.overlap + 0.03;
        const invMv = 1 / (v.spec.mass || 1.0);
        const totalInv = invMp + invMv;
        const pShare = invMp / totalInv;

        const movedPX = player.resolveCrashNudge(nx * sep * pShare, 0, 0);
        const remainingX = nx * sep - movedPX;
        traffic.nudgeVehicleCrash(v, -remainingX, -nz * sep, 0, 0);

        const relVx = player.getVelocityX() - v.crashVx;
        const relVz = -player.getSpeed() - (-v.currentOwnSpeed + v.crashVz);
        const relVn = relVx * nx + relVz * nz;
        if (relVn < 0) {
          const j = (-1.08 * relVn) / totalInv;
          player.resolveCrashNudge(0, j * invMp * nx, -j * invMp * nz * 0.45);
          traffic.nudgeVehicleCrash(v, 0, 0, -j * invMv * nx, j * invMv * nz * 0.45);
        }
      }

      for (let i = 0; i < count; i++) {
        const a = activeVehicles[i];
        const invMa = 1 / (a.spec.mass || 1.0);
        for (let j = i + 1; j < count; j++) {
          const b = activeVehicles[j];
          if (Math.abs(a.z - b.z) > a.halfLength + b.halfLength + 1.5) continue;
          if (Math.abs(a.x - b.x) > a.halfWidth + b.halfWidth + 1.5) continue;

          if (
            !computeObbMtv(
              a.x,
              a.z,
              a.hitboxHalfW,
              a.hitboxHalfL,
              a.crashYaw,
              b.x,
              b.z,
              b.hitboxHalfW,
              b.hitboxHalfL,
              b.crashYaw,
              obbMtv
            )
          ) {
            continue;
          }

          const invMb = 1 / (b.spec.mass || 1.0);
          const totalInv = invMa + invMb;
          const aShare = invMa / totalInv;
          const bShare = invMb / totalInv;
          const sep = obbMtv.overlap + 0.025;

          traffic.nudgeVehicleCrash(a, obbMtv.nx * sep * aShare, obbMtv.nz * sep * aShare, 0, 0);
          traffic.nudgeVehicleCrash(b, -obbMtv.nx * sep * bShare, -obbMtv.nz * sep * bShare, 0, 0);

          const relVx = a.crashVx - b.crashVx;
          const relVz = (-a.currentOwnSpeed + a.crashVz) - (-b.currentOwnSpeed + b.crashVz);
          const relVn = relVx * obbMtv.nx + relVz * obbMtv.nz;
          if (relVn < 0) {
            const imp = (-(1 + EFFECTS_CONFIG.crashRestitution) * relVn) / totalInv;
            const yawKick = Math.max(-2.2, Math.min(2.2, (a.x - b.x) * 0.65));
            traffic.nudgeVehicleCrash(a, 0, 0, imp * invMa * obbMtv.nx, imp * invMa * obbMtv.nz * 0.78, yawKick * invMa * 1800);
            traffic.nudgeVehicleCrash(b, 0, 0, -imp * invMb * obbMtv.nx, -imp * invMb * obbMtv.nz * 0.78, -yawKick * invMb * 1800);
          }
        }
      }
    }
  }

  function triggerCrash(hitVehicle) {
    collidedVehicle = hitVehicle;
    const pX = player.getX();
    const pVx = player.getVelocityX();
    const pSpeed = player.getSpeed();

    const nx = obbMtv.nx;
    const nz = obbMtv.nz;
    const sep = obbMtv.overlap + 0.08;

    lastCrashNormal.valid = true;
    lastCrashNormal.x = nx;
    lastCrashNormal.z = nz;

    // Normalized lateral hit offset (-1..1 across combined half-widths).
    const combinedHalfW = Math.max(0.5, playerExtents.halfW + hitVehicle.hitboxHalfW);
    const hitOffsetX = Math.max(-1, Math.min(1, (pX - hitVehicle.x) / combinedHalfW));

    // Exact closing velocity vector in world XZ (negative Z = down the highway).
    const relVx = pVx - hitVehicle.crashVx;
    const relVz = -pSpeed - (-hitVehicle.currentOwnSpeed + hitVehicle.crashVz);
    const relVn = relVx * nx + relVz * nz;

    // Realistic kg mass & inverse-mass share (player: 1420 kg; cars: 1100-2600; heavy: 9500-18000).
    const mp = PLAYER_CONFIG.mass || 1420;
    const mv = hitVehicle.spec.mass || 1450;
    const invMp = 1 / mp;
    const invMv = 1 / mv;
    const totalInv = invMp + invMv;
    const pShare = invMp / totalInv;
    const closingVn = Math.min(relVn, -6);
    const impactMag = Math.min(60, Math.abs(closingVn));
    const impulseJ = (-(1 + EFFECTS_CONFIG.crashRestitution) * closingVn) / totalInv;
    const isHeavy = mv >= 6000;

    // Inelastic longitudinal launch (0.85 crumple factor hits ~+80-110 km/h delta on light sedans at 250 vs 70).
    const crumpleFactor = 0.85;
    const pDeltaVx = impulseJ * invMp * nx;
    const pDeltaSpeed = Math.abs(impulseJ * invMp * nz) * crumpleFactor;
    const vDeltaVx = -impulseJ * invMv * nx;
    const vDeltaVz = -impulseJ * invMv * Math.abs(nz) * crumpleFactor; // negative Z = forward launch!

    // Side-offset lateral shove makes glancing hits feel violently directional.
    const glanceSign = hitOffsetX >= 0 ? 1 : -1;
    const pLateralKick = glanceSign * Math.abs(hitOffsetX) * impactMag * 0.16 * (isHeavy ? 1.35 : 0.75);
    const vLateralKick = -glanceSign * Math.abs(hitOffsetX) * impactMag * 0.22 * (mv / 1450 > 2 ? 1450 / mv : 1);

    const pImpulseVx = pVx + pDeltaVx + pLateralKick;
    const pImpulseSpeed = Math.max(1.5, pSpeed - pDeltaSpeed);

    // Yaw spin + body roll/pitch driven by lateral hitOffsetX & mass ratio.
    const spinSign = hitOffsetX >= 0 ? -1 : 1;
    const offsetSpinScale = 0.45 + Math.abs(hitOffsetX) * 0.9;
    const pYawImpulse =
      spinSign * (1.1 + impactMag * 0.082) * offsetSpinScale * (isHeavy ? 1.38 : 0.92);
    const pRollJolt = -glanceSign * (2.4 + impactMag * 0.06);
    const pPitchJolt = nz > 0 ? -0.1 : 0.08;

    const actualPlayerPushX = player.applyCrashImpulse(
      pImpulseVx,
      pImpulseSpeed,
      pYawImpulse,
      pRollJolt,
      nx * sep * pShare,
      pPitchJolt
    );
    const remainingPushX = nx * sep - actualPlayerPushX;

    const vSpinScale = Math.min(1.6, 1450 / mv);
    const vYawImpulse = -spinSign * (0.95 + impactMag * 0.075) * offsetSpinScale * vSpinScale;
    const vRollJolt = glanceSign * (2.2 + impactMag * 0.055) * vSpinScale;
    const vPitchJolt = -0.12 * vSpinScale;

    traffic.applyVehicleCrashImpulse(
      hitVehicle,
      vDeltaVx + vLateralKick,
      vDeltaVz,
      vYawImpulse,
      -remainingPushX,
      -nz * sep * (1 - pShare),
      vRollJolt,
      vPitchJolt
    );

    const pBounds = player.getBounds();
    const vBounds = hitVehicle.bounds;
    const contactX = (Math.max(pBounds.min.x, vBounds.min.x) + Math.min(pBounds.max.x, vBounds.max.x)) * 0.5;
    const contactY = Math.min(PLAYER_CONFIG.dimensions.height * 0.62, hitVehicle.spec.height * 0.5);
    const contactZ = (Math.max(pBounds.min.z, vBounds.min.z) + Math.min(pBounds.max.z, vBounds.max.z)) * 0.5;
    crashFX.spawnCrash(contactX, contactY, contactZ, nx, nz, impactMag);

    const shakeScale = Math.min(1.55, 0.78 + impactMag / 30);
    const impactIntensity = Math.max(0.15, Math.min(1.0, (impactMag / 50) * (isHeavy ? 1.18 : 0.95)));
    if (typeof audio.playCollision === 'function') {
      audio.playCollision(impactIntensity, isHeavy);
    } else {
      audio.playCrash(impactMag);
    }
    triggerImpactFlash();
    sceneCtx.triggerShake(
      EFFECTS_CONFIG.crashShakeIntensity * shakeScale,
      EFFECTS_CONFIG.crashShakeDuration
    );

    crashTimer = EFFECTS_CONFIG.crashDuration;
    crashElapsed = 0;
    hitstopTimer = EFFECTS_CONFIG.hitstopDuration;
    simTimeScale = EFFECTS_CONFIG.hitstopTimeScale;
    setState('crashing');
  }

  function updateHudFromStats(stats) {
    const score = computeScore(stats);
    if (score !== shownScore) {
      shownScore = score;
      if (hudScoreEl) hudScoreEl.textContent = String(score);
    }

    const displayBest = score > bestScore ? score : bestScore;
    if (displayBest !== shownBest) {
      shownBest = displayBest;
      if (hudBestEl) hudBestEl.textContent = String(displayBest);
    }

    if (stats.nearMissStreak !== shownStreak) {
      shownStreak = stats.nearMissStreak;
      if (hudStreakEl) {
        if (shownStreak >= 2) {
          hudStreakEl.hidden = false;
          hudStreakEl.textContent = `\u00d7${shownStreak}`;
        } else {
          hudStreakEl.hidden = true;
        }
      }
    }

    if (stats.nearMissCount > lastNearMissCount) {
      lastNearMissCount = stats.nearMissCount;
      const streak = Math.max(1, stats.nearMissStreak);
      audio.playNearMiss(stats.lastNearMissSide, streak);
      showDiegeticTick(
        streak >= 2
          ? `+${SCORE_CONFIG.pointsPerNearMiss} CLOSE  \u00d7${streak}`
          : `+${SCORE_CONFIG.pointsPerNearMiss} CLOSE`
      );
    }
  }

  function updateDebugTelemetry() {
    if (!debugTelemetryVisible || !debugTelemetryEl) return;
    const info = sceneCtx.renderer.info;
    const stats = traffic.getStats();
    const env = environment.state;
    const normalStr = lastCrashNormal.valid
      ? `${lastCrashNormal.x.toFixed(2)}, ${lastCrashNormal.z.toFixed(2)}`
      : 'none';

    debugTelemetryEl.textContent =
      `FPS      ${currentFps}\n` +
      `FRAME    ${lastFrameMs.toFixed(1)} ms\n` +
      `CALLS    ${info.render.calls}\n` +
      `GEOM     ${info.memory.geometries}\n` +
      `TEX      ${info.memory.textures}\n` +
      `TRAFFIC  ${stats.activeCount}\n` +
      `BIOME    ${env.zone} (${(env.biomeBlend * 100).toFixed(0)}%)\n` +
      `TOD      ${env.mode} (${env.phase.toFixed(2)})\n` +
      `POS X    ${player.getX().toFixed(2)} m\n` +
      `HDG      ${player.getHeading().toFixed(3)} rad\n` +
      `SPD      ${player.getSpeed().toFixed(1)} m/s\n` +
      `GEAR     ${player.getGear()}  ${Math.round(player.getRpm())} RPM\n` +
      `SCUFF    ${(player.getScrapeDamage() * 100).toFixed(0)}%\n` +
      `NORMAL   ${normalStr}`;
  }

  function applyEnvToWorld(envState) {
    sceneCtx.applyEnvironment(envState);
    road.applyEnvironment(envState);
    cityscape.applyEnvironment(envState);
    player.setAmbientDarkness(envState.darkness);
    traffic.setAmbientDarkness(envState.darkness);
  }

  function stepSimulation(stepDt) {
    if (state === 'title') {
      // Parked hero car (or choreographed drive-out/drive-in swap) while ambient traffic passes.
      const envState = environment.update(stepDt, 0, 0);
      applyEnvToWorld(envState);

      stepShowcaseAnimation(stepDt);
      traffic.update(stepDt, player.getX(), PLAYER_CONFIG.zPosition, false, 0);
      road.setSpeed(0);
      road.update(stepDt);
      cityscape.setSpeed(0);
      cityscape.update(stepDt);
      player.update(stepDt, showcaseWheelSpeed);
    } else if (state === 'playing' || state === 'paused') {
      const simDt = stepDt * pauseTimeScale;
      if (simDt <= 0.0001) return;

      if (state === 'playing') {
        player.update(simDt, null);
        const dsJump = player.consumeDownshiftEvent();
        if (dsJump > 0) {
          sceneCtx.triggerDownshiftJerk(dsJump);
          audio.triggerDownshift(dsJump);
        }
      }
      const currentSpeed = player.getSpeed();
      const envState = environment.update(simDt, currentSpeed * simDt, currentSpeed);
      applyEnvToWorld(envState);

      road.setSpeed(currentSpeed);
      road.update(simDt);
      cityscape.setSpeed(currentSpeed);
      cityscape.update(simDt);
      traffic.update(simDt, player.getX(), PLAYER_CONFIG.zPosition, state === 'playing', currentSpeed);

      // Soft tire smoke strictly on handbrake lock or heavy corner scrub (ZERO on ABS footbrake).
      const brakeScrub = player.getBrakeScrub();
      const cornerScrub = player.getCornerScrub();
      const isHandbrakeLocked = player.getHandbrakeLocked();
      const smokeIntensity =
        brakeScrub > 0.3
          ? brakeScrub
          : cornerScrub > 0.42
            ? cornerScrub * 0.68
            : 0;
      const rearTrack = player.getRearWheelTrack();
      const px = player.getX();
      const yaw = player.getChassisYaw();
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const lwx = px - rearTrack.x * cosY + rearTrack.z * sinY;
      const lwz = PLAYER_CONFIG.zPosition + rearTrack.x * sinY + rearTrack.z * cosY;
      const rwx = px + rearTrack.x * cosY + rearTrack.z * sinY;
      const rwz = PLAYER_CONFIG.zPosition - rearTrack.x * sinY + rearTrack.z * cosY;

      crashFX.emitTireSmoke(simDt, lwx, rwx, (lwz + rwz) * 0.5, currentSpeed, smokeIntensity);

      // Persistent asphalt tire tread marks strictly on handbrake lock & hard cornering (> 0.35).
      if (state === 'playing' && typeof crashFX?.emitTireTreads === 'function') {
        if (isHandbrakeLocked && currentSpeed > 2.5) {
          crashFX.emitTireTreads(simDt, lwx, lwz, rwx, rwz, yaw, currentSpeed, brakeScrub, true);
        } else if (cornerScrub > 0.35) {
          crashFX.emitTireTreads(simDt, lwx, lwz, rwx, rwz, yaw, currentSpeed, cornerScrub, false);
        } else {
          crashFX.emitTireTreads(simDt, 0, 0, 0, 0, 0, 0, 0, false);
        }
      }

      // Continuous directional guardrail sparks when scraping the left/right rail.
      const railSide = player.getGuardrailContactSide();
      const railScrape = player.getGuardrailScrapeIntensity();
      if (
        Number.isFinite(railSide) &&
        Number.isFinite(railScrape) &&
        Number.isFinite(currentSpeed) &&
        railSide !== 0 &&
        railScrape > 0.04 &&
        currentSpeed > 5
      ) {
        crashFX.emitGuardrailSparks(
          simDt,
          railSide * INNER_GUARDRAIL_X,
          0.52,
          PLAYER_CONFIG.zPosition + 0.25,
          railSide,
          currentSpeed,
          railScrape
        );
      }

      crashFX.update(simDt, currentSpeed);

      if (state === 'playing') {
        const playerBounds = player.getBounds();
        const activeVehicles = traffic.getActiveVehicles();
        const pX = player.getX();
        const pZ = PLAYER_CONFIG.zPosition;
        const pRotY = player.getChassisYaw();
        let hitVehicle = null;

        for (let i = 0; i < activeVehicles.length; i++) {
          const v = activeVehicles[i];
          if (!playerBounds.intersectsBox(v.bounds)) continue;
          if (
            computeObbMtv(
              pX,
              pZ,
              playerExtents.halfW,
              playerExtents.halfL,
              pRotY,
              v.x,
              v.z,
              v.hitboxHalfW,
              v.hitboxHalfL,
              v.crashYaw,
              obbMtv
            )
          ) {
            hitVehicle = v;
            break;
          }
        }

        if (hitVehicle) {
          triggerCrash(hitVehicle);
        } else {
          updateHudFromStats(traffic.getStats());
        }
      }
    } else if (state === 'crashing') {
      // Hit-stop & smooth slow-mo ramp: 0.15 (70ms) -> 0.55 -> 1.0.
      crashElapsed += stepDt;
      if (hitstopTimer > 0) {
        hitstopTimer = Math.max(0, hitstopTimer - stepDt);
        simTimeScale = EFFECTS_CONFIG.hitstopTimeScale;
      } else if (crashElapsed < 0.48) {
        const t = Math.min(1, (crashElapsed - EFFECTS_CONFIG.hitstopDuration) / 0.41);
        simTimeScale = 0.15 + t * 0.4;
      } else if (crashElapsed < 1.05) {
        const t = Math.min(1, (crashElapsed - 0.48) / 0.57);
        simTimeScale = 0.55 + t * 0.45;
      } else {
        simTimeScale = 1.0;
      }
      const simDt = stepDt * simTimeScale;

      if (collidedVehicle && !collidedVehicle.active) {
        collidedVehicle = null;
      }

      const carrySpeed = player.updateCrash(simDt);
      const envState = environment.update(simDt, carrySpeed * simDt, carrySpeed);
      applyEnvToWorld(envState);

      road.setSpeed(carrySpeed);
      road.update(simDt);
      cityscape.setSpeed(carrySpeed);
      cityscape.update(simDt);
      traffic.updateCrash(simDt, carrySpeed, collidedVehicle, handleTrafficRailScrape);
      resolveAllCrashContacts();

      // Continuous dark skid marks + tire smoke from spinning player tires during rollout.
      const px = player.getX();
      const yaw = player.getChassisYaw();
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const rearTrack = player.getRearWheelTrack();
      const lwx = px - rearTrack.x * cosY + rearTrack.z * sinY;
      const lwz = PLAYER_CONFIG.zPosition + rearTrack.x * sinY + rearTrack.z * cosY;
      const rwx = px + rearTrack.x * cosY + rearTrack.z * sinY;
      const rwz = PLAYER_CONFIG.zPosition - rearTrack.x * sinY + rearTrack.z * cosY;

      crashFX.emitTireSmoke(
        simDt,
        lwx,
        rwx,
        (lwz + rwz) * 0.5,
        carrySpeed,
        carrySpeed > 2 ? Math.min(1, carrySpeed / 18) : 0
      );
      if (typeof crashFX?.emitTireTreads === 'function' && carrySpeed > 2.5) {
        crashFX.emitTireTreads(simDt, lwx, lwz, rwx, rwz, yaw, carrySpeed, Math.min(1, carrySpeed / 14), true);
      }

      // Billowing smoke pouring from the damaged player hood.
      if (typeof crashFX?.emitHoodSmoke === 'function') {
        const hoodX = px - sinY * 1.45;
        const hoodZ = PLAYER_CONFIG.zPosition - cosY * 1.45;
        crashFX.emitHoodSmoke(simDt, hoodX, 0.92, hoodZ, carrySpeed, 0.95);
      }

      // Guardrail bounce/scrape sparks when the player skids along the wall.
      const railSide = player.getGuardrailContactSide();
      const railScrape = player.getGuardrailScrapeIntensity();
      if (railSide !== 0 && railScrape > 0.05 && carrySpeed > 2.5) {
        crashFX.emitGuardrailSparks(
          simDt,
          railSide * INNER_GUARDRAIL_X,
          0.52,
          PLAYER_CONFIG.zPosition + 0.2,
          railSide,
          carrySpeed,
          railScrape
        );
      }

      crashFX.update(simDt, carrySpeed);

      crashTimer -= stepDt;
      const earlySettle =
        crashElapsed >= EFFECTS_CONFIG.crashSkipAfter &&
        carrySpeed < EFFECTS_CONFIG.crashEarlySettleSpeed;
      if (crashTimer <= 0 || earlySettle) {
        simTimeScale = 1.0;
        finalizeGameOver();
      }
    } else if (state === 'gameover') {
      const envState = environment.update(stepDt, 0);
      applyEnvToWorld(envState);
      crashFX.update(stepDt, 0);
    }
  }

  // Initial sync & first frame.
  syncTierButtons();
  syncCamButtons();
  syncTodButtons();
  syncMuteUI();
  syncVolumeUI();
  syncHitboxToggle();
  syncTitleBest();
  activateTab('drive');
  resetHudCache();
  traffic.setCenterLaneBlocked(true);
  traffic.reset(true);
  road.setSpeed(0);
  cityscape.setSpeed(0);
  setState('title');
  sceneCtx.render();
  hideLoadingOverlay(loadingOverlay);

  // Start optional GLB preloading safely after WebGLRenderer, Scene, Camera & first frame succeed.
  try {
    player.loadCarModel(selectedCar).then((res) => {
      if (!res) return;
      syncCarAndColorUI(res.tintSupported, res.tintNote);
    }).catch((err) => {
      console.error('[player] Initial GLB load failed; keeping procedural car:', err?.message || err, err?.stack || '');
    });
  } catch (err) {
    console.error('[player] Initial GLB load threw synchronously:', err?.message || err, err?.stack || '');
  }
  if (typeof traffic?.preloadModels === 'function') {
    traffic.preloadModels();
  }

  let rafId = 0;
  let lastTime = performance.now();
  let fpsFrameCount = 0;
  let fpsElapsedMs = 0;
  let debugElapsedMs = 0;

  function tick() {
    rafId = window.requestAnimationFrame(tick);

    const now = performance.now();
    const rawDtMs = Number.isFinite(now - lastTime) ? Math.max(0, now - lastTime) : 0;
    lastTime = now;
    lastFrameMs = rawDtMs;

    const frameDt = Number.isFinite(rawDtMs)
      ? Math.min(Math.max(rawDtMs / 1000, 0), MAX_FRAME_DT)
      : 0;

    // Smooth GTA-style time dilation ease toward 0 when paused.
    const targetScale = state === 'paused' ? 0 : 1;
    pauseTimeScale += (targetScale - pauseTimeScale) * (1 - Math.exp(-5.2 * frameDt));
    if (state === 'paused' && pauseTimeScale < 0.02) pauseTimeScale = 0;

    if (!sceneCtx.isContextLost()) {
      if (!Number.isFinite(accumulator)) accumulator = 0;
      accumulator += frameDt;
      let steps = 0;
      while (accumulator >= FIXED_DT && steps < MAX_SUB_STEPS) {
        stepSimulation(FIXED_DT);
        accumulator -= FIXED_DT;
        steps += 1;
      }
      if (steps >= MAX_SUB_STEPS && accumulator > FIXED_DT) {
        accumulator = 0;
      }

      const camTargetX = state === 'title' ? 0 : player.getX();
      const camSpeedRatio = state === 'playing' ? player.getSpeedRatio() : 0;
      const camSpeed =
        state === 'playing' || state === 'crashing'
          ? player.getSpeed()
          : 0;
      const crashFocusX =
        state === 'crashing' && collidedVehicle
          ? (camTargetX + collidedVehicle.x) * 0.5
          : camTargetX;
      const crashFocusZ =
        state === 'crashing' && collidedVehicle
          ? Math.max(-22, Math.min(4, (PLAYER_CONFIG.zPosition + collidedVehicle.z) * 0.5))
          : PLAYER_CONFIG.zPosition;
      sceneCtx.updateCamera(
        camTargetX,
        frameDt,
        camSpeedRatio,
        camSpeed,
        PLAYER_CONFIG.zPosition,
        state === 'paused',
        state === 'playing' ? player.getLongAccel() : 0,
        traffic.getStats().distance,
        state === 'playing' ? player.getShiftState() : 'none',
        state === 'playing' ? player.getThrottleLoad() : 0,
        state === 'playing' ? player.getHeading() : 0,
        state === 'playing' ? player.getDriftAngle() : 0,
        state === 'title',
        state === 'crashing',
        crashFocusX,
        crashFocusZ,
        player.getCarSpec().bodyRoll
      );

      if (speedVignetteEl || speedBlurRingEl) {
        let targetVig = 0;
        let targetBlur = 0;
        if (state === 'playing' && currentTier !== 'low') {
          if (camSpeedRatio > EFFECTS_CONFIG.vignetteStart) {
            const vt = Math.min(
              1,
              (camSpeedRatio - EFFECTS_CONFIG.vignetteStart) /
                (1 - EFFECTS_CONFIG.vignetteStart)
            );
            targetVig = vt * vt * 0.54;
          }
          if (camSpeedRatio > EFFECTS_CONFIG.speedLinesStart) {
            const bt = Math.min(
              1,
              (camSpeedRatio - EFFECTS_CONFIG.speedLinesStart) /
                (1 - EFFECTS_CONFIG.speedLinesStart)
            );
            targetBlur = bt * bt * 0.78;
          }
        }
        if (speedVignetteEl && Math.abs(targetVig - lastVignetteOpacity) > 0.005) {
          lastVignetteOpacity = targetVig;
          speedVignetteEl.style.opacity = targetVig.toFixed(3);
        }
        if (speedBlurRingEl && Math.abs(targetBlur - lastBlurOpacity) > 0.005) {
          lastBlurOpacity = targetBlur;
          speedBlurRingEl.style.opacity = targetBlur.toFixed(3);
        }
      }

      speedLines.update(frameDt, camSpeedRatio, state === 'playing');
      telemetryCluster.update(
        player.getRpm(),
        player.getMaxRpm(),
        player.getGear(),
        Math.round(Math.max(0, player.getSpeed()) * SCORE_CONFIG.speedToKmh),
        player.getShiftState(),
        frameDt,
        state === 'playing'
      );
      if (typeof crashFX?.updateShadows === 'function') {
        crashFX.updateShadows(
          player.getX(),
          PLAYER_CONFIG.zPosition,
          player.getChassisYaw(),
          PLAYER_CONFIG.dimensions.width * 1.32,
          PLAYER_CONFIG.dimensions.length * 1.15,
          traffic.getActiveVehicles()
        );
      }
      audio.update(
        state === 'playing' || state === 'crashing' ? player.getSpeedRatio() : 0,
        state,
        state === 'playing' ? player.getBrakeScrub() : 0,
        state === 'playing' ? player.getCornerScrub() : 0,
        state === 'playing' ? player.getRpmRatio() : 0,
        state === 'playing' ? player.getThrottleLoad() : 0,
        state === 'playing' ? player.getShiftState() : 'none',
        state === 'playing' || state === 'crashing' ? player.getGuardrailScrapeIntensity() : 0,
        state === 'playing' ? player.getAbsActive() : false,
        state === 'playing' ? player.getHandbrakeLocked() : false,
        state === 'playing' ? player.getGear() : 0
      );
      sceneCtx.render();
    }

    fpsFrameCount += 1;
    fpsElapsedMs += rawDtMs;
    if (fpsElapsedMs >= FPS_SAMPLE_INTERVAL_MS) {
      currentFps = Math.round((fpsFrameCount * 1000) / fpsElapsedMs);
      if (fpsEl) fpsEl.textContent = String(currentFps);
      fpsFrameCount = 0;
      fpsElapsedMs = 0;
    }

    if (debugTelemetryVisible) {
      debugElapsedMs += rawDtMs;
      if (debugElapsedMs >= DEBUG_UPDATE_INTERVAL_MS) {
        debugElapsedMs = 0;
        updateDebugTelemetry();
      }
    }
  }

  function handleResize() {
    sceneCtx.resize();
    speedLines.resize();
    telemetryCluster.resize();
  }

  function handleVisibilityChange() {
    if (document.hidden) {
      if (state === 'playing') setState('paused');
      accumulator = 0;
    } else {
      lastTime = performance.now();
      accumulator = 0;
      fpsFrameCount = 0;
      fpsElapsedMs = 0;
    }
  }

  function toggleDebugTelemetry() {
    debugTelemetryVisible = !debugTelemetryVisible;
    if (debugTelemetryEl) {
      debugTelemetryEl.hidden = !debugTelemetryVisible;
      if (debugTelemetryVisible) updateDebugTelemetry();
    }
  }

  function handleKeyDown(event) {
    if (event.repeat) return;
    if (isTypingInInput()) return;
    audio.unlock();

    // Press-any-key skip during cinematic crash scene after 0.8s.
    if (state === 'crashing' && crashElapsed >= EFFECTS_CONFIG.crashSkipAfter) {
      if (event.code !== 'F3' && event.code !== 'KeyM') {
        event.preventDefault();
        simTimeScale = 1.0;
        finalizeGameOver();
        return;
      }
    }

    if (event.code === 'F3') {
      event.preventDefault();
      toggleDebugTelemetry();
    } else if (event.code === 'KeyM') {
      handleToggleMute();
    } else if (event.code === 'KeyT') {
      const nextTod = environment.cycleMode();
      writeStorage(STORAGE_KEYS.timeOfDay, nextTod);
      syncTodButtons();
      showDiegeticTick(`TIME  ${nextTod.toUpperCase()}`);
    } else if (event.code === 'KeyC') {
      const mode = sceneCtx.cycleCameraMode();
      syncCamButtons();
      showDiegeticTick(`CAM  ${mode.label}`);
    } else if (event.code === 'KeyF') {
      const locked = sceneCtx.toggleFreeCamLock();
      showDiegeticTick(locked ? 'CAM  LOCKED' : 'CAM  AUTO');
    } else if (event.code === 'KeyP' || event.code === 'Escape') {
      if (state === 'playing' || state === 'paused') {
        event.preventDefault();
        togglePause();
      }
    } else if (event.code === 'Enter' || event.code === 'Space') {
      if (state === 'title' || state === 'gameover') {
        event.preventDefault();
        startRun();
      } else if (state === 'paused') {
        event.preventDefault();
        togglePause();
      }
    } else if (event.code === 'KeyR') {
      if (state === 'gameover' || state === 'paused' || state === 'crashing') {
        event.preventDefault();
        startRun();
      }
    }
  }

  function handleFirstGesture() {
    audio.unlock();
  }

  function handleCrashSkipPointer() {
    if (state === 'crashing' && crashElapsed >= EFFECTS_CONFIG.crashSkipAfter) {
      simTimeScale = 1.0;
      finalizeGameOver();
    }
  }

  function bindPedal(btn, setPressed) {
    if (!btn) return () => {};
    const press = (event) => {
      event.stopPropagation();
      audio.unlock();
      btn.classList.add('is-pressed');
      setPressed(true);
    };
    const release = (event) => {
      event.stopPropagation();
      btn.classList.remove('is-pressed');
      setPressed(false);
    };
    btn.addEventListener('pointerdown', press);
    btn.addEventListener('pointerup', release);
    btn.addEventListener('pointercancel', release);
    btn.addEventListener('pointerleave', release);
    return () => {
      btn.removeEventListener('pointerdown', press);
      btn.removeEventListener('pointerup', release);
      btn.removeEventListener('pointercancel', release);
      btn.removeEventListener('pointerleave', release);
    };
  }

  const unbindGas = bindPedal(btnGas, player.setGasPressed);
  const unbindBrake = bindPedal(btnBrake, player.setBrakePressed);

  const onPlayClick = () => startRun();
  const onPauseClick = () => togglePause();
  const onResumeClick = () => togglePause();
  const onRestartClick = () => startRun();
  const onTitleClick = () => returnToTitle();
  const onTierClick = (e) => applyGraphicsTier(e.currentTarget.dataset.tier);
  const onCamClick = (e) => selectCameraMode(e.currentTarget.dataset.cam);
  const onTodClick = (e) => setTimeOfDayMode(e.currentTarget.dataset.tod);
  const onTabClick = (e) => activateTab(e.currentTarget.dataset.tab);

  const onCarPrevClick = () => cycleCarModel(-1);
  const onCarNextClick = () => cycleCarModel(1);

  if (btnCarPrev) btnCarPrev.addEventListener('click', onCarPrevClick);
  if (btnCarNext) btnCarNext.addEventListener('click', onCarNextClick);
  if (btnPauseCarPrev) btnPauseCarPrev.addEventListener('click', onCarPrevClick);
  if (btnPauseCarNext) btnPauseCarNext.addEventListener('click', onCarNextClick);
  if (btnPlay) btnPlay.addEventListener('click', onPlayClick);
  if (btnMute) btnMute.addEventListener('click', handleToggleMute);
  if (btnPauseMute) btnPauseMute.addEventListener('click', handleToggleMute);
  if (btnPause) btnPause.addEventListener('click', onPauseClick);
  if (btnResume) btnResume.addEventListener('click', onResumeClick);
  if (btnResumeTop) btnResumeTop.addEventListener('click', onResumeClick);
  if (btnPauseRestart) btnPauseRestart.addEventListener('click', onRestartClick);
  if (btnRestart) btnRestart.addEventListener('click', onRestartClick);
  if (btnTitle) btnTitle.addEventListener('click', onTitleClick);
  if (btnDebugHitboxes) btnDebugHitboxes.addEventListener('click', toggleDebugHitboxes);
  if (volumeSlider) volumeSlider.addEventListener('input', handleVolumeInput);

  for (let i = 0; i < tierButtons.length; i++) tierButtons[i].addEventListener('click', onTierClick);
  for (let i = 0; i < camButtons.length; i++) camButtons[i].addEventListener('click', onCamClick);
  for (let i = 0; i < todButtons.length; i++) todButtons[i].addEventListener('click', onTodClick);
  for (let i = 0; i < tabButtons.length; i++) tabButtons[i].addEventListener('click', onTabClick);

  window.addEventListener('resize', handleResize);
  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('pointerdown', handleFirstGesture, { once: true, passive: true });
  window.addEventListener('pointerdown', handleCrashSkipPointer, { passive: true });
  document.addEventListener('visibilitychange', handleVisibilityChange);

  window.addEventListener('beforeunload', () => {
    window.cancelAnimationFrame(rafId);
    window.removeEventListener('resize', handleResize);
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('pointerdown', handleFirstGesture);
    window.removeEventListener('pointerdown', handleCrashSkipPointer);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    unbindGas();
    unbindBrake();
    if (btnCarPrev) btnCarPrev.removeEventListener('click', onCarPrevClick);
    if (btnCarNext) btnCarNext.removeEventListener('click', onCarNextClick);
    if (btnPauseCarPrev) btnPauseCarPrev.removeEventListener('click', onCarPrevClick);
    if (btnPauseCarNext) btnPauseCarNext.removeEventListener('click', onCarNextClick);
    if (btnPlay) btnPlay.removeEventListener('click', onPlayClick);
    if (btnMute) btnMute.removeEventListener('click', handleToggleMute);
    if (btnPauseMute) btnPauseMute.removeEventListener('click', handleToggleMute);
    if (btnPause) btnPause.removeEventListener('click', onPauseClick);
    if (btnResume) btnResume.removeEventListener('click', onResumeClick);
    if (btnResumeTop) btnResumeTop.removeEventListener('click', onResumeClick);
    if (btnPauseRestart) btnPauseRestart.removeEventListener('click', onRestartClick);
    if (btnRestart) btnRestart.removeEventListener('click', onRestartClick);
    if (btnTitle) btnTitle.removeEventListener('click', onTitleClick);
    if (btnDebugHitboxes) btnDebugHitboxes.removeEventListener('click', toggleDebugHitboxes);
    if (volumeSlider) volumeSlider.removeEventListener('input', handleVolumeInput);
    for (let i = 0; i < tierButtons.length; i++) tierButtons[i].removeEventListener('click', onTierClick);
    for (let i = 0; i < camButtons.length; i++) camButtons[i].removeEventListener('click', onCamClick);
    for (let i = 0; i < todButtons.length; i++) todButtons[i].removeEventListener('click', onTodClick);
    for (let i = 0; i < tabButtons.length; i++) tabButtons[i].removeEventListener('click', onTabClick);
    audio.dispose();
    telemetryCluster.dispose();
    crashFX.dispose();
    cityscape.dispose();
    environment.dispose();
    traffic.dispose();
    player.dispose();
    road.dispose();
    sceneCtx.dispose();
  });

  rafId = window.requestAnimationFrame(tick);
}

try {
  init();
} catch (error) {
  console.error(
    'Failed to initialize SplitStream 3D:',
    error?.message || error,
    error?.stack || ''
  );
  showLoadingError(
    document.getElementById('loading-overlay'),
    `Could not initialize WebGL scene: ${error?.message || 'Check console for details.'}`
  );
}
