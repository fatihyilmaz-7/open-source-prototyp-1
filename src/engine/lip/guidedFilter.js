// O(N) Fast Guided Filter (He et al.): maskeyi gerçek vermilion dudak kenarına kilitler.
// Tüm ara diziler LipBufferPool'dan alınır (sıfır GC tahsisatı).
import { boxBlur, clamp } from './geometry.js';

export function guidedFilterMask(Y, labA, mask, w, h, radius, eps, poolBufs = null) {
  const count = w * h;
  const I = poolBufs ? poolBufs.gfGuide : new Float32Array(count);
  const meanI = poolBufs ? poolBufs.gfMeanI : new Float32Array(count);
  const meanP = poolBufs ? poolBufs.gfMeanP : new Float32Array(count);
  const II = poolBufs ? poolBufs.gfII : new Float32Array(count);
  const IP = poolBufs ? poolBufs.gfIP : new Float32Array(count);
  const corrI = poolBufs ? poolBufs.gfCorrI : new Float32Array(count);
  const corrIP = poolBufs ? poolBufs.gfCorrIP : new Float32Array(count);
  const aBuf = poolBufs ? poolBufs.gfA : new Float32Array(count);
  const bBuf = poolBufs ? poolBufs.gfB : new Float32Array(count);
  const meanA = poolBufs ? poolBufs.gfMeanA : new Float32Array(count);
  const meanB = poolBufs ? poolBufs.gfMeanB : new Float32Array(count);
  const out = poolBufs ? poolBufs.gfOut : new Float32Array(count);
  const tmp = poolBufs ? poolBufs.blurTmp : new Float32Array(count);

  // Rehber görüntü: parlaklık (Y) + OKLab kırmızılık ekseni (a) bileşimi
  for (let i = 0; i < count; i++) {
    const g = 0.45 * Y[i] + 0.55 * clamp(4.0 * labA[i] + 0.5, 0, 1);
    I[i] = g;
    II[i] = g * g;
    IP[i] = g * mask[i];
  }

  boxBlur(I, w, h, radius, tmp, meanI);
  boxBlur(mask, w, h, radius, tmp, meanP);
  boxBlur(II, w, h, radius, tmp, corrI);
  boxBlur(IP, w, h, radius, tmp, corrIP);

  for (let i = 0; i < count; i++) {
    const varI = Math.max(0, corrI[i] - meanI[i] * meanI[i]);
    const covIP = corrIP[i] - meanI[i] * meanP[i];
    const a = covIP / (varI + eps);
    aBuf[i] = a;
    bBuf[i] = meanP[i] - a * meanI[i];
  }

  boxBlur(aBuf, w, h, radius, tmp, meanA);
  boxBlur(bBuf, w, h, radius, tmp, meanB);

  for (let i = 0; i < count; i++) {
    out[i] = clamp(meanA[i] * I[i] + meanB[i], 0, 1);
  }
  return out;
}
