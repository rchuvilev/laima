# laima vs ai-mentat-local-studio, pair by pair

Both projects generate locally. They are not competitors: local-studio is an
Electron app that produces *movies* from a prompt, laima is a CLI that
transforms *files* between modalities. But five pairs overlap, and where
their answer is better it should be taken rather than defended.

Measured 2026-12-28 on aarch64 / WASM / 1 thread. Their figures are from
their own source; mine are from runs in this repository.

## The overlap

| pair | local-studio | laima | better |
|---|---|---|---|
| `text-to-text` | Qwen2.5 3B, Qwen3 4B/8B (GGUF) | LaMini-Flan-T5 **248M** | **theirs, by ~12x parameters** |
| `text-to-image` | SD 1.5, SDXL-Turbo, FLUX.2 Klein 4B | tiny-SD | **theirs** |
| `text-to-audio` (speech) | Kokoro-82M | MMS-TTS-eng | see below — **a draw** |
| `text-to-audio` (music) | MusicGen Small, ACE-Step 1.5 | MusicGen Small | same base, theirs adds a bigger option |
| `image-to-video` | Ken Burns (ffmpeg) | Ken Burns (ffmpeg) | same — **adopted from them** |

## Why theirs is bigger, and why that is not a free win

Their models are GGUF and run through `llama.cpp` / `sd.cpp` — single-binary
C++ runtimes. laima runs ONNX through transformers.js, because **no sd.cpp or
llama.cpp binary exists for musl/aarch64** and building one per engine is the
dependency this engine was created to avoid.

So the comparison is not "they picked better models". It is: a native runtime
affords bigger models, and a WASM runtime affords portability. Their app
assumes a laptop and ships a setup step; `npx laima-studio` must work from a
cold npm install on a machine nobody profiled.

**What this means concretely:** on a desktop with llama.cpp available, their
text quality is out of laima's reach today. That is an honest gap, not a
defect, and the route to closing it is a GGUF engine — not a better ONNX
model.

## Speech: measured rather than assumed

Their stacks.ts calls Kokoro-82M "unchanged — already best in class". That is
a reasonable claim, and it was tested instead of accepted:

| | MMS-TTS-eng (laima) | Kokoro-82M (theirs) |
|---|---|---|
| weights | **36.6 MB** | 88.2 MB |
| runs on transformers.js | **yes** | **no** |
| languages available | **~1100 via `Xenova/mms-tts-*`** | English + a few |
| round-trip through whisper | **"The quick brown fox jumps over the lazy dog near the riverbank."** | not run |
| word accuracy vs input | **11/13 = 85%** | — |

🔴 Kokoro **cannot load in laima's runtime**: transformers.js rejects it with
`Unsupported model type "style_text_to_speech_2"`. It needs the separate
`kokoro-js` package, which pulls in `phonemizer` as a second dependency.

The 85% is understated: the only two misses are `river bank` → `riverbank`,
a spacing difference, not a mishearing. Every word was reproduced.

**Decision: keep MMS.** It is 2.4x smaller, loads in the runtime laima
already ships, covers roughly 1100 languages against Kokoro's handful, and
round-trips cleanly. Adopting Kokoro would add two dependencies to improve
prosody in one language — a bad trade for a file-transformation tool.

If prosody ever becomes the point (narration, audiobooks), `kokoro-js` is the
route, and this note is why it was not taken earlier.

## What was taken from them

1. **Ken Burns, and the motion ladder.** `image-to-video` was marked "no
   recipe" while ffmpeg could already do it. Their motion.js makes the
   ordering `kenburns < animatediff < wan < ltx` a correctness property
   pinned by a test, because LTX-2.3 is a measured 27.5 GB download that
   fails at *load* on a machine that cannot hold it. Adopted with the test.
2. **Cost estimation before the run.** Their capacity.js: a control is
   "meaningless without telling the user what it will cost them". laima now
   estimates per recipe and self-calibrates from completed runs, with their
   clamp so one pathological run cannot wreck every future estimate.
3. **Degrade, never fail.** Their LTX driver falls back to Ken Burns when the
   runtime is missing. laima's `LAIMA_AGENT` does the same thing for pairs an
   agent cannot run.

## What was deliberately NOT taken

- **The two-stack advisor.** It picks per-role models from a hardware
  profile, which matters when you ship 13 models and one app. laima's
  recipes are explicit and per-pair; a user asks for `--modality`, not for
  "the best stack my laptop holds". Their own note is the giveaway: the
  advisor exists because "the user faces ~13 models with no way to know
  which combination their machine holds". laima surfaces that in
  `laima doctor` instead.
- **GGUF models via native runtimes.** Not a rejection of the models — a
  rejection of shipping a C++ toolchain per engine. Revisit if a musl/aarch64
  llama.cpp build appears.
