// Dudak geometrisi: indeksler, noktalardan GEÇEN spline, alt-piksel rasterleştirme, bulanıklık.
export const OUTER = [61,185,40,39,37,0,267,269,270,409,291,375,321,405,314,17,84,181,91,146];
export const INNER = [78,191,80,81,82,13,312,311,310,415,308,324,318,402,317,14,87,178,88,95];
export const CORNERS = [0, 10]; // her iki döngüde köşe konumları

export const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
export const smoothstep = (a, b, x) => {
  const t = clamp((x - a) / (b - a || 1e-9), 0, 1);
  return t * t * (3 - 2 * t);
};

// Centripetal Catmull-Rom; köşeler keskin kalır. Dönüş: n * per nokta, i*per = i. landmark.
export function splineLoop(pts, per = 6, corners = CORNERS) {
  const n = pts.length;
  const out = [];
  const reflect = (p, q) => ({ x: 2 * p.x - q.x, y: 2 * p.y - q.y });
  const lerp = (a, b, ta, tb, t) => {
    const u = tb - ta < 1e-6 ? 0 : (t - ta) / (tb - ta);
    return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
  };
  for (let i = 0; i < n; i++) {
    const p1 = pts[i];
    const p2 = pts[(i + 1) % n];
    let p0 = pts[(i - 1 + n) % n];
    let p3 = pts[(i + 2) % n];
    if (corners.includes(i)) p0 = reflect(p1, p2);
    if (corners.includes((i + 1) % n)) p3 = reflect(p2, p1);
    const knot = (a, b) => Math.max(1e-3, Math.sqrt(Math.hypot(b.x - a.x, b.y - a.y)));
    const t1 = knot(p0, p1);
    const t2 = t1 + knot(p1, p2);
    const t3 = t2 + knot(p2, p3);
    for (let s = 0; s < per; s++) {
      const t = t1 + ((t2 - t1) * s) / per;
      const a1 = lerp(p0, p1, 0, t1, t), a2 = lerp(p1, p2, t1, t2, t), a3 = lerp(p2, p3, t2, t3, t);
      const b1 = lerp(a1, a2, 0, t2, t), b2 = lerp(a2, a3, t1, t3, t);
      out.push(lerp(b1, b2, t1, t2, t));
    }
  }
  return out;
}

// Çokgen kaplama oranı (0..1). Yatayda tam, dikeyde 4 alt satır.
export function rasterize(poly, w, h, sub = 4, out = null) {
  const cov = out && out.length === w * h ? (out.fill(0), out) : new Float32Array(w * h);
  const n = poly.length;
  for (let row = 0; row < h * sub; row++) {
    const y = (row + 0.5) / sub;
    const xs = [];
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      if ((a.y <= y && b.y > y) || (b.y <= y && a.y > y)) xs.push(a.x + ((y - a.y) / (b.y - a.y)) * (b.x - a.x));
    }
    xs.sort((p, q) => p - q);
    const base = Math.floor(row / sub) * w;
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const x0 = clamp(xs[k], 0, w), x1 = clamp(xs[k + 1], 0, w);
      for (let x = Math.floor(x0); x < x1; x++) cov[base + x] += (Math.min(x1, x + 1) - Math.max(x0, x)) / sub;
    }
  }
  return cov;
}

export function boxBlur(src, w, h, r, tmpBuf = null, outBuf = null) {
  const count = w * h;
  const tmp = tmpBuf && tmpBuf.length === count ? tmpBuf : new Float32Array(count);
  const out = outBuf && outBuf.length === count ? outBuf : new Float32Array(count);
  const d = 2 * r + 1;
  for (let y = 0; y < h; y++) {
    let s = 0;
    for (let x = -r; x <= r; x++) s += src[y * w + clamp(x, 0, w - 1)];
    for (let x = 0; x < w; x++) {
      tmp[y * w + x] = s / d;
      s += src[y * w + Math.min(w - 1, x + r + 1)] - src[y * w + Math.max(0, x - r)];
    }
  }
  for (let x = 0; x < w; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += tmp[clamp(y, 0, h - 1) * w + x];
    for (let y = 0; y < h; y++) {
      out[y * w + x] = s / d;
      s += tmp[Math.min(h - 1, y + r + 1) * w + x] - tmp[Math.max(0, y - r) * w + x];
    }
  }
  return out;
}
