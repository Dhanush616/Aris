import {
  initParakeet,
  isTauriRuntime,
  onParakeetProgress,
  startWhisperServer,
  stopWhisperServer,
  transcribeParakeet,
  transcribeWhisperServer,
  unloadParakeet,
} from './tauriBridge';

const TARGET_SAMPLE_RATE = 16000;
const PRE_ROLL_MS = 280;
const MIN_UTTERANCE_MS = 180;
const MAX_UTTERANCE_MS = 22000;

export const VOICE_MODEL_OPTIONS = [
  {
    id: 'base.en',
    label: 'Whisper Base (Fast)',
    sizeLabel: '~60 MB',
    description: 'Fastest browser fallback for web-only mode',
  },
  {
    id: 'small.en',
    label: 'Whisper Small (English)',
    sizeLabel: '~150 MB',
    description: 'Higher accuracy browser fallback (slower on CPU)',
  },
  {
    id: 'large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    sizeLabel: '~550 MB (WebGPU)',
    description: 'Heavy browser model (requires discrete WebGPU)',
  },
];

// Inline AudioWorklet processor source (1024-sample frames = ~21ms at 48kHz for snappy VAD)
const WORKLET_CODE = `
class ArisVoiceCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this._buffer = new Float32Array(1024);
    this._offset = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const ch = input[0];
    let i = 0;
    while (i < ch.length) {
      const space = this._buffer.length - this._offset;
      const toCopy = Math.min(space, ch.length - i);
      this._buffer.set(ch.subarray(i, i + toCopy), this._offset);
      this._offset += toCopy;
      i += toCopy;
      if (this._offset >= this._buffer.length) {
        const out = this._buffer.slice();
        this.port.postMessage(out, [out.buffer]);
        this._offset = 0;
      }
    }
    return true;
  }
}
registerProcessor('aris-voice-capture', ArisVoiceCaptureProcessor);
`;

function resampleTo16k(input, inputRate) {
  if (inputRate === TARGET_SAMPLE_RATE) return input;
  const ratio = inputRate / TARGET_SAMPLE_RATE;
  const outLength = Math.max(1, Math.round(input.length / ratio));
  const out = new Float32Array(outLength);
  for (let i = 0; i < outLength; i++) {
    const srcIdx = i * ratio;
    const i0 = Math.floor(srcIdx);
    const i1 = Math.min(i0 + 1, input.length - 1);
    const frac = srcIdx - i0;
    out[i] = input[i0] * (1 - frac) + input[i1] * frac;
  }
  return out;
}

function computeRms(samples) {
  if (!samples || samples.length === 0) return 0;
  let sum = 0;
  for (let i = 0; i < samples.length; i++) {
    sum += samples[i] * samples[i];
  }
  return Math.sqrt(sum / samples.length);
}

function concatFloat32(chunks) {
  let total = 0;
  for (const c of chunks) total += c.length;
  const out = new Float32Array(total);
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.length;
  }
  return out;
}

/**
 * Trim excess trailing silence (leaving ~90ms natural tail) and normalize quiet speech
 * so FastConformer-TDT only encodes actual spoken audio for minimum latency.
 */
function prepareUtteranceAudio(samples, trailingSilenceMs = 0) {
  let trimmed = samples;
  if (trailingSilenceMs > 120) {
    const cutSamples = Math.floor(((trailingSilenceMs - 90) / 1000) * TARGET_SAMPLE_RATE);
    const minKeep = Math.floor((MIN_UTTERANCE_MS / 1000) * TARGET_SAMPLE_RATE);
    if (cutSamples > 0 && samples.length - cutSamples >= minKeep) {
      trimmed = samples.subarray(0, samples.length - cutSamples);
    }
  }

  let peak = 0;
  for (let i = 0; i < trimmed.length; i++) {
    const a = Math.abs(trimmed[i]);
    if (a > peak) peak = a;
  }
  if (peak < 0.008) return trimmed;
  const targetPeak = 0.8;
  const gain = Math.min(4.5, Math.max(1.0, targetPeak / peak));
  if (gain <= 1.05) return trimmed;
  const out = new Float32Array(trimmed.length);
  for (let i = 0; i < trimmed.length; i++) {
    out[i] = Math.max(-1, Math.min(1, trimmed[i] * gain));
  }
  return out;
}

