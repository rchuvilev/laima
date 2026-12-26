import { join } from 'node:path';
import { homedir } from 'node:os';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { file as readFileAt, write as writeOut } from '../runtime-compat.ts';

/**
 * Transformers.js runtime — the ONLY engine family that actually executes a
 * model on this device.
 *
 * Why not the native engines: llama-cpp / whisper-cpp / sd-cpp are declared
 * in the catalog, but none of their binaries exist here, and building them is
 * a per-engine C++ toolchain problem. Why not onnxruntime-node: it does not
 * link against musl —
 *   Error relocating libonnxruntime.so.1: __getauxval: symbol not found
 * (__getauxval is glibc). Hence the WEB build of ORT, in-process.
 *
 * The four workarounds below were each confirmed by an observed failure on
 * Alpine/musl + Bun. They are reproduced from the same approach proven in
 * ragana; the comments are kept because every one of them looks removable
 * until it is removed.
 */

export interface TransformersLib {
  pipeline: (task: string, model: string, opts?: unknown) => Promise<unknown>;
  env: Record<string, unknown>;
  AutoTokenizer: { from_pretrained: (id: string, o?: unknown) => Promise<unknown> };
  AutoProcessor: { from_pretrained: (id: string, o?: unknown) => Promise<unknown> };
  [key: string]: unknown;
}

/** Root for weights and the vendored runtime. Overridable for tests. */
export function modelHome(): string {
  return process.env.LAIMA_HOME ?? join(homedir(), '.laima');
}

export function modelDir(modelId: string): string {
  return join(modelHome(), 'models', modelId);
}

/**
 * Are the weights for this model on disk?
 *
 * Deliberately checks a FILE, not just the directory: an interrupted download
 * leaves the directory behind, and reporting that as "present" turns a broken
 * install into a confusing runtime error much later.
 */
export function weightsPresent(modelId: string): boolean {
  const dir = modelDir(modelId);
  if (!existsSync(dir)) return false;
  return existsSync(join(dir, 'config.json'));
}

/** Where the vendored ORT wasm + transformers.web.js live. */
export function vendorDir(): string {
  return join(modelHome(), 'vendor');
}

export function runtimePresent(): boolean {
  return existsSync(join(vendorDir(), 'transformers.web.js'));
}

/**
 * Rewrites the vendored bundles so a dynamic import can resolve them.
 *
 * 🔴 transformers.web.js imports `onnxruntime-web` BY PACKAGE NAME, and Bun's
 * resolver does not find packages by name from a temp directory even with a
 * correct node_modules layout and manifests. Rewriting the specifiers to
 * ABSOLUTE PATHS is the only approach that works regardless of location.
 *
 * Order matters: ORT is patched first because it pulls in onnxruntime-common,
 * and transformers must then point at the ALREADY PATCHED ORT files.
 *
 * transformers also imports onnxruntime-common DIRECTLY, in addition to ORT.
 * Omitting that mapping fails only once node_modules is gone from disk —
 * while it is present the resolver finds the package and the defect is
 * invisible, which is exactly how it survives a local test run.
 */
async function materializeLib(): Promise<string> {
  const { mkdir } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');

  const base = join(tmpdir(), 'laima-lib');
  await mkdir(base, { recursive: true });
  const v = (n: string): string => join(vendorDir(), n);
  const b = (n: string): string => join(base, n);

  // ORT looks its wasm up BY NAME in wasmPaths, so the bundles are copied
  // next to each other under the names it expects.
  for (const name of [
    'ort.bundle.min.mjs', 'ort.webgpu.bundle.min.mjs', 'ort-common.mjs',
    'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm',
    'ort-wasm-simd-threaded.asyncify.mjs', 'ort-wasm-simd-threaded.asyncify.wasm',
    'transformers.web.js',
  ]) {
    const src = readFileAt(v(name));
    if (!(await src.exists())) continue;
    const dst = readFileAt(b(name));
    if ((await dst.exists()) && dst.size === src.size) continue;
    await writeOut(b(name), src);
  }

  const patch = async (src: string, dst: string, map: [string, string][]): Promise<void> => {
    if (await readFileAt(dst).exists()) return;
    let code = await readFileAt(src).text();
    for (const [name, path] of map) {
      code = code
        .replaceAll(`"${name}"`, JSON.stringify(path))
        .replaceAll(`'${name}'`, JSON.stringify(path));
    }
    await writeOut(dst, code);
  };

  const common = b('ort-common.mjs');
  const ortFixed = b('ort.fixed.mjs');
  const webgpuFixed = b('ort.webgpu.fixed.mjs');
  await patch(b('ort.bundle.min.mjs'), ortFixed, [['onnxruntime-common', common]]);
  if (existsSync(b('ort.webgpu.bundle.min.mjs'))) {
    await patch(b('ort.webgpu.bundle.min.mjs'), webgpuFixed, [['onnxruntime-common', common]]);
  }
  const hfFixed = b('transformers.fixed.mjs');
  await patch(b('transformers.web.js'), hfFixed, [
    ['onnxruntime-web/webgpu', existsSync(webgpuFixed) ? webgpuFixed : ortFixed],
    ['onnxruntime-web', ortFixed],
    ['onnxruntime-common', common],
  ]);
  return hfFixed;
}

