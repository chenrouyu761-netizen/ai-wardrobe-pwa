/**
 * js/mannequin.js
 * Parametric adaptive human mannequin renderer (SVG) + anchor calculator
 * + high-DPI offscreen Canvas OOTD snapshot compositor.
 */

export const STAGE_W = 280;
export const STAGE_H = 500;

export const SKIN_TONES = [
  { id: 'porcelain', name: '瓷白', fill: '#F8E3D4', shade: '#E6C6B1', stroke: '#D3AE96' },
  { id: 'natural', name: '自然', fill: '#EFC9AE', shade: '#DCA988', stroke: '#C6906F' },
  { id: 'warm', name: '暖杏', fill: '#E2B08A', shade: '#C99068', stroke: '#B07750' },
  { id: 'tan', name: '小麦', fill: '#C88D63', shade: '#AC7047', stroke: '#925B36' },
  { id: 'deep', name: '焦糖', fill: '#9A6342', shade: '#7E4D30', stroke: '#663B22' },
];

export const DEFAULT_MANNEQUIN_CONFIG = {
  gender: 'female', // 'female' | 'male'
  height: 165, // 150 - 195 cm
  weight: 52, // 40 - 100 kg
  shoulderRatio: 1.0, // 0.85 - 1.18
  skinTone: 'natural',
};

export function getSkinPalette(id) {
  return SKIN_TONES.find((t) => t.id === id) || SKIN_TONES[1];
}

/**
 * Compute proportional body geometry in the 280x500 stage coordinate space.
 */
export function computeBodyMetrics(rawConfig = {}) {
  const cfg = { ...DEFAULT_MANNEQUIN_CONFIG, ...rawConfig };
  const isMale = cfg.gender === 'male';

  const heightCm = Math.max(150, Math.min(195, Number(cfg.height) || 165));
  const weightKg = Math.max(40, Math.min(100, Number(cfg.weight) || 52));
  const shoulderRatio = Math.max(0.85, Math.min(1.18, Number(cfg.shoulderRatio) || 1.0));

  // Height normalization: 150cm -> 0.88, 172cm -> 1.0, 195cm -> 1.10
  const hScale = 0.88 + ((heightCm - 150) / 45) * 0.22;

  // BMI-based volume factor: baseline BMI 20.5 (female) / 22.0 (male)
  const hMeters = heightCm / 100;
  const bmi = weightKg / (hMeters * hMeters);
  const baseBmi = isMale ? 22.0 : 20.2;
  const volFactor = Math.max(0.76, Math.min(1.42, 1 + (bmi - baseBmi) * 0.036));

  const cx = STAGE_W / 2;
  const feetY = 472;
  const totalHeight = Math.min(448, 392 * hScale);
  const headTopY = feetY - totalHeight;

  const headRy = (isMale ? 21.5 : 20) * (0.94 + hScale * 0.06);
  const headRx = headRy * (isMale ? 0.78 : 0.75) * (0.94 + (volFactor - 1) * 0.25);
  const headCy = headTopY + headRy;

  const neckTopY = headCy + headRy * 0.85;
  const neckW = (isMale ? 15.5 : 12.2) * (0.9 + (volFactor - 1) * 0.35);
  const shoulderY = neckTopY + totalHeight * 0.048;

  const baseShoulderHalf = isMale ? 46 : 38;
  const shoulderHalf = baseShoulderHalf * shoulderRatio * (0.92 + (volFactor - 1) * 0.32);

  const chestY = shoulderY + totalHeight * 0.11;
  const chestHalf = (isMale ? 41 : 34.5) * (0.95 + (volFactor - 1) * 0.45) * (0.95 + (shoulderRatio - 1) * 0.35);

  const waistY = shoulderY + totalHeight * (isMale ? 0.24 : 0.225);
  const waistHalf = (isMale ? 34.5 : 25.5) * (0.92 + (volFactor - 1) * 0.62);

  const hipY = shoulderY + totalHeight * (isMale ? 0.345 : 0.34);
  const hipHalf = (isMale ? 37 : 38.5) * (0.92 + (volFactor - 1) * 0.52);

  const crotchY = hipY + totalHeight * 0.045;
  const kneeY = crotchY + (feetY - crotchY) * 0.49;
  const ankleY = feetY - 14;

  const armThickness = (isMale ? 10.5 : 8.5) * (0.9 + (volFactor - 1) * 0.45);
  const thighHalf = (hipHalf * 0.47) * (0.94 + (volFactor - 1) * 0.2);
  const calfHalf = thighHalf * 0.66;
  const ankleHalf = calfHalf * 0.56;

  return {
    cfg,
    isMale,
    cx,
    feetY,
    headTopY,
    totalHeight,
    headRx,
    headRy,
    headCy,
    neckTopY,
    neckW,
    shoulderY,
    shoulderHalf,
    chestY,
    chestHalf,
    waistY,
    waistHalf,
    hipY,
    hipHalf,
    crotchY,
    kneeY,
    ankleY,
    armThickness,
    thighHalf,
    calfHalf,
    ankleHalf,
    volFactor,
    hScale,
    bmi: Number(bmi.toFixed(1)),
  };
}

