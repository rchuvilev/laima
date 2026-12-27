import { join } from 'node:path';
import type { Adapter, ExecuteContext } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir } from '../fsx.ts';
import { file as readFileAt, write as writeOut } from '../runtime-compat.ts';
import { LaimaError } from '../../contracts/errors.ts';
import {
  loadTransformers, embedTexts, cosine,
  weightsPresent, runtimePresent, modelDir,
} from './transformers.ts';

/**
 * Transformers.js adapter.
 *
 * Unlike the native adapters this one does the work IN PROCESS: there is no
 * argv to build and therefore no command-injection surface at all. The
 * trade-off is that a model hangs the event loop while it runs, so every
 * recipe here is expected to be used on modest batches.
 *
 * `probe()` deliberately does NOT load a model. Loading e5 costs seconds and
 * Florence-2 costs ~26 s; doing that inside a probe would make `engine list`
 * appear to hang. Availability here means "the runtime is provisioned",
 * which is the question probe is actually asked.
 */

const MODEL_BY_RECIPE: Record<string, string> = {
  'transformers-js-text-embedding': 'multilingual-e5-small',
  'transformers-js-semantic-query': 'multilingual-e5-small',
  'transformers-js-asr': 'whisper-base',
  'transformers-js-captioning': 'vit-gpt2-image-captioning',
  'transformers-js-detection': 'detr-resnet-50',
  'transformers-js-tts': 'mms-tts-eng',
  'transformers-js-upscale': 'swin2SR-classical-sr-x2-64',
  'transformers-js-segmentation': 'segformer-b0-ade',
  'transformers-js-text-generation': 'LaMini-Flan-T5-248M',
  'transformers-js-code-generation': 'LaMini-Flan-T5-248M',
  'transformers-js-code-analysis': 'LaMini-Flan-T5-248M',
  'transformers-js-structured-extraction': 'LaMini-Flan-T5-248M',
  'transformers-js-multimodal-qa': 'LaMini-Flan-T5-248M',
  'transformers-js-depth': 'depth-anything-small',
  'transformers-js-text-to-image': 'tiny-sd-onnx',
  'transformers-js-audio-classification': 'ast-audioset',
  'transformers-js-music': 'musicgen-small',
  'transformers-js-video-transcription': 'whisper-base',
  'transformers-js-image-classification': 'vit-base-patch16-224',
  'transformers-js-zero-shot-image': 'clip-vit-base-patch32',
  'transformers-js-image-embedding': 'clip-vit-base-patch32',
};

export const transformersAdapter: Adapter = {
  id: 'transformers-js',

  async probe() {
    if (!runtimePresent()) {
      return {
        available: false, version: null,
        reason: 'the transformers.js runtime is not provisioned under ~/.laima/vendor',
      };
    }
    // The version is read from the vendored package metadata when present.
    // It is never invented: an unknown version is reported as null, because
    // "unknown" written into a fingerprint would silently merge two different
    // runtimes into one cache entry.
    let version: string | null = null;
    try {
      const meta = readFileAt(join(modelDir('..'), '..', 'vendor', 'version.json'));
      if (await meta.exists()) {
        version = ((await meta.json()) as { version?: string }).version ?? null;
      }
    } catch { version = null; }
    return { available: true, version, reason: null };
  },

  async prepare(ctx: ExecuteContext) {
    if (!runtimePresent()) {
      return {
        ready: false,
        reason: 'the transformers.js runtime is not provisioned',
        missingDependencies: ['transformers-js-runtime'],
      };
    }
    const model = MODEL_BY_RECIPE[ctx.recipe.id];
    if (model && !weightsPresent(model)) {
      return {
        ready: false,
        reason: `weights for "${model}" are not installed at ${modelDir(model)}`,
        missingDependencies: [model],
      };
    }
    return { ready: true };
  },

  async execute(ctx: ExecuteContext): Promise<void> {
    await ensureDir(ctx.stagingDir);
    switch (ctx.recipe.id) {
      case 'transformers-js-text-embedding': return embedFiles(ctx);
      case 'transformers-js-semantic-query': return semanticQuery(ctx);
      case 'transformers-js-asr': return runAsr(ctx);
      case 'transformers-js-captioning': return runCaptioning(ctx);
      case 'transformers-js-detection': return runDetection(ctx);
      case 'transformers-js-tts': return runTts(ctx);
      case 'transformers-js-upscale': return runUpscale(ctx);
      case 'transformers-js-segmentation': return runSegmentation(ctx);
      case 'transformers-js-text-generation':
      case 'transformers-js-code-generation':
      case 'transformers-js-code-analysis': return runGenerate(ctx);
      case 'transformers-js-structured-extraction': return runExtractFields(ctx);
      case 'transformers-js-multimodal-qa': return runMultimodalQa(ctx);
      case 'transformers-js-depth': return runDepth(ctx);
      case 'transformers-js-text-to-image': return runTextToImage(ctx);
      case 'transformers-js-audio-classification': return runAudioClassify(ctx);
      case 'transformers-js-music': return runMusic(ctx);
      case 'transformers-js-video-transcription': return runAsr(ctx);
      case 'transformers-js-image-classification': return runClassify(ctx);
      case 'transformers-js-zero-shot-image': return runZeroShot(ctx);
      case 'transformers-js-image-embedding': return runImageEmbed(ctx);
      default:
        throw new LaimaError('E_UNAVAILABLE',
          `recipe "${ctx.recipe.id}" has no implementation in the transformers-js adapter`);
    }
  },
};

