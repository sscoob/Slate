---
name: "cli-anything-slate"
description: >-
  Operate the Slate Windows and macOS desktop digital whiteboard via CLI. Create, inspect,
  edit, arrange, annotate, and export local .canvas boards with 100% Slate V3
  schema fidelity and live auto-reload in the running Slate app.
---

# cli-anything-slate

`cli-anything-slate` lets AI agents create and edit **Slate** digital whiteboard `.canvas` files in the user's Documents/Slate folder with full schema fidelity. Changes appear live in the running Slate window within ~250ms.

## Core Rules for AI Agents

1. **Always pass `--json` before the subcommand** for machine-readable output:
   `cli-anything-slate --json -b "Board Name" <group> <cmd>`
2. **Never hand-guess coordinates** when building multi-node diagrams:
   - Use relative placement flags (`--right-of <id>`, `--below <id>`, `--left-of <id>`, `--above <id>`, `--gap 72`), OR
   - Build everything in one atomic `batch` call with `"as": "alias"` + `"$alias"` refs and finish with `layout auto flowchart-tb|flowchart-lr|mindmap|grid`.
3. **Always verify layout before finishing**: run `cli-anything-slate --json layout check` and fix any reported overlaps or text clips.
4. **Visually inspect complex boards**: run `cli-anything-slate --json export -o preview.png` and inspect the PNG directly.
5. **Palette & Typography (Slate Dark Mode)**:
   - Canvas background: `#0f1115`
   - Card/Shape fills: `#1b1f27` (neutral), `#1e293b` (blue), `#1b2e26` (green), `#312718` (amber), `#311d24` (red), `#271e35` (purple), or `transparent`
   - Accent borders/strokes: `#60a5fa` (blue), `#34d399` (green), `#fbbf24` (amber), `#f87171` (red), `#c084fc` (purple), `#94a3b8` (muted connectors)
   - Text: borderless plain text by default (`text add`), `--card` only when visual grouping is needed; titles `24`–`32`px bold, body `15`–`16`px.

## Command Reference

### `board` — Manage Boards
| Command | Purpose |
|---------|---------|
| `board list` | List all `.canvas` boards in the user's Documents/Slate folder |
| `board create <name>` | Create a new board and set it active |
| `board use <name>` | Switch active board in session |
| `board info [name]` | Structured summary: bounds, counts, nodes, arrows, groups |
| `board rename <old> <new>` | Rename board file |
| `board duplicate <src> [new]` | Copy a board |
| `board delete <name>` | Delete a board |
| `board search <query>` | Search text, labels, file paths, and edge labels across all boards |
| `board open [name]` | Launch Slate desktop app |

### `node` — Query & General Node Operations
| Command | Purpose |
|---------|---------|
| `node list [--type <t>]` | List nodes (optionally filtered by type) |
| `node get <id>` | Full JSON of one node |
| `node move <ids...> [--x X --y Y \| --dx DX --dy DY]` | Move nodes |
| `node resize <id> -w <W> -h <H>` | Resize a node |
| `node style <ids...> [--fill --stroke --stroke-width --dashed/--solid --opacity --text-color]` | Restyle nodes |
| `node delete <ids...>` | Delete nodes/edges/strokes (respects locks) |
| `node duplicate <ids...> [--dx 32 --dy 32]` | Clone items & internal arrows |
| `node copy-to <target_board> <ids...>` | Cross-board copy preserving internal arrows |
| `node lock <ids...>` / `node unlock <ids...>` | Lock or unlock items |
| `node zorder <front\|back\|forward\|backward> <ids...>` | Adjust layer order |

### `text`, `shape`, `arrow`, `draw`, `media`, `group`
| Command | Purpose |
|---------|---------|
| `text add "<txt>" [--card --font-size 16 --font-family sans\|serif\|mono\|hand --bold --italic --color --align --right-of/--below/--gap]` | Add auto-sized plain text (or card) |
| `text edit <id> [--text ... --card/--no-card --font-size ...]` | Update text & styling |
| `shape add <kind> [--text "..." --fill --stroke --dashed --right-of/--below/--gap]` | Shapes: `rect`, `rounded-rect`, `circle`, `triangle`, `diamond`, `pill`, `star`, `callout`, `line` |
| `shape set-text <id> "<txt>"` | Edit centered text inside shape |
| `arrow connect <from> <to> [--from-side auto\|top\|right\|bottom\|left --to-side ... --style straight\|curved\|elbow --dashed --head none\|end\|both --label "..."]` | Edge-snapped connector |
| `arrow add --x1 --y1 --x2 --y2 [...]` | Free-endpoint arrow |
| `arrow reattach <edge_id> [--from --to --from-side --to-side --style --label]` | Update connector |
| `arrow delete <edge_id>` | Delete connector |
| `draw stroke "x1,y1,x2,y2,..." [--tool pen\|highlighter --color --width --opacity]` | Add freehand pen/highlighter stroke |
| `media image <path> [--max-width 460 --right-of/--below]` | Copy into `assets/` and insert aspect-ratioed image |
| `media file <path>` / `media folder <path>` | Insert clickable Local File / Folder Card |
| `group create <ids...>` / `group ungroup <ids...>` / `group list` | Manage groups |

