import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

/**
 * Non-player traffic GLB mapping (optional — sculpted procedural rigs stay instant & cohesive).
 * Taillight offsets sit strictly flush on each normalized GLB's rear fascia.
 */
const TRAFFIC_GLB_MAP = Object.freeze({
  sedan: Object.freeze({ file: 'mobil.glb', tail: Object.freeze({ x: 0.78, y: 1.43, z: 2.34 }), tw: 0.34, th: 0.14 }),
  suv: Object.freeze({ file: 'jeep.glb', tail: Object.freeze({ x: 0.74, y: 2.06, z: 1.8 }), tw: 0.3, th: 0.14 }),
  minivan: Object.freeze({ file: 'van.glb', tail: Object.freeze({ x: 0.88, y: 2.28, z: 2.24 }), tw: 0.28, th: 0.18 }),
  wagon: Object.freeze({ file: 'police.glb', tail: Object.freeze({ x: 0.44, y: 1.56, z: 2.16 }), tw: 0.34, th: 0.14 }),
  pickup: Object.freeze({ file: 'armor.glb', tail: Object.freeze({ x: 0.64, y: 1.71, z: 2.24 }), tw: 0.32, th: 0.14 }),
  coupe: Object.freeze({ file: 'coupe.glb', tail: Object.freeze({ x: 0.67, y: 1.73, z: 1.94 }), tw: 0.36, th: 0.14 }),
  hatchback: Object.freeze({ file: 'lamb.glb', tail: Object.freeze({ x: 0.63, y: 1.07, z: 2.18 }), tw: 0.38, th: 0.13 }),
});

/**
 * Merges an array of positioned BufferGeometries into one non-indexed BufferGeometry.
 */
function mergeGeometries(parts) {
  let totalVertices = 0;
  const normalized = [];

  for (let i = 0; i < parts.length; i++) {
    const raw = parts[i];
    if (!raw) continue;
    const ni = raw.index ? raw.toNonIndexed() : raw;
    if (ni !== raw) raw.dispose();
    if (!ni.attributes.normal) {
      ni.computeVertexNormals();
    }
    totalVertices += ni.attributes.position.count;
    normalized.push(ni);
  }
  if (!totalVertices) return null;

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);

  let offset = 0;
  for (let i = 0; i < normalized.length; i++) {
    const part = normalized[i];
    const pos = part.attributes.position.array;
    const norm = part.attributes.normal.array;
    positions.set(pos, offset);
    normals.set(norm, offset);
    offset += pos.length;
    part.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingSphere();
  return merged;
}

function makeBox(w, h, d, x, y, z, rx = 0, ry = 0, rz = 0) {
  const geo = new THREE.BoxGeometry(w, h, d);
  if (rx) geo.rotateX(rx);
  if (ry) geo.rotateY(ry);
  if (rz) geo.rotateZ(rz);
  geo.translate(x, y, z);
  return geo;
}

function makeCylinderX(radius, length, x, y, z, segments = 14) {
  const geo = new THREE.CylinderGeometry(radius, radius, length, segments);
  geo.rotateZ(Math.PI / 2);
  geo.translate(x, y, z);
  return geo;
}

function makeCylinderZ(radiusTop, radiusBottom, length, x, y, z, segments = 18) {
  const geo = new THREE.CylinderGeometry(radiusTop, radiusBottom, length, segments);
  geo.rotateX(Math.PI / 2);
  geo.translate(x, y, z);
  return geo;
}

/**
 * Extrudes a 2D side profile (x = -nose..+rear, y = height above asphalt)
 * centered on X with front strictly facing -Z.
 */
function makeExtrudedProfile(points, totalWidth, bevelThickness = 0.045, bevelSize = 0.025) {
  const shape = new THREE.Shape();
  shape.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) {
    shape.lineTo(points[i][0], points[i][1]);
  }
  shape.closePath();

  const innerDepth = Math.max(0.1, totalWidth - bevelThickness * 2);
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: innerDepth,
    bevelEnabled: bevelThickness > 0 || bevelSize > 0,
    bevelThickness,
    bevelSize,
    bevelSegments: 2,
    curveSegments: 1,
  });

  geo.translate(0, 0, -innerDepth / 2);
  geo.rotateY(-Math.PI / 2);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Builds shared 3-part wheel geometry set (rubber tire + alloy rim dish + chrome spokes/hub)
 * so every vehicle wheel spins unmistakably at both low and highway speeds.
 */
function buildWheelRig(radius, width, xOffset, zPositions, segments = 16) {
  const singleTire = makeCylinderX(radius, width, 0, 0, 0, segments);
  const singleDish = makeCylinderX(radius * 0.64, width + 0.012, 0, 0, 0, 12);
  const singleSpokes = mergeGeometries([
    makeCylinderX(radius * 0.24, width + 0.036, 0, 0, 0, 10),
    makeBox(width + 0.032, radius * 1.12, radius * 0.13, 0, 0, 0),
    makeBox(width + 0.032, radius * 0.13, radius * 1.12, 0, 0, 0),
  ]);
  return {
    singleTire,
    singleDish,
    singleSpokes,
    radius,
    width,
    xOffset,
    zPositions,
  };
}

function makeShadow(width, length) {
  return new THREE.PlaneGeometry(width, length).rotateX(-Math.PI / 2);
}

/**
 * Creates a tight crimson radial taillight bloom texture (zero washed-out amber blobs).
 */
function createTaillightGlowTexture() {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0.0, 'rgba(255, 26, 26, 0.92)');
  grad.addColorStop(0.35, 'rgba(235, 16, 20, 0.42)');
  grad.addColorStop(0.75, 'rgba(150, 8, 12, 0.1)');
  grad.addColorStop(1.0, 'rgba(90, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createContactShadowTexture() {
  const w = 64;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');

  ctx.save();
  ctx.translate(w / 2, h / 2);
  ctx.scale(1, 2.0);
  const grad = ctx.createRadialGradient(0, 0, 6, 0, 0, 28);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.78)');
  grad.addColorStop(0.68, 'rgba(0, 0, 0, 0.44)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(0, 0, 28, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Vehicle registry definitions (7 cars + 4 heavy bus/truck classes).
 * Logical dimensions match rendered bumper/fender extents for exact OBB/SAT proxies.
 */
export const VEHICLE_SPECS = Object.freeze({
  hatchback: Object.freeze({
    id: 'hatchback',
    category: 'car',
    mass: 1100,
    weight: 0.08,
    width: 1.76,
    height: 1.44,
    length: 3.95,
    wheelRadius: 0.29,
    minOwnSpeed: 14,
    maxOwnSpeed: 18,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.06 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xb2bac6 }),
      Object.freeze({ primary: 0xe0e5ec }),
      Object.freeze({ primary: 0x5d7a98 }),
      Object.freeze({ primary: 0x3c434f }),
    ]),
  }),

  sedan: Object.freeze({
    id: 'sedan',
    category: 'car',
    mass: 1450,
    weight: 0.2,
    width: 1.82,
    height: 1.4,
    length: 4.5,
    wheelRadius: 0.31,
    minOwnSpeed: 14.5,
    maxOwnSpeed: 18.5,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.07 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xe4e8ef }),
      Object.freeze({ primary: 0x242a35 }),
      Object.freeze({ primary: 0x24426b }),
      Object.freeze({ primary: 0x4b5360 }),
    ]),
  }),

  coupe: Object.freeze({
    id: 'coupe',
    category: 'car',
    mass: 1380,
    weight: 0.07,
    width: 1.94,
    height: 1.28,
    length: 4.4,
    wheelRadius: 0.32,
    minOwnSpeed: 15.5,
    maxOwnSpeed: 19.5,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.07 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0x466687 }),
      Object.freeze({ primary: 0x995838 }),
      Object.freeze({ primary: 0x626b78 }),
      Object.freeze({ primary: 0xd9dce0 }),
    ]),
  }),

  suv: Object.freeze({
    id: 'suv',
    category: 'car',
    mass: 2100,
    weight: 0.16,
    width: 1.92,
    height: 1.78,
    length: 4.65,
    wheelRadius: 0.38,
    minOwnSpeed: 12.5,
    maxOwnSpeed: 16.5,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.07 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0x255446 }),
      Object.freeze({ primary: 0xa8b2bf }),
      Object.freeze({ primary: 0xe2e7ee }),
      Object.freeze({ primary: 0x496684 }),
    ]),
  }),

  wagon: Object.freeze({
    id: 'wagon',
    category: 'car',
    mass: 2100,
    weight: 0.09,
    width: 1.84,
    height: 1.48,
    length: 4.78,
    wheelRadius: 0.31,
    minOwnSpeed: 13,
    maxOwnSpeed: 17,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.07 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0x4a525e }),
      Object.freeze({ primary: 0x4a5952 }),
      Object.freeze({ primary: 0xb5a68e }),
      Object.freeze({ primary: 0x233857 }),
    ]),
  }),

  pickup: Object.freeze({
    id: 'pickup',
    category: 'car',
    mass: 2300,
    weight: 0.08,
    width: 2.04,
    height: 1.88,
    length: 5.36,
    wheelRadius: 0.39,
    minOwnSpeed: 12,
    maxOwnSpeed: 15.5,
    hitboxInset: Object.freeze({ x: 0.05, y: 0.04, z: 0.08 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0x9e8c6c }),
      Object.freeze({ primary: 0x333944 }),
      Object.freeze({ primary: 0xe0e5eb }),
      Object.freeze({ primary: 0x525e48 }),
    ]),
  }),

  minivan: Object.freeze({
    id: 'minivan',
    category: 'car',
    mass: 2600,
    weight: 0.11,
    width: 1.96,
    height: 1.88,
    length: 4.9,
    wheelRadius: 0.34,
    minOwnSpeed: 11.5,
    maxOwnSpeed: 15,
    hitboxInset: Object.freeze({ x: 0.04, y: 0.04, z: 0.07 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xe4e8ee }),
      Object.freeze({ primary: 0xaeb7c4 }),
      Object.freeze({ primary: 0x6b2f3d }),
      Object.freeze({ primary: 0x253c5e }),
    ]),
  }),

  boxTruck: Object.freeze({
    id: 'boxTruck',
    category: 'heavy',
    mass: 9500,
    weight: 0.06,
    width: 2.34,
    height: 3.12,
    length: 7.8,
    wheelRadius: 0.44,
    minOwnSpeed: 9.5,
    maxOwnSpeed: 12.5,
    hitboxInset: Object.freeze({ x: 0.05, y: 0.04, z: 0.09 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xe2e6ed, secondary: 0xd8dde6 }),
      Object.freeze({ primary: 0xaab2bd, secondary: 0xc2c9d3 }),
      Object.freeze({ primary: 0x233c63, secondary: 0xe0e5ec }),
    ]),
  }),

  tankerFlatbed: Object.freeze({
    id: 'tankerFlatbed',
    category: 'heavy',
    mass: 18000,
    weight: 0.06,
    width: 2.38,
    height: 3.12,
    length: 8.6,
    wheelRadius: 0.46,
    minOwnSpeed: 9,
    maxOwnSpeed: 12,
    hitboxInset: Object.freeze({ x: 0.05, y: 0.04, z: 0.09 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xbcc6d4, secondary: 0x454e5d }), // brushed stainless + slate cab
      Object.freeze({ primary: 0xd6dce5, secondary: 0x28456c }), // fleet white + navy cab
      Object.freeze({ primary: 0xc49538, secondary: 0x3b4352 }), // amber industrial + charcoal
    ]),
  }),

  cityBus: Object.freeze({
    id: 'cityBus',
    category: 'heavy',
    mass: 11500,
    weight: 0.05,
    width: 2.48,
    height: 3.12,
    length: 10.6,
    wheelRadius: 0.5,
    minOwnSpeed: 9.5,
    maxOwnSpeed: 12.5,
    hitboxInset: Object.freeze({ x: 0.05, y: 0.04, z: 0.1 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xe3b838, secondary: 0x363d4a }), // transit yellow
      Object.freeze({ primary: 0xe4e8ef, secondary: 0x3a4352 }), // clean white
    ]),
  }),

  coachBus: Object.freeze({
    id: 'coachBus',
    category: 'heavy',
    mass: 11500,
    weight: 0.05,
    width: 2.52,
    height: 3.48,
    length: 11.2,
    wheelRadius: 0.53,
    minOwnSpeed: 10.5,
    maxOwnSpeed: 13.8,
    hitboxInset: Object.freeze({ x: 0.05, y: 0.04, z: 0.1 }),
    variants: Object.freeze([
      Object.freeze({ primary: 0xe5e9f0, secondary: 0x2e3645 }), // coach white
      Object.freeze({ primary: 0xdcb23c, secondary: 0x2e3645 }), // highway yellow
    ]),
  }),
});

