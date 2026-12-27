import { join } from 'node:path';
import { loadTransformers, serveModelFiles, modelDir, resolveDevice, type TransformersLib } from './transformers.ts';
import { runProcess } from '../process/spawn.ts';
import { file as readFileAt } from '../runtime-compat.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Model-backed tasks implemented on transformers.js.
 *
 * Each of these replaces a native engine the catalog declares but cannot run
 * here: whisper-cpp, llama-cpp-mtmd, sherpa/irodori, realesrgan. Upstream
 * ships no musl/aarch64 binaries for any of them, so the choice is between a
 * C++ toolchain per engine and reusing the ONNX runtime that already works.
 *
 * Pipelines are cached per process: construction dominates the cost (e5 was
 * measured at 12 s cold vs 0.5 s warm) and the pipelines are stateless.
 */

const cache = new Map<string, unknown>();

/** Files a transformers.js model asks for, resolved to real paths on disk. */
function fileMap(model: string, names: string[]): Record<string, string> {
  const dir = modelDir(model);
  const out: Record<string, string> = {};
  for (const n of names) out[n] = join(dir, n);
  return out;
}

const COMMON_JSON = [
  'config.json', 'tokenizer.json', 'tokenizer_config.json',
  'special_tokens_map.json', 'generation_config.json', 'preprocessor_config.json',
  'added_tokens.json', 'normalizer.json', 'vocab.json', 'merges.txt',
];

async function pipelineFor(
  task: string, model: string, onnx: string[], opts: Record<string, unknown> = {},
): Promise<unknown> {
  const key = `${task}:${model}`;
  const hit = cache.get(key);
  if (hit) return hit;

  const lib = await loadTransformers();
  serveModelFiles(lib, `${model}/`, fileMap(model, [...COMMON_JSON, ...onnx]));
  // device is resolved per environment: webgpu in a browser that has it,
  // wasm everywhere else. Requesting webgpu where navigator.gpu is absent
  // fails at construction instead of falling back, so it is never guessed.
  const device = resolveDevice();
  const pipe = await lib.pipeline(task, model, { dtype: 'q8', device, ...opts });
  cache.set(key, pipe);
  return pipe;
}

/**
 * Decodes any audio/video file to mono 16 kHz float samples via ffmpeg.
 *
 * The model cannot read a container; feeding it raw file bytes fails with a
 * message about tensors rather than about audio. ffmpeg's absence is reported
 * as a missing dependency, not as a decode error.
 */
export async function decodeAudio(path: string): Promise<Float32Array> {
  // 🔴 NOT via runProcess. That returns stdout as a STRING, and raw f32
  // samples are not valid UTF-8: decoding mangles them irreversibly.
  // MEASURED through the string path — samples ranged ±1e38 with 16 NaN
  // where valid audio is bounded by [-1, 1], and whisper transcribed the
  // result as "!!!!!!!!..." for both a sine tone AND real speech. Reading
  // ffmpeg's stdout as BYTES is the whole fix.
  const argv = ['ffmpeg', '-v', 'error', '-i', path, '-f', 'f32le', '-ac', '1', '-ar', '16000', '-'];
  const bytes = await readProcessBytes(argv, path);
  // A trailing partial frame would mis-align every following sample, so the
  // buffer is truncated to a whole number of 4-byte floats.
  const usable = bytes.byteLength - (bytes.byteLength % 4);
  const copy = new Uint8Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + usable));
  return new Float32Array(copy.buffer);
}

