#!/bin/sh
# Provision the transformers.js runtime + ONNX weights into ~/.laima.
#
# Nothing is downloaded when the assets already exist elsewhere on the
# machine: ragana vendors the identical ORT web build and the same
# multilingual-e5-small weights, so we LINK or copy them rather than pulling
# ~400 MB again. A download path is offered only when no local source exists.
#
# Why vendoring at all: onnxruntime-node does not link against musl
# (__getauxval: symbol not found), so the WEB build is the only option, and
# the web build insists on loading its wasm from a file:// directory.
set -e

LAIMA_HOME="${LAIMA_HOME:-$HOME/.laima}"
VENDOR="$LAIMA_HOME/vendor"
MODELS="$LAIMA_HOME/models"
SRC_VENDOR="${RAGANA_HOME:-$HOME/.ragana}/vendor"
SRC_MODELS="${RAGANA_HOME:-$HOME/.ragana}/models"

mkdir -p "$VENDOR" "$MODELS"

copied=0

if [ -f "$SRC_VENDOR/transformers.web.js" ]; then
  echo "== runtime: reusing $SRC_VENDOR"
  for f in transformers.web.js ort-common.mjs ort.bundle.min.mjs ort.webgpu.bundle.min.mjs \
           ort-wasm-simd-threaded.jsep.mjs ort-wasm-simd-threaded.jsep.wasm \
           ort-wasm-simd-threaded.asyncify.mjs ort-wasm-simd-threaded.asyncify.wasm; do
    if [ -f "$SRC_VENDOR/$f" ] && [ ! -f "$VENDOR/$f" ]; then
      cp "$SRC_VENDOR/$f" "$VENDOR/$f"
      copied=$((copied + 1))
    fi
  done
else
  echo "!! no local transformers.js runtime found at $SRC_VENDOR" >&2
  echo "   Install it with: npm i @huggingface/transformers onnxruntime-web" >&2
  echo "   then copy dist/transformers.web.js and the ort wasm files into $VENDOR" >&2
  exit 3
fi

for model in multilingual-e5-small florence-2-base whisper-base; do
  if [ -d "$SRC_MODELS/$model" ] && [ ! -d "$MODELS/$model" ]; then
    echo "== weights: linking $model"
    ln -s "$SRC_MODELS/$model" "$MODELS/$model"
    copied=$((copied + 1))
  fi
done

# Prove the result rather than trusting the copy loop: a missing file here is
# the difference between "provisioned" and "fails on first inference".
missing=0
[ -f "$VENDOR/transformers.web.js" ] || { echo "!! missing transformers.web.js" >&2; missing=1; }
[ -f "$MODELS/multilingual-e5-small/config.json" ] || { echo "!! missing e5 config.json" >&2; missing=1; }
[ "$missing" = 0 ] || exit 3

echo "ok: $copied item(s) provisioned into $LAIMA_HOME"
