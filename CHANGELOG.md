# Changelog

## v3.0.0 (Mark 3)

### Offline Voice-to-Move & Multi-Step Chess Command Engine
- **Native Rust NVIDIA Parakeet TDT 0.6B v3 (INT8):** Built-in pure-Rust ONNX Runtime (`ort`) speech engine (`nemo128.onnx` + `encoder-model.int8.onnx` + `decoder_joint-model.int8.onnx` + `vocab.txt`) running 100% locally offline at ~60–180 ms per command with zero 30-second Whisper padding.
- **Acoustic Edge Padding & All-Legal-Moves Shallow Fusion:** Adds 160 ms lead / 240 ms tail padding and margin-gated hotword logit boosting across all legal moves equally so sideline and short moves (`a3`, `h4`, `g4`, `b4`, `f3`, `Na3`, `Nh3`, `Ke2`, `Rg1`) decode cleanly.
- **Stateful Multi-Step Command Compiler & Beam-Search Move-Chain Decoder:** Understands complex spoken streams end to end — multi-move sequences (`"play e4 e5 knight f3 knight c6 bishop b5"`), move-number jumping (`"go back to move number 10"`), engine candidate lines (`"play the 3rd line"`, `"play the 2nd line 4 moves deep"`, `"go back to move number 10 and play the 3rd line"`), self-corrections (`"actually wait..."`), phonetic homophone recovery, and workspace controls (`flip board`, `show threat`, `pause engine`, `promote/delete variation`, `undo that`).
- **Hands-Free Adaptive VAD + Push-to-Talk (`Hold V`):** 16 kHz AudioWorklet capture with 280 ms pre-roll ring buffer, adaptive ambient noise floor, trailing silence trimming, and zero-wait Push-to-Talk.
- **Morphed Voice-to-Move Listening Capsule & Settings → Voice:** Reactive 7-bar monochrome waveform, live `"transcript" → action` badge with latency readout, target-square blue board halo, 10-step Voice Undo stack, and optional local `whisper-server.exe` or Browser Whisper fallback backends.

## v2.0.0

### Architecture & Engine Backend
- Migrated from Electron + WebAssembly Stockfish to **Tauri v2 (Rust)** with native async UCI engine management.
- Added hardware detection (CPU cores, SIMD tiers, RAM, DXGI GPUs/VRAM) and auto-configured **Eco / Balanced / Max Power** presets for both CPU-NNUE and GPU-MCTS engines.
- Added **Hard Safe Resource Cap** (enabled by default) and automatic multi-engine CPU/GPU budget splitting.
- Added **Multi-Engine parallel analysis** with full per-engine Multi-PV (1–5 lines) and side-to-move advantage ranking.
- Added **Engine Profiles** management (add, edit, duplicate, delete, custom UCI options, and automatic Elo cap capability detection).
- Added native Rust **Polyglot `.bin`** opening book probing with standard Zobrist hashing and binary search.

### UI, Analysis & Play
- Redesigned UI around a clean, minimal dark Apple HIG aesthetic with collapsible navigation sidebar and controls reference popover.
- Separated **Analysis** and **Game** workspaces with auto-saved, searchable, renameable Recents and JSON database persistence.
- Added branching **PGN variation tree** with promote/delete variation controls and full RAV PGN import/export.
- Redesigned board arrows with smooth rounded-tail shafts, L-shaped rounded-elbow Knight arrows, soft drop shadows, 4-tier quality colors, and click-to-play hit-testing.
- Added **Play From Here** to practice any Analysis or Board Setup position against an engine.
- Added **Opening Explorer** (`Moves` | `Book` tab) with 272 transposition-aware offline ECO lines, local Polyglot `.bin` books, and optional Lichess Masters/DB lookup.
- Added **Board Setup / Position Editor** with FIDE legality validation, automatic side-to-move detection on checks, and `Ctrl+Z` / `Ctrl+Y` undo/redo.
- Added **Opponent Threat Arrow (`T`)**, **Right-click analysis drawing**, **Lichess Standard move audio**, and **Keyboard-First shortcuts**.

## v1.0.0
- Initial Electron + React chess GUI with bundled Stockfish WASM, basic eval bar, and local JSON game persistence.
