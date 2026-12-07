# Modality and inference catalog — qualification baseline

This is a target catalog, not a verified compatibility matrix. Agent must pin actual upstream versions, model file IDs, license, install commands, OS/architecture/backend and real smoke fixtures before marking a recipe supported. Each row is a task or task family; split families into individual stable task IDs. `candidate` means research/qualification required, including whether weights are redistributable and available. For v1.0 every family must have at least one working recipe on a declared supported platform; device-specific unavailable tasks remain visible with a reason. If a family cannot qualify, release is blocked pending explicit user-approved scope change. Do not assume all architectures work on Mac.

| Family | Task IDs / transformations | Candidate implementations / models | Minimal real acceptance |
|---|---|---|---|
| Text | text-generation, chat, summarization, question-answering, rewrite, translation, structured-extraction | llama.cpp + supported GGUF Qwen/Llama/Mistral; Transformers.js BART/NLLB | coherent fixture output; schema validation for structured extraction |
| Code | code-generation, code-analysis, refactoring | llama.cpp + supported coder GGUF | generate parseable TS fixture; no automatic execution |
| Vision | image-captioning, visual-question-answering, OCR, document-qa | llama.cpp supported VLM + projector; Florence/TrOCR ONNX; Tesseract utility | known image description, correct fixture text |
| Image creation | text-to-image, image-to-image, inpainting, outpainting, style-transfer, instruction-edit | stable-diffusion.cpp + supported SD/SDXL/FLUX variants; Diffusers fallback | valid image, requested dimensions; mask role validation |
| Image restoration | upscale, denoise, deblur, colorize, background-removal | Real-ESRGAN NCNN, sd.cpp, ONNX recipes | expected scale; transparency for background removal |
| Vision analytics | image-classification, object-detection, segmentation, depth-estimation, pose-estimation | Transformers.js/ONNX: ViT, DETR/YOLO, SAM, Depth Anything, pose ONNX candidate | labels/confidences; bounds valid, mask aligned, finite depth |
| Speech recognition | speech-to-text, speech-translation, timestamped-transcription | whisper.cpp GGML; sherpa-onnx; translation languages constrained to model support | known spoken phrase; valid monotonic timestamps |
| Speech synthesis | text-to-speech, streaming-tts, voice-conversion | sherpa-onnx Kokoro/Piper; optional isolated RVC candidate | audible WAV, expected sample rate; voice reference consent |
| Audio analytics | audio-classification, speaker-diarization, speaker-embedding | Transformers.js AST, sherpa-onnx compatible models | valid labels, segment boundaries, vector |
| Audio enhancement | speech-denoise, source-separation, audio-restoration | sherpa-onnx GTCRN/UVR where supported; Demucs optional worker | nonempty stems with matched duration; clean signal fixture |
| Music/sound | text-to-music, audio-conditioned-music, text-to-sound | AudioCraft MusicGen/AudioGen, compatible ONNX/JS or other isolated worker after verification | valid WAV with duration, finite audio; condition honored by recipe |
| Video generation | text-to-video, image-to-video, audio-conditioned-video, video-edit | stable-diffusion.cpp Wan variants, LTX or supported alternative; Diffusers optional | short playable clip, valid fps/duration; required conditioning roles |
| Video restoration | video-upscale, frame-interpolation | RIFE NCNN + FFmpeg; supported sd.cpp video upscale; alternatives | valid fps/dimensions, playable output |
| Video understanding | video-captioning, video-qa, scene-analysis, object-tracking, video-transcription | qualified video VLM or explicitly frame-sampling + VLM pipeline, tracking worker; FFmpeg + Whisper | timestamped scene/track or transcript; no false native video claim |
| Spatial / 3D | text-to-3d, image-to-3d, mesh-texture, 3d-analysis | Shap-E/Diffusers, Hunyuan3D, TRELLIS optional isolated workers; platform constraints strict | parseable nonempty mesh, finite vertices, texture if claimed |
| Documents | extract-text, document-ocr, summarize-document, extract-fields | PDF.js, DOCX/EPUB parser, OCR, LLM; parser chain | expected text/fields from synthetic PDF/DOCX |
| Embeddings / retrieval | text-embedding, image-embedding, audio-embedding, reranking, semantic-similarity | llama.cpp embedding mode; Transformers.js/ONNX BGE, CLIP, audio embeddings, reranker | finite fixed-dimension vectors; correct simple rank fixture |
| Structured data | tabular-classification, regression, data-analysis, extraction | qualified ONNX models, LLM for interpretation, deterministic JS utilities | schema-valid output, expected labels or finite prediction |
| Time series | forecasting, anomaly-detection | Chronos or qualified ONNX/Python time-series model | correct horizon, finite values, fixture anomaly |
| Mixed context | multimodal-qa, multimodal-summary, multi-output generation | VLM or explicit composed recipe; independent typed output ports | validates heterogeneous inputs, all required outputs |
| Streams | bounded-live-asr, streaming-text, streaming-audio, stream-observation | sherpa-onnx streaming ASR, llama.cpp streaming, qualifying worker | bounded buffer, ordered output, stop, no resource leak |
| Actions | observation-to-action, tool-call-structured-output | ONNX policy fixture or supported LLM structured output; no implicit execution | schema-valid simulated action events, no real device/shell action |
| Utilities (non-AI) | audio-extract, convert, resize, chunk, merge, render-3d, index, export | FFmpeg/ffprobe, Sharp, PDF.js, Blender CLI optional, JS scripts | deterministic output and validation |

