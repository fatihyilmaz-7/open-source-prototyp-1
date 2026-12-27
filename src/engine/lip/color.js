export const S2L = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const v = i / 255;
  S2L[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
}
const L2S = new Uint8ClampedArray(4097);
for (let i = 0; i <= 4096; i++) {
  const v = i / 4096;
  L2S[i] = Math.round(255 * (v <= 0.0031308 ? v * 12.92 : 1.055 * Math.pow(v, 1 / 2.4) - 0.055));
}
export const linearToByte = (v) => L2S[v <= 0 ? 0 : v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];
export const lum = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

export function hexToLinear(hex) {
  const n = parseInt(String(hex || '#B51D33').replace('#', ''), 16);
  return [S2L[(n >> 16) & 255], S2L[(n >> 8) & 255], S2L[n & 255]];
}

const CBRT = new Float32Array(4097);
for (let i = 0; i <= 4096; i++) CBRT[i] = Math.cbrt(i / 4096);
const cbrt = (v) => CBRT[v >= 1 ? 4096 : (v * 4096 + 0.5) | 0];

export function oklab(r, g, b) {
  const l = cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}
