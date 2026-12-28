import { LIP_ENGINE_CONFIG } from './config.js';
import { LipBufferPool } from './bufferPool.js';
import { splineLoop, rasterize, boxBlur, clamp, smoothstep } from './geometry.js';
import { S2L, linearToByte, lum, hexToLinear, oklab } from './color.js';
import { trainPixelModel, predict } from './pixelModel.js';
import { refineContour } from './refiner.js';
import { OneEuro } from './oneEuro.js';

export const FINISH = LIP_ENGINE_CONFIG.finishes;

const percentile = (sorted, p) => sorted[Math.floor((sorted.length - 1) * p)] ?? 0;

export class LipEngine {
  constructor(config = LIP_ENGINE_CONFIG) {
    this.config = config;
    this.pool = new LipBufferPool();
    this.reset();
  }

  reset() {
    this.filters = null;
    this.offsets = null;
    this.model = null;
    this.stats = null;
    this.frame = 0;
    this.lastTime = null;
    this.lastCenter = null;
    this.debug = null;
  }

  // 40 noktayı (20 dış + 20 iç, piksel) zamana bağlı yumuşatır
  stabilize(points, time, lipW) {
    const cx = (points[0].x + points[10].x) / 2;
    const cy = (points[0].y + points[10].y) / 2;
    const dt = this.lastTime === null ? 1 / 30 : (time - this.lastTime) / 1000;
    const jumped = this.lastCenter && Math.hypot(cx - this.lastCenter.x, cy - this.lastCenter.y) > lipW * 0.5;
    if (jumped || dt > 0.5) this.reset();
    this.lastTime = time;
    this.lastCenter = { x: cx, y: cy };
    if (!this.filters) this.filters = points.map(() => [new OneEuro(), new OneEuro()]);
    const step = clamp(dt, 1 / 120, 0.2);
    return points.map((p, i) => ({
      x: this.filters[i][0].filter(p.x, step, lipW),
      y: this.filters[i][1].filter(p.y, step, lipW),
    }));
  }

  // rgba: dudak kırpığı (yerinde değiştirilir). outer/inner: kırpık koordinatında 20'şer nokta.
  process(
    rgba,
    w,
    h,
    outer,
    inner,
    {
      hexColor,
      finish = 'saten',
      strength = 1,
      tint = [1, 1, 1],
      jawOpen = 0,
      yawDeg = 0,
      poseFade = 1,
    } = {}
  ) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const count = w * h;
    const lipW = Math.hypot(outer[10].x - outer[0].x, outer[10].y - outer[0].y);
    if (lipW < 16) return false;

    const per = this.config.splinePerSegment;
    const outerDense = splineLoop(outer, per);
    const innerDense = splineLoop(inner, per);

    // Sıfır-GC havuzdan tüm ara dizileri al
    const b = this.pool.acquire(count);
    const { lin, lab, Y, geo, hole, shape: shapeBuf, core, wide, mask, soft1, soft2, alphaMap, blurTmp } = b;

    rasterize(outerDense, w, h, 4, geo);
    rasterize(innerDense, w, h, 4, hole);

    for (let i = 0; i < count; i++) {
      const r = S2L[rgba[i * 4]];
      const g = S2L[rgba[i * 4 + 1]];
      const bl = S2L[rgba[i * 4 + 2]];
      lin[i * 3] = r;
      lin[i * 3 + 1] = g;
      lin[i * 3 + 2] = bl;
      Y[i] = lum(r, g, bl);
    }

    // Eğitim örnekleri: konturun içi = dudak, dış halka = cilt
    boxBlur(geo, w, h, Math.max(1, Math.round(lipW * 0.025)), blurTmp, core);
    boxBlur(geo, w, h, Math.max(3, Math.round(lipW * 0.1)), blurTmp, wide);

    for (let i = 0; i < count; i++) {
      if (wide[i] <= 0.001) continue;
      const c = oklab(lin[i * 3], lin[i * 3 + 1], lin[i * 3 + 2]);
      lab[i * 3] = c[0];
      lab[i * 3 + 1] = c[1];
      lab[i * 3 + 2] = c[2];
    }

    const pos = [];
    const neg = [];
    for (let i = 0; i < count; i++) {
      if (core[i] > 0.97 && hole[i] < 0.01) pos.push(i);
      else if (core[i] < 0.01 && wide[i] > 0.02) neg.push(i);
    }
    if (pos.length < 40) return false;

    if (!this.model || this.frame % this.config.aiUpdateInterval === 0) {
      this.model = trainPixelModel(lab, pos, neg) || this.model;
    }
    const reliability = this.model ? this.model.reliability : 0;
    const prob = this.model ? predict(this.model, lab, count, wide) : null;

