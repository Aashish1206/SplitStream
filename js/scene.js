import * as THREE from 'three';
import { CAMERA_CONFIG, COLORS, EFFECTS_CONFIG } from './config.js';

function getCappedPixelRatio(preset) {
  const deviceRatio = window.devicePixelRatio || 1;
  return Math.min(deviceRatio, preset.maxPixelRatio, 2);
}

/**
 * Procedural 360° GLSL Sky Dome on SphereGeometry(500, 32, 24):
 * - Smooth multi-stop vertical gradient (zenith -> muted mid-sky -> horizon = FogExp2 color)
 * - Subtle atmospheric dusk/day sun glow above the horizon
 * - Per-pixel hash noise dithering (±1.0 / 255.0) to eliminate 8-bit banding
 * - Moves with camera.position every frame for complete 360° viewing (including rear/crash cam)
 */
function createSkyDome() {
  const geometry = new THREE.SphereGeometry(395, 32, 24); // strictly inside camera.far (420)
  const material = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {
      uZenithColor: { value: new THREE.Color(COLORS.sky) },
      uMidColor: { value: new THREE.Color(COLORS.skyHorizon) },
      uHorizonColor: { value: new THREE.Color(COLORS.fog) },
      uSunGlowColor: { value: new THREE.Color(0xffb478) },
      uSunGlowStrength: { value: 0.25 },
      uSunDir: { value: new THREE.Vector3(0, 0.14, -0.99).normalize() },
    },
    vertexShader: /* glsl */ `
      varying vec3 vWorldDir;
      void main() {
        vWorldDir = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform vec3 uZenithColor;
      uniform vec3 uMidColor;
      uniform vec3 uHorizonColor;
      uniform vec3 uSunGlowColor;
      uniform float uSunGlowStrength;
      uniform vec3 uSunDir;
      varying vec3 vWorldDir;

      // Fast stateless hash for subtle ±1/255 dithering (eliminates gradient banding).
      float hash21(vec2 p) {
        p = fract(p * vec2(123.34, 456.21));
        p += dot(p, p + 45.32);
        return fract(p.x * p.y);
      }

      void main() {
        vec3 dir = normalize(vWorldDir);
        float h = clamp(dir.y, -1.0, 1.0);

        // Smooth multi-stop gradient: strictly pure uHorizonColor at/below horizon
        // so FogExp2 road, buildings, and streetlights fade seamlessly in all 360°.
        float tMid = smoothstep(-0.01, 0.30, h);
        float tZenith = smoothstep(0.18, 0.78, h);

        vec3 sky = mix(uHorizonColor, uMidColor, tMid);
        sky = mix(sky, uZenithColor, tZenith);

        // Subtle warm dusk/day horizon glow kept above the horizon line.
        float sunAmt = max(0.0, dot(dir, uSunDir));
        float glowMask = smoothstep(-0.02, 0.16, h) * (1.0 - smoothstep(0.28, 0.72, h));
        float glow = (pow(sunAmt, 10.0) * 0.5 + pow(sunAmt, 3.0) * 0.16) * glowMask * uSunGlowStrength;
        sky += uSunGlowColor * glow;

        // Per-pixel ±1.0 / 255.0 dither to remove 8-bit sky banding.
        float dither = (hash21(gl_FragCoord.xy) - 0.5) * (2.0 / 255.0);
        sky = max(vec3(0.0), sky + dither);

        gl_FragColor = vec4(sky, 1.0);
      }
    `,
  });

  const mesh = new THREE.Mesh(geometry, material);
  mesh.frustumCulled = false; // always centered on camera in all 360°
  mesh.renderOrder = -20;

  function updateFromEnv(envState) {
    material.uniforms.uZenithColor.value.copy(envState.skyTop);
    material.uniforms.uMidColor.value.copy(envState.skyHorizon);
    material.uniforms.uHorizonColor.value.copy(envState.fogColor);
    material.uniforms.uSunGlowColor.value.copy(envState.sunGlowColor);
    material.uniforms.uSunGlowStrength.value = Math.min(0.45, envState.sunGlowStrength * 0.42);
    const elev = Math.max(0.02, Math.min(0.65, 0.08 + envState.sunElevation * 0.36));
    material.uniforms.uSunDir.value.set(0, elev, -1).normalize();
  }

  return { mesh, geometry, material, updateFromEnv };
}

/**
 * Creates the Three.js renderer, scene, fog, dynamic lights, and fluid orbit camera.
 */
