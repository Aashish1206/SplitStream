import * as THREE from 'three';
import { ROAD_CONFIG, ROAD_WIDTH, TOTAL_ROAD_LENGTH } from './config.js';
import { zoneForCorridorPos } from './environment.js';

const { segmentLength, segmentCount } = ROAD_CONFIG;
const SIDE_BASE_X = ROAD_WIDTH / 2 + 1.3; // just outside guardrail & lamp poles (~7.26m)
const DUNE_INNER_X = ROAD_WIDTH / 2 + 1.2; // flush outside shoulder (~7.16m)
const DUNE_OUTER_X = 78;
const DUNE_WIDTH = DUNE_OUTER_X - DUNE_INNER_X;
const DUNE_OVERLAP_Z = 0.6;
const TILE_W_METERS = 30; // 12 bays * 2.5m
const TILE_H_METERS = 28; // 8 floors * 3.5m

function createSeededRandom(seed) {
  let s = seed >>> 0;
  return () => {
    s += 0x6d2b79f5;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Shared periodic dune height function so dune mesh vertices and planted
 * cacti/scrub/rocks share the exact same organic sand surface with seamless Z tiling.
 */
function evalDuneHeight(absX, localZ, side) {
  const edgeT = Math.max(0, Math.min(1, (absX - DUNE_INNER_X) / 14));
  const shoulderFade = edgeT * edgeT * (3 - 2 * edgeT);
  const k = (Math.PI * 2) / segmentLength; // exact periodic wrap across segmentLength
  const sidePhase = side > 0 ? 1.85 : 0.0;

  const swell1 = Math.sin(absX * 0.092 + localZ * k + sidePhase) * 2.15;
  const ridge =
    Math.pow(0.5 + 0.5 * Math.sin(absX * 0.068 - localZ * k * 2 + sidePhase * 0.7), 1.45) *
    2.6;
  const ripple = Math.sin(absX * 0.21 + localZ * k * 2 - sidePhase) * 0.34;
  const outerLift = Math.max(0, (absX - 24) * 0.07);

  return -0.04 + shoulderFade * Math.max(0, swell1 + ridge + ripple + outerLift + 0.55);
}

/**
 * Merges plain positioned BoxGeometries into one non-indexed BufferGeometry.
 */
function mergeBoxSpecs(specs) {
  if (!specs.length) return null;
  let totalVertices = 0;
  const boxes = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const raw = new THREE.BoxGeometry(s.w, s.h, s.d);
    if (s.rx) raw.rotateX(s.rx);
    if (s.ry) raw.rotateY(s.ry);
    if (s.rz) raw.rotateZ(s.rz);
    raw.translate(s.x, s.y, s.z);
    const ni = raw.toNonIndexed();
    raw.dispose();
    totalVertices += ni.attributes.position.count;
    boxes.push(ni);
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  let offset = 0;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    positions.set(b.attributes.position.array, offset);
    normals.set(b.attributes.normal.array, offset);
    offset += b.attributes.position.array.length;
    b.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  if (merged.boundingSphere) merged.boundingSphere.radius *= 1.2;
  return merged;
}

/**
 * Merges glass/facade BoxGeometries with world-meter triplanar UVs so window
 * bays (~2.5m) and floor heights (~3.5m) never stretch on any building size.
 */
function mergeUvBoxSpecs(specs, tileW = TILE_W_METERS, tileH = TILE_H_METERS) {
  if (!specs.length) return null;
  let totalVertices = 0;
  const boxes = [];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const raw = new THREE.BoxGeometry(s.w, s.h, s.d);
    raw.translate(s.x, s.y, s.z);
    const ni = raw.toNonIndexed();
    raw.dispose();

    const pos = ni.attributes.position.array;
    const norm = ni.attributes.normal.array;
    const uv = ni.attributes.uv.array;
    const count = ni.attributes.position.count;
    for (let v = 0; v < count; v++) {
      const i3 = v * 3;
      const i2 = v * 2;
      const nx = Math.abs(norm[i3]);
      const nz = Math.abs(norm[i3 + 2]);
      if (nx > 0.5) {
        uv[i2] = pos[i3 + 2] / tileW;
        uv[i2 + 1] = pos[i3 + 1] / tileH;
      } else if (nz > 0.5) {
        uv[i2] = pos[i3] / tileW;
        uv[i2 + 1] = pos[i3 + 1] / tileH;
      } else {
        // Map horizontal roofs/ledges into dark spandrel area (no roof windows).
        uv[i2] = 0.02;
        uv[i2 + 1] = 0.02;
      }
    }

    totalVertices += count;
    boxes.push(ni);
  }

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);
  let pOff = 0;
  let uOff = 0;
  for (let i = 0; i < boxes.length; i++) {
    const b = boxes[i];
    positions.set(b.attributes.position.array, pOff);
    normals.set(b.attributes.normal.array, pOff);
    uvs.set(b.attributes.uv.array, uOff);
    pOff += b.attributes.position.array.length;
    uOff += b.attributes.uv.array.length;
    b.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  if (merged.boundingSphere) merged.boundingSphere.radius *= 1.2;
  return merged;
}

/**
 * Merges arbitrary non-indexed BufferGeometries (used for cacti, scrub, mesas, trees).
 */
function mergeGeometries(list) {
  if (!list.length) return null;
  let totalVertices = 0;
  const nonIndexedList = [];
  for (let i = 0; i < list.length; i++) {
    const raw = list[i];
    if (!raw) continue;
    const ni = raw.index ? raw.toNonIndexed() : raw;
    if (ni !== raw) raw.dispose();
    totalVertices += ni.attributes.position.count;
    nonIndexedList.push(ni);
  }
  if (!totalVertices) return null;

  const positions = new Float32Array(totalVertices * 3);
  const normals = new Float32Array(totalVertices * 3);
  let offset = 0;
  for (let i = 0; i < nonIndexedList.length; i++) {
    const g = nonIndexedList[i];
    if (!g.attributes.normal) g.computeVertexNormals();
    positions.set(g.attributes.position.array, offset);
    normals.set(g.attributes.normal.array, offset);
    offset += g.attributes.position.array.length;
    g.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  merged.computeBoundingBox();
  merged.computeBoundingSphere();
  if (merged.boundingSphere) merged.boundingSphere.radius *= 1.2;
  return merged;
}

/**
 * High-detail 1024x512 urban curtain-wall window atlas (12 bays x 8 floors =>
 * ~2.5m bay width, ~3.5m floor height).
 * Features spandrel panel seams, dark reflective glass gradient, sky sheen,
 * thin aluminum sub-mullions, furnished interior blinds/desk shading, and
 * warm/neutral/cool office suite clusters.
 */
function createWindowAtlasTextures() {
  const w = 1024;
  const h = 512;
  const cols = 12;
  const rows = 8;
  const cellW = w / cols;
  const cellH = h / rows;
  const rand = createSeededRandom(4409);

  const mapCanvas = document.createElement('canvas');
  mapCanvas.width = w;
  mapCanvas.height = h;
  const mCtx = mapCanvas.getContext('2d');

  const emiCanvas = document.createElement('canvas');
  emiCanvas.width = w;
  emiCanvas.height = h;
  const eCtx = emiCanvas.getContext('2d');

  // Architectural aluminum / slate spandrel base.
  mCtx.fillStyle = '#242b38';
  mCtx.fillRect(0, 0, w, h);
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, w, h);

  for (let r = 0; r < rows; r++) {
    const isMechBand = r === 3;
    const spandrelFrac = isMechBand ? 0.34 : r === 0 ? 0.24 : 0.27;
    const rowY = r * cellH;
    const paneY = rowY + cellH * (spandrelFrac * 0.62);
    const paneH = cellH * (1 - spandrelFrac);

    // Subtle concrete floor slab edge + spandrel panel seams.
    mCtx.fillStyle = '#2e3746';
    mCtx.fillRect(0, rowY, w, 3);
    mCtx.fillStyle = 'rgba(10, 14, 22, 0.5)';
    mCtx.fillRect(0, rowY + 3, w, 2);

    // Realistic office suite clustering along each floor.
    let suiteLit = false;
    let suiteTone = 0; // 0 warm amber, 1 neutral cream, 2 cool office white
    let suiteRemaining = 0;

    for (let c = 0; c < cols; c++) {
      if (suiteRemaining <= 0) {
        suiteRemaining = 2 + Math.floor(rand() * 3);
        suiteLit = !isMechBand && rand() < 0.36;
        const pick = rand();
        suiteTone = pick < 0.58 ? 0 : pick < 0.85 ? 1 : 2;
      }
      suiteRemaining -= 1;

      const mullionW = cellW * 0.13;
      const paneX = c * cellW + mullionW * 0.5;
      const paneW = cellW - mullionW;

      // Vertical panel seam in the spandrel band.
      mCtx.fillStyle = 'rgba(12, 16, 24, 0.55)';
      mCtx.fillRect(c * cellW, rowY, 2, cellH);

      // Subtle dark reflective glass gradient with slight pane-to-pane variation.
      const tint = Math.floor(rand() * 14);
      const grad = mCtx.createLinearGradient(paneX, paneY, paneX + paneW, paneY + paneH);
      grad.addColorStop(0, `rgb(${32 + tint}, ${46 + tint}, ${68 + tint})`);
      grad.addColorStop(0.38, `rgb(${18 + tint}, ${27 + tint}, ${43 + tint})`);
      grad.addColorStop(1, `rgb(${10 + tint}, ${15 + tint}, ${24 + tint})`);
      mCtx.fillStyle = grad;
      mCtx.fillRect(paneX, paneY, paneW, paneH);

      // Subtle diagonal sky reflection highlight on unlit glass.
      if (rand() < 0.45) {
        mCtx.fillStyle = 'rgba(145, 185, 225, 0.06)';
        mCtx.beginPath();
        mCtx.moveTo(paneX, paneY + paneH * 0.25);
        mCtx.lineTo(paneX + paneW * 0.65, paneY);
        mCtx.lineTo(paneX + paneW * 0.92, paneY);
        mCtx.lineTo(paneX, paneY + paneH * 0.58);
        mCtx.closePath();
        mCtx.fill();
      }

      // Crisp inner sub-mullion & subtle transom bar for real architectural scale.
      mCtx.fillStyle = '#1b222e';
      mCtx.fillRect(paneX + paneW * 0.5 - 1, paneY, 2, paneH);
      mCtx.fillStyle = 'rgba(20, 26, 36, 0.72)';
      mCtx.fillRect(paneX, paneY + paneH * 0.74, paneW, 2);

      // Emissive interior depth shading inside lit suites (ceiling glow, blinds, desks).
      if (suiteLit && rand() < 0.88) {
        const bright = 0.42 + rand() * 0.54;
        const rCol = suiteTone === 0 ? 242 : suiteTone === 1 ? 236 : 178;
        const gCol = suiteTone === 0 ? 190 : suiteTone === 1 ? 218 : 212;
        const bCol = suiteTone === 0 ? 122 : suiteTone === 1 ? 186 : 242;

        const roomGrad = eCtx.createLinearGradient(0, paneY, 0, paneY + paneH);
        roomGrad.addColorStop(0.0, `rgb(${Math.round(rCol * bright * 0.92)}, ${Math.round(gCol * bright * 0.92)}, ${Math.round(bCol * bright * 0.92)})`);
        roomGrad.addColorStop(0.55, `rgb(${Math.round(rCol * bright * 0.72)}, ${Math.round(gCol * bright * 0.72)}, ${Math.round(bCol * bright * 0.72)})`);
        roomGrad.addColorStop(1.0, `rgb(${Math.round(rCol * bright * 0.34)}, ${Math.round(gCol * bright * 0.34)}, ${Math.round(bCol * bright * 0.34)})`);

        eCtx.fillStyle = roomGrad;
        eCtx.fillRect(paneX + 1, paneY + 1, paneW * 0.5 - 2, paneH - 2);
        if (rand() < 0.9) {
          eCtx.fillRect(paneX + paneW * 0.5 + 1, paneY + 1, paneW * 0.5 - 2, paneH - 2);
        }

        // Occasional partially lowered window blinds for organic occupied look.
        if (rand() < 0.36) {
          eCtx.fillStyle = 'rgba(0, 0, 0, 0.55)';
          const blindH = paneH * (0.28 + rand() * 0.25);
          eCtx.fillRect(paneX + 1, paneY + 1, paneW - 2, blindH);
        }
        // Subtle lower silhouette hinting at furniture / desk line.
        if (rand() < 0.48) {
          eCtx.fillStyle = 'rgba(0, 0, 0, 0.42)';
          eCtx.fillRect(paneX + 2, paneY + paneH * 0.78, paneW * (0.35 + rand() * 0.45), paneH * 0.2);
        }

        // Re-mask sub-mullion black so mullions stay crisp against lit glass.
        eCtx.fillStyle = '#000000';
        eCtx.fillRect(paneX + paneW * 0.5 - 1, paneY, 2, paneH);
        eCtx.fillRect(paneX, paneY + paneH * 0.74, paneW, 1.5);
      }
    }
  }

  const mapTex = new THREE.CanvasTexture(mapCanvas);
  mapTex.colorSpace = THREE.SRGBColorSpace;
  mapTex.wrapS = THREE.RepeatWrapping;
  mapTex.wrapT = THREE.RepeatWrapping;
  mapTex.anisotropy = 4;

  const emiTex = new THREE.CanvasTexture(emiCanvas);
  emiTex.colorSpace = THREE.SRGBColorSpace;
  emiTex.wrapS = THREE.RepeatWrapping;
  emiTex.wrapT = THREE.RepeatWrapping;
  emiTex.anisotropy = 4;

  return { mapTex, emiTex };
}

/**
 * Adds a hollow 4-bar rooftop parapet rim around (x, z, w, d) at y.
 */
function pushParapet(trimSpecs, x, y, z, w, d, height = 0.85, thickness = 0.42) {
  trimSpecs.push({ w, h: height, d: thickness, x, y: y + height * 0.5, z: z - d * 0.5 + thickness * 0.5 });
  trimSpecs.push({ w, h: height, d: thickness, x, y: y + height * 0.5, z: z + d * 0.5 - thickness * 0.5 });
  trimSpecs.push({ w: thickness, h: height, d: d - thickness * 2, x: x - w * 0.5 + thickness * 0.5, y: y + height * 0.5, z });
  trimSpecs.push({ w: thickness, h: height, d: d - thickness * 2, x: x + w * 0.5 - thickness * 0.5, y: y + height * 0.5, z });
}

/**
 * Adds urban sidewalk planter bed + stylized boulevard tree with varied scale,
 * crown aspect, rotation, and slight lateral/longitudinal jitter.
 */
function addStreetTree(trimSpecs, trunkGeos, foliageGeos, x, z, rand) {
  const jx = x + (rand() - 0.5) * 0.45;
  const jz = z + (rand() - 0.5) * 2.2;
  const sizeScale = 0.78 + rand() * 0.54;
  trimSpecs.push({ w: 1.55 * Math.min(1.15, sizeScale), h: 0.24, d: 1.55 * Math.min(1.15, sizeScale), x: jx, y: 0.22, z: jz });
  const h = (2.2 + rand() * 1.45) * sizeScale;
  const trunk = new THREE.CylinderGeometry(0.12 * sizeScale, 0.19 * sizeScale, h, 6, 1);
  trunk.rotateY(rand() * Math.PI * 2);
  trunk.translate(jx, h * 0.5 + 0.16, jz);
  trunkGeos.push(trunk);

  const yaw = rand() * Math.PI * 2;
  const sx = 0.92 + rand() * 0.34;
  const sy = 0.76 + rand() * 0.32;
  const sz = 0.92 + rand() * 0.34;
  const c1 = new THREE.IcosahedronGeometry((1.22 + rand() * 0.42) * sizeScale, 0);
  c1.scale(sx, sy, sz);
  c1.rotateY(yaw);
  c1.translate(jx, h + 0.78 * sizeScale, jz);
  foliageGeos.push(c1);

  if (rand() < 0.85) {
    const c2 = new THREE.IcosahedronGeometry((0.86 + rand() * 0.32) * sizeScale, 0);
    c2.scale(0.9 + rand() * 0.3, 0.8 + rand() * 0.25, 0.9 + rand() * 0.3);
    c2.rotateY(rand() * Math.PI * 2);
    c2.translate(
      jx + (rand() - 0.5) * 0.85 * sizeScale,
      h + (0.28 + rand() * 0.4) * sizeScale,
      jz + (rand() - 0.5) * 0.85 * sizeScale
    );
    foliageGeos.push(c2);
  }
}

/**
 * 1. Glass/Concrete High-Rise: podium + lobby glass + inset tower + pilasters + louvered mid-band + penthouse + beacons.
 */
function addHighRise(conc, dark, glass, trim, beacon, x, z, side, rand, isBg = false, heightScale = 1.0) {
  const pw = 12.2 + rand() * 6.4;
  const pd = 13.0 + rand() * 7.2;
  const podH = 4.6 + rand() * 1.8;
  const towerH = ((isBg ? 28 : 22) + rand() * 28) * heightScale;
  const useDarkBody = rand() < 0.45;
  const primary = useDarkBody ? dark : conc;

  // Stepped podium base + recessed ground lobby glazing.
  primary.push({ w: pw, h: podH, d: pd, x, y: podH * 0.5, z });
  glass.push({ w: 0.3, h: podH - 1.2, d: pd * 0.82, x: x - side * (pw * 0.5 + 0.02), y: podH * 0.45, z });
  trim.push({ w: 1.5, h: 0.28, d: pd * 0.88, x: x - side * (pw * 0.5 + 0.68), y: podH - 0.8, z });
  trim.push({ w: pw + 0.8, h: 0.48, d: pd + 0.8, x, y: podH + 0.14, z });

  // Inset main tower glass curtain wall.
  const tw = pw - 2.4;
  const td = pd - 2.4;
  glass.push({ w: tw, h: towerH, d: td, x, y: podH + towerH * 0.5, z });

  // Corner structural pilasters + intermediate vertical mullion fins.
  const pThick = 0.78;
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      primary.push({
        w: pThick,
        h: towerH + 0.5,
        d: pThick,
        x: x + sx * (tw * 0.5 - 0.12),
        y: podH + towerH * 0.5,
        z: z + sz * (td * 0.5 - 0.12),
      });
    }
  }
  const roadFaceX = x - side * (tw * 0.5 + 0.06);
  for (const fz of [-td * 0.24, td * 0.24]) {
    dark.push({ w: 0.36, h: towerH, d: 0.46, x: roadFaceX, y: podH + towerH * 0.5, z: z + fz });
  }

  // Mid mechanical louvered band + horizontal slab edge ledges.
  const topY = podH + towerH;
  if (towerH > 28) {
    const midY = podH + towerH * 0.52;
    dark.push({ w: tw + 0.35, h: 1.8, d: td + 0.35, x, y: midY, z });
    trim.push({ w: tw + 0.65, h: 0.34, d: td + 0.65, x, y: midY + 1.0, z });
    trim.push({ w: tw + 0.65, h: 0.34, d: td + 0.65, x, y: midY - 1.0, z });
  }
  pushParapet(trim, x, topY, z, tw + 0.45, td + 0.45, 1.0, 0.48);

  // Mechanical penthouse + twin HVAC / antenna mast + subtle red aviation beacon dots.
  const mechW = tw * 0.48;
  const mechD = td * 0.46;
  const mechH = 3.2 + rand() * 1.6;
  primary.push({ w: mechW, h: mechH, d: mechD, x, y: topY + mechH * 0.5, z: z - 0.5 });
  if (rand() < 0.78) {
    const antH = 5.0 + rand() * 5.0;
    trim.push({ w: 0.22, h: antH, d: 0.22, x: x + 0.3, y: topY + mechH + antH * 0.5, z: z - 0.5 });
    beacon.push({ w: 0.42, h: 0.42, d: 0.42, x: x + 0.3, y: topY + mechH + antH + 0.12, z: z - 0.5 });
  }
}

