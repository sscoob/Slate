"""CLI-Anything entry point and interactive REPL for Slate."""

from __future__ import annotations

import copy
import json
import os
import shlex
import sys
from pathlib import Path
from typing import Any

import click

from cli_anything.slate import __version__
from cli_anything.slate.core import board as board_mod
from cli_anything.slate.core import export as export_mod
from cli_anything.slate.core import layout as layout_mod
from cli_anything.slate.core import ops as ops_mod
from cli_anything.slate.core.session import SessionManager
from cli_anything.slate.utils.repl_skin import ReplSkin
from cli_anything.slate.utils.slate_backend import get_storage_dir, launch_slate


class SlateContext:
    def __init__(self, as_json: bool = False, board_id: str | None = None, storage_dir: str | None = None):
        self.as_json = as_json
        self.storage_dir = Path(storage_dir).expanduser() if storage_dir else None
        self.session = SessionManager(storage_dir=self.storage_dir)
        self._board_override = board_id

    def resolve_board(self, explicit: str | None = None) -> str:
        bid = explicit or self._board_override or self.session.active_board
        if bid:
            return bid
        boards = board_mod.list_boards(self.storage_dir)
        if not boards:
            created = board_mod.create_board("Untitled Board", self.storage_dir)
            self.session.set_active_board(created["id"])
            return created["id"]
        self.session.set_active_board(boards[0]["id"])
        return boards[0]["id"]

    def mutate(self, board_id: str | None, summary: str, fn) -> Any:
        bid = self.resolve_board(board_id)
        doc = board_mod.load_board(bid, self.storage_dir)
        before = copy.deepcopy(doc)
        result = fn(doc)
        board_mod.save_board(bid, doc, self.storage_dir)
        self.session.record_mutation(bid, before, summary)
        return result

    def emit(self, data: Any, human: str | None = None) -> None:
        if self.as_json:
            click.echo(json.dumps(data, indent=2, ensure_ascii=False))
        elif human is not None:
            click.echo(human)
        else:
            click.echo(json.dumps(data, indent=2, ensure_ascii=False))


def _parse_ids(raw: str | tuple[str, ...]) -> list[str]:
    if isinstance(raw, str):
        return [s.strip() for s in raw.split(",") if s.strip()]
    out: list[str] = []
    for item in raw:
        out.extend(s.strip() for s in item.split(",") if s.strip())
    return out


def _parse_points(raw: str) -> list[float]:
    cleaned = raw.replace(";", ",").replace(" ", ",")
    vals = [float(v) for v in cleaned.split(",") if v.strip()]
    return vals


@click.group(invoke_without_command=True)
@click.option("--json", "as_json", is_flag=True, help="Output structured JSON for agents.")
@click.option("-b", "--board", "board_id", default=None, help="Target board name (defaults to active board).")
@click.option("--storage-dir", default=None, help="Override Slate storage directory.")
@click.version_option(__version__, prog_name="cli-anything-slate")
@click.pass_context
def cli(ctx: click.Context, as_json: bool, board_id: str | None, storage_dir: str | None) -> None:
    """CLI-Anything agent harness for the Slate desktop whiteboard."""
    ctx.obj = SlateContext(as_json=as_json, board_id=board_id, storage_dir=storage_dir)
    if ctx.invoked_subcommand is None:
        ctx.invoke(repl)


# ── REPL ────────────────────────────────────────────────────────────────