export function createSceneContext(container, preset) {
  const width = container.clientWidth || window.innerWidth;
  const height = container.clientHeight || window.innerHeight;

  const renderer = new THREE.WebGLRenderer({
    antialias: preset.antialias,
    powerPreference: 'high-performance',
    alpha: false,
    stencil: false,
  });

  renderer.setPixelRatio(getCappedPixelRatio(preset));
  renderer.setSize(width, height);
  renderer.setClearColor(COLORS.sky, 1);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.24;
  renderer.shadowMap.enabled = false;

  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(COLORS.fog);
  scene.fog = new THREE.FogExp2(COLORS.fog, preset.fogDensity);

  const skyDome = createSkyDome();
  scene.add(skyDome.mesh);

  const hemiLight = new THREE.HemisphereLight(
    COLORS.ambientSky,
    COLORS.ambientGround,
    1.05
  );
  scene.add(hemiLight);

  const keyLight = new THREE.DirectionalLight(COLORS.keyLight, 1.18);
  keyLight.position.set(12, 20, -34);
  scene.add(keyLight);

  const rimLight = new THREE.DirectionalLight(COLORS.rimLight, 0.65);
  rimLight.position.set(-14, 12, 22);
  scene.add(rimLight);

  let baseFogDensity = preset.fogDensity;
  let currentDarkness = 0.72;

  function applyEnvironment(envState) {
    currentDarkness = envState.darkness;
    // Match scene background & fog strictly to the sky shader horizon color (zero seam in 360°).
    scene.background.copy(envState.fogColor);
    scene.fog.color.copy(envState.fogColor);
    scene.fog.density = baseFogDensity * envState.fogDensityScale;

    hemiLight.color.copy(envState.hemiSkyColor);
    hemiLight.groundColor.copy(envState.hemiGroundColor);
    hemiLight.intensity = envState.hemiIntensity;

    keyLight.color.copy(envState.keyColor);
    keyLight.intensity = envState.keyIntensity;
    keyLight.position.set(14, 8 + Math.max(0.15, envState.sunElevation) * 26, -38);

    rimLight.color.copy(envState.rimColor);
    rimLight.intensity = envState.rimIntensity * 0.85;

    skyDome.updateFromEnv(envState);
  }

  const modes = CAMERA_CONFIG.modes;
  let modeIndex = 0;

  function getModeDefaultPitch(mode) {
    if (mode.id === 'hood') return 0;
    return Math.atan2(mode.height - 0.85, mode.distance);
  }

  function getModeDefaultZoom(mode) {
    return mode.distance || CAMERA_CONFIG.minZoom;
  }

  const camera = new THREE.PerspectiveCamera(
    modes[0].fov,
    width / height,
    CAMERA_CONFIG.near,
    CAMERA_CONFIG.far
  );

  // Camera follow & orbit state (zero per-frame allocations).
  let cameraCurrentX = 0;
  let lookAtCurrentX = 0;
  let currentFov = modes[0].fov;

  let orbitYaw = 0;
  let targetOrbitYaw = 0;
  let orbitPitch = getModeDefaultPitch(modes[0]);
  let targetOrbitPitch = orbitPitch;
  let zoomDistance = getModeDefaultZoom(modes[0]);
  let targetZoomDistance = zoomDistance;

  let pauseBlend = 0;
  let pauseOrbitPhase = 0;
  let titleBlend = 1; // starts smoothly in calm Main Menu showroom orbit
  let titleOrbitPhase = 0;
  let crashBlend = 0; // smoothly widens/raises chase cam (+1.6m Y, +3.8m Z) during crash scene
  // Elastic longitudinal lag spring & suspension heave bump state (zero buzz).
  let lagOffsetZ = 0;
  let lagVelocityZ = 0;
  let bumpOffsetY = 0;
  let bumpVelocityY = 0;
  let chaseSwingYaw = 0;
  let driftLagX = 0;
  let camBankZ = 0;
  let downshiftPitchDip = 0; // brief nose-dive forward pitch (+0.015..0.025 rad) on downshift bite
  let upshiftPitchKick = 0; // brief nose-lift pitch kick on upshift re-engagement
  let lastShiftState = 'none';
  let hasPrevCamPos = false;
  let prevCamX = 0;
  let prevCamY = 0;
  let prevCamZ = 0;

  let isDragging = false;
  let dragPointerId = null;
  let lastPointerX = 0;
  let lastPointerY = 0;
  let lastMouseMoveTime = performance.now() - 5000;
  let gameplayActive = false;
  let suppressUnlockPause = false;
  let onPointerLockLostCallback = null;
  let freeCamLock = false;

  let shakeTimeRemaining = 0;
  let shakeDuration = 0;
  let shakeIntensity = 0;

  function triggerShake(intensity = 0.4, duration = 0.42) {
    shakeIntensity = intensity;
    shakeDuration = Math.max(duration, 0.01);
    shakeTimeRemaining = shakeDuration;
  }

  function triggerDownshiftJerk(rpmJumpNorm = 0.3) {
    const k = Math.max(0, Math.min(1, Number.isFinite(rpmJumpNorm) ? rpmJumpNorm / 0.45 : 0.6));
    // Subtle forward nose-dive pitch dip (+0.015 to +0.025 rad) + brief longitudinal chase lag tug.
    downshiftPitchDip = Math.max(downshiftPitchDip, 0.015 + k * 0.01);
    lagVelocityZ -= 2.4 + k * 2.8;
    bumpVelocityY -= 0.16 + k * 0.14;
  }

  function resetEffects() {
    shakeTimeRemaining = 0;
    shakeDuration = 0;
    shakeIntensity = 0;
    lagOffsetZ = 0;
    lagVelocityZ = 0;
    bumpOffsetY = 0;
    bumpVelocityY = 0;
    chaseSwingYaw = 0;
    driftLagX = 0;
    camBankZ = 0;
    downshiftPitchDip = 0;
    upshiftPitchKick = 0;
    lastShiftState = 'none';
    crashBlend = 0;
    hasPrevCamPos = false;
  }

  function resetOrbit(immediate = false) {
    const mode = modes[modeIndex];
    targetOrbitYaw = 0;
    targetOrbitPitch = getModeDefaultPitch(mode);
    targetZoomDistance = getModeDefaultZoom(mode);
    if (immediate) {
      orbitYaw = targetOrbitYaw;
      orbitPitch = targetOrbitPitch;
      zoomDistance = targetZoomDistance;
      pauseBlend = 0;
      titleBlend = 0;
      crashBlend = 0;
      hasPrevCamPos = false;
    }
    lastMouseMoveTime = performance.now() - 5000;
  }

  function cycleCameraMode() {
    modeIndex = (modeIndex + 1) % modes.length;
    const mode = modes[modeIndex];
    targetOrbitYaw = 0;
    targetOrbitPitch = getModeDefaultPitch(mode);
    targetZoomDistance = getModeDefaultZoom(mode);
    hasPrevCamPos = false;
    lastMouseMoveTime = performance.now() - 5000;
    return mode;
  }

  function toggleFreeCamLock() {
    freeCamLock = !freeCamLock;
    if (!freeCamLock) {
      lastMouseMoveTime = performance.now() - 5000;
    }
    return freeCamLock;
  }

  function applyPreset(nextPreset) {
    preset = nextPreset;
    baseFogDensity = preset.fogDensity;
    scene.fog.density = baseFogDensity;
    resize();
  }

  // --- Mouse Orbit, Wheel Zoom & WebGL Context Resilience ---
  const dom = renderer.domElement;
  let contextLost = false;
  let onContextLostCallback = null;
  let onContextRestoredCallback = null;

  function handleContextLost(event) {
    event.preventDefault();
    contextLost = true;
    if (onContextLostCallback) onContextLostCallback();
  }

  function handleContextRestored() {
    contextLost = false;
    resize();
    if (onContextRestoredCallback) onContextRestoredCallback();
  }

  function setContextHandlers(onLost, onRestored) {
    onContextLostCallback = onLost;
    onContextRestoredCallback = onRestored;
  }

  function handleContextMenu(event) {
    event.preventDefault();
  }

  function requestPointerLock() {
    if (!dom || typeof dom.requestPointerLock !== 'function') return;
    if (document.pointerLockElement === dom) return;
    try {
      const result = dom.requestPointerLock();
      if (result && typeof result.catch === 'function') {
        result.catch(() => {});
      }
    } catch {
      // Browser may block pointer lock without a direct gesture — cursor: none fallback handles it.
    }
  }

  function exitPointerLock() {
    if (document.pointerLockElement !== dom) return;
    if (typeof document.exitPointerLock !== 'function') return;
    suppressUnlockPause = true;
    try {
      document.exitPointerLock();
    } catch {
      suppressUnlockPause = false;
    }
  }

  function setGameplayActive(active) {
    gameplayActive = Boolean(active);
    dom.classList.toggle('is-cursor-hidden', gameplayActive);
    if (!gameplayActive) {
      isDragging = false;
      dragPointerId = null;
      exitPointerLock();
    }
  }

  function setPointerLockLostHandler(callback) {
    onPointerLockLostCallback = typeof callback === 'function' ? callback : null;
  }

  function handlePointerLockChange() {
    const locked = document.pointerLockElement === dom;
    isDragging = false;
    dragPointerId = null;
    if (!locked) {
      const wasSuppressed = suppressUnlockPause;
      suppressUnlockPause = false;
      if (gameplayActive && !wasSuppressed && onPointerLockLostCallback) {
        onPointerLockLostCallback();
      }
    } else {
      lastMouseMoveTime = performance.now();
    }
  }

  function handlePointerDown(event) {
    if (event.pointerType !== 'mouse') return;
    if (event.button !== 0 && event.button !== 1 && event.button !== 2) return;

    if (gameplayActive && document.pointerLockElement !== dom) {
      requestPointerLock();
    }

    isDragging = true;
    dragPointerId = event.pointerId;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    lastMouseMoveTime = performance.now();
    if (dom.setPointerCapture && document.pointerLockElement !== dom) {
      try {
        dom.setPointerCapture(event.pointerId);
      } catch {
        // Ignore unsupported pointer capture.
      }
    }
  }

  function applyMouseOrbitDelta(dx, dy) {
    if (!Number.isFinite(dx) || !Number.isFinite(dy)) return;
    // Guard against occasional browser movementX/movementY spikes (> 200 px).
    if (Math.abs(dx) > 200 || Math.abs(dy) > 200) return;
    if (dx === 0 && dy === 0) return;

    lastMouseMoveTime = performance.now();
    // Unconstrained 360° horizontal yaw; safe vertical pitch clamp (no ground clip / flip).
    targetOrbitYaw -= dx * CAMERA_CONFIG.orbitSensitivity;
    const minP = modes[modeIndex].id === 'hood' ? -0.22 : -0.08;
    const maxP = modes[modeIndex].id === 'hood' ? 0.35 : 0.65;
    targetOrbitPitch = THREE.MathUtils.clamp(
      targetOrbitPitch + dy * CAMERA_CONFIG.orbitSensitivity,
      minP,
      maxP
    );
  }

  function handlePointerMove(event) {
    if (document.pointerLockElement === dom) {
      if (!gameplayActive) return;
      applyMouseOrbitDelta(event.movementX, event.movementY);
      return;
    }

    if (!isDragging || event.pointerId !== dragPointerId) return;
    const dx = event.clientX - lastPointerX;
    const dy = event.clientY - lastPointerY;
    lastPointerX = event.clientX;
    lastPointerY = event.clientY;
    applyMouseOrbitDelta(dx, dy);
  }

  function handlePointerUp(event) {
    if (!isDragging || event.pointerId !== dragPointerId) return;
    isDragging = false;
    dragPointerId = null;
  }

  function handleWheel(event) {
    if (modes[modeIndex].id === 'hood') return;
    event.preventDefault();
    lastMouseMoveTime = performance.now();
    targetZoomDistance = THREE.MathUtils.clamp(
      targetZoomDistance + event.deltaY * CAMERA_CONFIG.zoomSensitivity,
      CAMERA_CONFIG.minZoom,
      CAMERA_CONFIG.maxZoom
    );
  }

  document.addEventListener('pointerlockchange', handlePointerLockChange);
  dom.addEventListener('webglcontextlost', handleContextLost, false);
  dom.addEventListener('webglcontextrestored', handleContextRestored, false);
  dom.addEventListener('contextmenu', handleContextMenu);
  dom.addEventListener('pointerdown', handlePointerDown);
  window.addEventListener('pointermove', handlePointerMove);
  window.addEventListener('pointerup', handlePointerUp);
  window.addEventListener('pointercancel', handlePointerUp);
  dom.addEventListener('wheel', handleWheel, { passive: false });

  function updateCamera(
    targetX,
    dt,
    speedRatio = 0,
    playerSpeed = 0,
    playerZ = 0,
    isPaused = false,
    longAccel = 0,
    distanceTraveled = 0,
    shiftState = 'none',
    throttleLoad = 0,
    heading = 0,
    driftAngle = 0,
    isTitleMenu = false,
    isCrashing = false,
    crashFocusX = targetX,
    crashFocusZ = playerZ,
    carBodyRollScale = 1
  ) {
    const mode = modes[modeIndex];
    const followBlend = 1 - Math.exp(-CAMERA_CONFIG.followDamping * dt);
    const fovBlend = 1 - Math.exp(-5.0 * dt);

    // GTA-style calm elevated orbit easing during live pause & Main Menu showroom.
    const targetPauseBlend = isPaused ? 1 : 0;
    pauseBlend += (targetPauseBlend - pauseBlend) * (1 - Math.exp(-4.2 * dt));
    if (pauseBlend > 0.01) {
      pauseOrbitPhase += dt * 0.22;
    }

    const targetTitleBlend = isTitleMenu ? 1 : 0;
    titleBlend += (targetTitleBlend - titleBlend) * (1 - Math.exp(-3.4 * dt));
    if (titleBlend > 0.005) {
      titleOrbitPhase += dt * CAMERA_CONFIG.titleOrbit.yawSpeed;
    }

    // Smooth cinematic crash pullback (+1.6m Y, +3.8m Z) tracking wreckage + hit car.
    const targetCrashBlend = isCrashing ? 1 : 0;
    crashBlend += (targetCrashBlend - crashBlend) * (1 - Math.exp(-3.8 * dt));

    // Subtle exposure soften while paused (never a jarring black cut).
    renderer.toneMappingExposure = 1.24 - pauseBlend * 0.16;

    // GTA-style idle auto-recenter after 2.2s of mouse inactivity while driving.
    const idleMs = performance.now() - lastMouseMoveTime;
    if (!isDragging && !isPaused && !isTitleMenu && !isCrashing) {
      if (!freeCamLock && playerSpeed > 1.0 && idleMs >= 2200) {
        const recenterBlend = 1 - Math.exp(-3.5 * dt);
        const shortestYawDelta = Math.atan2(
          Math.sin(-targetOrbitYaw),
          Math.cos(-targetOrbitYaw)
        );
        targetOrbitYaw += shortestYawDelta * recenterBlend;
        targetOrbitPitch +=
          (getModeDefaultPitch(mode) - targetOrbitPitch) * recenterBlend;
        targetZoomDistance +=
          (getModeDefaultZoom(mode) - targetZoomDistance) * recenterBlend;
      }
    }

    // Continuous yaw damping using shortest angular delta (never hard-wraps across ±π).
    const smooth = 1 - Math.exp(-12 * dt);
    const orbitYawDelta = Math.atan2(
      Math.sin(targetOrbitYaw - orbitYaw),
      Math.cos(targetOrbitYaw - orbitYaw)
    );
    orbitYaw += orbitYawDelta * smooth;
    orbitPitch += (targetOrbitPitch - orbitPitch) * smooth;
    zoomDistance += (targetZoomDistance - zoomDistance) * smooth;

    const goalCamX = targetX * mode.followFactor;
    const goalLookX = targetX * mode.lookAtFollowFactor;
    cameraCurrentX += (goalCamX - cameraCurrentX) * followBlend;
    lookAtCurrentX += (goalLookX - lookAtCurrentX) * followBlend;

    // Smooth exponential FOV breathing (chase: 58 -> 64 deg, low: 54 -> 60 deg).
    const clampedRatio = Math.min(Math.max(speedRatio, 0), 1);
    const goalFov =
      mode.fov +
      clampedRatio * CAMERA_CONFIG.maxFovBoost -
      pauseBlend * 3;
    if (Math.abs(goalFov - currentFov) > 0.01) {
      currentFov += (goalFov - currentFov) * fovBlend;
      camera.fov = currentFov;
      camera.updateProjectionMatrix();
    }

    // --- Grounded suspension heave, subtle GTA heading bias & calm lag spring ---
    const safeDt = Number.isFinite(dt) ? Math.min(Math.max(dt, 0), 0.05) : 0;
    const safeHeading = Number.isFinite(heading) ? heading : 0;
    const safeDrift = Number.isFinite(driftAngle) ? driftAngle : 0;
    const safeLongAccel = Number.isFinite(longAccel) ? longAccel : 0;
    const safeThrottleLoad = Number.isFinite(throttleLoad) ? throttleLoad : 0;
    let heaveY = 0;
    if (!isPaused && safeDt > 0) {
      // Two slow low-amplitude sine waves driven strictly by physical distance traveled.
      const speedPresence = Math.min(1, clampedRatio * 1.45);
      heaveY =
        (Math.sin(distanceTraveled * 0.085) * 0.024 +
          Math.sin(distanceTraveled * 0.037 + 1.2) * 0.016) *
        speedPresence;

      // Spec-scaled upshift punch (camera nudge + suspension heave + subtle pitch kick).
      const safeRollScale = Number.isFinite(carBodyRollScale)
        ? Math.max(0.6, Math.min(1.8, carBodyRollScale))
        : 1;
      if (shiftState === 'upshift' && lastShiftState !== 'upshift') {
        bumpVelocityY -= 0.44 * (0.75 + 0.25 * safeRollScale);
        lagVelocityZ += 3.1 * (0.75 + 0.3 * safeRollScale);
        upshiftPitchKick = Math.max(upshiftPitchKick, 0.011 * (0.72 + 0.38 * safeRollScale));
      }
      lastShiftState = shiftState;

      const targetBrakeBump = safeLongAccel < -16 ? -0.04 : 0;
      bumpVelocityY += ((targetBrakeBump - bumpOffsetY) * 52 - bumpVelocityY * 12) * safeDt;
      bumpOffsetY += bumpVelocityY * safeDt;
      heaveY += bumpOffsetY;

      // Calm, overdamped longitudinal distance spring (no snapping on shifts/braking).
      const throttlePull =
        safeThrottleLoad * clampedRatio * CAMERA_CONFIG.lagThrottleBoost;
      const targetLagZ = THREE.MathUtils.clamp(
        safeLongAccel * CAMERA_CONFIG.lagAccelFactor + throttlePull,
        CAMERA_CONFIG.lagMaxPushIn,
        CAMERA_CONFIG.lagMaxPullBack
      );
      lagVelocityZ +=
        ((targetLagZ - lagOffsetZ) * CAMERA_CONFIG.lagSpringStiffness -
          lagVelocityZ * CAMERA_CONFIG.lagSpringDamping) *
        safeDt;
      lagOffsetZ = THREE.MathUtils.clamp(
        lagOffsetZ + lagVelocityZ * safeDt,
        CAMERA_CONFIG.lagMaxPushIn - 0.15,
        CAMERA_CONFIG.lagMaxPullBack + 0.15
      );

      // Subtle, heavily damped yaw & lateral bias (stays calm & corridor-aligned).
      const targetSwing = -(
        safeHeading * CAMERA_CONFIG.chaseHeadingSwingFactor +
        safeDrift * CAMERA_CONFIG.chaseDriftSwingFactor
      );
      chaseSwingYaw +=
        (targetSwing - chaseSwingYaw) *
        (1 - Math.exp(-CAMERA_CONFIG.chaseSwingDamping * safeDt));

      const targetDriftLagX = -safeDrift * CAMERA_CONFIG.driftLagXFactor;
      driftLagX +=
        (targetDriftLagX - driftLagX) *
        (1 - Math.exp(-CAMERA_CONFIG.driftLagXDamping * safeDt));

      // Gentle lateral banking roll during lane switches (locked-on, restrained).
      const targetBank = THREE.MathUtils.clamp(
        -(
          safeHeading * CAMERA_CONFIG.bankHeadingFactor +
          safeDrift * CAMERA_CONFIG.bankDriftFactor
        ) * clampedRatio,
        -CAMERA_CONFIG.maxBankRad,
        CAMERA_CONFIG.maxBankRad
      );
      camBankZ += (targetBank - camBankZ) * (1 - Math.exp(-5.0 * safeDt));
      if (downshiftPitchDip > 0.0001) {
        downshiftPitchDip *= Math.exp(-9.5 * safeDt);
        if (downshiftPitchDip < 0.0002) downshiftPitchDip = 0;
      }
      if (upshiftPitchKick > 0.0001) {
        upshiftPitchKick *= Math.exp(-8.5 * safeDt);
        if (upshiftPitchKick < 0.0002) upshiftPitchKick = 0;
      }
    } else if (safeDt > 0) {
      lagOffsetZ += (0 - lagOffsetZ) * (1 - Math.exp(-3.2 * safeDt));
      lagVelocityZ *= Math.exp(-4.5 * safeDt);
      bumpOffsetY += (0 - bumpOffsetY) * (1 - Math.exp(-5 * safeDt));
      chaseSwingYaw += (0 - chaseSwingYaw) * (1 - Math.exp(-3.2 * safeDt));
      driftLagX += (0 - driftLagX) * (1 - Math.exp(-3.2 * safeDt));
      camBankZ += (0 - camBankZ) * (1 - Math.exp(-4.2 * safeDt));
      downshiftPitchDip *= Math.exp(-9.5 * safeDt);
      upshiftPitchKick *= Math.exp(-8.5 * safeDt);
    }

    // Crisp impact shake reserved strictly for collisions (crashing).
    let shakeX = 0;
    let shakeY = 0;
    if (shakeTimeRemaining > 0) {
      shakeTimeRemaining = Math.max(0, shakeTimeRemaining - safeDt);
      const decay = shakeTimeRemaining / shakeDuration;
      const amp = shakeIntensity * decay * decay;
      shakeX = (Math.random() * 2 - 1) * amp;
      shakeY = (Math.random() * 2 - 1) * amp * 0.7;
    }

    let rawCamX = 0;
    let rawCamY = 0;
    let rawCamZ = 0;
    let lookX = 0;
    let lookY = 0;
    let lookZ = 0;

    if (mode.id === 'hood' && pauseBlend < 0.05 && titleBlend < 0.05) {
      rawCamX = targetX;
      rawCamY = Math.max(
        CAMERA_CONFIG.minHeight,
        mode.height + heaveY * 0.55
      );
      rawCamZ = playerZ + mode.zOffset + lagOffsetZ * 0.1;

      const lookDist = Math.abs(mode.lookAheadZ);
      lookX = rawCamX - Math.sin(orbitYaw) * lookDist;
      lookY =
        mode.lookAtY + Math.sin(orbitPitch) * lookDist * 0.4 + heaveY * 0.25 + shakeY * 0.2;
      lookZ = rawCamZ - Math.cos(orbitYaw) * lookDist;
    } else {
      const to = CAMERA_CONFIG.titleOrbit;
      const showWeight = Math.min(1, pauseBlend + titleBlend);
      const titleYaw = to.yawBase + Math.sin(titleOrbitPhase) * to.yawAmp;
      const pauseYaw = 0.42 + Math.sin(pauseOrbitPhase) * 0.14;
      const effectiveYaw =
        orbitYaw * (1 - titleBlend) +
        chaseSwingYaw * (1 - showWeight) +
        pauseBlend * pauseYaw +
        titleBlend * titleYaw;

      // Frontal arc factor: 0 behind/side, smoothly 1 dead-ahead (cos(yaw) < 0).
      // Keeps targetHeight safely above the roof/hood plane without snapping.
      const frontalRaw = Math.max(0, -Math.cos(effectiveYaw));
      const frontalRoofLift = frontalRaw * frontalRaw * (3 - 2 * frontalRaw);
      const minFrontalPitch = frontalRoofLift * 0.14;

      const pivotY =
        0.85 +
        (to.pivotY - 0.85) * titleBlend +
        frontalRoofLift * CAMERA_CONFIG.frontalRoofClearanceY * (1 - showWeight);
      const rawEffectivePitch =
        orbitPitch * (1 - titleBlend) +
        pauseBlend * Math.max(0, 0.42 - orbitPitch) +
        titleBlend * to.pitch;
      const effectivePitch = Math.max(rawEffectivePitch, minFrontalPitch);

      const modeLagScale = mode.lagScale !== undefined ? mode.lagScale : 1;
      const minOrbitDist = Math.max(4.8, CAMERA_CONFIG.minOrbitDist || 5.1);
      // Player car mesh is excluded from any camera collision/raycast checks;
      // enforce radial clearance so braking lag or zoom never enters the hood.
      const effectiveZoom = Math.max(
        minOrbitDist,
        zoomDistance * (1 - titleBlend) +
          lagOffsetZ * modeLagScale * (1 - showWeight) +
          pauseBlend * Math.max(0, 9.2 - zoomDistance + 1.8) +
          titleBlend * to.distance
      );

      const cosPitch = Math.cos(effectivePitch);
      const sinPitch = Math.sin(effectivePitch);

      const offsetX = effectiveZoom * cosPitch * Math.sin(effectiveYaw);
      const offsetY = effectiveZoom * sinPitch;
      const offsetZ = effectiveZoom * cosPitch * Math.cos(effectiveYaw);

      // Continuous yaw-deviation blend: 0 behind car, strictly 1.0 across the entire
      // side + frontal hemisphere (cos(yaw) <= 0) so lookZ never dips toward the hood at ±π.
      const frontOrbitWeight = Math.min(1, 1 - Math.cos(orbitYaw));
      const orbitAmount = Math.min(
        1,
        Math.max(
          showWeight,
          frontOrbitWeight,
          Math.abs(Math.sin(orbitYaw)) * 1.45 +
            Math.abs(orbitPitch - getModeDefaultPitch(mode)) * 1.6
        )
      );

      const followBaseX = cameraCurrentX + driftLagX * (1 - showWeight);
      const baseX = followBaseX + (targetX - followBaseX) * orbitAmount;
      const roadY = 0;
      const safeMinY = roadY + CAMERA_CONFIG.minHeight;
      rawCamX = baseX + offsetX;
      rawCamY = Math.max(safeMinY, pivotY + offsetY + heaveY + crashBlend * 1.6);
      rawCamZ = playerZ + offsetZ + crashBlend * 3.8;

      // Keep car framed cleanly in clear viewport area on Main Menu (offset slightly right of left glass panel).
      const isNarrow = (container.clientWidth || window.innerWidth) <= 780;
      const showPivotX = targetX + (isNarrow ? 0 : to.pivotOffsetX * titleBlend);
      const lookDist = Math.abs(mode.lookAheadZ);
      const arcLookX =
        lookAtCurrentX + Math.sin(safeHeading * 0.22 + safeDrift * 0.1) * lookDist * 0.08;
      lookX =
        arcLookX + (showPivotX - arcLookX) * orbitAmount + shakeX * 0.3;
      lookY =
        mode.lookAtY + (pivotY - mode.lookAtY) * orbitAmount + heaveY * 0.35 + shakeY * 0.2;
      lookZ = mode.lookAheadZ + (playerZ - mode.lookAheadZ) * orbitAmount;

      if (crashBlend > 0.005) {
        const safeFx = Number.isFinite(crashFocusX) ? crashFocusX : targetX;
        const safeFz = Number.isFinite(crashFocusZ) ? Math.max(-24, Math.min(6, crashFocusZ)) : playerZ;
        lookX += (safeFx - lookX) * crashBlend * 0.85;
        lookY += (0.95 - lookY) * crashBlend * 0.72;
        lookZ += (safeFz - lookZ) * crashBlend * 0.82;
      }
    }

    // Clamp frame-to-frame base camera position deltas only when not actively orbiting.
    const isActivelyLooking = isDragging || document.pointerLockElement === dom;
    if (hasPrevCamPos && safeDt > 0 && !isActivelyLooking) {
      const maxDx = CAMERA_CONFIG.maxCamSpeedX * safeDt;
      const maxDy = CAMERA_CONFIG.maxCamSpeedY * safeDt;
      const maxDz = CAMERA_CONFIG.maxCamSpeedZ * safeDt;
      rawCamX = prevCamX + THREE.MathUtils.clamp(rawCamX - prevCamX, -maxDx, maxDx);
      rawCamY = prevCamY + THREE.MathUtils.clamp(rawCamY - prevCamY, -maxDy, maxDy);
      rawCamZ = prevCamZ + THREE.MathUtils.clamp(rawCamZ - prevCamZ, -maxDz, maxDz);
    }

    if (Number.isFinite(rawCamX) && Number.isFinite(rawCamY) && Number.isFinite(rawCamZ)) {
      prevCamX = rawCamX;
      prevCamY = rawCamY;
      prevCamZ = rawCamZ;
      hasPrevCamPos = true;
      camera.position.set(rawCamX + shakeX, Math.max(CAMERA_CONFIG.minHeight, rawCamY + shakeY), rawCamZ);
      skyDome.mesh.position.copy(camera.position);
      camera.lookAt(lookX, lookY, lookZ);
      if (downshiftPitchDip > 0.0002 && titleBlend < 0.05 && pauseBlend < 0.05) {
        camera.rotateX(-downshiftPitchDip);
      }
      if (upshiftPitchKick > 0.0002 && titleBlend < 0.05 && pauseBlend < 0.05) {
        camera.rotateX(upshiftPitchKick);
      }
      if (Math.abs(camBankZ) > 0.0002 && titleBlend < 0.05 && pauseBlend < 0.05) {
        camera.rotateZ(camBankZ);
      }
    }
  }

  function resize() {
    const nextWidth = container.clientWidth || window.innerWidth;
    const nextHeight = container.clientHeight || window.innerHeight;
    if (nextWidth === 0 || nextHeight === 0) return;

    renderer.setPixelRatio(getCappedPixelRatio(preset));
    renderer.setSize(nextWidth, nextHeight);
    camera.aspect = nextWidth / nextHeight;
    camera.updateProjectionMatrix();
  }

  function render() {
    if (contextLost) return;
    skyDome.mesh.position.copy(camera.position);
    renderer.render(scene, camera);
  }

  function dispose() {
    dom.classList.remove('is-cursor-hidden');
    exitPointerLock();
    document.removeEventListener('pointerlockchange', handlePointerLockChange);
    dom.removeEventListener('webglcontextlost', handleContextLost);
    dom.removeEventListener('webglcontextrestored', handleContextRestored);
    dom.removeEventListener('contextmenu', handleContextMenu);
    dom.removeEventListener('pointerdown', handlePointerDown);
    window.removeEventListener('pointermove', handlePointerMove);
    window.removeEventListener('pointerup', handlePointerUp);
    window.removeEventListener('pointercancel', handlePointerUp);
    dom.removeEventListener('wheel', handleWheel);

    scene.remove(skyDome.mesh);
    skyDome.geometry.dispose();
    skyDome.material.dispose();
    renderer.dispose();
    if (dom.parentNode === container) {
      container.removeChild(dom);
    }
  }

  return {
    renderer,
    scene,
    camera,
    applyEnvironment,
    updateCamera,
    cycleCameraMode,
    toggleFreeCamLock,
    isFreeCamLocked: () => freeCamLock,
    getCameraMode: () => modes[modeIndex],
    getAmbientDarkness: () => currentDarkness,
    isContextLost: () => contextLost,
    setContextHandlers,
    setGameplayActive,
    setPointerLockLostHandler,
    requestPointerLock,
    exitPointerLock,
    resetOrbit,
    triggerShake,
    triggerDownshiftJerk,
    resetEffects,
    applyPreset,
    resize,
    render,
    dispose,
  };
}
