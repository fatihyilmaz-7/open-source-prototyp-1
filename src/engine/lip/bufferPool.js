// Kare döngüsünde yeni TypedArray tahsisatını sıfırlayan bellek havuzu (GC takılmasını önler)
export class LipBufferPool {
  constructor() {
    this.count = 0;
    this.subCount = 0;
    this.allocations = 0;
    this.bufs = null;
    this.subBufs = null;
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
        lipProbSmooth: new Float32Array(count),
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

  acquireSub(subCount) {
    if (this.subCount !== subCount || !this.subBufs) {
      this.subCount = subCount;
      this.subBufs = {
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
    }
    return this.subBufs;
  }
}
