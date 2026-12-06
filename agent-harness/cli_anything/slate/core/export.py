"""High-fidelity SVG and Pillow PNG renderer matching Slate V3 visual styling."""

from __future__ import annotations

import base64
import math
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw, ImageFont

from cli_anything.slate.utils.slate_backend import get_storage_dir


def _hex_to_rgba(color: str | None, alpha: float = 1.0) -> tuple[int, int, int, int]:
    if not color or color == "transparent" or color == "none":
        return (0, 0, 0, 0)
    c = color.strip().lstrip("#")
    if len(c) == 3:
        c = "".join(ch * 2 for ch in c)
    if len(c) == 8:
        try:
            a_hex = int(c[6:8], 16) / 255.0
            return (
                int(c[0:2], 16),
                int(c[2:4], 16),
                int(c[4:6], 16),
                max(0, min(255, int(255 * alpha * a_hex))),
            )
        except ValueError:
            return (241, 245, 249, max(0, min(255, int(255 * alpha))))
    if len(c) != 6:
        return (241, 245, 249, max(0, min(255, int(255 * alpha))))
    try:
        return (
            int(c[0:2], 16),
            int(c[2:4], 16),
            int(c[4:6], 16),
            max(0, min(255, int(255 * alpha))),
        )
    except ValueError:
        return (241, 245, 249, max(0, min(255, int(255 * alpha))))


def _resolve_safe_asset(base_dir: Path, rel_file: str) -> Path | None:
    rel = Path(rel_file)
    if rel.is_absolute() or ".." in rel.parts:
        return None
    assets_root = (base_dir / "assets").resolve()
    candidate = (base_dir / rel).resolve()
    try:
        candidate.relative_to(assets_root)
    except ValueError:
        return None
    return candidate if candidate.is_file() else None


def _escape_xml(s: str) -> str:
    return (
        s.replace("&", "&amp;")
        .replace("<", "&lt;")
        .replace(">", "&gt;")
        .replace('"', "&quot;")
    )


def _node_anchor(node: dict[str, Any], side: str | None, toward: tuple[float, float]) -> tuple[float, float, str]:
    x, y, w, h = float(node["x"]), float(node["y"]), float(node["width"]), float(node["height"])
    cx, cy = x + w / 2, y + h / 2
    if side == "top":
        return cx, y, "top"
    if side == "right":
        return x + w, cy, "right"
    if side == "bottom":
        return cx, y + h, "bottom"
    if side == "left":
        return x, cy, "left"
    dx, dy = toward[0] - cx, toward[1] - cy
    hw, hh = max(1.0, w / 2), max(1.0, h / 2)
    if node.get("type") == "circle":
        ang = math.atan2(dy, dx)
        px, py = cx + hw * math.cos(ang), cy + hh * math.sin(ang)
    elif abs(dx) < 0.001 and abs(dy) < 0.001:
        px, py = x + w, cy
    else:
        scale = min(
            hw / abs(dx) if abs(dx) > 0.001 else float("inf"),
            hh / abs(dy) if abs(dy) > 0.001 else float("inf"),
        )
        px, py = cx + dx * scale, cy + dy * scale
    resolved = (
        ("right" if dx >= 0 else "left")
        if abs(dx / hw) >= abs(dy / hh)
        else ("bottom" if dy >= 0 else "top")
    )
    return px, py, resolved


def _side_normal(side: str) -> tuple[float, float]:
    return {"top": (0, -1), "right": (1, 0), "bottom": (0, 1), "left": (-1, 0)}.get(side, (1, 0))


