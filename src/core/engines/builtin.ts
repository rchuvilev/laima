import { join, basename, extname } from 'node:path';
import { readFile } from 'node:fs/promises';
import type { Adapter, ExecuteContext } from './adapter.ts';
import { registerAdapter } from './adapter.ts';
import { ensureDir, sha256File, writeFileAtomic, writeJsonAtomic } from '../fsx.ts';
import { LaimaError } from '../../contracts/errors.ts';

/**
 * Builtin deterministic adapter (R04).
 *
 * These recipes need no model weights and no external engine, which is what
 * makes them the only recipes in this repository entitled to claim `verified`:
 * their behaviour is measured by the committed integration test.
 */

const stem = (p: string): string => basename(p, extname(p));

async function readText(path: string): Promise<string> {
  return readFile(path, 'utf8');
}

export const builtinAdapter: Adapter = {
  id: 'builtin',

  async probe() {
    return { available: true, version: '1.0.0', reason: null };
  },

  async prepare() {
    return { ready: true };
  },

  async execute(ctx: ExecuteContext): Promise<void> {
    await ensureDir(ctx.stagingDir);
    ctx.events.emit('inference.started', { recipeId: ctx.recipe.id, files: ctx.files.length });

    switch (ctx.recipe.id) {
      case 'builtin-chunk-text': return chunkText(ctx);
      case 'builtin-merge-text': return mergeText(ctx);
      case 'builtin-index-folder': return indexFolder(ctx);
      case 'builtin-extract-text-plain': return extractText(ctx);
      case 'builtin-data-analysis-csv': return analyseCsv(ctx);
      case 'builtin-forecast-timeseries': return forecastSeries(ctx);
      default:
        throw new LaimaError('E_UNAVAILABLE', `the builtin adapter has no implementation for recipe "${ctx.recipe.id}"`, {
          hint: 'This recipe declares adapterId "builtin" but no handler exists. That is a catalog bug.',
        });
    }
  },
};

async function chunkText(ctx: ExecuteContext): Promise<void> {
  const size = Number(ctx.parameters.size ?? 1000);
  const overlap = Number(ctx.parameters.overlap ?? 100);
  if (overlap >= size) {
    throw new LaimaError('E_INVALID_ARGUMENT', `overlap (${overlap}) must be smaller than size (${size})`, {
      hint: 'An overlap at or above the chunk size would never advance through the text.',
    });
  }

  let done = 0;
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted();
    const text = await readText(file.absolutePath);
    const chunks: { index: number; start: number; end: number; text: string }[] = [];
    let start = 0;
    let index = 0;
    while (start < text.length) {
      const end = Math.min(start + size, text.length);
      chunks.push({ index, start, end, text: text.slice(start, end) });
      index += 1;
      if (end >= text.length) break;
      start = end - overlap;
    }
    // An empty source yields one empty chunk rather than zero artifacts, so a
    // valid-but-empty input never looks like an engine failure.
    if (chunks.length === 0) chunks.push({ index: 0, start: 0, end: 0, text: '' });

    await writeJsonAtomic(join(ctx.stagingDir, `${stem(file.relativePath)}.chunks.json`), {
      source: file.relativePath,
      sourceBytes: file.bytes,
      size, overlap,
      count: chunks.length,
      chunks,
    });
    done += 1;
    ctx.events.progress('files', done, ctx.files.length);
  }
}

async function mergeText(ctx: ExecuteContext): Promise<void> {
  const separator = String(ctx.parameters.separator ?? '\n\n');
  const header = ctx.parameters.header !== false;
  const parts: string[] = [];
  let done = 0;
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted();
    const text = await readText(file.absolutePath);
    parts.push(header ? `# ${file.relativePath}\n\n${text}` : text);
    done += 1;
    ctx.events.progress('files', done, ctx.files.length);
  }
  await writeFileAtomic(join(ctx.stagingDir, 'merged.txt'), parts.join(separator));
}

