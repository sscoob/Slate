"""Board (.canvas) and settings.json I/O with 100% Slate V3 schema fidelity."""

from __future__ import annotations

import json
import os
import re
import math
import time
import uuid
from pathlib import Path
from typing import Any

from cli_anything.slate.utils.slate_backend import get_storage_dir

ILLEGAL_CHARS_RE = re.compile(r'[<>:"/\\|?*]')
CONTROL_CHARS_RE = re.compile(r'[\x00-\x1f]')
WINDOWS_RESERVED_NAMES = frozenset({
    "CON", "PRN", "AUX", "NUL",
    "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8", "COM9",
    "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
})


def sanitize_board_name(raw: str) -> str:
    cleaned = ILLEGAL_CHARS_RE.sub("-", raw)
    cleaned = CONTROL_CHARS_RE.sub(" ", cleaned)
    truncated = cleaned.strip().strip(".").strip()[:80]
    trimmed = truncated.strip().strip(".").strip()
    if not trimmed:
        return "Untitled"
    stem, dot, suffix = trimmed.partition(".")
    if stem.rstrip().upper() in WINDOWS_RESERVED_NAMES:
        return f"{stem}_board{dot}{suffix}"
    return trimmed


def _atomic_write_text(dest: Path, payload: str) -> None:
    tmp = dest.parent / f".{os.getpid()}.{uuid.uuid4().hex}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        last_err: OSError | None = None
        for attempt in range(5):
            try:
                os.replace(tmp, dest)
                return
            except PermissionError as exc:
                last_err = exc
                if attempt < 4:
                    time.sleep(0.015 * (attempt + 1))
                    continue
                raise
        if last_err:
            raise last_err
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise


def _write_rolling_backup(base: Path, board_id: str, src: Path, min_interval_sec: float = 60.0) -> None:
    if not src.is_file():
        return
    backups_dir = base / ".backups"
    backups_dir.mkdir(parents=True, exist_ok=True)
    # Use the timestamp in the filename. An old board's mtime isn't the backup time.
    pattern = re.compile(rf"{re.escape(board_id)}_([0-9]+)\.canvas")
    existing = sorted(
        (int(match[1]), p) for p in backups_dir.iterdir()
        if (match := pattern.fullmatch(p.name)) and p.is_file()
    )
    now = int(time.time() * 1000)
    if existing and now - existing[-1][0] < min_interval_sec * 1000:
        return
    backup_path = backups_dir / f"{board_id}_{now}.canvas"
    try:
        with backup_path.open("xb") as dest:
            dest.write(src.read_bytes())
    except OSError:
        return
    existing.append((now, backup_path))
    while len(existing) > 3:
        _, old = existing.pop(0)
        try:
            old.unlink()
        except OSError:
            pass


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
    if not isinstance(vp, dict):
        vp = slate["viewport"] = {}
    for key, default in (("x", 0), ("y", 0), ("scale", 1)):
        value = vp.get(key)
        if (type(value) not in (int, float) or not math.isfinite(value)
                or (key == "scale" and value <= 0)):
            vp[key] = default
    return doc


def board_path(board_id: str, storage_dir: Path | None = None) -> Path:
    base = get_storage_dir(storage_dir)
    if (not board_id.strip() or board_id in (".", "..") or any(c in board_id for c in "/\\:\0")
            or board_id.split(".", 1)[0].rstrip().upper() in WINDOWS_RESERVED_NAMES):
        raise ValueError(f"Invalid board name: {board_id}")
    return base / f"{board_id}.canvas"


def list_boards(storage_dir: Path | None = None) -> list[dict[str, Any]]:
    base = get_storage_dir(storage_dir)
    items: list[dict[str, Any]] = []
    for p in base.iterdir():
        if p.is_file() and p.suffix.lower() == ".canvas":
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
    return _create_unique(sanitize_board_name(name), empty_board_doc(), storage_dir)


def _create_unique(stem: str, doc: dict[str, Any], storage_dir: Path | None) -> dict[str, Any]:
    base = get_storage_dir(storage_dir)
    candidate = stem
    idx = 2
    payload = json.dumps(doc, indent=2, ensure_ascii=False)
    while True:
        path = board_path(candidate, base)
        try:
            with path.open("x", encoding="utf-8") as dest:
                dest.write(payload)
            break
        except FileExistsError:
            candidate = f"{stem} {idx}"
            idx += 1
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
    _write_rolling_backup(base, board_id, path)
    payload = json.dumps(doc, indent=2, ensure_ascii=False)
    _atomic_write_text(path, payload)
    return path


def rename_board(old_id: str, new_name: str, storage_dir: Path | None = None) -> dict[str, Any]:
    base = get_storage_dir(storage_dir)
    old_p = board_path(old_id, base)
    if not old_p.is_file():
        raise FileNotFoundError(f"Board '{old_id}' does not exist")
    safe_new = sanitize_board_name(new_name)
    new_p = base / f"{safe_new}.canvas"
    if new_p.name != old_p.name:
        if new_p.exists():
            if old_p.stem.lower() != safe_new.lower() or any(p.name == new_p.name for p in base.iterdir()):
                raise FileExistsError(f"Board '{safe_new}' already exists")
            tmp_p = base / f".rename-{uuid.uuid4().hex}.canvas.tmp"
            os.replace(old_p, tmp_p)
            try:
                os.replace(tmp_p, new_p)
            except Exception:
                os.replace(tmp_p, old_p)
                raise
        else:
            os.replace(old_p, new_p)
    return {
        "id": safe_new,
        "name": safe_new,
        "path": str(new_p),
        "updatedAt": int(new_p.stat().st_mtime),
    }


def duplicate_board(source_id: str, new_name: str | None = None, storage_dir: Path | None = None) -> dict[str, Any]:
    doc = load_board(source_id, storage_dir)
    target_name = sanitize_board_name(new_name) if new_name else f"{source_id} Copy"
    return _create_unique(target_name, doc, storage_dir)


def delete_board(board_id: str, storage_dir: Path | None = None) -> dict[str, Any]:
    base = get_storage_dir(storage_dir)
    p = board_path(board_id, base)
    if not p.is_file():
        raise FileNotFoundError(f"Board '{board_id}' does not exist")
    trash_dir = base / ".trash"
    trash_dir.mkdir(parents=True, exist_ok=True)
    trash_path = trash_dir / p.name
    os.replace(p, trash_path)
    return {"deleted": board_id, "trashedPath": str(trash_path)}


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
            if not isinstance(node, dict):
                continue
            for field in ("text", "file", "url", "label", "boardTarget", "appPath"):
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
                if not isinstance(edge, dict):
                    continue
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
    _atomic_write_text(p, json.dumps(data, indent=2, ensure_ascii=False))
    return p