def _edge_points(edge: dict[str, Any], node_map: dict[str, dict[str, Any]]) -> tuple[list[tuple[float, float]], tuple[float, float]] | None:
    fn = node_map.get(edge["fromNode"]) if edge.get("fromNode") else None
    tn = node_map.get(edge["toNode"]) if edge.get("toNode") else None
    r_from = (fn["x"] + fn["width"] / 2, fn["y"] + fn["height"] / 2) if fn else tuple(edge.get("fromPoint", ()))
    r_to = (tn["x"] + tn["width"] / 2, tn["y"] + tn["height"] / 2) if tn else tuple(edge.get("toPoint", ()))
    if len(r_from) != 2 or len(r_to) != 2:
        return None

    sx, sy, s_side = _node_anchor(fn, edge.get("fromSide"), r_to) if fn else (r_from[0], r_from[1], "right")
    ex, ey, e_side = _node_anchor(tn, edge.get("toSide"), (sx, sy)) if tn else (r_to[0], r_to[1], "left")
    style = edge.get("lineStyle", "straight")

    if style == "curved":
        dist = math.hypot(ex - sx, ey - sy)
        off = min(160.0, max(40.0, dist * 0.35))
        n1 = _side_normal(s_side)
        n2 = _side_normal(e_side)
        cp1 = (sx + n1[0] * off, sy + n1[1] * off)
        cp2 = (ex + n2[0] * off, ey + n2[1] * off)
        pts = []
        steps = 20
        for i in range(steps + 1):
            t = i / steps
            mt = 1 - t
            px = mt**3 * sx + 3 * mt**2 * t * cp1[0] + 3 * mt * t**2 * cp2[0] + t**3 * ex
            py = mt**3 * sy + 3 * mt**2 * t * cp1[1] + 3 * mt * t**2 * cp2[1] + t**3 * ey
            pts.append((px, py))
        return pts, pts[steps // 2]

    if style == "elbow":
        stub = 24.0
        n1 = _side_normal(s_side)
        n2 = _side_normal(e_side)
        p1 = (sx + n1[0] * stub, sy + n1[1] * stub)
        p2 = (ex + n2[0] * stub, ey + n2[1] * stub)
        if abs(n1[0]) > 0:
            mx = (p1[0] + p2[0]) / 2
            pts = [(sx, sy), p1, (mx, p1[1]), (mx, p2[1]), p2, (ex, ey)]
        else:
            my = (p1[1] + p2[1]) / 2
            pts = [(sx, sy), p1, (p1[0], my), (p2[0], my), p2, (ex, ey)]
        return pts, ((p1[0] + p2[0]) / 2, (p1[1] + p2[1]) / 2)

    return [(sx, sy), (ex, ey)], ((sx + ex) / 2, (sy + ey) / 2)


def _star_points(x: float, y: float, w: float, h: float) -> list[tuple[float, float]]:
    cx, cy = x + w / 2, y + h / 2
    pts = []
    for i in range(10):
        ang = -math.pi / 2 + i * math.pi / 5
        rx = w / 2 if i % 2 == 0 else w * 0.21
        ry = h / 2 if i % 2 == 0 else h * 0.21
        pts.append((cx + math.cos(ang) * rx, cy + math.sin(ang) * ry))
    return pts


def _callout_points(x: float, y: float, w: float, h: float) -> list[tuple[float, float]]:
    bh = max(20.0, h * 0.78)
    tx1 = min(w * 0.22, 34.0)
    tx2 = min(w * 0.38, 60.0)
    tip = min(w * 0.14, 20.0)
    return [(x, y), (x + w, y), (x + w, y + bh), (x + tx2, y + bh), (x + tip, y + h), (x + tx1, y + bh), (x, y + bh)]


def _filter_doc(doc: dict[str, Any], ids: list[str] | None) -> tuple[list[dict], list[dict], list[dict]]:
    if not ids:
        return doc.get("nodes", []), doc.get("edges", []), doc.get("slate", {}).get("strokes", [])
    s = set(ids)
    nodes = [n for n in doc.get("nodes", []) if n["id"] in s]
    edges = [
        e for e in doc.get("edges", [])
        if e["id"] in s or (e.get("fromNode") in s and e.get("toNode") in s)
    ]
    strokes = [st for st in doc.get("slate", {}).get("strokes", []) if st["id"] in s]
    return nodes, edges, strokes


def _calc_bounds(nodes: list[dict], edges: list[dict], strokes: list[dict], node_map: dict[str, dict]) -> tuple[float, float, float, float]:
    min_x, min_y = float("inf"), float("inf")
    max_x, max_y = float("-inf"), float("-inf")
    for n in nodes:
        min_x = min(min_x, float(n["x"]))
        min_y = min(min_y, float(n["y"]))
        max_x = max(max_x, float(n["x"]) + float(n["width"]))
        max_y = max(max_y, float(n["y"]) + float(n["height"]))
    for st in strokes:
        pts = st.get("points", [])
        sx_off = float(st.get("x", 0))
        sy_off = float(st.get("y", 0))
        for i in range(0, len(pts) - 1, 2):
            px = pts[i] + sx_off
            py = pts[i + 1] + sy_off
            min_x, max_x = min(min_x, px), max(max_x, px)
            min_y, max_y = min(min_y, py), max(max_y, py)
    for e in edges:
        res = _edge_points(e, node_map)
        if res:
            for px, py in res[0]:
                min_x, max_x = min(min_x, px), max(max_x, px)
                min_y, max_y = min(min_y, py), max(max_y, py)
    if min_x == float("inf"):
        return 0.0, 0.0, 800.0, 600.0
    return min_x, min_y, max(1.0, max_x - min_x), max(1.0, max_y - min_y)


def export_svg(
    doc: dict[str, Any],
    output_path: str | Path,
    *,
    ids: list[str] | None = None,
    transparent: bool = False,
    bg_color: str = "#0f1115",
    storage_dir: Path | None = None,
) -> dict[str, Any]:
    nodes, edges, strokes = _filter_doc(doc, ids)
    node_map = {n["id"]: n for n in doc.get("nodes", [])}
    bx, by, bw, bh = _calc_bounds(nodes, edges, strokes, node_map)
    pad = 40
    vx, vy = math.floor(bx - pad), math.floor(by - pad)
    vw, vh = math.ceil(bw + pad * 2), math.ceil(bh + pad * 2)
    base_dir = get_storage_dir(storage_dir)

    out = [
        f'<svg xmlns="http://www.w3.org/2000/svg" width="{vw}" height="{vh}" viewBox="{vx} {vy} {vw} {vh}">',
        '<defs><marker id="slate-arrow" markerWidth="10" markerHeight="10" refX="8" refY="3" orient="auto-start-reverse"><path d="M0,0 L8,3 L0,6 Z" fill="context-stroke" /></marker></defs>',
    ]
    if not transparent:
        out.append(f'<rect x="{vx}" y="{vy}" width="{vw}" height="{vh}" fill="{_escape_xml(bg_color)}" />')

    for st in [s for s in strokes if s.get("tool") == "highlighter"]:
        sx_off = float(st.get("x", 0))
        sy_off = float(st.get("y", 0))
        pts = " ".join(f"{st['points'][i] + sx_off},{st['points'][i+1] + sy_off}" for i in range(0, len(st["points"]) - 1, 2))
        out.append(
            f'<polyline points="{pts}" fill="none" stroke="{_escape_xml(st["color"])}" '
            f'stroke-width="{st["strokeWidth"]}" opacity="{st["opacity"]}" stroke-linecap="round" stroke-linejoin="round" />'
        )

    for n in nodes:
        x, y, w, h = n["x"], n["y"], n["width"], n["height"]
        t = n.get("type", "rect")
        fill = "none" if n.get("color") in ("transparent", "none") else _escape_xml(n.get("color") or "#1b1f27")
        stroke = _escape_xml(n.get("strokeColor") or "#60a5fa")
        sw = n.get("strokeWidth", 2)
        dash = ' stroke-dasharray="8 6"' if n.get("strokeStyle") == "dashed" else ""
        op = n.get("opacity", 1)
        out.append(f'<g opacity="{op}">')
        if t in ("rect", "rounded-rect", "pill", "section"):
            rx = min(w, h) / 2 if t == "pill" else (16 if t == "section" else (14 if t == "rounded-rect" else 2))
            sec_dash = ' stroke-dasharray="8 6"' if t == "section" and not dash else dash
            out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="{rx}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{sec_dash} />')
        elif t == "circle":
            out.append(f'<ellipse cx="{x + w/2}" cy="{y + h/2}" rx="{w/2}" ry="{h/2}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash} />')
        elif t == "triangle":
            out.append(f'<polygon points="{x+w/2},{y} {x+w},{y+h} {x},{y+h}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash} />')
        elif t == "diamond":
            out.append(f'<polygon points="{x+w/2},{y} {x+w},{y+h/2} {x+w/2},{y+h} {x},{y+h/2}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash} />')
        elif t == "star":
            pts = " ".join(f"{px:.1f},{py:.1f}" for px, py in _star_points(x, y, w, h))
            out.append(f'<polygon points="{pts}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash} />')
        elif t == "callout":
            pts = " ".join(f"{px:.1f},{py:.1f}" for px, py in _callout_points(x, y, w, h))
            out.append(f'<polygon points="{pts}" fill="{fill}" stroke="{stroke}" stroke-width="{sw}"{dash} />')
        elif t == "line":
            out.append(f'<line x1="{x}" y1="{y+h/2}" x2="{x+w}" y2="{y+h/2}" stroke="{stroke}" stroke-width="{sw}"{dash} stroke-linecap="round" />')
        elif t == "text" and n.get("hasBackground"):
            out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="{fill}" stroke="#2e3545" stroke-width="1" />')
        elif t == "image" and n.get("file"):
            img_p = _resolve_safe_asset(base_dir, n["file"])
            if img_p is not None:
                b64 = base64.b64encode(img_p.read_bytes()).decode("ascii")
                ext = img_p.suffix.lstrip(".").lower() or "png"
                mime = "image/jpeg" if ext in ("jpg", "jpeg") else ("image/svg+xml" if ext == "svg" else f"image/{ext}")
                out.append(f'<image x="{x}" y="{y}" width="{w}" height="{h}" href="data:{mime};base64,{b64}" preserveAspectRatio="none" />')
        elif t in ("file", "link", "board", "app"):
            tag = "APP" if t == "app" else ("FOLDER" if n.get("isDir") else (n.get("extension") or t).upper()[:6])
            out.append(f'<rect x="{x}" y="{y}" width="{w}" height="{h}" rx="10" fill="#171c26" stroke="#334155" stroke-width="1.2" />')
            out.append(f'<text x="{x+14}" y="{y+30}" fill="#fbbf24" font-size="11" font-family="Segoe UI, sans-serif" font-weight="bold">{_escape_xml(tag)}</text>')
            out.append(f'<text x="{x+76}" y="{y+30}" fill="#f8fafc" font-size="14" font-family="Segoe UI, sans-serif" font-weight="bold">{_escape_xml(n.get("label") or n.get("file") or "")}</text>')
            out.append(f'<text x="{x+14}" y="{y+56}" fill="#94a3b8" font-size="11" font-family="Segoe UI, sans-serif">{_escape_xml((n.get("appPath") or n.get("file") or n.get("url") or "")[:44])}</text>')

        if n.get("text"):
            fs = int(n.get("fontSize") or 16)
            col = _escape_xml(n.get("textColor") or "#f1f5f9")
            lines = n["text"].split("\n")
            start_y = (y + fs + 8) if t == "text" else (y + h / 2 - (len(lines) - 1) * fs * 0.7 + fs * 0.35)
            anchor = "start" if t == "text" else "middle"
            tx = (x + 10) if t == "text" else (x + w / 2)
            for idx, ln in enumerate(lines):
                out.append(
                    f'<text x="{tx}" y="{start_y + idx * fs * 1.4:.1f}" fill="{col}" font-size="{fs}" '
                    f'font-family="Segoe UI, sans-serif" text-anchor="{anchor}">{_escape_xml(ln)}</text>'
                )
        out.append("</g>")

    for e in edges:
        res = _edge_points(e, node_map)
        if not res:
            continue
        pts, mid = res
        pstr = " ".join(f"{px:.1f},{py:.1f}" for px, py in pts)
        col = _escape_xml(e.get("color") or "#94a3b8")
        sw = e.get("strokeWidth", 2.5)
        dash = ' stroke-dasharray="8 6"' if e.get("strokeStyle") == "dashed" else ""
        arrow_head = e.get("arrowHead", "end")
        mstart = ' marker-start="url(#slate-arrow)"' if arrow_head == "both" else ""
        mend = ' marker-end="url(#slate-arrow)"' if arrow_head != "none" else ""
        out.append(f'<polyline points="{pstr}" fill="none" stroke="{col}" stroke-width="{sw}"{dash}{mstart}{mend} stroke-linecap="round" stroke-linejoin="round" />')
        if e.get("label"):
            lbl = e["label"]
            lw = len(lbl) * 7 + 16
            out.append(f'<rect x="{mid[0]-lw/2:.1f}" y="{mid[1]-12:.1f}" width="{lw}" height="24" rx="6" fill="#161a22" stroke="{col}" stroke-width="1" />')
            out.append(f'<text x="{mid[0]:.1f}" y="{mid[1]+4:.1f}" fill="#f1f5f9" font-size="12" font-family="Segoe UI, sans-serif" text-anchor="middle">{_escape_xml(lbl)}</text>')

    for st in [s for s in strokes if s.get("tool") != "highlighter"]:
        sx_off = float(st.get("x", 0))
        sy_off = float(st.get("y", 0))
        pts = " ".join(f"{st['points'][i] + sx_off},{st['points'][i+1] + sy_off}" for i in range(0, len(st["points"]) - 1, 2))
        out.append(
            f'<polyline points="{pts}" fill="none" stroke="{_escape_xml(st["color"])}" '
            f'stroke-width="{st["strokeWidth"]}" opacity="{st["opacity"]}" stroke-linecap="round" stroke-linejoin="round" />'
        )

    out.append("</svg>")
    out_p = Path(output_path).expanduser().resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text("\n".join(out), encoding="utf-8")
    return {"output": str(out_p), "format": "svg", "width": vw, "height": vh, "size": out_p.stat().st_size}


def _load_font(size: int, bold: bool = False) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        ["C:/Windows/Fonts/segoeuib.ttf", "C:/Windows/Fonts/arialbd.ttf"]
        if bold
        else ["C:/Windows/Fonts/segoeui.ttf", "C:/Windows/Fonts/arial.ttf"]
    )
    if bold:
        candidates.append("/System/Library/Fonts/Supplemental/Arial Bold.ttf")
    candidates.extend([
        "/System/Library/Fonts/SFNS.ttf",
        "/System/Library/Fonts/Supplemental/Arial.ttf",
        "/System/Library/Fonts/Helvetica.ttc",
    ])
    for c in candidates:
        if Path(c).is_file():
            try:
                return ImageFont.truetype(c, size)
            except Exception:
                pass
    return ImageFont.load_default()


