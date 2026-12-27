import { OUTER, INNER, clamp } from './geometry.js';

const scratches = new WeakMap();
const MAX_ROI = 360;

// Kaydırıcı: ürünün varsayılan yoğunluğunda ürün tam haliyle görünür.
export function strengthFromIntensity(intensity, def = 0.5) {
  if (intensity <= def) return clamp((intensity / def) * 0.92, 0, 1);
  return clamp(0.92 + 0.08 * ((intensity - def) / Math.max(0.01, 1 - def)), 0, 1);
}

// ctx üzerinde video karesi ÇİZİLMİŞ olmalı. landmarks 0..1, canvas uzayında.
export function renderLipWithEngine(engine, ctx, landmarks, product, width, height, { mirror = false, intensity = 0.5, time = performance.now(), debug = false } = {}) {
  const toPx = (i) => ({ x: (mirror ? 1 - landmarks[i].x : landmarks[i].x) * width, y: landmarks[i].y * height });
  let pts = [...OUTER, ...INNER].map(toPx);
  const lipW = Math.hypot(pts[10].x - pts[0].x, pts[10].y - pts[0].y);
  if (lipW < 16) return;
  pts = engine.stabilize(pts, time, lipW);

  const pad = lipW * 0.2;
  const xs = pts.map((p) => p.x), ys = pts.map((p) => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs) - pad)), y = Math.max(0, Math.floor(Math.min(...ys) - pad));
  const rw = Math.min(width, Math.ceil(Math.max(...xs) + pad)) - x;
  const rh = Math.min(height, Math.ceil(Math.max(...ys) + pad)) - y;
  if (rw < 24 || rh < 12) return;

  const scale = Math.min(1, MAX_ROI / rw);
  const w = Math.round(rw * scale), h = Math.round(rh * scale);
  let scratch = scratches.get(engine);
  if (!scratch) { scratch = document.createElement('canvas'); scratches.set(engine, scratch); }
  if (scratch.width !== w || scratch.height !== h) { scratch.width = w; scratch.height = h; engine.offsets = null; }
  const s = scratch.getContext('2d', { willReadFrequently: true });
  s.drawImage(ctx.canvas, x, y, rw, rh, 0, 0, w, h);
  const image = s.getImageData(0, 0, w, h);

  const local = pts.map((p) => ({ x: (p.x - x) * scale, y: (p.y - y) * scale }));
  const ok = engine.process(image.data, w, h, local.slice(0, 20), local.slice(20), {
    hexColor: product.hexColor,
    finish: product.category === 'parlatici' ? 'parlatici' : product.finish,
    strength: strengthFromIntensity(intensity, product.defaultIntensity),
  });
  if (!ok) return;
  // Yalnız boyanan pikseller geri yazılır; küçültülmüş kırpık çevreyi bulanıklaştırmasın
  for (let i = 0; i < w * h; i++) image.data[i * 4 + 3] = engine.debug.alphaMap[i] > 0 ? 255 : 0;
  s.putImageData(image, 0, 0);
  ctx.save();
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(scratch, 0, 0, w, h, x, y, rw, rh);

  if (debug) {
    for (const [line, color] of [[engine.debug.raw, '#00e5ff'], [engine.debug.contour, '#7cff4f']]) {
      ctx.beginPath();
      line.forEach((p, i) => ctx[i ? 'lineTo' : 'moveTo'](x + p.x / scale, y + p.y / scale));
      ctx.closePath();
      ctx.strokeStyle = color; ctx.lineWidth = 1; ctx.stroke();
    }
    ctx.fillStyle = '#fff'; ctx.font = '14px monospace';
    ctx.fillText(`AI dogruluk ${(engine.debug.accuracy * 100).toFixed(0)}% guven ${engine.debug.reliability.toFixed(2)}`, x, y - 6);
  }
  ctx.restore();
}
