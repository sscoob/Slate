# cli-anything-slate Test Plan & Results

## 1. Test Inventory Plan
- `test_core.py`: 12 unit tests covering board I/O, schema fidelity, ops, relative placement, layout engine, overlap/clip detection, batch `$alias` resolution, cross-board copy, and session undo/redo.
- `test_full_e2e.py`: 4 end-to-end subprocess tests invoking installed `cli-anything-slate` from `PATH` with `--json`, building a complete multi-node diagram with embedded PNG image + local file/folder cards + groups + auto-layout, verifying `layout check`, and validating exported `.svg` and `.png` artifacts (magic bytes + dimensions).

## 2. Unit Test Plan (`test_core.py`)
- `board.py`: name sanitization, create/load/save/rename/duplicate/delete, search across nodes & edge labels, `settings.json` round-trip, preservation of unknown JSON Canvas fields.
- `ops.py`: borderless plain text & card auto-sizing, all 9 Slate V3 shapes, edge-snapped arrows, pen/highlighter strokes, image import into `assets/` with Pillow aspect ratio, local file/folder cards, groups, locks, zorder, cross-board copy preserving internal arrows, atomic `batch` with `$alias` references.
- `layout.py`: relative placement (`--right-of`, `--below`, `--left-of`, `--above`), align (6 modes), distribute (horizontal/vertical + fixed gap), `auto_layout` (`flowchart-tb`, `flowchart-lr`, `mindmap`, `grid`) zero-overlap guarantee, `check_layout` overlap & text-clip detection.
- `session.py`: multi-step undo/redo restoring exact `.canvas` snapshots on disk.

## 3. E2E Workflow Scenarios (`test_full_e2e.py`)
1. **Installed CLI Flowchart + Media + Export Pipeline**: Runs real `cli-anything-slate --json` subprocesses to create a board, run an atomic `batch` flowchart, attach a generated PNG image (`assets/`), attach local file & folder cards, group items, run `layout auto flowchart-tb`, verify `layout check` reports `ok: true`, and export both `.svg` and `.png` (validating PNG header `\x89PNG\r\n\x1a\n` and Pillow image dimensions).
2. **Cross-Board Copy, Search, Undo/Redo, and Settings**: Exercises `node copy-to`, `board search`, `session undo`/`redo`, and `settings set`/`get` end-to-end via CLI subprocesses.
3. **Overlap & Clip Detection Self-Correction**: Intentionally places overlapping nodes, confirms `layout check` reports `ok: false` with overlap details, runs `layout auto grid`, and confirms `layout check` returns `ok: true`.
4. **Schema Backward Compatibility**: Loads a board containing custom Slate V3 fields (`viewport`, `strokes`, `groupId`, `locked`), mutates via CLI, and confirms zero fields are stripped or corrupted.

## 4. Test Execution Results

```text
============================= test session starts =============================
platform win32 -- Python 3.14.10, pytest-9.2.0, pluggy-1.7.0 -- python.exe
cachedir: .pytest_cache
rootdir: C:\Projects\Slate\agent-harness
configfile: pyproject.toml
plugins: platformdirs-4.14.8
collecting ... collected 18 items

agent-harness\cli_anything\slate\tests\test_core.py::test_board_crud_search_and_settings PASSED [  5%]
agent-harness\cli_anything\slate\tests\test_core.py::test_all_shapes_and_text_autosize PASSED [ 11%]
agent-harness\cli_anything\slate\tests\test_core.py::test_relative_placement_and_overlap_check PASSED [ 16%]
agent-harness\cli_anything\slate\tests\test_core.py::test_align_and_distribute PASSED [ 22%]
agent-harness\cli_anything\slate\tests\test_core.py::test_auto_layout_zero_overlaps[flowchart-tb] PASSED [ 27%]
agent-harness\cli_anything\slate\tests\test_core.py::test_auto_layout_zero_overlaps[flowchart-lr] PASSED [ 33%]
agent-harness\cli_anything\slate\tests\test_core.py::test_auto_layout_zero_overlaps[mindmap] PASSED [ 38%]
agent-harness\cli_anything\slate\tests\test_core.py::test_auto_layout_zero_overlaps[grid] PASSED [ 44%]
agent-harness\cli_anything\slate\tests\test_core.py::test_cross_board_copy_preserves_internal_arrows PASSED [ 50%]
agent-harness\cli_anything\slate\tests\test_core.py::test_groups_locks_zorder_and_strokes PASSED [ 55%]
agent-harness\cli_anything\slate\tests\test_core.py::test_media_image_and_local_cards PASSED [ 61%]
agent-harness\cli_anything\slate\tests\test_core.py::test_atomic_batch_with_aliases PASSED [ 66%]
agent-harness\cli_anything\slate\tests\test_core.py::test_session_undo_redo PASSED [ 72%]
agent-harness\cli_anything\slate\tests\test_core.py::test_svg_and_png_export PASSED [ 77%]
agent-harness\cli_anything\slate\tests\test_full_e2e.py::test_e2e_full_diagram_media_layout_and_exports PASSED [ 83%]
agent-harness\cli_anything\slate\tests\test_full_e2e.py::test_e2e_copy_search_undo_redo_and_settings PASSED [ 88%]
agent-harness\cli_anything\slate\tests\test_full_e2e.py::test_e2e_overlap_detection_and_self_correction PASSED [ 94%]
agent-harness\cli_anything\slate\tests\test_full_e2e.py::test_e2e_schema_preservation PASSED [100%]

============================= 18 passed in 10.93s =============================
```
