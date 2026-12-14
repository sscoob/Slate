<p align="center">
  <img src="src-tauri/icons/128x128@2x.png" alt="Slate logo" width="88" height="88" />
</p>

<h1 align="center">Slate</h1>

<p align="center">
  <b>A calm, fast whiteboard for Windows &amp; macOS.</b><br/>
  Infinite canvas. Local files. Zero clutter.
</p>

<p align="center">
  <a href="https://github.com/sscoob/Slate/releases/latest"><img alt="Latest release" src="https://img.shields.io/github/v/release/sscoob/Slate?style=flat-square&color=38bdf8&label=release" /></a>
  <img alt="Windows" src="https://img.shields.io/badge/Windows-10%20%7C%2011-0f1115?style=flat-square&logo=windows" />
  <img alt="macOS" src="https://img.shields.io/badge/macOS-11%2B%20Universal-0f1115?style=flat-square&logo=apple" />
  <a href="LICENSE"><img alt="MIT license" src="https://img.shields.io/badge/license-MIT-0f1115?style=flat-square" /></a>
</p>

<p align="center">
  <a href="https://github.com/sscoob/Slate/releases/latest"><b>⬇ Download for Windows &amp; macOS</b></a>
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
| **Your files, your disk** | Boards are plain `.canvas` JSON in `Documents\Slate` (Windows) or `~/Documents/Slate` (macOS). No account, no cloud. |
| **Fast with big boards** | Only what's on screen is drawn. Moving and zooming never wait on the disk. |
| **Drop anything in** | Images, files, folders, links, other boards, and Windows or macOS app launchers with real icons. |
| **Agent-ready** | A Python CLI (`cli-anything-slate`) lets AI agents build boards live on Windows and macOS. |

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

## What's new in v11.4 — Laptop & Trackpad Support

- **Smooth pinch-to-zoom everywhere:** Windows Precision Touchpads, macOS trackpads, and 2-in-1 touchscreens now pinch-zoom smoothly at the cursor — even when hovering over selection handles — without triggering native WebView page zoom or accidentally inverting pinch direction.
- **True 2D two-finger trackpad panning:** Slide two fingers in any direction (up, down, sideways, diagonally) to pan smoothly across the canvas without jittering into accidental zoom.
- **Navigation mode (`Auto` / `Trackpad` / `Mouse`):** Auto-detects trackpad 2-finger pan vs notched mouse-wheel zoom out of the box, with manual overrides in *Settings → Canvas & Controls* and the Command Palette (`Ctrl+K`).
- **Laptop keyboard & gesture polish:** `Ctrl+Shift+=` (`Ctrl++`) now zooms in on numpadless laptops, two-finger swipe back/forward navigation and overscroll bounce are disabled, and the `?` cheat sheet includes trackpad gestures.

## What's new in v11.3 — Steady Hands Pass

- **New board in one key:** `Ctrl+N` makes a new board, and `Ctrl+E` jumps back to the board you were just on (press again to bounce back).
- **Esc takes it back:** pressing Esc mid-resize or mid-rotate puts the item exactly where it was.
- **Zoom keeps your place:** `Ctrl+0` (or clicking the zoom %) goes to 100% around what you're looking at; press it again to go home. Quick zoom presses now stack instead of getting lost.
- **Inserts land ready to move:** inserted images, files and folders fan out, come in selected, and undo in one step, whether you use the toolbar, a shortcut or the right-click menu.
- **Images never stretch on insert:** tall screenshots fit the screen and thin banners keep their shape.
- **Clearer feedback:** copy says "Copied 3 items", and double-clicking a locked item tells you how to unlock it.
- **Honest cheat sheet:** the shortcuts sheet is wide enough to read and always shows your own key bindings.
- **Fixes:** clicking a resize handle no longer wipes your redo history, sliders only add an undo step when they change something, boards with unknown fonts or bad numbers open instead of crashing, and JSON Canvas groups show up as sections.

## What's new in v11.2 — Comfort & Cleanup Pass

