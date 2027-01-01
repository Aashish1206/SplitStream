import * as THREE from 'three';
import {
  COLORS,
  DEBUG_HITBOXES,
  ROAD_CONFIG,
  ROAD_WIDTH,
  SCORE_CONFIG,
  SPEED_CONFIG,
  TRAFFIC_CONFIG,
  laneIndexToX,
} from './config.js';
import {
  CAR_VEHICLE_IDS,
  HEAVY_VEHICLE_IDS,
  MAX_VEHICLE_LENGTH,
  VEHICLE_SPECS,
  createVehicleRegistry,
} from './vehicles.js';

/**
 * Picks a model ID from a category list weighted by each spec's spawn weight.
 */
function pickWeightedId(ids) {
  let totalWeight = 0;
  for (let i = 0; i < ids.length; i++) {
    totalWeight += VEHICLE_SPECS[ids[i]].weight;
  }
  let roll = Math.random() * totalWeight;
  for (let i = 0; i < ids.length; i++) {
    const id = ids[i];
    roll -= VEHICLE_SPECS[id].weight;
    if (roll <= 0) return id;
  }
  return ids[ids.length - 1];
}

/**
 * Creates the category-pooled 3D traffic manager backed by js/vehicles.js.
 * Zero per-frame allocations inside update(), getActiveBounds(), or getStats().
 */
