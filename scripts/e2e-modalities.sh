#!/bin/sh
# End-to-end probe of EVERY recipe in the catalog, on this machine.
#
# The point is not to make everything pass — most engines are absent here and
# must FAIL. The point is that each one fails for the stated reason and with
# the documented exit code, instead of crashing, hanging, or (worst) exiting 0
# without producing output.
#
# Exit codes laima documents: 0 ok, 2 bad arguments, 3 unavailable,
# 4 approval required, 5 install failed, 6 execution failed, 7 conflict,
# 8 I/O, 130 cancelled. An undocumented code is itself a finding.
#
# Usage: sh scripts/e2e-modalities.sh [runner]
#   runner defaults to "bun run src/cli/index.ts"; pass a different one to
#   probe the bundle or an installed package.
set -u

ROOT=$(cd "$(dirname "$0")/.." && pwd)
RUNNER=${1:-"bun run $ROOT/src/cli/index.ts"}
# PROFILE=fast  : skip the model-backed recipes (minutes each on CPU/WASM)
# PROFILE=models: ONLY those
# PROFILE=all   : everything (slow: measured >15 min and it wedged the device)
PROFILE=${PROFILE:-fast}
# ONLY=<recipe-id> probes a single recipe. The model-backed ones load 38-300 MB
# of weights and take 30-170 s each; running them all in one pass exhausted
# memory and made the device stop answering, so they are driven one at a time.
ONLY=${ONLY:-}
WORK=${WORK:-/tmp/laima-e2e}
TIMEOUT=${TIMEOUT:-180}

rm -rf "$WORK"
mkdir -p "$WORK/text" "$WORK/csv" "$WORK/ctx" "$WORK/audio" "$WORK/video" "$WORK/img"

# --- fixtures -------------------------------------------------------------
i=1
while [ $i -le 30 ]; do
  printf 'Paragraph %s. The quick brown fox jumps over the lazy dog near the river bank.\n\n' "$i" >> "$WORK/text/doc.txt"
  i=$((i + 1))
done
printf 'Счёт-фактура №4417. Поставка оборудования. Сумма 1499 EUR.\n' > "$WORK/text/invoice.txt"
printf 'region,units,revenue\nnorth,120,4800\nsouth,95,3610\neast,143,5720\n' > "$WORK/csv/sales.csv"
printf 'Glossary: EUR is the euro; an invoice is a payment document.\n' > "$WORK/ctx/glossary.txt"

# A real 1-second audio file, so audio recipes get valid input rather than a
# fake one that would fail for the wrong reason.
if command -v ffmpeg >/dev/null 2>&1; then
  ffmpeg -nostdin -loglevel error -f lavfi -i "sine=frequency=440:duration=1" \
    -ar 16000 -ac 1 "$WORK/audio/tone.wav" 2>/dev/null
  ffmpeg -nostdin -loglevel error \
    -f lavfi -i "testsrc=duration=1:size=160x120:rate=10" \
    -f lavfi -i "sine=frequency=440:duration=1" \
    -shortest "$WORK/video/clip.mp4" 2>/dev/null
  ffmpeg -nostdin -loglevel error -f lavfi -i "testsrc=duration=1:size=64x64:rate=1" \
    -frames:v 1 "$WORK/img/frame.png" 2>/dev/null
fi

PASS=0; EXPECTED_FAIL=0; UNEXPECTED=0
printf '%-32s %-26s %-6s %s\n' RECIPE TASK EXIT VERDICT
printf -- '-------------------------------- -------------------------- ------ ----------------------------------\n'

probe() {
  recipe=$1; task=$2; input=$3; mode=$4; extra=$5
  [ -z "$ONLY" ] || [ "$ONLY" = "$recipe" ] || return 0
  out="$WORK/out/$recipe"
  mkdir -p "$out"
  # shellcheck disable=SC2086
  msg=$(timeout "$TIMEOUT" $RUNNER infer \
        --input "$input" --output "$out" \
        --target "$task" --mode "$mode" \
        --recipe "$recipe" --recipe-version "$(ver "$recipe")" \
        --allow-candidate $extra 2>&1)
  code=$?

  produced=$(find "$out" -type f 2>/dev/null | grep -cv 'artifacts.json$')

  if [ "$code" = 0 ] && [ "$produced" -gt 0 ]; then
    verdict="RAN, $produced artifact(s)"; PASS=$((PASS + 1))
  elif [ "$code" = 0 ]; then
    # Exit 0 with nothing written is the one outcome that must never happen.
    verdict="!! EXIT 0 BUT NO OUTPUT"; UNEXPECTED=$((UNEXPECTED + 1))
  elif [ "$code" = 3 ]; then
    verdict="unavailable: $(reason "$msg")"; EXPECTED_FAIL=$((EXPECTED_FAIL + 1))
  elif [ "$code" = 124 ]; then
    verdict="!! TIMEOUT after ${TIMEOUT}s"; UNEXPECTED=$((UNEXPECTED + 1))
  elif [ "$code" = 2 ] || [ "$code" = 4 ] || [ "$code" = 5 ] \
       || [ "$code" = 6 ] || [ "$code" = 7 ] || [ "$code" = 8 ]; then
    verdict="exit $code: $(reason "$msg")"; EXPECTED_FAIL=$((EXPECTED_FAIL + 1))
  else
    verdict="!! UNEXPECTED rc=$code: $(reason "$msg")"; UNEXPECTED=$((UNEXPECTED + 1))
  fi
  printf '%-32s %-26s %-6s %s\n' "$recipe" "$task" "$code" "$verdict"
}

