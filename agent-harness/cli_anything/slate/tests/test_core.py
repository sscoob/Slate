"""Unit tests for cli-anything-slate core modules."""

from __future__ import annotations

from pathlib import Path

import pytest
from PIL import Image

from cli_anything.slate.core import board as board_mod
from cli_anything.slate.core import export as export_mod
from cli_anything.slate.core import layout as layout_mod
from cli_anything.slate.core import ops as ops_mod
from cli_anything.slate.core.session import SessionManager


def test_long_board_ids_survive_collisions_and_trash(tmp_path: Path) -> None:
    name = "A..B" * 20
    assert board_mod.sanitize_board_name("CON.txt") == "CON_board.txt"
    board_mod.create_board(name, tmp_path)
    board_mod.save_board(name, {"custom": True}, tmp_path)
    second = board_mod.create_board(name, tmp_path)
    copy = board_mod.duplicate_board(name, storage_dir=tmp_path)
    assert board_mod.load_board(copy["id"], tmp_path)["custom"]
    assert "custom" not in board_mod.load_board(second["id"], tmp_path)
    board_mod.delete_board(second["id"], tmp_path)
    assert board_mod.load_board(name, tmp_path)["custom"]
    with pytest.raises(ValueError):
        board_mod.board_path("../outside", tmp_path)


def test_backup_rotation_only_touches_exact_board(tmp_path: Path) -> None:
    board_mod.create_board("A", tmp_path)
    backups = tmp_path / ".backups"
    backups.mkdir()
    for name in ["A_long_1", "A_2", "A_3", "A_4"]:
        (backups / f"{name}.canvas").write_text("{}")
    board_mod.save_board("A", {}, tmp_path)
    assert (backups / "A_long_1.canvas").exists()
    assert not (backups / "A_2.canvas").exists()
    assert len(list(backups.iterdir())) == 4


def test_partial_viewport_keeps_extensions_and_search_skips_bad_entries(tmp_path: Path) -> None:
    doc = {"slate": {"viewport": {"scale": 0, "x": 7, "extra": 42}},
           "nodes": [None, {"id": "app", "appPath": "hidden.exe"}]}
    board_mod.save_board("Apps", doc, tmp_path)
    assert board_mod.load_board("Apps", tmp_path)["slate"]["viewport"] == {
        "x": 7, "y": 0, "scale": 1, "extra": 42,
    }
    assert board_mod.search_boards("hidden", tmp_path)[0]["nodeId"] == "app"


def test_board_crud_search_and_settings(tmp_path: Path) -> None:
    assert board_mod.sanitize_board_name("a/b:c*d") == "a-b-c-d"
    assert board_mod.sanitize_board_name("  ... ") == "Untitled"

    b1 = board_mod.create_board("Alpha", tmp_path)
    doc = board_mod.load_board(b1["id"], tmp_path)
    ops_mod.add_text(doc, "Architecture overview", x=100, y=100)
    board_mod.save_board(b1["id"], doc, tmp_path)

    hits = board_mod.search_boards("architecture", tmp_path)
    assert len(hits) == 1 and hits[0]["boardId"] == "Alpha"

    dup = board_mod.duplicate_board("Alpha", "Alpha Copy", tmp_path)
    assert dup["id"] == "Alpha Copy"

    ren = board_mod.rename_board("Alpha Copy", "Beta", tmp_path)
    assert ren["id"] == "Beta"

    board_mod.save_settings({"accentColor": "#34d399", "gridStyle": "lines"}, tmp_path)
    assert board_mod.load_settings(tmp_path)["gridStyle"] == "lines"

    board_mod.delete_board("Beta", tmp_path)
    assert len(board_mod.list_boards(tmp_path)) == 1


def test_all_shapes_and_text_autosize() -> None:
    doc = board_mod.empty_board_doc()
    t = ops_mod.add_text(doc, "Short title\nSecond line of notes", font_size=18)
    assert t["hasBackground"] is False
    assert t["width"] >= 120 and t["height"] >= 50

    prev_id = t["id"]
    for kind in sorted(ops_mod.VALID_SHAPES):
        s = ops_mod.add_shape(doc, kind, text=kind, right_of=prev_id, gap=40)
        assert s["type"] == kind
        prev_id = s["id"]
    assert len(doc["nodes"]) == 1 + len(ops_mod.VALID_SHAPES)


def test_relative_placement_and_overlap_check() -> None:
    doc = board_mod.empty_board_doc()
    a = ops_mod.add_shape(doc, "rect", text="A", x=100, y=100, width=160, height=80)
    b = ops_mod.add_shape(doc, "rect", text="B", right_of=a["id"], gap=60, width=160, height=80)
    c = ops_mod.add_shape(doc, "rect", text="C", below=a["id"], gap=60, width=160, height=80)
    assert b["x"] == 320 and b["y"] == 100
    assert c["x"] == 100 and c["y"] == 240
    assert layout_mod.check_layout(doc)["ok"] is True

    # Deliberate overlap
    ops_mod.add_shape(doc, "rect", text="Overlap", x=120, y=120, width=160, height=80)
    chk = layout_mod.check_layout(doc)
    assert chk["ok"] is False and chk["overlapCount"] >= 1