/** Runs a command and returns raw stdout bytes, on both Bun and Node. */
async function readProcessBytes(argv: string[], path: string): Promise<Uint8Array> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
  if (isBun) {
    const proc = (globalThis as unknown as {
      Bun: { spawn(a: string[], o: Record<string, unknown>): {
        stdout: ReadableStream; stderr: ReadableStream; exited: Promise<number> };
      };
    }).Bun.spawn(argv, { stdout: 'pipe', stderr: 'pipe' });
    const out = new Uint8Array(await new Response(proc.stdout).arrayBuffer());
    const code = await proc.exited;
    if (code !== 0 || out.length === 0) {
      const err = await new Response(proc.stderr).text();
      throw new LaimaError('E_EXECUTION_FAILED', `ffmpeg could not decode ${path}: ${err.slice(0, 200)}`);
    }
    return out;
  }

  const { spawn } = await import('node:child_process');
  return await new Promise<Uint8Array>((resolve, reject) => {
    const child = spawn(argv[0]!, argv.slice(1), { stdio: ['ignore', 'pipe', 'pipe'] });
    const chunks: Buffer[] = []; let err = '';
    child.stdout.on('data', (c: Buffer) => chunks.push(c));
    child.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    child.on('error', (e: Error) => reject(new LaimaError('E_UNAVAILABLE',
      `ffmpeg is required to decode audio: ${e.message}`,
      { hint: 'Install ffmpeg and ensure it is on PATH.' })));
    child.on('close', (code: number | null) => {
      const buf = Buffer.concat(chunks);
      if (code !== 0 || buf.length === 0) {
        reject(new LaimaError('E_EXECUTION_FAILED',
          `ffmpeg could not decode ${path}: ${err.slice(0, 200)}`));
        return;
      }
      resolve(new Uint8Array(buf));
    });
  });
}

export interface AsrSegment { start: number; end: number; text: string }

export async function transcribe(path: string): Promise<{ text: string; segments: AsrSegment[] }> {
  const pipe = await pipelineFor('automatic-speech-recognition', 'whisper-base', [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ]) as (a: Float32Array, o: Record<string, unknown>) => Promise<{
    text: string; chunks?: { timestamp: [number, number | null]; text: string }[];
  }>;

  const audio = await decodeAudio(path);
  const out = await pipe(audio, { return_timestamps: true, chunk_length_s: 30 });
  const segments = (out.chunks ?? []).map((c) => ({
    start: c.timestamp[0] ?? 0,
    end: c.timestamp[1] ?? c.timestamp[0] ?? 0,
    text: c.text.trim(),
  }));
  return { text: out.text.trim(), segments };
}

export async function captionImage(path: string): Promise<string> {
  const pipe = await pipelineFor('image-to-text', 'vit-gpt2-image-captioning', [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ], { processorOverrides: { do_resize: false } }) as (p: unknown, o?: Record<string, unknown>) => Promise<{ generated_text: string }[]>;
  // 🔴 A local PATH cannot be passed: the web build loads images through
  // fetch(), and a bare filesystem path is not a URL
  // ("TypeError: fetch() URL is invalid"). A data: URL carries the bytes
  // inline and needs no interceptor, so image loading stays independent of
  // the model-file interception.
  // ViT wants 224x224; ffmpeg produces exactly that, so the processor's own
  // resize (which would call sharp) is disabled.
  const image = await loadImage(path, { width: 224, height: 224 });
  const out = await pipe(image, { max_new_tokens: 64 });
  return (out[0]?.generated_text ?? '').trim();
}

/**
 * Reads an image from disk into the RawImage the pipelines expect.
 *
 * 🔴 Neither a filesystem path nor a data: URL works here. A path is not a
 * URL ("TypeError: fetch() URL is invalid"), and `RawImage.fromURL` decodes
 * through **sharp**, which this build does not carry
 * ("sharp_default is not a function").
 *
 * sharp DOES install on aarch64/musl (verified), but adding a native
 * dependency to a package whose whole claim is "no required runtime
 * dependencies" is a bad trade for decoding a PNG. ffmpeg is already a
 * declared engine and already present, so the pixels are decoded with it and
 * handed over as a raw RGB buffer — no image codec in laima, and no new
 * dependency.
 */
