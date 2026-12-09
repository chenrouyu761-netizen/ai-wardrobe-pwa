/**
 * js/mannequin3d.js
 * Front-facing 3D Fashion Avatar & 3D Curved Garment Shell Engine (Three.js WebGL).
 * - Sculpted 3D head with high-res delicate painted face texture (female/male) & 3D hair
 * - Anatomically lofted 3D body responsive to Gender, Height, Weight, Shoulder Ratio & Skin Tone
 * - 3D curved contoured garment shells that wrap around the body with real-time studio lighting
 * - Locked strictly to front view ("仅展示正面")
 */

const THREE_CDNS = [
  'https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js',
  'https://unpkg.com/three@0.160.0/build/three.module.js',
];

let threePromise = null;

async function loadThree() {
  if (threePromise) return threePromise;
  threePromise = (async () => {
    let lastErr;
    for (const url of THREE_CDNS) {
      try {
        return await import(url);
      } catch (err) {
        lastErr = err;
      }
    }
    threePromise = null;
    throw lastErr || new Error('3D 引擎加载失败，请检查网络连接');
  })();
  return threePromise;
}

export const SKIN_TONES = [
  { id: 'porcelain', name: '瓷白', fill: '#F7DFCF', shade: '#E4C1AC', lip: '#D88282', blush: 'rgba(235,140,140,0.22)' },
  { id: 'natural', name: '自然', fill: '#EEC5A8', shade: '#D6A17E', lip: '#CE7875', blush: 'rgba(225,128,120,0.22)' },
  { id: 'warm', name: '暖杏', fill: '#E0AB84', shade: '#C48A62', lip: '#BE6B66', blush: 'rgba(210,115,105,0.20)' },
  { id: 'tan', name: '小麦', fill: '#C58A60', shade: '#A76C44', lip: '#A95D58', blush: 'rgba(195,98,90,0.18)' },
  { id: 'deep', name: '焦糖', fill: '#96603F', shade: '#7A4A2E', lip: '#8B4A47', blush: 'rgba(165,80,75,0.15)' },
];

export const DEFAULT_MANNEQUIN_CONFIG = {
  gender: 'female',
  height: 165,
  weight: 52,
  shoulderRatio: 1.0,
  skinTone: 'natural',
};

function getSkin(id) {
  return SKIN_TONES.find((t) => t.id === id) || SKIN_TONES[1];
}

/**
 * Compute proportional 3D metrics (world units: mannequin stands ~1.72 units tall, feet at y = -0.92).
 */
export function compute3DMetrics(raw = {}) {
  const cfg = { ...DEFAULT_MANNEQUIN_CONFIG, ...raw };
  const isMale = cfg.gender === 'male';
  const heightCm = Math.max(150, Math.min(195, Number(cfg.height) || 165));
  const weightKg = Math.max(40, Math.min(100, Number(cfg.weight) || 52));
  const shoulderRatio = Math.max(0.85, Math.min(1.18, Number(cfg.shoulderRatio) || 1.0));

  const hScale = 0.89 + ((heightCm - 150) / 45) * 0.21;
  const bmi = weightKg / Math.pow(heightCm / 100, 2);
  const baseBmi = isMale ? 22.0 : 20.0;
  const vol = Math.max(0.78, Math.min(1.38, 1 + (bmi - baseBmi) * 0.034));

  const feetY = -0.92;
  const totalH = 1.72 * hScale;
  const headR = (isMale ? 0.112 : 0.105) * (0.95 + hScale * 0.05);
  const headY = feetY + totalH - headR;

  const neckTopY = headY - headR * 0.92;
  const shoulderY = neckTopY - totalH * 0.042;
  const chestY = shoulderY - totalH * 0.115;
  const waistY = shoulderY - totalH * (isMale ? 0.24 : 0.225);
  const hipY = shoulderY - totalH * 0.345;
  const crotchY = hipY - totalH * 0.048;
  const kneeY = crotchY - (crotchY - feetY) * 0.49;
  const ankleY = feetY + 0.055;

  const shoulderHalf = (isMale ? 0.235 : 0.192) * shoulderRatio * (0.93 + (vol - 1) * 0.3);
  const chestHalf = (isMale ? 0.195 : 0.168) * (0.94 + (vol - 1) * 0.45) * (0.95 + (shoulderRatio - 1) * 0.3);
  const waistHalf = (isMale ? 0.162 : 0.122) * (0.92 + (vol - 1) * 0.58);
  const hipHalf = (isMale ? 0.175 : 0.186) * (0.92 + (vol - 1) * 0.50);
  const torsoDepth = (isMale ? 0.112 : 0.098) * (0.92 + (vol - 1) * 0.48);

  return {
    cfg,
    isMale,
    hScale,
    vol,
    feetY,
    totalH,
    headR,
    headY,
    neckTopY,
    shoulderY,
    chestY,
    waistY,
    hipY,
    crotchY,
    kneeY,
    ankleY,
    shoulderHalf,
    chestHalf,
    waistHalf,
    hipHalf,
    torsoDepth,
  };
}

