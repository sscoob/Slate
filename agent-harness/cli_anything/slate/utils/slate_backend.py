"""Backend integration for locating and launching the Slate desktop app."""

from __future__ import annotations

import os
import shutil
import subprocess
import sys
from pathlib import Path


def get_storage_dir(override: str | Path | None = None) -> Path:
    """Resolve the Slate storage directory (Documents/Slate by default)."""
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
    """Find an installed app, PATH executable, or local release build."""
    candidates: list[Path] = []
    if sys.platform == "darwin":
        for root in (Path("/Applications"), Path.home() / "Applications"):
            bundle = root / "Slate.app" / "Contents" / "MacOS"
            candidates.extend([bundle / "Slate", bundle / "slate"])
    if sys.platform == "win32" and (local_app := os.environ.get("LOCALAPPDATA")):
        candidates.extend([
            Path(local_app) / "Slate" / "slate.exe",
            Path(local_app) / "Programs" / "Slate" / "slate.exe",
        ])
    if which_hit := shutil.which("slate"):
        candidates.append(Path(which_hit))
    binary = "slate.exe" if sys.platform == "win32" else "slate"
    candidates.append(Path(__file__).resolve().parents[4] / "src-tauri" / "target" / "release" / binary)
    for candidate in candidates:
        if candidate.is_file() and os.access(candidate, os.X_OK):
            return candidate
    return None


def launch_slate() -> dict:
    """Launch or focus the installed Slate desktop application."""
    exe = find_slate_executable()
    if not exe:
        raise RuntimeError(
            "Slate executable not found. Install Slate in Applications on macOS or run the Windows installer."
        )
    command = [str(exe)]
    if sys.platform == "darwin" and exe.parent.parent.parent.suffix == ".app":
        command = ["open", "-a", str(exe.parent.parent.parent)]
    proc = subprocess.Popen(
        command,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        creationflags=getattr(subprocess, "DETACHED_PROCESS", 0),
    )
    return {"launched": True, "executable": str(exe), "pid": proc.pid}
