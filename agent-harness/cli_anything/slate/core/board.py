"""Board (.canvas) and settings.json I/O with 100% Slate V3 schema fidelity."""

from __future__ import annotations

import json
import os
import re
import time
from pathlib import Path
from typing import Any

from cli_anything.slate.utils.slate_backend import get_storage_dir

ILLEGAL_CHARS_RE = re.compile(r'[<>:"/\\|?*\x00-\x1f]')


def sanitize_board_name(raw: str) -> str:
    cleaned = ILLEGAL_CHARS_RE.sub("-", raw).strip().strip(".").strip()
    return cleaned[:80] if cleaned else "Untitled"


def empty_board_doc() -> dict[str, Any]:
    return {
        "nodes": [],
        "edges": [],
        "slate": {
            "strokes": [],
            "viewport": {"x": 0, "y": 0, "scale": 1},
        },
    }


def normalize_doc(doc: dict[str, Any]) -> dict[str, Any]:
    """Ensure required Slate V3 top-level keys exist without stripping extra fields."""
    if not isinstance(doc.get("nodes"), list):
        doc["nodes"] = []
    if not isinstance(doc.get("edges"), list):
        doc["edges"] = []
    slate = doc.get("slate")
    if not isinstance(slate, dict):
        slate = {}
        doc["slate"] = slate
    if not isinstance(slate.get("strokes"), list):
        slate["strokes"] = []
    vp = slate.get("viewport")
    if not isinstance(vp, dict) or not isinstance(vp.get("scale"), (int, float)):
        slate["viewport"] = {"x": 0, "y": 0, "scale": 1}
    return doc


def board_path(board_id: str, storage_dir: Path | None = None) -> Path:
    base = get_storage_dir(storage_dir)
    if "/" in board_id or "\\" in board_id or board_id.strip() in (".", ".."):
        raise ValueError(f"Invalid board name: {board_id}")
    safe = sanitize_board_name(board_id)
    return base / f"{safe}.canvas"


def list_boards(storage_dir: Path | None = None) -> list[dict[str, Any]]:
    base = get_storage_dir(storage_dir)
    items: list[dict[str, Any]] = []
    for p in base.iterdir():
        if p.is_file() and p.suffix == ".canvas":
            stat = p.stat()
            items.append(
                {
                    "id": p.stem,
                    "name": p.stem,
                    "path": str(p),
                    "updatedAt": int(stat.st_mtime),
                    "size": stat.st_size,
                }
            )
    items.sort(key=lambda b: (-b["updatedAt"], b["name"].lower()))
    return items


def create_board(name: str, storage_dir: Path | None = None) -> dict[str, Any]:
    base = get_storage_dir(storage_dir)
    stem = sanitize_board_name(name)
    candidate = stem
    idx = 2
    while (base / f"{candidate}.canvas").exists():
        candidate = f"{stem} {idx}"
        idx += 1
    path = base / f"{candidate}.canvas"
    save_board(candidate, empty_board_doc(), base)
    return {
        "id": candidate,
        "name": candidate,
        "path": str(path),
        "updatedAt": int(path.stat().st_mtime),
    }


def load_board(board_id: str, storage_dir: Path | None = None) -> dict[str, Any]:
    path = board_path(board_id, storage_dir)
    if not path.is_file():
        raise FileNotFoundError(f"Board '{board_id}' not found at {path}")
    raw = path.read_text(encoding="utf-8")
    return normalize_doc(json.loads(raw))


def save_board(board_id: str, doc: dict[str, Any], storage_dir: Path | None = None) -> Path:
    base = get_storage_dir(storage_dir)
    doc = normalize_doc(doc)
    path = board_path(board_id, base)
    tmp = base / f".{sanitize_board_name(board_id)}.canvas.tmp.{os.getpid()}"
    payload = json.dumps(doc, indent=2, ensure_ascii=False)
    tmp.write_text(payload, encoding="utf-8")
    os.replace(tmp, path)
    return path


def rename_board(old_id: str, new_name: str, storage_dir: Path | None = None) -> dict[str, Any]:
    base = get_storage_dir(storage_dir)
    old_p = board_path(old_id, base)
    if not old_p.is_file():
        raise FileNotFoundError(f"Board '{old_id}' does not exist")
    safe_new = sanitize_board_name(new_name)
    new_p = base / f"{safe_new}.canvas"
    if new_p != old_p and new_p.exists():
        raise FileExistsError(f"Board '{safe_new}' already exists")
    if new_p != old_p:
        os.replace(old_p, new_p)
    return {
        "id": safe_new,
        "name": safe_new,
        "path": str(new_p),
        "updatedAt": int(new_p.stat().st_mtime),
    }


def duplicate_board(source_id: str, new_name: str | None = None, storage_dir: Path | None = None) -> dict[str, Any]:
    doc = load_board(source_id, storage_dir)
    target_name = new_name or f"{source_id} Copy"
    created = create_board(target_name, storage_dir)
    save_board(created["id"], doc, storage_dir)
    return created


