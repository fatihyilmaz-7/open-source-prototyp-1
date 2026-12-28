// Nokta düzeltici: her kontur noktasının normali boyunca bilineer örnekleme ve
// parabolik alt-piksel tepe noktasıyla modelin "dudak -> cilt" geçişini arar.
import { clamp } from './geometry.js';

function sample(p, w, h, x, y) {
  const fx = clamp(x - 0.5, 0, w - 1.001);
  const fy = clamp(y - 0.5, 0, h - 1.001);
  const x0 = fx | 0;
  const y0 = fy | 0;
  const tx = fx - x0;
  const ty = fy - y0;
  const i00 = y0 * w + x0;
  const i10 = i00 + 1;
  const i01 = i00 + w;
  const i11 = i01 + 1;
  const top = p[i00] + (p[i10] - p[i00]) * tx;
  const bot = p[i01] + (p[i11] - p[i01]) * tx;
  return top + (bot - top) * ty;
}

export function refineContour(contour, prob, w, h, lipW, reliability, per) {
  const n = contour.length;
  let area = 0;
  for (let i = 0; i < n; i++) {
    const a = contour[i], b = contour[(i + 1) % n];
    area += a.x * b.y - b.x * a.y;
  }
  const sign = area > 0 ? 1 : -1;
  const maxT = Math.max(2, Math.round(lipW * 0.045));
  const r = Math.max(2, Math.round(lipW * 0.025));
  const scores = new Float32Array(2 * maxT + 1);
  const raw = new Float32Array(n), conf = new Float32Array(n), normals = [];

  for (let i = 0; i < n; i++) {
    const a = contour[(i - 2 + n) % n], b = contour[(i + 2) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (sign * (b.y - a.y)) / len, ny = (-sign * (b.x - a.x)) / len; // dışa doğru
    normals.push([nx, ny]);
    let best = -Infinity, bestIdx = maxT, bestEdge = 0;
    for (let t = -maxT; t <= maxT; t++) {
      let inside = 0, outside = 0;
      for (let k = 1; k <= r; k++) {
        inside += sample(prob, w, h, contour[i].x + nx * (t - k + 0.5), contour[i].y + ny * (t - k + 0.5));
        outside += sample(prob, w, h, contour[i].x + nx * (t + k - 0.5), contour[i].y + ny * (t + k - 0.5));
      }
      const edge = (inside - outside) / r;
      const score = edge - 0.12 * (t / maxT) ** 2;
      const idx = t + maxT;
      scores[idx] = score;
      if (score > best) { best = score; bestIdx = idx; bestEdge = edge; }
    }
    // Parabolik alt-piksel tepe noktası uyumu (t-1, t, t+1)
    let subT = bestIdx - maxT;
    if (bestIdx > 0 && bestIdx < scores.length - 1) {
      const sPrev = scores[bestIdx - 1];
      const sCurr = scores[bestIdx];
      const sNext = scores[bestIdx + 1];
      const denom = sPrev - 2 * sCurr + sNext;
      if (denom < -1e-6) {
        subT += clamp((0.5 * (sPrev - sNext)) / denom, -0.5, 0.5);
      }
    }
    conf[i] = clamp((bestEdge - 0.3) / 0.4, 0, 1);
    raw[i] = subT * conf[i];
  }

  // Aykırı değerleri at (medyan), sonra yumuşat
  const at = (arr, i) => arr[(i + n) % n];
  const med = new Float32Array(n), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const v = [];
    for (let k = -per; k <= per; k++) v.push(at(raw, i + k));
    med[i] = v.sort((p, q) => p - q)[per];
  }
  const half = n / 2; // köşeler: 0 ve n/2
  for (let i = 0; i < n; i++) {
    let s = 0, ws = 0;
    for (let k = -per; k <= per; k++) { const g = per + 1 - Math.abs(k); s += at(med, i + k) * g; ws += g; }
    const cornerDist = Math.min(i, n - i, Math.abs(i - half));
    out[i] = (s / ws) * reliability * clamp(cornerDist / (per * 1.5), 0, 1);
  }
  return { offsets: out, normals, confidence: conf };
}