/** One output document per input file, named after it. */
function outName(rel: string, ext: string): string {
  const base = rel.replace(/\.[^./\\]+$/, '').replace(/[\\/]/g, '_');
  return `${base}${ext}`;
}

async function runAsr(ctx: ExecuteContext): Promise<void> {
  const { transcribe } = await import('./transformers-tasks.ts');
  for (const f of ctx.files) {
    const r = await transcribe(f.absolutePath);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.transcript.json')),
      JSON.stringify({ source: f.relativePath, ...r }, null, 2));
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.txt')), `${r.text}\n`);
  }
}

async function runCaptioning(ctx: ExecuteContext): Promise<void> {
  const { captionImage } = await import('./transformers-tasks.ts');
  const rows: { source: string; caption: string }[] = [];
  for (const f of ctx.files) {
    const caption = await captionImage(f.absolutePath);
    rows.push({ source: f.relativePath, caption });
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.caption.txt')), `${caption}\n`);
  }
  await writeOut(join(ctx.stagingDir, 'captions.json'), JSON.stringify(rows, null, 2));
}

async function runDetection(ctx: ExecuteContext): Promise<void> {
  const { detectObjects } = await import('./transformers-tasks.ts');
  const threshold = clampFloat(ctx.parameters.threshold, 0, 1, 0.5);
  for (const f of ctx.files) {
    const objects = await detectObjects(f.absolutePath, threshold);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.objects.json')),
      JSON.stringify({ source: f.relativePath, threshold, count: objects.length, objects }, null, 2));
  }
}

async function runTts(ctx: ExecuteContext): Promise<void> {
  const { synthesise, encodeWav } = await import('./transformers-tasks.ts');
  for (const f of ctx.files) {
    const text = (await readFileAt(f.absolutePath).text()).trim();
    if (!text) continue;
    const speech = await synthesise(text);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.wav')),
      encodeWav(speech.samples, speech.sampleRate).buffer as ArrayBuffer);
  }
}

async function runUpscale(ctx: ExecuteContext): Promise<void> {
  const { upscaleImage, writePng } = await import('./transformers-tasks.ts');
  const maxEdge = clampInt(ctx.parameters.maxInputEdge, 32, 1024, 256);
  for (const f of ctx.files) {
    const r = await upscaleImage(f.absolutePath, maxEdge);
    await writePng(r.data, r.width, r.height,
      join(ctx.stagingDir, outName(f.relativePath, '.upscaled.png')));
  }
}

async function runClassify(ctx: ExecuteContext): Promise<void> {
  const { classifyImage } = await import('./transformers-tasks.ts');
  const topK = clampInt(ctx.parameters.topK, 1, 100, 5);
  for (const f of ctx.files) {
    const labels = await classifyImage(f.absolutePath, topK);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.labels.json')),
      JSON.stringify({ source: f.relativePath, labels }, null, 2));
  }
}