/** Native pixel dimensions of an image, via ffprobe. */
export async function imageSize(path: string): Promise<{ width: number; height: number }> {
  const probe = await runProcess({
    argv: ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
      '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', path],
    timeoutMs: 60_000,
  });
  const m = /(\d+)x(\d+)/.exec(probe.stdout.trim());
  if (!m) throw new LaimaError('E_EXECUTION_FAILED', `cannot read image dimensions of ${path}`);
  return { width: Number(m[1]), height: Number(m[2]) };
}

async function loadImage(path: string, size?: { width: number; height: number }): Promise<unknown> {
  const lib = await loadTransformers();
  const RawImage = (lib as unknown as {
    RawImage: new (data: Uint8ClampedArray, w: number, h: number, c: number) => unknown;
  }).RawImage;

  let width: number;
  let height: number;
  const argv = ['ffmpeg', '-v', 'error', '-i', path];

  if (size) {
    // 🔴 The RESIZE is done here too, not only the decode. transformers.js
    // calls sharp a second time inside the image processor
    // (transformers.web.js:15481), so handing it an already-correct size and
    // disabling do_resize is what keeps sharp out of the path entirely.
    width = size.width;
    height = size.height;
    argv.push('-vf', `scale=${width}:${height}`);
  } else {
    const probe = await runProcess({
      argv: ['ffprobe', '-v', 'error', '-select_streams', 'v:0',
        '-show_entries', 'stream=width,height', '-of', 'csv=p=0:s=x', path],
      timeoutMs: 60_000,
    });
    const m = /(\d+)x(\d+)/.exec(probe.stdout.trim());
    if (!m) {
      throw new LaimaError('E_EXECUTION_FAILED', `cannot read image dimensions of ${path}`, {
        hint: 'The file may not be an image ffmpeg can decode.',
      });
    }
    width = Number(m[1]);
    height = Number(m[2]);
  }

  argv.push('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-');
  const rgb = await readProcessBytes(argv, path);
  const expected = width * height * 3;
  if (rgb.byteLength < expected) {
    throw new LaimaError('E_EXECUTION_FAILED',
      `decoded ${rgb.byteLength} bytes for ${width}x${height} image, expected ${expected}`);
  }
  return new RawImage(new Uint8ClampedArray(rgb.buffer.slice(rgb.byteOffset, rgb.byteOffset + expected)), width, height, 3);
}

/**
 * Video transcription: the audio track through ASR.
 *
 * Nothing new is needed — decodeAudio already accepts any container ffmpeg
 * can open, so a video is just an audio source. This pair was listed as
 * having NO recipe while both halves existed, which is the kind of gap a
 * composition closes for free.
 */
export async function transcribeVideo(path: string): Promise<{ text: string; segments: AsrSegment[] }> {
  return transcribe(path);
}

export interface Detection {
  label: string;
  score: number;
  box: { xmin: number; ymin: number; xmax: number; ymax: number };
}

/**
 * Object detection (replaces realesrgan/rife-adjacent vision tasks and the
 * absent llama-cpp-mtmd detection path).
 *
 * DETR is fully convolutional, so the image is passed at its NATIVE size
 * rather than squashed to a fixed square: resizing to 224x224 would move
 * every returned box away from where the object actually is.
 */
export async function detectObjects(path: string, threshold = 0.5): Promise<Detection[]> {
  const pipe = await pipelineFor('object-detection', 'detr-resnet-50', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown, o?: Record<string, unknown>) => Promise<Detection[]>;
  // DETR's processor wants shortest_edge=800. Doing that scale in ffmpeg
  // means RawImage.resize -> toSharp() is never reached; the box coordinates
  // are then rescaled back to the original geometry below.
  const original = await imageSize(path);
  const scale = 800 / Math.min(original.width, original.height);
  const width = Math.round(original.width * scale);
  const height = Math.round(original.height * scale);
  const image = await loadImage(path, { width, height });
  const out = await pipe(image, { threshold, percentage: false });
  // Boxes come back in the SCALED geometry; reporting them unchanged would
  // point at the wrong pixels of the file the user passed in.
  return out.map((d) => ({
    label: d.label,
    score: Number(d.score.toFixed(4)),
    box: {
      xmin: Math.round(d.box.xmin / scale),
      ymin: Math.round(d.box.ymin / scale),
      xmax: Math.round(d.box.xmax / scale),
      ymax: Math.round(d.box.ymax / scale),
    },
  }));
}

