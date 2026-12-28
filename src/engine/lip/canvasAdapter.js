import { OUTER, INNER, clamp, smoothstep } from './geometry.js';
import { LIP_ENGINE_CONFIG } from './config.js';

const adapterStates = new WeakMap();

export function resetLipAdapterCache(engine) {
  const state = adapterStates.get(engine);
  if (state) {
    state.roi = null;
    state.lastKey = null;
    state.hasOverlay = false;
  }
}

// Anti-Sticker yoğunluk eğrisi: varsayılan kaydırıcıda 0.92 yerine doğal 0.62 opaklık;
// kullanıcı isterse %100'e çekip tam kapatıcılığa (0.96) çıkabilir.
export function strengthFromIntensity(intensity, def = 0.5) {
  const cap = LIP_ENGINE_CONFIG.antiSticker?.defaultCurveCap ?? 0.62;
  if (intensity <= def) return clamp((intensity / Math.max(0.01, def)) * cap, 0, 1);
  return clamp(cap + (0.96 - cap) * ((intensity - def) / Math.max(0.01, 1 - def)), 0, 1);
}

function getBlendshapeScore(blendshapes, name) {
  if (!blendshapes) return 0;
  for (let i = 0; i < blendshapes.length; i++) {
    if (blendshapes[i].categoryName === name) return blendshapes[i].score || 0;
  }
  return 0;
}

export function estimateYawDegrees(transformationMatrix, faceGeom) {
  const screenYawSign = faceGeom ? Math.sign(faceGeom.yawRatio || 0) : 0;
  if (transformationMatrix && transformationMatrix.length >= 16) {
    const yawRad = Math.atan2(transformationMatrix[8], transformationMatrix[10]);
    return { yawDeg: Math.abs((yawRad * 180) / Math.PI), yawSign: screenYawSign };
  }
  const fallbackDeg = faceGeom ? Math.abs(faceGeom.yawRatio || 0) * 55 : 0;
  return { yawDeg: fallbackDeg, yawSign: screenYawSign };
}

// ROI Histerezisi: 8/16 px ızgaraya yuvarlar; dudak noktaları güvenli iç bölgedeyse
// ve lipW %10'dan az değiştiyse mevcut ROI'yi HİÇ değiştirmez.
export function computeStableRoi(
  prevRoi,
  pts,
  lipW,
  width,
  height,
  maxRoiWidth = LIP_ENGINE_CONFIG.maxRoiWidth
) {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.y > maxY) maxY = p.y;
  }

  if (
    prevRoi &&
    prevRoi.x >= 0 &&
    prevRoi.y >= 0 &&
    prevRoi.x + prevRoi.rw <= width &&
    prevRoi.y + prevRoi.rh <= height
  ) {
    const safeMargin = Math.max(8, lipW * 0.14);
    const insideSafe =
      minX >= prevRoi.x + safeMargin &&
      maxX <= prevRoi.x + prevRoi.rw - safeMargin &&
      minY >= prevRoi.y + safeMargin &&
      maxY <= prevRoi.y + prevRoi.rh - safeMargin;
    const lipWStable = Math.abs(lipW - prevRoi.lipW) / Math.max(1, prevRoi.lipW) < 0.1;
    if (insideSafe && lipWStable) {
      return prevRoi;
    }
  }

  const pad = lipW * 0.28;
  const x = clamp(Math.floor((minX - pad) / 8) * 8, 0, Math.max(0, width - 24));
  const y = clamp(Math.floor((minY - pad) / 8) * 8, 0, Math.max(0, height - 12));
  const rawRw = Math.ceil((maxX + pad - x) / 16) * 16;
  const rawRh = Math.ceil((maxY + pad - y) / 16) * 16;
  const rw = Math.min(width - x, rawRw);
  const rh = Math.min(height - y, rawRh);
  if (rw < 24 || rh < 12) return null;

  const scale = Math.min(1, maxRoiWidth / rw);
  const w = Math.max(1, Math.round(rw * scale));
  const h = Math.max(1, Math.round(rh * scale));
  return { x, y, rw, rh, w, h, scale, lipW };
}

// ROI ölçeği değiştiğinde mevcut ofsetleri sıfırlamak yerine yeni ölçek oranına göre ölçekle
export function scaleEngineOffsets(engine, prevScale, nextScale) {
  if (!prevScale || !nextScale || Math.abs(nextScale - prevScale) < 1e-6) return;
  const ratio = nextScale / prevScale;
  if (engine.outerOffsets) {
    for (let i = 0; i < engine.outerOffsets.length; i++) engine.outerOffsets[i] *= ratio;
  }
  if (engine.innerOffsets) {
    for (let i = 0; i < engine.innerOffsets.length; i++) engine.innerOffsets[i] *= ratio;
  }
  if (engine.offsets) {
    for (let i = 0; i < engine.offsets.length; i++) engine.offsets[i] *= ratio;
  }
}