export function createTraffic(scene) {
  const {
    carCopiesPerModel,
    heavyCopiesPerModel,
    spawnZ,
    rearSpawnZ,
    recycleZ,
    rearRecycleZ,
    initialClearDistance,
    minWaveSpacing,
    maxWaveSpacing,
    sameLaneMinGap,
    sameLaneBrakeBuffer,
    doubleLaneChanceStart,
    doubleLaneChanceMax,
    heavyChanceStart,
    heavyChanceMax,
    nearMissTriggerZ,
    nearMissMinGapX,
    nearMissGrazeMarginX,
  } = TRAFFIC_CONFIG;

  const { previewSpeed, maxSpeed, scoreMinSpeed } = SPEED_CONFIG;

  const registry = createVehicleRegistry(COLORS);

  const pool = [];
  const carPool = [];
  const heavyPool = [];
  const activeBoundsBuffer = []; // reused every getActiveBounds() call
  const activeVehiclesBuffer = []; // reused every getActiveVehicles() call

  function registerPoolEntries(ids, copies, categoryPool) {
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i];
      for (let c = 0; c < copies; c++) {
        const instance = registry.createInstance(id, c);
        const spec = instance.spec;
        instance.group.name = `traffic-${id}-${c}`;
        scene.add(instance.group);

        const bounds = new THREE.Box3();
        let debugHelper = null;
        if (DEBUG_HITBOXES) {
          debugHelper = new THREE.Box3Helper(
            bounds,
            spec.category === 'heavy' ? 0xffaa00 : 0x38bdf8
          );
          debugHelper.visible = false;
          scene.add(debugHelper);
        }

        const entry = {
          id: pool.length,
          type: id,
          category: spec.category,
          group: instance.group,
          instance,
          spec,
          active: false,
          laneIndex: 1,
          x: 0,
          z: spawnZ,
          targetOwnSpeed: spec.minOwnSpeed,
          currentOwnSpeed: spec.minOwnSpeed,
          halfWidth: spec.width / 2,
          halfLength: spec.length / 2,
          hitboxHalfW: spec.width / 2 - spec.hitboxInset.x,
          hitboxHalfL: spec.length / 2 - spec.hitboxInset.z,
          hitboxMinY: spec.hitboxInset.y,
          hitboxMaxY: spec.height - spec.hitboxInset.y,
          bounds,
          debugHelper,
          variantCursor: c,
          passed: false,
          nearMissArmed: false,
          nearMissCounted: false,
          crashVx: 0,
          crashVz: 0,
          crashYaw: 0,
          crashYawRate: 0,
          crashRoll: 0,
          crashPitch: 0,
          crashRollVel: 0,
          crashPitchVel: 0,
        };

        pool.push(entry);
        categoryPool.push(entry);
      }
    }
  }

  registerPoolEntries(CAR_VEHICLE_IDS, carCopiesPerModel, carPool);
  registerPoolEntries(HEAVY_VEHICLE_IDS, heavyCopiesPerModel, heavyPool);

  // Reusable scratch arrays for wave lane selection (zero per-frame allocations).
  const laneOpenFlags = [true, true, true];
  const candidateLanes = [];
  const laneOrder = [0, 1, 2];

  // Dynamic simulation state.
  let currentSpeed = previewSpeed;
  let elapsed = 0;
  let distance = 0;
  let passedCount = 0;
  let nearMissCount = 0;
  let nearMissStreak = 0;
  let maxNearMissStreak = 0;
  let streakTimer = 0;
  let lastNearMissSide = 0; // -1 passed on left, +1 passed on right
  let activeCount = 0;
  let blockCenterLane = false;
  let lastOpenLane = 1;
  let nextWaveGap = initialClearDistance;
  let nextRearWaveTimer = 1.6;
  let isPreviewMode = true;

  // Reused stats object returned by getStats().
  const stats = {
    speed: currentSpeed,
    speedRatio: 0,
    distance: 0,
    elapsed: 0,
    passedCount: 0,
    nearMissCount: 0,
    nearMissStreak: 0,
    maxNearMissStreak: 0,
    lastNearMissSide: 0,
    activeCount: 0,
  };

  function getSpeedRatio() {
    return Math.min(Math.max(currentSpeed / Math.max(maxSpeed, 0.001), 0), 1);
  }

  /**
   * Computes a vehicle's world-space inset bounding box into `out` and returns it.
   * Dimensions come straight from js/vehicles.js specs so hitboxes hug real bumpers/fenders.
   */
  function getBounds(vehicle, out = vehicle.bounds) {
    const cx = vehicle.x;
    const cz = vehicle.z;
    out.min.set(
      cx - vehicle.hitboxHalfW,
      vehicle.hitboxMinY,
      cz - vehicle.hitboxHalfL
    );
    out.max.set(
      cx + vehicle.hitboxHalfW,
      vehicle.hitboxMaxY,
      cz + vehicle.hitboxHalfL
    );
    return out;
  }

  function acquireFromPool(categoryPool, preferredId) {
    if (preferredId) {
      const start = Math.floor(Math.random() * categoryPool.length);
      for (let offset = 0; offset < categoryPool.length; offset++) {
        const v = categoryPool[(start + offset) % categoryPool.length];
        if (!v.active && v.type === preferredId) {
          return v;
        }
      }
    }
    const start = Math.floor(Math.random() * categoryPool.length);
    for (let offset = 0; offset < categoryPool.length; offset++) {
      const v = categoryPool[(start + offset) % categoryPool.length];
      if (!v.active) return v;
    }
    return null;
  }

  /**
   * Checks whether a lane has enough clearance around `zPos` for `halfLength`.
   */
  function isLaneClearAt(laneIndex, zPos, halfLength) {
    const newFront = zPos - halfLength;
    const newRear = zPos + halfLength;

    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active || v.laneIndex !== laneIndex) continue;

      const vFront = v.z - v.halfLength;
      const vRear = v.z + v.halfLength;

      if (newRear + sameLaneMinGap > vFront && newFront - sameLaneMinGap < vRear) {
        return false;
      }
    }
    return true;
  }

  function spawnVehicleInLane(laneIndex, zPos) {
    const speedRatio = getSpeedRatio();
    const heavyChance =
      heavyChanceStart + speedRatio * (heavyChanceMax - heavyChanceStart);
    const wantHeavy = Math.random() < heavyChance;

    let v = wantHeavy
      ? acquireFromPool(heavyPool, pickWeightedId(HEAVY_VEHICLE_IDS))
      : acquireFromPool(carPool, pickWeightedId(CAR_VEHICLE_IDS));

    // Graceful fallback to the other category pool if one category is fully active.
    if (!v) {
      v = wantHeavy ? acquireFromPool(carPool, null) : acquireFromPool(heavyPool, null);
    }
    if (!v) return null;

    if (!isLaneClearAt(laneIndex, zPos, v.halfLength)) {
      return null;
    }

    const spec = v.spec;
    v.active = true;
    v.laneIndex = laneIndex;
    v.x = laneIndexToX(laneIndex);
    v.z = zPos;
    v.targetOwnSpeed =
      spec.minOwnSpeed + Math.random() * (spec.maxOwnSpeed - spec.minOwnSpeed);
    v.currentOwnSpeed = v.targetOwnSpeed;
    v.passed = false;
    v.nearMissArmed = false;
    v.nearMissCounted = false;

    // Cycle through the model's realistic paint variants.
    v.variantCursor = (v.variantCursor + 1 + Math.floor(Math.random() * 2)) % spec.variants.length;
    registry.applyVariant(v.instance, v.variantCursor);

    v.group.position.set(v.x, 0, v.z);
    v.group.visible = true;
    if (v.debugHelper) {
      getBounds(v, v.bounds);
      v.debugHelper.visible = true;
    }
    activeCount += 1;
    return v;
  }

  function spawnWave(zPos) {
    const laneCount = ROAD_CONFIG.laneCount;
    const speedRatio = getSpeedRatio();
    const maxHalfLen = MAX_VEHICLE_LENGTH / 2;

    if (blockCenterLane) {
      const outer = Math.random() < 0.5 ? 0 : laneCount - 1;
      spawnVehicleInLane(outer, zPos);
      if (Math.random() < 0.55) {
        const other = outer === 0 ? laneCount - 1 : 0;
        spawnVehicleInLane(other, zPos - (4 + Math.random() * 14));
      }
      return;
    }

    candidateLanes.length = 0;
    for (let l = 0; l < laneCount; l++) {
      const clear = isLaneClearAt(l, zPos, maxHalfLen);
      laneOpenFlags[l] = clear;
      if (clear) {
        candidateLanes.push(l);
      }
    }

    // Never spawn if fewer than 2 lanes are clear (keeps at least 1 lane always passable).
    if (candidateLanes.length < 2) {
      return false;
    }

    // During title preview, keep center lane open so traffic frames the player car cleanly.
    let openLane = candidateLanes[0];
    if (isPreviewMode && laneOpenFlags[1]) {
      openLane = 1;
    } else {
      let reachableCount = 0;
      for (let i = 0; i < candidateLanes.length; i++) {
        const l = candidateLanes[i];
        if (Math.abs(l - lastOpenLane) <= 1) {
          reachableCount += 1;
          if (Math.random() < 1 / reachableCount) {
            openLane = l;
          }
        }
      }
    }
    lastOpenLane = openLane;

    const doubleChance =
      doubleLaneChanceStart +
      speedRatio * (doubleLaneChanceMax - doubleLaneChanceStart);
    const maxToSpawn = Math.min(laneCount - 1, candidateLanes.length - 1);
    const targetCount = maxToSpawn >= 2 && Math.random() < doubleChance ? 2 : 1;

    laneOrder[0] = 0;
    laneOrder[1] = 1;
    laneOrder[2] = 2;
    for (let i = laneOrder.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = laneOrder[i];
      laneOrder[i] = laneOrder[j];
      laneOrder[j] = tmp;
    }

    let spawned = 0;
    for (let i = 0; i < laneOrder.length && spawned < targetCount; i++) {
      const lane = laneOrder[i];
      if (lane === openLane || !laneOpenFlags[lane]) continue;

      const jitterZ = spawned === 0 ? 0 : (Math.random() - 0.5) * 6.5;
      if (spawnVehicleInLane(lane, zPos + jitterZ)) {
        spawned += 1;
      }
    }

    return spawned > 0;
  }

  function scheduleNextWaveGap() {
    const speedRatio = getSpeedRatio();
    const scale = 1 + speedRatio * 0.35;
    nextWaveGap =
      (minWaveSpacing + Math.random() * (maxWaveSpacing - minWaveSpacing)) * scale;
  }

  function seedInitialTraffic(previewMode = false) {
    isPreviewMode = previewMode;
    spawnWave(-78);
    spawnWave(-136);
    spawnWave(-192);
    scheduleNextWaveGap();
  }

  function deactivateVehicle(v) {
    v.active = false;
    v.group.visible = false;
    v.group.rotation.set(0, 0, 0);
    v.crashVx = 0;
    v.crashVz = 0;
    v.crashYaw = 0;
    v.crashYawRate = 0;
    v.crashRoll = 0;
    v.crashPitch = 0;
    v.crashRollVel = 0;
    v.crashPitchVel = 0;
    if (v.debugHelper) {
      v.debugHelper.visible = false;
    }
    activeCount -= 1;
  }

  const INNER_GUARDRAIL_X =
    ROAD_WIDTH / 2 + ROAD_CONFIG.guardrailOffset - ROAD_CONFIG.guardrailBeamDepth / 2;
  const MAX_VEHICLE_CRASH_YAW = 1.65; // ~95 deg realistic spinout on heavy impact

  function clampVehicleGuardrail(v) {
    const maxX = INNER_GUARDRAIL_X - v.halfWidth - 0.1;
    let railHitSide = 0;
    if (v.x > maxX) {
      v.x = maxX;
      if (v.crashVx > 0.6) {
        v.crashVx = -v.crashVx * 0.36;
        v.crashYawRate *= 0.68;
        railHitSide = 1;
      } else if (v.crashVx > 0) {
        v.crashVx = 0;
      }
    } else if (v.x < -maxX) {
      v.x = -maxX;
      if (v.crashVx < -0.6) {
        v.crashVx = -v.crashVx * 0.36;
        v.crashYawRate *= 0.68;
        railHitSide = -1;
      } else if (v.crashVx < 0) {
        v.crashVx = 0;
      }
    }
    return railHitSide;
  }

  function applyVehicleCrashImpulse(
    v,
    impulseVx,
    impulseVz,
    impulseYawRate,
    pushX = 0,
    pushZ = 0,
    rollJolt = 0,
    pitchJolt = 0
  ) {
    v.x += pushX;
    v.z += pushZ;
    v.crashVx = THREE.MathUtils.clamp(impulseVx, -22, 22);
    v.crashVz = THREE.MathUtils.clamp(impulseVz, -42, 42);
    v.crashYawRate = THREE.MathUtils.clamp(impulseYawRate, -5.5, 5.5);
    v.crashRollVel = THREE.MathUtils.clamp(v.crashRollVel + rollJolt, -4.5, 4.5);
    v.crashPitchVel = THREE.MathUtils.clamp(v.crashPitchVel + pitchJolt, -3.5, 3.5);
    clampVehicleGuardrail(v);
    v.group.position.set(v.x, 0, v.z);
    getBounds(v, v.bounds);
  }

  function nudgeVehicleCrash(v, pushX, pushZ, addVx = 0, addVz = 0, addYawRate = 0) {
    v.x += pushX;
    v.z += pushZ;
    v.crashVx = THREE.MathUtils.clamp(v.crashVx + addVx, -22, 22);
    v.crashVz = THREE.MathUtils.clamp(v.crashVz + addVz, -42, 42);
    if (addYawRate) {
      v.crashYawRate = THREE.MathUtils.clamp(v.crashYawRate + addYawRate, -5.5, 5.5);
    }
    clampVehicleGuardrail(v);
    v.group.position.set(v.x, 0, v.z);
    getBounds(v, v.bounds);
  }

  function updateCrash(dt, roadCarrySpeed = 0, _primaryHit = null, onRailScrape = null) {
    const latDamp = Math.exp(-2.1 * dt);
    const lonDamp = Math.exp(-1.55 * dt);
    const yawDamp = Math.exp(-1.85 * dt);
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active) continue;

      v.crashVx *= latDamp;
      v.crashVz *= lonDamp;
      v.crashYawRate *= yawDamp;

      v.x += v.crashVx * dt;
      // Allow violently launched traffic cars to rocket forward (-Z) under drag!
      const baseRelZ = roadCarrySpeed - v.currentOwnSpeed;
      v.z += (baseRelZ + v.crashVz) * dt;

      v.crashYaw += v.crashYawRate * dt;
      if (v.crashYaw > MAX_VEHICLE_CRASH_YAW) {
        v.crashYaw = MAX_VEHICLE_CRASH_YAW;
        if (v.crashYawRate > 0) v.crashYawRate = 0;
      } else if (v.crashYaw < -MAX_VEHICLE_CRASH_YAW) {
        v.crashYaw = -MAX_VEHICLE_CRASH_YAW;
        if (v.crashYawRate < 0) v.crashYawRate = 0;
      }

      // Settle body roll/pitch rock from impact corner.
      v.crashRollVel += (-v.crashRoll * 48 - v.crashRollVel * 7.5) * dt;
      v.crashRoll = THREE.MathUtils.clamp(v.crashRoll + v.crashRollVel * dt, -0.24, 0.24);
      v.crashPitchVel += (-v.crashPitch * 42 - v.crashPitchVel * 7.2) * dt;
      v.crashPitch = THREE.MathUtils.clamp(v.crashPitch + v.crashPitchVel * dt, -0.18, 0.18);

      const railSide = clampVehicleGuardrail(v);
      if (railSide !== 0 && onRailScrape) {
        onRailScrape(v, railSide);
      }
      v.group.position.set(v.x, 0, v.z);
      v.group.rotation.set(v.crashPitch, v.crashYaw, v.crashRoll);

      if (v.debugHelper) {
        getBounds(v, v.bounds);
      }
    }
  }

  function update(dt, playerX = 0, playerZ = 0, trackStats = true, manualSpeed = null) {
    isPreviewMode = !trackStats;
    if (trackStats) {
      elapsed += dt;
      currentSpeed = manualSpeed !== null ? manualSpeed : currentSpeed;
      if (currentSpeed > scoreMinSpeed) {
        distance += currentSpeed * dt;
      }
      if (streakTimer > 0) {
        streakTimer -= dt;
        if (streakTimer <= 0) {
          streakTimer = 0;
          nearMissStreak = 0;
        }
      }
    } else {
      currentSpeed = manualSpeed !== null ? manualSpeed : previewSpeed;
    }

    let closestToSpawnEdgeZ = Infinity;

    // Step 1: Same-lane anti-clipping (trailing vehicle matches slower leader's speed).
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active) continue;

      let leaderSpeed = v.targetOwnSpeed;
      for (let j = 0; j < pool.length; j++) {
        if (i === j) continue;
        const other = pool[j];
        if (!other.active || other.laneIndex !== v.laneIndex) continue;
        if (other.z >= v.z) continue;

        const gap = v.z - v.halfLength - (other.z + other.halfLength);
        if (gap < sameLaneBrakeBuffer && other.currentOwnSpeed < leaderSpeed) {
          leaderSpeed = other.currentOwnSpeed;
        }
      }

      if (leaderSpeed < v.currentOwnSpeed) {
        v.currentOwnSpeed = leaderSpeed;
      } else if (v.currentOwnSpeed < v.targetOwnSpeed) {
        const relax = 1 - Math.exp(-2.5 * dt);
        v.currentOwnSpeed += (v.targetOwnSpeed - v.currentOwnSpeed) * relax;
      }
    }

    // Step 2: Advance active vehicles by true signed relative speed (playerSpeed - trafficSpeed).
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active) continue;

      const relativeSpeed = currentSpeed - v.currentOwnSpeed;
      v.z += relativeSpeed * dt;
      v.group.position.z = v.z;

      // Real forward wheel rotation (zero allocations; OBB/SAT proxy stays decoupled).
      const pivots = v.instance && v.instance.wheelPivots;
      if (pivots && pivots.length > 0 && Number.isFinite(dt) && Number.isFinite(v.currentOwnSpeed)) {
        const fallbackR = v.spec.wheelRadius > 0.05 ? v.spec.wheelRadius : 0.34;
        for (let p = 0; p < pivots.length; p++) {
          const wp = pivots[p];
          const r = wp.userData && wp.userData.radius > 0.05 ? wp.userData.radius : fallbackR;
          const deltaAngle = Math.min(2.5, Math.max(-2.5, (v.currentOwnSpeed * dt) / r));
          const sign = (wp.userData && wp.userData.spinSign) || -1;
          wp.rotation.x += deltaAngle * sign;
        }
      }

      const frontEdgeZ = v.z - v.halfLength;
      const rearEdgeZ = v.z + v.halfLength;

      if (frontEdgeZ < closestToSpawnEdgeZ) {
        closestToSpawnEdgeZ = frontEdgeZ;
      }

      if (trackStats && currentSpeed > scoreMinSpeed && relativeSpeed > 0) {
        const dx = Math.abs(v.x - playerX);
        const isTightGraze =
          rearEdgeZ >= playerZ - 2.4 &&
          frontEdgeZ <= playerZ + 2.4 &&
          dx <= v.halfWidth + 0.85 + nearMissGrazeMarginX;
        const isCloseDodge =
          rearEdgeZ < playerZ &&
          rearEdgeZ > playerZ - nearMissTriggerZ &&
          dx < ROAD_CONFIG.laneWidth * 0.45;

        if (!v.nearMissArmed && !v.passed && (isCloseDodge || isTightGraze)) {
          v.nearMissArmed = true;
        }

        // Trigger near-miss instantaneously as the player draws alongside the traffic car
        // (no waiting until completely past the bumper).
        if (
          v.nearMissArmed &&
          !v.nearMissCounted &&
          rearEdgeZ >= playerZ - 0.4 &&
          dx >= nearMissMinGapX
        ) {
          v.nearMissCounted = true;
          nearMissCount += 1;
          nearMissStreak = Math.min(
            SCORE_CONFIG.maxNearMissStreak,
            nearMissStreak + 1
          );
          if (nearMissStreak > maxNearMissStreak) {
            maxNearMissStreak = nearMissStreak;
          }
          streakTimer = SCORE_CONFIG.streakTimeoutSeconds;
          lastNearMissSide = v.x < playerX ? -1 : 1;
        }

        if (!v.passed && frontEdgeZ > playerZ + 2.2) {
          v.passed = true;
          passedCount += 1;
        }
      }

      if (v.debugHelper) {
        getBounds(v, v.bounds);
      }

      // Recycle both behind the camera AND far ahead into the fog when stopped/slow.
      if (frontEdgeZ > recycleZ || rearEdgeZ < rearRecycleZ) {
        deactivateVehicle(v);
      }
    }

    // Step 3: Spawn ahead waves when player is overtaking or space opens near spawnZ.
    if (
      closestToSpawnEdgeZ === Infinity ||
      closestToSpawnEdgeZ > spawnZ + nextWaveGap
    ) {
      if (currentSpeed >= 10 || activeCount < 5) {
        if (spawnWave(spawnZ)) {
          scheduleNextWaveGap();
        }
      }
    }

    // Step 4: When player is slow or stopped, spawn overtaking traffic from behind
    // in lanes clear of the player so cars visibly stream past when pulled over.
    if (trackStats && currentSpeed < 12) {
      nextRearWaveTimer -= dt;
      if (nextRearWaveTimer <= 0) {
        const lane = Math.floor(Math.random() * ROAD_CONFIG.laneCount);
        const laneX = laneIndexToX(lane);
        if (Math.abs(laneX - playerX) > 2.25) {
          spawnVehicleInLane(lane, rearSpawnZ);
        }
        nextRearWaveTimer = 1.15 + Math.random() * 1.4;
      }
    }

    return currentSpeed;
  }

  /**
   * Populates and returns a reused array of inset world-space Box3 hitboxes
   * for all currently active traffic vehicles (zero allocations).
   */
  function getActiveBounds() {
    activeBoundsBuffer.length = 0;
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active) continue;
      activeBoundsBuffer.push(getBounds(v, v.bounds));
    }
    return activeBoundsBuffer;
  }

  function getActiveVehicles() {
    activeVehiclesBuffer.length = 0;
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (!v.active) continue;
      getBounds(v, v.bounds);
      activeVehiclesBuffer.push(v);
    }
    return activeVehiclesBuffer;
  }

  function forEachActive(callback) {
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (v.active) {
        callback(v);
      }
    }
  }

  function getStats() {
    stats.speed = currentSpeed;
    stats.speedRatio = getSpeedRatio();
    stats.distance = distance;
    stats.elapsed = elapsed;
    stats.passedCount = passedCount;
    stats.nearMissCount = nearMissCount;
    stats.nearMissStreak = nearMissStreak;
    stats.maxNearMissStreak = maxNearMissStreak;
    stats.lastNearMissSide = lastNearMissSide;
    stats.activeCount = activeCount;
    return stats;
  }

  function setDebugHitboxesVisible(visible) {
    const show = Boolean(visible);
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      if (show && !v.debugHelper) {
        v.debugHelper = new THREE.Box3Helper(
          v.bounds,
          v.spec.category === 'heavy' ? 0xffaa00 : 0x38bdf8
        );
        v.debugHelper.visible = v.active;
        scene.add(v.debugHelper);
      }
      if (v.debugHelper) {
        v.debugHelper.visible = show && v.active;
        if (show && v.active) {
          getBounds(v, v.bounds);
        }
      }
    }
  }

  function setCenterLaneBlocked(blocked) {
    blockCenterLane = Boolean(blocked);
  }

  function reset(previewMode = false) {
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      v.active = false;
      v.group.visible = false;
      v.group.rotation.set(0, 0, 0);
      v.crashVx = 0;
      v.crashVz = 0;
      v.crashYaw = 0;
      v.crashYawRate = 0;
      v.crashRoll = 0;
      v.crashPitch = 0;
      v.crashRollVel = 0;
      v.crashPitchVel = 0;
      if (v.debugHelper) v.debugHelper.visible = false;
    }
    activeCount = 0;
    currentSpeed = previewMode ? previewSpeed : SPEED_CONFIG.startSpeed;
    elapsed = 0;
    distance = 0;
    passedCount = 0;
    nearMissCount = 0;
    nearMissStreak = 0;
    maxNearMissStreak = 0;
    streakTimer = 0;
    lastNearMissSide = 0;
    lastOpenLane = 1;
    nextRearWaveTimer = 1.4;
    seedInitialTraffic(previewMode);
  }

  function dispose() {
    for (let i = 0; i < pool.length; i++) {
      const v = pool[i];
      scene.remove(v.group);
      if (v.debugHelper) {
        scene.remove(v.debugHelper);
        v.debugHelper.geometry.dispose();
        v.debugHelper.material.dispose();
      }
    }
    registry.dispose();
  }

  function setAmbientDarkness(darkness) {
    if (typeof registry?.setAmbientDarkness === 'function') {
      registry.setAmbientDarkness(darkness);
    }
  }

  function preloadModels() {
    if (typeof registry?.preloadTrafficModels !== 'function') return;
    try {
      registry.preloadTrafficModels();
    } catch (err) {
      console.error('[traffic] preloadTrafficModels failed; keeping procedural meshes:', err?.message || err, err?.stack || '');
    }
  }

  seedInitialTraffic(true);

  return {
    pool,
    carPool,
    heavyPool,
    update,
    setAmbientDarkness,
    preloadModels,
    getSpeed: () => currentSpeed,
    getSpeedRatio,
    getStats,
    getBounds,
    getActiveBounds,
    getActiveVehicles,
    applyVehicleCrashImpulse,
    nudgeVehicleCrash,
    updateCrash,
    setDebugHitboxesVisible,
    setCenterLaneBlocked,
    forEachActive,
    reset,
    dispose,
  };
}
