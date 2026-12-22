/* global AudioWorkletProcessor, registerProcessor */
const FRAMES = 2048;

/** Sammelt Ton und reicht ihn als 16-Bit-Werte weiter. */
class Capture extends AudioWorkletProcessor {
  constructor() {
    super();
    this.block = new Int16Array(FRAMES * 2);
    this.at = 0;
    this.sum = 0;
  }

  process([input]) {
    const left = input?.[0];
    const right = input?.[1] ?? left;
    // Ohne Quelle kommt nichts an; Stille hält den Strom im Takt.
    for (let i = 0; i < 128; i += 1) {
      const l = Math.max(-1, Math.min(1, left?.[i] ?? 0));
      const r = Math.max(-1, Math.min(1, right?.[i] ?? 0));
      this.block[this.at * 2] = Math.round(l * 32767);
      this.block[this.at * 2 + 1] = Math.round(r * 32767);
      this.sum += l * l + r * r;
      this.at += 1;
      if (this.at < FRAMES) continue;
      const { buffer } = this.block;
      this.port.postMessage(
        { buffer, level: Math.sqrt(this.sum / (FRAMES * 2)) },
        [buffer],
      );
      this.block = new Int16Array(FRAMES * 2);
      this.at = 0;
      this.sum = 0;
    }
    return true;
  }
}

registerProcessor('sonora-capture', Capture);