@cli.command("repl")
@click.pass_obj
def repl(sctx: SlateContext) -> None:
    """Start interactive Slate REPL session."""
    skin = ReplSkin("slate", version=__version__)
    skin.print_banner()
    pt_session = skin.create_prompt_session()
    commands_help = {
        "board list|create|use|info|rename|duplicate|delete|search|open": "Manage Slate boards",
        "node list|get|move|resize|style|delete|duplicate|copy-to|lock|unlock|zorder": "Query and edit nodes",
        "text add|edit": "Create and edit plain text or cards",
        "shape add|set-text": "Create shapes (rect, diamond, circle, star, etc.)",
        "arrow connect|add|reattach|delete": "Edge-snapped arrows and connectors",
        "draw stroke": "Add pen or highlighter strokes",
        "media image|file|folder": "Insert images and local file/folder cards",
        "group create|ungroup|list": "Group and ungroup elements",
        "layout align|distribute|auto|check": "Spatial arrangement and overlap check",
        "batch": "Apply JSON batch of ops atomically",
        "export": "Export board/selection to SVG or PNG",
        "session undo|redo|history|status": "Undo/redo and session status",
        "settings get|set": "Read or update Slate settings.json",
        "quit / exit": "Exit REPL",
    }
    while True:
        try:
            active = sctx.session.active_board or ""
            line = skin.get_input(pt_session, project_name=active)
        except (EOFError, KeyboardInterrupt):
            skin.print_goodbye()
            break
        trimmed = line.strip()
        if not trimmed:
            continue
        if trimmed in ("exit", "quit", "q"):
            skin.print_goodbye()
            break
        if trimmed in ("help", "?"):
            skin.help(commands_help)
            continue
        try:
            args = shlex.split(trimmed, posix=(os.name != "nt"))
            prefix: list[str] = []
            if sctx.as_json and "--json" not in args:
                prefix.append("--json")
            if sctx.storage_dir and "--storage-dir" not in args:
                prefix.extend(["--storage-dir", str(sctx.storage_dir)])
            if sctx._board_override and "--board" not in args and "-b" not in args:
                prefix.extend(["--board", sctx._board_override])
            cli.main(args=[*prefix, *args], prog_name="cli-anything-slate", standalone_mode=False)
            sctx.session = SessionManager(storage_dir=sctx.storage_dir)
        except SystemExit:
            sctx.session = SessionManager(storage_dir=sctx.storage_dir)
        except Exception as exc:
            skin.error(str(exc))


# ── BOARD GROUP ─────────────────────────────────────────────────────────


@cli.group("board")
def board_group() -> None:
    """Manage local Slate .canvas boards."""


@board_group.command("list")
@click.pass_obj
def board_list_cmd(sctx: SlateContext) -> None:
    boards = board_mod.list_boards(sctx.storage_dir)
    lines = [f"  {b['name']}  ({b['size']} bytes)" for b in boards] or ["  (no boards)"]
    sctx.emit({"boards": boards, "storageDir": str(get_storage_dir(sctx.storage_dir))}, "\n".join(lines))


@board_group.command("create")
@click.argument("name")
@click.pass_obj
def board_create_cmd(sctx: SlateContext, name: str) -> None:
    created = board_mod.create_board(name, sctx.storage_dir)
    sctx.session.set_active_board(created["id"])
    sctx.emit(created, f"Created board '{created['id']}' at {created['path']}")


@board_group.command("use")
@click.argument("name")
@click.pass_obj
def board_use_cmd(sctx: SlateContext, name: str) -> None:
    board_mod.load_board(name, sctx.storage_dir)
    sctx.session.set_active_board(name)
    sctx.emit({"activeBoard": name}, f"Active board set to '{name}'")


@board_group.command("info")
@click.argument("name", required=False)
@click.pass_obj
def board_info_cmd(sctx: SlateContext, name: str | None) -> None:
    bid = sctx.resolve_board(name)
    info = board_mod.board_info(bid, sctx.storage_dir)
    c = info["counts"]
    human = (
        f"Board: {info['id']}\n"
        f"Path:  {info['path']}\n"
        f"Items: {c['nodes']} nodes, {c['edges']} arrows, {c['strokes']} strokes, {c['groups']} groups\n"
        f"Bounds: {info['bounds']}"
    )
    sctx.emit(info, human)


@board_group.command("rename")
@click.argument("old_name")
@click.argument("new_name")
@click.pass_obj
def board_rename_cmd(sctx: SlateContext, old_name: str, new_name: str) -> None:
    res = board_mod.rename_board(old_name, new_name, sctx.storage_dir)
    sctx.session.remap_board(old_name, res["id"])
    sctx.emit(res, f"Renamed '{old_name}' -> '{res['id']}'")


@board_group.command("duplicate")
@click.argument("source_name")
@click.argument("new_name", required=False)
@click.pass_obj
def board_duplicate_cmd(sctx: SlateContext, source_name: str, new_name: str | None) -> None:
    res = board_mod.duplicate_board(source_name, new_name, sctx.storage_dir)
    sctx.emit(res, f"Duplicated '{source_name}' -> '{res['id']}'")


@board_group.command("delete")
@click.argument("name")
@click.pass_obj
def board_delete_cmd(sctx: SlateContext, name: str) -> None:
    res = board_mod.delete_board(name, sctx.storage_dir)
    if sctx.session.active_board == name:
        sctx.session.set_active_board(None)
    sctx.emit(res, f"Deleted board '{name}'")


