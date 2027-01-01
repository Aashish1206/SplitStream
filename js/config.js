/**
 * Core configuration constants for SplitStream 3D.
 */

// Toggle true to render wireframe Box3Helper outlines around player & active traffic hitboxes.
export const DEBUG_HITBOXES = false;

export const SIMULATION_CONFIG = Object.freeze({
  fixedDt: 1 / 60, // fixed 60 Hz physics step for identical feel across 60/120/144 Hz
  maxFrameDt: 0.05, // clamp frame spike delta before accumulating
  maxSubSteps: 4, // cap catch-up steps per frame to avoid spiral of death
});

export const ROAD_CONFIG = Object.freeze({
  laneCount: 3,
  laneWidth: 3.6, // real-world standard highway lane width (m)
  shoulderWidth: 0.56, // tight ~0.56m outer shoulder so cars cannot squeeze past lane 3 heavy traffic
  vergeWidth: 4.5,
  segmentLength: 42, // exact 4x multiple of 10.5m stripe pitch (3.0m dash + 7.5m gap)
  segmentCount: 16, // 672m total highway length (~248m rear buffer + ~382m forward fog span)
  baseSpeed: 28, // world units (meters) per second
  dashesPerSegment: 4,
  dashLengthRatio: 3.0 / 10.5, // ~3.0m dash, ~7.5m gap
  laneDividerWidth: 0.15,
  shoulderLineWidth: 0.14,
  guardrailOffset: 0.24, // tight offset outside outer asphalt edge (single source of truth)
  guardrailHeight: 0.62,
  guardrailBeamHeight: 0.26,
  guardrailBeamDepth: 0.14,
  guardrailBeamCenterY: 0.46,
  guardrailPostWidth: 0.12,
  guardrailPostDepth: 0.12,
  guardrailPostsPerSegment: 7, // exact 6m uniform spacing across 42m segments
  lightPoleExtraOffset: 0.72, // distance outside guardrail centerline
  lightPoleHeight: 10.2, // realistic ~9.5-11m highway lamppost height
  lightArmReach: 2.65, // inward cantilever over the shoulder
});

export const ROAD_WIDTH =
  ROAD_CONFIG.laneCount * ROAD_CONFIG.laneWidth +
  ROAD_CONFIG.shoulderWidth * 2;

export const TOTAL_ROAD_LENGTH =
  ROAD_CONFIG.segmentLength * ROAD_CONFIG.segmentCount;

export const COLORS = Object.freeze({
  // Deep midnight slate-blue night atmosphere (avoids flat pitch-black void).
  sky: 0x0b1220,
  skyTop: '#070b14',
  skyHorizon: '#1a2740',
  fog: 0x0e1728,
  // Higher-contrast dark slate asphalt & markings.
  asphalt: '#242a36',
  asphaltGrainDark: '#1b202b',
  asphaltGrainLight: '#323a4a',
  tireTrack: 'rgba(10, 14, 22, 0.36)',
  verge: 0x0c1320,
  laneDivider: '#e5ecf5',
  laneDividerEmissive: '#56647a',
  shoulderLine: '#9aa8bd',
  shoulderLineEmissive: '#313b4d',
  guardrail: 0x3b4557,
  guardrailEdge: 0x526078,
  lightPole: 0x262f40,
  lightFixtureCool: 0xd2e4ff,
  lightFixtureWarm: 0xffe2b5,
  // Balanced cool-slate night lighting for crisp vehicle separation.
  ambientSky: 0x8ea7cc,
  ambientGround: 0x1a2232,
  keyLight: 0xd2e0f4,
  rimLight: 0x728eb8,
  // Player car: unmistakable matte-black & crimson hero.
  carBody: 0x121419,
  carTrim: 0x1f242e,
  carGlass: 0x0d121a,
  carCrimson: 0xe01836,
  carTaillight: 0xff2140,
  carHeadlight: 0xeef5ff,
  carTire: 0x0d0f13,
  carRim: 0x3d4656,
  // Readable traffic vehicle color variety (passenger cars & trucks/vans).
  trafficPassengerPalette: Object.freeze([
    0xd7dee8, // pearl white
    0x98a3b3, // metallic silver
    0x4f6f94, // slate blue
    0x3f4754, // charcoal
    0x274066, // deep navy
    0x752b3c, // burgundy
    0x3c6163, // muted teal
  ]),
  trafficTruckPalette: Object.freeze([
    0xd0d7e2, // fleet white
    0xc4943a, // muted amber/yellow
    0x8b96a6, // industrial silver
    0x425b78, // slate blue
    0x3c434f, // dark charcoal
  ]),
  trafficGlass: 0x0f1622,
  trafficTaillight: 0xd83430,
  trafficHeadlight: 0xffebca,
  trafficMarker: 0xe39b32,
  trafficTire: 0x12151b,
  trafficRim: 0x5c6678,
});

