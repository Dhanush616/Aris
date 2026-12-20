# Aris v2.0

A fast, minimalist, hardware-aware desktop chess GUI built with **React**, **Vite**, and **Tauri v2 (Rust)**. Aris orchestrates both **CPU-NNUE** (Stockfish, Obsidian, PlentyChess, Berserk, Komodo Dragon, Petrucia, etc.) and **GPU-MCTS** (Leela Chess Zero / Lc0, Ceres, Maia) UCI chess engines with safe resource budgeting and a distraction-free dark interface.

## Highlights in v2.0

### Native Tauri v2 + Multi-Engine Architecture
- **Rust Async UCI Orchestrator:** Non-blocking Tokio engine I/O, `readyok` synchronization, zero per-move Hash resets, Windows Job Object cleanup, and 60 ms coalesced UI updates.
- **Hardware Inspector & Smart Presets:** Detects CPU cores, SIMD tiers (`AVX-512 VNNI`, `AVX-512`, `AVX2`, `BMI2`, `SSE4.1`, `NEON`), system RAM, and DXGI GPUs/VRAM. One-click **Eco**, **Balanced**, and **Max Power** presets tuned for CPU-NNUE and GPU-MCTS engines (CUDA/cuDNN FP16 & DirectML).
- **Hard Safe Resource Cap:** Enabled by default to prevent system freezes by capping thread count, Hash RAM, and process priority—with automatic CPU/GPU budget splitting when running multiple engines in parallel.
- **Multi-Engine Parallel Analysis:** Run up to 3 UCI engines side by side, each displaying full Multi-PV lines (1–5) ranked by side-to-move advantage with unified 4-tier move quality colors (**Good**, **Okay**, **Mistake**, **Blunder**).
- **Dynamic UCI Profiles:** Create, edit, duplicate, and switch between custom UCI engine profiles with Elo cap detection (`UCI_LimitStrength` / `UCI_Elo` / `Skill Level`) and file/folder pickers for `WeightsFile` and `SyzygyPath`.

### Analysis, Study & Play
- **Separated Analysis & Game Workspaces:** Play timed or casual matches against any configured engine with Elo capping, clocks, takeback, draw/resign, and one-click **Save & Analyze**—without interrupting or freezing your analysis boards.
- **Play From Here:** Practice any position from Analysis mode or Board Setup directly against an engine.
- **Opening Explorer & Expanded ECO Book:**
  - **ECO (Offline):** 272 canonical ECO lines (`A00–E99`) with transposition-aware opening detection and instant book continuations.
  - **Polyglot `.bin` (Offline):** Native Rust Zobrist hashing and binary search over local Polyglot opening books with relative play frequencies.
  - **Lichess Explorer (Online):** Optional Masters & Lichess DB Win/Draw/Black breakdown using your personal Lichess API token.
- **Board Setup / Position Editor:** Interactive piece placement, brush/erase/move tools, `Ctrl+Z`/`Ctrl+Y` undo/redo, full FIDE legality validation, and automatic Side-to-Move detection when a king is in check.
- **Modern Board & Analysis Tools:**
  - Smooth vector candidate arrows (including rounded-elbow L-shaped Knight arrows) with **click-to-play**.
  - **Opponent Threat Arrow (`T`)** via fast cached null-move probing.
  - **Right-click analysis drawing** (square highlights and multi-color arrows with `Shift` / `Alt` / `Ctrl`).
  - **Branching PGN Variation Tree** with promote/delete variation actions, Eval Graph scrubbing, Lichess Standard move audio, and auto-saved searchable Recents library.

## Keyboard Shortcuts

| Shortcut | Action |
| --- | --- |
| `←` / `→` | Previous / next move |
| `Home` / `End` | Start / end of line |
| `Space` / `P` | Play / pause move playback |
| `Ctrl+Space` / `Ctrl+P` | Pause / resume engine(s) |
| `1` – `5` | Play candidate line `#1` – `#5` |
| `F` | Flip board |
| `T` | Toggle opponent threat arrow |
| `Ctrl+C` / `Ctrl+V` | Copy FEN / direct paste FEN or PGN |
| `Ctrl+N` / `Ctrl+I` / `Ctrl+,` | New Game / Import / Settings |
| `Esc` | Clear board drawings or close modal |

## Development Setup

### Prerequisites
- Node.js 20+
- Rust toolchain (`rustc` 1.85+ / `cargo`) and Windows WebView2 runtime

### Install Dependencies
```bash
npm install
```

### Run in Development Mode
```bash
npm run tauri:dev
```

### Run Checks & Build Installer
```bash
npm run lint
npm run build
cargo test --manifest-path src-tauri/Cargo.toml
npm run tauri:build
```