export const VEHICLE_IDS = Object.freeze(Object.keys(VEHICLE_SPECS));
export const CAR_VEHICLE_IDS = Object.freeze(
  VEHICLE_IDS.filter((id) => VEHICLE_SPECS[id].category === 'car')
);
export const HEAVY_VEHICLE_IDS = Object.freeze(
  VEHICLE_IDS.filter((id) => VEHICLE_SPECS[id].category === 'heavy')
);

export const MAX_VEHICLE_LENGTH = VEHICLE_IDS.reduce(
  (max, id) => Math.max(max, VEHICLE_SPECS[id].length),
  0
);

export function getVehicleSpec(id) {
  return VEHICLE_SPECS[id];
}

// --- Sculpted Multi-Part Blueprints (grounded y = 0, nose facing -Z) ---

function buildHatchback() {
  const wheelRig = buildWheelRig(0.29, 0.24, 0.76, [-1.2, 1.2], 14);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-1.92, 0.28],
          [1.88, 0.28],
          [1.94, 0.64],
          [1.68, 1.38],
          [1.36, 1.44],
          [-0.22, 1.42],
          [-0.86, 0.86],
          [-1.82, 0.72],
          [-1.96, 0.44],
        ],
        1.74,
        0.04,
        0.025
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.76, 0.16, 0.18, 0, 0.34, 1.88),
      makeBox(1.76, 0.16, 0.18, 0, 0.34, -1.88),
      makeBox(1.78, 0.08, 2.1, 0, 0.3, 0), // rocker skirts
      makeBox(1.26, 0.05, 0.16, 0, 1.44, 1.56, -0.06), // hatch spoiler lip
      makeBox(0.18, 0.08, 0.12, -0.88, 0.9, -0.58), // left mirror
      makeBox(0.18, 0.08, 0.12, 0.88, 0.9, -0.58), // right mirror
    ]),
    chassis: mergeGeometries([
      makeBox(1.56, 0.14, 3.6, 0, 0.26, 0),
    ]),
    chrome: mergeGeometries([
      makeCylinderZ(0.045, 0.045, 0.16, -0.52, 0.28, 1.93, 10),
    ]),
    glass: mergeGeometries([
      makeBox(1.48, 0.44, 1.96, 0, 1.12, 0.36),
      makeBox(1.44, 0.4, 0.1, 0, 1.08, 1.66, -0.35),
      makeBox(1.44, 0.42, 0.1, 0, 1.1, -0.58, 0.56),
    ]),
    housing: mergeGeometries([
      makeBox(0.38, 0.18, 0.05, -0.64, 0.74, 1.93),
      makeBox(0.38, 0.18, 0.05, 0.64, 0.74, 1.93),
      makeBox(0.56, 0.06, 0.04, 0, 1.4, 1.64), // 3rd brake strip bezel
    ]),
    taillights: mergeGeometries([
      makeBox(0.32, 0.12, 0.04, -0.64, 0.74, 1.945),
      makeBox(0.32, 0.12, 0.04, 0.64, 0.74, 1.945),
      makeBox(0.48, 0.04, 0.03, 0, 1.4, 1.655),
    ]),
    headlights: mergeGeometries([
      makeBox(0.3, 0.11, 0.05, -0.58, 0.6, -1.96),
      makeBox(0.3, 0.11, 0.05, 0.58, 0.6, -1.96),
    ]),
    markers: null,
    tailGlow: { x: 0.64, y: 0.74, z: 1.97, w: 0.46, h: 0.24 },
    rearWheelTrack: { x: 0.76, z: 1.2 },
    halfLength: 1.975,
    wheelRig,
    shadow: makeShadow(2.26, 4.45),
  };
}

function buildSedan() {
  const wheelRig = buildWheelRig(0.31, 0.26, 0.8, [-1.36, 1.32], 14);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-2.18, 0.28],
          [2.16, 0.28],
          [2.22, 0.66],
          [2.14, 0.9], // distinct trunk lid
          [1.36, 0.94],
          [0.84, 1.38], // C-pillar
          [-0.42, 1.39], // roof
          [-1.08, 0.86], // A-pillar
          [-2.06, 0.68], // sloped hood
          [-2.24, 0.42],
        ],
        1.8,
        0.045,
        0.025
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.82, 0.16, 0.2, 0, 0.34, 2.16),
      makeBox(1.82, 0.16, 0.2, 0, 0.34, -2.16),
      makeBox(1.84, 0.08, 2.5, 0, 0.28, 0),
      makeBox(1.04, 0.22, 0.08, 0, 0.56, -2.23), // recessed grille
      makeBox(0.18, 0.08, 0.12, -0.92, 0.88, -0.78),
      makeBox(0.18, 0.08, 0.12, 0.92, 0.88, -0.78),
    ]),
    chassis: mergeGeometries([
      makeBox(1.62, 0.14, 4.1, 0, 0.24, 0),
    ]),
    chrome: mergeGeometries([
      makeBox(0.96, 0.03, 0.04, 0, 0.58, -2.27), // grille slat
      makeCylinderZ(0.045, 0.045, 0.16, -0.58, 0.28, 2.2, 10),
      makeCylinderZ(0.045, 0.045, 0.16, 0.58, 0.28, 2.2, 10),
    ]),
    glass: mergeGeometries([
      makeBox(1.56, 0.44, 1.98, 0, 1.12, 0.12),
      makeBox(1.52, 0.42, 0.1, 0, 1.1, 1.12, -0.45),
      makeBox(1.52, 0.42, 0.1, 0, 1.1, -0.78, 0.58),
    ]),
    housing: mergeGeometries([
      makeBox(0.48, 0.16, 0.05, -0.62, 0.78, 2.21),
      makeBox(0.48, 0.16, 0.05, 0.62, 0.78, 2.21),
    ]),
    taillights: mergeGeometries([
      makeBox(0.42, 0.1, 0.04, -0.62, 0.78, 2.225),
      makeBox(0.42, 0.1, 0.04, 0.62, 0.78, 2.225),
    ]),
    headlights: mergeGeometries([
      makeBox(0.36, 0.1, 0.05, -0.62, 0.62, -2.24),
      makeBox(0.36, 0.1, 0.05, 0.62, 0.62, -2.24),
    ]),
    markers: null,
    tailGlow: { x: 0.62, y: 0.78, z: 2.25, w: 0.54, h: 0.24 },
    rearWheelTrack: { x: 0.8, z: 1.32 },
    halfLength: 2.25,
    wheelRig,
    shadow: makeShadow(2.4, 5.1),
  };
}