export const SPEED_CONFIG = Object.freeze({
  previewSpeed: ROAD_CONFIG.baseSpeed, // live title-screen cruise speed
  startSpeed: 4, // crisp idle roll when entering playing state (m/s)
  baseSpeed: 0, // min forward speed (clamped cleanly to 0 on brake)
  maxSpeed: 69.5, // ~250 km/h top speed
  brakeDecel: 36, // progressive brake deceleration (m/s^2)
  handbrakeDecel: 22, // progressive handbrake deceleration for controllable drifts
  rollingDrag: 0.65, // realistic rolling resistance (m/s^2)
  aeroDrag: 0.00046, // quadratic air drag balancing 6th gear right near 250 km/h
  scoreMinSpeed: 0.5, // distance/score only ticks above this forward speed
});

export const DRIVETRAIN_CONFIG = Object.freeze({
  gearRatios: Object.freeze([3.62, 2.26, 1.56, 1.18, 0.94, 0.77]), // 6-speed sequential
  reverseRatio: 3.45,
  finalDrive: 3.68,
  wheelCircumference: 2 * Math.PI * 0.32, // matches PLAYER_CONFIG.wheelRadius = 0.32m
  driveForceScale: 1.02,
  idleRpm: 900,
  redlineRpm: 7400,
  upshiftRpm: 7050,
  downshiftRpm: 2650,
  limiterFloorRpm: 7160,
  shiftCutDuration: 0.11, // crisp 110ms upshift torque cut
  manualHoldSeconds: 3.5, // duration E/Q manual override stays locked before auto resumes
  rpmSmoothing: 14,
});

export const TRAFFIC_CONFIG = Object.freeze({
  carCopiesPerModel: 2, // 7 car models * 2 = 14 pooled cars
  heavyCopiesPerModel: 2, // 4 bus/truck models * 2 = 8 pooled heavy vehicles (22 total)
  spawnZ: -215, // far inside fog so vehicles emerge smoothly
  rearSpawnZ: 34, // behind the camera for vehicles overtaking a slow/stopped player
  recycleZ: 28, // safely behind the camera at z = 10.2
  rearRecycleZ: -232, // far ahead in fog when traffic drives away from a stopped player
  initialClearDistance: 28, // first wave spawns nicely ahead after start
  minWaveSpacing: 36, // base distance between wave fronts
  maxWaveSpacing: 54,
  sameLaneMinGap: 14, // bumper-to-bumper minimum gap in same lane
  sameLaneBrakeBuffer: 5.5, // distance at which trailing traffic matches a slower leader
  doubleLaneChanceStart: 0.28,
  doubleLaneChanceMax: 0.68,
  heavyChanceStart: 0.2, // probability a spawned vehicle is a bus/truck
  heavyChanceMax: 0.34,
  nearMissTriggerZ: 18, // ahead of player where dodging out of lane arms a near miss
  nearMissMinGapX: 1.5, // must be clearly separated when passing (not overlapping)
  nearMissGrazeMarginX: 0.95, // extra lateral cushion for close high-speed fly-by near misses
});

