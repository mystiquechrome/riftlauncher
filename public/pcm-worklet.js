// Real-time audio-thread capture & anti-aliased 16 kHz resampler for TinyASR.
// Runs on the dedicated AudioWorklet thread so React renders and IPC never drop audio frames.

class RiftPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.targetRate = 16000;
    this.ratio = sampleRate / this.targetRate;
    this.passthrough = Math.abs(this.ratio - 1) < 1e-4;

    if (!this.passthrough) {
      const scale = Math.max(1, this.ratio);
      const cutoff = 0.44 / scale;
      this.halfTaps = Math.ceil(6 * scale);
      const len = this.halfTaps * 2 + 1;
      this.taps = new Float64Array(len);

      let sum = 0;
      for (let i = 0; i < len; i++) {
        const k = i - this.halfTaps;
        const sinc =
          k === 0
            ? 2 * cutoff
            : Math.sin(2 * Math.PI * cutoff * k) / (Math.PI * k);
        const win = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (len - 1));
        const v = sinc * win;
        this.taps[i] = v;
        sum += v;
      }
      if (sum !== 0) {
        for (let i = 0; i < len; i++) this.taps[i] /= sum;
      }
      this.buf = new Float32Array(this.halfTaps);
      this.pos = this.halfTaps;
    }

    this.out = [];
    this.chunkSamples = 1280; // 80 ms at 16 kHz (2x TinyASR native 40 ms frame)
    this.port.onmessage = (ev) => {
      if (ev.data === "flush" && this.out.length > 0) {
        this.emitOut();
      }
    };
  }

  emitOut() {
    const pcm = Float32Array.from(this.out);
    this.out = [];
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < pcm.length; i++) {
      const v = pcm[i];
      sumSq += v * v;
      const a = v < 0 ? -v : v;
      if (a > peak) peak = a;
    }
    const rms = pcm.length > 0 ? Math.sqrt(sumSq / pcm.length) : 0;
    this.port.postMessage({ pcm, rms, peak }, [pcm.buffer]);
  }

  resample(input) {
    if (this.passthrough) {
      for (let i = 0; i < input.length; i++) this.out.push(input[i]);
      return;
    }

    const prevLen = this.buf.length;
    const combined = new Float32Array(prevLen + input.length);
    combined.set(this.buf, 0);
    combined.set(input, prevLen);

    const limit = combined.length - this.halfTaps - 1;
    if (this.pos >= limit) {
      this.buf = combined;
      return;
    }

    const taps = this.taps;
    const tapLen = taps.length;
    const halfTaps = this.halfTaps;
    const ratio = this.ratio;
    let pos = this.pos;

    while (pos < limit) {
      const center = Math.floor(pos);
      const frac = pos - center;
      const start = center - halfTaps;
      let acc = 0;
      for (let t = 0; t < tapLen; t++) {
        const idx = start + t;
        const s0 = combined[idx];
        const s1 = combined[idx + 1];
        acc += (s0 + (s1 - s0) * frac) * taps[t];
      }
      this.out.push(acc);
      pos += ratio;
    }

    const keepFrom = Math.max(0, Math.floor(pos) - halfTaps);
    this.buf = combined.slice(keepFrom);
    this.pos = pos - keepFrom;
  }

  process(inputs) {
    const channels = inputs[0];
    if (!channels || channels.length === 0) return true;
    const c0 = channels[0];
    if (!c0 || c0.length === 0) return true;

    let mono = c0;
    if (channels.length > 1 && channels[1] && channels[1].length === c0.length) {
      mono = new Float32Array(c0.length);
      const c1 = channels[1];
      for (let i = 0; i < c0.length; i++) {
        mono[i] = 0.5 * (c0[i] + c1[i]);
      }
    }

    this.resample(mono);
    if (this.out.length >= this.chunkSamples) {
      this.emitOut();
    }
    return true;
  }
}

registerProcessor("rift-pcm-processor", RiftPcmProcessor);
