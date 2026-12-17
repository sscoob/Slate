"""Core Slate V3 mutation, query, media, group, and atomic batch operations."""

from __future__ import annotations

import copy
import shutil
import time
import uuid
from pathlib import Path
from typing import Any

from PIL import Image

from cli_anything.slate.core.board import load_board, save_board
from cli_anything.slate.core.layout import (
    align_nodes,
    auto_layout,
    distribute_nodes,
    estimate_text_box,
    resolve_relative_position,
)
from cli_anything.slate.utils.slate_backend import get_storage_dir

VALID_SHAPES = {
    "rect",
    "rounded-rect",
    "circle",
    "triangle",
    "diamond",
    "pill",
    "star",
    "callout",
    "line",
    "section",
}

VALID_ANCHOR_SIDES = {"auto", "top", "right", "bottom", "left"}
VALID_LINE_STYLES = {"straight", "curved", "elbow"}
VALID_ARROW_HEADS = {"none", "end", "both"}
VALID_FONT_FAMILIES = {"sans", "serif", "mono", "hand"}
IMAGE_EXTS = {"png", "jpg", "jpeg", "gif", "webp", "bmp", "svg"}


def make_id(prefix: str = "id") -> str:
    ts = hex(int(time.time() * 1000))[2:]
    rand = uuid.uuid4().hex[:6]
    return f"{prefix}_{ts}_{rand}"


def find_node(doc: dict[str, Any], node_id: str) -> dict[str, Any]:
    for n in doc.get("nodes", []):
        if n.get("id") == node_id:
            return n
    raise KeyError(f"Node '{node_id}' not found")


def find_edge(doc: dict[str, Any], edge_id: str) -> dict[str, Any]:
    for e in doc.get("edges", []):
        if e.get("id") == edge_id:
            return e
    raise KeyError(f"Arrow/edge '{edge_id}' not found")


def add_text(
    doc: dict[str, Any],
    text: str,
    *,
    x: float | None = None,
    y: float | None = None,
    width: int | None = None,
    height: int | None = None,
    right_of: str | None = None,
    left_of: str | None = None,
    above: str | None = None,
    below: str | None = None,
    gap: int = 64,
    card: bool = False,
    bg_color: str = "#1b1f27",
    text_color: str = "#f1f5f9",
    font_size: int = 16,
    font_family: str = "sans",
    bold: bool = False,
    italic: bool = False,
    align: str = "left",
) -> dict[str, Any]:
    if font_family not in VALID_FONT_FAMILIES:
        raise ValueError(f"Invalid font family '{font_family}'")
    est_w, est_h = estimate_text_box(text, font_size=font_size, has_background=card)
    w = int(width) if width is not None else est_w
    h = int(height) if height is not None else est_h
    px, py = resolve_relative_position(
        doc, w, h, x=x, y=y, right_of=right_of, left_of=left_of, above=above, below=below, gap=gap
    )
    node: dict[str, Any] = {
        "id": make_id("text"),
        "type": "text",
        "x": px,
        "y": py,
        "width": w,
        "height": h,
        "text": text,
        "hasBackground": bool(card),
        "fontSize": int(font_size),
        "fontFamily": font_family,
        "fontWeight": "bold" if bold else "normal",
        "fontStyle": "italic" if italic else "normal",
        "textColor": text_color,
        "textAlign": align,
    }
    if card:
        node["color"] = bg_color
    doc["nodes"].append(node)
    return node


def edit_text(
    doc: dict[str, Any],
    node_id: str,
    text: str | None = None,
    *,
    card: bool | None = None,
    font_size: int | None = None,
    font_family: str | None = None,
    text_color: str | None = None,
    bold: bool | None = None,
    italic: bool | None = None,
    align: str | None = None,
    auto_fit: bool = True,
) -> dict[str, Any]:
    n = find_node(doc, node_id)
    if text is not None:
        n["text"] = text
    if card is not None:
        n["hasBackground"] = card
        if card and not n.get("color"):
            n["color"] = "#1b1f27"
    if font_size is not None:
        n["fontSize"] = int(font_size)
    if font_family is not None:
        if font_family not in VALID_FONT_FAMILIES:
            raise ValueError(f"Invalid font family '{font_family}'")
        n["fontFamily"] = font_family
    if text_color is not None:
        n["textColor"] = text_color
    if bold is not None:
        n["fontWeight"] = "bold" if bold else "normal"
    if italic is not None:
        n["fontStyle"] = "italic" if italic else "normal"
    if align is not None:
        n["textAlign"] = align
    if auto_fit and n.get("type") == "text":
        w, h = estimate_text_box(
            n.get("text", ""),
            font_size=int(n.get("fontSize") or 16),
            has_background=bool(n.get("hasBackground")),
        )
        n["width"] = max(int(n["width"]), w)
        n["height"] = max(int(n["height"]), h)
    return n


