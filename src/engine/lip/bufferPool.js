// Kare döngüsünde yeni TypedArray tahsisatını sıfırlayan bellek havuzu (GC takılmasını önler)
export class LipBufferPool {
  constructor() {
    this.count = 0;
    this.allocations = 0;
    this.bufs = null;
  }

  acquire(count) {
    if (this.count !== count || !this.bufs) {
      this.count = count;
      this.allocations += 1;
      this.bufs = {
        lin: new Float32Array(count * 3),
        lab: new Float32Array(count * 3),
        labA: new Float32Array(count),
        Y: new Float32Array(count),
        grad: new Float32Array(count),
        geo: new Float32Array(count),
        hole: new Float32Array(count),
        shape: new Float32Array(count),
        refinedHole: new Float32Array(count),
        core: new Float32Array(count),
        wide: new Float32Array(count),
        softEdge: new Float32Array(count),
        lipProb: new Float32Array(count),
        intProb: new Float32Array(count),
        mask: new Float32Array(count),
        maskMap: new Float32Array(count),
        alphaMap: new Float32Array(count),
        baseY: new Float32Array(count),
        blurTmp: new Float32Array(count),
        gfGuide: new Float32Array(count),
        gfMeanI: new Float32Array(count),
        gfMeanP: new Float32Array(count),
        gfII: new Float32Array(count),
        gfIP: new Float32Array(count),
        gfCorrI: new Float32Array(count),
        gfCorrIP: new Float32Array(count),
        gfA: new Float32Array(count),
        gfB: new Float32Array(count),
        gfMeanA: new Float32Array(count),
        gfMeanB: new Float32Array(count),
        gfOut: new Float32Array(count),
      };
    }
    return this.bufs;
  }
}