async function runZeroShot(ctx: ExecuteContext): Promise<void> {
  const { classifyImageWithPrompt } = await import('./transformers-tasks.ts');
  const labels = (ctx.instructions ?? '').split(',').map((s) => s.trim()).filter(Boolean);
  if (labels.length === 0) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'this recipe takes its labels from the prompt', {
      hint: 'e.g. --prompt "a house, a cat, a car"',
    });
  }
  for (const f of ctx.files) {
    const scored = await classifyImageWithPrompt(f.absolutePath, labels);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.labels.json')),
      JSON.stringify({ source: f.relativePath, candidates: labels, labels: scored }, null, 2));
  }
}

async function runImageEmbed(ctx: ExecuteContext): Promise<void> {
  const { embedImage } = await import('./transformers-tasks.ts');
  const records = [];
  for (const f of ctx.files) {
    const vector = await embedImage(f.absolutePath);
    records.push({ path: f.relativePath, dims: vector.length, vector });
  }
  await writeOut(join(ctx.stagingDir, 'embeddings.json'), JSON.stringify(records, null, 2));
}

async function runSegmentation(ctx: ExecuteContext): Promise<void> {
  const { segmentImage } = await import('./transformers-tasks.ts');
  for (const f of ctx.files) {
    const base = outName(f.relativePath, '');
    const segments = await segmentImage(f.absolutePath, ctx.stagingDir, base);
    await writeOut(join(ctx.stagingDir, `${base}.segments.json`),
      JSON.stringify({ source: f.relativePath, count: segments.length, segments }, null, 2));
  }
}

async function runDepth(ctx: ExecuteContext): Promise<void> {
  const { estimateDepth, writePng } = await import('./transformers-tasks.ts');
  for (const f of ctx.files) {
    const d = await estimateDepth(f.absolutePath);
    await writePng(d.data, d.width, d.height,
      join(ctx.stagingDir, outName(f.relativePath, '.depth.png')));
  }
}

async function runGenerate(ctx: ExecuteContext): Promise<void> {
  const { generateText } = await import('./transformers-tasks.ts');
  const instruction = (ctx.instructions ?? '').trim();
  if (!instruction) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'text generation needs an instruction', {
      hint: 'e.g. --prompt "Summarise in one sentence."',
    });
  }
  const maxNewTokens = clampInt(ctx.parameters.maxNewTokens, 1, 1024, 128);
  for (const f of ctx.files) {
    const input = await readFileAt(f.absolutePath).text();
    const out = await generateText(instruction, input, maxNewTokens);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.generated.txt')), `${out}\n`);
  }
}

async function runExtractFields(ctx: ExecuteContext): Promise<void> {
  const { generateText } = await import('./transformers-tasks.ts');
  const instruction = (ctx.instructions ?? '').trim();
  if (!instruction) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'field extraction needs a prompt naming the fields', {
      hint: 'e.g. --prompt "Extract the invoice number and the total amount."',
    });
  }
  for (const f of ctx.files) {
    const text = await readFileAt(f.absolutePath).text();
    const answer = await generateText(instruction, text, 128);
    // The RAW model output is preserved alongside any parse. A small model
    // often answers in prose, and discarding that into an empty object would
    // turn a visible miss into a silent one.
    let parsed: unknown = null;
    try { parsed = JSON.parse(answer); } catch { parsed = null; }
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.fields.json')),
      JSON.stringify({ source: f.relativePath, prompt: instruction, answer, parsed }, null, 2));
  }
}

/**
 * Mixed inputs answered as text: caption the images, transcribe the audio,
 * then answer the prompt over everything. A composition of recipes that
 * already work, not a single multimodal model.
 */
