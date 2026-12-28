export const LIP_ENGINE_CONFIG = {
  maxRoiWidth: 360,
  splinePerSegment: 6,
  aiUpdateInterval: 12,
  aiModelEma: 0.25,
  lightUpdateInterval: 8,
  statsEma: 0.1,
  outerProbPullback: 0.25,
  interiorProbPullback: 0.78,
  yawFadeStartDeg: 30,
  yawFadeEndDeg: 52,
  trackingGraceMs: 180,
  guidedFilter: {
    radiusRatio: 0.022, // lipW oranında (min 2, max 6 px)
    eps: 0.0045,
    subsample: 2, // He & Sun Fast Guided Filter (w >= 160 iken s=2 -> ~3-4x hızlı)
  },
  antiSticker: {
    chromaSaturationKeep: 0.85, // %15 hafif doygunluk sıkıştırması (webcam gamutu)
    skinResidualMix: 0.15,      // kameranın doğal renk/gürültü salınımını %15 koru
    cornerMinOpacity: 0.42,     // ağız köşelerine doğru incelme tabanı
    defaultCurveCap: 0.62,      // varsayılan kaydırıcıda doğal opaklık
  },
  refiner: {
    outerSearchRatio: 0.048,
    innerSearchRatio: 0.032,
    sampleRadiusRatio: 0.024,
    temporalEma: 0.16,
    offsetDeadbandPx: 0.35,
  },
  finishes: {
    mat: {
      coverage: 0.84,
      gamma: 1.0,
      spec: 0.2,
      realSpec: 0.12,
      glossPower: 0.04,
      shininess: 14,
      matteSuppress: 0.85,
      detailPreserve: 1.0,
    },
    saten: {
      coverage: 0.78,
      gamma: 1.02,
      spec: 0.8,
      realSpec: 0.72,
      glossPower: 0.22,
      shininess: 26,
      matteSuppress: 0.25,
      detailPreserve: 0.95,
    },
    parlak: {
      coverage: 0.66,
      gamma: 1.08,
      spec: 1.6,
      realSpec: 1.35,
      glossPower: 0.52,
      shininess: 54,
      matteSuppress: 0.0,
      detailPreserve: 0.88,
    },
    parlatici: {
      coverage: 0.36,
      gamma: 1.05,
      spec: 1.7,
      realSpec: 1.55,
      glossPower: 0.68,
      shininess: 72,
      matteSuppress: 0.0,
      detailPreserve: 0.85,
    },
  },
};
