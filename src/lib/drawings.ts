import type { RealtimeChannel } from '@supabase/supabase-js';

import { supabase } from '@/lib/supabase';

export type BrushTool = 'pen' | 'marker' | 'spray' | 'eraser' | 'fill';
export type CanvasTool = BrushTool;

export type DrawPoint = { x: number; y: number };

export type DrawStroke = {
  tool: BrushTool;
  color: string;
  width: number;
  opacity: number;
  points: DrawPoint[];
  fillPath?: string;
};

export type DrawingData = {
  bg: string;
  strokes: DrawStroke[];
  width?: number;
  height?: number;
};

export type MatchDrawing = {
  id: string;
  conversationId: string;
  userId: string;
  prompt: string;
  drawingData: DrawingData;
  isReady: boolean;
  submittedAt: string | null;
  createdAt: string;
};

type MatchDrawingRow = {
  id: string;
  conversation_id: string;
  user_id: string;
  prompt: string;
  drawing_data: DrawingData | null;
  is_ready: boolean;
  submitted_at: string | null;
  created_at: string;
};

export const DEFAULT_CANVAS_BG = '#FFFCF8';
export const DEFAULT_VIEWBOX_W = 1000;
export const DEFAULT_VIEWBOX_H = 1000;

export const EMPTY_DRAWING: DrawingData = {
  bg: DEFAULT_CANVAS_BG,
  strokes: [],
};

export const DRAW_PROMPTS: readonly string[] = [
  'Seni en iyi anlatan tek bir nesne ne olurdu?',
  'Şu anki ruh halini bir çizimle anlat.',
  'Kendini bir hayvan olarak çizsen ne olurdun?',
  'İdeal bir akşamın nasıl görünür?',
  'Şu an en çok nerede olmak isterdin?',
  'Kafanın içi şu an neye benziyor?',
  'Seni mutlu eden küçük bir şeyi çiz.',
  'Bugününü tek bir karede özetle.',
  'Kendini en fazla üç sembolle tanıt.',
  'Dışarıdan nasıl biri gibi görünüyorsun?',
  'En sevdiğin kaçış yerini çiz.',
  'Bu gece yanında olmasını istediğin şeyi çiz.',
  'Sabah uyandığında ilk aklına gelen şeyi çiz.',
  'Çocukluğundan unutamadığın bir oyuncağı çiz.',
  'Kendini bir hava durumu olarak çiz.',
  'Hayatın bir film posteri olsa nasıl görünürdü?',
  'En sevdiğin mevsimi tek bir sahneyle anlat.',
  'Pencereden dışarı baktığında görmek istediğin manzarayı çiz.',
  'Gizli süper gücün ne olurdu?',
  'En çok huzur bulduğun köşeyi çiz.',
  'Seni bir yemek veya içecek temsil etse hangisi olurdu?',
  'Gece yarısı aklına takılan düşünceyi resmet.',
  'Bir adaya düşsen yanına alacağın ilk şeyi çiz.',
  'Şu an kulağında çalan veya çalmasını istediğin müziğin hissini çiz.',
  'Kendini bir bitki ya da çiçek olarak çiz.',
  'Hafta sonu hayalini tek bir karede anlat.',
  'Seni en çok güldüren şeyi çiz.',
  'Hayalindeki evin dıştan görünüşünü çiz.',
  'Çantanda veya cebinde hep taşıdığın bir eşyayı çiz.',
  'Kendini fantastik bir karakter olarak çiz.',
  'En son gördüğün rüyadan aklında kalan detayı çiz.',
  'Bir zaman makinen olsa gideceğin yeri çiz.',
  'Seni tanıyan birinin seni anlatırken çizeceği ilk şey ne olurdu?',
  'Korktuğun ama komik görünen bir şeyi çiz.',
  'İçindeki enerjiyi bir şekil ve renkle göster.',
  'En sevdiğin yolculuk türünü çiz.',
  'Kusursuz bir pazar sabahını resmet.',
  'Kendini bir gezegen veya gök cismi olarak çiz.',
  'Şu an masanın ya da etrafının nasıl göründüğünü çiz.',
  'Hayatta en çok merak ettiğin yeri çiz.',
  'Bir kafe açsan tabelasında ne logosu olurdu?',
  'Seni sakinleştiren bir sesi çizime dönüştür.',
  'Küçükken büyüyünce olmak istediğin mesleği çiz.',
  'Bugün kendine bir hediye versen ne olurdu?',
  'Kalabalıkta seni ele veren bir özelliğini çiz.',
  'En sevdiğin sokak lezzetini veya tatlıyı çiz.',
  'Yağmurlu bir günde yapmayı en çok sevdiğin şeyi çiz.',
  'Yeni tanıştığın birine uzatacağın sembolik bir hediye çiz.',
];

