import { OUTER_LIP_INDICES, INNER_LIP_INDICES } from './makeupRenderer.js';

export const DEBUG_VIEW_MODES = [
  { id: 'normal', label: 'Normal' },
  { id: 'mask', label: 'Mask' },
  { id: 'luma', label: 'Luma (Y/Ym)' },
  { id: 'spec', label: 'Spec (h)' },
  { id: 'points', label: 'Points' },
];

const KEY_LIP_LANDMARKS = new Set([61, 291, 78, 308, 37, 0, 267, 13, 14, 17]);

export function srgbChannelToLinear(c255) {
  const v = c255 / 255;
  return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}

export function linearRgbLuminance(lr, lg, lb) {
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

export function smoothstep(edge0, edge1, x) {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - edge0) / (edge1 - edge0)));
  return t * t * (3 - 2 * t);
}

export function computePercentile(sortedValues, p) {
  if (!sortedValues || sortedValues.length === 0) return 0;
  const idx = Math.max(0, Math.min(sortedValues.length - 1, Math.floor((sortedValues.length - 1) * p)));
  return sortedValues[idx];
}

export function computeLipBoundingBox(landmarks, width, height, mirror = false, padPx = 12) {
  if (!landmarks || landmarks.length < 468) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (let i = 0; i < OUTER_LIP_INDICES.length; i++) {
    const lm = landmarks[OUTER_LIP_INDICES[i]];
    const px = (mirror ? 1 - lm.x : lm.x) * width;
    const py = lm.y * height;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }

  const x = Math.max(0, Math.floor(minX - padPx));
  const y = Math.max(0, Math.floor(minY - padPx));
  const x2 = Math.min(width, Math.ceil(maxX + padPx));
  const y2 = Math.min(height, Math.ceil(maxY + padPx));
  const w = Math.max(1, x2 - x);
  const h = Math.max(1, y2 - y);

  const cLeft = landmarks[61];
  const cRight = landmarks[291];
  const lipWidthPx = Math.hypot(
    ((mirror ? 1 - cLeft.x : cLeft.x) - (mirror ? 1 - cRight.x : cRight.x)) * width,
    (cLeft.y - cRight.y) * height
  );

  return { x, y, w, h, lipWidthPx };
}

/**
 * Pure diagnostic measurement of linear luminance statistics inside the lip mask
 * from the raw pre-makeup source pixels. Does not modify rendered makeup in Faz 0.
 */
export function computeLipLuminanceStats(srcRgba, maskRgba, roiW, roiH, alphaThreshold = 64) {
  const luminances = [];
  const total = roiW * roiH;

  for (let i = 0; i < total; i++) {
    const off = i * 4;
    if (maskRgba[off + 3] >= alphaThreshold) {
      const lr = srgbChannelToLinear(srcRgba[off]);
      const lg = srgbChannelToLinear(srcRgba[off + 1]);
      const lb = srgbChannelToLinear(srcRgba[off + 2]);
      luminances.push(linearRgbLuminance(lr, lg, lb));
    }
  }

  if (luminances.length === 0) {
    return {
      pixelCount: 0,
      Ym: 0,
      p85: 0,
      p99: 0,
    };
  }

  luminances.sort((a, b) => a - b);

  return {
    pixelCount: luminances.length,
    Ym: computePercentile(luminances, 0.5),
    p85: computePercentile(luminances, 0.85),
    p99: computePercentile(luminances, 0.99),
  };
}

/**
 * Fast deterministic 32-bit FNV-1a hash over RGBA pixel bytes for Gate 0 checks.
 */
export function computeFnv1aHash(bytes) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    hash ^= bytes[i];
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/**
 * Exact pixel-by-pixel difference between two Uint8ClampedArray RGBA buffers.
 */
export function computePixelDiff(bytesA, bytesB) {
  if (!bytesA || !bytesB || bytesA.length !== bytesB.length) {
    return {
      sameLength: false,
      maxAbsDiff: 255,
      diffPixelCount: -1,
      totalPixels: 0,
      deterministic: false,
    };
  }

  let maxAbsDiff = 0;
  let diffPixelCount = 0;
  const totalPixels = bytesA.length / 4;

  for (let i = 0; i < bytesA.length; i += 4) {
    const dr = Math.abs(bytesA[i] - bytesB[i]);
    const dg = Math.abs(bytesA[i + 1] - bytesB[i + 1]);
    const db = Math.abs(bytesA[i + 2] - bytesB[i + 2]);
    const da = Math.abs(bytesA[i + 3] - bytesB[i + 3]);
    const m = Math.max(dr, dg, db, da);
    if (m > 0) diffPixelCount++;
    if (m > maxAbsDiff) maxAbsDiff = m;
  }

  return {
    sameLength: true,
    maxAbsDiff,
    diffPixelCount,
    totalPixels,
    deterministic: maxAbsDiff === 0 && diffPixelCount === 0,
  };
}

