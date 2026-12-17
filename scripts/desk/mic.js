// Vivic Live web/index.html. EC Studio / Vivic Live Contributors. Apache-2.0.
class Mic extends AudioWorkletProcessor {
  constructor() { super(); this.buf = new Int16Array(320); this.n = 0; this.acc = 0; this.sum = 0; this.cnt = 0; this.prev = 0; this.ratio = sampleRate / 16000; }
  process(inputs) {
    const ch = inputs[0][0];
    if (!ch) return true;
    for (let i = 0; i < ch.length; i++) {
      this.sum += ch[i];
      this.cnt += 1;
      this.acc += 1;
      if (this.acc >= this.ratio) {
        this.acc -= this.ratio;
        const avg = this.sum / this.cnt;
        const lp = this.ratio===1 ? avg : 0.25 * this.prev + 0.75 * avg;
        this.prev = avg;
        this.sum = 0;
        this.cnt = 0;
        const s = Math.max(-1, Math.min(1, lp));
        this.buf[this.n++] = s < 0 ? s * 0x8000 : s * 0x7fff;
        if (this.n === 320) { this.port.postMessage(this.buf.buffer.slice(0)); this.n = 0; }
      }
    }
    return true;
  }
}
registerProcessor('mic', Mic);