/**
 * 2. Mid-Rise Commercial Block: storefront + cantilevered awning + ribbon glass + parapet + HVAC.
 */
function addMidRise(conc, dark, glass, trim, x, z, side, rand) {
  const w = 11.5 + rand() * 4.5;
  const d = 15 + rand() * 7;
  const groundH = 4.2;
  const upperH = 12 + rand() * 10;
  const primary = rand() < 0.4 ? dark : conc;

  primary.push({ w, h: groundH, d, x, y: groundH * 0.5, z });
  // Ground-floor storefront glass + cantilevered awning.
  glass.push({ w: 0.28, h: 3.1, d: d * 0.86, x: x - side * (w * 0.5 + 0.03), y: 1.9, z });
  trim.push({ w: 1.6, h: 0.26, d: d * 0.9, x: x - side * (w * 0.5 + 0.74), y: groundH - 0.28, z });

  // Upper facade glass ribbon block with concrete frame ledges.
  glass.push({ w: w - 0.4, h: upperH, d: d - 0.4, x, y: groundH + upperH * 0.5, z });
  trim.push({ w: w + 0.35, h: 0.36, d: d + 0.35, x, y: groundH + 0.08, z });
  const topY = groundH + upperH;
  if (upperH > 14) {
    trim.push({ w: w + 0.22, h: 0.28, d: d + 0.22, x, y: groundH + upperH * 0.5, z });
  }
  pushParapet(trim, x, topY, z, w + 0.24, d + 0.24, 0.88, 0.42);

  // Rooftop HVAC & chiller boxes.
  dark.push({ w: 2.3, h: 1.25, d: 2.8, x: x + side * 1.2, y: topY + 0.62, z: z + 1.0 });
  trim.push({ w: 1.5, h: 0.85, d: 1.5, x: x - side * 1.4, y: topY + 0.42, z: z - 2.2 });
}

