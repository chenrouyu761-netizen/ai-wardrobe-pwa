/**
 * js/imageProcessor.js
 * Client-side image compression, AI background removal (@imgly/background-removal via CDN),
 * transparent margin auto-trimming, and lightweight Canvas K-Means color classification.
 */

const BG_REMOVAL_CDNS = [
  'https://esm.sh/@imgly/background-removal@1.4.5',
  'https://cdn.jsdelivr.net/npm/@imgly/background-removal@1.4.5/+esm',
];

let bgRemovalModulePromise = null;

/**
 * Dynamically load @imgly/background-removal from reliable ESM CDNs.
 */
async function loadBgRemovalModule() {
  if (bgRemovalModulePromise) return bgRemovalModulePromise;

  bgRemovalModulePromise = (async () => {
    let lastError = null;
    for (const url of BG_REMOVAL_CDNS) {
      try {
        const mod = await import(url);
        const fn = mod.removeBackground || mod.default;
        if (typeof fn === 'function') {
          return fn;
        }
      } catch (err) {
        lastError = err;
      }
    }
    bgRemovalModulePromise = null;
    throw lastError || new Error('无法加载抠图模型库，请检查网络连接');
  })();

  return bgRemovalModulePromise;
}

/**
 * Detect whether browser canvas supports WebP encoding (iOS 14+ Safari supports WebP).
 */
let webpSupportedCache = null;
function supportsWebPEncode() {
  if (webpSupportedCache !== null) return webpSupportedCache;
  try {
    const c = document.createElement('canvas');
    c.width = 2;
    c.height = 2;
    webpSupportedCache = c.toDataURL('image/webp').startsWith('data:image/webp');
  } catch {
    webpSupportedCache = false;
  }
  return webpSupportedCache;
}

function canvasToBlob(canvas, preferAlpha = true, quality = 0.86) {
  const mime = supportsWebPEncode() ? 'image/webp' : preferAlpha ? 'image/png' : 'image/jpeg';
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (blob) resolve(blob);
        else reject(new Error('图像编码失败'));
      },
      mime,
      quality
    );
  });
}

/**
 * Load an Image/Blob/File into an HTMLImageElement or ImageBitmap.
 */
export function loadImageFromBlob(blob) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(url);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('图片读取失败，请重新选择'));
    };
    img.src = url;
  });
}

/**
 * Downscale a large iPhone photo (e.g. 4032x3024) to a mobile-friendly max dimension
 * before running AI segmentation or storing in IndexedDB.
 */
export async function compressImageFile(file, maxDimension = 960, quality = 0.85) {
  const img = await loadImageFromBlob(file);
  const { naturalWidth: w, naturalHeight: h } = img;

  const scale = Math.min(1, maxDimension / Math.max(w, h));
  const targetW = Math.max(1, Math.round(w * scale));
  const targetH = Math.max(1, Math.round(h * scale));

  const canvas = document.createElement('canvas');
  canvas.width = targetW;
  canvas.height = targetH;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(img, 0, 0, targetW, targetH);

  const blob = await canvasToBlob(canvas, false, quality);
  return { blob, canvas, width: targetW, height: targetH };
}

/**
 * Trim excess transparent margins around a cut-out garment so it fits tightly on the mannequin.
 */
function trimTransparentCanvas(sourceCanvas, padding = 10) {
  const w = sourceCanvas.width;
  const h = sourceCanvas.height;
  const ctx = sourceCanvas.getContext('2d', { willReadFrequently: true });
  const { data } = ctx.getImageData(0, 0, w, h);

  let minX = w;
  let minY = h;
  let maxX = 0;
  let maxY = 0;
  let found = false;

  for (let y = 0; y < h; y++) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x++) {
      const alpha = data[rowOffset + x * 4 + 3];
      if (alpha > 20) {
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        found = true;
      }
    }
  }

  if (!found || maxX <= minX || maxY <= minY) {
    return sourceCanvas;
  }

  const cropX = Math.max(0, minX - padding);
  const cropY = Math.max(0, minY - padding);
  const cropW = Math.min(w - cropX, maxX - minX + 1 + padding * 2);
  const cropH = Math.min(h - cropY, maxY - minY + 1 + padding * 2);

  const out = document.createElement('canvas');
  out.width = cropW;
  out.height = cropH;
  const outCtx = out.getContext('2d', { willReadFrequently: true });
  outCtx.drawImage(sourceCanvas, cropX, cropY, cropW, cropH, 0, 0, cropW, cropH);
  return out;
}

