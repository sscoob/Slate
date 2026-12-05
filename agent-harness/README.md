# cli-anything-slate

Production CLI-Anything agent harness for **Slate**, the local-first Windows and macOS desktop digital whiteboard.

## Install

```bash
cd agent-harness
pip install -e .
cli-anything-slate --help
```

## Highlights

- **100% Slate V3 `.canvas` fidelity**: nodes, 9 shapes, plain text & text-in-shapes, edge-snapped arrows (`straight`/`curved`/`elbow`), pen/highlighter strokes, `assets/` images, local file/folder cards, groups, locks, z-order, and `settings.json`.
- **Live sync**: edits made by `cli-anything-slate` appear automatically in the open Slate desktop window within ~250ms.
- **Agent-first ergonomics**: `--json` output on every command, relative placement (`--right-of`, `--below`, etc.), `layout auto` (`flowchart-tb`, `flowchart-lr`, `mindmap`, `grid`), `layout check` (overlap + text-clip detection), atomic `batch` with `$alias` references, 50-level `session undo/redo`, and crisp SVG + Pillow PNG export.
- **Interactive REPL**: run `cli-anything-slate` with no arguments for the `ReplSkin` interactive shell.

See [SKILL.md](cli_anything/slate/skills/SKILL.md) for the full agent guide and [TEST.md](cli_anything/slate/tests/TEST.md) for test coverage.