def delete_board(board_id: str, storage_dir: Path | None = None) -> dict[str, Any]:
    p = board_path(board_id, storage_dir)
    if not p.is_file():
        raise FileNotFoundError(f"Board '{board_id}' does not exist")
    p.unlink()
    return {"deleted": board_id}


def search_boards(query: str, storage_dir: Path | None = None) -> list[dict[str, Any]]:
    q = query.strip().lower()
    if not q:
        return []
    hits: list[dict[str, Any]] = []
    for b in list_boards(storage_dir):
        if q in b["name"].lower():
            hits.append({"boardId": b["id"], "boardName": b["name"], "snippet": f"Board: {b['name']}"})
            continue
        try:
            doc = load_board(b["id"], storage_dir)
        except Exception:
            continue
        matched = False
        for node in doc.get("nodes", []):
            for field in ("text", "file", "url", "label", "boardTarget"):
                val = node.get(field)
                if isinstance(val, str) and q in val.lower():
                    hits.append(
                        {
                            "boardId": b["id"],
                            "boardName": b["name"],
                            "nodeId": node.get("id"),
                            "snippet": val.replace("\n", " ")[:80],
                        }
                    )
                    matched = True
                    break
            if matched:
                break
        if not matched:
            for edge in doc.get("edges", []):
                lbl = edge.get("label")
                if isinstance(lbl, str) and q in lbl.lower():
                    hits.append(
                        {
                            "boardId": b["id"],
                            "boardName": b["name"],
                            "edgeId": edge.get("id"),
                            "snippet": lbl[:80],
                        }
                    )
                    break
    return hits


def compute_board_bounds(doc: dict[str, Any]) -> dict[str, float] | None:
    nodes = doc.get("nodes", [])
    strokes = doc.get("slate", {}).get("strokes", [])
    min_x = float("inf")
    min_y = float("inf")
    max_x = float("-inf")
    max_y = float("-inf")

    for n in nodes:
        x = float(n.get("x", 0))
        y = float(n.get("y", 0))
        w = float(n.get("width", 0))
        h = float(n.get("height", 0))
        min_x = min(min_x, x)
        min_y = min(min_y, y)
        max_x = max(max_x, x + w)
        max_y = max(max_y, y + h)

    for st in strokes:
        pts = st.get("points", [])
        ox = float(st.get("x", 0))
        oy = float(st.get("y", 0))
        for i in range(0, len(pts) - 1, 2):
            px = float(pts[i]) + ox
            py = float(pts[i + 1]) + oy
            min_x = min(min_x, px)
            max_x = max(max_x, px)
            min_y = min(min_y, py)
            max_y = max(max_y, py)

    if min_x == float("inf"):
        return None
    return {
        "x": round(min_x, 1),
        "y": round(min_y, 1),
        "width": round(max(1.0, max_x - min_x), 1),
        "height": round(max(1.0, max_y - min_y), 1),
    }


def board_info(board_id: str, storage_dir: Path | None = None) -> dict[str, Any]:
    doc = load_board(board_id, storage_dir)
    nodes = doc.get("nodes", [])
    edges = doc.get("edges", [])
    strokes = doc.get("slate", {}).get("strokes", [])
    groups: dict[str, list[str]] = {}
    for item in (*nodes, *edges, *strokes):
        gid = item.get("groupId")
        if gid:
            groups.setdefault(gid, []).append(item["id"])
    return {
        "id": board_id,
        "path": str(board_path(board_id, storage_dir)),
        "counts": {
            "nodes": len(nodes),
            "edges": len(edges),
            "strokes": len(strokes),
            "groups": len(groups),
        },
        "bounds": compute_board_bounds(doc),
        "viewport": doc.get("slate", {}).get("viewport", {"x": 0, "y": 0, "scale": 1}),
        "nodes": [
            {
                "id": n.get("id"),
                "type": n.get("type"),
                "x": n.get("x"),
                "y": n.get("y"),
                "width": n.get("width"),
                "height": n.get("height"),
                "text": n.get("text"),
                "label": n.get("label"),
                "groupId": n.get("groupId"),
                "locked": bool(n.get("locked", False)),
            }
            for n in nodes
        ],
        "edges": [
            {
                "id": e.get("id"),
                "fromNode": e.get("fromNode"),
                "fromSide": e.get("fromSide"),
                "toNode": e.get("toNode"),
                "toSide": e.get("toSide"),
                "lineStyle": e.get("lineStyle", "straight"),
                "label": e.get("label"),
            }
            for e in edges
        ],
        "groups": [{"groupId": g, "members": m} for g, m in groups.items()],
    }


def load_settings(storage_dir: Path | None = None) -> dict[str, Any]:
    p = get_storage_dir(storage_dir) / "settings.json"
    if not p.is_file():
        return {}
    return json.loads(p.read_text(encoding="utf-8"))


def save_settings(data: dict[str, Any], storage_dir: Path | None = None) -> Path:
    base = get_storage_dir(storage_dir)
    p = base / "settings.json"
    tmp = base / f".settings.json.tmp.{os.getpid()}.{int(time.time() * 1000)}"
    tmp.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    os.replace(tmp, p)
    return p
