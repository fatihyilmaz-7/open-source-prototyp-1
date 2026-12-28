// 10 Özellikli, 3 Sınıflı (0=Cilt, 1=Dudak, 2=Ağız İçi/Diş) Çevrimiçi Mini-AI
// Warm-start Softmax lojistik regresyonu; harici ağırlık veya veri seti kullanmaz.
import { clamp } from './geometry.js';

const F = 10;
const C = 3;

// OKLab kromatik (a, b) yerel kenar gradyanı (sıfır tahsisatlı, havuz tamponuna yazar)
export function computeChromaGradient(lab, w, h, outGrad) {
  outGrad.fill(0);
  for (let y = 1; y < h - 1; y++) {
    const row = y * w;
    for (let x = 1; x < w - 1; x++) {
      const i = row + x;
      const l = (i - 1) * 3;
      const r = (i + 1) * 3;
      const u = (i - w) * 3;
      const d = (i + w) * 3;
      const dax = lab[r + 1] - lab[l + 1];
      const day = lab[d + 1] - lab[u + 1];
      const dbx = lab[r + 2] - lab[l + 2];
      const dby = lab[d + 2] - lab[u + 2];
      outGrad[i] = Math.hypot(dax, day, dbx, dby) * 10;
    }
  }
  return outGrad;
}

function extractFeatures(lab, grad, i, out, offset) {
  const L = lab[i * 3];
  const a = lab[i * 3 + 1] * 10;
  const b = lab[i * 3 + 2] * 10;
  const chroma = Math.hypot(a, b);
  const g = grad ? grad[i] : 0;
  out[offset] = L;
  out[offset + 1] = a;
  out[offset + 2] = b;
  out[offset + 3] = chroma;
  out[offset + 4] = a * a;
  out[offset + 5] = b * b;
  out[offset + 6] = a * b;
  out[offset + 7] = L * L;
  out[offset + 8] = L * a;
  out[offset + 9] = g;
}

function subsampleDeterministic(arr, maxCount) {
  if (arr.length <= maxCount) return arr;
  const step = arr.length / maxCount;
  const out = [];
  for (let k = 0; k < maxCount; k++) {
    out.push(arr[Math.floor(k * step)]);
  }
  return out;
}

export class MiniLipAI {
  constructor() {
    this.W = new Float64Array(C * F);
    this.B = new Float64Array(C);
    this.mean = new Float64Array(F);
    this.std = new Float64Array(F);
    this.prevW = new Float64Array(C * F);
    this.prevB = new Float64Array(C);
    this.prevMean = new Float64Array(F);
    this.prevStd = new Float64Array(F);
    this.gradW = new Float64Array(C * F);
    this.gradB = new Float64Array(C);
    this.featTmp = new Float64Array(F);
    this.reset();
  }

  reset() {
    this.W.fill(0);
    this.B.fill(0);
    this.mean.fill(0);
    this.std.fill(1);
    this.prevW.fill(0);
    this.prevB.fill(0);
    this.prevMean.fill(0);
    this.prevStd.fill(1);
    this.initialized = false;
    this.hasInteriorTrained = false;
    this.accuracy = 0;
    this.reliability = 0;
  }

