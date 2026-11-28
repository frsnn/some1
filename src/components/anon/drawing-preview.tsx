import React, { useMemo } from 'react';
import { StyleSheet, View, type ViewStyle } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';

import {
  DEFAULT_CANVAS_BG,
  DEFAULT_VIEWBOX_H,
  DEFAULT_VIEWBOX_W,
  type DrawPoint,
  type DrawStroke,
  type DrawingData,
} from '@/lib/drawings';

type DrawingPreviewProps = {
  data: DrawingData;
  fillContainer?: boolean;
  style?: ViewStyle;
};

function pointsToSmoothPath(points: DrawPoint[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) {
    const p = points[0];
    return `M ${p.x} ${p.y} L ${p.x + 0.1} ${p.y + 0.1}`;
  }
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 1; i < points.length - 1; i += 1) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    d += ` Q ${points[i].x} ${points[i].y} ${midX} ${midY}`;
  }
  const last = points[points.length - 1];
  d += ` L ${last.x} ${last.y}`;
  return d;
}

function generateSprayDots(stroke: DrawStroke, strokeIndex: number) {
  const dots: { key: string; cx: number; cy: number; r: number }[] = [];
  const radius = Math.max(12, stroke.width * 1.15);
  const step = stroke.points.length > 60 ? 2 : 1;

  for (let i = 0; i < stroke.points.length; i += step) {
    const p = stroke.points[i];
    for (let j = 0; j < 7; j += 1) {
      const seed = (strokeIndex + 1) * 7919 + i * 313 + j * 97 + Math.round(p.x) * 13 + Math.round(p.y) * 7;
      const angle = ((Math.sin(seed) * 10000) % 1) * Math.PI * 2;
      const distRatio = Math.abs((Math.cos(seed * 1.37) * 10000) % 1);
      const dist = Math.sqrt(distRatio) * radius;
      const cx = p.x + Math.cos(angle) * dist;
      const cy = p.y + Math.sin(angle) * dist;
      const r = 2 + (Math.abs(seed) % 3);
      dots.push({ key: `${strokeIndex}-${i}-${j}`, cx, cy, r });
    }
  }
  return dots;
}

export function DrawingPreview({ data, fillContainer = false, style }: DrawingPreviewProps) {
  const bg = data.bg || DEFAULT_CANVAS_BG;
  const vbW = data.width && data.width > 0 ? data.width : DEFAULT_VIEWBOX_W;
  const vbH = data.height && data.height > 0 ? data.height : DEFAULT_VIEWBOX_H;

  const renderedStrokes = useMemo(() => {
    return data.strokes.map((stroke, idx) => {
      if (stroke.tool === 'fill') {
        if (!stroke.fillPath) return null;
        return (
          <Path
            key={`fill-${idx}`}
            d={stroke.fillPath}
            fill={stroke.color}
            stroke={stroke.color}
            strokeWidth={1.5}
            strokeLinejoin="round"
          />
        );
      }

      if (stroke.points.length === 0) return null;

      if (stroke.tool === 'spray') {
        const dots = generateSprayDots(stroke, idx);
        return (
          <React.Fragment key={`spray-${idx}`}>
            {dots.map((dot) => (
              <Circle
                key={dot.key}
                cx={dot.cx}
                cy={dot.cy}
                r={dot.r}
                fill={stroke.color}
                fillOpacity={0.75}
              />
            ))}
          </React.Fragment>
        );
      }

      const strokeColor = stroke.tool === 'eraser' ? bg : stroke.color;
      const strokeOpacity = stroke.tool === 'marker' ? 0.35 : stroke.opacity;
      const strokeWidth = stroke.tool === 'marker' ? stroke.width * 1.75 : stroke.width;

      if (stroke.points.length === 1) {
        const p = stroke.points[0];
        return (
          <Circle
            key={`dot-${idx}`}
            cx={p.x}
            cy={p.y}
            r={strokeWidth / 2}
            fill={strokeColor}
            fillOpacity={strokeOpacity}
          />
        );
      }

      return (
        <Path
          key={`path-${idx}`}
          d={pointsToSmoothPath(stroke.points)}
          stroke={strokeColor}
          strokeWidth={strokeWidth}
          strokeOpacity={strokeOpacity}
          strokeLinecap="round"
          strokeLinejoin="round"
          fill="none"
        />
      );
    });
  }, [bg, data.strokes]);

  return (
    <View
      style={[
        styles.base,
        fillContainer ? styles.fill : { aspectRatio: vbW / vbH },
        { backgroundColor: bg },
        style,
      ]}
    >
      <Svg
        width="100%"
        height="100%"
        viewBox={`0 0 ${vbW} ${vbH}`}
        preserveAspectRatio={fillContainer ? 'none' : 'xMidYMid meet'}
      >
        <Rect x={0} y={0} width={vbW} height={vbH} fill={bg} />
        {renderedStrokes}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  base: {
    width: '100%',
    overflow: 'hidden',
  },
  fill: {
    height: '100%',
  },
});