async function indexFolder(ctx: ExecuteContext): Promise<void> {
  const withHash = ctx.parameters.hash !== false;
  const entries: Record<string, unknown>[] = [];
  let done = 0;
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted();
    entries.push({
      path: file.relativePath,
      bytes: file.bytes,
      mimeType: file.mimeType,
      modality: file.modality,
      detection: file.detection,
      typeMismatch: file.typeMismatch,
      ...(withHash ? { sha256: await sha256File(file.absolutePath) } : {}),
    });
    done += 1;
    ctx.events.progress('files', done, ctx.files.length);
  }
  await writeJsonAtomic(join(ctx.stagingDir, 'index.json'), {
    schemaVersion: 1,
    count: entries.length,
    totalBytes: entries.reduce((s, e) => s + Number(e.bytes), 0),
    entries,
  });
}

async function extractText(ctx: ExecuteContext): Promise<void> {
  const strip = ctx.parameters.stripHtml !== false;
  let done = 0;
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted();
    let text = await readText(file.absolutePath);
    if (strip && (file.mimeType === 'text/html' || /\.html?$/i.test(file.relativePath))) {
      text = stripHtml(text);
    }
    await writeFileAtomic(join(ctx.stagingDir, `${stem(file.relativePath)}.txt`), text);
    done += 1;
    ctx.events.progress('files', done, ctx.files.length);
  }
}

/** Deliberately conservative: drops script/style bodies, then tags, then decodes a fixed entity set. */
function stripHtml(html: string): string {
  const withoutBlocks = html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  const withoutTags = withoutBlocks.replace(/<[^>]+>/g, ' ');
  return withoutTags
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();
}

/**
 * Forecasting and anomaly detection over a numeric series (timeseries-to-json).
 *
 * Deliberately NOT a model: linear least squares plus a residual z-score is
 * the honest baseline for a short series, it is explainable, and it runs in
 * milliseconds where every ONNX recipe here costs minutes. A model that
 * cannot beat this on the data at hand would be ceremony.
 */
async function forecastSeries(ctx: ExecuteContext): Promise<void> {
  const horizon = clampInt(ctx.parameters.horizon, 1, 1000, 5);
  const z = clampFloat(ctx.parameters.anomalyZ, 0.1, 10, 2.5);

  for (const file of ctx.files) {
    const text = await readText(file.absolutePath);
    const rows = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
    // Accept a bare column of numbers or the LAST numeric column of a CSV,
    // so the same recipe reads both shapes without a format flag.
    const values: number[] = [];
    for (const row of rows) {
      const cells = row.split(/[,;\t]/).map((c) => c.trim());
      const last = cells[cells.length - 1] ?? '';
      const n = Number(last);
      if (Number.isFinite(n) && last !== '') values.push(n);
    }
    if (values.length < 3) {
      throw new LaimaError('E_INVALID_ARGUMENT',
        `${file.relativePath}: need at least 3 numeric points, found ${values.length}`, {
          hint: 'One number per line, or a CSV whose last column is numeric.',
        });
    }

    const n = values.length;
    let sx = 0; let sy = 0; let sxy = 0; let sxx = 0;
    for (let i = 0; i < n; i++) {
      sx += i; sy += values[i]!; sxy += i * values[i]!; sxx += i * i;
    }
    const denom = n * sxx - sx * sx;
    const slope = denom === 0 ? 0 : (n * sxy - sx * sy) / denom;
    const intercept = (sy - slope * sx) / n;

    const residuals = values.map((v, i) => v - (intercept + slope * i));
    const mean = residuals.reduce((a, b) => a + b, 0) / n;
    const variance = residuals.reduce((a, b) => a + (b - mean) ** 2, 0) / n;
    const sd = Math.sqrt(variance);

    const anomalies = residuals
      .map((r, i) => ({ index: i, value: values[i]!, residual: Number(r.toFixed(6)), zScore: sd === 0 ? 0 : Number((Math.abs(r - mean) / sd).toFixed(4)) }))
      .filter((a) => a.zScore >= z);

    const forecast = Array.from({ length: horizon }, (_, k) => ({
      index: n + k,
      value: Number((intercept + slope * (n + k)).toFixed(6)),
    }));

    await writeJsonAtomic(join(ctx.stagingDir, `${basename(file.relativePath, extname(file.relativePath))}.forecast.json`), {
      source: file.relativePath,
      points: n,
      trend: { slope: Number(slope.toFixed(6)), intercept: Number(intercept.toFixed(6)) },
      residualStdDev: Number(sd.toFixed(6)),
      anomalyThresholdZ: z,
      anomalies,
      forecast,
    });
  }
}

