// Gerçek Zamanlı Işık Sondası (M7):
// Cilt halkasından (patlamış ve karanlık pikselleri atarak) sınırlı ortam ışığı rengi (tint)
// ve 3B baskın ışık yönünü L = (Lx, Ly, Lz) tahmin eder.
import { clamp } from './geometry.js';

export class LightEstimator {
  constructor(ema = 0.22) {
    this.ema = ema;
    this.reset();
  }

  reset() {
    this.state = null;
  }

  update(lin, Y, skinSamples, w, h, cx, cy) {
    if (!skinSamples || skinSamples.length < 16) return this.get();

    let sumR = 0;
    let sumG = 0;
    let sumB = 0;
    let sumY = 0;
    let validCount = 0;

    // Patlamış (Y > 0.88) ve çok karanlık (Y < 0.04) pikselleri hariç tut
    const ys = [];
    for (let k = 0; k < skinSamples.length; k++) {
      const idx = skinSamples[k];
      const yVal = Y[idx];
      if (yVal < 0.04 || yVal > 0.88) continue;
      sumR += lin[idx * 3];
      sumG += lin[idx * 3 + 1];
      sumB += lin[idx * 3 + 2];
      sumY += yVal;
      ys.push(yVal);
      validCount++;
    }

    if (validCount < 12) return this.get();

    const meanR = sumR / validCount;
    const meanG = sumG / validCount;
    const meanB = sumB / validCount;
    const meanY = sumY / validCount;

    // Cilt alt tonunu ortam ışığı sanmamak için nötr insan cildi doğrusal yansıtıcılık oranıyla normalize et
    const estR = meanR / 1.35;
    const estG = meanG / 0.95;
    const estB = meanB / 0.70;
    const estAvg = (estR + estG + estB) / 3 || 0.2;

    // Sınırlı ortam ışığı rengi (tint ∈ [0.82, 1.18])
    const rawTint = [
      clamp(0.75 + 0.25 * (estR / estAvg), 0.82, 1.18),
      clamp(0.75 + 0.25 * (estG / estAvg), 0.82, 1.18),
      clamp(0.75 + 0.25 * (estB / estAvg), 0.82, 1.18),
    ];

    // Cilt halkası parlaklık gradyanından 3B ışık yönü L = (Lx, Ly, Lz)
    let gx = 0;
    let gy = 0;
    let wSum = 0;
    const invW = 1 / Math.max(1, w * 0.5);
    const invH = 1 / Math.max(1, h * 0.5);

    for (let k = 0; k < skinSamples.length; k++) {
      const idx = skinSamples[k];
      const yVal = Y[idx];
      if (yVal < 0.04 || yVal > 0.88) continue;
      const x = (idx % w) + 0.5;
      const y = Math.floor(idx / w) + 0.5;
      const dx = (x - cx) * invW;
      const dy = (y - cy) * invH;
      const diff = yVal - meanY;
      gx += diff * dx;
      gy += diff * dy;
      wSum += dx * dx + dy * dy;
    }

    const scaleDir = wSum > 1e-4 ? 2.6 / Math.max(0.05, meanY * wSum) : 0;
    const rawLx = clamp(gx * scaleDir, -0.78, 0.78);
    const rawLy = clamp(gy * scaleDir - 0.18, -0.78, 0.65); // doğal üst-ön hafif eğilim
    const rawLz = Math.sqrt(Math.max(0.2, 1 - rawLx * rawLx - rawLy * rawLy));
    const len = Math.hypot(rawLx, rawLy, rawLz) || 1;
    const rawDir = [rawLx / len, rawLy / len, rawLz / len];

    ys.sort((a, b) => a - b);
    const skinY = ys[Math.floor((ys.length - 1) * 0.5)] || 0.22;

    if (!this.state) {
      this.state = { tint: rawTint, dir: rawDir, skinY };
    } else {
      const a = this.ema;
      this.state.tint = this.state.tint.map((v, i) => v + a * (rawTint[i] - v));
      const dx = this.state.dir[0] + a * (rawDir[0] - this.state.dir[0]);
      const dy = this.state.dir[1] + a * (rawDir[1] - this.state.dir[1]);
      const dz = this.state.dir[2] + a * (rawDir[2] - this.state.dir[2]);
      const dLen = Math.hypot(dx, dy, dz) || 1;
      this.state.dir = [dx / dLen, dy / dLen, dz / dLen];
      this.state.skinY = this.state.skinY + a * (skinY - this.state.skinY);
    }

    return this.state;
  }

  get() {
    return (
      this.state || {
        tint: [1, 1, 1],
        dir: [0, -0.25, 0.968],
        skinY: 0.24,
      }
    );
  }
}