export const CAMERA_CONFIG = Object.freeze({
  fov: 58,
  maxFovBoost: 6, // restrained speed pull: chase 58 -> 64 deg, low 54 -> 60 deg
  near: 0.4,
  far: 420, // locked tightly past fog cutoff & 395-radius 360° sky dome
  position: Object.freeze({ x: 0, y: 4.4, z: 10.6 }),
  lookAt: Object.freeze({ x: 0, y: 0.8, z: -38 }),
  followFactor: 0.88, // subtle GTA-style lateral tracking behind the player car
  lookAtFollowFactor: 0.82,
  followDamping: 5.4,
  // Calm, damped longitudinal pull-back / braking push-in spring.
  lagAccelFactor: 0.115,
  lagThrottleBoost: 0.78, // steady high-gear climbs keep camera pulled back subtly
  lagMaxPullBack: 1.75, // readable stretch away from lens without snapping
  lagMaxPushIn: -0.85, // gentle nudge closer under heavy braking
  lagSpringStiffness: 12.5,
  lagSpringDamping: 8.6,
  // Subtle heading/drift camera bias (calm corridor-aligned follow).
  chaseHeadingSwingFactor: 0.18,
  chaseDriftSwingFactor: 0.1,
  chaseSwingDamping: 3.4,
  driftLagXFactor: 0.44,
  driftLagXDamping: 3.5,
  // Restrained lateral banking roll during lane changes (rad).
  bankHeadingFactor: 0.055,
  bankDriftFactor: 0.03,
  maxBankRad: 0.02,
  // Maximum camera position change per second (prevents frame-to-frame snaps).
  maxCamSpeedX: 16,
  maxCamSpeedY: 9,
  maxCamSpeedZ: 15,
  // Free orbit & zoom settings (minimum radial distance keeps car hood/roof safely clear).
  orbitSensitivity: 0.0055,
  zoomSensitivity: 0.006,
  minZoom: 5.1,
  minOrbitDist: 5.1, // >= 1.15 * 4.4m car length so orbiting never clips the hood
  maxZoom: 19.5,
  minPitch: 0.06,
  maxPitch: 1.05,
  minHeight: 1.1, // safe roadY + 1.1m floor clamp
  frontalRoofClearanceY: 0.58, // lifts orbit target above ~1.38m roof plane when cos(yaw) < 0
  autoRecenterDelay: 2.2, // seconds after releasing mouse while moving forward
  recenterDamping: 3.8,
  titleOrbit: Object.freeze({
    distance: 6.4,
    pitch: 0.24,
    yawBase: 0.62, // three-quarter front-side hero angle so parked car sits clearly in frame
    yawAmp: 0.26,
    yawSpeed: 0.24,
    pivotOffsetX: -1.1, // gently nudges car slightly right of left-anchored glass menu
    pivotY: 0.72,
  }),
  modes: Object.freeze([
    Object.freeze({
      id: 'chase',
      label: 'CHASE',
      fov: 58,
      distance: 10.6,
      height: 4.2,
      lookAheadZ: -36,
      lookAtY: 0.9,
      followFactor: 0.88,
      lookAtFollowFactor: 0.82,
    }),
    Object.freeze({
      id: 'low',
      label: 'LOW CHASE',
      fov: 55,
      distance: 5.85,
      height: 1.88,
      lookAheadZ: -37,
      lookAtY: 0.88,
      followFactor: 0.9,
      lookAtFollowFactor: 0.85,
      lagScale: 1.0,
    }),
    Object.freeze({
      id: 'hood',
      label: 'HOOD CAM',
      fov: 64,
      distance: 0,
      height: 1.44,
      zOffset: -1.1,
      lookAheadZ: -46,
      lookAtY: 0.95,
      followFactor: 1.0,
      lookAtFollowFactor: 1.0,
    }),
  ]),
});