/**
 * Compact Int16 little-endian PCM -> Base64 encoder for ultra-fast Tauri IPC (~0.2ms).
 */
function encodeFloat32ToPcm16Base64(samples) {
  const bytes = new Uint8Array(samples.length * 2);
  const view = new DataView(bytes.buffer);
  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    view.setInt16(i * 2, Math.round(clamped * 32767), true);
  }
  // Chunked binary string conversion avoids call stack overflow on long utterances
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

export class VoiceEngineService {
  constructor(callbacks = {}) {
    this.callbacks = callbacks;

    // Default to native Rust Parakeet TDT in Tauri desktop app (~60-180ms!)
    this.backend = isTauriRuntime() ? 'parakeet' : 'builtin'; // 'parakeet' | 'native' | 'builtin'
    this.modelKey = 'base.en';
    this.preferWebGpu = true;
    this.nativeBinaryPath = '';
    this.nativeModelPath = '';
    this.silenceHangoverMs = 480;

    // Runtime states
    this.worker = null;
    this.workerReady = false;
    this.workerDevice = null;
    this.parakeetReady = false;
    this.unlistenParakeet = null;
    this.nativeReady = false;
    this.pendingRequests = new Map();
    this.reqCounter = 1;

    // Audio capture state
    this.audioCtx = null;
    this.mediaStream = null;
    this.sourceNode = null;
    this.captureNode = null;
    this.workletUrl = null;

    // Listening mode state
    this.mode = 'idle'; // 'idle' | 'continuous' | 'ptt'
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.isSpeaking = false;
    this.speechOnsetMs = 0;
    this.silenceMs = 0;
    this.noiseFloor = 0.006;
    this.lastMeterEmit = 0;

    // Sequential utterance queue
    this.utteranceQueue = [];
    this.isTranscribing = false;
  }

  configure(opts = {}) {
    if (opts.backend) {
      // Automatically map to browser fallback if not running inside Tauri desktop
      this.backend =
        !isTauriRuntime() && (opts.backend === 'parakeet' || opts.backend === 'native')
          ? 'builtin'
          : opts.backend;
    }
    if (opts.modelKey) this.modelKey = opts.modelKey;
    if (typeof opts.preferWebGpu === 'boolean') this.preferWebGpu = opts.preferWebGpu;
    if (typeof opts.nativeBinaryPath === 'string') this.nativeBinaryPath = opts.nativeBinaryPath;
    if (typeof opts.nativeModelPath === 'string') this.nativeModelPath = opts.nativeModelPath;
    if (typeof opts.silenceHangoverMs === 'number') {
      this.silenceHangoverMs = Math.max(280, Math.min(1800, opts.silenceHangoverMs));
    }
  }

  _emit(name, payload) {
    try {
      this.callbacks[name]?.(payload);
    } catch {
      /* ignore UI callback errors */
    }
  }

  _ensureWorker() {
    if (this.worker) return this.worker;
    const worker = new Worker(new URL('../workers/voiceWorker.js', import.meta.url), {
      type: 'module',
    });
    worker.addEventListener('message', (event) => {
      const msg = event.data || {};
      if (msg.type === 'status') {
        this._emit('onModelStatus', msg);
      } else if (msg.type === 'progress') {
        this._emit('onModelProgress', msg);
      } else if (msg.type === 'ready') {
        this.workerReady = true;
        this.workerDevice = msg.device;
        this._emit('onModelReady', msg);
        const p = this.pendingRequests.get('__load__');
        if (p) {
          this.pendingRequests.delete('__load__');
          p.resolve(msg);
        }
      } else if (msg.type === 'transcript') {
        const p = this.pendingRequests.get(msg.requestId);
        if (p) {
          this.pendingRequests.delete(msg.requestId);
          p.resolve({ text: msg.text, latencyMs: msg.latencyMs, device: msg.device });
        }
      } else if (msg.type === 'error') {
        if (msg.requestId && this.pendingRequests.has(msg.requestId)) {
          const p = this.pendingRequests.get(msg.requestId);
          this.pendingRequests.delete(msg.requestId);
          p.reject(new Error(msg.message || 'Voice transcription error'));
        } else if (this.pendingRequests.has('__load__')) {
          const p = this.pendingRequests.get('__load__');
          this.pendingRequests.delete('__load__');
          p.reject(new Error(msg.message || 'Voice model failed to load'));
        } else {
          this._emit('onError', msg.message || 'Voice worker error');
        }
      }
    });
    worker.addEventListener('error', (err) => {
      const message = err?.message || 'Voice worker crashed';
      for (const p of this.pendingRequests.values()) {
        p.reject(new Error(message));
      }
      this.pendingRequests.clear();
      this.workerReady = false;
      this._emit('onError', message);
    });
    this.worker = worker;
    return worker;
  }

