// Sentetik yüz testi (LipEngine v2 — Faz 2 KAPI 2): Çalıştır: node tests/lip-engine.test.mjs
import assert from 'node:assert/strict';
import { LipEngine } from '../src/engine/lip/LipEngine.js';
import { strengthFromIntensity } from '../src/engine/lip/canvasAdapter.js';
import { splineLoop, rasterize } from '../src/engine/lip/geometry.js';

const W = 300;
const H = 160;
const PER = 6;
let seed = 1;
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5;

function lips(open = 0) {
  const P = (x, y) => ({ x, y });
  const upX = [50, 66, 90, 112, 130, 150, 170, 188, 210, 234, 250];
  const upY = [80, 70, 57, 49, 47, 53, 47, 49, 57, 70, 80];
  const loX = [234, 212, 186, 168, 150, 132, 114, 88, 66];
  const loY = [92, 105, 113, 116, 117, 116, 113, 105, 92];
  const outer = [
    ...upX.map((x, i) => P(x, upY[i])),
    ...loX.map((x, i) => P(x, loY[i] + (i > 0 && i < 8 ? open : 0))),
  ];
  const inX = [58, 76, 96, 115, 132, 150, 168, 185, 204, 224, 242];
  const inner = [
    ...inX.map((x, i) => P(x, i === 0 || i === 10 ? 80 : 79)),
    ...[224, 204, 185, 168, 150, 132, 115, 96, 76].map((x) => P(x, 81 + open)),
  ];
  return { outer, inner };
}

function image({ outer, inner }, skin, lip, { darkCavity = false } = {}) {
  const geo = rasterize(splineLoop(outer, PER), W, H);
  const hole = rasterize(splineLoop(inner, PER), W, H);
  const data = new Uint8ClampedArray(W * H * 4);
  const truth = new Float32Array(W * H);
  const teeth = new Float32Array(W * H);
  const cavity = new Float32Array(W * H);
  const open = inner[15].y - inner[5].y > 6;
  const mouthMidY = (inner[5].y + inner[15].y) * 0.5;

  for (let i = 0; i < W * H; i++) {
    const y = Math.floor(i / W);
    const inHole = open && hole[i] > 0.99;
    const isDarkGap = darkCavity && inHole && y > mouthMidY + 2;
    const isTeeth = inHole && !isDarkGap;
    teeth[i] = isTeeth ? 1 : 0;
    cavity[i] = isDarkGap ? 1 : 0;
    truth[i] = inHole ? 0 : geo[i];

    const n = rnd() * 12;
    const shade = 1 - 0.0015 * (i % W);
    for (let k = 0; k < 3; k++) {
      let c;
      if (isTeeth) c = [218, 210, 198][k];
      else if (isDarkGap) c = [24, 14, 18][k];
      else c = skin[k] + (lip[k] - skin[k]) * geo[i];
      data[i * 4 + k] = c * shade + n;
    }
    data[i * 4 + 3] = 255;
  }
  return { data, truth, teeth, cavity };
}

const iou = (a, b) => {
  let inter = 0;
  let uni = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] > 0.5;
    const y = b[i] > 0.5;
    if (x && y) inter++;
    if (x || y) uni++;
  }
  return uni ? inter / uni : 1;
};

const shift = (pts, dy, scale) =>
  pts.map((p, i) => (i === 0 || i === 10 ? p : { x: p.x, y: 80 + (p.y - 80) * scale + dy }));

const opts = { hexColor: '#6E142D', finish: 'mat', strength: 1 };
const tones = [
  ['açık ten', [205, 160, 140], [185, 100, 105]],
  ['orta ten', [170, 120, 95], [150, 80, 82]],
  ['koyu ten', [110, 75, 60], [100, 52, 58]],
];

