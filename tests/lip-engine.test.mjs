// Sentetik yüz testi: gerçek sınır bilinir, noktalar bilerek kaydırılır. Çalıştır: node tests/lip-engine.test.mjs
import assert from 'node:assert/strict';
import { LipEngine } from '../src/engine/lip/LipEngine.js';
import { splineLoop, rasterize } from '../src/engine/lip/geometry.js';

const W = 300, H = 160;
let seed = 1;
const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647) - 0.5;

function lips(open = 0) {
  const P = (x, y) => ({ x, y });
  const upX = [50, 66, 90, 112, 130, 150, 170, 188, 210, 234, 250];
  const upY = [80, 70, 57, 49, 47, 53, 47, 49, 57, 70, 80];
  const loX = [234, 212, 186, 168, 150, 132, 114, 88, 66];
  const loY = [92, 105, 113, 116, 117, 116, 113, 105, 92];
  const outer = [...upX.map((x, i) => P(x, upY[i])), ...loX.map((x, i) => P(x, loY[i] + (i > 0 && i < 8 ? open : 0)))];
  const inX = [58, 76, 96, 115, 132, 150, 168, 185, 204, 224, 242];
  const inner = [...inX.map((x, i) => P(x, i === 0 || i === 10 ? 80 : 79)),
    ...[224, 204, 185, 168, 150, 132, 115, 96, 76].map((x) => P(x, 81 + open))];
  return { outer, inner };
}

function image({ outer, inner }, skin, lip) {
  const geo = rasterize(splineLoop(outer), W, H), hole = rasterize(splineLoop(inner), W, H);
  const data = new Uint8ClampedArray(W * H * 4), truth = new Float32Array(W * H), teeth = new Float32Array(W * H);
  for (let i = 0; i < W * H; i++) {
    const open = inner[15].y - inner[5].y > 6;
    teeth[i] = open && hole[i] > 0.99 ? 1 : 0;
    truth[i] = teeth[i] ? 0 : geo[i];
    const n = rnd() * 12, shade = 1 - 0.0015 * (i % W);
    for (let k = 0; k < 3; k++) {
      const c = teeth[i] ? [215, 205, 190][k] : skin[k] + (lip[k] - skin[k]) * geo[i];
      data[i * 4 + k] = c * shade + n;
    }
    data[i * 4 + 3] = 255;
  }
  return { data, truth, teeth };
}

const iou = (a, b) => { let n = 0, u = 0; for (let i = 0; i < a.length; i++) { const x = a[i] > 0.5, y = b[i] > 0.5; n += x && y; u += x || y; } return n / u; };
const shift = (pts, dy, scale) => pts.map((p, i) => (i === 0 || i === 10 ? p : { x: p.x, y: 80 + (p.y - 80) * scale + dy }));
const opts = { hexColor: '#6E142D', finish: 'mat', strength: 1 };
const tones = [
  ['açık ten', [205, 160, 140], [185, 100, 105]],
  ['orta ten', [170, 120, 95], [150, 80, 82]],
  ['koyu ten', [110, 75, 60], [100, 52, 58]],
];

console.log('durum                         IoU ham -> IoU motor   güven');
for (const [name, skin, lip] of tones) {
  for (const [label, dy, sc] of [['hatasız', 0, 1], ['noktalar geniş', 0, 1.14], ['noktalar dar', 0, 0.86], ['noktalar kaymış', 4, 1]]) {
    const gt = lips();
    const { data, truth } = image(gt, skin, lip);
    const bad = shift(gt.outer, dy, sc);
    const engine = new LipEngine();
    engine.process(new Uint8ClampedArray(data), W, H, bad, gt.inner, opts);
    const raw = iou(rasterize(splineLoop(bad), W, H), truth);
    const out = iou(engine.debug.alphaMap, truth);
    console.log(`${(name + ' / ' + label).padEnd(30)} ${raw.toFixed(3)}  -> ${out.toFixed(3)}          ${engine.debug.reliability.toFixed(2)}`);
  }
}

// Zorlu durumlar: model güvenemiyorsa geometriyi BOZMAMALI
{
  const hard = [
    ['dudak rengi cilde çok yakın', [170, 120, 100], [166, 114, 97], 0],
    ['sakal/gürültü', [170, 120, 95], [150, 80, 82], 90],
  ];
  for (const [name, skin, lip, beard] of hard) {
    for (const [label, sc] of [['hatasız', 1], ['noktalar geniş', 1.14]]) {
      const gt = lips();
      const { data, truth } = image(gt, skin, lip);
      for (let i = 0; i < W * H; i++) if (truth[i] < 0.5 && rnd() > 0.2) { const d = rnd() * beard; for (let k = 0; k < 3; k++) data[i * 4 + k] += d; }
      const bad = shift(gt.outer, 0, sc);
      const e = new LipEngine(); e.process(data, W, H, bad, gt.inner, opts);
      const raw = iou(rasterize(splineLoop(bad), W, H), truth), out = iou(e.debug.alphaMap, truth);
      console.log(`${(name + ' / ' + label).padEnd(44)} ${raw.toFixed(3)} -> ${out.toFixed(3)}  güven ${e.debug.reliability.toFixed(2)}`);
      assert.ok(out > raw - 0.04, 'zor durumda geometri bozuldu');
    }
  }
}
// Açık ağız: diş boyanmamalı
{
  const gt = lips(22);
  const { data, teeth } = image(gt, tones[0][1], tones[0][2]);
  const e = new LipEngine(); e.process(new Uint8ClampedArray(data), W, H, gt.outer, gt.inner, opts);
  let n = 0, bad = 0;
  for (let i = 0; i < W * H; i++) if (teeth[i]) { n++; bad += e.debug.alphaMap[i] > 0.25; }
  console.log(`açık ağız: boyanan diş pikseli %${((100 * bad) / n).toFixed(2)}`);
  assert.ok(bad / n < 0.03);
}
// Kapalı ağız: ortada boyasız şerit olmamalı; renk ve determinizm
{
  const gt = lips();
  const { data } = image(gt, tones[0][1], tones[0][2]);
  const run = () => { const d = new Uint8ClampedArray(data); const e = new LipEngine(); e.process(d, W, H, gt.outer, gt.inner, opts); return { d, e }; };
  const a = run(), b = run();
  assert.deepEqual(a.d, b.d);
  assert.ok(a.e.debug.alphaMap[80 * W + 150] > 0.9, 'ortada boşluk');
  const px = (x, y) => Array.from(a.d.slice((y * W + x) * 4, (y * W + x) * 4 + 3));
  console.log('bordo #6E142D, alt dudak pikseli:', Array.from(data.slice((100 * W + 150) * 4, (100 * W + 150) * 4 + 3)), '->', px(150, 100));
  const t = performance.now(); const e = new LipEngine();
  for (let i = 0; i < 100; i++) e.process(new Uint8ClampedArray(data), W, H, gt.outer, gt.inner, opts);
  console.log(`ortalama süre (${W}x${H}, bu sunucu): ${((performance.now() - t) / 100).toFixed(1)} ms`);
}
console.log('TESTLER GEÇTİ');