/**
 * Generate a clean, fashion-studio parametric SVG mannequin string.
 */
export function renderMannequinSVG(config) {
  const m = computeBodyMetrics(config);
  const skin = getSkinPalette(m.cfg.skinTone);
  const { cx } = m;

  // Torso + pelvis path
  const neckL = cx - m.neckW;
  const neckR = cx + m.neckW;
  const shL = cx - m.shoulderHalf;
  const shR = cx + m.shoulderHalf;
  const chL = cx - m.chestHalf;
  const chR = cx + m.chestHalf;
  const waL = cx - m.waistHalf;
  const waR = cx + m.waistHalf;
  const hiL = cx - m.hipHalf;
  const hiR = cx + m.hipHalf;

  // Arms
  const armDropY = m.hipY + m.totalHeight * 0.075;
  const elbowY = (m.shoulderY + armDropY) * 0.5;
  const armOutOffset = m.shoulderHalf + m.armThickness * 1.15;
  const handOutOffset = m.hipHalf + m.armThickness * 1.35;

  const leftArmPath = `
    M ${shL + 4} ${m.shoulderY + 3}
    Q ${cx - armOutOffset - 4} ${m.shoulderY + 12}, ${cx - armOutOffset} ${elbowY}
    Q ${cx - handOutOffset - 3} ${armDropY - 18}, ${cx - handOutOffset} ${armDropY}
    C ${cx - handOutOffset - 2} ${armDropY + 14}, ${cx - handOutOffset + m.armThickness * 1.15} ${armDropY + 14}, ${cx - handOutOffset + m.armThickness * 1.25} ${armDropY - 2}
    Q ${cx - armOutOffset + m.armThickness * 1.45} ${elbowY}, ${chL + 2} ${m.chestY + 8}
    Z
  `;

  const rightArmPath = `
    M ${shR - 4} ${m.shoulderY + 3}
    Q ${cx + armOutOffset + 4} ${m.shoulderY + 12}, ${cx + armOutOffset} ${elbowY}
    Q ${cx + handOutOffset + 3} ${armDropY - 18}, ${cx + handOutOffset} ${armDropY}
    C ${cx + handOutOffset + 2} ${armDropY + 14}, ${cx + handOutOffset - m.armThickness * 1.15} ${armDropY + 14}, ${cx + handOutOffset - m.armThickness * 1.25} ${armDropY - 2}
    Q ${cx + armOutOffset - m.armThickness * 1.45} ${elbowY}, ${chR - 2} ${m.chestY + 8}
    Z
  `;

  // Legs
  const legGap = m.isMale ? 5 : 3.5;
  const leftHipOuter = hiL;
  const rightHipOuter = hiR;
  const leftKneeCenter = cx - m.hipHalf * 0.46;
  const rightKneeCenter = cx + m.hipHalf * 0.46;
  const leftAnkleCenter = cx - m.hipHalf * 0.42;
  const rightAnkleCenter = cx + m.hipHalf * 0.42;

  const torsoAndLegsPath = `
    M ${neckL} ${m.neckTopY}
    L ${neckL - 2} ${m.shoulderY - 6}
    Q ${shL + 8} ${m.shoulderY - 4}, ${shL} ${m.shoulderY + 6}
    Q ${chL - 2} ${m.chestY}, ${waL} ${m.waistY}
    Q ${hiL - 3} ${m.hipY - 8}, ${leftHipOuter} ${m.hipY + 8}
    Q ${leftKneeCenter - m.thighHalf * 0.95} ${(m.hipY + m.kneeY) * 0.52}, ${leftKneeCenter - m.calfHalf * 0.95} ${m.kneeY}
    Q ${leftAnkleCenter - m.calfHalf * 0.9} ${(m.kneeY + m.ankleY) * 0.48}, ${leftAnkleCenter - m.ankleHalf} ${m.ankleY}
    L ${leftAnkleCenter - m.ankleHalf * 1.45} ${m.feetY - 2}
    Q ${leftAnkleCenter} ${m.feetY + 5}, ${leftAnkleCenter + m.ankleHalf * 1.2} ${m.feetY - 2}
    L ${leftAnkleCenter + m.ankleHalf} ${m.ankleY}
    Q ${leftKneeCenter + m.calfHalf * 0.85} ${(m.kneeY + m.ankleY) * 0.48}, ${leftKneeCenter + m.calfHalf * 0.8} ${m.kneeY}
    Q ${cx - legGap - 4} ${(m.crotchY + m.kneeY) * 0.45}, ${cx - legGap * 0.5} ${m.crotchY}
    Q ${cx} ${m.crotchY + 4}, ${cx + legGap * 0.5} ${m.crotchY}
    Q ${cx + legGap + 4} ${(m.crotchY + m.kneeY) * 0.45}, ${rightKneeCenter - m.calfHalf * 0.8} ${m.kneeY}
    Q ${rightKneeCenter - m.calfHalf * 0.85} ${(m.kneeY + m.ankleY) * 0.48}, ${rightAnkleCenter - m.ankleHalf} ${m.ankleY}
    L ${rightAnkleCenter - m.ankleHalf * 1.2} ${m.feetY - 2}
    Q ${rightAnkleCenter} ${m.feetY + 5}, ${rightAnkleCenter + m.ankleHalf * 1.45} ${m.feetY - 2}
    L ${rightAnkleCenter + m.ankleHalf} ${m.ankleY}
    Q ${rightAnkleCenter + m.calfHalf * 0.9} ${(m.kneeY + m.ankleY) * 0.48}, ${rightKneeCenter + m.calfHalf * 0.95} ${m.kneeY}
    Q ${rightKneeCenter + m.thighHalf * 0.95} ${(m.hipY + m.kneeY) * 0.52}, ${rightHipOuter} ${m.hipY + 8}
    Q ${hiR + 3} ${m.hipY - 8}, ${waR} ${m.waistY}
    Q ${chR + 2} ${m.chestY}, ${shR} ${m.shoulderY + 6}
    Q ${shR - 8} ${m.shoulderY - 4}, ${neckR + 2} ${m.shoulderY - 6}
    L ${neckR} ${m.neckTopY}
    Z
  `;

  // Subtle fashion-figure guide lines (collarbone, waist accent)
  const collarY = m.shoulderY + 9;
  const collarSpan = m.shoulderHalf * 0.52;

  return `
    <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${STAGE_W} ${STAGE_H}" class="mannequin-svg" aria-label="参数化人体模特">
      <defs>
        <linearGradient id="skinGrad" x1="15%" y1="0%" x2="85%" y2="100%">
          <stop offset="0%" stop-color="${skin.fill}"/>
          <stop offset="100%" stop-color="${skin.shade}"/>
        </linearGradient>
        <radialGradient id="floorShadow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="rgba(28,28,30,0.20)"/>
          <stop offset="100%" stop-color="rgba(28,28,30,0)"/>
        </radialGradient>
      </defs>

      <!-- Floor shadow -->
      <ellipse cx="${cx}" cy="${m.feetY + 4}" rx="${Math.max(46, m.hipHalf * 1.35)}" ry="9" fill="url(#floorShadow)"/>

      <!-- Arms -->
      <path d="${leftArmPath}" fill="url(#skinGrad)" stroke="${skin.stroke}" stroke-width="1.2" stroke-linejoin="round"/>
      <path d="${rightArmPath}" fill="url(#skinGrad)" stroke="${skin.stroke}" stroke-width="1.2" stroke-linejoin="round"/>

      <!-- Main Body -->
      <path d="${torsoAndLegsPath}" fill="url(#skinGrad)" stroke="${skin.stroke}" stroke-width="1.35" stroke-linejoin="round"/>

      <!-- Minimalist Head & Hair Silhouette -->
      <ellipse cx="${cx}" cy="${m.headCy}" rx="${m.headRx}" ry="${m.headRy}" fill="url(#skinGrad)" stroke="${skin.stroke}" stroke-width="1.3"/>
      ${
        m.isMale
          ? `<path d="M ${cx - m.headRx * 0.96} ${m.headCy - m.headRy * 0.12}
                     C ${cx - m.headRx * 1.02} ${m.headCy - m.headRy * 1.15}, ${cx + m.headRx * 1.02} ${m.headCy - m.headRy * 1.15}, ${cx + m.headRx * 0.96} ${m.headCy - m.headRy * 0.12}
                     Q ${cx} ${m.headCy - m.headRy * 0.55}, ${cx - m.headRx * 0.96} ${m.headCy - m.headRy * 0.12} Z"
                   fill="#2C2C2E" opacity="0.88"/>`
          : `<path d="M ${cx - m.headRx * 1.05} ${m.headCy + m.headRy * 0.25}
                     C ${cx - m.headRx * 1.15} ${m.headCy - m.headRy * 1.18}, ${cx + m.headRx * 1.15} ${m.headCy - m.headRy * 1.18}, ${cx + m.headRx * 1.05} ${m.headCy + m.headRy * 0.25}
                     Q ${cx + m.headRx * 0.85} ${m.headCy - m.headRy * 0.55}, ${cx} ${m.headCy - m.headRy * 0.52}
                     Q ${cx - m.headRx * 0.85} ${m.headCy - m.headRy * 0.55}, ${cx - m.headRx * 1.05} ${m.headCy + m.headRy * 0.25} Z"
                   fill="#2C2C2E" opacity="0.86"/>`
      }

      <!-- Subtle collarbone & waist guides -->
      <path d="M ${cx - collarSpan} ${collarY} Q ${cx} ${collarY + 5}, ${cx + collarSpan} ${collarY}"
            fill="none" stroke="${skin.stroke}" stroke-width="1" opacity="0.55" stroke-linecap="round"/>
      <line x1="${waL + 8}" y1="${m.waistY}" x2="${waR - 8}" y2="${m.waistY}"
            stroke="${skin.stroke}" stroke-width="0.9" stroke-dasharray="3 3" opacity="0.45"/>

      <!-- Minimalist base underwear so mannequin looks tasteful when naked -->
      <path d="M ${waL + 4} ${m.hipY - 8}
               Q ${cx} ${m.hipY - 3}, ${waR - 4} ${m.hipY - 8}
               L ${hiR - 2} ${m.hipY + 8}
               Q ${cx} ${m.crotchY + 5}, ${hiL + 2} ${m.hipY + 8} Z"
            fill="#FFFFFF" fill-opacity="0.72" stroke="rgba(0,0,0,0.08)" stroke-width="0.8"/>
      ${
        !m.isMale
          ? `<path d="M ${chL + 3} ${m.chestY - 7}
                     Q ${cx} ${m.chestY - 2}, ${chR - 3} ${m.chestY - 7}
                     L ${chR - 5} ${m.chestY + 12}
                     Q ${cx} ${m.chestY + 15}, ${chL + 5} ${m.chestY + 12} Z"
                   fill="#FFFFFF" fill-opacity="0.72" stroke="rgba(0,0,0,0.08)" stroke-width="0.8"/>`
          : ''
      }
    </svg>
  `;
}