function drawDebugContours(ctx, debugData, roi) {
  if (!debugData || !roi) return;
  const drawPoly = (line, color, dash = []) => {
    if (!line || line.length < 2) return;
    ctx.beginPath();
    ctx.setLineDash(dash);
    for (let i = 0; i < line.length; i++) {
      const px = roi.x + line[i].x / roi.scale;
      const py = roi.y + line[i].y / roi.scale;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.closePath();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.1;
    ctx.stroke();
  };
  drawPoly(debugData.rawOuter, '#00e5ff', [3, 3]); // Mavi: Ham MediaPipe dış kontur
  drawPoly(debugData.contour, '#7cff4f');           // Yeşil: Düzeltilmiş dış kontur
  ctx.setLineDash([]);
}

// ctx üzerinde video karesi ÇİZİLMİŞ olmalı. landmarks 0..1, canvas uzayında.
export function renderLipWithEngine(
  engine,
  ctx,
  landmarks,
  product,
  width,
  height,
  {
    mirror = false,
    intensity = 0.5,
    time = performance.now(),
    debug = false,
    blendshapes = null,
    transformationMatrix = null,
    faceGeom = null,
    fadeMultiplier = 1,
    configOverride = null,
    reuseCached = false,
  } = {}
) {
  let state = adapterStates.get(engine);
  if (!state) {
    state = {
      scratch: document.createElement('canvas'),
      roi: null,
      lastKey: null,
      hasOverlay: false,
    };
    adapterStates.set(engine, state);
  }

  if (engine.frame === 0 && engine.lastTime === null) {
    state.roi = null;
    state.lastKey = null;
    state.hasOverlay = false;
  }

  const { yawDeg, yawSign } = estimateYawDegrees(transformationMatrix, faceGeom);
  const poseFade =
    fadeMultiplier *
    (1 -
      0.65 *
        smoothstep(
          LIP_ENGINE_CONFIG.yawFadeStartDeg,
          LIP_ENGINE_CONFIG.yawFadeEndDeg,
          yawDeg
        ));

  const renderKey = `${product.id || product.hexColor}|${product.finish}|${intensity.toFixed(3)}|${poseFade.toFixed(2)}|${width}x${height}`;

  // Aynı video karesinde (video.currentTime değişmediyse) LipEngine zamansal durumunu ilerletme;
  // son hesaplanan dudak katmanını doğrudan tekrar çiz.
  if (reuseCached && state.hasOverlay && state.roi && state.lastKey === renderKey) {
    const r = state.roi;
    ctx.save();
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(state.scratch, 0, 0, r.w, r.h, r.x, r.y, r.rw, r.rh);
    if (debug && engine.debug) drawDebugContours(ctx, engine.debug, r);
    ctx.restore();
    return;
  }

  const toPx = (i) => ({
    x: (mirror ? 1 - landmarks[i].x : landmarks[i].x) * width,
    y: landmarks[i].y * height,
  });
  let pts = [...OUTER, ...INNER].map(toPx);
  const lipW = Math.hypot(pts[10].x - pts[0].x, pts[10].y - pts[0].y);
  if (lipW < 16) return;
  pts = engine.stabilize(pts, time, lipW);

  const prevRoi = state.roi;
  const roi = computeStableRoi(prevRoi, pts, lipW, width, height);
  if (!roi) return;

  const { x, y, rw, rh, w, h, scale } = roi;
  const scratch = state.scratch;
  if (scratch.width !== w || scratch.height !== h) {
    scratch.width = w;
    scratch.height = h;
    if (prevRoi) {
      scaleEngineOffsets(engine, prevRoi.scale, scale);
    }
  }
  state.roi = roi;

  const s = scratch.getContext('2d', { willReadFrequently: true });
  s.drawImage(ctx.canvas, x, y, rw, rh, 0, 0, w, h);
  const image = s.getImageData(0, 0, w, h);

  const local = pts.map((p) => ({ x: (p.x - x) * scale, y: (p.y - y) * scale }));
  const jawOpen = getBlendshapeScore(blendshapes, 'jawOpen');

  // outputMode: 'overlay' -> pbrLipRenderer boyanan rengi ve sürekli alfayı (0..255) doğrudan yazar;
  // GPU drawImage tam çözünürlüklü kameranın üstüne kesim izi bırakmadan pürüzsüz birleştirir.
  const ok = engine.process(image.data, w, h, local.slice(0, 20), local.slice(20), {
    hexColor: product.hexColor,
    finish: product.category === 'parlatici' ? 'parlatici' : product.finish,
    strength: strengthFromIntensity(intensity, product.defaultIntensity),
    jawOpen,
    yawDeg,
    yawSign,
    poseFade,
    outputMode: 'overlay',
    configOverride,
  });
  if (!ok) {
    state.hasOverlay = false;
    return;
  }

  s.putImageData(image, 0, 0);
  state.hasOverlay = true;
  state.lastKey = renderKey;

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(scratch, 0, 0, w, h, x, y, rw, rh);
  if (debug && engine.debug) drawDebugContours(ctx, engine.debug, roi);
  ctx.restore();
}