export function computeLandmarkDiff(lmA, lmB, width = 1, height = 1) {
  if (!lmA || !lmB || lmA.length !== lmB.length) {
    return { maxNormDiff: Infinity, maxPxDiff: Infinity, deterministic: false };
  }
  let maxNormDiff = 0;
  let maxPxDiff = 0;
  for (let i = 0; i < lmA.length; i++) {
    const dx = Math.abs(lmA[i].x - lmB[i].x);
    const dy = Math.abs(lmA[i].y - lmB[i].y);
    const nd = Math.hypot(dx, dy);
    const pd = Math.hypot(dx * width, dy * height);
    if (nd > maxNormDiff) maxNormDiff = nd;
    if (pd > maxPxDiff) maxPxDiff = pd;
  }
  return {
    maxNormDiff,
    maxPxDiff,
    deterministic: maxNormDiff === 0,
  };
}

let roiScratchCanvas = null;

function ensureScratch(w, h) {
  if (typeof document === 'undefined') return null;
  if (!roiScratchCanvas) roiScratchCanvas = document.createElement('canvas');
  if (roiScratchCanvas.width !== w || roiScratchCanvas.height !== h) {
    roiScratchCanvas.width = w;
    roiScratchCanvas.height = h;
  }
  return roiScratchCanvas;
}

/**
 * Inspects lip mask & source canvas to measure Ym/p85/p99 and optionally paint
 * one of the ?debug=1 visualization modes ('mask' | 'luma' | 'spec' | 'points').
 */