  train(
    lab,
    grad,
    { skin = [], lip = [], interior = [] },
    { maxPerClass = 260, l2 = 0.0025, modelEma = 0.25 } = {}
  ) {
    if (lip.length < 35 || skin.length < 35) {
      return false;
    }

    const skinPick = subsampleDeterministic(skin, maxPerClass);
    const lipPick = subsampleDeterministic(lip, maxPerClass);
    const hasInterior = interior.length >= 16;
    const intPick = hasInterior ? subsampleDeterministic(interior, maxPerClass) : [];

    const n = skinPick.length + lipPick.length + intPick.length;
    const activeClasses = hasInterior ? 3 : 2;

    const X = new Float64Array(n * F);
    const y = new Uint8Array(n);
    const sw = new Float64Array(n);

    let cursor = 0;
    const pushClass = (arr, clsId) => {
      const weight = 1 / (activeClasses * arr.length);
      for (let k = 0; k < arr.length; k++) {
        extractFeatures(lab, grad, arr[k], X, cursor * F);
        y[cursor] = clsId;
        sw[cursor] = weight;
        cursor++;
      }
    };
    pushClass(skinPick, 0);
    pushClass(lipPick, 1);
    if (hasInterior) pushClass(intPick, 2);

    // Özellik standartlaştırma
    const batchMean = new Float64Array(F);
    const batchStd = new Float64Array(F);
    for (let s = 0; s < n; s++) {
      const base = s * F;
      for (let j = 0; j < F; j++) batchMean[j] += X[base + j] / n;
    }
    for (let s = 0; s < n; s++) {
      const base = s * F;
      for (let j = 0; j < F; j++) {
        const d = X[base + j] - batchMean[j];
        batchStd[j] += (d * d) / n;
      }
    }
    for (let j = 0; j < F; j++) batchStd[j] = Math.sqrt(batchStd[j]) || 1;

    // Warm-start + 0.25 EMA harmanlama: ardışık eğitimlerde karar sınırının sıçramasını önler
    const isWarm = this.initialized && this.hasInteriorTrained === hasInterior;
    const prevAccuracy = this.accuracy;
    const prevReliability = this.reliability;
    if (!isWarm) {
      this.W.fill(0);
      this.B.fill(0);
      if (!hasInterior) this.B[2] = -8;
      this.mean.set(batchMean);
      this.std.set(batchStd);
    } else {
      this.prevW.set(this.W);
      this.prevB.set(this.B);
      this.prevMean.set(this.mean);
      this.prevStd.set(this.std);
      for (let j = 0; j < F; j++) {
        this.mean[j] = this.prevMean[j] + modelEma * (batchMean[j] - this.prevMean[j]);
        this.std[j] = this.prevStd[j] + modelEma * (batchStd[j] - this.prevStd[j]) || 1;
      }
    }

    for (let s = 0; s < n; s++) {
      const base = s * F;
      for (let j = 0; j < F; j++) {
        X[base + j] = (X[base + j] - this.mean[j]) / this.std[j];
      }
    }

    const iterations = isWarm ? 45 : 90;
    const rate = isWarm ? 0.35 : 0.6;
    const W = this.W;
    const B = this.B;
    const gradW = this.gradW;
    const gradB = this.gradB;

    for (let it = 0; it < iterations; it++) {
      gradW.fill(0);
      gradB.fill(0);

      for (let s = 0; s < n; s++) {
        const base = s * F;
        let z0 = B[0];
        let z1 = B[1];
        let z2 = hasInterior ? B[2] : -30;
        for (let j = 0; j < F; j++) {
          const xj = X[base + j];
          z0 += W[j] * xj;
          z1 += W[F + j] * xj;
          if (hasInterior) z2 += W[2 * F + j] * xj;
        }
        const m = hasInterior ? Math.max(z0, z1, z2) : Math.max(z0, z1);
        const e0 = Math.exp(z0 - m);
        const e1 = Math.exp(z1 - m);
        const e2 = hasInterior ? Math.exp(z2 - m) : 0;
        const invSum = 1 / (e0 + e1 + e2);
        const wSample = sw[s];
        const cls = y[s];

        const d0 = (e0 * invSum - (cls === 0 ? 1 : 0)) * wSample;
        const d1 = (e1 * invSum - (cls === 1 ? 1 : 0)) * wSample;
        const d2 = hasInterior ? (e2 * invSum - (cls === 2 ? 1 : 0)) * wSample : 0;

        gradB[0] += d0;
        gradB[1] += d1;
        if (hasInterior) gradB[2] += d2;

        for (let j = 0; j < F; j++) {
          const xj = X[base + j];
          gradW[j] += d0 * xj;
          gradW[F + j] += d1 * xj;
          if (hasInterior) gradW[2 * F + j] += d2 * xj;
        }
      }

      const step = rate * activeClasses;
      for (let c = 0; c < activeClasses; c++) {
        const cOff = c * F;
        B[c] -= step * gradB[c];
        for (let j = 0; j < F; j++) {
          W[cOff + j] -= step * (gradW[cOff + j] + l2 * W[cOff + j]);
        }
      }
      if (!hasInterior) {
        B[2] = -8;
      }
    }

    // Yeni ağırlıkları ve bias'ı önceki modelle 0.25 EMA ile harmanla
    if (isWarm) {
      for (let k = 0; k < W.length; k++) {
        W[k] = this.prevW[k] + modelEma * (W[k] - this.prevW[k]);
      }
      for (let c = 0; c < B.length; c++) {
        B[c] = this.prevB[c] + modelEma * (B[c] - this.prevB[c]);
      }
      if (!hasInterior) B[2] = -8;
    }

    // Dengeli doğruluk (skin & lip; varsa interior dahil)
    const correct = [0, 0, 0];
    const totals = [skinPick.length, lipPick.length, intPick.length];
    for (let s = 0; s < n; s++) {
      const base = s * F;
      let z0 = B[0];
      let z1 = B[1];
      let z2 = hasInterior ? B[2] : -30;
      for (let j = 0; j < F; j++) {
        const xj = X[base + j];
        z0 += W[j] * xj;
        z1 += W[F + j] * xj;
        if (hasInterior) z2 += W[2 * F + j] * xj;
      }
      let pred = z1 >= z0 ? 1 : 0;
      if (hasInterior && z2 > (pred === 1 ? z1 : z0)) pred = 2;
      if (pred === y[s]) correct[y[s]]++;
    }

    // Güven hesabı dudak-cilt ayrımını merkez alır; ağız içi de varsa 3-sınıf ortalaması kullanılır
    let accSum = correct[0] / totals[0] + correct[1] / totals[1];
    if (hasInterior) accSum += correct[2] / totals[2];
    const newAccuracy = accSum / activeClasses;
    const newReliability = clamp((newAccuracy - 0.66) / 0.24, 0, 1);

    this.accuracy = isWarm ? prevAccuracy + modelEma * (newAccuracy - prevAccuracy) : newAccuracy;
    this.reliability = isWarm
      ? prevReliability + modelEma * (newReliability - prevReliability)
      : newReliability;
    this.initialized = true;
    this.hasInteriorTrained = hasInterior;
    return true;
  }