@board_group.command("search")
@click.argument("query")
@click.pass_obj
def board_search_cmd(sctx: SlateContext, query: str) -> None:
    hits = board_mod.search_boards(query, sctx.storage_dir)
    human = "\n".join(f"  [{h['boardName']}] {h['snippet']}" for h in hits) or "  No matches."
    sctx.emit({"query": query, "hits": hits}, human)


@board_group.command("open")
@click.argument("name", required=False)
@click.pass_obj
def board_open_cmd(sctx: SlateContext, name: str | None) -> None:
    if name:
        board_mod.load_board(name, sctx.storage_dir)
        sctx.session.set_active_board(name)
    res = launch_slate()
    sctx.emit(res, f"Launched Slate ({res['executable']})")


# ── NODE GROUP ──────────────────────────────────────────────────────────


@cli.group("node")
def node_group() -> None:
    """Query and manipulate nodes on the active board."""


@node_group.command("list")
@click.option("--type", "node_type", default=None, help="Filter by node type.")
@click.pass_obj
def node_list_cmd(sctx: SlateContext, node_type: str | None) -> None:
    bid = sctx.resolve_board()
    doc = board_mod.load_board(bid, sctx.storage_dir)
    nodes = doc["nodes"]
    if node_type:
        nodes = [n for n in nodes if n.get("type") == node_type]
    human = "\n".join(
        f"  {n['id']}  [{n['type']}]  ({n['x']},{n['y']} {n['width']}x{n['height']})  {(n.get('text') or n.get('label') or '')[:40]}"
        for n in nodes
    ) or "  (no nodes)"
    sctx.emit({"board": bid, "nodes": nodes}, human)


@node_group.command("get")
@click.argument("node_id")
@click.pass_obj
def node_get_cmd(sctx: SlateContext, node_id: str) -> None:
    bid = sctx.resolve_board()
    doc = board_mod.load_board(bid, sctx.storage_dir)
    n = ops_mod.find_node(doc, node_id)
    sctx.emit(n)


@node_group.command("move")
@click.argument("ids", nargs=-1, required=True)
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--dx", type=float, default=0.0)
@click.option("--dy", type=float, default=0.0)
@click.pass_obj
def node_move_cmd(sctx: SlateContext, ids: tuple[str, ...], x: float | None, y: float | None, dx: float, dy: float) -> None:
    id_list = _parse_ids(ids)
    moved = sctx.mutate(None, f"move {len(id_list)} node(s)", lambda d: ops_mod.move_nodes(d, id_list, x=x, y=y, dx=dx, dy=dy))
    sctx.emit({"moved": moved}, f"Moved {len(moved)} node(s)")


@node_group.command("resize")
@click.argument("node_id")
@click.option("--width", "-w", type=int, required=True)
@click.option("--height", "-h", type=int, required=True)
@click.pass_obj
def node_resize_cmd(sctx: SlateContext, node_id: str, width: int, height: int) -> None:
    res = sctx.mutate(None, f"resize {node_id}", lambda d: ops_mod.resize_node(d, node_id, width, height))
    sctx.emit(res, f"Resized {node_id} to {res['width']}x{res['height']}")


@node_group.command("style")
@click.argument("ids", nargs=-1, required=True)
@click.option("--fill", default=None)
@click.option("--stroke", default=None)
@click.option("--stroke-width", type=int, default=None)
@click.option("--dashed/--solid", default=None)
@click.option("--opacity", type=float, default=None)
@click.option("--text-color", default=None)
@click.pass_obj
def node_style_cmd(
    sctx: SlateContext,
    ids: tuple[str, ...],
    fill: str | None,
    stroke: str | None,
    stroke_width: int | None,
    dashed: bool | None,
    opacity: float | None,
    text_color: str | None,
) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(
        None,
        f"style {len(id_list)} node(s)",
        lambda d: ops_mod.style_nodes(
            d, id_list, fill=fill, stroke=stroke, stroke_width=stroke_width, dashed=dashed, opacity=opacity, text_color=text_color
        ),
    )
    sctx.emit({"styled": res}, f"Styled {len(res)} node(s)")


