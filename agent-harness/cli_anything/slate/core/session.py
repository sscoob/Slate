"""Stateful session persistence with undo/redo stack and file-locked saves."""

from __future__ import annotations

import copy
import json
import os
import time
import uuid
from pathlib import Path
from typing import Any

from cli_anything.slate.core.board import load_board, save_board

MAX_UNDO = 50


def _default_session_file() -> Path:
    env_file = os.environ.get("SLATE_SESSION_FILE")
    if env_file:
        p = Path(env_file).expanduser()
        p.parent.mkdir(parents=True, exist_ok=True)
        return p
    d = Path.home() / ".cli-anything-slate"
    d.mkdir(parents=True, exist_ok=True)
    return d / "session.json"


def _locked_save_json(path: Path, data: dict[str, Any]) -> None:
    """Save JSON atomically via unique temp file + fsync + os.replace with Windows retry."""
    path.parent.mkdir(parents=True, exist_ok=True)
    payload = json.dumps(data, indent=2, ensure_ascii=False)
    tmp = path.parent / f".{path.name}.{os.getpid()}.{uuid.uuid4().hex}.tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as f:
            f.write(payload)
            f.flush()
            os.fsync(f.fileno())
        for attempt in range(5):
            try:
                os.replace(tmp, path)
                return
            except PermissionError:
                if attempt < 4:
                    time.sleep(0.015 * (attempt + 1))
                    continue
                raise
    except Exception:
        try:
            if tmp.exists():
                tmp.unlink()
        except OSError:
            pass
        raise


class SessionManager:
    """Tracks active board and undo/redo history across CLI invocations and REPL."""

    def __init__(self, session_file: Path | None = None, storage_dir: Path | None = None):
        self.session_file = session_file or _default_session_file()
        self.storage_dir = storage_dir
        self.data = self._load()

    def _load(self) -> dict[str, Any]:
        if self.session_file.is_file():
            try:
                d = json.loads(self.session_file.read_text(encoding="utf-8"))
                if isinstance(d, dict):
                    d.setdefault("active_board", None)
                    d.setdefault("undo_stack", [])
                    d.setdefault("redo_stack", [])
                    d.setdefault("history", [])
                    return d
            except Exception:
                pass
        return {
            "active_board": None,
            "undo_stack": [],
            "redo_stack": [],
            "history": [],
        }

    def save(self) -> None:
        _locked_save_json(self.session_file, self.data)

    @property
    def active_board(self) -> str | None:
        return self.data.get("active_board")

    def set_active_board(self, board_id: str | None) -> None:
        self.data["active_board"] = board_id
        self.save()

    def remap_board(self, old_id: str, new_id: str) -> None:
        changed = False
        if self.data.get("active_board") == old_id:
            self.data["active_board"] = new_id
            changed = True
        for key in ("undo_stack", "redo_stack", "history"):
            for entry in self.data.get(key, []):
                if entry.get("board") == old_id:
                    entry["board"] = new_id
                    changed = True
        if changed:
            self.save()

    def record_mutation(self, board_id: str, before_doc: dict[str, Any], summary: str) -> None:
        stack = self.data["undo_stack"]
        stack.append(
            {
                "board": board_id,
                "doc": copy.deepcopy(before_doc),
                "summary": summary,
                "ts": time.time(),
            }
        )
        if len(stack) > MAX_UNDO:
            del stack[:-MAX_UNDO]
        self.data["redo_stack"] = []
        self.data["history"].append(
            {"board": board_id, "action": summary, "ts": int(time.time())}
        )
        if len(self.data["history"]) > 100:
            del self.data["history"][:-100]
        self.data["active_board"] = board_id
        self.save()

    def undo(self) -> dict[str, Any]:
        stack = self.data["undo_stack"]
        if not stack:
            raise RuntimeError("Nothing to undo")
        entry = stack.pop()
        board_id = entry["board"]
        current_doc = load_board(board_id, self.storage_dir)
        self.data["redo_stack"].append(
            {
                "board": board_id,
                "doc": current_doc,
                "summary": entry["summary"],
                "ts": time.time(),
            }
        )
        save_board(board_id, entry["doc"], self.storage_dir)
        self.data["active_board"] = board_id
        self.save()
        return {"undone": entry["summary"], "board": board_id}

    def redo(self) -> dict[str, Any]:
        stack = self.data["redo_stack"]
        if not stack:
            raise RuntimeError("Nothing to redo")
        entry = stack.pop()
        board_id = entry["board"]
        current_doc = load_board(board_id, self.storage_dir)
        self.data["undo_stack"].append(
            {
                "board": board_id,
                "doc": current_doc,
                "summary": entry["summary"],
                "ts": time.time(),
            }
        )
        save_board(board_id, entry["doc"], self.storage_dir)
        self.data["active_board"] = board_id
        self.save()
        return {"redone": entry["summary"], "board": board_id}

    def status(self) -> dict[str, Any]:
        return {
            "activeBoard": self.active_board,
            "undoDepth": len(self.data["undo_stack"]),
            "redoDepth": len(self.data["redo_stack"]),
            "historyCount": len(self.data["history"]),
            "sessionFile": str(self.session_file),
        }

    def history(self, limit: int = 20) -> list[dict[str, Any]]:
        return self.data["history"][-limit:]
