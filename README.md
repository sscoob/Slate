<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Slate Logo" width="96" height="96" />
</p>

<h1 align="center">Slate</h1>

<p align="center">
  A fast, local-first, minimalist infinite-canvas whiteboard for Windows built with Tauri v2, React, TypeScript, and Konva.
</p>

---

## Features

- **Local-First JSON Canvas Storage:** Boards are stored as clean `.canvas` JSON files (with linked `assets/` and `settings.json`) in `%USERPROFILE%\Documents\Slate\` — human-readable, portable, and compatible with external tools.
- **Zero-Jitter Pointer-Driven Transform Engine:** Deterministic anchored corner/edge resizing and center-locked rotation across plain text, shapes, images, file/folder/link cards, freehand drawings, and multi-select groups — with magnetic angle snapping (`0°`, `45°`, `90°`, `135°`, `180°`; `Shift` for `15°`; `Alt` for free).
- **Canva-Style Rich Text & Smart Shapes:** 4 corner handles scale font size proportionally; left/right edge pills reflow wrap width with tight-hugging bounds; inline editing on rotated items, presets (`Heading`, `Subheading`, `Body`), bulleted/numbered list continuation, case cycling, line-height & letter-spacing controls, and optional background pills.
- **Smart Connectors & Quick Flow:** Straight, curved, and elbow arrows glued accurately to rotated node edges, plus one-click Quick Flow spawning and live alignment/spacing guides.
- **File, Folder, Web, Board & App Launcher Cards:** Insert local files, folders, web/board links, or launchable Windows apps (`.exe`/`.lnk`/`.bat`/`.cmd`/`.url` via searchable Start Menu picker or drag-and-drop) with real high-res Win32 native icon extraction and compact Tile or Card modes.
- **Unrestricted Scaling & Group-Aware Layout:** Scale text, cards, app launchers, shapes, images, and strokes to any size on the infinite canvas; align, distribute, tidy up, and bulk-format grouped/multi-selected items, or double-click to drill into a group child.
- **Selectable Freehand Drawings:** Pen and highlighter strokes are first-class selectable, hoverable, resizable, rotatable, and multi-draggable objects.
- **Customizable Settings, UI Scale & Micro-Animations:** Organized sidebar Settings with live search, `85%`–`150%` chrome-only UI scaling, live toolbar keybind labels, tactile sliding tool pill & reduced-motion support, `Ctrl+K` command palette, mini-map, and live external-file reload.
- **Agent-Ready CLI (`cli-anything-slate`):** Included Python agent harness in `agent-harness/` for programmatic board creation, layout checks, auto-layout, and SVG/PNG export with live sync to the open app.

## Tech Stack

- **Desktop Shell & Backend:** Tauri v2 (Rust) — native file/folder/image dialogs, atomic JSON persistence, live file-watcher sync, cached image data URLs.
- **Frontend:** React 19, TypeScript, Vite, Zustand, Konva (`react-konva`), Lucide icons.
- **Agent Harness:** Python (`click`, `prompt_toolkit`, `pillow`, `pytest`).

## Default Keyboard Shortcuts

| Action | Shortcut |
| --- | --- |
| Select / Pan | `V` (or hold `Space`) |
| Shapes / Pen / Highlighter / Eraser | `S` / `P` / `M` / `E` |
| Plain Text / Smart Arrow | `T` / `A` |
| Command Palette | `Ctrl+K` |
| Undo / Redo | `Ctrl+Z` / `Ctrl+Y` |
| Duplicate / Delete | `Ctrl+D` / `Del` |
| Copy / Paste Style | `Ctrl+Alt+C` / `Ctrl+Alt+V` |
| Group / Ungroup | `Ctrl+G` / `Ctrl+Shift+G` |
| Lock / Unlock | `Ctrl+L` |
| Zoom to Fit All / Selection / Reset | `Shift+1` / `Shift+2` / `Ctrl+0` |
| Toggle Sidebar / Settings / Cheat Sheet | `Ctrl+B` / `Ctrl+,` / `?` |

## Build from Source (Windows)

### Prerequisites
- [Node.js](https://nodejs.org/) (v20+)
- [Rust](https://rustup.rs/) (`stable-x86_64-pc-windows-msvc`)
- Visual Studio 2022 Build Tools (`Desktop development with C++` + Windows 11 SDK)

### Development & Production Build
```powershell
npm install
npm run tauri dev      # Run in development mode
npm run tauri build    # Build release binary + NSIS installer
```

### Run Tests
```powershell
npm run typecheck
node --test tests/geometry.test.ts
cd src-tauri && cargo test && cargo clippy --all-targets -- -D warnings
```

### Optional: Install `cli-anything-slate` Agent Harness
```powershell
pip install -e ./agent-harness
pytest -q agent-harness/cli_anything/slate/tests
```

## License

MIT — see [LICENSE](LICENSE).