/**
 * Image super-resolution (replaces realesrgan-ncnn, which has no binary here).
 *
 * Swin2SR is attention-based and memory-hungry: a full-size image can exhaust
 * WASM memory, so the input is capped and the model's own 2x factor is
 * reported rather than assumed.
 */
export async function upscaleImage(path: string, maxInputEdge = 256): Promise<{
  data: Uint8ClampedArray; width: number; height: number; scale: number;
}> {
  const pipe = await pipelineFor('image-to-image', 'swin2SR-classical-sr-x2-64', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown) => Promise<{ data: Uint8ClampedArray; width: number; height: number }>;

  const original = await imageSize(path);
  const longest = Math.max(original.width, original.height);
  const factor = longest > maxInputEdge ? maxInputEdge / longest : 1;
  const width = Math.max(1, Math.round(original.width * factor));
  const height = Math.max(1, Math.round(original.height * factor));

  const image = await loadImage(path, { width, height });
  const out = await pipe(image);
  return {
    data: out.data,
    width: out.width,
    height: out.height,
    // Reported from the ACTUAL output, not from the model name: a mismatch
    // between "x2" in the id and what came back would otherwise go unnoticed.
    scale: Number((out.width / width).toFixed(2)),
  };
}

/** Writes raw RGB(A) pixels to a PNG using ffmpeg, so no image codec is needed. */
export async function writePng(
  data: Uint8ClampedArray, width: number, height: number, dest: string,
): Promise<void> {
  const channels = data.length / (width * height);
  // Masks and depth maps are single-channel; captions/upscales are rgb(a).
  // gray is a real ffmpeg pix_fmt, so a 1-channel buffer needs no expansion.
  const fmt = channels === 4 ? 'rgba' : channels === 3 ? 'rgb24' : channels === 1 ? 'gray' : null;
  if (!fmt) {
    throw new LaimaError('E_EXECUTION_FAILED',
      `unexpected channel count ${channels} for ${width}x${height}`);
  }
  await writeProcessBytes([
    'ffmpeg', '-v', 'error', '-y',
    '-f', 'rawvideo', '-pix_fmt', fmt,
    '-s', `${width}x${height}`, '-i', 'pipe:0', dest,
  ], new Uint8Array(data.buffer, data.byteOffset, data.length));
}

