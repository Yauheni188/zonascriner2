import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  RotateCcw,
  RefreshCw,
  Layers,
  SlidersHorizontal,
  ChevronDown,
  Check,
  PenTool,
  Trash2,
  Lock,
  Unlock,
  Settings,
} from 'lucide-react';
import { DrawingToolbar } from './DrawingToolbar.tsx';
import { IndicatorSettingsEditor } from './IndicatorSettingsEditor.tsx';
import { LiquidationSettingsModal } from './LiquidationSettingsModal.tsx';
import { type ChartAppearanceSettings } from '../lib/chartAppearance.ts';
import {
  DEFAULT_INDICATOR_HIGHLIGHT,
  INDICATOR_ITEMS,
  isIndicatorModified,
  type IndicatorHighlightMap,
  type IndicatorSettings,
  type LiquidationSettings,
} from '../lib/indicatorSettings.ts';
import {
  DEFAULT_TOOL_STYLES,
  DRAWING_COLOR_PRESETS,
  DRAWING_WIDTH_OPTIONS,
  drawAllDrawings,
  hexToRgba,
  hitTestDrawings,
  snapPointWithMagnet,
  timeToVirtualIndex,
  virtualIndexToTime,
  type ChartDrawing,
  type CoordinateHelpers,
  type DragHandle,
  type DrawableTool,
  type DrawingPoint,
  type DrawingTool,
  type DrawingToolStyle,
} from '../lib/drawings.ts';
import type {
  Candle,
  ForceOrderEvent,
  FVGZone,
  IndicatorToggles,
  InducementShelf,
  LiquidationCluster,
  LiquiditySweep,
  OrderBookWall,
  POIFilterOptions,
  POIZone,
  StructureBreak,
  SwingRange,
  Timeframe,
} from '../types/market.ts';
import {
  formatCompactBase,
  formatCompactUSD,
  formatPrice,
  formatShortTime,
  timeframeLabel,
} from '../lib/format.ts';
import {
  buildSweptLiquidityHeatmap,
  heatmapColor,
} from '../lib/liquidityHeatmap.ts';

interface TradingChartProps {
  symbol: string;
  interval: Timeframe;
  onIntervalChange: (tf: Timeframe) => void;
  candles: Candle[];
  tickSize: number;
  zones: POIZone[];
  htfZones: POIZone[];
  fvgs: FVGZone[];
  structureBreaks: StructureBreak[];
  sweeps: LiquiditySweep[];
  inducements: InducementShelf[];
  swingRange: SwingRange;
  orderBookWalls: OrderBookWall[];
  liquidationClusters: LiquidationCluster[];
  liquidations: ForceOrderEvent[];
  toggles: IndicatorToggles;
  onToggleIndicator: (key: keyof IndicatorToggles) => void;
  poiFilters: POIFilterOptions;
  defaultPoiFilters: POIFilterOptions;
  indicatorSettings: IndicatorSettings;
  onUpdateIndicatorSection: <K extends keyof IndicatorSettings>(
    section: K,
    patch: Partial<IndicatorSettings[K]>
  ) => void;
  onApplyLiquidationSettings?: (
    next: LiquidationSettings,
    applyToAll: boolean
  ) => void;
  onUpdatePoiFilters: (patch: Partial<POIFilterOptions>) => void;
  onResetIndicatorSettings: (key: keyof IndicatorToggles) => void;
  highlightedZoneId: string | null;
  loading: boolean;
  error: string | null;
  onRefresh: () => void;
  onOpenStrategyModal: () => void;
  freshPoiCount: number;
  chartAppearance: ChartAppearanceSettings;
  indicatorHighlights: IndicatorHighlightMap;
  onOpenChartSettings: () => void;
}

const TIMEFRAMES: Timeframe[] = ['5m', '15m', '1h', '4h', '1d'];

const INDICATOR_GROUPS: Array<{ id: 'poi' | 'market'; title: string }> = [
  { id: 'poi', title: 'Структура и зоны (POI)' },
  { id: 'market', title: 'Ликвидность и объёмы' },
];

const LS_DRAWINGS = 'potok_drawings_v1';
const LS_DRAW_TOOLBAR_OPEN = 'potok_draw_toolbar_open_v1';
const LS_DRAW_MAGNET = 'potok_draw_magnet_v1';
const LS_DRAW_STYLES = 'potok_draw_styles_v1';

const TOOL_LABELS: Record<DrawingTool, string> = {
  cursor: 'Курсор',
  trendline: 'Трендовая линия',
  hline: 'Горизонтальная линия',
  hray: 'Горизонтальный луч',
  ray: 'Луч',
  rect: 'Прямоугольник',
  ruler: 'Линейка',
  long: 'Позиция Long',
  short: 'Позиция Short',
  frvp: 'Профиль объёма',
  brush: 'Кисть',
};

