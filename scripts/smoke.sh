#!/bin/sh
# End-to-end smoke test against the REAL CLI. No mocks.
# Builds a two-step pipeline (chunk -> index), runs it, and asserts that
# actual artifact files exist on disk with non-zero size.
set -e

LAIMA="bun run $(cd "$(dirname "$0")/.." && pwd)/src/cli/index.ts"
WORK="${1:-/tmp/laima-smoke}"

rm -rf "$WORK"
mkdir -p "$WORK/demo/context/source"

printf 'The quick brown fox jumps over the lazy dog. ' > "$WORK/demo/context/source/a.txt"
for i in 1 2 3 4 5; do
  cat "$WORK/demo/context/source/a.txt" >> "$WORK/demo/context/source/a.txt.tmp"
done
mv "$WORK/demo/context/source/a.txt.tmp" "$WORK/demo/context/source/a.txt"
printf 'Второй файл с кириллицей и пробелами.\n' > "$WORK/demo/context/source/b с пробелом.txt"
# Control file that MUST be skipped by the scanner.
printf 'ignored\n' > "$WORK/demo/context/source/.DS_Store"

echo "== 1. create project"
$LAIMA project create --project "$WORK/demo" --name "Smoke Demo" --id smoke

echo "== 2. add chunk step"
$LAIMA step add --project "$WORK/demo" --id chunk --task chunk \
  --input context/source --output context/chunks --format json \
  --recipe builtin-chunk-text --recipe-version 1.0.0

echo "== 3. add downstream index step reading the chunk output"
$LAIMA step add --project "$WORK/demo" --id catalogue --task index --mode aggregate \
  --from-step chunk --output context/index --format json \
  --recipe builtin-index-folder --recipe-version 1.0.0

echo "== 4. validate"
$LAIMA project validate --project "$WORK/demo"

echo "== 5. dry run (writes nothing)"
$LAIMA run --project "$WORK/demo" --dry-run

echo "== 6. real run"
$LAIMA run --project "$WORK/demo"

echo "== 7. assert artifacts exist"
CHUNKS=$(find "$WORK/demo/context/chunks" -name '*.chunks.json' | wc -l)
INDEX=$(find "$WORK/demo/context/index" -name 'index.json' | wc -l)
[ "$CHUNKS" -ge 2 ] || { echo "FAIL: expected >=2 chunk files, got $CHUNKS"; exit 1; }
[ "$INDEX" -ge 1 ] || { echo "FAIL: expected an index.json, got $INDEX"; exit 1; }
# NOTE: filenames contain spaces (deliberately — "b с пробелом.txt"), so this
# must not word-split. -size -1c finds zero-byte files without a shell loop.
EMPTY=$(find "$WORK/demo/context/chunks" -name '*.chunks.json' -size -1c | wc -l)
[ "$EMPTY" -eq 0 ] || { echo "FAIL: $EMPTY empty chunk file(s)"; exit 1; }
echo "ok: $CHUNKS chunk file(s), $INDEX index file(s), all non-empty"

echo "== 8. control file must NOT appear in the scan"
if find "$WORK/demo/context/chunks" -name '*DS_Store*' | grep -q .; then
  echo "FAIL: control file was processed"; exit 1
fi
echo "ok: .DS_Store was skipped"

echo "== 9. second run with --outdated must skip (fingerprint unchanged)"
OUT=$($LAIMA run --project "$WORK/demo" --outdated --format json)
echo "$OUT" | grep -q '"skipped": 2' || { echo "FAIL: expected both steps skipped:"; echo "$OUT"; exit 1; }
echo "ok: both steps skipped as up to date"

echo "== 10. positive control — touching an input must UN-skip the step"
printf 'appended content changes the fingerprint\n' >> "$WORK/demo/context/source/a.txt"
OUT=$($LAIMA run --project "$WORK/demo" --outdated --format json)
echo "$OUT" | grep -q '"succeeded": 2' || { echo "FAIL: expected a re-run after the edit:"; echo "$OUT"; exit 1; }
echo "ok: edit re-ran the pipeline (the skip logic is real, not always-skip)"

echo "== 11. status"
$LAIMA run status --project "$WORK/demo"

echo
echo "SMOKE PASSED"
