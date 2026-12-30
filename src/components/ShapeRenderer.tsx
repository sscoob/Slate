import React from 'react';
import { Ellipse, Group, Line, Rect, Text } from 'react-konva';
import { shapeTextLayout, calloutPolygonPoints, starPolygonPoints, stickyPolygons, STICKY_STYLE } from '../geometry';
import type { CanvasNode } from '../types';

interface ShapeRendererProps {
  node: CanvasNode;
  isSelected: boolean;
  isEditing: boolean;
  accentColor: string;
}

const DASH_PATTERN = [8, 6];

export const ShapeRenderer: React.FC<ShapeRendererProps> = React.memo(({
  node,
  isSelected,
  isEditing,
  accentColor,
}) => {
  const w = Math.max(10, node.width);
  const h = Math.max(10, node.height);
  const sticky = node.type === 'sticky';
  const fill = node.color === 'transparent' ? undefined : node.color || (sticky ? STICKY_STYLE.color : '#1b1f27');
  const stroke = isSelected ? accentColor : node.strokeColor || (sticky ? STICKY_STYLE.strokeColor : '#60a5fa');
  const strokeWidth = node.strokeWidth ?? (sticky ? STICKY_STYLE.strokeWidth : 2);
  const dash = node.strokeStyle === 'dashed' ? DASH_PATTERN : undefined;
  const opacity = node.opacity ?? 1;
  // Avoid per-frame Canvas 2D shadowBlur Gaussian passes on every shape (huge GPU/Skia win on rich boards).
  const shapeShadow = {};

  const renderGeom = () => {
    switch (node.type) {
      case 'sticky': {
        const { body, corner } = stickyPolygons(w, h);
        return (
          <>
            <Line
              y={3}
              points={body}
              closed
              fill="rgba(0, 0, 0, 0.24)"
              opacity={opacity}
              listening={false}
              perfectDrawEnabled={false}
            />
            <Line
              points={body}
              closed
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              dash={dash}
              opacity={opacity}
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
            />
            <Line
              points={[6, 1.5, Math.max(8, w - 6), 1.5]}
              stroke="rgba(255, 255, 255, 0.14)"
              strokeWidth={1}
              listening={false}
              perfectDrawEnabled={false}
            />
            <Line
              points={corner}
              closed
              fill={stroke}
              opacity={opacity * 0.42}
              listening={false}
              perfectDrawEnabled={false}
            />
          </>
        );
      }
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
            cornerRadius={3}
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
          />
        );
      case 'star':
        return (
          <Line
            points={starPolygonPoints(w, h)}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
          />
        );
      case 'callout':
        return (
          <Line
            points={calloutPolygonPoints(w, h)}
            closed
            fill={fill}
            stroke={stroke}
            strokeWidth={strokeWidth}
            dash={dash}
            opacity={opacity}
            lineJoin="round"
            {...shapeShadow}
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
            perfectDrawEnabled={false}
            shadowForStrokeEnabled={false}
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
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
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
              perfectDrawEnabled={false}
              shadowForStrokeEnabled={false}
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
                perfectDrawEnabled={false}
              />
            )}
          </>
        );
      }
      default:
        return null;
    }
  };

  const flipped = node.type !== 'section' && Boolean(node.flipX || node.flipY);

  return (
    <>
      {flipped ? (
        <Group
          x={node.flipX ? w : 0}
          y={node.flipY ? h : 0}
          scaleX={node.flipX ? -1 : 1}
          scaleY={node.flipY ? -1 : 1}
        >
          {renderGeom()}
        </Group>
      ) : (
        renderGeom()
      )}
      {node.type !== 'line' && node.type !== 'section' && node.text && !isEditing && (
        <Text
          {...shapeTextLayout(node)}
          fill={node.textColor || (sticky ? STICKY_STYLE.textColor : '#f1f5f9')}
          textDecoration={node.textDecoration || ''}
          align={node.textAlign || 'center'}
          verticalAlign={node.verticalAlign || 'middle'}
          listening={false}
          perfectDrawEnabled={false}
        />
      )}
    </>
  );
});