function buildCoupe() {
  const wheelRig = buildWheelRig(0.32, 0.28, 0.84, [-1.32, 1.34], 16);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-2.12, 0.22],
          [1.96, 0.22],
          [2.12, 0.34],
          [2.15, 0.76],
          [1.86, 0.86],
          [1.08, 0.89],
          [0.36, 1.28], // fastback roof
          [-0.24, 1.28],
          [-0.88, 0.8],
          [-1.8, 0.62],
          [-2.16, 0.46],
          [-2.18, 0.3],
        ],
        1.88,
        0.045,
        0.025
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.88, 0.05, 0.24, 0, 0.22, -2.14), // front splitter
      makeBox(1.58, 0.12, 0.24, 0, 0.3, 2.08), // rear diffuser
      makeBox(0.04, 0.16, 0.2, -0.42, 0.3, 2.13),
      makeBox(0.04, 0.16, 0.2, 0, 0.3, 2.13),
      makeBox(0.04, 0.16, 0.2, 0.42, 0.3, 2.13),
      makeBox(1.92, 0.06, 2.3, 0, 0.24, 0), // side skirts
      makeBox(1.66, 0.05, 0.24, 0, 0.96, 2.02, -0.14), // ducktail / low wing
      makeBox(0.06, 0.16, 0.14, -0.52, 0.9, 1.98),
      makeBox(0.06, 0.16, 0.14, 0.52, 0.9, 1.98),
      makeBox(0.18, 0.075, 0.12, -0.92, 0.84, -0.54),
      makeBox(0.18, 0.075, 0.12, 0.92, 0.84, -0.54),
    ]),
    chassis: mergeGeometries([
      makeBox(1.72, 0.12, 4.0, 0, 0.22, 0),
    ]),
    chrome: mergeGeometries([
      makeCylinderZ(0.05, 0.05, 0.18, -0.62, 0.28, 2.14, 12), // twin exhaust L
      makeCylinderZ(0.05, 0.05, 0.18, 0.62, 0.28, 2.14, 12), // twin exhaust R
    ]),
    glass: mergeGeometries([
      makeBox(1.52, 0.38, 1.72, 0, 1.06, 0.14),
      makeBox(1.48, 0.36, 0.1, 0, 1.02, -0.68, 0.72),
    ]),
    housing: mergeGeometries([
      makeBox(1.62, 0.13, 0.05, 0, 0.71, 2.15),
    ]),
    taillights: mergeGeometries([
      makeBox(1.5, 0.065, 0.04, 0, 0.71, 2.165),
    ]),
    headlights: mergeGeometries([
      makeBox(0.36, 0.07, 0.06, -0.64, 0.54, -2.16),
      makeBox(0.36, 0.07, 0.06, 0.64, 0.54, -2.16),
    ]),
    markers: null,
    tailGlow: { x: 0.58, y: 0.71, z: 2.19, w: 0.56, h: 0.2 },
    rearWheelTrack: { x: 0.84, z: 1.34 },
    halfLength: 2.2,
    wheelRig,
    shadow: makeShadow(2.55, 5.1),
  };
}

function buildSuv() {
  const wheelRig = buildWheelRig(0.38, 0.3, 0.84, [-1.42, 1.4], 16);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-2.24, 0.4],
          [2.22, 0.4],
          [2.28, 0.92],
          [2.16, 1.72],
          [1.82, 1.78],
          [-0.58, 1.78],
          [-1.12, 1.08],
          [-2.14, 0.98],
          [-2.3, 0.56],
        ],
        1.88,
        0.05,
        0.03
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.94, 0.22, 0.24, 0, 0.46, 2.24),
      makeBox(1.94, 0.22, 0.24, 0, 0.46, -2.24),
      makeBox(1.96, 0.12, 2.6, 0, 0.42, 0),
      // Flared squared wheel arches
      makeBox(2.0, 0.14, 0.96, 0, 0.78, -1.42),
      makeBox(2.0, 0.14, 0.96, 0, 0.78, 1.4),
      // Roof rails
      makeBox(0.08, 0.08, 2.1, -0.7, 1.82, 0.58),
      makeBox(0.08, 0.08, 2.1, 0.7, 1.82, 0.58),
      // Rear tailgate spare tire cover
      makeCylinderZ(0.38, 0.38, 0.2, 0, 1.06, 2.28, 14),
      makeBox(0.2, 0.1, 0.14, -0.98, 1.12, -0.84),
      makeBox(0.2, 0.1, 0.14, 0.98, 1.12, -0.84),
    ]),
    chassis: mergeGeometries([
      makeBox(1.66, 0.2, 4.18, 0, 0.32, 0),
    ]),
    chrome: mergeGeometries([
      makeBox(1.06, 0.06, 0.05, 0, 0.78, -2.31), // grille bar
    ]),
    glass: mergeGeometries([
      makeBox(1.68, 0.54, 2.74, 0, 1.38, 0.46),
      makeBox(1.6, 0.5, 0.1, 0, 1.36, 2.22),
      makeBox(1.64, 0.52, 0.12, 0, 1.36, -0.88, 0.48),
    ]),
    housing: mergeGeometries([
      makeBox(0.24, 0.48, 0.05, -0.78, 1.08, 2.27),
      makeBox(0.24, 0.48, 0.05, 0.78, 1.08, 2.27),
    ]),
    taillights: mergeGeometries([
      makeBox(0.16, 0.4, 0.04, -0.78, 1.08, 2.285),
      makeBox(0.16, 0.4, 0.04, 0.78, 1.08, 2.285),
    ]),
    headlights: mergeGeometries([
      makeBox(0.38, 0.14, 0.06, -0.66, 0.84, -2.31),
      makeBox(0.38, 0.14, 0.06, 0.66, 0.84, -2.31),
    ]),
    markers: null,
    tailGlow: { x: 0.78, y: 1.08, z: 2.31, w: 0.3, h: 0.48 },
    rearWheelTrack: { x: 0.84, z: 1.4 },
    halfLength: 2.325,
    wheelRig,
    shadow: makeShadow(2.55, 5.25),
  };
}

function buildWagon() {
  const wheelRig = buildWheelRig(0.31, 0.26, 0.81, [-1.4, 1.42], 14);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-2.3, 0.28],
          [2.28, 0.28],
          [2.34, 0.82],
          [2.16, 1.42],
          [1.82, 1.46],
          [-0.44, 1.45],
          [-1.08, 0.86],
          [-2.2, 0.72],
          [-2.36, 0.44],
        ],
        1.82,
        0.045,
        0.025
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.84, 0.16, 0.2, 0, 0.34, 2.3),
      makeBox(1.84, 0.16, 0.2, 0, 0.34, -2.3),
      makeBox(0.06, 0.07, 2.3, -0.66, 1.49, 0.62),
      makeBox(0.06, 0.07, 2.3, 0.66, 1.49, 0.62),
      makeBox(0.18, 0.08, 0.12, -0.92, 0.9, -0.8),
      makeBox(0.18, 0.08, 0.12, 0.92, 0.9, -0.8),
    ]),
    chassis: mergeGeometries([
      makeBox(1.64, 0.14, 4.3, 0, 0.24, 0),
    ]),
    chrome: null,
    glass: mergeGeometries([
      makeBox(1.58, 0.44, 2.8, 0, 1.16, 0.5),
      makeBox(1.5, 0.42, 0.1, 0, 1.14, 2.22, -0.18),
    ]),
    housing: mergeGeometries([
      makeBox(0.24, 0.4, 0.05, -0.78, 0.96, 2.33),
      makeBox(0.24, 0.4, 0.05, 0.78, 0.96, 2.33),
    ]),
    taillights: mergeGeometries([
      makeBox(0.16, 0.34, 0.04, -0.78, 0.96, 2.345),
      makeBox(0.16, 0.34, 0.04, 0.78, 0.96, 2.345),
    ]),
    headlights: mergeGeometries([
      makeBox(0.36, 0.11, 0.05, -0.64, 0.64, -2.36),
      makeBox(0.36, 0.11, 0.05, 0.64, 0.64, -2.36),
    ]),
    markers: null,
    tailGlow: { x: 0.78, y: 0.96, z: 2.37, w: 0.3, h: 0.44 },
    rearWheelTrack: { x: 0.81, z: 1.42 },
    halfLength: 2.39,
    wheelRig,
    shadow: makeShadow(2.45, 5.4),
  };
}

function buildPickup() {
  const wheelRig = buildWheelRig(0.39, 0.32, 0.88, [-1.6, 1.64], 16);
  return {
    body: mergeGeometries([
      makeBox(1.98, 0.78, 2.02, 0, 0.92, -1.6), // hood & engine bay
      makeBox(1.96, 1.38, 1.88, 0, 1.18, -0.22), // crew cab
      makeBox(2.0, 0.66, 2.04, 0, 0.88, 1.62), // open bed walls
    ]),
    trim: mergeGeometries([
      makeBox(1.78, 0.48, 1.84, 0, 0.96, 1.62), // dark bedliner
      makeBox(2.04, 0.22, 0.24, 0, 0.48, 2.58), // rear bumper
      makeBox(2.04, 0.22, 0.24, 0, 0.48, -2.58), // front bumper
      makeBox(0.2, 0.1, 0.14, -1.04, 1.24, -0.92),
      makeBox(0.2, 0.1, 0.14, 1.04, 1.24, -0.92),
    ]),
    chassis: mergeGeometries([
      makeBox(1.6, 0.22, 4.9, 0, 0.36, 0),
    ]),
    chrome: mergeGeometries([
      makeBox(1.18, 0.08, 0.05, 0, 0.94, -2.62),
    ]),
    glass: mergeGeometries([
      makeBox(1.8, 0.56, 1.48, 0, 1.5, -0.24),
      makeBox(1.76, 0.54, 0.12, 0, 1.48, -1.06, 0.42),
    ]),
    housing: mergeGeometries([
      makeBox(0.26, 0.42, 0.05, -0.84, 0.92, 2.62),
      makeBox(0.26, 0.42, 0.05, 0.84, 0.92, 2.62),
    ]),
    taillights: mergeGeometries([
      makeBox(0.18, 0.36, 0.04, -0.84, 0.92, 2.635),
      makeBox(0.18, 0.36, 0.04, 0.84, 0.92, 2.635),
    ]),
    headlights: mergeGeometries([
      makeBox(0.38, 0.16, 0.06, -0.72, 0.9, -2.62),
      makeBox(0.38, 0.16, 0.06, 0.72, 0.9, -2.62),
    ]),
    markers: null,
    tailGlow: { x: 0.84, y: 0.92, z: 2.66, w: 0.32, h: 0.46 },
    rearWheelTrack: { x: 0.88, z: 1.64 },
    halfLength: 2.68,
    wheelRig,
    shadow: makeShadow(2.68, 6.0),
  };
}

