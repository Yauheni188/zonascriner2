import type { Candle } from '../types/market.ts';
import { formatCompactBase, formatPrice } from './format.ts';

export type DrawingTool =
  | 'cursor'
  | 'trendline'
  | 'hline'
  | 'hray'
  | 'ray'
  | 'rect'
  | 'ruler'
  | 'long'
  | 'short'
  | 'frvp'
  | 'brush';

export interface DrawingPoint {
  time: number;
  price: number;
}

export type DrawableTool = Exclude<DrawingTool, 'cursor'>;

export interface DrawingToolStyle {
  color: string;
  lineWidth: number;
}

export const DRAWING_COLOR_PRESETS = [
  '#60a5fa',
  '#38bdf8',
  '#10b981',
  '#ef4444',
  '#f59e0b',
  '#a78bfa',
  '#f472b6',
  '#e2e8f0',
] as const;

export const DRAWING_WIDTH_OPTIONS = [1, 2, 3, 4] as const;

export const DEFAULT_TOOL_STYLES: Record<DrawableTool, DrawingToolStyle> = {
  trendline: { color: '#60a5fa', lineWidth: 2 },
  hline: { color: '#60a5fa', lineWidth: 1 },
  hray: { color: '#38bdf8', lineWidth: 1 },
  ray: { color: '#a78bfa', lineWidth: 2 },
  rect: { color: '#38bdf8', lineWidth: 1 },
  ruler: { color: '#3b82f6', lineWidth: 1 },
  long: { color: '#10b981', lineWidth: 1 },
  short: { color: '#ef4444', lineWidth: 1 },
  frvp: { color: '#ef4444', lineWidth: 2 },
  brush: { color: '#f59e0b', lineWidth: 2 },
};

export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    const r = parseInt(clean[0] + clean[0], 16);
    const g = parseInt(clean[1] + clean[1], 16);
    const b = parseInt(clean[2] + clean[2], 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  if (clean.length === 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return `rgba(96, 165, 250, ${alpha})`;
}

export interface ChartDrawing {
  id: string;
  type: DrawableTool;
  symbol: string;
  points: DrawingPoint[];
  /** Used by 'long' and 'short' positions: entry = points[0].price, endTime = points[1].time */
  tp?: number;
  sl?: number;
  color?: string;
  lineWidth?: number;
  locked?: boolean;
}

export type DragHandle =
  | 'body'
  | 'p0'
  | 'p1'
  | 'tp'
  | 'sl'
  | 'entry'
  | 'right';

export interface DrawingHit {
  id: string;
  handle: DragHandle;
}

export interface CoordinateHelpers {
  candles: Candle[];
  plotW: number;
  priceTop: number;
  priceBottom: number;
  pricePaneH: number;
  rightAxisW: number;
  tickSize: number;
  indexToX: (idx: number) => number;
  xToIndex: (x: number) => number;
  priceToY: (p: number) => number;
  yToPrice: (y: number) => number;
}

export interface VolumeProfileResult {
  bins: Array<{
    priceStart: number;
    priceEnd: number;
    midPrice: number;
    buyVol: number;
    sellVol: number;
    totalVol: number;
  }>;
  maxTotal: number;
  pocPrice: number;
  vahPrice: number;
  valPrice: number;
  totalVol: number;
  startIdx: number;
  endIdx: number;
}

/** Estimate bar duration in ms from the candle array. */
export function getStepMs(candles: Candle[]): number {
  if (candles.length < 2) return 60_000;
  const diffs: number[] = [];
  const start = Math.max(1, candles.length - 20);
  for (let i = start; i < candles.length; i++) {
    const d = candles[i].time - candles[i - 1].time;
    if (d > 0) diffs.push(d);
  }
  if (diffs.length === 0) return 60_000;
  diffs.sort((a, b) => a - b);
  return diffs[Math.floor(diffs.length / 2)];
}

/** Map an epoch timestamp to a fractional candle index (works outside range too). */
export function timeToVirtualIndex(time: number, candles: Candle[]): number {
  const n = candles.length;
  if (n === 0) return 0;
  if (n === 1) return 0;
  const step = getStepMs(candles);
  if (time <= candles[0].time) {
    return (time - candles[0].time) / step;
  }
  if (time >= candles[n - 1].time) {
    return n - 1 + (time - candles[n - 1].time) / step;
  }
  // Binary search
  let lo = 0;
  let hi = n - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const t = candles[mid].time;
    if (t === time) return mid;
    if (t < time) lo = mid + 1;
    else hi = mid - 1;
  }
  const idx = Math.max(0, hi);
  const t0 = candles[idx].time;
  const t1 = candles[idx + 1]?.time ?? t0 + step;
  const span = Math.max(1, t1 - t0);
  return idx + (time - t0) / span;
}