def export_png(
    doc: dict[str, Any],
    output_path: str | Path,
    *,
    ids: list[str] | None = None,
    transparent: bool = False,
    bg_color: str = "#0f1115",
    scale: int = 2,
    storage_dir: Path | None = None,
) -> dict[str, Any]:
    """Render Slate board to a crisp high-DPI PNG using Pillow."""
    nodes, edges, strokes = _filter_doc(doc, ids)
    node_map = {n["id"]: n for n in doc.get("nodes", [])}
    bx, by, bw, bh = _calc_bounds(nodes, edges, strokes, node_map)
    pad = 40
    ox, oy = bx - pad, by - pad
    cw = max(120, math.ceil(bw + pad * 2))
    ch = max(120, math.ceil(bh + pad * 2))
    s = max(1, min(3, int(scale)))
    base_dir = get_storage_dir(storage_dir)

    bg_rgba = (0, 0, 0, 0) if transparent else _hex_to_rgba(bg_color, 1.0)
    canvas = Image.new("RGBA", (cw * s, ch * s), bg_rgba)
    draw = ImageDraw.Draw(canvas, "RGBA")

    def T(px: float, py: float) -> tuple[float, float]:
        return ((px - ox) * s, (py - oy) * s)

    # Highlighter strokes behind nodes
    for st in [k for k in strokes if k.get("tool") == "highlighter"]:
        sx_off = float(st.get("x", 0))
        sy_off = float(st.get("y", 0))
        pts = [T(st["points"][i] + sx_off, st["points"][i + 1] + sy_off) for i in range(0, len(st["points"]) - 1, 2)]
        if len(pts) >= 2:
            draw.line(pts, fill=_hex_to_rgba(st["color"], st.get("opacity", 0.34)), width=max(1, int(st["strokeWidth"] * s)), joint="curve")

    # Nodes
    for n in nodes:
        x, y, w, h = float(n["x"]), float(n["y"]), float(n["width"]), float(n["height"])
        t = n.get("type", "rect")
        op = float(n.get("opacity", 1.0))
        fill = _hex_to_rgba(n.get("color") or "#1b1f27", op)
        stroke = _hex_to_rgba(n.get("strokeColor") or "#60a5fa", op)
        sw = max(1, int((n.get("strokeWidth", 2)) * s))
        x1, y1 = T(x, y)
        x2, y2 = T(x + w, y + h)

        if t == "rect":
            draw.rounded_rectangle([x1, y1, x2, y2], radius=2 * s, fill=fill, outline=stroke, width=sw)
        elif t == "rounded-rect":
            draw.rounded_rectangle([x1, y1, x2, y2], radius=14 * s, fill=fill, outline=stroke, width=sw)
        elif t == "section":
            draw.rounded_rectangle([x1, y1, x2, y2], radius=16 * s, fill=fill, outline=stroke, width=sw)
        elif t == "pill":
            draw.rounded_rectangle([x1, y1, x2, y2], radius=min(w, h) * s / 2, fill=fill, outline=stroke, width=sw)
        elif t == "circle":
            draw.ellipse([x1, y1, x2, y2], fill=fill, outline=stroke, width=sw)
        elif t == "triangle":
            pts = [T(x + w / 2, y), T(x + w, y + h), T(x, y + h)]
            draw.polygon(pts, fill=fill, outline=stroke, width=sw)
        elif t == "diamond":
            pts = [T(x + w / 2, y), T(x + w, y + h / 2), T(x + w / 2, y + h), T(x, y + h / 2)]
            draw.polygon(pts, fill=fill, outline=stroke, width=sw)
        elif t == "star":
            pts = [T(px, py) for px, py in _star_points(x, y, w, h)]
            draw.polygon(pts, fill=fill, outline=stroke, width=sw)
        elif t == "callout":
            pts = [T(px, py) for px, py in _callout_points(x, y, w, h)]
            draw.polygon(pts, fill=fill, outline=stroke, width=sw)
        elif t == "line":
            draw.line([T(x, y + h / 2), T(x + w, y + h / 2)], fill=stroke, width=sw)
        elif t == "text" and n.get("hasBackground"):
            draw.rounded_rectangle([x1, y1, x2, y2], radius=10 * s, fill=fill, outline=_hex_to_rgba("#2e3545"), width=s)
        elif t == "image" and n.get("file"):
            img_p = _resolve_safe_asset(base_dir, n["file"])
            if img_p is not None:
                try:
                    with Image.open(img_p) as im:
                        im_rgba = im.convert("RGBA").resize((max(1, int(w * s)), max(1, int(h * s))), Image.Resampling.LANCZOS)
                        canvas.alpha_composite(im_rgba, (int(x1), int(y1)))
                except Exception:
                    draw.rounded_rectangle([x1, y1, x2, y2], radius=8 * s, fill=_hex_to_rgba("#161922"), outline=_hex_to_rgba("#f87171"), width=s)
        elif t in ("file", "link", "board", "app"):
            draw.rounded_rectangle([x1, y1, x2, y2], radius=10 * s, fill=_hex_to_rgba("#171c26"), outline=_hex_to_rgba("#334155"), width=s)
            tag = "APP" if t == "app" else ("FOLDER" if n.get("isDir") else (n.get("extension") or t).upper()[:6])
            draw.text(T(x + 14, y + 16), tag, fill=_hex_to_rgba("#fbbf24"), font=_load_font(11 * s, bold=True))
            draw.text(T(x + 76, y + 14), str(n.get("label") or n.get("file") or "")[:30], fill=_hex_to_rgba("#f8fafc"), font=_load_font(14 * s, bold=True))
            draw.text(T(x + 14, y + 46), str(n.get("appPath") or n.get("file") or n.get("url") or "")[:42], fill=_hex_to_rgba("#94a3b8"), font=_load_font(11 * s))

        if n.get("text"):
            fs = int(n.get("fontSize") or 16)
            font = _load_font(fs * s, bold=(n.get("fontWeight") == "bold"))
            tcol = _hex_to_rgba(n.get("textColor") or "#f1f5f9", op)
            if t == "text":
                draw.multiline_text(T(x + 8, y + 8), n["text"], fill=tcol, font=font, spacing=int(fs * 0.35 * s))
            else:
                bbox = draw.multiline_textbbox((0, 0), n["text"], font=font, align="center")
                tw, th = bbox[2] - bbox[0], bbox[3] - bbox[1]
                draw.multiline_text(
                    (x1 + (x2 - x1 - tw) / 2, y1 + (y2 - y1 - th) / 2),
                    n["text"],
                    fill=tcol,
                    font=font,
                    align="center",
                )

    # Edges & arrowheads
    for e in edges:
        res = _edge_points(e, node_map)
        if not res:
            continue
        pts_w, mid = res
        pts = [T(px, py) for px, py in pts_w]
        col = _hex_to_rgba(e.get("color") or "#94a3b8")
        sw = max(1, int(float(e.get("strokeWidth", 2.5)) * s))
        draw.line(pts, fill=col, width=sw, joint="curve")

        def _draw_head(p_from: tuple[float, float], p_to: tuple[float, float]) -> None:
            ang = math.atan2(p_to[1] - p_from[1], p_to[0] - p_from[0])
            size = 11 * s
            a1 = ang + math.pi * 0.82
            a2 = ang - math.pi * 0.82
            tri = [
                p_to,
                (p_to[0] + math.cos(a1) * size, p_to[1] + math.sin(a1) * size),
                (p_to[0] + math.cos(a2) * size, p_to[1] + math.sin(a2) * size),
            ]
            draw.polygon(tri, fill=col)

        head = e.get("arrowHead", "end")
        if head in ("end", "both") and len(pts) >= 2:
            _draw_head(pts[-2], pts[-1])
        if head == "both" and len(pts) >= 2:
            _draw_head(pts[1], pts[0])
        if e.get("label"):
            font = _load_font(12 * s)
            mx, my = T(mid[0], mid[1])
            bb = draw.textbbox((0, 0), e["label"], font=font)
            lw, lh = (bb[2] - bb[0]) + 14 * s, (bb[3] - bb[1]) + 10 * s
            draw.rounded_rectangle([mx - lw / 2, my - lh / 2, mx + lw / 2, my + lh / 2], radius=6 * s, fill=_hex_to_rgba("#161a22"), outline=col, width=s)
            draw.text((mx - (bb[2] - bb[0]) / 2, my - (bb[3] - bb[1]) / 2), e["label"], fill=_hex_to_rgba("#f1f5f9"), font=font)

    # Pen strokes on top
    for st in [k for k in strokes if k.get("tool") != "highlighter"]:
        sx_off = float(st.get("x", 0))
        sy_off = float(st.get("y", 0))
        pts = [T(st["points"][i] + sx_off, st["points"][i + 1] + sy_off) for i in range(0, len(st["points"]) - 1, 2)]
        if len(pts) >= 2:
            draw.line(pts, fill=_hex_to_rgba(st["color"], st.get("opacity", 1.0)), width=max(1, int(st["strokeWidth"] * s)), joint="curve")

    out_p = Path(output_path).expanduser().resolve()
    out_p.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_p, format="PNG")
    return {"output": str(out_p), "format": "png", "width": cw * s, "height": ch * s, "size": out_p.stat().st_size}
