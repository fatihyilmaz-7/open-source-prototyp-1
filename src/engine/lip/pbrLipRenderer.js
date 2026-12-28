// Fiziksel Tabanlı Doğrusal-RGB Dudak Boyama Çekirdeği (M8 + Anti-Sticker):
// - Frekans Ayrımı (yüksek frekanslı dudak çizgileri/kırışıklıkları korunur)
// - Hızlı Kubelka-Munk Pigment + Webcam Gamut Uyumu (%15 hafif doygunluk sıkıştırması)
// - Kameranın gerçek gölge tabanı (blackFloor) + %15 kamera mikro-gürültü/renk salınımı
// - Analitik 3B Dudak Normali + Schlick Fresnel (η=1.45) + 3B Işık Yönlü (L) Parlama
// - Sürekli Alfa ('overlay' modu: canvasAdapter için kesimsiz GPU birleştirme) veya
//   yerinde birleştirme ('composite' modu: saf piksel testleri için).
import { boxBlur, clamp, smoothstep } from './geometry.js';
import { hexToLinear, linearToByte, lum } from './color.js';

export function renderPbrLips({
  rgba,
  lin,
  Y,
  alphaMap,
  w,
  h,
  outer,
  lipW,
  stats,
  light,
  hexColor,
  finishCfg,
  antiStickerCfg,
  strength,
  poseFade,
  outputMode = 'composite', // 'overlay' | 'composite'
  poolBufs = null,
  detailRadius: detailRadiusOverride = null,
}) {
  const count = w * h;
  const [Ym, p80, p95, mr, mg, mb, blackFloor = 0.02] = stats;
  const { tint, dir, skinY } = light;

  const satKeep = antiStickerCfg?.chromaSaturationKeep ?? 0.85;
  const residualMix = antiStickerCfg?.skinResidualMix ?? 0.15;

  // 1. Düşük frekanslı parlaklık -> yüksek frekanslı dudak çizgisi ayrımı (havuz tamponuyla sıfır-GC)
  const detailRadius = detailRadiusOverride ?? Math.max(2, Math.round(lipW * 0.03));
  const baseY = boxBlur(
    Y,
    w,
    h,
    detailRadius,
    poolBufs ? poolBufs.blurTmp : null,
    poolBufs ? poolBufs.baseY : null
  );

  // 2. Sınırlı pozlama + webcam gamutu uyumu (aşırı neonluğu kırar, ortam ışığına oturtur)
  const exposure = clamp(Math.pow(skinY / 0.26, 0.42), 0.62, 1.08);
  const rawHex = hexToLinear(hexColor);
  const hexY = lum(rawHex[0], rawHex[1], rawHex[2]);
  const target = [
    (hexY + (rawHex[0] - hexY) * satKeep) * exposure * tint[0],
    (hexY + (rawHex[1] - hexY) * satKeep) * exposure * tint[1],
    (hexY + (rawHex[2] - hexY) * satKeep) * exposure * tint[2],
  ];

  // Hızlı Kubelka-Munk pigment tabanı
  const cov = finishCfg.coverage;
  const T = 1 - cov;
  const nat = [mr, mg, mb];
  const base = [0, 1, 2].map((k) => {
    const rProd = target[k];
    const rNat = nat[k];
    return rProd * cov + rNat * T * (1 - 0.32 * cov * (1 - clamp(rProd, 0, 1)));
  });

  // 3. Analitik dudak kubbe normali için merkez ve yarıçaplar
  const cx = (outer[0].x + outer[10].x) * 0.5;
  const upperMidY = outer[5].y;
  const lowerMidY = outer[15].y;
  const cy = (upperMidY + lowerMidY) * 0.5;
  const halfW = Math.max(8, lipW * 0.5);
  const halfH = Math.max(4, Math.abs(lowerMidY - upperMidY) * 0.55);

  // Yarım vektör H = normalize(L + V), V = [0, 0, 1]
  const hx = dir[0];
  const hy = dir[1];
  const hz = dir[2] + 1.0;
  const hLen = Math.hypot(hx, hy, hz) || 1;
  const Hx = hx / hLen;
  const Hy = hy / hLen;
  const Hz = hz / hLen;

  const minShade = clamp(blackFloor / Math.max(0.015, Ym), 0.18, 0.45);
  const topShade = Math.max(1.32, p95 / Math.max(0.015, Ym));
  const f0 = 0.034; // η ≈ 1.45 -> F0 = 0.034
  const floorClamp = blackFloor * 0.85;
  const effectiveStrength = strength * poseFade;

  for (let i = 0; i < count; i++) {
    const a = alphaMap[i] * effectiveStrength;
    if (a <= 0.004) {
      alphaMap[i] = 0;
      if (outputMode === 'overlay') rgba[i * 4 + 3] = 0;
      continue;
    }
    alphaMap[i] = a;

    const x = (i % w) + 0.5;
    const y = Math.floor(i / w) + 0.5;

    // Dudak çizgisi/kırışıklık dokusu (yüksek frekans)
    const rawDetail = Y[i] / Math.max(0.015, baseY[i]);
    const detail = 1 + (clamp(rawDetail, 0.65, 1.35) - 1) * finishCfg.detailPreserve;

    // Kameranın siyah tabanına saygılı makro gölgeleme + doku çarpımı
    const macroShade = Math.pow(clamp(baseY[i] / Math.max(0.015, Ym), minShade, topShade), finishCfg.gamma);
    const shade = macroShade * detail;

    // Mat finish'te dudaktaki mevcut ıslak parlamayı bastır; parlakta tabanı koru
    const suppress =
      Y[i] > p80 && finishCfg.matteSuppress > 0
        ? Math.pow(p80 / Y[i], finishCfg.matteSuppress)
        : 1.0;

    // Analitik dudak normali + Fresnel + 3B Işık Yönlü (L) Clearcoat Parlama
    const u = clamp((x - cx) / halfW, -1, 1);
    const v = clamp((y - cy) / halfH, -1, 1);
    const nx = u * 0.36;
    const ny = v * 0.72;
    const nz = Math.sqrt(Math.max(0.12, 1 - nx * nx - ny * ny));

    const ndoth = Math.max(0, nx * Hx + ny * Hy + nz * Hz);
    const fresnel = f0 + (1 - f0) * Math.pow(1 - nz, 5);
    const lowerDomeBoost = 0.72 + 0.45 * smoothstep(-0.15, 0.65, v);
    const synthSpec =
      finishCfg.glossPower *
      Math.pow(ndoth, finishCfg.shininess) *
      (0.38 + 0.62 * fresnel) *
      lowerDomeBoost *
      clamp(detail, 0.75, 1.15);

    const realSpec = finishCfg.realSpec * Math.max(0, Y[i] - p80);
    const totalSpec = (realSpec + synthSpec) * exposure;
    const yRatio = Y[i] / Math.max(0.015, Ym);

    for (let k = 0; k < 3; k++) {
      const orig = lin[i * 3 + k];
      // Gerçek kameradaki ince renk/gürültü salınımını %15 koru (plastik/dijital hissi kırar)
      const skinTintResidual = orig - yRatio * nat[k];
      const painted = clamp(
        base[k] * shade * suppress + totalSpec * tint[k] + skinTintResidual * residualMix,
        floorClamp,
        1
      );
      if (outputMode === 'overlay') {
        rgba[i * 4 + k] = linearToByte(painted);
      } else {
        rgba[i * 4 + k] = linearToByte(orig + (painted - orig) * a);
      }
    }

    if (outputMode === 'overlay') {
      rgba[i * 4 + 3] = Math.round(clamp(a, 0, 1) * 255);
    }
  }
}