async function runMultimodalQa(ctx: ExecuteContext): Promise<void> {
  const { generateText, captionImage, transcribe } = await import('./transformers-tasks.ts');
  const question = (ctx.instructions ?? '').trim();
  if (!question) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'multimodal QA needs a question in the prompt');
  }
  const parts: { path: string; modality: string; text: string }[] = [];
  for (const f of [...ctx.files, ...(ctx.contextFiles ?? [])]) {
    if (f.modality === 'image') {
      parts.push({ path: f.relativePath, modality: 'image', text: await captionImage(f.absolutePath) });
    } else if (f.modality === 'audio' || f.modality === 'video') {
      parts.push({ path: f.relativePath, modality: f.modality, text: (await transcribe(f.absolutePath)).text });
    } else {
      parts.push({ path: f.relativePath, modality: 'text', text: await readFileAt(f.absolutePath).text() });
    }
  }
  const corpus = parts.map((p) => `[${p.modality}: ${p.path}] ${p.text}`).join('\n');
  const answer = await generateText(question, corpus, 128);
  await writeOut(join(ctx.stagingDir, 'answer.json'),
    JSON.stringify({ question, sources: parts, answer }, null, 2));
  await writeOut(join(ctx.stagingDir, 'answer.md'),
    `# ${question}\n\n${answer}\n\n## Sources\n\n${parts.map((p) => `- **${p.path}** (${p.modality}): ${p.text.slice(0, 200)}`).join('\n')}\n`);
}

async function runTextToImage(ctx: ExecuteContext): Promise<void> {
  const { textToImage, writePng } = await import('./transformers-tasks.ts');
  const prompt = (ctx.instructions ?? '').trim();
  if (!prompt) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'text-to-image needs a prompt describing the image', {
      hint: 'e.g. --prompt "a watercolour of a lighthouse at dusk"',
    });
  }
  const steps = clampInt(ctx.parameters.steps, 1, 100, 20);
  const guidance = clampFloat(ctx.parameters.guidance, 0, 20, 7.5);
  const seed = clampInt(ctx.parameters.seed, 0, Number.MAX_SAFE_INTEGER, 0);

  const img = await textToImage(prompt, { steps, guidance, seed });
  await writePng(img.data, img.width, img.height, join(ctx.stagingDir, 'image.png'));
  await writeOut(join(ctx.stagingDir, 'image.json'),
    JSON.stringify({ prompt, steps, guidance, seed, width: img.width, height: img.height }, null, 2));
}

async function runAudioClassify(ctx: ExecuteContext): Promise<void> {
  const { classifyAudio } = await import('./transformers-tasks.ts');
  const topK = clampInt(ctx.parameters.topK, 1, 100, 5);
  for (const f of ctx.files) {
    const labels = await classifyAudio(f.absolutePath, topK);
    await writeOut(join(ctx.stagingDir, outName(f.relativePath, '.labels.json')),
      JSON.stringify({ source: f.relativePath, labels }, null, 2));
  }
}

async function runMusic(ctx: ExecuteContext): Promise<void> {
  const { generateMusic, encodeWav } = await import('./transformers-tasks.ts');
  const prompt = (ctx.instructions ?? '').trim();
  if (!prompt) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'music generation needs a description', {
      hint: 'e.g. --prompt "lo-fi piano with soft drums"',
    });
  }
  const maxNewTokens = clampInt(ctx.parameters.maxNewTokens, 16, 1536, 256);
  const guidance = clampFloat(ctx.parameters.guidance, 0, 10, 3);
  const music = await generateMusic(prompt, { maxNewTokens, guidance });
  await writeOut(join(ctx.stagingDir, 'music.wav'),
    encodeWav(music.samples, music.sampleRate).buffer as ArrayBuffer);
}

/** Embeds every input file and writes one vector record per file. */
async function embedFiles(ctx: ExecuteContext): Promise<void> {
  const texts: string[] = [];
  for (const f of ctx.files) texts.push(await readFileAt(f.absolutePath).text());
  // e5 wants an explicit prefix; documents are passages.
  const vectors = await embedTexts(texts.map((t) => `passage: ${t}`));
  const records = ctx.files.map((f, i) => ({
    path: f.relativePath,
    dims: vectors[i]!.length,
    vector: vectors[i]!,
  }));
  await writeOut(join(ctx.stagingDir, 'embeddings.json'), JSON.stringify(records, null, 2));
}