  async ensureModelReady() {
    if (this.backend === 'parakeet') {
      if (this.parakeetReady) {
        return { loaded: true };
      }
      if (!this.unlistenParakeet) {
        this.unlistenParakeet = await onParakeetProgress((ev) => {
          if (!ev) return;
          if (ev.stage === 'downloading') {
            this._emit('onModelProgress', {
              progress: ev.progress,
              loadedMb: ev.downloadedMb,
              totalMb: ev.totalMb,
              file: ev.file,
              message: ev.message,
            });
          } else if (ev.stage === 'loading') {
            this._emit('onModelStatus', {
              status: 'loading',
              message: ev.message || 'Initializing Parakeet TDT…',
            });
          }
        });
      }
      this._emit('onModelStatus', {
        status: 'loading',
        message: 'Checking Parakeet TDT local model…',
      });
      const status = await initParakeet();
      this.parakeetReady = Boolean(status?.loaded);
      this._emit('onModelReady', {
        modelKey: 'parakeet-tdt-v3',
        device: `native-${status?.threads || 4}T`,
        label: status?.label || 'Parakeet TDT 0.6B v3 (Native)',
      });
      return status;
    }

    if (this.backend === 'native') {
      if (!this.nativeBinaryPath || !this.nativeModelPath) {
        throw new Error(
          'Select both whisper-server.exe and a GGML .bin model in Settings → Voice (or switch to Parakeet TDT).'
        );
      }
      this._emit('onModelStatus', {
        status: 'loading',
        message: 'Starting native whisper-server…',
      });
      const status = await startWhisperServer(this.nativeBinaryPath, this.nativeModelPath, 4);
      this.nativeReady = Boolean(status?.running);
      this._emit('onModelReady', {
        modelKey: 'native',
        device: 'native',
        label: 'Native whisper.cpp',
      });
      return status;
    }

    const worker = this._ensureWorker();
    return new Promise((resolve, reject) => {
      this.pendingRequests.set('__load__', { resolve, reject });
      worker.postMessage({
        type: 'load',
        modelKey: this.modelKey,
        preferWebGpu: this.preferWebGpu,
      });
    });
  }

