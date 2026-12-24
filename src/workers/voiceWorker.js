import {
  AutoProcessor,
  WhisperForConditionalGeneration,
  env,
} from '@huggingface/transformers';

// Configure transformers.js for browser/WebView2 offline-first caching
env.allowLocalModels = false;
env.useBrowserCache = true;

export const WHISPER_MODEL_CATALOG = {
  'small.en': {
    id: 'onnx-community/whisper-small.en',
    label: 'Whisper Small (English)',
    multilingual: false,
    webgpuDtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
    wasmDtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
  },
  'large-v3-turbo': {
    id: 'onnx-community/whisper-large-v3-turbo',
    label: 'Whisper Large v3 Turbo',
    multilingual: true,
    webgpuDtype: { encoder_model: 'fp16', decoder_model_merged: 'q4' },
    wasmDtype: { encoder_model: 'q8', decoder_model_merged: 'q4' },
  },
  'base.en': {
    id: 'onnx-community/whisper-base.en',
    label: 'Whisper Base (Fast)',
    multilingual: false,
    webgpuDtype: { encoder_model: 'fp32', decoder_model_merged: 'q4' },
    wasmDtype: { encoder_model: 'q8', decoder_model_merged: 'q8' },
  },
};

let currentModelKey = null;
let currentDevice = null;
let processor = null;
let model = null;
let loadingPromise = null;

async function detectWebGpuAvailable() {
  try {
    if (typeof navigator === 'undefined' || !navigator.gpu) return false;
    const adapter = await navigator.gpu.requestAdapter();
    return Boolean(adapter);
  } catch {
    return false;
  }
}

function post(msg) {
  self.postMessage(msg);
}

async function disposeCurrentModel() {
  try {
    if (model && typeof model.dispose === 'function') {
      await model.dispose();
    }
  } catch {
    /* ignore */
  }
  model = null;
  processor = null;
  currentModelKey = null;
  currentDevice = null;
}

async function loadWhisperModel(modelKey = 'small.en', preferWebGpu = true) {
  const spec = WHISPER_MODEL_CATALOG[modelKey] || WHISPER_MODEL_CATALOG['small.en'];
  const effectiveKey = WHISPER_MODEL_CATALOG[modelKey] ? modelKey : 'small.en';

  if (model && processor && currentModelKey === effectiveKey) {
    post({
      type: 'ready',
      modelKey: effectiveKey,
      device: currentDevice,
      label: spec.label,
    });
    return;
  }

  if (loadingPromise) {
    await loadingPromise;
    if (model && processor && currentModelKey === effectiveKey) return;
  }

  loadingPromise = (async () => {
    await disposeCurrentModel();
    const hasWebGpu = preferWebGpu ? await detectWebGpuAvailable() : false;
    const devicesToTry = hasWebGpu ? ['webgpu', 'wasm'] : ['wasm'];

    let lastErr = null;
    for (const device of devicesToTry) {
      try {
        post({
          type: 'status',
          status: 'loading',
          modelKey: effectiveKey,
          device,
          message: `Loading ${spec.label} (${device.toUpperCase()})…`,
        });

        const fileProgress = new Map();
        const progress_callback = (p) => {
          if (!p) return;
          if (p.status === 'progress' && p.file) {
            fileProgress.set(p.file, {
              loaded: p.loaded || 0,
              total: p.total || 0,
              pct: typeof p.progress === 'number' ? p.progress : 0,
            });
            let loadedSum = 0;
            let totalSum = 0;
            for (const entry of fileProgress.values()) {
              loadedSum += entry.loaded;
              totalSum += entry.total;
            }
            const aggregatePct =
              totalSum > 0
                ? Math.min(100, Math.round((loadedSum / totalSum) * 100))
                : Math.round(p.progress || 0);
            post({
              type: 'progress',
              modelKey: effectiveKey,
              device,
              file: p.file,
              progress: aggregatePct,
              loadedMb: Math.round((loadedSum / (1024 * 1024)) * 10) / 10,
              totalMb: Math.round((totalSum / (1024 * 1024)) * 10) / 10,
            });
          } else if (p.status === 'initiate' || p.status === 'done') {
            post({
              type: 'status',
              status: 'loading',
              modelKey: effectiveKey,
              device,
              message:
                p.status === 'initiate'
                  ? `Fetching ${p.file || spec.label}…`
                  : `Initializing ${spec.label} (${device.toUpperCase()})…`,
            });
          }
        };

        const loadedProcessor = await AutoProcessor.from_pretrained(spec.id, {
          progress_callback,
        });
        const dtype = device === 'webgpu' ? spec.webgpuDtype : spec.wasmDtype;
        const loadedModel = await WhisperForConditionalGeneration.from_pretrained(spec.id, {
          device,
          dtype,
          progress_callback,
        });

        processor = loadedProcessor;
        model = loadedModel;
        currentModelKey = effectiveKey;
        currentDevice = device;

        post({
          type: 'ready',
          modelKey: effectiveKey,
          device,
          label: spec.label,
        });
        return;
      } catch (err) {
        lastErr = err;
        // Fall back to WASM if WebGPU failed
        if (device === 'webgpu') {
          post({
            type: 'status',
            status: 'loading',
            modelKey: effectiveKey,
            device: 'wasm',
            message: 'WebGPU unavailable for this model, falling back to CPU/WASM…',
          });
        }
      }
    }

    throw lastErr || new Error('Failed to initialize Whisper model.');
  })();

  try {
    await loadingPromise;
  } finally {
    loadingPromise = null;
  }
}