/**
 * Compute target garment placement box (in 280x500 stage coordinates) for a given slot & item category.
 * Automatically scales with mannequin height, weight, and shoulder ratio.
 */
export function getLayerAnchor(slot, metrics, itemCategory = '') {
  const m = metrics;
  const torsoSpanY = m.hipY - m.shoulderY;
  const legSpanY = m.feetY - m.waistY;

  switch (slot) {
    case 'top': {
      const width = m.shoulderHalf * 2.55;
      const height = torsoSpanY * 1.18;
      return {
        cx: m.cx,
        cy: m.shoulderY + height * 0.47,
        width,
        height,
        zIndex: 30,
      };
    }
    case 'outerwear': {
      const width = m.shoulderHalf * 2.95;
      const height = torsoSpanY * 1.48;
      return {
        cx: m.cx,
        cy: m.shoulderY + height * 0.45,
        width,
        height,
        zIndex: 40,
      };
    }
    case 'bottom': {
      const isSkirt = itemCategory === '半身裙';
      const width = m.hipHalf * (isSkirt ? 2.55 : 2.38);
      const height = isSkirt ? legSpanY * 0.56 : legSpanY * 0.96;
      return {
        cx: m.cx,
        cy: m.waistY + height * 0.48,
        width,
        height,
        zIndex: 20,
      };
    }
    case 'shoes': {
      const width = m.hipHalf * 2.15;
      const height = 46 * m.hScale;
      return {
        cx: m.cx,
        cy: m.feetY - height * 0.38,
        width,
        height,
        zIndex: 15,
      };
    }
    case 'accessory':
    default: {
      const width = m.shoulderHalf * 1.5;
      const height = 64 * m.hScale;
      return {
        cx: m.cx + m.hipHalf * 1.15,
        cy: m.hipY + 8,
        width,
        height,
        zIndex: 50,
      };
    }
  }
}

