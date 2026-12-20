# Changelog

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
