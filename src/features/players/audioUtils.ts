export const ASR_SAMPLE_RATE = 16_000;

export function formatAudioDuration(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? Math.floor(seconds) : 0;
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, "0")}`;
}

/**
 * Stateful Hann-windowed sinc resampler (used as fallback if AudioWorklet is unavailable).
 */
class StreamingResampler {
  private readonly ratio: number;
  private readonly halfTaps: number;
  private readonly taps: Float64Array;
  private buffer: Float32Array;
  private pos: number;

  constructor(fromRate: number, toRate: number) {
    this.ratio = fromRate / toRate;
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
    this.buffer = new Float32Array(this.halfTaps);
    this.pos = this.halfTaps;
  }

  push(chunk: Float32Array): Float32Array {
    if (chunk.length === 0) return new Float32Array(0);
    const combined = new Float32Array(this.buffer.length + chunk.length);
    combined.set(this.buffer, 0);
    combined.set(chunk, this.buffer.length);

    const limit = combined.length - this.halfTaps - 1;
    if (this.pos >= limit) {
      this.buffer = combined;
      return new Float32Array(0);
    }

    const est = Math.max(0, Math.floor((limit - this.pos) / this.ratio) + 1);
    const out = new Float32Array(est);
    let outIdx = 0;
    while (this.pos < limit && outIdx < out.length) {
      const center = Math.floor(this.pos);
      const frac = this.pos - center;
      const start = center - this.halfTaps;
      let acc = 0;
      for (let t = 0; t < this.taps.length; t++) {
        const idx = start + t;
        const s0 = combined[idx];
        const s1 = combined[idx + 1];
        acc += (s0 + (s1 - s0) * frac) * this.taps[t];
      }
      out[outIdx++] = acc;
      this.pos += this.ratio;
    }

    const keepFrom = Math.max(0, Math.floor(this.pos) - this.halfTaps);
    this.buffer = combined.slice(keepFrom);
    this.pos -= keepFrom;
    return outIdx === out.length ? out : out.subarray(0, outIdx);
  }
}

export function encodeWav16k(samples: Float32Array): Blob {
  const numSamples = samples.length;
  const buf = new ArrayBuffer(44 + numSamples * 2);
  const view = new DataView(buf);
  const writeStr = (offset: number, s: string) => {
    for (let i = 0; i < s.length; i++) {
      view.setUint8(offset + i, s.charCodeAt(i));
    }
  };
  writeStr(0, "RIFF");
  view.setUint32(4, 36 + numSamples * 2, true);
  writeStr(8, "WAVE");
  writeStr(12, "fmt ");
  view.setUint32(16, 16, true); // PCM chunk size
  view.setUint16(20, 1, true); // Linear PCM
  view.setUint16(22, 1, true); // Mono
  view.setUint32(24, ASR_SAMPLE_RATE, true);
  view.setUint32(28, ASR_SAMPLE_RATE * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, "data");
  view.setUint32(40, numSamples * 2, true);

  let offset = 44;
  for (let i = 0; i < numSamples; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(
      offset,
      clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
      true
    );
    offset += 2;
  }
  return new Blob([buf], { type: "audio/wav" });
}

export function computeWaveformBars(
  samples: Float32Array,
  barCount = 34
): number[] {
  if (samples.length === 0 || barCount <= 0) {
    return Array.from({ length: Math.max(1, barCount) }, () => 0.16);
  }
  const blockSize = Math.max(1, Math.floor(samples.length / barCount));
  const raw: number[] = [];
  let maxVal = 0.001;
  for (let b = 0; b < barCount; b++) {
    const start = b * blockSize;
    const end = Math.min(samples.length, start + blockSize);
    let sumSq = 0;
    const count = Math.max(1, end - start);
    for (let i = start; i < end; i++) {
      const v = samples[i];
      sumSq += v * v;
    }
    const rms = Math.sqrt(sumSq / count);
    raw.push(rms);
    if (rms > maxVal) maxVal = rms;
  }
  return raw.map((v) => Math.max(0.14, Math.min(1, v / maxVal)));
}

export async function decodeAudioTo16kMono(
  source: Blob | string
): Promise<Float32Array> {
  const arrayBuf =
    typeof source === "string"
      ? await (await fetch(source)).arrayBuffer()
      : await source.arrayBuffer();

  const AudioCtx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext: typeof AudioContext })
      .webkitAudioContext;
  const ctx = new AudioCtx();
  try {
    const decoded = await ctx.decodeAudioData(arrayBuf.slice(0));
    const targetFrames = Math.max(
      1,
      Math.ceil(decoded.duration * ASR_SAMPLE_RATE)
    );
    const offline = new OfflineAudioContext(1, targetFrames, ASR_SAMPLE_RATE);
    const src = offline.createBufferSource();
    src.buffer = decoded;
    src.connect(offline.destination);
    src.start(0);
    const rendered = await offline.startRendering();
    return rendered.getChannelData(0).slice();
  } finally {
    await ctx.close().catch(() => {});
  }
}

export interface RecordedAudioResult {
  blob: Blob;
  file: File;
  mimeType: string;
  durationSec: number;
  waveform: number[];
  pcm16k: Float32Array;
}

export interface VoiceRecorderCallbacks {
  onLevel?: (level: number) => void;
  onChunk16k?: (chunk: Float32Array) => void;
}

export class VoiceRecorder {
  private stream: MediaStream | null = null;
  private audioCtx: AudioContext | null = null;
  private sourceNode: MediaStreamAudioSourceNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private processorNode: ScriptProcessorNode | null = null;
  private silentGain: GainNode | null = null;
  private resampler: StreamingResampler | null = null;
  private pcmChunks: Float32Array[] = [];
  private pending16k: number[] = [];
  private startedAt = 0;
  private stopped = false;
  private callbacks: VoiceRecorderCallbacks = {};
  private heardSamples = 0;
  private maxPeak = 0;
  private rawMode = true;
  private reopening = false;

  async start(callbacks: VoiceRecorderCallbacks = {}): Promise<void> {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error("микрофон недоступен в этом окружении");
    }

    this.callbacks = callbacks;
    this.pcmChunks = [];
    this.pending16k = [];
    this.stopped = false;
    this.heardSamples = 0;
    this.maxPeak = 0;
    this.rawMode = true;
    this.reopening = false;
    this.startedAt = performance.now();

    await this.openAudioGraph(true);
  }

  private async openAudioGraph(raw: boolean): Promise<void> {
    // Match official TinyASR capture: raw hardware audio without WebKit's
    // VoiceProcessingIO / AGC / noise-suppression DSP that distorts speech.
    // Automatically falls back to browser-processed audio if 2 s of raw audio is silent.
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: raw
        ? {
            echoCancellation: false,
            noiseSuppression: false,
            autoGainControl: false,
          }
        : true,
    });
    if (this.stopped) {
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.stream = stream;

    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext })
        .webkitAudioContext;
    const audioCtx = new AudioCtx();
    if (audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    if (this.stopped) {
      void audioCtx.close().catch(() => {});
      stream.getTracks().forEach((t) => t.stop());
      return;
    }
    this.audioCtx = audioCtx;
    const sourceNode = audioCtx.createMediaStreamSource(stream);
    this.sourceNode = sourceNode;

    const handlePcmChunk = (pcm: Float32Array, rms: number, peak: number) => {
      if (this.stopped) return;
      if (peak > this.maxPeak) this.maxPeak = peak;
      this.heardSamples += pcm.length;

      // Fallback to browser-processed mic if 2 seconds of raw mic delivers pure silence.
      if (
        this.rawMode &&
        !this.reopening &&
        this.heardSamples >= ASR_SAMPLE_RATE * 2 &&
        this.maxPeak < 0.001
      ) {
        this.rawMode = false;
        this.reopening = true;
        this.teardownAudioGraph();
        void this.openAudioGraph(false)
          .catch(() => {})
          .finally(() => {
            this.reopening = false;
          });
        return;
      }

      // Logarithmic-ish scaling for responsive waveform bars without clipping.
      const visualLevel = Math.min(1, Math.pow(rms * 6.5, 0.72));
      this.callbacks.onLevel?.(visualLevel);
      this.pcmChunks.push(pcm);
      this.callbacks.onChunk16k?.(pcm);
    };

    // Prefer AudioWorkletNode (runs on dedicated real-time audio thread -> zero frame drops).
    if (audioCtx.audioWorklet) {
      try {
        await audioCtx.audioWorklet.addModule("/pcm-worklet.js");
        if (this.stopped) return;
        const workletNode = new AudioWorkletNode(
          audioCtx,
          "rift-pcm-processor",
          {
            numberOfInputs: 1,
            numberOfOutputs: 0,
          }
        );
        workletNode.port.onmessage = (
          ev: MessageEvent<{ pcm: Float32Array; rms: number; peak: number }>
        ) => {
          if (ev.data?.pcm) {
            handlePcmChunk(ev.data.pcm, ev.data.rms ?? 0, ev.data.peak ?? 0);
          }
        };
        sourceNode.connect(workletNode);
        this.workletNode = workletNode;
        return;
      } catch {
        // Fall back to ScriptProcessorNode below if worklet fails to load.
      }
    }

    // Fallback path if AudioWorklet is unavailable.
    this.resampler =
      audioCtx.sampleRate === ASR_SAMPLE_RATE
        ? null
        : new StreamingResampler(audioCtx.sampleRate, ASR_SAMPLE_RATE);

    const processorNode = audioCtx.createScriptProcessor(2048, 1, 1);
    const silentGain = audioCtx.createGain();
    silentGain.gain.value = 0;

    processorNode.onaudioprocess = (ev) => {
      if (this.stopped) return;
      const input = ev.inputBuffer.getChannelData(0);
      if (!input || input.length === 0) return;

      const downsampled = this.resampler
        ? this.resampler.push(input)
        : input.slice();
      if (downsampled.length === 0) return;

      for (let i = 0; i < downsampled.length; i++) {
        this.pending16k.push(downsampled[i]);
      }

      if (this.pending16k.length >= 1280) {
        const chunk = new Float32Array(this.pending16k);
        this.pending16k = [];
        let sumSq = 0;
        let peak = 0;
        for (let i = 0; i < chunk.length; i++) {
          const v = chunk[i];
          sumSq += v * v;
          const a = v < 0 ? -v : v;
          if (a > peak) peak = a;
        }
        handlePcmChunk(chunk, Math.sqrt(sumSq / chunk.length), peak);
      }
    };

    sourceNode.connect(processorNode);
    processorNode.connect(silentGain);
    silentGain.connect(audioCtx.destination);
    this.processorNode = processorNode;
    this.silentGain = silentGain;
  }

  flushPendingChunk(): Float32Array | null {
    if (this.pending16k.length === 0) return null;
    const chunk = new Float32Array(this.pending16k);
    this.pending16k = [];
    return chunk;
  }

  async stop(): Promise<RecordedAudioResult> {
    if (this.stopped) {
      throw new Error("запись уже остановлена");
    }

    // Flush the last partial (<80 ms) tail from the AudioWorklet before shutting down.
    if (this.workletNode) {
      try {
        this.workletNode.port.postMessage("flush");
        await new Promise((r) => window.setTimeout(r, 30));
      } catch {
        // ignore
      }
    }

    this.stopped = true;
    const pending = this.flushPendingChunk();
    if (pending) this.pcmChunks.push(pending);

    this.teardownAudioGraph();

    let totalLen = 0;
    for (const c of this.pcmChunks) totalLen += c.length;
    const pcm16k = new Float32Array(totalLen);
    let offset = 0;
    for (const c of this.pcmChunks) {
      pcm16k.set(c, offset);
      offset += c.length;
    }

    const durationSec = Math.max(
      0.2,
      totalLen > 0
        ? totalLen / ASR_SAMPLE_RATE
        : (performance.now() - this.startedAt) / 1000
    );

    const blob = encodeWav16k(pcm16k);
    const file = new File([blob], `voice-${Date.now()}.wav`, {
      type: "audio/wav",
    });

    return {
      blob,
      file,
      mimeType: "audio/wav",
      durationSec,
      waveform: computeWaveformBars(pcm16k, 34),
      pcm16k,
    };
  }

  cancel(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.teardownAudioGraph();
  }

  private teardownAudioGraph(): void {
    try {
      if (this.workletNode) {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      }
      this.processorNode?.disconnect();
      this.sourceNode?.disconnect();
      this.silentGain?.disconnect();
    } catch {
      // ignore
    }
    this.workletNode = null;
    this.processorNode = null;
    this.sourceNode = null;
    this.silentGain = null;
    this.resampler = null;
    if (this.audioCtx) {
      void this.audioCtx.close().catch(() => {});
      this.audioCtx = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) {
        track.stop();
      }
      this.stream = null;
    }
  }
}