export type ColorPalette = {
  id: string;
  label: string;
  colors: readonly string[];
};

export const DRAW_PALETTES: readonly ColorPalette[] = [
  {
    id: 'klasik',
    label: 'Klasik',
    colors: [
      '#141312',
      '#5C554E',
      '#D64550',
      '#E07A3F',
      '#E6B422',
      '#4E8A5B',
      '#2D7DD2',
      '#6C5CE7',
      '#8D6E63',
      '#FFFCF8',
    ],
  },
  {
    id: 'pastel',
    label: 'Pastel',
    colors: [
      '#4A4453',
      '#F2A6B3',
      '#F7C59F',
      '#F6E2A1',
      '#B8DFB9',
      '#A8DADC',
      '#B8C0FF',
      '#D8B4E2',
      '#E5D4C0',
      '#FFFFFF',
    ],
  },
  {
    id: 'canli',
    label: 'Canlı',
    colors: [
      '#111111',
      '#FF2E63',
      '#FF6B35',
      '#FFD166',
      '#06D6A0',
      '#00BBF9',
      '#3A86FF',
      '#9B5DE5',
      '#F15BB5',
      '#F8F9FA',
    ],
  },
  {
    id: 'toprak',
    label: 'Toprak',
    colors: [
      '#1C1A19',
      '#4A3F39',
      '#A44A3F',
      '#CB793A',
      '#D9AE61',
      '#6B705C',
      '#3D5A58',
      '#5C6B73',
      '#B08968',
      '#F7F4EF',
    ],
  },
];

export const BRUSH_SIZES = [
  { id: 'sm', label: 'İnce', value: 8, dot: 6 },
  { id: 'md', label: 'Orta', value: 16, dot: 10 },
  { id: 'lg', label: 'Kalın', value: 28, dot: 14 },
  { id: 'xl', label: 'Geniş', value: 44, dot: 18 },
] as const;

// ─── Bounded Region Flood-Fill Engine (supports arbitrary rectangular aspect ratios) ───
function clampCoord(v: number, maxExclusive: number): number {
  return Math.max(0, Math.min(maxExclusive - 1, v));
}

function rasterizeSegment(
  grid: Uint16Array,
  gridW: number,
  gridH: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
  radiusCells: number,
  colorId: number,
) {
  const pad = Math.ceil(radiusCells + 1);
  const minX = clampCoord(Math.floor(Math.min(ax, bx)) - pad, gridW);
  const maxX = clampCoord(Math.ceil(Math.max(ax, bx)) + pad, gridW);
  const minY = clampCoord(Math.floor(Math.min(ay, by)) - pad, gridH);
  const maxY = clampCoord(Math.ceil(Math.max(ay, by)) + pad, gridH);

  const dx = bx - ax;
  const dy = by - ay;
  const lenSq = dx * dx + dy * dy;
  const rSq = radiusCells * radiusCells;

  for (let gy = minY; gy <= maxY; gy += 1) {
    const py = gy + 0.5;
    const rowOffset = gy * gridW;
    for (let gx = minX; gx <= maxX; gx += 1) {
      const px = gx + 0.5;
      let t = 0;
      if (lenSq > 0.0001) {
        t = ((px - ax) * dx + (py - ay) * dy) / lenSq;
        if (t < 0) t = 0;
        else if (t > 1) t = 1;
      }
      const projX = ax + t * dx;
      const projY = ay + t * dy;
      const distSq = (px - projX) * (px - projX) + (py - projY) * (py - projY);
      if (distSq <= rSq) {
        grid[rowOffset + gx] = colorId;
      }
    }
  }
}

