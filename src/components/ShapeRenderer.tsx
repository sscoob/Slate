import React from 'react';
import { Ellipse, Line, Rect, Text } from 'react-konva';
import { applyTextCase } from '../geometry';
import { FONT_FAMILIES, type CanvasNode } from '../types';

function makeStarPoints(w: number, h: number): number[] {
  const cx = w / 2;
  const cy = h / 2;
  const rxOuter = w / 2;
  const ryOuter = h / 2;
  const rxInner = w * 0.21;
  const ryInner = h * 0.21;
  const pts: number[] = [];
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI / 2 + (i * Math.PI) / 5;
    const rx = i % 2 === 0 ? rxOuter : rxInner;
    const ry = i % 2 === 0 ? ryOuter : ryInner;
    pts.push(cx + Math.cos(angle) * rx, cy + Math.sin(angle) * ry);
  }
  return pts;
}

function makeCalloutPoints(w: number, h: number): number[] {
  const bodyH = Math.max(20, h * 0.78);
  const tailX1 = Math.min(w * 0.22, 34);
  const tailX2 = Math.min(w * 0.38, 60);
  const tailTipX = Math.min(w * 0.14, 20);
  return [
    0, 0,
    w, 0,
    w, bodyH,
    tailX2, bodyH,
    tailTipX, h,
    tailX1, bodyH,
    0, bodyH,
  ];
}

interface ShapeRendererProps {
  node: CanvasNode;
  isSelected: boolean;
  isEditing: boolean;
  accentColor: string;
}

export const ShapeRenderer: React.FC<ShapeRendererProps> = React.memo(({
  node,
  isSelected,
  isEditing,
  accentColor,
}) => {
  const w = Math.max(10, node.width);
  const h = Math.max(10, node.height);
  const fill = node.color === 'transparent' ? undefined : node.color || '#1b1f27';
  const stroke = isSelected ? accentColor : node.strokeColor || '#60a5fa';
  const strokeWidth = node.strokeWidth ?? 2;
  const dash = node.strokeStyle === 'dashed' ? [8, 6] : undefined;
  const opacity = node.opacity ?? 1;

  const fontSpec = FONT_FAMILIES[node.fontFamily || 'sans'].css;
  const fontStyleStr =
    `${node.fontWeight === 'bold' ? 'bold ' : ''}${node.fontStyle === 'italic' ? 'italic' : ''}`.trim() ||
    'normal';

  const renderGeom = () => {
    switch (node.type) {
      case 'rect':
        return (
          <Rect
            width={w}
            height={h}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            cornerRadius={2}
          />
        );
      case 'rounded-rect':
        return (
          <Rect
            width={w}
            height={h}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            cornerRadius={Math.min(18, Math.min(w, h) * 0.22)}
          />
        );
      case 'pill':
        return (
          <Rect
            width={w}
            height={h}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            cornerRadius={Math.min(w, h) / 2}
          />
        );
      case 'circle':
        return (
          <Ellipse
            x={w / 2}
            y={h / 2}
            radiusX={w / 2}
            radiusY={h / 2}
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
          />
        );
      case 'triangle':
        return (
          <Line
            points={[w / 2, 0, w, h, 0, h]}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
          />
        );
      case 'diamond':
        return (
          <Line
            points={[w / 2, 0, w, h / 2, w / 2, h, 0, h / 2]}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
          />
        );
      case 'star':
        return (
          <Line
            points={makeStarPoints(w, h)}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
          />
        );
      case 'callout':
        return (
          <Line
            points={makeCalloutPoints(w, h)}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
          />
        );
      case 'line':
        return (
          <Line
            points={[0, h / 2, w, h / 2]}
            stroke={stroke}
            strokeWidth={Math.max(2, strokeWidth)}
            dash={dash}
            opacity={opacity}
            lineCap="round"
            hitStrokeWidth={18}
          />
        );
      case 'section': {
        const title = node.text || 'Section';
        const pillW = Math.min(w - 20, Math.max(76, title.length * 8 + 24));
        return (
          <>
            <Rect
              width={w}
              height={h}
              fill={node.color && node.color !== 'transparent' ? node.color : 'rgba(30, 41, 59, 0.24)'}
              stroke={isSelected ? accentColor : node.strokeColor || 'rgba(148, 163, 184, 0.35)'}
              strokeWidth={isSelected ? 2 : strokeWidth}
              dash={dash}
              opacity={opacity}
              cornerRadius={14}
            />
            <Rect
              x={10}
              y={-13}
              width={pillW}
              height={26}
              fill="#161a22"
              stroke={isSelected ? accentColor : node.strokeColor || 'rgba(148, 163, 184, 0.35)'}
              strokeWidth={1.2}
              cornerRadius={8}
            />
            {!isEditing && (
              <Text
                x={18}
                y={-13}
                width={Math.max(40, pillW - 16)}
                height={26}
                text={title}
                fill={node.textColor || '#e2e8f0'}
                fontSize={12.5}
                fontStyle="bold"
                verticalAlign="middle"
                ellipsis
                wrap="none"
                listening={false}
              />
            )}
          </>
        );
      }
      default:
        return null;
    }
  };

  const textPadX = node.type === 'diamond' || node.type === 'triangle' ? w * 0.18 : 12;
  const textPadY = node.type === 'callout' ? 8 : 10;
  const textH = node.type === 'callout' ? Math.max(16, h * 0.78 - 16) : Math.max(16, h - 20);

  return (
    <>
      {renderGeom()}
      {node.type !== 'line' && node.type !== 'section' && node.text && !isEditing && (
        <Text
          x={textPadX}
          y={textPadY}
          width={Math.max(16, w - textPadX * 2)}
          height={textH}
          text={applyTextCase(node.text, node.textCase)}
          fill={node.textColor || '#f1f5f9'}
          fontSize={node.fontSize || 15}
          fontFamily={fontSpec}
          fontStyle={fontStyleStr}
          textDecoration={node.textDecoration || ''}
          align={node.textAlign || 'center'}
          verticalAlign={node.verticalAlign || 'middle'}
          lineHeight={node.lineHeight || 1.35}
          letterSpacing={node.letterSpacing || 0}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
    </>
  );
});