/**
 * Full pipeline: compress -> optional AI background removal -> auto-trim -> K-Means color detection.
 *
 * @param {File|Blob} file
 * @param {Object} options
 * @param {boolean} options.skipBgRemoval - Fast mode fallback for older iPhones / offline
 * @param {(pct: number, msg: string) => void} options.onProgress
 */
export async function processGarmentImage(file, { skipBgRemoval = false, onProgress = () => {} } = {}) {
  onProgress(10, '正在压缩图片以适配手机内存...');
  const preCompressed = await compressImageFile(file, skipBgRemoval ? 960 : 840, 0.88);

  let finalCanvas = preCompressed.canvas;
  let bgRemoved = false;
  let fallbackReason = null;

  if (!skipBgRemoval) {
    try {
      onProgress(22, '正在加载本地 AI 抠图引擎...');
      const removeBackground = await loadBgRemovalModule();

      onProgress(35, 'AI 正在识别衣物并去除背景...');
      const cutoutBlob = await removeBackground(preCompressed.blob, {
        model: 'small',
        output: { format: 'image/png', quality: 0.9 },
        progress: (key, current, total) => {
          if (total > 0) {
            const ratio = Math.min(1, current / total);
            const pct = Math.round(35 + ratio * 50);
            const label = String(key).includes('fetch')
              ? '首次下载 AI 抠图模型（后续离线可用）...'
              : '正在精细抠除背景...';
            onProgress(pct, label);
          }
        },
      });

      const cutoutImg = await loadImageFromBlob(cutoutBlob);
      const rawCanvas = document.createElement('canvas');
      rawCanvas.width = cutoutImg.naturalWidth;
      rawCanvas.height = cutoutImg.naturalHeight;
      rawCanvas.getContext('2d', { willReadFrequently: true }).drawImage(cutoutImg, 0, 0);

      onProgress(88, '正在裁剪透明边缘...');
      finalCanvas = trimTransparentCanvas(rawCanvas, 12);
      bgRemoved = true;
    } catch (err) {
      console.warn('AI background removal failed, falling back to compressed original:', err);
      fallbackReason = '网络或设备内存受限，已自动切换为极速原图压缩';
      finalCanvas = preCompressed.canvas;
    }
  }

  onProgress(93, '正在运行 K-Means 自动识别主色调...');
  const colorInfo = detectDominantColorKMeans(finalCanvas);

  onProgress(97, '正在生成轻量化 WebP/PNG...');
  const finalBlob = await canvasToBlob(finalCanvas, true, 0.86);

  onProgress(100, '处理完成');
  return {
    blob: finalBlob,
    width: finalCanvas.width,
    height: finalCanvas.height,
    bgRemoved,
    fallbackReason,
    colorHex: colorInfo.hex,
    colorFamily: colorInfo.family,
    palette: colorInfo.palette,
  };
}

/* ==================== Lightweight Canvas K-Means Color Detection ==================== */

export const COLOR_FAMILIES = [
  { name: '黑白灰', swatch: '#52525B' },
  { name: '大地色', swatch: '#B08968' },
  { name: '蓝色系', swatch: '#3B82F6' },
  { name: '红色系', swatch: '#EF4444' },
  { name: '绿色系', swatch: '#22C55E' },
  { name: '黄色系', swatch: '#EAB308' },
  { name: '粉紫色', swatch: '#EC4899' },
];

function rgbToHex(r, g, b) {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0'))
      .join('')
      .toUpperCase()
  );
}

function rgbToHsl(r, g, b) {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }
  return { h, s: s * 100, l: l * 100 };
}