@node_group.command("delete")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def node_delete_cmd(sctx: SlateContext, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"delete {len(id_list)} item(s)", lambda d: ops_mod.delete_items(d, id_list))
    sctx.emit(res, f"Deleted {res['nodesDeleted']} node(s), {res['edgesDeleted']} arrow(s), {res['strokesDeleted']} stroke(s)")


@node_group.command("duplicate")
@click.argument("ids", nargs=-1, required=True)
@click.option("--dx", type=int, default=32)
@click.option("--dy", type=int, default=32)
@click.pass_obj
def node_duplicate_cmd(sctx: SlateContext, ids: tuple[str, ...], dx: int, dy: int) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"duplicate {len(id_list)} item(s)", lambda d: ops_mod.duplicate_items(d, id_list, dx=dx, dy=dy))
    sctx.emit(res, f"Duplicated {len(res['newNodeIds'])} node(s), {len(res['newEdgeIds'])} arrow(s)")


@node_group.command("copy-to")
@click.argument("target_board")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def node_copy_to_cmd(sctx: SlateContext, target_board: str, ids: tuple[str, ...]) -> None:
    bid = sctx.resolve_board()
    src_doc = board_mod.load_board(bid, sctx.storage_dir)
    before_target = board_mod.load_board(target_board, sctx.storage_dir)
    res = ops_mod.copy_to_board(src_doc, _parse_ids(ids), target_board, sctx.storage_dir)
    sctx.session.record_mutation(target_board, before_target, f"copy {len(res['newNodeIds'])} item(s) from '{bid}'")
    sctx.emit(res, f"Copied {len(res['newNodeIds'])} node(s) to '{target_board}'")


@node_group.command("lock")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def node_lock_cmd(sctx: SlateContext, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"lock {len(id_list)} item(s)", lambda d: ops_mod.set_lock(d, id_list, True))
    sctx.emit({"locked": res}, f"Locked {len(res)} item(s)")


@node_group.command("unlock")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def node_unlock_cmd(sctx: SlateContext, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"unlock {len(id_list)} item(s)", lambda d: ops_mod.set_lock(d, id_list, False))
    sctx.emit({"unlocked": res}, f"Unlocked {len(res)} item(s)")


@node_group.command("zorder")
@click.argument("action", type=click.Choice(["front", "back", "forward", "backward"]))
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def node_zorder_cmd(sctx: SlateContext, action: str, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"zorder {action}", lambda d: ops_mod.zorder_nodes(d, id_list, action))
    sctx.emit({"action": action, "nodes": res}, f"Moved {len(res)} node(s) {action}")


# ── TEXT GROUP ──────────────────────────────────────────────────────────


@cli.group("text")
def text_group() -> None:
    """Create and edit plain text or card notes."""


@text_group.command("add")
@click.argument("content")
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--width", type=int, default=None)
@click.option("--height", type=int, default=None)
@click.option("--right-of", default=None)
@click.option("--left-of", default=None)
@click.option("--above", default=None)
@click.option("--below", default=None)
@click.option("--gap", type=int, default=64)
@click.option("--card", is_flag=True, help="Add dark card background behind text.")
@click.option("--bg-color", default="#1b1f27")
@click.option("--color", "text_color", default="#f1f5f9")
@click.option("--font-size", type=int, default=16)
@click.option("--font-family", type=click.Choice(["sans", "serif", "mono", "hand"]), default="sans")
@click.option("--bold", is_flag=True)
@click.option("--italic", is_flag=True)
@click.option("--align", type=click.Choice(["left", "center", "right"]), default="left")
@click.pass_obj
def text_add_cmd(sctx: SlateContext, content: str, **kw: Any) -> None:
    node = sctx.mutate(None, f"add text '{content[:24]}'", lambda d: ops_mod.add_text(d, content, **kw))
    sctx.emit(node, f"Added text {node['id']} at ({node['x']},{node['y']}) {node['width']}x{node['height']}")


@text_group.command("edit")
@click.argument("node_id")
@click.option("--text", default=None)
@click.option("--card/--no-card", default=None)
@click.option("--font-size", type=int, default=None)
@click.option("--font-family", type=click.Choice(["sans", "serif", "mono", "hand"]), default=None)
@click.option("--color", "text_color", default=None)
@click.option("--bold/--no-bold", default=None)
@click.option("--italic/--no-italic", default=None)
@click.option("--align", type=click.Choice(["left", "center", "right"]), default=None)
@click.pass_obj
def text_edit_cmd(sctx: SlateContext, node_id: str, text: str | None, **kw: Any) -> None:
    node = sctx.mutate(None, f"edit text {node_id}", lambda d: ops_mod.edit_text(d, node_id, text, **kw))
    sctx.emit(node, f"Updated text {node['id']}")


