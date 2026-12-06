"""Spatial layout, relative placement, alignment, auto-layout, and overlap checks."""

from __future__ import annotations

import math
from collections import defaultdict, deque
from typing import Any


def estimate_text_box(
    text: str,
    font_size: int = 16,
    has_background: bool = False,
    max_width: int = 440,
) -> tuple[int, int]:
    """Calculate a clean non-clipping bounding box for text content."""
    pad_x = 28 if has_background else 16
    pad_y = 24 if has_background else 14
    char_w = max(6.5, font_size * 0.58)
    line_h = font_size * 1.45

    raw_lines = text.split("\n") if text else [""]
    wrapped_lines = 0
    longest_px = 0.0
    inner_max = max(120, max_width - pad_x)

    for line in raw_lines:
        est = max(char_w * 4, len(line) * char_w)
        if est <= inner_max:
            wrapped_lines += 1
            longest_px = max(longest_px, est)
        else:
            count = math.ceil(est / inner_max)
            wrapped_lines += count
            longest_px = inner_max

    width = int(min(max_width, max(120, math.ceil(longest_px + pad_x))))
    height = int(max(font_size + pad_y, math.ceil(wrapped_lines * line_h + pad_y)))
    return width, height


def resolve_relative_position(
    doc: dict[str, Any],
    width: int,
    height: int,
    x: float | None = None,
    y: float | None = None,
    right_of: str | None = None,
    left_of: str | None = None,
    above: str | None = None,
    below: str | None = None,
    gap: int = 64,
) -> tuple[int, int]:
    """Compute (x, y) from explicit coords or relative anchor flags."""
    node_map = {n["id"]: n for n in doc.get("nodes", [])}

    def _get(ref_id: str) -> dict[str, Any]:
        if ref_id not in node_map:
            raise KeyError(f"Anchor node '{ref_id}' not found")
        return node_map[ref_id]

    if right_of:
        a = _get(right_of)
        rx = round(a["x"] + a["width"] + gap)
        ry = round(a["y"] + (a["height"] - height) / 2)
        return (int(x) if x is not None else rx, int(y) if y is not None else ry)
    if left_of:
        a = _get(left_of)
        rx = round(a["x"] - width - gap)
        ry = round(a["y"] + (a["height"] - height) / 2)
        return (int(x) if x is not None else rx, int(y) if y is not None else ry)
    if below:
        a = _get(below)
        rx = round(a["x"] + (a["width"] - width) / 2)
        ry = round(a["y"] + a["height"] + gap)
        return (int(x) if x is not None else rx, int(y) if y is not None else ry)
    if above:
        a = _get(above)
        rx = round(a["x"] + (a["width"] - width) / 2)
        ry = round(a["y"] - height - gap)
        return (int(x) if x is not None else rx, int(y) if y is not None else ry)

    if x is not None and y is not None:
        return int(round(x)), int(round(y))

    # Smart default placement: place cleanly to the right of rightmost node if board non-empty
    nodes = doc.get("nodes", [])
    if not nodes:
        return int(x if x is not None else 100), int(y if y is not None else 100)
    rightmost = max(nodes, key=lambda n: n["x"] + n["width"])
    return (
        int(x if x is not None else round(rightmost["x"] + rightmost["width"] + gap)),
        int(y if y is not None else round(rightmost["y"])),
    )


def align_nodes(doc: dict[str, Any], ids: list[str], mode: str) -> list[str]:
    valid = {"left", "center-h", "right", "top", "center-v", "bottom"}
    if mode not in valid:
        raise ValueError(f"Invalid align mode '{mode}'. Choose from: {sorted(valid)}")
    id_set = set(ids)
    targets = [n for n in doc.get("nodes", []) if n["id"] in id_set and not n.get("locked")]
    if len(targets) < 2:
        raise ValueError("Need at least 2 unlocked nodes to align")

    min_x = min(n["x"] for n in targets)
    max_x = max(n["x"] + n["width"] for n in targets)
    mid_x = (min_x + max_x) / 2
    min_y = min(n["y"] for n in targets)
    max_y = max(n["y"] + n["height"] for n in targets)
    mid_y = (min_y + max_y) / 2

    for n in targets:
        if mode == "left":
            n["x"] = round(min_x)
        elif mode == "center-h":
            n["x"] = round(mid_x - n["width"] / 2)
        elif mode == "right":
            n["x"] = round(max_x - n["width"])
        elif mode == "top":
            n["y"] = round(min_y)
        elif mode == "center-v":
            n["y"] = round(mid_y - n["height"] / 2)
        elif mode == "bottom":
            n["y"] = round(max_y - n["height"])
    return [n["id"] for n in targets]