function buildConditionedDecoderInputIds(promptText, isMultilingual) {
  if (!model || !processor?.tokenizer) return null;
  const tokenizer = processor.tokenizer;

  // Build standard Whisper start tokens via model's own generation config
  const genKwargs = isMultilingual
    ? { language: 'en', task: 'transcribe', return_timestamps: false }
    : { return_timestamps: false };

  let initTokens = null;
  try {
    const genCfg = model._prepare_generation_config(null, genKwargs);
    initTokens = model._retrieve_init_tokens(genCfg);
  } catch {
    const sot = tokenizer.convert_tokens_to_ids('<|startoftranscript|>');
    const noTs = tokenizer.convert_tokens_to_ids('<|notimestamps|>');
    if (sot == null) return null;
    initTokens = [sot];
    if (isMultilingual) {
      const en = tokenizer.convert_tokens_to_ids('<|en|>');
      const tr = tokenizer.convert_tokens_to_ids('<|transcribe|>');
      if (en != null) initTokens.push(en);
      if (tr != null) initTokens.push(tr);
    }
    if (noTs != null) initTokens.push(noTs);
  }

  if (!promptText || !promptText.trim()) {
    return initTokens;
  }

  try {
    const startOfPrevId = tokenizer.convert_tokens_to_ids('<|startofprev|>');
    if (typeof startOfPrevId !== 'number' || Number.isNaN(startOfPrevId)) {
      return initTokens;
    }

    const encoded = tokenizer(promptText.trim(), { add_special_tokens: false });
    let promptIds = [];
    if (encoded?.input_ids?.data) {
      promptIds = Array.from(encoded.input_ids.data, (v) => Number(v));
    } else if (Array.isArray(encoded?.input_ids)) {
      promptIds = encoded.input_ids.map((v) => Number(v));
    }
    // Keep prompt compact (< 160 tokens) so Whisper's 448-token decoder budget stays generous
    if (promptIds.length > 160) {
      promptIds = promptIds.slice(-160);
    }
    if (promptIds.length === 0) return initTokens;

    return [startOfPrevId, ...promptIds, ...initTokens];
  } catch {
    return initTokens;
  }
}

async function transcribeAudio(requestId, audioData, promptText) {
  if (!model || !processor) {
    throw new Error('Whisper model is not loaded yet.');
  }
  const spec = WHISPER_MODEL_CATALOG[currentModelKey] || WHISPER_MODEL_CATALOG['small.en'];
  const startedAt = performance.now();

  const samples = audioData instanceof Float32Array ? audioData : new Float32Array(audioData);
  const { input_features } = await processor(samples);

  const runDecode = async (withPrompt) => {
    const decoderIds = buildConditionedDecoderInputIds(
      withPrompt ? promptText : '',
      spec.multilingual
    );
    const generateOpts = {
      input_features,
      max_new_tokens: 128,
      do_sample: false,
      num_beams: 1,
      repetition_penalty: 1.05,
      return_timestamps: false,
    };
    if (spec.multilingual) {
      generateOpts.language = 'en';
      generateOpts.task = 'transcribe';
    }
    if (decoderIds && decoderIds.length > 0) {
      generateOpts.decoder_input_ids = decoderIds;
    }

    const outputTensor = await model.generate(generateOpts);
    const rawIds = outputTensor?.data
      ? Array.from(outputTensor.data, (v) => Number(v))
      : [];

    // Strip the prompt + init prefix so prompt vocabulary never leaks into output text
    const prefixLen = decoderIds ? decoderIds.length : 0;
    const generatedOnly = prefixLen > 0 && rawIds.length > prefixLen
      ? rawIds.slice(prefixLen)
      : rawIds;

    if (generatedOnly.length === 0) return '';
    return processor.tokenizer.decode(generatedOnly, { skip_special_tokens: true }).trim();
  };

  let text = '';
  try {
    text = await runDecode(true);
  } catch {
    // Safe fallback without <|startofprev|> if a particular model build rejects longer prefix
    text = await runDecode(false);
  }

  const latencyMs = Math.round(performance.now() - startedAt);
  post({
    type: 'transcript',
    requestId,
    text,
    latencyMs,
    modelKey: currentModelKey,
    device: currentDevice,
  });
}

self.addEventListener('message', async (event) => {
  const data = event.data || {};
  try {
    if (data.type === 'load') {
      await loadWhisperModel(data.modelKey || 'small.en', data.preferWebGpu !== false);
    } else if (data.type === 'transcribe') {
      await transcribeAudio(data.requestId, data.audio, data.prompt || '');
    } else if (data.type === 'unload') {
      await disposeCurrentModel();
      post({ type: 'unloaded' });
    }
  } catch (err) {
    post({
      type: 'error',
      requestId: data.requestId || null,
      message: err?.message || String(err),
    });
  }
});
