// Mini yapay zeka: kullanıcının KENDİ karesinden "dudak mı, cilt mi" öğrenen lojistik regresyon.
// Hazır veri seti veya ağırlık yok. Etiketler geometriden gelir, bu yüzden yalnız küçük hataları düzeltebilir.
import { clamp } from './geometry.js';

const F = 7;
function features(lab, i, out, o) {
  const L = lab[i * 3], a = lab[i * 3 + 1] * 10, b = lab[i * 3 + 2] * 10;
  out[o] = a; out[o + 1] = b; out[o + 2] = L; out[o + 3] = a * a; out[o + 4] = b * b; out[o + 5] = a * b; out[o + 6] = L * L;
}

export function trainPixelModel(lab, positives, negatives, { maxPerClass = 300, iterations = 120, rate = 0.5, l2 = 0.002 } = {}) {
  if (positives.length < 40 || negatives.length < 40) return null;
  const pick = (arr) => {
    const step = Math.max(1, arr.length / maxPerClass), out = [];
    for (let k = 0; k < arr.length; k += step) out.push(arr[Math.floor(k)]);
    return out;
  };
  const pos = pick(positives), neg = pick(negatives);
  const n = pos.length + neg.length;
  const X = new Float64Array(n * F), y = new Uint8Array(n), sw = new Float64Array(n);
  [...pos, ...neg].forEach((idx, s) => {
    features(lab, idx, X, s * F);
    y[s] = s < pos.length ? 1 : 0;
    sw[s] = 0.5 / (s < pos.length ? pos.length : neg.length);
  });
  const mean = new Float64Array(F), std = new Float64Array(F);
  for (let s = 0; s < n; s++) for (let j = 0; j < F; j++) mean[j] += X[s * F + j] / n;
  for (let s = 0; s < n; s++) for (let j = 0; j < F; j++) std[j] += (X[s * F + j] - mean[j]) ** 2 / n;
  for (let j = 0; j < F; j++) std[j] = Math.sqrt(std[j]) || 1;
  for (let s = 0; s < n; s++) for (let j = 0; j < F; j++) X[s * F + j] = (X[s * F + j] - mean[j]) / std[j];

  const w = new Float64Array(F);
  let bias = 0;
  const g = new Float64Array(F);
  for (let it = 0; it < iterations; it++) {
    g.fill(0);
    let gb = 0;
    for (let s = 0; s < n; s++) {
      let z = bias;
      for (let j = 0; j < F; j++) z += w[j] * X[s * F + j];
      const e = (1 / (1 + Math.exp(-z)) - y[s]) * sw[s];
      for (let j = 0; j < F; j++) g[j] += e * X[s * F + j];
      gb += e;
    }
    for (let j = 0; j < F; j++) w[j] -= rate * 2 * (g[j] + l2 * w[j]);
    bias -= rate * 2 * gb;
  }
  let tp = 0, tn = 0;
  for (let s = 0; s < n; s++) {
    let z = bias;
    for (let j = 0; j < F; j++) z += w[j] * X[s * F + j];
    if (y[s] && z > 0) tp++;
    if (!y[s] && z <= 0) tn++;
  }
  const accuracy = 0.5 * (tp / pos.length + tn / neg.length);
  return { w, bias, mean, std, accuracy, reliability: clamp((accuracy - 0.68) / 0.22, 0, 1) };
}

export function predict(model, lab, count, region) {
  const p = new Float32Array(count), x = new Float64Array(F);
  for (let i = 0; i < count; i++) {
    if (region && region[i] <= 0.001) continue;
    features(lab, i, x, 0);
    let z = model.bias;
    for (let j = 0; j < F; j++) z += model.w[j] * ((x[j] - model.mean[j]) / model.std[j]);
    p[i] = 1 / (1 + Math.exp(-z));
  }
  return p;
}