### `layout`, `batch`, `export`, `session`, `settings`
| Command | Purpose |
|---------|---------|
| `layout align <left\|center-h\|right\|top\|center-v\|bottom> <ids...>` | Align unlocked nodes |
| `layout distribute <horizontal\|vertical> <ids...> [--gap <px>]` | Distribute nodes evenly or with fixed gap |
| `layout auto <flowchart-tb\|flowchart-lr\|mindmap\|grid> [--ids id1,id2 --gap 80]` | Zero-overlap auto-layout + updates arrow sides |
| `layout check` | Detect overlapping nodes & clipped text (`ok: true/false`) |
| `batch [-f ops.json]` (or stdin) | Apply JSON operations atomically as one undo step |
| `export -o <path> [--format svg\|png --ids ... --transparent --scale 2]` | Export crisp SVG or high-DPI PNG |
| `session undo` / `session redo` / `session status` / `session history` | 50-level stateful undo/redo |
| `settings get [key]` / `settings set <key> <json_or_str>` | Read/write `settings.json` |

## Practical Recipes

### 1. Build a Complete Flowchart in One Atomic `batch` Call
```bash
cli-anything-slate --json board create "Auth Flow"
cli-anything-slate --json -b "Auth Flow" batch <<'JSON'
[
  {"op": "text", "as": "title", "text": "Authentication Flow", "fontSize": 26, "bold": true, "x": 420, "y": 24},
  {"op": "shape", "as": "start", "shape": "pill", "text": "User Login", "fill": "#1e293b", "stroke": "#38bdf8"},
  {"op": "shape", "as": "check", "shape": "diamond", "text": "Valid Token?", "fill": "#312718", "stroke": "#fbbf24"},
  {"op": "shape", "as": "ok", "shape": "rounded-rect", "text": "Load Workspace", "fill": "#1b2e26", "stroke": "#34d399"},
  {"op": "shape", "as": "err", "shape": "rounded-rect", "text": "Show Error", "fill": "#311d24", "stroke": "#f87171"},
  {"op": "connect", "from": "$start", "to": "$check", "style": "straight"},
  {"op": "connect", "from": "$check", "to": "$ok", "style": "curved", "label": "Yes", "color": "#34d399"},
  {"op": "connect", "from": "$check", "to": "$err", "style": "curved", "label": "No", "color": "#f87171"},
  {"op": "layout", "mode": "flowchart-tb", "ids": ["$start", "$check", "$ok", "$err"], "gap": 76}
]
JSON
cli-anything-slate --json -b "Auth Flow" layout check
cli-anything-slate --json -b "Auth Flow" export -o auth-flow.png
```

### 2. Organize Research with Local File/Folder Cards + Images
```bash
cli-anything-slate --json board create "Project Hub"
cli-anything-slate --json -b "Project Hub" text add "Architecture & Specs" --font-size 24 --bold --x 100 --y 80
cli-anything-slate --json -b "Project Hub" media folder "C:\Projects\MyApp" --x 100 --y 150
cli-anything-slate --json -b "Project Hub" media file "C:\Projects\MyApp\README.md" --right-of <folder_id> --gap 48
cli-anything-slate --json -b "Project Hub" media image "C:\Screenshots\arch.png" --below <folder_id> --gap 48
```

### 3. Annotate an Existing Board Live
```bash
cli-anything-slate --json -b "my paths" board info
cli-anything-slate --json -b "my paths" shape add callout --text "Review bottleneck here" --right-of <node_id> --fill "#312718" --stroke "#fbbf24"
cli-anything-slate --json -b "my paths" arrow connect <callout_id> <node_id> --style curved --dashed --color "#fbbf24"
```
(Running Slate reloads the board automatically within ~250ms.)
