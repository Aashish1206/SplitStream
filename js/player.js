import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import {
  CAR_MODELS,
  COLORS,
  DEBUG_HITBOXES,
  DEFAULT_CAR_FILE,
  DEFAULT_PAINT_COLOR,
  DRIVETRAIN_CONFIG,
  PLAYER_CONFIG,
  PLAYER_MAX_OFFSET_X,
  ROAD_CONFIG,
  SPEED_CONFIG,
  getCarSpec,
  laneIndexToX,
} from './config.js';

const SKIP_TINT_NAME_RE = /wheel|tire|tyre|rim|glass|window|windshield|light|lamp|interior|seat|dash|brake|caliper/i;

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) * 0.5;
  if (max === min) return [0, 0, l];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  let h = 0;
  if (max === rn) h = (gn - bn) / d + (gn < bn ? 6 : 0);
  else if (max === gn) h = (bn - rn) / d + 2;
  else h = (rn - gn) / d + 4;
  return [h * 60, s, l];
}

function hslToRgb(h, s, l) {
  const hn = (((h % 360) + 360) % 360) / 360;
  if (s <= 0.001) {
    const v = Math.round(Math.max(0, Math.min(1, l)) * 255);
    return [v, v, v];
  }
  const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
  const p = 2 * l - q;
  const hue2rgb = (t) => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };
  return [
    Math.round(hue2rgb(hn + 1 / 3) * 255),
    Math.round(hue2rgb(hn) * 255),
    Math.round(hue2rgb(hn - 1 / 3) * 255),
  ];
}

function hueDistanceDeg(a, b) {
  const d = Math.abs(a - b) % 360;
  return d > 180 ? 360 - d : d;
}

/**
 * Inspects a body mesh's material texture palette to find a dominant saturated
 * car-paint hue cluster without touching neutral dark trim, grilles, tires, or glass.
 */
function analyzePaintPalette(bodyMeshes) {
  let candidateMat = null;
  let candidateMesh = null;
  for (let i = 0; i < bodyMeshes.length; i++) {
    const m = bodyMeshes[i];
    const mat = m.material;
    if (!mat || !mat.map || !mat.map.image) continue;
    const mName = String(mat.name || '');
    if (SKIP_TINT_NAME_RE.test(mName)) continue;
    if (mName.toLowerCase().includes('metallic') || !candidateMat) {
      candidateMat = mat;
      candidateMesh = m;
    }
  }
  if (!candidateMat || !candidateMesh) {
    return { tintSupported: false, tintNote: 'Factory finish' };
  }

  const img = candidateMat.map.image;
  const w = img.naturalWidth || img.width;
  const h = img.naturalHeight || img.height;
  if (!w || !h) {
    return { tintSupported: false, tintNote: 'Factory finish' };
  }

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  try {
    ctx.drawImage(img, 0, 0, w, h);
    const imgData = ctx.getImageData(0, 0, w, h);
    const data = imgData.data;

    // Sample body mesh UVs to detect dominant saturated paint hue (12-degree buckets).
    const uvAttr = candidateMesh.geometry && candidateMesh.geometry.attributes
      ? candidateMesh.geometry.attributes.uv
      : null;
    if (!uvAttr || uvAttr.count === 0) {
      return { tintSupported: false, tintNote: 'Factory finish' };
    }

    const bins = new Int32Array(30);
    let total = 0;
    let satCount = 0;
    const step = Math.max(1, Math.floor(uvAttr.count / 900));
    const flipY = candidateMat.map.flipY;

    for (let i = 0; i < uvAttr.count; i += step) {
      const u = ((uvAttr.getX(i) % 1) + 1) % 1;
      const vRaw = ((uvAttr.getY(i) % 1) + 1) % 1;
      const v = flipY ? 1 - vRaw : vRaw;
      const px = Math.min(w - 1, Math.max(0, Math.floor(u * w)));
      const py = Math.min(h - 1, Math.max(0, Math.floor(v * h)));
      const off = (py * w + px) * 4;
      const [hue, sat, lig] = rgbToHsl(data[off], data[off + 1], data[off + 2]);
      total += 1;
      if (sat > 0.36 && lig > 0.14 && lig < 0.88) {
        satCount += 1;
        bins[Math.floor(hue / 12) % 30] += 1;
      }
    }

    let bestBin = -1;
    let bestCount = 0;
    for (let b = 0; b < 30; b++) {
      if (bins[b] > bestCount) {
        bestCount = bins[b];
        bestBin = b;
      }
    }

    if (bestBin < 0 || total === 0 || bestCount / total < 0.1) {
      // Monochrome/combined palette (e.g. ghini.glb / coupe.glb) — keep factory finish cleanly.
      return { tintSupported: false, tintNote: 'Factory finish' };
    }

    return {
      tintSupported: true,
      tintNote: '',
      basePixels: new Uint8ClampedArray(data),
      width: w,
      height: h,
      dominantHue: bestBin * 12 + 6,
      sourceTex: candidateMat.map,
    };
  } catch {
    return { tintSupported: false, tintNote: 'Factory finish' };
  }
}

/**
 * Generates a recolored CanvasTexture keeping all non-paint trim/tires/greys intact.
 */