def distribute_nodes(
    doc: dict[str, Any], ids: list[str], axis: str, gap: int | None = None
) -> list[str]:
    if axis not in ("horizontal", "vertical", "h", "v"):
        raise ValueError("Axis must be 'horizontal' or 'vertical'")
    horiz = axis in ("horizontal", "h")
    id_set = set(ids)
    targets = [n for n in doc.get("nodes", []) if n["id"] in id_set and not n.get("locked")]
    if len(targets) < 2:
        raise ValueError("Need at least 2 unlocked nodes to distribute")
    if gap is None and len(targets) < 3:
        raise ValueError("Need at least 3 nodes to evenly distribute without --gap")

    targets.sort(key=lambda n: n["x"] if horiz else n["y"])
    if horiz:
        if gap is not None:
            cursor = targets[0]["x"]
            for n in targets:
                n["x"] = round(cursor)
                cursor += n["width"] + gap
        else:
            span = (targets[-1]["x"] + targets[-1]["width"]) - targets[0]["x"]
            total_w = sum(n["width"] for n in targets)
            step = (span - total_w) / (len(targets) - 1)
            cursor = float(targets[0]["x"])
            for n in targets:
                n["x"] = round(cursor)
                cursor += n["width"] + step
    else:
        if gap is not None:
            cursor = targets[0]["y"]
            for n in targets:
                n["y"] = round(cursor)
                cursor += n["height"] + gap
        else:
            span = (targets[-1]["y"] + targets[-1]["height"]) - targets[0]["y"]
            total_h = sum(n["height"] for n in targets)
            step = (span - total_h) / (len(targets) - 1)
            cursor = float(targets[0]["y"])
            for n in targets:
                n["y"] = round(cursor)
                cursor += n["height"] + step
    return [n["id"] for n in targets]