def add_shape(
    doc: dict[str, Any],
    kind: str = "rect",
    *,
    text: str = "",
    x: float | None = None,
    y: float | None = None,
    width: int | None = None,
    height: int | None = None,
    right_of: str | None = None,
    left_of: str | None = None,
    above: str | None = None,
    below: str | None = None,
    gap: int = 64,
    fill: str = "#1b1f27",
    stroke: str = "#60a5fa",
    stroke_width: int = 2,
    dashed: bool = False,
    opacity: float = 1.0,
    font_size: int = 15,
    text_color: str = "#f1f5f9",
) -> dict[str, Any]:
    if kind not in VALID_SHAPES:
        raise ValueError(f"Invalid shape '{kind}'. Choose from: {sorted(VALID_SHAPES)}")

    default_w = 200 if kind == "line" else 180
    default_h = 24 if kind == "line" else 96
    if text and kind != "line":
        tw, th = estimate_text_box(text, font_size=font_size, has_background=True, max_width=320)
        if kind in ("diamond", "triangle", "star"):
            tw = int(tw * 1.35)
            th = int(th * 1.45)
        default_w = max(default_w, tw)
        default_h = max(default_h, th)

    w = int(width) if width is not None else default_w
    h = int(height) if height is not None else default_h
    px, py = resolve_relative_position(
        doc, w, h, x=x, y=y, right_of=right_of, left_of=left_of, above=above, below=below, gap=gap
    )
    node: dict[str, Any] = {
        "id": make_id(kind),
        "type": kind,
        "x": px,
        "y": py,
        "width": w,
        "height": h,
        "color": fill,
        "strokeColor": stroke,
        "strokeWidth": stroke_width,
        "strokeStyle": "dashed" if dashed else "solid",
        "opacity": float(opacity),
        "text": text,
        "textColor": text_color,
        "fontSize": int(font_size),
        "fontFamily": "sans",
        "textAlign": "center",
    }
    if kind == "section":
        doc["nodes"].insert(0, node)
    else:
        doc["nodes"].append(node)
    return node


def connect_nodes(
    doc: dict[str, Any],
    from_node: str,
    to_node: str,
    *,
    from_side: str = "auto",
    to_side: str = "auto",
    line_style: str = "straight",
    color: str = "#94a3b8",
    stroke_width: float = 2.5,
    dashed: bool = False,
    arrow_head: str = "end",
    label: str | None = None,
) -> dict[str, Any]:
    find_node(doc, from_node)
    find_node(doc, to_node)
    if from_side not in VALID_ANCHOR_SIDES or to_side not in VALID_ANCHOR_SIDES:
        raise ValueError(f"Anchor sides must be in {sorted(VALID_ANCHOR_SIDES)}")
    if line_style not in VALID_LINE_STYLES:
        raise ValueError(f"Line style must be in {sorted(VALID_LINE_STYLES)}")
    if arrow_head not in VALID_ARROW_HEADS:
        raise ValueError(f"Arrow head must be in {sorted(VALID_ARROW_HEADS)}")

    if line_style not in VALID_LINE_STYLES:
        raise ValueError(f"Unsupported line style '{line_style}'. Valid: {sorted(VALID_LINE_STYLES)}")
    if arrow_head not in VALID_ARROW_HEADS:
        raise ValueError(f"Unsupported arrow head '{arrow_head}'. Valid: {sorted(VALID_ARROW_HEADS)}")
    edge: dict[str, Any] = {
        "id": make_id("edge"),
        "fromNode": from_node,
        "fromSide": from_side,
        "toNode": to_node,
        "toSide": to_side,
        "color": color,
        "strokeWidth": stroke_width,
        "strokeStyle": "dashed" if dashed else "solid",
        "lineStyle": line_style,
        "arrowHead": arrow_head,
    }
    if label:
        edge["label"] = label
    doc["edges"].append(edge)
    return edge


