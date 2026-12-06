"""End-to-end subprocess tests invoking installed cli-anything-slate from PATH."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from PIL import Image


def _resolve_cli(name: str = "cli-anything-slate") -> list[str]:
    force = os.environ.get("CLI_ANYTHING_FORCE_INSTALLED", "").strip() == "1"
    path = shutil.which(name)
    if path:
        return [path]
    if force:
        raise RuntimeError(f"{name} not found in PATH. Install with: pip install -e .")
    return [sys.executable, "-m", "cli_anything.slate"]


def _run_cli(args: list[str], env: dict[str, str], stdin_text: str | None = None) -> dict:
    cmd = _resolve_cli() + ["--json"] + args
    proc = subprocess.run(
        cmd,
        input=stdin_text,
        capture_output=True,
        text=True,
        env=env,
        check=False,
    )
    assert proc.returncode == 0, f"CLI failed ({proc.returncode}): {proc.stderr}\nSTDOUT: {proc.stdout}"
    return json.loads(proc.stdout)


def _isolated_env(tmp_path: Path) -> dict[str, str]:
    env = os.environ.copy()
    env["SLATE_STORAGE_DIR"] = str(tmp_path / "slate_store")
    env["SLATE_SESSION_FILE"] = str(tmp_path / "session.json")
    return env


def test_e2e_full_diagram_media_layout_and_exports(tmp_path: Path) -> None:
    env = _isolated_env(tmp_path)

    # Create sample image & local file
    img_path = tmp_path / "arch_shot.png"
    Image.new("RGBA", (320, 180), (30, 64, 175, 255)).save(img_path)
    doc_path = tmp_path / "spec.md"
    doc_path.write_text("# Spec\n", encoding="utf-8")

    # 1. Create board
    created = _run_cli(["board", "create", "Release Flow"], env)
    assert created["id"] == "Release Flow"

    # 2. Atomic batch flowchart
    batch_ops = [
        {"op": "shape", "as": "start", "shape": "pill", "text": "PR Opened", "fill": "#1e293b", "stroke": "#38bdf8"},
        {"op": "shape", "as": "ci", "shape": "diamond", "text": "CI Green?", "fill": "#312718", "stroke": "#fbbf24"},
        {"op": "shape", "as": "ship", "shape": "rounded-rect", "text": "Build NSIS", "fill": "#1b2e26", "stroke": "#34d399"},
        {"op": "shape", "as": "fix", "shape": "rounded-rect", "text": "Fix Failures", "fill": "#311d24", "stroke": "#f87171"},
        {"op": "connect", "from": "$start", "to": "$ci"},
        {"op": "connect", "from": "$ci", "to": "$ship", "style": "curved", "label": "Yes", "color": "#34d399"},
        {"op": "connect", "from": "$ci", "to": "$fix", "style": "curved", "label": "No", "color": "#f87171"},
        {"op": "layout", "mode": "flowchart-tb", "ids": ["$start", "$ci", "$ship", "$fix"], "gap": 76},
    ]
    batch_res = _run_cli(["-b", "Release Flow", "batch"], env, stdin_text=json.dumps(batch_ops))
    assert batch_res["count"] == 8
    fix_id = batch_res["refs"]["fix"]

    # 3. Add plain text, image, local file card, folder card, group
    txt = _run_cli(["-b", "Release Flow", "text", "add", "Release Pipeline V3", "--font-size", "24", "--bold", "--x", "100", "--y", "16"], env)
    img = _run_cli(["-b", "Release Flow", "media", "image", str(img_path), "--right-of", fix_id, "--gap", "72"], env)
    fcard = _run_cli(["-b", "Release Flow", "media", "file", str(doc_path), "--below", img["id"], "--gap", "48"], env)
    dcard = _run_cli(["-b", "Release Flow", "media", "folder", str(tmp_path), "--below", fcard["id"], "--gap", "48"], env)
    grp = _run_cli(["-b", "Release Flow", "group", "create", fcard["id"], dcard["id"]], env)
    assert len(grp["members"]) == 2
    assert txt["hasBackground"] is False

    # 4. Layout check must pass with zero overlaps
    chk = _run_cli(["-b", "Release Flow", "layout", "check"], env)
    assert chk["ok"] is True, f"Unexpected layout warnings: {chk}"

    # 5. Export SVG & PNG and verify real bytes + dimensions
    svg_out = tmp_path / "release_flow.svg"
    png_out = tmp_path / "release_flow.png"
    svg_res = _run_cli(["-b", "Release Flow", "export", "-o", str(svg_out)], env)
    png_res = _run_cli(["-b", "Release Flow", "export", "-o", str(png_out)], env)

    assert svg_out.is_file() and svg_res["size"] > 200
    assert "<svg" in svg_out.read_text(encoding="utf-8")
    assert png_out.is_file() and png_res["size"] > 1000
    assert png_out.read_bytes()[:8] == b"\x89PNG\r\n\x1a\n"
    with Image.open(png_out) as im:
        assert im.size[0] == png_res["width"] and im.size[1] == png_res["height"]


def test_e2e_copy_search_undo_redo_and_settings(tmp_path: Path) -> None:
    env = _isolated_env(tmp_path)
    _run_cli(["board", "create", "Board One"], env)
    _run_cli(["board", "create", "Board Two"], env)

    s1 = _run_cli(["-b", "Board One", "shape", "add", "rect", "--text", "Quantum Hub", "--x", "100", "--y", "100"], env)
    s2 = _run_cli(["-b", "Board One", "shape", "add", "circle", "--text", "Satellite", "--right-of", s1["id"]], env)
    _run_cli(["-b", "Board One", "arrow", "connect", s1["id"], s2["id"], "--label", "uplink"], env)

    # Search across boards
    hits = _run_cli(["board", "search", "Quantum"], env)
    assert len(hits["hits"]) == 1 and hits["hits"][0]["boardId"] == "Board One"

    # Cross-board copy preserves internal arrow
    cp = _run_cli(["-b", "Board One", "node", "copy-to", "Board Two", s1["id"], s2["id"]], env)
    assert len(cp["newNodeIds"]) == 2 and len(cp["newEdgeIds"]) == 1

    # Undo & Redo
    _run_cli(["session", "undo"], env)
    target_after_undo = _run_cli(["board", "info", "Board Two"], env)
    assert target_after_undo["counts"]["nodes"] == 0
    assert target_after_undo["counts"]["edges"] == 0
    _run_cli(["session", "undo"], env)
    info_after_undo = _run_cli(["board", "info", "Board One"], env)
    assert info_after_undo["counts"]["edges"] == 0
    _run_cli(["session", "redo"], env)
    info_after_redo = _run_cli(["board", "info", "Board One"], env)
    assert info_after_redo["counts"]["edges"] == 1
    _run_cli(["session", "redo"], env)
    target_after_redo = _run_cli(["board", "info", "Board Two"], env)
    assert target_after_redo["counts"]["nodes"] == 2
    assert target_after_redo["counts"]["edges"] == 1

    # Settings round-trip
    _run_cli(["settings", "set", "gridStyle", "lines"], env)
    got = _run_cli(["settings", "get", "gridStyle"], env)
    assert got["gridStyle"] == "lines"


def test_e2e_overlap_detection_and_self_correction(tmp_path: Path) -> None:
    env = _isolated_env(tmp_path)
    _run_cli(["board", "create", "Messy"], env)
    _run_cli(["-b", "Messy", "shape", "add", "rect", "--text", "A", "--x", "100", "--y", "100"], env)
    _run_cli(["-b", "Messy", "shape", "add", "rect", "--text", "B", "--x", "120", "--y", "110"], env)

    bad = _run_cli(["-b", "Messy", "layout", "check"], env)
    assert bad["ok"] is False and bad["overlapCount"] == 1

    _run_cli(["-b", "Messy", "layout", "auto", "grid", "--gap", "60"], env)
    good = _run_cli(["-b", "Messy", "layout", "check"], env)
    assert good["ok"] is True


def test_e2e_schema_preservation(tmp_path: Path) -> None:
    env = _isolated_env(tmp_path)
    store = tmp_path / "slate_store"
    store.mkdir(parents=True, exist_ok=True)
    canvas = store / "Existing.canvas"
    canvas.write_text(
        json.dumps(
            {
                "nodes": [
                    {"id": "n1", "type": "rect", "x": 10, "y": 20, "width": 120, "height": 80, "locked": True, "customField": "keep-me"}
                ],
                "edges": [],
                "slate": {"strokes": [], "viewport": {"x": 42, "y": -18, "scale": 1.5}},
            }
        ),
        encoding="utf-8",
    )

    _run_cli(["-b", "Existing", "text", "add", "Appended", "--x", "300", "--y", "20"], env)
    saved = json.loads(canvas.read_text(encoding="utf-8"))
    assert saved["slate"]["viewport"] == {"x": 42, "y": -18, "scale": 1.5}
    assert saved["nodes"][0]["customField"] == "keep-me"
    assert saved["nodes"][0]["locked"] is True
    assert len(saved["nodes"]) == 2