export function renderDebugDiagnostics(ctx, {
  mode,
  sourceCanvas,
  maskCanvas,
  landmarks,
  width,
  height,
  mirror = false,
}) {
  if (!landmarks || landmarks.length < 468) return null;

  const roi = computeLipBoundingBox(landmarks, width, height, mirror, 16);
  if (!roi) return null;

  let stats = {
    pixelCount: 0,
    Ym: 0,
    p85: 0,
    p99: 0,
    lipWidthPx: roi.lipWidthPx,
  };

  let srcRoiData = null;
  let maskRoiData = null;

  if (sourceCanvas && maskCanvas) {
    const sctx = sourceCanvas.getContext('2d');
    const scratch = ensureScratch(roi.w, roi.h);
    if (sctx && scratch) {
      const mctx = scratch.getContext('2d');
      mctx.clearRect(0, 0, roi.w, roi.h);
      mctx.imageSmoothingEnabled = true;
      mctx.imageSmoothingQuality = 'high';
      // Sample upscaled mask strictly within the lip ROI
      const scaleX = maskCanvas.width / width;
      const scaleY = maskCanvas.height / height;
      mctx.drawImage(
        maskCanvas,
        roi.x * scaleX,
        roi.y * scaleY,
        roi.w * scaleX,
        roi.h * scaleY,
        0,
        0,
        roi.w,
        roi.h
      );

      srcRoiData = sctx.getImageData(roi.x, roi.y, roi.w, roi.h);
      maskRoiData = mctx.getImageData(0, 0, roi.w, roi.h);

      const measured = computeLipLuminanceStats(
        srcRoiData.data,
        maskRoiData.data,
        roi.w,
        roi.h,
        64
      );
      stats = { ...measured, lipWidthPx: roi.lipWidthPx };
    }
  }

  if (mode === 'mask' && maskCanvas) {
    ctx.save();
    ctx.fillStyle = '#000000';
    ctx.fillRect(0, 0, width, height);

    // Draw grayscale alpha mask by converting alpha -> white luminance on black
    if (maskRoiData) {
      const out = ctx.createImageData(roi.w, roi.h);
      const src = maskRoiData.data;
      const dst = out.data;
      for (let i = 0; i < src.length; i += 4) {
        const a = src[i + 3];
        dst[i] = a;
        dst[i + 1] = a;
        dst[i + 2] = a;
        dst[i + 3] = 255;
      }
      ctx.putImageData(out, roi.x, roi.y);
    }

    // Overlay thin cyan outer contour reference so bleed outside the landmark loop is visible
    drawLipPointsOverlay(ctx, landmarks, width, height, mirror, false);
    ctx.restore();
  } else if ((mode === 'luma' || mode === 'spec') && srcRoiData && maskRoiData) {
    ctx.save();
    if (sourceCanvas) {
      ctx.drawImage(sourceCanvas, 0, 0, width, height);
    }
    // Dim background outside lip ROI for spatial reference
    ctx.fillStyle = 'rgba(0, 0, 0, 0.72)';
    ctx.fillRect(0, 0, width, height);

    const out = ctx.createImageData(roi.w, roi.h);
    const sBytes = srcRoiData.data;
    const mBytes = maskRoiData.data;
    const dst = out.data;
    const safeYm = Math.max(stats.Ym, 1e-4);
    const p85 = stats.p85;
    const p99 = Math.max(stats.p99, p85 + 1e-4);

    for (let i = 0; i < sBytes.length; i += 4) {
      const maskA = mBytes[i + 3] / 255;
      if (maskA < 0.02) {
        dst[i] = Math.round(sBytes[i] * 0.28);
        dst[i + 1] = Math.round(sBytes[i + 1] * 0.28);
        dst[i + 2] = Math.round(sBytes[i + 2] * 0.28);
        dst[i + 3] = 255;
        continue;
      }

      const Y = linearRgbLuminance(
        srgbChannelToLinear(sBytes[i]),
        srgbChannelToLinear(sBytes[i + 1]),
        srgbChannelToLinear(sBytes[i + 2])
      );

      if (mode === 'luma') {
        // Luminance ratio s = min(Y, p85) / Ym mapped cleanly into [0..255] (1.0 -> mid-bright 160)
        const sRatio = Math.min(Y, p85 > 0 ? p85 : Y) / safeYm;
        const v = Math.max(0, Math.min(255, Math.round((sRatio / 1.5) * 255)));
        // Green-amber tint where sRatio > 1, cool blue where sRatio < 0.7
        dst[i] = Math.min(255, Math.round(v * 1.05));
        dst[i + 1] = v;
        dst[i + 2] = Math.max(0, Math.min(255, Math.round((1 - Math.min(1, sRatio)) * 180 + v * 0.5)));
        dst[i + 3] = 255;
      } else {
        // Specular weight h = smoothstep(p85, p99, Y) shown in bright cyan-white over dark magenta lip
        const h = smoothstep(p85, p99, Y);
        dst[i] = Math.round(35 + h * 220);
        dst[i + 1] = Math.round(18 + h * 237);
        dst[i + 2] = Math.round(45 + h * 210);
        dst[i + 3] = 255;
      }
    }

    ctx.putImageData(out, roi.x, roi.y);
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.strokeRect(roi.x, roi.y, roi.w, roi.h);
    ctx.restore();
  } else if (mode === 'points') {
    drawLipPointsOverlay(ctx, landmarks, width, height, mirror, true);
  }

  return stats;
}

export function drawLipPointsOverlay(ctx, landmarks, width, height, mirror = false, showLabels = true) {
  if (!landmarks || landmarks.length < 468) return;
  const pt = (idx) => ({
    x: (mirror ? 1 - landmarks[idx].x : landmarks[idx].x) * width,
    y: landmarks[idx].y * height,
  });

  ctx.save();

  const drawLoop = (indices, strokeColor, dotColor) => {
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    indices.forEach((idx, i) => {
      const p = pt(idx);
      if (i === 0) ctx.moveTo(p.x, p.y);
      else ctx.lineTo(p.x, p.y);
    });
    ctx.closePath();
    ctx.stroke();

    if (!showLabels) return;
    indices.forEach((idx) => {
      const p = pt(idx);
      const isKey = KEY_LIP_LANDMARKS.has(idx);
      ctx.fillStyle = isKey ? '#ff3eb5' : dotColor;
      ctx.beginPath();
      ctx.arc(p.x, p.y, isKey ? 3.2 : 2, 0, Math.PI * 2);
      ctx.fill();

      if (isKey) {
        ctx.font = 'bold 10px monospace';
        ctx.fillStyle = '#ffffff';
        ctx.strokeStyle = '#000000';
        ctx.lineWidth = 2.5;
        ctx.strokeText(String(idx), p.x + 4, p.y - 3);
        ctx.fillText(String(idx), p.x + 4, p.y - 3);
      }
    });
  };

  drawLoop(OUTER_LIP_INDICES, 'rgba(0, 235, 255, 0.85)', '#00ebff');
  drawLoop(INNER_LIP_INDICES, 'rgba(255, 224, 64, 0.85)', '#ffe040');

  ctx.restore();
}