// =====================================================================
// SENARYO 1: Açık/orta/koyu ten + %14 kaymış dış VE iç kontur (hedef IoU >= 0.96, artış >= +0.04)
// =====================================================================
console.log('--- SENARYO 1: Açık/Orta/Koyu Ten + %14 Kaymış Dış & İç Kontur ---');
console.log('durum                                IoU ham -> IoU motor   artış    güven');
const shiftedGains = [];
for (const [name, skin, lip] of tones) {
  for (const [label, dy, sc] of [
    ['hatasız', 0, 1],
    ['dış geniş %14', 0, 1.14],
    ['dış dar %14', 0, 0.86],
    ['dış kaymış +4px', 4, 1],
  ]) {
    const gt = lips();
    const { data, truth } = image(gt, skin, lip);
    const bad = shift(gt.outer, dy, sc);
    const engine = new LipEngine();
    engine.process(new Uint8ClampedArray(data), W, H, bad, gt.inner, opts);
    const raw = iou(rasterize(splineLoop(bad, PER), W, H), truth);
    const out = iou(engine.debug.maskMap, truth);
    const gain = out - raw;
    console.log(
      `${(name + ' / ' + label).padEnd(36)} ${raw.toFixed(3)}  -> ${out.toFixed(3)}       ${(gain >= 0 ? '+' : '') + gain.toFixed(3)}   ${engine.debug.reliability.toFixed(2)}`
    );
    if (sc !== 1 || dy !== 0) {
      assert.ok(out >= 0.96, `${name}/${label} IoU < 0.96: ${out}`);
      shiftedGains.push(gain);
    }
  }

  // Açık ağız + hem dış hem iç kontur kayık (%14)
  const gtOpen = lips(20);
  const { data, truth } = image(gtOpen, skin, lip, { darkCavity: true });
  const badOuter = shift(gtOpen.outer, 0, 1.14);
  const badInner = shift(gtOpen.inner, 2, 0.86);
  const engine = new LipEngine();
  engine.process(new Uint8ClampedArray(data), W, H, badOuter, badInner, { ...opts, jawOpen: 0.3 });
  const rawGeo = rasterize(splineLoop(badOuter, PER), W, H);
  const rawHole = rasterize(splineLoop(badInner, PER), W, H);
  const rawCombined = rawGeo.map((v, i) => v * (1 - rawHole[i]));
  const raw = iou(rawCombined, truth);
  const out = iou(engine.debug.maskMap, truth);
  const gain = out - raw;
  console.log(
    `${(name + ' / dış+iç kayık (açık)').padEnd(36)} ${raw.toFixed(3)}  -> ${out.toFixed(3)}       +${gain.toFixed(3)}   ${engine.debug.reliability.toFixed(2)}`
  );
  assert.ok(out >= 0.95, `${name} açık ağız dış+iç IoU düşük: ${out}`);
  shiftedGains.push(gain);
}

const avgGain = shiftedGains.reduce((a, b) => a + b, 0) / shiftedGains.length;
console.log(`Ortalama IoU artışı (kayık senaryolar): +${avgGain.toFixed(3)}`);
assert.ok(avgGain >= 0.04, `Ortalama IoU artışı +0.04 altında: ${avgGain}`);

// =====================================================================
// SENARYO 2: Açık ağız + diş + karanlık ağız boşluğu (boyanan diş < %1.0)
// =====================================================================
console.log('\n--- SENARYO 2: Açık Ağız + Diş + Karanlık Boşluk ---');
{
  const gt = lips(22);
  const { data, teeth, cavity } = image(gt, tones[0][1], tones[0][2], { darkCavity: true });
  const badInner = shift(gt.inner, -2, 0.92);
  const e = new LipEngine();
  e.process(new Uint8ClampedArray(data), W, H, gt.outer, badInner, { ...opts, jawOpen: 0.35 });
  let teethN = 0;
  let teethBad = 0;
  let cavN = 0;
  let cavBad = 0;
  for (let i = 0; i < W * H; i++) {
    if (teeth[i]) {
      teethN++;
      if (e.debug.alphaMap[i] > 0.25) teethBad++;
    }
    if (cavity[i]) {
      cavN++;
      if (e.debug.alphaMap[i] > 0.25) cavBad++;
    }
  }
  const teethPct = (100 * teethBad) / teethN;
  const cavPct = (100 * cavBad) / cavN;
  console.log(`boyanan diş: %${teethPct.toFixed(2)} | boyanan karanlık boşluk: %${cavPct.toFixed(2)}`);
  assert.ok(teethPct < 1.0, `Diş boyama %1.0 üstünde: %${teethPct.toFixed(2)}`);
  assert.ok(cavPct < 1.5, `Ağız boşluğu boyama yüksek: %${cavPct.toFixed(2)}`);
}