/**
 * 3. Modern Setback Tower: wide lower podium block stepping into 2 tapered upper tiers.
 */
function addSetbackTower(conc, dark, glass, trim, beacon, x, z, side, rand) {
  const bw = 15.5 + rand() * 3.5;
  const bd = 15.5 + rand() * 4.5;
  const h1 = 14 + rand() * 5;
  const h2 = 12 + rand() * 8;
  const primary = rand() < 0.5 ? dark : conc;

  glass.push({ w: bw, h: h1, d: bd, x, y: h1 * 0.5, z });
  primary.push({ w: bw + 0.45, h: 3.8, d: bd + 0.45, x, y: 1.9, z });
  glass.push({ w: 0.26, h: 2.9, d: bd * 0.78, x: x - side * (bw * 0.5 + 0.2), y: 1.85, z });
  pushParapet(trim, x, h1, z, bw + 0.38, bd + 0.38, 0.78, 0.42);

  const w2 = bw * 0.68;
  const d2 = bd * 0.68;
  const x2 = x + side * 0.8;
  glass.push({ w: w2, h: h2, d: d2, x: x2, y: h1 + h2 * 0.5, z });
  // Vertical corner fins on second tier.
  for (const sx of [-1, 1]) {
    dark.push({ w: 0.48, h: h2, d: 0.48, x: x2 + sx * (w2 * 0.5 - 0.1), y: h1 + h2 * 0.5, z: z + d2 * 0.5 - 0.1 });
  }
  pushParapet(trim, x2, h1 + h2, z, w2 + 0.36, d2 + 0.36, 0.82, 0.4);

  let topY = h1 + h2;
  if (rand() < 0.78) {
    const w3 = w2 * 0.64;
    const d3 = d2 * 0.64;
    const h3 = 7 + rand() * 6;
    glass.push({ w: w3, h: h3, d: d3, x: x2, y: topY + h3 * 0.5, z });
    topY += h3;
    trim.push({ w: w3 + 0.34, h: 0.44, d: d3 + 0.34, x: x2, y: topY + 0.14, z });
    beacon.push({ w: 0.38, h: 0.38, d: 0.38, x: x2 + w3 * 0.42, y: topY + 0.42, z: z + d3 * 0.42 });
  }
  primary.push({ w: 2.8, h: 2.2, d: 2.8, x: x2, y: topY + 1.1, z });
}

/**
 * 4. Low-Rise Outskirts Unit (1-2.5 stories) with storefront glazing & parapet.
 */
function addLowRiseUnit(conc, dark, glass, trim, x, z, side, rand, isTaller = false) {
  const w = 10.5 + rand() * 5;
  const d = 11.5 + rand() * 6;
  const h = (isTaller ? 7.2 : 4.2) + rand() * (isTaller ? 5.2 : 3.4);
  const primary = rand() < 0.35 ? dark : conc;
  primary.push({ w, h, d, x, y: h * 0.5, z });
  glass.push({ w: 0.26, h: Math.min(3.1, h - 1.1), d: d * 0.76, x: x - side * (w * 0.5 + 0.04), y: 2.05, z });
  if (h > 6.5) {
    glass.push({ w: 0.26, h: 2.5, d: d * 0.72, x: x - side * (w * 0.5 + 0.04), y: 5.8, z });
  }
  trim.push({ w: 1.25, h: 0.24, d: d * 0.84, x: x - side * (w * 0.5 + 0.58), y: 3.55, z });
  pushParapet(trim, x, h, z, w + 0.22, d + 0.22, 0.58, 0.34);
  dark.push({ w: 1.6, h: 0.75, d: 1.8, x: x + side * 0.8, y: h + 0.38, z });
}

/**
 * Highway transition utility shed or twin-pylon highway billboard/sign.
 */
function addBillboardOrUtility(conc, trim, signSpecs, x, z, side, rand) {
  if (rand() < 0.55) {
    const w = 6.5 + rand() * 3;
    const d = 7.5 + rand() * 3;
    const h = 3.2 + rand() * 1.1;
    conc.push({ w, h, d, x, y: h * 0.5, z });
    pushParapet(trim, x, h, z, w + 0.2, d + 0.2, 0.38, 0.26);
    trim.push({ w: 1.4, h: 0.8, d: 1.6, x, y: h + 0.4, z });
  } else {
    const bx = side * (SIDE_BASE_X + 3.8 + rand() * 2.5);
    const poleH = 6.2;
    trim.push({ w: 0.34, h: poleH, d: 0.34, x: bx - 1.9, y: poleH * 0.5, z });
    trim.push({ w: 0.34, h: poleH, d: 0.34, x: bx + 1.9, y: poleH * 0.5, z });
    trim.push({ w: 7.4, h: 2.9, d: 0.36, x: bx, y: poleH + 1.1, z: z - 0.1 });
    signSpecs.push({ w: 7.0, h: 2.45, d: 0.12, x: bx, y: poleH + 1.1, z: z + 0.12 });
  }
}