## Runtime preference and installation

1. Native executables: llama.cpp, whisper.cpp, stable-diffusion.cpp, sherpa-onnx, Piper if compatible, NCNN utilities, FFmpeg. No mandatory Python.
2. Bun/JS worker: Transformers.js and ONNX Runtime; verify native addon/platform and packaging, isolate from compiled CLI where necessary.
3. Optional local platform runtimes: MLX, Ollama (local API/server only if explicitly selected and managed), CoreML/Metal/CUDA/Vulkan via supported engine. Never treat an accelerator API as an executable engine itself.
4. Optional isolated Python workers: Diffusers, AudioCraft, RVC, Hunyuan3D/TRELLIS, time series; no global pip install. Install pinned environment only after consent. GPU/backend requirements may exclude Apple Silicon, Windows or CPU. Use alternatives only after real tests.

One engine adapter may implement many recipes. No promise that every upstream model or format is supported. Catalog remote HF search is distinct from runnable registry. Add an import workflow only for local weights matching a vetted architecture/recipe; reject untrusted executable model code by default.

## File types and roles

Text TXT/MD/HTML; code source files; PDF/DOCX/EPUB; images PNG/JPEG/WebP/TIFF; audio WAV/MP3/FLAC/M4A/OGG; video MP4/MOV/WebM/MKV; mesh GLB/GLTF/OBJ/PLY/STL; tables CSV/TSV; JSON/JSONL; tensor/embedding NPY/JSON/SafeTensors where applicable; masks PNG; annotations JSON; subtitles SRT/VTT; MIDI only where qualified. These are possible formats, not unconditional model inputs. Recipe declares exact MIME/extensions, required roles and conversions. Never deserialize arbitrary pickle or execute untrusted code. Provide prompt, negative prompt, reference, mask, source, query, documents, audio conditioning and other roles as needed. Include output validation per format (ffprobe for media, image header/dimensions, mesh parser, schema/finite numeric checks). For 3D output conversion, validate resulting mesh rather than merely changing extension.

## Qualification record (one per recipe/platform)

- Recipe ID/version, task/ports/mode, engine version and flags from pinned `--help`/docs.
- Exact weight repository/revision/files/checksums or explicit integrity limitation, license and download size.
- Platform, arch, GPU/backend, driver/OS, memory and disk constraints; installation smoke result.
- Real fixture command, output validation, runtime, peak memory if measurable, benchmark evidence location/date.
- Offline run, cancellation and failure tests; known limitations, context and output bounds.
- Status: candidate / verified / unavailable / deprecated; verified only with real evidence. Per-platform coverage exported by `laima doctor` and release matrix.

## Official reference starting points

Checked documentation during spec preparation: Neutralino process API and events; Bun compile; stable-diffusion.cpp current Wan and runtime documentation. Remaining upstream links are implementation research starting points, not evidence of actual compatibility. Pin commit/release in qualification records.

- https://neutralino.js.org/docs/api/os/
- https://neutralino.js.org/docs/api/events/
- https://bun.sh/docs/compiler/executables
- https://bun.sh/docs/runtime/child-process
- https://github.com/leejet/stable-diffusion.cpp/blob/master/docs/models/wan.md
- https://github.com/leejet/stable-diffusion.cpp
- https://github.com/ggml-org/llama.cpp
- https://github.com/ggml-org/whisper.cpp
- https://github.com/huggingface/transformers.js
- https://github.com/huggingface/huggingface.js
- https://github.com/microsoft/onnxruntime
- https://github.com/k2-fsa/sherpa-onnx
- https://github.com/OHF-Voice/piper1-gpl
- https://github.com/xinntao/Real-ESRGAN-ncnn-vulkan
- https://github.com/nihui/rife-ncnn-vulkan
- https://github.com/ml-explore/mlx
- https://github.com/ollama/ollama
- https://github.com/huggingface/diffusers
- https://github.com/facebookresearch/audiocraft
- https://github.com/Tencent-Hunyuan/Hunyuan3D-2
- https://github.com/microsoft/TRELLIS
- https://github.com/amazon-science/chronos-forecasting
- https://ffmpeg.org/


---

