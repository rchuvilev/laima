import type { Engine } from '../../contracts/types.ts';

/**
 * Engine registry. `builtin` engines ship with the CLI and need no install.
 * `native-cli` engines are detected on PATH or under $LAIMA_HOME/engines; they
 * are never auto-installed and never invoked through a shell (R01).
 */
export const ENGINES: Engine[] = [
  {
    id: 'builtin',
    title: 'laima builtin (deterministic, no model weights)',
    kind: 'builtin',
    license: 'MIT',
  },
  {
    id: 'bun-script',
    title: 'Bun (user-supplied script)',
    kind: 'builtin',
    license: 'MIT (runtime); the script itself is the user\'s own code',
    homepage: 'https://bun.sh/',
  },
  {
    id: 'claude-code',
    title: 'Claude Code (agent CLI used as a text model)',
    kind: 'native-cli',
    binary: 'claude',
    versionArgs: ['--version'],
    versionPattern: '(\\d+\\.\\d+\\.\\d+)',
    license: 'Proprietary (Anthropic); requires the user\'s own account',
    homepage: 'https://claude.ai/code',
  },
  {
    id: 'codex',
    title: 'Codex (agent CLI used as a text model)',
    kind: 'native-cli',
    binary: 'codex',
    versionArgs: ['--version'],
    versionPattern: '(\\d+\\.\\d+\\.\\d+)',
    license: 'Apache-2.0 (CLI); requires the user\'s own provider account',
    homepage: 'https://github.com/openai/codex',
  },
  {
    id: 'ffmpeg',
    title: 'FFmpeg',
    kind: 'native-cli',
    binary: 'ffmpeg',
    versionArgs: ['-version'],
    versionPattern: 'ffmpeg version (\\S+)',
    license: 'LGPL-2.1-or-later / GPL-2.0-or-later depending on build',
    homepage: 'https://ffmpeg.org/',
  },
  {
    id: 'ffprobe',
    title: 'ffprobe (media validation)',
    kind: 'native-cli',
    binary: 'ffprobe',
    versionArgs: ['-version'],
    versionPattern: 'ffprobe version (\\S+)',
    license: 'LGPL-2.1-or-later / GPL-2.0-or-later depending on build',
    homepage: 'https://ffmpeg.org/',
  },
  {
    id: 'llama-cpp',
    title: 'llama.cpp',
    kind: 'native-cli',
    binary: 'llama-cli',
    versionArgs: ['--version'],
    versionPattern: 'version: (\\S+)',
    license: 'MIT',
    homepage: 'https://github.com/ggml-org/llama.cpp',
  },
  {
    id: 'llama-cpp-embedding',
    title: 'llama.cpp (embedding mode)',
    kind: 'native-cli',
    binary: 'llama-embedding',
    versionArgs: ['--version'],
    versionPattern: 'version: (\\S+)',
    license: 'MIT',
    homepage: 'https://github.com/ggml-org/llama.cpp',
  },
  {
    id: 'llama-cpp-mtmd',
    title: 'llama.cpp multimodal CLI (llama-mtmd-cli)',
    kind: 'native-cli',
    // VLMs in llama.cpp are driven by llama-mtmd-cli, NOT llama-cli: it is the
    // binary that accepts an --mmproj projector alongside the LM weights.
    binary: 'llama-mtmd-cli',
    versionArgs: ['--version'],
    versionPattern: 'version: (\\S+)',
    license: 'MIT',
    homepage: 'https://github.com/ggml-org/llama.cpp',
  },
  {
    id: 'whisper-cpp',
    title: 'whisper.cpp',
    kind: 'native-cli',
    binary: 'whisper-cli',
    versionArgs: ['--help'],
    license: 'MIT',
    homepage: 'https://github.com/ggml-org/whisper.cpp',
  },
  {
    id: 'stable-diffusion-cpp',
    title: 'stable-diffusion.cpp',
    kind: 'native-cli',
    binary: 'sd',
    versionArgs: ['--help'],
    license: 'MIT',
    homepage: 'https://github.com/leejet/stable-diffusion.cpp',
  },
  {
    id: 'sherpa-onnx',
    title: 'sherpa-onnx',
    kind: 'native-cli',
    binary: 'sherpa-onnx',
    versionArgs: ['--help'],
    license: 'Apache-2.0',
    homepage: 'https://github.com/k2-fsa/sherpa-onnx',
  },
  {
    id: 'realesrgan-ncnn',
    title: 'Real-ESRGAN (ncnn/Vulkan)',
    kind: 'native-cli',
    binary: 'realesrgan-ncnn-vulkan',
    versionArgs: ['-h'],
    license: 'BSD-3-Clause',
    homepage: 'https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan',
  },
  {
    id: 'rife-ncnn',
    title: 'RIFE (ncnn/Vulkan)',
    kind: 'native-cli',
    binary: 'rife-ncnn-vulkan',
    versionArgs: ['-h'],
    license: 'MIT',
    homepage: 'https://github.com/nihui/rife-ncnn-vulkan',
  },
  {
    /**
     * pdftotext + tesseract. Adopted from ragana, which measured a VLM
     * against tesseract for OCR: tesseract was exact in 0.6 s where
     * Florence-2 produced garbage in 91.7 s. No model competes here.
     */
    id: 'native-text',
    title: 'Document text tools (poppler-utils, tesseract)',
    kind: 'native-cli',
    license: 'GPL-2.0 (poppler); Apache-2.0 (tesseract)',
    homepage: 'https://tesseract-ocr.github.io/',
  },
  {
    id: 'transformers-js',
    title: 'Transformers.js / ONNX Runtime (JS worker)',
    kind: 'js-worker',
    license: 'Apache-2.0',
    homepage: 'https://github.com/huggingface/transformers.js',
  },
  {
    /**
     * irodori-cpu: a CPU-only runtime for Irodori-TTS v5-Small / v5-Small-MF.
     *
     * `--version` prints `irodori-cpu 0.1.7` — the pattern below was read off
     * a binary built here, not guessed from the README.
     */
    id: 'irodori-cpu',
    title: 'irodori-cpu (Irodori-TTS v5 on the CPU)',
    kind: 'native-cli',
    binary: 'irodori-cpu',
    versionArgs: ['--version'],
    versionPattern: 'irodori-cpu (\\S+)',
    license: 'Apache-2.0',
    homepage: 'https://github.com/nyosegawa/irodori-cpu',
  },
];

const BY_ID = new Map(ENGINES.map((e) => [e.id, e]));

export function getEngine(id: string): Engine | null {
  return BY_ID.get(id) ?? null;
}