  predictLipProb(lab, grad, count, region, lipProbOut, intProbOut, hasInterior) {
    lipProbOut.fill(0);
    intProbOut.fill(0);
    if (!this.initialized) return;

    const W = this.W;
    const B = this.B;
    const mean = this.mean;
    const std = this.std;
    const x = this.featTmp;
    const useInterior = hasInterior && this.hasInteriorTrained;

    for (let i = 0; i < count; i++) {
      if (region && region[i] <= 0.001) continue;
      extractFeatures(lab, grad, i, x, 0);
      let z0 = B[0];
      let z1 = B[1];
      let z2 = useInterior ? B[2] : -30;
      for (let j = 0; j < F; j++) {
        const xn = (x[j] - mean[j]) / std[j];
        z0 += W[j] * xn;
        z1 += W[F + j] * xn;
        if (useInterior) z2 += W[2 * F + j] * xn;
      }
      const m = useInterior ? Math.max(z0, z1, z2) : Math.max(z0, z1);
      const e0 = Math.exp(z0 - m);
      const e1 = Math.exp(z1 - m);
      const e2 = useInterior ? Math.exp(z2 - m) : 0;
      const invSum = 1 / (e0 + e1 + e2);
      lipProbOut[i] = e1 * invSum;
      intProbOut[i] = useInterior ? e2 * invSum : 0;
    }
  }
}