function runGridFloodFill(
  grid: Uint16Array,
  gridW: number,
  gridH: number,
  seedX: number,
  seedY: number,
  newColorId: number,
): Uint8Array | null {
  const total = gridW * gridH;
  const startIdx = seedY * gridW + seedX;
  const targetId = grid[startIdx];
  if (targetId === newColorId) return null;

  const mask = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0;
  let tail = 0;

  mask[startIdx] = 1;
  grid[startIdx] = newColorId;
  queue[tail] = startIdx;
  tail += 1;

  while (head < tail) {
    const idx = queue[head];
    head += 1;
    const gx = idx % gridW;
    const gy = (idx - gx) / gridW;

    if (gx > 0) {
      const left = idx - 1;
      if (mask[left] === 0 && grid[left] === targetId) {
        mask[left] = 1;
        grid[left] = newColorId;
        queue[tail] = left;
        tail += 1;
      }
    }
    if (gx < gridW - 1) {
      const right = idx + 1;
      if (mask[right] === 0 && grid[right] === targetId) {
        mask[right] = 1;
        grid[right] = newColorId;
        queue[tail] = right;
        tail += 1;
      }
    }
    if (gy > 0) {
      const up = idx - gridW;
      if (mask[up] === 0 && grid[up] === targetId) {
        mask[up] = 1;
        grid[up] = newColorId;
        queue[tail] = up;
        tail += 1;
      }
    }
    if (gy < gridH - 1) {
      const down = idx + gridW;
      if (mask[down] === 0 && grid[down] === targetId) {
        mask[down] = 1;
        grid[down] = newColorId;
        queue[tail] = down;
        tail += 1;
      }
    }
  }

  return mask;
}

function maskToCompactSvgPath(
  mask: Uint8Array,
  gridW: number,
  gridH: number,
  cellX: number,
  cellY: number,
): string {
  type ActiveRect = { x1: number; x2: number; y1: number; y2: number };
  let active: ActiveRect[] = [];
  const finished: ActiveRect[] = [];

  for (let gy = 0; gy < gridH; gy += 1) {
    const rowOffset = gy * gridW;
    const rowRuns: { x1: number; x2: number }[] = [];
    let gx = 0;
    while (gx < gridW) {
      if (mask[rowOffset + gx] === 1) {
        const start = gx;
        while (gx < gridW && mask[rowOffset + gx] === 1) {
          gx += 1;
        }
        rowRuns.push({ x1: start, x2: gx });
      } else {
        gx += 1;
      }
    }

    const nextActive: ActiveRect[] = [];
    let aIdx = 0;
    for (const run of rowRuns) {
      while (
        aIdx < active.length &&
        (active[aIdx].x1 < run.x1 || (active[aIdx].x1 === run.x1 && active[aIdx].x2 < run.x2))
      ) {
        finished.push(active[aIdx]);
        aIdx += 1;
      }
      if (aIdx < active.length && active[aIdx].x1 === run.x1 && active[aIdx].x2 === run.x2) {
        nextActive.push({ x1: run.x1, x2: run.x2, y1: active[aIdx].y1, y2: gy + 1 });
        aIdx += 1;
      } else {
        nextActive.push({ x1: run.x1, x2: run.x2, y1: gy, y2: gy + 1 });
      }
    }
    while (aIdx < active.length) {
      finished.push(active[aIdx]);
      aIdx += 1;
    }
    active = nextActive;
  }

  for (const r of active) finished.push(r);

  const parts: string[] = [];
  for (const r of finished) {
    const x = Math.round(r.x1 * cellX * 10) / 10;
    const y = Math.round(r.y1 * cellY * 10) / 10;
    const w = Math.round((r.x2 - r.x1) * cellX * 10) / 10;
    const h = Math.round((r.y2 - r.y1) * cellY * 10) / 10;
    parts.push(`M${x} ${y}h${w}v${h}h-${w}Z`);
  }
  return parts.join('');
}