/** Runs a command feeding bytes to stdin. Works on both Bun and Node. */
async function writeProcessBytes(argv: string[], input: Uint8Array): Promise<void> {
  const isBun = typeof (globalThis as { Bun?: unknown }).Bun !== 'undefined';
  if (isBun) {
    const proc = (globalThis as unknown as {
      Bun: { spawn(a: string[], o: Record<string, unknown>): {
        stderr: ReadableStream; exited: Promise<number> };
      };
    }).Bun.spawn(argv, { stdin: new Response(input).body, stdout: 'ignore', stderr: 'pipe' });
    const code = await proc.exited;
    if (code !== 0) {
      throw new LaimaError('E_EXECUTION_FAILED',
        `ffmpeg failed writing image: ${(await new Response(proc.stderr).text()).slice(0, 200)}`);
    }
    return;
  }
  const { spawn } = await import('node:child_process');
  await new Promise<void>((resolve, reject) => {
    const child = spawn(argv[0]!, argv.slice(1), { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    child.stderr.on('data', (c: Buffer) => { err += c.toString(); });
    child.on('error', reject);
    child.on('close', (code: number | null) => code === 0 ? resolve()
      : reject(new LaimaError('E_EXECUTION_FAILED', `ffmpeg failed writing image: ${err.slice(0, 200)}`)));
    child.stdin.write(Buffer.from(input));
    child.stdin.end();
  });
}

/**
 * Instruction-following text generation (text-to-text WITH a prompt).
 *
 * This is the pair the catalog had been declaring through llama-cpp, whose
 * binary does not exist here, and through claude-code/codex, which are
 * network services. LaMini-Flan-T5 is seq2seq and small enough to run on
 * CPU/WASM, so a prompt can finally TRANSFORM text rather than only retrieve
 * over it.
 *
 * It is genuinely small: expect short, literal completions, and judge it as
 * a 248M model rather than as a chat assistant.
 */
export async function generateText(
  instruction: string, input: string, maxNewTokens = 128,
): Promise<string> {
  const pipe = await pipelineFor('text2text-generation', 'LaMini-Flan-T5-248M', [
    'onnx/encoder_model_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
  ]) as (t: string, o?: Record<string, unknown>) => Promise<{ generated_text: string }[]>;
  const prompt = input.trim() ? `${instruction.trim()}\n\n${input.trim()}` : instruction.trim();
  const out = await pipe(prompt, { max_new_tokens: maxNewTokens });
  return (out[0]?.generated_text ?? '').trim();
}

/**
 * Text to image via a diffusion pipeline.
 *
 * Deliberately a thin wrapper: transformers.js owns the scheduler and the
 * UNet loop. Writing a DDPM sampler by hand (as ml-studio does) is a fine
 * exercise but would mean reimplementing what the runtime already does
 * correctly, and it is the UNet passes — not the schedule arithmetic — that
 * dominate the cost.
 */
export async function textToImage(
  prompt: string, opts: { steps: number; guidance: number; seed: number },
): Promise<{ data: Uint8ClampedArray; width: number; height: number }> {
  const pipe = await pipelineFor('text-to-image', 'tiny-sd-onnx', [
    'text_encoder/model.onnx', 'unet/model.onnx', 'vae_decoder/model.onnx',
  ]) as (p: string, o: Record<string, unknown>) => Promise<{
    images: { data: Uint8ClampedArray; width: number; height: number }[];
  }>;
  const out = await pipe(prompt, {
    num_inference_steps: opts.steps,
    guidance_scale: opts.guidance,
    ...(opts.seed ? { seed: opts.seed } : {}),
  });
  const img = out.images[0];
  if (!img) throw new LaimaError('E_OUTPUT_MISSING', 'the diffusion pipeline returned no image');
  return img;
}

export interface Labelled { label: string; score: number }

/** Audio classification (audio-to-json): AST over AudioSet's 527 classes. */
export async function classifyAudio(path: string, topK = 5): Promise<Labelled[]> {
  const pipe = await pipelineFor('audio-classification', 'ast-audioset', [
    'onnx/model_quantized.onnx',
  ]) as (a: Float32Array, o?: Record<string, unknown>) => Promise<Labelled[]>;
  const audio = await decodeAudio(path);
  const out = await pipe(audio, { top_k: topK });
  return out.map((r) => ({ label: r.label, score: Number(r.score.toFixed(4)) }));
}

/**
 * 🔴 Speaker diarization is NOT implemented, and the reason is recorded here
 * so it is not rediscovered.
 *
 * pyannote-segmentation-3.0 is available in ONNX and tiny (1.5 MB), but
 * transformers.js 4.x has no pipeline that runs it: the supported audio
 * tasks are audio-classification, zero-shot-audio-classification and
 * text-to-audio. Driving it would mean calling the session directly and
 * writing the frame-to-turn post-processing by hand.
 *
 * That is doable, not free, and it is honest to leave speaker-diarization
 * unclaimed rather than ship a wrapper that reports "one speaker" for every
 * file. Audio classification covers the audio-to-json pair meanwhile.
 */


/** Image classification (image-to-json): ViT over ImageNet-1k. */
export async function classifyImage(path: string, topK = 5): Promise<Labelled[]> {
  const pipe = await pipelineFor('image-classification', 'vit-base-patch16-224', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown, o?: Record<string, unknown>) => Promise<Labelled[]>;
  const image = await loadImage(path, { width: 224, height: 224 });
  const out = await pipe(image, { top_k: topK });
  return out.map((r) => ({ label: r.label, score: Number(r.score.toFixed(4)) }));
}

/**
 * Zero-shot image classification: THE PROMPT DECIDES THE LABELS.
 *
 * This is the image analogue of the semantic query over text — the caller
 * supplies candidate labels in the prompt instead of being limited to a fixed
 * class list, which is what makes "modality + prompt" meaningful for images.
 */
export async function classifyImageWithPrompt(
  path: string, labels: string[],
): Promise<Labelled[]> {
  if (labels.length === 0) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'zero-shot classification needs candidate labels', {
      hint: 'Pass them in the prompt, comma separated: --prompt "a cat, a dog, a house"',
    });
  }
  const pipe = await pipelineFor('zero-shot-image-classification', 'clip-vit-base-patch32', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown, l: string[]) => Promise<Labelled[]>;
  const image = await loadImage(path, { width: 224, height: 224 });
  const out = await pipe(image, labels);
  return out.map((r) => ({ label: r.label, score: Number(r.score.toFixed(4)) }));
}