- **Copy goes everywhere:** copying Slate items now puts their real text, links, or paths on the clipboard, so pasting into another app gives you words instead of a placeholder.
- **Undo right from the toast:** deleting items shows "Deleted 3 items · Undo".
- **Smarter command palette (`Ctrl+K`):** fuzzy search, recent boards first, and new commands for undo/redo, select all, zoom to selection, copy as PNG, snapping, sidebar, duplicate or rename the board.
- **Richer right-click menu:** Add Text Here, Select All, Edit Text/Rename, Copy/Paste Style, and Zoom to Selection. The menu now always stays on screen.
- **Small things that add up:** the window title shows the open board (with a dot while saving), the sidebar shows when each board was last edited, `Esc` cancels a stroke/shape/arrow mid-draw, a pen click leaves a dot, `Shift+Wheel` pans sideways, link cards accept `example.com` without `https://`, and stray empty text boxes clean themselves up.
- **Fixes:** cropping no longer stretches images, the font-size box accepts typing, every slider drag is one undo step, popovers close when you click away, the highlighter no longer turns your pen and arrows yellow, settings sliders no longer write to disk on every tick, an old Undo button no longer sticks to unrelated messages, and exports never show "Type here..." placeholders.

## What's new in v11.1 — Native macOS Support & Synced Releases

- **macOS Universal app** (Apple Silicon + Intel) shipped as `Slate_<version>_universal.dmg` alongside the Windows installer on every release.
- **Native macOS integration:** `Cmd` shortcuts, native menu bar, Dark titlebar, Reveal in Finder, Finder file paste (`NSPasteboard`), installed `/Applications` launcher & real `.app` icon extraction.
- **Synced updates:** GitHub Actions CI & Release workflows test and build both Windows and macOS automatically on every push and `v*` tag.

## Get started

### Windows
1. Download `Slate_<version>_x64-setup.exe` from [Releases](https://github.com/sscoob/Slate/releases/latest).
2. Run it. Updates install over the old version. Your boards are kept.

### macOS (Apple Silicon & Intel)
1. Download `Slate_<version>_universal.dmg` from [Releases](https://github.com/sscoob/Slate/releases/latest).
2. Open the DMG and drag **Slate.app** into **Applications**.
3. First launch (unsigned build): if macOS Gatekeeper warns that Slate is from an unidentified developer, open **System Settings → Privacy & Security → Open Anyway**, or run:
   ```bash
   xattr -cr /Applications/Slate.app
   ```

Once open, double-click the canvas to type, drag files in, and press <kbd>?</kbd> for all shortcuts (<kbd>Cmd</kbd> on macOS, <kbd>Ctrl</kbd> on Windows).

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
- **Media & cards:** paste screenshots, drop images/files/folders, link cards, board links, Windows & macOS app launchers.
- **Organize:** groups, align/distribute/tidy, lock, layers, find on board, pinned boards.
- **Safety:** autosave, 3 rolling backups per board, trash with undo, missing-file relink, clean unused assets.
- **Personalize:** accent color, 85–150% UI scale, custom keybindings, Full/Reduced motion.
</details>

<details>
<summary><b>Build from source</b></summary>

Needs [Node.js](https://nodejs.org/) 20+, [Rust](https://rustup.rs/), and platform build tools (Visual Studio 2022 Build Tools with *Desktop development with C++* on Windows, or Xcode Command Line Tools on macOS).

```powershell
npm install
npm run tauri dev      # run in development
npm run tauri build    # Windows: NSIS installer | macOS: .app + .dmg
```

Automated synced releases (Windows + macOS): bump versions in `package.json`, `package-lock.json`, `src-tauri/Cargo.toml`, and `src-tauri/tauri.conf.json`, then push a matching `vX.Y.Z` tag. GitHub Actions tests and publishes both installers to the release automatically.

Tests:

```powershell
npm run build
node --test tests/geometry.test.ts tests/board-persistence.test.ts tests/microfeatures.test.ts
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
