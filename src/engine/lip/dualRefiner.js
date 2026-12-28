// Çift Kontur Alt-Piksel Nokta Düzeltici:
// 1) Dış kontur: Vermilion (dudak -> cilt) sınırını normal boyunca parabolik alt-piksel hassasiyetle bulur.
//    Cupid's bow (üst dudak ortası, indeks 4..6) keskinliğini korumak için dar pencereyle yumuşatır.
// 2) İç kontur: Ağız açıkken dudak -> diş/ağız boşluğu sınırını ayrı olarak kilitler.
import { clamp } from './geometry.js';

function sampleBilinear(arr, w, h, x, y) {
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
  const top = arr[i00] + (arr[i10] - arr[i00]) * tx;
  const bot = arr[i01] + (arr[i11] - arr[i01]) * tx;
  return top + (bot - top) * ty;
}

function polygonWindingSign(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a.x * b.y - b.x * a.y;
  }
  return area > 0 ? 1 : -1;
}

export function refineOuterContour(
  contour,
  lipProb,
  w,
  h,
  lipW,
  reliability,
  per,
  { searchRatio = 0.048, sampleRatio = 0.024, yawDeg = 0, yawSign = 0 } = {}
) {
  const n = contour.length;
  const sign = polygonWindingSign(contour);
  const maxT = Math.max(2, Math.round(lipW * searchRatio));
  const r = Math.max(2, Math.round(lipW * sampleRatio));
  const scores = new Float32Array(2 * maxT + 1);
  const raw = new Float32Array(n);
  const conf = new Float32Array(n);
  const normals = new Array(n);

  // 35° üzeri kafa dönüşünde uzak dudak köşesindeki düzeltme kademeli kapatılır
  const yawAtten = 1 - clamp((Math.abs(yawDeg) - 32) / 18, 0, 1);

  for (let i = 0; i < n; i++) {
    const a = contour[(i - 2 + n) % n];
    const b = contour[(i + 2) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = (sign * (b.y - a.y)) / len;
    const ny = (-sign * (b.x - a.x)) / len; // Dışa doğru normal
    normals[i] = [nx, ny];

    let best = -Infinity;
    let bestIdx = maxT;
    let bestEdge = 0;

    for (let t = -maxT; t <= maxT; t++) {
      let inside = 0;
      let outside = 0;
      for (let k = 1; k <= r; k++) {
        inside += sampleBilinear(lipProb, w, h, contour[i].x + nx * (t - k + 0.5), contour[i].y + ny * (t - k + 0.5));
        outside += sampleBilinear(lipProb, w, h, contour[i].x + nx * (t + k - 0.5), contour[i].y + ny * (t + k - 0.5));
      }
      const edge = (inside - outside) / r;
      const sc = edge - 0.11 * (t / maxT) ** 2;
      const idx = t + maxT;
      scores[idx] = sc;
      if (sc > best) {
        best = sc;
        bestIdx = idx;
        bestEdge = edge;
      }
    }

    // Parabolik alt-piksel tepe noktası uyumu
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

    conf[i] = clamp((bestEdge - 0.28) / 0.42, 0, 1);
    raw[i] = subT * conf[i];
  }

  // Aykırı değerleri temizle (Cupid's bow: 4*per..6*per civarında dar medyan pencere)
  const at = (arr, i) => arr[(i + n) % n];
  const med = new Float32Array(n);
  const out = new Float32Array(n);
  const half = n / 2;
  const cupidStart = 4 * per;
  const cupidEnd = 6 * per;

  for (let i = 0; i < n; i++) {
    const isCupid = i >= cupidStart && i <= cupidEnd;
    const rad = isCupid ? Math.max(1, Math.floor(per / 3)) : Math.max(2, Math.floor(per * 0.8));
    const vals = [];
    for (let k = -rad; k <= rad; k++) vals.push(at(raw, i + k));
    vals.sort((p, q) => p - q);
    med[i] = vals[rad];
  }

  for (let i = 0; i < n; i++) {
    const isCupid = i >= cupidStart && i <= cupidEnd;
    const rad = isCupid ? Math.max(1, Math.floor(per / 3)) : per;
    let s = 0;
    let ws = 0;
    for (let k = -rad; k <= rad; k++) {
      const g = rad + 1 - Math.abs(k);
      s += at(med, i + k) * g;
      ws += g;
    }
    const cornerDist = Math.min(i, n - i, Math.abs(i - half));
    const cornerWeight = clamp(cornerDist / (per * 1.4), 0, 1);
    // Baş yana döndüğünde kameradan uzaklaşan köşedeki kaymayı söndür
    const isLeftHalf = i < per * 3 || i > n - per * 3;
    const isRightHalf = Math.abs(i - half) < per * 3;
    const sideAtten =
      (yawSign < 0 && isLeftHalf) || (yawSign > 0 && isRightHalf) ? yawAtten : 1;

    out[i] = (s / ws) * reliability * cornerWeight * sideAtten;
  }

  return { offsets: out, normals, confidence: conf };
}

// İç kontur düzeltici: ağız açıkken dudak dokusu ile diş/ağız boşluğu sınırını hizalar
export function refineInnerContour(
  innerContour,
  lipProb,
  intProb,
  w,
  h,
  lipW,
  reliability,
  openFactor,
  per,
  { searchRatio = 0.032, sampleRatio = 0.02 } = {}
) {
  const n = innerContour.length;
  const sign = polygonWindingSign(innerContour);
  const maxT = Math.max(2, Math.round(lipW * searchRatio));
  const r = Math.max(2, Math.round(lipW * sampleRatio));
  const scores = new Float32Array(2 * maxT + 1);
  const raw = new Float32Array(n);
  const normals = new Array(n);

  const lipScoreAt = (x, y) =>
    sampleBilinear(lipProb, w, h, x, y) - 0.65 * sampleBilinear(intProb, w, h, x, y);

  for (let i = 0; i < n; i++) {
    const a = innerContour[(i - 2 + n) % n];
    const b = innerContour[(i + 2) % n];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    // Dışa doğru normal: iç poligonun DIŞI = dudak dokusu, İÇİ = diş/ağız boşluğu
    const nx = (sign * (b.y - a.y)) / len;
    const ny = (-sign * (b.x - a.x)) / len;
    normals[i] = [nx, ny];

    let best = -Infinity;
    let bestIdx = maxT;
    let bestEdge = 0;

    for (let t = -maxT; t <= maxT; t++) {
      let insideMouth = 0;
      let outsideLip = 0;
      for (let k = 1; k <= r; k++) {
        insideMouth += lipScoreAt(innerContour[i].x + nx * (t - k + 0.5), innerContour[i].y + ny * (t - k + 0.5));
        outsideLip += lipScoreAt(innerContour[i].x + nx * (t + k - 0.5), innerContour[i].y + ny * (t + k - 0.5));
      }
      const edge = (outsideLip - insideMouth) / r;
      const sc = edge - 0.16 * (t / maxT) ** 2;
      const idx = t + maxT;
      scores[idx] = sc;
      if (sc > best) {
        best = sc;
        bestIdx = idx;
        bestEdge = edge;
      }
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
    const c = clamp((bestEdge - 0.25) / 0.45, 0, 1);
    raw[i] = subT * c;
  }

  const at = (arr, i) => arr[(i + n) % n];
  const out = new Float32Array(n);
  const half = n / 2;
  const rad = Math.max(2, Math.floor(per * 0.75));
  for (let i = 0; i < n; i++) {
    let s = 0;
    let ws = 0;
    for (let k = -rad; k <= rad; k++) {
      const g = rad + 1 - Math.abs(k);
      s += at(raw, i + k) * g;
      ws += g;
    }
    const cornerDist = Math.min(i, n - i, Math.abs(i - half));
    out[i] = (s / ws) * reliability * openFactor * clamp(cornerDist / (per * 1.5), 0, 1);
  }

  return { offsets: out, normals };
}