/** Image embeddings (image-to-embedding) via CLIP's vision tower. */
export async function embedImage(path: string): Promise<number[]> {
  const pipe = await pipelineFor('image-feature-extraction', 'clip-vit-base-patch32', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown) => Promise<{ tolist(): number[][] }>;
  const image = await loadImage(path, { width: 224, height: 224 });
  const out = await pipe(image);
  return out.tolist()[0]!;
}

export interface Segment { label: string; score: number; maskPixels: number }

/**
 * Semantic segmentation (image-to-mask): SegFormer over ADE20k.
 *
 * Returns one PNG mask per detected class plus a summary. The mask is written
 * through the same ffmpeg path as every other image here, so a caller can
 * open it without laima owning an encoder.
 */
export async function segmentImage(path: string, stagingDir: string, baseName: string): Promise<Segment[]> {
  const pipe = await pipelineFor('image-segmentation', 'segformer-b0-ade', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown) => Promise<{
    label: string; score: number | null; mask: { data: Uint8ClampedArray; width: number; height: number };
  }[]>;
  const image = await loadImage(path, { width: 512, height: 512 });
  const out = await pipe(image);

  const summary: Segment[] = [];
  for (const seg of out) {
    let on = 0;
    for (const v of seg.mask.data) if (v > 0) on++;
    summary.push({
      label: seg.label,
      // score is null for semantic (non-instance) segmentation; reporting 0
      // would read as "certainly not", which is a different claim.
      score: seg.score ?? -1,
      maskPixels: on,
    });
    const safe = seg.label.replace(/[^a-z0-9]+/gi, '-').toLowerCase();
    await writePng(seg.mask.data, seg.mask.width, seg.mask.height,
      join(stagingDir, `${baseName}.${safe}.mask.png`));
  }
  return summary;
}

/** Depth estimation (image-to-image): a normalised depth map as a PNG. */
export async function estimateDepth(path: string): Promise<{
  data: Uint8ClampedArray; width: number; height: number;
}> {
  const pipe = await pipelineFor('depth-estimation', 'depth-anything-small', [
    'onnx/model_quantized.onnx',
  ]) as (i: unknown) => Promise<{
    depth: { data: Uint8ClampedArray; width: number; height: number };
  }>;
  const image = await loadImage(path, { width: 518, height: 518 });
  const out = await pipe(image);
  return out.depth;
}

/**
 * Music generation from a text description (text-to-audio / text-to-music).
 *
 * MusicGen is autoregressive over audio tokens, so cost scales with the
 * requested DURATION, not with prompt length: `maxNewTokens` is the real
 * control and 256 tokens is roughly 5 seconds at 32 kHz.
 */