/**
 * THE PROMPT AS A QUERY.
 *
 * This is what makes laima more than a file converter: the user's prompt is
 * not a parameter handed to a converter, it is a REQUEST executed against the
 * corpus. No generative model is involved — ranking by embedding similarity
 * answers "find/collect/which of these" without inventing text, which on this
 * device is a feature rather than a compromise: the only local generative
 * model (Florence-2-base) was measured at 78-115 s per image AND hallucinated
 * a caption for an image that contained only text.
 */
async function semanticQuery(ctx: ExecuteContext): Promise<void> {
  const prompt = (ctx.instructions ?? '').trim();
  if (!prompt) {
    throw new LaimaError('E_INVALID_ARGUMENT',
      'this recipe answers a question about the corpus, so it requires a prompt', {
        hint: 'Pass --prompt "which documents mention X" (or --prompt-file).',
      });
  }

  const topK = clampInt(ctx.parameters.topK, 1, 1000, 10);
  // minScore defaults to -1 (off) ON PURPOSE. MEASURED on this embedder:
  // an unrelated query ("quantum chromodynamics") scored 0.804 against an
  // invoice, HIGHER than the 0.803 a genuinely relevant query scored for the
  // same document. e5 cosines live in a narrow band, so an absolute
  // threshold produces confident nonsense. What DOES separate signal from
  // noise is the SPREAD across the corpus: 0.082/0.083 for meaningful
  // queries vs 0.038 for the junk one. The spread is reported instead of
  // being silently baked into a cutoff.
  const minScore = clampFloat(ctx.parameters.minScore, -1, 1, -1);

  // Context files are reference material: they participate in the search as
  // documents, but they are never rewritten. Inputs and context are kept
  // distinguishable in the output so the caller can see where a hit came from.
  const docs: { path: string; text: string; origin: 'input' | 'context' }[] = [];
  for (const f of ctx.files) {
    docs.push({ path: f.relativePath, text: await readFileAt(f.absolutePath).text(), origin: 'input' });
  }
  for (const f of ctx.contextFiles ?? []) {
    docs.push({ path: f.relativePath, text: await readFileAt(f.absolutePath).text(), origin: 'context' });
  }
  if (docs.length === 0) {
    throw new LaimaError('E_INVALID_ARGUMENT', 'no documents to query');
  }

  const [queryVec] = await embedTexts([`query: ${prompt}`]);
  const docVecs = await embedTexts(docs.map((d) => `passage: ${d.text}`));

  const ranked = docs
    .map((d, i) => ({ ...d, score: cosine(queryVec!, docVecs[i]!) }))
    .sort((a, b) => b.score - a.score)
    .filter((d) => d.score >= minScore)
    .slice(0, topK);

  const all = docs.map((_, i) => cosine(queryVec!, docVecs[i]!));
  const spread = Math.max(...all) - Math.min(...all);

  const answer = {
    query: prompt,
    documentsSearched: docs.length,
    returned: ranked.length,
    // Discrimination, not confidence: a LOW spread means the query failed to
    // separate the corpus, i.e. the ranking is probably meaningless even
    // though every score looks high.
    scoreSpread: Number(spread.toFixed(6)),
    discrimination: spread < 0.05 ? 'weak — the query barely separates these documents' : 'ok',
    results: ranked.map((r) => ({
      path: r.path,
      origin: r.origin,
      score: Number(r.score.toFixed(6)),
      excerpt: r.text.slice(0, 500),
    })),
  };
  await writeOut(join(ctx.stagingDir, 'answer.json'), JSON.stringify(answer, null, 2));

  const lines = [
    `# ${prompt}`,
    '',
    `Searched ${docs.length} document(s), returning ${ranked.length}.`,
    `Score spread ${spread.toFixed(4)}${spread < 0.05 ? ' — WEAK: this query barely separates the corpus.' : '.'}`,
    '',
    ...ranked.map((r, i) => `${i + 1}. **${r.path}** (${r.origin}, score ${r.score.toFixed(4)})\n\n   ${r.text.slice(0, 300).replace(/\n/g, ' ')}`),
  ];
  await writeOut(join(ctx.stagingDir, 'answer.md'), lines.join('\n'));
}

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

function clampFloat(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

registerAdapter(transformersAdapter);