export const TradingChart: React.FC<TradingChartProps> = ({
  symbol,
  interval,
  onIntervalChange,
  candles,
  tickSize,
  zones,
  htfZones,
  fvgs,
  structureBreaks,
  sweeps,
  inducements,
  swingRange,
  orderBookWalls,
  liquidationClusters,
  liquidations,
  toggles,
  onToggleIndicator,
  poiFilters,
  defaultPoiFilters,
  indicatorSettings,
  onUpdateIndicatorSection,
  onApplyLiquidationSettings,
  onUpdatePoiFilters,
  onResetIndicatorSettings,
  highlightedZoneId,
  loading,
  error,
  onRefresh,
  onOpenStrategyModal,
  freshPoiCount,
  chartAppearance,
  indicatorHighlights,
  onOpenChartSettings,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  const [size, setSize] = useState({ width: 800, height: 520 });
  const [visibleCount, setVisibleCount] = useState(110);
  const [rightOffset, setRightOffset] = useState(12); // blank bars to the right for projections
  const [priceZoom, setPriceZoom] = useState(1); // 1 = auto-fit
  const [priceOffsetRatio, setPriceOffsetRatio] = useState(0); // vertical shift as fraction of span
  const [isDragging, setIsDragging] = useState(false);
  const [hoverIdx, setHoverIdx] = useState<number | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number } | null>(null);
  const [indicatorsOpen, setIndicatorsOpen] = useState(false);
  const [editingIndicatorKey, setEditingIndicatorKey] = useState<keyof IndicatorToggles | null>(null);
  const [liqModalOpen, setLiqModalOpen] = useState(false);
  const indicatorsMenuRef = useRef<HTMLDivElement | null>(null);
  const bookTrailRef = useRef<{
    symbol: string;
    lastCapturedAt: number;
    snapshots: Array<{ time: number; walls: OrderBookWall[] }>;
  }>({ symbol: '', lastCapturedAt: 0, snapshots: [] });

  // Drawing tools state (persisted locally)
  const [drawToolbarOpen, setDrawToolbarOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(LS_DRAW_TOOLBAR_OPEN);
      if (saved === 'true' || saved === 'false') return saved === 'true';
    } catch {
      // ignore
    }
    return true;
  });
  const [activeTool, setActiveTool] = useState<DrawingTool>('cursor');
  const [magnet, setMagnet] = useState<boolean>(() => {
    try {
      return localStorage.getItem(LS_DRAW_MAGNET) === 'true';
    } catch {
      return false;
    }
  });
  const [drawings, setDrawings] = useState<ChartDrawing[]>(() => {
    try {
      const raw = localStorage.getItem(LS_DRAWINGS);
      if (raw) {
        const parsed = JSON.parse(raw) as ChartDrawing[];
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return [];
  });
  const [toolStyles, setToolStyles] = useState<Record<DrawableTool, DrawingToolStyle>>(() => {
    try {
      const raw = localStorage.getItem(LS_DRAW_STYLES);
      if (raw) {
        const parsed = JSON.parse(raw) as Partial<Record<DrawableTool, Partial<DrawingToolStyle>>>;
        const merged = { ...DEFAULT_TOOL_STYLES };
        for (const k of Object.keys(DEFAULT_TOOL_STYLES) as DrawableTool[]) {
          if (parsed[k]) {
            merged[k] = {
              color: typeof parsed[k]?.color === 'string' ? parsed[k]!.color! : DEFAULT_TOOL_STYLES[k].color,
              lineWidth:
                typeof parsed[k]?.lineWidth === 'number'
                  ? parsed[k]!.lineWidth!
                  : DEFAULT_TOOL_STYLES[k].lineWidth,
            };
          }
        }
        return merged;
      }
    } catch {
      // ignore
    }
    return DEFAULT_TOOL_STYLES;
  });
  const [draftDrawing, setDraftDrawing] = useState<ChartDrawing | null>(null);
  const [selectedDrawingId, setSelectedDrawingId] = useState<string | null>(null);
  const [selectedMenuOpen, setSelectedMenuOpen] = useState(false);
  const selectedMenuRef = useRef<HTMLDivElement | null>(null);
  const [contextMenu, setContextMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const contextMenuRef = useRef<HTMLDivElement | null>(null);
  const [magnetSnapPos, setMagnetSnapPos] = useState<{ x: number; y: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(LS_DRAW_TOOLBAR_OPEN, String(drawToolbarOpen));
    } catch {
      // ignore
    }
  }, [drawToolbarOpen]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_DRAW_MAGNET, String(magnet));
    } catch {
      // ignore
    }
  }, [magnet]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_DRAWINGS, JSON.stringify(drawings));
    } catch {
      // ignore
    }
  }, [drawings]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_DRAW_STYLES, JSON.stringify(toolStyles));
    } catch {
      // ignore
    }
  }, [toolStyles]);

  useEffect(() => {
    if (!selectedDrawingId) {
      setSelectedMenuOpen(false);
      setContextMenu(null);
    }
  }, [selectedDrawingId]);

  useEffect(() => {
    if (!selectedMenuOpen && !contextMenu) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (selectedMenuOpen && selectedMenuRef.current?.contains(target)) return;
      if (contextMenu && contextMenuRef.current?.contains(target)) return;
      setSelectedMenuOpen(false);
      setContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSelectedMenuOpen(false);
        setContextMenu(null);
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [selectedMenuOpen, contextMenu]);

  const symbolDrawings = useMemo(
    () => drawings.filter((d) => d.symbol === symbol),
    [drawings, symbol]
  );

  const lockedDrawingsCount = useMemo(
    () => symbolDrawings.filter((d) => Boolean(d.locked)).length,
    [symbolDrawings]
  );
  const unlockedDrawingsCount = symbolDrawings.length - lockedDrawingsCount;

  const selectedDrawing = useMemo(
    () => symbolDrawings.find((d) => d.id === selectedDrawingId) || null,
    [symbolDrawings, selectedDrawingId]
  );

  const updateToolStyle = useCallback((tool: DrawableTool, patch: Partial<DrawingToolStyle>) => {
    setToolStyles((prev) => ({
      ...prev,
      [tool]: { ...prev[tool], ...patch },
    }));
  }, []);

  const updateDrawingById = useCallback((id: string, patch: Partial<ChartDrawing>) => {
    setDrawings((prev) => prev.map((d) => (d.id === id ? { ...d, ...patch } : d)));
  }, []);

  const toggleDrawingLock = useCallback((id: string) => {
    setDrawings((prev) =>
      prev.map((d) => (d.id === id ? { ...d, locked: !d.locked } : d))
    );
  }, []);

  const setToolLockAll = useCallback(
    (tool: DrawableTool, locked: boolean) => {
      setDrawings((prev) =>
        prev.map((d) => (d.symbol === symbol && d.type === tool ? { ...d, locked } : d))
      );
    },
    [symbol]
  );

  const deleteDrawingById = useCallback((id: string) => {
    setDrawings((prev) => prev.filter((d) => !(d.id === id && !d.locked)));
    setSelectedDrawingId((cur) => (cur === id ? null : cur));
  }, []);

  const clearSymbolDrawings = useCallback(() => {
    setDrawings((prev) => prev.filter((d) => d.symbol !== symbol || Boolean(d.locked)));
    setSelectedDrawingId((cur) => {
      const target = drawings.find((d) => d.id === cur);
      return target?.locked ? cur : null;
    });
    setDraftDrawing(null);
  }, [symbol, drawings]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.key === 'Escape') {
        if (selectedMenuOpen || contextMenu) {
          setSelectedMenuOpen(false);
          setContextMenu(null);
        } else if (draftDrawing) {
          setDraftDrawing(null);
        } else if (activeTool !== 'cursor') {
          setActiveTool('cursor');
        } else if (selectedDrawingId) {
          setSelectedDrawingId(null);
        }
      } else if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        selectedDrawingId &&
        !selectedDrawing?.locked
      ) {
        deleteDrawingById(selectedDrawingId);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [draftDrawing, activeTool, selectedDrawingId, selectedDrawing?.locked, selectedMenuOpen, deleteDrawingById]);

  useEffect(() => {
    if (!indicatorsOpen) {
      setEditingIndicatorKey(null);
      return;
    }
    const handlePointerDown = (e: MouseEvent) => {
      if (
        indicatorsMenuRef.current &&
        !indicatorsMenuRef.current.contains(e.target as Node)
      ) {
        setIndicatorsOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (editingIndicatorKey) setEditingIndicatorKey(null);
        else setIndicatorsOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [indicatorsOpen, editingIndicatorKey]);

  const activeIndicatorsCount = useMemo(
    () => INDICATOR_ITEMS.filter((item) => toggles[item.key]).length,
    [toggles]
  );

  // Record timestamped live snapshots of the 5000-level order book for Bookmap-style thermal trail
  useEffect(() => {
    if (orderBookWalls.length === 0) return;
    const now = Date.now();
    if (bookTrailRef.current.symbol !== symbol) {
      bookTrailRef.current = {
        symbol,
        lastCapturedAt: now,
        snapshots: [{ time: now, walls: orderBookWalls }],
      };
      return;
    }
    if (now - bookTrailRef.current.lastCapturedAt >= 3000) {
      bookTrailRef.current.lastCapturedAt = now;
      bookTrailRef.current.snapshots.push({ time: now, walls: orderBookWalls });
      if (bookTrailRef.current.snapshots.length > 100) {
        bookTrailRef.current.snapshots.shift();
      }
    }
  }, [symbol, orderBookWalls]);

  const liquidityHeatmapData = useMemo(() => {
    if (!toggles.liquidityHeatmap) return null;
    const s = indicatorSettings.liquidityHeatmap;
    return buildSweptLiquidityHeatmap(
      candles,
      liquidationClusters,
      s.bins,
      s.lookback,
      s.minIntensity / 100
    );
  }, [
    toggles.liquidityHeatmap,
    candles,
    liquidationClusters,
    indicatorSettings.liquidityHeatmap.bins,
    indicatorSettings.liquidityHeatmap.lookback,
    indicatorSettings.liquidityHeatmap.minIntensity,
  ]);

  useEffect(() => {
    if (!indicatorsOpen) {
      setEditingIndicatorKey(null);
    }
  }, [indicatorsOpen]);

  const setAllIndicators = useCallback(
    (enabled: boolean) => {
      for (const item of INDICATOR_ITEMS) {
        if (toggles[item.key] !== enabled) {
          onToggleIndicator(item.key);
        }
      }
    },
    [toggles, onToggleIndicator]
  );

  const dragRef = useRef<{
    active: boolean;
    mode: 'pan' | 'price' | 'drawEdit' | 'brush';
    startX: number;
    startY: number;
    startOffset: number;
    startPriceOffsetRatio: number;
    startZoom: number;
    editId?: string;
    editHandle?: DragHandle;
    editStartDrawing?: ChartDrawing;
    editStartPoint?: DrawingPoint;
    editStartVIdx?: number;
  }>({
    active: false,
    mode: 'pan',
    startX: 0,
    startY: 0,
    startOffset: 12,
    startPriceOffsetRatio: 0,
    startZoom: 1,
  });

  const twoPointDownRef = useRef<{ x: number; y: number } | null>(null);

  // Reset viewport gently on symbol or interval change
  useEffect(() => {
    setRightOffset(12);
    setVisibleCount(110);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
    setHoverIdx(null);
    setDraftDrawing(null);
    setSelectedDrawingId(null);
    setMagnetSnapPos(null);
  }, [symbol, interval]);

  const lastJumpedZoneRef = useRef<string | null>(null);

  // Center chart slightly only when the user selects a new POI zone in the inspector
  useEffect(() => {
    if (!highlightedZoneId) {
      lastJumpedZoneRef.current = null;
      return;
    }
    if (lastJumpedZoneRef.current === highlightedZoneId || candles.length === 0) return;
    const z = [...zones, ...htfZones].find((item) => item.id === highlightedZoneId);
    if (!z || z.source === 'HTF') return;
    lastJumpedZoneRef.current = highlightedZoneId;
    const barsFromEnd = candles.length - z.originIndex;
    if (barsFromEnd > visibleCount - 10) {
      setVisibleCount(Math.min(candles.length, Math.max(110, barsFromEnd + 24)));
    }
    setRightOffset(12);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
  }, [highlightedZoneId, zones, htfZones, candles.length, visibleCount]);

  // Observe container resize for crisp high-DPI Canvas
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const w = Math.floor(entry.contentRect.width);
        const h = Math.floor(entry.contentRect.height);
        if (w > 50 && h > 50) {
          setSize({ width: w, height: h });
        }
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const resetView = useCallback(() => {
    setVisibleCount(110);
    setRightOffset(12);
    setPriceZoom(1);
    setPriceOffsetRatio(0);
  }, []);

  // Precompute cumulative volume delta across candles
  const cvdSeries = useMemo(() => {
    const arr: number[] = [];
    let running = 0;
    for (const c of candles) {
      running += c.delta;
      arr.push(running);
    }
    return arr;
  }, [candles]);

  // Shared coordinate helpers for Canvas rendering & drawing hit-tests/snapping
  const getCoordinateHelpers = useCallback((): CoordinateHelpers | null => {
    if (candles.length === 0) return null;
    const rightAxisW = 78;
    const bottomAxisH = 26;
    const plotW = Math.max(100, size.width - rightAxisW);
    const totalPlotH = size.height - bottomAxisH;
    const cvdPaneH = toggles.cvd
      ? Math.max(64, Math.round(totalPlotH * (indicatorSettings.cvd.paneHeightPct / 100)))
      : 0;
    const pricePaneH = Math.max(180, totalPlotH - cvdPaneH);
    const priceTop = 10;
    const priceBottom = pricePaneH - 8;
    const pricePlotH = priceBottom - priceTop;

    const clampedVisible = Math.max(24, Math.min(candles.length, visibleCount));
    const endVirtual = candles.length + rightOffset;
    const startVirtual = endVirtual - clampedVisible;
    const barW = plotW / clampedVisible;

    const visStart = Math.max(0, Math.floor(startVirtual));
    const visEnd = Math.min(candles.length - 1, Math.ceil(endVirtual));

    let minP = Infinity;
    let maxP = -Infinity;
    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (!c) continue;
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
    }
    const lastPrice = candles[candles.length - 1].close;
    if (!Number.isFinite(minP) || !Number.isFinite(maxP)) {
      minP = lastPrice * 0.99;
      maxP = lastPrice * 1.01;
    }
    const baseSpan = Math.max(maxP - minP, lastPrice * 0.002);
    const halfSpan = (baseSpan * 0.56) / Math.max(0.25, Math.min(4, priceZoom));
    const fullSpan = halfSpan * 2;
    const midP = (maxP + minP) / 2 + priceOffsetRatio * fullSpan;
    const pMax = midP + halfSpan;
    const pMin = midP - halfSpan;
    const pRange = Math.max(pMax - pMin, lastPrice * 0.0005);

    const indexToX = (idx: number) => (idx - startVirtual + 0.5) * barW;
    const xToIndex = (x: number) => startVirtual + x / barW - 0.5;
    const priceToY = (p: number) => priceTop + ((pMax - p) / pRange) * pricePlotH;
    const yToPrice = (y: number) => pMax - ((y - priceTop) / pricePlotH) * pRange;

    return {
      candles,
      plotW,
      priceTop,
      priceBottom,
      pricePaneH,
      rightAxisW,
      tickSize,
      indexToX,
      xToIndex,
      priceToY,
      yToPrice,
    };
  }, [candles, size.width, size.height, toggles.cvd, indicatorSettings.cvd.paneHeightPct, visibleCount, rightOffset, priceZoom, priceOffsetRatio, tickSize]);

  // Draw chart on Canvas2D
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = size.width;
    const H = size.height;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // Background (solid or gradient like TradingView)
    const bgCfg = chartAppearance.background;
    if (bgCfg.type === 'gradient') {
      const bgGrad = ctx.createLinearGradient(0, 0, 0, H);
      bgGrad.addColorStop(0, bgCfg.gradientTop);
      bgGrad.addColorStop(1, bgCfg.gradientBottom);
      ctx.fillStyle = bgGrad;
    } else {
      ctx.fillStyle = bgCfg.color;
    }
    ctx.fillRect(0, 0, W, H);

    if (candles.length === 0) return;

    const rightAxisW = 78;
    const bottomAxisH = 26;
    const plotW = Math.max(100, W - rightAxisW);
    const totalPlotH = H - bottomAxisH;
    const cvdPaneH = toggles.cvd
      ? Math.max(64, Math.round(totalPlotH * (indicatorSettings.cvd.paneHeightPct / 100)))
      : 0;
    const pricePaneH = Math.max(180, totalPlotH - cvdPaneH);
    const priceTop = 10;
    const priceBottom = pricePaneH - 8;
    const pricePlotH = priceBottom - priceTop;

    // Visible candle window
    const clampedVisible = Math.max(24, Math.min(candles.length, visibleCount));
    const endVirtual = candles.length + rightOffset;
    const startVirtual = endVirtual - clampedVisible;
    const barW = plotW / clampedVisible;
    const candleBodyW = Math.max(2, Math.min(14, barW * 0.68));

    const indexToX = (idx: number) => (idx - startVirtual + 0.5) * barW;

    const visStart = Math.max(0, Math.floor(startVirtual));
    const visEnd = Math.min(candles.length - 1, Math.ceil(endVirtual));

    let minP = Infinity;
    let maxP = -Infinity;
    let maxVol = 0;
    let minCvd = Infinity;
    let maxCvd = -Infinity;

    for (let i = visStart; i <= visEnd; i++) {
      const c = candles[i];
      if (!c) continue;
      if (c.low < minP) minP = c.low;
      if (c.high > maxP) maxP = c.high;
      if (c.volume > maxVol) maxVol = c.volume;
      const cvd = cvdSeries[i] ?? 0;
      if (cvd < minCvd) minCvd = cvd;
      if (cvd > maxCvd) maxCvd = cvd;
    }

    // Expand Y range slightly and apply vertical pan offset
    const lastPrice = candles[candles.length - 1].close;
    const baseSpan = Math.max(maxP - minP, lastPrice * 0.002);
    const halfSpan = (baseSpan * 0.56) / Math.max(0.25, Math.min(4, priceZoom));
    const fullSpan = halfSpan * 2;
    const midP = (maxP + minP) / 2 + priceOffsetRatio * fullSpan;
    const pMax = midP + halfSpan;
    const pMin = midP - halfSpan;
    const pRange = Math.max(pMax - pMin, lastPrice * 0.0005);

    const priceToY = (p: number) => priceTop + ((pMax - p) / pRange) * pricePlotH;
    const yToPrice = (y: number) => pMax - ((y - priceTop) / pricePlotH) * pRange;

    // 1. Subtle Grid Lines & Axis Ticks
    const gridCfg = chartAppearance.grid;
    const scaleCfg = chartAppearance.scales;
    const drawHorzGrid = gridCfg.mode === 'both' || gridCfg.mode === 'horz';
    const drawVertGrid = gridCfg.mode === 'both' || gridCfg.mode === 'vert';

    ctx.lineWidth = 1;
    const hLines = 6;
    ctx.font = '11px "JetBrains Mono", monospace';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';

    for (let i = 0; i <= hLines; i++) {
      const y = priceTop + (pricePlotH * i) / hLines;
      const priceVal = yToPrice(y);
      if (drawHorzGrid && gridCfg.horzOpacity > 0) {
        ctx.strokeStyle = hexToRgba(gridCfg.horzColor, gridCfg.horzOpacity / 100);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(y) + 0.5);
        ctx.lineTo(plotW, Math.round(y) + 0.5);
        ctx.stroke();
      }

      ctx.fillStyle = scaleCfg.textColor;
      ctx.fillText(formatPrice(priceVal, tickSize), plotW + 6, y);
    }

    // Vertical time grid
    const vStep = Math.max(1, Math.floor(clampedVisible / 8));
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    for (let i = Math.ceil(startVirtual / vStep) * vStep; i <= visEnd; i += vStep) {
      if (i < 0 || i >= candles.length) continue;
      const x = Math.round(indexToX(i)) + 0.5;
      if (drawVertGrid && gridCfg.vertOpacity > 0) {
        ctx.strokeStyle = hexToRgba(gridCfg.vertColor, gridCfg.vertOpacity / 100);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H - bottomAxisH);
        ctx.stroke();
      }

      const includeDate = interval === '4h' || interval === '1d' || interval === '1h';
      ctx.fillStyle = scaleCfg.textColor;
      ctx.fillText(formatShortTime(candles[i].time, includeDate), x, H - bottomAxisH + 6);
    }

    // Clip main price pane
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, 0, plotW, pricePaneH);
    ctx.clip();

    // 1b. Liquidity Heatmap (CoinGlass-style swept stop/liquidation pools + live 5000-level resting order book heat)
    if (toggles.liquidityHeatmap) {
      const hm = indicatorSettings.liquidityHeatmap;
      const hmOpacity = hm.opacity / 100;
      if (liquidityHeatmapData && liquidityHeatmapData.segments.length > 0) {
        const lastBarX = indexToX(candles.length - 1);
        for (const seg of liquidityHeatmapData.segments) {
          if (seg.swept && !hm.showSwept) continue;
          const x1 = Math.max(0, indexToX(seg.startIdx));
          const x2 = seg.swept ? Math.min(plotW, indexToX(seg.endIdx)) : plotW;
          if (x2 <= x1 || x1 > plotW) continue;
          const yTop = priceToY(seg.priceEnd);
          const yBot = priceToY(seg.priceStart);
          if (yBot < priceTop - 2 || yTop > priceBottom + 2) continue;

          const h = Math.max(2, yBot - yTop);
          const baseAlpha =
            (seg.swept ? 0.08 + seg.intensity * 0.24 : 0.14 + seg.intensity * 0.36) * hmOpacity;
          ctx.fillStyle = heatmapColor(seg.intensity, baseAlpha);
          ctx.fillRect(x1, yTop, x2 - x1, h);

          // Highlight unswept live magnetic pools with a crisp hot core line
          if (!seg.swept && seg.intensity >= 0.72 && h >= 3 && x2 > lastBarX - 10) {
            ctx.fillStyle = heatmapColor(Math.min(1, seg.intensity + 0.12), 0.55 * hmOpacity);
            ctx.fillRect(x1, yTop + h * 0.35, x2 - x1, Math.max(1.2, h * 0.3));
          }
        }
      }

      // Live 5000-level Binance Futures resting order book walls rendered as thermal Bookmap bands from last candle to price axis
      if (hm.showBookTrail && orderBookWalls.length > 0) {
        const trail = bookTrailRef.current.symbol === symbol ? bookTrailRef.current.snapshots : [];
        const liveStartX = Math.max(0, Math.min(plotW - 12, indexToX(candles.length - 1)));
        const liveWidth = Math.max(12, plotW - liveStartX);
        const stepW = trail.length > 1 ? Math.max(2, liveWidth / (trail.length + 1)) : liveWidth;

        // Recorded live snapshots inside the right margin
        if (trail.length > 1) {
          for (let si = 0; si < trail.length; si++) {
            const snap = trail[si];
            const sx = liveStartX + si * stepW;
            if (sx >= plotW) break;
            for (const w of snap.walls) {
              if (w.intensity < Math.max(0.1, hm.minIntensity / 100)) continue;
              const yTop = priceToY(w.priceEnd);
              const yBot = priceToY(w.priceStart);
              if (yBot < priceTop - 2 || yTop > priceBottom + 2) continue;
              ctx.fillStyle = heatmapColor(w.intensity, (0.14 + w.intensity * 0.42) * hmOpacity);
              ctx.fillRect(sx, yTop, stepW + 0.5, Math.max(2, yBot - yTop));
            }
          }
        } else {
          for (const w of orderBookWalls) {
            if (w.intensity < Math.max(0.1, hm.minIntensity / 100)) continue;
            const yTop = priceToY(w.priceEnd);
            const yBot = priceToY(w.priceStart);
            if (yBot < priceTop - 2 || yTop > priceBottom + 2) continue;
            ctx.fillStyle = heatmapColor(w.intensity, (0.16 + w.intensity * 0.44) * hmOpacity);
            ctx.fillRect(liveStartX, yTop, liveWidth, Math.max(2, yBot - yTop));
          }
        }
      }

      // Compact thermal color scale legend (bottom-left of price pane)
      if (hm.showScale) {
        const scaleW = 7;
        const scaleH = 74;
        const scaleX = 10;
        const scaleY = pricePaneH - scaleH - 12;
        if (scaleY > 40) {
          const grad = ctx.createLinearGradient(0, scaleY, 0, scaleY + scaleH);
          grad.addColorStop(0, heatmapColor(1, 0.92));
          grad.addColorStop(0.28, heatmapColor(0.75, 0.85));
          grad.addColorStop(0.55, heatmapColor(0.5, 0.78));
          grad.addColorStop(0.8, heatmapColor(0.25, 0.7));
          grad.addColorStop(1, heatmapColor(0, 0.55));
          ctx.fillStyle = grad;
          ctx.fillRect(scaleX, scaleY, scaleW, scaleH);
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.3)';
          ctx.lineWidth = 1;
          ctx.strokeRect(scaleX - 0.5, scaleY - 0.5, scaleW + 1, scaleH + 1);

          ctx.fillStyle = '#cbd5e1';
          ctx.font = '9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'top';
          const maxLabel = liquidityHeatmapData?.maxValue
            ? formatCompactUSD(liquidityHeatmapData.maxValue)
            : 'Макс';
          ctx.fillText(maxLabel, scaleX + scaleW + 5, scaleY - 1);
          ctx.fillStyle = '#64748b';
          ctx.textBaseline = 'bottom';
          ctx.fillText('0', scaleX + scaleW + 5, scaleY + scaleH + 1);
        }
      }
    }

    // 2. Premium / Discount / Equilibrium Zones
    if (toggles.premiumDiscount && swingRange.high > swingRange.low) {
      const pd = indicatorSettings.premiumDiscount;
      const eqY = priceToY(swingRange.equilibrium);
      const hiY = Math.max(priceTop, priceToY(swingRange.high));
      const loY = Math.min(priceBottom, priceToY(swingRange.low));
      const pdAlpha = pd.opacity / 100;

      if (eqY > hiY) {
        ctx.fillStyle = `rgba(239, 68, 68, ${pdAlpha.toFixed(3)})`;
        ctx.fillRect(0, hiY, plotW, eqY - hiY);
      }
      if (loY > eqY) {
        ctx.fillStyle = `rgba(16, 185, 129, ${pdAlpha.toFixed(3)})`;
        ctx.fillRect(0, eqY, plotW, loY - eqY);
      }

      if (pd.showEquilibrium && eqY >= priceTop && eqY <= priceBottom) {
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.38)';
        ctx.setLineDash([4, 4]);
        ctx.beginPath();
        ctx.moveTo(0, Math.round(eqY) + 0.5);
        ctx.lineTo(plotW, Math.round(eqY) + 0.5);
        ctx.stroke();
        ctx.setLineDash([]);
        if (pd.showLabels) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = '10px "Manrope", sans-serif';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'bottom';
          ctx.fillText('Equilibrium 50%', 8, eqY - 3);
        }
        ctx.restore();
      }
    }

    // 3. Orderbook Liquidity Heatmap Overlay (Binance Depth Walls)
    if (toggles.orderbookHeatmap && orderBookWalls.length > 0) {
      const ob = indicatorSettings.orderbookHeatmap;
      const minInt = ob.minIntensity / 100;
      const obScale = ob.opacity / 45;
      const maxBarW = plotW * (ob.barWidthPct / 100);
      for (const wall of orderBookWalls) {
        if (wall.intensity < minInt) continue;
        const yTop = priceToY(wall.priceEnd);
        const yBot = priceToY(wall.priceStart);
        if (yBot < priceTop - 4 || yTop > priceBottom + 4) continue;
        const h = Math.max(2, yBot - yTop);
        const alpha = Math.min(0.85, (0.04 + wall.intensity * 0.18) * obScale);

        if (ob.showTrail) {
          ctx.fillStyle =
            wall.side === 'bid'
              ? `rgba(20, 184, 166, ${alpha.toFixed(3)})`
              : `rgba(244, 63, 94, ${alpha.toFixed(3)})`;
          ctx.fillRect(0, yTop, plotW, h);
        }

        // Strong liquidity wall bar anchored to right edge
        const barLen = Math.min(maxBarW, 18 + wall.intensity * (maxBarW * 0.92));
        const barAlpha = Math.min(0.95, (0.18 + wall.intensity * 0.45) * obScale);
        ctx.fillStyle =
          wall.side === 'bid'
            ? `rgba(20, 184, 166, ${barAlpha.toFixed(3)})`
            : `rgba(244, 63, 94, ${barAlpha.toFixed(3)})`;
        ctx.fillRect(plotW - barLen, yTop, barLen, h);

        if (ob.showLabels && wall.intensity >= Math.max(minInt, 0.52) && h >= 4) {
          ctx.fillStyle = wall.side === 'bid' ? '#5eead4' : '#fda4af';
          ctx.font = '9.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'right';
          ctx.textBaseline = 'middle';
          ctx.fillText(
            `${formatCompactUSD(wall.notional)}`,
            plotW - barLen - 4,
            yTop + h / 2
          );
        }
      }
    }

    // 4. Liquidation Levels (crisp dashed horizontal lines colored by intensity, stopping on sweep)
    const renderedLiqLines: Array<{
      cl: LiquidationCluster;
      x1: number;
      x2: number;
      y: number;
      rgb: string;
    }> = [];
    const renderedLiveLiqs: Array<{
      evt: ForceOrderEvent;
      x: number;
      y: number;
      r: number;
    }> = [];

    if (toggles.liquidations && liquidationClusters.length > 0) {
      const lq = indicatorSettings.liquidations;
      const rightEdgeX = Math.min(plotW, indexToX(candles.length - 1 + 4));

      ctx.save();
      ctx.lineCap = 'butt';
      let drawn = 0;
      for (const cl of liquidationClusters) {
        if (drawn >= lq.maxLevels) break;
        const levKey = `x${cl.leverage}` as keyof typeof lq.leverages;
        if (!lq.leverages[levKey]) continue;
        if (cl.estimatedNotional < lq.minVolumeUsd) continue;
        if (cl.swept && (!lq.showHistorical || lq.historyOpacity <= 0)) continue;

        const y = Math.round(priceToY(cl.midPrice)) + 0.5;
        if (y < priceTop || y > priceBottom) continue;

        const x1 = Math.max(0, indexToX(cl.originIndex));
        const x2 =
          cl.swept && cl.sweptIndex !== null
            ? Math.min(plotW, indexToX(cl.sweptIndex))
            : rightEdgeX;
        if (x2 <= x1 + 2) continue;

        const rgb =
          cl.intensity >= 0.68
            ? '132, 204, 22'
            : cl.intensity >= 0.35
            ? '20, 184, 166'
            : '59, 130, 246';

        const alpha = cl.swept
          ? Math.min(0.95, (lq.historyOpacity / 100) * (0.42 + cl.intensity * 0.36))
          : Math.min(0.96, 0.72 + cl.intensity * 0.24);

        if (!cl.swept && cl.intensity >= 0.68) {
          ctx.setLineDash([]);
          ctx.strokeStyle = `rgba(${rgb}, ${(alpha * 0.22).toFixed(3)})`;
          ctx.lineWidth = 3.5;
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();
        }

        ctx.setLineDash([4, 2]);
        ctx.strokeStyle = `rgba(${rgb}, ${alpha.toFixed(3)})`;
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();

        renderedLiqLines.push({ cl, x1, x2, y, rgb });
        drawn++;
      }
      ctx.restore();
    }

    // 5. FVG (Fair Value Gaps / Imbalances)
    if (toggles.fvg) {
      const fvgS = indicatorSettings.fvg;
      const filteredFvgs = fvgs
        .filter((f) => {
          if (fvgS.freshOnly && f.mitigated) return false;
          if (fvgS.minSizePct > 0) {
            const pct = ((f.top - f.bottom) / Math.max(f.bottom, 1e-9)) * 100;
            if (pct < fvgS.minSizePct) return false;
          }
          return true;
        })
        .slice(-fvgS.maxZones);
      const freshAlpha = fvgS.opacity / 100;
      const mitAlpha = Math.max(0.02, freshAlpha * 0.35);

      for (const f of filteredFvgs) {
        if (f.mitigated && f.mitigatedIndex !== null && f.mitigatedIndex < visStart) continue;
        const x1 = Math.max(0, indexToX(f.startIndex));
        const endIdx = f.mitigated && f.mitigatedIndex !== null ? f.mitigatedIndex : candles.length + rightOffset;
        const x2 = Math.min(plotW, indexToX(endIdx));
        if (x2 <= x1) continue;
        const yTop = priceToY(f.top);
        const yBot = priceToY(f.bottom);
        if (yBot < priceTop || yTop > priceBottom) continue;

        ctx.fillStyle =
          f.direction === 'bullish'
            ? f.mitigated
              ? `rgba(16, 185, 129, ${mitAlpha.toFixed(3)})`
              : `rgba(16, 185, 129, ${freshAlpha.toFixed(3)})`
            : f.mitigated
            ? `rgba(239, 68, 68, ${mitAlpha.toFixed(3)})`
            : `rgba(239, 68, 68, ${freshAlpha.toFixed(3)})`;
        ctx.fillRect(x1, yTop, x2 - x1, Math.max(2, yBot - yTop));

        if (fvgS.showLabels && !f.mitigated && yBot - yTop >= 9 && x2 - x1 >= 34) {
          ctx.fillStyle = f.direction === 'bullish' ? 'rgba(110, 231, 183, 0.7)' : 'rgba(252, 165, 165, 0.7)';
          ctx.font = '9px "JetBrains Mono", monospace';
          ctx.textAlign = 'left';
          ctx.textBaseline = 'middle';
          ctx.fillText('FVG', x1 + 4, (yTop + yBot) / 2);
        }
      }
    }

    // 7. POI Zones (HTF first behind, then LTF)
    const drawZone = (z: POIZone, isHTF: boolean) => {
      const zCfg = isHTF ? indicatorSettings.mtf : indicatorSettings.poi;
      const isHighlighted = highlightedZoneId === z.id;
      const startX = isHTF ? Math.max(plotW * 0.12, 0) : Math.max(0, indexToX(z.originIndex));
      const endX = z.mitigated && z.mitigatedIndex !== null && !isHTF
        ? Math.min(plotW, indexToX(z.mitigatedIndex))
        : plotW;
      if (endX <= startX) return;

      const yTop = priceToY(z.top);
      const yBot = priceToY(z.bottom);
      if (yBot < priceTop - 2 || yTop > priceBottom + 2) return;
      const h = Math.max(4, yBot - yTop);
      const isDemand = z.direction === 'demand';

      const baseOp = zCfg.opacity / 100;
      let fillAlpha = isHTF
        ? baseOp
        : z.mitigated
        ? Math.max(0.03, baseOp * 0.25)
        : z.strength === 'high'
        ? baseOp
        : baseOp * 0.72;
      if (isHighlighted) fillAlpha = Math.min(0.65, baseOp + 0.12);

      ctx.fillStyle = isDemand
        ? `rgba(16, 185, 129, ${fillAlpha.toFixed(2)})`
        : `rgba(239, 68, 68, ${fillAlpha.toFixed(2)})`;
      ctx.fillRect(startX, yTop, endX - startX, h);

      ctx.save();
      ctx.strokeStyle = isDemand
        ? isHighlighted
          ? 'rgba(52, 211, 153, 0.95)'
          : z.mitigated
          ? 'rgba(16, 185, 129, 0.3)'
          : 'rgba(16, 185, 129, 0.72)'
        : isHighlighted
        ? 'rgba(248, 113, 113, 0.95)'
        : z.mitigated
        ? 'rgba(239, 68, 68, 0.3)'
        : 'rgba(239, 68, 68, 0.72)';
      ctx.lineWidth = isHighlighted ? 1.5 : 1;
      if (z.mitigated || isHTF) ctx.setLineDash(isHTF ? [5, 3] : [3, 3]);
      ctx.strokeRect(startX + 0.5, yTop + 0.5, endX - startX - 1, h - 1);
      ctx.restore();

      // Label inside zone
      if (zCfg.showLabels && h >= 12 && endX - startX >= 52) {
        const tagParts: string[] = [];
        if (isHTF) tagParts.push(timeframeLabel(z.timeframe));
        tagParts.push(z.kind === 'OB' ? 'OB' : 'S/D');
        tagParts.push(isDemand ? 'Спрос' : 'Предл.');
        if (z.mitigated) tagParts.push('(тест)');
        else if (z.hasFVG) tagParts.push('+FVG');
        if (z.hasLiquiditySweep) tagParts.push('+Swp');

        ctx.fillStyle = isDemand ? '#6ee7b7' : '#fca5a5';
        ctx.font = `${isHighlighted ? '600 ' : ''}10px "Manrope", sans-serif`;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(tagParts.join(' '), startX + 6, yTop + h / 2);
      }
    };

    if (toggles.mtf && htfZones.length > 0) {
      for (const hz of htfZones.slice(0, indicatorSettings.mtf.maxZones)) drawZone(hz, true);
    }
    if (toggles.poi && zones.length > 0) {
      for (const z of zones.slice(0, indicatorSettings.poi.maxZones)) drawZone(z, false);
    }

    // 8. Market Structure Breaks (BOS / CHoCH)
    if (toggles.structure) {
      const st = indicatorSettings.structure;
      const filteredBreaks = structureBreaks
        .filter((sb) => (sb.type === 'BOS' ? st.showBOS : st.showCHoCH))
        .slice(-st.maxBreaks);

      ctx.save();
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      for (const sb of filteredBreaks) {
        if (sb.toIndex < visStart - 10) continue;
        const x1 = Math.max(0, indexToX(sb.fromIndex));
        const x2 = Math.min(plotW, indexToX(sb.toIndex));
        const y = Math.round(priceToY(sb.level)) + 0.5;
        if (y < priceTop || y > priceBottom || x2 <= x1 + 4) continue;

        ctx.strokeStyle = sb.direction === 'bullish' ? 'rgba(52, 211, 153, 0.72)' : 'rgba(248, 113, 113, 0.72)';
        ctx.lineWidth = st.lineWidth;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(x1, y);
        ctx.lineTo(x2, y);
        ctx.stroke();

        if (st.showLabels) {
          ctx.fillStyle = sb.direction === 'bullish' ? '#34d399' : '#f87171';
          ctx.textBaseline = sb.direction === 'bullish' ? 'bottom' : 'top';
          ctx.fillText(sb.type, (x1 + x2) / 2, sb.direction === 'bullish' ? y - 2 : y + 2);
        }
      }
      ctx.restore();
    }

    // 9. Inducement (EQH / EQL) & Liquidity Sweeps
    if (toggles.sweepsAndIdm) {
      const swS = indicatorSettings.sweepsAndIdm;
      ctx.save();
      if (swS.showIDM) {
        for (const idm of inducements) {
          if (swS.freshOnly && idm.swept) continue;
          if (idm.secondIndex < visStart - 5) continue;
          const x1 = Math.max(0, indexToX(idm.firstIndex));
          const x2 = Math.min(plotW, indexToX(idm.secondIndex) + 12);
          const y = Math.round(priceToY(idm.price)) + 0.5;
          if (y < priceTop || y > priceBottom) continue;

          ctx.strokeStyle = idm.swept ? 'rgba(245, 158, 11, 0.35)' : 'rgba(245, 158, 11, 0.85)';
          ctx.setLineDash([2, 2]);
          ctx.beginPath();
          ctx.moveTo(x1, y);
          ctx.lineTo(x2, y);
          ctx.stroke();

          if (swS.showLabels) {
            ctx.fillStyle = idm.swept ? 'rgba(251, 191, 36, 0.5)' : '#fbbf24';
            ctx.font = '9.5px "JetBrains Mono", monospace';
            ctx.textAlign = 'center';
            ctx.textBaseline = idm.kind === 'EQH' ? 'bottom' : 'top';
            ctx.fillText(
              idm.swept ? `${idm.kind}✓` : `IDM ${idm.kind}`,
              (x1 + x2) / 2,
              idm.kind === 'EQH' ? y - 3 : y + 3
            );
          }
        }
      }
      ctx.setLineDash([]);

      if (swS.showSweeps) {
        for (const sw of sweeps) {
          if (sw.index < visStart || sw.index > visEnd) continue;
          const x = indexToX(sw.index);
          const y = priceToY(sw.extremePrice) + (sw.direction === 'bullish' ? 11 : -11);
          if (y < priceTop - 8 || y > priceBottom + 8) continue;

          ctx.fillStyle = '#fbbf24';
          ctx.beginPath();
          ctx.arc(x, y, 3, 0, Math.PI * 2);
          ctx.fill();

          if (swS.showLabels) {
            ctx.font = '9px "Manrope", sans-serif';
            ctx.textAlign = 'center';
            ctx.textBaseline = sw.direction === 'bullish' ? 'top' : 'bottom';
            ctx.fillText('Swp', x, sw.direction === 'bullish' ? y + 4 : y - 4);
          }
        }
      }
      ctx.restore();
    }

    // 9b. Volume Overlay directly on main price chart (configurable height, opacity, SMA)
    if (toggles.volume && maxVol > 0) {
      const volS = indicatorSettings.volume;
      const volOverlayMaxH = Math.max(30, Math.round(pricePaneH * (volS.heightPct / 100)));
      const volBaseY = pricePaneH;
      const volAlpha = volS.opacity / 100;
      for (let i = visStart; i <= visEnd; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const h = (c.volume / maxVol) * volOverlayMaxH;
        const isBull = c.close >= c.open;
        ctx.fillStyle = isBull
          ? `rgba(16, 185, 129, ${volAlpha.toFixed(3)})`
          : `rgba(239, 68, 68, ${volAlpha.toFixed(3)})`;
        ctx.fillRect(x - candleBodyW / 2, volBaseY - h, candleBodyW, h);
      }

      if (volS.showMA && volS.maLength >= 2) {
        const period = volS.maLength;
        ctx.save();
        ctx.beginPath();
        ctx.strokeStyle = '#f59e0b';
        ctx.lineWidth = 1.25;
        let started = false;
        let rollingSum = 0;
        const startLoop = Math.max(0, visStart - period + 1);
        for (let i = startLoop; i <= visEnd; i++) {
          rollingSum += candles[i]?.volume ?? 0;
          if (i - startLoop >= period) {
            rollingSum -= candles[i - period]?.volume ?? 0;
          }
          const count = Math.min(period, i - startLoop + 1);
          if (i >= visStart && count >= 1) {
            const avg = rollingSum / count;
            const x = indexToX(i);
            const y = volBaseY - (avg / maxVol) * volOverlayMaxH;
            if (!started) {
              ctx.moveTo(x, y);
              started = true;
            } else {
              ctx.lineTo(x, y);
            }
          }
        }
        if (started) ctx.stroke();
        ctx.restore();
      }

      const hoveredVol =
        hoverIdx !== null && candles[hoverIdx]
          ? candles[hoverIdx].volume
          : candles[candles.length - 1]?.volume ?? 0;
      ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
      ctx.font = '10px "Manrope", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'bottom';
      ctx.fillText(
        `Объём · ${formatCompactBase(hoveredVol)}${volS.showMA ? ` · MA(${volS.maLength})` : ''}`,
        8,
        pricePaneH - 4
      );
    }

    // 10. Candlesticks or OHLC Bars (with customizable TradingView-style colors)
    const candleCfg = chartAppearance.candles;
    const barCfg = chartAppearance.bars;
    const isBarsMode = chartAppearance.seriesType === 'bars';

    if (isBarsMode) {
      const tickHalf = Math.max(2, Math.min(candleBodyW * 0.55, 8));
      const lineW = barCfg.thinBars
        ? 1
        : candleBodyW >= 10
        ? 2
        : candleBodyW >= 4
        ? 1.5
        : 1;
      const snapHalf = lineW === 1 ? 0.5 : 0;

      ctx.save();
      ctx.lineWidth = lineW;
      ctx.lineCap = 'square';
      for (let i = visStart; i <= visEnd; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const isBull = c.close >= c.open;
        ctx.strokeStyle = isBull ? barCfg.bullColor : barCfg.bearColor;

        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);

        const stemX = Math.round(x) + snapHalf;
        const openY = Math.round(yOpen) + snapHalf;
        const closeY = Math.round(yClose) + snapHalf;

        ctx.beginPath();
        // Vertical High-Low stem
        ctx.moveTo(stemX, yHigh);
        ctx.lineTo(stemX, yLow);
        // Left Open tick
        ctx.moveTo(stemX - tickHalf, openY);
        ctx.lineTo(stemX, openY);
        // Right Close tick
        ctx.moveTo(stemX, closeY);
        ctx.lineTo(stemX + tickHalf, closeY);
        ctx.stroke();
      }
      ctx.restore();
    } else {
      for (let i = visStart; i <= visEnd; i++) {
        const c = candles[i];
        if (!c) continue;
        const x = indexToX(i);
        const isBull = c.close >= c.open;
        const bodyColor = isBull ? candleCfg.bullBody : candleCfg.bearBody;
        const borderColor = isBull ? candleCfg.bullBorder : candleCfg.bearBorder;
        const wickColor = isBull ? candleCfg.bullWick : candleCfg.bearWick;

        const yHigh = priceToY(c.high);
        const yLow = priceToY(c.low);
        const yOpen = priceToY(c.open);
        const yClose = priceToY(c.close);

        const bodyTop = Math.min(yOpen, yClose);
        const bodyBot = Math.max(yOpen, yClose);
        const bodyH = Math.max(1.5, bodyBot - bodyTop);
        const bodyLeft = x - candleBodyW / 2;

        // Wick
        if (candleCfg.showWicks) {
          const wickX = Math.round(x) + 0.5;
          ctx.strokeStyle = wickColor;
          ctx.lineWidth = 1;
          ctx.beginPath();
          if (candleCfg.showBody) {
            ctx.moveTo(wickX, yHigh);
            ctx.lineTo(wickX, yLow);
          } else {
            if (yHigh < bodyTop) {
              ctx.moveTo(wickX, yHigh);
              ctx.lineTo(wickX, bodyTop);
            }
            if (yLow > bodyTop + bodyH) {
              ctx.moveTo(wickX, bodyTop + bodyH);
              ctx.lineTo(wickX, yLow);
            }
          }
          ctx.stroke();
        }

        // Body
        if (candleCfg.showBody) {
          ctx.fillStyle = bodyColor;
          ctx.fillRect(bodyLeft, bodyTop, candleBodyW, bodyH);
        }

        // Border
        if (candleCfg.showBorders && (candleBodyW >= 2.5 || !candleCfg.showBody)) {
          ctx.strokeStyle = borderColor;
          ctx.lineWidth = 1;
          ctx.strokeRect(
            Math.round(bodyLeft) + 0.5,
            Math.round(bodyTop) + 0.5,
            Math.max(1, Math.round(candleBodyW) - 1),
            Math.max(1, Math.round(bodyH) - 1)
          );
        }
      }
    }

    // 11. Live Force-Order Liquidation Bubbles on Chart
    if (
      toggles.liquidations &&
      indicatorSettings.liquidations.showLiveMarkers &&
      liquidations.length > 0 &&
      candles.length >= 2
    ) {
      const stepMs = candles[1].time - candles[0].time || 60000;
      const minLiveUsd = indicatorSettings.liquidations.minVolumeUsd;
      for (const evt of liquidations) {
        if (evt.notional < minLiveUsd) continue;
        const approxIdx = (evt.time - candles[0].time) / stepMs;
        if (approxIdx < visStart - 1 || approxIdx > visEnd + 1) continue;
        const x = indexToX(approxIdx);
        const y = priceToY(evt.price);
        if (y < priceTop || y > priceBottom) continue;

        const r = Math.min(11, Math.max(3.5, Math.log10(Math.max(100, evt.notional)) * 1.4));
        const isLongLiq = evt.side === 'SELL';
        ctx.fillStyle = isLongLiq ? 'rgba(239, 68, 68, 0.72)' : 'rgba(16, 185, 129, 0.72)';
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(x, y, r, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
        renderedLiveLiqs.push({ evt, x, y, r });
      }
    }

    // 12. Current Price Dashed Line
    const lastY = Math.round(priceToY(lastPrice)) + 0.5;
    const lastIsBull = candles[candles.length - 1].close >= candles[candles.length - 1].open;
    const lastColor = lastIsBull ? candleCfg.bullBody : candleCfg.bearBody;
    if (candleCfg.showLastPriceLine && lastY >= priceTop && lastY <= priceBottom) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(lastColor, 0.72);
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.moveTo(0, lastY);
      ctx.lineTo(plotW, lastY);
      ctx.stroke();
      ctx.restore();
    }

    ctx.restore(); // end price pane clip

    // Current Price Tag on Right Axis
    if (lastY >= priceTop - 10 && lastY <= priceBottom + 10) {
      ctx.fillStyle = lastColor;
      ctx.fillRect(plotW + 1, lastY - 10, rightAxisW - 2, 20);
      ctx.fillStyle = '#07120e';
      ctx.font = '600 11px "JetBrains Mono", monospace';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatPrice(lastPrice, tickSize), plotW + 6, lastY);
    }

    // 13. CVD (Cumulative Volume Delta) Sub-Pane (independent)
    if (toggles.cvd && cvdPaneH > 0) {
      const cvdS = indicatorSettings.cvd;
      const cvdPaneTop = pricePaneH;
      const cvdTop = cvdPaneTop + 14;
      const cvdBottom = cvdPaneTop + cvdPaneH - 6;
      const cvdH = Math.max(20, cvdBottom - cvdTop);

      ctx.strokeStyle = scaleCfg.lineColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, Math.round(cvdPaneTop) + 0.5);
      ctx.lineTo(W, Math.round(cvdPaneTop) + 0.5);
      ctx.stroke();

      const safeMinCvd = Number.isFinite(minCvd) ? minCvd : 0;
      const safeMaxCvd = Number.isFinite(maxCvd) ? maxCvd : 1;
      const cvdRange = Math.max(safeMaxCvd - safeMinCvd, 1e-9);
      const cvdToY = (v: number) => cvdBottom - ((v - safeMinCvd) / cvdRange) * cvdH;

      // Optional per-bar delta histogram behind the CVD line
      if (cvdS.showDeltaBars) {
        let maxAbsDelta = 0;
        for (let i = visStart; i <= visEnd; i++) {
          const d = Math.abs(candles[i]?.delta ?? 0);
          if (d > maxAbsDelta) maxAbsDelta = d;
        }
        if (maxAbsDelta > 0) {
          const midY = (cvdTop + cvdBottom) / 2;
          const halfH = cvdH * 0.44;
          for (let i = visStart; i <= visEnd; i++) {
            const d = candles[i]?.delta ?? 0;
            const barH = (Math.abs(d) / maxAbsDelta) * halfH;
            const x = indexToX(i);
            ctx.fillStyle = d >= 0 ? 'rgba(16, 185, 129, 0.28)' : 'rgba(239, 68, 68, 0.28)';
            ctx.fillRect(
              x - candleBodyW * 0.45,
              d >= 0 ? midY - barH : midY,
              Math.max(1, candleBodyW * 0.9),
              Math.max(1, barH)
            );
          }
        }
      }

      // Subtle zero baseline if visible inside CVD window
      if (cvdS.showZeroLine && safeMinCvd <= 0 && safeMaxCvd >= 0) {
        const zeroY = Math.round(cvdToY(0)) + 0.5;
        ctx.save();
        ctx.strokeStyle = 'rgba(100, 116, 139, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(0, zeroY);
        ctx.lineTo(plotW, zeroY);
        ctx.stroke();
        ctx.restore();
      }

      // Build CVD path
      const points: Array<{ x: number; y: number }> = [];
      for (let i = visStart; i <= visEnd; i++) {
        const cvd = cvdSeries[i];
        if (cvd === undefined) continue;
        points.push({ x: indexToX(i), y: cvdToY(cvd) });
      }

      if (points.length >= 2) {
        // Soft translucent fill under CVD line
        const grad = ctx.createLinearGradient(0, cvdTop, 0, cvdBottom);
        grad.addColorStop(0, hexToRgba(cvdS.color, 0.24));
        grad.addColorStop(1, hexToRgba(cvdS.color, 0.02));
        ctx.beginPath();
        ctx.moveTo(points[0].x, cvdBottom);
        for (const p of points) ctx.lineTo(p.x, p.y);
        ctx.lineTo(points[points.length - 1].x, cvdBottom);
        ctx.closePath();
        ctx.fillStyle = grad;
        ctx.fill();

        // Crisp CVD line
        ctx.beginPath();
        ctx.strokeStyle = cvdS.color;
        ctx.lineWidth = cvdS.lineWidth;
        points.forEach((p, idx) => {
          if (idx === 0) ctx.moveTo(p.x, p.y);
          else ctx.lineTo(p.x, p.y);
        });
        ctx.stroke();
      }

      // Active & last CVD readouts
      const lastCvd = cvdSeries[candles.length - 1] ?? 0;
      const activeCvd = hoverIdx !== null && cvdSeries[hoverIdx] !== undefined ? cvdSeries[hoverIdx] : lastCvd;
      const activeDelta = hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx].delta : candles[candles.length - 1]?.delta ?? 0;

      ctx.font = '10px "Manrope", sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('CVD (кумулятивная дельта)', 8, cvdPaneTop + 3);

      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillStyle = activeCvd >= 0 ? cvdS.color : '#f87171';
      ctx.fillText(
        `${activeCvd >= 0 ? '+' : ''}${formatCompactBase(activeCvd)} (Δ ${activeDelta >= 0 ? '+' : ''}${formatCompactBase(activeDelta)})`,
        162,
        cvdPaneTop + 3
      );

      // Right-axis min/max & current CVD tag
      ctx.fillStyle = scaleCfg.textColor;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(formatCompactBase(safeMaxCvd), plotW + 6, cvdTop - 4);
      ctx.textBaseline = 'bottom';
      ctx.fillText(formatCompactBase(safeMinCvd), plotW + 6, cvdBottom + 2);

      const lastCvdY = Math.max(cvdTop, Math.min(cvdBottom, cvdToY(lastCvd)));
      ctx.fillStyle = cvdS.color;
      ctx.fillRect(plotW + 1, lastCvdY - 8, rightAxisW - 2, 16);
      ctx.fillStyle = '#07101d';
      ctx.font = '600 10px "JetBrains Mono", monospace';
      ctx.textBaseline = 'middle';
      ctx.fillText(formatCompactBase(lastCvd), plotW + 5, lastCvdY);
    }

    // 14. Borders separating axes
    ctx.strokeStyle = scaleCfg.lineColor;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(plotW + 0.5, 0);
    ctx.lineTo(plotW + 0.5, H - bottomAxisH);
    ctx.moveTo(0, H - bottomAxisH + 0.5);
    ctx.lineTo(W, H - bottomAxisH + 0.5);
    ctx.stroke();

    // 14b. User Drawings & Fixed Range Volume Profile
    const drawHelpers: CoordinateHelpers = {
      candles,
      plotW,
      priceTop,
      priceBottom,
      pricePaneH,
      rightAxisW,
      tickSize,
      indexToX,
      xToIndex: (x: number) => startVirtual + x / barW - 0.5,
      priceToY,
      yToPrice,
    };
    drawAllDrawings(
      ctx,
      symbolDrawings,
      draftDrawing,
      selectedDrawingId,
      drawHelpers,
      magnet && activeTool !== 'cursor' ? magnetSnapPos : null
    );

    // 15. Crosshair
    if (hoverPos && hoverPos.x >= 0 && hoverPos.x <= plotW && hoverPos.y >= 0 && hoverPos.y <= H - bottomAxisH) {
      ctx.save();
      ctx.strokeStyle = hexToRgba(chartAppearance.crosshair.color, 0.55);
      ctx.setLineDash([4, 4]);
      ctx.beginPath();
      ctx.moveTo(Math.round(hoverPos.x) + 0.5, 0);
      ctx.lineTo(Math.round(hoverPos.x) + 0.5, H - bottomAxisH);
      ctx.moveTo(0, Math.round(hoverPos.y) + 0.5);
      ctx.lineTo(plotW, Math.round(hoverPos.y) + 0.5);
      ctx.stroke();
      ctx.restore();

      if (hoverPos.y <= pricePaneH) {
        const hp = yToPrice(hoverPos.y);
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(plotW + 1, hoverPos.y - 10, rightAxisW - 2, 20);
        ctx.fillStyle = '#e6edf3';
        ctx.font = '11px "JetBrains Mono", monospace';
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(formatPrice(hp, tickSize), plotW + 6, hoverPos.y);
      }
    }

    // 15b. Orderbook Walls Loupe ("лупа") showing USD volume resting at hovered price
    if (
      toggles.orderbookHeatmap &&
      indicatorSettings.orderbookHeatmap.showLoupe &&
      orderBookWalls.length > 0 &&
      activeTool === 'cursor' &&
      !isDragging &&
      hoverPos &&
      hoverPos.x >= 0 &&
      hoverPos.x <= plotW &&
      hoverPos.y >= priceTop &&
      hoverPos.y <= pricePaneH
    ) {
      const ob = indicatorSettings.orderbookHeatmap;
      const minInt = ob.minIntensity / 100;
      const hoveredPrice = yToPrice(hoverPos.y);

      // Prefer a visible wall containing hoveredPrice, then any bin containing hoveredPrice, then closest visible wall within 10px
      let inspectedWall: OrderBookWall | null =
        orderBookWalls.find(
          (w) =>
            w.intensity >= minInt &&
            hoveredPrice >= w.priceStart &&
            hoveredPrice <= w.priceEnd
        ) ??
        orderBookWalls.find(
          (w) => hoveredPrice >= w.priceStart && hoveredPrice <= w.priceEnd
        ) ??
        null;

      if (!inspectedWall) {
        let bestDist = 10;
        for (const w of orderBookWalls) {
          if (w.intensity < minInt) continue;
          const yTopW = priceToY(w.priceEnd);
          const yBotW = priceToY(w.priceStart);
          const dist =
            hoverPos.y < yTopW
              ? yTopW - hoverPos.y
              : hoverPos.y > yBotW
              ? hoverPos.y - yBotW
              : 0;
          if (dist <= bestDist) {
            bestDist = dist;
            inspectedWall = w;
          }
        }
      }

      if (inspectedWall) {
        const isBid = inspectedWall.side === 'bid';
        const accentHex = isBid ? '#5eead4' : '#fda4af';
        const accentRgb = isBid ? '20, 184, 166' : '244, 63, 94';
        const wallYTop = Math.max(priceTop, priceToY(inspectedWall.priceEnd));
        const wallYBot = Math.min(priceBottom, priceToY(inspectedWall.priceStart));
        const wallH = Math.max(2, wallYBot - wallYTop);

        // 1) Highlight inspected wall price band across the chart
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, priceTop, plotW, pricePaneH - priceTop);
        ctx.clip();

        ctx.fillStyle = `rgba(${accentRgb}, 0.22)`;
        ctx.fillRect(0, wallYTop, plotW, wallH);
        ctx.strokeStyle = `rgba(${accentRgb}, 0.72)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(wallYTop) + 0.5);
        ctx.lineTo(plotW, Math.round(wallYTop) + 0.5);
        ctx.moveTo(0, Math.round(wallYBot) + 0.5);
        ctx.lineTo(plotW, Math.round(wallYBot) + 0.5);
        ctx.stroke();

        // 2) Circular magnifying glass lens ("лупа") centered at cursor with 1.8x magnified depth slice
        const lx = hoverPos.x;
        const ly = hoverPos.y;
        const radius = 20;

        ctx.save();
        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.clip();

        ctx.fillStyle = 'rgba(9, 13, 22, 0.78)';
        ctx.fillRect(lx - radius, ly - radius, radius * 2, radius * 2);

        const zoomFactor = 1.85;
        for (const w of orderBookWalls) {
          if (w.intensity < minInt * 0.5 && w !== inspectedWall) continue;
          const wyTop = ly + (priceToY(w.priceEnd) - ly) * zoomFactor;
          const wyBot = ly + (priceToY(w.priceStart) - ly) * zoomFactor;
          if (wyBot < ly - radius || wyTop > ly + radius) continue;
          const isCur = w === inspectedWall;
          const wRgb = w.side === 'bid' ? '20, 184, 166' : '244, 63, 94';
          const alpha = isCur
            ? Math.min(0.85, 0.35 + w.intensity * 0.45)
            : 0.14 + w.intensity * 0.32;
          ctx.fillStyle = `rgba(${wRgb}, ${alpha.toFixed(3)})`;
          const zH = Math.max(2, wyBot - wyTop);
          ctx.fillRect(lx - radius, wyTop, radius * 2, zH);

          // Mini magnified bar inside lens
          const miniW = Math.max(4, Math.min(radius * 1.4, 6 + w.intensity * radius * 1.25));
          ctx.fillStyle = `rgba(${wRgb}, ${Math.min(0.95, 0.4 + w.intensity * 0.55).toFixed(3)})`;
          ctx.fillRect(lx + radius - miniW, wyTop, miniW, zH);
        }

        // Precision horizontal hairline inside lens
        ctx.strokeStyle = `rgba(${accentRgb}, 0.85)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(lx - radius + 3, Math.round(ly) + 0.5);
        ctx.lineTo(lx + radius - 3, Math.round(ly) + 0.5);
        ctx.stroke();

        // Specular glass highlight
        const lensGrad = ctx.createRadialGradient(
          lx - radius * 0.35,
          ly - radius * 0.35,
          2,
          lx,
          ly,
          radius
        );
        lensGrad.addColorStop(0, 'rgba(255, 255, 255, 0.14)');
        lensGrad.addColorStop(0.65, 'rgba(255, 255, 255, 0.02)');
        lensGrad.addColorStop(1, 'rgba(0, 0, 0, 0.28)');
        ctx.fillStyle = lensGrad;
        ctx.fillRect(lx - radius, ly - radius, radius * 2, radius * 2);
        ctx.restore();

        // Loupe handle (45° bottom-right)
        const hx1 = lx + radius * 0.72;
        const hy1 = ly + radius * 0.72;
        const hx2 = lx + (radius + 11) * 0.72;
        const hy2 = ly + (radius + 11) * 0.72;
        ctx.strokeStyle = '#0b0e14';
        ctx.lineWidth = 5.5;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(hx1, hy1);
        ctx.lineTo(hx2, hy2);
        ctx.stroke();

        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(hx1, hy1);
        ctx.lineTo(hx2, hy2);
        ctx.stroke();

        // Outer lens ring
        ctx.strokeStyle = '#0b0e14';
        ctx.lineWidth = 3.5;
        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.stroke();

        ctx.strokeStyle = accentHex;
        ctx.lineWidth = 1.75;
        ctx.beginPath();
        ctx.arc(lx, ly, radius, 0, Math.PI * 2);
        ctx.stroke();

        // 3) Attached USD Volume Tooltip Card next to the loupe
        const exactUsd = `$${Math.round(inspectedWall.notional).toLocaleString('en-US')}`;
        const compactUsd = formatCompactUSD(inspectedWall.notional);
        const sideLabel = isBid ? 'BID · Покупка' : 'ASK · Продажа';
        const distLabel = `${inspectedWall.distancePct >= 0 ? '+' : ''}${inspectedWall.distancePct.toFixed(2)}%`;
        const baseSym = symbol.replace(/(USDT|USDC|BUSD)$/i, '');
        const subLine = `Цена ${formatPrice(hoveredPrice, tickSize)} · ${formatCompactBase(inspectedWall.qty)} ${baseSym}`;
        const mainLine =
          inspectedWall.notional >= 1000 ? `${compactUsd} (${exactUsd})` : exactUsd;

        ctx.font = '700 12px "JetBrains Mono", monospace';
        const mainW = ctx.measureText(mainLine).width;
        ctx.font = '10px "JetBrains Mono", monospace';
        const subW = ctx.measureText(subLine).width;
        ctx.font = '600 10px "Manrope", sans-serif';
        const headerW = ctx.measureText(sideLabel).width + ctx.measureText(distLabel).width + 24;

        const padX = 10;
        const cardW = Math.ceil(Math.max(mainW, subW, headerW) + padX * 2);
        const cardH = 56;

        let cardX = lx + radius + 14;
        if (cardX + cardW > plotW - 6) {
          cardX = lx - radius - 14 - cardW;
        }
        cardX = Math.max(6, Math.min(plotW - cardW - 6, cardX));
        const cardY = Math.max(
          priceTop + 6,
          Math.min(pricePaneH - cardH - 6, ly - cardH / 2)
        );

        // Card background + border
        ctx.fillStyle = 'rgba(13, 18, 28, 0.94)';
        ctx.strokeStyle = `rgba(${accentRgb}, 0.55)`;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 6);
        ctx.fill();
        ctx.stroke();

        // Header row: Side + Distance %
        ctx.font = '600 10px "Manrope", sans-serif';
        ctx.fillStyle = accentHex;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillText(sideLabel, cardX + padX, cardY + 7);

        ctx.font = '500 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.textAlign = 'right';
        ctx.fillText(distLabel, cardX + cardW - padX, cardY + 7);

        // Main USD volume row
        ctx.font = '700 12px "JetBrains Mono", monospace';
        ctx.fillStyle = '#f8fafc';
        ctx.textAlign = 'left';
        ctx.fillText(mainLine, cardX + padX, cardY + 22);

        // Price + base qty sub-row
        ctx.font = '400 10px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(subLine, cardX + padX, cardY + 39);

        ctx.restore();
      }
    }

    // 15c. Liquidation Hover Tooltip Card (matching reference screenshot)
    if (
      toggles.liquidations &&
      indicatorSettings.liquidations.showTooltip &&
      activeTool === 'cursor' &&
      !isDragging &&
      hoverPos &&
      hoverPos.x >= 0 &&
      hoverPos.x <= plotW &&
      hoverPos.y >= priceTop &&
      hoverPos.y <= pricePaneH
    ) {
      let hoveredLive: (typeof renderedLiveLiqs)[number] | null = null;
      let bestLiveDist = Infinity;
      for (const m of renderedLiveLiqs) {
        const d = Math.hypot(hoverPos.x - m.x, hoverPos.y - m.y);
        if (d <= m.r + 5 && d < bestLiveDist) {
          bestLiveDist = d;
          hoveredLive = m;
        }
      }

      let hoveredLine: (typeof renderedLiqLines)[number] | null = null;
      if (!hoveredLive) {
        let bestLineDist = 7;
        for (const l of renderedLiqLines) {
          if (hoverPos.x < l.x1 - 4 || hoverPos.x > l.x2 + 4) continue;
          const dy = Math.abs(hoverPos.y - l.y);
          if (dy <= bestLineDist) {
            bestLineDist = dy;
            hoveredLine = l;
          }
        }
      }

      if (hoveredLine) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(0, 0, plotW, pricePaneH);
        ctx.clip();
        ctx.setLineDash([4, 2]);
        ctx.strokeStyle = `rgba(${hoveredLine.rgb}, 1)`;
        ctx.lineWidth = 2.2;
        ctx.beginPath();
        ctx.moveTo(hoveredLine.x1, hoveredLine.y);
        ctx.lineTo(hoveredLine.x2, hoveredLine.y);
        ctx.stroke();
        ctx.restore();
      }

      if (hoveredLive || hoveredLine) {
        const row1Text = hoveredLine
          ? `≈${formatPrice(hoveredLine.cl.midPrice, tickSize)}`
          : `${formatPrice(hoveredLive!.evt.price, tickSize)}`;

        const isLongSide = hoveredLine
          ? hoveredLine.cl.side === 'long'
          : hoveredLive!.evt.side === 'SELL';
        const row2Prefix = hoveredLine ? `x${hoveredLine.cl.leverage} ` : 'Факт ';
        const row2Side = isLongSide ? 'Long' : 'Short';

        const usdVal = hoveredLine
          ? hoveredLine.cl.estimatedNotional
          : hoveredLive!.evt.notional;
        const row3Text = `${hoveredLine ? '≈' : ''}${formatCompactUSD(usdVal).replace('$', '')} USDT`;

        const ts = hoveredLine
          ? hoveredLine.cl.originTime || candles[candles.length - 1]?.time || Date.now()
          : hoveredLive!.evt.time;
        const row4Text = formatShortTime(ts, true);

        ctx.save();
        ctx.font = '500 11px "JetBrains Mono", monospace';
        const w1 = ctx.measureText(row1Text).width;
        const prefixW = ctx.measureText(row2Prefix).width;
        const sideW = ctx.measureText(row2Side).width;
        const w2 = prefixW + sideW;
        const w3 = ctx.measureText(row3Text).width;
        ctx.font = '500 10.5px "JetBrains Mono", monospace';
        const w4 = ctx.measureText(row4Text).width;

        const iconColW = 18;
        const padLeft = 11;
        const padRight = 13;
        const cardW = Math.ceil(
          padLeft + iconColW + Math.max(w1, w2, w3, w4) + padRight
        );
        const rowH = 18;
        const padTop = 8;
        const cardH = padTop * 2 + rowH * 4 - 4;

        const anchorY = hoveredLine ? hoveredLine.y : hoveredLive!.y;
        let cardX = hoverPos.x + 12;
        if (cardX + cardW > plotW - 6) {
          cardX = hoverPos.x - 12 - cardW;
        }
        cardX = Math.max(6, Math.min(plotW - cardW - 6, cardX));

        let cardY = anchorY - cardH - 10;
        if (cardY < priceTop + 6) {
          cardY = anchorY + 12;
        }
        cardY = Math.max(priceTop + 6, Math.min(pricePaneH - cardH - 6, cardY));

        // Card container
        ctx.fillStyle = 'rgba(22, 26, 33, 0.96)';
        ctx.strokeStyle = 'rgba(45, 55, 72, 0.95)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.roundRect(cardX, cardY, cardW, cardH, 3);
        ctx.fill();
        ctx.stroke();

        // 2.5px amber left accent bar
        ctx.fillStyle = '#f59e0b';
        ctx.fillRect(cardX, cardY + 1, 2.5, cardH - 2);

        const drawBadge = (bx: number, by: number, glyph: string) => {
          ctx.save();
          ctx.fillStyle = '#2b313c';
          ctx.beginPath();
          ctx.roundRect(bx, by, 12, 12, 2);
          ctx.fill();
          ctx.fillStyle = '#94a3b8';
          ctx.font = '700 8.5px "JetBrains Mono", monospace';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(glyph, bx + 6, by + 6.5);
          ctx.restore();
        };

        const iconX = cardX + padLeft;
        const textX = iconX + iconColW;

        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';

        // Row 1: Price
        const r1Y = cardY + padTop;
        drawBadge(iconX, r1Y + 1, 'P');
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(row1Text, textX, r1Y + 2);

        // Row 2: Leverage + Side
        const r2Y = r1Y + rowH;
        drawBadge(iconX, r2Y + 1, 'x');
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#e2e8f0';
        ctx.fillText(row2Prefix, textX, r2Y + 2);
        ctx.fillStyle = isLongSide ? '#4ade80' : '#f87171';
        ctx.fillText(row2Side, textX + prefixW, r2Y + 2);

        // Row 3: Volume USDT
        const r3Y = r2Y + rowH;
        drawBadge(iconX, r3Y + 1, '$');
        ctx.font = '500 11px "JetBrains Mono", monospace';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText(row3Text, textX, r3Y + 2);

        // Row 4: Clock icon + Timestamp
        const r4Y = r3Y + rowH;
        const cx = iconX + 6;
        const cy = r4Y + 7;
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.arc(cx, cy, 5, 0, Math.PI * 2);
        ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(cx, cy - 2.6);
        ctx.lineTo(cx, cy);
        ctx.lineTo(cx + 2.2, cy + 1.2);
        ctx.stroke();

        ctx.font = '500 10.5px "JetBrains Mono", monospace';
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(row4Text, textX, r4Y + 2);

        ctx.restore();
      }
    }
  }, [
    size,
    candles,
    visibleCount,
    rightOffset,
    priceZoom,
    priceOffsetRatio,
    tickSize,
    zones,
    htfZones,
    fvgs,
    structureBreaks,
    sweeps,
    inducements,
    swingRange,
    orderBookWalls,
    liquidationClusters,
    liquidations,
    toggles,
    indicatorSettings,
    highlightedZoneId,
    cvdSeries,
    hoverPos,
    hoverIdx,
    isDragging,
    interval,
    symbolDrawings,
    draftDrawing,
    selectedDrawingId,
    magnet,
    activeTool,
    magnetSnapPos,
    liquidityHeatmapData,
    symbol,
    chartAppearance,
  ]);

  // Pointer interactions (pan, price zoom, wheel zoom)
  const getPlotMetrics = useCallback(() => {
    const rightAxisW = 78;
    const plotW = Math.max(100, size.width - rightAxisW);
    const clampedVisible = Math.max(24, Math.min(candles.length || 110, visibleCount));
    const endVirtual = candles.length + rightOffset;
    const startVirtual = endVirtual - clampedVisible;
    const barW = plotW / clampedVisible;
    return { plotW, rightAxisW, clampedVisible, startVirtual, barW };
  }, [size.width, candles.length, visibleCount, rightOffset]);

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW } = getPlotMetrics();
    const helpers = getCoordinateHelpers();

    // Right price axis always zooms vertically
    if (x > plotW || !helpers) {
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      setIsDragging(true);
      dragRef.current = {
        active: true,
        mode: 'price',
        startX: x,
        startY: y,
        startOffset: rightOffset,
        startPriceOffsetRatio: priceOffsetRatio,
        startZoom: priceZoom,
      };
      return;
    }

    const snapped = snapPointWithMagnet(x, y, helpers, magnet);
    const makeId = () => `drw-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    // 1. Drawing creation modes
    if (activeTool === 'hline' || activeTool === 'hray') {
      const style = toolStyles[activeTool];
      const created: ChartDrawing = {
        id: makeId(),
        type: activeTool,
        symbol,
        points: [snapped.point],
        color: style.color,
        lineWidth: style.lineWidth,
      };
      setDrawings((prev) => [...prev, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
      setMagnetSnapPos(null);
      return;
    }

    if (activeTool === 'long' || activeTool === 'short') {
      const style = toolStyles[activeTool];
      const entry = snapped.point.price;
      const visibleSpan = Math.abs(helpers.yToPrice(helpers.priceTop) - helpers.yToPrice(helpers.priceBottom));
      const defaultRisk = Math.max(visibleSpan * 0.08, entry * 0.002);
      const endVIdx = helpers.xToIndex(x) + 18;
      const endTime = virtualIndexToTime(endVIdx, candles);
      const isLong = activeTool === 'long';
      const created: ChartDrawing = {
        id: makeId(),
        type: activeTool,
        symbol,
        points: [snapped.point, { time: endTime, price: entry }],
        sl: isLong ? entry - defaultRisk : entry + defaultRisk,
        tp: isLong ? entry + defaultRisk * 2 : entry - defaultRisk * 2,
        color: style.color,
        lineWidth: style.lineWidth,
      };
      setDrawings((prev) => [...prev, created]);
      setSelectedDrawingId(created.id);
      setActiveTool('cursor');
      setMagnetSnapPos(null);
      return;
    }

    if (activeTool === 'brush') {
      const style = toolStyles.brush;
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      const rawPt: DrawingPoint = {
        time: virtualIndexToTime(helpers.xToIndex(x), candles),
        price: helpers.yToPrice(y),
      };
      setDraftDrawing({
        id: makeId(),
        type: 'brush',
        symbol,
        points: [rawPt],
        color: style.color,
        lineWidth: style.lineWidth,
      });
      setSelectedDrawingId(null);
      dragRef.current = {
        active: true,
        mode: 'brush',
        startX: x,
        startY: y,
        startOffset: rightOffset,
        startPriceOffsetRatio: priceOffsetRatio,
        startZoom: priceZoom,
      };
      return;
    }

    if (
      activeTool === 'trendline' ||
      activeTool === 'ray' ||
      activeTool === 'rect' ||
      activeTool === 'ruler' ||
      activeTool === 'frvp'
    ) {
      if (!draftDrawing) {
        const style = toolStyles[activeTool];
        // First anchor
        twoPointDownRef.current = { x, y };
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        setDraftDrawing({
          id: makeId(),
          type: activeTool,
          symbol,
          points: [snapped.point, snapped.point],
          color: style.color,
          lineWidth: style.lineWidth,
        });
        setSelectedDrawingId(null);
      } else {
        // Second click finishes drawing
        const completed: ChartDrawing = {
          ...draftDrawing,
          points: [draftDrawing.points[0], snapped.point],
        };
        setDrawings((prev) => [...prev, completed]);
        setSelectedDrawingId(completed.id);
        setDraftDrawing(null);
        setActiveTool('cursor');
        setMagnetSnapPos(null);
        twoPointDownRef.current = null;
      }
      return;
    }

    // 2. Cursor mode: check hit against existing drawings first
    const hit = hitTestDrawings(symbolDrawings, x, y, helpers);
    if (hit) {
      const target = symbolDrawings.find((d) => d.id === hit.id);
      if (target) {
        setSelectedDrawingId(hit.id);
        // Locked drawings can be selected to inspect/unlock, but never dragged or modified
        if (target.locked) {
          return;
        }
        try {
          e.currentTarget.setPointerCapture(e.pointerId);
        } catch {
          // ignore
        }
        setIsDragging(true);
        dragRef.current = {
          active: true,
          mode: 'drawEdit',
          startX: x,
          startY: y,
          startOffset: rightOffset,
          startPriceOffsetRatio: priceOffsetRatio,
          startZoom: priceZoom,
          editId: hit.id,
          editHandle: hit.handle,
          editStartDrawing: {
            ...target,
            points: target.points.map((pt) => ({ ...pt })),
          },
          editStartPoint: {
            time: virtualIndexToTime(helpers.xToIndex(x), candles),
            price: helpers.yToPrice(y),
          },
          editStartVIdx: helpers.xToIndex(x),
        };
        return;
      }
    }

    // Empty space in cursor mode -> inverted chart pan
    setSelectedDrawingId(null);
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore if capture is unsupported
    }
    setIsDragging(true);
    dragRef.current = {
      active: true,
      mode: 'pan',
      startX: x,
      startY: y,
      startOffset: rightOffset,
      startPriceOffsetRatio: priceOffsetRatio,
      startZoom: priceZoom,
    };
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const { plotW, startVirtual, barW } = getPlotMetrics();
    const helpers = getCoordinateHelpers();

    // Update magnet preview when using a drawing tool
    if (helpers && activeTool !== 'cursor' && activeTool !== 'brush' && x >= 0 && x <= plotW) {
      const snapped = snapPointWithMagnet(x, y, helpers, magnet);
      setMagnetSnapPos(snapped.snapped ? { x: snapped.snapX, y: snapped.snapY } : null);
      if (draftDrawing) {
        setDraftDrawing((prev) =>
          prev ? { ...prev, points: [prev.points[0], snapped.point] } : null
        );
      }
    } else if (magnetSnapPos) {
      setMagnetSnapPos(null);
    }

    if (dragRef.current.active) {
      if (dragRef.current.mode === 'brush' && helpers) {
        const rawPt: DrawingPoint = {
          time: virtualIndexToTime(helpers.xToIndex(x), candles),
          price: helpers.yToPrice(y),
        };
        setDraftDrawing((prev) => {
          if (!prev) return null;
          const lastPt = prev.points[prev.points.length - 1];
          if (lastPt) {
            const dx = helpers.indexToX(timeToVirtualIndex(lastPt.time, candles)) - x;
            const dy = helpers.priceToY(lastPt.price) - y;
            if (Math.hypot(dx, dy) < 2.5) return prev;
          }
          return { ...prev, points: [...prev.points, rawPt] };
        });
      } else if (
        dragRef.current.mode === 'drawEdit' &&
        helpers &&
        dragRef.current.editId &&
        dragRef.current.editStartDrawing &&
        dragRef.current.editStartPoint &&
        dragRef.current.editStartVIdx !== undefined
      ) {
        const base = dragRef.current.editStartDrawing;
        const handle = dragRef.current.editHandle || 'body';
        const curVIdx = helpers.xToIndex(x);
        const curPrice = helpers.yToPrice(y);
        const snapped = snapPointWithMagnet(x, y, helpers, magnet);
        const deltaVIdx = curVIdx - dragRef.current.editStartVIdx;
        const deltaPrice = curPrice - dragRef.current.editStartPoint.price;

        setDrawings((prev) =>
          prev.map((d) => {
            if (d.id !== dragRef.current.editId) return d;

            if (base.type === 'long' || base.type === 'short') {
              const isLong = base.type === 'long';
              const entry = base.points[0].price;
              if (handle === 'tp') {
                const nextTp = snapped.point.price;
                const clampedTp = isLong ? Math.max(nextTp, entry + tickSize) : Math.min(nextTp, entry - tickSize);
                return { ...d, tp: clampedTp };
              }
              if (handle === 'sl') {
                const nextSl = snapped.point.price;
                const clampedSl = isLong ? Math.min(nextSl, entry - tickSize) : Math.max(nextSl, entry + tickSize);
                return { ...d, sl: clampedSl };
              }
              if (handle === 'entry') {
                const newEntry = snapped.point.price;
                const shift = newEntry - entry;
                const newTime = snapped.point.time;
                const tShift = newTime - base.points[0].time;
                return {
                  ...d,
                  points: [
                    { time: newTime, price: newEntry },
                    { time: base.points[1].time + tShift, price: newEntry },
                  ],
                  tp: base.tp !== undefined ? base.tp + shift : undefined,
                  sl: base.sl !== undefined ? base.sl + shift : undefined,
                };
              }
              if (handle === 'right') {
                const newEndTime = virtualIndexToTime(curVIdx, candles);
                return {
                  ...d,
                  points: [base.points[0], { time: Math.max(newEndTime, base.points[0].time + 60_000), price: entry }],
                };
              }
              // Move entire position
              const movedPts = base.points.map((pt) => {
                const v = timeToVirtualIndex(pt.time, candles) + deltaVIdx;
                return { time: virtualIndexToTime(v, candles), price: pt.price + deltaPrice };
              });
              return {
                ...d,
                points: movedPts,
                tp: base.tp !== undefined ? base.tp + deltaPrice : undefined,
                sl: base.sl !== undefined ? base.sl + deltaPrice : undefined,
              };
            }

            if (handle === 'p0') {
              const nextPts = d.points.slice();
              nextPts[0] = snapped.point;
              return { ...d, points: nextPts };
            }
            if (handle === 'p1') {
              const nextPts = d.points.slice();
              nextPts[1] = snapped.point;
              return { ...d, points: nextPts };
            }
            // Move whole drawing body
            const movedPts = base.points.map((pt) => {
              const v = timeToVirtualIndex(pt.time, candles) + deltaVIdx;
              return { time: virtualIndexToTime(v, candles), price: pt.price + deltaPrice };
            });
            return { ...d, points: movedPts };
          })
        );
      } else if (dragRef.current.mode === 'pan') {
        // Inverted cursor pan:
        // drag left (dx < 0) -> chart moves right
        // drag right (dx > 0) -> chart moves left
        const dx = x - dragRef.current.startX;
        const deltaBars = Math.round(dx / Math.max(barW, 1));
        const nextOffset = Math.max(
          -candles.length + 25,
          Math.min(40, dragRef.current.startOffset + deltaBars)
        );
        setRightOffset(nextOffset);

        // drag up (dy < 0) -> price window moves down (decrease priceOffsetRatio -> lower pMin/pMax)
        // drag down (dy > 0) -> price window moves up (increase priceOffsetRatio -> higher pMin/pMax)
        const bottomAxisH = 26;
        const totalPlotH = size.height - bottomAxisH;
        const cvdPaneH = toggles.cvd
          ? Math.max(64, Math.round(totalPlotH * (indicatorSettings.cvd.paneHeightPct / 100)))
          : 0;
        const pricePaneH = Math.max(180, totalPlotH - cvdPaneH);
        const pricePlotH = Math.max(100, pricePaneH - 18);
        const dy = y - dragRef.current.startY;
        const nextPriceOffsetRatio = Math.max(
          -4,
          Math.min(4, dragRef.current.startPriceOffsetRatio + dy / pricePlotH)
        );
        setPriceOffsetRatio(nextPriceOffsetRatio);
      } else {
        const dy = y - dragRef.current.startY;
        const nextZoom = Math.max(0.35, Math.min(3.5, dragRef.current.startZoom * (1 - dy * 0.004)));
        setPriceZoom(nextZoom);
      }
    }

    setHoverPos({ x, y });
    if (x >= 0 && x <= plotW && candles.length > 0) {
      const idx = Math.floor(startVirtual + x / barW);
      if (idx >= 0 && idx < candles.length) {
        setHoverIdx(idx);
      } else {
        setHoverIdx(null);
      }
    } else {
      setHoverIdx(null);
    }
  };

  const handlePointerUp = (e?: React.PointerEvent<HTMLCanvasElement>) => {
    if (e) {
      try {
        e.currentTarget.releasePointerCapture(e.pointerId);
      } catch {
        // ignore
      }
    }

    // Finish brush drawing
    if (dragRef.current.mode === 'brush' && draftDrawing) {
      if (draftDrawing.points.length >= 2) {
        setDrawings((prev) => [...prev, draftDrawing]);
        setSelectedDrawingId(draftDrawing.id);
      }
      setDraftDrawing(null);
      setActiveTool('cursor');
    }

    // Support press-drag-release for 2-point tools (if dragged > 10px)
    if (e && draftDrawing && twoPointDownRef.current && dragRef.current.mode !== 'brush') {
      const rect = e.currentTarget.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const dist = Math.hypot(x - twoPointDownRef.current.x, y - twoPointDownRef.current.y);
      twoPointDownRef.current = null;
      if (dist > 10) {
        const helpers = getCoordinateHelpers();
        const endPt = helpers ? snapPointWithMagnet(x, y, helpers, magnet).point : draftDrawing.points[1];
        const completed: ChartDrawing = {
          ...draftDrawing,
          points: [draftDrawing.points[0], endPt],
        };
        setDrawings((prev) => [...prev, completed]);
        setSelectedDrawingId(completed.id);
        setDraftDrawing(null);
        setActiveTool('cursor');
        setMagnetSnapPos(null);
      }
    }

    dragRef.current.active = false;
    setIsDragging(false);
  };

  const handleWheel = (e: React.WheelEvent<HTMLCanvasElement>) => {
    e.preventDefault();
    if (candles.length === 0) return;
    const factor = e.deltaY > 0 ? 1.12 : 0.89;
    setVisibleCount((prev) => Math.max(24, Math.min(candles.length, Math.round(prev * factor))));
  };

  const activeCandle =
    hoverIdx !== null && candles[hoverIdx] ? candles[hoverIdx] : candles[candles.length - 1];

  return (
    <section className="flex flex-col h-full min-w-0 bg-terminal-bg">
      {/* Toolbar: Timeframes + POI + Tools + Indicators on one single line */}
      <div className="flex items-center justify-between gap-1.5 px-2.5 py-2 border-b border-terminal-border bg-terminal-panel shrink-0">
        <div className="flex items-center gap-1.5 min-w-0">
          <div className="flex items-center gap-0.5 p-0.5 bg-terminal-bg rounded-md border border-terminal-border shrink-0">
            {TIMEFRAMES.map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => onIntervalChange(tf)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                  interval === tf
                    ? 'bg-blue-600 text-white'
                    : 'text-[#94a3b8] hover:text-[#e6edf3]'
                }`}
              >
                {timeframeLabel(tf)}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={onOpenStrategyModal}
            className="flex items-center gap-1 px-2 py-1 text-[11px] font-medium text-[#e6edf3] bg-terminal-elevated hover:bg-[#1e293b] border border-[#253144] rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <SlidersHorizontal className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span className="hidden xl:inline">Правила POI</span>
            <span className="xl:hidden">POI</span>
            <span className="text-[10.5px] font-mono text-emerald-400 tabular-nums">
              {freshPoiCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setDrawToolbarOpen((v) => !v)}
            title={drawToolbarOpen ? 'Скрыть панель инструментов' : 'Показать панель инструментов'}
            aria-expanded={drawToolbarOpen}
            className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              drawToolbarOpen
                ? 'bg-[#1b273a] border-blue-500/40 text-blue-200'
                : 'bg-terminal-elevated hover:bg-[#1e293b] border-[#253144] text-[#e6edf3]'
            }`}
          >
            <PenTool className="w-3.5 h-3.5 text-blue-400 shrink-0" />
            <span>Инструменты</span>
            {symbolDrawings.length > 0 && (
              <span className="text-[10.5px] font-mono tabular-nums text-[#94a3b8]">
                {symbolDrawings.length}
              </span>
            )}
          </button>

          <div ref={indicatorsMenuRef} className="relative shrink-0">
            <button
              type="button"
              onClick={() => setIndicatorsOpen((v) => !v)}
              aria-expanded={indicatorsOpen}
              aria-haspopup="menu"
              className={`flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded-md border transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
                indicatorsOpen
                  ? 'bg-[#1b273a] border-blue-500/50 text-white'
                  : 'bg-terminal-elevated hover:bg-[#1e293b] border-[#253144] text-[#e6edf3]'
              }`}
            >
              <Layers className="w-3.5 h-3.5 text-blue-400 shrink-0" />
              <span>Индикаторы</span>
              <span className="text-[10.5px] font-mono tabular-nums text-[#94a3b8] hidden xl:inline">
                {activeIndicatorsCount}/{INDICATOR_ITEMS.length}
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 text-[#64748b] transition-transform shrink-0 ${
                  indicatorsOpen ? 'rotate-180 text-blue-300' : ''
                }`}
              />
            </button>

            {indicatorsOpen && (
              <div
                role="menu"
                className="absolute right-0 sm:left-0 sm:right-auto top-full mt-1.5 w-[276px] max-w-[calc(100vw-24px)] max-h-[75vh] overflow-y-auto terminal-scroll bg-terminal-panel border border-terminal-border rounded-lg shadow-2xl z-30 p-2 space-y-2.5"
              >
                {editingIndicatorKey ? (
                  <IndicatorSettingsEditor
                    indicatorKey={editingIndicatorKey}
                    label={
                      INDICATOR_ITEMS.find((i) => i.key === editingIndicatorKey)?.label ||
                      editingIndicatorKey
                    }
                    settings={indicatorSettings}
                    poiFilters={poiFilters}
                    onUpdateSection={onUpdateIndicatorSection}
                    onUpdatePoiFilters={onUpdatePoiFilters}
                    onResetIndicator={onResetIndicatorSettings}
                    onBack={() => setEditingIndicatorKey(null)}
                  />
                ) : (
                  <>
                    <div className="flex items-center justify-between px-1.5 pb-1.5 border-b border-terminal-border">
                      <span className="text-[11px] font-semibold text-[#cbd5e1]">
                        Индикаторы графика
                      </span>
                      <div className="flex items-center gap-2 text-[11px]">
                        <button
                          type="button"
                          onClick={() => setAllIndicators(true)}
                          disabled={activeIndicatorsCount === INDICATOR_ITEMS.length}
                          className="text-blue-400 hover:text-blue-300 disabled:text-[#475569] disabled:cursor-default cursor-pointer transition-colors"
                        >
                          Все
                        </button>
                        <span className="text-[#334155]">·</span>
                        <button
                          type="button"
                          onClick={() => setAllIndicators(false)}
                          disabled={activeIndicatorsCount === 0}
                          className="text-[#94a3b8] hover:text-[#e6edf3] disabled:text-[#475569] disabled:cursor-default cursor-pointer transition-colors"
                        >
                          Скрыть
                        </button>
                      </div>
                    </div>

                    {INDICATOR_GROUPS.map((group) => {
                      const items = INDICATOR_ITEMS.filter((i) => i.group === group.id);
                      return (
                        <div key={group.id} className="space-y-0.5">
                          <div className="px-1.5 pb-0.5 text-[10px] font-medium uppercase tracking-wider text-[#64748b]">
                            {group.title}
                          </div>
                          {items.map((item) => {
                            const active = toggles[item.key];
                            const modified = isIndicatorModified(
                              item.key,
                              indicatorSettings,
                              poiFilters,
                              defaultPoiFilters
                            );
                            const hlColor =
                              indicatorHighlights[item.key] || DEFAULT_INDICATOR_HIGHLIGHT;

                            return (
                              <div
                                key={item.key}
                                style={
                                  active
                                    ? {
                                        backgroundColor: hexToRgba(hlColor, 0.16),
                                        borderColor: hexToRgba(hlColor, 0.4),
                                        borderLeftColor: hlColor,
                                      }
                                    : undefined
                                }
                                className={`flex items-center gap-1 rounded-md pr-1 border border-l-[3px] transition-colors ${
                                  active
                                    ? ''
                                    : 'border-transparent hover:bg-terminal-elevated'
                                }`}
                              >
                                <button
                                  type="button"
                                  role="menuitemcheckbox"
                                  aria-checked={active}
                                  onClick={() => onToggleIndicator(item.key)}
                                  className={`flex-1 flex items-center justify-between gap-2 px-2 py-1.5 text-xs transition-colors cursor-pointer min-w-0 ${
                                    active
                                      ? 'text-[#e6edf3] font-medium'
                                      : 'text-[#94a3b8] hover:text-[#cbd5e1]'
                                  }`}
                                >
                                  <span className="truncate flex items-center gap-1.5">
                                    <span className="truncate">{item.label}</span>
                                    {modified && (
                                      <span
                                        title="Настройки изменены"
                                        className="w-1.5 h-1.5 rounded-full shrink-0"
                                        style={{ backgroundColor: hlColor }}
                                      />
                                    )}
                                  </span>
                                  <span
                                    style={
                                      active
                                        ? {
                                            backgroundColor: hlColor,
                                            borderColor: hlColor,
                                          }
                                        : undefined
                                    }
                                    className={`w-4 h-4 rounded flex items-center justify-center border shrink-0 transition-colors ${
                                      active
                                        ? 'text-white'
                                        : 'bg-terminal-bg border-[#2c3a4f] text-transparent'
                                    }`}
                                  >
                                    <Check className="w-3 h-3" strokeWidth={2.5} />
                                  </span>
                                </button>
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    if (item.key === 'liquidations') {
                                      setIndicatorsOpen(false);
                                      setEditingIndicatorKey(null);
                                      setLiqModalOpen(true);
                                    } else {
                                      setEditingIndicatorKey(item.key);
                                    }
                                  }}
                                  title={`Настройки: ${item.label}`}
                                  aria-label={`Настройки ${item.label}`}
                                  className={`p-1 rounded transition-colors cursor-pointer shrink-0 ${
                                    modified
                                      ? 'text-blue-400 hover:text-blue-200 hover:bg-terminal-elevated'
                                      : 'text-[#64748b] hover:text-[#e6edf3] hover:bg-terminal-elevated'
                                  }`}
                                >
                                  <Settings className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex items-center gap-0.5 shrink-0">
          <button
            type="button"
            onClick={onOpenChartSettings}
            title="Настройки графика"
            aria-label="Настройки графика"
            className="p-1.5 text-[#94a3b8] hover:text-white rounded hover:bg-[#1b2434] transition-colors cursor-pointer shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={resetView}
            title="Сбросить масштаб"
            className="p-1.5 text-[#94a3b8] hover:text-white rounded hover:bg-[#1b2434] transition-colors cursor-pointer shrink-0"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>
          <button
            type="button"
            onClick={onRefresh}
            title="Обновить данные"
            className="p-1.5 text-[#94a3b8] hover:text-white rounded hover:bg-[#1b2434] transition-colors cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin text-blue-400' : ''}`} />
          </button>
        </div>
      </div>

      {/* OHLC Readout Line + Market Phase */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-b border-terminal-border bg-terminal-bg text-[11px] shrink-0">
        {activeCandle ? (
          <div className="flex items-center gap-3 flex-wrap font-mono tabular-nums">
            <span className="text-[#94a3b8]">
              {symbol} · {timeframeLabel(interval)}
            </span>
            <span>
              <span className="text-[#64748b]">O </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.open, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">H </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.high, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">L </span>
              <span className="text-[#e6edf3]">{formatPrice(activeCandle.low, tickSize)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">C </span>
              <span className={activeCandle.close >= activeCandle.open ? 'text-emerald-400' : 'text-red-400'}>
                {formatPrice(activeCandle.close, tickSize)}
              </span>
            </span>
            <span>
              <span className="text-[#64748b]">V </span>
              <span className="text-[#cbd5e1]">{formatCompactBase(activeCandle.volume)}</span>
            </span>
            <span>
              <span className="text-[#64748b]">Δ </span>
              <span className={activeCandle.delta >= 0 ? 'text-emerald-400' : 'text-red-400'}>
                {activeCandle.delta >= 0 ? '+' : ''}
                {formatCompactBase(activeCandle.delta)}
              </span>
            </span>
          </div>
        ) : (
          <span className="text-[#64748b]">Загрузка свечей…</span>
        )}

        <div className="flex items-center gap-2 text-[11px] text-[#94a3b8]">
          <span>
            Тренд:{' '}
            <span
              className={
                swingRange.trend === 'bullish'
                  ? 'text-emerald-400 font-medium'
                  : swingRange.trend === 'bearish'
                  ? 'text-red-400 font-medium'
                  : 'text-[#cbd5e1]'
              }
            >
              {swingRange.trend === 'bullish'
                ? 'Восходящий'
                : swingRange.trend === 'bearish'
                ? 'Нисходящий'
                : 'Флэт'}
            </span>
          </span>
          <span aria-hidden="true">·</span>
          <span>
            Зона:{' '}
            <span
              className={
                swingRange.zone === 'discount'
                  ? 'text-emerald-400 font-medium'
                  : swingRange.zone === 'premium'
                  ? 'text-red-400 font-medium'
                  : 'text-[#cbd5e1]'
              }
            >
              {swingRange.zone === 'discount'
                ? 'Discount'
                : swingRange.zone === 'premium'
                ? 'Premium'
                : 'Equilibrium'}{' '}
              ({swingRange.currentPositionPct.toFixed(0)}%)
            </span>
          </span>
        </div>
      </div>

      {/* Main Chart Row: Collapsible Drawing Toolbar + Canvas Container */}
      <div className="flex flex-1 min-h-[380px] lg:min-h-0 overflow-hidden">
        {drawToolbarOpen && (
          <DrawingToolbar
            activeTool={activeTool}
            onSelectTool={(tool) => {
              setActiveTool(tool);
              setDraftDrawing(null);
              if (tool !== 'cursor') setSelectedDrawingId(null);
            }}
            toolStyles={toolStyles}
            onUpdateToolStyle={updateToolStyle}
            symbolDrawings={symbolDrawings}
            onToggleDrawingLock={toggleDrawingLock}
            onSetToolLockAll={setToolLockAll}
            onSelectDrawing={(id) => {
              setActiveTool('cursor');
              setSelectedDrawingId(id);
            }}
            magnet={magnet}
            onToggleMagnet={() => setMagnet((v) => !v)}
            unlockedCount={unlockedDrawingsCount}
            lockedCount={lockedDrawingsCount}
            onClearAll={clearSymbolDrawings}
            onCollapse={() => setDrawToolbarOpen(false)}
          />
        )}

        {/* Canvas Container */}
        <div
          ref={containerRef}
          className={`relative flex-1 min-w-0 min-h-[380px] lg:min-h-0 overflow-hidden select-none ${
            isDragging ? 'cursor-grabbing' : activeTool === 'brush' ? 'cursor-crosshair' : 'cursor-crosshair'
          }`}
        >
          <canvas
            ref={canvasRef}
            style={{ width: size.width, height: size.height, display: 'block', touchAction: 'none' }}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerUp}
            onContextMenu={(e) => {
              const helpers = getCoordinateHelpers();
              if (!helpers) return;
              const rect = e.currentTarget.getBoundingClientRect();
              const x = e.clientX - rect.left;
              const y = e.clientY - rect.top;
              const hit = hitTestDrawings(symbolDrawings, x, y, helpers);
              if (!hit) {
                setContextMenu(null);
                return;
              }
              e.preventDefault();
              setDraftDrawing(null);
              setActiveTool('cursor');
              setSelectedDrawingId(hit.id);
              setSelectedMenuOpen(false);
              const menuW = 232;
              const menuH = 248;
              const clampedX = Math.max(8, Math.min(size.width - menuW - 8, x));
              const clampedY = Math.max(8, Math.min(size.height - menuH - 8, y));
              setContextMenu({ id: hit.id, x: clampedX, y: clampedY });
            }}
            onPointerLeave={() => {
              if (!dragRef.current.active) {
                setHoverPos(null);
                setHoverIdx(null);
                setMagnetSnapPos(null);
              }
            }}
            onWheel={handleWheel}
            onDoubleClick={() => {
              if (activeTool === 'cursor' && !selectedDrawingId) {
                resetView();
              }
            }}
          />

          {loading && candles.length === 0 && (
            <div className="absolute inset-0 flex items-center justify-center bg-terminal-bg/80">
              <div className="flex items-center gap-2.5 text-sm text-[#94a3b8]">
                <RefreshCw className="w-4 h-4 animate-spin text-blue-400" />
                <span>Загрузка графика {symbol}…</span>
              </div>
            </div>
          )}

          {error && (
            <div className="absolute inset-0 flex flex-col items-center justify-center bg-terminal-bg/90 p-6 text-center space-y-3">
              <p className="text-sm text-red-400 max-w-md">{error}</p>
              <button
                type="button"
                onClick={onRefresh}
                className="px-4 py-2 text-xs font-medium bg-[#1b2434] hover:bg-[#243045] text-white rounded-md cursor-pointer transition-colors"
              >
                Повторить загрузку
              </button>
            </div>
          )}

          {/* Quiet Legend Overlay */}
          <div className="absolute top-2 left-2.5 pointer-events-none flex flex-wrap items-center gap-3 text-[10px] text-[#94a3b8]/90 bg-terminal-bg/75 px-2 py-1 rounded">
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2 rounded-xs bg-emerald-500/40 border border-emerald-400/70 inline-block" />
              Спрос (OB / S&amp;D)
            </span>
            <span className="flex items-center gap-1">
              <span className="w-2.5 h-2 rounded-xs bg-red-500/40 border border-red-400/70 inline-block" />
              Предложение
            </span>
            {toggles.orderbookHeatmap && (
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-1.5 bg-teal-400/60 inline-block" />
                Стакан (Bids/Asks)
              </span>
            )}
            {toggles.liquidityHeatmap && (
              <span className="flex items-center gap-1">
                <span className="w-4 h-1.5 inline-block rounded-[1px] bg-[linear-gradient(90deg,#2e1065_0%,#1d4ed8_30%,#06b6d4_58%,#34d399_80%,#facc15_100%)]" />
                Тепловая карта ликв.
              </span>
            )}
            {toggles.liquidations && (
              <span className="flex items-center gap-1">
                <span className="w-2.5 h-1.5 bg-lime-400/80 inline-block" />
                Ликвидации (
                {(['x5', 'x10', 'x25', 'x50'] as const)
                  .filter((k) => indicatorSettings.liquidations.leverages[k])
                  .join(' · ') || 'выкл.'}
                )
              </span>
            )}
          </div>

          {/* Contextual action bar & right-click menu sharing the same style/lock controls */}
          {(() => {
            const renderStyleControls = (drawing: ChartDrawing, showHeaderAndDelete: boolean) => {
              const dColor = drawing.color || DEFAULT_TOOL_STYLES[drawing.type].color;
              const dWidth = drawing.lineWidth ?? DEFAULT_TOOL_STYLES[drawing.type].lineWidth;
              const isLocked = Boolean(drawing.locked);

              return (
                <>
                  {showHeaderAndDelete && (
                    <div className="flex items-center justify-between border-b border-terminal-border pb-1.5">
                      <span className="font-semibold text-[#e6edf3] truncate pr-2">
                        {TOOL_LABELS[drawing.type]}
                      </span>
                      <span
                        className="w-3.5 h-3.5 rounded-sm border border-white/20 shrink-0"
                        style={{ backgroundColor: dColor }}
                      />
                    </div>
                  )}

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[10.5px] uppercase tracking-wider text-[#64748b]">
                        Цвет
                      </span>
                      <label className="text-[10.5px] text-blue-400 hover:text-blue-300 cursor-pointer flex items-center gap-1">
                        <span>Свой</span>
                        <input
                          type="color"
                          value={dColor}
                          onChange={(e) => {
                            updateDrawingById(drawing.id, { color: e.target.value });
                            updateToolStyle(drawing.type, { color: e.target.value });
                          }}
                          className="w-4 h-4 p-0 bg-transparent border-0 cursor-pointer"
                        />
                      </label>
                    </div>
                    <div className="grid grid-cols-8 gap-1">
                      {DRAWING_COLOR_PRESETS.map((c) => {
                        const active = dColor.toLowerCase() === c.toLowerCase();
                        return (
                          <button
                            key={c}
                            type="button"
                            onClick={() => {
                              updateDrawingById(drawing.id, { color: c });
                              updateToolStyle(drawing.type, { color: c });
                            }}
                            title={c}
                            className={`h-5 rounded-sm border cursor-pointer transition-transform ${
                              active
                                ? 'border-white scale-110'
                                : 'border-white/15 hover:scale-105'
                            }`}
                            style={{ backgroundColor: c }}
                          />
                        );
                      })}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <span className="text-[10.5px] uppercase tracking-wider text-[#64748b] block">
                      Толщина
                    </span>
                    <div className="grid grid-cols-4 gap-1">
                      {DRAWING_WIDTH_OPTIONS.map((w) => {
                        const active = dWidth === w;
                        return (
                          <button
                            key={w}
                            type="button"
                            onClick={() => {
                              updateDrawingById(drawing.id, { lineWidth: w });
                              updateToolStyle(drawing.type, { lineWidth: w });
                            }}
                            className={`h-7 flex flex-col items-center justify-center gap-0.5 rounded border cursor-pointer transition-colors ${
                              active
                                ? 'bg-[#1b273a] border-blue-500/50 text-white'
                                : 'bg-terminal-bg border-terminal-border text-[#94a3b8] hover:text-white hover:border-[#2e3b50]'
                            }`}
                          >
                            <span
                              className="w-6 rounded-full"
                              style={{
                                height: `${w}px`,
                                backgroundColor: active ? dColor : '#94a3b8',
                              }}
                            />
                            <span className="text-[9px] font-mono leading-none">{w}px</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div className={showHeaderAndDelete ? 'flex items-center gap-1.5' : ''}>
                    <button
                      type="button"
                      onClick={() => toggleDrawingLock(drawing.id)}
                      className={`${
                        showHeaderAndDelete ? 'flex-1' : 'w-full'
                      } flex items-center justify-center gap-1.5 py-1.5 rounded-md border text-xs font-medium cursor-pointer transition-colors ${
                        isLocked
                          ? 'bg-amber-500/15 border-amber-500/40 text-amber-300 hover:bg-amber-500/25'
                          : 'bg-terminal-elevated border-[#253144] text-[#e6edf3] hover:bg-[#1e293b]'
                      }`}
                    >
                      {isLocked ? (
                        <>
                          <Unlock className="w-3.5 h-3.5" />
                          <span>Разблокировать</span>
                        </>
                      ) : (
                        <>
                          <Lock className="w-3.5 h-3.5" />
                          <span>Заблокировать</span>
                        </>
                      )}
                    </button>

                    {showHeaderAndDelete && (
                      <button
                        type="button"
                        onClick={() => {
                          deleteDrawingById(drawing.id);
                          setContextMenu(null);
                        }}
                        disabled={isLocked}
                        title={
                          isLocked
                            ? 'Сначала разблокируйте объект'
                            : 'Удалить объект (Delete)'
                        }
                        className="p-1.5 rounded-md border border-[#253144] bg-terminal-elevated text-red-400 hover:text-red-300 hover:bg-red-500/10 disabled:text-[#475569] disabled:hover:bg-terminal-elevated disabled:cursor-default cursor-pointer transition-colors shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </>
              );
            };

            const ctxDrawing = contextMenu
              ? symbolDrawings.find((d) => d.id === contextMenu.id) || null
              : null;

            return (
              <>
                {contextMenu && ctxDrawing && (
                  <div
                    ref={contextMenuRef}
                    role="menu"
                    style={{ left: contextMenu.x, top: contextMenu.y }}
                    onContextMenu={(e) => e.preventDefault()}
                    className="absolute z-40 w-[232px] bg-terminal-panel border border-[#253144] rounded-lg shadow-2xl p-2.5 space-y-2.5 text-xs"
                  >
                    {renderStyleControls(ctxDrawing, true)}
                  </div>
                )}

                {selectedDrawing && (() => {
                  const dColor =
                    selectedDrawing.color || DEFAULT_TOOL_STYLES[selectedDrawing.type].color;
                  const dWidth =
                    selectedDrawing.lineWidth ?? DEFAULT_TOOL_STYLES[selectedDrawing.type].lineWidth;
                  const isLocked = Boolean(selectedDrawing.locked);

                  return (
                    <div
                      ref={selectedMenuRef}
                      className="absolute bottom-8 left-1/2 -translate-x-1/2 z-20"
                    >
                      {selectedMenuOpen && (
                        <div
                          role="menu"
                          className="absolute bottom-full mb-1.5 left-1/2 -translate-x-1/2 w-[232px] bg-terminal-panel border border-[#253144] rounded-lg shadow-2xl p-2.5 space-y-2.5 text-xs"
                        >
                          {renderStyleControls(selectedDrawing, false)}
                        </div>
                      )}

                      <div className="flex items-center gap-1.5 px-2 py-1 bg-terminal-panel/95 border border-[#253144] rounded-md shadow-xl text-[11px] text-[#cbd5e1] whitespace-nowrap">
                        <span className="font-medium pr-0.5">
                          {TOOL_LABELS[selectedDrawing.type]}
                        </span>

                        <span className="w-px h-3.5 bg-[#253144]" />

                        <button
                          type="button"
                          onClick={() => {
                            setContextMenu(null);
                            setSelectedMenuOpen((v) => !v);
                          }}
                          aria-expanded={selectedMenuOpen}
                          title="Цвет, толщина и блокировка"
                          className={`flex items-center gap-1 px-1.5 py-0.5 rounded cursor-pointer transition-colors ${
                            selectedMenuOpen
                              ? 'bg-[#1b273a] text-white'
                              : 'hover:bg-[#1b2434] text-[#cbd5e1]'
                          }`}
                        >
                          <span
                            className="w-3 h-3 rounded-sm border border-white/25 shrink-0"
                            style={{ backgroundColor: dColor }}
                          />
                          <span className="font-mono text-[10px] text-[#94a3b8]">{dWidth}px</span>
                          <ChevronDown
                            className={`w-3 h-3 text-[#64748b] transition-transform ${
                              selectedMenuOpen ? 'rotate-180 text-blue-300' : ''
                            }`}
                          />
                        </button>

                        <button
                          type="button"
                          onClick={() => toggleDrawingLock(selectedDrawing.id)}
                          title={isLocked ? 'Разблокировать объект' : 'Заблокировать объект'}
                          className={`p-1 rounded cursor-pointer transition-colors ${
                            isLocked
                              ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                              : 'text-[#94a3b8] hover:text-white hover:bg-[#1b2434]'
                          }`}
                        >
                          {isLocked ? (
                            <Lock className="w-3.5 h-3.5" />
                          ) : (
                            <Unlock className="w-3.5 h-3.5" />
                          )}
                        </button>

                        <button
                          type="button"
                          onClick={() => deleteDrawingById(selectedDrawing.id)}
                          disabled={isLocked}
                          title={
                            isLocked
                              ? 'Сначала разблокируйте объект'
                              : 'Удалить выбранный объект (Delete)'
                          }
                          className="p-1 rounded text-red-400 hover:text-red-300 hover:bg-red-500/10 disabled:text-[#475569] disabled:hover:bg-transparent disabled:cursor-default cursor-pointer transition-colors"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </>
            );
          })()}
        </div>
      </div>

      <LiquidationSettingsModal
        open={liqModalOpen}
        settings={indicatorSettings.liquidations}
        onClose={() => setLiqModalOpen(false)}
        onApply={(next, applyToAll) => {
          if (onApplyLiquidationSettings) {
            onApplyLiquidationSettings(next, applyToAll);
          } else {
            onUpdateIndicatorSection('liquidations', next);
          }
        }}
      />
    </section>
  );
};