def auto_layout(
    doc: dict[str, Any],
    mode: str = "flowchart-tb",
    ids: list[str] | None = None,
    gap: int = 80,
) -> dict[str, Any]:
    """Arrange nodes cleanly with zero overlaps and update attached edge anchors."""
    valid = {"flowchart-tb", "flowchart-lr", "mindmap", "grid"}
    if mode not in valid:
        raise ValueError(f"Invalid layout mode '{mode}'. Choose from: {sorted(valid)}")

    all_nodes = doc.get("nodes", [])
    id_set = set(ids) if ids else {n["id"] for n in all_nodes}
    targets = [n for n in all_nodes if n["id"] in id_set and not n.get("locked")]
    if not targets:
        return {"mode": mode, "arranged": 0}

    target_map = {n["id"]: n for n in targets}
    edges = doc.get("edges", [])

    if mode == "grid":
        cols = max(1, math.ceil(math.sqrt(len(targets))))
        col_w = max(n["width"] for n in targets) + gap
        row_h = max(n["height"] for n in targets) + gap
        for idx, n in enumerate(targets):
            r, c = divmod(idx, cols)
            n["x"] = round(100 + c * col_w)
            n["y"] = round(100 + r * row_h)
        return {"mode": mode, "arranged": len(targets)}

    # Build directed adjacency for flowchart / mindmap
    adj: dict[str, list[str]] = defaultdict(list)
    indeg: dict[str, int] = {n["id"]: 0 for n in targets}
    for e in edges:
        u = e.get("fromNode")
        v = e.get("toNode")
        if u in target_map and v in target_map and u != v:
            adj[u].append(v)
            indeg[v] += 1

    # Assign BFS layers from roots
    layers: dict[int, list[dict[str, Any]]] = defaultdict(list)
    visited: set[str] = set()
    roots = [n["id"] for n in targets if indeg[n["id"]] == 0] or [targets[0]["id"]]
    q: deque[tuple[str, int]] = deque((r, 0) for r in roots)
    for r in roots:
        visited.add(r)

    while q:
        u, depth = q.popleft()
        layers[depth].append(target_map[u])
        for v in adj[u]:
            if v not in visited:
                visited.add(v)
                q.append((v, depth + 1))

    # Any disconnected components go on next available layer
    extra = [n for n in targets if n["id"] not in visited]
    if extra:
        next_depth = (max(layers.keys()) + 1) if layers else 0
        for n in extra:
            layers[next_depth].append(n)

    if mode == "mindmap":
        cx, cy = 600.0, 420.0
        root_node = layers[0][0]
        root_node["x"] = round(cx - root_node["width"] / 2)
        root_node["y"] = round(cy - root_node["height"] / 2)
        ring_nodes = [n for d in sorted(layers.keys()) for n in layers[d] if n["id"] != root_node["id"]]
        if ring_nodes:
            max_dim = max(max(n["width"], n["height"]) for n in ring_nodes)
            radius = max(240.0, (len(ring_nodes) * (max_dim + gap)) / (2 * math.pi))
            for idx, n in enumerate(ring_nodes):
                angle = (2 * math.pi * idx) / len(ring_nodes) - math.pi / 2
                nx = cx + radius * math.cos(angle) - n["width"] / 2
                ny = cy + radius * math.sin(angle) - n["height"] / 2
                n["x"] = round(nx)
                n["y"] = round(ny)
        for e in edges:
            if not e.get("locked") and e.get("fromNode") in target_map and e.get("toNode") in target_map:
                e["fromSide"] = "auto"
                e["toSide"] = "auto"
        return {"mode": mode, "arranged": len(targets)}

    if mode == "flowchart-tb":
        y_cursor = 100.0
        for d in sorted(layers.keys()):
            row = layers[d]
            total_w = sum(n["width"] for n in row) + gap * max(0, len(row) - 1)
            x_cursor = 600.0 - total_w / 2
            max_h = max(n["height"] for n in row)
            for n in row:
                n["x"] = round(x_cursor)
                n["y"] = round(y_cursor + (max_h - n["height"]) / 2)
                x_cursor += n["width"] + gap
            y_cursor += max_h + gap
        for e in edges:
            if not e.get("locked") and e.get("fromNode") in target_map and e.get("toNode") in target_map:
                e["fromSide"] = "bottom"
                e["toSide"] = "top"
        return {"mode": mode, "arranged": len(targets)}

    # flowchart-lr
    x_cursor = 100.0
    for d in sorted(layers.keys()):
        col = layers[d]
        total_h = sum(n["height"] for n in col) + gap * max(0, len(col) - 1)
        y_cursor = 420.0 - total_h / 2
        max_w = max(n["width"] for n in col)
        for n in col:
            n["x"] = round(x_cursor + (max_w - n["width"]) / 2)
            n["y"] = round(y_cursor)
            y_cursor += n["height"] + gap
        x_cursor += max_w + gap
    for e in edges:
        if not e.get("locked") and e.get("fromNode") in target_map and e.get("toNode") in target_map:
            e["fromSide"] = "right"
            e["toSide"] = "left"
    return {"mode": mode, "arranged": len(targets)}


def check_layout(doc: dict[str, Any]) -> dict[str, Any]:
    """Detect overlapping nodes and clipped text so agents can self-correct."""
    nodes = doc.get("nodes", [])
    overlaps: list[dict[str, Any]] = []
    clips: list[dict[str, Any]] = []

    for i in range(len(nodes)):
        a = nodes[i]
        for j in range(i + 1, len(nodes)):
            b = nodes[j]
            ix1 = max(a["x"], b["x"])
            iy1 = max(a["y"], b["y"])
            ix2 = min(a["x"] + a["width"], b["x"] + b["width"])
            iy2 = min(a["y"] + a["height"], b["y"] + b["height"])
            if ix2 > ix1 + 1 and iy2 > iy1 + 1:
                overlaps.append(
                    {
                        "type": "overlap",
                        "nodeA": a["id"],
                        "nodeB": b["id"],
                        "overlapWidth": round(ix2 - ix1, 1),
                        "overlapHeight": round(iy2 - iy1, 1),
                    }
                )

    for n in nodes:
        txt = n.get("text")
        if not txt or n.get("type") == "line":
            continue
        fs = int(n.get("fontSize") or 16)
        est_w, est_h = estimate_text_box(
            txt,
            font_size=fs,
            has_background=bool(n.get("hasBackground") or n.get("type") != "text"),
            max_width=max(120, int(n["width"])),
        )
        if est_h > n["height"] + 10:
            clips.append(
                {
                    "type": "text_clip",
                    "nodeId": n["id"],
                    "nodeHeight": n["height"],
                    "estimatedHeight": est_h,
                    "suggestedWidth": max(int(n["width"]), est_w),
                    "suggestedHeight": est_h,
                }
            )

    warnings = overlaps + clips
    return {
        "ok": len(warnings) == 0,
        "overlapCount": len(overlaps),
        "clipCount": len(clips),
        "warnings": warnings,
    }