/** Map a fractional candle index to an epoch timestamp (extrapolated smoothly). */
export function virtualIndexToTime(vIdx: number, candles: Candle[]): number {
  const n = candles.length;
  if (n === 0) return Date.now();
  if (n === 1) return candles[0].time;
  const step = getStepMs(candles);
  if (vIdx <= 0) {
    return Math.round(candles[0].time + vIdx * step);
  }
  if (vIdx >= n - 1) {
    return Math.round(candles[n - 1].time + (vIdx - (n - 1)) * step);
  }
  const idx = Math.floor(vIdx);
  const frac = vIdx - idx;
  const t0 = candles[idx].time;
  const t1 = candles[idx + 1].time;
  return Math.round(t0 + frac * (t1 - t0));
}

/** Snap a point to the nearest candle OHLC when magnet mode is enabled. */
export function snapPointWithMagnet(
  x: number,
  y: number,
  helpers: CoordinateHelpers,
  enabled: boolean,
  thresholdPx = 42
): { point: DrawingPoint; snapped: boolean; snapX: number; snapY: number } {
  const { candles, xToIndex, yToPrice, indexToX, priceToY } = helpers;
  const vIdx = xToIndex(x);
  const rawPrice = yToPrice(y);

  if (!enabled || candles.length === 0) {
    return {
      point: { time: virtualIndexToTime(vIdx, candles), price: rawPrice },
      snapped: false,
      snapX: x,
      snapY: y,
    };
  }

  const nearestIdx = Math.max(0, Math.min(candles.length - 1, Math.round(vIdx)));
  const c = candles[nearestIdx];
  if (!c) {
    return {
      point: { time: virtualIndexToTime(vIdx, candles), price: rawPrice },
      snapped: false,
      snapX: x,
      snapY: y,
    };
  }

  const candidates = [c.open, c.high, c.low, c.close];
  let bestPrice = rawPrice;
  let bestDist = Infinity;
  for (const cand of candidates) {
    const d = Math.abs(priceToY(cand) - y);
    if (d < bestDist) {
      bestDist = d;
      bestPrice = cand;
    }
  }

  if (bestDist <= thresholdPx) {
    return {
      point: { time: c.time, price: bestPrice },
      snapped: true,
      snapX: indexToX(nearestIdx),
      snapY: priceToY(bestPrice),
    };
  }

  return {
    point: { time: c.time, price: rawPrice },
    snapped: false,
    snapX: indexToX(nearestIdx),
    snapY: y,
  };
}

