import React, { useRef, useState, type ComponentRef } from 'react';
import {
  Platform,
  StyleSheet,
  View,
  type GestureResponderEvent,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';

import { DrawingPreview } from '@/components/anon/drawing-preview';
import {
  DEFAULT_VIEWBOX_W,
  computeFloodFillStroke,
  type CanvasTool,
  type DrawPoint,
  type DrawStroke,
  type DrawingData,
} from '@/lib/drawings';

type DrawingCanvasProps = {
  value: DrawingData;
  tool: CanvasTool;
  color: string;
  brushSize: number;
  disabled?: boolean;
  onChange: (next: DrawingData) => void;
  style?: ViewStyle;
};

function clamp(v: number, min: number, max: number) {
  return Math.max(min, Math.min(max, v));
}

export function DrawingCanvas({
  value,
  tool,
  color,
  brushSize,
  disabled = false,
  onChange,
  style,
}: DrawingCanvasProps) {
  const containerRef = useRef<ComponentRef<typeof View>>(null);
  const [size, setSize] = useState({ width: 360, height: 420 });
  const [draftStroke, setDraftStroke] = useState<DrawStroke | null>(null);
  const draftStrokeRef = useRef<DrawStroke | null>(null);
  const lastPointRef = useRef<DrawPoint | null>(null);

  const handleLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) {
      setSize({ width, height });
    }
  };

  const vbW = value.width && value.width > 0 ? value.width : DEFAULT_VIEWBOX_W;
  const computedVbH = Math.max(400, Math.min(2200, Math.round((size.height / Math.max(size.width, 1)) * vbW)));
  const vbH = value.height && value.height > 0 ? value.height : computedVbH;

  const toNormalizedPoint = (event: GestureResponderEvent): DrawPoint => {
    if (Platform.OS === 'web' && containerRef.current) {
      const domNode = containerRef.current as unknown as {
        getBoundingClientRect?: () => { left: number; top: number; width: number; height: number };
      };
      if (typeof domNode.getBoundingClientRect === 'function') {
        const rect = domNode.getBoundingClientRect();
        const webEvent = event.nativeEvent as unknown as {
          clientX?: number;
          clientY?: number;
          touches?: { clientX?: number; clientY?: number }[];
        };
        const touch = webEvent.touches?.[0];
        const clientX = touch?.clientX ?? webEvent.clientX;
        const clientY = touch?.clientY ?? webEvent.clientY;
        if (typeof clientX === 'number' && typeof clientY === 'number' && rect.width > 0 && rect.height > 0) {
          const x = Math.round(clamp(((clientX - rect.left) / rect.width) * vbW, 0, vbW));
          const y = Math.round(clamp(((clientY - rect.top) / rect.height) * vbH, 0, vbH));
          return { x, y };
        }
      }
    }

    const native = event.nativeEvent as GestureResponderEvent['nativeEvent'] & {
      offsetX?: number;
      offsetY?: number;
    };
    const rawX = typeof native.locationX === 'number' ? native.locationX : (native.offsetX ?? 0);
    const rawY = typeof native.locationY === 'number' ? native.locationY : (native.offsetY ?? 0);
    const x = Math.round(clamp((rawX / Math.max(size.width, 1)) * vbW, 0, vbW));
    const y = Math.round(clamp((rawY / Math.max(size.height, 1)) * vbH, 0, vbH));
    return { x, y };
  };

  const handleGrant = (event: GestureResponderEvent) => {
    if (disabled) return;

    const point = toNormalizedPoint(event);

    if (tool === 'fill') {
      if (value.strokes.length === 0) {
        if (value.bg !== color) {
          onChange({ bg: color, strokes: [], width: vbW, height: vbH });
        }
        return;
      }
      const fillStroke = computeFloodFillStroke(value, point, color, vbW, vbH);
      if (fillStroke) {
        onChange({
          bg: value.bg,
          strokes: [...value.strokes, fillStroke],
          width: vbW,
          height: vbH,
        });
      }
      return;
    }

    const nextStroke: DrawStroke = {
      tool,
      color,
      width: brushSize,
      opacity: tool === 'marker' ? 0.35 : 1,
      points: [point],
    };
    draftStrokeRef.current = nextStroke;
    lastPointRef.current = point;
    setDraftStroke(nextStroke);
  };

  const handleMove = (event: GestureResponderEvent) => {
    if (disabled || tool === 'fill' || !draftStrokeRef.current) return;

    const point = toNormalizedPoint(event);
    const prev = lastPointRef.current;
    if (prev) {
      const dx = point.x - prev.x;
      const dy = point.y - prev.y;
      if (dx * dx + dy * dy < 36) return;
    }

    lastPointRef.current = point;
    const updated: DrawStroke = {
      ...draftStrokeRef.current,
      points: [...draftStrokeRef.current.points, point],
    };
    draftStrokeRef.current = updated;
    setDraftStroke(updated);
  };

  const finishStroke = () => {
    if (!draftStrokeRef.current) return;
    const finalized = draftStrokeRef.current;
    draftStrokeRef.current = null;
    lastPointRef.current = null;
    setDraftStroke(null);
    onChange({
      bg: value.bg,
      strokes: [...value.strokes, finalized],
      width: vbW,
      height: vbH,
    });
  };

  const previewData: DrawingData = draftStroke
    ? { bg: value.bg, strokes: [...value.strokes, draftStroke], width: vbW, height: vbH }
    : { ...value, width: vbW, height: vbH };

  return (
    <View
      ref={containerRef}
      onLayout={handleLayout}
      onStartShouldSetResponder={() => !disabled}
      onMoveShouldSetResponder={() => !disabled && tool !== 'fill'}
      onResponderTerminationRequest={() => false}
      onResponderGrant={handleGrant}
      onResponderMove={handleMove}
      onResponderRelease={finishStroke}
      onResponderTerminate={finishStroke}
      style={[styles.canvasWrap, style]}
    >
      <View pointerEvents="none" style={styles.previewLayer}>
        <DrawingPreview data={previewData} fillContainer />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  canvasWrap: {
    flex: 1,
    width: '100%',
    height: '100%',
    overflow: 'hidden',
    userSelect: 'none',
  },
  previewLayer: {
    width: '100%',
    height: '100%',
  },
});
