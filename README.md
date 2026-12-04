<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Slate logo" width="88" height="88" />
</p>

<h1 align="center">Slate</h1>

<p align="center">
  <b>A calm, fast whiteboard for Windows.</b><br/>
  Infinite canvas. Local files. Zero clutter.
</p>

<p align="center">
  <a href="https://github.com/sscoob/Slate/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/sscoob/Slate?style=flat-square&color=38bdf8&label=release" /></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0f1115?style=flat-square&logo=windows" />
  <img alt="Size" src="https://img.shields.io/badge/installer-~2%20MB-0f1115?style=flat-square" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0f1115?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://github.com/sscoob/Slate/releases/latest"><b>⬇ Download for Windows</b></a>
</p>

<p align="center">
  <img src="docs/demo.gif" alt="Slate in motion: tooltips, pop-in duplicates, fade-out delete, context menu, sidebar, pan momentum, zoom glide and command palette" width="900" />
</p>

---

## Why Slate

| | |
| :-- | :-- |
| **Feels smooth** | Spring animations, pan momentum, camera glides, objects that pop in and fade out. |
| **Stays out of the way** | One slim toolbar. Formatting shows up only when you select something. |
| **Your files, your disk** | Boards are plain `.canvas` JSON in `Documents\Slate`. No account, no cloud. |
| **Fast with big boards** | Only what's on screen is drawn. Moving and zooming never wait on the disk. |
| **Drop anything in** | Images, files, folders, links, other boards, and app launchers with real icons. |
| **Agent-ready** | A Python CLI (`cli-anything-slate`) lets AI agents build boards live. |

<table>
  <tr>
    <td><img src="docs/selection.png" alt="Selecting a shape shows handles, quick actions and formatting bars" /></td>
    <td><img src="docs/palette.png" alt="Ctrl+K command palette over a blurred board" /></td>
  </tr>
  <tr>
    <td align="center"><sub>Select → handles, quick actions, formatting</sub></td>
    <td align="center"><sub><code>Ctrl+K</code> → jump to anything</sub></td>
  </tr>
</table>

## What's new in v11 — Motion

- Objects **pop in** when created and **fade out** when deleted.
- **Pan momentum**: flick the canvas and it glides to a stop.
- **Camera glides** on zoom buttons, Fit, and find/jump, with a ripple on the target.
- Menus, modals, sidebar and toasts **animate out** instead of vanishing.
- **Springy buttons**, animated **toggle switches**, and **fast tooltips** with shortcut chips.
- Fixed: Windows "Animation effects: off" no longer silently disables all of Slate's motion. Pick **Full** or **Reduced** in *Settings → Workspace*.
- Fixed: the toolbar no longer wraps into two rows on wide windows. `Esc` now closes Settings.

## Get started

1. Download `Slate_<version>_x64-setup.exe` from [Releases](https://github.com/sscoob/Slate/releases/latest).
2. Run it. Updates install over the old version. Your boards are kept.
3. Double-click the canvas to type. Drag files in. Press <kbd>?</kbd> for all shortcuts.

<details>
<summary><b>Keyboard shortcuts</b></summary>

| Action | Keys |
| --- | --- |
| Select / Pan | <kbd>V</kbd> (or hold <kbd>Space</kbd>) |
| Shapes / Pen / Highlighter / Eraser | <kbd>S</kbd> / <kbd>P</kbd> / <kbd>M</kbd> / <kbd>E</kbd> |
| Text / Arrow | <kbd>T</kbd> / <kbd>A</kbd> |
| Command palette / Find | <kbd>Ctrl</kbd>+<kbd>K</kbd> / <kbd>Ctrl</kbd>+<kbd>F</kbd> |
| Undo / Redo | <kbd>Ctrl</kbd>+<kbd>Z</kbd> / <kbd>Ctrl</kbd>+<kbd>Y</kbd> |
| Duplicate / Delete | <kbd>Ctrl</kbd>+<kbd>D</kbd> / <kbd>Del</kbd> |
| Copy / Paste style | <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>C</kbd> / <kbd>Ctrl</kbd>+<kbd>Alt</kbd>+<kbd>V</kbd> |
| Group / Ungroup | <kbd>Ctrl</kbd>+<kbd>G</kbd> / <kbd>Ctrl</kbd>+<kbd>Shift</kbd>+<kbd>G</kbd> |
| Lock / Unlock | <kbd>Ctrl</kbd>+<kbd>L</kbd> |
| Fit all / Fit selection / Reset zoom | <kbd>Shift</kbd>+<kbd>1</kbd> / <kbd>Shift</kbd>+<kbd>2</kbd> / <kbd>Ctrl</kbd>+<kbd>0</kbd> |
| Sidebar / Settings / Cheat sheet | <kbd>Ctrl</kbd>+<kbd>B</kbd> / <kbd>Ctrl</kbd>+<kbd>,</kbd> / <kbd>?</kbd> |

All shortcuts can be changed in *Settings → Keybindings*.
</details>

<details>
<summary><b>Everything it can do</b></summary>

- **Canvas:** smooth wheel/trackpad zoom, pan momentum, dot or line grid, snap to grid, mini-map, Zen mode.
- **Text:** rich inline editing, presets, lists, case cycling, spacing controls, optional background pill.
- **Shapes & arrows:** 10 shapes, sections with *Fit to contents*, straight/curved/elbow arrows glued to edges, Quick Flow `+` handles.
- **Transform:** zero-jitter resize and rotate with angle snaps (<kbd>Shift</kbd> = 15°, <kbd>Alt</kbd> = free), smart guides, size-match hints.
- **Media & cards:** paste screenshots, drop images/files/folders, link cards, board links, Windows app launchers.
- **Organize:** groups, align/distribute/tidy, lock, layers, find on board, pinned boards.
- **Safety:** autosave, 3 rolling backups per board, trash with undo, missing-file relink, clean unused assets.
- **Personalize:** accent color, 85–150% UI scale, custom keybindings, Full/Reduced motion.
</details>

<details>
<summary><b>Build from source</b></summary>

Needs [Node.js](https://nodejs.org/) 20+, [Rust](https://rustup.rs/) (MSVC), and Visual Studio 2022 Build Tools (*Desktop development with C++*).

```powershell
npm install
npm run tauri dev      # run in development
npm run tauri build    # release build + NSIS installer
```

Tests:

```powershell
npm run build
node --test tests/geometry.test.ts
cd src-tauri; cargo test; cargo clippy --all-targets -- -D warnings
```

Stack: Tauri v2 (Rust) · React 19 · TypeScript · Vite · Zustand · Konva.
</details>

<details>
<summary><b>Agent CLI (<code>cli-anything-slate</code>)</b></summary>

Create boards, shapes, text and arrows from scripts or AI agents. The open app reloads live.

```powershell
pip install -e ./agent-harness
cli-anything-slate board create "Plan"
cli-anything-slate shape add rounded-rect --text "Idea" --x 100 --y 100
pytest -q agent-harness/cli_anything/slate/tests
```
</details>

## License

MIT — see [LICENSE](LICENSE).