/**
 * Shared deformed low-poly rolling desert dune strip matching evalDuneHeight().
 */
function createDuneStripGeometry(segX, segZ) {
  const parts = [];
  const lenZ = segmentLength + DUNE_OVERLAP_Z;

  for (const side of [-1, 1]) {
    const plane = new THREE.PlaneGeometry(DUNE_WIDTH, lenZ, segX, segZ);
    plane.rotateX(-Math.PI / 2);

    const pos = plane.attributes.position;
    for (let i = 0; i < pos.count; i++) {
      const localX = pos.getX(i);
      const z = pos.getZ(i);
      const t = (localX + DUNE_WIDTH * 0.5) / DUNE_WIDTH;
      const absX = DUNE_INNER_X + t * DUNE_WIDTH;
      const worldX = side * absX;
      const y = evalDuneHeight(absX, z, side);
      pos.setXYZ(i, worldX, y, z);
    }

    const ni = plane.toNonIndexed();
    plane.dispose();
    if (side < 0) {
      const pArr = ni.attributes.position.array;
      for (let i = 0; i < pArr.length; i += 9) {
        const tx = pArr[i + 3];
        const ty = pArr[i + 4];
        const tz = pArr[i + 5];
        pArr[i + 3] = pArr[i + 6];
        pArr[i + 4] = pArr[i + 7];
        pArr[i + 5] = pArr[i + 8];
        pArr[i + 6] = tx;
        pArr[i + 7] = ty;
        pArr[i + 8] = tz;
      }
    }
    ni.computeVertexNormals();
    parts.push(ni);
  }

  return mergeGeometries(parts);
}

/**
 * Wide, flat-topped, low-angle sandstone mesas along the distant desert horizon.
 */
function createDistantMesaGeometry(variantSeed) {
  const rand = createSeededRandom(variantSeed);
  const parts = [];
  for (const side of [-1, 1]) {
    const baseR = 34 + rand() * 18;
    const h1 = 10 + rand() * 9;
    const x = side * (102 + rand() * 34);
    const z = (rand() - 0.5) * 18;

    const lower = new THREE.CylinderGeometry(baseR * 0.68, baseR, h1, 8, 1);
    lower.scale(0.86, 1, 1.35);
    lower.rotateY(rand() * Math.PI);
    lower.translate(x, h1 * 0.5 - 1.5, z);
    parts.push(lower);

    const capH = 4 + rand() * 4.5;
    const upper = new THREE.CylinderGeometry(baseR * 0.48, baseR * 0.64, capH, 7, 1);
    upper.scale(0.82, 1, 1.25);
    upper.rotateY(rand() * Math.PI);
    upper.translate(x + side * 4, h1 + capH * 0.5 - 2.2, z - 2);
    parts.push(upper);
  }
  return mergeGeometries(parts);
}

/**
 * Procedural saguaro cactus (ribbed 8-sided tapered trunk + 2 angled upward arms).
 */
function createSaguaroGeometry() {
  const parts = [];
  const trunk = new THREE.CylinderGeometry(0.24, 0.3, 4.1, 8, 2);
  trunk.translate(0, 2.05, 0);
  parts.push(trunk);

  const tip = new THREE.SphereGeometry(0.24, 8, 5);
  tip.scale(1, 0.9, 1);
  tip.translate(0, 4.1, 0);
  parts.push(tip);

  const elbowL = new THREE.CylinderGeometry(0.15, 0.17, 0.95, 7, 1);
  elbowL.rotateZ(Math.PI * 0.38);
  elbowL.translate(-0.48, 1.85, 0);
  parts.push(elbowL);

  const armL = new THREE.CylinderGeometry(0.145, 0.16, 1.55, 7, 1);
  armL.translate(-0.88, 2.75, 0);
  parts.push(armL);

  const tipL = new THREE.SphereGeometry(0.145, 7, 4);
  tipL.translate(-0.88, 3.52, 0);
  parts.push(tipL);

  const elbowR = new THREE.CylinderGeometry(0.14, 0.16, 0.82, 7, 1);
  elbowR.rotateZ(-Math.PI * 0.4);
  elbowR.translate(0.45, 2.35, 0.08);
  parts.push(elbowR);

  const armR = new THREE.CylinderGeometry(0.135, 0.15, 1.15, 7, 1);
  armR.translate(0.8, 3.05, 0.08);
  parts.push(armR);

  const tipR = new THREE.SphereGeometry(0.135, 7, 4);
  tipR.translate(0.8, 3.62, 0.08);
  parts.push(tipR);

  return mergeGeometries(parts);
}

/**
 * Low organic multi-lobe desert scrub bush cluster.
 */
function createScrubGeometry() {
  const parts = [];
  const specs = [
    { x: 0, y: 0.36, z: 0, sx: 1.0, sy: 0.52, sz: 0.92, r: 0.68 },
    { x: -0.45, y: 0.25, z: 0.22, sx: 0.85, sy: 0.46, sz: 0.8, r: 0.52 },
    { x: 0.42, y: 0.28, z: -0.18, sx: 0.78, sy: 0.48, sz: 0.82, r: 0.48 },
  ];
  for (let i = 0; i < specs.length; i++) {
    const s = specs[i];
    const g = new THREE.IcosahedronGeometry(s.r, 0);
    g.scale(s.sx, s.sy, s.sz);
    g.translate(s.x, s.y, s.z);
    parts.push(g);
  }
  return mergeGeometries(parts);
}

/**
 * Angular low-poly desert sandstone boulder.
 */
function createRockGeometry() {
  const g = new THREE.DodecahedronGeometry(0.72, 0);
  g.scale(1.28, 0.62, 1.0);
  g.translate(0, 0.22, 0);
  return mergeGeometries([g]);
}

const HORIZON_STRIP_LEN = 220;
const HORIZON_SPAN = HORIZON_STRIP_LEN * 3; // 660m seamless 3-strip loop (always covers [-220, +220])
const HORIZON_WRAP_Z = HORIZON_STRIP_LEN * 1.5; // +330 -> wraps to -330 (leading edge >= 220m past cam)
const CITY_PARALLAX_FACTOR = 0.22; // distant skyscrapers scroll noticeably slower than foreground
const DESERT_PARALLAX_FACTOR = 0.18; // distant mesa ridges scroll even more calmly

/**
 * Builds a single flanking distant city silhouette strip (merged, fog: true)
 * placed strictly outside |x| >= 56 so it never clips foreground buildings or
 * the road corridor. Three strips wrap seamlessly for continuous parallax depth.
 */
function createCityHorizonStripGeometry(seed) {
  const rand = createSeededRandom(seed);
  const specs = [];
  const countPerSide = 14;

  for (const side of [-1, 1]) {
    for (let i = 0; i < countPerSide; i++) {
      const u = (i + 0.5) / countPerSide - 0.5;
      const z = u * HORIZON_STRIP_LEN + (rand() - 0.5) * 10;
      const x = side * (62 + rand() * 88);
      const w = 14 + rand() * 18;
      const d = 14 + rand() * 20;
      const h = 24 + rand() * 44;
      specs.push({ w, h, d, x, y: h * 0.5 - 2.0, z });
    }
  }
  return mergeBoxSpecs(specs);
}

/**
 * Builds a single flanking distant desert ridge/mesa silhouette strip (merged, fog: true)
 * placed outside |x| >= 60 so it anchors the desert horizon cleanly without city boxes.
 */
function createDesertHorizonStripGeometry(seed) {
  const rand = createSeededRandom(seed);
  const parts = [];
  const countPerSide = 7;

  for (const side of [-1, 1]) {
    for (let i = 0; i < countPerSide; i++) {
      const u = (i + 0.5) / countPerSide - 0.5;
      const z = u * HORIZON_STRIP_LEN + (rand() - 0.5) * 14;
      const x = side * (78 + rand() * 82);
      const r = 24 + rand() * 24;
      const h = 9 + rand() * 12;
      const mesa = new THREE.CylinderGeometry(r * 0.58, r, h, 8, 1);
      mesa.scale(0.85, 1, 1.45);
      mesa.rotateY(rand() * Math.PI);
      mesa.translate(x, h * 0.5 - 2.2, z);
      parts.push(mesa);
    }
  }
  return mergeGeometries(parts);
}

