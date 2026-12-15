// ============================================================
// MODULE: public/voice-capture-worklet
// Purpose: Same-origin AudioWorkletProcessor buffering mono Float32 mic frames off the main thread.
// ============================================================

class CentaurVoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buf = new Float32Array(2048);
    this._offset = 0;
  }

  process(inputs) {
    const channel = inputs[0] && inputs[0][0];
    if (!channel || channel.length === 0) return true;
    let i = 0;
    while (i < channel.length) {
      const space = this._buf.length - this._offset;
      const take = Math.min(space, channel.length - i);
      this._buf.set(channel.subarray(i, i + take), this._offset);
      this._offset += take;
      i += take;
      if (this._offset >= this._buf.length) {
        const out = this._buf;
        this.port.postMessage(out, [out.buffer]);
        this._buf = new Float32Array(2048);
        this._offset = 0;
      }
    }
    return true;
  }
}

registerProcessor('centaur-voice-capture', CentaurVoiceCaptureProcessor);
