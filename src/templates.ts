import { STICKY_THEMES } from './geometry.ts';
import type { CanvasEdge, CanvasNode } from './types';

export type BoardTemplateId = 'flowchart' | 'kanban' | 'mindmap' | 'slides' | 'pros-cons';

export interface BoardTemplateMeta {
  id: BoardTemplateId;
  label: string;
  subtitle: string;
}

export const BOARD_TEMPLATES: BoardTemplateMeta[] = [
  { id: 'flowchart', label: 'Flowchart', subtitle: '4 connected steps' },
  { id: 'kanban', label: 'Kanban Sprint', subtitle: '3 columns + checklists' },
  { id: 'mindmap', label: 'Mind Map', subtitle: 'Hub + 4 curved branches' },
  { id: 'slides', label: 'Slide Deck', subtitle: '3 frames · press F5 to present' },
  { id: 'pros-cons', label: 'Pros & Cons', subtitle: '2 columns + checklist + verdict' },
];

export interface GeneratedTemplate {
  nodes: CanvasNode[];
  edges: CanvasEdge[];
  label: string;
}

/**
 * Generates a clean, centered starter layout ready to insert as a single undoable step.
 * Follows Slate's monochrome + single accent palette so boards look sharp out of the box.
 */
export function buildBoardTemplate(
  id: BoardTemplateId,
  center: { x: number; y: number },
  accentColor: string,
  makeId: (prefix: string) => string,
): GeneratedTemplate {
  const cx = Math.round(center.x);
  const cy = Math.round(center.y);
  const accent = accentColor || '#38bdf8';

  if (id === 'flowchart') {
    const n1 = makeId('shape');
    const n2 = makeId('shape');
    const n3 = makeId('shape');
    const n4 = makeId('shape');
    const nodes: CanvasNode[] = [
      {
        id: n1,
        type: 'pill',
        x: cx - 420,
        y: cy - 34,
        width: 150,
        height: 68,
        color: '#1b1f27',
        strokeColor: accent,
        strokeWidth: 2,
        text: 'Start',
        fontSize: 16,
        fontWeight: 'bold',
        textColor: '#f1f5f9',
      },
      {
        id: n2,
        type: 'rounded-rect',
        x: cx - 200,
        y: cy - 42,
        width: 170,
        height: 84,
        color: '#1b1f27',
        strokeColor: '#94a3b8',
        strokeWidth: 2,
        text: 'Build & Test',
        fontSize: 15,
        textColor: '#f1f5f9',
      },
      {
        id: n3,
        type: 'diamond',
        x: cx + 40,
        y: cy - 58,
        width: 140,
        height: 116,
        color: '#1b1f27',
        strokeColor: accent,
        strokeWidth: 2,
        text: 'Ready?',
        fontSize: 15,
        fontWeight: 'bold',
        textColor: '#f1f5f9',
      },
      {
        id: n4,
        type: 'pill',
        x: cx + 286,
        y: cy - 34,
        width: 160,
        height: 68,
        color: '#1b2e26',
        strokeColor: '#34d399',
        strokeWidth: 2,
        text: 'Ship It',
        fontSize: 16,
        fontWeight: 'bold',
        textColor: '#f1f5f9',
      },
    ];
    const edges: CanvasEdge[] = [
      {
        id: makeId('edge'),
        fromNode: n1,
        fromSide: 'right',
        toNode: n2,
        toSide: 'left',
        color: '#94a3b8',
        strokeWidth: 2,
        lineStyle: 'straight',
        arrowHead: 'end',
      },
      {
        id: makeId('edge'),
        fromNode: n2,
        fromSide: 'right',
        toNode: n3,
        toSide: 'left',
        color: '#94a3b8',
        strokeWidth: 2,
        lineStyle: 'straight',
        arrowHead: 'end',
      },
      {
        id: makeId('edge'),
        fromNode: n3,
        fromSide: 'right',
        toNode: n4,
        toSide: 'left',
        color: accent,
        strokeWidth: 2,
        lineStyle: 'straight',
        arrowHead: 'end',
        label: 'Yes',
      },
      {
        id: makeId('edge'),
        fromNode: n3,
        fromSide: 'bottom',
        toNode: n2,
        toSide: 'bottom',
        color: '#64748b',
        strokeWidth: 2,
        strokeStyle: 'dashed',
        lineStyle: 'curved',
        bendOffset: [0, 74],
        arrowHead: 'end',
        label: 'Iterate',
      },
    ];
    return { nodes, edges, label: 'Flowchart' };
  }

  if (id === 'kanban') {
    const colW = 280;
    const colH = 380;
    const gap = 36;
    const startX = cx - Math.round((colW * 3 + gap * 2) / 2);
    const startY = cy - Math.round(colH / 2);
    const [amberTheme, skyTheme, mintTheme] = STICKY_THEMES;
    const cols = [
      {
        title: 'To Do',
        stroke: '#94a3b8',
        note: '☐ Scope next feature\n☐ Sketch layout\n☐ Write tests',
        fill: amberTheme.color,
        noteStroke: amberTheme.strokeColor,
        textCol: amberTheme.textColor,
      },
      {
        title: 'In Progress',
        stroke: accent,
        note: '☐ Implement core\n☐ Verify edge cases',
        fill: skyTheme.color,
        noteStroke: skyTheme.strokeColor,
        textCol: skyTheme.textColor,
      },
      {
        title: 'Done',
        stroke: mintTheme.strokeColor,
        note: '☑ Shipped last build\n☑ Cleaned workspace',
        fill: mintTheme.color,
        noteStroke: mintTheme.strokeColor,
        textCol: mintTheme.textColor,
      },
    ];
    // Sections first so they render behind sticky notes
    const sections: CanvasNode[] = cols.map((col, idx) => ({
      id: makeId('section'),
      type: 'section',
      x: startX + idx * (colW + gap),
      y: startY,
      width: colW,
      height: colH,
      color: 'rgba(30, 41, 59, 0.24)',
      strokeColor: col.stroke,
      strokeWidth: 1.5,
      text: col.title,
    }));
    const stickies: CanvasNode[] = cols.map((col, idx) => ({
      id: makeId('sticky'),
      type: 'sticky',
      x: startX + idx * (colW + gap) + 24,
      y: startY + 42,
      width: colW - 48,
      height: 170,
      color: col.fill,
      strokeColor: col.noteStroke,
      strokeWidth: 1.5,
      text: col.note,
      fontSize: 15,
      textColor: col.textCol,
      textAlign: 'left',
      verticalAlign: 'top',
    }));
    return { nodes: [...sections, ...stickies], edges: [], label: 'Kanban Sprint' };
  }

  if (id === 'mindmap') {
    const hubId = makeId('shape');
    const branches = [
      { dx: -300, dy: -115, title: 'Goals', side: 'left' as const, toSide: 'right' as const },
      { dx: 140, dy: -115, title: 'Ideas', side: 'right' as const, toSide: 'left' as const },
      { dx: -300, dy: 60, title: 'Risks', side: 'left' as const, toSide: 'right' as const },
      { dx: 140, dy: 60, title: 'Next Actions', side: 'right' as const, toSide: 'left' as const },
    ];
    const hub: CanvasNode = {
      id: hubId,
      type: 'pill',
      x: cx - 95,
      y: cy - 36,
      width: 190,
      height: 72,
      color: '#1b1f27',
      strokeColor: accent,
      strokeWidth: 2.5,
      text: 'Central Topic',
      fontSize: 18,
      fontWeight: 'bold',
      textColor: '#f8fafc',
    };
    const nodes: CanvasNode[] = [hub];
    const edges: CanvasEdge[] = [];
    for (const b of branches) {
      const bid = makeId('shape');
      nodes.push({
        id: bid,
        type: 'rounded-rect',
        x: cx + b.dx,
        y: cy + b.dy,
        width: 165,
        height: 62,
        color: '#1b1f27',
        strokeColor: '#64748b',
        strokeWidth: 1.5,
        text: b.title,
        fontSize: 15,
        textColor: '#f1f5f9',
      });
      edges.push({
        id: makeId('edge'),
        fromNode: hubId,
        fromSide: b.side,
        toNode: bid,
        toSide: b.toSide,
        color: accent,
        strokeWidth: 2,
        lineStyle: 'curved',
        arrowHead: 'end',
      });
    }
    return { nodes, edges, label: 'Mind Map' };
  }

  if (id === 'pros-cons') {
    const colW = 300;
    const colH = 310;
    const gap = 36;
    const leftX = cx - colW - gap / 2;
    const rightX = cx + gap / 2;
    const topY = cy - colH / 2 - 40;
    const sections: CanvasNode[] = [
      {
        id: makeId('section'),
        type: 'section',
        x: leftX,
        y: topY,
        width: colW,
        height: colH,
        color: 'rgba(16, 185, 129, 0.10)',
        strokeColor: '#10b981',
        strokeWidth: 1.5,
        text: 'Pros',
      },
      {
        id: makeId('section'),
        type: 'section',
        x: rightX,
        y: topY,
        width: colW,
        height: colH,
        color: 'rgba(244, 63, 94, 0.10)',
        strokeColor: '#f43f5e',
        strokeWidth: 1.5,
        text: 'Cons',
      },
    ];
    const contents: CanvasNode[] = [
      {
        id: makeId('text'),
        type: 'text',
        x: leftX + 20,
        y: topY + 28,
        width: colW - 40,
        height: 220,
        text: '☐ Fast to ship\n☐ Zero extra dependencies\n☐ Easy to maintain',
        fontSize: 15,
        lineHeight: 1.65,
        textColor: '#e2e8f0',
        textAlign: 'left',
      },
      {
        id: makeId('text'),
        type: 'text',
        x: rightX + 20,
        y: topY + 28,
        width: colW - 40,
        height: 220,
        text: '☐ Needs user testing\n☐ Trade-off to revisit later',
        fontSize: 15,
        lineHeight: 1.65,
        textColor: '#e2e8f0',
        textAlign: 'left',
      },
      {
        id: makeId('sticky'),
        type: 'sticky',
        x: cx - 150,
        y: topY + colH + 28,
        width: 300,
        height: 112,
        color: STICKY_THEMES[0].color,
        strokeColor: STICKY_THEMES[0].strokeColor,
        strokeWidth: 1.5,
        text: 'Verdict\nWrite the final call here...',
        fontSize: 14.5,
        textColor: STICKY_THEMES[0].textColor,
        textAlign: 'left',
      },
    ];
    return { nodes: [...sections, ...contents], edges: [], label: 'Pros & Cons' };
  }

  // 'slides' — 3 crisp 16:9 Presentation Sections ready for F5
  const slideW = 640;
  const slideH = 360;
  const gap = 72;
  const startX = cx - Math.round((slideW * 3 + gap * 2) / 2);
  const startY = cy - Math.round(slideH / 2);
  const specs = [
    {
      frame: '01 · Opening',
      heading: 'Project Overview',
      body: 'Press F5 anytime to glide through these frames.\nUse ← / → to navigate and drag to spotlight with the laser.',
    },
    {
      frame: '02 · Core Insight',
      heading: 'What Matters Most',
      body: '• Keep ideas visual and connected\n• Hold after drawing to snap clean shapes\n• Drop images, links, or apps right onto any frame',
    },
    {
      frame: '03 · Next Steps',
      heading: 'Action Plan',
      body: '☐ Finalize milestones\n☐ Share exported PNG / SVG\n☐ Present live with F5',
    },
  ];
  const sections: CanvasNode[] = [];
  const contents: CanvasNode[] = [];
  specs.forEach((sp, idx) => {
    const sx = startX + idx * (slideW + gap);
    sections.push({
      id: makeId('section'),
      type: 'section',
      x: sx,
      y: startY,
      width: slideW,
      height: slideH,
      color: 'rgba(24, 29, 40, 0.34)',
      strokeColor: idx === 0 ? accent : '#475569',
      strokeWidth: 1.5,
      text: sp.frame,
    });
    contents.push(
      {
        id: makeId('text'),
        type: 'text',
        x: sx + 44,
        y: startY + 56,
        width: slideW - 88,
        height: 52,
        text: sp.heading,
        fontSize: 32,
        fontWeight: 'bold',
        textColor: '#f8fafc',
        textAlign: 'left',
      },
      {
        id: makeId('text'),
        type: 'text',
        x: sx + 44,
        y: startY + 126,
        width: slideW - 88,
        height: 170,
        text: sp.body,
        fontSize: 18,
        lineHeight: 1.55,
        textColor: '#cbd5e1',
        textAlign: 'left',
      },
    );
  });
  return { nodes: [...sections, ...contents], edges: [], label: 'Slide Deck' };
}
