import * as THREE from 'three';

const SPARK_COUNT = 44;
const DEBRIS_COUNT = 22;
const SMOKE_COUNT = 56;
const TREAD_COUNT = 240;
const SHADOW_COUNT = 32;

function createContactShadowPoolTexture() {
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, 2.0);
  const grad = ctx.createRadialGradient(0, 0, 5, 0, 0, 30);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.88)');
  grad.addColorStop(0.58, 'rgba(0, 0, 0, 0.56)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 30, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createTreadTexture() {
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, w, h);

  // Soft dark twin-grooved asphalt tire tread mark fading cleanly at ends.
  const fade = ctx.createLinearGradient(0, 0, 0, h);
  fade.addColorStop(0.0, 'rgba(10, 12, 16, 0)');
  fade.addColorStop(0.18, 'rgba(10, 12, 16, 0.85)');
  fade.addColorStop(0.82, 'rgba(10, 12, 16, 0.85)');
  fade.addColorStop(1.0, 'rgba(10, 12, 16, 0)');
  ctx.fillStyle = fade;
  ctx.fillRect(6, 0, 18, h);
  ctx.fillRect(40, 0, 18, h);

  // Center light rubber scuff rib.
  ctx.globalAlpha = 0.55;
  ctx.fillRect(27, 0, 10, h);
  ctx.globalAlpha = 1.0;

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createSmokeTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(
    size / 2,
    size / 2,
    2,
    size / 2,
    size / 2,
    size / 2
  );
  grad.addColorStop(0, 'rgba(210, 218, 230, 0.42)');
  grad.addColorStop(0.45, 'rgba(176, 186, 200, 0.2)');
  grad.addColorStop(1, 'rgba(150, 160, 175, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Lightweight zero-allocation spark, debris & tire-smoke FX system
 * backed by 3 InstancedMeshes.
 */
export function createCrashFX(scene) {
  const dummy = new THREE.Object3D();

  // Sparks: bright orange/white stretched micro-bars.
  const sparkGeo = new THREE.BoxGeometry(0.04, 0.04, 0.34);
  const sparkMat = new THREE.MeshBasicMaterial({
    color: 0xffb347,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkMesh = new THREE.InstancedMesh(sparkGeo, sparkMat, SPARK_COUNT);
  sparkMesh.frustumCulled = false;
  sparkMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(sparkMesh);

  const sPos = new Float32Array(SPARK_COUNT * 3);
  const sVel = new Float32Array(SPARK_COUNT * 3);
  const sLife = new Float32Array(SPARK_COUNT);
  const sMaxLife = new Float32Array(SPARK_COUNT);

  // Debris: tumbling dark matte chips.
  const debrisGeo = new THREE.BoxGeometry(0.14, 0.06, 0.16);
  const debrisMat = new THREE.MeshStandardMaterial({
    color: 0x2a2f3a,
    roughness: 0.72,
    metalness: 0.35,
  });
  const debrisMesh = new THREE.InstancedMesh(debrisGeo, debrisMat, DEBRIS_COUNT);
  debrisMesh.frustumCulled = false;
  debrisMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(debrisMesh);

  const dPos = new Float32Array(DEBRIS_COUNT * 3);
  const dVel = new Float32Array(DEBRIS_COUNT * 3);
  const dRot = new Float32Array(DEBRIS_COUNT * 3);
  const dRotVel = new Float32Array(DEBRIS_COUNT * 3);
  const dLife = new Float32Array(DEBRIS_COUNT);
  const dMaxLife = new Float32Array(DEBRIS_COUNT);

  // Tire smoke: soft low-alpha billboard puffs triggered strictly on hard brake / slide.
  const smokeTex = createSmokeTexture();
  const smokeGeo = new THREE.PlaneGeometry(0.85, 0.85);
  const smokeMat = new THREE.MeshBasicMaterial({
    map: smokeTex,
    transparent: true,
    opacity: 0.6,
    depthWrite: false,
    fog: true,
  });
  const smokeMesh = new THREE.InstancedMesh(smokeGeo, smokeMat, SMOKE_COUNT);
  smokeMesh.frustumCulled = false;
  smokeMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(smokeMesh);

  // Persistent asphalt tire tread / skid mark decal pool (ring buffer, zero allocations).
  const treadTex = createTreadTexture();
  const treadGeo = new THREE.PlaneGeometry(0.24, 0.78);
  treadGeo.rotateX(-Math.PI / 2);
  const treadMat = new THREE.MeshBasicMaterial({
    map: treadTex,
    transparent: true,
    opacity: 0.58,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    fog: true,
  });
  const treadMesh = new THREE.InstancedMesh(treadGeo, treadMat, TREAD_COUNT);
  treadMesh.frustumCulled = false;
  treadMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(treadMesh);

  const tPos = new Float32Array(TREAD_COUNT * 3);
  const tYaw = new Float32Array(TREAD_COUNT);
  const tScaleX = new Float32Array(TREAD_COUNT);
  const tScaleZ = new Float32Array(TREAD_COUNT);
  const tActive = new Uint8Array(TREAD_COUNT);
  let treadCursor = 0;
  let treadEmitTimer = 0;
  let treadCountActive = 0;

  // Unified pooled contact shadow quads for player + all active traffic (1 draw call).
  const shadowTex = createContactShadowPoolTexture();
  const shadowGeo = new THREE.PlaneGeometry(1, 1);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    opacity: 0.72,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    fog: true,
  });
  const shadowPoolMesh = new THREE.InstancedMesh(shadowGeo, shadowMat, SHADOW_COUNT);
  shadowPoolMesh.frustumCulled = false;
  shadowPoolMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(shadowPoolMesh);

  const mPos = new Float32Array(SMOKE_COUNT * 3);
  const mVel = new Float32Array(SMOKE_COUNT * 3);
  const mLife = new Float32Array(SMOKE_COUNT);
  const mMaxLife = new Float32Array(SMOKE_COUNT);
  const mBaseScale = new Float32Array(SMOKE_COUNT);
  let smokeCursor = 0;
  let smokeEmitTimer = 0;

  let crashActive = false;
  let smokeActive = false;
  let railSparkCursor = 0;
  let railSparkTimer = 0;
  let hoodSmokeTimer = 0;

  function hideAll() {
    dummy.scale.set(0, 0, 0);
    dummy.position.set(0, -50, 0);
    dummy.updateMatrix();
    for (let i = 0; i < SPARK_COUNT; i++) {
      sparkMesh.setMatrixAt(i, dummy.matrix);
      sLife[i] = 0;
    }
    for (let i = 0; i < DEBRIS_COUNT; i++) {
      debrisMesh.setMatrixAt(i, dummy.matrix);
      dLife[i] = 0;
    }
    for (let i = 0; i < SMOKE_COUNT; i++) {
      smokeMesh.setMatrixAt(i, dummy.matrix);
      mLife[i] = 0;
    }
    for (let i = 0; i < TREAD_COUNT; i++) {
      treadMesh.setMatrixAt(i, dummy.matrix);
      tActive[i] = 0;
    }
    for (let i = 0; i < SHADOW_COUNT; i++) {
      shadowPoolMesh.setMatrixAt(i, dummy.matrix);
    }
    sparkMesh.instanceMatrix.needsUpdate = true;
    debrisMesh.instanceMatrix.needsUpdate = true;
    smokeMesh.instanceMatrix.needsUpdate = true;
    treadMesh.instanceMatrix.needsUpdate = true;
    shadowPoolMesh.instanceMatrix.needsUpdate = true;
    sparkMesh.visible = false;
    debrisMesh.visible = false;
    smokeMesh.visible = false;
    treadMesh.visible = false;
    crashActive = false;
    smokeActive = false;
    smokeEmitTimer = 0;
    hoodSmokeTimer = 0;
    railSparkTimer = 0;
    treadCursor = 0;
    treadEmitTimer = 0;
    treadCountActive = 0;
  }

  function spawnCrash(x, y, z, normalX, normalZ, impactSpeed = 20) {
    const baseSpeed = Math.min(18, Math.max(6, impactSpeed * 0.45));

    for (let i = 0; i < SPARK_COUNT; i++) {
      const i3 = i * 3;
      sPos[i3] = x + (Math.random() - 0.5) * 0.55;
      sPos[i3 + 1] = Math.max(0.2, y + (Math.random() - 0.5) * 0.4);
      sPos[i3 + 2] = z + (Math.random() - 0.5) * 0.55;

      const spread = 0.75 + Math.random() * 1.1;
      sVel[i3] = (normalX * 0.4 + (Math.random() - 0.5) * 1.6) * baseSpeed * spread;
      sVel[i3 + 1] = 2.8 + Math.random() * 6.5;
      sVel[i3 + 2] = (normalZ * 0.5 + (Math.random() - 0.35) * 1.8) * baseSpeed * spread;

      sMaxLife[i] = 0.32 + Math.random() * 0.55;
      sLife[i] = sMaxLife[i];
    }

    for (let i = 0; i < DEBRIS_COUNT; i++) {
      const i3 = i * 3;
      dPos[i3] = x + (Math.random() - 0.5) * 0.8;
      dPos[i3 + 1] = Math.max(0.35, y + (Math.random() - 0.5) * 0.5);
      dPos[i3 + 2] = z + (Math.random() - 0.5) * 0.8;

      dVel[i3] = (normalX * 0.3 + (Math.random() - 0.5) * 1.4) * (baseSpeed * 0.7);
      dVel[i3 + 1] = 3.2 + Math.random() * 5.8;
      dVel[i3 + 2] = (normalZ * 0.4 + (Math.random() - 0.4) * 1.4) * (baseSpeed * 0.7);

      dRot[i3] = Math.random() * 6;
      dRot[i3 + 1] = Math.random() * 6;
      dRot[i3 + 2] = Math.random() * 6;
      dRotVel[i3] = (Math.random() - 0.5) * 14;
      dRotVel[i3 + 1] = (Math.random() - 0.5) * 14;
      dRotVel[i3 + 2] = (Math.random() - 0.5) * 14;

      dMaxLife[i] = 0.85 + Math.random() * 0.65;
      dLife[i] = dMaxLife[i];
    }

    sparkMesh.visible = true;
    debrisMesh.visible = true;
    crashActive = true;
  }

  function spawnOneSmoke(x, z, roadSpeed, intensity) {
    const idx = smokeCursor;
    smokeCursor = (smokeCursor + 1) % SMOKE_COUNT;
    const i3 = idx * 3;
    mPos[i3] = x + (Math.random() - 0.5) * 0.22;
    mPos[i3 + 1] = 0.18 + Math.random() * 0.08;
    mPos[i3 + 2] = z + (Math.random() - 0.5) * 0.22;

    mVel[i3] = (Math.random() - 0.5) * 0.9;
    mVel[i3 + 1] = 0.65 + Math.random() * 0.55;
    mVel[i3 + 2] = Math.max(2, roadSpeed * 0.52);

    mBaseScale[idx] = 0.55 + intensity * 0.75 + Math.random() * 0.35;
    mMaxLife[idx] = 0.42 + Math.random() * 0.28;
    mLife[idx] = mMaxLife[idx];

    smokeMesh.visible = true;
    smokeActive = true;
  }

  function emitTireSmoke(dt, leftX, rightX, rearZ, roadSpeed, intensity) {
    if (
      !Number.isFinite(dt) ||
      !Number.isFinite(leftX) ||
      !Number.isFinite(rightX) ||
      !Number.isFinite(rearZ) ||
      !Number.isFinite(roadSpeed) ||
      !Number.isFinite(intensity) ||
      intensity <= 0.05
    ) {
      smokeEmitTimer = 0;
      return;
    }
    const clampedIntensity = Math.min(1, Math.max(0, intensity));
    smokeEmitTimer = Math.max(-0.1, smokeEmitTimer - Math.min(dt, 0.05));
    if (smokeEmitTimer <= 0) {
      spawnOneSmoke(leftX, rearZ, roadSpeed, clampedIntensity);
      spawnOneSmoke(rightX, rearZ, roadSpeed, clampedIntensity);
      smokeEmitTimer = 0.035 + (1 - clampedIntensity) * 0.04;
    }
  }

  function emitHoodSmoke(dt, hoodX, hoodY, hoodZ, roadSpeed, intensity = 0.85) {
    if (
      !Number.isFinite(dt) ||
      !Number.isFinite(hoodX) ||
      !Number.isFinite(hoodY) ||
      !Number.isFinite(hoodZ) ||
      !Number.isFinite(roadSpeed) ||
      !Number.isFinite(intensity) ||
      intensity <= 0.05
    ) {
      hoodSmokeTimer = 0;
      return;
    }
    const clamped = Math.min(1, Math.max(0, intensity));
    hoodSmokeTimer = Math.max(-0.1, hoodSmokeTimer - Math.min(dt, 0.05));
    if (hoodSmokeTimer > 0) return;

    const idx = smokeCursor;
    smokeCursor = (smokeCursor + 1) % SMOKE_COUNT;
    const i3 = idx * 3;
    mPos[i3] = hoodX + (Math.random() - 0.5) * 0.38;
    mPos[i3 + 1] = hoodY + (Math.random() - 0.5) * 0.14;
    mPos[i3 + 2] = hoodZ + (Math.random() - 0.5) * 0.38;

    mVel[i3] = (Math.random() - 0.5) * 1.1;
    mVel[i3 + 1] = 1.6 + Math.random() * 1.15; // billows upward from damaged hood
    mVel[i3 + 2] = Math.max(0.8, roadSpeed * 0.36);

    mBaseScale[idx] = 0.85 + clamped * 0.9 + Math.random() * 0.4;
    mMaxLife[idx] = 0.72 + Math.random() * 0.42;
    mLife[idx] = mMaxLife[idx];

    smokeMesh.visible = true;
    smokeActive = true;
    hoodSmokeTimer = 0.055 + (1 - clamped) * 0.04;
  }

  function spawnOneTread(x, z, yaw, widthScale, lengthScale) {
    const idx = treadCursor;
    treadCursor = (treadCursor + 1) % TREAD_COUNT;
    const i3 = idx * 3;
    tPos[i3] = x;
    tPos[i3 + 1] = 0.015;
    tPos[i3 + 2] = z;
    tYaw[idx] = yaw;
    tScaleX[idx] = widthScale;
    tScaleZ[idx] = lengthScale;
    if (tActive[idx] === 0) {
      tActive[idx] = 1;
      treadCountActive += 1;
    }
    treadMesh.visible = true;
  }

  function updateShadows(px, pz, pYaw, pW, pL, activeVehicles) {
    shadowMat.opacity = 0.72; // crisp grounded contact shadow on dry asphalt

    let idx = 0;
    // Slot 0: Player car shadow.
    dummy.position.set(px, 0.02, pz + 0.04);
    dummy.rotation.set(0, pYaw, 0);
    dummy.scale.set(pW, 1, pL);
    dummy.updateMatrix();
    shadowPoolMesh.setMatrixAt(idx++, dummy.matrix);

    if (activeVehicles) {
      for (let i = 0; i < activeVehicles.length && idx < SHADOW_COUNT; i++) {
        const v = activeVehicles[i];
        if (!v || !v.active) continue;
        const spec = v.spec;
        dummy.position.set(v.x, 0.02, v.z);
        dummy.rotation.set(0, v.crashYaw || 0, 0);
        dummy.scale.set(spec.width * 1.28, 1, spec.length * 1.14);
        dummy.updateMatrix();
        shadowPoolMesh.setMatrixAt(idx++, dummy.matrix);
      }
    }

    // Hide unused slots cleanly.
    dummy.scale.set(0, 0, 0);
    dummy.position.set(0, -50, 0);
    dummy.updateMatrix();
    while (idx < SHADOW_COUNT) {
      shadowPoolMesh.setMatrixAt(idx++, dummy.matrix);
    }
    shadowPoolMesh.instanceMatrix.needsUpdate = true;
    shadowPoolMesh.visible = true;
  }

  function emitTireTreads(dt, leftX, leftZ, rightX, rightZ, yaw, roadSpeed, intensity, isHardLock) {
    if (
      !treadMesh ||
      !Number.isFinite(dt) ||
      !Number.isFinite(leftX) ||
      !Number.isFinite(leftZ) ||
      !Number.isFinite(rightX) ||
      !Number.isFinite(rightZ) ||
      !Number.isFinite(yaw) ||
      !Number.isFinite(roadSpeed) ||
      !Number.isFinite(intensity) ||
      roadSpeed <= 2.5 ||
      intensity <= 0.08
    ) {
      treadEmitTimer = 0;
      return;
    }
    treadEmitTimer = Math.max(-0.08, treadEmitTimer - Math.min(dt, 0.05));
    if (treadEmitTimer > 0) return;

    const clamped = Math.min(1, Math.max(0, intensity));
    const widthScale = isHardLock ? 1.0 + clamped * 0.25 : 0.62 + clamped * 0.2;
    const lengthScale = Math.min(2.1, Math.max(0.85, (roadSpeed * 0.032) / 0.78));
    spawnOneTread(leftX, leftZ, yaw, widthScale, lengthScale);
    spawnOneTread(rightX, rightZ, yaw, widthScale, lengthScale);
    treadEmitTimer = isHardLock ? 0.024 : 0.044;
  }

  function emitGuardrailSparks(dt, contactX, contactY, contactZ, side, roadSpeed, intensity) {
    if (
      !Number.isFinite(dt) ||
      !Number.isFinite(contactX) ||
      !Number.isFinite(contactY) ||
      !Number.isFinite(contactZ) ||
      !Number.isFinite(side) ||
      !Number.isFinite(roadSpeed) ||
      !Number.isFinite(intensity) ||
      intensity <= 0.04 ||
      roadSpeed <= 5 ||
      side === 0
    ) {
      railSparkTimer = 0;
      return;
    }
    const clampedIntensity = Math.min(1, Math.max(0, intensity));
    const safeSpeed = Math.min(80, Math.max(0, roadSpeed));
    railSparkTimer = Math.max(-0.1, railSparkTimer - Math.min(Math.max(dt, 0), 0.05));
    if (railSparkTimer > 0) return;

    const burst = clampedIntensity > 0.5 ? 2 : 1;
    const bounceDirX = -Math.sign(side); // shoot inward off the guardrail
    for (let b = 0; b < burst; b++) {
      const idx = railSparkCursor;
      railSparkCursor = (railSparkCursor + 1) % SPARK_COUNT;
      const i3 = idx * 3;
      sPos[i3] = contactX;
      sPos[i3 + 1] = contactY + (Math.random() - 0.5) * 0.14;
      sPos[i3 + 2] = contactZ + (Math.random() - 0.5) * 0.9;

      sVel[i3] = bounceDirX * (1.8 + Math.random() * 4.5) * (0.5 + clampedIntensity * 0.7);
      sVel[i3 + 1] = 1.4 + Math.random() * 3.6;
      sVel[i3 + 2] = (0.35 + Math.random() * 0.55) * safeSpeed;

      sMaxLife[idx] = 0.18 + Math.random() * 0.24;
      sLife[idx] = sMaxLife[idx];
    }

    sparkMesh.visible = true;
    crashActive = true;
    railSparkTimer = Math.max(0.022, 0.022 + (1 - clampedIntensity) * 0.032);
  }

  function update(dt, roadCarrySpeed = 0) {
    if (!crashActive && !smokeActive && treadCountActive === 0) return;
    if (!Number.isFinite(dt) || dt <= 0) return;
    const safeDt = Math.min(dt, 0.05);
    const safeCarry = Number.isFinite(roadCarrySpeed) ? Math.min(80, Math.max(0, roadCarrySpeed)) : 0;

    if (treadCountActive > 0) {
      let alive = 0;
      const dz = safeCarry * safeDt;
      for (let i = 0; i < TREAD_COUNT; i++) {
        if (tActive[i] === 0) continue;
        const i3 = i * 3;
        tPos[i3 + 2] += dz;
        if (tPos[i3 + 2] > 22) {
          tActive[i] = 0;
          dummy.scale.set(0, 0, 0);
          dummy.position.set(0, -50, 0);
          dummy.updateMatrix();
          treadMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }
        alive += 1;
        dummy.position.set(tPos[i3], tPos[i3 + 1], tPos[i3 + 2]);
        dummy.rotation.set(0, tYaw[i], 0);
        dummy.scale.set(tScaleX[i], 1, tScaleZ[i]);
        dummy.updateMatrix();
        treadMesh.setMatrixAt(i, dummy.matrix);
      }
      treadCountActive = alive;
      treadMesh.instanceMatrix.needsUpdate = true;
      if (alive === 0) {
        treadMesh.visible = false;
      }
    }

    const gravity = 20;

    if (crashActive) {
      let aliveCount = 0;

      for (let i = 0; i < SPARK_COUNT; i++) {
        if (!Number.isFinite(sLife[i]) || sLife[i] <= 0 || !Number.isFinite(sMaxLife[i]) || sMaxLife[i] <= 0) {
          sLife[i] = 0;
          dummy.scale.set(0, 0, 0);
          dummy.position.set(0, -50, 0);
          dummy.updateMatrix();
          sparkMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        aliveCount += 1;
        sLife[i] -= safeDt;
        const i3 = i * 3;
        sVel[i3 + 1] -= gravity * safeDt;
        sPos[i3] += sVel[i3] * safeDt;
        sPos[i3 + 1] += sVel[i3 + 1] * safeDt;
        sPos[i3 + 2] += (sVel[i3 + 2] + safeCarry * 0.35) * safeDt;

        if (sPos[i3 + 1] < 0.03) {
          sPos[i3 + 1] = 0.03;
          sVel[i3 + 1] = Math.abs(sVel[i3 + 1]) * 0.42;
          sVel[i3] *= 0.78;
          sVel[i3 + 2] *= 0.78;
        }

        const ratio = Math.max(0, Math.min(1, sLife[i] / sMaxLife[i]));
        dummy.position.set(sPos[i3], sPos[i3 + 1], sPos[i3 + 2]);
        if (Math.abs(sVel[i3]) + Math.abs(sVel[i3 + 1]) + Math.abs(sVel[i3 + 2]) > 0.01) {
          dummy.lookAt(
            sPos[i3] + sVel[i3],
            sPos[i3 + 1] + sVel[i3 + 1],
            sPos[i3 + 2] + sVel[i3 + 2]
          );
        }
        dummy.scale.set(ratio, ratio, 0.4 + ratio * 1.4);
        dummy.updateMatrix();
        sparkMesh.setMatrixAt(i, dummy.matrix);
      }

      for (let i = 0; i < DEBRIS_COUNT; i++) {
        if (!Number.isFinite(dLife[i]) || dLife[i] <= 0 || !Number.isFinite(dMaxLife[i]) || dMaxLife[i] <= 0) {
          dLife[i] = 0;
          dummy.scale.set(0, 0, 0);
          dummy.position.set(0, -50, 0);
          dummy.updateMatrix();
          debrisMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        aliveCount += 1;
        dLife[i] -= safeDt;
        const i3 = i * 3;
        dVel[i3 + 1] -= gravity * safeDt;
        dPos[i3] += dVel[i3] * safeDt;
        dPos[i3 + 1] += dVel[i3 + 1] * safeDt;
        dPos[i3 + 2] += (dVel[i3 + 2] + safeCarry * 0.45) * safeDt;

        if (dPos[i3 + 1] < 0.04) {
          dPos[i3 + 1] = 0.04;
          dVel[i3 + 1] = Math.abs(dVel[i3 + 1]) * 0.35;
          dVel[i3] *= 0.72;
          dVel[i3 + 2] *= 0.72;
        }

        dRot[i3] += dRotVel[i3] * safeDt;
        dRot[i3 + 1] += dRotVel[i3 + 1] * safeDt;
        dRot[i3 + 2] += dRotVel[i3 + 2] * safeDt;

        const ratio = Math.max(0, Math.min(1, dLife[i] / dMaxLife[i]));
        dummy.position.set(dPos[i3], dPos[i3 + 1], dPos[i3 + 2]);
        dummy.rotation.set(dRot[i3], dRot[i3 + 1], dRot[i3 + 2]);
        const scale = Math.min(1, ratio * 2.5);
        dummy.scale.set(scale, scale, scale);
        dummy.updateMatrix();
        debrisMesh.setMatrixAt(i, dummy.matrix);
      }

      sparkMesh.instanceMatrix.needsUpdate = true;
      debrisMesh.instanceMatrix.needsUpdate = true;

      if (aliveCount === 0) {
        sparkMesh.visible = false;
        debrisMesh.visible = false;
        crashActive = false;
      }
    }

    if (smokeActive) {
      let smokeAlive = 0;
      dummy.rotation.set(0, 0, 0);

      for (let i = 0; i < SMOKE_COUNT; i++) {
        if (!Number.isFinite(mLife[i]) || mLife[i] <= 0 || !Number.isFinite(mMaxLife[i]) || mMaxLife[i] <= 0) {
          mLife[i] = 0;
          dummy.scale.set(0, 0, 0);
          dummy.position.set(0, -50, 0);
          dummy.updateMatrix();
          smokeMesh.setMatrixAt(i, dummy.matrix);
          continue;
        }

        smokeAlive += 1;
        mLife[i] -= safeDt;
        const i3 = i * 3;
        mPos[i3] += mVel[i3] * safeDt;
        mPos[i3 + 1] += mVel[i3 + 1] * safeDt;
        mPos[i3 + 2] += mVel[i3 + 2] * safeDt;

        const t = 1 - Math.max(0, Math.min(1, mLife[i] / mMaxLife[i]));
        const size =
          mBaseScale[i] *
          (0.65 + t * 1.65) *
          Math.sin(Math.min(1, (1 - t) * 1.35) * Math.PI * 0.5);
        dummy.position.set(mPos[i3], mPos[i3 + 1], mPos[i3 + 2]);
        dummy.scale.set(size, size, size);
        dummy.updateMatrix();
        smokeMesh.setMatrixAt(i, dummy.matrix);
      }

      smokeMesh.instanceMatrix.needsUpdate = true;
      if (smokeAlive === 0) {
        smokeMesh.visible = false;
        smokeActive = false;
      }
    }
  }

  function dispose() {
    scene.remove(sparkMesh);
    scene.remove(debrisMesh);
    scene.remove(smokeMesh);
    scene.remove(treadMesh);
    scene.remove(shadowPoolMesh);
    sparkGeo.dispose();
    sparkMat.dispose();
    debrisGeo.dispose();
    debrisMat.dispose();
    smokeGeo.dispose();
    smokeMat.dispose();
    smokeTex.dispose();
    treadGeo.dispose();
    treadMat.dispose();
    treadTex.dispose();
    shadowGeo.dispose();
    shadowMat.dispose();
    shadowTex.dispose();
  }

  hideAll();

  return {
    spawnCrash,
    emitTireSmoke,
    emitHoodSmoke,
    emitTireTreads,
    emitGuardrailSparks,
    updateShadows,
    update,
    reset: hideAll,
    dispose,
  };
}