// =====================================================================
// SENARYO 3: Koyu ten + bıyık/gürültü + düşük dudak-cilt kontrastı (geometri bozulmaz)
// =====================================================================
console.log('\n--- SENARYO 3: Koyu Ten + Bıyık/Gürültü + Düşük Kontrast ---');
{
  const hard = [
    ['koyu ten / sıfır kontrast (güven=0 fallback)', [110, 75, 60], [109, 74, 59], 30],
    ['koyu ten / düşük kontrast', [108, 74, 62], [104, 69, 60], 18],
    ['koyu ten / yoğun bıyık+gürültü', [110, 75, 60], [100, 52, 58], 85],
    ['orta ten / sakal+gürültü', [170, 120, 95], [150, 80, 82], 90],
  ];
  for (const [name, skin, lip, beard] of hard) {
    for (const [label, sc] of [
      ['hatasız', 1],
      ['noktalar geniş %14', 1.14],
    ]) {
      const gt = lips();
      const { data, truth } = image(gt, skin, lip);
      for (let i = 0; i < W * H; i++) {
        if (truth[i] < 0.5 && rnd() > 0.15) {
          const d = rnd() * beard;
          for (let k = 0; k < 3; k++) data[i * 4 + k] += d;
        }
      }
      const bad = shift(gt.outer, 0, sc);
      const e = new LipEngine();
      e.process(data, W, H, bad, gt.inner, opts);
      const raw = iou(rasterize(splineLoop(bad, PER), W, H), truth);
      const out = iou(e.debug.maskMap, truth);
      console.log(
        `${(name + ' / ' + label).padEnd(48)} ${raw.toFixed(3)} -> ${out.toFixed(3)}  güven ${e.debug.reliability.toFixed(2)}`
      );
      assert.ok(out >= raw - 0.04, `zor durumda geometri bozuldu (${name}/${label})`);
    }
  }
}

// =====================================================================
// SENARYO 4: Cupid's bow tepe keskinliği koruması (hata <= 1.2 px)
// =====================================================================
console.log('\n--- SENARYO 4: Cupid\'s Bow Tepe Keskinliği ---');
{
  const gt = lips();
  const { data } = image(gt, tones[0][1], tones[0][2]);
  const e = new LipEngine();
  e.process(new Uint8ClampedArray(data), W, H, gt.outer, gt.inner, opts);
  const cupidIndices = [4 * PER, 5 * PER, 6 * PER]; // landmarks 37, 0, 267
  let maxCupidErr = 0;
  for (const idx of cupidIndices) {
    const expected = e.debug.rawOuter[idx];
    const actual = e.debug.contour[idx];
    const err = Math.hypot(actual.x - expected.x, actual.y - expected.y);
    if (err > maxCupidErr) maxCupidErr = err;
  }
  console.log(`Cupid's bow maks hata (37, 0, 267): ${maxCupidErr.toFixed(3)} px (hedef <= 1.2 px)`);
  assert.ok(maxCupidErr <= 1.2, `Cupid's bow ezildi: ${maxCupidErr.toFixed(3)} px`);
}

// =====================================================================
// SENARYO 5: Yaw = 40° simülasyonu (uzak köşe sönümleme + yumuşak solma)
// =====================================================================
console.log('\n--- SENARYO 5: Yaw = 40° Uzak Köşe Koruması ---');
{
  const gt = lips();
  const { data } = image(gt, tones[1][1], tones[1][2]);
  const bad = shift(gt.outer, 0, 1.14);

  const eFront = new LipEngine();
  eFront.process(new Uint8ClampedArray(data), W, H, bad, gt.inner, {
    ...opts,
    yawDeg: 0,
    yawSign: 0,
    poseFade: 1,
  });

  const eYaw40 = new LipEngine();
  eYaw40.process(new Uint8ClampedArray(data), W, H, bad, gt.inner, {
    ...opts,
    yawDeg: 40,
    yawSign: -1, // sol taraf kameradan uzak
    poseFade: 0.72,
  });

  // Uzak sol köşe bandında (i = 1..2*PER) ortalama düzeltme genliği 0°'ye göre azalmalı
  let frontLeftAvg = 0;
  let yawLeftAvg = 0;
  for (let i = 1; i <= 2 * PER; i++) {
    frontLeftAvg += Math.abs(eFront.outerOffsets[i]);
    yawLeftAvg += Math.abs(eYaw40.outerOffsets[i]);
  }
  frontLeftAvg /= 2 * PER;
  yawLeftAvg /= 2 * PER;

  const maxAlphaYaw = Math.max(...eYaw40.debug.alphaMap);
  console.log(
    `Yaw 40° sol uzak köşe ofseti: ${frontLeftAvg.toFixed(2)}px -> ${yawLeftAvg.toFixed(2)}px | maks alfa: ${maxAlphaYaw.toFixed(2)}`
  );
  assert.ok(yawLeftAvg < frontLeftAvg * 0.7, 'Yaw 40° uzak köşe düzeltmesi yeterince söndürülmedi');
  assert.ok(maxAlphaYaw <= 0.75, 'Yaw 40° poseFade yumuşak solma uygulanmadı');
}

