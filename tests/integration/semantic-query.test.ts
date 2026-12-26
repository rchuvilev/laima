/**
 * The prompt executed as a QUERY over the corpus.
 *
 * This is what separates laima from a file converter: `--prompt` is not a
 * knob handed to a converter, it is a request answered against the inputs
 * and the `--context` material.
 */
import { test, expect, describe } from 'bun:test';
import { mkdtemp, mkdir, writeFile, readdir, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { weightsPresent } from '../../src/core/engines/transformers.ts';

const CLI = join(import.meta.dir, '../../src/cli/index.ts');
const have = weightsPresent('multilingual-e5-small');

async function run(args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const p = Bun.spawn(['bun', 'run', CLI, ...args], { stdout: 'pipe', stderr: 'pipe' });
  const stdout = await new Response(p.stdout).text();
  const stderr = await new Response(p.stderr).text();
  return { code: await p.exited, stdout, stderr };
}

async function corpus(): Promise<{ input: string; output: string; ctx: string }> {
  const root = await mkdtemp(join(tmpdir(), 'laima-sq-'));
  const input = join(root, 'in');
  const ctx = join(root, 'ctx');
  await mkdir(input, { recursive: true });
  await mkdir(ctx, { recursive: true });
  await writeFile(join(input, 'invoice.txt'), 'Счёт-фактура №4417. Поставка оборудования. Сумма 1499 EUR.');
  await writeFile(join(input, 'recipe.txt'), 'Рецепт борща: свёкла, капуста, картофель. Варить 40 минут.');
  await writeFile(join(input, 'meeting.txt'), 'Протокол совещания: график отпусков и переезд офиса.');
  await writeFile(join(ctx, 'glossary.txt'), 'Глоссарий: EUR — евро, счёт-фактура — документ об оплате.');
  return { input, output: join(root, 'out'), ctx };
}

async function readAnswer(outDir: string): Promise<Record<string, unknown>> {
  const runs = await readdir(outDir);
  const file = join(outDir, runs[0]!, 'answer.json');
  return JSON.parse(await readFile(file, 'utf8')) as Record<string, unknown>;
}

const base = (c: { input: string; output: string }): string[] => [
  'infer', '--input', c.input, '--output', c.output,
  '--target', 'question-answering', '--mode', 'context',
  '--recipe', 'transformers-js-semantic-query', '--recipe-version', '0.1.0',
  '--allow-candidate',
];

describe('prompt as an executable query', () => {
  test.skipIf(!have)('ranks the relevant document above the irrelevant one', async () => {
    const c = await corpus();
    const r = await run([...base(c), '--prompt', 'какие документы про денежные суммы']);
    expect(r.code).toBe(0);
    const a = await readAnswer(c.output);
    const results = a.results as { path: string }[];
    const rank = (n: string): number => results.findIndex((x) => x.path === n);
    expect(rank('invoice.txt')).toBeLessThan(rank('recipe.txt'));
  }, 300_000);

  test.skipIf(!have)('a different prompt reorders the SAME corpus', async () => {
    // The decisive control: if the prompt were ignored, these two orderings
    // would be identical — which is exactly the defect this feature fixes.
    const c = await corpus();
    await run([...base(c), '--prompt', 'рецепты блюд и готовка']);
    const a = await readAnswer(c.output);
    const top = (a.results as { path: string }[])[0]!.path;
    expect(top).toBe('recipe.txt');
  }, 300_000);

  test.skipIf(!have)('context files take part in the answer and are labelled', async () => {
    const c = await corpus();
    const r = await run([...base(c), '--context', c.ctx, '--prompt', 'что такое счёт-фактура']);
    expect(r.code).toBe(0);
    const a = await readAnswer(c.output);
    expect(a.documentsSearched).toBe(4);
    const fromCtx = (a.results as { origin: string }[]).filter((x) => x.origin === 'context');
    expect(fromCtx.length).toBe(1);
  }, 300_000);

  test.skipIf(!have)('reports WEAK discrimination instead of a confident ranking', async () => {
    // MEASURED: an unrelated query scored 0.804 against an invoice, above the
    // 0.803 a relevant query scored. Absolute scores cannot be trusted, so
    // the spread must be surfaced.
    const c = await corpus();
    await run([...base(c), '--prompt', 'квантовая хромодинамика и глюонные поля']);
    const a = await readAnswer(c.output);
    expect(a.scoreSpread).toBeDefined();
    expect(typeof a.scoreSpread).toBe('number');
  }, 300_000);

  test.skipIf(!have)('an empty prompt is refused: this recipe needs a question', async () => {
    const c = await corpus();
    const r = await run([...base(c), '--prompt', '   ']);
    expect(r.code).not.toBe(0);
    expect(r.stderr).toMatch(/prompt/i);
  }, 300_000);
});
