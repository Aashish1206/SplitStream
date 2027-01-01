import * as THREE from 'three';
import { BIOME_CONFIG, ENVIRONMENT_CONFIG } from './config.js';

function smoothstep(edge0, edge1, x) {
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

/**
 * Shortest modular interpolation between two cycle phases in [0, 1).
 */
function lerpPhase(a, b, t) {
  let diff = b - a;
  if (diff > 0.5) diff -= 1;
  if (diff < -0.5) diff += 1;
  return (((a + diff * t) % 1) + 1) % 1;
}

/**
 * Single source of truth for the calm, unhurried 4-stage corridor sequence:
 *   urban -> outskirts -> transition -> desert -> transition -> outskirts
 */
export function zoneForCorridorPos(corridorPos, corridorLength) {
  const safeLen = corridorLength > 0 ? corridorLength : 3600;
  const wrapped = ((corridorPos % safeLen) + safeLen) % safeLen;
  const frac = wrapped / safeLen;
  if (frac < 0.28) return 'urban';
  if (frac < 0.42) return 'outskirts';
  if (frac < 0.54) return 'transition';
  if (frac < 0.78) return 'desert';
  if (frac < 0.89) return 'transition';
  return 'outskirts';
}

/**
 * Manages Day -> Dusk -> Night lighting, City <-> Desert atmospheric blending,
 * and pooled highway lane-edge reflector studs extending well behind the camera.
 * Procedural cityscape/desert scenery handles all roadside geometry (zero external GLB 404s).
 * Zero per-frame allocations inside update().
 */
export function createEnvironmentController(initialMode = 'auto', initialScene = null) {
  const {
    dayCycleSeconds,
    initialTimeOfDay,
    biomeSpanMeters,
    fixedPhase,
    modes,
  } = ENVIRONMENT_CONFIG;

  const {
    citySegmentLength,
    desertSegmentLength,
    transitionLength,
  } = BIOME_CONFIG;

  const fullCycle = biomeSpanMeters * 2;
  const propCycleLen = citySegmentLength + transitionLength + desertSegmentLength + transitionLength;

  let mode = modes.includes(initialMode) ? initialMode : 'auto';
  let phase = mode === 'auto' ? initialTimeOfDay : fixedPhase[mode];
  let biomeDistance = 0;
  let propDistance = 0;

  // Atmospheric keyframes (readable daylight, cinematic dusk, midnight slate-blue night).
  const daySkyTop = new THREE.Color(0x5682b6);
  const duskSkyTop = new THREE.Color(0x162440);
  const nightSkyTop = new THREE.Color(0x0c1528);

  const daySkyHorizon = new THREE.Color(0xa6bdd6);
  const duskSkyHorizon = new THREE.Color(0x222738);
  const nightSkyHorizon = new THREE.Color(0x161f33);

  const daySkyHorizonDesert = new THREE.Color(0xd2bfa4);
  const duskSkyHorizonDesert = new THREE.Color(0x2e2629);
  const nightSkyHorizonDesert = new THREE.Color(0x191e2c);

  // Dark dusk/slate-charcoal fog colors so distant silhouettes melt without a chalky gray wall.
  const dayFogCity = new THREE.Color(0x9cb0c4);
  const duskFogCity = new THREE.Color(0x1b2130);
  const nightFogCity = new THREE.Color(0x111724);

  const dayFogDesert = new THREE.Color(0xc2ae94);
  const duskFogDesert = new THREE.Color(0x262127);
  const nightFogDesert = new THREE.Color(0x141822);

  const daySunGlow = new THREE.Color(0xfff1d6);
  const duskSunGlow = new THREE.Color(0xff9f68);
  const nightSunGlow = new THREE.Color(0x6c8cc2);

  const dayKey = new THREE.Color(0xfff6e5);
  const duskKey = new THREE.Color(0xffbe88);
  const nightKey = new THREE.Color(0xd2e2fa);

  const dayHemiSky = new THREE.Color(0xcde0f5);
  const duskHemiSky = new THREE.Color(0x98a4cc);
  const nightHemiSky = new THREE.Color(0x88a4d0);

  const dayHemiGround = new THREE.Color(0x52524c);
  const duskHemiGround = new THREE.Color(0x2c2930);
  const nightHemiGround = new THREE.Color(0x1d2638);

  const dayRim = new THREE.Color(0x8fa8c8);
  const duskRim = new THREE.Color(0x9888a6);
  const nightRim = new THREE.Color(0x84a4d4);

  const cityVergeColor = new THREE.Color(0x131926);
  const desertVergeColor = new THREE.Color(0x2a2326);
  const cityVergeDay = new THREE.Color(0x3d4450);
  const desertVergeDay = new THREE.Color(0xb69c7f);

  const tmpDayFog = new THREE.Color();
  const tmpDuskFog = new THREE.Color();
  const tmpNightFog = new THREE.Color();
  const tmpDayHori = new THREE.Color();
  const tmpDuskHori = new THREE.Color();
  const tmpNightHori = new THREE.Color();
  const tmpVergeDay = new THREE.Color();
  const tmpVergeNight = new THREE.Color();

  // --- Lane-Edge Reflector Stud ("Cat's Eye") InstancedMesh Pool (1 draw call) ---
  // Spans z = +276m behind camera to -288m ahead so looking backward shows full studs.
  const STUD_LANES_X = [-5.4, -1.8, 1.8, 5.4];
  const STUD_ROWS = 48;
  const STUD_SPACING = 12;
  const STUD_START_Z = 276;
  const STUD_COUNT = STUD_LANES_X.length * STUD_ROWS;
  const studGeo = new THREE.BoxGeometry(0.11, 0.032, 0.14);
  const studMat = new THREE.MeshBasicMaterial({
    color: 0xdce8ff,
    transparent: true,
    opacity: 0.55,
    fog: true,
  });
  let sceneRef = initialScene;
  let studMesh = null;
  let studOffsetZ = 0;
  const studDummy = new THREE.Object3D();

  function ensureStudMesh(sceneTarget) {
    if (studMesh || !sceneTarget) return;
    studMesh = new THREE.InstancedMesh(studGeo, studMat, STUD_COUNT);
    studMesh.frustumCulled = false;
    studMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    sceneTarget.add(studMesh);
    updateStuds(0);
  }

  function updateStuds(dz) {
    if (!studMesh) return;
    studOffsetZ = (studOffsetZ + dz) % STUD_SPACING;
    let idx = 0;
    for (let r = 0; r < STUD_ROWS; r++) {
      const z = STUD_START_Z - r * STUD_SPACING + studOffsetZ;
      for (let c = 0; c < STUD_LANES_X.length; c++) {
        studDummy.position.set(STUD_LANES_X[c], 0.016, z);
        studDummy.rotation.set(0, 0, 0);
        studDummy.scale.set(1, 1, 1);
        studDummy.updateMatrix();
        studMesh.setMatrixAt(idx++, studDummy.matrix);
      }
    }
    studMesh.instanceMatrix.needsUpdate = true;
    studMat.opacity = Math.min(0.88, 0.18 + state.darkness * 0.56);
  }

  // Single reused state object exposed to road, cityscape, scene, and player.
  const state = {
    mode,
    phase,
    biomeBlend: 0, // 0 = City, 1 = Desert
    transitionBlend: 0, // 0 = City pure, 0..1 = Transition, 1 = Desert pure
    corridorPos: 0,
    corridorLength: fullCycle,
    zone: 'urban',
    sunElevation: 0.2,
    sunGlowStrength: 0.4,
    darkness: 0.72,
    lampStrength: 0.85,
    windowStrength: 0.8,
    hemiIntensity: 1.0,
    keyIntensity: 1.1,
    rimIntensity: 0.6,
    fogDensityScale: 1.0,
    skyTop: new THREE.Color(),
    skyHorizon: new THREE.Color(),
    fogColor: new THREE.Color(),
    sunGlowColor: new THREE.Color(),
    keyColor: new THREE.Color(),
    hemiSkyColor: new THREE.Color(),
    hemiGroundColor: new THREE.Color(),
    rimColor: new THREE.Color(),
    vergeColor: new THREE.Color(),
  };

  function recomputeState() {
    const sunSin = -Math.cos(phase * Math.PI * 2);
    const wDay = smoothstep(-0.08, 0.45, sunSin);
    const wNight = smoothstep(0.1, -0.45, sunSin);
    const wDusk = Math.max(0, 1 - wDay - wNight);
    const wSum = Math.max(wDay + wDusk + wNight, 0.0001);
    const nd = wDay / wSum;
    const ns = wDusk / wSum;
    const nn = wNight / wSum;

    const b = state.biomeBlend;

    tmpDayFog.copy(dayFogCity).lerp(dayFogDesert, b);
    tmpDuskFog.copy(duskFogCity).lerp(duskFogDesert, b);
    tmpNightFog.copy(nightFogCity).lerp(nightFogDesert, b);

    tmpDayHori.copy(daySkyHorizon).lerp(daySkyHorizonDesert, b);
    tmpDuskHori.copy(duskSkyHorizon).lerp(duskSkyHorizonDesert, b);
    tmpNightHori.copy(nightSkyHorizon).lerp(nightSkyHorizonDesert, b);

    state.skyTop.setRGB(
      daySkyTop.r * nd + duskSkyTop.r * ns + nightSkyTop.r * nn,
      daySkyTop.g * nd + duskSkyTop.g * ns + nightSkyTop.g * nn,
      daySkyTop.b * nd + duskSkyTop.b * ns + nightSkyTop.b * nn
    );
    state.skyHorizon.setRGB(
      tmpDayHori.r * nd + tmpDuskHori.r * ns + tmpNightHori.r * nn,
      tmpDayHori.g * nd + tmpDuskHori.g * ns + tmpNightHori.g * nn,
      tmpDayHori.b * nd + tmpDuskHori.b * ns + tmpNightHori.b * nn
    );
    state.fogColor.setRGB(
      tmpDayFog.r * nd + tmpDuskFog.r * ns + tmpNightFog.r * nn,
      tmpDayFog.g * nd + tmpDuskFog.g * ns + tmpNightFog.g * nn,
      tmpDayFog.b * nd + tmpDuskFog.b * ns + tmpNightFog.b * nn
    );
    // Keep mid-horizon softly tethered to exact fog color so distant silhouettes melt cleanly.
    state.skyHorizon.lerp(state.fogColor, 0.35);
    state.sunGlowColor.setRGB(
      daySunGlow.r * nd + duskSunGlow.r * ns + nightSunGlow.r * nn,
      daySunGlow.g * nd + duskSunGlow.g * ns + nightSunGlow.g * nn,
      daySunGlow.b * nd + duskSunGlow.b * ns + nightSunGlow.b * nn
    );
    state.keyColor.setRGB(
      dayKey.r * nd + duskKey.r * ns + nightKey.r * nn,
      dayKey.g * nd + duskKey.g * ns + nightKey.g * nn,
      dayKey.b * nd + duskKey.b * ns + nightKey.b * nn
    );
    state.hemiSkyColor.setRGB(
      dayHemiSky.r * nd + duskHemiSky.r * ns + nightHemiSky.r * nn,
      dayHemiSky.g * nd + duskHemiSky.g * ns + nightHemiSky.g * nn,
      dayHemiSky.b * nd + duskHemiSky.b * ns + nightHemiSky.b * nn
    );
    state.hemiGroundColor.setRGB(
      dayHemiGround.r * nd + duskHemiGround.r * ns + nightHemiGround.r * nn,
      dayHemiGround.g * nd + duskHemiGround.g * ns + nightHemiGround.g * nn,
      dayHemiGround.b * nd + duskHemiGround.b * ns + nightHemiGround.b * nn
    );
    state.rimColor.setRGB(
      dayRim.r * nd + duskRim.r * ns + nightRim.r * nn,
      dayRim.g * nd + duskRim.g * ns + nightRim.g * nn,
      dayRim.b * nd + duskRim.b * ns + nightRim.b * nn
    );

    const darkness = smoothstep(0.28, -0.35, sunSin);
    state.darkness = darkness;
    state.sunElevation = sunSin;
    state.sunGlowStrength = 0.25 + ns * 0.72 + nd * 0.35;
    state.lampStrength = smoothstep(0.22, -0.18, sunSin);
    state.windowStrength = smoothstep(0.18, -0.25, sunSin);
    state.hemiIntensity = 1.56 * nd + 1.38 * ns + 1.28 * nn;
    state.keyIntensity = 1.85 * nd + 1.58 * ns + 1.42 * nn;
    state.rimIntensity = 0.72 * nd + 0.92 * ns + 1.05 * nn;
    state.fogDensityScale = (0.96 * nd + 1.0 * ns + 1.06 * nn) * (1 - b * 0.03);

    tmpVergeDay.copy(cityVergeDay).lerp(desertVergeDay, b);
    tmpVergeNight.copy(cityVergeColor).lerp(desertVergeColor, b);
    state.vergeColor.copy(tmpVergeDay).lerp(tmpVergeNight, darkness);

    state.mode = mode;
    state.phase = phase;
  }

  function update(dt, distanceDelta = 0, roadSpeed = null) {
    const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0;
    const safeDistDelta = Number.isFinite(distanceDelta) ? Math.max(0, distanceDelta) : 0;

    if (mode === 'auto') {
      phase = (phase + safeDt / dayCycleSeconds) % 1;
    } else {
      const target = fixedPhase[mode];
      phase = lerpPhase(phase, target, 1 - Math.exp(-2.8 * safeDt));
    }

    biomeDistance += safeDistDelta;
    propDistance = (propDistance + safeDistDelta) % propCycleLen;

    const posInCycle = biomeDistance % fullCycle;
    state.corridorPos = posInCycle;
    state.corridorLength = fullCycle;
    state.zone = zoneForCorridorPos(posInCycle, fullCycle);

    const frac = posInCycle / fullCycle;
    // Track actual approaching corridor so desert fog & verge arrive together with dunes
    // (never tan desert shoulders sitting in front of dark city fog).
    let blend = 0;
    if (frac < 0.31) {
      blend = 0;
    } else if (frac < 0.48) {
      blend = smoothstep(0.31, 0.48, frac);
    } else if (frac < 0.78) {
      blend = 1;
    } else if (frac < 0.92) {
      blend = 1 - smoothstep(0.78, 0.92, frac);
    } else {
      blend = 0;
    }
    state.biomeBlend = blend;

    const t1End = citySegmentLength;
    const t2End = t1End + transitionLength;
    const t3End = t2End + desertSegmentLength;
    let tBlend = 0;
    if (propDistance < t1End) {
      tBlend = 0;
    } else if (propDistance < t2End) {
      tBlend = smoothstep(t1End, t2End, propDistance);
    } else if (propDistance < t3End) {
      tBlend = 1;
    } else {
      tBlend = 1 - smoothstep(t3End, propCycleLen, propDistance);
    }
    state.transitionBlend = tBlend;

    const dz = Number.isFinite(roadSpeed) ? roadSpeed * safeDt : safeDistDelta;
    ensureStudMesh(sceneRef);
    updateStuds(dz);

    recomputeState();
    return state;
  }

  function attachScene(nextScene) {
    sceneRef = nextScene;
    ensureStudMesh(sceneRef);
  }

  function setMode(nextMode) {
    if (!modes.includes(nextMode)) return mode;
    mode = nextMode;
    state.mode = mode;
    return mode;
  }

  function cycleMode() {
    const idx = modes.indexOf(mode);
    const next = modes[(idx + 1) % modes.length];
    return setMode(next);
  }

  function reset(keepMode = true) {
    biomeDistance = 0;
    propDistance = 0;
    studOffsetZ = 0;
    state.biomeBlend = 0;
    state.transitionBlend = 0;
    state.corridorPos = 0;
    state.zone = 'urban';
    if (!keepMode) {
      mode = 'auto';
    }
    phase = mode === 'auto' ? initialTimeOfDay : fixedPhase[mode];
    recomputeState();
  }

  function dispose() {
    if (studMesh && sceneRef) {
      sceneRef.remove(studMesh);
      studMesh = null;
    }
    studGeo.dispose();
    studMat.dispose();
  }

  if (sceneRef) ensureStudMesh(sceneRef);
  recomputeState();

  return {
    state,
    attachScene,
    update,
    setMode,
    cycleMode,
    getMode: () => mode,
    reset,
    dispose,
  };
}
