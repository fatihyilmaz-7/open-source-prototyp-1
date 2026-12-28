// O(N) Fast Guided Filter (He & Sun 2015, subsampling s=2 destekli):
// Yarı çözünürlükte doğrusal katsayıları (meanA, meanB) hesaplayıp tam çözünürlüklü
// rehber görüntü I üzerine bilineer uygular -> kenar keskinliğini koruyarak ~3-4x hızlanır.
import { boxBlur, clamp } from './geometry.js';

function bilinearSample(arr, sw, sh, fx, fy) {
  const cx = clamp(fx, 0, sw - 1.001);
  const cy = clamp(fy, 0, sh - 1.001);
  const x0 = cx | 0;
  const y0 = cy | 0;
  const tx = cx - x0;
  const ty = cy - y0;
  const i00 = y0 * sw + x0;
  const i10 = i00 + 1;
  const i01 = i00 + sw;
  const i11 = i01 + 1;
  const top = arr[i00] + (arr[i10] - arr[i00]) * tx;
  const bot = arr[i01] + (arr[i11] - arr[i01]) * tx;
  return top + (bot - top) * ty;
}

export function guidedFilterMask(
  Y,
  labA,
  mask,
  w,
  h,
  radius,
  eps,
  poolBufs = null,
  pool = null,
  subsample = 2
) {
  const count = w * h;
  const I = poolBufs ? poolBufs.gfGuide : new Float32Array(count);
  const out = poolBufs ? poolBufs.gfOut : new Float32Array(count);

  // Tam çözünürlüklü rehber görüntü: parlaklık (Y) + OKLab kırmızılık (a)
  for (let i = 0; i < count; i++) {
    I[i] = 0.45 * Y[i] + 0.55 * clamp(4.0 * labA[i] + 0.5, 0, 1);
  }

  // Fast Guided Filter (s = 2) yalnız yeterince büyük ROI'de devreye girer
  const s = subsample >= 2 && w >= 120 && h >= 60 ? 2 : 1;

  if (s === 2) {
    const sw = Math.max(8, Math.floor(w / 2));
    const sh = Math.max(8, Math.floor(h / 2));
    const subCount = sw * sh;
    const sb = pool
      ? pool.acquireSub(subCount)
      : {
          I: new Float32Array(subCount),
          P: new Float32Array(subCount),
          meanI: new Float32Array(subCount),
          meanP: new Float32Array(subCount),
          II: new Float32Array(subCount),
          IP: new Float32Array(subCount),
          corrI: new Float32Array(subCount),
          corrIP: new Float32Array(subCount),
          a: new Float32Array(subCount),
          b: new Float32Array(subCount),
          meanA: new Float32Array(subCount),
          meanB: new Float32Array(subCount),
          tmp: new Float32Array(subCount),
        };

    // 2x2 kutu ortalamasıyla alt örnekleme
    for (let sy = 0; sy < sh; sy++) {
      const y0 = sy * 2;
      const y1 = Math.min(h - 1, y0 + 1);
      const r0 = y0 * w;
      const r1 = y1 * w;
      const sRow = sy * sw;
      for (let sx = 0; sx < sw; sx++) {
        const x0 = sx * 2;
        const x1 = Math.min(w - 1, x0 + 1);
        const i00 = r0 + x0;
        const i10 = r0 + x1;
        const i01 = r1 + x0;
        const i11 = r1 + x1;
        const g = 0.25 * (I[i00] + I[i10] + I[i01] + I[i11]);
        const p = 0.25 * (mask[i00] + mask[i10] + mask[i01] + mask[i11]);
        const si = sRow + sx;
        sb.I[si] = g;
        sb.P[si] = p;
        sb.II[si] = g * g;
        sb.IP[si] = g * p;
      }
    }

    const rSub = Math.max(1, Math.round(radius / 2));
    boxBlur(sb.I, sw, sh, rSub, sb.tmp, sb.meanI);
    boxBlur(sb.P, sw, sh, rSub, sb.tmp, sb.meanP);
    boxBlur(sb.II, sw, sh, rSub, sb.tmp, sb.corrI);
    boxBlur(sb.IP, sw, sh, rSub, sb.tmp, sb.corrIP);

    for (let si = 0; si < subCount; si++) {
      const varI = Math.max(0, sb.corrI[si] - sb.meanI[si] * sb.meanI[si]);
      const covIP = sb.corrIP[si] - sb.meanI[si] * sb.meanP[si];
      const a = covIP / (varI + eps);
      sb.a[si] = a;
      sb.b[si] = sb.meanP[si] - a * sb.meanI[si];
    }

    boxBlur(sb.a, sw, sh, rSub, sb.tmp, sb.meanA);
    boxBlur(sb.b, sw, sh, rSub, sb.tmp, sb.meanB);

    // Katsayıları tam çözünürlüklü I üzerine bilineer uygula
    const scaleX = (sw - 1) / Math.max(1, w - 1);
    const scaleY = (sh - 1) / Math.max(1, h - 1);
    for (let y = 0; y < h; y++) {
      const fy = y * scaleY;
      const row = y * w;
      for (let x = 0; x < w; x++) {
        const fx = x * scaleX;
        const idx = row + x;
        const mA = bilinearSample(sb.meanA, sw, sh, fx, fy);
        const mB = bilinearSample(sb.meanB, sw, sh, fx, fy);
        out[idx] = clamp(mA * I[idx] + mB, 0, 1);
      }
    }
    return out;
  }

  // Tam çözünürlüklü yol (küçük ROI)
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
  const tmp = poolBufs ? poolBufs.blurTmp : new Float32Array(count);

  for (let i = 0; i < count; i++) {
    II[i] = I[i] * I[i];
    IP[i] = I[i] * mask[i];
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
