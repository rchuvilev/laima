import { join } from 'node:path';
import { loadTransformers, modelDir, resolveDevice } from './transformers.ts';
import { LaimaError } from '../../contracts/errors.ts';
import { file as readFileAt } from '../runtime-compat.ts';

/**
 * TripoSR: a single image to a 3D scene representation (image-to-mesh).
 *
 * 🔴 WHY THIS IS NOT A transformers.js PIPELINE. TripoSR is four separate
 * ONNX graphs that must be wired by hand, and transformers.js has no
 * image-to-3d task at all. The upstream release is a 1.68 GB PyTorch
 * checkpoint; `julienkay/TripoSR` (MIT) is the ONNX conversion used here.
 *
 * Measured signatures, read from the graphs rather than assumed:
 *
 *   image_tokenizer : image              -> local_features
 *   tokenizer       : batch_size         -> tokens
 *   backbone        : hidden_states,
 *                     encoder_hidden_states -> output
 *   post_processor  : tokens             -> scene_codes
 *
 * So the flow is: encode the image, seed the learned tokens, run the
 * transformer backbone with the image features as cross-attention context,
 * and post-process into scene codes (a triplane NeRF).
 *
 * WHAT THIS DOES NOT DO: it stops at scene codes. Turning those into a mesh
 * needs marching cubes over a density field sampled from the triplane, which
 * is a renderer, not an inference step. Shipping a `.ply` of garbage would be
 * worse than returning the codes and saying so.
 */

const MODEL = 'triposr';
const GRAPHS = ['image_tokenizer.onnx', 'tokenizer.onnx', 'backbone.onnx', 'post_processor.onnx'] as const;

let sessions: Record<string, unknown> | null = null;

/** ORT's InferenceSession, reached through the runtime laima already patches. */
async function ortModule(): Promise<{
  InferenceSession: { create(b: Uint8Array, o?: unknown): Promise<OrtSession> };
  Tensor: new (type: string, data: unknown, dims: number[]) => unknown;
}> {
  // loadTransformers() lays out the patched bundles and applies every
  // musl/Bun workaround; importing ORT before it would miss them.
  await loadTransformers();
  const dir = join(process.env.TMPDIR ?? '/tmp', 'laima-lib');
  return await import(join(dir, 'ort.fixed.mjs')) as never;
}

interface OrtSession {
  inputNames: string[];
  outputNames: string[];
  run(feeds: Record<string, unknown>): Promise<Record<string, { data: Float32Array; dims: number[] }>>;
}

async function loadSessions(): Promise<Record<string, OrtSession>> {
  if (sessions) return sessions as Record<string, OrtSession>;
  const ort = await ortModule();
  const dir = modelDir(MODEL);
  const out: Record<string, OrtSession> = {};
  for (const g of GRAPHS) {
    const f = readFileAt(join(dir, g));
    if (!(await f.exists())) {
      throw new LaimaError('E_UNAVAILABLE', `TripoSR graph "${g}" is not installed`, {
        hint: `Fetch it with: sh scripts/fetch-model.sh julienkay/TripoSR ${MODEL} ${g}`,
      });
    }
    // 🔴 Bytes, not a path. ORT resolves a string path through fetch(), and
    // a filesystem path is not a URL ("fetch() URL is invalid").
    const bytes = new Uint8Array(await f.arrayBuffer());
    out[g] = await ort.InferenceSession.create(bytes, {
      executionProviders: [resolveDevice()],
    });
  }
  sessions = out;
  return out;
}

export interface SceneCodes {
  data: Float32Array;
  dims: number[];
}

/**
 * Runs the TripoSR graphs over one RGB image and returns the scene codes.
 *
 * `rgb` must already be the model's expected size (512x512) as planar
 * float data in [0,1]; laima's ffmpeg path produces the pixels and the
 * caller normalises, so no image codec is involved here either.
 */
export async function imageToSceneCodes(
  rgb: Float32Array, width: number, height: number,
): Promise<SceneCodes> {
  const ort = await ortModule();
  const s = await loadSessions();

  // 🔴 Rank 5, not 4: ORT reported "Invalid rank for input: image Got: 4
  // Expected: 5". The layout is [batch, views, channels, H, W] — TripoSR
  // accepts several camera views and a single photo is one view, not a
  // missing dimension.
  const image = new ort.Tensor('float32', rgb, [1, 1, 3, height, width]);
  const tokenized = await s['image_tokenizer.onnx']!.run({ image });
  const localFeatures = tokenized.local_features!;

  // 🔴 A SCALAR, rank 0. The graph feeds batch_size straight into an
  // Unsqueeze (read from the protobuf), so it raises the rank itself;
  // passing [1] or [1,1] made the downstream Concat complain about
  // mismatched ranks, and each fix only moved the expected rank up by one.
  const batch = new ort.Tensor('int64', BigInt64Array.from([1n]), []);
  const seeded = await s['tokenizer.onnx']!.run({ batch_size: batch });
  const tokens = seeded.tokens!;

  // 🔴 local_features comes back as [batch, views, CHANNELS, positions] —
  // measured [1,1,768,1025] — while the backbone's cross-attention wants
  // [batch, positions, channels]. Simply reshaping to rank 3 kept the axes
  // in the wrong order and failed deep inside attn2 with a MatMul dimension
  // mismatch, which names the layer rather than the real cause. The data
  // must be TRANSPOSED, not just reinterpreted.
  const [, , channels = 1, positions = 1] = localFeatures.dims;
  const ctx = new Float32Array(positions * channels);
  for (let c = 0; c < channels; c++) {
    const src = c * positions;
    for (let p = 0; p < positions; p++) ctx[p * channels + c] = localFeatures.data[src + p]!;
  }
  const lf = [1, positions, channels];

  if (process.env.LAIMA_DEBUG) {
    console.error('tokens', JSON.stringify(tokens.dims),
      'local_features', JSON.stringify(localFeatures.dims), '-> lf', JSON.stringify(lf));
  }
  const backboned = await s['backbone.onnx']!.run({
    hidden_states: new ort.Tensor('float32', tokens.data, tokens.dims),
    encoder_hidden_states: new ort.Tensor('float32', ctx, lf),
  });
  const output = backboned.output!;

  const post = await s['post_processor.onnx']!.run({
    tokens: new ort.Tensor('float32', output.data, output.dims),
  });
  const codes = post.scene_codes!;
  return { data: codes.data, dims: codes.dims };
}

/** Frees the sessions. The four graphs hold ~1.6 GB resident. */
export function resetTriposr(): void { sessions = null; }
