// One Euro filtresi: yakın çekimde durağan mikro gürültüyü ölü bölgeyle (deadband) kilitler,
// hızlı dudak hareketlerinde beta=7.0 ile gecikmeyi hızla azaltır.
const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  constructor(minCutoff = 0.45, beta = 7.0, dCutoff = 1.0, deadbandRatio = 0.002) {
    Object.assign(this, { minCutoff, beta, dCutoff, deadbandRatio, x: null, dx: 0 });
  }
  filter(value, dt, scale) {
    if (this.x === null) {
      this.x = value;
      return value;
    }
    const diff = value - this.x;
    const absDiff = Math.abs(diff);
    const db = Math.max(0, scale * this.deadbandRatio);
    // Yumuşak ölü bölge: lipW * 0.002 altındaki mikro titreşimi kilitler; aşarken sıçrama yapmaz
    if (absDiff <= db) {
      this.dx += alpha(this.dCutoff, dt) * (0 - this.dx);
      return this.x;
    }
    const effectiveVal = this.x + Math.sign(diff) * (absDiff - db);
    const d = (effectiveVal - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx / Math.max(1, scale));
    this.x += alpha(cutoff, dt) * (effectiveVal - this.x);
    return this.x;
  }
}