def add_free_arrow(
    doc: dict[str, Any],
    x1: float,
    y1: float,
    x2: float,
    y2: float,
    *,
    line_style: str = "straight",
    color: str = "#94a3b8",
    stroke_width: float = 2.5,
    dashed: bool = False,
    arrow_head: str = "end",
    label: str | None = None,
) -> dict[str, Any]:
    if line_style not in VALID_LINE_STYLES:
        raise ValueError(f"Unsupported line style '{line_style}'. Valid: {sorted(VALID_LINE_STYLES)}")
    if arrow_head not in VALID_ARROW_HEADS:
        raise ValueError(f"Unsupported arrow head '{arrow_head}'. Valid: {sorted(VALID_ARROW_HEADS)}")
    edge: dict[str, Any] = {
        "id": make_id("edge"),
        "fromPoint": [round(x1, 1), round(y1, 1)],
        "toPoint": [round(x2, 1), round(y2, 1)],
        "color": color,
        "strokeWidth": stroke_width,
        "strokeStyle": "dashed" if dashed else "solid",
        "lineStyle": line_style,
        "arrowHead": arrow_head,
    }
    if label:
        edge["label"] = label
    doc["edges"].append(edge)
    return edge


def reattach_arrow(
    doc: dict[str, Any],
    edge_id: str,
    *,
    from_node: str | None = None,
    to_node: str | None = None,
    from_side: str | None = None,
    to_side: str | None = None,
    label: str | None = None,
    line_style: str | None = None,
) -> dict[str, Any]:
    edge = find_edge(doc, edge_id)
    if from_node is not None:
        find_node(doc, from_node)
        edge["fromNode"] = from_node
        edge.pop("fromPoint", None)
    if to_node is not None:
        find_node(doc, to_node)
        edge["toNode"] = to_node
        edge.pop("toPoint", None)
    if from_side is not None:
        if from_side not in VALID_ANCHOR_SIDES:
            raise ValueError(f"Unsupported anchor side '{from_side}'. Valid: {sorted(VALID_ANCHOR_SIDES)}")
        edge["fromSide"] = from_side
    if to_side is not None:
        if to_side not in VALID_ANCHOR_SIDES:
            raise ValueError(f"Unsupported anchor side '{to_side}'. Valid: {sorted(VALID_ANCHOR_SIDES)}")
        edge["toSide"] = to_side
    if label is not None:
        edge["label"] = label
    if line_style is not None:
        if line_style not in VALID_LINE_STYLES:
            raise ValueError(f"Unsupported line style '{line_style}'. Valid: {sorted(VALID_LINE_STYLES)}")
        edge["lineStyle"] = line_style
    return edge


def add_stroke(
    doc: dict[str, Any],
    points: list[float],
    *,
    tool: str = "pen",
    color: str | None = None,
    stroke_width: float | None = None,
    opacity: float | None = None,
) -> dict[str, Any]:
    if tool not in ("pen", "highlighter"):
        raise ValueError("Stroke tool must be 'pen' or 'highlighter'")
    if len(points) < 4 or len(points) % 2 != 0:
        raise ValueError("Points must contain an even number of >= 4 numbers (x1,y1,x2,y2,...)")
    stroke = {
        "id": make_id("stroke"),
        "tool": tool,
        "points": [round(float(v), 1) for v in points],
        "color": color or ("#fbbf24" if tool == "highlighter" else "#f4f4f5"),
        "strokeWidth": float(stroke_width if stroke_width is not None else (20 if tool == "highlighter" else 4)),
        "opacity": float(opacity if opacity is not None else (0.34 if tool == "highlighter" else 1.0)),
    }
    doc["slate"]["strokes"].append(stroke)
    return stroke