export const PLAYER_CONFIG = Object.freeze({
  startLane: 1, // initial spawn center (lane 1 = center of highway)
  zPosition: 0,
  // Kinematic bicycle steering model (L = 2.66m matches front z=-1.32 / rear z=+1.34 axles).
  wheelbase: 2.66,
  maxWheelSteerAngle: 0.42, // ~24 deg full lock at low speed / parked
  steerSpeedScale: 14, // smoothly tapers max physical steering lock as speed rises
  steerInputRate: 2.6, // rad/s front-wheel turn-in rate
  wheelCenterBase: 5.5, // base self-centering rate when steering released (1/s)
  wheelCenterSpeedGain: 0.24, // faster caster snap-back at highway speeds
  // True vehicle heading clamp & natural highway caster alignment.
  maxHeading: 0.38, // ~21.8 deg max yaw relative to -Z corridor
  headingAlignBase: 1.6, // gentle straightening torque when steering released (1/s)
  headingAlignSpeedGain: 0.08,
  // Inner guardrail clearance margin so outer tires kiss/scrape the rail cleanly.
  guardrailMargin: 0.06,
  guardrailScrapeDrag: 6.8, // friction bleed (m/s^2) at full scrape intensity
  scrapeDamageAccumRate: 0.24, // persistent light scuff buildup per second of heavy rail contact
  scrapeDamageMaxDrag: 2.2, // subtle persistent drag penalty (m/s^2) at full scuff
  scrapeDamageMaxSpeedLoss: 0.065, // up to ~6.5% top-speed loss from scuffed bodywork (zero steering pull)
  // Handbrake rear-slip drift tuning.
  driftMinSpeed: 10,
  driftMinSteerAngle: 0.03,
  maxDriftAngle: 0.42, // ~24 deg controllable rear slip
  driftSpringStiffness: 34,
  driftSpringDamping: 11.8, // gentle snap-back without oscillating
  driftGain: 1.45,
  // Stiff supercar outward body roll (~2.4 deg max, zero lean when parked).
  rollAccelFactor: 0.0022, // ~50% stiffer roll intensity (radians per m/s^2)
  maxRoll: 0.042, // ~2.4 deg tight supercar cap (±0.032-0.045 rad)
  rollSpringStiffness: 220, // crisp planted response on crash jolts
  rollSpringDamping: 26, // critically damped fast settle
  rollSquatFactor: 0.08, // subtle vertical compression on hard cornering
  // Longitudinal pitch squat (throttle lift) and dive (braking dip).
  pitchAccelFactor: 0.0016, // radians per (m/s^2)
  maxPitchLift: 0.04, // positive rotation.x lifts front nose (-Z)
  maxPitchDive: 0.062, // negative rotation.x dips front nose (-Z)
  pitchDamping: 11,
  // Brake / running light intensity tuning.
  brakeLightAutoDecel: -9, // sharp coast deceleration triggers brief brake glow
  brakeLightDamping: 18,
  wheelRadius: 0.32,
  wheelWidth: 0.26,
  mass: 1420, // realistic curb mass (kg) for momentum-based collision impulses
  // Touch controls: drag past deadzone scrubs continuously; holding a half accelerates.
  dragDeadzonePx: 10,
  touchScrubRange: 1.15, // screen-width drag maps to 1.15x full road steering range
  dragFollowDamping: 22,
  // Real-world metric footprint matching rendered fenders/bumpers.
  dimensions: Object.freeze({ width: 1.82, height: 1.38, length: 4.4 }),
  outerHalfWidth: 0.96, // wheel center 0.83 + half tire 0.13
  // Tight inset so collisions match the actual visual body cleanly.
  hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.08 }),
});

export const INNER_GUARDRAIL_X =
  ROAD_WIDTH / 2 +
  ROAD_CONFIG.guardrailOffset -
  ROAD_CONFIG.guardrailBeamDepth / 2;