function buildMinivan() {
  const wheelRig = buildWheelRig(0.34, 0.27, 0.84, [-1.52, 1.5], 14);
  return {
    body: mergeGeometries([
      makeExtrudedProfile(
        [
          [-2.38, 0.3],
          [2.38, 0.3],
          [2.44, 0.84],
          [2.36, 1.82],
          [2.04, 1.88],
          [-0.96, 1.88],
          [-1.68, 1.2], // forward-control tempo/van nose
          [-2.38, 0.86],
          [-2.44, 0.5],
        ],
        1.94,
        0.05,
        0.03
      ),
    ]),
    trim: mergeGeometries([
      makeBox(1.98, 0.18, 0.22, 0, 0.38, 2.38),
      makeBox(1.98, 0.18, 0.22, 0, 0.38, -2.38),
      makeBox(0.04, 0.05, 1.46, -0.98, 1.0, 0.78), // sliding door rail
      makeBox(0.04, 0.05, 1.46, 0.98, 1.0, 0.78),
      makeBox(0.04, 1.38, 0.05, 0, 1.12, 2.42), // twin rear door seam
      // Subtle ribbed cargo panel strips
      makeBox(1.97, 0.04, 2.2, 0, 0.88, 1.1),
      makeBox(1.97, 0.04, 2.2, 0, 1.16, 1.1),
      makeBox(0.18, 0.1, 0.12, -1.0, 1.08, -1.32),
      makeBox(0.18, 0.1, 0.12, 1.0, 1.08, -1.32),
    ]),
    chassis: mergeGeometries([
      makeBox(1.7, 0.16, 4.4, 0, 0.26, 0),
    ]),
    chrome: null,
    glass: mergeGeometries([
      makeBox(1.76, 0.54, 1.34, 0, 1.46, -0.56), // front cab glazing
      makeBox(1.7, 0.56, 0.1, 0, 1.42, -1.42, 0.42), // raked windshield
      makeBox(1.66, 0.48, 0.1, 0, 1.44, 2.38),
    ]),
    housing: mergeGeometries([
      makeBox(0.24, 0.58, 0.05, -0.84, 1.04, 2.42),
      makeBox(0.24, 0.58, 0.05, 0.84, 1.04, 2.42),
    ]),
    taillights: mergeGeometries([
      makeBox(0.14, 0.5, 0.04, -0.84, 1.04, 2.435),
      makeBox(0.14, 0.5, 0.04, 0.84, 1.04, 2.435),
    ]),
    headlights: mergeGeometries([
      makeBox(0.36, 0.14, 0.05, -0.7, 0.72, -2.44),
      makeBox(0.36, 0.14, 0.05, 0.7, 0.72, -2.44),
    ]),
    markers: null,
    tailGlow: { x: 0.84, y: 1.04, z: 2.46, w: 0.28, h: 0.56 },
    rearWheelTrack: { x: 0.84, z: 1.5 },
    halfLength: 2.45,
    wheelRig,
    shadow: makeShadow(2.58, 5.5),
  };
}

function buildBoxTruck() {
  const wheelRig = buildWheelRig(0.44, 0.34, 1.0, [-2.78, 1.56, 2.74], 16);
  return {
    body: mergeGeometries([
      // Separate COE front cab
      makeBox(2.16, 1.72, 1.84, 0, 1.48, -2.96),
      makeBox(2.04, 0.2, 1.52, 0, 2.42, -2.92),
      makeBox(2.0, 0.24, 0.52, 0, 2.58, -2.38, -0.28), // cab roof visor
    ]),
    secondary: mergeGeometries([
      // Corrugated cargo box
      makeBox(2.34, 2.38, 5.84, 0, 1.94, 0.96),
      makeBox(2.37, 2.3, 0.07, 0, 1.94, -0.68),
      makeBox(2.37, 2.3, 0.07, 0, 1.94, 0.92),
      makeBox(2.37, 2.3, 0.07, 0, 1.94, 2.52),
      // Rear roll-up door frame slats
      makeBox(2.02, 0.05, 0.04, 0, 1.4, 3.88),
      makeBox(2.02, 0.05, 0.04, 0, 2.0, 3.88),
      makeBox(2.02, 0.05, 0.04, 0, 2.6, 3.88),
    ]),
    trim: mergeGeometries([
      makeBox(2.24, 0.28, 0.26, 0, 0.6, -3.86), // front bumper
      makeBox(1.52, 0.56, 0.08, 0, 1.06, -3.9), // front grille
      makeBox(2.26, 0.2, 0.2, 0, 0.58, 3.8), // underrun bumper bar
      // Cab A/B pillars, door seam lines & lower side steps
      makeBox(0.05, 0.66, 0.08, -1.08, 1.82, -3.52), // A-pillar L
      makeBox(0.05, 0.66, 0.08, 1.08, 1.82, -3.52), // A-pillar R
      makeBox(0.05, 0.66, 0.09, -1.08, 1.82, -2.56), // B-pillar L
      makeBox(0.05, 0.66, 0.09, 1.08, 1.82, -2.56), // B-pillar R
      makeBox(0.03, 1.38, 0.03, -1.085, 1.44, -2.42), // rear door seam L
      makeBox(0.03, 1.38, 0.03, 1.085, 1.44, -2.42), // rear door seam R
      makeBox(0.03, 0.94, 0.03, -1.085, 1.24, -3.52), // front door seam L
      makeBox(0.03, 0.94, 0.03, 1.085, 1.24, -3.52), // front door seam R
      makeBox(0.22, 0.14, 0.44, -1.06, 0.72, -2.98), // side step L
      makeBox(0.22, 0.14, 0.44, 1.06, 0.72, -2.98), // side step R
      // Side mirrors + stalks
      makeBox(0.22, 0.05, 0.05, -1.14, 1.84, -3.5),
      makeBox(0.22, 0.05, 0.05, 1.14, 1.84, -3.5),
      makeBox(0.1, 0.36, 0.14, -1.24, 1.8, -3.5),
      makeBox(0.1, 0.36, 0.14, 1.24, 1.8, -3.5),
    ]),
    chassis: mergeGeometries([
      makeBox(0.18, 0.3, 7.52, -0.62, 0.54, 0.02),
      makeBox(0.18, 0.3, 7.52, 0.62, 0.54, 0.02),
    ]),
    chrome: mergeGeometries([
      // Cab door handles
      makeBox(0.04, 0.05, 0.18, -1.095, 1.28, -2.62),
      makeBox(0.04, 0.05, 0.18, 1.095, 1.28, -2.62),
    ]),
    glass: mergeGeometries([
      makeBox(2.0, 0.66, 0.18, 0, 1.8, -3.82, 0.12),
      // Recessed side cab windows
      makeBox(0.06, 0.56, 0.9, -1.07, 1.82, -3.04),
      makeBox(0.06, 0.56, 0.9, 1.07, 1.82, -3.04),
    ]),
    housing: mergeGeometries([
      makeBox(0.5, 0.2, 0.05, -0.8, 0.62, 3.88),
      makeBox(0.5, 0.2, 0.05, 0.8, 0.62, 3.88),
    ]),
    taillights: mergeGeometries([
      makeBox(0.42, 0.13, 0.04, -0.8, 0.62, 3.895),
      makeBox(0.42, 0.13, 0.04, 0.8, 0.62, 3.895),
    ]),
    headlights: mergeGeometries([
      makeBox(0.38, 0.16, 0.06, -0.78, 0.78, -3.96),
      makeBox(0.38, 0.16, 0.06, 0.78, 0.78, -3.96),
    ]),
    markers: mergeGeometries([
      makeBox(0.18, 0.08, 0.06, -1.02, 3.04, 3.89),
      makeBox(0.18, 0.08, 0.06, 0, 3.04, 3.89),
      makeBox(0.18, 0.08, 0.06, 1.02, 3.04, 3.89),
      makeBox(0.18, 0.08, 0.06, -1.02, 3.04, -1.94),
      makeBox(0.18, 0.08, 0.06, 1.02, 3.04, -1.94),
    ]),
    tailGlow: { x: 0.8, y: 0.62, z: 3.92, w: 0.56, h: 0.26 },
    rearWheelTrack: { x: 1.0, z: 2.74 },
    halfLength: 3.9,
    wheelRig,
    shadow: makeShadow(3.05, 8.5),
  };
}