/**
 * Composite the SVG mannequin + all worn garments onto an offscreen 560x1000 Canvas
 * and return a WebP/PNG Blob for saving as an OOTD card.
 */
export async function composeOutfitSnapshot(config, activeLayers, itemsById) {
  const scale = 2; // 560 x 1000 Retina snapshot
  const canvas = document.createElement('canvas');
  canvas.width = STAGE_W * scale;
  canvas.height = STAGE_H * scale;
  const ctx = canvas.getContext('2d');

  // Studio background
  const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
  grad.addColorStop(0, '#F7F5F2');
  grad.addColorStop(1, '#ECEAE6');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Draw SVG mannequin
  const svgStr = renderMannequinSVG(config);
  const svgBlob = new Blob([svgStr], { type: 'image/svg+xml;charset=utf-8' });
  const svgUrl = URL.createObjectURL(svgBlob);
  try {
    const svgImg = await loadImg(svgUrl);
    ctx.drawImage(svgImg, 0, 0, canvas.width, canvas.height);
  } finally {
    URL.revokeObjectURL(svgUrl);
  }

  // Draw garments in z-index order
  const metrics = computeBodyMetrics(config);
  const slotOrder = ['shoes', 'bottom', 'top', 'outerwear', 'accessory'];

  for (const slot of slotOrder) {
    const layer = activeLayers[slot];
    if (!layer || !layer.itemId) continue;
    const item = itemsById.get(layer.itemId);
    if (!item || !item.imageBlob) continue;

    const anchor = getLayerAnchor(slot, metrics, item.category);
    const imgUrl = URL.createObjectURL(item.imageBlob);
    try {
      const img = await loadImg(imgUrl);
      const userScale = layer.scale || 1;
      const boxW = anchor.width * userScale;
      const boxH = anchor.height * userScale;

      // Preserve aspect ratio within anchor box
      const imgRatio = img.naturalWidth / Math.max(1, img.naturalHeight);
      let drawW = boxW;
      let drawH = boxW / imgRatio;
      if (drawH > boxH * 1.25) {
        drawH = boxH * 1.25;
        drawW = drawH * imgRatio;
      }

      const cx = (anchor.cx + (layer.offsetX || 0)) * scale;
      const cy = (anchor.cy + (layer.offsetY || 0)) * scale;
      const w = drawW * scale;
      const h = drawH * scale;

      ctx.save();
      ctx.shadowColor = 'rgba(0, 0, 0, 0.10)';
      ctx.shadowBlur = 10;
      ctx.shadowOffsetY = 4;
      ctx.drawImage(img, cx - w / 2, cy - h / 2, w, h);
      ctx.restore();
    } finally {
      URL.revokeObjectURL(imgUrl);
    }
  }

  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('生成穿搭图失败'))),
      'image/png',
      0.92
    );
  });
}

function loadImg(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = reject;
    img.src = url;
  });
}