def add_image(
    doc: dict[str, Any],
    source_path: str,
    *,
    storage_dir: Path | None = None,
    x: float | None = None,
    y: float | None = None,
    max_width: int = 460,
    right_of: str | None = None,
    left_of: str | None = None,
    above: str | None = None,
    below: str | None = None,
    gap: int = 64,
) -> dict[str, Any]:
    src = Path(source_path).expanduser().resolve()
    if not src.is_file():
        raise FileNotFoundError(f"Image not found: {src}")
    ext = src.suffix.lstrip(".").lower()
    if ext not in IMAGE_EXTS:
        ext = "png"

    base = get_storage_dir(storage_dir)
    filename = f"{uuid.uuid4()}.{ext}"
    dest = base / "assets" / filename
    shutil.copy2(src, dest)

    w, h = 320, 220
    try:
        with Image.open(dest) as im:
            nw, nh = im.size
            if nw > 0 and nh > 0:
                scale = min(1.0, max_width / nw)
                w = max(80, round(nw * scale))
                h = max(60, round(nh * scale))
    except Exception:
        pass

    px, py = resolve_relative_position(
        doc, w, h, x=x, y=y, right_of=right_of, left_of=left_of, above=above, below=below, gap=gap
    )
    node = {
        "id": make_id("img"),
        "type": "image",
        "x": px,
        "y": py,
        "width": w,
        "height": h,
        "file": f"assets/{filename}",
        "label": src.name,
    }
    doc["nodes"].append(node)
    return node


def add_local_card(
    doc: dict[str, Any],
    target_path: str,
    *,
    is_dir: bool | None = None,
    x: float | None = None,
    y: float | None = None,
    right_of: str | None = None,
    left_of: str | None = None,
    above: str | None = None,
    below: str | None = None,
    gap: int = 64,
) -> dict[str, Any]:
    p = Path(target_path).expanduser().resolve()
    if not p.exists():
        raise FileNotFoundError(f"Local path does not exist: {p}")
    actual_dir = p.is_dir() if is_dir is None else is_dir
    w, h = 280, 122
    px, py = resolve_relative_position(
        doc, w, h, x=x, y=y, right_of=right_of, left_of=left_of, above=above, below=below, gap=gap
    )
    node = {
        "id": make_id("file"),
        "type": "file",
        "x": px,
        "y": py,
        "width": w,
        "height": h,
        "file": str(p),
        "label": p.name or str(p),
        "isDir": actual_dir,
        "extension": "" if actual_dir else p.suffix.lstrip(".").lower(),
        "color": "#171c26",
    }
    doc["nodes"].append(node)
    return node


def move_nodes(
    doc: dict[str, Any],
    ids: list[str],
    *,
    x: float | None = None,
    y: float | None = None,
    dx: float = 0,
    dy: float = 0,
) -> list[str]:
    id_set = set(ids)
    moved: list[str] = []
    for n in doc["nodes"]:
        if n["id"] in id_set and not n.get("locked"):
            if x is not None:
                n["x"] = round(x)
            else:
                n["x"] = round(n["x"] + dx)
            if y is not None:
                n["y"] = round(y)
            else:
                n["y"] = round(n["y"] + dy)
            moved.append(n["id"])
    return moved


def resize_node(doc: dict[str, Any], node_id: str, width: int, height: int) -> dict[str, Any]:
    n = find_node(doc, node_id)
    if n.get("locked"):
        raise RuntimeError(f"Node '{node_id}' is locked")
    n["width"] = max(24, int(width))
    n["height"] = max(16, int(height))
    return n


def style_nodes(
    doc: dict[str, Any],
    ids: list[str],
    *,
    fill: str | None = None,
    stroke: str | None = None,
    stroke_width: int | None = None,
    dashed: bool | None = None,
    opacity: float | None = None,
    text_color: str | None = None,
) -> list[str]:
    id_set = set(ids)
    updated: list[str] = []
    for n in doc["nodes"]:
        if n["id"] in id_set and not n.get("locked"):
            if fill is not None:
                n["color"] = fill
            if stroke is not None:
                n["strokeColor"] = stroke
            if stroke_width is not None:
                n["strokeWidth"] = int(stroke_width)
            if dashed is not None:
                n["strokeStyle"] = "dashed" if dashed else "solid"
            if opacity is not None:
                n["opacity"] = float(opacity)
            if text_color is not None:
                n["textColor"] = text_color
            updated.append(n["id"])
    return updated


def delete_items(doc: dict[str, Any], ids: list[str]) -> dict[str, int]:
    id_set = set(ids)
    n_before = len(doc["nodes"])
    e_before = len(doc["edges"])
    s_before = len(doc["slate"]["strokes"])
    doc["nodes"] = [n for n in doc["nodes"] if n["id"] not in id_set or n.get("locked")]
    surviving = {n["id"] for n in doc["nodes"]}
    doc["edges"] = [
        e
        for e in doc["edges"]
        if (e["id"] not in id_set or e.get("locked"))
        and (not e.get("fromNode") or e["fromNode"] in surviving)
        and (not e.get("toNode") or e["toNode"] in surviving)
    ]
    doc["slate"]["strokes"] = [
        s for s in doc["slate"]["strokes"] if s["id"] not in id_set or s.get("locked")
    ]
    return {
        "nodesDeleted": n_before - len(doc["nodes"]),
        "edgesDeleted": e_before - len(doc["edges"]),
        "strokesDeleted": s_before - len(doc["slate"]["strokes"]),
    }


