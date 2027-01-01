import { AUDIO_CONFIG, DEFAULT_CAR_FILE, getCarSpec } from './config.js';

// Distinct per-engineType acoustic recipes using 4 stacked harmonics:
//   subOsc (0.5x) + sawOsc (1x) + midOsc (1.5x fifth/odd) + harmOsc (2x)
// Zero harsh 3x whistle — formant bandpass + saturation sculpt authentic character.
const ENGINE_PROFILES = Object.freeze({
  i4: Object.freeze({
    subType: 'sine',
    sawType: 'triangle',
    midType: 'triangle',
    harmType: 'sawtooth',
    subRatio: 0.5,
    midRatio: 1.5,
    harmRatio: 2.0,
    pitchSpan: 169, // 66 -> 235 Hz (light, buzzy, modest)
    subLevel: 0.2,
    sawLevel: 0.34,
    midLevel: 0.05,
    harmLevel: 0.11,
    drive: 0.82,
    lpBase: 280,
    lpRpm: 680,
    lpLoad: 320,
    barkBase: 680,
    barkTop: 1450,
    barkQ: 1.65,
    barkGain: 0.12,
    eqFreq: 215,
    eqGain: 3.0,
    intakeFreq: 1650,
    intakeSpan: 1200,
    intakeQ: 1.15,
    intakeMax: 0.06,
    lopeAmt: 0.0,
    popMin: 420,
    popMax: 820,
    popGain: 0.65,
  }),
  v8_muscle: Object.freeze({
    subType: 'triangle',
    sawType: 'sawtooth',
    midType: 'triangle',
    harmType: 'sawtooth',
    subRatio: 0.5,
    midRatio: 1.5,
    harmRatio: 2.0,
    pitchSpan: 125, // 40 -> 165 Hz (classic heavy 1970s/80s muscle V8)
    subLevel: 0.72, // heavy 0.5x sub rumble
    sawLevel: 0.38,
    midLevel: 0.14, // subtle mid-low rasp
    harmLevel: 0.06,
    drive: 1.55, // raw WaveShaper saturation grit
    lpBase: 460, // warm dark low-pass with grit
    lpRpm: 520,
    lpLoad: 190,
    barkBase: 380, // rough metallic mid-low exhaust rasp formant (380-950 Hz)
    barkTop: 950,
    barkQ: 2.35,
    barkGain: 0.27,
    eqFreq: 140,
    eqGain: 8.0,
    intakeFreq: 1180,
    intakeSpan: 980,
    intakeQ: 1.05,
    intakeMax: 0.06,
    lopeAmt: 0.34, // strong uneven cross-plane idle cam chop
    lopeHz: 4.2, // slower choppy muscle idle rhythm
    popMin: 180, // heavier barkier downshift thump
    popMax: 430,
    popGain: 1.2,
  }),
  v6: Object.freeze({
    subType: 'triangle',
    sawType: 'sawtooth',
    midType: 'sawtooth',
    harmType: 'triangle',
    subRatio: 0.5,
    midRatio: 1.5, // prominent odd/fifth harmonic rasp
    harmRatio: 2.0,
    pitchSpan: 183, // 62 -> 245 Hz (crisp mid-engine V6)
    subLevel: 0.24,
    sawLevel: 0.36,
    midLevel: 0.28,
    harmLevel: 0.09,
    drive: 1.0,
    lpBase: 320,
    lpRpm: 820,
    lpLoad: 360,
    barkBase: 750, // tight bandpass rasp 750-1600 Hz
    barkTop: 1600,
    barkQ: 2.65,
    barkGain: 0.25,
    eqFreq: 205,
    eqGain: 4.8,
    intakeFreq: 1580,
    intakeSpan: 1450,
    intakeQ: 1.25,
    intakeMax: 0.085,
    lopeAmt: 0.04,
    popMin: 360,
    popMax: 780,
    popGain: 0.92,
  }),
  v8_na: Object.freeze({
    subType: 'triangle',
    sawType: 'sawtooth',
    midType: 'triangle',
    harmType: 'sawtooth',
    subRatio: 0.5,
    midRatio: 1.5, // light 1.5x complexity
    harmRatio: 2.0, // crisp flat-plane metallic 2x howl
    pitchSpan: 220, // 70 -> 290 Hz (sharp exotic NA V8)
    subLevel: 0.28,
    sawLevel: 0.38,
    midLevel: 0.14,
    harmLevel: 0.22,
    drive: 1.08,
    lpBase: 360,
    lpRpm: 1180,
    lpLoad: 440,
    barkBase: 1100, // brighter metallic bandpass 1100-2200 Hz
    barkTop: 2200,
    barkQ: 2.45,
    barkGain: 0.28,
    eqFreq: 230,
    eqGain: 4.6,
    intakeFreq: 1750,
    intakeSpan: 1650,
    intakeQ: 1.35,
    intakeMax: 0.095,
    lopeAmt: 0.02,
    popMin: 440,
    popMax: 980,
    popGain: 1.0,
  }),
  v8_tt: Object.freeze({
    subType: 'sawtooth',
    sawType: 'sawtooth',
    midType: 'triangle',
    harmType: 'sawtooth',
    subRatio: 0.5,
    midRatio: 1.5,
    harmRatio: 2.0,
    pitchSpan: 218, // 66 -> 284 Hz (aggressive twin-turbo V8 with higher-pitch rev)
    subLevel: 0.46,
    sawLevel: 0.42,
    midLevel: 0.16,
    harmLevel: 0.22,
    drive: 1.44, // fierce waveshaper grit
    lpBase: 320,
    lpRpm: 1120,
    lpLoad: 500,
    barkBase: 760, // brighter aggressive upper-mid rasp
    barkTop: 1850,
    barkQ: 2.45,
    barkGain: 0.28,
    eqFreq: 185,
    eqGain: 6.2,
    intakeFreq: 2050, // sharp high-boost turbo spool whistle
    intakeSpan: 2350,
    intakeQ: 2.75,
    intakeMax: 0.175,
    lopeAmt: 0.06,
    popMin: 340,
    popMax: 1020,
    popGain: 1.18,
  }),
  v12: Object.freeze({
    subType: 'triangle',
    sawType: 'sawtooth',
    midType: 'sawtooth',
    harmType: 'sawtooth',
    subRatio: 0.5, // light foundation (NO thin 3x whistle!)
    midRatio: 1.5, // close-packed rich fifth harmonic
    harmRatio: 2.0, // dense octave harmonic
    pitchSpan: 227, // 68 -> 295 Hz (rich density, true Italian V12 scream via formant!)
    subLevel: 0.18,
    sawLevel: 0.4,
    midLevel: 0.3,
    harmLevel: 0.28,
    drive: 0.94, // light smooth saturation
    lpBase: 460,
    lpRpm: 1650,
    lpLoad: 540,
    barkBase: 1100, // sweeping smooth resonant formant 1.1 kHz -> 2.6 kHz
    barkTop: 2600,
    barkQ: 2.35,
    barkGain: 0.34,
    eqFreq: 260,
    eqGain: 4.2,
    intakeFreq: 1900,
    intakeSpan: 1750,
    intakeQ: 1.45,
    intakeMax: 0.115,
    lopeAmt: 0.0,
    popMin: 480,
    popMax: 1140,
    popGain: 1.06,
  }),
  super: Object.freeze({
    subType: 'triangle',
    sawType: 'sawtooth',
    midType: 'triangle',
    harmType: 'sawtooth',
    subRatio: 0.5,
    midRatio: 1.5,
    harmRatio: 2.0,
    pitchSpan: 215,
    subLevel: 0.32,
    sawLevel: 0.38,
    midLevel: 0.22,
    harmLevel: 0.2,
    drive: 1.05,
    lpBase: 340,
    lpRpm: 1150,
    lpLoad: 420,
    barkBase: 950,
    barkTop: 2100,
    barkQ: 2.35,
    barkGain: 0.26,
    eqFreq: 210,
    eqGain: 5.0,
    intakeFreq: 1700,
    intakeSpan: 1650,
    intakeQ: 1.4,
    intakeMax: 0.11,
    lopeAmt: 0.02,
    popMin: 400,
    popMax: 960,
    popGain: 1.0,
  }),
});