function buildTankerTruck() {
  // Hero Heavy: forward-control cab w/ doors/windows/pillars, frame rails, saddles,
  // domed stainless/painted tank, top catwalk & hatches, rear ladder, underrun bar.
  const wheelRig = buildWheelRig(0.46, 0.36, 1.01, [-3.08, 1.92, 3.16], 18);
  return {
    body: mergeGeometries([
      // Pressurized cylindrical tank + domed end-caps
      makeCylinderZ(1.06, 1.06, 5.65, 0, 1.92, 1.14, 22),
      makeCylinderZ(0.84, 1.05, 0.34, 0, 1.92, -1.84, 18),
      makeCylinderZ(1.05, 0.84, 0.34, 0, 1.92, 4.12, 18),
    ]),
    secondary: mergeGeometries([
      // Sculpted forward-control front cab (painted fleet livery)
      makeBox(2.22, 0.96, 1.92, 0, 1.08, -3.22),
      makeBox(2.14, 0.96, 1.62, 0, 2.02, -3.08),
      makeBox(2.04, 0.22, 1.44, 0, 2.58, -3.02),
      makeBox(2.0, 0.28, 0.62, 0, 2.74, -2.54, -0.32), // roof visor
      makeBox(2.3, 0.26, 1.12, 0, 0.98, -3.08), // front mudguard arches
    ]),
    trim: mergeGeometries([
      makeBox(2.24, 0.34, 0.28, 0, 0.64, -4.12), // stepped front bumper
      makeBox(1.5, 0.62, 0.08, 0, 1.12, -4.18), // recessed grille
      // Cab A/B pillars, door seams & lower side steps
      makeBox(0.05, 0.68, 0.08, -1.07, 2.02, -3.66), // A-pillar L
      makeBox(0.05, 0.68, 0.08, 1.07, 2.02, -3.66), // A-pillar R
      makeBox(0.05, 0.68, 0.09, -1.07, 2.02, -2.66), // B-pillar L
      makeBox(0.05, 0.68, 0.09, 1.07, 2.02, -2.66), // B-pillar R
      makeBox(0.03, 1.44, 0.03, -1.11, 1.54, -2.54), // rear door seam L
      makeBox(0.03, 1.44, 0.03, 1.11, 1.54, -2.54), // rear door seam R
      makeBox(0.03, 0.98, 0.03, -1.11, 1.32, -3.66), // front door seam L
      makeBox(0.03, 0.98, 0.03, 1.11, 1.32, -3.66), // front door seam R
      makeBox(0.24, 0.14, 0.44, -1.06, 0.72, -3.12), // cab step L
      makeBox(0.24, 0.14, 0.44, 1.06, 0.72, -3.12), // cab step R
      makeBox(0.54, 0.48, 1.65, -0.92, 0.68, -0.68), // fuel tank L
      makeBox(0.54, 0.48, 1.65, 0.92, 0.68, -0.68), // fuel tank R
      makeBox(0.46, 0.14, 2.7, -1.01, 1.02, 2.54), // rear fender L
      makeBox(0.46, 0.14, 2.7, 1.01, 1.02, 2.54), // rear fender R
      makeBox(2.3, 0.24, 0.22, 0, 0.62, 4.18), // rear underrun bumper bar
      makeBox(0.14, 0.36, 0.14, -0.82, 0.78, 4.14),
      makeBox(0.14, 0.36, 0.14, 0.82, 0.78, 4.14),
      // Side mirrors + thin mounting stalks
      makeBox(0.22, 0.05, 0.05, -1.14, 1.96, -3.52),
      makeBox(0.22, 0.05, 0.05, 1.14, 1.96, -3.52),
      makeBox(0.1, 0.42, 0.15, -1.24, 1.92, -3.52),
      makeBox(0.1, 0.42, 0.15, 1.24, 1.92, -3.52),
    ]),
    chassis: mergeGeometries([
      // Twin dark longitudinal frame rails + saddle mounts
      makeBox(0.18, 0.32, 8.2, -0.62, 0.56, 0.04),
      makeBox(0.18, 0.32, 8.2, 0.62, 0.56, 0.04),
      makeBox(1.42, 0.24, 0.22, 0, 0.56, -4.04),
      makeBox(1.88, 0.34, 0.24, 0, 0.86, -0.78),
      makeBox(1.88, 0.34, 0.24, 0, 0.86, 1.14),
      makeBox(1.88, 0.34, 0.24, 0, 0.86, 3.08),
    ]),
    chrome: mergeGeometries([
      // Structural bands, top catwalk strip, hatch valves, rear access ladder, grille slats & door handles
      makeCylinderZ(1.095, 1.095, 0.12, 0, 1.92, -0.78, 22),
      makeCylinderZ(1.095, 1.095, 0.12, 0, 1.92, 1.14, 22),
      makeCylinderZ(1.095, 1.095, 0.12, 0, 1.92, 3.08, 22),
      makeBox(0.7, 0.1, 4.5, 0, 3.0, 1.14),
      makeCylinderZ(0.24, 0.24, 0.18, 0, 3.12, 0.08, 12),
      makeCylinderZ(0.24, 0.24, 0.18, 0, 3.12, 2.18, 12),
      makeBox(0.06, 2.08, 0.06, -0.26, 2.0, 4.24),
      makeBox(0.06, 2.08, 0.06, 0.26, 2.0, 4.24),
      makeBox(0.52, 0.05, 0.05, 0, 1.45, 4.24),
      makeBox(0.52, 0.05, 0.05, 0, 1.98, 4.24),
      makeBox(0.52, 0.05, 0.05, 0, 2.5, 4.24),
      makeBox(1.38, 0.05, 0.04, 0, 1.24, -4.23),
      makeBox(1.38, 0.05, 0.04, 0, 1.02, -4.23),
      makeBox(0.04, 0.05, 0.18, -1.12, 1.38, -2.74), // handle L
      makeBox(0.04, 0.05, 0.18, 1.12, 1.38, -2.74), // handle R
    ]),
    glass: mergeGeometries([
      makeBox(2.0, 0.72, 0.18, 0, 2.04, -3.86, 0.16),
      // Recessed side cab door windows
      makeBox(0.06, 0.6, 0.94, -1.06, 2.02, -3.16),
      makeBox(0.06, 0.6, 0.94, 1.06, 2.02, -3.16),
    ]),
    housing: mergeGeometries([
      makeBox(0.5, 0.2, 0.05, -0.82, 0.64, 4.28),
      makeBox(0.5, 0.2, 0.05, 0.82, 0.64, 4.28),
    ]),
    taillights: mergeGeometries([
      makeBox(0.42, 0.13, 0.04, -0.82, 0.64, 4.295),
      makeBox(0.42, 0.13, 0.04, 0.82, 0.64, 4.295),
    ]),
    headlights: mergeGeometries([
      makeBox(0.38, 0.16, 0.06, -0.82, 0.72, -4.28),
      makeBox(0.38, 0.16, 0.06, 0.82, 0.72, -4.28),
    ]),
    markers: mergeGeometries([
      makeBox(0.18, 0.08, 0.06, -0.94, 2.52, 4.2),
      makeBox(0.18, 0.08, 0.06, 0.94, 2.52, 4.2),
      makeBox(0.18, 0.08, 0.06, -0.72, 2.68, -3.68),
      makeBox(0.18, 0.08, 0.06, 0, 2.68, -3.68),
      makeBox(0.18, 0.08, 0.06, 0.72, 2.68, -3.68),
    ]),
    tailGlow: { x: 0.82, y: 0.64, z: 4.32, w: 0.56, h: 0.26 },
    rearWheelTrack: { x: 1.01, z: 3.16 },
    halfLength: 4.3,
    wheelRig,
    shadow: makeShadow(3.18, 9.4),
  };
}

function buildFlatbedTruck() {
  const wheelRig = buildWheelRig(0.46, 0.36, 1.01, [-3.06, 1.92, 3.16], 16);
  return {
    body: mergeGeometries([
      makeBox(2.22, 1.72, 2.02, 0, 1.48, -3.22),
      makeBox(2.36, 0.22, 6.24, 0, 0.82, 1.14),
    ]),
    secondary: mergeGeometries([
      makeBox(2.04, 1.24, 2.08, 0, 1.55, -0.42),
      makeBox(2.04, 1.54, 2.12, 0, 1.7, 1.88),
      makeBox(1.88, 0.86, 1.02, 0, 1.36, 3.58),
      makeBox(2.28, 1.2, 0.1, 0, 1.52, -2.02),
    ]),
    trim: mergeGeometries([
      makeBox(2.28, 0.24, 0.22, 0, 0.62, 4.2),
      makeBox(2.24, 0.28, 0.26, 0, 0.64, -4.16),
      // Cab A/B pillars, door seams & side steps
      makeBox(0.05, 0.66, 0.08, -1.11, 1.82, -3.72),
      makeBox(0.05, 0.66, 0.08, 1.11, 1.82, -3.72),
      makeBox(0.05, 0.66, 0.09, -1.11, 1.82, -2.76),
      makeBox(0.05, 0.66, 0.09, 1.11, 1.82, -2.76),
      makeBox(0.03, 1.4, 0.03, -1.115, 1.44, -2.6),
      makeBox(0.03, 1.4, 0.03, 1.115, 1.44, -2.6),
      makeBox(0.22, 0.14, 0.44, -1.08, 0.72, -3.14),
      makeBox(0.22, 0.14, 0.44, 1.08, 0.72, -3.14),
    ]),
    chassis: mergeGeometries([
      makeBox(0.18, 0.34, 8.2, -0.62, 0.56, 0.05),
      makeBox(0.18, 0.34, 8.2, 0.62, 0.56, 0.05),
    ]),
    chrome: mergeGeometries([
      makeBox(0.04, 0.05, 0.18, -1.125, 1.28, -2.84),
      makeBox(0.04, 0.05, 0.18, 1.125, 1.28, -2.84),
    ]),
    glass: mergeGeometries([
      makeBox(2.06, 0.66, 0.18, 0, 1.82, -4.16, 0.12),
      makeBox(0.06, 0.56, 0.9, -1.1, 1.82, -3.24),
      makeBox(0.06, 0.56, 0.9, 1.1, 1.82, -3.24),
    ]),
    housing: mergeGeometries([
      makeBox(0.5, 0.2, 0.05, -0.82, 0.68, 4.28),
      makeBox(0.5, 0.2, 0.05, 0.82, 0.68, 4.28),
    ]),
    taillights: mergeGeometries([
      makeBox(0.42, 0.13, 0.04, -0.82, 0.68, 4.295),
      makeBox(0.42, 0.13, 0.04, 0.82, 0.68, 4.295),
    ]),
    headlights: mergeGeometries([
      makeBox(0.38, 0.16, 0.06, -0.78, 0.82, -4.25),
      makeBox(0.38, 0.16, 0.06, 0.78, 0.82, -4.25),
    ]),
    markers: mergeGeometries([
      makeBox(0.16, 0.08, 0.06, -1.04, 0.92, 4.28),
      makeBox(0.16, 0.08, 0.06, 1.04, 0.92, 4.28),
    ]),
    tailGlow: { x: 0.82, y: 0.68, z: 4.32, w: 0.56, h: 0.26 },
    rearWheelTrack: { x: 1.01, z: 3.16 },
    halfLength: 4.3,
    wheelRig,
    shadow: makeShadow(3.1, 9.2),
  };
}