let cached: TransformersLib | null = null;

/**
 * Loads Transformers.js with every workaround applied.
 *
 * Cached per process: initialisation is slow and `env` is a global object, so
 * configuring it twice would overwrite the first setup.
 */
export async function loadTransformers(): Promise<TransformersLib> {
  if (cached) return cached;

  const rawLib = join(vendorDir(), 'transformers.web.js');
  if (!existsSync(rawLib)) {
    throw new Error(
      `transformers.js runtime is not installed at ${rawLib}. `
      + `Run \`sh scripts/provision-transformers.sh\` to provision it.`,
    );
  }
  const libPath = await materializeLib();

  // WORKAROUND 1: IS_NODE_ENV is computed ONCE at module initialisation from
  // process.release.name and cannot be patched afterwards. With it set, the
  // web build takes an EMPTY branch in loadResourceFile and every load dies
  // with 'Unable to get model file path or buffer' — a message that blames
  // the model while the cause is the loading method. So process.release is
  // hidden BEFORE the dynamic import.
  // A global Symbol.for('onnxruntime') is NOT a substitute: it bypasses the
  // block that fills supportedDevices and yields 'Unsupported device: wasm'.
  const savedRelease = process.release;
  // @ts-expect-error deliberate temporary substitution
  delete process.release;
  let lib: TransformersLib;
  try {
    lib = (await import(libPath)) as TransformersLib;
  } finally {
    // @ts-expect-error restore
    process.release = savedRelease;
  }

  const env = lib.env as Record<string, any>;
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  // A VIRTUAL prefix, not a real directory: the web build fetches model files
  // by URL, so a real absolute path here produces
  // 'TypeError [ERR_INVALID_URL]: fetch() URL is invalid'. Real bytes are
  // served by serveModelFiles below.
  env.localModelPath = '/models/';

  // env.backends.onnx.wasm is created LAZILY: touching it before
  // initialisation gives 'undefined is not an object'.
  env.backends ??= {};
  env.backends.onnx ??= {};
  env.backends.onnx.wasm ??= {};

  // WORKAROUND 2: numThreads=1 is mandatory. ORT creates its worker through a
  // blob: URL, which Bun and Node do not load ('no available backend found
  // ... protocol blob:'). In a BROWSER it is the opposite.
  env.backends.onnx.wasm.numThreads = 1;
  env.backends.onnx.wasm.proxy = false;

  // WORKAROUND 3: wasmPaths MUST be a file:// URL. Given a plain path the
  // loader treats it as https: and goes to a CDN — failing offline while
  // looking like a model problem.
  env.backends.onnx.wasm.wasmPaths = pathToFileURL(libDir() + '/').href;

  // WORKAROUND 4: do NOT enable useFS. The web build does not link node:fs
  // and fails with 'node_fs_default.existsSync is not a function'.
  env.useFS = false;

  cached = lib;
  return lib;
}

/** Where the patched bundles and the wasm were laid out. */
function libDir(): string {
  return join(tmpdirSync(), 'laima-lib');
}

function tmpdirSync(): string {
  // eslint-disable-next-line @typescript-eslint/no-var-requires
  return (process.env.TMPDIR ?? '/tmp').replace(/\/$/, '');
}

