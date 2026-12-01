"""Backend integration for locating and launching the Slate desktop app."""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path


def get_storage_dir(override: str | Path | None = None) -> Path:
    """Resolve the Slate storage directory (%USERPROFILE%\\Documents\\Slate)."""
    if override:
        base = Path(override).expanduser()
    elif os.environ.get("SLATE_STORAGE_DIR"):
        base = Path(os.environ["SLATE_STORAGE_DIR"]).expanduser()
    else:
        home = Path(os.environ.get("USERPROFILE") or Path.home())
        base = home / "Documents" / "Slate"
    base.mkdir(parents=True, exist_ok=True)
    (base / "assets").mkdir(parents=True, exist_ok=True)
    return base


def find_slate_executable() -> Path | None:
    """Locate the installed Slate.exe on Windows (or PATH)."""
    candidates: list[Path] = []
    local_app = os.environ.get("LOCALAPPDATA")
    if local_app:
        candidates.append(Path(local_app) / "Slate" / "slate.exe")
        candidates.append(Path(local_app) / "Programs" / "Slate" / "slate.exe")
    which_hit = shutil.which("slate") or shutil.which("slate.exe")
    if which_hit:
        candidates.append(Path(which_hit))
    # Dev workspace fallback
    repo_release = (
        Path(__file__).resolve().parents[4] / "src-tauri" / "target" / "release" / "slate.exe"
    )
    candidates.append(repo_release)

    for c in candidates:
        if c.is_file():
            return c
    return None


def launch_slate() -> dict:
    """Launch or focus the installed Slate desktop application."""
    exe = find_slate_executable()
    if not exe:
        raise RuntimeError(
            "Slate executable not found. Install Slate via Slate_*_x64-setup.exe first."
        )
    proc = subprocess.Popen(
        [str(exe)],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
    )
    return {"launched": True, "executable": str(exe), "pid": proc.pid}