/** Fixed Range Volume Profile computed across candles between two timestamps. */
export function computeFixedRangeVolumeProfile(
  candles: Candle[],
  timeA: number,
  timeB: number,
  binCount = 36
): VolumeProfileResult | null {
  if (candles.length === 0) return null;
  const tMin = Math.min(timeA, timeB);
  const tMax = Math.max(timeA, timeB);

  let startIdx = Math.max(0, Math.floor(timeToVirtualIndex(tMin, candles)));
  let endIdx = Math.min(candles.length - 1, Math.ceil(timeToVirtualIndex(tMax, candles)));
  if (startIdx > endIdx) [startIdx, endIdx] = [endIdx, startIdx];
  startIdx = Math.max(0, Math.min(candles.length - 1, startIdx));
  endIdx = Math.max(0, Math.min(candles.length - 1, endIdx));

  let minP = Infinity;
  let maxP = -Infinity;
  let totalVol = 0;

  for (let i = startIdx; i <= endIdx; i++) {
    const c = candles[i];
    if (!c) continue;
    if (c.low < minP) minP = c.low;
    if (c.high > maxP) maxP = c.high;
    totalVol += c.volume;
  }

  if (!Number.isFinite(minP) || !Number.isFinite(maxP) || totalVol <= 0) {
    return null;
  }

  const range = Math.max(maxP - minP, minP * 0.0005, 1e-9);
  const step = range / binCount;

  const bins = Array.from({ length: binCount }, (_, idx) => {
    const priceStart = minP + idx * step;
    const priceEnd = priceStart + step;
    return {
      priceStart,
      priceEnd,
      midPrice: (priceStart + priceEnd) / 2,
      buyVol: 0,
      sellVol: 0,
      totalVol: 0,
    };
  });

  for (let i = startIdx; i <= endIdx; i++) {
    const c = candles[i];
    if (!c || c.volume <= 0) continue;
    const b0 = Math.max(0, Math.min(binCount - 1, Math.floor((c.low - minP) / step)));
    const b1 = Math.max(0, Math.min(binCount - 1, Math.floor((c.high - minP) / step)));
    const spanBins = b1 - b0 + 1;
    const buyShare = c.volume > 0 ? Math.max(0, Math.min(1, c.takerBuyBaseVolume / c.volume)) : 0.5;
    const perBinVol = c.volume / spanBins;
    const perBinBuy = perBinVol * buyShare;
    const perBinSell = perBinVol * (1 - buyShare);

    for (let b = b0; b <= b1; b++) {
      bins[b].buyVol += perBinBuy;
      bins[b].sellVol += perBinSell;
      bins[b].totalVol += perBinVol;
    }
  }

  let pocIdx = 0;
  let maxTotal = 0;
  for (let i = 0; i < bins.length; i++) {
    if (bins[i].totalVol > maxTotal) {
      maxTotal = bins[i].totalVol;
      pocIdx = i;
    }
  }

  // Value Area 70% around POC
  const targetVa = totalVol * 0.7;
  let vaVol = bins[pocIdx].totalVol;
  let lo = pocIdx;
  let hi = pocIdx;
  while (vaVol < targetVa && (lo > 0 || hi < bins.length - 1)) {
    const upVol = hi < bins.length - 1 ? bins[hi + 1].totalVol : -1;
    const downVol = lo > 0 ? bins[lo - 1].totalVol : -1;
    if (upVol >= downVol && hi < bins.length - 1) {
      hi++;
      vaVol += bins[hi].totalVol;
    } else if (lo > 0) {
      lo--;
      vaVol += bins[lo].totalVol;
    } else {
      break;
    }
  }

  return {
    bins,
    maxTotal: Math.max(maxTotal, 1e-9),
    pocPrice: bins[pocIdx].midPrice,
    vahPrice: bins[hi].priceEnd,
    valPrice: bins[lo].priceStart,
    totalVol,
    startIdx,
    endIdx,
  };
}

function pointToSegDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function pointToRayDist(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) return Math.hypot(px - x1, py - y1);
  const t = Math.max(0, ((px - x1) * dx + (py - y1) * dy) / lenSq);
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function formatDuration(ms: number): string {
  const abs = Math.abs(ms);
  const mins = Math.round(abs / 60_000);
  if (mins < 60) return `${mins}м`;
  const hours = Math.floor(mins / 60);
  const remMins = mins % 60;
  if (hours < 24) return remMins > 0 ? `${hours}ч ${remMins}м` : `${hours}ч`;
  const days = Math.floor(hours / 24);
  const remH = hours % 24;
  return remH > 0 ? `${days}д ${remH}ч` : `${days}д`;
}