# ── SHAPE GROUP ─────────────────────────────────────────────────────────


@cli.group("shape")
def shape_group() -> None:
    """Create and edit Slate V3 shapes."""


@shape_group.command("add")
@click.argument("kind", type=click.Choice(sorted(ops_mod.VALID_SHAPES)))
@click.option("--text", default="", help="Optional centered text inside shape.")
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--width", type=int, default=None)
@click.option("--height", type=int, default=None)
@click.option("--right-of", default=None)
@click.option("--left-of", default=None)
@click.option("--above", default=None)
@click.option("--below", default=None)
@click.option("--gap", type=int, default=64)
@click.option("--fill", default="#1b1f27")
@click.option("--stroke", default="#60a5fa")
@click.option("--stroke-width", type=int, default=2)
@click.option("--dashed", is_flag=True)
@click.option("--opacity", type=float, default=1.0)
@click.option("--font-size", type=int, default=15)
@click.option("--text-color", default="#f1f5f9")
@click.pass_obj
def shape_add_cmd(sctx: SlateContext, kind: str, **kw: Any) -> None:
    node = sctx.mutate(None, f"add {kind}", lambda d: ops_mod.add_shape(d, kind, **kw))
    sctx.emit(node, f"Added {kind} {node['id']} at ({node['x']},{node['y']}) {node['width']}x{node['height']}")


@shape_group.command("set-text")
@click.argument("node_id")
@click.argument("text")
@click.pass_obj
def shape_set_text_cmd(sctx: SlateContext, node_id: str, text: str) -> None:
    node = sctx.mutate(None, f"set text on {node_id}", lambda d: ops_mod.edit_text(d, node_id, text, auto_fit=False))
    sctx.emit(node, f"Updated text on {node['id']}")


# ── ARROW GROUP ─────────────────────────────────────────────────────────


@cli.group("arrow")
def arrow_group() -> None:
    """Create and manage edge-snapped arrows and connectors."""


@arrow_group.command("connect")
@click.argument("from_node")
@click.argument("to_node")
@click.option("--from-side", type=click.Choice(["auto", "top", "right", "bottom", "left"]), default="auto")
@click.option("--to-side", type=click.Choice(["auto", "top", "right", "bottom", "left"]), default="auto")
@click.option("--style", "line_style", type=click.Choice(["straight", "curved", "elbow"]), default="straight")
@click.option("--color", default="#94a3b8")
@click.option("--stroke-width", type=float, default=2.5)
@click.option("--dashed", is_flag=True)
@click.option("--head", "arrow_head", type=click.Choice(["none", "end", "both"]), default="end")
@click.option("--label", default=None)
@click.pass_obj
def arrow_connect_cmd(sctx: SlateContext, from_node: str, to_node: str, **kw: Any) -> None:
    edge = sctx.mutate(None, f"connect {from_node} -> {to_node}", lambda d: ops_mod.connect_nodes(d, from_node, to_node, **kw))
    sctx.emit(edge, f"Connected {from_node} -> {to_node} ({edge['id']})")


@arrow_group.command("add")
@click.option("--x1", type=float, required=True)
@click.option("--y1", type=float, required=True)
@click.option("--x2", type=float, required=True)
@click.option("--y2", type=float, required=True)
@click.option("--style", "line_style", type=click.Choice(["straight", "curved", "elbow"]), default="straight")
@click.option("--color", default="#94a3b8")
@click.option("--stroke-width", type=float, default=2.5)
@click.option("--dashed", is_flag=True)
@click.option("--head", "arrow_head", type=click.Choice(["none", "end", "both"]), default="end")
@click.option("--label", default=None)
@click.pass_obj
def arrow_add_cmd(sctx: SlateContext, x1: float, y1: float, x2: float, y2: float, **kw: Any) -> None:
    edge = sctx.mutate(None, "add free arrow", lambda d: ops_mod.add_free_arrow(d, x1, y1, x2, y2, **kw))
    sctx.emit(edge, f"Added arrow {edge['id']}")