/**
 * Maximum horizontal offset keeping outer wheels cleanly inside the guardrails.
 */
export const PLAYER_MAX_OFFSET_X =
  INNER_GUARDRAIL_X -
  PLAYER_CONFIG.outerHalfWidth -
  PLAYER_CONFIG.guardrailMargin;

/**
 * Converts a 0-based lane index to its world-space X center coordinate.
 */
export function laneIndexToX(laneIndex) {
  const centerIndex = (ROAD_CONFIG.laneCount - 1) / 2;
  return (laneIndex - centerIndex) * ROAD_CONFIG.laneWidth;
}

export const GRAPHICS_PRESETS = Object.freeze({
  low: Object.freeze({
    name: 'low',
    maxPixelRatio: 1,
    antialias: false,
    fogDensity: 0.0108,
    textureWidth: 512,
    textureHeight: 512,
    anisotropy: 2,
    useStandardMaterial: false,
    lightPolesPerSegment: 0,
    lightHalos: false,
    lightGroundPools: false,
  }),
  medium: Object.freeze({
    name: 'medium',
    maxPixelRatio: 1.5,
    antialias: true,
    fogDensity: 0.0102,
    textureWidth: 512,
    textureHeight: 1024,
    anisotropy: 4,
    useStandardMaterial: true,
    lightPolesPerSegment: 1,
    lightHalos: true,
    lightGroundPools: false,
  }),
  high: Object.freeze({
    name: 'high',
    maxPixelRatio: 2,
    antialias: true,
    fogDensity: 0.0096,
    textureWidth: 1024,
    textureHeight: 1024,
    anisotropy: 8,
    useStandardMaterial: true,
    lightPolesPerSegment: 2,
    lightHalos: true,
    lightGroundPools: true,
  }),
});

export const SCORE_CONFIG = Object.freeze({
  pointsPerMeter: 1,
  pointsPerPass: 25,
  pointsPerNearMiss: 500,
  speedToKmh: 3.6,
  maxNearMissStreak: 4,
  streakTimeoutSeconds: 8.5,
});

export const BIOME_CONFIG = Object.freeze({
  citySegmentLength: 800, // meters of dense urban corridor
  desertSegmentLength: 800, // meters of open desert corridor
  transitionLength: 120, // smooth transition buffer
});

export const ENVIRONMENT_CONFIG = Object.freeze({
  // Full Day -> Dusk -> Night -> Dawn loop duration in AUTO mode (seconds).
  dayCycleSeconds: 180,
  // Start at crisp late Dusk / early Night for signature atmosphere on load.
  initialTimeOfDay: 0.72,
  // City <-> Rural Desert biome cycle distance (meters) — calm, unhurried 3.6km loop.
  biomeSpanMeters: 1800,
  biomeBlendMeters: 360,
  modes: Object.freeze(['auto', 'day', 'dusk', 'night']),
  // Fixed target phase values when a mode is manually selected (0=midnight, 0.25=dawn, 0.5=noon, 0.75=dusk).
  fixedPhase: Object.freeze({
    day: 0.46,
    dusk: 0.74,
    night: 0.96,
  }),
});

export const EFFECTS_CONFIG = Object.freeze({
  crashDuration: 2.2, // seconds in cinematic crashing state before Game Over overlay appears
  crashSkipAfter: 0.8, // allow press-any-key / click skip after 0.8s
  crashEarlySettleSpeed: 6 / 3.6, // early settle when player speed drops below 6 km/h (~1.67 m/s)
  hitstopDuration: 0.07, // 70ms impact hit-stop at simTimeScale = 0.15
  hitstopTimeScale: 0.15,
  crashRestitution: 0.4, // inelastic 2D impulse restitution (~0.35-0.45)
  crashFriction: 2.6, // sliding road friction during post-impact skid
  crashShakeIntensity: 0.58,
  crashShakeDuration: 0.65,
  speedLinesStart: 0.56, // ~140 km/h smooth peripheral streak fade-in
  vignetteStart: 0.72, // ~180 km/h subtle radial edge vignette deepens to 250 km/h
});

