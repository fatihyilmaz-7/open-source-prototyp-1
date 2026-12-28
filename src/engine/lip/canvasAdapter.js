import { OUTER, INNER, clamp, smoothstep } from './geometry.js';
import { LIP_ENGINE_CONFIG } from './config.js';

const scratches = new WeakMap();

// Kaydırıcı: ürünün varsayılan yoğunluğunda ürün tam haliyle görünür.
export function strengthFromIntensity(intensity, def = 0.5) {
  if (intensity <= def) return clamp((intensity / def) * 0.92, 0, 1);
  return clamp(0.92 + 0.08 * ((intensity - def) / Math.max(0.01, 1 - def)), 0, 1);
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
    // 4x4 column-major rotation matrix -> yaw magnitude
    const yawRad = Math.atan2(transformationMatrix[8], transformationMatrix[10]);
    return { yawDeg: Math.abs((yawRad * 180) / Math.PI), yawSign: screenYawSign };
  }
  const fallbackDeg = faceGeom ? Math.abs(faceGeom.yawRatio || 0) * 55 : 0;
  return { yawDeg: fallbackDeg, yawSign: screenYawSign };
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
  } = {}
) {
  const toPx = (i) => ({
    x: (mirror ? 1 - landmarks[i].x : landmarks[i].x) * width,
    y: landmarks[i].y * height,
  });
  let pts = [...OUTER, ...INNER].map(toPx);
  const lipW = Math.hypot(pts[10].x - pts[0].x, pts[10].y - pts[0].y);
  if (lipW < 16) return;
  pts = engine.stabilize(pts, time, lipW);

  const pad = lipW * 0.22;
  const xs = pts.map((p) => p.x);
  const ys = pts.map((p) => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs) - pad));
  const y = Math.max(0, Math.floor(Math.min(...ys) - pad));
  const rw = Math.min(width, Math.ceil(Math.max(...xs) + pad)) - x;
  const rh = Math.min(height, Math.ceil(Math.max(...ys) + pad)) - y;
  if (rw < 24 || rh < 12) return;

  const scale = Math.min(1, LIP_ENGINE_CONFIG.maxRoiWidth / rw);
  const w = Math.round(rw * scale);
  const h = Math.round(rh * scale);
  let scratch = scratches.get(engine);
  if (!scratch) {
    scratch = document.createElement('canvas');
    scratches.set(engine, scratch);
  }
  if (scratch.width !== w || scratch.height !== h) {
    scratch.width = w;
    scratch.height = h;
    engine.outerOffsets = null;
    engine.innerOffsets = null;
  }
  const s = scratch.getContext('2d', { willReadFrequently: true });
  s.drawImage(ctx.canvas, x, y, rw, rh, 0, 0, w, h);
  const image = s.getImageData(0, 0, w, h);

  const local = pts.map((p) => ({ x: (p.x - x) * scale, y: (p.y - y) * scale }));
  const jawOpen = getBlendshapeScore(blendshapes, 'jawOpen');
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

  const ok = engine.process(image.data, w, h, local.slice(0, 20), local.slice(20), {
    hexColor: product.hexColor,
    finish: product.category === 'parlatici' ? 'parlatici' : product.finish,
    strength: strengthFromIntensity(intensity, product.defaultIntensity),
    jawOpen,
    yawDeg,
    yawSign,
    poseFade,
  });
  if (!ok) return;

  // Yalnız boyanan pikseller geri yazılır; küçültülmüş kırpık çevreyi bulanıklaştırmasın
  for (let i = 0; i < w * h; i++) {
    image.data[i * 4 + 3] = engine.debug.alphaMap[i] > 0 ? 255 : 0;
  }
  s.putImageData(image, 0, 0);

  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(scratch, 0, 0, w, h, x, y, rw, rh);

  if (debug && engine.debug) {
    const drawPoly = (line, color, dash = []) => {
      if (!line) return;
      ctx.beginPath();
      ctx.setLineDash(dash);
      line.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](x + p.x / scale, y + p.y / scale));
      ctx.closePath();
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.2;
      ctx.stroke();
    };
    drawPoly(engine.debug.rawOuter, '#00e5ff', [3, 3]); // Mavi: Ham MediaPipe dış
    drawPoly(engine.debug.contour, '#7cff4f');           // Yeşil: Düzeltilmiş dış
    drawPoly(engine.debug.innerContour, '#ffd166');      // Sarı: Düzeltilmiş iç
    ctx.setLineDash([]);

    ctx.fillStyle = '#fff';
    ctx.font = '12px monospace';
    ctx.fillText(
      `v2 AI:${(engine.debug.accuracy * 100).toFixed(0)}% rel:${engine.debug.reliability.toFixed(2)} yaw:${yawDeg.toFixed(0)}° open:${engine.debug.open.toFixed(2)} ${engine.debug.ms.toFixed(1)}ms`,
      x,
      Math.max(14, y - 6)
    );
  }
  ctx.restore();
}