    // Konturu düzelt (v1 refiner — Faz 2'de dualRefiner ile değiştirilecek)
    let contour = outerDense;
    const ema = this.config.refiner.temporalEma;
    if (prob && reliability > 0) {
      const ref = refineContour(outerDense, prob, w, h, lipW, reliability, per);
      if (!this.offsets || this.offsets.length !== ref.offsets.length) {
        this.offsets = Float32Array.from(ref.offsets);
      } else {
        for (let i = 0; i < ref.offsets.length; i++) {
          this.offsets[i] += ema * (ref.offsets[i] - this.offsets[i]);
        }
      }
      contour = outerDense.map((p, i) => ({
        x: p.x + ref.normals[i][0] * this.offsets[i],
        y: p.y + ref.normals[i][1] * this.offsets[i],
      }));
    }
    const shape = contour === outerDense ? geo : rasterize(contour, w, h, 4, shapeBuf);

    // Ağız açıklığı: geometrik boşluk + MediaPipe jawOpen blendshape hibriti
    const gap = Math.hypot(inner[5].x - inner[15].x, inner[5].y - inner[15].y) / lipW;
    const open = Math.max(smoothstep(0.015, 0.05, gap), smoothstep(0.06, 0.22, jawOpen));
    for (let i = 0; i < count; i++) mask[i] = shape[i] * (1 - hole[i] * open);
    boxBlur(mask, w, h, Math.max(1, Math.round(lipW * 0.008)), blurTmp, soft1);
    boxBlur(mask, w, h, Math.max(2, Math.round(lipW * 0.024)), blurTmp, soft2);

    // Işık ve doğal dudak istatistikleri
    const lipY = [];
    const skinY = [];
    const mean = [0, 0, 0];
    for (const i of pos) {
      lipY.push(Y[i]);
      mean[0] += lin[i * 3];
      mean[1] += lin[i * 3 + 1];
      mean[2] += lin[i * 3 + 2];
    }
    for (const i of neg) skinY.push(Y[i]);
    lipY.sort((a, bVal) => a - bVal);
    skinY.sort((a, bVal) => a - bVal);
    const now = [
      Math.max(0.01, percentile(lipY, 0.5)),
      percentile(lipY, 0.8),
      percentile(lipY, 0.95),
      mean[0] / pos.length,
      mean[1] / pos.length,
      mean[2] / pos.length,
      percentile(skinY, 0.5) || 0.2,
    ];
    this.stats = this.stats ? this.stats.map((v, k) => v + 0.3 * (now[k] - v)) : now;
    const [Ym, p80, p95, mr, mg, mb, Ys] = this.stats;

    const f = this.config.finishes[finish] || this.config.finishes.saten;
    const exposure = clamp(Math.pow(Ys / 0.25, 0.5), 0.65, 1.15);
    const target = hexToLinear(hexColor).map((v, k) => v * exposure * tint[k]);
    const base = [mr, mg, mb].map((v, k) => v + (target[k] - v) * f.coverage);
    const top = Math.max(1.35, p95 / Ym);

    alphaMap.fill(0);
    const cl = outer[0];
    const cr = outer[10];
    const midY = (outer[5].y + outer[15].y) / 2;
    const botY = outer[15].y;
    const effectiveStrength = strength * poseFade;

    for (let i = 0; i < count; i++) {
      if (soft2[i] <= 0.001) continue;
      const x = (i % w) + 0.5;
      const y = Math.floor(i / w) + 0.5;
      const corner =
        1 -
        smoothstep(
          0,
          lipW * 0.22,
          Math.min(Math.hypot(x - cl.x, y - cl.y), Math.hypot(x - cr.x, y - cr.y))
        );
      const wideness = Math.max(corner, 0.7 * smoothstep(midY, botY, y));
      const blurred = soft1[i] + (soft2[i] - soft1[i]) * wideness;
      let a = smoothstep(0.15, 0.85, blurred);
      if (prob && (blurred < 0.97 || (hole[i] > 0.5 && (gap > 0.008 || open > 0.08)))) {
        a *= 1 - 0.75 * reliability * (1 - smoothstep(0.15, 0.55, prob[i]));
      }
      a *= effectiveStrength;
      if (a <= 0.004) continue;
      alphaMap[i] = a;

      const shade = Math.pow(clamp(Y[i] / Ym, 0.12, top), f.gamma);
      const soften = Y[i] > p80 ? Math.pow(p80 / Y[i], 0.6) : 1;
      const spec = f.spec * Math.max(0, Y[i] - p80);
      for (let k = 0; k < 3; k++) {
        const orig = lin[i * 3 + k];
        const painted = Math.min(1, base[k] * shade * soften + spec * tint[k]);
        rgba[i * 4 + k] = linearToByte(orig + (painted - orig) * a);
      }
    }

    this.frame++;
    this.debug = {
      raw: outerDense,
      rawOuter: outerDense,
      contour,
      alphaMap,
      reliability,
      accuracy: this.model?.accuracy ?? 0,
      gap,
      open,
      yawDeg,
      poseFade,
      Ym,
      p80,
      p95,
      lipWidthPx: lipW,
      poolAllocations: this.pool.allocations,
      ms: typeof performance !== 'undefined' ? performance.now() - t0 : 0,
    };
    return true;
  }
}