export const CAR_MODELS = Object.freeze([
  Object.freeze({
    file: 'italia.glb',
    label: 'ITALIA',
    taillightPos: Object.freeze({ x: 0.678, y: 1.128, z: 1.902 }),
    taillightSize: Object.freeze({ w: 0.22, h: 0.16 }),
    rearWheel: Object.freeze({ x: 0.74, z: 0.82 }),
  }),
  Object.freeze({
    file: 'ghini.glb',
    label: 'GHINI',
    taillightPos: Object.freeze({ x: 0.549, y: 1.214, z: 2.077 }),
    taillightSize: Object.freeze({ w: 0.36, h: 0.17 }),
    rearWheel: Object.freeze({ x: 0.68, z: 0.61 }),
  }),
  Object.freeze({
    file: 'fenyr.glb',
    label: 'FENYR',
    taillightPos: Object.freeze({ x: 0.615, y: 1.234, z: 2.142 }),
    taillightSize: Object.freeze({ w: 0.42, h: 0.22 }),
    rearWheel: Object.freeze({ x: 0.78, z: 1.21 }),
  }),
  Object.freeze({
    file: 'kamaro.glb',
    label: 'KAMARO',
    taillightPos: Object.freeze({ x: 0.472, y: 1.2, z: 2.168 }),
    taillightSize: Object.freeze({ w: 0.34, h: 0.17 }),
    rearWheel: Object.freeze({ x: 0.71, z: 0.82 }),
  }),
  Object.freeze({
    file: 'rally.glb',
    label: 'RALLY',
    taillightPos: Object.freeze({ x: 0.642, y: 1.708, z: 1.831 }),
    taillightSize: Object.freeze({ w: 0.28, h: 0.22 }),
    rearWheel: Object.freeze({ x: 0.76, z: 0.86 }),
  }),
  // Temporary test car slot — remove this entry (and assets/cars/elva.glb) when done testing.
  Object.freeze({
    file: 'elva.glb',
    label: 'ELVA',
    temporary: true,
    taillightPos: Object.freeze({ x: 0.62, y: 1.08, z: 2.04 }),
    taillightSize: Object.freeze({ w: 0.34, h: 0.14 }),
    rearWheel: Object.freeze({ x: 0.78, z: 1.24 }),
  }),
]);

export const DEFAULT_CAR_FILE = 'italia.glb';

/**
 * Single source of truth for per-car performance, gearbox, and engine synth tuning.
 * Keyed by each garage car ID (filename).
 */
