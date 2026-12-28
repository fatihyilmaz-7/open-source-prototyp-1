import { LIP_ENGINE_CONFIG } from './config.js';
import { LipBufferPool } from './bufferPool.js';
import { splineLoop, rasterize, boxBlur, clamp, smoothstep } from './geometry.js';
import { S2L, lum, oklab } from './color.js';
import { MiniLipAI, computeChromaGradient } from './miniLipAI.js';
import { refineOuterContour, refineInnerContour } from './dualRefiner.js';
import { guidedFilterMask } from './guidedFilter.js';
import { LightEstimator } from './lightEstimator.js';
import { renderPbrLips } from './pbrLipRenderer.js';
import { OneEuro } from './oneEuro.js';

export const FINISH = LIP_ENGINE_CONFIG.finishes;

const percentile = (sorted, p) => sorted[Math.floor((sorted.length - 1) * p)] ?? 0;

export class LipEngine {
  constructor(config = LIP_ENGINE_CONFIG) {
    this.config = config;
    this.pool = new LipBufferPool();
    this.ai = new MiniLipAI();
    this.light = new LightEstimator();
    this.reset();
  }

  reset() {
    this.filters = null;
    this.outerOffsets = null;
    this.innerOffsets = null;
    this.stats = null;
    this.frame = 0;
    this.lastTime = null;
    this.lastCenter = null;
    this.debug = null;
    this.ai.reset();
    this.light.reset();
  }