reason() {
  printf '%s' "$1" | grep -o 'E_[A-Z_]*' | head -1 | tr -d '\n'
  printf '%s' "$1" | sed -n 's/.*not found on PATH.*/ (binary absent)/p' | head -1 | tr -d '\n'
}

ver() {
  case $1 in
    builtin-*|bun-script-transform) printf '1.0.0' ;;
    *) printf '0.1.0' ;;
  esac
}

# --- builtin / verified ---------------------------------------------------
probe builtin-chunk-text          chunk             "$WORK/text"  batch     ""
probe builtin-merge-text          merge             "$WORK/text"  aggregate ""
probe builtin-index-folder        index             "$WORK/text"  aggregate ""
probe builtin-extract-text-plain  extract-text      "$WORK/text"  batch     ""
probe builtin-data-analysis-csv   data-analysis     "$WORK/csv"   batch     ""

# --- transformers.js (in-process models) ----------------------------------
# These load 38-300 MB of ONNX weights and take 30-170 s EACH on this device.
# Running all of them alongside the rest in one pass exhausted memory and made
# the device stop answering, so they live behind a profile.
if [ "$PROFILE" != "fast" ] || [ -n "$ONLY" ]; then
probe transformers-js-text-embedding text-embedding "$WORK/text"  batch     ""
probe transformers-js-asr         speech-recognition "$WORK/audio" batch    ""
probe transformers-js-captioning  image-captioning  "$WORK/img"   batch     ""
probe transformers-js-detection   object-detection  "$WORK/img"   batch     ""
probe transformers-js-tts         text-to-speech    "$WORK/text"  batch     ""
probe transformers-js-semantic-query question-answering "$WORK/text" context \
      "--prompt which_documents_mention_euro_amounts --context $WORK/ctx"
fi

# --- native engines: expected to refuse, each for a named reason ----------
if [ "$PROFILE" != "models" ] || [ -n "$ONLY" ]; then
probe ffmpeg-audio-extract        audio-extract     "$WORK/video" batch     ""
probe whisper-cpp-base            speech-recognition "$WORK/audio" batch    ""
probe llama-cpp-text-generation   text-generation   "$WORK/text"  batch     ""
probe llama-cpp-summarization     summarization     "$WORK/text"  batch     ""
probe llama-cpp-embedding         text-embedding    "$WORK/text"  batch     ""
probe visionpsy2-490m-captioning  image-captioning  "$WORK/img"   batch     ""
probe visionpsy2-850m-captioning  image-captioning  "$WORK/img"   batch     ""
probe visionpsy2-490m-vqa         visual-question-answering "$WORK/img" batch ""
probe visionpsy2-850m-document-ocr ocr              "$WORK/img"   batch     ""
probe sd-cpp-text-to-image        text-to-image     "$WORK/text"  batch     ""
probe sherpa-onnx-tts             text-to-speech    "$WORK/text"  batch     ""
probe irodori-cpu-tts-mf          text-to-speech    "$WORK/text"  batch     ""
probe irodori-cpu-tts-v5          text-to-speech    "$WORK/text"  batch     ""
probe realesrgan-upscale          upscale           "$WORK/img"   batch     ""
probe rife-frame-interpolation    frame-interpolation "$WORK/img" batch     ""
probe codex-summarization         summarization     "$WORK/text"  batch     ""
probe codex-text-generation       text-generation   "$WORK/text"  batch     ""
probe codex-translation           translation       "$WORK/text"  batch     ""

fi

echo
echo "profile: $PROFILE"
echo "ran: $PASS   refused-as-expected: $EXPECTED_FAIL   UNEXPECTED: $UNEXPECTED"
[ "$UNEXPECTED" = 0 ] || echo "FAILURE: $UNEXPECTED recipe(s) behaved outside the documented contract"
[ "$UNEXPECTED" = 0 ]
