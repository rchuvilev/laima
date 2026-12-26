#!/bin/sh
# Download one transformers.js model into ~/.laima/models/<name>.
#
# Explicit and per-model on purpose: laima never downloads weights implicitly
# (M07). The caller names the model, sees the size, and the result is verified
# by reading back what landed rather than by trusting curl's exit code.
#
# Usage: sh scripts/fetch-model.sh <hf-repo> <local-name> <file>...
#   e.g. sh scripts/fetch-model.sh Xenova/mms-tts-eng mms-tts-eng \
#          config.json tokenizer.json onnx/model_quantized.onnx
set -e

REPO=${1:?usage: fetch-model.sh <hf-repo> <local-name> <file>...}
NAME=${2:?missing local name}
shift 2
[ "$#" -gt 0 ] || { echo "no files requested" >&2; exit 2; }

DEST="${LAIMA_HOME:-$HOME/.laima}/models/$NAME"
mkdir -p "$DEST"

for f in "$@"; do
  out="$DEST/$f"
  mkdir -p "$(dirname "$out")"
  if [ -s "$out" ]; then
    echo "have   $f ($(wc -c < "$out") B)"
    continue
  fi
  url="https://huggingface.co/$REPO/resolve/main/$f"
  echo "fetch  $f"
  if ! curl -sfL --retry 3 -o "$out.part" "$url"; then
    echo "!! failed: $url" >&2
    rm -f "$out.part"
    exit 3
  fi
  # A 404 page is a valid HTTP response; size is the cheapest sanity check
  # that distinguishes a model file from an error document.
  size=$(wc -c < "$out.part")
  if [ "$size" -lt 100 ]; then
    echo "!! $f is only $size B — probably an error page, not a weight" >&2
    rm -f "$out.part"
    exit 3
  fi
  mv "$out.part" "$out"
  echo "ok     $f ($size B)"
done

echo "model $NAME ready at $DEST"