@arrow_group.command("reattach")
@click.argument("edge_id")
@click.option("--from", "from_node", default=None)
@click.option("--to", "to_node", default=None)
@click.option("--from-side", type=click.Choice(["auto", "top", "right", "bottom", "left"]), default=None)
@click.option("--to-side", type=click.Choice(["auto", "top", "right", "bottom", "left"]), default=None)
@click.option("--style", "line_style", type=click.Choice(["straight", "curved", "elbow"]), default=None)
@click.option("--label", default=None)
@click.pass_obj
def arrow_reattach_cmd(sctx: SlateContext, edge_id: str, **kw: Any) -> None:
    edge = sctx.mutate(None, f"reattach {edge_id}", lambda d: ops_mod.reattach_arrow(d, edge_id, **kw))
    sctx.emit(edge, f"Updated arrow {edge['id']}")


@arrow_group.command("delete")
@click.argument("edge_id")
@click.pass_obj
def arrow_delete_cmd(sctx: SlateContext, edge_id: str) -> None:
    res = sctx.mutate(None, f"delete arrow {edge_id}", lambda d: ops_mod.delete_items(d, [edge_id]))
    sctx.emit(res, f"Deleted {res['edgesDeleted']} arrow(s)")


# ── DRAW GROUP ──────────────────────────────────────────────────────────


@cli.group("draw")
def draw_group() -> None:
    """Add pen or highlighter freehand strokes."""


@draw_group.command("stroke")
@click.argument("points")
@click.option("--tool", type=click.Choice(["pen", "highlighter"]), default="pen")
@click.option("--color", default=None)
@click.option("--width", "stroke_width", type=float, default=None)
@click.option("--opacity", type=float, default=None)
@click.pass_obj
def draw_stroke_cmd(sctx: SlateContext, points: str, tool: str, color: str | None, stroke_width: float | None, opacity: float | None) -> None:
    pts = _parse_points(points)
    st = sctx.mutate(
        None,
        f"draw {tool} stroke",
        lambda d: ops_mod.add_stroke(d, pts, tool=tool, color=color, stroke_width=stroke_width, opacity=opacity),
    )
    sctx.emit(st, f"Added {tool} stroke {st['id']} ({len(pts)//2} pts)")


# ── MEDIA GROUP ─────────────────────────────────────────────────────────


@cli.group("media")
def media_group() -> None:
    """Insert images and local file/folder cards."""


@media_group.command("image")
@click.argument("path")
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--max-width", type=int, default=460)
@click.option("--right-of", default=None)
@click.option("--left-of", default=None)
@click.option("--above", default=None)
@click.option("--below", default=None)
@click.option("--gap", type=int, default=64)
@click.pass_obj
def media_image_cmd(sctx: SlateContext, path: str, **kw: Any) -> None:
    node = sctx.mutate(None, f"add image {Path(path).name}", lambda d: ops_mod.add_image(d, path, storage_dir=sctx.storage_dir, **kw))
    sctx.emit(node, f"Inserted image {node['id']} ({node['width']}x{node['height']}) -> {node['file']}")


@media_group.command("file")
@click.argument("path")
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--right-of", default=None)
@click.option("--left-of", default=None)
@click.option("--above", default=None)
@click.option("--below", default=None)
@click.option("--gap", type=int, default=64)
@click.pass_obj
def media_file_cmd(sctx: SlateContext, path: str, **kw: Any) -> None:
    resolved = Path(path).expanduser()
    actual_is_dir = resolved.is_dir() if resolved.exists() else False
    node = sctx.mutate(None, f"add file card {resolved.name}", lambda d: ops_mod.add_local_card(d, path, is_dir=actual_is_dir, **kw))
    sctx.emit(node, f"Inserted file card {node['id']} -> {node['file']}")


@media_group.command("folder")
@click.argument("path")
@click.option("--x", type=float, default=None)
@click.option("--y", type=float, default=None)
@click.option("--right-of", default=None)
@click.option("--left-of", default=None)
@click.option("--above", default=None)
@click.option("--below", default=None)
@click.option("--gap", type=int, default=64)
@click.pass_obj
def media_folder_cmd(sctx: SlateContext, path: str, **kw: Any) -> None:
    resolved = Path(path).expanduser()
    actual_is_dir = resolved.is_dir() if resolved.exists() else True
    node = sctx.mutate(None, f"add folder card {resolved.name}", lambda d: ops_mod.add_local_card(d, path, is_dir=actual_is_dir, **kw))
    sctx.emit(node, f"Inserted folder card {node['id']} -> {node['file']}")