function drawHandle(ctx: CanvasRenderingContext2D, x: number, y: number, color = '#60a5fa'): void {
  ctx.save();
  ctx.fillStyle = '#0b0e14';
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.75;
  ctx.beginPath();
  ctx.arc(x, y, 4.5, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawPriceTag(
  ctx: CanvasRenderingContext2D,
  text: string,
  plotW: number,
  y: number,
  rightAxisW: number,
  bg: string,
  fg: string
): void {
  ctx.save();
  ctx.fillStyle = bg;
  ctx.fillRect(plotW + 1, y - 9, rightAxisW - 2, 18);
  ctx.fillStyle = fg;
  ctx.font = '600 10.5px "JetBrains Mono", monospace';
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(text, plotW + 5, y);
  ctx.restore();
}

export function hitTestDrawings(
  drawings: ChartDrawing[],
  x: number,
  y: number,
  helpers: CoordinateHelpers
): DrawingHit | null {
  const { candles, plotW, indexToX, priceToY } = helpers;
  const ptX = (p: DrawingPoint) => indexToX(timeToVirtualIndex(p.time, candles));
  const ptY = (p: DrawingPoint) => priceToY(p.price);

  const handleRadius = 8;
  const lineTol = 7;

  // Iterate top-most (last drawn) first
  for (let i = drawings.length - 1; i >= 0; i--) {
    const d = drawings[i];
    if (d.points.length === 0) continue;

    if (d.type === 'hline') {
      const py = ptY(d.points[0]);
      if (Math.abs(y - py) <= lineTol && x >= 0 && x <= plotW) {
        return { id: d.id, handle: 'body' };
      }
      continue;
    }

    if (d.type === 'hray') {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      if (Math.hypot(x - x1, y - y1) <= handleRadius) {
        return { id: d.id, handle: 'p0' };
      }
      if (x >= x1 - 4 && x <= plotW && Math.abs(y - y1) <= lineTol) {
        return { id: d.id, handle: 'body' };
      }
      continue;
    }

    if (d.type === 'trendline' && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      if (Math.hypot(x - x1, y - y1) <= handleRadius) return { id: d.id, handle: 'p0' };
      if (Math.hypot(x - x2, y - y2) <= handleRadius) return { id: d.id, handle: 'p1' };
      if (pointToSegDist(x, y, x1, y1, x2, y2) <= lineTol) return { id: d.id, handle: 'body' };
      continue;
    }

    if (d.type === 'ray' && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      if (Math.hypot(x - x1, y - y1) <= handleRadius) return { id: d.id, handle: 'p0' };
      if (Math.hypot(x - x2, y - y2) <= handleRadius) return { id: d.id, handle: 'p1' };
      if (pointToRayDist(x, y, x1, y1, x2, y2) <= lineTol) return { id: d.id, handle: 'body' };
      continue;
    }

    if ((d.type === 'rect' || d.type === 'ruler' || d.type === 'frvp') && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      if (Math.hypot(x - x1, y - y1) <= handleRadius) return { id: d.id, handle: 'p0' };
      if (Math.hypot(x - x2, y - y2) <= handleRadius) return { id: d.id, handle: 'p1' };

      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      if (d.type === 'frvp') {
        if (x >= left - 4 && x <= right + 4 && y >= helpers.priceTop && y <= helpers.priceBottom) {
          return { id: d.id, handle: 'body' };
        }
      } else {
        const top = Math.min(y1, y2);
        const bot = Math.max(y1, y2);
        if (x >= left - 4 && x <= right + 4 && y >= top - 4 && y <= bot + 4) {
          return { id: d.id, handle: 'body' };
        }
      }
      continue;
    }

    if ((d.type === 'long' || d.type === 'short') && d.points.length >= 2 && d.tp !== undefined && d.sl !== undefined) {
      const x1 = ptX(d.points[0]);
      const x2 = ptX(d.points[1]);
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const yEntry = priceToY(d.points[0].price);
      const yTp = priceToY(d.tp);
      const ySl = priceToY(d.sl);
      const yTop = Math.min(yTp, ySl, yEntry);
      const yBot = Math.max(yTp, ySl, yEntry);

      if (Math.hypot(x - left, y - yEntry) <= handleRadius) return { id: d.id, handle: 'entry' };
      if (Math.hypot(x - right, y - yEntry) <= handleRadius) return { id: d.id, handle: 'right' };
      if (Math.hypot(x - left, y - yTp) <= handleRadius || (x >= left && x <= right && Math.abs(y - yTp) <= 6)) {
        return { id: d.id, handle: 'tp' };
      }
      if (Math.hypot(x - left, y - ySl) <= handleRadius || (x >= left && x <= right && Math.abs(y - ySl) <= 6)) {
        return { id: d.id, handle: 'sl' };
      }
      if (x >= left && x <= right && y >= yTop && y <= yBot) {
        return { id: d.id, handle: 'body' };
      }
      continue;
    }

    if (d.type === 'brush' && d.points.length >= 2) {
      for (let j = 1; j < d.points.length; j++) {
        const ax = ptX(d.points[j - 1]);
        const ay = ptY(d.points[j - 1]);
        const bx = ptX(d.points[j]);
        const by = ptY(d.points[j]);
        if (pointToSegDist(x, y, ax, ay, bx, by) <= lineTol + 2) {
          return { id: d.id, handle: 'body' };
        }
      }
    }
  }

  return null;
}

export function drawAllDrawings(
  ctx: CanvasRenderingContext2D,
  drawings: ChartDrawing[],
  draft: ChartDrawing | null,
  selectedId: string | null,
  helpers: CoordinateHelpers,
  magnetPoint: { x: number; y: number } | null
): void {
  const { candles, plotW, priceTop, priceBottom, pricePaneH, rightAxisW, tickSize, indexToX, priceToY } = helpers;
  const ptX = (p: DrawingPoint) => indexToX(timeToVirtualIndex(p.time, candles));
  const ptY = (p: DrawingPoint) => priceToY(p.price);

  const axisTags: Array<() => void> = [];

  const renderOne = (d: ChartDrawing, isSelected: boolean, isDraft: boolean) => {
    if (d.points.length === 0) return;
    const baseStyle = DEFAULT_TOOL_STYLES[d.type];
    const strokeW = Math.max(1, Math.min(6, d.lineWidth ?? baseStyle.lineWidth));
    const isLocked = Boolean(d.locked);
    const drawHandleIfActive = (hx: number, hy: number, c: string) => {
      if (isLocked) {
        ctx.save();
        ctx.fillStyle = '#0b0e14';
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.5;
        ctx.fillRect(hx - 4, hy - 4, 8, 8);
        ctx.strokeRect(hx - 4, hy - 4, 8, 8);
        ctx.restore();
      } else {
        drawHandle(ctx, hx, hy, c);
      }
    };

    ctx.save();
    if (isDraft) ctx.globalAlpha = 0.92;

    if (d.type === 'hline') {
      const p = d.points[0].price;
      const y = Math.round(ptY(d.points[0])) + 0.5;
      if (y >= priceTop - 4 && y <= priceBottom + 4) {
        const color = d.color || baseStyle.color;
        ctx.strokeStyle = color;
        ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(plotW, y);
        ctx.stroke();

        if (isSelected) {
          drawHandleIfActive(plotW * 0.25, y, color);
          drawHandleIfActive(plotW * 0.75, y, color);
        }
        axisTags.push(() => {
          drawPriceTag(ctx, formatPrice(p, tickSize), plotW, y, rightAxisW, color, '#08101c');
        });
      }
    } else if (d.type === 'hray') {
      const p = d.points[0].price;
      const x1 = ptX(d.points[0]);
      const y = Math.round(ptY(d.points[0])) + 0.5;
      if (y >= priceTop - 4 && y <= priceBottom + 4 && x1 <= plotW) {
        const color = d.color || baseStyle.color;
        ctx.strokeStyle = color;
        ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
        ctx.beginPath();
        ctx.moveTo(Math.max(0, x1), y);
        ctx.lineTo(plotW, y);
        ctx.stroke();

        if (isSelected || isDraft) {
          drawHandleIfActive(x1, y, color);
        } else {
          ctx.fillStyle = color;
          ctx.beginPath();
          ctx.arc(x1, y, 2.5, 0, Math.PI * 2);
          ctx.fill();
        }
        axisTags.push(() => {
          drawPriceTag(ctx, formatPrice(p, tickSize), plotW, y, rightAxisW, color, '#08101c');
        });
      }
    } else if (d.type === 'trendline' && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      const color = d.color || baseStyle.color;

      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      if (isSelected || isDraft) {
        drawHandleIfActive(x1, y1, color);
        drawHandleIfActive(x2, y2, color);
      }
    } else if (d.type === 'ray' && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy);
      const color = d.color || baseStyle.color;

      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      if (len > 0.5) {
        const extend = (plotW + pricePaneH) * 2;
        ctx.lineTo(x1 + (dx / len) * extend, y1 + (dy / len) * extend);
      } else {
        ctx.lineTo(x2, y2);
      }
      ctx.stroke();

      if (isSelected || isDraft) {
        drawHandleIfActive(x1, y1, color);
        drawHandleIfActive(x2, y2, color);
      }
    } else if (d.type === 'rect' && d.points.length >= 2) {
      const x1 = ptX(d.points[0]);
      const y1 = ptY(d.points[0]);
      const x2 = ptX(d.points[1]);
      const y2 = ptY(d.points[1]);
      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const w = Math.abs(x2 - x1);
      const h = Math.abs(y2 - y1);
      const color = d.color || baseStyle.color;

      ctx.fillStyle = hexToRgba(color, isSelected ? 0.24 : 0.14);
      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
      ctx.fillRect(left, top, w, h);
      ctx.strokeRect(left, top, w, h);

      if (isSelected || isDraft) {
        drawHandleIfActive(x1, y1, color);
        drawHandleIfActive(x2, y2, color);
      }
    } else if (d.type === 'ruler' && d.points.length >= 2) {
      const p0 = d.points[0];
      const p1 = d.points[1];
      const idx0 = timeToVirtualIndex(p0.time, candles);
      const idx1 = timeToVirtualIndex(p1.time, candles);
      const x1 = indexToX(idx0);
      const y1 = priceToY(p0.price);
      const x2 = indexToX(idx1);
      const y2 = priceToY(p1.price);

      const left = Math.min(x1, x2);
      const top = Math.min(y1, y2);
      const w = Math.abs(x2 - x1);
      const h = Math.abs(y2 - y1);

      const diffPrice = p1.price - p0.price;
      const pct = p0.price > 0 ? (diffPrice / p0.price) * 100 : 0;
      const isUp = diffPrice >= 0;
      const bars = Math.abs(Math.round(idx1 - idx0));
      const dur = formatDuration(p1.time - p0.time);

      // Sum volume inside range
      const i0 = Math.max(0, Math.min(candles.length - 1, Math.round(Math.min(idx0, idx1))));
      const i1 = Math.max(0, Math.min(candles.length - 1, Math.round(Math.max(idx0, idx1))));
      let sumVol = 0;
      for (let k = i0; k <= i1; k++) {
        sumVol += candles[k]?.volume ?? 0;
      }

      const mainColor = d.color || (isUp ? '#3b82f6' : '#ef4444');
      const fillBg = hexToRgba(mainColor, 0.16);

      ctx.fillStyle = fillBg;
      ctx.fillRect(left, top, w, h);
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = isSelected ? strokeW + 0.6 : strokeW;
      ctx.strokeRect(left, top, w, h);

      // Cross arrows inside ruler
      ctx.save();
      ctx.strokeStyle = hexToRgba(mainColor, 0.85);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(x1, (y1 + y2) / 2);
      ctx.lineTo(x2, (y1 + y2) / 2);
      ctx.moveTo((x1 + x2) / 2, y1);
      ctx.lineTo((x1 + x2) / 2, y2);
      ctx.stroke();
      ctx.restore();

      // Label card positioned above/below box
      const line1 = `${diffPrice >= 0 ? '+' : ''}${formatPrice(Math.abs(diffPrice), tickSize)} (${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%)`;
      const line2 = `${bars} баров, ${dur} · Об. ${formatCompactBase(sumVol)}`;
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      const tw1 = ctx.measureText(line1).width;
      ctx.font = '10px "Manrope", sans-serif';
      const tw2 = ctx.measureText(line2).width;
      const boxW = Math.max(tw1, tw2) + 18;
      const boxH = 38;
      const boxX = Math.max(4, Math.min(plotW - boxW - 4, (left + left + w) / 2 - boxW / 2));
      const boxY = isUp
        ? Math.max(priceTop + 2, top - boxH - 6)
        : Math.min(priceBottom - boxH - 2, top + h + 6);

      ctx.fillStyle = hexToRgba(mainColor, 0.92);
      ctx.fillRect(boxX, boxY, boxW, boxH);
      ctx.strokeStyle = mainColor;
      ctx.lineWidth = 1;
      ctx.strokeRect(boxX, boxY, boxW, boxH);

      ctx.fillStyle = '#ffffff';
      ctx.font = '600 10.5px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(line1, boxX + boxW / 2, boxY + 6);
      ctx.font = '10px "Manrope", sans-serif';
      ctx.fillStyle = 'rgba(255,255,255,0.92)';
      ctx.fillText(line2, boxX + boxW / 2, boxY + 21);

      if (isSelected || isDraft) {
        drawHandleIfActive(x1, y1, mainColor);
        drawHandleIfActive(x2, y2, mainColor);
      }
    } else if ((d.type === 'long' || d.type === 'short') && d.points.length >= 2 && d.tp !== undefined && d.sl !== undefined) {
      const entry = d.points[0].price;
      const tp = d.tp;
      const sl = d.sl;
      const x1 = ptX(d.points[0]);
      const x2 = ptX(d.points[1]);
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const w = Math.max(36, right - left);

      const yEntry = priceToY(entry);
      const yTp = priceToY(tp);
      const ySl = priceToY(sl);

      const profitTop = Math.min(yEntry, yTp);
      const profitH = Math.abs(yTp - yEntry);
      const lossTop = Math.min(yEntry, ySl);
      const lossH = Math.abs(ySl - yEntry);
      const accent = d.color || (d.type === 'long' ? '#10b981' : '#ef4444');
      const tpColor = d.type === 'long' ? accent : '#10b981';
      const slColor = d.type === 'short' ? accent : '#ef4444';

      // Profit zone & Loss zone
      ctx.fillStyle = hexToRgba(tpColor, 0.22);
      ctx.fillRect(left, profitTop, w, profitH);
      ctx.fillStyle = hexToRgba(slColor, 0.22);
      ctx.fillRect(left, lossTop, w, lossH);

      // Borders
      ctx.strokeStyle = hexToRgba(tpColor, 0.85);
      ctx.lineWidth = isSelected ? strokeW + 0.5 : strokeW;
      ctx.strokeRect(left, profitTop, w, profitH);
      ctx.strokeStyle = hexToRgba(slColor, 0.85);
      ctx.strokeRect(left, lossTop, w, lossH);

      // Entry center line
      ctx.strokeStyle = '#e2e8f0';
      ctx.lineWidth = Math.max(1.2, strokeW);
      ctx.beginPath();
      ctx.moveTo(left, yEntry);
      ctx.lineTo(left + w, yEntry);
      ctx.stroke();

      // Calculations
      const risk = Math.abs(entry - sl);
      const reward = Math.abs(tp - entry);
      const rr = risk > 0 ? reward / risk : 0;
      const tpPct = entry > 0 ? ((tp - entry) / entry) * 100 : 0;
      const slPct = entry > 0 ? ((sl - entry) / entry) * 100 : 0;

      // Center R:R pill
      const rrText = `${d.type === 'long' ? 'LONG' : 'SHORT'} · R:R ${rr.toFixed(2)}`;
      ctx.font = '600 10px "JetBrains Mono", monospace';
      const rw = ctx.measureText(rrText).width + 12;
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(left + w / 2 - rw / 2, yEntry - 9, rw, 18);
      ctx.strokeStyle = isLocked ? '#f59e0b' : rr >= 1.5 ? '#10b981' : '#64748b';
      ctx.lineWidth = 1;
      ctx.strokeRect(left + w / 2 - rw / 2, yEntry - 9, rw, 18);
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(rrText, left + w / 2, yEntry);

      // TP / SL labels inside edges
      if (profitH >= 16) {
        ctx.fillStyle = '#6ee7b7';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = d.type === 'long' ? 'top' : 'bottom';
        ctx.fillText(
          `TP ${formatPrice(tp, tickSize)} (${tpPct >= 0 ? '+' : ''}${tpPct.toFixed(2)}%)`,
          left + 6,
          d.type === 'long' ? profitTop + 4 : profitTop + profitH - 4
        );
      }
      if (lossH >= 16) {
        ctx.fillStyle = '#fca5a5';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = d.type === 'long' ? 'bottom' : 'top';
        ctx.fillText(
          `SL ${formatPrice(sl, tickSize)} (${slPct >= 0 ? '+' : ''}${slPct.toFixed(2)}%)`,
          left + 6,
          d.type === 'long' ? lossTop + lossH - 4 : lossTop + 4
        );
      }

      if (isSelected || isDraft) {
        drawHandleIfActive(left, yEntry, '#e2e8f0');
        drawHandleIfActive(left + w, yEntry, '#e2e8f0');
        drawHandleIfActive(left, yTp, tpColor);
        drawHandleIfActive(left, ySl, slColor);
      }

      if (isSelected) {
        axisTags.push(() => {
          drawPriceTag(ctx, formatPrice(tp, tickSize), plotW, yTp, rightAxisW, tpColor, '#08101c');
          drawPriceTag(ctx, formatPrice(sl, tickSize), plotW, ySl, rightAxisW, slColor, '#08101c');
        });
      }
    } else if (d.type === 'frvp' && d.points.length >= 2) {
      const profile = computeFixedRangeVolumeProfile(candles, d.points[0].time, d.points[1].time, 36);
      const x1 = indexToX(profile ? profile.startIdx - 0.5 : timeToVirtualIndex(d.points[0].time, candles));
      const x2 = indexToX(profile ? profile.endIdx + 0.5 : timeToVirtualIndex(d.points[1].time, candles));
      const left = Math.min(x1, x2);
      const right = Math.max(x1, x2);
      const rangeW = Math.max(24, right - left);
      const pocColor = d.color || baseStyle.color;

      // Vertical range rails
      ctx.save();
      ctx.strokeStyle = isSelected ? hexToRgba(pocColor, 0.85) : 'rgba(148, 163, 184, 0.45)';
      ctx.lineWidth = isSelected ? 1.5 : 1;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      ctx.moveTo(left, priceTop);
      ctx.lineTo(left, priceBottom);
      ctx.moveTo(right, priceTop);
      ctx.lineTo(right, priceBottom);
      ctx.stroke();
      ctx.restore();

      if (profile) {
        const yVah = priceToY(profile.vahPrice);
        const yVal = priceToY(profile.valPrice);
        const maxBarW = Math.min(rangeW * 0.78, Math.max(60, rangeW));

        // Subtle Value Area 70% backdrop
        ctx.fillStyle = hexToRgba(pocColor, 0.08);
        ctx.fillRect(left, Math.min(yVah, yVal), rangeW, Math.abs(yVal - yVah));

        for (const bin of profile.bins) {
          if (bin.totalVol <= 0) continue;
          const yTop = priceToY(bin.priceEnd);
          const yBot = priceToY(bin.priceStart);
          const h = Math.max(1.5, yBot - yTop - 0.5);
          const inVA = bin.midPrice >= profile.valPrice && bin.midPrice <= profile.vahPrice;

          const totalW = (bin.totalVol / profile.maxTotal) * maxBarW;
          const buyW = (bin.buyVol / bin.totalVol) * totalW;
          const sellW = totalW - buyW;

          ctx.fillStyle = inVA ? 'rgba(20, 184, 166, 0.62)' : 'rgba(51, 65, 85, 0.52)';
          ctx.fillRect(left, yTop, buyW, h);
          ctx.fillStyle = inVA ? 'rgba(244, 63, 94, 0.58)' : 'rgba(71, 85, 105, 0.42)';
          ctx.fillRect(left + buyW, yTop, sellW, h);
        }

        // POC line
        const yPoc = Math.round(priceToY(profile.pocPrice)) + 0.5;
        ctx.strokeStyle = pocColor;
        ctx.lineWidth = strokeW;
        ctx.beginPath();
        ctx.moveTo(left, yPoc);
        ctx.lineTo(right, yPoc);
        ctx.stroke();

        // POC / VAH / VAL labels
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = pocColor;
        ctx.fillText(`POC ${formatPrice(profile.pocPrice, tickSize)}`, left + 4, yPoc - 2);

        ctx.fillStyle = '#93c5fd';
        ctx.font = '9px "JetBrains Mono", monospace';
        ctx.fillText(`VAH`, right - 26, Math.max(priceTop + 10, yVah - 2));
        ctx.textBaseline = 'top';
        ctx.fillText(`VAL`, right - 26, Math.min(priceBottom - 10, yVal + 2));

        // Total range volume badge at top
        ctx.fillStyle = 'rgba(15, 23, 42, 0.85)';
        const lbl = `VP · ${formatCompactBase(profile.totalVol)}`;
        ctx.font = '600 9.5px "JetBrains Mono", monospace';
        const lw = ctx.measureText(lbl).width + 10;
        ctx.fillRect(left + 4, priceTop + 4, lw, 16);
        ctx.fillStyle = '#cbd5e1';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(lbl, left + 9, priceTop + 12);
      }

      if (isSelected || isDraft) {
        drawHandleIfActive(ptX(d.points[0]), ptY(d.points[0]), pocColor);
        drawHandleIfActive(ptX(d.points[1]), ptY(d.points[1]), pocColor);
      }
    } else if (d.type === 'brush' && d.points.length >= 2) {
      const color = d.color || baseStyle.color;
      ctx.strokeStyle = color;
      ctx.lineWidth = isSelected ? strokeW + 0.8 : strokeW;
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.beginPath();
      d.points.forEach((p, idx) => {
        const px = ptX(p);
        const py = ptY(p);
        if (idx === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();

      if (isSelected) {
        drawHandleIfActive(ptX(d.points[0]), ptY(d.points[0]), color);
        drawHandleIfActive(ptX(d.points[d.points.length - 1]), ptY(d.points[d.points.length - 1]), color);
      }
    }

    ctx.restore();
  };

  // Render inside price-pane clip
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, plotW, pricePaneH);
  ctx.clip();

  for (const d of drawings) {
    renderOne(d, d.id === selectedId, false);
  }
  if (draft) {
    renderOne(draft, false, true);
  }

  // Magnet snap indicator ring
  if (magnetPoint) {
    ctx.save();
    ctx.strokeStyle = '#60a5fa';
    ctx.fillStyle = 'rgba(96, 165, 250, 0.2)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(magnetPoint.x, magnetPoint.y, 6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  ctx.restore();

  // Draw right-axis price tags outside clip
  for (const fn of axisTags) fn();
}