/**
 * Serves model files from disk by intercepting `env.fetch`.
 *
 * The web build has no filesystem access, so every model file arrives as a
 * fetch of a virtual URL. Interceptors STACK: each model registers its own
 * files and an unrecognised request falls through to the previous handler.
 */
/**
 * Per-model preprocessor_config.json patches, applied as the file is served.
 *
 * 🔴 Why patch the FILE rather than pass pipeline options: transformers.js
 * reads these flags straight out of preprocessor_config.json, and nothing
 * passed to `pipeline()` overrides them. With do_resize left on, RawImage
 * .resize() calls toSharp() and the whole path dies with
 * "sharp_default is not a function" — sharp is absent by design here, and
 * ffmpeg has already produced the exact geometry the model needs.
 */
export const PROCESSOR_OVERRIDES: Record<string, Record<string, unknown>> = {
  'detr-resnet-50': { do_resize: false, do_pad: false },
  'vit-gpt2-image-captioning': { do_resize: false },
};

export function serveModelFiles(
  lib: TransformersLib,
  marker: string,
  files: Record<string, string>,
  aliases: Record<string, string> = {},
): void {
  const env = lib.env as Record<string, any>;
  const previous = env.fetch ?? globalThis.fetch;

  env.fetch = async (input: unknown, init?: unknown): Promise<Response> => {
    const url = typeof input === 'string' ? input : String((input as { url?: string })?.url ?? '');
    const idx = url.indexOf(marker);
    if (idx >= 0) {
      let rel = url.slice(idx + marker.length).split('?')[0] ?? '';
      rel = aliases[rel] ?? rel;
      const onDisk = files[rel];
      if (onDisk) {
        const f = readFileAt(onDisk);
        if (await f.exists()) {
          const patch = PROCESSOR_OVERRIDES[marker.replace(/\/$/, '')];
          if (patch && rel === 'preprocessor_config.json') {
            const cfg = { ...(await f.json() as Record<string, unknown>), ...patch };
            return new Response(JSON.stringify(cfg));
          }
          return new Response(await f.arrayBuffer());
        }
      }
      // A file this interceptor OWNS but cannot find is a 404, not a
      // fall-through: falling through would turn a provisioning bug into a
      // network request and break the offline guarantee silently.
      return new Response(null, { status: 404 });
    }
    return previous(input as string, init as RequestInit);
  };
}

/** Resets the process cache. Tests only. */
export function resetRuntimeCache(): void {
  cached = null;
}

let embedderPipeline: unknown = null;

/**
 * Embeds text with multilingual-e5-small (384 dims, L2-normalised).
 *
 * e5 expects a "query: " / "passage: " prefix; callers that compare a short
 * question against documents should prefix accordingly. Normalisation is done
 * by the pipeline so cosine similarity is a plain dot product.
 */
export async function embedTexts(texts: string[]): Promise<number[][]> {
  if (texts.length === 0) return [];
  const lib = await loadTransformers();
  if (!embedderPipeline) {
    const dir = modelDir('multilingual-e5-small');
    serveModelFiles(lib, 'multilingual-e5-small/', {
      'config.json': join(dir, 'config.json'),
      'tokenizer.json': join(dir, 'tokenizer.json'),
      'tokenizer_config.json': join(dir, 'tokenizer_config.json'),
      'special_tokens_map.json': join(dir, 'special_tokens_map.json'),
      'onnx/model_quantized.onnx': join(dir, 'onnx/model_quantized.onnx'),
    }, {
      // Different builds ask for either name; both map to the file we have.
      'onnx/model.onnx': 'onnx/model_quantized.onnx',
    });
    embedderPipeline = await lib.pipeline('feature-extraction', 'multilingual-e5-small', {
      dtype: 'q8',
    });
  }
  const fn = embedderPipeline as (
    t: string[], o: Record<string, unknown>,
  ) => Promise<{ tolist: () => number[][] }>;
  const out = await fn(texts, { pooling: 'mean', normalize: true });
  return out.tolist();
}

/** Cosine similarity of two L2-normalised vectors. */
export function cosine(a: number[], b: number[]): number {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i]! * b[i]!;
  return s;
}