export function computeFloodFillStroke(
  current: DrawingData,
  seedPoint: DrawPoint,
  fillColor: string,
  vbW = current.width ?? DEFAULT_VIEWBOX_W,
  vbH = current.height ?? DEFAULT_VIEWBOX_H,
): DrawStroke | null {
  const gridW = 220;
  const gridH = Math.max(120, Math.min(440, Math.round(gridW * (vbH / vbW))));
  const cellX = vbW / gridW;
  const cellY = vbH / gridH;
  const cellAvg = (cellX + cellY) / 2;

  const colorToId = new Map<string, number>();
  const getColorId = (hex: string): number => {
    const key = hex.trim().toUpperCase();
    const existing = colorToId.get(key);
    if (existing !== undefined) return existing;
    const next = colorToId.size + 1;
    colorToId.set(key, next);
    return next;
  };

  const bgId = getColorId(current.bg || DEFAULT_CANVAS_BG);
  const fillId = getColorId(fillColor);
  const grid = new Uint16Array(gridW * gridH);
  grid.fill(bgId);

  for (const stroke of current.strokes) {
    if (stroke.points.length === 0) continue;

    if (stroke.tool === 'fill') {
      const p = stroke.points[0];
      const sx = clampCoord(Math.floor(p.x / cellX), gridW);
      const sy = clampCoord(Math.floor(p.y / cellY), gridH);
      runGridFloodFill(grid, gridW, gridH, sx, sy, getColorId(stroke.color));
      continue;
    }

    if (stroke.tool === 'spray') {
      continue;
    }

    const strokeColorId = stroke.tool === 'eraser' ? bgId : getColorId(stroke.color);
    const effectiveWidth = stroke.tool === 'marker' ? stroke.width * 1.75 : stroke.width;
    const radiusCells = Math.max(0.72, (effectiveWidth * 0.36) / cellAvg);

    if (stroke.points.length === 1) {
      const p = stroke.points[0];
      rasterizeSegment(
        grid,
        gridW,
        gridH,
        p.x / cellX,
        p.y / cellY,
        p.x / cellX,
        p.y / cellY,
        radiusCells,
        strokeColorId,
      );
    } else {
      for (let i = 0; i < stroke.points.length - 1; i += 1) {
        const a = stroke.points[i];
        const b = stroke.points[i + 1];
        rasterizeSegment(
          grid,
          gridW,
          gridH,
          a.x / cellX,
          a.y / cellY,
          b.x / cellX,
          b.y / cellY,
          radiusCells,
          strokeColorId,
        );
      }
    }
  }

  const seedX = clampCoord(Math.floor(seedPoint.x / cellX), gridW);
  const seedY = clampCoord(Math.floor(seedPoint.y / cellY), gridH);
  const mask = runGridFloodFill(grid, gridW, gridH, seedX, seedY, fillId);
  if (!mask) return null;

  const fillPath = maskToCompactSvgPath(mask, gridW, gridH, cellX, cellY);
  if (!fillPath) return null;

  return {
    tool: 'fill',
    color: fillColor,
    width: 0,
    opacity: 1,
    points: [seedPoint],
    fillPath,
  };
}