def test_align_and_distribute() -> None:
    doc = board_mod.empty_board_doc()
    n1 = ops_mod.add_shape(doc, "rect", x=10, y=20, width=50, height=40)
    n2 = ops_mod.add_shape(doc, "rect", x=100, y=80, width=50, height=40)
    n3 = ops_mod.add_shape(doc, "rect", x=300, y=140, width=50, height=40)
    ids = [n1["id"], n2["id"], n3["id"]]

    layout_mod.align_nodes(doc, ids, "top")
    assert n2["y"] == 20 and n3["y"] == 20

    layout_mod.distribute_nodes(doc, ids, "horizontal", gap=40)
    assert n2["x"] == 100 and n3["x"] == 190


@pytest.mark.parametrize("mode", ["flowchart-tb", "flowchart-lr", "mindmap", "grid"])
def test_auto_layout_zero_overlaps(mode: str) -> None:
    doc = board_mod.empty_board_doc()
    n1 = ops_mod.add_shape(doc, "pill", text="Start", x=0, y=0)
    n2 = ops_mod.add_shape(doc, "diamond", text="Check", x=0, y=0)
    n3 = ops_mod.add_shape(doc, "rounded-rect", text="Yes Path", x=0, y=0)
    n4 = ops_mod.add_shape(doc, "rounded-rect", text="No Path", x=0, y=0)
    ops_mod.connect_nodes(doc, n1["id"], n2["id"])
    ops_mod.connect_nodes(doc, n2["id"], n3["id"], label="Yes")
    ops_mod.connect_nodes(doc, n2["id"], n4["id"], label="No")

    res = layout_mod.auto_layout(doc, mode, gap=70)
    assert res["arranged"] == 4
    chk = layout_mod.check_layout(doc)
    assert chk["overlapCount"] == 0


def test_cross_board_copy_preserves_internal_arrows(tmp_path: Path) -> None:
    board_mod.create_board("Src", tmp_path)
    board_mod.create_board("Dst", tmp_path)
    doc = board_mod.load_board("Src", tmp_path)
    a = ops_mod.add_shape(doc, "rect", text="A", x=0, y=0)
    b = ops_mod.add_shape(doc, "rect", text="B", x=260, y=0)
    c = ops_mod.add_shape(doc, "rect", text="Outside", x=520, y=0)
    ops_mod.connect_nodes(doc, a["id"], b["id"], label="internal")
    ops_mod.connect_nodes(doc, b["id"], c["id"], label="dangling")
    board_mod.save_board("Src", doc, tmp_path)

    res = ops_mod.copy_to_board(doc, [a["id"], b["id"]], "Dst", tmp_path)
    assert len(res["newNodeIds"]) == 2
    assert len(res["newEdgeIds"]) == 1
    dst = board_mod.load_board("Dst", tmp_path)
    assert len(dst["edges"]) == 1 and dst["edges"][0]["label"] == "internal"


def test_groups_locks_zorder_and_strokes() -> None:
    doc = board_mod.empty_board_doc()
    a = ops_mod.add_shape(doc, "rect", x=0, y=0)
    b = ops_mod.add_shape(doc, "circle", x=200, y=0)
    grp = ops_mod.create_group(doc, [a["id"], b["id"]])
    assert len(ops_mod.list_groups(doc)) == 1

    ops_mod.zorder_nodes(doc, [a["id"]], "front")
    assert doc["nodes"][-1]["id"] == a["id"]

    ops_mod.set_lock(doc, [a["id"]], True)
    deleted = ops_mod.delete_items(doc, [a["id"]])
    assert deleted["nodesDeleted"] == 0  # locked item protected

    st = ops_mod.add_stroke(doc, [10, 10, 80, 40, 140, 20], tool="highlighter")
    assert st["tool"] == "highlighter" and st["opacity"] < 0.5
    assert ops_mod.ungroup(doc, [grp["groupId"]]) == 2


def test_media_image_and_local_cards(tmp_path: Path) -> None:
    img_src = tmp_path / "sample.png"
    Image.new("RGBA", (300, 150), (56, 189, 248, 255)).save(img_src)
    doc_file = tmp_path / "notes.txt"
    doc_file.write_text("hello", encoding="utf-8")

    doc = board_mod.empty_board_doc()
    img_node = ops_mod.add_image(doc, str(img_src), storage_dir=tmp_path)
    assert img_node["file"].startswith("assets/")
    assert (tmp_path / img_node["file"]).is_file()
    assert img_node["width"] == 300 and img_node["height"] == 150

    f_node = ops_mod.add_local_card(doc, str(doc_file), is_dir=False)
    d_node = ops_mod.add_local_card(doc, str(tmp_path), is_dir=True)
    assert f_node["isDir"] is False and f_node["extension"] == "txt"
    assert d_node["isDir"] is True