/**
 * Creates a seamless 3-strip wrapping parallax horizon layer with built-in fog: true
 * and smooth distance-fade masking so wraps are completely invisible with zero gaps.
 */
function createParallaxHorizonLayer(scene, geoA, geoB, geoC, startColorHex, opacityBase) {
  const mat = applyAlphaDistanceFade(
    new THREE.MeshBasicMaterial({
      color: startColorHex,
      transparent: true,
      opacity: opacityBase,
      depthWrite: false,
      depthTest: true,
      fog: true,
    }),
    145.0,
    210.0
  );

  const meshes = [
    new THREE.Mesh(geoA, mat),
    new THREE.Mesh(geoB, mat),
    new THREE.Mesh(geoC, mat),
  ];
  for (let i = 0; i < meshes.length; i++) {
    meshes[i].frustumCulled = false;
    meshes[i].renderOrder = -6;
    meshes[i].position.z = (i - 1) * HORIZON_STRIP_LEN;
    scene.add(meshes[i]);
  }

  function resetPositions() {
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].position.z = (i - 1) * HORIZON_STRIP_LEN;
    }
  }

  function setVisible(v) {
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].visible = v;
    }
  }

  function scroll(dz) {
    for (let i = 0; i < meshes.length; i++) {
      meshes[i].position.z += dz;
      if (meshes[i].position.z >= HORIZON_WRAP_Z) {
        meshes[i].position.z -= HORIZON_SPAN;
      }
    }
  }

  function dispose() {
    for (let i = 0; i < meshes.length; i++) {
      scene.remove(meshes[i]);
    }
    geoA.dispose();
    geoB.dispose();
    geoC.dispose();
    mat.dispose();
  }

  return { meshes, mat, resetPositions, setVisible, scroll, dispose };
}

/**
 * Injects a smooth radial distance-fade mask straight into fogColor over the
 * farthest 62m — opaque meshes get zero transparency sorting artifacts and
 * wrap strictly beyond visibility cutoff in all 360° with zero pop-in.
 */
function applyOpaqueDistanceFade(material, startDist = 178.0, endDist = 240.0) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCityFadeStart = { value: startDist };
    shader.uniforms.uCityFadeEnd = { value: endDist };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vCityFadeDist;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vCityFadeDist = length(mvPosition.xyz);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCityFadeStart;\nuniform float uCityFadeEnd;\nvarying float vCityFadeDist;'
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
         #ifdef USE_FOG
           float cityMask = smoothstep(uCityFadeStart, uCityFadeEnd, vCityFadeDist);
           cityMask = cityMask * cityMask * (3.0 - 2.0 * cityMask);
           gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, cityMask);
         #endif`
      );
  };
  material.customProgramCacheKey = () => `city-fog-fade-${startDist}-${endDist}`;
  return material;
}

/**
 * Fades transparent aviation beacons cleanly to zero before wrap distance.
 */
