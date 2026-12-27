// One Euro filtresi: durağanken titremeyi söndürür, hızlı harekette gecikmeyi azaltır.
const alpha = (cutoff, dt) => 1 / (1 + 1 / (2 * Math.PI * cutoff * dt));

export class OneEuro {
  constructor(minCutoff = 1.2, beta = 4, dCutoff = 1) {
    Object.assign(this, { minCutoff, beta, dCutoff, x: null, dx: 0 });
  }
  filter(value, dt, scale) {
    if (this.x === null) { this.x = value; return value; }
    const d = (value - this.x) / dt;
    this.dx += alpha(this.dCutoff, dt) * (d - this.dx);
    const cutoff = this.minCutoff + this.beta * Math.abs(this.dx / scale);
    this.x += alpha(cutoff, dt) * (value - this.x);
    return this.x;
  }
}