def duplicate_items(
    doc: dict[str, Any], ids: list[str], dx: int = 32, dy: int = 32
) -> dict[str, Any]:
    id_set = set(ids)
    node_map: dict[str, str] = {}
    grp_map: dict[str, str] = {}

    def _remap_grp(gid: str | None) -> str | None:
        if not gid:
            return None
        if gid not in grp_map:
            grp_map[gid] = make_id("grp")
        return grp_map[gid]

    new_nodes = []
    for n in doc["nodes"]:
        if n["id"] in id_set and not n.get("locked"):
            c = copy.deepcopy(n)
            c["id"] = make_id(c.get("type", "node"))
            c["x"] = round(c["x"] + dx)
            c["y"] = round(c["y"] + dy)
            c["locked"] = False
            if c.get("groupId"):
                c["groupId"] = _remap_grp(c["groupId"])
            node_map[n["id"]] = c["id"]
            new_nodes.append(c)

    new_edges = []
    for e in doc["edges"]:
        fn = e.get("fromNode")
        tn = e.get("toNode")
        if (fn in node_map and tn in node_map) or (
            e["id"] in id_set and not fn and not tn and not e.get("locked")
        ):
            c = copy.deepcopy(e)
            c["id"] = make_id("edge")
            if fn:
                c["fromNode"] = node_map[fn]
            elif c.get("fromPoint"):
                c["fromPoint"] = [c["fromPoint"][0] + dx, c["fromPoint"][1] + dy]
            if tn:
                c["toNode"] = node_map[tn]
            elif c.get("toPoint"):
                c["toPoint"] = [c["toPoint"][0] + dx, c["toPoint"][1] + dy]
            c["locked"] = False
            if c.get("groupId"):
                c["groupId"] = _remap_grp(c["groupId"])
            new_edges.append(c)

    doc["nodes"].extend(new_nodes)
    doc["edges"].extend(new_edges)

    new_strokes = []
    for st in doc["slate"].get("strokes", []):
        if st["id"] in id_set and not st.get("locked"):
            c = copy.deepcopy(st)
            c["id"] = make_id(st.get("tool", "stroke"))
            if "x" in c or "y" in c:
                c["x"] = round(c.get("x", 0) + dx)
                c["y"] = round(c.get("y", 0) + dy)
            elif isinstance(c.get("points"), list):
                pts = c["points"]
                c["points"] = [
                    round(pts[i] + (dx if i % 2 == 0 else dy), 1)
                    for i in range(len(pts))
                ]
            c["locked"] = False
            if c.get("groupId"):
                c["groupId"] = _remap_grp(c["groupId"])
            new_strokes.append(c)
    doc["slate"].setdefault("strokes", []).extend(new_strokes)
    return {
        "newNodeIds": [n["id"] for n in new_nodes],
        "newEdgeIds": [e["id"] for e in new_edges],
        "newStrokeIds": [s["id"] for s in new_strokes],
    }


def copy_to_board(
    src_doc: dict[str, Any],
    ids: list[str],
    target_board_id: str,
    storage_dir: Path | None = None,
) -> dict[str, Any]:
    target_doc = load_board(target_board_id, storage_dir)
    temp_doc = {
        "nodes": copy.deepcopy(src_doc["nodes"]),
        "edges": copy.deepcopy(src_doc["edges"]),
        "slate": copy.deepcopy(src_doc["slate"]),
    }
    res = duplicate_items(temp_doc, ids, dx=0, dy=0)
    new_node_ids = set(res["newNodeIds"])
    new_edge_ids = set(res["newEdgeIds"])
    new_stroke_ids = set(res.get("newStrokeIds", []))
    target_doc["nodes"].extend([n for n in temp_doc["nodes"] if n["id"] in new_node_ids])
    target_doc["edges"].extend([e for e in temp_doc["edges"] if e["id"] in new_edge_ids])
    target_doc["slate"].setdefault("strokes", []).extend(
        [s for s in temp_doc["slate"].get("strokes", []) if s["id"] in new_stroke_ids]
    )
    save_board(target_board_id, target_doc, storage_dir)
    return {"targetBoard": target_board_id, **res}