/**
 * Paint a refined, high-resolution front face texture (1024x1024) on an offscreen Canvas.
 * Mapped onto the front hemisphere of the sculpted 3D head.
 */
function createFaceTexture(THREE, skin, isMale) {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 1024;
  const ctx = c.getContext('2d');

  // Base skin fill with subtle studio vertical gradient
  const bg = ctx.createLinearGradient(0, 0, 0, 1024);
  bg.addColorStop(0, skin.fill);
  bg.addColorStop(0.65, skin.fill);
  bg.addColorStop(1, skin.shade);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1024, 1024);

  // Front of SphereGeometry (rotated so front faces +Z) sits around u = 0.5 (x = 512), v = 0.5 (y = 512)
  const cx = 512;
  const eyeY = 515;
  const eyeOffset = isMale ? 72 : 68;

  // Soft cheek blush
  for (const side of [-1, 1]) {
    const bx = cx + side * (eyeOffset + 26);
    const by = eyeY + 62;
    const blushGrad = ctx.createRadialGradient(bx, by, 6, bx, by, 64);
    blushGrad.addColorStop(0, skin.blush);
    blushGrad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = blushGrad;
    ctx.beginPath();
    ctx.arc(bx, by, 64, 0, Math.PI * 2);
    ctx.fill();
  }

  // Subtle nose bridge highlight & tip shadow
  const noseGrad = ctx.createLinearGradient(cx, eyeY - 10, cx, eyeY + 95);
  noseGrad.addColorStop(0, 'rgba(255,255,255,0.12)');
  noseGrad.addColorStop(0.7, 'rgba(255,255,255,0.22)');
  noseGrad.addColorStop(1, 'rgba(110,65,45,0.16)');
  ctx.fillStyle = noseGrad;
  ctx.beginPath();
  ctx.ellipse(cx, eyeY + 46, 12, 48, 0, 0, Math.PI * 2);
  ctx.fill();

  // Delicate nostrils / tip shadow
  ctx.fillStyle = 'rgba(110,65,45,0.22)';
  ctx.beginPath();
  ctx.ellipse(cx - 11, eyeY + 92, 6, 3.2, 0.25, 0, Math.PI * 2);
  ctx.ellipse(cx + 11, eyeY + 92, 6, 3.2, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Eyes (delicate fashion-avatar style)
  for (const side of [-1, 1]) {
    const ex = cx + side * eyeOffset;
    const ew = isMale ? 34 : 36;
    const eh = isMale ? 15 : 20;

    // Subtle upper eyelid crease
    ctx.strokeStyle = 'rgba(120,75,55,0.28)';
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(ex - ew * 0.9, eyeY - eh * 0.72);
    ctx.quadraticCurveTo(ex, eyeY - eh * 1.45, ex + ew * 0.9, eyeY - eh * 0.65);
    ctx.stroke();

    // Sclera (almond shape)
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(ex - ew, eyeY + 2);
    ctx.quadraticCurveTo(ex, eyeY - eh * 1.15, ex + ew, eyeY + 1);
    ctx.quadraticCurveTo(ex, eyeY + eh * 0.92, ex - ew, eyeY + 2);
    ctx.closePath();
    ctx.fillStyle = '#FBFAF8';
    ctx.fill();
    ctx.clip();

    // Iris
    const irisR = isMale ? 14.5 : 16.5;
    const irisGrad = ctx.createRadialGradient(ex, eyeY - 2, 2, ex, eyeY, irisR);
    irisGrad.addColorStop(0, '#1B1410');
    irisGrad.addColorStop(0.55, '#3B281E');
    irisGrad.addColorStop(0.88, '#5C3F2F');
    irisGrad.addColorStop(1, '#1E1511');
    ctx.fillStyle = irisGrad;
    ctx.beginPath();
    ctx.arc(ex, eyeY - 1, irisR, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#0D0908';
    ctx.beginPath();
    ctx.arc(ex, eyeY - 1, irisR * 0.46, 0, Math.PI * 2);
    ctx.fill();

    // Studio catchlights
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    ctx.beginPath();
    ctx.arc(ex - 5, eyeY - 6, 4.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.55)';
    ctx.beginPath();
    ctx.arc(ex + 5, eyeY + 4, 2.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Upper lash line
    ctx.strokeStyle = '#1E1715';
    ctx.lineWidth = isMale ? 4.2 : 5.4;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - ew, eyeY + 2);
    ctx.quadraticCurveTo(ex, eyeY - eh * 1.15, ex + ew + side * (isMale ? 2 : 5), eyeY - (isMale ? 0 : 2));
    ctx.stroke();

    // Soft lower lash hint
    ctx.strokeStyle = 'rgba(70,45,35,0.28)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(ex - ew * 0.72, eyeY + eh * 0.45);
    ctx.quadraticCurveTo(ex, eyeY + eh * 0.92, ex + ew * 0.78, eyeY + eh * 0.4);
    ctx.stroke();

    // Eyebrows
    const browY = eyeY - (isMale ? 40 : 44);
    ctx.strokeStyle = '#2B211D';
    ctx.lineWidth = isMale ? 9 : 6.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - side * 40, browY + 4);
    ctx.quadraticCurveTo(ex + side * 8, browY - (isMale ? 7 : 12), ex + side * 44, browY + (isMale ? 2 : 5));
    ctx.stroke();
  }

  // Sculpted Lips
  const lipY = eyeY + 142;
  const lipW = isMale ? 44 : 40;
  // Upper lip
  ctx.fillStyle = skin.lip;
  ctx.beginPath();
  ctx.moveTo(cx - lipW, lipY);
  ctx.quadraticCurveTo(cx - lipW * 0.42, lipY - (isMale ? 11 : 15), cx, lipY - (isMale ? 6 : 8));
  ctx.quadraticCurveTo(cx + lipW * 0.42, lipY - (isMale ? 11 : 15), cx + lipW, lipY);
  ctx.quadraticCurveTo(cx, lipY + 4, cx - lipW, lipY);
  ctx.closePath();
  ctx.fill();

  // Lower lip (fuller, soft gloss)
  const lowerLipGrad = ctx.createLinearGradient(cx, lipY, cx, lipY + 22);
  lowerLipGrad.addColorStop(0, skin.lip);
  lowerLipGrad.addColorStop(1, 'rgba(255,255,255,0.18)');
  ctx.fillStyle = skin.lip;
  ctx.beginPath();
  ctx.moveTo(cx - lipW * 0.92, lipY + 1);
  ctx.quadraticCurveTo(cx, lipY + (isMale ? 20 : 25), cx + lipW * 0.92, lipY + 1);
  ctx.quadraticCurveTo(cx, lipY + 4, cx - lipW * 0.92, lipY + 1);
  ctx.closePath();
  ctx.fill();

  // Lip center line & gentle shine
  ctx.strokeStyle = 'rgba(110,45,45,0.38)';
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(cx - lipW * 0.85, lipY + 1);
  ctx.quadraticCurveTo(cx, lipY + 4, cx + lipW * 0.85, lipY + 1);
  ctx.stroke();

  if (!isMale) {
    ctx.fillStyle = 'rgba(255,255,255,0.32)';
    ctx.beginPath();
    ctx.ellipse(cx, lipY + 10, 14, 4, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Build a smooth lofted elliptical tube along vertical rings:
 * rings = [{ y, rx, rz, zOffset }]
 */
function buildLoftedGeometry(THREE, rings, radialSegs = 36) {
  const positions = [];
  const uvs = [];
  const indices = [];

  for (let i = 0; i < rings.length; i++) {
    const r = rings[i];
    const v = i / (rings.length - 1);
    const zOff = r.zOffset || 0;
    const xOff = r.xOffset || 0;

    for (let j = 0; j <= radialSegs; j++) {
      const u = j / radialSegs;
      const theta = u * Math.PI * 2;
      const x = xOff + Math.cos(theta) * r.rx;
      const z = zOff + Math.sin(theta) * r.rz;
      positions.push(x, r.y, z);
      uvs.push(u, v);
    }
  }

  const rowStride = radialSegs + 1;
  for (let i = 0; i < rings.length - 1; i++) {
    for (let j = 0; j < radialSegs; j++) {
      const a = i * rowStride + j;
      const b = a + 1;
      const c = (i + 1) * rowStride + j;
      const d = c + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

/**
 * Build a 3D curved contoured garment shell that wraps around the front of the 3D body.
 */
function buildCurvedGarmentGeometry(THREE, width, height, curveDepth = 0.085, bustBoost = 0) {
  const segX = 28;
  const segY = 28;
  const geo = new THREE.PlaneGeometry(width, height, segX, segY);
  const pos = geo.attributes.position;

  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    const nx = x / (width * 0.5); // -1 .. 1
    const ny = y / (height * 0.5); // -1 .. 1

    // Smooth cylindrical wrap curving backward at left & right edges
    let z = Math.cos(nx * Math.PI * 0.48) * curveDepth - curveDepth * 0.25;

    // Gentle anatomical chest/drape contour
    if (bustBoost > 0) {
      const chestBell = Math.exp(-Math.pow((ny - 0.25) / 0.42, 2)) * Math.cos(nx * Math.PI * 0.5);
      z += chestBell * bustBoost;
    }

    // Subtle vertical natural fabric wave
    z += Math.sin(nx * Math.PI * 2.2) * 0.005 * (1 - Math.abs(nx));

    pos.setZ(i, z);
  }

  geo.computeVertexNormals();
  return geo;
}

/**
 * Compute 3D world anchor for each garment slot based on live mannequin metrics.
 */
export function get3DLayerAnchor(slot, m, itemCategory = '') {
  const torsoH = m.shoulderY - m.hipY;
  const legH = m.waistY - m.feetY;

  switch (slot) {
    case 'top':
      return {
        x: 0,
        y: (m.shoulderY + m.hipY) * 0.5 + 0.015,
        z: m.torsoDepth * 0.92 + 0.03,
        w: m.shoulderHalf * 2.55,
        h: torsoH * 1.18,
        curveDepth: m.torsoDepth * 0.85,
        bustBoost: m.isMale ? 0.015 : 0.032,
      };
    case 'outerwear':
      return {
        x: 0,
        y: m.shoulderY - torsoH * 0.58,
        z: m.torsoDepth * 0.92 + 0.065,
        w: m.shoulderHalf * 2.95,
        h: torsoH * 1.48,
        curveDepth: m.torsoDepth * 0.95,
        bustBoost: m.isMale ? 0.018 : 0.036,
      };
    case 'bottom': {
      const isSkirt = itemCategory === '半身裙';
      const h = isSkirt ? legH * 0.55 : legH * 0.96;
      return {
        x: 0,
        y: m.waistY - h * 0.47,
        z: m.torsoDepth * 0.86 + 0.015,
        w: m.hipHalf * (isSkirt ? 2.55 : 2.38),
        h,
        curveDepth: m.torsoDepth * 0.78,
        bustBoost: 0,
      };
    }
    case 'shoes':
      return {
        x: 0,
        y: m.feetY + 0.085 * m.hScale,
        z: 0.085,
        w: m.hipHalf * 2.15,
        h: 0.17 * m.hScale,
        curveDepth: 0.035,
        bustBoost: 0,
      };
    case 'accessory':
    default:
      return {
        x: m.hipHalf * 1.28,
        y: m.hipY - 0.02,
        z: m.torsoDepth + 0.095,
        w: m.shoulderHalf * 1.45,
        h: 0.25 * m.hScale,
        curveDepth: 0.03,
        bustBoost: 0,
      };
  }
}

export class Mannequin3DStage {
  constructor(containerEl) {
    this.containerEl = containerEl;
    this.THREE = null;
    this.scene = null;
    this.camera = null;
    this.renderer = null;

    this.avatarGroup = null;
    this.garmentGroup = null;
    this.garmentMeshes = new Map(); // slot -> { mesh, borderMesh }
    this.textureCache = new Map(); // itemId -> { texture, aspect }

    this.config = { ...DEFAULT_MANNEQUIN_CONFIG };
    this.metrics = compute3DMetrics(this.config);
    this.selectedSlot = null;

    this.animFrameId = null;
    this.clockStart = performance.now();
    this.disposed = false;
  }

  async init() {
    const THREE = await loadThree();
    this.THREE = THREE;

    this.scene = new THREE.Scene();

    const width = Math.max(240, this.containerEl.clientWidth);
    const height = Math.max(260, this.containerEl.clientHeight);

    // Front-facing portrait camera (strictly front view)
    this.camera = new THREE.PerspectiveCamera(32, width / height, 0.1, 20);
    this.camera.position.set(0, 0.02, 3.65);
    this.camera.lookAt(0, -0.02, 0);

    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true, // Needed for OOTD snapshot export
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2.5));
    this.renderer.setSize(width, height);
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.08;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;

    this.containerEl.innerHTML = '';
    this.renderer.domElement.className = 'three-canvas';
    this.containerEl.appendChild(this.renderer.domElement);

    // Fashion Studio 3-Point Lighting
    const hemi = new THREE.HemisphereLight(0xfffaf5, 0xd9d4cc, 0.95);
    this.scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xfff6ee, 1.25);
    keyLight.position.set(1.6, 2.6, 3.2);
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xeef4ff, 0.65);
    fillLight.position.set(-2.2, 1.2, 2.4);
    this.scene.add(fillLight);

    const rimLight = new THREE.DirectionalLight(0xffe6cc, 0.55);
    rimLight.position.set(0, 2.2, -2.5);
    this.scene.add(rimLight);

    // Subtle studio floor shadow disc
    const shadowGeo = new THREE.CircleGeometry(0.46, 36);
    const shadowCanvas = document.createElement('canvas');
    shadowCanvas.width = 128;
    shadowCanvas.height = 128;
    const sctx = shadowCanvas.getContext('2d');
    const sg = sctx.createRadialGradient(64, 64, 6, 64, 64, 64);
    sg.addColorStop(0, 'rgba(28,28,30,0.24)');
    sg.addColorStop(1, 'rgba(28,28,30,0)');
    sctx.fillStyle = sg;
    sctx.fillRect(0, 0, 128, 128);
    const shadowTex = new THREE.CanvasTexture(shadowCanvas);
    const shadowMat = new THREE.MeshBasicMaterial({ map: shadowTex, transparent: true, depthWrite: false });
    const shadowDisc = new THREE.Mesh(shadowGeo, shadowMat);
    shadowDisc.rotation.x = -Math.PI / 2;
    shadowDisc.position.y = -0.93;
    this.scene.add(shadowDisc);

    this.avatarGroup = new THREE.Group();
    this.garmentGroup = new THREE.Group();
    this.scene.add(this.avatarGroup);
    this.scene.add(this.garmentGroup);

    this.rebuildAvatar(this.config);

    // Responsive resize observer
    this.resizeObserver = new ResizeObserver(() => this.handleResize());
    this.resizeObserver.observe(this.containerEl);

    this.startLoop();
  }

  handleResize() {
    if (!this.renderer || !this.camera || !this.containerEl) return;
    const w = this.containerEl.clientWidth;
    const h = this.containerEl.clientHeight;
    if (w < 10 || h < 10) return;
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  startLoop() {
    const tick = () => {
      if (this.disposed) return;
      this.animFrameId = requestAnimationFrame(tick);

      // Gentle front-facing studio breathing idle (never turns sideways!)
      const t = (performance.now() - this.clockStart) * 0.001;
      if (this.avatarGroup) {
        this.avatarGroup.position.y = Math.sin(t * 1.4) * 0.004;
      }
      if (this.garmentGroup) {
        this.garmentGroup.position.y = Math.sin(t * 1.4) * 0.004;
      }

      this.renderer.render(this.scene, this.camera);
    };
    tick();
  }

  clearGroup(group) {
    while (group.children.length > 0) {
      const child = group.children[0];
      group.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  /**
   * Rebuild the entire sculpted 3D avatar whenever Gender / Height / Weight / Shoulder / SkinTone changes.
   */
  rebuildAvatar(config) {
    if (!this.THREE || !this.avatarGroup) return;
    const THREE = this.THREE;
    this.config = { ...DEFAULT_MANNEQUIN_CONFIG, ...config };
    const m = compute3DMetrics(this.config);
    this.metrics = m;
    const skin = getSkin(this.config.skinTone);

    this.clearGroup(this.avatarGroup);

    const skinMat = new THREE.MeshStandardMaterial({
      color: new THREE.Color(skin.fill),
      roughness: 0.58,
      metalness: 0.02,
    });

    const basewearMat = new THREE.MeshStandardMaterial({
      color: m.isMale ? 0x2c2c2e : 0xf4f1ec,
      roughness: 0.72,
      metalness: 0.02,
    });

    const hairMat = new THREE.MeshStandardMaterial({
      color: 0x231b18,
      roughness: 0.42,
      metalness: 0.08,
    });

    // 1. Sculpted 3D Head with delicate front-painted face texture
    const headGeo = new THREE.SphereGeometry(m.headR, 48, 36);
    const hPos = headGeo.attributes.position;
    for (let i = 0; i < hPos.count; i++) {
      let x = hPos.getX(i);
      let y = hPos.getY(i);
      let z = hPos.getZ(i);
      // Elongate vertically into refined oval face
      y *= 1.15;
      // Taper lower jawline & chin gracefully
      if (y < 0) {
        const chinT = Math.min(1, -y / (m.headR * 1.15));
        x *= 1 - chinT * (m.isMale ? 0.16 : 0.26);
        z *= 1 - chinT * 0.14;
      }
      // Slight front face sculpting
      if (z > 0) {
        z *= 1.04;
      }
      hPos.setXYZ(i, x, y, z);
    }
    headGeo.computeVertexNormals();

    const faceTex = createFaceTexture(THREE, skin, m.isMale);
    const headMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      roughness: 0.54,
      metalness: 0.01,
    });
    const headMesh = new THREE.Mesh(headGeo, headMat);
    headMesh.position.set(0, m.headY, 0.01);
    // Rotate so texture u=0.5 faces directly +Z (front)
    headMesh.rotation.y = -Math.PI / 2;
    this.avatarGroup.add(headMesh);

    // Subtle 3D sculpted nose bridge & ears
    const noseGeo = new THREE.ConeGeometry(m.headR * 0.12, m.headR * 0.28, 16);
    const noseMesh = new THREE.Mesh(noseGeo, skinMat);
    noseMesh.position.set(0, m.headY - m.headR * 0.06, m.headR * 1.01);
    noseMesh.rotation.x = Math.PI * 0.42;
    this.avatarGroup.add(noseMesh);

    for (const side of [-1, 1]) {
      const earGeo = new THREE.SphereGeometry(m.headR * 0.18, 16, 12);
      earGeo.scale(0.45, 1.15, 0.7);
      const ear = new THREE.Mesh(earGeo, skinMat);
      ear.position.set(side * m.headR * 0.96, m.headY - m.headR * 0.05, 0.0);
      this.avatarGroup.add(ear);
    }

    // 2. Sculpted 3D Hair
    const hairCrownGeo = new THREE.SphereGeometry(m.headR * 1.06, 36, 28, 0, Math.PI * 2, 0, Math.PI * 0.62);
    hairCrownGeo.scale(1.03, 1.16, 1.08);
    const hairCrown = new THREE.Mesh(hairCrownGeo, hairMat);
    hairCrown.position.set(0, m.headY + m.headR * 0.06, -0.012);
    hairCrown.rotation.x = -0.18;
    this.avatarGroup.add(hairCrown);

    if (!m.isMale) {
      // Female soft side-swept hair locks framing face & shoulders
      for (const side of [-1, 1]) {
        const lockGeo = new THREE.CapsuleGeometry(m.headR * 0.28, m.headR * 1.85, 12, 16);
        lockGeo.scale(0.72, 1, 0.85);
        const lock = new THREE.Mesh(lockGeo, hairMat);
        lock.position.set(side * m.headR * 0.94, m.headY - m.headR * 0.75, -0.025);
        lock.rotation.z = side * 0.09;
        this.avatarGroup.add(lock);
      }
      // Back hair curtain
      const backHairGeo = new THREE.CylinderGeometry(m.headR * 1.02, m.headR * 1.18, m.headR * 2.3, 24, 1, false, Math.PI * 0.15, Math.PI * 0.7);
      const backHair = new THREE.Mesh(backHairGeo, hairMat);
      backHair.position.set(0, m.headY - m.headR * 0.78, -0.025);
      backHair.rotation.y = Math.PI;
      this.avatarGroup.add(backHair);
    } else {
      // Male textured top volume
      const topVolGeo = new THREE.SphereGeometry(m.headR * 0.82, 24, 16);
      topVolGeo.scale(1.12, 0.56, 1.05);
      const topVol = new THREE.Mesh(topVolGeo, hairMat);
      topVol.position.set(0, m.headY + m.headR * 0.86, 0.02);
      this.avatarGroup.add(topVol);
    }

    // 3. Continuous Anatomically Lofted 3D Neck + Torso + Pelvis
    const neckR = (m.isMale ? 0.056 : 0.044) * (0.92 + (m.vol - 1) * 0.3);
    const torsoRings = [
      { y: m.headY - m.headR * 0.78, rx: neckR, rz: neckR * 0.95 },
      { y: m.neckTopY - 0.015, rx: neckR * 1.04, rz: neckR * 0.98 },
      { y: m.shoulderY + 0.01, rx: m.shoulderHalf * 0.84, rz: m.torsoDepth * 0.72 },
      { y: m.shoulderY - 0.03, rx: m.shoulderHalf * 0.95, rz: m.torsoDepth * 0.86 },
      { y: m.chestY, rx: m.chestHalf, rz: m.torsoDepth * (m.isMale ? 1.02 : 1.12), zOffset: m.isMale ? 0.006 : 0.018 },
      { y: (m.chestY + m.waistY) * 0.5, rx: (m.chestHalf + m.waistHalf) * 0.49, rz: m.torsoDepth * 0.92 },
      { y: m.waistY, rx: m.waistHalf, rz: m.torsoDepth * 0.86 },
      { y: (m.waistY + m.hipY) * 0.5, rx: (m.waistHalf + m.hipHalf) * 0.52, rz: m.torsoDepth * 0.96 },
      { y: m.hipY, rx: m.hipHalf, rz: m.torsoDepth * 1.04, zOffset: -0.008 },
      { y: m.crotchY, rx: m.hipHalf * 0.88, rz: m.torsoDepth * 0.90, zOffset: -0.006 },
    ];
    const torsoMesh = new THREE.Mesh(buildLoftedGeometry(THREE, torsoRings, 40), skinMat);
    this.avatarGroup.add(torsoMesh);

    // Tasteful fitted base bodysuit on torso (slightly proud of skin)
    const suitRings = torsoRings.slice(3).map((r) => ({
      ...r,
      rx: r.rx + 0.004,
      rz: r.rz + 0.004,
    }));
    const suitMesh = new THREE.Mesh(buildLoftedGeometry(THREE, suitRings, 40), basewearMat);
    this.avatarGroup.add(suitMesh);

    // 4. Sculpted 3D Arms & Hands
    const armR = (m.isMale ? 0.044 : 0.035) * (0.92 + (m.vol - 1) * 0.4);
    const handY = m.hipY - m.totalH * 0.095;
    const elbowY = (m.shoulderY + handY) * 0.5;
    for (const side of [-1, 1]) {
      const shX = side * (m.shoulderHalf * 0.92);
      const elX = side * (m.shoulderHalf * 1.05);
      const wrX = side * (m.hipHalf + armR * 1.45);
      const armRings = [
        { y: m.shoulderY - 0.01, rx: armR * 1.15, rz: armR * 1.1, xOffset: shX },
        { y: m.chestY - 0.02, rx: armR * 0.98, rz: armR * 0.95, xOffset: (shX + elX) * 0.5 },
        { y: elbowY, rx: armR * 0.84, rz: armR * 0.84, xOffset: elX },
        { y: handY + 0.06, rx: armR * 0.64, rz: armR * 0.62, xOffset: wrX },
        { y: handY, rx: armR * 0.68, rz: armR * 0.42, xOffset: wrX * 0.98 },
      ];
      this.avatarGroup.add(new THREE.Mesh(buildLoftedGeometry(THREE, armRings, 20), skinMat));
    }

    // 5. Sculpted 3D Legs & Feet
    const thighR = m.hipHalf * 0.49;
    const calfR = thighR * 0.64;
    const ankleR = calfR * 0.54;
    for (const side of [-1, 1]) {
      const hipX = side * (m.hipHalf * 0.48);
      const kneeX = side * (m.hipHalf * 0.43);
      const ankleX = side * (m.hipHalf * 0.39);
      const legRings = [
        { y: m.hipY - 0.02, rx: thighR, rz: thighR * 0.96, xOffset: hipX },
        { y: m.crotchY - 0.04, rx: thighR * 0.92, rz: thighR * 0.90, xOffset: hipX * 0.97 },
        { y: (m.crotchY + m.kneeY) * 0.5, rx: thighR * 0.78, rz: thighR * 0.78, xOffset: (hipX + kneeX) * 0.5 },
        { y: m.kneeY, rx: calfR * 0.92, rz: calfR * 0.90, xOffset: kneeX },
        { y: (m.kneeY + m.ankleY) * 0.58, rx: calfR, rz: calfR * 0.96, xOffset: (kneeX + ankleX) * 0.5, zOffset: -0.008 },
        { y: m.ankleY, rx: ankleR, rz: ankleR * 0.95, xOffset: ankleX },
        { y: m.feetY + 0.01, rx: ankleR * 1.15, rz: ankleR * 1.45, xOffset: ankleX, zOffset: 0.025 },
      ];
      this.avatarGroup.add(new THREE.Mesh(buildLoftedGeometry(THREE, legRings, 24), skinMat));
    }
  }

  /**
   * Load (or return cached) Three.js texture from a garment image Blob.
   */
  async loadGarmentTexture(item) {
    if (this.textureCache.has(item.id)) {
      return this.textureCache.get(item.id);
    }
    const url = URL.createObjectURL(item.imageBlob);
    try {
      const img = await new Promise((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = reject;
        el.src = url;
      });
      const tex = new this.THREE.Texture(img);
      tex.colorSpace = this.THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const entry = {
        texture: tex,
        aspect: img.naturalWidth / Math.max(1, img.naturalHeight),
      };
      this.textureCache.set(item.id, entry);
      return entry;
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  /**
   * Sync all active 3D curved garment shells onto the 3D mannequin.
   */
  async syncGarments(activeLayers, itemsById, selectedSlot = null) {
    if (!this.THREE || !this.garmentGroup) return;
    const THREE = this.THREE;
    this.selectedSlot = selectedSlot;

    this.clearGroup(this.garmentGroup);
    this.garmentMeshes.clear();

    const slotOrder = ['shoes', 'bottom', 'top', 'outerwear', 'accessory'];
    for (const slot of slotOrder) {
      const layer = activeLayers[slot];
      if (!layer || !layer.itemId) continue;
      const item = itemsById.get(layer.itemId);
      if (!item || !item.imageBlob) continue;

      const texEntry = await this.loadGarmentTexture(item);
      const anchor = get3DLayerAnchor(slot, this.metrics, item.category);
      const userScale = layer.scale || 1;

      let drawW = anchor.w * userScale;
      let drawH = drawW / texEntry.aspect;
      if (drawH > anchor.h * userScale * 1.25) {
        drawH = anchor.h * userScale * 1.25;
        drawW = drawH * texEntry.aspect;
      }

      const geo = buildCurvedGarmentGeometry(
        THREE,
        drawW,
        drawH,
        anchor.curveDepth,
        anchor.bustBoost
      );
      const mat = new THREE.MeshStandardMaterial({
        map: texEntry.texture,
        transparent: true,
        alphaTest: 0.06,
        roughness: 0.78,
        metalness: 0.03,
        side: THREE.DoubleSide,
      });

      const mesh = new THREE.Mesh(geo, mat);
      mesh.position.set(
        anchor.x + (layer.offsetX || 0) * 0.0055,
        anchor.y - (layer.offsetY || 0) * 0.0055,
        anchor.z
      );
      mesh.userData = { slot, itemId: item.id };
      this.garmentGroup.add(mesh);

      // Subtle selection frame when selected
      if (selectedSlot === slot) {
        const edges = new THREE.EdgesGeometry(new THREE.PlaneGeometry(drawW * 1.03, drawH * 1.03));
        const lineMat = new THREE.LineBasicMaterial({ color: 0x1c1c1e, transparent: true, opacity: 0.45 });
        const frame = new THREE.LineSegments(edges, lineMat);
        frame.position.copy(mesh.position);
        frame.position.z += anchor.curveDepth * 0.8 + 0.01;
        this.garmentGroup.add(frame);
      }

      this.garmentMeshes.set(slot, mesh);
    }
  }

  /**
   * Raycast a screen pointer/touch coordinate to find which 3D garment shell was tapped.
   */
  pickGarmentAtClientPoint(clientX, clientY) {
    if (!this.THREE || !this.renderer || !this.camera) return null;
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndcX = ((clientX - rect.left) / rect.width) * 2 - 1;
    const ndcY = -((clientY - rect.top) / rect.height) * 2 + 1;

    const raycaster = new this.THREE.Raycaster();
    raycaster.setFromCamera({ x: ndcX, y: ndcY }, this.camera);
    const meshes = Array.from(this.garmentMeshes.values());
    const hits = raycaster.intersectObjects(meshes, false);
    if (hits.length > 0) {
      return hits[0].object.userData.slot || null;
    }
    return null;
  }

  /**
   * Export a crisp studio OOTD snapshot Blob directly from the 3D WebGL canvas.
   */
  async captureSnapshotBlob() {
    if (!this.renderer) throw new Error('3D 画布未初始化');
    // Render one clean frame with selection highlight temporarily hidden
    const prevSelected = this.selectedSlot;
    this.renderer.render(this.scene, this.camera);

    const src = this.renderer.domElement;
    const out = document.createElement('canvas');
    out.width = src.width;
    out.height = src.height;
    const ctx = out.getContext('2d');
    const grad = ctx.createLinearGradient(0, 0, 0, out.height);
    grad.addColorStop(0, '#F7F5F2');
    grad.addColorStop(1, '#E8E4DE');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(src, 0, 0);

    this.selectedSlot = prevSelected;
    return new Promise((resolve, reject) => {
      out.toBlob(
        (blob) => (blob ? resolve(blob) : reject(new Error('导出 3D 穿搭图失败'))),
        'image/png',
        0.92
      );
    });
  }
}
