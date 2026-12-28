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
  # A 404 page is a valid HTTP response, so the content is checked rather
  # than the size.
  # 🔴 A size floor was the first attempt and it was WRONG: Kokoro-82M ships a
  # legitimate 44-byte config.json, and a 100-byte threshold rejected a
  # perfectly good model. What actually distinguishes an error is that it is
  # HTML or a JSON error body — so that is what is tested.
  size=$(wc -c < "$out.part")
  if [ "$size" = 0 ]; then
    echo "!! $f is empty" >&2
    rm -f "$out.part"; exit 3
  fi
  if head -c 200 "$out.part" | grep -qiE '<!doctype html|<html|"error":'; then
    echo "!! $f looks like an error page, not a weight" >&2
    rm -f "$out.part"; exit 3
  fi
  mv "$out.part" "$out"
  echo "ok     $f ($size B)"
done

echo "model $NAME ready at $DEST"
