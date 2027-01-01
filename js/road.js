import * as THREE from 'three';
import {
  COLORS,
  ROAD_CONFIG,
  ROAD_WIDTH,
  TOTAL_ROAD_LENGTH,
} from './config.js';

/**
 * Deterministic PRNG for repeatable asphalt grain without flicker.
 */
function createSeededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state += 0x6d2b79f5;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t ^= t + Math.imul(t ^ (t >>> 7), 61 | t);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Merges an array of positioned BoxGeometries into one non-indexed BufferGeometry
 * so all rails and posts of a segment render in a single draw call.
 */
function mergeBoxGeometries(specs) {
  let totalVertices = 0;
  const boxes = specs.map(({ w, h, d, x, y, z }) => {
    const raw = new THREE.BoxGeometry(w, h, d);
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
 * Merges positioned non-indexed/indexed geometries while preserving UV attributes.
 */
function mergeTexturedGeometries(rawGeometries) {
  let totalVertices = 0;
  const parts = rawGeometries.map((raw) => {
    const ni = raw.index ? raw.toNonIndexed() : raw;
    if (ni !== raw) raw.dispose();
    totalVertices += ni.attributes.position.count;
    return ni;
  });

  const positions = new Float32Array(totalVertices * 3);
  const uvs = new Float32Array(totalVertices * 2);

  let posOffset = 0;
  let uvOffset = 0;
  for (const part of parts) {
    const pos = part.attributes.position.array;
    const uv = part.attributes.uv.array;
    positions.set(pos, posOffset);
    uvs.set(uv, uvOffset);
    posOffset += pos.length;
    uvOffset += uv.length;
    part.dispose();
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  merged.computeBoundingSphere();
  return merged;
}

function createLampHaloTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  // Neutral white radial texture tinted by material.color for warm/cool lamps.
  const grad = ctx.createRadialGradient(size / 2, size / 2, 2, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.78)');
  grad.addColorStop(0.28, 'rgba(255, 255, 255, 0.30)');
  grad.addColorStop(0.62, 'rgba(255, 255, 255, 0.08)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

function createLampGroundPoolTexture() {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');

  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(255, 255, 255, 0.16)');
  grad.addColorStop(0.5, 'rgba(255, 255, 255, 0.06)');
  grad.addColorStop(1, 'rgba(255, 255, 255, 0)');

  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Builds shared geometries/materials for one segment's roadside highway light poles.
 */
function createLightingAssets(activePreset) {
  const countPerSide = activePreset.lightPolesPerSegment || 0;
  if (countPerSide <= 0) return null;

  const {
    segmentLength,
    guardrailOffset,
    lightPoleExtraOffset,
    lightPoleHeight,
    lightArmReach,
  } = ROAD_CONFIG;

  const poleX = ROAD_WIDTH / 2 + guardrailOffset + lightPoleExtraOffset;
  const spacing = segmentLength / countPerSide;

  const poleSpecs = [];
  const lensSpecs = [];
  const haloQuads = [];
  const poolQuads = [];

  for (let i = 0; i < countPerSide; i++) {
    const zPos = -segmentLength / 2 + (i + 0.5) * spacing;

    for (const side of [-1, 1]) {
      const xPole = side * poleX;
      const xTip = side * (poleX - lightArmReach);

      // Vertical pole anchored slightly into the ground.
      poleSpecs.push({
        w: 0.18,
        h: lightPoleHeight + 0.1,
        d: 0.18,
        x: xPole,
        y: lightPoleHeight / 2 - 0.05,
        z: zPos,
      });

      // Small base plinth.
      poleSpecs.push({
        w: 0.42,
        h: 0.22,
        d: 0.42,
        x: xPole,
        y: 0.1,
        z: zPos,
      });

      // Horizontal cantilevered arm reaching inward over the shoulder.
      poleSpecs.push({
        w: lightArmReach,
        h: 0.13,
        d: 0.15,
        x: side * (poleX - lightArmReach / 2),
        y: lightPoleHeight - 0.14,
        z: zPos,
      });

      // Slim luminaire hood.
      poleSpecs.push({
        w: 0.96,
        h: 0.14,
        d: 0.38,
        x: xTip,
        y: lightPoleHeight - 0.24,
        z: zPos,
      });

      // Emissive LED underside strip.
      lensSpecs.push({
        w: 0.8,
        h: 0.05,
        d: 0.26,
        x: xTip,
        y: lightPoleHeight - 0.32,
        z: zPos,
      });

      if (activePreset.lightHalos) {
        const halo = new THREE.PlaneGeometry(3.8, 3.8);
        halo.translate(xTip, lightPoleHeight - 0.34, zPos + 0.05);
        haloQuads.push(halo);
      }

      if (activePreset.lightGroundPools) {
        const pool = new THREE.PlaneGeometry(8.2, 11.4);
        pool.rotateX(-Math.PI / 2);
        pool.translate(side * (poleX - lightArmReach - 1.1), 0.012, zPos);
        poolQuads.push(pool);
      }
    }
  }

  const polesGeo = mergeBoxGeometries(poleSpecs);
  const polesMat = activePreset.useStandardMaterial
    ? new THREE.MeshStandardMaterial({
        color: COLORS.lightPole,
        roughness: 0.58,
        metalness: 0.42,
      })
    : new THREE.MeshLambertMaterial({
        color: COLORS.lightPole,
      });

  const lensGeo = mergeBoxGeometries(lensSpecs);
  const lensMatCool = new THREE.MeshBasicMaterial({
    color: COLORS.lightFixtureCool,
  });
  const lensMatWarm = new THREE.MeshBasicMaterial({
    color: COLORS.lightFixtureWarm,
  });

  function applyAdditiveDistanceFade(mat, startDist, endDist) {
    mat.onBeforeCompile = (shader) => {
      shader.uniforms.uFadeStart = { value: startDist };
      shader.uniforms.uFadeEnd = { value: endDist };
      shader.vertexShader = shader.vertexShader
        .replace(
          '#include <common>',
          '#include <common>\nvarying float vLampDist;'
        )
        .replace(
          '#include <project_vertex>',
          `#include <project_vertex>
           vLampDist = -mvPosition.z;`
        );
      shader.fragmentShader = shader.fragmentShader
        .replace(
          '#include <common>',
          '#include <common>\nuniform float uFadeStart;\nuniform float uFadeEnd;\nvarying float vLampDist;'
        )
        .replace(
          '#include <dithering_fragment>',
          `float lampFade = 1.0 - smoothstep(uFadeStart, uFadeEnd, abs(vLampDist));
           gl_FragColor.rgb *= lampFade;
           gl_FragColor.a *= lampFade;
           #include <dithering_fragment>`
        );
    };
    mat.customProgramCacheKey = () => `lamp-fade-${startDist}-${endDist}`;
    return mat;
  }

  let haloGeo = null;
  let haloMatCool = null;
  let haloMatWarm = null;
  let haloTex = null;
  if (haloQuads.length > 0) {
    haloTex = createLampHaloTexture();
    haloGeo = mergeTexturedGeometries(haloQuads);
      haloMatCool = applyAdditiveDistanceFade(
      new THREE.MeshBasicMaterial({
        color: COLORS.lightFixtureCool,
        map: haloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false, // faded cleanly to black by distance shader (avoids additive fog rectangles)
        opacity: 0.72,
      }),
      120,
      230
    );
    haloMatWarm = applyAdditiveDistanceFade(
      new THREE.MeshBasicMaterial({
        color: COLORS.lightFixtureWarm,
        map: haloTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        fog: false,
        opacity: 0.68,
      }),
      120,
      230
    );
  }

  let poolGeo = null;
  let poolMatCool = null;
  let poolMatWarm = null;
  let poolTex = null;
  if (poolQuads.length > 0) {
    poolTex = createLampGroundPoolTexture();
    poolGeo = mergeTexturedGeometries(poolQuads);
    poolMatCool = applyAdditiveDistanceFade(
      new THREE.MeshBasicMaterial({
        color: COLORS.lightFixtureCool,
        map: poolTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        fog: false,
        opacity: 0.9,
      }),
      110,
      215
    );
    poolMatWarm = applyAdditiveDistanceFade(
      new THREE.MeshBasicMaterial({
        color: COLORS.lightFixtureWarm,
        map: poolTex,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        fog: false,
        opacity: 0.86,
      }),
      110,
      215
    );
  }

  return {
    polesGeo,
    polesMat,
    lensGeo,
    lensMatCool,
    lensMatWarm,
    haloGeo,
    haloMatCool,
    haloMatWarm,
    haloTex,
    poolGeo,
    poolMatCool,
    poolMatWarm,
    poolTex,
    segmentMeshes: [],
  };
}

function disposeLightingAssets(assets, segments) {
  if (!assets) return;

  for (let i = 0; i < assets.segmentMeshes.length; i++) {
    const groupMeshes = assets.segmentMeshes[i];
    const seg = segments[i];
    if (!seg) continue;
    for (let j = 0; j < groupMeshes.length; j++) {
      seg.remove(groupMeshes[j]);
    }
  }

  assets.polesGeo.dispose();
  assets.polesMat.dispose();
  assets.lensGeo.dispose();
  assets.lensMatCool.dispose();
  assets.lensMatWarm.dispose();
  if (assets.haloGeo) assets.haloGeo.dispose();
  if (assets.haloMatCool) assets.haloMatCool.dispose();
  if (assets.haloMatWarm) assets.haloMatWarm.dispose();
  if (assets.haloTex) assets.haloTex.dispose();
  if (assets.poolGeo) assets.poolGeo.dispose();
  if (assets.poolMatCool) assets.poolMatCool.dispose();
  if (assets.poolMatWarm) assets.poolMatWarm.dispose();
  if (assets.poolTex) assets.poolTex.dispose();
}

/**
 * Generates paired procedural CanvasTextures for a single road segment:
 * - map: dark matte asphalt with faint tire wear, shoulder lines, and dashed lane dividers
 * - emissiveMap: subtle glow restricted to road markings so they stay crisp at night
 * - roughnessMap: high roughness on asphalt, slightly lower on painted markings
 */
function createRoadTextures(preset, maxAnisotropy) {
  const width = preset.textureWidth;
  const height = preset.textureHeight;
  const anisotropy = Math.min(preset.anisotropy, maxAnisotropy || 1);

  const colorCanvas = document.createElement('canvas');
  colorCanvas.width = width;
  colorCanvas.height = height;
  const ctx = colorCanvas.getContext('2d');

  const emissiveCanvas = document.createElement('canvas');
  emissiveCanvas.width = width;
  emissiveCanvas.height = height;
  const eCtx = emissiveCanvas.getContext('2d');

  let roughnessCanvas = null;
  let rCtx = null;
  if (preset.useStandardMaterial) {
    roughnessCanvas = document.createElement('canvas');
    roughnessCanvas.width = width;
    roughnessCanvas.height = height;
    rCtx = roughnessCanvas.getContext('2d');
  }

  // Base dark matte asphalt.
  ctx.fillStyle = COLORS.asphalt;
  ctx.fillRect(0, 0, width, height);

  // Emissive starts completely black (non-emissive asphalt).
  eCtx.fillStyle = '#000000';
  eCtx.fillRect(0, 0, width, height);

  // Roughness starts very matte (~0.92).
  if (rCtx) {
    rCtx.fillStyle = 'rgb(235, 235, 235)';
    rCtx.fillRect(0, 0, width, height);
  }

  const worldToPxX = (worldX) => ((worldX + ROAD_WIDTH / 2) / ROAD_WIDTH) * width;
  const worldToPxW = (worldW) => (worldW / ROAD_WIDTH) * width;

  // Slightly darker outer shoulders for subtle visual framing.
  const shoulderEdgePx = worldToPxW(ROAD_CONFIG.shoulderWidth);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.fillRect(0, 0, shoulderEdgePx, height);
  ctx.fillRect(width - shoulderEdgePx, 0, shoulderEdgePx, height);

  // Faint tire wear tracks down the center of each lane.
  const lanesTotalWidth = ROAD_CONFIG.laneCount * ROAD_CONFIG.laneWidth;
  const lanesStartX = -lanesTotalWidth / 2;
  ctx.fillStyle = COLORS.tireTrack;
  for (let lane = 0; lane < ROAD_CONFIG.laneCount; lane++) {
    const laneCenterX = lanesStartX + (lane + 0.5) * ROAD_CONFIG.laneWidth;
    for (const offset of [-0.72, 0.72]) {
      const trackX = worldToPxX(laneCenterX + offset - 0.24);
      const trackW = worldToPxW(0.48);
      ctx.fillRect(trackX, 0, trackW, height);
    }
  }

  // Seeded matte asphalt aggregate grain so scrolling velocity reads clearly.
  const rand = createSeededRandom(20261227);
  const speckCount = Math.floor((width * height) / 48);
  for (let i = 0; i < speckCount; i++) {
    const sx = rand() * width;
    const sy = rand() * height;
    const sw = 1 + rand() * 1.8;
    const sh = 1 + rand() * 2.4;
    ctx.fillStyle =
      rand() > 0.45 ? COLORS.asphaltGrainDark : COLORS.asphaltGrainLight;
    ctx.fillRect(sx, sy, sw, sh);

    if (rCtx && i % 2 === 0) {
      const rv = 216 + Math.floor(rand() * 32);
      rCtx.fillStyle = `rgb(${rv},${rv},${rv})`;
      rCtx.fillRect(sx, sy, sw, sh);
    }
  }

  // Subtle solid shoulder lines marking the outer boundaries of the 3 lanes.
  const shoulderLineW = Math.max(2, worldToPxW(ROAD_CONFIG.shoulderLineWidth));
  const leftShoulderX = worldToPxX(lanesStartX) - shoulderLineW / 2;
  const rightShoulderX =
    worldToPxX(lanesStartX + lanesTotalWidth) - shoulderLineW / 2;

  ctx.fillStyle = COLORS.shoulderLine;
  ctx.fillRect(leftShoulderX, 0, shoulderLineW, height);
  ctx.fillRect(rightShoulderX, 0, shoulderLineW, height);

  eCtx.fillStyle = COLORS.shoulderLineEmissive;
  eCtx.fillRect(leftShoulderX, 0, shoulderLineW, height);
  eCtx.fillRect(rightShoulderX, 0, shoulderLineW, height);

  if (rCtx) {
    rCtx.fillStyle = 'rgb(160, 160, 160)';
    rCtx.fillRect(leftShoulderX, 0, shoulderLineW, height);
    rCtx.fillRect(rightShoulderX, 0, shoulderLineW, height);
  }

  // Crisp dashed lane dividers centered inside each pitch cell (zero seam across segments).
  const dividerW = Math.max(2, worldToPxW(ROAD_CONFIG.laneDividerWidth));
  const pitchPx = height / ROAD_CONFIG.dashesPerSegment;
  const dashPx = pitchPx * ROAD_CONFIG.dashLengthRatio;
  const dashPadPx = (pitchPx - dashPx) / 2;

  for (let i = 1; i < ROAD_CONFIG.laneCount; i++) {
    const dividerX = worldToPxX(lanesStartX + i * ROAD_CONFIG.laneWidth) - dividerW / 2;
    for (let d = 0; d < ROAD_CONFIG.dashesPerSegment; d++) {
      const dashY = d * pitchPx + dashPadPx;

      ctx.fillStyle = COLORS.laneDivider;
      ctx.fillRect(dividerX, dashY, dividerW, dashPx);

      eCtx.fillStyle = COLORS.laneDividerEmissive;
      eCtx.fillRect(dividerX, dashY, dividerW, dashPx);

      if (rCtx) {
        rCtx.fillStyle = 'rgb(142, 142, 142)';
        rCtx.fillRect(dividerX, dashY, dividerW, dashPx);
      }
    }
  }

  const configureTexture = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.RepeatWrapping; // seamless vertical wrap across recycled highway chunks
    tex.anisotropy = anisotropy;
    if (isColor) {
      tex.colorSpace = THREE.SRGBColorSpace;
    }
    tex.needsUpdate = true;
    return tex;
  };

  return {
    map: configureTexture(colorCanvas, true),
    emissiveMap: configureTexture(emissiveCanvas, true),
    roughnessMap: roughnessCanvas ? configureTexture(roughnessCanvas, false) : null,
  };
}

/**
 * Builds the merged left and right low dark guardrail geometry for one road segment.
 */
function createGuardrailGeometry() {
  const {
    segmentLength,
    guardrailOffset,
    guardrailBeamHeight,
    guardrailBeamDepth,
    guardrailBeamCenterY,
    guardrailPostWidth,
    guardrailPostDepth,
    guardrailPostsPerSegment,
  } = ROAD_CONFIG;

  const railX = ROAD_WIDTH / 2 + guardrailOffset;
  const postSpacing = segmentLength / guardrailPostsPerSegment;
  const specs = [];

  for (const side of [-1, 1]) {
    const xRail = side * railX;

    // Main low horizontal rail beam.
    specs.push({
      w: guardrailBeamDepth,
      h: guardrailBeamHeight,
      d: segmentLength,
      x: xRail,
      y: guardrailBeamCenterY,
      z: 0,
    });

    // Subtle top flange so key light draws a crisp continuous edge into the fog.
    specs.push({
      w: guardrailBeamDepth + 0.05,
      h: 0.045,
      d: segmentLength,
      x: xRail,
      y: guardrailBeamCenterY + guardrailBeamHeight / 2 + 0.01,
      z: 0,
    });

    // Grounded support posts recessed behind the rail with uniform spacing across seams.
    const xPost = side * (railX + guardrailBeamDepth * 0.68);
    const postHeight = 0.6;
    for (let i = 0; i < guardrailPostsPerSegment; i++) {
      const zPost = -segmentLength / 2 + (i + 0.5) * postSpacing;
      specs.push({
        w: guardrailPostWidth,
        h: postHeight,
        d: guardrailPostDepth,
        x: xPost,
        y: postHeight / 2 - 0.06,
        z: zPost,
      });
    }
  }

  return mergeBoxGeometries(specs);
}

/**
 * Creates an endless scrolling 3-lane highway using a fixed pool of recycled segments.
 */
export function createEndlessRoad(scene, renderer, preset) {
  const { segmentLength, segmentCount, baseSpeed } = ROAD_CONFIG;
  const maxAnisotropy = renderer.capabilities.getMaxAnisotropy();

  let textures = createRoadTextures(preset, maxAnisotropy);

  const roadGeometry = new THREE.PlaneGeometry(ROAD_WIDTH, segmentLength);
  roadGeometry.rotateX(-Math.PI / 2);

  function buildRoadMaterial(activePreset, activeTextures) {
    return activePreset.useStandardMaterial
      ? new THREE.MeshStandardMaterial({
          map: activeTextures.map,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: activeTextures.emissiveMap,
          emissiveIntensity: 0.65,
          roughness: 1.0, // scaled by roughnessMap
          roughnessMap: activeTextures.roughnessMap,
          metalness: 0.06,
        })
      : new THREE.MeshLambertMaterial({
          map: activeTextures.map,
          emissive: new THREE.Color(0xffffff),
          emissiveMap: activeTextures.emissiveMap,
          emissiveIntensity: 0.6,
        });
  }

  function buildGuardrailMaterial(activePreset) {
    return activePreset.useStandardMaterial
      ? new THREE.MeshStandardMaterial({
          color: COLORS.guardrail,
          roughness: 0.52,
          metalness: 0.45,
        })
      : new THREE.MeshLambertMaterial({
          color: COLORS.guardrail,
        });
  }

  let roadMaterial = buildRoadMaterial(preset, textures);
  const guardrailGeometry = createGuardrailGeometry();
  let guardrailMaterial = buildGuardrailMaterial(preset);

  // Extended rear/forward static verge plane beneath the highway to match >= 248m rear buffer.
  const startZ = segmentLength * 6.5; // rear-most chunk spans [+252, +294] (>= 241m behind chase cam)
  const recycleZ = 280; // keeps leading edge >= 248m behind z = 10.6 before recycling ahead to -392m

  const groundGeometry = new THREE.PlaneGeometry(76, TOTAL_ROAD_LENGTH + segmentLength * 2);
  groundGeometry.rotateX(-Math.PI / 2);
  const groundMaterial = new THREE.MeshBasicMaterial({
    color: COLORS.verge,
  });
  const groundMesh = new THREE.Mesh(groundGeometry, groundMaterial);
  groundMesh.position.set(0, -0.03, startZ + segmentLength * 0.5 - TOTAL_ROAD_LENGTH / 2);
  scene.add(groundMesh);

  // Build fixed pool of road segments stretching >= 168m behind player and ~294m into forward fog.
  const segments = [];

  for (let i = 0; i < segmentCount; i++) {
    const group = new THREE.Group();

    const roadMesh = new THREE.Mesh(roadGeometry, roadMaterial);
    roadMesh.matrixAutoUpdate = false;
    roadMesh.updateMatrix();
    group.add(roadMesh);

    const guardrailMesh = new THREE.Mesh(guardrailGeometry, guardrailMaterial);
    guardrailMesh.matrixAutoUpdate = false;
    guardrailMesh.updateMatrix();
    group.add(guardrailMesh);

    group.position.z = startZ - i * segmentLength;
    scene.add(group);
    segments.push(group);
  }

  let lightingAssets = null;

  function attachLightingForPreset(activePreset) {
    disposeLightingAssets(lightingAssets, segments);
    lightingAssets = createLightingAssets(activePreset);
    if (!lightingAssets) return;

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      const attached = [];

      const poleMesh = new THREE.Mesh(
        lightingAssets.polesGeo,
        lightingAssets.polesMat
      );
      poleMesh.matrixAutoUpdate = false;
      poleMesh.updateMatrix();
      seg.add(poleMesh);
      attached.push(poleMesh);

      const isWarm = i % 2 === 1;

      const lensMesh = new THREE.Mesh(
        lightingAssets.lensGeo,
        isWarm ? lightingAssets.lensMatWarm : lightingAssets.lensMatCool
      );
      lensMesh.matrixAutoUpdate = false;
      lensMesh.updateMatrix();
      seg.add(lensMesh);
      attached.push(lensMesh);

      if (lightingAssets.haloGeo) {
        const haloMesh = new THREE.Mesh(
          lightingAssets.haloGeo,
          isWarm ? lightingAssets.haloMatWarm : lightingAssets.haloMatCool
        );
        haloMesh.matrixAutoUpdate = false;
        haloMesh.updateMatrix();
        seg.add(haloMesh);
        attached.push(haloMesh);
      }

      if (lightingAssets.poolGeo) {
        const poolMesh = new THREE.Mesh(
          lightingAssets.poolGeo,
          isWarm ? lightingAssets.poolMatWarm : lightingAssets.poolMatCool
        );
        poolMesh.matrixAutoUpdate = false;
        poolMesh.updateMatrix();
        seg.add(poolMesh);
        attached.push(poolMesh);
      }

      lightingAssets.segmentMeshes.push(attached);
    }
  }

  attachLightingForPreset(preset);

  let speed = baseSpeed;

  function update(dt) {
    const deltaZ = speed * dt;
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      seg.position.z += deltaZ;
      let wrapped = false;
      if (seg.position.z >= recycleZ) {
        seg.position.z -= TOTAL_ROAD_LENGTH;
        wrapped = true;
      }
      if (wrapped) {
        seg.updateMatrixWorld(true);
      }
    }
  }

  const lampCoolOff = new THREE.Color(0x2a3342);
  const lampCoolOn = new THREE.Color(COLORS.lightFixtureCool);
  const lampWarmOff = new THREE.Color(0x36312a);
  const lampWarmOn = new THREE.Color(COLORS.lightFixtureWarm);

  function applyEnvironment(envState) {
    groundMaterial.color.copy(envState.vergeColor);
    if (roadMaterial.color) {
      roadMaterial.color.setHex(0xffffff);
    }
    if (roadMaterial.roughness !== undefined) {
      roadMaterial.roughness = roadMaterial.roughnessMap ? 1.0 : 0.92;
    }
    if (roadMaterial.envMapIntensity !== undefined) {
      roadMaterial.envMapIntensity = 0.45;
    }
    if (roadMaterial.emissiveIntensity !== undefined) {
      roadMaterial.emissiveIntensity = 0.12 + envState.darkness * 0.56;
    }
    if (!lightingAssets) return;
    const s = envState.lampStrength;
    lightingAssets.lensMatCool.color.lerpColors(lampCoolOff, lampCoolOn, s);
    lightingAssets.lensMatWarm.color.lerpColors(lampWarmOff, lampWarmOn, s);
    if (lightingAssets.haloMatCool) lightingAssets.haloMatCool.opacity = s * 0.72;
    if (lightingAssets.haloMatWarm) lightingAssets.haloMatWarm.opacity = s * 0.68;
    if (lightingAssets.poolMatCool) lightingAssets.poolMatCool.opacity = s * 0.88;
    if (lightingAssets.poolMatWarm) lightingAssets.poolMatWarm.opacity = s * 0.84;
  }

  function setSpeed(nextSpeed) {
    speed = nextSpeed;
  }

  function applyPreset(nextPreset) {
    const oldTextures = textures;
    const oldRoadMat = roadMaterial;
    const oldGuardrailMat = guardrailMaterial;

    textures = createRoadTextures(nextPreset, maxAnisotropy);
    roadMaterial = buildRoadMaterial(nextPreset, textures);
    guardrailMaterial = buildGuardrailMaterial(nextPreset);

    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i];
      seg.children[0].material = roadMaterial;
      seg.children[1].material = guardrailMaterial;
    }

    oldRoadMat.dispose();
    oldGuardrailMat.dispose();
    oldTextures.map.dispose();
    oldTextures.emissiveMap.dispose();
    if (oldTextures.roughnessMap) {
      oldTextures.roughnessMap.dispose();
    }

    attachLightingForPreset(nextPreset);
  }

  function dispose() {
    disposeLightingAssets(lightingAssets, segments);
    lightingAssets = null;

    for (const seg of segments) {
      scene.remove(seg);
    }
    scene.remove(groundMesh);

    roadGeometry.dispose();
    roadMaterial.dispose();
    guardrailGeometry.dispose();
    guardrailMaterial.dispose();
    groundGeometry.dispose();
    groundMaterial.dispose();
    textures.map.dispose();
    textures.emissiveMap.dispose();
    if (textures.roughnessMap) {
      textures.roughnessMap.dispose();
    }
  }

  return {
    update,
    setSpeed,
    applyEnvironment,
    applyPreset,
    dispose,
    segments,
    recycleBounds: Object.freeze({
      segmentCount,
      segmentLength,
      startZ,
      recycleZ,
      wrapToZ: recycleZ - TOTAL_ROAD_LENGTH,
    }),
  };
}