def set_lock(doc: dict[str, Any], ids: list[str], locked: bool) -> list[str]:
    id_set = set(ids)
    changed = []
    for item in (*doc["nodes"], *doc["edges"], *doc["slate"]["strokes"]):
        if item["id"] in id_set:
            item["locked"] = locked
            changed.append(item["id"])
    return changed


def zorder_nodes(doc: dict[str, Any], ids: list[str], action: str) -> list[str]:
    if action not in ("front", "back", "forward", "backward"):
        raise ValueError("zorder must be one of: front, back, forward, backward")
    id_set = set(ids)
    nodes = doc["nodes"]
    if action == "front":
        doc["nodes"] = [n for n in nodes if n["id"] not in id_set] + [
            n for n in nodes if n["id"] in id_set
        ]
    elif action == "back":
        doc["nodes"] = [n for n in nodes if n["id"] in id_set] + [
            n for n in nodes if n["id"] not in id_set
        ]
    elif action == "forward":
        arr = list(nodes)
        for i in range(len(arr) - 2, -1, -1):
            if arr[i]["id"] in id_set and arr[i + 1]["id"] not in id_set:
                arr[i], arr[i + 1] = arr[i + 1], arr[i]
        doc["nodes"] = arr
    elif action == "backward":
        arr = list(nodes)
        for i in range(1, len(arr)):
            if arr[i]["id"] in id_set and arr[i - 1]["id"] not in id_set:
                arr[i], arr[i - 1] = arr[i - 1], arr[i]
        doc["nodes"] = arr
    return [n["id"] for n in doc["nodes"] if n["id"] in id_set]


def create_group(doc: dict[str, Any], ids: list[str]) -> dict[str, Any]:
    id_set = set(ids)
    matched = [
        item
        for item in (*doc["nodes"], *doc["edges"], *doc["slate"]["strokes"])
        if item["id"] in id_set
    ]
    if len(matched) < 2:
        raise ValueError("Need at least 2 existing items to create a group")
    gid = make_id("grp")
    for item in matched:
        item["groupId"] = gid
    return {"groupId": gid, "members": [item["id"] for item in matched]}


def ungroup(doc: dict[str, Any], group_or_item_ids: list[str]) -> int:
    targets = set(group_or_item_ids)
    count = 0
    for item in (*doc["nodes"], *doc["edges"], *doc["slate"]["strokes"]):
        if item.get("groupId") in targets or item["id"] in targets:
            if "groupId" in item:
                del item["groupId"]
                count += 1
    return count


def list_groups(doc: dict[str, Any]) -> list[dict[str, Any]]:
    groups: dict[str, list[str]] = {}
    for item in (*doc["nodes"], *doc["edges"], *doc["slate"]["strokes"]):
        gid = item.get("groupId")
        if gid:
            groups.setdefault(gid, []).append(item["id"])
    return [{"groupId": g, "members": m} for g, m in groups.items()]


