// Nokta düzeltici: her kontur noktasının normali boyunca modelin "dudak -> cilt" geçişini arar.
import { clamp } from './geometry.js';

function sample(p, w, h, x, y) {
  const xi = clamp(Math.round(x - 0.5), 0, w - 1), yi = clamp(Math.round(y - 0.5), 0, h - 1);
  return p[yi * w + xi];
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
  const raw = new Float32Array(n), conf = new Float32Array(n), normals = [];

  for (let i = 0; i < n; i++) {
    const a = contour[(i - 2 + n) % n], b = contour[(i + 2) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (sign * (b.y - a.y)) / len, ny = (-sign * (b.x - a.x)) / len; // dışa doğru
    normals.push([nx, ny]);
    let best = -Infinity, bestT = 0, bestEdge = 0;
    for (let t = -maxT; t <= maxT; t++) {
      let inside = 0, outside = 0;
      for (let k = 1; k <= r; k++) {
        inside += sample(prob, w, h, contour[i].x + nx * (t - k + 0.5), contour[i].y + ny * (t - k + 0.5));
        outside += sample(prob, w, h, contour[i].x + nx * (t + k - 0.5), contour[i].y + ny * (t + k - 0.5));
      }
      const edge = (inside - outside) / r;
      const score = edge - 0.12 * (t / maxT) ** 2;
      if (score > best) { best = score; bestT = t; bestEdge = edge; }
    }
    conf[i] = clamp((bestEdge - 0.3) / 0.4, 0, 1);
    raw[i] = bestT * conf[i];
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