/**
 * Generates a soft warm saturation curve for the multi-harmonic engine & crash sub.
 */
function createSoftClipCurve(amount = 1.6, samples = 256) {
  const curve = new Float32Array(samples);
  const norm = Math.tanh(amount);
  for (let i = 0; i < samples; i++) {
    const x = (i * 2) / (samples - 1) - 1;
    curve[i] = Math.tanh(x * amount) / norm;
  }
  return curve;
}

/**
 * Zero-asset procedural Web Audio engine for SplitStream 3D.
 * - Multi-harmonic RPM + throttle-load coupled engine synth (sub fundamental,
 *   firing-order saw/triangle blend, subtle intake/exhaust noise)
 * - Upshift torque-cut transient + rev-limiter bounce + lift-off overrun crackle
 * - Brake/cornering tire scrub, stereo Doppler near-miss whoosh, heavy crash impact
 */
export function createAudio(
  initialMuted = false,
  initialVolume = AUDIO_CONFIG.masterVolume
) {
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  const supported = typeof AudioCtx === 'function';

  let ctx = null;
  let masterGain = null;
  let engineBus = null;
  let engineMix = null;
  let engineDrive = null;
  let engineShaper = null;
  let engineBodyEQ = null;
  let engineBarkFilter = null;
  let engineBarkGain = null;
  let subOsc = null;
  let sawOsc = null;
  let midOsc = null;
  let harmOsc = null;
  let subGain = null;
  let sawGain = null;
  let midGain = null;
  let harmGain = null;
  let engineFilter = null;
  let intakeSource = null;
  let intakeFilter = null;
  let intakeGain = null;
  let windSource = null;
  let windFilter = null;
  let windGain = null;
  let scrubSource = null;
  let scrubFilter = null;
  let scrubGain = null;
  let railSource = null;
  let railFilter = null;
  let railGain = null;
  let noiseBuffer = null;
  let softClipCurve = null;

  let masterVolume = Math.max(0, Math.min(1, initialVolume));
  let muted = Boolean(initialMuted);
  let initialized = false;
  let disposed = false;

  // Lightweight shift & transient state machine (zero allocations per frame).
  let activeCarSpec = getCarSpec(DEFAULT_CAR_FILE);
  let activeProfile = ENGINE_PROFILES[activeCarSpec.engineType] || ENGINE_PROFILES.v8_na;
  let prevGear = 0;
  let lastShiftState = 'none';
  let lastThrottleLoad = 0;
  let upshiftCutRemaining = 0;
  // Crisp ~145 ms DCT downshift rev-match envelope: 0..24ms attack -> 24..58ms crest -> 58..145ms decay.
  let downshiftEnvTime = -1;
  let downshiftJumpScale = 1;
  let ignitionEnvTime = -1;
  let ignitionCrankDur = 0.28;
  let ignitionFlareDur = 0.36;
  let driveAwayEnvTime = -1;
  let driveAwayDur = 0.78;
  let lastDownshiftTime = -1;
  let lastShiftTriggerTime = -1;
  let lastOverrunTime = 0;
  let lastUpdateTime = 0;
  let lfoPhaseA = 0;
  let lfoPhaseB = 0;

  function applyCarProfileToNodes() {
    if (!initialized || !ctx) return;
    const p = activeProfile;
    if (subOsc) subOsc.type = p.subType;
    if (sawOsc) sawOsc.type = p.sawType;
    if (midOsc) midOsc.type = p.midType;
    if (harmOsc) harmOsc.type = p.harmType;
    if (engineDrive) {
      safeTarget(engineDrive.gain, p.drive, ctx.currentTime, 0.08, 0.4, 2.0, 1.0);
    }
    if (engineBodyEQ) {
      safeTarget(engineBodyEQ.frequency, p.eqFreq, ctx.currentTime, 0.08, 80, 600, 180);
      safeTarget(engineBodyEQ.gain, p.eqGain, ctx.currentTime, 0.08, 0, 12, 6);
    }
    if (engineBarkFilter) {
      safeTarget(engineBarkFilter.Q, p.barkQ, ctx.currentTime, 0.08, 0.5, 6, 2.2);
    }
    if (intakeFilter) {
      safeTarget(intakeFilter.Q, p.intakeQ, ctx.currentTime, 0.08, 0.5, 6, 1.15);
    }
  }

  function setCarSpec(carSpec) {
    if (!carSpec) return;
    activeCarSpec = carSpec;
    activeProfile = ENGINE_PROFILES[carSpec.engineType] || ENGINE_PROFILES.v8_na;
    applyCarProfileToNodes();
  }

  function fireDownshiftCrackles() {
    const chance = Math.max(0, Math.min(1, Number(activeCarSpec.crackleChance) || 0.4));
    const p = activeProfile;
    const blipScale = Math.max(0.4, Math.min(1.5, Number(activeCarSpec.blipGain) || 1));
    const isTT = activeCarSpec.engineType === 'v8_tt';
    // 1-3 short filtered noise impulses following the rev-match blip (faster & louder on TT).
    let count = 0;
    if (Math.random() < chance) count = 1;
    if (Math.random() < chance * (isTT ? 0.88 : 0.72)) count += 1;
    if (Math.random() < chance * (isTT ? 0.65 : 0.42)) count += 1;
    if (count === 0 && chance > 0.3) count = 1;

    for (let i = 0; i < count; i++) {
      const gap = isTT ? 0.052 + Math.random() * 0.028 : 0.07 + Math.random() * 0.042;
      const delay = 0.078 + i * gap;
      const inten =
        (0.32 + Math.random() * 0.24) *
        blipScale *
        (p.popGain || 1) *
        (i === 0 ? 1 : 0.78 - i * 0.14);
      playExhaustPop(
        Math.min(0.95, inten),
        delay,
        p.popMin,
        p.popMax,
        0.05 + Math.random() * 0.028
      );
    }
  }

  function triggerDownshift(rpmJumpRatio = 0.28) {
    if (!initialized || !ctx || muted || ctx.state !== 'running') return;
    const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    if (now - lastDownshiftTime < 0.18) return;
    upshiftCutRemaining = 0;
    lastDownshiftTime = now;
    downshiftEnvTime = 0;
    downshiftJumpScale = Math.max(0.7, Math.min(1.45, 0.8 + (Number(rpmJumpRatio) || 0.25) * 1.15));
    fireDownshiftCrackles();
  }

  /**
   * Per-car 3-stage ignition & engine start-up sound:
   *   Stage 1 (0.25-0.45s): Rhythmic mechanical/electronic starter crank
   *   Stage 2 (0.30-0.45s): Throttle fire-up flare (~2000-3200 RPM) + short low-end bark
   *   Stage 3:              Smooth decay directly into active idle loop
   */
  function triggerIgnition(carSpec = activeCarSpec) {
    unlock();
    if (carSpec) setCarSpec(carSpec);
    if (!initialized || !ctx || muted) return;

    const fire = () => {
      if (disposed || !ctx || muted || ctx.state !== 'running' || !noiseBuffer) return;
      const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
      const etype = activeCarSpec.engineType || 'v8_na';
      const p = activeProfile;
      driveAwayEnvTime = -1;

      // Stage 1: Tier-matched starter crank duration, chug count & pitch.
      const isMuscle = etype === 'v8_muscle';
      const isHatch = etype === 'i4';
      const isExotic = etype === 'v12' || etype === 'v8_tt' || etype === 'v8_na';
      ignitionCrankDur = isMuscle ? 0.42 : isHatch ? 0.26 : etype === 'v6' ? 0.3 : 0.26;
      ignitionFlareDur = isMuscle ? 0.42 : isExotic ? 0.36 : 0.32;
      ignitionEnvTime = 0;

      const chugs = isMuscle ? 5 : isHatch ? 4 : 4;
      const step = ignitionCrankDur / chugs;
      const crankFreq = isMuscle ? 66 : isHatch ? 148 : isExotic ? 168 : 124;

      for (let i = 0; i < chugs; i++) {
        const t = now + i * step;
        const osc = ctx.createOscillator();
        osc.type = isMuscle ? 'sawtooth' : 'triangle';
        osc.frequency.setValueAtTime(crankFreq * (0.94 + i * 0.03), t);
        safeExpRamp(osc.frequency, crankFreq * 0.68, t + step * 0.72, 32, 420);

        const filt = ctx.createBiquadFilter();
        filt.type = 'bandpass';
        filt.frequency.value = isMuscle ? 260 : 520;
        filt.Q.value = isMuscle ? 1.8 : 2.2;

        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        safeLinearRamp(g.gain, isMuscle ? 0.14 : 0.075, t + 0.012, 0.0001, 0.22, 0.06);
        safeExpRamp(g.gain, 0.0001, t + step * 0.85, 0.0001, 0.22);

        osc.connect(filt);
        filt.connect(g);
        g.connect(masterGain);
        osc.start(t);
        osc.stop(t + step * 0.9);
      }

      // Stage 2: Low-end ignition catch bark right at the end of starter crank.
      playExhaustPop(
        Math.min(0.85, (isMuscle ? 0.68 : isHatch ? 0.34 : 0.56) * (activeCarSpec.blipGain || 1)),
        ignitionCrankDur * 0.94,
        p.popMin * 0.85,
        p.popMax * 0.92,
        isMuscle ? 0.14 : 0.095
      );
    };

    if (ctx.state === 'suspended') {
      ctx.resume().then(fire).catch(() => {});
    } else {
      fire();
    }
  }

  /**
   * Plays the currently selected car roaring away down the highway during garage swap:
   * accelerating 4-harmonic pull + bark + Doppler pitch drop & smooth distance fade.
   */
  function triggerDriveAway(carSpec = activeCarSpec, duration = 0.78) {
    unlock();
    if (carSpec) setCarSpec(carSpec);
    if (!initialized || !ctx || muted) return;

    const fire = () => {
      if (disposed || !ctx || muted || ctx.state !== 'running' || !noiseBuffer) return;
      ignitionEnvTime = -1;
      driveAwayDur = Math.max(0.45, Math.min(1.4, Number(duration) || 0.78));
      driveAwayEnvTime = 0;
      const p = activeProfile;
      const blipScale = Math.max(0.45, Math.min(1.5, Number(activeCarSpec.blipGain) || 1));
      // Initial peel-out exhaust bark + quick distant shift pop.
      playExhaustPop(
        Math.min(0.88, 0.56 * blipScale * (p.popGain || 1)),
        0.04,
        p.popMin,
        p.popMax,
        0.11
      );
      if ((activeCarSpec.crackleChance || 0.4) > 0.45) {
        playExhaustPop(
          Math.min(0.65, 0.34 * blipScale * (p.popGain || 1)),
          driveAwayDur * 0.44,
          p.popMin * 0.9,
          p.popMax * 0.95,
          0.095
        );
      }
    };

    if (ctx.state === 'suspended') {
      ctx.resume().then(fire).catch(() => {});
    } else {
      fire();
    }
  }

  function createNoiseBuffer(audioCtx) {
    const length = audioCtx.sampleRate * 2;
    const buffer = audioCtx.createBuffer(1, length, audioCtx.sampleRate);
    const data = buffer.getChannelData(0);

    let b0 = 0;
    let b1 = 0;
    let b2 = 0;
    let last = 0;
    for (let i = 0; i < length; i++) {
      const white = Math.random() * 2 - 1;
      b0 = 0.996 * b0 + white * 0.03;
      b1 = 0.98 * b1 + white * 0.04;
      b2 = 0.93 * b2 + white * 0.055;
      const pink = b0 + b1 + b2 + white * 0.09;
      last = last * 0.38 + pink * 0.62;
      data[i] = Math.max(-1, Math.min(1, last * 1.45));
    }
    return buffer;
  }

  function buildGraph() {
    if (!supported || initialized || disposed) return;

    ctx = new AudioCtx();
    softClipCurve = createSoftClipCurve(1.75);

    masterGain = ctx.createGain();
    masterGain.gain.value = muted ? 0 : masterVolume;
    masterGain.connect(ctx.destination);

    noiseBuffer = createNoiseBuffer(ctx);

    // --- Deep cross-plane V8 engine bus: 3 pitch-synced oscs -> warm WaveShaper -> 180Hz peaking EQ -> LP/BP growl -> engineBus ---
    engineBus = ctx.createGain();
    engineBus.gain.value = 0;
    engineBus.connect(masterGain);

    engineDrive = ctx.createGain();
    engineDrive.gain.value = 1.0;

    engineShaper = ctx.createWaveShaper();
    engineShaper.curve = softClipCurve;
    engineShaper.oversample = 'none';

    // Warm low-mid body boost (+6 dB @ 180 Hz) so V8 weight reads cleanly on laptop speakers.
    engineBodyEQ = ctx.createBiquadFilter();
    engineBodyEQ.type = 'peaking';
    engineBodyEQ.frequency.value = 180;
    engineBodyEQ.Q.value = 1.15;
    engineBodyEQ.gain.value = 6.0;

    engineFilter = ctx.createBiquadFilter();
    engineFilter.type = 'lowpass';
    engineFilter.frequency.value = 195;
    engineFilter.Q.value = 0.95; // open chest/muffler path (no choking honk)

    engineBarkFilter = ctx.createBiquadFilter();
    engineBarkFilter.type = 'bandpass';
    engineBarkFilter.frequency.value = 520; // sweeping harmonic formant per engineType
    engineBarkFilter.Q.value = 2.2;

    engineBarkGain = ctx.createGain();
    engineBarkGain.gain.value = 0.16;

    engineMix = ctx.createGain();
    engineMix.gain.value = 0.74;

    engineDrive.connect(engineShaper);
    engineShaper.connect(engineBodyEQ);
    engineBodyEQ.connect(engineFilter);
    engineBodyEQ.connect(engineBarkFilter);
    engineFilter.connect(engineMix);
    engineBarkFilter.connect(engineBarkGain);
    engineBarkGain.connect(engineMix);
    engineMix.connect(engineBus);

    // 1. Foundation pulse (0.5x fundamental).
    subOsc = ctx.createOscillator();
    subOsc.type = 'triangle';
    subOsc.frequency.value = 30;
    subOsc.detune.value = -5;
    subGain = ctx.createGain();
    subGain.gain.value = 0.48;
    subOsc.connect(subGain);
    subGain.connect(engineDrive);
    subOsc.start();

    // 2. Primary firing fundamental (1x saw/triangle).
    sawOsc = ctx.createOscillator();
    sawOsc.type = 'sawtooth';
    sawOsc.frequency.value = 60;
    sawGain = ctx.createGain();
    sawGain.gain.value = 0.34;
    sawOsc.connect(sawGain);
    sawGain.connect(engineDrive);
    sawOsc.start();

    // 3. Close-packed fifth/odd harmonic (1.5x — powers authentic V6 rasp & V12 scream).
    midOsc = ctx.createOscillator();
    midOsc.type = 'sawtooth';
    midOsc.frequency.value = 90;
    midOsc.detune.value = -3;
    midGain = ctx.createGain();
    midGain.gain.value = 0.1;
    midOsc.connect(midGain);
    midGain.connect(engineDrive);
    midOsc.start();

    // 4. Dense octave harmonic (2x — no harsh 3x synthetic whistle).
    harmOsc = ctx.createOscillator();
    harmOsc.type = 'sawtooth';
    harmOsc.frequency.value = 120;
    harmOsc.detune.value = 4;
    harmGain = ctx.createGain();
    harmGain.gain.value = 0.08;
    harmOsc.connect(harmGain);
    harmGain.connect(engineDrive);
    harmOsc.start();

    // Aspirated intake induction air-rush (1.4-2.8 kHz bandpass, quiet & throttle-gated).
    intakeSource = ctx.createBufferSource();
    intakeSource.buffer = noiseBuffer;
    intakeSource.loop = true;

    intakeFilter = ctx.createBiquadFilter();
    intakeFilter.type = 'bandpass';
    intakeFilter.frequency.value = 1480;
    intakeFilter.Q.value = 1.15;

    intakeGain = ctx.createGain();
    intakeGain.gain.value = 0;

    intakeSource.connect(intakeFilter);
    intakeFilter.connect(intakeGain);
    intakeGain.connect(engineBus);
    intakeSource.start();

    // Continuous velvety road / wind rush layer.
    windSource = ctx.createBufferSource();
    windSource.buffer = noiseBuffer;
    windSource.loop = true;

    windFilter = ctx.createBiquadFilter();
    windFilter.type = 'bandpass';
    windFilter.frequency.value = 210;
    windFilter.Q.value = 0.52;

    windGain = ctx.createGain();
    windGain.gain.value = 0;

    windSource.connect(windFilter);
    windFilter.connect(windGain);
    windGain.connect(masterGain);
    windSource.start();

    // Tire scrub noise layer (gated strictly by handbrakeLocked; faint ABS pulse on footbrake).
    scrubSource = ctx.createBufferSource();
    scrubSource.buffer = noiseBuffer;
    scrubSource.loop = true;

    scrubFilter = ctx.createBiquadFilter();
    scrubFilter.type = 'bandpass';
    scrubFilter.frequency.value = 880;
    scrubFilter.Q.value = 1.85;

    scrubGain = ctx.createGain();
    scrubGain.gain.value = 0;

    scrubSource.connect(scrubFilter);
    scrubFilter.connect(scrubGain);
    scrubGain.connect(masterGain);
    scrubSource.start();

    // Continuous resonant metallic guardrail scrape layer.
    railSource = ctx.createBufferSource();
    railSource.buffer = noiseBuffer;
    railSource.loop = true;

    railFilter = ctx.createBiquadFilter();
    railFilter.type = 'bandpass';
    railFilter.frequency.value = 1850;
    railFilter.Q.value = 3.2;

    railGain = ctx.createGain();
    railGain.gain.value = 0;

    railSource.connect(railFilter);
    railFilter.connect(railGain);
    railGain.connect(masterGain);
    railSource.start();

    lastUpdateTime = ctx.currentTime;
    initialized = true;
    applyCarProfileToNodes();
  }

  function unlock() {
    if (!supported || disposed) return;
    if (!initialized) {
      buildGraph();
    }
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
    }
  }

  function safeTarget(param, value, now, tau, minVal, maxVal, fallback = 0) {
    if (!param) return;
    const t = Number.isFinite(now) ? Math.max(0, now) : 0;
    const tc = Number.isFinite(tau) && tau > 0.002 ? tau : 0.04;
    const raw = Number.isFinite(value) ? value : fallback;
    const clamped = Math.max(minVal, Math.min(maxVal, raw));
    if (!Number.isFinite(clamped)) return;
    param.setTargetAtTime(clamped, t, tc);
  }

  function safeLinearRamp(param, value, endTime, minVal, maxVal, fallback = 0) {
    if (!param) return;
    const t = Number.isFinite(endTime) ? Math.max(0, endTime) : 0;
    const raw = Number.isFinite(value) ? value : fallback;
    const clamped = Math.max(minVal, Math.min(maxVal, raw));
    if (!Number.isFinite(clamped)) return;
    param.linearRampToValueAtTime(clamped, t);
  }

  function safeExpRamp(param, value, endTime, minVal = 0.0001, maxVal = 20000) {
    if (!param) return;
    const t = Number.isFinite(endTime) ? Math.max(0, endTime) : 0;
    const safeMin = Math.max(0.0001, minVal);
    const raw = Number.isFinite(value) ? value : safeMin;
    const clamped = Math.max(safeMin, Math.min(maxVal, raw));
    if (!Number.isFinite(clamped)) return;
    param.exponentialRampToValueAtTime(clamped, t);
  }

  function setMuted(nextMuted) {
    muted = Boolean(nextMuted);
    if (masterGain && ctx) {
      const target = muted ? 0 : masterVolume;
      safeTarget(masterGain.gain, target, ctx.currentTime, 0.03, 0, 1, 0);
    }
  }

  function setMasterVolume(vol) {
    const safeVol = Number.isFinite(vol) ? vol : masterVolume;
    masterVolume = Math.max(0, Math.min(1, safeVol));
    if (masterGain && ctx && !muted) {
      safeTarget(masterGain.gain, masterVolume, ctx.currentTime, 0.03, 0, 1, masterVolume);
    }
    return masterVolume;
  }

  function toggleMute() {
    unlock();
    setMuted(!muted);
    return muted;
  }

  /**
   * Fires a deep low-mid exhaust bark/burble burst reusing the pre-allocated noise buffer
   * (zero createBuffer calls). Tunable frequency band avoids thin plastic snaps.
   */
  function playExhaustPop(intensity = 0.35, delay = 0, minFreq = 350, maxFreq = 700, duration = 0.09) {
    if (!initialized || !ctx || muted || ctx.state !== 'running' || !noiseBuffer) {
      return;
    }
    const safeDelay = Number.isFinite(delay) && delay >= 0 ? delay : 0;
    const safeInt = Number.isFinite(intensity) ? Math.max(0, Math.min(1, intensity)) : 0.3;
    const safeMin = Number.isFinite(minFreq) && minFreq > 80 ? minFreq : 350;
    const safeMax = Number.isFinite(maxFreq) && maxFreq > safeMin ? maxFreq : safeMin + 240;
    const safeDur = Number.isFinite(duration) ? Math.max(0.05, Math.min(0.26, duration)) : 0.09;
    const t = Math.max(0, (Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0) + safeDelay);

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 1.45;
    const startFreq = safeMin + Math.random() * (safeMax - safeMin);
    filter.frequency.setValueAtTime(startFreq, t);
    safeExpRamp(filter.frequency, startFreq * 0.54, t + safeDur * 0.85, 110, 2200);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    safeLinearRamp(gain.gain, Math.max(0.001, safeInt * 0.36), t + 0.009, 0.0001, 0.65, 0.06);
    safeExpRamp(gain.gain, 0.0001, t + safeDur, 0.0001, 0.65);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(masterGain);
    src.start(t, Math.random() * 0.9, safeDur + 0.015);
  }

  /**
   * Updates continuous cross-plane V8 RPM/load engine synth, upshift ignition-cut barks,
   * aggressive downshift rev-match roars, overrun burbles, wind rush, tire scrub, and rail scrape.
   */
  function update(
    speedRatio = 0,
    mode = 'title',
    brakeScrub = 0,
    cornerScrub = 0,
    rpmRatio = 0,
    throttleLoad = 0,
    shiftState = 'none',
    railScrape = 0,
    absActive = false,
    handbrakeLocked = false,
    gear = 0
  ) {
    if (!initialized || !ctx || ctx.state !== 'running') return;

    const now = Number.isFinite(ctx.currentTime) ? ctx.currentTime : 0;
    const rawDt = Number.isFinite(now - lastUpdateTime) ? now - lastUpdateTime : 0;
    const dt = Math.min(0.05, Math.max(0, rawDt));
    lastUpdateTime = now;

    const clampedSpd = Number.isFinite(speedRatio)
      ? Math.max(0, Math.min(1, speedRatio))
      : 0;
    const clampedRpm = Number.isFinite(rpmRatio)
      ? Math.max(0, Math.min(1.05, rpmRatio))
      : 0;
    const load = Number.isFinite(throttleLoad)
      ? Math.max(0, Math.min(1, throttleLoad))
      : 0;
    const safeBrakeScrub = Number.isFinite(brakeScrub) ? brakeScrub : 0;
    const gearNum = typeof gear === 'number' && Number.isFinite(gear) ? Math.round(gear) : 0;
    const speedKmh = clampedSpd * (activeCarSpec.topSpeedKmh || 250);
    const p = activeProfile;
    const baseHz = Math.max(36, Number(activeCarSpec.basePitchHz) || 60);
    const blipGainScale = Math.max(0.4, Math.min(1.5, Number(activeCarSpec.blipGain) || 1));

    if (mode === 'playing') {
      // Discrete upshift / downshift state machine.
      const canTriggerUpshift = now - lastShiftTriggerTime > 0.12;
      const canTriggerDownshift = now - lastDownshiftTime >= 0.2;
      const isGearUpshift = prevGear >= 1 && gearNum >= 1 && gearNum > prevGear;
      const isStateUpshift = shiftState === 'upshift' && lastShiftState !== 'upshift';
      const isGearDownshift = prevGear >= 1 && gearNum >= 1 && gearNum < prevGear;

      if ((isGearUpshift || isStateUpshift) && canTriggerUpshift) {
        upshiftCutRemaining = Math.max(0.05, (activeCarSpec.shiftTimeMs || 100) / 1000 * 0.78);
        downshiftEnvTime = -1;
        lastShiftTriggerTime = now;
        playExhaustPop(
          Math.min(0.95, (0.58 + load * 0.26) * blipGainScale),
          upshiftCutRemaining * 0.9,
          p.popMin,
          p.popMax,
          0.088
        );
      } else if (isGearDownshift && speedKmh > 18 && canTriggerDownshift) {
        // Fallback trigger if downshift was detected via gear edge rather than explicit event.
        upshiftCutRemaining = 0;
        lastDownshiftTime = now;
        downshiftEnvTime = downshiftEnvTime >= 0.025 ? 0.01 : 0;
        downshiftJumpScale = 1.0;
        fireDownshiftCrackles();
      }

      // Subtle off-throttle exhaust burble decrescendo when lifting at mid/high RPM
      // (lower RPM threshold on classic muscle V8 for chunky burble).
      const isMuscle = activeCarSpec.engineType === 'v8_muscle';
      const liftOff =
        downshiftEnvTime < 0 &&
        speedKmh > (isMuscle ? 18 : 30) &&
        lastThrottleLoad > 0.45 &&
        load < 0.22 &&
        clampedRpm > (isMuscle ? 0.32 : 0.48);
      if (liftOff && now - lastOverrunTime > 0.75) {
        lastOverrunTime = now;
        playExhaustPop(0.36 * blipGainScale, 0.045, p.popMin * 0.85, p.popMax * 0.82, 0.11);
        if (Math.random() < (activeCarSpec.crackleChance || 0.5)) {
          playExhaustPop(0.24 * blipGainScale, 0.145, p.popMin * 0.8, p.popMax * 0.76, 0.1);
        }
      }

      if (upshiftCutRemaining > 0) {
        upshiftCutRemaining = Math.max(0, upshiftCutRemaining - dt);
      }
      if (downshiftEnvTime >= 0) {
        downshiftEnvTime += dt;
        if (downshiftEnvTime >= 0.145) {
          downshiftEnvTime = -1;
        }
      }

      // Fast ~25 Hz rev-limiter flutter when kissing redline (rpm >= 0.96).
      let limiterGate = 1.0;
      let limiterPitch = 1.0;
      if (clampedRpm >= 0.96 || shiftState === 'limiter') {
        const chatter = Math.sin(now * 25 * Math.PI * 2);
        limiterGate = chatter > 0.15 ? 0.42 : 1.0;
        limiterPitch = 1.0 + chatter * 0.016;
      }

      const inUpshiftCut = upshiftCutRemaining > 0;

      // Crisp ~140 ms per-car downshift rev-match throttle blip envelope:
      //   0 -> 24 ms:   Sharp snap up
      //   24 -> 58 ms:  Peak crest
      //   58 -> 145 ms: Smooth engine-brake decay
      let blipEnv = 0;
      if (downshiftEnvTime >= 0) {
        if (downshiftEnvTime < 0.024) {
          const u = downshiftEnvTime / 0.024;
          const inv = 1 - u;
          blipEnv = 1 - inv * inv * inv;
        } else if (downshiftEnvTime < 0.058) {
          blipEnv = 1.0 - ((downshiftEnvTime - 0.024) / 0.034) * 0.08;
        } else {
          const d = Math.min(1, (downshiftEnvTime - 0.058) / 0.087);
          const e0 = Math.exp(-3.6);
          blipEnv = 0.92 * Math.max(0, (Math.exp(-3.6 * d) - e0) / (1 - e0));
        }
      }
      const scaledBlip = blipEnv * blipGainScale * downshiftJumpScale;

      const effectiveRpm = Math.min(1.04, clampedRpm + scaledBlip * 0.16);
      const shiftGate = inUpshiftCut ? 0.18 : 1.0 + scaledBlip * 0.24;
      const shiftPitchMult = inUpshiftCut ? 0.8 : 1.0;
      const pitchTau = inUpshiftCut
        ? 0.012
        : downshiftEnvTime >= 0 && downshiftEnvTime < 0.058
          ? 0.012
          : downshiftEnvTime >= 0.058
            ? 0.032
            : 0.03;

      // Organic slow LFO micro-detune drift (±8-18c), cylinder-bank asymmetry,
      // and pronounced muscle-car idle cam lope / burble on low RPM.
      lfoPhaseA += dt * (0.85 + effectiveRpm * 1.25) * Math.PI * 2;
      lfoPhaseB += dt * (1.35 + effectiveRpm * 1.85) * Math.PI * 2;
      const bankA = Math.sin(lfoPhaseA);
      const bankB = Math.sin(lfoPhaseB + 1.1);
      const bankAsym = 1 + Math.sin(lfoPhaseA * 1.7) * 0.045;
      const lopePresence = p.lopeAmt > 0 ? Math.max(0, 1 - effectiveRpm * 2.1) : 0;
      const lopeHz = p.lopeHz || 5.6;
      const lopeWave =
        lopePresence > 0
          ? Math.sin(now * lopeHz * Math.PI * 2) * 0.56 +
            Math.sin(now * lopeHz * 2.0 * Math.PI * 2 + 0.7) * 0.44
          : 0;
      const lopeGate = 1 + lopeWave * p.lopeAmt * lopePresence;
      const lopePitch = 1 + lopeWave * p.lopeAmt * lopePresence * 0.1;

      // 4-harmonic core: 0.5x foundation + 1x fundamental + 1.5x fifth + 2x octave (zero 3x buzz).
      const fundFreq = Math.max(36, (baseHz + effectiveRpm * p.pitchSpan) * shiftPitchMult * limiterPitch * lopePitch);
      safeTarget(subOsc.frequency, fundFreq * p.subRatio, now, pitchTau, 18, 420, baseHz * p.subRatio);
      safeTarget(sawOsc.frequency, fundFreq, now, pitchTau, 36, 460, baseHz);
      safeTarget(midOsc.frequency, fundFreq * p.midRatio, now, pitchTau, 54, 700, baseHz * p.midRatio);
      safeTarget(harmOsc.frequency, fundFreq * p.harmRatio, now, pitchTau, 72, 920, baseHz * p.harmRatio);

      safeTarget(subOsc.detune, -6 + bankA * 9, now, 0.05, -30, 30, -6);
      safeTarget(sawOsc.detune, bankB * 8, now, 0.05, -30, 30, 0);
      safeTarget(midOsc.detune, -4 + (bankB - bankA) * 6, now, 0.05, -30, 30, -4);
      safeTarget(harmOsc.detune, 7 + (bankA - bankB) * 7, now, 0.05, -30, 30, 7);

      // Per-car harmonic mix with clean ceiling so laptop speakers stay crisp.
      const effectiveLoad = Math.max(load, Math.min(1, scaledBlip * 0.78));
      safeTarget(subGain.gain, (p.subLevel * (0.86 + effectiveLoad * 0.22 + effectiveRpm * 0.08)) * bankAsym, now, 0.04, 0, 0.78, p.subLevel);
      safeTarget(sawGain.gain, (p.sawLevel * (0.8 + effectiveLoad * 0.26 + effectiveRpm * 0.14)) * (2 - bankAsym), now, 0.04, 0, 0.5, p.sawLevel);
      safeTarget(midGain.gain, p.midLevel * (0.58 + effectiveLoad * 0.34 + effectiveRpm * 0.32), now, 0.04, 0, 0.42, p.midLevel);
      safeTarget(harmGain.gain, p.harmLevel * (0.42 + effectiveLoad * 0.38 + effectiveRpm * 0.46), now, 0.04, 0, 0.38, p.harmLevel * 0.6);

      // Parallel dual-formant exhaust: smooth low-pass + sweeping resonant bandpass formant.
      const lpCutoff = (p.lpBase + effectiveRpm * p.lpRpm + effectiveLoad * p.lpLoad) * (inUpshiftCut ? 0.68 : 1.0) + scaledBlip * 520;
      safeTarget(engineFilter.frequency, lpCutoff, now, pitchTau + 0.008, 95, 4200, p.lpBase);
      const barkFreq =
        p.barkBase +
        (p.barkTop - p.barkBase) * Math.min(1, effectiveRpm * 0.84 + effectiveLoad * 0.16) +
        scaledBlip * 220;
      safeTarget(engineBarkFilter.frequency, barkFreq, now, pitchTau + 0.01, 320, 3200, p.barkBase);
      safeTarget(engineBarkGain.gain, p.barkGain * (0.52 + effectiveLoad * 0.45 + effectiveRpm * 0.32), now, 0.04, 0, 0.52, p.barkGain);

      const baseBus =
        (AUDIO_CONFIG.engineMinGain + 0.014 + effectiveRpm * 0.06 + effectiveLoad * 0.036) *
        shiftGate *
        limiterGate *
        lopeGate;
      safeTarget(engineBus.gain, baseBus, now, inUpshiftCut ? 0.008 : 0.032, 0, 0.58, 0);

      // Throttle- & boost-gated bandpass intake / turbo spool whistle.
      const intakeEnv = Math.max(effectiveLoad * effectiveLoad, Math.min(1, scaledBlip * 0.85));
      safeTarget(intakeFilter.frequency, p.intakeFreq + effectiveRpm * p.intakeSpan + scaledBlip * 280, now, 0.04, 900, 4800, p.intakeFreq);
      safeTarget(intakeGain.gain, intakeEnv * (0.018 + effectiveRpm * (p.intakeMax - 0.018) + scaledBlip * 0.03), now, 0.035, 0, p.intakeMax + 0.038, 0);

      // Separate road/wind rush tied to actual highway speed.
      safeTarget(windFilter.frequency, 195 + clampedSpd * 460, now, 0.1, 80, 2500, 210);
      safeTarget(
        windGain.gain,
        AUDIO_CONFIG.windMinGain +
          clampedSpd * (AUDIO_CONFIG.windMaxGain - AUDIO_CONFIG.windMinGain),
        now,
        0.1,
        0,
        0.3,
        0
      );

      if (scrubGain && scrubFilter) {
        if (handbrakeLocked && safeBrakeScrub > 0.02) {
          // Tire-scrub howl gated strictly by handbrakeLocked (never on ABS footbrake).
          safeTarget(scrubFilter.frequency, 740 + clampedSpd * 480, now, 0.06, 200, 3200, 880);
          safeTarget(scrubGain.gain, Math.min(1, safeBrakeScrub) * 0.11, now, 0.04, 0, 0.25, 0);
        } else if (absActive) {
          // Subtle faint ABS brake-pedal pulse (zero tire-lock howl).
          const pulse = 0.65 + 0.35 * Math.sin(now * 16 * Math.PI * 2);
          safeTarget(scrubFilter.frequency, 340 + clampedSpd * 180, now, 0.04, 150, 900, 360);
          safeTarget(scrubGain.gain, 0.022 * pulse * Math.min(1, clampedSpd * 2.2), now, 0.03, 0, 0.05, 0);
        } else {
          safeTarget(scrubGain.gain, 0, now, 0.04, 0, 0.25, 0);
        }
      }

      if (railGain && railFilter) {
        const railAmt = Number.isFinite(railScrape)
          ? Math.max(0, Math.min(1, railScrape))
          : 0;
        safeTarget(railFilter.frequency, 1650 + clampedSpd * 1150, now, 0.04, 400, 4500, 1650);
        safeTarget(railGain.gain, railAmt * 0.19, now, 0.03, 0, 0.3, 0);
      }

      prevGear = gearNum;
      lastShiftState = shiftState;
      lastThrottleLoad = load;
    } else if (mode === 'title') {
      // Advance garage drive-away peel-out (accelerating rev + Doppler drop + distance fade)
      // OR ignition flare envelope (crank -> ~2600 RPM flare -> idle settle).
      let driveAwayRpm = 0;
      let driveAwayFade = 1;
      let driveAwayDoppler = 1;
      if (driveAwayEnvTime >= 0) {
        driveAwayEnvTime += dt;
        const u = Math.min(1, driveAwayEnvTime / driveAwayDur);
        if (u >= 1) {
          driveAwayEnvTime = -1;
          driveAwayFade = 0.04;
        } else {
          // Strong acceleration rev climb through 0..0.62, then slight Doppler drop & fade.
          driveAwayRpm = u < 0.62 ? Math.pow(u / 0.62, 0.72) * 0.82 : 0.82 - (u - 0.62) * 0.45;
          driveAwayDoppler = u < 0.45 ? 1 : 1 - ((u - 0.45) / 0.55) * 0.2;
          driveAwayFade = u < 0.38 ? 1 + (u / 0.38) * 0.35 : 1.35 * Math.pow(1 - (u - 0.38) / 0.62, 1.55);
        }
      }

      let igFlare = 0;
      let igMutedCrank = 1;
      if (driveAwayEnvTime < 0 && ignitionEnvTime >= 0) {
        ignitionEnvTime += dt;
        const flareEnd = ignitionCrankDur + ignitionFlareDur;
        const settleEnd = flareEnd + 0.34;
        if (ignitionEnvTime < ignitionCrankDur) {
          igMutedCrank = 0.25;
        } else if (ignitionEnvTime < flareEnd) {
          const u = (ignitionEnvTime - ignitionCrankDur) / ignitionFlareDur;
          igFlare = u < 0.25 ? u / 0.25 : 1 - (u - 0.25) / 0.75 * 0.32;
        } else if (ignitionEnvTime < settleEnd) {
          const d = (ignitionEnvTime - flareEnd) / 0.34;
          igFlare = 0.68 * Math.exp(-3.4 * d);
        } else {
          ignitionEnvTime = -1;
        }
      }

      const lopeHz = p.lopeHz || 5.6;
      const idleLope =
        driveAwayEnvTime < 0 && p.lopeAmt > 0 && igFlare < 0.25
          ? 1 +
            (Math.sin(now * lopeHz * Math.PI * 2) * 0.56 +
              Math.sin(now * lopeHz * 2.0 * Math.PI * 2 + 0.7) * 0.44) *
              p.lopeAmt *
              (1 - igFlare * 2.5)
          : 1;
      const titleRpmBoost = Math.max(igFlare * 0.36, driveAwayRpm);
      const flareFreq = (baseHz + titleRpmBoost * p.pitchSpan) * driveAwayDoppler;
      safeTarget(subOsc.frequency, flareFreq * p.subRatio, now, 0.036, 18, 420, baseHz * p.subRatio);
      safeTarget(sawOsc.frequency, flareFreq * idleLope, now, 0.036, 36, 460, baseHz);
      safeTarget(midOsc.frequency, flareFreq * p.midRatio, now, 0.036, 54, 700, baseHz * p.midRatio);
      safeTarget(harmOsc.frequency, flareFreq * p.harmRatio, now, 0.036, 72, 920, baseHz * p.harmRatio);
      safeTarget(subGain.gain, p.subLevel * (0.9 + titleRpmBoost * 0.26), now, 0.05, 0, 0.78, 0.48);
      safeTarget(sawGain.gain, p.sawLevel * (0.72 + titleRpmBoost * 0.38), now, 0.05, 0, 0.5, 0.24);
      safeTarget(midGain.gain, p.midLevel * (0.5 + titleRpmBoost * 0.55), now, 0.05, 0, 0.42, 0.08);
      safeTarget(harmGain.gain, p.harmLevel * (0.34 + titleRpmBoost * 0.62), now, 0.05, 0, 0.38, 0.025);
      safeTarget(subOsc.detune, -6, now, 0.2, -30, 30, -6);
      safeTarget(sawOsc.detune, 0, now, 0.2, -30, 30, 0);
      safeTarget(midOsc.detune, -4, now, 0.2, -30, 30, -4);
      safeTarget(harmOsc.detune, 7, now, 0.2, -30, 30, 7);
      safeTarget(engineFilter.frequency, p.lpBase * 0.95 + titleRpmBoost * p.lpRpm * 0.92, now, 0.04, 95, 4200, p.lpBase);
      safeTarget(engineBarkFilter.frequency, p.barkBase + titleRpmBoost * (p.barkTop - p.barkBase) * 0.86, now, 0.04, 320, 3200, p.barkBase);
      safeTarget(engineBarkGain.gain, p.barkGain * (0.5 + titleRpmBoost * 0.52), now, 0.045, 0, 0.52, 0.11);
      const busLevel =
        driveAwayEnvTime >= 0
          ? (AUDIO_CONFIG.engineMinGain + 0.045 + driveAwayRpm * 0.08) * driveAwayFade
          : (AUDIO_CONFIG.engineIdleGain + 0.012 + igFlare * 0.085) * idleLope * igMutedCrank;
      safeTarget(engineBus.gain, busLevel, now, 0.036, 0, 0.58, 0);
      const intakeBoost = Math.max(igFlare * 0.45, driveAwayRpm * 0.95 * Math.min(1, driveAwayFade));
      safeTarget(intakeFilter.frequency, p.intakeFreq + titleRpmBoost * p.intakeSpan, now, 0.04, 900, 4800, p.intakeFreq);
      safeTarget(intakeGain.gain, intakeBoost * p.intakeMax, now, 0.04, 0, p.intakeMax + 0.038, 0);
      safeTarget(windFilter.frequency, 210, now, 0.2, 80, 2500, 210);
      safeTarget(windGain.gain, 0.014, now, 0.22, 0, 0.3, 0);
      safeTarget(scrubGain ? scrubGain.gain : null, 0, now, 0.06, 0, 0.25, 0);
      safeTarget(railGain ? railGain.gain : null, 0, now, 0.05, 0, 0.3, 0);
      prevGear = 0;
      upshiftCutRemaining = 0;
      downshiftEnvTime = -1;
      lastDownshiftTime = -1;
      lastShiftState = 'none';
      lastThrottleLoad = 0;
    } else if (mode === 'crashing') {
      // Faint wounded V8 idle/sputter through slow-mo rollout (no dead silence until Game Over settles).
      const sputter = 0.72 + 0.28 * Math.sin(now * 11 * Math.PI * 2) * Math.cos(now * 4.7 * Math.PI * 2);
      const woundFund = 44 + clampedSpd * 18 + sputter * 3.5;
      safeTarget(subOsc.frequency, woundFund * 0.5, now, 0.08, 22, 120, 26);
      safeTarget(sawOsc.frequency, woundFund, now, 0.08, 40, 200, 48);
      safeTarget(midOsc.frequency, woundFund * 1.5, now, 0.08, 60, 300, 72);
      safeTarget(harmOsc.frequency, woundFund * 2.0, now, 0.08, 80, 400, 96);
      safeTarget(subGain.gain, 0.42, now, 0.1, 0, 0.72, 0.42);
      safeTarget(sawGain.gain, 0.16, now, 0.1, 0, 0.42, 0.16);
      safeTarget(midGain.gain, 0.04, now, 0.1, 0, 0.42, 0.04);
      safeTarget(harmGain.gain, 0.015, now, 0.1, 0, 0.14, 0.015);
      safeTarget(engineFilter.frequency, 145 + clampedSpd * 120, now, 0.1, 80, 1200, 145);
      safeTarget(engineBarkGain.gain, 0.06, now, 0.1, 0, 0.42, 0.06);
      safeTarget(engineBus.gain, (0.02 + clampedSpd * 0.018) * sputter, now, 0.06, 0, 0.56, 0.02);
      safeTarget(intakeGain.gain, 0, now, 0.12, 0, 0.095, 0);
      safeTarget(windFilter.frequency, 180 + clampedSpd * 260, now, 0.12, 80, 2500, 180);
      safeTarget(windGain.gain, clampedSpd * 0.032, now, 0.12, 0, 0.3, 0);
      safeTarget(scrubGain ? scrubGain.gain : null, Math.min(0.08, clampedSpd * 0.12), now, 0.08, 0, 0.25, 0);
      const railAmt = Number.isFinite(railScrape) ? Math.max(0, Math.min(1, railScrape)) : 0;
      safeTarget(railFilter ? railFilter.frequency : null, 1450 + clampedSpd * 900, now, 0.05, 400, 4500, 1450);
      safeTarget(railGain ? railGain.gain : null, railAmt * 0.16, now, 0.04, 0, 0.3, 0);
      prevGear = 0;
      upshiftCutRemaining = 0;
      downshiftEnvTime = -1;
      lastDownshiftTime = -1;
      lastShiftState = 'none';
    } else {
      safeTarget(engineBus.gain, 0, now, 0.16, 0, 0.72, 0);
      safeTarget(intakeGain.gain, 0, now, 0.12, 0, 0.42, 0);
      safeTarget(windGain.gain, 0, now, 0.16, 0, 0.3, 0);
      safeTarget(scrubGain ? scrubGain.gain : null, 0, now, 0.08, 0, 0.25, 0);
      safeTarget(railGain ? railGain.gain : null, 0, now, 0.08, 0, 0.3, 0);
      prevGear = 0;
      upshiftCutRemaining = 0;
      downshiftEnvTime = -1;
      lastDownshiftTime = -1;
      lastShiftState = 'none';
    }
  }

  /**
   * Subtle, instantaneous wind whoosh for near-miss passes (~5ms attack, ~125ms total).
   */
  function playNearMiss(side = 0) {
    if (!initialized || !ctx || muted || ctx.state !== 'running' || !noiseBuffer) {
      return;
    }

    const now = Number.isFinite(ctx.currentTime) ? Math.max(0, ctx.currentTime) : 0;
    const outputNode =
      typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;

    if (outputNode) {
      const startPan = Math.max(-0.65, Math.min(0.65, side * 0.55));
      outputNode.pan.setValueAtTime(startPan, now);
      outputNode.pan.linearRampToValueAtTime(startPan * 0.25, now + 0.125);
      outputNode.connect(masterGain);
    }
    const dest = outputNode || masterGain;

    const src = ctx.createBufferSource();
    src.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.value = 0.95;
    filter.frequency.setValueAtTime(800, now);
    safeExpRamp(filter.frequency, 360, now + 0.125, 180, 1600);

    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    safeLinearRamp(gain.gain, 0.11, now + 0.005, 0.0001, 0.2, 0.08);
    safeExpRamp(gain.gain, 0.0001, now + 0.13, 0.0001, 0.2);

    src.connect(filter);
    filter.connect(gain);
    gain.connect(dest);
    src.start(now, Math.random() * 0.9, 0.145);
  }

  /**
   * Layered collision foley:
   * - Sub punch (115 Hz -> 34 Hz, ~0.24s)
   * - Dual body crunch noise bursts (~650 Hz crumple + ~2.3 kHz metallic rasp)
   * - Decaying rail/skid scrape tail (0.6-1.2s scaled by intensity)
   * - Extra ~60 ms heavy-target transient for buses/trucks/tankers
   * - Ducks V8 engine gain quickly (~0.16x) rather than cutting to dead silence.
   */
  function playCollision(intensity = 0.65, isHeavyTarget = false) {
    if (!initialized || !ctx || muted || ctx.state !== 'running' || !noiseBuffer) {
      return;
    }

    const now = Number.isFinite(ctx.currentTime) ? Math.max(0, ctx.currentTime) : 0;
    const inten = Number.isFinite(intensity)
      ? Math.max(0.15, Math.min(1.0, intensity))
      : 0.65;
    const heavy = Boolean(isHeavyTarget);

    // Quick duck during hit-stop (leaves ~0.16x wounded rumble alive instead of dead silence).
    if (engineBus) {
      engineBus.gain.cancelScheduledValues(now);
      safeTarget(engineBus.gain, 0.022 + inten * 0.012, now, 0.025, 0.012, 0.22, 0.025);
    }
    if (intakeGain) {
      intakeGain.gain.cancelScheduledValues(now);
      safeTarget(intakeGain.gain, 0, now, 0.03, 0, 0.095, 0);
    }

    // Layered procedural Web Audio collision foley (zero external fetches / zero 404s).

    // 1. Sub punch (115 Hz -> 34 Hz, ~0.24s) for chest weight.
    const subPunch = ctx.createOscillator();
    subPunch.type = 'sine';
    subPunch.frequency.setValueAtTime(115, now);
    safeExpRamp(subPunch.frequency, 34, now + 0.24, 24, 200);

    const subShaper = ctx.createWaveShaper();
    subShaper.curve = softClipCurve;

    const subPunchGain = ctx.createGain();
    subPunchGain.gain.setValueAtTime(0.0001, now);
    safeLinearRamp(subPunchGain.gain, Math.min(0.86, (heavy ? 0.82 : 0.64) * (0.45 + inten * 0.55)), now + 0.008, 0.0001, 0.9, 0.5);
    safeExpRamp(subPunchGain.gain, 0.0001, now + 0.28, 0.0001, 0.9);

    subPunch.connect(subShaper);
    subShaper.connect(subPunchGain);
    subPunchGain.connect(masterGain);
    subPunch.start(now);
    subPunch.stop(now + 0.3);

    // 2a. Body crunch noise burst #1 (~650 Hz bandpass crumple).
    const crumple = ctx.createBufferSource();
    crumple.buffer = noiseBuffer;

    const crumpleFilter = ctx.createBiquadFilter();
    crumpleFilter.type = 'bandpass';
    crumpleFilter.Q.value = 0.85;
    crumpleFilter.frequency.setValueAtTime(650, now);
    safeExpRamp(crumpleFilter.frequency, 190, now + 0.28, 90, 1800);

    const crumpleGain = ctx.createGain();
    crumpleGain.gain.setValueAtTime(0.0001, now);
    safeLinearRamp(crumpleGain.gain, Math.min(0.58, 0.42 * (0.38 + inten * 0.62)), now + 0.007, 0.0001, 0.65, 0.3);
    safeExpRamp(crumpleGain.gain, 0.0001, now + 0.32, 0.0001, 0.65);

    crumple.connect(crumpleFilter);
    crumpleFilter.connect(crumpleGain);
    crumpleGain.connect(masterGain);
    crumple.start(now, Math.random() * 0.5, 0.34);

    // 2b. Body crunch noise burst #2 (~2.3 kHz bandpass metallic rasp).
    const rasp = ctx.createBufferSource();
    rasp.buffer = noiseBuffer;

    const raspFilter = ctx.createBiquadFilter();
    raspFilter.type = 'bandpass';
    raspFilter.Q.value = 1.6;
    raspFilter.frequency.setValueAtTime(2300, now);
    safeExpRamp(raspFilter.frequency, 720, now + 0.22, 220, 4000);

    const raspGain = ctx.createGain();
    raspGain.gain.setValueAtTime(0.0001, now);
    safeLinearRamp(raspGain.gain, Math.min(0.32, 0.22 * (0.35 + inten * 0.65)), now + 0.005, 0.0001, 0.38, 0.16);
    safeExpRamp(raspGain.gain, 0.0001, now + 0.24, 0.0001, 0.38);

    rasp.connect(raspFilter);
    raspFilter.connect(raspGain);
    raspGain.connect(masterGain);
    rasp.start(now, Math.random() * 0.8, 0.26);

    // 3. Heavy-target ~60 ms higher-gain slam transient (bus / box truck / tanker).
    if (heavy) {
      const heavySlam = ctx.createOscillator();
      heavySlam.type = 'triangle';
      heavySlam.frequency.setValueAtTime(180, now);
      safeExpRamp(heavySlam.frequency, 58, now + 0.06, 30, 320);

      const heavyGain = ctx.createGain();
      heavyGain.gain.setValueAtTime(0.0001, now);
      safeLinearRamp(heavyGain.gain, 0.56, now + 0.004, 0.0001, 0.65, 0.45);
      safeExpRamp(heavyGain.gain, 0.0001, now + 0.072, 0.0001, 0.65);

      heavySlam.connect(heavyGain);
      heavyGain.connect(masterGain);
      heavySlam.start(now);
      heavySlam.stop(now + 0.08);
    }

    // 4. Decaying rail/skid scrape tail (0.6-1.2s scaled by intensity).
    const tailDur = 0.6 + inten * 0.6;
    const scrapeTail = ctx.createBufferSource();
    scrapeTail.buffer = noiseBuffer;

    const tailFilter = ctx.createBiquadFilter();
    tailFilter.type = 'bandpass';
    tailFilter.Q.value = 1.25;
    tailFilter.frequency.setValueAtTime(980 + inten * 420, now + 0.04);
    safeExpRamp(tailFilter.frequency, 320, now + tailDur, 140, 2200);

    const tailGain = ctx.createGain();
    tailGain.gain.setValueAtTime(0.0001, now + 0.03);
    safeLinearRamp(tailGain.gain, Math.min(0.24, 0.16 * (0.4 + inten * 0.6)), now + 0.09, 0.0001, 0.3, 0.12);
    safeExpRamp(tailGain.gain, 0.0001, now + tailDur, 0.0001, 0.3);

    scrapeTail.connect(tailFilter);
    tailFilter.connect(tailGain);
    tailGain.connect(masterGain);
    scrapeTail.start(now + 0.03, Math.random() * 0.6, tailDur + 0.04);
  }

  function playCrash(impactSpeed = 24) {
    const safeSpd = Number.isFinite(impactSpeed) ? impactSpeed : 24;
    playCollision(Math.max(0.15, Math.min(1.0, safeSpd / 50)), false);
  }

  function dispose() {
    disposed = true;
    const stoppable = [subOsc, sawOsc, midOsc, harmOsc, intakeSource, windSource, scrubSource, railSource];
    for (let i = 0; i < stoppable.length; i++) {
      const node = stoppable[i];
      if (!node) continue;
      try {
        node.stop();
      } catch {
        // Ignore already-stopped nodes.
      }
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
    }
    const disconnectable = [
      subGain, sawGain, midGain, harmGain, engineDrive, engineShaper, engineBodyEQ, engineFilter,
      engineBarkFilter, engineBarkGain, engineMix, engineBus,
      intakeFilter, intakeGain, windFilter, windGain,
      scrubFilter, scrubGain, railFilter, railGain, masterGain,
    ];
    for (let i = 0; i < disconnectable.length; i++) {
      const node = disconnectable[i];
      if (!node) continue;
      try {
        node.disconnect();
      } catch {
        // Ignore disconnect errors during teardown.
      }
    }
    subOsc = sawOsc = midOsc = harmOsc = null;
    subGain = sawGain = midGain = harmGain = null;
    engineDrive = engineShaper = engineBodyEQ = engineFilter = engineBarkFilter = engineBarkGain = engineMix = engineBus = null;
    intakeSource = intakeFilter = intakeGain = null;
    windSource = windFilter = windGain = null;
    scrubSource = scrubFilter = scrubGain = null;
    railSource = railFilter = railGain = null;
    masterGain = null;
    noiseBuffer = null;
    softClipCurve = null;
    prevGear = 0;
    upshiftCutRemaining = 0;
    downshiftEnvTime = -1;
    lastDownshiftTime = -1;
    if (ctx) {
      ctx.close().catch(() => {});
      ctx = null;
    }
    initialized = false;
  }

  return {
    supported,
    unlock,
    setMuted,
    setMasterVolume,
    setCarSpec,
    triggerDownshift,
    triggerIgnition,
    triggerDriveAway,
    getMasterVolume: () => masterVolume,
    toggleMute,
    isMuted: () => muted,
    update,
    playNearMiss,
    playCollision,
    playCrash,
    dispose,
  };
}