// =====================================================================
// SENARYO 6: Determinizm + Kapalı Ağız + Sıfır-GC Havuz + Süre (<= 14 ms)
// =====================================================================
console.log('\n--- SENARYO 6: Determinizm, Kapalı Ağız, Sıfır-GC & Süre ---');
{
  const gt = lips();
  const { data } = image(gt, tones[0][1], tones[0][2]);
  const run = () => {
    const d = new Uint8ClampedArray(data);
    const e = new LipEngine();
    e.process(d, W, H, gt.outer, gt.inner, opts);
    return { d, e };
  };
  const a = run();
  const b = run();
  assert.deepEqual(a.d, b.d);
  assert.ok(a.e.debug.alphaMap[80 * W + 150] > 0.9, 'kapalı ağız ortasında boşluk');

  const e = new LipEngine();
  const t = performance.now();
  for (let i = 0; i < 60; i++) {
    e.process(new Uint8ClampedArray(data), W, H, gt.outer, gt.inner, opts);
  }
  const avgMs = (performance.now() - t) / 60;
  console.log(`LipBufferPool tahsisat (60 kare): ${e.pool.allocations}`);
  console.log(`Ortalama süre (${W}x${H}, bu Mac CPU): ${avgMs.toFixed(2)} ms (hedef <= 14 ms)`);
  assert.equal(e.pool.allocations, 1, 'LipBufferPool her karede yeniden tahsis yapmamalı');
  assert.ok(avgMs <= 14, `Ortalama süre 14 ms üstünde: ${avgMs.toFixed(2)} ms`);
}