async function analyseCsv(ctx: ExecuteContext): Promise<void> {
  const requested = String(ctx.parameters.delimiter ?? 'auto');
  let done = 0;
  for (const file of ctx.files) {
    ctx.signal.throwIfAborted();
    const text = await readText(file.absolutePath);
    const delimiter = requested === 'auto' ? sniffDelimiter(text) : requested;
    const rows = parseDelimited(text, delimiter);
    if (rows.length === 0) {
      throw new LaimaError('E_INVALID_ARGUMENT', `${file.relativePath} contains no rows`);
    }
    const headerRow = rows[0]!;
    const body = rows.slice(1);
    const columns = headerRow.map((name, i) => {
      const values = body.map((r) => r[i] ?? '');
      const numeric = values.map(Number).filter((n) => Number.isFinite(n));
      const allNumeric = values.length > 0 && numeric.length === values.filter((v) => v !== '').length && numeric.length > 0;
      const base = {
        name,
        index: i,
        nonEmpty: values.filter((v) => v !== '').length,
        distinct: new Set(values).size,
        type: allNumeric ? 'number' : 'string',
      };
      if (!allNumeric) return base;
      const sum = numeric.reduce((a, b) => a + b, 0);
      const mean = sum / numeric.length;
      const variance = numeric.reduce((a, b) => a + (b - mean) ** 2, 0) / numeric.length;
      return {
        ...base,
        min: Math.min(...numeric),
        max: Math.max(...numeric),
        mean,
        // Population standard deviation; finite by construction above.
        stddev: Math.sqrt(variance),
      };
    });
    await writeJsonAtomic(join(ctx.stagingDir, `${stem(file.relativePath)}.stats.json`), {
      source: file.relativePath,
      delimiter: delimiter === '\t' ? '\\t' : delimiter,
      rows: body.length,
      columns,
    });
    done += 1;
    ctx.events.progress('files', done, ctx.files.length);
  }
}

function sniffDelimiter(text: string): string {
  const firstLine = text.split(/\r?\n/)[0] ?? '';
  const counts: [string, number][] = [
    [',', (firstLine.match(/,/g) ?? []).length],
    ['\t', (firstLine.match(/\t/g) ?? []).length],
    [';', (firstLine.match(/;/g) ?? []).length],
  ];
  counts.sort((a, b) => b[1] - a[1]);
  return counts[0]![1] > 0 ? counts[0]![0] : ',';
}

/** RFC4180-ish parser: handles quoted fields, escaped quotes and embedded newlines. */
export function parseDelimited(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;
  const src = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  while (i < src.length) {
    const ch = src[i]!;
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') { field += '"'; i += 2; continue; }
        inQuotes = false; i += 1; continue;
      }
      field += ch; i += 1; continue;
    }
    if (ch === '"' && field === '') { inQuotes = true; i += 1; continue; }
    if (ch === delimiter) { row.push(field); field = ''; i += 1; continue; }
    if (ch === '\n') {
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = []; i += 1; continue;
    }
    field += ch; i += 1;
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || row[0] !== '') rows.push(row);
  }
  return rows;
}

registerAdapter(builtinAdapter);

function clampInt(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === 'number' ? Math.trunc(v) : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}

function clampFloat(v: unknown, lo: number, hi: number, dflt: number): number {
  const n = typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt;
}