export const CAR_SPECS = Object.freeze({
  'rally.glb': Object.freeze({
    topSpeedKmh: 185, // Hatchback: slowest, gentle acceleration, light modest I4
    accelScale: 0.72,
    shiftTimeMs: 175,
    redlineRpm: 6600,
    engineType: 'i4',
    basePitchHz: 66,
    blipGain: 0.56,
    crackleChance: 0.3,
    massScale: 0.92,
    turnRate: 1.02,
    lateralGrip: 0.9,
    bodyRoll: 1.08,
    brakeScale: 0.92,
  }),
  'kamaro.glb': Object.freeze({
    topSpeedKmh: 245, // Heavy classic 1970s/80s V8 muscle: raw raspy rumble, lazy heavy lean
    accelScale: 1.06,
    shiftTimeMs: 158,
    redlineRpm: 6800,
    engineType: 'v8_muscle',
    basePitchHz: 40,
    blipGain: 1.04,
    crackleChance: 0.74,
    massScale: 1.45,
    turnRate: 0.72,
    lateralGrip: 0.8,
    bodyRoll: 1.55,
    brakeScale: 0.84,
  }),
  'ghini.glb': Object.freeze({
    topSpeedKmh: 268, // Mid-Engine V6: crisp raspy mid-range bark, balanced & agile
    accelScale: 1.08,
    shiftTimeMs: 120,
    redlineRpm: 7800,
    engineType: 'v6',
    basePitchHz: 62,
    blipGain: 0.98,
    crackleChance: 0.76,
    massScale: 1.0,
    turnRate: 1.06,
    lateralGrip: 1.02,
    bodyRoll: 0.95,
    brakeScale: 1.04,
  }),
  'italia.glb': Object.freeze({
    topSpeedKmh: 325, // Flat-Plane V8 Sport: sharp metallic howl, razor-sharp & planted
    accelScale: 1.28,
    shiftTimeMs: 92,
    redlineRpm: 9000,
    engineType: 'v8_na',
    basePitchHz: 70,
    blipGain: 1.2,
    crackleChance: 0.92,
    massScale: 0.94,
    turnRate: 1.16,
    lateralGrip: 1.12,
    bodyRoll: 0.78,
    brakeScale: 1.14,
  }),
  'fenyr.glb': Object.freeze({
    topSpeedKmh: 338, // Aggressive high-rev twin-turbo V8: pressurized growl + higher-pitch scream
    accelScale: 1.42,
    shiftTimeMs: 85,
    redlineRpm: 8800,
    engineType: 'v8_tt',
    basePitchHz: 66,
    blipGain: 1.3,
    crackleChance: 0.98,
    massScale: 1.02,
    turnRate: 1.12,
    lateralGrip: 1.14,
    bodyRoll: 0.74,
    brakeScale: 1.16,
  }),
  'elva.glb': Object.freeze({
    topSpeedKmh: 332, // Featherweight open-cockpit V12 dart: true Italian V12 scream
    accelScale: 1.28,
    shiftTimeMs: 86,
    redlineRpm: 9400,
    engineType: 'v12',
    basePitchHz: 68,
    blipGain: 1.26,
    crackleChance: 0.95,
    massScale: 0.86,
    turnRate: 1.22,
    lateralGrip: 1.16,
    bodyRoll: 0.68,
    brakeScale: 1.18,
  }),
});

export function getCarSpec(carFile) {
  return CAR_SPECS[carFile] || CAR_SPECS[DEFAULT_CAR_FILE];
}

export const PAINT_COLORS = Object.freeze([
  Object.freeze({ hex: '#111318', label: 'Obsidian Black' }),
  Object.freeze({ hex: '#f2f4f8', label: 'Pearl White' }),
  Object.freeze({ hex: '#1a56db', label: 'Sapphire Blue' }),
  Object.freeze({ hex: '#f5b800', label: 'Racing Yellow' }),
  Object.freeze({ hex: '#dc2626', label: 'Crimson Red' }),
]);

export const DEFAULT_PAINT_COLOR = '#dc2626';

export const STORAGE_KEYS = Object.freeze({
  bestScore: 'splitstream_3d_best_score',
  playerName: 'splitstream_3d_player_name',
  selectedCar: 'splitstream_3d_selected_car',
  selectedColor: 'splitstream_3d_selected_color',
  graphicsTier: 'splitstream_3d_graphics_tier',
  muted: 'splitstream_3d_muted',
  masterVolume: 'splitstream_3d_master_volume',
  timeOfDay: 'splitstream_3d_time_of_day',
});

export const AUDIO_CONFIG = Object.freeze({
  masterVolume: 0.78,
  engineBaseFreq: 38, // deep smooth sub rumble
  engineTopFreq: 86,
  engineIdleGain: 0.025,
  engineMinGain: 0.055,
  engineMaxGain: 0.1,
  windMinGain: 0.018,
  windMaxGain: 0.068,
});

export const DEFAULT_PRESET = 'high';

export function getPreset(name = DEFAULT_PRESET) {
  return GRAPHICS_PRESETS[name] || GRAPHICS_PRESETS[DEFAULT_PRESET];
}