  // 40 noktayı (20 dış + 20 iç, piksel) zamana bağlı yumuşatır
  stabilize(points, time, lipW) {
    const cx = (points[0].x + points[10].x) * 0.5;
    const cy = (points[0].y + points[10].y) * 0.5;
    const dt = this.lastTime === null ? 1 / 30 : (time - this.lastTime) / 1000;
    const jumped =
      this.lastCenter && Math.hypot(cx - this.lastCenter.x, cy - this.lastCenter.y) > lipW * 0.5;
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
      jawOpen = 0,
      yawDeg = 0,
      yawSign = 0,
      poseFade = 1,
      outputMode = 'composite', // 'overlay' (canvasAdapter sürekli alfa) | 'composite' (testler)
      configOverride = null,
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
    const {
      lin,
      lab,
      labA,
      Y,
      grad,
      geo,
      hole,
      shape: shapeBuf,
      refinedHole: refinedHoleBuf,
      core,
      wide,
      softEdge,
      lipProb,
      intProb,
      mask,
      maskMap,
      alphaMap,
      blurTmp,
    } = b;

    rasterize(outerDense, w, h, 4, geo);
    rasterize(innerDense, w, h, 4, hole);

    // Ağız açıklığı: geometrik boşluk + MediaPipe jawOpen blendshape hibriti
    const gap = Math.hypot(inner[5].x - inner[15].x, inner[5].y - inner[15].y) / lipW;
    const open = Math.max(smoothstep(0.014, 0.048, gap), smoothstep(0.06, 0.22, jawOpen));

    for (let i = 0; i < count; i++) {
      const r = S2L[rgba[i * 4]];
      const g = S2L[rgba[i * 4 + 1]];
      const bl = S2L[rgba[i * 4 + 2]];
      lin[i * 3] = r;
      lin[i * 3 + 1] = g;
      lin[i * 3 + 2] = bl;
      Y[i] = lum(r, g, bl);
    }

    // Eğitim bölgeleri: iç dudak çekirdeği, dış cilt halkası ve açık ağız içi/diş
    boxBlur(geo, w, h, Math.max(1, Math.round(lipW * 0.025)), blurTmp, core);
    boxBlur(geo, w, h, Math.max(3, Math.round(lipW * 0.11)), blurTmp, wide);

    for (let i = 0; i < count; i++) {
      if (wide[i] <= 0.001) {
        labA[i] = 0;
        continue;
      }
      const c = oklab(lin[i * 3], lin[i * 3 + 1], lin[i * 3 + 2]);
      lab[i * 3] = c[0];
      lab[i * 3 + 1] = c[1];
      lab[i * 3 + 2] = c[2];
      labA[i] = c[1];
    }
    computeChromaGradient(lab, w, h, grad);

    const lipSamples = [];
    const skinSamples = [];
    const interiorSamples = [];
    for (let i = 0; i < count; i++) {
      if (core[i] > 0.96 && hole[i] < 0.02) lipSamples.push(i);
      else if (core[i] < 0.01 && wide[i] > 0.02) skinSamples.push(i);
      else if (open > 0.18 && hole[i] > 0.85) interiorSamples.push(i);
    }
    if (lipSamples.length < 35) return false;

    const hasInterior = interiorSamples.length >= 16;
    if (!this.ai.initialized || this.frame % this.config.aiUpdateInterval === 0) {
      this.ai.train(lab, grad, {
        skin: skinSamples,
        lip: lipSamples,
        interior: interiorSamples,
      });
    }

    const reliability = this.ai.reliability;
    if (this.ai.initialized) {
      this.ai.predictLipProb(lab, grad, count, wide, lipProb, intProb, hasInterior);
    }

    // [M5] Çift Kontur Alt-Piksel Düzeltici (Dış + İç)
    let refinedOuter = outerDense;
    let refinedInner = innerDense;
    const ema = this.config.refiner.temporalEma;

    if (reliability > 0.02) {
      const refO = refineOuterContour(outerDense, lipProb, w, h, lipW, reliability, per, {
        searchRatio: this.config.refiner.outerSearchRatio,
        sampleRatio: this.config.refiner.sampleRadiusRatio,
        yawDeg,
        yawSign,
      });
      if (!this.outerOffsets || this.outerOffsets.length !== refO.offsets.length) {
        this.outerOffsets = Float32Array.from(refO.offsets);
      } else {
        for (let i = 0; i < refO.offsets.length; i++) {
          this.outerOffsets[i] += ema * (refO.offsets[i] - this.outerOffsets[i]);
        }
      }
      refinedOuter = outerDense.map((p, i) => ({
        x: p.x + refO.normals[i][0] * this.outerOffsets[i],
        y: p.y + refO.normals[i][1] * this.outerOffsets[i],
      }));

      if (open > 0.12) {
        const refI = refineInnerContour(
          innerDense,
          lipProb,
          intProb,
          w,
          h,
          lipW,
          reliability,
          open,
          per,
          { searchRatio: this.config.refiner.innerSearchRatio }
        );
        if (!this.innerOffsets || this.innerOffsets.length !== refI.offsets.length) {
          this.innerOffsets = Float32Array.from(refI.offsets);
        } else {
          for (let i = 0; i < refI.offsets.length; i++) {
            this.innerOffsets[i] += ema * (refI.offsets[i] - this.innerOffsets[i]);
          }
        }
        refinedInner = innerDense.map((p, i) => ({
          x: p.x + refI.normals[i][0] * this.innerOffsets[i],
          y: p.y + refI.normals[i][1] * this.innerOffsets[i],
        }));
      }
    }

    const shape = refinedOuter === outerDense ? geo : rasterize(refinedOuter, w, h, 4, shapeBuf);
    const refinedHole =
      refinedInner === innerDense ? hole : rasterize(refinedInner, w, h, 4, refinedHoleBuf);

    // [M6] Kenar Farkındalıklı Maske (Fast Guided Filter + Doğal Yumuşak Geçiş + Köşe İnceltme)
    for (let i = 0; i < count; i++) mask[i] = shape[i] * (1 - refinedHole[i] * open);

    const gfRadius = clamp(Math.round(lipW * this.config.guidedFilter.radiusRatio), 2, 6);
    const gfEps = configOverride?.guidedFilterEps ?? this.config.guidedFilter.eps;
    const gfSub = this.config.guidedFilter.subsample ?? 2;
    const guided = guidedFilterMask(Y, labA, mask, w, h, gfRadius, gfEps, b, this.pool, gfSub);
    boxBlur(mask, w, h, Math.max(2, Math.round(lipW * 0.022)), blurTmp, softEdge);

    maskMap.fill(0);
    alphaMap.fill(0);
    const cl = outer[0];
    const cr = outer[10];
    const midY = (outer[5].y + outer[15].y) * 0.5;
    const botY = outer[15].y;
    const cornerMinOp = this.config.antiSticker?.cornerMinOpacity ?? 0.42;

    for (let i = 0; i < count; i++) {
      if (softEdge[i] <= 0.002 && guided[i] <= 0.002) continue;
      const x = (i % w) + 0.5;
      const y = Math.floor(i / w) + 0.5;
      const cornerDist = Math.min(Math.hypot(x - cl.x, y - cl.y), Math.hypot(x - cr.x, y - cr.y));
      const corner = 1 - smoothstep(0, lipW * 0.22, cornerDist);
      const lowerSoft = 0.45 * smoothstep(midY, botY, y);
      const blendSoft = Math.max(corner * 0.78, lowerSoft);

      const mVal = guided[i] * (1 - blendSoft) + softEdge[i] * blendSoft;

      // Kenarı tekrar keskinleştiren smoothstep(0.15..0.85) KALDIRILDI: doğal yumuşak geçiş
      let m = Math.pow(clamp(mVal, 0, 1), 0.9);

      if (this.ai.initialized && (mVal < 0.95 || (refinedHole[i] > 0.35 && open > 0.06))) {
        const notLipPenalty = 1 - smoothstep(0.15, 0.55, lipProb[i]);
        const interiorCut = hasInterior ? smoothstep(0.35, 0.72, intProb[i]) : 0;
        m *= 1 - 0.78 * reliability * Math.max(notLipPenalty, interiorCut);
      }

      const spatialMask = clamp(m, 0, 1);
      maskMap[i] = spatialMask;

      // Ağız köşelerine doğru doğal opaklık incelmesi (%42 taban)
      const cornerFade = cornerMinOp + (1 - cornerMinOp) * smoothstep(0, lipW * 0.2, cornerDist);
      alphaMap[i] = clamp(spatialMask * cornerFade, 0, 1);
    }

    // [M7] Gerçek Zamanlı Işık Sondası (ortam tint + 3B ışık yönü L) + Doğal Dudak İstatistikleri
    const cx = (outer[0].x + outer[10].x) * 0.5;
    const cy = (outer[5].y + outer[15].y) * 0.5;
    if (!this.light.state || this.frame % this.config.lightUpdateInterval === 0) {
      this.light.update(lin, Y, skinSamples, w, h, cx, cy);
    }

    const lipY = [];
    const mean = [0, 0, 0];
    for (let k = 0; k < lipSamples.length; k++) {
      const idx = lipSamples[k];
      lipY.push(Y[idx]);
      mean[0] += lin[idx * 3];
      mean[1] += lin[idx * 3 + 1];
      mean[2] += lin[idx * 3 + 2];
    }
    lipY.sort((a, bVal) => a - bVal);

    const nowStats = [
      Math.max(0.015, percentile(lipY, 0.5)),
      percentile(lipY, 0.82),
      percentile(lipY, 0.96),
      mean[0] / lipSamples.length,
      mean[1] / lipSamples.length,
      mean[2] / lipSamples.length,
      percentile(lipY, 0.05), // kameranın gerçek gölge/siyah tabanı
    ];
    this.stats = this.stats ? this.stats.map((v, k) => v + 0.3 * (nowStats[k] - v)) : nowStats;

    // [M8] Fiziksel PBR + Anti-Sticker Dudak Render
    const baseFinish = this.config.finishes[finish] || this.config.finishes.saten;
    const finishCfg = configOverride
      ? {
          ...baseFinish,
          coverage: configOverride.coverage ?? baseFinish.coverage,
          glossPower: configOverride.glossPower ?? baseFinish.glossPower,
          detailPreserve: configOverride.detailPreserve ?? baseFinish.detailPreserve,
        }
      : baseFinish;

    const antiStickerCfg = configOverride
      ? {
          ...this.config.antiSticker,
          chromaSaturationKeep:
            configOverride.chromaSaturationKeep ?? this.config.antiSticker.chromaSaturationKeep,
        }
      : this.config.antiSticker;

    renderPbrLips({
      rgba,
      lin,
      Y,
      alphaMap,
      w,
      h,
      outer,
      lipW,
      stats: this.stats,
      light: this.light.get(),
      hexColor,
      finishCfg,
      antiStickerCfg,
      strength,
      poseFade,
      outputMode,
      poolBufs: b,
    });

    this.frame++;
    this.debug = {
      raw: outerDense,
      rawOuter: outerDense,
      contour: refinedOuter,
      rawInner: innerDense,
      innerContour: refinedInner,
      maskMap,
      alphaMap,
      reliability,
      accuracy: this.ai.accuracy,
      gap,
      open,
      yawDeg,
      poseFade,
      light: this.light.get(),
      Ym: this.stats[0],
      p80: this.stats[1],
      p95: this.stats[2],
      blackFloor: this.stats[6],
      lipWidthPx: lipW,
      poolAllocations: this.pool.allocations,
      ms: typeof performance !== 'undefined' ? performance.now() - t0 : 0,
    };
    return true;
  }
}