def apply_batch(
    doc: dict[str, Any],
    operations: list[dict[str, Any]],
    storage_dir: Path | None = None,
) -> dict[str, Any]:
    """Execute a list of operations atomically, resolving $alias references."""
    working = copy.deepcopy(doc)
    refs: dict[str, str] = {}
    results: list[dict[str, Any]] = []
    created_assets: list[Path] = []
    base_dir = get_storage_dir(storage_dir)

    def _resolve(val: Any) -> Any:
        if isinstance(val, str) and val.startswith("$"):
            key = val[1:]
            if key not in refs:
                raise KeyError(f"Unresolved batch reference '${key}'")
            return refs[key]
        if isinstance(val, list):
            return [_resolve(v) for v in val]
        return val

    try:
        for idx, op in enumerate(operations):
            kind = op.get("op")
            alias = op.get("as")
            res: Any = None

            if kind == "text":
                res = add_text(
                    working,
                    op["text"],
                    x=op.get("x"),
                    y=op.get("y"),
                    width=op.get("width"),
                    height=op.get("height"),
                    right_of=_resolve(op.get("rightOf")),
                    left_of=_resolve(op.get("leftOf")),
                    above=_resolve(op.get("above")),
                    below=_resolve(op.get("below")),
                    gap=op.get("gap", 64),
                    card=bool(op.get("card", False)),
                    bg_color=op.get("bgColor", "#1b1f27"),
                    text_color=op.get("textColor", "#f1f5f9"),
                    font_size=op.get("fontSize", 16),
                    font_family=op.get("fontFamily", "sans"),
                    bold=bool(op.get("bold", False)),
                    italic=bool(op.get("italic", False)),
                    align=op.get("align", "left"),
                )
            elif kind == "shape":
                res = add_shape(
                    working,
                    op.get("shape", "rect"),
                    text=op.get("text", ""),
                    x=op.get("x"),
                    y=op.get("y"),
                    width=op.get("width"),
                    height=op.get("height"),
                    right_of=_resolve(op.get("rightOf")),
                    left_of=_resolve(op.get("leftOf")),
                    above=_resolve(op.get("above")),
                    below=_resolve(op.get("below")),
                    gap=op.get("gap", 64),
                    fill=op.get("fill", "#1b1f27"),
                    stroke=op.get("stroke", "#60a5fa"),
                    stroke_width=op.get("strokeWidth", 2),
                    dashed=bool(op.get("dashed", False)),
                    opacity=op.get("opacity", 1.0),
                    font_size=op.get("fontSize", 15),
                    text_color=op.get("textColor", "#f1f5f9"),
                )
            elif kind == "connect":
                res = connect_nodes(
                    working,
                    _resolve(op["from"]),
                    _resolve(op["to"]),
                    from_side=op.get("fromSide", "auto"),
                    to_side=op.get("toSide", "auto"),
                    line_style=op.get("lineStyle", "straight"),
                    color=op.get("color", "#94a3b8"),
                    stroke_width=op.get("strokeWidth", 2.5),
                    dashed=bool(op.get("dashed", False)),
                    arrow_head=op.get("arrowHead", "end"),
                    label=op.get("label"),
                )
            elif kind == "stroke":
                res = add_stroke(
                    working,
                    op["points"],
                    tool=op.get("tool", "pen"),
                    color=op.get("color"),
                    stroke_width=op.get("strokeWidth"),
                    opacity=op.get("opacity"),
                )
            elif kind == "image":
                res = add_image(
                    working,
                    op["path"],
                    storage_dir=storage_dir,
                    x=op.get("x"),
                    y=op.get("y"),
                    right_of=_resolve(op.get("rightOf")),
                    left_of=_resolve(op.get("leftOf")),
                    above=_resolve(op.get("above")),
                    below=_resolve(op.get("below")),
                    gap=op.get("gap", 64),
                )
                if isinstance(res, dict) and res.get("file"):
                    created_assets.append(base_dir / res["file"])
            elif kind in ("file", "folder"):
                res = add_local_card(
                    working,
                    op["path"],
                    is_dir=(kind == "folder"),
                    x=op.get("x"),
                    y=op.get("y"),
                    right_of=_resolve(op.get("rightOf")),
                    left_of=_resolve(op.get("leftOf")),
                    above=_resolve(op.get("above")),
                    below=_resolve(op.get("below")),
                    gap=op.get("gap", 64),
                )
            elif kind == "group":
                res = create_group(working, _resolve(op["ids"]))
            elif kind == "align":
                res = {"aligned": align_nodes(working, _resolve(op["ids"]), op["mode"])}
            elif kind == "distribute":
                res = {"distributed": distribute_nodes(working, _resolve(op["ids"]), op["axis"], op.get("gap"))}
            elif kind == "layout":
                res = auto_layout(working, op.get("mode", "flowchart-tb"), _resolve(op.get("ids")), op.get("gap", 80))
            elif kind == "delete":
                res = delete_items(working, _resolve(op["ids"]))
            else:
                raise ValueError(f"Unsupported batch op at index {idx}: '{kind}'")

            if alias and isinstance(res, dict):
                if "id" in res:
                    refs[alias] = res["id"]
                elif "groupId" in res:
                    refs[alias] = res["groupId"]
            results.append({"index": idx, "op": kind, "result": res})
    except Exception:
        for asset in created_assets:
            try:
                if asset.is_file():
                    asset.unlink()
            except OSError:
                pass
        raise

    doc.clear()
    doc.update(working)
    return {"count": len(results), "refs": refs, "results": results}
