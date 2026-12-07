import type { Task, Port, Modality } from '../../contracts/types.ts';

/**
 * Task registry (M01). Every CATALOG.md family appears here so that
 * `laima task list` reflects the real intended surface — but a task existing
 * does NOT mean a runnable recipe exists for it. Availability is answered by
 * the recipe registry plus the system profile, never by this list.
 */

const port = (
  id: string, modality: Modality, role: string,
  mimeTypes: string[], opts: Partial<Port> = {},
): Port => ({
  id, modality, role, mimeTypes,
  required: opts.required ?? true,
  multiple: opts.multiple ?? false,
  ...(opts.maxBytes !== undefined ? { maxBytes: opts.maxBytes } : {}),
});

const TEXT_MIMES = ['text/plain', 'text/markdown'];
const AUDIO_MIMES = ['audio/wav', 'audio/mpeg', 'audio/flac', 'audio/mp4', 'audio/ogg'];
const VIDEO_MIMES = ['video/mp4', 'video/quicktime', 'video/webm', 'video/x-matroska'];
const IMAGE_MIMES = ['image/png', 'image/jpeg', 'image/webp', 'image/tiff'];

export const TASKS: Task[] = [
  // --- Text ---------------------------------------------------------------
  {
    id: 'text-generation', title: 'Text generation', family: 'text',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true })],
    outputs: [port('text', 'text', 'result', ['text/plain'])],
    modes: ['batch', 'context', 'stream'], modalityIds: ['text-to-text'],
  },
  {
    id: 'summarization', title: 'Summarization', family: 'text',
    inputs: [port('documents', 'text', 'documents', TEXT_MIMES, { multiple: true })],
    outputs: [port('summary', 'text', 'result', ['text/markdown'])],
    modes: ['batch', 'context', 'aggregate'], modalityIds: ['text-to-text'],
  },
  {
    id: 'translation', title: 'Translation', family: 'text',
    inputs: [port('source', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('translation', 'text', 'result', ['text/plain'])],
    modes: ['batch', 'context'], modalityIds: ['text-to-text'],
  },
  {
    id: 'question-answering', title: 'Question answering', family: 'text',
    inputs: [
      port('documents', 'text', 'documents', TEXT_MIMES, { multiple: true }),
      port('query', 'text', 'query', TEXT_MIMES),
    ],
    outputs: [port('answer', 'text', 'result', ['text/plain'])],
    modes: ['context'], modalityIds: ['text-to-text'],
  },
  {
    id: 'structured-extraction', title: 'Structured extraction', family: 'text',
    inputs: [port('documents', 'text', 'documents', TEXT_MIMES, { multiple: true })],
    outputs: [port('records', 'json', 'result', ['application/json'])],
    modes: ['batch', 'context'], modalityIds: ['text-to-json'],
  },
  {
    id: 'rewrite', title: 'Rewrite', family: 'text',
    inputs: [port('source', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('text', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['text-to-text'],
  },
  // --- Code ---------------------------------------------------------------
  {
    id: 'code-generation', title: 'Code generation', family: 'code',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES)],
    outputs: [port('code', 'code', 'result', ['text/plain'])],
    modes: ['batch', 'context', 'stream'], modalityIds: ['text-to-code'],
  },
  {
    id: 'code-analysis', title: 'Code analysis', family: 'code',
    inputs: [port('sources', 'code', 'documents', ['text/plain'], { multiple: true })],
    outputs: [port('report', 'text', 'result', ['text/markdown'])],
    modes: ['batch', 'context'], modalityIds: ['code-to-text'],
  },
  // --- Vision -------------------------------------------------------------
  {
    id: 'image-captioning', title: 'Image captioning', family: 'vision',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('caption', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['image-to-text'],
  },
  {
    id: 'visual-question-answering', title: 'Visual question answering', family: 'vision',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES), port('query', 'text', 'query', TEXT_MIMES)],
    outputs: [port('answer', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['image-to-text'],
  },
  {
    id: 'ocr', title: 'Optical character recognition', family: 'vision',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('text', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['image-to-text'],
  },
  // --- Image creation / restoration ---------------------------------------
  {
    id: 'text-to-image', title: 'Text to image', family: 'image-creation',
    inputs: [
      port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true }),
      port('negative', 'text', 'negative-prompt', TEXT_MIMES, { required: false }),
    ],
    outputs: [port('image', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['text-to-image'],
  },
  {
    id: 'image-to-image', title: 'Image to image', family: 'image-creation',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES), port('prompt', 'text', 'prompt', TEXT_MIMES)],
    outputs: [port('image', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-image'],
  },
  {
    id: 'inpainting', title: 'Inpainting', family: 'image-creation',
    inputs: [
      port('image', 'image', 'source', IMAGE_MIMES),
      port('mask', 'mask', 'mask', ['image/png']),
      port('prompt', 'text', 'prompt', TEXT_MIMES),
    ],
    outputs: [port('image', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-image'],
  },
  {
    id: 'upscale', title: 'Upscale', family: 'image-restoration',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('image', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-image'],
  },
  {
    id: 'background-removal', title: 'Background removal', family: 'image-restoration',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('image', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-image'],
  },
  // --- Vision analytics ---------------------------------------------------
  {
    id: 'image-classification', title: 'Image classification', family: 'vision-analytics',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('labels', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['image-to-json'],
  },
  {
    id: 'object-detection', title: 'Object detection', family: 'vision-analytics',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('annotations', 'annotation', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['image-to-annotation'],
  },
  {
    id: 'segmentation', title: 'Segmentation', family: 'vision-analytics',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('mask', 'mask', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-mask'],
  },
  {
    id: 'depth-estimation', title: 'Depth estimation', family: 'vision-analytics',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('depth', 'image', 'result', ['image/png'])],
    modes: ['batch'], modalityIds: ['image-to-image'],
  },
  // --- Speech -------------------------------------------------------------
  {
    id: 'speech-recognition', title: 'Speech recognition', family: 'speech-recognition',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [
      port('transcript', 'text', 'result', ['text/plain']),
      port('subtitles', 'text', 'subtitles', ['application/x-subrip'], { required: false }),
    ],
    modes: ['batch'], modalityIds: ['audio-to-text'],
  },
  {
    id: 'speech-translation', title: 'Speech translation', family: 'speech-recognition',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [port('transcript', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['audio-to-text'],
  },
  {
    id: 'text-to-speech', title: 'Text to speech', family: 'speech-synthesis',
    inputs: [port('text', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('audio', 'audio', 'result', ['audio/wav'])],
    modes: ['batch'], modalityIds: ['text-to-audio'],
  },
  {
    id: 'speaker-diarization', title: 'Speaker diarization', family: 'audio-analytics',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [port('segments', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['audio-to-json'],
  },
  {
    id: 'audio-classification', title: 'Audio classification', family: 'audio-analytics',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [port('labels', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['audio-to-json'],
  },
  {
    id: 'speech-denoise', title: 'Speech denoise', family: 'audio-enhancement',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [port('audio', 'audio', 'result', ['audio/wav'])],
    modes: ['batch'], modalityIds: ['audio-to-audio'],
  },
  {
    id: 'source-separation', title: 'Source separation', family: 'audio-enhancement',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES, { multiple: true })],
    outputs: [port('stems', 'audio', 'result', ['audio/wav'], { multiple: true })],
    modes: ['batch'], modalityIds: ['audio-to-audio'],
  },
  // --- Music / sound ------------------------------------------------------
  {
    id: 'text-to-music', title: 'Text to music', family: 'music',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true })],
    outputs: [port('audio', 'audio', 'result', ['audio/wav'])],
    modes: ['batch'], modalityIds: ['text-to-audio'],
  },
  {
    id: 'text-to-sound', title: 'Text to sound effect', family: 'music',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true })],
    outputs: [port('audio', 'audio', 'result', ['audio/wav'])],
    modes: ['batch'], modalityIds: ['text-to-audio'],
  },
  // --- Video --------------------------------------------------------------
  {
    id: 'text-to-video', title: 'Text to video', family: 'video-generation',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true })],
    outputs: [port('video', 'video', 'result', ['video/mp4'])],
    modes: ['batch'], modalityIds: ['text-to-video'],
  },
  {
    id: 'image-to-video', title: 'Image to video', family: 'video-generation',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES), port('prompt', 'text', 'prompt', TEXT_MIMES, { required: false })],
    outputs: [port('video', 'video', 'result', ['video/mp4'])],
    modes: ['batch'], modalityIds: ['image-to-video'],
  },
  {
    id: 'video-upscale', title: 'Video upscale', family: 'video-restoration',
    inputs: [port('video', 'video', 'source', VIDEO_MIMES, { multiple: true })],
    outputs: [port('video', 'video', 'result', ['video/mp4'])],
    modes: ['batch'], modalityIds: ['video-to-video'],
  },
  {
    id: 'frame-interpolation', title: 'Frame interpolation', family: 'video-restoration',
    inputs: [port('video', 'video', 'source', VIDEO_MIMES, { multiple: true })],
    outputs: [port('video', 'video', 'result', ['video/mp4'])],
    modes: ['batch'], modalityIds: ['video-to-video'],
  },
  {
    id: 'video-transcription', title: 'Video transcription', family: 'video-understanding',
    inputs: [port('video', 'video', 'source', VIDEO_MIMES, { multiple: true })],
    outputs: [port('transcript', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['video-to-text'],
  },
  {
    id: 'video-captioning', title: 'Video captioning', family: 'video-understanding',
    inputs: [port('video', 'video', 'source', VIDEO_MIMES, { multiple: true })],
    outputs: [port('caption', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['video-to-text'],
  },
  // --- 3D -----------------------------------------------------------------
  {
    id: 'text-to-3d', title: 'Text to 3D', family: 'spatial',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES, { multiple: true })],
    outputs: [port('mesh', 'mesh', 'result', ['model/gltf-binary'])],
    modes: ['batch'], modalityIds: ['text-to-mesh'],
  },
  {
    id: 'image-to-3d', title: 'Image to 3D', family: 'spatial',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('mesh', 'mesh', 'result', ['model/gltf-binary'])],
    modes: ['batch'], modalityIds: ['image-to-mesh'],
  },
  // --- Documents ----------------------------------------------------------
  {
    id: 'extract-text', title: 'Extract text from documents', family: 'documents',
    inputs: [port('document', 'document', 'source', ['application/pdf', 'application/epub+zip'], { multiple: true })],
    outputs: [port('text', 'text', 'result', ['text/plain'])],
    modes: ['batch'], modalityIds: ['document-to-text'],
  },
  {
    id: 'extract-fields', title: 'Extract document fields', family: 'documents',
    inputs: [port('document', 'document', 'source', ['application/pdf'], { multiple: true })],
    outputs: [port('fields', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['document-to-json'],
  },
  // --- Embeddings / retrieval ---------------------------------------------
  {
    id: 'text-embedding', title: 'Text embedding', family: 'embeddings',
    inputs: [port('text', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('vectors', 'embedding', 'result', ['application/json'])],
    modes: ['batch', 'aggregate'], modalityIds: ['text-to-embedding'],
  },
  {
    id: 'image-embedding', title: 'Image embedding', family: 'embeddings',
    inputs: [port('image', 'image', 'source', IMAGE_MIMES, { multiple: true })],
    outputs: [port('vectors', 'embedding', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['image-to-embedding'],
  },
  {
    id: 'reranking', title: 'Reranking', family: 'embeddings',
    inputs: [
      port('documents', 'text', 'documents', TEXT_MIMES, { multiple: true }),
      port('query', 'text', 'query', TEXT_MIMES),
    ],
    outputs: [port('ranking', 'json', 'result', ['application/json'])],
    modes: ['context'], modalityIds: ['text-to-json'],
  },
  {
    id: 'semantic-similarity', title: 'Semantic similarity', family: 'embeddings',
    inputs: [port('documents', 'text', 'documents', TEXT_MIMES, { multiple: true })],
    outputs: [port('scores', 'json', 'result', ['application/json'])],
    modes: ['aggregate'], modalityIds: ['text-to-json'],
  },
  // --- Structured data / time series --------------------------------------
  {
    id: 'data-analysis', title: 'Tabular data analysis', family: 'structured-data',
    inputs: [port('table', 'table', 'source', ['text/csv', 'text/tab-separated-values'], { multiple: true })],
    outputs: [port('report', 'json', 'result', ['application/json'])],
    modes: ['batch', 'aggregate'], modalityIds: ['table-to-json'],
  },
  {
    id: 'forecasting', title: 'Time series forecasting', family: 'timeseries',
    inputs: [port('series', 'timeseries', 'source', ['text/csv', 'application/json'], { multiple: true })],
    outputs: [port('forecast', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['timeseries-to-json'],
  },
  {
    id: 'anomaly-detection', title: 'Anomaly detection', family: 'timeseries',
    inputs: [port('series', 'timeseries', 'source', ['text/csv', 'application/json'], { multiple: true })],
    outputs: [port('anomalies', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['timeseries-to-json'],
  },
  // --- Mixed / streams / actions ------------------------------------------
  {
    id: 'multimodal-qa', title: 'Multimodal question answering', family: 'mixed',
    inputs: [
      port('context', 'mixed', 'documents', ['*/*'], { multiple: true }),
      port('query', 'text', 'query', TEXT_MIMES),
    ],
    outputs: [port('answer', 'text', 'result', ['text/plain'])],
    modes: ['context'], modalityIds: ['mixed-to-text'],
  },
  {
    id: 'streaming-text', title: 'Streaming text generation', family: 'streams',
    inputs: [port('prompt', 'text', 'prompt', TEXT_MIMES)],
    outputs: [port('text', 'text', 'result', ['text/plain'])],
    modes: ['stream'], modalityIds: ['text-to-text'],
  },
  {
    id: 'bounded-live-asr', title: 'Bounded live speech recognition', family: 'streams',
    inputs: [port('audio', 'audio', 'source', AUDIO_MIMES)],
    outputs: [port('transcript', 'text', 'result', ['text/plain'])],
    modes: ['stream'], modalityIds: ['audio-to-text'],
  },
  {
    id: 'tool-call-structured-output', title: 'Structured tool-call output', family: 'actions',
    inputs: [port('observation', 'observation', 'source', ['application/json'], { multiple: true })],
    // Action outputs are DATA. laima never executes them (S05).
    outputs: [port('actions', 'action', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['observation-to-action'],
  },
  // --- Deterministic utilities (no model weights, R04) ---------------------
  {
    id: 'audio-extract', title: 'Extract audio from video', family: 'utilities',
    inputs: [port('video', 'video', 'source', VIDEO_MIMES, { multiple: true })],
    outputs: [port('audio', 'audio', 'result', ['audio/wav'])],
    modes: ['batch'], modalityIds: ['video-to-audio'],
  },
  {
    id: 'convert', title: 'Convert media format', family: 'utilities',
    inputs: [port('source', 'mixed', 'source', ['*/*'], { multiple: true })],
    outputs: [port('converted', 'mixed', 'result', ['*/*'])],
    modes: ['batch'], modalityIds: ['mixed-to-mixed'],
  },
  {
    id: 'chunk', title: 'Chunk text', family: 'utilities',
    inputs: [port('text', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('chunks', 'json', 'result', ['application/json'])],
    modes: ['batch'], modalityIds: ['text-to-json'],
  },
  {
    id: 'merge', title: 'Merge text files', family: 'utilities',
    inputs: [port('parts', 'text', 'source', TEXT_MIMES, { multiple: true })],
    outputs: [port('merged', 'text', 'result', ['text/plain'])],
    modes: ['aggregate'], modalityIds: ['text-to-text'],
  },
  {
    id: 'index', title: 'Index a folder', family: 'utilities',
    inputs: [port('files', 'mixed', 'source', ['*/*'], { multiple: true })],
    outputs: [port('index', 'json', 'result', ['application/json'])],
    modes: ['aggregate'], modalityIds: ['mixed-to-json'],
  },
  {
    id: 'export', title: 'Export artifacts', family: 'utilities',
    inputs: [port('files', 'mixed', 'source', ['*/*'], { multiple: true })],
    outputs: [port('bundle', 'json', 'result', ['application/json'])],
    modes: ['aggregate'], modalityIds: ['mixed-to-json'],
  },
  {
    // A user-written Bun script as the step's processor. Ports are `mixed`
    // because the script decides what it reads and writes; laima's contribution
    // is the sandbox-ish boundary (staging dir, argv-only spawn, trust grant),
    // not a guess about the data shape.
    id: 'script', title: 'Run a Bun script', family: 'utilities',
    inputs: [port('source', 'mixed', 'source', ['*/*'], { multiple: true })],
    outputs: [port('result', 'mixed', 'result', ['*/*'], { multiple: true })],
    modes: ['batch', 'aggregate', 'context'], modalityIds: ['mixed-to-mixed'],
  },
];

const BY_ID = new Map(TASKS.map((t) => [t.id, t]));

export function getTask(id: string): Task | null {
  return BY_ID.get(id) ?? null;
}

export function listTasks(filter?: { family?: string; inputModality?: Modality; mode?: string }): Task[] {
  return TASKS.filter((t) => {
    if (filter?.family && t.family !== filter.family) return false;
    if (filter?.inputModality && !t.inputs.some((p) => p.modality === filter.inputModality || p.modality === 'mixed')) return false;
    if (filter?.mode && !t.modes.includes(filter.mode as never)) return false;
    return true;
  });
}

export function taskFamilies(): string[] {
  return [...new Set(TASKS.map((t) => t.family))].sort();
}