def test_atomic_batch_with_aliases(tmp_path: Path) -> None:
    doc = board_mod.empty_board_doc()
    ops = [
        {"op": "shape", "as": "s1", "shape": "pill", "text": "Input", "x": 100, "y": 100},
        {"op": "shape", "as": "s2", "shape": "rounded-rect", "text": "Process", "rightOf": "$s1"},
        {"op": "connect", "from": "$s1", "to": "$s2", "style": "curved", "label": "data"},
        {"op": "group", "as": "g1", "ids": ["$s1", "$s2"]},
    ]
    res = ops_mod.apply_batch(doc, ops, storage_dir=tmp_path)
    assert res["count"] == 4
    assert "s1" in res["refs"] and "g1" in res["refs"]
    assert len(doc["nodes"]) == 2 and len(doc["edges"]) == 1


def test_session_undo_redo(tmp_path: Path) -> None:
    b = board_mod.create_board("Hist", tmp_path)
    sess = SessionManager(session_file=tmp_path / "session.json", storage_dir=tmp_path)

    doc = board_mod.load_board(b["id"], tmp_path)
    before = board_mod.load_board(b["id"], tmp_path)
    ops_mod.add_text(doc, "First note", x=10, y=10)
    board_mod.save_board(b["id"], doc, tmp_path)
    sess.record_mutation(b["id"], before, "add note")

    assert len(board_mod.load_board(b["id"], tmp_path)["nodes"]) == 1
    sess.undo()
    assert len(board_mod.load_board(b["id"], tmp_path)["nodes"]) == 0
    sess.redo()
    assert len(board_mod.load_board(b["id"], tmp_path)["nodes"]) == 1


def test_svg_and_png_export(tmp_path: Path) -> None:
    doc = board_mod.empty_board_doc()
    a = ops_mod.add_shape(doc, "rounded-rect", text="Service A", x=100, y=100)
    b = ops_mod.add_shape(doc, "diamond", text="Valid?", right_of=a["id"], gap=80)
    ops_mod.connect_nodes(doc, a["id"], b["id"], line_style="curved", label="RPC")
    ops_mod.add_stroke(doc, [100, 220, 240, 220], tool="highlighter")

    svg_res = export_mod.export_svg(doc, tmp_path / "out.svg", storage_dir=tmp_path)
    svg_text = Path(svg_res["output"]).read_text(encoding="utf-8")
    assert svg_text.startswith("<svg") and "Service A" in svg_text

    png_res = export_mod.export_png(doc, tmp_path / "out.png", storage_dir=tmp_path)
    png_bytes = Path(png_res["output"]).read_bytes()
    assert png_bytes[:8] == b"\x89PNG\r\n\x1a\n"
    with Image.open(png_res["output"]) as im:
        assert im.size[0] > 200 and im.size[1] > 100


def test_launch_macos_bundle(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    from unittest.mock import Mock
    from cli_anything.slate.utils import slate_backend as backend

    bundle = tmp_path / "Applications" / "Slate.app"
    binary = bundle / "Contents" / "MacOS" / "slate"
    binary.parent.mkdir(parents=True)
    binary.touch(mode=0o755)
    monkeypatch.setattr(Path, "home", lambda: tmp_path)
    monkeypatch.setattr(backend.sys, "platform", "darwin")
    # Isolate this test from another installed system-wide copy.
    monkeypatch.setattr(Path, "is_file", lambda path: path == binary)
    popen = Mock(return_value=Mock(pid=42))
    monkeypatch.setattr(backend.subprocess, "Popen", popen)
    assert backend.launch_slate()["pid"] == 42
    assert popen.call_args.args == (["open", "-a", str(bundle)],)


def test_session_save_retries_sharing_violation_and_reopens(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    import json
    import os
    from cli_anything.slate.core import session

    path = tmp_path / "session.json"
    session._locked_save_json(path, {"active_board": "first board"})
    replace = os.replace
    attempts = 0

    def retry_once(source, dest):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            assert session.SessionManager(path).active_board == "first board"
            raise PermissionError("sharing violation")
        replace(source, dest)

    monkeypatch.setattr(session.os, "replace", retry_once)
    session._locked_save_json(path, {"active_board": "next"})
    assert json.loads(path.read_text(encoding="utf-8")) == {"active_board": "next"}
    assert session.SessionManager(path).active_board == "next"
    assert attempts == 2