  async _ensureAudioPipeline() {
    if (this.audioCtx && this.mediaStream && this.captureNode) {
      if (this.audioCtx.state === 'suspended') {
        await this.audioCtx.resume();
      }
      return;
    }

    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Microphone access is unavailable in this environment.');
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    this.mediaStream = stream;

    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    const ctx = new AudioCtx();
    this.audioCtx = ctx;
    const source = ctx.createMediaStreamSource(stream);
    this.sourceNode = source;

    const onFrame = (rawFloat32) => {
      const pcm16k = resampleTo16k(rawFloat32, ctx.sampleRate);
      this._processAudioFrame(pcm16k);
    };

    let usedWorklet = false;
    if (ctx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_CODE], { type: 'application/javascript' });
        const url = URL.createObjectURL(blob);
        this.workletUrl = url;
        await ctx.audioWorklet.addModule(url);
        const node = new AudioWorkletNode(ctx, 'aris-voice-capture');
        node.port.onmessage = (ev) => {
          if (ev.data instanceof Float32Array) onFrame(ev.data);
        };
        source.connect(node);
        const silentGain = ctx.createGain();
        silentGain.gain.value = 0;
        node.connect(silentGain);
        silentGain.connect(ctx.destination);
        this.captureNode = node;
        usedWorklet = true;
      } catch {
        usedWorklet = false;
      }
    }

    if (!usedWorklet) {
      const proc = ctx.createScriptProcessor(1024, 1, 1);
      proc.onaudioprocess = (ev) => {
        const ch = ev.inputBuffer.getChannelData(0);
        onFrame(new Float32Array(ch));
      };
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      source.connect(proc);
      proc.connect(silentGain);
      silentGain.connect(ctx.destination);
      this.captureNode = proc;
    }
  }

  _resetCaptureBuffers() {
    this.preRollChunks = [];
    this.preRollSamples = 0;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.isSpeaking = false;
    this.speechOnsetMs = 0;
    this.silenceMs = 0;
  }

  _processAudioFrame(pcm16k) {
    if (this.mode === 'idle') return;

    const frameMs = (pcm16k.length / TARGET_SAMPLE_RATE) * 1000;
    const rms = computeRms(pcm16k);

    const now = performance.now();
    if (now - this.lastMeterEmit >= 35) {
      this.lastMeterEmit = now;
      const level = Math.min(1, Math.max(0, (rms - 0.004) / 0.095));
      this._emit('onAudioLevel', {
        level,
        isSpeaking: this.mode === 'ptt' ? true : this.isSpeaking,
      });
    }

    // Push-to-Talk: capture everything while held, 0ms hangover on release!
    if (this.mode === 'ptt') {
      this.speechChunks.push(pcm16k);
      this.speechSamples += pcm16k.length;
      if ((this.speechSamples / TARGET_SAMPLE_RATE) * 1000 >= MAX_UTTERANCE_MS) {
        this._flushCurrentSpeech(0);
      }
      return;
    }

    // Continuous Hands-Free Mode: Fast Adaptive Noise Floor + Hysteresis VAD
    const startThreshold = Math.max(0.014, this.noiseFloor * 2.65);
    const keepThreshold = Math.max(0.01, this.noiseFloor * 1.85);

    if (!this.isSpeaking) {
      this.preRollChunks.push(pcm16k);
      this.preRollSamples += pcm16k.length;
      const maxPreRollSamples = Math.round((PRE_ROLL_MS / 1000) * TARGET_SAMPLE_RATE);
      while (this.preRollSamples > maxPreRollSamples && this.preRollChunks.length > 1) {
        const dropped = this.preRollChunks.shift();
        this.preRollSamples -= dropped.length;
      }

      if (rms >= startThreshold) {
        this.speechOnsetMs += frameMs;
        if (this.speechOnsetMs >= 42) {
          this.isSpeaking = true;
          this.silenceMs = 0;
          this.speechChunks = [...this.preRollChunks];
          this.speechSamples = this.preRollSamples;
          this.preRollChunks = [];
          this.preRollSamples = 0;
          this._emit('onSpeechStart', {});
        }
      } else {
        this.speechOnsetMs = 0;
        const clampedRms = Math.min(0.035, rms);
        this.noiseFloor = this.noiseFloor * 0.95 + clampedRms * 0.05;
      }
      return;
    }

    this.speechChunks.push(pcm16k);
    this.speechSamples += pcm16k.length;

    if (rms >= keepThreshold) {
      this.silenceMs = 0;
    } else {
      this.silenceMs += frameMs;
    }

    const totalMs = (this.speechSamples / TARGET_SAMPLE_RATE) * 1000;
    if (this.silenceMs >= this.silenceHangoverMs || totalMs >= MAX_UTTERANCE_MS) {
      this._flushCurrentSpeech(this.silenceMs);
    }
  }

  _flushCurrentSpeech(trailingSilenceMs = 0) {
    const chunks = this.speechChunks;
    const totalSamples = this.speechSamples;
    this.speechChunks = [];
    this.speechSamples = 0;
    this.isSpeaking = false;
    this.speechOnsetMs = 0;
    this.silenceMs = 0;

    if (chunks.length === 0) return;
    const durationMs = (totalSamples / TARGET_SAMPLE_RATE) * 1000;
    if (durationMs < MIN_UTTERANCE_MS) return;

    const merged = concatFloat32(chunks);
    const rms = computeRms(merged);
    if (rms < 0.006) return;

    const prepared = prepareUtteranceAudio(merged, trailingSilenceMs);
    this.utteranceQueue.push(prepared);
    this._drainUtteranceQueue();
  }

  async _drainUtteranceQueue() {
    if (this.isTranscribing) return;
    this.isTranscribing = true;

    try {
      while (this.utteranceQueue.length > 0) {
        const audio = this.utteranceQueue.shift();
        this._emit('onTranscribing', { active: true });

        const prompt =
          this.backend !== 'parakeet' && this.callbacks.getDynamicPrompt
            ? this.callbacks.getDynamicPrompt()
            : '';
        const hotwords =
          this.backend === 'parakeet' && this.callbacks.getLegalMoveHotwords
            ? this.callbacks.getLegalMoveHotwords()
            : [];

        try {
          const result = await this._runTranscription(audio, prompt, hotwords);
          this._emit('onTranscribing', { active: false });
          if (result && typeof result.text === 'string') {
            await this.callbacks.onTranscript?.(result);
          }
        } catch (err) {
          this._emit('onTranscribing', { active: false });
          this._emit('onError', err?.message || String(err));
        }
      }
    } finally {
      this.isTranscribing = false;
      this._emit('onTranscribing', { active: false });
    }
  }

  async _runTranscription(audioFloat32, prompt, hotwords = []) {
    if (this.backend === 'parakeet') {
      const pcmB64 = encodeFloat32ToPcm16Base64(audioFloat32);
      return transcribeParakeet(pcmB64, hotwords);
    }
    if (this.backend === 'native') {
      return transcribeWhisperServer(audioFloat32, prompt);
    }
    const worker = this._ensureWorker();
    const requestId = `req_${this.reqCounter++}`;
    return new Promise((resolve, reject) => {
      this.pendingRequests.set(requestId, { resolve, reject });
      const transferCopy = audioFloat32.slice();
      worker.postMessage(
        {
          type: 'transcribe',
          requestId,
          audio: transferCopy,
          prompt,
        },
        [transferCopy.buffer]
      );
    });
  }

  async startContinuous() {
    await this.ensureModelReady();
    await this._ensureAudioPipeline();
    this._resetCaptureBuffers();
    this.mode = 'continuous';
    this._emit('onModeChange', { mode: 'continuous' });
  }

  async beginPushToTalk() {
    await this.ensureModelReady();
    await this._ensureAudioPipeline();
    this._resetCaptureBuffers();
    this.mode = 'ptt';
    this.isSpeaking = true;
    this._emit('onModeChange', { mode: 'ptt' });
    this._emit('onSpeechStart', {});
  }

  endPushToTalk(resumeContinuous = false) {
    if (this.mode !== 'ptt') return;
    this._flushCurrentSpeech(0);
    if (resumeContinuous) {
      this.mode = 'continuous';
      this._emit('onModeChange', { mode: 'continuous' });
    } else {
      // Keep mic stream warm so subsequent Hold-V presses start with 0ms delay!
      this.stopListening({ keepMicWarm: true });
    }
  }

  stopListening({ keepMicWarm = false } = {}) {
    this.mode = 'idle';
    this._resetCaptureBuffers();
    this._emit('onAudioLevel', { level: 0, isSpeaking: false });
    this._emit('onModeChange', { mode: 'idle' });

    if (!keepMicWarm) {
      this._teardownAudio();
    }
  }

  _teardownAudio() {
    try {
      this.captureNode?.disconnect();
    } catch {
      /* ignore */
    }
    try {
      this.sourceNode?.disconnect();
    } catch {
      /* ignore */
    }
    if (this.mediaStream) {
      for (const track of this.mediaStream.getTracks()) {
        try {
          track.stop();
        } catch {
          /* ignore */
        }
      }
    }
    if (this.audioCtx) {
      this.audioCtx.close().catch(() => {});
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
    }
    this.captureNode = null;
    this.sourceNode = null;
    this.mediaStream = null;
    this.audioCtx = null;
    this.workletUrl = null;
  }

  async dispose() {
    this.stopListening({ keepMicWarm: false });
    if (this.unlistenParakeet) {
      try {
        this.unlistenParakeet();
      } catch {
        /* ignore */
      }
      this.unlistenParakeet = null;
    }
    if (this.parakeetReady) {
      await unloadParakeet().catch(() => {});
      this.parakeetReady = false;
    }
    if (this.worker) {
      try {
        this.worker.postMessage({ type: 'unload' });
        this.worker.terminate();
      } catch {
        /* ignore */
      }
      this.worker = null;
      this.workerReady = false;
    }
    if (this.nativeReady) {
      await stopWhisperServer().catch(() => {});
      this.nativeReady = false;
    }
  }
}