export function classifyColorFamily(r, g, b) {
  const { h, s, l } = rgbToHsl(r, g, b);

  // Neutral black / white / gray
  if (s < 14 || l < 13 || (l > 88 && s < 28)) {
    return '黑白灰';
  }

  // Earth tones (beige, camel, khaki, brown, coffee)
  if (h >= 15 && h <= 52 && (l < 48 || (s < 55 && l >= 48 && l <= 85))) {
    return '大地色';
  }

  if (h < 15 || h >= 342) return '红色系';
  if (h >= 15 && h < 45) return l < 55 ? '大地色' : '黄色系';
  if (h >= 45 && h < 72) return '黄色系';
  if (h >= 72 && h < 168) return '绿色系';
  if (h >= 168 && h < 258) return '蓝色系';
  return '粉紫色';
}

/**
 * Sample pixels from the center 65% of the garment canvas and run k=4 K-Means clustering.
 */
export function detectDominantColorKMeans(canvas, k = 4, maxIterations = 8) {
  const sampleSize = 96;
  const temp = document.createElement('canvas');
  temp.width = sampleSize;
  temp.height = sampleSize;
  const ctx = temp.getContext('2d', { willReadFrequently: true });
  ctx.drawImage(canvas, 0, 0, sampleSize, sampleSize);

  // Focus on center region (18%..82%) to avoid stray background edges
  const start = Math.floor(sampleSize * 0.18);
  const end = Math.ceil(sampleSize * 0.82);
  const { data } = ctx.getImageData(0, 0, sampleSize, sampleSize);

  const pixels = [];
  for (let y = start; y < end; y++) {
    for (let x = start; x < end; x++) {
      const idx = (y * sampleSize + x) * 4;
      const a = data[idx + 3];
      if (a > 128) {
        pixels.push([data[idx], data[idx + 1], data[idx + 2]]);
      }
    }
  }

  if (pixels.length === 0) {
    return { hex: '#8E8E93', family: '黑白灰', palette: ['#8E8E93'] };
  }

  // Deterministic evenly-spaced initial centroids
  const actualK = Math.min(k, pixels.length);
  const centroids = [];
  for (let i = 0; i < actualK; i++) {
    const idx = Math.floor((i * pixels.length) / actualK);
    centroids.push([...pixels[idx]]);
  }

  let counts = new Array(actualK).fill(0);

  for (let iter = 0; iter < maxIterations; iter++) {
    const sums = Array.from({ length: actualK }, () => [0, 0, 0]);
    counts = new Array(actualK).fill(0);

    for (let i = 0; i < pixels.length; i++) {
      const p = pixels[i];
      let bestIdx = 0;
      let bestDist = Infinity;
      for (let c = 0; c < actualK; c++) {
        const dr = p[0] - centroids[c][0];
        const dg = p[1] - centroids[c][1];
        const db = p[2] - centroids[c][2];
        const dist = dr * dr + dg * dg + db * db;
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = c;
        }
      }
      sums[bestIdx][0] += p[0];
      sums[bestIdx][1] += p[1];
      sums[bestIdx][2] += p[2];
      counts[bestIdx]++;
    }

    for (let c = 0; c < actualK; c++) {
      if (counts[c] > 0) {
        centroids[c][0] = sums[c][0] / counts[c];
        centroids[c][1] = sums[c][1] / counts[c];
        centroids[c][2] = sums[c][2] / counts[c];
      }
    }
  }

  // Rank clusters by pixel count
  const ranked = centroids
    .map((rgb, i) => ({ rgb, count: counts[i] }))
    .filter((c) => c.count > 0)
    .sort((a, b) => b.count - a.count);

  const primary = ranked[0]?.rgb || [142, 142, 147];
  const hex = rgbToHex(primary[0], primary[1], primary[2]);
  const family = classifyColorFamily(primary[0], primary[1], primary[2]);
  const palette = ranked.slice(0, 3).map((c) => rgbToHex(c.rgb[0], c.rgb[1], c.rgb[2]));

  return { hex, family, palette };
}