// =====================================================================
// SENARYO 7 (KAPI 3): 3000K Sarı vs 6500K Soğuk Işık, Mat/Parlak PBR & Anti-Sticker
// =====================================================================
console.log('\n--- SENARYO 7 (KAPI 3): 3000K/6500K Işık, Mat/Parlak PBR & Anti-Sticker ---');
{
  const gt = lips();

  // 7a. Gerçekçi yoğunluk eğrisi & köşe incelmesi & sürekli alfa (overlay)
  assert.ok(Math.abs(strengthFromIntensity(0.5, 0.5) - 0.62) < 1e-6, 'Varsayılan güç 0.62 olmalı');
  assert.ok(Math.abs(strengthFromIntensity(1.0, 0.5) - 0.96) < 1e-6, 'Maks güç 0.96 olmalı');

  const { data: baseImg } = image(gt, tones[0][1], tones[0][2]);
  const overlayBuf = new Uint8ClampedArray(baseImg);
  const eOv = new LipEngine();
  eOv.process(overlayBuf, W, H, gt.outer, gt.inner, {
    hexColor: '#B51D33',
    finish: 'saten',
    strength: 0.62,
    outputMode: 'overlay',
  });
  let midAlphaCount = 0;
  for (let i = 0; i < W * H; i++) {
    const aByte = overlayBuf[i * 4 + 3];
    if (aByte > 5 && aByte < 150) midAlphaCount++;
  }
  const centerAlpha = eOv.debug.alphaMap[98 * W + 150];
  const cornerAlpha = eOv.debug.alphaMap[80 * W + 56];
  console.log(
    `Sürekli alfa ara piksel: ${midAlphaCount} | merkez alfa: ${centerAlpha.toFixed(2)} > köşe alfa: ${cornerAlpha.toFixed(2)}`
  );
  assert.ok(midAlphaCount > 100, 'Overlay modunda sürekli alfa geçişi olmalı');
  assert.ok(centerAlpha > cornerAlpha, 'Ağız köşesinde opaklık merkezden düşük olmalı');

  // 7b. 3000K sarı ışık vs 6500K soğuk ışık tint adaptasyonu (sınırlı [0.82, 1.18])
  const scaleLight = (src, mult) => {
    const out = new Uint8ClampedArray(src.length);
    for (let i = 0; i < src.length; i += 4) {
      out[i] = Math.min(255, Math.round(src[i] * mult[0]));
      out[i + 1] = Math.min(255, Math.round(src[i + 1] * mult[1]));
      out[i + 2] = Math.min(255, Math.round(src[i + 2] * mult[2]));
      out[i + 3] = 255;
    }
    return out;
  };
  const eWarm = new LipEngine();
  eWarm.process(scaleLight(baseImg, [1.15, 0.98, 0.72]), W, H, gt.outer, gt.inner, opts);
  const eCool = new LipEngine();
  eCool.process(scaleLight(baseImg, [0.84, 0.98, 1.18]), W, H, gt.outer, gt.inner, opts);

  const warmTint = eWarm.debug.light.tint;
  const coolTint = eCool.debug.light.tint;
  console.log(
    `3000K tint: [${warmTint.map((v) => v.toFixed(2)).join(', ')}] | 6500K tint: [${coolTint.map((v) => v.toFixed(2)).join(', ')}]`
  );
  assert.ok(warmTint[0] > warmTint[2], '3000K sarı ışıkta R tint > B tint olmalı');
  assert.ok(coolTint[2] > coolTint[0], '6500K soğuk ışıkta B tint > R tint olmalı');
  for (const v of [...warmTint, ...coolTint]) {
    assert.ok(v >= 0.82 && v <= 1.18, `tint sınır [0.82, 1.18] dışında: ${v}`);
  }

  // 7c. Mat finish: mevcut parlama söner & dudak çizgisi (doku) korunur
  const creasedImg = new Uint8ClampedArray(baseImg);
  for (let y = 84; y < 112; y++) {
    for (let x = 110; x < 190; x++) {
      const idx = (y * W + x) * 4;
      // İnce dikey dudak kırışıklıkları + alt dudak ortasında ıslak parlama
      const crease = x % 4 === 0 ? 0.78 : 1.0;
      const wetSpot = Math.hypot(x - 150, y - 98) < 6 ? 1.45 : 1.0;
      for (let k = 0; k < 3; k++) {
        creasedImg[idx + k] = Math.min(255, Math.round(creasedImg[idx + k] * crease * wetSpot));
      }
    }
  }
  const matOut = new Uint8ClampedArray(creasedImg);
  const glossOut = new Uint8ClampedArray(creasedImg);
  new LipEngine().process(matOut, W, H, gt.outer, gt.inner, { hexColor: '#B51D33', finish: 'mat', strength: 0.75 });
  new LipEngine().process(glossOut, W, H, gt.outer, gt.inner, { hexColor: '#B51D33', finish: 'parlak', strength: 0.75 });

  const spotIdx = (98 * W + 150) * 4;
  const matSpotLuma = matOut[spotIdx] + matOut[spotIdx + 1] + matOut[spotIdx + 2];
  const glossSpotLuma = glossOut[spotIdx] + glossOut[spotIdx + 1] + glossOut[spotIdx + 2];
  // Kırışıklık kontrastı: x=140 (kırışıklık) vs x=142 (düz)
  const creaseIdx = (98 * W + 140) * 4;
  const ridgeIdx = (98 * W + 142) * 4;
  const creaseContrast = matOut[ridgeIdx] - matOut[creaseIdx];
  console.log(
    `Mat vs Parlak parlama noktası: ${matSpotLuma} vs ${glossSpotLuma} | Mat dudak çizgisi kontrastı: +${creaseContrast}`
  );
  assert.ok(glossSpotLuma > matSpotLuma + 25, 'Parlak finish mattan belirgin parlak olmalı');
  assert.ok(creaseContrast >= 8, `Mat finish dudak çizgisini ezmemeli (kontrast=${creaseContrast})`);

  // 7d. Kuru dudakta ışık yönüne duyarlı parlama kayması (sol ışık vs sağ ışık)
  const makeDirectional = (dirSign) => {
    const out = new Uint8ClampedArray(baseImg.length);
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const idx = (y * W + x) * 4;
        const gradL = 1 + dirSign * 0.35 * ((x - W * 0.5) / (W * 0.5));
        for (let k = 0; k < 3; k++) out[idx + k] = Math.min(255, Math.max(0, Math.round(baseImg[idx + k] * gradL)));
        out[idx + 3] = 255;
      }
    }
    return out;
  };
  const eLeftLight = new LipEngine();
  eLeftLight.process(makeDirectional(-1), W, H, gt.outer, gt.inner, {
    hexColor: '#B51D33',
    finish: 'parlatici',
    strength: 0.8,
  });
  const eRightLight = new LipEngine();
  eRightLight.process(makeDirectional(1), W, H, gt.outer, gt.inner, {
    hexColor: '#B51D33',
    finish: 'parlatici',
    strength: 0.8,
  });
  console.log(
    `Işık yönü Lx (sol -> sağ): ${eLeftLight.debug.light.dir[0].toFixed(2)} -> ${eRightLight.debug.light.dir[0].toFixed(2)}`
  );
  assert.ok(
    eLeftLight.debug.light.dir[0] < -0.1 && eRightLight.debug.light.dir[0] > 0.1,
    '3B ışık yönü Lx sol ve sağ ışıkta işaret değiştirmeli'
  );
}

console.log('\nFAZ 3 KAPI 3 TÜM TESTLER GEÇTİ');
