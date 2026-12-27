import { join, basename, extname } from 'node:path';
import type { Adapter, ExecuteContext } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir } from '../fsx.ts';
import { runProcess } from '../process/spawn.ts';
import { which as whichBin, write as writeOut } from '../runtime-compat.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Document text extraction and OCR with the tools that are actually good at
 * it — adopted from ragana, which measured the alternatives.
 *
 * 🔴 TWO DEFECTS THIS FIXES, both measured in this repository:
 *
 * 1. `builtin-extract-text-plain` read a PDF as a text file and emitted
 *    `%PDF-1.4` plus font bytes — 6739 bytes of binary garbage — while
 *    exiting 0 and reporting success. document-to-text was marked VERIFIED
 *    on that behaviour. `pdftotext -layout` returns the sentence.
 *
 * 2. The only `ocr` recipe pointed at llama-cpp-mtmd, whose binary does not
 *    exist here, so OCR was unreachable. ragana's measurement of the
 *    alternative is decisive:
 *
 *      | task         | tesseract     | Florence-2 (a VLM)    |
 *      |--------------|---------------|-----------------------|
 *      | Russian text | exact, 0.6 s  | garbage, 91.7 s       |
 *      | English text | exact, 0.6 s  | with errors, 86 s     |
 *
 *    A vision-language model loses as an OCR in any language and costs ~140x
 *    the latency. The captioning model laima already ships is for DESCRIBING
 *    an image, which is a different question.
 */

const PDF_EXT = /\.pdf$/i;

export const nativeTextAdapter: Adapter = {
  id: 'native-text',

  async probe() {
    // Availability is per-recipe, so the engine is "available" when EITHER
    // tool is present; prepare() names the specific one that is missing.
    const pdftotext = whichBin('pdftotext');
    const tesseract = whichBin('tesseract');
    if (!pdftotext && !tesseract) {
      return { available: false, version: null, reason: 'neither pdftotext nor tesseract is on PATH' };
    }
    const bin = tesseract ?? pdftotext!;
    const res = await runProcess({ argv: [bin, '--version'], timeoutMs: 10_000 }).catch(() => null);
    const version = res ? /(\d+\.\d+\.\d+)/.exec(`${res.stdout}${res.stderr}`)?.[1] ?? null : null;
    return { available: true, version, reason: null };
  },

  async prepare(ctx: ExecuteContext) {
    const need = ctx.recipe.id === 'tesseract-ocr' ? 'tesseract' : 'pdftotext';
    if (!whichBin(need)) {
      return {
        ready: false,
        reason: `"${need}" is not on PATH`,
        missingDependencies: [need],
      };
    }
    return { ready: true };
  },

  async execute(ctx: ExecuteContext): Promise<void> {
    await ensureDir(ctx.stagingDir);
    switch (ctx.recipe.id) {
      case 'pdftotext-extract': return extractPdf(ctx);
      case 'tesseract-ocr': return runOcr(ctx);
      default:
        throw new LaimaError('E_UNAVAILABLE',
          `recipe "${ctx.recipe.id}" has no implementation in the native-text adapter`);
    }
  },
};

async function extractPdf(ctx: ExecuteContext): Promise<void> {
  const bin = whichBin('pdftotext')!;
  const layout = ctx.parameters.layout !== false;
  for (const f of ctx.files) {
    if (!PDF_EXT.test(f.relativePath)) {
      throw new LaimaError('E_INVALID_ARGUMENT',
        `${f.relativePath} is not a PDF`, {
          hint: 'Use builtin-extract-text-plain for plain text, or narrow the selection with --include "*.pdf".',
        });
    }
    const out = join(ctx.stagingDir, `${basename(f.relativePath, extname(f.relativePath))}.txt`);
    const res = await runProcess({
      // -layout preserves column structure, which is what makes a table
      // readable afterwards rather than a single reflowed paragraph.
      argv: [bin, ...(layout ? ['-layout'] : []), f.absolutePath, out],
      timeoutMs: 300_000, signal: ctx.signal,
    });
    if (res.code !== 0) {
      throw new LaimaError('E_EXECUTION_FAILED',
        `pdftotext exited ${res.code} on ${f.relativePath}`, { hint: res.stderr.slice(0, 300) });
    }
  }
}

async function runOcr(ctx: ExecuteContext): Promise<void> {
  const bin = whichBin('tesseract')!;
  const langs = typeof ctx.parameters.languages === 'string' && ctx.parameters.languages.trim()
    ? ctx.parameters.languages.trim()
    : 'eng';
  for (const f of ctx.files) {
    const stem = join(ctx.stagingDir, basename(f.relativePath, extname(f.relativePath)));
    const res = await runProcess({
      // tesseract appends .txt to the output stem itself.
      // 🔴 It is given the REAL path, never a copy under a temp name:
      // ragana recorded that renaming the input changes how tesseract
      // resolves language data and produces a confusing failure.
      argv: [bin, f.absolutePath, stem, '-l', langs],
      timeoutMs: 300_000, signal: ctx.signal,
    });
    if (res.code !== 0) {
      throw new LaimaError('E_EXECUTION_FAILED',
        `tesseract exited ${res.code} on ${f.relativePath}`, { hint: res.stderr.slice(0, 300) });
    }
    // An image with no text yields an empty file. That is a legitimate
    // result, but it is reported so it is not mistaken for a failed run —
    // ragana found images dropping out of an index silently this way.
    const produced = `${stem}.txt`;
    const text = await Bun.file(produced).text().catch(() => '');
    if (text.trim().length === 0) {
      ctx.events.emit('log', {
        level: 'warn',
        message: `${f.relativePath}: tesseract found no text (use image captioning to DESCRIBE an image instead)`,
      });
      await writeOut(produced, '');
    }
  }
}

registerAdapter(nativeTextAdapter);