function buildCityBus() {
  const wheelR = 0.5;
  const wheelX = 1.07;
  const wheelZ = [-3.3, 2.86];
  const archHalfZ = wheelR + 0.14;
  const wheelRig = buildWheelRig(wheelR, 0.36, wheelX, wheelZ, 20);
  const trimParts = [
    makeBox(1.42, 0.62, 0.06, 0, 0.94, 5.29),
    makeBox(2.48, 0.24, 0.26, 0, 0.52, -5.24), // stepped front bumper
    makeBox(2.48, 0.22, 0.24, 0, 0.52, 5.24), // stepped rear bumper
    // Horizontal body-side beltline trim below panoramic window band
    makeBox(2.47, 0.06, 10.48, 0, 1.36, 0),
    makeBox(2.47, 0.045, 10.48, 0, 2.44, 0), // upper window header rail
    // Curbside (+X) front & rear folding door seam panels
    makeBox(0.04, 1.88, 0.04, 1.24, 1.42, -4.46),
    makeBox(0.04, 1.88, 0.04, 1.24, 1.42, -4.02),
    makeBox(0.04, 1.88, 0.04, 1.24, 1.42, 1.35),
    makeBox(0.04, 1.88, 0.04, 1.24, 1.42, 1.98),
    // Twin stalk side mirrors
    makeBox(0.24, 0.05, 0.05, -1.28, 2.2, -5.08),
    makeBox(0.24, 0.05, 0.05, 1.28, 2.2, -5.08),
    makeBox(0.11, 0.44, 0.16, -1.38, 2.14, -5.08),
    makeBox(0.11, 0.44, 0.16, 1.38, 2.14, -5.08),
    // Recessed destination board bezel
    makeBox(1.56, 0.28, 0.06, 0, 2.74, -5.28),
  ];
  // Thin vertical window mullions dividing recessed panoramic side-window band
  for (const pz of [-4.0, -2.4, -0.8, 0.8, 2.4, 4.0]) {
    trimParts.push(makeBox(0.06, 1.06, 0.1, -1.23, 1.9, pz));
    trimParts.push(makeBox(0.06, 1.06, 0.1, 1.23, 1.9, pz));
  }
  // Carved dark recessed wheel-arch housings (#0d1015) so tires spin inside real open wells
  const archParts = [makeBox(1.78, 0.22, 9.9, 0, 0.34, 0)];
  for (const az of wheelZ) {
    for (const side of [-1, 1]) {
      trimParts.push(makeBox(0.14, 0.1, archHalfZ * 2 + 0.08, side * 1.19, wheelR * 2 + 0.12, az)); // arch crown lip
      trimParts.push(makeBox(0.14, wheelR * 1.18, 0.1, side * 1.19, wheelR * 0.9, az - archHalfZ)); // front lip
      trimParts.push(makeBox(0.14, wheelR * 1.18, 0.1, side * 1.19, wheelR * 0.9, az + archHalfZ)); // rear lip
      // Deep inner dark wheel-well liner (#0d1015) behind & above tire
      archParts.push(makeBox(0.32, wheelR * 1.95, archHalfZ * 1.88, side * 0.92, wheelR * 0.98, az));
      archParts.push(makeBox(0.46, 0.14, archHalfZ * 1.9, side * 1.02, wheelR * 2 + 0.06, az));
    }
  }
  // Body lower side panels split cleanly around wheel arches (real carved cutouts, never clipping tires!)
  const bodyParts = [
    // Upper continuous body above wheel wells
    makeBox(2.44, 1.94, 10.56, 0, 2.09, 0),
    // Slight curved/beveled aerodynamic roof crown
    makeBox(2.3, 0.12, 10.44, 0, 3.06, 0),
    makeBox(2.04, 0.08, 10.22, 0, 3.12, 0),
    // Lower skirt segments strictly between wheel cutouts
    makeBox(2.44, 0.72, 1.32, 0, 0.76, -4.6), // front overhang
    makeBox(2.44, 0.72, 4.88, 0, 0.76, -0.22), // mid wheelbase
    makeBox(2.44, 0.72, 1.78, 0, 0.76, 4.39), // rear overhang
  ];
  return {
    body: mergeGeometries(bodyParts),
    secondary: mergeGeometries([
      makeBox(2.46, 0.18, 1.32, 0, 0.44, -4.6),
      makeBox(2.46, 0.18, 4.88, 0, 0.44, -0.22),
      makeBox(2.46, 0.18, 1.78, 0, 0.44, 4.39),
      makeBox(1.78, 0.2, 3.1, 0, 3.18, -0.35), // low-profile roof AC pod
      makeBox(1.42, 0.15, 1.55, 0, 3.15, 2.6), // rear AC condenser
    ]),
    trim: mergeGeometries(trimParts),
    chassis: mergeGeometries(archParts),
    chrome: null,
    glass: mergeGeometries([
      makeBox(2.42, 1.02, 9.64, 0, 1.9, -0.1),
      makeBox(2.36, 1.18, 0.22, 0, 1.84, -5.22),
      makeBox(2.04, 0.78, 0.08, 0, 2.0, 5.27),
    ]),
    housing: mergeGeometries([
      makeBox(0.28, 0.52, 0.05, -1.0, 1.02, 5.27),
      makeBox(0.28, 0.52, 0.05, 1.0, 1.02, 5.27),
    ]),
    taillights: mergeGeometries([
      makeBox(0.2, 0.44, 0.04, -1.0, 1.02, 5.285),
      makeBox(0.2, 0.44, 0.04, 1.0, 1.02, 5.285),
    ]),
    headlights: mergeGeometries([
      makeBox(0.36, 0.16, 0.06, -0.84, 0.8, -5.3),
      makeBox(0.36, 0.16, 0.06, 0.84, 0.8, -5.3),
    ]),
    markers: mergeGeometries([
      makeBox(1.18, 0.16, 0.06, 0, 2.74, 5.3),
      makeBox(1.42, 0.18, 0.05, 0, 2.74, -5.31), // recessed glowing front destination board
    ]),
    tailGlow: { x: 1.0, y: 1.02, z: 5.31, w: 0.36, h: 0.52 },
    rearWheelTrack: { x: wheelX, z: 2.86 },
    halfLength: 5.3,
    wheelRig,
    shadow: makeShadow(3.1, 11.4),
  };
}

function buildCoachBus() {
  const wheelR = 0.53;
  const wheelX = 1.08;
  const wheelZ = [-3.62, 2.52, 3.78];
  const archHalfZ = wheelR + 0.14;
  const wheelRig = buildWheelRig(wheelR, 0.36, wheelX, wheelZ, 20);
  const trimParts = [
    makeBox(2.54, 0.28, 0.26, 0, 0.62, -5.52), // stepped front bumper
    makeBox(2.54, 0.26, 0.24, 0, 0.62, 5.52), // stepped rear bumper
    // Subtle horizontal body-side beltline trim & upper header rail
    makeBox(2.53, 0.065, 11.08, 0, 1.62, 0),
    makeBox(2.53, 0.05, 11.08, 0, 2.9, 0),
    makeBox(1.62, 0.54, 0.06, 0, 0.98, 5.59),
    makeBox(1.56, 0.3, 0.08, 0, 3.12, -5.56), // recessed front destination board frame
    // Curbside (+X) front & rear folding door seam panels
    makeBox(0.04, 2.1, 0.04, 1.27, 1.54, -4.82),
    makeBox(0.04, 2.1, 0.04, 1.27, 1.54, -4.34),
    makeBox(0.04, 2.1, 0.04, 1.27, 1.54, 1.15),
    makeBox(0.04, 2.1, 0.04, 1.27, 1.54, 1.72),
    // Twin stalk side mirrors
    makeBox(0.24, 0.05, 0.05, -1.32, 2.36, -5.36),
    makeBox(0.24, 0.05, 0.05, 1.32, 2.36, -5.36),
    makeBox(0.11, 0.46, 0.16, -1.42, 2.3, -5.36),
    makeBox(0.11, 0.46, 0.16, 1.42, 2.3, -5.36),
  ];
  // Thin vertical mullions dividing panoramic tinted side-window band
  for (const pz of [-4.2, -2.55, -0.9, 0.75, 2.4, 4.05]) {
    trimParts.push(makeBox(0.06, 1.26, 0.1, -1.26, 2.26, pz));
    trimParts.push(makeBox(0.06, 1.26, 0.1, 1.26, 2.26, pz));
  }
  // Carved dark recessed wheel-arch housings (#0d1015) around front & tandem rear axles
  const archParts = [makeBox(1.82, 0.24, 10.6, 0, 0.36, 0)];
  for (const az of wheelZ) {
    for (const side of [-1, 1]) {
      trimParts.push(makeBox(0.14, 0.1, archHalfZ * 2 + 0.08, side * 1.22, wheelR * 2 + 0.14, az));
      trimParts.push(makeBox(0.14, wheelR * 1.2, 0.1, side * 1.22, wheelR * 0.92, az - archHalfZ));
      trimParts.push(makeBox(0.14, wheelR * 1.2, 0.1, side * 1.22, wheelR * 0.92, az + archHalfZ));
      archParts.push(makeBox(0.34, wheelR * 1.98, archHalfZ * 1.88, side * 0.93, wheelR, az));
      archParts.push(makeBox(0.48, 0.14, archHalfZ * 1.9, side * 1.03, wheelR * 2 + 0.07, az));
    }
  }
  // Body shell split cleanly around front and tandem rear wheel wells
  const bodyParts = [
    makeBox(2.5, 2.24, 11.16, 0, 2.3, 0), // upper main body above arch crown
    // Slight curved/beveled aerodynamic roof crown
    makeBox(2.36, 0.14, 11.02, 0, 3.42, 0),
    makeBox(2.08, 0.09, 10.8, 0, 3.49, 0),
    // Lower skirt segments strictly clear of wheel cutouts
    makeBox(2.5, 0.78, 1.29, 0, 0.82, -4.935), // front overhang
    makeBox(2.5, 0.78, 4.8, 0, 0.82, -0.55), // mid luggage bay span
    makeBox(2.5, 0.78, 1.13, 0, 0.82, 5.015), // rear overhang
  ];
  return {
    body: mergeGeometries(bodyParts),
    secondary: mergeGeometries([
      makeBox(2.52, 0.76, 4.78, 0, 0.84, -0.55), // lower luggage bay panel accent
      makeBox(2.52, 0.18, 1.29, 0, 0.48, -4.935),
      makeBox(2.52, 0.18, 1.13, 0, 0.48, 5.015),
      makeBox(1.66, 0.2, 4.0, 0, 3.55, 0.2), // low-profile main roof AC condenser pod
      makeBox(1.42, 0.16, 1.75, 0, 3.53, -3.1), // front roof climate pod
    ]),
    trim: mergeGeometries(trimParts),
    chassis: mergeGeometries(archParts),
    chrome: null,
    glass: mergeGeometries([
      makeBox(2.47, 1.24, 10.2, 0, 2.26, -0.18),
      makeBox(2.4, 1.48, 0.22, 0, 2.14, -5.5),
      makeBox(2.1, 0.92, 0.08, 0, 2.34, 5.57),
    ]),
    housing: mergeGeometries([
      makeBox(0.32, 0.56, 0.05, -1.02, 1.06, 5.57),
      makeBox(0.32, 0.56, 0.05, 1.02, 1.06, 5.57),
    ]),
    taillights: mergeGeometries([
      makeBox(0.24, 0.48, 0.04, -1.02, 1.06, 5.585),
      makeBox(0.24, 0.48, 0.04, 1.02, 1.06, 5.585),
    ]),
    headlights: mergeGeometries([
      makeBox(0.42, 0.16, 0.06, -0.86, 0.86, -5.6),
      makeBox(0.42, 0.16, 0.06, 0.86, 0.86, -5.6),
    ]),
    markers: mergeGeometries([
      makeBox(0.2, 0.09, 0.06, -1.06, 3.24, 5.6),
      makeBox(0.2, 0.09, 0.06, 1.06, 3.24, 5.6),
      makeBox(0.2, 0.09, 0.06, -1.06, 3.24, -5.6),
      makeBox(0.2, 0.09, 0.06, 1.06, 3.24, -5.6),
      makeBox(1.38, 0.19, 0.05, 0, 3.12, -5.61), // glowing front destination board strip
    ]),
    tailGlow: { x: 1.02, y: 1.06, z: 5.61, w: 0.4, h: 0.58 },
    rearWheelTrack: { x: wheelX, z: 3.78 },
    halfLength: 5.6,
    wheelRig,
    shadow: makeShadow(3.18, 12.0),
  };
}