export function getPromptForConversation(conversationId: string): string {
  let hash = 2166136261;
  for (let i = 0; i < conversationId.length; i += 1) {
    hash ^= conversationId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = Math.abs(hash) % DRAW_PROMPTS.length;
  return DRAW_PROMPTS[index];
}

export function extractDrawingId(mediaPath: string | null | undefined): string | null {
  if (!mediaPath || !mediaPath.startsWith('drawing:')) return null;
  const id = mediaPath.slice('drawing:'.length).trim();
  return id || null;
}

function normalizeDrawingData(raw: DrawingData | null | undefined): DrawingData {
  if (!raw || typeof raw !== 'object') return EMPTY_DRAWING;
  return {
    bg: typeof raw.bg === 'string' && raw.bg ? raw.bg : DEFAULT_CANVAS_BG,
    strokes: Array.isArray(raw.strokes) ? raw.strokes : [],
    ...(typeof raw.width === 'number' && raw.width > 0 ? { width: raw.width } : {}),
    ...(typeof raw.height === 'number' && raw.height > 0 ? { height: raw.height } : {}),
  };
}

function toMatchDrawing(row: MatchDrawingRow): MatchDrawing {
  return {
    id: row.id,
    conversationId: row.conversation_id,
    userId: row.user_id,
    prompt: row.prompt,
    drawingData: normalizeDrawingData(row.drawing_data),
    isReady: Boolean(row.is_ready),
    submittedAt: row.submitted_at,
    createdAt: row.created_at,
  };
}

const drawingColumns =
  'id, conversation_id, user_id, prompt, drawing_data, is_ready, submitted_at, created_at';

export async function upsertMatchDrawing(params: {
  conversationId: string;
  userId: string;
  prompt: string;
  drawingData: DrawingData;
  isReady: boolean;
}): Promise<MatchDrawing> {
  const { data, error } = await supabase
    .from('match_drawings')
    .upsert(
      {
        conversation_id: params.conversationId,
        user_id: params.userId,
        prompt: params.prompt,
        drawing_data: params.drawingData,
        is_ready: params.isReady,
        submitted_at: params.isReady ? new Date().toISOString() : null,
      },
      { onConflict: 'conversation_id,user_id' },
    )
    .select(drawingColumns)
    .single();

  if (error) throw error;
  return toMatchDrawing(data as MatchDrawingRow);
}

export async function fetchConversationDrawings(conversationId: string): Promise<MatchDrawing[]> {
  const { data, error } = await supabase
    .from('match_drawings')
    .select(drawingColumns)
    .eq('conversation_id', conversationId)
    .order('created_at', { ascending: true });

  if (error) throw error;
  return ((data ?? []) as MatchDrawingRow[]).map(toMatchDrawing);
}

export async function sendDrawingMessage(params: {
  conversationId: string;
  senderId: string;
  drawingId: string;
  prompt: string;
}): Promise<void> {
  const mediaPath = `drawing:${params.drawingId}`;

  const { data: existing } = await supabase
    .from('messages')
    .select('id')
    .eq('conversation_id', params.conversationId)
    .eq('sender_id', params.senderId)
    .eq('media_path', mediaPath)
    .maybeSingle();

  if (existing) return;

  const { error } = await supabase.from('messages').insert({
    conversation_id: params.conversationId,
    sender_id: params.senderId,
    message_type: 'image',
    content: params.prompt,
    media_path: mediaPath,
  });

  if (error) throw error;
}

export function subscribeToMatchDrawings(
  conversationId: string,
  onChange: (drawing: MatchDrawing) => void,
  onConnection?: (status: string) => void,
) {
  const channel: RealtimeChannel = supabase
    .channel(`match-drawings:${conversationId}`)
    .on(
      'postgres_changes',
      {
        event: 'INSERT',
        schema: 'public',
        table: 'match_drawings',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const row = payload.new as MatchDrawingRow | undefined;
        if (row?.id) onChange(toMatchDrawing(row));
      },
    )
    .on(
      'postgres_changes',
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'match_drawings',
        filter: `conversation_id=eq.${conversationId}`,
      },
      (payload) => {
        const row = payload.new as MatchDrawingRow | undefined;
        if (row?.id) onChange(toMatchDrawing(row));
      },
    )
    .subscribe((status) => onConnection?.(status));

  return () => {
    void supabase.removeChannel(channel);
  };
}