function buildTintedPaletteTexture(paletteInfo, targetHex) {
  const c = new THREE.Color(targetHex);
  const [tHue, tSat, tLig] = rgbToHsl(
    Math.round(c.r * 255),
    Math.round(c.g * 255),
    Math.round(c.b * 255)
  );

  const canvas = document.createElement('canvas');
  canvas.width = paletteInfo.width;
  canvas.height = paletteInfo.height;
  const ctx = canvas.getContext('2d');
  const outImg = ctx.createImageData(paletteInfo.width, paletteInfo.height);
  const src = paletteInfo.basePixels;
  const dst = outImg.data;
  const domHue = paletteInfo.dominantHue;

  for (let i = 0; i < src.length; i += 4) {
    const r = src[i];
    const g = src[i + 1];
    const b = src[i + 2];
    const a = src[i + 3];
    const [hue, sat, lig] = rgbToHsl(r, g, b);

    if (sat > 0.28 && lig > 0.12 && lig < 0.9 && hueDistanceDeg(hue, domHue) <= 38) {
      // Preserve relative shading contrast while mapping into the selected swatch color.
      // Keep deep obsidian dark enough to look rich while glossy clearcoat catches highlights.
      const shadeScale = Math.max(0.28, Math.min(1.42, lig / 0.52));
      const minL = tLig < 0.14 ? 0.085 : 0.06;
      const newL = Math.max(minL, Math.min(0.94, tLig * shadeScale));
      const newS = tSat < 0.14 ? tSat : Math.max(0.18, Math.min(0.96, tSat * (0.76 + sat * 0.34)));
      const [nr, ng, nb] = hslToRgb(tHue, newS, newL);
      dst[i] = nr;
      dst[i + 1] = ng;
      dst[i + 2] = nb;
    } else {
      dst[i] = r;
      dst[i + 1] = g;
      dst[i + 2] = b;
    }
    dst[i + 3] = a;
  }

  ctx.putImageData(outImg, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.flipY = paletteInfo.sourceTex.flipY;
  tex.colorSpace = paletteInfo.sourceTex.colorSpace || THREE.SRGBColorSpace;
  tex.wrapS = paletteInfo.sourceTex.wrapS;
  tex.wrapT = paletteInfo.sourceTex.wrapT;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Normalized engine torque curve: brisk midrange pull with natural redline taper.
 */
function evalTorqueCurve(rpmRatio) {
  const t = Math.max(0, Math.min(1, rpmRatio));
  if (t < 0.25) {
    return 0.58 + (t / 0.25) * 0.24; // 0.58 -> 0.82
  }
  if (t < 0.62) {
    return 0.82 + ((t - 0.25) / 0.37) * 0.18; // 0.82 -> 1.00 peak midrange
  }
  return 1.0 - ((t - 0.62) / 0.38) * 0.22; // 1.00 -> 0.78 redline taper
}

function safeFinite(value, fallback = 0) {
  return Number.isFinite(value) ? value : fallback;
}

const BODY_PIVOT_Y = PLAYER_CONFIG.wheelRadius;

/**
 * Merges positioned BoxGeometries into one non-indexed BufferGeometry
 * so multiple parts sharing a material render in a single draw call.
 */
function mergeBoxGeometries(specs) {
  let totalVertices = 0;
  const boxes = specs.map(({ w, h, d, x, y, z, rx = 0, ry = 0, rz = 0 }) => {
    const raw = new THREE.BoxGeometry(w, h, d);
    if (rx) raw.rotateX(rx);
    if (ry) raw.rotateY(ry);
    if (rz) raw.rotateZ(rz);
    raw.translate(x, y, z);
    const nonIndexed = raw.toNonIndexed();
    raw.dispose();
    totalVertices += nonIndexed.attributes.position.count;
    return nonIndexed;
  });

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);

  let offset = 0;
  for (const box of boxes) {
    const pos = box.attributes.position.array;
    const norm = box.attributes.normal.array;
    positions.set(pos, offset);
    normals.set(norm, offset);
    offset += pos.length;
    box.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

/**
 * Builds the sleek matte-black coupe chassis at real-world metric scale
 * (~4.40m length x 1.82m width x 1.38m roof height).
 */
function createChassisGeometry() {
  const shape = new THREE.Shape();
  // Side-view XY (after rotateY(-PI/2): -X becomes -Z nose, +X becomes +Z rear).
  // All Y coordinates are relative to BODY_PIVOT_Y.
  const yBase = 0.22 - BODY_PIVOT_Y;
  shape.moveTo(-2.12, yBase); // front splitter lower tip
  shape.lineTo(1.96, yBase); // flat underbody
  shape.lineTo(2.12, 0.34 - BODY_PIVOT_Y); // rear diffuser kick-up
  shape.lineTo(2.15, 0.78 - BODY_PIVOT_Y); // rear fascia lip
  shape.lineTo(1.86, 0.86 - BODY_PIVOT_Y); // rear deck corner
  shape.lineTo(1.1, 0.87 - BODY_PIVOT_Y); // rear haunch peak
  shape.lineTo(-0.88, 0.81 - BODY_PIVOT_Y); // cowl / windshield base
  shape.lineTo(-1.8, 0.65 - BODY_PIVOT_Y); // sloping hood
  shape.lineTo(-2.14, 0.5 - BODY_PIVOT_Y); // front nose tip
  shape.lineTo(-2.18, 0.32 - BODY_PIVOT_Y); // front bumper chin
  shape.closePath();

  const innerWidth = 1.66; // + 2 * bevelThickness(0.08) = 1.82m exact outer width
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerWidth,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.04,
    bevelSegments: 2,
    curveSegments: 1,
  });

  geo.translate(0, 0, -innerWidth / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds a tapered coupe greenhouse matching real-world 1.38m roof height.
 */
function createCabinGeometry() {
  const wb = 0.74; // half-width at beltline
  const wt = 0.54; // half-width at roof

  const yFrontBase = 0.79 - BODY_PIVOT_Y;
  const yRearBase = 0.83 - BODY_PIVOT_Y;
  const yRoofFront = 1.38 - BODY_PIVOT_Y;
  const yRoofRear = 1.32 - BODY_PIVOT_Y;

  const zFrontBase = -0.84;
  const zRearBase = 1.56;
  const zRoofFront = -0.14;
  const zRoofRear = 0.68;

  const flb = [-wb, yFrontBase, zFrontBase];
  const frb = [wb, yFrontBase, zFrontBase];
  const rlb = [-wb, yRearBase, zRearBase];
  const rrb = [wb, yRearBase, zRearBase];

  const flt = [-wt, yRoofFront, zRoofFront];
  const frt = [wt, yRoofFront, zRoofFront];
  const rlt = [-wt, yRoofRear, zRoofRear];
  const rrt = [wt, yRoofRear, zRoofRear];

  const tris = [
    // Roof (+Y)
    flt, rlt, rrt,
    flt, rrt, frt,
    // Front windshield (-Z, +Y)
    flb, frb, frt,
    flb, frt, flt,
    // Rear fastback (+Z, +Y)
    rrb, rlb, rlt,
    rrb, rlt, rrt,
    // Left window (-X, +Y)
    flb, rlb, rlt,
    flb, rlt, flt,
    // Right window (+X, +Y)
    rrb, frb, frt,
    rrb, frt, rrt,
  ];

  const positions = new Float32Array(tris.length * 3);
  for (let i = 0; i < tris.length; i++) {
    positions[i * 3] = tris[i][0];
    positions[i * 3 + 1] = tris[i][1];
    positions[i * 3 + 2] = tris[i][2];
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.computeVertexNormals();
  return geo;
}

/**
 * Generates a soft, feathered cool-white headlight projection with zero hard edges
 * or overlapping polygon seams across the lane markings.
 */
function createHeadlightBeamTexture() {
  const w = 256;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // Gentle centered forward wash fading smoothly to zero well before all canvas edges.
  ctx.save();
  ctx.translate(w * 0.5, h * 0.62);
  ctx.scale(0.86, 1.0);
  const ambientGrad = ctx.createRadialGradient(0, 0, 6, 0, 0, h * 0.42);
  ambientGrad.addColorStop(0, 'rgba(205, 228, 255, 0.14)');
  ambientGrad.addColorStop(0.45, 'rgba(165, 200, 248, 0.065)');
  ambientGrad.addColorStop(0.78, 'rgba(125, 165, 225, 0.018)');
  ambientGrad.addColorStop(1, 'rgba(100, 140, 200, 0)');
  ctx.fillStyle = ambientGrad;
  ctx.beginPath();
  ctx.arc(0, 0, h * 0.42, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  // Soft feathered twin lobes aligned gently with each headlight (no polygon clipping).
  for (const cx of [w * 0.37, w * 0.63]) {
    ctx.save();
    ctx.translate(cx, h * 0.72);
    ctx.scale(0.46, 1.0);
    const lobeGrad = ctx.createRadialGradient(0, h * 0.1, 2, 0, 0, h * 0.34);
    lobeGrad.addColorStop(0, 'rgba(224, 240, 255, 0.18)');
    lobeGrad.addColorStop(0.38, 'rgba(186, 218, 255, 0.075)');
    lobeGrad.addColorStop(0.72, 'rgba(140, 180, 235, 0.02)');
    lobeGrad.addColorStop(1, 'rgba(110, 150, 215, 0)');
    ctx.fillStyle = lobeGrad;
    ctx.beginPath();
    ctx.arc(0, 0, h * 0.34, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  // Soft bottom edge fade right at the nose so the plane boundary is never visible.
  ctx.save();
  ctx.globalCompositeOperation = 'destination-in';
  const maskGrad = ctx.createLinearGradient(0, 0, 0, h);
  maskGrad.addColorStop(0, 'rgba(255,255,255,0)');
  maskGrad.addColorStop(0.28, 'rgba(255,255,255,0.85)');
  maskGrad.addColorStop(0.84, 'rgba(255,255,255,1)');
  maskGrad.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = maskGrad;
  ctx.fillRect(0, 0, w, h);
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a soft horizontal crimson bloom texture behind the taillight bar.
 */
function createTaillightHaloTexture() {
  const w = 256;
  const h = 64;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const cx = w / 2;
  const cy = h / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(1, h / w);
  const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, w / 2);
  grad.addColorStop(0, 'rgba(255, 36, 68, 0.78)');
  grad.addColorStop(0.42, 'rgba(235, 18, 52, 0.34)');
  grad.addColorStop(1, 'rgba(180, 0, 28, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, w / 2, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates a grounded dark contact shadow plus subtle rear crimson asphalt glow.
 */
function createGroundEffectsTexture() {
  const w = 128;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.clearRect(0, 0, w, h);

  // Soft elliptical dark shadow directly under chassis.
  ctx.save();
  ctx.translate(w / 2, h * 0.48);
  ctx.scale(1, 2.05);
  const shadowGrad = ctx.createRadialGradient(0, 0, 8, 0, 0, 46);
  shadowGrad.addColorStop(0, 'rgba(0, 0, 0, 0.88)');
  shadowGrad.addColorStop(0.65, 'rgba(0, 0, 0, 0.56)');
  shadowGrad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = shadowGrad;
  ctx.beginPath();
  ctx.arc(0, 0, 46, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates a soft crimson reflection wash on the asphalt just behind the rear bumper.
 */
function createRearGlowPoolTexture() {
  const w = 128;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(w / 2, h * 0.25, 4, w / 2, h * 0.42, w * 0.48);
  grad.addColorStop(0, 'rgba(255, 28, 60, 0.34)');
  grad.addColorStop(0.45, 'rgba(200, 14, 42, 0.14)');
  grad.addColorStop(1, 'rgba(120, 0, 20, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, w, h);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Creates the player vehicle, continuous free-steering controller, and input listeners.
 */
export function createPlayer(scene) {
  const {
    startLane,
    zPosition,
    wheelbase,
    maxWheelSteerAngle,
    steerSpeedScale,
    steerInputRate,
    wheelCenterBase,
    wheelCenterSpeedGain,
    maxHeading,
    headingAlignBase,
    headingAlignSpeedGain,
    guardrailScrapeDrag,
    scrapeDamageAccumRate,
    scrapeDamageMaxDrag,
    scrapeDamageMaxSpeedLoss,
    driftMinSpeed,
    driftMinSteerAngle,
    maxDriftAngle,
    driftSpringStiffness,
    driftSpringDamping,
    driftGain,
    rollAccelFactor,
    maxRoll,
    rollSpringStiffness,
    rollSpringDamping,
    rollSquatFactor,
    pitchAccelFactor,
    maxPitchLift,
    maxPitchDive,
    pitchDamping,
    brakeLightAutoDecel,
    brakeLightDamping,
    wheelRadius,
    wheelWidth,
    dragDeadzonePx,
    touchScrubRange,
    dimensions,
    hitboxInset,
  } = PLAYER_CONFIG;

  const maxOffsetX = PLAYER_MAX_OFFSET_X;

  const carGroup = new THREE.Group();
  carGroup.name = 'player-car';

  // Pivots at axle height so suspension roll tilts cleanly without sinking skirts.
  const bodyGroup = new THREE.Group();
  bodyGroup.position.y = BODY_PIVOT_Y;
  carGroup.add(bodyGroup);

  // Instant procedural fallback car + mount for loaded assets/cars/*.glb cars.
  const proceduralBodyGroup = new THREE.Group();
  bodyGroup.add(proceduralBodyGroup);
  const glbBodyMount = new THREE.Group();
  glbBodyMount.position.y = -BODY_PIVOT_Y; // aligns GLB y=0 strictly with road asphalt y=0
  bodyGroup.add(glbBodyMount);

  // Shared materials to minimize shader switches and draw calls.
  const bodyMat = new THREE.MeshStandardMaterial({
    color: COLORS.carBody,
    roughness: 0.62,
    metalness: 0.3,
  });

  const trimMat = new THREE.MeshStandardMaterial({
    color: COLORS.carTrim,
    roughness: 0.45,
    metalness: 0.55,
  });

  const glassMat = new THREE.MeshStandardMaterial({
    color: COLORS.carGlass,
    roughness: 0.12,
    metalness: 0.88,
  });

  const crimsonMat = new THREE.MeshStandardMaterial({
    color: COLORS.carCrimson,
    emissive: new THREE.Color(COLORS.carCrimson),
    emissiveIntensity: 0.35,
    roughness: 0.35,
    metalness: 0.4,
  });

  // Pre-allocated colors for zero-allocation dynamic brake, reverse, and headlight states.
  const runningTailColor = new THREE.Color(0x220202);
  const duskTailColor = new THREE.Color(0x4a0505);
  const brakeTailColor = new THREE.Color(0xee1212);
  const reverseOffColor = new THREE.Color(0x161920);
  const reverseOnColor = new THREE.Color(0xeef6ff);
  const headlightDimColor = new THREE.Color(0x8fa4bd);
  const headlightBrightColor = new THREE.Color(COLORS.carHeadlight);

  const taillightMat = new THREE.MeshStandardMaterial({
    color: runningTailColor.clone(),
    emissive: new THREE.Color(0xff1a1a),
    emissiveIntensity: 0.24,
    roughness: 0.16,
    metalness: 0.06,
    toneMapped: false, // saturated crimson jump on brake
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd6dde8,
    roughness: 0.16,
    metalness: 0.94,
  });

  const housingMat = new THREE.MeshStandardMaterial({
    color: 0x15181f,
    roughness: 0.78,
    metalness: 0.2,
  });

  const reverseMat = new THREE.MeshBasicMaterial({
    color: reverseOffColor.clone(),
  });

  const headlightMat = new THREE.MeshBasicMaterial({
    color: headlightBrightColor.clone(),
  });

  const tireMat = new THREE.MeshStandardMaterial({
    color: COLORS.carTire,
    roughness: 0.9,
    metalness: 0.05,
  });

  const rimMat = new THREE.MeshStandardMaterial({
    color: COLORS.carRim,
    roughness: 0.34,
    metalness: 0.82,
  });

  // Track resources for clean disposal.
  const geometries = [];
  const materials = [
    bodyMat,
    trimMat,
    glassMat,
    crimsonMat,
    taillightMat,
    chromeMat,
    housingMat,
    reverseMat,
    headlightMat,
    tireMat,
    rimMat,
  ];
  const textures = [];

  // 1. Main matte-black sculpted chassis.
  const chassisGeo = createChassisGeometry();
  geometries.push(chassisGeo);
  proceduralBodyGroup.add(new THREE.Mesh(chassisGeo, bodyMat));

  // 2. Tapered dark tinted cabin / windshield.
  const cabinGeo = createCabinGeometry();
  geometries.push(cabinGeo);
  proceduralBodyGroup.add(new THREE.Mesh(cabinGeo, glassMat));

  // 3. Merged matte-gunmetal aerodynamic trim (rear wing, splitter, diffuser, mirrors).
  const trimGeo = mergeBoxGeometries([
    // Low sleek rear spoiler blade
    { w: 1.64, h: 0.045, d: 0.26, x: 0, y: 1.04 - BODY_PIVOT_Y, z: 2.0, rx: -0.08 },
    // Spoiler uprights
    { w: 0.06, h: 0.22, d: 0.16, x: -0.52, y: 0.94 - BODY_PIVOT_Y, z: 1.96 },
    { w: 0.06, h: 0.22, d: 0.16, x: 0.52, y: 0.94 - BODY_PIVOT_Y, z: 1.96 },
    // Rear lower diffuser tray
    { w: 1.48, h: 0.11, d: 0.22, x: 0, y: 0.29 - BODY_PIVOT_Y, z: 2.06 },
    // Diffuser vertical fins
    { w: 0.035, h: 0.15, d: 0.18, x: -0.42, y: 0.3 - BODY_PIVOT_Y, z: 2.11 },
    { w: 0.035, h: 0.15, d: 0.18, x: -0.14, y: 0.3 - BODY_PIVOT_Y, z: 2.11 },
    { w: 0.035, h: 0.15, d: 0.18, x: 0.14, y: 0.3 - BODY_PIVOT_Y, z: 2.11 },
    { w: 0.035, h: 0.15, d: 0.18, x: 0.42, y: 0.3 - BODY_PIVOT_Y, z: 2.11 },
    // Front low splitter lip
    { w: 1.78, h: 0.05, d: 0.22, x: 0, y: 0.21 - BODY_PIVOT_Y, z: -2.14 },
    // Minimal side mirrors
    { w: 0.18, h: 0.075, d: 0.12, x: -0.84, y: 0.86 - BODY_PIVOT_Y, z: -0.5 },
    { w: 0.18, h: 0.075, d: 0.12, x: 0.84, y: 0.86 - BODY_PIVOT_Y, z: -0.5 },
  ]);
  geometries.push(trimGeo);
  proceduralBodyGroup.add(new THREE.Mesh(trimGeo, trimMat));

  // 4. Merged crimson accents (side skirt pinstripes, spoiler endplates, hood spine).
  const crimsonGeo = mergeBoxGeometries([
    // Side skirt accent lines
    { w: 0.03, h: 0.04, d: 1.66, x: -0.9, y: 0.28 - BODY_PIVOT_Y, z: 0.02 },
    { w: 0.03, h: 0.04, d: 1.66, x: 0.9, y: 0.28 - BODY_PIVOT_Y, z: 0.02 },
    // Spoiler endplate crimson caps
    { w: 0.035, h: 0.16, d: 0.32, x: -0.835, y: 1.04 - BODY_PIVOT_Y, z: 2.0 },
    { w: 0.035, h: 0.16, d: 0.32, x: 0.835, y: 1.04 - BODY_PIVOT_Y, z: 2.0 },
    // Subtle rear diffuser crimson edge accent
    { w: 0.9, h: 0.03, d: 0.04, x: 0, y: 0.34 - BODY_PIVOT_Y, z: 2.185 },
    // Subtle twin front hood accent slashes
    { w: 0.04, h: 0.022, d: 0.7, x: -0.35, y: 0.73 - BODY_PIVOT_Y, z: -1.4, rx: 0.16 },
    { w: 0.04, h: 0.022, d: 0.7, x: 0.35, y: 0.73 - BODY_PIVOT_Y, z: -1.4, rx: 0.16 },
  ]);
  geometries.push(crimsonGeo);
  proceduralBodyGroup.add(new THREE.Mesh(crimsonGeo, crimsonMat));

  // 5. Recessed dark taillight bezel housing + flush crimson taillight bar + twin chrome exhausts.
  const tailHousingGeo = mergeBoxGeometries([
    { w: 1.66, h: 0.13, d: 0.05, x: 0, y: 0.71 - BODY_PIVOT_Y, z: 2.16 },
  ]);
  geometries.push(tailHousingGeo);
  proceduralBodyGroup.add(new THREE.Mesh(tailHousingGeo, housingMat));

  const taillightGeo = mergeBoxGeometries([
    { w: 1.54, h: 0.068, d: 0.04, x: 0, y: 0.71 - BODY_PIVOT_Y, z: 2.178 },
  ]);
  geometries.push(taillightGeo);
  proceduralBodyGroup.add(new THREE.Mesh(taillightGeo, taillightMat));

  const exhaustGeo = new THREE.CylinderGeometry(0.05, 0.05, 0.2, 12);
  exhaustGeo.rotateX(Math.PI / 2);
  geometries.push(exhaustGeo);
  for (const ex of [-0.62, 0.62]) {
    const tip = new THREE.Mesh(exhaustGeo, chromeMat);
    tip.position.set(ex, 0.28 - BODY_PIVOT_Y, 2.12);
    proceduralBodyGroup.add(tip);
  }

  // 5b. Subtle clear reverse-lamp lenses (glow white only when speed < -0.2).
  const reverseGeo = mergeBoxGeometries([
    { w: 0.2, h: 0.048, d: 0.04, x: -0.48, y: 0.52 - BODY_PIVOT_Y, z: 2.19 },
    { w: 0.2, h: 0.048, d: 0.04, x: 0.48, y: 0.52 - BODY_PIVOT_Y, z: 2.19 },
  ]);
  geometries.push(reverseGeo);
  proceduralBodyGroup.add(new THREE.Mesh(reverseGeo, reverseMat));

  // 6. Dual cool-white headlights (merged single draw call).
  const headlightGeo = mergeBoxGeometries([
    { w: 0.32, h: 0.065, d: 0.06, x: -0.58, y: 0.56 - BODY_PIVOT_Y, z: -2.16, ry: 0.12 },
    { w: 0.32, h: 0.065, d: 0.06, x: 0.58, y: 0.56 - BODY_PIVOT_Y, z: -2.16, ry: -0.12 },
  ]);
  geometries.push(headlightGeo);
  proceduralBodyGroup.add(new THREE.Mesh(headlightGeo, headlightMat));

  // 7. Soft additive taillight halo right behind the rear LED bar.
  const haloTex = createTaillightHaloTexture();
  textures.push(haloTex);
  const haloMat = new THREE.MeshBasicMaterial({
    map: haloTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    opacity: 0.9,
  });
  materials.push(haloMat);
  const haloGeo = new THREE.PlaneGeometry(2.2, 0.56);
  geometries.push(haloGeo);
  const haloMesh = new THREE.Mesh(haloGeo, haloMat);
  haloMesh.position.set(0, 0.71 - BODY_PIVOT_Y, 2.2);
  haloMesh.scale.set(0.84, 0.44, 1);
  proceduralBodyGroup.add(haloMesh);

  // 7b. Dedicated 3D emissive rear brake lens bars (mounted proud on outer rear fascia)
  //     + tight radial additive glow halos (toneMapped: false so crimson #ff1a1a never dims).
  const glbTailLensGeo = new THREE.BoxGeometry(1, 1, 0.036);
  geometries.push(glbTailLensGeo);
  const glbTailLensMat = new THREE.MeshStandardMaterial({
    color: 0x5c0909,
    emissive: new THREE.Color(0xff1a1a),
    emissiveIntensity: 0.55,
    roughness: 0.14,
    metalness: 0.06,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    toneMapped: false,
  });
  materials.push(glbTailLensMat);
  const glbTailLensLeft = new THREE.Mesh(glbTailLensGeo, glbTailLensMat);
  const glbTailLensRight = new THREE.Mesh(glbTailLensGeo, glbTailLensMat);
  const glbTailLensCenter = new THREE.Mesh(glbTailLensGeo, glbTailLensMat);
  glbTailLensLeft.visible = false;
  glbTailLensRight.visible = false;
  glbTailLensCenter.visible = false;
  bodyGroup.add(glbTailLensLeft);
  bodyGroup.add(glbTailLensRight);
  bodyGroup.add(glbTailLensCenter);

  // Unified tailMeshes array driven directly alongside road bounce by brakeGlow scalar.
  const tailMeshes = [glbTailLensLeft, glbTailLensRight, glbTailLensCenter];

  const tightTailCanvas = document.createElement('canvas');
  tightTailCanvas.width = 64;
  tightTailCanvas.height = 64;
  const ttCtx = tightTailCanvas.getContext('2d');
  const ttGrad = ttCtx.createRadialGradient(32, 32, 1, 32, 32, 30);
  ttGrad.addColorStop(0.0, 'rgba(255, 255, 255, 1.0)');
  ttGrad.addColorStop(0.32, 'rgba(255, 42, 42, 0.88)');
  ttGrad.addColorStop(0.68, 'rgba(220, 12, 18, 0.24)');
  ttGrad.addColorStop(1.0, 'rgba(120, 0, 0, 0.0)');
  ttCtx.fillStyle = ttGrad;
  ttCtx.fillRect(0, 0, 64, 64);
  const tightTailGlowTex = new THREE.CanvasTexture(tightTailCanvas);
  tightTailGlowTex.colorSpace = THREE.SRGBColorSpace;
  textures.push(tightTailGlowTex);

  const glbTailGeo = new THREE.PlaneGeometry(1, 1);
  geometries.push(glbTailGeo);
  const glbTailMat = new THREE.MeshBasicMaterial({
    map: tightTailGlowTex,
    color: 0xff1a1a,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    opacity: 0.35,
  });
  materials.push(glbTailMat);
  const glbTailLeft = new THREE.Mesh(glbTailGeo, glbTailMat);
  const glbTailRight = new THREE.Mesh(glbTailGeo, glbTailMat);
  const glbTailCenter = new THREE.Mesh(glbTailGeo, glbTailMat);
  glbTailLeft.visible = false;
  glbTailRight.visible = false;
  glbTailCenter.visible = false;
  bodyGroup.add(glbTailLeft);
  bodyGroup.add(glbTailRight);
  bodyGroup.add(glbTailCenter);

  // Toggleable wireframe anchor markers (shown when DEBUG_HITBOXES / Debug Hitboxes is ON).
  const anchorMarkerGeo = new THREE.SphereGeometry(0.045, 8, 6);
  const anchorMarkerMat = new THREE.MeshBasicMaterial({
    color: 0x00ffff,
    wireframe: true,
    depthTest: false,
  });
  geometries.push(anchorMarkerGeo);
  materials.push(anchorMarkerMat);
  const anchorMarkerLeft = new THREE.Mesh(anchorMarkerGeo, anchorMarkerMat);
  const anchorMarkerRight = new THREE.Mesh(anchorMarkerGeo, anchorMarkerMat);
  const anchorMarkerCenter = new THREE.Mesh(anchorMarkerGeo, anchorMarkerMat);
  anchorMarkerLeft.visible = false;
  anchorMarkerRight.visible = false;
  anchorMarkerCenter.visible = false;
  anchorMarkerLeft.renderOrder = 999;
  anchorMarkerRight.renderOrder = 999;
  anchorMarkerCenter.renderOrder = 999;
  bodyGroup.add(anchorMarkerLeft);
  bodyGroup.add(anchorMarkerRight);
  bodyGroup.add(anchorMarkerCenter);
  let showTailMarkers = Boolean(DEBUG_HITBOXES);

  // 8. Faint forward headlight ground glow (single additive plane ahead of car).
  const beamTex = createHeadlightBeamTexture();
  textures.push(beamTex);
  const beamMat = new THREE.MeshBasicMaterial({
    map: beamTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  materials.push(beamMat);
  const beamGeo = new THREE.PlaneGeometry(4.6, 15.0);
  beamGeo.rotateX(-Math.PI / 2);
  geometries.push(beamGeo);
  const beamMesh = new THREE.Mesh(beamGeo, beamMat);
  beamMesh.position.set(0, 0.025, -9.2);
  carGroup.add(beamMesh);

  // 9. Contact shadow beneath chassis to ground the car cleanly on matte asphalt.
  const shadowTex = createGroundEffectsTexture();
  textures.push(shadowTex);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  materials.push(shadowMat);
  const shadowGeo = new THREE.PlaneGeometry(2.7, 5.2);
  shadowGeo.rotateX(-Math.PI / 2);
  geometries.push(shadowGeo);
  const shadowMesh = new THREE.Mesh(shadowGeo, shadowMat);
  shadowMesh.position.set(0, 0.015, 0.04);
  shadowMesh.visible = false; // unified InstancedMesh contact shadow pool in fx.js handles grounding
  carGroup.add(shadowMesh);

  // 10. Faint crimson ground reflection pool behind the taillights.
  const rearPoolTex = createRearGlowPoolTexture();
  textures.push(rearPoolTex);
  const rearPoolMat = new THREE.MeshBasicMaterial({
    map: rearPoolTex,
    transparent: true,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });
  materials.push(rearPoolMat);
  const rearPoolGeo = new THREE.PlaneGeometry(3.1, 3.2);
  rearPoolGeo.rotateX(-Math.PI / 2);
  geometries.push(rearPoolGeo);
  const rearPoolMesh = new THREE.Mesh(rearPoolGeo, rearPoolMat);
  rearPoolMesh.position.set(0, 0.022, 3.05);
  carGroup.add(rearPoolMesh);

  // 11. Four grounded 3-part alloy spoked wheels (tire + rim dish + chrome cross spokes).
  const tireGeo = new THREE.CylinderGeometry(wheelRadius, wheelRadius, wheelWidth, 18);
  tireGeo.rotateZ(Math.PI / 2);
  geometries.push(tireGeo);

  const rimHubGeo = new THREE.CylinderGeometry(wheelRadius * 0.64, wheelRadius * 0.64, wheelWidth + 0.014, 12);
  rimHubGeo.rotateZ(Math.PI / 2);
  geometries.push(rimHubGeo);

  const spokeGeo = mergeBoxGeometries([
    { w: wheelWidth + 0.032, h: wheelRadius * 1.12, d: wheelRadius * 0.13, x: 0, y: 0, z: 0 },
    { w: wheelWidth + 0.032, h: wheelRadius * 0.13, d: wheelRadius * 1.12, x: 0, y: 0, z: 0 },
    { w: wheelWidth + 0.038, h: wheelRadius * 0.26, d: wheelRadius * 0.26, x: 0, y: 0, z: 0 },
  ]);
  geometries.push(spokeGeo);

  const wheelPositions = [
    { x: -0.83, z: -1.32, front: true },  // front-left
    { x: 0.83, z: -1.32, front: true },   // front-right
    { x: -0.83, z: 1.34, front: false },  // rear-left
    { x: 0.83, z: 1.34, front: false },   // rear-right
  ];

  const proceduralWheelsGroup = new THREE.Group();
  carGroup.add(proceduralWheelsGroup);

  const wheels = [];
  const frontSteerPivots = [];
  for (const pos of wheelPositions) {
    const spinGroup = new THREE.Group();
    spinGroup.add(new THREE.Mesh(tireGeo, tireMat));
    spinGroup.add(new THREE.Mesh(rimHubGeo, rimMat));
    spinGroup.add(new THREE.Mesh(spokeGeo, chromeMat));

    if (pos.front) {
      // Separate Y steering pivot from X spin axis to prevent gimbal wobble.
      const steerPivot = new THREE.Group();
      steerPivot.position.set(pos.x, wheelRadius, pos.z);
      steerPivot.add(spinGroup);
      proceduralWheelsGroup.add(steerPivot);
      frontSteerPivots.push(steerPivot);
    } else {
      spinGroup.position.set(pos.x, wheelRadius, pos.z);
      proceduralWheelsGroup.add(spinGroup);
    }
    wheels.push(spinGroup);
  }

  // --- GLB Model Loader, Cache & Safe Body-Paint Recoloring ---
  const gltfLoader = new GLTFLoader();
  const glbCache = new Map(); // fileName -> template { scene, paletteInfo, tintedTextures }
  let selectedCarFile = DEFAULT_CAR_FILE;
  let selectedPaintHex = DEFAULT_PAINT_COLOR;
  let activeGlbRoot = null;
  let activeGlbBodyMats = []; // cloned metallic materials isolated from wheels/glass/lights
  let activeGlbTailMats = []; // cloned rear-only taillight housing materials (never shared headlight mats)
  let activeGlbExtraGeos = []; // split front/rear light geometries disposed on car swap/teardown
  let activeGlbWheels = [];
  let activeGlbFrontWheels = [];
  let activeGlbRearWheels = [];
  let activeRearTrack = { x: 0.83, z: 1.34 };
  let activeTailAnchors = {
    left: { x: -0.68, y: 1.13, z: 1.9, w: 0.24, h: 0.16 },
    right: { x: 0.68, y: 1.13, z: 1.9, w: 0.24, h: 0.16 },
    centerBar: null,
  };
  let activePaletteInfo = null;
  let activeTintSupported = false;
  let activeTintNote = '';
  let loadSeq = 0;

  const TAIL_MESH_RE = /tail|brake|stop|rear_light/i;

  function summarizeCluster(pts, maxFasciaZ) {
    if (!pts || pts.length === 0) return null;
    let sx = 0;
    let sy = 0;
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i];
      sx += p.x;
      sy += p.y;
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
      if (p.z > maxZ) maxZ = p.z;
    }
    const cx = sx / pts.length;
    const cy = sy / pts.length;
    // Proud of actual rear fascia lens surface (+0.024m) so 3D lens bars never Z-fight or hide inside bezels.
    const zPlane = Math.min(maxFasciaZ + 0.022, maxZ + 0.024);
    return {
      x: cx,
      y: cy,
      z: zPlane,
      w: Math.max(0.18, Math.min(0.42, (maxX - minX) * 1.05)),
      h: Math.max(0.085, Math.min(0.18, (maxY - minY) * 1.05)),
    };
  }

  function resolveGlbTailAnchors(root, scaledBox, modelMeta) {
    const tmp = new THREE.Vector3();
    const v0 = new THREE.Vector3();
    const v1 = new THREE.Vector3();
    const v2 = new THREE.Vector3();
    const invMount = new THREE.Matrix4();
    root.updateMatrixWorld(true);
    if (root.parent) {
      root.parent.updateMatrixWorld(true);
      invMount.copy(root.parent.matrixWorld).invert();
    }
    const leftPts = [];
    const rightPts = [];
    const centerPts = [];
    const dedicatedTailMats = [];
    const extraGeos = [];
    const lightMeshes = [];

    root.traverse((obj) => {
      if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes.position) return;
      const objName = String(obj.name || '');
      const matName = String((obj.material && obj.material.name) || '');
      const isDedicatedTail = TAIL_MESH_RE.test(objName) || TAIL_MESH_RE.test(matName);
      const isLightMat = /light/i.test(matName);
      if (isDedicatedTail || isLightMat) {
        lightMeshes.push({ obj, isDedicatedTail });
      }
    });

    for (let m = 0; m < lightMeshes.length; m++) {
      const { obj, isDedicatedTail } = lightMeshes[m];
      const geo = obj.geometry;
      const posAttr = geo.attributes.position;
      const idxAttr = geo.index;
      const triCount = idxAttr ? Math.floor(idxAttr.count / 3) : Math.floor(posAttr.count / 3);

      const frontIndices = [];
      const rearIndices = [];

      for (let t = 0; t < triCount; t++) {
        const i0 = idxAttr ? idxAttr.getX(t * 3) : t * 3;
        const i1 = idxAttr ? idxAttr.getX(t * 3 + 1) : t * 3 + 1;
        const i2 = idxAttr ? idxAttr.getX(t * 3 + 2) : t * 3 + 2;

        v0.set(posAttr.getX(i0), posAttr.getY(i0), posAttr.getZ(i0)).applyMatrix4(obj.matrixWorld);
        v1.set(posAttr.getX(i1), posAttr.getY(i1), posAttr.getZ(i1)).applyMatrix4(obj.matrixWorld);
        v2.set(posAttr.getX(i2), posAttr.getY(i2), posAttr.getZ(i2)).applyMatrix4(obj.matrixWorld);
        if (root.parent) {
          v0.applyMatrix4(invMount);
          v1.applyMatrix4(invMount);
          v2.applyMatrix4(invMount);
        }

        const cz = (v0.z + v1.z + v2.z) / 3;
        if (isDedicatedTail || cz > 0.15) {
          rearIndices.push(i0, i1, i2);
          for (const v of [v0, v1, v2]) {
            const pt = { x: v.x, y: v.y, z: v.z };
            if (pt.x < -0.08) leftPts.push(pt);
            else if (pt.x > 0.08) rightPts.push(pt);
            else centerPts.push(pt);
          }
        } else {
          frontIndices.push(i0, i1, i2);
        }
      }

      if (rearIndices.length > 0 && (isDedicatedTail || frontIndices.length > 0)) {
        // Pure crimson brake/tail housing material mapped directly onto the ACTUAL factory rear lamps!
        const rearMat = new THREE.MeshStandardMaterial({
          color: runningTailColor.clone(),
          emissive: new THREE.Color(0xff1a1a),
          emissiveIntensity: 0.58,
          roughness: 0.16,
          metalness: 0.06,
          polygonOffset: true,
          polygonOffsetFactor: -1,
          toneMapped: false,
        });
        dedicatedTailMats.push(rearMat);

        if (isDedicatedTail || frontIndices.length === 0) {
          obj.material = rearMat;
        } else if (obj.parent) {
          // Split shared GLB `light` mesh once on load so front headlights stay white/cream
          // while the actual rear lamp housings become crisp crimson brake/tail lamps!
          const frontGeo = geo.clone();
          frontGeo.setIndex(frontIndices);
          extraGeos.push(frontGeo);

          const rearGeo = geo.clone();
          rearGeo.setIndex(rearIndices);
          extraGeos.push(rearGeo);

          const frontMesh = new THREE.Mesh(frontGeo, obj.material);
          frontMesh.position.copy(obj.position);
          frontMesh.rotation.copy(obj.rotation);
          frontMesh.scale.copy(obj.scale);
          frontMesh.name = `${obj.name || 'light'}_front`;

          const rearMesh = new THREE.Mesh(rearGeo, rearMat);
          rearMesh.position.copy(obj.position);
          rearMesh.rotation.copy(obj.rotation);
          rearMesh.scale.copy(obj.scale);
          rearMesh.name = `${obj.name || 'light'}_rear_brake`;

          obj.parent.add(frontMesh);
          obj.parent.add(rearMesh);
          obj.visible = false;
        }
      }
    }

    const fallback = modelMeta && modelMeta.taillightPos
      ? {
          left: {
            x: -modelMeta.taillightPos.x,
            y: modelMeta.taillightPos.y,
            z: Math.min(scaledBox.max.z + 0.02, modelMeta.taillightPos.z),
            w: (modelMeta.taillightSize && modelMeta.taillightSize.w) || 0.28,
            h: (modelMeta.taillightSize && modelMeta.taillightSize.h) || 0.16,
          },
          right: {
            x: modelMeta.taillightPos.x,
            y: modelMeta.taillightPos.y,
            z: Math.min(scaledBox.max.z + 0.02, modelMeta.taillightPos.z),
            w: (modelMeta.taillightSize && modelMeta.taillightSize.w) || 0.28,
            h: (modelMeta.taillightSize && modelMeta.taillightSize.h) || 0.16,
          },
          centerBar: null,
        }
      : {
          left: { x: -0.62, y: 1.15, z: scaledBox.max.z + 0.012, w: 0.28, h: 0.16 },
          right: { x: 0.62, y: 1.15, z: scaledBox.max.z + 0.012, w: 0.28, h: 0.16 },
          centerBar: null,
        };

    const left = summarizeCluster(leftPts, scaledBox.max.z) || fallback.left;
    const right = summarizeCluster(rightPts, scaledBox.max.z) || fallback.right;
    const centerBar = centerPts.length >= 6 ? summarizeCluster(centerPts, scaledBox.max.z) : null;

    return {
      anchors: { left, right, centerBar },
      dedicatedTailMats,
      extraGeos,
    };
  }

  function syncTailAnchorMarkers() {
    const show = showTailMarkers && Boolean(activeGlbRoot);
    anchorMarkerLeft.visible = show;
    anchorMarkerRight.visible = show;
    anchorMarkerCenter.visible = show && Boolean(activeTailAnchors.centerBar);
    if (show) {
      const l = activeTailAnchors.left;
      const r = activeTailAnchors.right;
      anchorMarkerLeft.position.set(l.x, l.y - BODY_PIVOT_Y, l.z);
      anchorMarkerRight.position.set(r.x, r.y - BODY_PIVOT_Y, r.z);
      if (activeTailAnchors.centerBar) {
        const c = activeTailAnchors.centerBar;
        anchorMarkerCenter.position.set(c.x, c.y - BODY_PIVOT_Y, c.z);
      }
    }
  }

  // Per-swatch metallic/clearcoat sheen tuning so all 5 paints pop under Day/Dusk/Night.
  const PAINT_FINISH = Object.freeze({
    '#111318': Object.freeze({ metalness: 0.72, roughness: 0.16, envMapIntensity: 1.75 }), // deep gloss obsidian
    '#f2f4f8': Object.freeze({ metalness: 0.42, roughness: 0.2, envMapIntensity: 1.5 }), // clean pearl white
    '#1a56db': Object.freeze({ metalness: 0.66, roughness: 0.18, envMapIntensity: 1.62 }), // sapphire blue
    '#f5b800': Object.freeze({ metalness: 0.46, roughness: 0.19, envMapIntensity: 1.58 }), // racing yellow
    '#dc2626': Object.freeze({ metalness: 0.6, roughness: 0.18, envMapIntensity: 1.62 }), // rich crimson
  });

  function applyPaintToActiveGlb() {
    if (!activeGlbRoot || !activePaletteInfo) {
      return { tintSupported: false, tintNote: '' };
    }
    if (!activePaletteInfo.tintSupported) {
      return { tintSupported: false, tintNote: activePaletteInfo.tintNote || 'Factory finish' };
    }
    const cacheEntry = glbCache.get(selectedCarFile);
    if (!cacheEntry) {
      return { tintSupported: false, tintNote: '' };
    }
    const safeHex = PAINT_FINISH[selectedPaintHex] ? selectedPaintHex : DEFAULT_PAINT_COLOR;
    const finish = PAINT_FINISH[safeHex] || PAINT_FINISH[DEFAULT_PAINT_COLOR];
    let tex = cacheEntry.tintedTextures.get(safeHex);
    if (!tex) {
      tex = buildTintedPaletteTexture(activePaletteInfo, safeHex);
      cacheEntry.tintedTextures.set(safeHex, tex);
    }
    for (let i = 0; i < activeGlbBodyMats.length; i++) {
      const mat = activeGlbBodyMats[i];
      mat.map = tex;
      if (mat.metalness !== undefined) mat.metalness = finish.metalness;
      if (mat.roughness !== undefined) mat.roughness = finish.roughness;
      if (mat.envMapIntensity !== undefined) mat.envMapIntensity = finish.envMapIntensity;
      mat.needsUpdate = true;
    }
    return { tintSupported: true, tintNote: '' };
  }

  function clearActiveGlb() {
    if (activeGlbRoot) {
      glbBodyMount.remove(activeGlbRoot);
      activeGlbRoot = null;
    }
    for (let i = 0; i < activeGlbBodyMats.length; i++) {
      activeGlbBodyMats[i].dispose();
    }
    activeGlbBodyMats = [];
    for (let i = 0; i < activeGlbTailMats.length; i++) {
      activeGlbTailMats[i].dispose();
    }
    activeGlbTailMats = [];
    for (let i = 0; i < activeGlbExtraGeos.length; i++) {
      activeGlbExtraGeos[i].dispose();
    }
    activeGlbExtraGeos = [];
    activeGlbWheels = [];
    activeGlbFrontWheels = [];
    activeGlbRearWheels = [];
    activeRearTrack = { x: 0.83, z: 1.34 };
    for (let i = 0; i < tailMeshes.length; i++) {
      tailMeshes[i].visible = false;
    }
    glbTailLeft.visible = false;
    glbTailRight.visible = false;
    glbTailCenter.visible = false;
    syncTailAnchorMarkers();
    activePaletteInfo = null;
  }

  function mountGlbTemplate(fileName, template) {
    clearActiveGlb();

    const root = template.scene.clone(true);
    // Rotate Blender +Z forward export to match highway -Z forward direction.
    root.rotation.y = Math.PI;
    root.updateMatrixWorld(true);

    const rawBox = new THREE.Box3().setFromObject(root);
    const rawSize = new THREE.Vector3();
    rawBox.getSize(rawSize);
    const targetLen = dimensions.length; // 4.4m footprint matching hitbox
    const lenScale = rawSize.z > 0.1 ? targetLen / rawSize.z : 1;
    const widthCapScale = rawSize.x > 0.1 ? 1.94 / rawSize.x : lenScale;
    const uniformScale = Math.min(lenScale, widthCapScale);
    root.scale.setScalar(uniformScale);
    root.updateMatrixWorld(true);

    // Center X/Z at 0 and place lowest wheel contact strictly flush on asphalt y = 0.
    const scaledBox = new THREE.Box3().setFromObject(root);
    const center = new THREE.Vector3();
    scaledBox.getCenter(center);
    root.position.set(-center.x, -scaledBox.min.y, -center.z);
    root.updateMatrixWorld(true);

    // Identify wheel nodes (left untouched for tinting) vs body paint meshes.
    const glbWheels = [];
    const glbFrontWheels = [];
    const glbRearWheels = [];
    const bodyPaintMeshes = [];
    const wheelWorldPos = new THREE.Vector3();

    if (fileName === 'elva.glb') {
      // elva.glb exports as 1 SketchfabModel node with 161 unnamed material-split primitives
      // (Mesh_0..Mesh_160). Group the 4 concentric corner clusters (tire, sidewall, rim, spokes,
      // hub, brake disc) into centered THREE.Group pivots while leaving brake calipers stationary.
      const cornerDefs = [
        { key: 'RL', signX: -1, rawZ: -1.47, isFront: false, parts: [], tireBox: null },
        { key: 'RR', signX: 1, rawZ: -1.47, isFront: false, parts: [], tireBox: null },
        { key: 'FL', signX: -1, rawZ: 1.09, isFront: true, parts: [], tireBox: null },
        { key: 'FR', signX: 1, rawZ: 1.09, isFront: true, parts: [], tireBox: null },
      ];
      const partBox = new THREE.Box3();
      const partCenter = new THREE.Vector3();
      const partSize = new THREE.Vector3();

      const allMeshes = [];
      root.traverse((obj) => {
        if (obj.isMesh && obj.geometry) allMeshes.push(obj);
      });

      for (let i = 0; i < allMeshes.length; i++) {
        const obj = allMeshes[i];
        const matName = String((obj.material && obj.material.name) || '');
        if (!obj.geometry.boundingBox) obj.geometry.computeBoundingBox();
        partBox.copy(obj.geometry.boundingBox);
        partBox.getCenter(partCenter);
        partBox.getSize(partSize);

        // Match concentric spinning wheel parts (strictly |z - axleZ| < 0.05 excludes offset calipers).
        let matched = null;
        if (
          Math.abs(partCenter.x) > 0.55 &&
          Math.abs(partCenter.y - 0.31) < 0.06 &&
          Math.max(partSize.y, partSize.z) <= 0.68 &&
          partSize.x <= 0.36
        ) {
          for (let c = 0; c < cornerDefs.length; c++) {
            const def = cornerDefs[c];
            if (Math.sign(partCenter.x) !== def.signX) continue;
            if (Math.abs(partCenter.z - def.rawZ) < 0.05) {
              matched = def;
              break;
            }
          }
        }

        if (matched) {
          matched.parts.push(obj);
          // Anchor pivot to symmetric main tire tread bounding box for zero-wobble spin.
          if (matName === 'Car wheels rubber v2 by fahd') {
            matched.tireBox = partBox.clone();
          }
          continue;
        }

        const objName = String(obj.name || '');
        if (!SKIP_TINT_NAME_RE.test(objName) && !SKIP_TINT_NAME_RE.test(matName)) {
          bodyPaintMeshes.push(obj);
        }
      }

      for (let c = 0; c < cornerDefs.length; c++) {
        const def = cornerDefs[c];
        if (def.parts.length === 0) continue;

        const parentObj = def.parts[0].parent || root;
        const clusterBox = new THREE.Box3();
        if (def.tireBox) {
          clusterBox.copy(def.tireBox);
        } else {
          for (let p = 0; p < def.parts.length; p++) {
            const pb = def.parts[p].geometry.boundingBox;
            if (pb) clusterBox.union(pb);
          }
        }
        const pivotCenter = new THREE.Vector3();
        clusterBox.getCenter(pivotCenter);

        const pivot = new THREE.Group();
        pivot.name = `elva_wheel_pivot_${def.key}`;
        pivot.rotation.order = 'YXZ';
        pivot.position.copy(pivotCenter);
        parentObj.add(pivot);

        for (let p = 0; p < def.parts.length; p++) {
          const part = def.parts[p];
          pivot.add(part);
          // Keep part offset strictly relative to the wheel center in parent local space.
          part.position.set(-pivotCenter.x, -pivotCenter.y, -pivotCenter.z);
          part.rotation.set(0, 0, 0);
          part.scale.set(1, 1, 1);
        }

        glbWheels.push(pivot);
        if (def.isFront) {
          glbFrontWheels.push(pivot);
        } else {
          glbRearWheels.push(pivot);
        }
      }
    } else {
      root.traverse((obj) => {
        if (!obj.isMesh) return;
        const objName = String(obj.name || '');
        const parentName = String((obj.parent && obj.parent.name) || '');
        const isWheelNode = /wheel|tire|tyre/i.test(objName) || /wheel|tire|tyre/i.test(parentName);
        if (isWheelNode) {
          if (!glbWheels.includes(obj)) {
            glbWheels.push(obj);
            obj.getWorldPosition(wheelWorldPos);
            // Front axle sits toward -Z in local car frame after PI rotation.
            if (wheelWorldPos.z < carGroup.position.z - 0.1) {
              obj.rotation.order = 'YXZ';
              glbFrontWheels.push(obj);
            } else {
              glbRearWheels.push(obj);
            }
          }
          return;
        }
        const matName = String((obj.material && obj.material.name) || '');
        if (!SKIP_TINT_NAME_RE.test(objName) && !SKIP_TINT_NAME_RE.test(matName)) {
          bodyPaintMeshes.push(obj);
        }
      });
    }

    // Clone body metallic material(s) so wheels/trim sharing the original material never tint,
    // and boost glossy sheen so Obsidian Black catches crisp sky/streetlight highlights.
    const clonedBodyMats = [];
    for (let i = 0; i < bodyPaintMeshes.length; i++) {
      const m = bodyPaintMeshes[i];
      if (!m.material || !m.material.map) continue;
      if (!String(m.material.name || '').toLowerCase().includes('metallic')) continue;
      const cloned = m.material.clone();
      if (cloned.metalness !== undefined) cloned.metalness = Math.max(cloned.metalness, 0.62);
      if (cloned.roughness !== undefined) cloned.roughness = Math.min(cloned.roughness, 0.24);
      if (cloned.envMapIntensity !== undefined) cloned.envMapIntensity = 1.45;
      m.material = cloned;
      clonedBodyMats.push(cloned);
    }

    glbBodyMount.add(root);
    // Keep hero car & wheels immune to premature frustum culling during garage drive-out/in.
    root.traverse((obj) => {
      if (obj.isMesh) obj.frustumCulled = false;
    });
    activeGlbRoot = root;
    activeGlbBodyMats = clonedBodyMats;
    activeGlbWheels = glbWheels;
    activeGlbFrontWheels = glbFrontWheels;
    activeGlbRearWheels = glbRearWheels;
    activePaletteInfo = template.paletteInfo;
    selectedCarFile = fileName;

    // Split actual GLB rear `light` housings so the factory white/cream rear lamps become
    // crisp crimson brake/tail lamps (keeping front headlights white). Hide stray box overlays!
    const modelMeta = CAR_MODELS.find((cm) => cm.file === fileName);
    const tailRes = resolveGlbTailAnchors(root, scaledBox, modelMeta);
    activeTailAnchors = tailRes.anchors;
    activeGlbTailMats = tailRes.dedicatedTailMats;
    activeGlbExtraGeos = tailRes.extraGeos;

    const l = activeTailAnchors.left;
    const r = activeTailAnchors.right;
    const usingNativeRearHousings = activeGlbTailMats.length > 0;

    // Only show fallback 3D box lenses if a model had no native rear `light` mesh.
    glbTailLensLeft.visible = !usingNativeRearHousings;
    glbTailLensRight.visible = !usingNativeRearHousings;
    glbTailLensCenter.visible = !usingNativeRearHousings && Boolean(activeTailAnchors.centerBar);
    if (!usingNativeRearHousings) {
      glbTailLensLeft.position.set(l.x, l.y - BODY_PIVOT_Y, l.z);
      glbTailLensRight.position.set(r.x, r.y - BODY_PIVOT_Y, r.z);
      glbTailLensLeft.scale.set(l.w, l.h, 1);
      glbTailLensRight.scale.set(r.w, r.h, 1);
    }

    // Tight additive flare halos aligned directly behind the main rear lamp centers.
    glbTailLeft.position.set(l.x, l.y - BODY_PIVOT_Y, l.z + 0.018);
    glbTailRight.position.set(r.x, r.y - BODY_PIVOT_Y, r.z + 0.018);
    glbTailLeft.scale.set(l.w * 1.15, l.h * 1.25, 1);
    glbTailRight.scale.set(r.w * 1.15, r.h * 1.25, 1);
    glbTailLeft.visible = true;
    glbTailRight.visible = true;

    if (activeTailAnchors.centerBar) {
      const cb = activeTailAnchors.centerBar;
      if (!usingNativeRearHousings) {
        glbTailLensCenter.position.set(cb.x, cb.y - BODY_PIVOT_Y, cb.z);
        glbTailLensCenter.scale.set(cb.w, cb.h, 1);
      }
      glbTailCenter.position.set(cb.x, cb.y - BODY_PIVOT_Y, cb.z + 0.018);
      glbTailCenter.scale.set(cb.w * 1.15, cb.h * 1.25, 1);
      glbTailCenter.visible = true;
    } else {
      glbTailLensCenter.visible = false;
      glbTailCenter.visible = false;
    }
    syncTailAnchorMarkers();

    console.info('[player] tailAnchors', fileName, {
      left: { x: +l.x.toFixed(3), y: +l.y.toFixed(3), z: +l.z.toFixed(3), w: +l.w.toFixed(3), h: +l.h.toFixed(3) },
      right: { x: +r.x.toFixed(3), y: +r.y.toFixed(3), z: +r.z.toFixed(3), w: +r.w.toFixed(3), h: +r.h.toFixed(3) },
      centerBar: activeTailAnchors.centerBar
        ? {
            x: +activeTailAnchors.centerBar.x.toFixed(3),
            y: +activeTailAnchors.centerBar.y.toFixed(3),
            z: +activeTailAnchors.centerBar.z.toFixed(3),
          }
        : null,
      dedicatedTailMats: activeGlbTailMats.length,
    });

    if (modelMeta && modelMeta.rearWheel) {
      activeRearTrack = { x: modelMeta.rearWheel.x, z: modelMeta.rearWheel.z };
    }

    // Hide fallback procedural meshes while crisp GLB is active.
    proceduralBodyGroup.visible = false;
    proceduralWheelsGroup.visible = false;

    const tintResult = applyPaintToActiveGlb();
    activeTintSupported = tintResult.tintSupported;
    activeTintNote = tintResult.tintNote;
    return {
      fileName,
      tintSupported: activeTintSupported,
      tintNote: activeTintNote,
    };
  }

  function loadCarModel(fileName) {
    const reqId = ++loadSeq;
    const targetFile = fileName || DEFAULT_CAR_FILE;

    if (glbCache.has(targetFile)) {
      return Promise.resolve(mountGlbTemplate(targetFile, glbCache.get(targetFile)));
    }

    return new Promise((resolve) => {
      gltfLoader.load(
        `./assets/cars/${targetFile}`,
        (gltf) => {
          const bodyCandidates = [];
          gltf.scene.traverse((obj) => {
            if (!obj.isMesh) return;
            const n = String(obj.name || '');
            const pn = String((obj.parent && obj.parent.name) || '');
            if (/wheel|tire|tyre/i.test(n) || /wheel|tire|tyre/i.test(pn)) return;
            const mn = String((obj.material && obj.material.name) || '');
            if (!SKIP_TINT_NAME_RE.test(n) && !SKIP_TINT_NAME_RE.test(mn)) {
              bodyCandidates.push(obj);
            }
          });
          const paletteInfo = analyzePaintPalette(bodyCandidates);
          const template = {
            scene: gltf.scene,
            paletteInfo,
            tintedTextures: new Map(),
          };
          glbCache.set(targetFile, template);
          if (reqId !== loadSeq) {
            resolve(null);
            return;
          }
          resolve(mountGlbTemplate(targetFile, template));
        },
        undefined,
        () => {
          // Graceful fallback to procedural matte-black & crimson coupe if model load fails.
          if (reqId === loadSeq) {
            clearActiveGlb();
            proceduralBodyGroup.visible = true;
            proceduralWheelsGroup.visible = true;
            activeTintSupported = false;
            activeTintNote = 'Fallback model';
            resolve({ fileName: targetFile, tintSupported: false, tintNote: 'Fallback model' });
          } else {
            resolve(null);
          }
        }
      );
    });
  }

  function setPaintColor(hex) {
    selectedPaintHex = PAINT_FINISH[hex] ? hex : DEFAULT_PAINT_COLOR;
    const res = applyPaintToActiveGlb();
    activeTintSupported = res.tintSupported;
    activeTintNote = res.tintNote;
    return res;
  }

  // Initial placement centered on the highway.
  const startX = THREE.MathUtils.clamp(
    laneIndexToX(THREE.MathUtils.clamp(startLane, 0, ROAD_CONFIG.laneCount - 1)),
    -maxOffsetX,
    maxOffsetX
  );
  let currentX = startX;
  let vx = 0;
  let speed = SPEED_CONFIG.startSpeed;
  let longAccel = 0;
  let brakeScrub = 0;
  let absActive = false;
  let handbrakeLocked = false;
  let steerAngle = 0; // positive = turning right (+X), negative = turning left (-X)
  let heading = 0; // positive = angled right (+X), 0 = straight down -Z
  let driftAngle = 0; // extra rear slip angle added to visual chassis yaw
  let driftVelocity = 0;
  let isDrifting = false;
  let guardrailContactSide = 0; // -1 left rail, +1 right rail, 0 clear
  let guardrailScrapeIntensity = 0; // 0..1 continuous scrape load
  let scrapeDamage = 0; // 0..1 persistent light scuff/drag state (zero auto-steering pull)
  let yawRate = 0;
  let lateralAccel = 0;
  let currentRoll = 0;
  let rollVelocity = 0;
  let currentPitch = 0;
  let showcaseZOffset = 0;
  let showcasePitchOffset = 0;
  let brakeLightIntensity = 0;
  let ambientDarkness = 0.88;
  // 6-speed drivetrain state (driven dynamically by active CAR_SPECS entry).
  const gearMaxSpeed = new Float32Array(DRIVETRAIN_CONFIG.gearRatios.length);
  const MANUAL_GEAR_HOLD_SECONDS = 1.2; // pause auto-upshift while manually downshifting/engine-braking
  const AUTO_SHIFT_COOLDOWN_SECONDS = 0.28; // step auto-upshifts strictly one gear at a time
  let activeSpec = getCarSpec(DEFAULT_CAR_FILE);
  let activeMaxSpeedMs = activeSpec.topSpeedKmh / 3.6;
  let activeFinalDrive = DRIVETRAIN_CONFIG.finalDrive;
  let activeAeroDrag = SPEED_CONFIG.aeroDrag;
  let activeUpshiftRpm = activeSpec.redlineRpm * 0.955;
  let activeDownshiftRpm = activeSpec.redlineRpm * 0.36;
  let activeLimiterFloorRpm = activeSpec.redlineRpm * 0.968;
  let activeShiftCutDuration = activeSpec.shiftTimeMs / 1000;

  function applyCarSpec(carFile) {
    const spec = getCarSpec(carFile);
    activeSpec = spec;
    activeMaxSpeedMs = spec.topSpeedKmh / 3.6;
    // Scale final drive so 6th gear hits ~96% of car's redline right at topSpeedKmh.
    const ratios = DRIVETRAIN_CONFIG.gearRatios;
    const topRatio = ratios[ratios.length - 1];
    activeFinalDrive =
      ((spec.redlineRpm * 0.96) * DRIVETRAIN_CONFIG.wheelCircumference) /
      (60 * Math.max(20, activeMaxSpeedMs) * topRatio);
    // Precompute exact speed ceiling (m/s) at 100% redlineRpm for each gear.
    for (let i = 0; i < ratios.length; i++) {
      gearMaxSpeed[i] =
        (spec.redlineRpm * DRIVETRAIN_CONFIG.wheelCircumference) /
        (60 * ratios[i] * activeFinalDrive);
    }
    // Match aerodynamic drag balance so every car pulls cleanly to its own topSpeedKmh.
    const carMass = Math.max(0.5, Number(spec.massScale) || 1);
    const topDriveAccel =
      (0.86 *
        topRatio *
        DRIVETRAIN_CONFIG.finalDrive *
        DRIVETRAIN_CONFIG.driveForceScale *
        spec.accelScale) /
      carMass;
    const availAero = Math.max(0.4, topDriveAccel - SPEED_CONFIG.rollingDrag);
    activeAeroDrag = availAero / (activeMaxSpeedMs * activeMaxSpeedMs * 1.04);
    activeUpshiftRpm = spec.redlineRpm * 0.955;
    activeDownshiftRpm = spec.redlineRpm * 0.36;
    activeLimiterFloorRpm = spec.redlineRpm * 0.968;
    activeShiftCutDuration = Math.max(0.055, spec.shiftTimeMs / 1000);
    return spec;
  }
  applyCarSpec(DEFAULT_CAR_FILE);

  let gear = 1; // 1..6 forward
  let rpm = DRIVETRAIN_CONFIG.idleRpm;
  let throttleLoad = 0;
  let shiftCutTimer = 0;
  let shiftState = 'none'; // 'none' | 'upshift' | 'downshift' | 'limiter'
  let manualGearHoldTimer = 0;
  let autoShiftCooldown = 0;
  let limiterPhase = 0;
  // Realistic downshift & upshift chassis animation impulses (scaled by car bodyRoll).
  let downshiftJerkTimer = 0;
  let downshiftJerkStrength = 0;
  let downshiftPitchOffset = 0;
  let pendingDownshiftJump = 0;
  let upshiftAnimTimer = -1; // 0..cut -> nose dip; cut..cut+0.20s -> crisp rear-squat kick & torque twist
  let upshiftRollTwist = 0;

  function triggerUpshiftAnimation() {
    upshiftAnimTimer = 0;
    const rollScale = Math.max(0.55, Number(activeSpec.bodyRoll) || 1);
    // Subtle chassis torque-reaction twist strongest on heavy muscle V8.
    upshiftRollTwist = Math.min(0.032, 0.014 * rollScale);
  }

  function triggerDownshiftPhysics(oldGearRatio, newGearRatio) {
    if (speed <= 5.0) return; // skip dead-stop 2->1 drop (< 18 km/h)
    const wheelRpmScale = (speed / DRIVETRAIN_CONFIG.wheelCircumference) * 60 * activeFinalDrive;
    const oldRpm = wheelRpmScale * oldGearRatio;
    const newRpm = wheelRpmScale * newGearRatio;
    const rpmJumpRatio = THREE.MathUtils.clamp(
      (newRpm - oldRpm) / Math.max(3000, activeSpec.redlineRpm),
      0.12,
      0.55
    );
    downshiftJerkTimer = 0.155; // ~155 ms lower-gear engine-brake bite
    downshiftJerkStrength = 0.55 + rpmJumpRatio * 1.35;
    downshiftPitchOffset = -Math.min(0.036, 0.014 + rpmJumpRatio * 0.038);
    pendingDownshiftJump = Math.max(pendingDownshiftJump, rpmJumpRatio);
  }
  // Post-impact crash physics state.
  let crashVx = 0;
  let crashForwardSpeed = 0;
  let crashYawRate = 0;
  let crashPitchImpulse = 0;

  carGroup.position.set(currentX, 0, zPosition);
  scene.add(carGroup);

  const boundsBox = new THREE.Box3();
  const halfW = dimensions.width / 2 - hitboxInset.x;
  const halfL = dimensions.length / 2 - hitboxInset.z;
  const minY = hitboxInset.y;
  const maxY = dimensions.height - hitboxInset.y;

  let debugHelper = null;
  if (DEBUG_HITBOXES) {
    debugHelper = new THREE.Box3Helper(boundsBox, 0x00ff88);
    scene.add(debugHelper);
  }

  // Input state (keyboard hold + touch hold-half / horizontal drag scrub + gas/brake pedals).
  let inputEnabled = true;
  let leftHeld = false;
  let rightHeld = false;
  let gasHeld = false;
  let brakeHeld = false;
  let handbrakeHeld = false;
  let touchGasHeld = false;
  let touchBrakeHeld = false;
  let activeTouchId = null;
  let touchStartX = 0;
  let touchLastX = 0;
  let touchHoldDir = 0;
  let touchIsDragging = false;
  let dragTargetX = startX;

  function clampToGuardrails(effectiveSpeed) {
    const safeSpeed = safeFinite(effectiveSpeed, 0);
    if (!Number.isFinite(currentX)) currentX = 0;
    if (!Number.isFinite(heading)) heading = 0;
    if (!Number.isFinite(dragTargetX)) dragTargetX = currentX;

    let hitRail = false;
    if (currentX >= maxOffsetX) {
      currentX = maxOffsetX;
      if (heading > 0) {
        heading = 0;
        hitRail = true;
      }
      if (dragTargetX > maxOffsetX) dragTargetX = maxOffsetX;
    } else if (currentX <= -maxOffsetX) {
      currentX = -maxOffsetX;
      if (heading < 0) {
        heading = 0;
        hitRail = true;
      }
      if (dragTargetX < -maxOffsetX) dragTargetX = -maxOffsetX;
    }

    if (hitRail) {
      vx = Math.sin(heading) * safeSpeed;
    }
    return hitRail;
  }

  function update(dt, externalSpeed = null) {
    const rawDt = safeFinite(dt, 0.016);
    const safeDt = Math.min(Math.max(rawDt, 0.0001), 0.05);
    speed = safeFinite(speed, 0);
    currentX = safeFinite(currentX, 0);
    heading = safeFinite(heading, 0);
    steerAngle = safeFinite(steerAngle, 0);
    driftAngle = safeFinite(driftAngle, 0);
    driftVelocity = safeFinite(driftVelocity, 0);
    currentRoll = safeFinite(currentRoll, 0);
    rollVelocity = safeFinite(rollVelocity, 0);
    currentPitch = safeFinite(currentPitch, 0);
    guardrailScrapeIntensity = 0;

    // --- Longitudinal 6-speed drivetrain, torque curve, shift-cut & rev-limiter ---
    let effectiveSpeed = speed;
    let brakingActive = false;
    if (externalSpeed !== null) {
      effectiveSpeed = externalSpeed;
      speed = externalSpeed;
      longAccel = 0;
      brakeScrub = 0;
      throttleLoad = externalSpeed > 2 ? 0.32 : 0;
      shiftState = 'none';
      // Pick realistic cruising gear & RPM for live title preview.
      const prevRatio = DRIVETRAIN_CONFIG.gearRatios[3] * activeFinalDrive;
      gear = externalSpeed > 20 ? 4 : externalSpeed > 12 ? 3 : 2;
      const previewRpm =
        (Math.max(0, externalSpeed) / DRIVETRAIN_CONFIG.wheelCircumference) *
        60 *
        prevRatio;
      rpm = THREE.MathUtils.clamp(
        previewRpm,
        DRIVETRAIN_CONFIG.idleRpm,
        activeSpec.redlineRpm
      );
    } else {
      const wantGas = gasHeld || touchGasHeld;
      const wantBrake = brakeHeld || touchBrakeHeld;
      const wantHandbrake = handbrakeHeld;
      const prevSpeed = speed;

      const {
        gearRatios,
        reverseRatio,
        wheelCircumference,
        driveForceScale,
        idleRpm,
        rpmSmoothing,
      } = DRIVETRAIN_CONFIG;
      const redlineRpm = activeSpec.redlineRpm;
      const upshiftRpm = activeUpshiftRpm;
      const downshiftRpm = activeDownshiftRpm;
      const limiterFloorRpm = activeLimiterFloorRpm;
      const shiftCutDuration = activeShiftCutDuration;

      // Smooth throttle pedal load (0..1).
      const targetLoad = wantGas && !wantHandbrake && !wantBrake ? 1 : 0;
      throttleLoad += (targetLoad - throttleLoad) * (1 - Math.exp(-14 * safeDt));

      if (manualGearHoldTimer > 0) {
        manualGearHoldTimer = Math.max(0, manualGearHoldTimer - safeDt);
      }
      if (autoShiftCooldown > 0) {
        autoShiftCooldown = Math.max(0, autoShiftCooldown - safeDt);
      }

      if (shiftCutTimer > 0) {
        shiftCutTimer = Math.max(0, shiftCutTimer - safeDt);
        if (shiftCutTimer === 0 && shiftState !== 'limiter') {
          shiftState = 'none';
        }
      } else if (shiftState !== 'limiter') {
        shiftState = 'none';
      }

      if (downshiftJerkTimer > 0) {
        downshiftJerkTimer = Math.max(0, downshiftJerkTimer - safeDt);
      }
      if (upshiftAnimTimer >= 0) {
        upshiftAnimTimer += safeDt;
        const totalDur = Math.max(0.18, activeShiftCutDuration) + 0.22;
        if (upshiftAnimTimer >= totalDur) {
          upshiftAnimTimer = -1;
        }
      }

      // Compute wheel-coupled RPM for current gear using car-specific final drive.
      const activeRatio =
        speed < -0.2 ? reverseRatio : gearRatios[gear - 1];
      const wheelRpm =
        (Math.abs(speed) / wheelCircumference) * 60 * activeRatio * activeFinalDrive;
      let targetRpm = Math.max(idleRpm, wheelRpm);

      // Gentle free-rev lift at standstill when holding gas + brake.
      if (speed <= 0.15 && wantGas && (wantBrake || wantHandbrake)) {
        targetRpm = Math.min(redlineRpm, redlineRpm * 0.54);
      }

      // Automatic shifting: paused during manual Q/E hold, and steps strictly one gear at a time.
      if (
        speed >= 0 &&
        shiftCutTimer <= 0 &&
        manualGearHoldTimer <= 0 &&
        autoShiftCooldown <= 0
      ) {
        if (wantGas && targetRpm >= upshiftRpm && gear < gearRatios.length) {
          gear += 1;
          shiftCutTimer = shiftCutDuration;
          autoShiftCooldown = AUTO_SHIFT_COOLDOWN_SECONDS;
          shiftState = 'upshift';
          triggerUpshiftAnimation();
        } else if (targetRpm <= downshiftRpm && gear > 1 && speed > 0.5) {
          const oldRatio = gearRatios[gear - 1];
          gear -= 1;
          shiftCutTimer = shiftCutDuration * 0.65;
          autoShiftCooldown = AUTO_SHIFT_COOLDOWN_SECONDS;
          shiftState = 'downshift';
          triggerDownshiftPhysics(oldRatio, gearRatios[gear - 1]);
        }
      }

      // Recompute target RPM after potential shift.
      const currentRatio =
        speed < -0.2 ? reverseRatio : gearRatios[gear - 1];
      const coupledRpm =
        (Math.abs(speed) / wheelCircumference) * 60 * currentRatio * activeFinalDrive;
      targetRpm = Math.max(idleRpm, coupledRpm);

      // Rev-limiter bounce near redline (especially noticeable when holding manual gear).
      let limiterCut = 1;
      if (targetRpm >= redlineRpm - 40 && wantGas && shiftCutTimer <= 0) {
        limiterPhase += safeDt * 18 * Math.PI * 2;
        limiterCut = Math.sin(limiterPhase) > 0.15 ? 0.08 : 1;
        targetRpm = Math.min(
          redlineRpm + 80,
          limiterFloorRpm + Math.abs(Math.sin(limiterPhase * 0.5)) * (redlineRpm - limiterFloorRpm)
        );
        shiftState = 'limiter';
      } else if (shiftCutTimer <= 0) {
        shiftState = 'none';
        limiterPhase = 0;
      }

      rpm += (targetRpm - rpm) * (1 - Math.exp(-rpmSmoothing * safeDt));
      rpm = THREE.MathUtils.clamp(rpm, idleRpm, redlineRpm + 100);

      const rpmRatio = Math.min(
        Math.max((rpm - idleRpm) / (redlineRpm - idleRpm), 0),
        1
      );
      const torque = evalTorqueCurve(rpmRatio);

      // Drive force normalized by car-specific accelScale & aero equilibrium,
      // plus brief engine-braking impulse dip on downshifts.
      const shiftMultiplier = shiftCutTimer > 0 ? 0.08 : 1.0;
      const scuffDrag = speed > 0 ? scrapeDamage * scrapeDamageMaxDrag : 0;
      const dragDecel =
        speed > 0
          ? SPEED_CONFIG.rollingDrag + scuffDrag + activeAeroDrag * speed * speed
          : 0;
      const effectiveMaxSpeed =
        activeMaxSpeedMs * (1 - scrapeDamage * scrapeDamageMaxSpeedLoss);
      const downshiftDipDecel =
        downshiftJerkTimer > 0 && speed > 1.5
          ? downshiftJerkStrength * 8.5 * (downshiftJerkTimer / 0.155)
          : 0;
      // Continuous engine braking whenever speed exceeds the current gear's redline ceiling.
      const currentGearCeiling =
        gearMaxSpeed[Math.max(0, Math.min(gearRatios.length - 1, gear - 1))];
      const overSpeed = speed > currentGearCeiling ? speed - currentGearCeiling : 0;
      const overRevEngineBrake =
        overSpeed > 0 ? Math.min(28, 6.5 + overSpeed * 2.2) : 0;

      const carMass = Math.max(0.5, Number(activeSpec.massScale) || 1);
      const carBrake = Math.max(0.5, Number(activeSpec.brakeScale) || 1);
      const effBrakeDecel = (SPEED_CONFIG.brakeDecel * carBrake) / Math.sqrt(carMass);
      const effHandbrakeDecel = (SPEED_CONFIG.handbrakeDecel * (0.85 + carBrake * 0.15)) / Math.sqrt(carMass);

      let accel = 0;
      if (wantHandbrake) {
        accel = speed > 0 ? -(effHandbrakeDecel + overRevEngineBrake * 0.35) : 0;
        brakingActive = true;
      } else if (wantBrake) {
        accel =
          speed > 0
            ? -(effBrakeDecel + downshiftDipDecel * 0.45 + overRevEngineBrake * 0.55)
            : 0;
        brakingActive = true;
      } else if (throttleLoad > 0.01) {
        const driveCut = overSpeed > 0 ? 0 : 1;
        const driveAccel =
          (throttleLoad *
            torque *
            currentRatio *
            DRIVETRAIN_CONFIG.finalDrive *
            driveForceScale *
            activeSpec.accelScale *
            shiftMultiplier *
            limiterCut *
            driveCut) /
          carMass;
        accel = driveAccel - dragDecel - downshiftDipDecel - overRevEngineBrake;
      } else {
        // Engine braking slightly higher in lower gears + downshift bite + ceiling drag.
        const engineBrake = speed > 0.5 ? (0.38 * currentRatio) / Math.sqrt(carMass) : 0;
        accel = -(dragDecel + engineBrake + downshiftDipDecel + overRevEngineBrake);
      }

      speed = safeFinite(speed + accel * safeDt, 0);
      if (speed <= 0.04 && !wantGas) {
        speed = 0;
        gear = 1;
      } else if (speed > effectiveMaxSpeed) {
        speed = Math.max(0, speed - Math.max(2.5, scuffDrag) * safeDt);
      }

      longAccel = safeFinite((speed - prevSpeed) / safeDt, 0);
      effectiveSpeed = speed;

      // ABS Footbrake (S/Down) decelerates firmly with ZERO wheel lock, smoke, or skid marks.
      // Handbrake (Space) locks the rear wheels, triggering smoke, skid marks, and drift slip.
      if (wantHandbrake && speed > 1.5) {
        handbrakeLocked = true;
        absActive = false;
        brakeScrub = Math.min(1, speed / 24);
      } else if (wantBrake && speed > 3) {
        handbrakeLocked = false;
        absActive = true;
        brakeScrub = 0;
      } else {
        handbrakeLocked = false;
        absActive = false;
        brakeScrub = 0;
      }
    }

    // --- Kinematic bicycle steering model (zero sideways hovering at low speed) ---
    const absSpeed = Math.abs(effectiveSpeed);
    const keySteer = (rightHeld ? 1 : 0) - (leftHeld ? 1 : 0);
    let steerInput = keySteer;

    if (touchIsDragging && keySteer === 0) {
      steerInput = THREE.MathUtils.clamp((dragTargetX - currentX) / 1.6, -1, 1);
      if (absSpeed <= 0.05) {
        dragTargetX = currentX;
      }
    } else if (steerInput === 0 && touchHoldDir !== 0) {
      steerInput = touchHoldDir;
    }

    // Per-car speed-dependent steering lock & sensitivity scaled from activeSpec.turnRate.
    const carTurnRate = Math.max(0.6, Number(activeSpec.turnRate) || 1);
    const carGrip = Math.max(0.65, Number(activeSpec.lateralGrip) || 1);
    const carBodyRoll = Math.max(0.45, Number(activeSpec.bodyRoll) || 1);
    const effSteerSpeedScale = steerSpeedScale * (0.78 + carTurnRate * 0.26);
    const maxEffectiveSteer =
      (maxWheelSteerAngle * (0.86 + carTurnRate * 0.14)) /
      (1 + (absSpeed / effSteerSpeedScale) * (absSpeed / effSteerSpeedScale));

    if (Math.abs(steerInput) > 0.001) {
      const targetSteer = steerInput * maxEffectiveSteer;
      const steerRate =
        steerInputRate *
        carTurnRate *
        (steerAngle !== 0 && Math.sign(steerAngle) !== Math.sign(steerInput) ? 2.1 : 1);
      const maxDelta = steerRate * safeDt;
      const delta = targetSteer - steerAngle;
      if (Math.abs(delta) <= maxDelta) {
        steerAngle = targetSteer;
      } else {
        steerAngle += Math.sign(delta) * maxDelta;
      }
      // Always honor current speed-dependent lock envelope.
      steerAngle = THREE.MathUtils.clamp(steerAngle, -maxEffectiveSteer, maxEffectiveSteer);
    } else {
      // Speed-dependent self-centering torque snaps front wheels back smoothly.
      const centerRate = (wheelCenterBase + absSpeed * wheelCenterSpeedGain) * (0.85 + carTurnRate * 0.15);
      steerAngle *= Math.exp(-centerRate * safeDt);
      if (Math.abs(steerAngle) < 0.0008) {
        steerAngle = 0;
      }
    }

    // Visual front wheels strictly follow real steerAngle (turns even while parked).
    for (let i = 0; i < frontSteerPivots.length; i++) {
      frontSteerPivots[i].rotation.y = -steerAngle;
    }
    for (let i = 0; i < activeGlbFrontWheels.length; i++) {
      activeGlbFrontWheels[i].rotation.y = -steerAngle;
    }

    // Kinematic bicycle yaw rate: strictly locked when parked (|speed| <= 0.1).
    guardrailContactSide = 0;
    guardrailScrapeIntensity = 0;

    if (absSpeed <= 0.1) {
      yawRate = 0;
      vx = 0;
      lateralAccel = 0;
      driftAngle = 0;
      driftVelocity = 0;
      isDrifting = false;
      // Front wheels still pivot visibly; chassis x, heading, and body roll stay locked.
      currentRoll = 0;
      rollVelocity = 0;
    } else {
      const wantDrift =
        externalSpeed === null &&
        handbrakeHeld &&
        absSpeed >= driftMinSpeed &&
        Math.abs(steerAngle) > driftMinSteerAngle;

      // Slightly higher yaw authority during handbrake slip so the nose dives into drifts.
      const yawScale = wantDrift ? 1.22 : 1.0;
      const safeTanSteer = safeFinite(Math.tan(THREE.MathUtils.clamp(steerAngle, -0.75, 0.75)), 0);
      yawRate = safeFinite((effectiveSpeed / Math.max(wheelbase, 0.5)) * safeTanSteer * yawScale, 0);
      heading = safeFinite(heading + yawRate * safeDt, 0);

      // Gentle caster alignment torque always pulls heading straight back to 0 (no scuff steering pull).
      if (Math.abs(steerInput) <= 0.001) {
        const alignRate = (headingAlignBase + absSpeed * headingAlignSpeedGain) * (0.82 + carTurnRate * 0.22);
        heading *= Math.exp(-alignRate * safeDt);
        if (Math.abs(heading) < 0.0006) {
          heading = 0;
        }
      }

      // Clamp heading so the player stays oriented down the straight highway corridor.
      heading = THREE.MathUtils.clamp(heading, -maxHeading, maxHeading);

      // Move laterally strictly along the car's true travel heading vector.
      vx = safeFinite(Math.sin(heading) * effectiveSpeed, 0);
      currentX = safeFinite(currentX + vx * safeDt, currentX);

      // Scrape/slide cleanly along guardrails by zeroing only the outward heading component.
      const hitGuardrail = clampToGuardrails(effectiveSpeed);
      if (currentX >= maxOffsetX - 0.015) {
        guardrailContactSide = 1;
      } else if (currentX <= -maxOffsetX + 0.015) {
        guardrailContactSide = -1;
      }

      if (guardrailContactSide !== 0 && effectiveSpeed > 0.5) {
        const inwardPush = Math.max(0, safeFinite(steerInput, 0) * guardrailContactSide);
        const speedScale = Math.min(1, Math.max(0, effectiveSpeed / 26));
        const rawScrape =
          speedScale * (0.45 + inwardPush * 0.55) * (hitGuardrail ? 1.0 : 0.72);
        guardrailScrapeIntensity = THREE.MathUtils.clamp(safeFinite(rawScrape, 0), 0, 1);
        // Apply realistic lateral rail friction bleed without acting like a brick wall.
        if (externalSpeed === null) {
          speed = Math.max(
            0,
            safeFinite(
              speed - guardrailScrapeDrag * guardrailScrapeIntensity * speedScale * safeDt,
              speed
            )
          );
          effectiveSpeed = speed;
          if (guardrailScrapeIntensity > 0.05 && speed > 5) {
            scrapeDamage = THREE.MathUtils.clamp(
              scrapeDamage + guardrailScrapeIntensity * scrapeDamageAccumRate * safeDt,
              0,
              1
            );
          }
        }
      }

      // Progressive rear-slip drift angle scaled by per-car lateralGrip
      // (lower grip steps out easier; higher grip stays planted).
      let targetDrift = 0;
      const effMaxDrift = maxDriftAngle / Math.sqrt(carGrip);
      if (wantDrift && guardrailContactSide === 0) {
        const speedFactor = Math.min(1, (absSpeed - driftMinSpeed) / 22);
        targetDrift = THREE.MathUtils.clamp(
          (steerAngle * driftGain * (0.65 + speedFactor * 0.55) * 1.45) / carGrip,
          -effMaxDrift,
          effMaxDrift
        );
        // Counter-steering holds or straightens the slip smoothly.
        if (driftAngle !== 0 && Math.sign(steerInput) !== Math.sign(driftAngle)) {
          targetDrift *= 0.45;
        }
      }
      const driftError = targetDrift - driftAngle;
      const gripDamp = driftSpringDamping * Math.sqrt(carGrip);
      driftVelocity = safeFinite(
        driftVelocity +
          (driftError * driftSpringStiffness * carGrip - driftVelocity * gripDamp) * safeDt,
        0
      );
      driftAngle = THREE.MathUtils.clamp(
        safeFinite(driftAngle + driftVelocity * safeDt, 0),
        -effMaxDrift,
        effMaxDrift
      );
      if (!wantDrift && absSpeed < driftMinSpeed && (Math.abs(driftAngle) > 0.001 || Math.abs(driftVelocity) > 0.005)) {
        // Keep rear tires planted and tracking straight at low creeping speeds (handbrake untouched).
        const lowGrip = Math.exp(-14 * safeDt);
        driftAngle *= lowGrip;
        driftVelocity *= lowGrip;
      } else if (!wantDrift && Math.abs(driftAngle) < 0.002 && Math.abs(driftVelocity) < 0.01) {
        driftAngle = 0;
        driftVelocity = 0;
      }
      isDrifting = Math.abs(driftAngle) > 0.045;

      // True physics lateral acceleration: a_y = speed * yawRate.
      lateralAccel = hitGuardrail ? 0 : safeFinite(effectiveSpeed * yawRate, 0);

      // Outward body roll scaled by per-car bodyRoll factor
      // (heavy muscle leans deeply; featherweight open-cockpit dart stays flat).
      const speedRollFactor = Math.min(1, absSpeed / 18);
      const steerBlend = Math.min(1, 0.35 + Math.abs(steerInput) * 0.65);
      const effMaxRoll = maxRoll * carBodyRoll;
      const targetRoll = THREE.MathUtils.clamp(
        lateralAccel * rollAccelFactor * carBodyRoll * speedRollFactor * steerBlend,
        -effMaxRoll,
        effMaxRoll
      );
      const rollBlend = 1 - Math.exp(-(16 / Math.sqrt(carBodyRoll)) * safeDt);
      currentRoll = THREE.MathUtils.clamp(
        safeFinite(currentRoll + (targetRoll - currentRoll) * rollBlend, 0),
        -effMaxRoll,
        effMaxRoll
      );
      rollVelocity = 0;

      if (Math.abs(targetRoll) < 0.0005 && Math.abs(currentRoll) < 0.0004) {
        currentRoll = 0;
      }

      // Elevate tire scrub intensity naturally when sliding sideways.
      if (isDrifting && externalSpeed === null) {
        brakeScrub = Math.max(
          brakeScrub,
          Math.min(1, Math.abs(driftAngle) / (maxDriftAngle * 0.85))
        );
      }
    }

    // Forward pitch squat (positive X lifts nose on throttle) & dive (negative X dips nose on brake)
    // plus crisp two-stage upshift bob (torque-cut nose dip -> re-engagement rear-squat kick)
    // and downshift weight-transfer dive, all scaled by per-car bodyRoll.
    if (Math.abs(downshiftPitchOffset) > 0.0002) {
      downshiftPitchOffset *= Math.exp(-9.5 * safeDt);
      if (Math.abs(downshiftPitchOffset) < 0.0003) downshiftPitchOffset = 0;
    }
    let upshiftPitchOffset = 0;
    if (upshiftAnimTimer >= 0) {
      const cutEnd = Math.max(0.06, activeShiftCutDuration);
      if (upshiftAnimTimer < cutEnd) {
        const u = upshiftAnimTimer / cutEnd;
        upshiftPitchOffset = -0.024 * Math.sin(u * Math.PI); // quick torque-cut nose dip
      } else {
        const k = Math.min(1, (upshiftAnimTimer - cutEnd) / 0.2);
        upshiftPitchOffset = 0.038 * Math.sin(k * Math.PI) * (1 - k * 0.3); // crisp rear-squat kick!
      }
    }
    if (Math.abs(upshiftRollTwist) > 0.0002) {
      upshiftRollTwist *= Math.exp(-11 * safeDt);
      if (Math.abs(upshiftRollTwist) < 0.0003) upshiftRollTwist = 0;
    }

    const effBodyRoll = Math.max(1, carBodyRoll);
    const targetPitch = THREE.MathUtils.clamp(
      (longAccel * pitchAccelFactor + downshiftPitchOffset + upshiftPitchOffset) * carBodyRoll +
        showcasePitchOffset,
      -maxPitchDive * effBodyRoll,
      (maxPitchLift + 0.026) * effBodyRoll
    );
    const pitchBlend = 1 - Math.exp(-pitchDamping * safeDt);
    currentPitch += (targetPitch - currentPitch) * pitchBlend;

    if (
      Math.abs(longAccel) < 0.1 &&
      Math.abs(showcasePitchOffset) < 0.0005 &&
      Math.abs(upshiftPitchOffset) < 0.0005 &&
      Math.abs(currentPitch) < 0.0004
    ) {
      currentPitch = 0;
    }

    // Visual chassis orientation includes rear-slip driftAngle on top of travel heading.
    carGroup.position.x = currentX;
    carGroup.position.z = zPosition + showcaseZOffset;
    carGroup.rotation.y = -(heading + driftAngle);
    bodyGroup.rotation.x = currentPitch;
    bodyGroup.rotation.z = currentRoll + upshiftRollTwist;
    bodyGroup.position.y =
      BODY_PIVOT_Y - Math.abs(currentRoll) * rollSquatFactor - Math.max(0, upshiftPitchOffset) * 0.45;

    // --- Functional brake lights, reverse lamps, and ambient-scaled headlights ---
    let targetBrakeLight = 0;
    if (brakingActive) {
      targetBrakeLight = 1;
    } else if (externalSpeed === null && effectiveSpeed > 18 && longAccel < brakeLightAutoDecel) {
      targetBrakeLight = 0.65;
    }
    const brakeLightBlend = 1 - Math.exp(-brakeLightDamping * safeDt);
    brakeLightIntensity += (targetBrakeLight - brakeLightIntensity) * brakeLightBlend;

    // Strong cruise vs. brake separation across factory rear lamps, halos, and road bounce:
    //   Day idle: 0.08 emissive, color 0x220202
    //   Dusk/Night cruise: 0.24 emissive, color 0x4a0505, low halo/pool (~0.16)
    //   Footbrake (S/ArrowDown) or Handbrake (Space): 1.95 emissive, color 0xee1212, flare (~0.80)
    const idleEmi = ambientDarkness <= 0.2 ? 0.08 : 0.08 + ((ambientDarkness - 0.2) / 0.8) * 0.16;
    const brakeGlow = idleEmi + brakeLightIntensity * (1.95 - idleEmi);
    const idleColor = ambientDarkness <= 0.2 ? runningTailColor : duskTailColor;

    taillightMat.emissiveIntensity = brakeGlow;
    taillightMat.color.lerpColors(idleColor, brakeTailColor, brakeLightIntensity);

    glbTailLensMat.emissiveIntensity = brakeGlow;
    glbTailLensMat.color.lerpColors(idleColor, brakeTailColor, brakeLightIntensity);

    for (let i = 0; i < activeGlbTailMats.length; i++) {
      const tm = activeGlbTailMats[i];
      tm.emissiveIntensity = brakeGlow;
      tm.color.lerpColors(idleColor, brakeTailColor, brakeLightIntensity);
    }

    const idleHalo = ambientDarkness <= 0.2 ? 0.04 : 0.04 + ((ambientDarkness - 0.2) / 0.8) * 0.12;
    haloMat.opacity = idleHalo + brakeLightIntensity * (0.82 - idleHalo);
    haloMesh.scale.set(
      0.8 + brakeLightIntensity * 0.18,
      0.42 + brakeLightIntensity * 0.28,
      1
    );

    glbTailMat.opacity = Math.min(0.84, idleHalo + brakeLightIntensity * (0.82 - idleHalo));
    const tailScaleBoost = 1 + brakeLightIntensity * 0.34;
    const al = activeTailAnchors.left;
    const ar = activeTailAnchors.right;
    glbTailLeft.scale.set(al.w * 1.15 * tailScaleBoost, al.h * 1.25 * tailScaleBoost, 1);
    glbTailRight.scale.set(ar.w * 1.15 * tailScaleBoost, ar.h * 1.25 * tailScaleBoost, 1);
    if (activeTailAnchors.centerBar) {
      const ac = activeTailAnchors.centerBar;
      glbTailCenter.scale.set(ac.w * 1.15 * tailScaleBoost, ac.h * 1.25 * tailScaleBoost, 1);
    }
    const idlePool = ambientDarkness <= 0.2 ? 0 : 0.15 * ((ambientDarkness - 0.2) / 0.8);
    rearPoolMat.opacity = Math.min(0.82, idlePool + brakeLightIntensity * (0.8 - idlePool));

    // Reverse lights only activate when moving backward (speed < -0.2).
    const reversing = effectiveSpeed < -0.2;
    reverseMat.color.copy(reversing ? reverseOnColor : reverseOffColor);

    // Headlight projection scales smoothly with ambient darkness (keeps feathered seam-free texture).
    const lightScale = 0.25 + ambientDarkness * 0.75;
    beamMat.opacity = lightScale;
    headlightMat.color.lerpColors(
      headlightDimColor,
      headlightBrightColor,
      lightScale
    );

    if (debugHelper) {
      getBounds(boundsBox);
    }

    // Spin wheels proportionally to actual forward speed (lock rear wheels on handbrake).
    const angularDelta = (effectiveSpeed / wheelRadius) * safeDt;
    for (let i = 0; i < wheels.length; i++) {
      // indices 0,1 = front, 2,3 = rear
      if (handbrakeLocked && i >= 2) continue;
      wheels[i].rotation.x -= angularDelta;
    }
    for (let i = 0; i < activeGlbFrontWheels.length; i++) {
      activeGlbFrontWheels[i].rotation.x += angularDelta;
    }
    if (!handbrakeLocked) {
      for (let i = 0; i < activeGlbRearWheels.length; i++) {
        activeGlbRearWheels[i].rotation.x += angularDelta;
      }
    }
  }

  /**
   * Returns the player's current world-space bounding box, slightly inset
   * for fair collision checks.
   */
  function getBounds(out = boundsBox) {
    const cx = carGroup.position.x;
    const cz = carGroup.position.z;
    out.min.set(cx - halfW, minY, cz - halfL);
    out.max.set(cx + halfW, maxY, cz + halfL);
    return out;
  }

  const MAX_CRASH_HEADING = 2.4; // ~137 deg realistic spinout after severe heavy-vehicle impact

  function clampCrashGuardrail() {
    guardrailContactSide = 0;
    guardrailScrapeIntensity = 0;
    if (currentX > maxOffsetX) {
      currentX = maxOffsetX;
      guardrailContactSide = 1;
      guardrailScrapeIntensity = Math.min(1, Math.max(0.25, Math.abs(crashVx) / 10 + crashForwardSpeed / 36));
      if (crashVx > 0.6) {
        crashVx = -crashVx * 0.36;
        crashYawRate *= 0.68;
      } else if (crashVx > 0) {
        crashVx = 0;
      }
    } else if (currentX < -maxOffsetX) {
      currentX = -maxOffsetX;
      guardrailContactSide = -1;
      guardrailScrapeIntensity = Math.min(1, Math.max(0.25, Math.abs(crashVx) / 10 + crashForwardSpeed / 36));
      if (crashVx < -0.6) {
        crashVx = -crashVx * 0.36;
        crashYawRate *= 0.68;
      } else if (crashVx < 0) {
        crashVx = 0;
      }
    }
    carGroup.position.x = currentX;
  }

  function applyCrashImpulse(impulseVx, nextForwardSpeed, impulseYawRate, rollJolt, pushX, pitchJolt = -0.05) {
    const prevX = currentX;
    currentX = THREE.MathUtils.clamp(currentX + pushX, -maxOffsetX, maxOffsetX);
    crashVx = THREE.MathUtils.clamp(impulseVx, -24, 24);
    crashForwardSpeed = Math.max(0, nextForwardSpeed);
    speed = crashForwardSpeed;
    vx = crashVx;
    crashYawRate = THREE.MathUtils.clamp(impulseYawRate, -6.2, 6.2);
    rollVelocity += rollJolt;
    crashPitchImpulse = pitchJolt;
    brakeLightIntensity = 1;
    clampCrashGuardrail();
    if (debugHelper) {
      getBounds(boundsBox);
    }
    return currentX - prevX; // actual displacement applied (so caller shifts leftover onto traffic)
  }

  function resolveCrashNudge(pushX, addVx = 0, addForwardSpeed = 0) {
    const prevX = currentX;
    currentX = THREE.MathUtils.clamp(currentX + pushX, -maxOffsetX, maxOffsetX);
    crashVx = THREE.MathUtils.clamp(crashVx + addVx, -24, 24);
    crashForwardSpeed = THREE.MathUtils.clamp(crashForwardSpeed + addForwardSpeed, 0, SPEED_CONFIG.maxSpeed);
    speed = crashForwardSpeed;
    vx = crashVx;
    clampCrashGuardrail();
    if (debugHelper) {
      getBounds(boundsBox);
    }
    return currentX - prevX;
  }

  function updateCrash(dt) {
    const safeDt = Math.max(dt, 0.0001);
    const friction = Math.exp(-2.15 * safeDt);

    crashVx *= friction;
    crashForwardSpeed *= Math.exp(-1.75 * safeDt);
    crashYawRate *= Math.exp(-1.9 * safeDt);
    crashPitchImpulse *= Math.exp(-5.5 * safeDt);

    currentX += crashVx * safeDt;
    clampCrashGuardrail();

    heading += crashYawRate * safeDt;
    if (heading > MAX_CRASH_HEADING) {
      heading = MAX_CRASH_HEADING;
      if (crashYawRate > 0) crashYawRate = 0;
    } else if (heading < -MAX_CRASH_HEADING) {
      heading = -MAX_CRASH_HEADING;
      if (crashYawRate < 0) crashYawRate = 0;
    }

    speed = crashForwardSpeed;
    vx = crashVx;

    // Settle spring roll & pitch jolt violently after impact.
    const rollError = 0 - currentRoll;
    rollVelocity += (rollError * rollSpringStiffness - rollVelocity * rollSpringDamping) * safeDt;
    currentRoll += rollVelocity * safeDt;
    currentPitch += (crashPitchImpulse - currentPitch) * (1 - Math.exp(-10 * safeDt));

    carGroup.position.x = currentX;
    carGroup.rotation.y = -heading;
    bodyGroup.rotation.x = currentPitch;
    bodyGroup.rotation.z = currentRoll;
    bodyGroup.position.y = BODY_PIVOT_Y - Math.abs(currentRoll) * rollSquatFactor;

    // Keep brake lamps blazing rich crimson during crash aftermath.
    taillightMat.color.copy(brakeTailColor);
    taillightMat.emissiveIntensity = 1.95;
    glbTailLensMat.color.copy(brakeTailColor);
    glbTailLensMat.emissiveIntensity = 1.95;
    for (let i = 0; i < activeGlbTailMats.length; i++) {
      activeGlbTailMats[i].color.copy(brakeTailColor);
      activeGlbTailMats[i].emissiveIntensity = 1.95;
    }
    glbTailMat.opacity = 0.82;
    haloMat.opacity = 0.82;
    rearPoolMat.opacity = 0.8;

    const angularDelta = (crashForwardSpeed / wheelRadius) * safeDt;
    for (let i = 0; i < wheels.length; i++) {
      wheels[i].rotation.x -= angularDelta;
    }
    for (let i = 0; i < activeGlbWheels.length; i++) {
      activeGlbWheels[i].rotation.x += angularDelta;
    }
    if (debugHelper) {
      getBounds(boundsBox);
    }
    return crashForwardSpeed;
  }

  function reset() {
    currentX = startX;
    vx = 0;
    speed = SPEED_CONFIG.startSpeed;
    longAccel = 0;
    brakeScrub = 0;
    absActive = false;
    handbrakeLocked = false;
    gear = 1;
    rpm = DRIVETRAIN_CONFIG.idleRpm;
    throttleLoad = 0;
    shiftCutTimer = 0;
    shiftState = 'none';
    manualGearHoldTimer = 0;
    autoShiftCooldown = 0;
    limiterPhase = 0;
    downshiftJerkTimer = 0;
    downshiftJerkStrength = 0;
    downshiftPitchOffset = 0;
    pendingDownshiftJump = 0;
    upshiftAnimTimer = -1;
    upshiftRollTwist = 0;
    steerAngle = 0;
    heading = 0;
    driftAngle = 0;
    driftVelocity = 0;
    isDrifting = false;
    guardrailContactSide = 0;
    guardrailScrapeIntensity = 0;
    scrapeDamage = 0;
    yawRate = 0;
    lateralAccel = 0;
    currentRoll = 0;
    rollVelocity = 0;
    currentPitch = 0;
    showcaseZOffset = 0;
    showcasePitchOffset = 0;
    brakeLightIntensity = 0;
    crashVx = 0;
    crashForwardSpeed = 0;
    crashYawRate = 0;
    crashPitchImpulse = 0;
    dragTargetX = startX;
    leftHeld = false;
    rightHeld = false;
    gasHeld = false;
    brakeHeld = false;
    handbrakeHeld = false;
    touchGasHeld = false;
    touchBrakeHeld = false;
    activeTouchId = null;
    touchHoldDir = 0;
    touchIsDragging = false;
    carGroup.position.x = currentX;
    carGroup.position.z = zPosition;
    carGroup.rotation.y = 0;
    bodyGroup.rotation.x = 0;
    bodyGroup.rotation.z = 0;
    bodyGroup.position.y = BODY_PIVOT_Y;
    for (let i = 0; i < frontSteerPivots.length; i++) {
      frontSteerPivots[i].rotation.y = 0;
    }
    for (let i = 0; i < activeGlbFrontWheels.length; i++) {
      activeGlbFrontWheels[i].rotation.y = 0;
    }
    taillightMat.color.copy(duskTailColor);
    taillightMat.emissiveIntensity = 0.24;
    glbTailLensMat.color.copy(duskTailColor);
    glbTailLensMat.emissiveIntensity = 0.24;
    for (let i = 0; i < activeGlbTailMats.length; i++) {
      activeGlbTailMats[i].color.copy(duskTailColor);
      activeGlbTailMats[i].emissiveIntensity = 0.24;
    }
    glbTailMat.opacity = 0.16;
    reverseMat.color.copy(reverseOffColor);
    haloMat.opacity = 0.16;
    haloMesh.scale.set(1, 1, 1);
    rearPoolMat.opacity = 0.15;
    if (debugHelper) {
      getBounds(boundsBox);
    }
  }

  function setAmbientDarkness(value) {
    ambientDarkness = THREE.MathUtils.clamp(value, 0, 1);
  }

  // --- Input handling (Keyboard hold + Touch hold-half & horizontal drag/scrub) ---
  function clearHeldInputs() {
    leftHeld = false;
    rightHeld = false;
    gasHeld = false;
    brakeHeld = false;
    handbrakeHeld = false;
    touchGasHeld = false;
    touchBrakeHeld = false;
    activeTouchId = null;
    touchHoldDir = 0;
    touchIsDragging = false;
  }

  function setInputEnabled(enabled) {
    inputEnabled = Boolean(enabled);
    if (!inputEnabled) {
      clearHeldInputs();
    }
  }

  function setGasPressed(pressed) {
    touchGasHeld = Boolean(pressed);
  }

  function setBrakePressed(pressed) {
    touchBrakeHeld = Boolean(pressed);
  }

  function shiftUp() {
    if (!inputEnabled || speed < 0) return false;
    if (gear < DRIVETRAIN_CONFIG.gearRatios.length) {
      gear += 1;
      shiftCutTimer = activeShiftCutDuration;
      shiftState = 'upshift';
      manualGearHoldTimer = MANUAL_GEAR_HOLD_SECONDS;
      autoShiftCooldown = AUTO_SHIFT_COOLDOWN_SECONDS;
      triggerUpshiftAnimation();
      return true;
    }
    return false;
  }

  function shiftDown() {
    if (!inputEnabled || speed < 0) return false;
    if (gear <= 1) return false;
    const targetGear = gear - 1;
    const targetGearMaxSpeed = Math.max(1, gearMaxSpeed[targetGear - 1]);
    const projectedRpm =
      (Math.abs(speed) / targetGearMaxSpeed) * activeSpec.redlineRpm;
    // Money-shift redline inhibitor: refuse downshift if it would over-rev past 105% redline.
    if (projectedRpm > activeSpec.redlineRpm * 1.05) {
      return false;
    }
    const oldRatio = DRIVETRAIN_CONFIG.gearRatios[gear - 1];
    gear = targetGear;
    shiftCutTimer = activeShiftCutDuration * 0.65;
    shiftState = 'downshift';
    manualGearHoldTimer = MANUAL_GEAR_HOLD_SECONDS;
    autoShiftCooldown = AUTO_SHIFT_COOLDOWN_SECONDS;
    triggerDownshiftPhysics(oldRatio, DRIVETRAIN_CONFIG.gearRatios[gear - 1]);
    return true;
  }

  function handleKeyDown(event) {
    if (!inputEnabled) return;
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      if (event.code === 'ArrowLeft') event.preventDefault();
      leftHeld = true;
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      if (event.code === 'ArrowRight') event.preventDefault();
      rightHeld = true;
    } else if (event.code === 'ArrowUp' || event.code === 'KeyW') {
      if (event.code === 'ArrowUp') event.preventDefault();
      gasHeld = true;
    } else if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      if (event.code === 'ArrowDown') event.preventDefault();
      brakeHeld = true;
    } else if (event.code === 'Space') {
      event.preventDefault();
      handbrakeHeld = true;
    } else if (event.code === 'KeyE' && !event.repeat) {
      shiftUp();
    } else if (event.code === 'KeyQ' && !event.repeat) {
      shiftDown();
    }
  }

  function handleKeyUp(event) {
    if (event.code === 'ArrowLeft' || event.code === 'KeyA') {
      leftHeld = false;
    } else if (event.code === 'ArrowRight' || event.code === 'KeyD') {
      rightHeld = false;
    } else if (event.code === 'ArrowUp' || event.code === 'KeyW') {
      gasHeld = false;
    } else if (event.code === 'ArrowDown' || event.code === 'KeyS') {
      brakeHeld = false;
    } else if (event.code === 'Space') {
      handbrakeHeld = false;
    }
  }

  function findTouchById(touchList, id) {
    for (let i = 0; i < touchList.length; i++) {
      if (touchList[i].identifier === id) return touchList[i];
    }
    return null;
  }

  function handleTouchStart(event) {
    if (!inputEnabled) return;
    if (activeTouchId !== null || event.changedTouches.length === 0) return;

    // Ignore touches starting on on-screen pedal / HUD buttons.
    if (event.target && event.target.closest && event.target.closest('[data-no-steer]')) {
      return;
    }

    const touch = event.changedTouches[0];
    activeTouchId = touch.identifier;
    touchStartX = touch.clientX;
    touchLastX = touch.clientX;
    touchIsDragging = false;
    dragTargetX = currentX;

    const midX = (window.innerWidth || document.documentElement.clientWidth) / 2;
    touchHoldDir = touch.clientX < midX ? -1 : 1;
  }

  function handleTouchMove(event) {
    if (!inputEnabled || activeTouchId === null) return;
    const touch = findTouchById(event.touches, activeTouchId);
    if (!touch) return;

    const totalDx = touch.clientX - touchStartX;
    const stepDx = touch.clientX - touchLastX;
    touchLastX = touch.clientX;

    if (!touchIsDragging && Math.abs(totalDx) >= dragDeadzonePx) {
      touchIsDragging = true;
      touchHoldDir = 0;
      dragTargetX = currentX;
    }

    if (touchIsDragging) {
      const screenWidth = Math.max(
        window.innerWidth || document.documentElement.clientWidth,
        1
      );
      const worldDelta = (stepDx / screenWidth) * (maxOffsetX * 2) * touchScrubRange;
      dragTargetX = THREE.MathUtils.clamp(
        dragTargetX + worldDelta,
        -maxOffsetX,
        maxOffsetX
      );
    }
  }

  function handleTouchEnd(event) {
    if (activeTouchId === null) return;
    if (!findTouchById(event.changedTouches, activeTouchId)) return;

    activeTouchId = null;
    touchHoldDir = 0;
    touchIsDragging = false;
  }

  function handleVisibilityChange() {
    if (document.hidden) clearHeldInputs();
  }

  window.addEventListener('keydown', handleKeyDown);
  window.addEventListener('keyup', handleKeyUp);
  window.addEventListener('blur', clearHeldInputs);
  document.addEventListener('visibilitychange', handleVisibilityChange);
  window.addEventListener('touchstart', handleTouchStart, { passive: true });
  window.addEventListener('touchmove', handleTouchMove, { passive: true });
  window.addEventListener('touchend', handleTouchEnd, { passive: true });
  window.addEventListener('touchcancel', handleTouchEnd, { passive: true });

  function setDebugHitboxesVisible(visible) {
    showTailMarkers = Boolean(visible);
    syncTailAnchorMarkers();
    if (visible && !debugHelper) {
      debugHelper = new THREE.Box3Helper(boundsBox, 0x00ff88);
      scene.add(debugHelper);
    }
    if (debugHelper) {
      debugHelper.visible = Boolean(visible);
      if (visible) getBounds(boundsBox);
    }
  }

  function getCornerScrub() {
    const absSpeed = Math.abs(speed);
    const absLat = Math.abs(lateralAccel);
    if (absSpeed < 16 || absLat < 12) return 0;
    return Math.min(1, ((absLat - 12) / 18) * Math.min(1, (absSpeed - 16) / 28));
  }

  function dispose() {
    window.removeEventListener('keydown', handleKeyDown);
    window.removeEventListener('keyup', handleKeyUp);
    window.removeEventListener('blur', clearHeldInputs);
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    window.removeEventListener('touchstart', handleTouchStart);
    window.removeEventListener('touchmove', handleTouchMove);
    window.removeEventListener('touchend', handleTouchEnd);
    window.removeEventListener('touchcancel', handleTouchEnd);

    scene.remove(carGroup);
    if (debugHelper) {
      scene.remove(debugHelper);
      debugHelper.geometry.dispose();
      debugHelper.material.dispose();
    }

    clearActiveGlb();
    const disposedMats = new Set();
    const disposedTex = new Set();
    for (const entry of glbCache.values()) {
      for (const tex of entry.tintedTextures.values()) {
        if (!disposedTex.has(tex)) {
          disposedTex.add(tex);
          tex.dispose();
        }
      }
      entry.tintedTextures.clear();
      entry.scene.traverse((obj) => {
        if (!obj.isMesh) return;
        if (obj.geometry) obj.geometry.dispose();
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        for (const m of mats) {
          if (!m || disposedMats.has(m)) continue;
          disposedMats.add(m);
          if (m.map && !disposedTex.has(m.map)) {
            disposedTex.add(m.map);
            m.map.dispose();
          }
          m.dispose();
        }
      });
    }
    glbCache.clear();

    for (const geo of geometries) geo.dispose();
    for (const mat of materials) mat.dispose();
    for (const tex of textures) tex.dispose();
  }

    return {
    group: carGroup,
    loadCarModel,
    setCarSpec: applyCarSpec,
    getCarSpec: () => activeSpec,
    setShowcasePose: (zOffset = 0, pitchOffset = 0) => {
      showcaseZOffset = Number.isFinite(zOffset) ? zOffset : 0;
      showcasePitchOffset = Number.isFinite(pitchOffset) ? pitchOffset : 0;
      carGroup.position.z = zPosition + showcaseZOffset;
      if (showcaseZOffset !== 0) {
        carGroup.updateMatrixWorld(true);
      }
    },
    setPaintColor,
    getSelectedCar: () => selectedCarFile,
    getSelectedColor: () => selectedPaintHex,
    isTintSupported: () => activeTintSupported,
    getTintNote: () => activeTintNote,
    update,
    updateCrash,
    applyCrashImpulse,
    resolveCrashNudge,
    reset,
    setInputEnabled,
    setGasPressed,
    setBrakePressed,
    setAmbientDarkness,
    setDebugHitboxesVisible,
    shiftUp,
    shiftDown,
    consumeDownshiftEvent: () => {
      const j = pendingDownshiftJump;
      pendingDownshiftJump = 0;
      return j;
    },
    getX: () => currentX,
    getSpeed: () => speed,
    getSpeedRatio: () => Math.min(Math.max(speed / activeMaxSpeedMs, 0), 1),
    getGear: () =>
      speed < -0.2
        ? 'R'
        : speed <= 0.1 && !gasHeld && !touchGasHeld
          ? 'N'
          : gear,
    getRpm: () => rpm,
    getMaxRpm: () => activeSpec.redlineRpm,
    getRpmRatio: () =>
      Math.min(
        Math.max(
          (rpm - DRIVETRAIN_CONFIG.idleRpm) /
            (activeSpec.redlineRpm - DRIVETRAIN_CONFIG.idleRpm),
          0
        ),
        1
      ),
    getShiftState: () => shiftState,
    getThrottleLoad: () => throttleLoad,
    getBrakeInput: () => (brakeHeld || touchBrakeHeld || handbrakeHeld ? 1 : 0),
    getBrakeScrub: () => brakeScrub,
    getAbsActive: () => absActive,
    getHandbrakeLocked: () => handbrakeLocked,
    getRearWheelTrack: () => activeRearTrack,
    getCornerScrub,
    getBrakeLightIntensity: () => brakeLightIntensity,
    getLongAccel: () => longAccel,
    getLateralAccel: () => lateralAccel,
    getSteerAngle: () => steerAngle,
    getHeading: () => heading,
    getDriftAngle: () => driftAngle,
    getIsDrifting: () => isDrifting,
    getChassisYaw: () => -(heading + driftAngle),
    getGuardrailContactSide: () => guardrailContactSide,
    getGuardrailScrapeIntensity: () => guardrailScrapeIntensity,
    getScrapeDamage: () => scrapeDamage,
    getHalfExtents: () => ({ halfW, halfL }),
    getVelocityX: () => vx,
    getMaxOffsetX: () => maxOffsetX,
    getBounds,
    dispose,
  };
}