/**
 * Shared material pool + unified rig builder returning:
 *   { root, bodyGroup, wheelPivots, tailMeshes, tailGlowLeft, tailGlowRight, bounds, rearWheelTrack, halfLength }
 */
export function createVehicleRegistry(colors) {
  const matteTrimMat = new THREE.MeshStandardMaterial({
    color: 0x1c2026,
    roughness: 0.72,
    metalness: 0.14,
  });

  const darkChassisMat = new THREE.MeshStandardMaterial({
    color: 0x0d1015, // deep recessed wheel-arch housing & underbody shadow color
    roughness: 0.86,
    metalness: 0.2,
  });

  const tintedGlassMat = new THREE.MeshStandardMaterial({
    color: colors.trafficGlass || 0x0e1622,
    roughness: 0.1,
    metalness: 0.78,
    envMapIntensity: 1.55,
  });

  const alloyRimMat = new THREE.MeshStandardMaterial({
    color: 0x9aa4b4,
    roughness: 0.28,
    metalness: 0.86,
  });

  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xd6dde8,
    roughness: 0.16,
    metalness: 0.94,
  });

  const tireRubberMat = new THREE.MeshStandardMaterial({
    color: 0x111419,
    roughness: 0.92,
    metalness: 0.04,
  });

  const brakeHousingMat = new THREE.MeshStandardMaterial({
    color: 0x15181f,
    roughness: 0.78,
    metalness: 0.2,
  });

  const headlightMat = new THREE.MeshBasicMaterial({
    color: colors.trafficHeadlight || 0xf4f8ff,
  });

  const markerMat = new THREE.MeshBasicMaterial({
    color: colors.trafficMarker || 0xe39b32,
  });

  const shadowTex = createContactShadowTexture();
  const shadowMat = new THREE.MeshBasicMaterial({
    map: shadowTex,
    transparent: true,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -1,
  });

  const tailGlowTex = createTaillightGlowTexture();
  const tailGlowGeo = new THREE.PlaneGeometry(1, 1);

  const geometrySets = {
    hatchback: [buildHatchback()],
    sedan: [buildSedan()],
    coupe: [buildCoupe()],
    suv: [buildSuv()],
    wagon: [buildWagon()],
    pickup: [buildPickup()],
    minivan: [buildMinivan()],
    boxTruck: [buildBoxTruck()],
    tankerFlatbed: [buildTankerTruck(), buildFlatbedTruck()],
    cityBus: [buildCityBus()],
    coachBus: [buildCoachBus()],
  };

  // Shared body paint material cache (only cloned/created per distinct color/category).
  const paintMaterialCache = new Map();
  function getPaintMaterial(hex, isHeavy) {
    const key = `${hex}_${isHeavy ? 'h' : 'c'}`;
    let mat = paintMaterialCache.get(key);
    if (!mat) {
      mat = new THREE.MeshStandardMaterial({
        color: hex,
        roughness: isHeavy ? 0.42 : 0.28,
        metalness: isHeavy ? 0.34 : 0.56,
        envMapIntensity: 1.35,
      });
      paintMaterialCache.set(key, mat);
    }
    return mat;
  }

  // Per-car taillight material registry for independent darkness/brake emissive control.
  const allTailMaterials = [];
  const allTailGlowMaterials = [];
  let currentDarkness = 0.72;

  function setAmbientDarkness(darkness) {
    currentDarkness = Math.max(0, Math.min(1, Number.isFinite(darkness) ? darkness : 0));
    const idleEmi = currentDarkness <= 0.2 ? 0.15 : 0.15 + ((currentDarkness - 0.2) / 0.8) * 0.4;
    const idleGlow = currentDarkness <= 0.2 ? 0 : Math.min(0.32, ((currentDarkness - 0.2) / 0.8) * 0.28);
    for (let i = 0; i < allTailMaterials.length; i++) {
      allTailMaterials[i].emissiveIntensity = idleEmi;
    }
    for (let i = 0; i < allTailGlowMaterials.length; i++) {
      allTailGlowMaterials[i].opacity = idleGlow;
    }
  }

  // Optional GLB preloading (preserves fallback procedural rigs cleanly).
  const gltfLoader = new GLTFLoader();
  const glbTemplates = new Map();
  const instancesByType = new Map();
  let disposed = false;

  function disposeObjectTree(root) {
    if (!root) return;
    const mats = new Set();
    const texs = new Set();
    root.traverse((obj) => {
      if (!obj.isMesh) return;
      if (obj.geometry) obj.geometry.dispose();
      const list = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (let i = 0; i < list.length; i++) {
        const m = list[i];
        if (!m || mats.has(m)) continue;
        mats.add(m);
        if (m.map && !texs.has(m.map)) {
          texs.add(m.map);
          m.map.dispose();
        }
        m.dispose();
      }
    });
  }

  function attachGlbToInstance(instance, typeId, template) {
    if (!instance || instance.usingGlb || !template) return;
    try {
      const clone = template.clone(true);
      instance.glbMount.add(clone);

      const glbWheelPivots = [];
      const wheelRadius = instance.spec.wheelRadius || 0.34;
      clone.traverse((obj) => {
        if (!obj.isMesh) return;
        const n = String(obj.name || '');
        const pn = String((obj.parent && obj.parent.name) || '');
        if (/wheel|tire|tyre/i.test(n) || /wheel|tire|tyre/i.test(pn)) {
          obj.userData.radius = wheelRadius;
          obj.userData.spinSign = 1;
          glbWheelPivots.push(obj);
        }
      });

      // Hide procedural taillight overlays & glow sprites on .glb traffic cars
      // so zero misaligned halos float behind mobil/jeep/van/police/armor/coupe/lamb.
      if (instance.tailGlowLeft) instance.tailGlowLeft.visible = false;
      if (instance.tailGlowRight) instance.tailGlowRight.visible = false;
      for (let tIdx = 0; tIdx < instance.tailMeshes.length; tIdx++) {
        instance.tailMeshes[tIdx].visible = false;
      }

      instance.proceduralGroup.visible = false;
      instance.glbMount.visible = true;
      instance.usingGlb = true;
      instance.wheelPivots = glbWheelPivots;
    } catch (err) {
      console.error(`[traffic] Failed cloning GLB template for "${typeId}":`, err?.message || err, err?.stack || '');
      while (instance.glbMount.children.length > 0) {
        instance.glbMount.remove(instance.glbMount.children[0]);
      }
      instance.glbMount.visible = false;
      instance.proceduralGroup.visible = true;
      instance.usingGlb = false;
    }
  }

  function preloadTrafficModels() {
    const entries = Object.entries(TRAFFIC_GLB_MAP);
    for (let i = 0; i < entries.length; i++) {
      const [typeId, cfg] = entries[i];
      if (!cfg || !cfg.file || glbTemplates.has(typeId)) continue;
      const spec = VEHICLE_SPECS[typeId];
      if (!spec) continue;

      try {
        gltfLoader.load(
          `./assets/cars/${cfg.file}`,
          (gltf) => {
            if (disposed || !gltf || !gltf.scene) {
              if (gltf && gltf.scene) disposeObjectTree(gltf.scene);
              return;
            }
            const root = gltf.scene;
            try {
              root.rotation.y = Math.PI;
              root.updateMatrixWorld(true);

              const rawBox = new THREE.Box3().setFromObject(root);
              if (rawBox.isEmpty()) throw new Error(`Empty Box3 in ${cfg.file}`);
              const rawSize = new THREE.Vector3();
              rawBox.getSize(rawSize);
              const lenScale = rawSize.z > 0.1 ? spec.length / rawSize.z : 1;
              const widthCap = rawSize.x > 0.1 ? (spec.width + 0.08) / rawSize.x : lenScale;
              const uniformScale = Math.min(lenScale, widthCap);
              if (!Number.isFinite(uniformScale) || uniformScale <= 0) {
                throw new Error(`Invalid scale (${uniformScale}) for ${cfg.file}`);
              }
              root.scale.setScalar(uniformScale);
              root.updateMatrixWorld(true);

              const scaledBox = new THREE.Box3().setFromObject(root);
              const center = new THREE.Vector3();
              scaledBox.getCenter(center);
              root.position.set(-center.x, -scaledBox.min.y, -center.z);
              root.updateMatrixWorld(true);

              glbTemplates.set(typeId, root);

              const list = instancesByType.get(typeId);
              if (list) {
                for (let j = 0; j < list.length; j++) {
                  attachGlbToInstance(list[j], typeId, root);
                }
              }
            } catch (err) {
              console.error(`[traffic] Invalid GLB "${cfg.file}" (${typeId}); keeping procedural rig:`, err?.message || err);
              disposeObjectTree(root);
            }
          },
          undefined,
          (err) => {
            console.warn(`[traffic] Could not load "./assets/cars/${cfg.file}" (${typeId}); keeping procedural rig.`, err?.message || err || '');
          }
        );
      } catch (err) {
        console.error(`[traffic] GLTFLoader error for "${cfg.file}":`, err?.message || err);
      }
    }
  }

  function createInstance(typeId, subIndex = 0) {
    const spec = VEHICLE_SPECS[typeId];
    const isHeavy = spec.category === 'heavy';
    const geoOptions = geometrySets[typeId];
    const geoSet = geoOptions[subIndex % geoOptions.length];
    const variant = spec.variants[subIndex % spec.variants.length];

    const root = new THREE.Group();
    root.visible = false;

    const proceduralGroup = new THREE.Group();
    root.add(proceduralGroup);

    const bodyGroup = new THREE.Group();
    proceduralGroup.add(bodyGroup);

    const glbMount = new THREE.Group();
    glbMount.visible = false;
    root.add(glbMount);

    const bodyMesh = new THREE.Mesh(
      geoSet.body,
      getPaintMaterial(variant.primary, isHeavy)
    );
    bodyGroup.add(bodyMesh);

    const secondaryMesh = geoSet.secondary
      ? new THREE.Mesh(
          geoSet.secondary,
          variant.secondary !== undefined
            ? getPaintMaterial(variant.secondary, true)
            : matteTrimMat
        )
      : null;
    if (secondaryMesh) bodyGroup.add(secondaryMesh);

    if (geoSet.trim) bodyGroup.add(new THREE.Mesh(geoSet.trim, matteTrimMat));
    if (geoSet.chassis) bodyGroup.add(new THREE.Mesh(geoSet.chassis, darkChassisMat));
    if (geoSet.chrome) bodyGroup.add(new THREE.Mesh(geoSet.chrome, chromeMat));
    bodyGroup.add(new THREE.Mesh(geoSet.glass, tintedGlassMat));
    if (geoSet.housing) bodyGroup.add(new THREE.Mesh(geoSet.housing, brakeHousingMat));

    // Per-car taillight material so brake emissive flares never bleed across vehicles.
    const tailMat = new THREE.MeshStandardMaterial({
      color: 0x5c0909,
      emissive: new THREE.Color(0xff1a1a),
      emissiveIntensity: currentDarkness <= 0.2 ? 0.15 : 0.55,
      roughness: 0.2,
      metalness: 0.12,
      toneMapped: false,
    });
    allTailMaterials.push(tailMat);

    const tailMesh = new THREE.Mesh(geoSet.taillights, tailMat);
    bodyGroup.add(tailMesh);
    const tailMeshes = [tailMesh];

    // Tight flush crimson taillight glow sprites anchored strictly to rear housings.
    const tailGlowMat = new THREE.MeshBasicMaterial({
      map: tailGlowTex,
      color: 0xff1a1a,
      transparent: true,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
      toneMapped: false,
      opacity: currentDarkness <= 0.2 ? 0 : 0.28,
    });
    allTailGlowMaterials.push(tailGlowMat);

    const tg = geoSet.tailGlow;
    const clampedZ = Math.min(tg.z, geoSet.halfLength + 0.03);
    const tailAnchors = {
      left: { x: -tg.x, y: tg.y, z: clampedZ, w: tg.w, h: tg.h },
      right: { x: tg.x, y: tg.y, z: clampedZ, w: tg.w, h: tg.h },
      centerBar: null,
    };
    const tailGlowLeft = new THREE.Mesh(tailGlowGeo, tailGlowMat);
    const tailGlowRight = new THREE.Mesh(tailGlowGeo, tailGlowMat);
    tailGlowLeft.position.set(tailAnchors.left.x, tailAnchors.left.y, tailAnchors.left.z);
    tailGlowRight.position.set(tailAnchors.right.x, tailAnchors.right.y, tailAnchors.right.z);
    tailGlowLeft.scale.set(tg.w, tg.h, 1);
    tailGlowRight.scale.set(tg.w, tg.h, 1);
    bodyGroup.add(tailGlowLeft);
    bodyGroup.add(tailGlowRight);

    bodyGroup.add(new THREE.Mesh(geoSet.headlights, headlightMat));
    if (geoSet.markers) bodyGroup.add(new THREE.Mesh(geoSet.markers, markerMat));

    // 3-part spinning wheel pivot rigs (tireRubber + alloyRim dish + chrome spokes/hub).
    const wheelPivots = [];
    const wr = geoSet.wheelRig;
    for (let i = 0; i < wr.zPositions.length; i++) {
      const z = wr.zPositions[i];
      for (const side of [-1, 1]) {
        const pivot = new THREE.Group();
        pivot.position.set(side * wr.xOffset, wr.radius, z);
        pivot.userData.radius = wr.radius;
        pivot.userData.spinSign = -1;
        pivot.add(new THREE.Mesh(wr.singleTire, tireRubberMat));
        pivot.add(new THREE.Mesh(wr.singleDish, alloyRimMat));
        pivot.add(new THREE.Mesh(wr.singleSpokes, chromeMat));
        proceduralGroup.add(pivot);
        wheelPivots.push(pivot);
      }
    }

    const shadowMesh = new THREE.Mesh(geoSet.shadow, shadowMat);
    shadowMesh.position.y = 0.013;
    shadowMesh.visible = false; // unified InstancedMesh contact shadow pool in fx.js handles grounding
    root.add(shadowMesh);

    const bounds = new THREE.Box3(
      new THREE.Vector3(-spec.width * 0.5, 0, -spec.length * 0.5),
      new THREE.Vector3(spec.width * 0.5, spec.height, spec.length * 0.5)
    );

    const instance = {
      root,
      group: root,
      bodyGroup,
      wheelPivots,
      tailMeshes,
      tailLights: tailMesh,
      tailGlowLeft,
      tailGlowRight,
      tailAnchors,
      tailMat,
      tailGlowMat,
      bounds,
      rearWheelTrack: geoSet.rearWheelTrack,
      halfLength: geoSet.halfLength,
      proceduralGroup,
      glbMount,
      bodyMesh,
      secondaryMesh,
      spec,
      usingGlb: false,
    };

    if (TRAFFIC_GLB_MAP[typeId]) {
      let list = instancesByType.get(typeId);
      if (!list) {
        list = [];
        instancesByType.set(typeId, list);
      }
      list.push(instance);
      const cached = glbTemplates.get(typeId);
      if (cached) attachGlbToInstance(instance, typeId, cached);
    }

    return instance;
  }

  function applyVariant(instance, variantIndex) {
    if (instance.usingGlb) return;
    const spec = instance.spec;
    const isHeavy = spec.category === 'heavy';
    const variant = spec.variants[variantIndex % spec.variants.length];
    instance.bodyMesh.material = getPaintMaterial(variant.primary, isHeavy);
    if (instance.secondaryMesh) {
      instance.secondaryMesh.material =
        variant.secondary !== undefined
          ? getPaintMaterial(variant.secondary, true)
          : matteTrimMat;
    }
  }

  function dispose() {
    disposed = true;
    for (const id of Object.keys(geometrySets)) {
      const list = geometrySets[id];
      for (let i = 0; i < list.length; i++) {
        const set = list[i];
        if (set.body) set.body.dispose();
        if (set.secondary) set.secondary.dispose();
        if (set.trim) set.trim.dispose();
        if (set.chassis) set.chassis.dispose();
        if (set.chrome) set.chrome.dispose();
        if (set.glass) set.glass.dispose();
        if (set.housing) set.housing.dispose();
        if (set.taillights) set.taillights.dispose();
        if (set.headlights) set.headlights.dispose();
        if (set.markers) set.markers.dispose();
        if (set.shadow) set.shadow.dispose();
        if (set.wheelRig) {
          set.wheelRig.singleTire.dispose();
          set.wheelRig.singleDish.dispose();
          set.wheelRig.singleSpokes.dispose();
        }
      }
    }

    glbTemplates.forEach((tpl) => disposeObjectTree(tpl));
    glbTemplates.clear();
    instancesByType.clear();

    paintMaterialCache.forEach((mat) => mat.dispose());
    paintMaterialCache.clear();

    for (let i = 0; i < allTailMaterials.length; i++) allTailMaterials[i].dispose();
    allTailMaterials.length = 0;
    for (let i = 0; i < allTailGlowMaterials.length; i++) allTailGlowMaterials[i].dispose();
    allTailGlowMaterials.length = 0;

    matteTrimMat.dispose();
    darkChassisMat.dispose();
    tintedGlassMat.dispose();
    alloyRimMat.dispose();
    chromeMat.dispose();
    tireRubberMat.dispose();
    brakeHousingMat.dispose();
    headlightMat.dispose();
    markerMat.dispose();
    shadowMat.dispose();
    shadowTex.dispose();
    tailGlowGeo.dispose();
    tailGlowTex.dispose();
  }

  return {
    createInstance,
    preloadTrafficModels,
    setAmbientDarkness,
    applyVariant,
    dispose,
  };
}