function applyAlphaDistanceFade(material, startDist = 150.0, endDist = 215.0) {
  material.onBeforeCompile = (shader) => {
    shader.uniforms.uCityFadeStart = { value: startDist };
    shader.uniforms.uCityFadeEnd = { value: endDist };
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\nvarying float vCityFadeDist;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
         vCityFadeDist = length(mvPosition.xyz);`
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        '#include <common>\nuniform float uCityFadeStart;\nuniform float uCityFadeEnd;\nvarying float vCityFadeDist;'
      )
      .replace(
        '#include <fog_fragment>',
        `#include <fog_fragment>
         gl_FragColor.a *= (1.0 - smoothstep(uCityFadeStart, uCityFadeEnd, vCityFadeDist));`
      );
  };
  material.customProgramCacheKey = () => `city-alpha-fade-${startDist}-${endDist}`;
  return material;
}

/**
 * Architectural urban city + subtle 3.6km exit sequence + undulating desert dunes.
 * All structures remain strictly fully risen (scale.y = 1, position.y = 0) and
 * stationary — zone swaps occur strictly behind 100% fog at the far wrap point.
 * Zero per-frame allocations inside update().
 */
export function createCityscape(scene, preset) {
  const recycleZ = 280; // keep >= 248m of scenery behind player/crash camera before recycling
  const startZ = segmentLength * 6.5; // +273m (rear-most chunk spans [+252, +294])
  const wrapToZ = recycleZ - TOTAL_ROAD_LENGTH; // -392m (strictly past fog cutoff)
  const emergeEndZ = -295; // stagger scale.y 0.85 -> 1.0 strictly while z in [-392, -295] (deep in fog)

  // --- Shared Materials (matte far facades + smooth radial fog fade, minimal shader switches) ---
  const { mapTex: winMapTex, emiTex: winEmiTex } = createWindowAtlasTextures();

  const concreteMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x3e4859,
      roughness: 0.91,
      metalness: 0.04,
      envMapIntensity: 0.22,
    })
  );

  const darkFacadeMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x262d3a,
      roughness: 0.84,
      metalness: 0.08,
      envMapIntensity: 0.24,
    })
  );

  const trimMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x56647a,
      roughness: 0.78,
      metalness: 0.16,
      envMapIntensity: 0.28,
    })
  );

  const glassMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      map: winMapTex,
      emissive: new THREE.Color(0xffdfa8),
      emissiveMap: winEmiTex,
      emissiveIntensity: 0.68,
      roughness: 0.78,
      metalness: 0.1,
      envMapIntensity: 0.25,
    })
  );

  const sidewalkMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x343b47,
      roughness: 0.94,
      metalness: 0.02,
      envMapIntensity: 0.18,
    })
  );

  const beaconMat = applyAlphaDistanceFade(
    new THREE.MeshBasicMaterial({
      color: 0xe62e3d,
      transparent: true,
      depthWrite: false,
      opacity: 0.85,
    })
  );

  const trunkMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x4b3b2f,
      roughness: 0.94,
      metalness: 0.02,
    })
  );

  const foliageMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x345238,
      roughness: 0.92,
      metalness: 0.02,
    })
  );

  const signMat = applyOpaqueDistanceFade(
    new THREE.MeshBasicMaterial({
      color: 0x2a5c46,
    })
  );

  const duneMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0xa67e56,
      roughness: 0.97,
      metalness: 0.01,
    })
  );

  const mesaMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x875c40,
      roughness: 0.96,
      metalness: 0.02,
      fog: true,
    }),
    182,
    242
  );

  const cactusMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x3d5c3b,
      roughness: 0.9,
      metalness: 0.02,
    })
  );

  const scrubMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x5c5b3a,
      roughness: 0.95,
      metalness: 0.01,
    })
  );

  const rockMat = applyOpaqueDistanceFade(
    new THREE.MeshStandardMaterial({
      color: 0x6c5544,
      roughness: 0.95,
      metalness: 0.02,
    })
  );

  // Biome-gated parallax horizon layers (city towers vs desert mesa ridges — never both leaking).
  const cityHorizon = createParallaxHorizonLayer(
    scene,
    createCityHorizonStripGeometry(8087),
    createCityHorizonStripGeometry(8191),
    createCityHorizonStripGeometry(8297),
    0x131926,
    0.72
  );
  const desertHorizon = createParallaxHorizonLayer(
    scene,
    createDesertHorizonStripGeometry(9203),
    createDesertHorizonStripGeometry(9341),
    createDesertHorizonStripGeometry(9473),
    0x2a2326,
    0.75
  );
  desertHorizon.setVisible(false);

  const allGeos = [];
  function trackGeo(g) {
    if (g) allGeos.push(g);
    return g;
  }

  // --- Build Shared Variant Geometries per Corridor Zone ---
  const URBAN_VARIANTS = 6;
  const OUTSKIRT_VARIANTS = 3;
  const TRANSITION_VARIANTS = 2;
  const MESA_VARIANTS = 2;

  function buildZoneGroup(buildFn, seed) {
    const rand = createSeededRandom(seed);
    const concSpecs = [];
    const darkSpecs = [];
    const glassSpecs = [];
    const trimSpecs = [];
    const sidewalkSpecs = [];
    const beaconSpecs = [];
    const signSpecs = [];
    const trunkGeos = [];
    const foliageGeos = [];

    buildFn(
      concSpecs,
      darkSpecs,
      glassSpecs,
      trimSpecs,
      sidewalkSpecs,
      beaconSpecs,
      signSpecs,
      trunkGeos,
      foliageGeos,
      rand
    );

    const grp = new THREE.Group();
    const cGeo = trackGeo(mergeBoxSpecs(concSpecs));
    const dGeo = trackGeo(mergeBoxSpecs(darkSpecs));
    const gGeo = trackGeo(mergeUvBoxSpecs(glassSpecs));
    const tGeo = trackGeo(mergeBoxSpecs(trimSpecs));
    const swGeo = trackGeo(mergeBoxSpecs(sidewalkSpecs));
    const bGeo = trackGeo(mergeBoxSpecs(beaconSpecs));
    const sgGeo = trackGeo(mergeBoxSpecs(signSpecs));
    const trGeo = trackGeo(mergeGeometries(trunkGeos));
    const foGeo = trackGeo(mergeGeometries(foliageGeos));

    if (cGeo) grp.add(new THREE.Mesh(cGeo, concreteMat));
    if (dGeo) grp.add(new THREE.Mesh(dGeo, darkFacadeMat));
    if (gGeo) grp.add(new THREE.Mesh(gGeo, glassMat));
    if (tGeo) grp.add(new THREE.Mesh(tGeo, trimMat));
    if (swGeo) grp.add(new THREE.Mesh(swGeo, sidewalkMat));
    if (bGeo) grp.add(new THREE.Mesh(bGeo, beaconMat));
    if (sgGeo) grp.add(new THREE.Mesh(sgGeo, signMat));
    if (trGeo) grp.add(new THREE.Mesh(trGeo, trunkMat));
    if (foGeo) grp.add(new THREE.Mesh(foGeo, foliageMat));
    return grp;
  }

  // Zone 0: Varied Urban Core (asymmetric heights, setbacks, low-rise plazas/gaps, varied trees)
  const urbanTemplates = [];
  for (let v = 0; v < URBAN_VARIANTS; v++) {
    urbanTemplates.push(
      buildZoneGroup((conc, dark, glass, trim, sw, beacon, _sg, trunks, foliage, rand) => {
        for (const side of [-1, 1]) {
          // Continuous raised sidewalk & boulevard curb edge.
          sw.push({ w: 5.4, h: 0.16, d: segmentLength + 0.1, x: side * (SIDE_BASE_X + 2.7), y: 0.05, z: 0 });
          // Organic boulevard trees (varied spacing, occasional extra tree in plaza gaps).
          for (const tz of [-11.5, 9.5]) {
            if (rand() < 0.88) {
              addStreetTree(trim, trunks, foliage, side * (SIDE_BASE_X + 1.9), tz, rand);
            }
          }

          const sideIdx = v + (side > 0 ? 3 : 0);
          const layout = sideIdx % 6;

          if (layout === 0) {
            // Landmark tall high-rise + mid-rise neighbor with staggered setback.
            addHighRise(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 13.5 + rand() * 3.0), -11.5, side, rand, false, 1.05);
            addMidRise(conc, dark, glass, trim, side * (SIDE_BASE_X + 16.5 + rand() * 4.0), 11.8, side, rand);
            addHighRise(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 35 + rand() * 11), (rand() - 0.5) * 14, side, rand, true, 0.96);
          } else if (layout === 1) {
            // Open plaza / low-rise pavilion breathing room + tall tower pushed back deep.
            addLowRiseUnit(conc, dark, glass, trim, side * (SIDE_BASE_X + 13.2 + rand() * 3.0), -8.0, side, rand, true);
            addStreetTree(trim, trunks, foliage, side * (SIDE_BASE_X + 4.0), 8.5, rand);
            addHighRise(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 30 + rand() * 10), 6.0, side, rand, true, 0.78);
          } else if (layout === 2) {
            // Two staggered mid-rises (breaks up tall canyon walls).
            addMidRise(conc, dark, glass, trim, side * (SIDE_BASE_X + 12.8 + rand() * 3.2), -10.5, side, rand);
            addLowRiseUnit(conc, dark, glass, trim, side * (SIDE_BASE_X + 16.0 + rand() * 4.2), 11.5, side, rand, true);
            if (rand() < 0.75) {
              addSetbackTower(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 38 + rand() * 9), -2.0, side, rand);
            }
          } else if (layout === 3) {
            // Setback hero tower + wide stepped plaza gap.
            addSetbackTower(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 15.8 + rand() * 4.5), 1.5, side, rand);
            addLowRiseUnit(conc, dark, glass, trim, side * (SIDE_BASE_X + 14.0 + rand() * 2.8), -15.5, side, rand, false);
          } else if (layout === 4) {
            // Low commercial strip + recessed medium tower behind it.
            addLowRiseUnit(conc, dark, glass, trim, side * (SIDE_BASE_X + 12.5 + rand() * 2.5), 10.0, side, rand, true);
            addMidRise(conc, dark, glass, trim, side * (SIDE_BASE_X + 20.5 + rand() * 4.5), -10.0, side, rand);
            addHighRise(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 36 + rand() * 12), 4.0, side, rand, true, 0.85);
          } else {
            // High-rise paired with recessed setback tower (varied depths).
            addHighRise(conc, dark, glass, trim, beacon, side * (SIDE_BASE_X + 16.0 + rand() * 3.5), 10.5, side, rand, false, 0.88);
            addMidRise(conc, dark, glass, trim, side * (SIDE_BASE_X + 13.5 + rand() * 3.0), -11.8, side, rand);
          }
        }
      }, 1100 + v * 31)
    );
  }

  // Zone 1: Low-Rise Outskirts (gradual tapering from taller low-rises to sparse blocks + trees)
  const outskirtTemplates = [];
  for (let v = 0; v < OUTSKIRT_VARIANTS; v++) {
    outskirtTemplates.push(
      buildZoneGroup((conc, dark, glass, trim, sw, _beacon, _sg, trunks, foliage, rand) => {
        for (const side of [-1, 1]) {
          sw.push({ w: 4.0, h: 0.12, d: segmentLength + 0.1, x: side * (SIDE_BASE_X + 2.0), y: 0.03, z: 0 });
          if (v === 0) {
            addStreetTree(trim, trunks, foliage, side * (SIDE_BASE_X + 1.8), 0, rand);
          }
          const z = (rand() - 0.5) * 14;
          const x = side * (SIDE_BASE_X + 13.8 + rand() * 5.0);
          addLowRiseUnit(conc, dark, glass, trim, x, z, side, rand, v === 0);
          if ((v + (side > 0 ? 1 : 0)) % 2 === 0) {
            const x2 = side * (SIDE_BASE_X + 16.5 + rand() * 6.5);
            addLowRiseUnit(conc, dark, glass, trim, x2, z + (z > 0 ? -20 : 20), side, rand, false);
          }
        }
      }, 2200 + v * 47)
    );
  }

  // Zone 2: Highway Transition Zone (low utility sheds, billboards, open scrub verge)
  const transitionTemplates = [];
  for (let v = 0; v < TRANSITION_VARIANTS; v++) {
    transitionTemplates.push(
      buildZoneGroup((conc, _dark, _glass, trim, _sw, _beacon, sg, _trunks, _foliage, rand) => {
        for (const side of [-1, 1]) {
          if ((v + (side > 0 ? 1 : 0)) % 2 === 0) {
            const x = side * (SIDE_BASE_X + 14.5 + rand() * 7);
            const z = (rand() - 0.5) * 18;
            addBillboardOrUtility(conc, trim, sg, x, z, side, rand);
          }
        }
      }, 3300 + v * 53)
    );
  }

  // --- Desert Terrain Meshes (rolling dunes + wide low-angle distant mesas) ---
  let duneGeo = createDuneStripGeometry(
    preset.name === 'low' ? 8 : 14,
    preset.name === 'low' ? 6 : 10
  );
  const mesaGeos = [];
  for (let m = 0; m < MESA_VARIANTS; m++) {
    mesaGeos.push(trackGeo(createDistantMesaGeometry(5500 + m * 83)));
  }

  // --- Global Pooled InstancedMesh Flora & Rocks (3 draw calls total) ---
  const CACTI_PER_SEG = 6;
  const SCRUB_PER_SEG = 10;
  const ROCK_PER_SEG = 6;

  const cactusGeo = trackGeo(createSaguaroGeometry());
  const scrubGeo = trackGeo(createScrubGeometry());
  const rockGeo = trackGeo(createRockGeometry());

  const cactusInst = new THREE.InstancedMesh(cactusGeo, cactusMat, segmentCount * CACTI_PER_SEG);
  const scrubInst = new THREE.InstancedMesh(scrubGeo, scrubMat, segmentCount * SCRUB_PER_SEG);
  const rockInst = new THREE.InstancedMesh(rockGeo, rockMat, segmentCount * ROCK_PER_SEG);
  cactusInst.frustumCulled = false;
  scrubInst.frustumCulled = false;
  rockInst.frustumCulled = false;
  cactusInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scrubInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  rockInst.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  scene.add(cactusInst);
  scene.add(scrubInst);
  scene.add(rockInst);

  const cLocal = [];
  const sLocal = [];
  const rLocal = [];
  const floraRand = createSeededRandom(9103);

  for (let seg = 0; seg < segmentCount; seg++) {
    for (let k = 0; k < CACTI_PER_SEG; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      const absX = 11.5 + floraRand() * 34;
      const lz = (floraRand() - 0.5) * (segmentLength - 4);
      const ly = evalDuneHeight(absX, lz, side) - 0.14;
      cLocal.push({
        seg,
        x: side * absX,
        y: ly,
        z: lz,
        s: 0.72 + floraRand() * 0.75,
        ry: floraRand() * Math.PI * 2,
        lowKeep: k < 3,
      });
    }
    for (let k = 0; k < SCRUB_PER_SEG; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      const absX = 8.4 + floraRand() * 36;
      const lz = (floraRand() - 0.5) * (segmentLength - 2);
      const ly = evalDuneHeight(absX, lz, side) - 0.08;
      sLocal.push({
        seg,
        x: side * absX,
        y: ly,
        z: lz,
        s: 0.65 + floraRand() * 0.95,
        ry: floraRand() * Math.PI * 2,
        lowKeep: k < 5,
      });
    }
    for (let k = 0; k < ROCK_PER_SEG; k++) {
      const side = k % 2 === 0 ? -1 : 1;
      const absX = 9.0 + floraRand() * 28;
      const lz = (floraRand() - 0.5) * (segmentLength - 2);
      const ly = evalDuneHeight(absX, lz, side) - 0.12;
      rLocal.push({
        seg,
        x: side * absX,
        y: ly,
        z: lz,
        s: 0.55 + floraRand() * 1.1,
        ry: floraRand() * Math.PI * 2,
        lowKeep: k < 3,
      });
    }
  }

  // --- Per-Segment Slot Pools (strictly stationary scale.y = 1, position.y = 0) ---
  const parentGroups = [];
  const slotUrban = [];
  const slotOutskirt = [];
  const slotTransition = [];
  const slotDune = [];
  const slotMesa = [];
  const slotZone = new Array(segmentCount).fill('urban');
  const slotScaleY = new Float32Array(segmentCount).fill(1);
  const duneMeshes = [];

  for (let i = 0; i < segmentCount; i++) {
    const parent = new THREE.Group();
    parent.position.z = startZ - i * segmentLength;

    const uClone = urbanTemplates[i % URBAN_VARIANTS].clone();
    const oClone = outskirtTemplates[i % OUTSKIRT_VARIANTS].clone();
    const tClone = transitionTemplates[i % TRANSITION_VARIANTS].clone();
    const dMesh = new THREE.Mesh(duneGeo, duneMat);
    const mMesh = new THREE.Mesh(mesaGeos[i % MESA_VARIANTS], mesaMat);

    parent.add(uClone);
    parent.add(oClone);
    parent.add(tClone);
    parent.add(dMesh);
    parent.add(mMesh);

    scene.add(parent);
    parentGroups.push(parent);
    slotUrban.push(uClone);
    slotOutskirt.push(oClone);
    slotTransition.push(tClone);
    slotDune.push(dMesh);
    slotMesa.push(mMesh);
    duneMeshes.push(dMesh);
  }

  let speed = ROAD_CONFIG.baseSpeed;
  let currentCorridorPos = 0;
  let currentCorridorLen = 3600;
  let currentBiomeBlend = 0;
  let currentDarkness = 0.72;
  let cityHorizonWeight = 1;
  let desertHorizonWeight = 0;
  let wasCityHorizonVisible = true;
  let wasDesertHorizonVisible = false;
  let isLowPreset = preset.name === 'low';
  const dummy = new THREE.Object3D();
  const lastFogColor = new THREE.Color(0x1b2130);

  // Pre-allocated day/night color keyframes.
  const tmpColor = new THREE.Color();
  const concDay = new THREE.Color(0xa0aab8);
  const concNight = new THREE.Color(0x364154);
  const darkDay = new THREE.Color(0x525d70);
  const darkNight = new THREE.Color(0x283244);
  const trimDay = new THREE.Color(0xbfc8d6);
  const trimNight = new THREE.Color(0x3f4c63);
  const swDay = new THREE.Color(0x7d8490);
  const swNight = new THREE.Color(0x232934);
  const foliageDay = new THREE.Color(0x4a7346);
  const foliageNight = new THREE.Color(0x1c2b1f);
  const duneDay = new THREE.Color(0xcfa170);
  const duneNight = new THREE.Color(0x3d3026);
  const mesaDay = new THREE.Color(0xa8704a);
  const mesaNight = new THREE.Color(0x31241f);
  const cactusDay = new THREE.Color(0x4c7344);
  const cactusNight = new THREE.Color(0x1f2f21);
  const scrubDay = new THREE.Color(0x7c7648);
  const scrubNight = new THREE.Color(0x2d2c20);
  const rockDay = new THREE.Color(0x9c7c60);
  const rockNight = new THREE.Color(0x2e251f);
  const signDay = new THREE.Color(0x2f7553);
  const signNight = new THREE.Color(0x1c3d2f);

  function setSlotZone(i, zone) {
    slotZone[i] = zone;
    slotUrban[i].visible = zone === 'urban';
    slotOutskirt[i].visible = zone === 'outskirts';
    slotTransition[i].visible = zone === 'transition';
    const isDesert = zone === 'desert';
    slotDune[i].visible = isDesert;
    slotMesa[i].visible = isDesert;
  }

  function updateFloraInstances() {
    for (let i = 0; i < cLocal.length; i++) {
      const item = cLocal[i];
      const zone = slotZone[item.seg];
      const show = zone === 'desert' && (!isLowPreset || item.lowKeep);
      if (!show) {
        dummy.scale.set(0, 0, 0);
        dummy.position.set(0, -80, 0);
      } else {
        dummy.position.set(item.x, item.y, parentGroups[item.seg].position.z + item.z);
        dummy.rotation.set(0, item.ry, 0);
        dummy.scale.set(item.s, item.s, item.s);
      }
      dummy.updateMatrix();
      cactusInst.setMatrixAt(i, dummy.matrix);
    }

    for (let i = 0; i < sLocal.length; i++) {
      const item = sLocal[i];
      const zone = slotZone[item.seg];
      const show =
        (zone === 'desert' || (zone === 'transition' && item.lowKeep)) &&
        (!isLowPreset || item.lowKeep);
      if (!show) {
        dummy.scale.set(0, 0, 0);
        dummy.position.set(0, -80, 0);
      } else {
        const y = zone === 'transition' ? -0.05 : item.y;
        dummy.position.set(item.x, y, parentGroups[item.seg].position.z + item.z);
        dummy.rotation.set(0, item.ry, 0);
        dummy.scale.set(item.s, item.s, item.s);
      }
      dummy.updateMatrix();
      scrubInst.setMatrixAt(i, dummy.matrix);
    }

    for (let i = 0; i < rLocal.length; i++) {
      const item = rLocal[i];
      const zone = slotZone[item.seg];
      const show =
        (zone === 'desert' || (zone === 'transition' && i % 3 === 0)) &&
        (!isLowPreset || item.lowKeep);
      if (!show) {
        dummy.scale.set(0, 0, 0);
        dummy.position.set(0, -80, 0);
      } else {
        const y = zone === 'transition' ? -0.06 : item.y;
        dummy.position.set(item.x, y, parentGroups[item.seg].position.z + item.z);
        dummy.rotation.set(0, item.ry, 0);
        dummy.scale.set(item.s, item.s, item.s);
      }
      dummy.updateMatrix();
      rockInst.setMatrixAt(i, dummy.matrix);
    }

    cactusInst.instanceMatrix.needsUpdate = true;
    scrubInst.instanceMatrix.needsUpdate = true;
    rockInst.instanceMatrix.needsUpdate = true;
  }

  function setSpeed(nextSpeed) {
    speed = Number.isFinite(nextSpeed) ? nextSpeed : 0;
  }

  function setAmbientDarkness(darkness) {
    currentDarkness = Math.max(0, Math.min(1, Number.isFinite(darkness) ? darkness : 0));
    concreteMat.color.copy(tmpColor.copy(concDay).lerp(concNight, currentDarkness));
    darkFacadeMat.color.copy(tmpColor.copy(darkDay).lerp(darkNight, currentDarkness));
    trimMat.color.copy(tmpColor.copy(trimDay).lerp(trimNight, currentDarkness));
    sidewalkMat.color.copy(tmpColor.copy(swDay).lerp(swNight, currentDarkness));
    foliageMat.color.copy(tmpColor.copy(foliageDay).lerp(foliageNight, currentDarkness));
    duneMat.color.copy(tmpColor.copy(duneDay).lerp(duneNight, currentDarkness));
    // Gently pull distant desert sand & mesa hues toward matched fog color at dusk/night
    // so tan shoulders never contrast sharply against slate haze.
    duneMat.color.lerp(lastFogColor, 0.14 + currentDarkness * 0.24);
    mesaMat.color.copy(tmpColor.copy(mesaDay).lerp(mesaNight, currentDarkness));
    mesaMat.color.lerp(lastFogColor, 0.22 + currentDarkness * 0.28);
    cactusMat.color.copy(tmpColor.copy(cactusDay).lerp(cactusNight, currentDarkness));
    scrubMat.color.copy(tmpColor.copy(scrubDay).lerp(scrubNight, currentDarkness));
    rockMat.color.copy(tmpColor.copy(rockDay).lerp(rockNight, currentDarkness));
    signMat.color.copy(tmpColor.copy(signDay).lerp(signNight, currentDarkness));

    // Windows completely off in daylight (sleek dark glass), clearly lit at dusk/night.
    const winGlow = Math.max(0, (currentDarkness - 0.18) / 0.82);
    glassMat.emissiveIntensity = Math.pow(winGlow, 1.35) * 1.12;
    beaconMat.opacity = Math.max(0, (currentDarkness - 0.3) / 0.7) * 0.92;
  }

  function syncHorizonLayers(dt) {
    // Gate far silhouettes against the actual active forward/mid chunks so city boxes
    // strictly vanish before desert dunes dominate the horizon (zero leaking across biomes).
    let urbanCount = 0;
    let desertCount = 0;
    let counted = 0;
    for (let i = 0; i < segmentCount; i++) {
      const z = parentGroups[i].position.z;
      if (z < -260 || z > 100) continue;
      counted += 1;
      const zone = slotZone[i];
      if (zone === 'urban' || zone === 'outskirts') urbanCount += 1;
      else if (zone === 'desert') desertCount += 1;
    }

    const urbanRatio = counted > 0 ? urbanCount / counted : 1 - currentBiomeBlend;
    const desertRatio = counted > 0 ? desertCount / counted : currentBiomeBlend;

    // Hard biome gate: never allow city skyline during desert mode, never desert ridges in pure city.
    let targetCity = Math.max(0, Math.min(1, urbanRatio * 1.25));
    if (currentBiomeBlend >= 0.56 || desertRatio >= 0.45) targetCity = 0;

    let targetDesert = Math.max(0, Math.min(1, desertRatio * 1.35));
    if (currentBiomeBlend <= 0.22 && urbanRatio >= 0.6) targetDesert = 0;

    const blend = dt > 0 ? 1 - Math.exp(-3.0 * dt) : 1;
    cityHorizonWeight += (targetCity - cityHorizonWeight) * blend;
    desertHorizonWeight += (targetDesert - desertHorizonWeight) * blend;

    const showCity = cityHorizonWeight > 0.015;
    const showDesert = desertHorizonWeight > 0.015;

    // Reset parallax offset cleanly whenever a horizon layer re-enters after being hidden.
    if (showCity && !wasCityHorizonVisible) cityHorizon.resetPositions();
    if (showDesert && !wasDesertHorizonVisible) desertHorizon.resetPositions();
    wasCityHorizonVisible = showCity;
    wasDesertHorizonVisible = showDesert;

    cityHorizon.setVisible(showCity);
    cityHorizon.mat.color
      .copy(lastFogColor)
      .multiplyScalar(0.6 + (1 - currentDarkness) * 0.14);
    cityHorizon.mat.opacity = cityHorizonWeight * (0.68 + currentDarkness * 0.16);

    desertHorizon.setVisible(showDesert);
    desertHorizon.mat.color
      .copy(lastFogColor)
      .multiplyScalar(0.72 + (1 - currentDarkness) * 0.12);
    desertHorizon.mat.opacity = desertHorizonWeight * (0.72 + currentDarkness * 0.12);
  }

  function applyEnvironment(envState) {
    if (Number.isFinite(envState.corridorPos)) {
      currentCorridorPos = envState.corridorPos;
    }
    if (Number.isFinite(envState.corridorLength) && envState.corridorLength > 0) {
      currentCorridorLen = envState.corridorLength;
    }
    if (Number.isFinite(envState.biomeBlend)) {
      currentBiomeBlend = envState.biomeBlend;
    }
    if (envState.fogColor) {
      lastFogColor.copy(envState.fogColor);
    }
    setAmbientDarkness(envState.darkness);
    syncHorizonLayers(0);
  }

  function update(dt) {
    if (!Number.isFinite(dt) || dt <= 0) return;
    const dz = speed * dt;

    for (let i = 0; i < parentGroups.length; i++) {
      const g = parentGroups[i];
      g.position.z += dz;
      let wraps = 0;
      while (g.position.z >= recycleZ && wraps < 2) {
        g.position.z -= TOTAL_ROAD_LENGTH;
        // Assign next zone & start soft scale.y stagger strictly deep inside fog (never visible pop).
        const horizonDist = currentCorridorPos + Math.abs(g.position.z);
        const nextZone = zoneForCorridorPos(horizonDist, currentCorridorLen);
        setSlotZone(i, nextZone);
        slotScaleY[i] = 0.85;
        wraps += 1;
      }

      // Ease scale.y from 0.85 -> 1.0 strictly while chunk is deep inside fog (z in [-392, -295]).
      let sy = slotScaleY[i];
      if (sy < 1) {
        const z = g.position.z;
        if (z >= emergeEndZ) {
          sy = 1;
        } else {
          const t = Math.max(0, Math.min(1, (z - wrapToZ) / (emergeEndZ - wrapToZ)));
          sy = 0.85 + 0.15 * (t * t * (3 - 2 * t));
        }
        slotScaleY[i] = sy;
        slotUrban[i].scale.y = sy;
        slotOutskirt[i].scale.y = sy;
        slotTransition[i].scale.y = sy;
      }

      if (wraps > 0) {
        // Ensure world bounding spheres reflect the wrapped Z immediately (no 1-frame frustum drop).
        g.updateMatrixWorld(true);
      }
    }

    // Sync & scroll whichever biome horizon parallax layer is currently active.
    syncHorizonLayers(dt);
    if (wasCityHorizonVisible) cityHorizon.scroll(dz * CITY_PARALLAX_FACTOR);
    if (wasDesertHorizonVisible) desertHorizon.scroll(dz * DESERT_PARALLAX_FACTOR);

    updateFloraInstances();
  }

  function applyPreset(nextPreset) {
    const nextLow = nextPreset.name === 'low';
    if (nextLow !== isLowPreset) {
      isLowPreset = nextLow;
      const newDuneGeo = createDuneStripGeometry(
        isLowPreset ? 8 : 14,
        isLowPreset ? 6 : 10
      );
      for (let i = 0; i < duneMeshes.length; i++) {
        duneMeshes[i].geometry = newDuneGeo;
      }
      duneGeo.dispose();
      duneGeo = newDuneGeo;
    }
    winMapTex.anisotropy = Math.min(nextPreset.anisotropy || 2, 4);
    winEmiTex.anisotropy = Math.min(nextPreset.anisotropy || 2, 4);
    updateFloraInstances();
  }

  function reset() {
    currentCorridorPos = 0;
    currentBiomeBlend = 0;
    cityHorizonWeight = 1;
    desertHorizonWeight = 0;
    wasCityHorizonVisible = true;
    wasDesertHorizonVisible = false;
    cityHorizon.resetPositions();
    desertHorizon.resetPositions();
    cityHorizon.setVisible(true);
    desertHorizon.setVisible(false);
    for (let i = 0; i < segmentCount; i++) {
      parentGroups[i].position.z = startZ - i * segmentLength;
      slotScaleY[i] = 1;
      slotUrban[i].scale.y = 1;
      slotOutskirt[i].scale.y = 1;
      slotTransition[i].scale.y = 1;
      setSlotZone(i, 'urban');
    }
    updateFloraInstances();
  }

  function dispose() {
    for (let i = 0; i < parentGroups.length; i++) {
      scene.remove(parentGroups[i]);
    }
    cityHorizon.dispose();
    desertHorizon.dispose();
    scene.remove(cactusInst);
    scene.remove(scrubInst);
    scene.remove(rockInst);

    for (let i = 0; i < allGeos.length; i++) allGeos[i].dispose();
    duneGeo.dispose();

    winMapTex.dispose();
    winEmiTex.dispose();
    concreteMat.dispose();
    darkFacadeMat.dispose();
    trimMat.dispose();
    glassMat.dispose();
    sidewalkMat.dispose();
    beaconMat.dispose();
    trunkMat.dispose();
    foliageMat.dispose();
    signMat.dispose();
    duneMat.dispose();
    mesaMat.dispose();
    cactusMat.dispose();
    scrubMat.dispose();
    rockMat.dispose();
  }

  reset();
  setAmbientDarkness(currentDarkness);

  return {
    setSpeed,
    setAmbientDarkness,
    applyEnvironment,
    update,
    applyPreset,
    reset,
    dispose,
    recycleBounds: Object.freeze({
      segmentCount,
      segmentLength,
      startZ,
      recycleZ,
      wrapToZ,
      emergeEndZ,
    }),
  };
}