# ── GROUP COMMANDS ──────────────────────────────────────────────────────


@cli.group("group")
def group_group() -> None:
    """Group and ungroup elements."""


@group_group.command("create")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def group_create_cmd(sctx: SlateContext, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"group {len(id_list)} item(s)", lambda d: ops_mod.create_group(d, id_list))
    sctx.emit(res, f"Created group {res['groupId']} ({len(res['members'])} items)")


@group_group.command("ungroup")
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def group_ungroup_cmd(sctx: SlateContext, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    count = sctx.mutate(None, "ungroup", lambda d: ops_mod.ungroup(d, id_list))
    sctx.emit({"ungrouped": count}, f"Ungrouped {count} item(s)")


@group_group.command("list")
@click.pass_obj
def group_list_cmd(sctx: SlateContext) -> None:
    bid = sctx.resolve_board()
    doc = board_mod.load_board(bid, sctx.storage_dir)
    groups = ops_mod.list_groups(doc)
    human = "\n".join(f"  {g['groupId']}: {', '.join(g['members'])}" for g in groups) or "  (no groups)"
    sctx.emit({"groups": groups}, human)


# ── LAYOUT GROUP ────────────────────────────────────────────────────────


@cli.group("layout")
def layout_group() -> None:
    """Align, distribute, auto-layout, and check overlaps/clipping."""


@layout_group.command("align")
@click.argument("mode", type=click.Choice(["left", "center-h", "right", "top", "center-v", "bottom"]))
@click.argument("ids", nargs=-1, required=True)
@click.pass_obj
def layout_align_cmd(sctx: SlateContext, mode: str, ids: tuple[str, ...]) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"align {mode}", lambda d: layout_mod.align_nodes(d, id_list, mode))
    sctx.emit({"mode": mode, "aligned": res}, f"Aligned {len(res)} node(s) ({mode})")


@layout_group.command("distribute")
@click.argument("axis", type=click.Choice(["horizontal", "vertical"]))
@click.argument("ids", nargs=-1, required=True)
@click.option("--gap", type=int, default=None)
@click.pass_obj
def layout_distribute_cmd(sctx: SlateContext, axis: str, ids: tuple[str, ...], gap: int | None) -> None:
    id_list = _parse_ids(ids)
    res = sctx.mutate(None, f"distribute {axis}", lambda d: layout_mod.distribute_nodes(d, id_list, axis, gap=gap))
    sctx.emit({"axis": axis, "distributed": res}, f"Distributed {len(res)} node(s) ({axis})")


@layout_group.command("auto")
@click.argument("mode", type=click.Choice(["flowchart-tb", "flowchart-lr", "mindmap", "grid"]))
@click.option("--ids", default=None, help="Comma-separated node IDs (default: whole board).")
@click.option("--gap", type=int, default=80)
@click.pass_obj
def layout_auto_cmd(sctx: SlateContext, mode: str, ids: str | None, gap: int) -> None:
    id_list = _parse_ids(ids) if ids else None
    res = sctx.mutate(None, f"auto layout {mode}", lambda d: layout_mod.auto_layout(d, mode, ids=id_list, gap=gap))
    sctx.emit(res, f"Arranged {res['arranged']} node(s) with {mode}")


@layout_group.command("check")
@click.pass_obj
def layout_check_cmd(sctx: SlateContext) -> None:
    bid = sctx.resolve_board()
    doc = board_mod.load_board(bid, sctx.storage_dir)
    res = layout_mod.check_layout(doc)
    human = (
        "Layout OK (0 overlaps, 0 text clips)"
        if res["ok"]
        else f"Layout warnings: {res['overlapCount']} overlap(s), {res['clipCount']} text clip(s)"
    )
    sctx.emit(res, human)


# ── BATCH & EXPORT ──────────────────────────────────────────────────────