export async function generateMusic(
  prompt: string, opts: { maxNewTokens: number; guidance: number },
): Promise<Speech> {
  // 🔴 NOT via pipeline('text-to-audio'). That path routes MusicGen through
  // the TTS pipeline, which calls the decoder without `input_ids` and fails
  // with "Missing the following inputs: input_ids". MusicGen is a composite
  // (text encoder + audio decoder + EnCodec) and needs its own class.
  const lib = await loadTransformers();
  const dir = modelDir('musicgen-small');
  serveModelFiles(lib, 'musicgen-small/', fileMap('musicgen-small', [
    ...COMMON_JSON,
    'onnx/text_encoder_quantized.onnx',
    'onnx/decoder_model_merged_quantized.onnx',
    'onnx/encodec_decode_quantized.onnx',
    'onnx/build_delay_pattern_mask_quantized.onnx',
  ]));
  void dir;

  const cacheKey = 'musicgen:model';
  let model = cache.get(cacheKey);
  if (!model) {
    const MG = (lib as unknown as {
      MusicgenForConditionalGeneration: {
        from_pretrained(id: string, o?: unknown): Promise<unknown>;
      };
    }).MusicgenForConditionalGeneration;
    model = await MG.from_pretrained('musicgen-small', { dtype: 'q8', device: resolveDevice() });
    cache.set(cacheKey, model);
  }
  const tokenizer = await (lib.AutoTokenizer as {
    from_pretrained(id: string): Promise<(t: string) => Record<string, unknown>>;
  }).from_pretrained('musicgen-small');

  const inputs = tokenizer(prompt);
  const generated = await (model as {
    generate(o: Record<string, unknown>): Promise<{ data: Float32Array | number[] }>;
  }).generate({
    ...inputs,
    max_new_tokens: opts.maxNewTokens,
    guidance_scale: opts.guidance,
    do_sample: true,
  });

  const raw = generated.data;
  const samples = raw instanceof Float32Array ? raw : Float32Array.from(raw);
  // MusicGen's EnCodec decoder emits 32 kHz. Reading it from the config
  // rather than hardcoding would be better, but the config does not carry
  // it; 32000 is documented by the model card and verified by the duration
  // of the produced file.
  return { samples, sampleRate: 32000 };
}

export interface Speech { samples: Float32Array; sampleRate: number }

export async function synthesise(text: string): Promise<Speech> {
  const pipe = await pipelineFor('text-to-speech', 'mms-tts-eng', [
    'onnx/model_quantized.onnx',
  ]) as (t: string) => Promise<{ audio: Float32Array; sampling_rate: number }>;
  const out = await pipe(text);
  return { samples: out.audio, sampleRate: out.sampling_rate };
}

/**
 * Minimal 16-bit PCM WAV writer.
 *
 * Written here rather than shelled out to ffmpeg: the samples are already in
 * memory, and a round trip through a temp file for a format with a 44-byte
 * header would add a dependency for no benefit.
 */
export function encodeWav(samples: Float32Array, sampleRate: number): Uint8Array {
  const n = samples.length;
  const buf = Buffer.alloc(44 + n * 2);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);        // PCM chunk size
  buf.writeUInt16LE(1, 20);         // format = PCM
  buf.writeUInt16LE(1, 22);         // channels
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * 2, 28); // byte rate
  buf.writeUInt16LE(2, 32);         // block align
  buf.writeUInt16LE(16, 34);        // bits per sample
  buf.write('data', 36);
  buf.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) {
    // Clamp before scaling: a sample slightly outside [-1,1] would wrap to
    // the opposite sign and produce an audible click.
    const s = Math.max(-1, Math.min(1, samples[i]!));
    buf.writeInt16LE(Math.round(s * 32767), 44 + i * 2);
  }
  return new Uint8Array(buf);
}

export function resetTaskCache(): void { cache.clear(); }