@cli.command("batch")
@click.option("-f", "--file", "json_file", default=None, help="Path to JSON batch file (reads stdin if omitted).")
@click.pass_obj
def batch_cmd(sctx: SlateContext, json_file: str | None) -> None:
    """Apply a JSON list of operations atomically as one undoable step."""
    raw = Path(json_file).read_text(encoding="utf-8") if json_file else sys.stdin.read()
    parsed = json.loads(raw)
    operations = parsed["operations"] if isinstance(parsed, dict) and "operations" in parsed else parsed
    if not isinstance(operations, list):
        raise click.ClickException("Batch input must be a JSON array or {'operations': [...]}")
    res = sctx.mutate(
        None,
        f"batch ({len(operations)} ops)",
        lambda d: ops_mod.apply_batch(d, operations, storage_dir=sctx.storage_dir),
    )
    sctx.emit(res, f"Applied {res['count']} batch operation(s)")


@cli.command("export")
@click.option("-o", "--output", required=True, help="Output file path (.svg or .png).")
@click.option("--format", "fmt", type=click.Choice(["svg", "png"]), default=None)
@click.option("--ids", default=None, help="Comma-separated node IDs to export.")
@click.option("--transparent", is_flag=True, help="Export with transparent background.")
@click.option("--bg", "bg_color", default="#0f1115")
@click.option("--scale", type=int, default=2, help="PNG supersampling scale (1-3).")
@click.pass_obj
def export_cmd(
    sctx: SlateContext,
    output: str,
    fmt: str | None,
    ids: str | None,
    transparent: bool,
    bg_color: str,
    scale: int,
) -> None:
    """Export active board (or subset) to crisp SVG or PNG."""
    bid = sctx.resolve_board()
    doc = board_mod.load_board(bid, sctx.storage_dir)
    chosen = fmt or ("svg" if output.lower().endswith(".svg") else "png")
    id_list = _parse_ids(ids) if ids else None
    if chosen == "svg":
        res = export_mod.export_svg(
            doc, output, ids=id_list, transparent=transparent, bg_color=bg_color, storage_dir=sctx.storage_dir
        )
    else:
        res = export_mod.export_png(
            doc, output, ids=id_list, transparent=transparent, bg_color=bg_color, scale=scale, storage_dir=sctx.storage_dir
        )
    sctx.emit(res, f"Exported {res['format'].upper()} -> {res['output']} ({res['width']}x{res['height']}, {res['size']} bytes)")


# ── SESSION & SETTINGS ──────────────────────────────────────────────────


@cli.group("session")
def session_group() -> None:
    """Undo, redo, history, and session status."""


@session_group.command("undo")
@click.pass_obj
def session_undo_cmd(sctx: SlateContext) -> None:
    res = sctx.session.undo()
    sctx.emit(res, f"Undid '{res['undone']}' on '{res['board']}'")


@session_group.command("redo")
@click.pass_obj
def session_redo_cmd(sctx: SlateContext) -> None:
    res = sctx.session.redo()
    sctx.emit(res, f"Redid '{res['redone']}' on '{res['board']}'")


@session_group.command("status")
@click.pass_obj
def session_status_cmd(sctx: SlateContext) -> None:
    st = sctx.session.status()
    sctx.emit(st, f"Board: {st['activeBoard']} | Undo: {st['undoDepth']} | Redo: {st['redoDepth']}")


@session_group.command("history")
@click.option("--limit", type=int, default=20)
@click.pass_obj
def session_history_cmd(sctx: SlateContext, limit: int) -> None:
    hist = sctx.session.history(limit)
    human = "\n".join(f"  [{h['board']}] {h['action']}" for h in hist) or "  (empty)"
    sctx.emit({"history": hist}, human)


@cli.group("settings")
def settings_group() -> None:
    """Read or update Slate settings.json."""


@settings_group.command("get")
@click.argument("key", required=False)
@click.pass_obj
def settings_get_cmd(sctx: SlateContext, key: str | None) -> None:
    data = board_mod.load_settings(sctx.storage_dir)
    val = data.get(key) if key else data
    sctx.emit({key: val} if key else data)


@settings_group.command("set")
@click.argument("key")
@click.argument("value")
@click.pass_obj
def settings_set_cmd(sctx: SlateContext, key: str, value: str) -> None:
    data = board_mod.load_settings(sctx.storage_dir)
    try:
        parsed = json.loads(value)
    except Exception:
        parsed = value
    data[key] = parsed
    path = board_mod.save_settings(data, sctx.storage_dir)
    sctx.emit({"key": key, "value": parsed, "path": str(path)}, f"Updated settings.{key} = {parsed!r}")


def main() -> None:
    cli()


if __name__ == "__main__":
    main()
