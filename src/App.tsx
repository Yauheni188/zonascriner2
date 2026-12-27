import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Palette,
  PanelLeft,
  PanelRight,
  Star,
} from 'lucide-react';
import type {
  AnalysisResult,
  Candle,
  ChartPayload,
  ChartStreamMetrics,
  ForceOrderEvent,
  IndicatorToggles,
  MarketTicker,
  MarketTickerPatch,
  OrderBookLevel,
  POIFilterOptions,
  Timeframe,
  WebSearchResult,
} from './types/market.ts';
import {
  analyzeMarketStructure,
  computeLiquidationClusters,
} from './lib/poiEngine.ts';
import {
  formatCompactUSD,
  formatCountdown,
  formatFunding,
  formatPercent,
  formatPrice,
  underlyingTypeLabel,
} from './lib/format.ts';
import { MarketSidebar } from './components/MarketSidebar.tsx';
import { TradingChart } from './components/TradingChart.tsx';
import { InspectorPanel } from './components/InspectorPanel.tsx';
import { StrategyModal } from './components/StrategyModal.tsx';
import { ChartSettingsModal } from './components/ChartSettingsModal.tsx';
import {
  LS_CHART_APPEARANCE,
  applyAppBackgroundTheme,
  loadChartAppearance,
  type ChartAppearanceSettings,
} from './lib/chartAppearance.ts';
import {
  DEFAULT_INDICATOR_SETTINGS,
  LS_INDICATOR_HIGHLIGHTS,
  LS_INDICATOR_SETTINGS,
  LS_LIQUIDATION_OVERRIDES,
  loadIndicatorHighlights,
  loadIndicatorSettings,
  loadLiquidationOverrides,
  type IndicatorHighlightMap,
  type IndicatorSettings,
  type LiquidationSettings,
} from './lib/indicatorSettings.ts';

const LS_FAVS = 'potok_favorites_v1';
const LS_TOGGLES = 'potok_indicators_v1';
const LS_FILTERS = 'potok_poi_filters_v1';

const DEFAULT_TOGGLES: IndicatorToggles = {
  poi: true,
  fvg: true,
  structure: true,
  sweepsAndIdm: true,
  premiumDiscount: true,
  orderbookHeatmap: true,
  liquidityHeatmap: false,
  liquidations: true,
  volume: true,
  cvd: true,
  mtf: true,
};

const DEFAULT_FILTERS: POIFilterOptions = {
  freshOnly: false,
  requireFVG: false,
  requireStructureBreak: true,
  trimLongWicks: true,
  showOB: true,
  showSD: true,
};

function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (key === LS_TOGGLES && 'volumeDelta' in parsed) {
      const legacy = Boolean(parsed.volumeDelta);
      if (parsed.volume === undefined) parsed.volume = legacy;
      if (parsed.cvd === undefined) parsed.cvd = legacy;
      delete parsed.volumeDelta;
    }
    return { ...fallback, ...(parsed as Partial<T>) };
  } catch {
    return fallback;
  }
}

function upsertCandle(list: Candle[], incoming: Candle, maxLen = 420): Candle[] {
  if (list.length === 0) return [incoming];
  const last = list[list.length - 1];
  if (incoming.time === last.time) {
    const next = list.slice();
    next[next.length - 1] = incoming;
    return next;
  }
  if (incoming.time > last.time) {
    const next = [...list, incoming];
    return next.length > maxLen ? next.slice(next.length - maxLen) : next;
  }
  const idx = list.findIndex((c) => c.time === incoming.time);
  if (idx !== -1) {
    const next = list.slice();
    next[idx] = incoming;
    return next;
  }
  return list;
}

export default function App() {
  const [markets, setMarkets] = useState<MarketTicker[]>([]);
  const [counts, setCounts] = useState({ crypto: 0, tradfi: 0 });
  const [marketsLoading, setMarketsLoading] = useState(true);
  const [marketsError, setMarketsError] = useState<string | null>(null);

  const [selectedSymbol, setSelectedSymbol] = useState('BTCUSDT');
  const [interval, setIntervalTf] = useState<Timeframe>('15m');

  const [chartData, setChartData] = useState<ChartPayload | null>(null);
  const [chartLoading, setChartLoading] = useState(true);
  const [chartError, setChartError] = useState<string | null>(null);

  const [marketLiquidations, setMarketLiquidations] = useState<ForceOrderEvent[]>([]);
  const [highlightedZoneId, setHighlightedZoneId] = useState<string | null>(null);

  const [favorites, setFavorites] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem(LS_FAVS);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
    return ['BTCUSDT', 'ETHUSDT', 'XAUUSDT', 'TSLAUSDT'];
  });

  const [toggles, setToggles] = useState<IndicatorToggles>(() =>
    readStorage(LS_TOGGLES, DEFAULT_TOGGLES)
  );
  const [poiFilters, setPoiFilters] = useState<POIFilterOptions>(() =>
    readStorage(LS_FILTERS, DEFAULT_FILTERS)
  );
  const [indicatorSettings, setIndicatorSettings] = useState<IndicatorSettings>(() =>
    loadIndicatorSettings()
  );
  const [liqOverrides, setLiqOverrides] = useState<Record<string, LiquidationSettings>>(() =>
    loadLiquidationOverrides()
  );

  const [leftOpen, setLeftOpen] = useState(true);
  const [rightOpen, setRightOpen] = useState(true);
  const [mobileMarketsOpen, setMobileMarketsOpen] = useState(false);
  const [strategyModalOpen, setStrategyModalOpen] = useState(false);
  const [chartAppearance, setChartAppearance] = useState<ChartAppearanceSettings>(() =>
    loadChartAppearance()
  );
  const [indicatorHighlights, setIndicatorHighlights] = useState<IndicatorHighlightMap>(() =>
    loadIndicatorHighlights()
  );
  const [chartSettingsOpen, setChartSettingsOpen] = useState(false);
  const [chartSettingsTab, setChartSettingsTab] = useState<'symbol' | 'appearance' | 'indicators'>('appearance');

  const [analysis, setAnalysis] = useState<AnalysisResult | null>(null);
  const [analysisLoading, setAnalysisLoading] = useState(false);
  const [analysisError, setAnalysisError] = useState<string | null>(null);

  const [webSearchResult, setWebSearchResult] = useState<WebSearchResult | null>(null);
  const [webSearchLoading, setWebSearchLoading] = useState(false);
  const [webSearchError, setWebSearchError] = useState<string | null>(null);
  const webSearchSeqRef = useRef(0);

  const [countdownTick, setCountdownTick] = useState(0);
  const activeFetchRef = useRef(0);

  // Persist user preferences in localStorage
  useEffect(() => {
    try {
      localStorage.setItem(LS_FAVS, JSON.stringify(favorites));
    } catch {
      // ignore
    }
  }, [favorites]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_TOGGLES, JSON.stringify(toggles));
    } catch {
      // ignore
    }
  }, [toggles]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_FILTERS, JSON.stringify(poiFilters));
    } catch {
      // ignore
    }
  }, [poiFilters]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_INDICATOR_SETTINGS, JSON.stringify(indicatorSettings));
    } catch {
      // ignore
    }
  }, [indicatorSettings]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_LIQUIDATION_OVERRIDES, JSON.stringify(liqOverrides));
    } catch {
      // ignore
    }
  }, [liqOverrides]);

  useEffect(() => {
    applyAppBackgroundTheme(chartAppearance.appBackground);
    try {
      localStorage.setItem(LS_CHART_APPEARANCE, JSON.stringify(chartAppearance));
    } catch {
      // ignore
    }
  }, [chartAppearance]);

  useEffect(() => {
    try {
      localStorage.setItem(
        LS_INDICATOR_HIGHLIGHTS,
        JSON.stringify(indicatorHighlights)
      );
    } catch {
      // ignore
    }
  }, [indicatorHighlights]);

  const effectiveIndicatorSettings = useMemo<IndicatorSettings>(() => {
    const override = liqOverrides[selectedSymbol];
    if (!override) return indicatorSettings;
    return { ...indicatorSettings, liquidations: override };
  }, [indicatorSettings, liqOverrides, selectedSymbol]);

  const updateIndicatorSection = useCallback(
    <K extends keyof IndicatorSettings>(section: K, patch: Partial<IndicatorSettings[K]>) => {
      setIndicatorSettings((prev) => ({
        ...prev,
        [section]: { ...prev[section], ...patch },
      }));
    },
    []
  );

  const handleApplyLiquidationSettings = useCallback(
    (next: LiquidationSettings, applyToAll: boolean) => {
      if (applyToAll) {
        setIndicatorSettings((prev) => ({ ...prev, liquidations: next }));
        setLiqOverrides({});
      } else {
        setLiqOverrides((prev) => ({ ...prev, [selectedSymbol]: next }));
      }
    },
    [selectedSymbol]
  );

  const updatePoiFilters = useCallback((patch: Partial<POIFilterOptions>) => {
    setPoiFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const resetIndicatorSettings = useCallback(
    (key: keyof IndicatorToggles) => {
      setIndicatorSettings((prev) => ({
        ...prev,
        [key]: { ...DEFAULT_INDICATOR_SETTINGS[key] },
      }));
      if (key === 'liquidations') {
        setLiqOverrides((prev) => {
          const next = { ...prev };
          delete next[selectedSymbol];
          return next;
        });
      }
      if (key === 'poi') {
        setPoiFilters(DEFAULT_FILTERS);
      }
    },
    [selectedSymbol]
  );

  // Funding countdown tick (1s)
  useEffect(() => {
    const t = setInterval(() => setCountdownTick((c) => c + 1), 1000);
    return () => clearInterval(t);
  }, []);

  // Fetch markets list
  const fetchMarkets = useCallback(async (isInitial = false) => {
    if (isInitial) setMarketsLoading(true);
    try {
      const res = await fetch('/api/markets');
      const data = (await res.json()) as {
        markets?: MarketTicker[];
        counts?: { crypto: number; tradfi: number };
        error?: string;
      };
      if (!res.ok || !data.markets) {
        throw new Error(data.error || 'Не удалось загрузить котировки Binance Futures');
      }
      setMarkets(data.markets);
      if (data.counts) setCounts(data.counts);
      setMarketsError(null);
    } catch (err) {
      setMarketsError(err instanceof Error ? err.message : 'Ошибка загрузки рынков');
    } finally {
      if (isInitial) setMarketsLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchMarkets(true);
    const es = new EventSource('/api/stream/markets');
    let hasConnected = false;

    es.onopen = () => {
      if (hasConnected) {
        fetchMarkets(false);
      }
      hasConnected = true;
    };

    es.addEventListener('patch', (event) => {
      try {
        const patches = JSON.parse((event as MessageEvent).data) as MarketTickerPatch[];
        if (!Array.isArray(patches) || patches.length === 0) return;
        const patchMap = new Map(patches.map((p) => [p.symbol, p]));
        setMarkets((prev) => {
          if (prev.length === 0) return prev;
          let changed = false;
          const next = prev.map((item) => {
            const p = patchMap.get(item.symbol);
            if (!p) return item;
            changed = true;
            return {
              ...item,
              lastPrice: p.lastPrice ?? item.lastPrice,
              priceChangePercent: p.priceChangePercent ?? item.priceChangePercent,
              highPrice: p.highPrice ?? item.highPrice,
              lowPrice: p.lowPrice ?? item.lowPrice,
              quoteVolume: p.quoteVolume ?? item.quoteVolume,
              baseVolume: p.baseVolume ?? item.baseVolume,
              tradeCount: p.tradeCount ?? item.tradeCount,
              markPrice: p.markPrice ?? item.markPrice,
              indexPrice: p.indexPrice ?? item.indexPrice,
              fundingRate: p.fundingRate ?? item.fundingRate,
              nextFundingTime: p.nextFundingTime ?? item.nextFundingTime,
            };
          });
          return changed ? next : prev;
        });
      } catch {
        // ignore malformed market patch
      }
    });

    return () => {
      es.close();
    };
  }, [fetchMarkets]);

  // Fetch chart payload (candles + orderbook + OI + taker ratio + funding + liqs)
  const fetchChart = useCallback(
    async (sym: string, tf: Timeframe, silent = false) => {
      const reqId = ++activeFetchRef.current;
      if (!silent) {
        setChartLoading(true);
        setChartError(null);
      }
      try {
        const res = await fetch(
          `/api/chart?symbol=${encodeURIComponent(sym)}&interval=${encodeURIComponent(tf)}&limit=360&mtf=true`
        );
        const data = (await res.json()) as ChartPayload & { error?: string };
        if (reqId !== activeFetchRef.current) return;
        if (!res.ok || !Array.isArray(data.candles)) {
          throw new Error(data.error || 'Не удалось загрузить данные графика');
        }
        setChartData(data);
        setChartError(null);
      } catch (err) {
        if (reqId !== activeFetchRef.current) return;
        if (!silent) {
          setChartError(err instanceof Error ? err.message : 'Ошибка загрузки графика');
        }
      } finally {
        if (reqId === activeFetchRef.current && !silent) {
          setChartLoading(false);
        }
      }
    },
    []
  );

  useEffect(() => {
    setWebSearchResult(null);
    setWebSearchError(null);
  }, [selectedSymbol]);

  useEffect(() => {
    setHighlightedZoneId(null);
    setAnalysis(null);
    setAnalysisError(null);
    fetchChart(selectedSymbol, interval, false);

    const es = new EventSource(
      `/api/stream/chart?symbol=${encodeURIComponent(selectedSymbol)}&interval=${encodeURIComponent(interval)}`
    );
    let hasConnected = false;

    es.onopen = () => {
      if (hasConnected) {
        fetchChart(selectedSymbol, interval, true);
      }
      hasConnected = true;
    };

    es.addEventListener('kline', (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as { candle?: Candle };
        const incoming = msg?.candle;
        if (!incoming) return;
        setChartData((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.interval !== interval) return prev;
          return {
            ...prev,
            candles: upsertCandle(prev.candles, incoming),
          };
        });
      } catch {
        // ignore malformed kline event
      }
    });

    es.addEventListener('htfKline', (event) => {
      try {
        const msg = JSON.parse((event as MessageEvent).data) as { candle?: Candle };
        const incoming = msg?.candle;
        if (!incoming) return;
        setChartData((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.interval !== interval) return prev;
          return {
            ...prev,
            htfCandles: upsertCandle(prev.htfCandles, incoming, 240),
          };
        });
      } catch {
        // ignore malformed htfKline event
      }
    });

    es.addEventListener('mark', (event) => {
      try {
        const m = JSON.parse((event as MessageEvent).data) as {
          markPrice?: number;
          indexPrice?: number;
          lastFundingRate?: number;
          nextFundingTime?: number;
        };
        if (!m?.markPrice) return;
        setChartData((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.interval !== interval) return prev;
          return {
            ...prev,
            funding: {
              markPrice: m.markPrice ?? prev.funding.markPrice,
              indexPrice: m.indexPrice ?? prev.funding.indexPrice,
              lastFundingRate: m.lastFundingRate ?? prev.funding.lastFundingRate,
              nextFundingTime: m.nextFundingTime ?? prev.funding.nextFundingTime,
            },
          };
        });
      } catch {
        // ignore malformed mark event
      }
    });

    es.addEventListener('depth', (event) => {
      try {
        const d = JSON.parse((event as MessageEvent).data) as {
          bids?: OrderBookLevel[];
          asks?: OrderBookLevel[];
          bestBid?: number;
          bestAsk?: number;
          spreadPct?: number;
        };
        if (!Array.isArray(d?.bids) || !Array.isArray(d?.asks)) return;
        setChartData((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.interval !== interval) return prev;
          return {
            ...prev,
            orderBook: {
              ...prev.orderBook,
              bids: d.bids!,
              asks: d.asks!,
              bestBid: d.bestBid ?? prev.orderBook.bestBid,
              bestAsk: d.bestAsk ?? prev.orderBook.bestAsk,
              spreadPct: d.spreadPct ?? prev.orderBook.spreadPct,
            },
          };
        });
      } catch {
        // ignore malformed depth event
      }
    });

    es.addEventListener('metrics', (event) => {
      try {
        const m = JSON.parse((event as MessageEvent).data) as ChartStreamMetrics;
        if (!m?.orderBook || !m?.openInterest) return;
        setChartData((prev) => {
          if (!prev || prev.symbol !== selectedSymbol || prev.interval !== interval) return prev;
          return {
            ...prev,
            orderBook: m.orderBook,
            openInterest: m.openInterest,
            takerRatio: Array.isArray(m.takerRatio) ? m.takerRatio : prev.takerRatio,
            fetchedAt: m.fetchedAt ?? Date.now(),
          };
        });
      } catch {
        // ignore malformed metrics event
      }
    });

    return () => {
      es.close();
    };
  }, [selectedSymbol, interval, fetchChart]);

  // Fetch initial liquidations + subscribe to real-time SSE stream
  useEffect(() => {
    let closed = false;
    fetch('/api/liquidations')
      .then((r) => r.json())
      .then((d: { events?: ForceOrderEvent[] }) => {
        if (!closed && Array.isArray(d.events)) {
          setMarketLiquidations(d.events);
        }
      })
      .catch(() => {
        // ignore
      });

    const es = new EventSource('/api/stream/liquidations');
    es.onmessage = (event) => {
      try {
        const evt = JSON.parse(event.data) as ForceOrderEvent;
        if (!evt || !evt.symbol) return;
        setMarketLiquidations((prev) => {
          if (prev.some((item) => item.id === evt.id)) return prev;
          return [evt, ...prev].slice(0, 140);
        });
      } catch {
        // ignore malformed events
      }
    };

    return () => {
      closed = true;
      es.close();
    };
  }, []);

  const activeMarket = useMemo(
    () => markets.find((m) => m.symbol === selectedSymbol) || null,
    [markets, selectedSymbol]
  );

  const tickSize = activeMarket?.tickSize;

  const symbolLiquidations = useMemo(() => {
    const fromStream = marketLiquidations.filter((e) => e.symbol === selectedSymbol);
    const fromChart = chartData?.liquidations || [];
    const seen = new Set<string>();
    const merged: ForceOrderEvent[] = [];
    for (const item of [...fromStream, ...fromChart]) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged.sort((a, b) => b.time - a.time).slice(0, 100);
  }, [marketLiquidations, chartData?.liquidations, selectedSymbol]);

  // Run deterministic POI / SMC Strategy Analysis
  const ltfAnalysis = useMemo(() => {
    return analyzeMarketStructure(
      chartData?.candles || [],
      interval,
      'LTF',
      poiFilters.trimLongWicks
    );
  }, [chartData?.candles, interval, poiFilters.trimLongWicks]);

  const htfAnalysis = useMemo(() => {
    if (!chartData?.htfInterval || !chartData.htfCandles?.length) return null;
    return analyzeMarketStructure(
      chartData.htfCandles,
      chartData.htfInterval,
      'HTF',
      poiFilters.trimLongWicks
    );
  }, [chartData?.htfCandles, chartData?.htfInterval, poiFilters.trimLongWicks]);

  const filterZones = useCallback(
    (list: typeof ltfAnalysis.zones) =>
      list.filter((z) => {
        if (poiFilters.freshOnly && z.mitigated) return false;
        if (poiFilters.requireFVG && !z.hasFVG) return false;
        if (poiFilters.requireStructureBreak && !z.hasStructureBreak) return false;
        if (!poiFilters.showOB && z.kind === 'OB') return false;
        if (!poiFilters.showSD && z.kind === 'SD') return false;
        return true;
      }),
    [poiFilters]
  );

  const visibleLtfZones = useMemo(
    () => filterZones(ltfAnalysis.zones),
    [filterZones, ltfAnalysis.zones]
  );
  const visibleHtfZones = useMemo(
    () => (htfAnalysis ? filterZones(htfAnalysis.zones) : []),
    [filterZones, htfAnalysis]
  );

  const currentPrice =
    chartData?.candles.at(-1)?.close ?? activeMarket?.lastPrice ?? 0;

  const liqConfig = effectiveIndicatorSettings.liquidations;

  const liquidationClusters = useMemo(
    () =>
      computeLiquidationClusters(
        chartData?.candles || [],
        chartData?.openInterest.currentValue || 0,
        currentPrice,
        {
          leverages: liqConfig.leverages,
          maxLevels: liqConfig.maxLevels,
          minVolumeUsd: liqConfig.minVolumeUsd,
          includeHistorical: liqConfig.showHistorical,
        }
      ),
    [
      chartData?.candles,
      chartData?.openInterest.currentValue,
      currentPrice,
      liqConfig.leverages,
      liqConfig.maxLevels,
      liqConfig.minVolumeUsd,
      liqConfig.showHistorical,
    ]
  );

  const toggleFavorite = (sym: string) => {
    setFavorites((prev) =>
      prev.includes(sym) ? prev.filter((item) => item !== sym) : [...prev, sym]
    );
  };

  const toggleIndicator = (key: keyof IndicatorToggles) => {
    setToggles((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  // Run server-side Gemini high-thinking strategy analysis
  const handleRunAnalysis = async (question?: string) => {
    if (!chartData) return;
    setAnalysisLoading(true);
    setAnalysisError(null);
    try {
      const topAskWalls = chartData.orderBook.walls
        .filter((w) => w.side === 'ask')
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 4)
        .map((w) => ({ price: w.midPrice, usd: Math.round(w.notional), distPct: Number(w.distancePct.toFixed(2)) }));

      const topBidWalls = chartData.orderBook.walls
        .filter((w) => w.side === 'bid')
        .sort((a, b) => b.notional - a.notional)
        .slice(0, 4)
        .map((w) => ({ price: w.midPrice, usd: Math.round(w.notional), distPct: Number(w.distancePct.toFixed(2)) }));

      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          symbol: selectedSymbol,
          interval,
          price: currentPrice,
          swingRange: ltfAnalysis.swingRange,
          zones: [...visibleHtfZones.slice(0, 4), ...visibleLtfZones.slice(0, 6)].map((z) => ({
            source: z.source,
            timeframe: z.timeframe,
            kind: z.kind,
            direction: z.direction,
            bottom: z.bottom,
            top: z.top,
            mitigated: z.mitigated,
            structureBreakType: z.structureBreakType,
            hasFVG: z.hasFVG,
            hasLiquiditySweep: z.hasLiquiditySweep,
            hasInducement: z.hasInducement,
            inducementPrice: z.inducementPrice,
            inOptimalRange: z.inOptimalRange,
            score: z.score,
            distancePct: Number(z.distancePct.toFixed(2)),
          })),
          structureBreaks: ltfAnalysis.structureBreaks.slice(-6),
          sweeps: ltfAnalysis.sweeps.slice(-6),
          inducements: ltfAnalysis.inducements.slice(-6),
          orderbookSummary: {
            totalBidUsd: Math.round(chartData.orderBook.totalBidNotional),
            totalAskUsd: Math.round(chartData.orderBook.totalAskNotional),
            spreadPct: Number(chartData.orderBook.spreadPct.toFixed(4)),
            topAskWalls,
            topBidWalls,
          },
          oiSummary: {
            currentUsd: Math.round(chartData.openInterest.currentValue),
            changePct: Number(chartData.openInterest.changePct.toFixed(2)),
          },
          fundingRate: chartData.funding.lastFundingRate,
          takerSummary: chartData.takerRatio.slice(-3),
          liquidationSummary: {
            clusters: liquidationClusters
              .filter((c) => !c.swept)
              .slice(0, 6)
              .map((c) => ({
              side: c.side,
              leverage: c.leverage,
              price: c.midPrice,
              estimatedUsd: Math.round(c.estimatedNotional),
            })),
            recentForceOrdersCount: symbolLiquidations.length,
            recentLongLiqUsd: Math.round(
              symbolLiquidations
                .filter((e) => e.side === 'SELL')
                .reduce((acc, e) => acc + e.notional, 0)
            ),
            recentShortLiqUsd: Math.round(
              symbolLiquidations
                .filter((e) => e.side === 'BUY')
                .reduce((acc, e) => acc + e.notional, 0)
            ),
          },
          question,
        }),
      });

      const data = (await res.json()) as AnalysisResult & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || 'Ошибка анализа стратегии');
      }
      setAnalysis(data);
    } catch (err) {
      setAnalysisError(err instanceof Error ? err.message : 'Ошибка соединения с сервером');
    } finally {
      setAnalysisLoading(false);
    }
  };

  const handleRunWebSearch = async (query: string) => {
    const trimmed = query.trim();
    if (!trimmed) return;
    const reqId = ++webSearchSeqRef.current;
    setWebSearchLoading(true);
    setWebSearchError(null);
    try {
      const res = await fetch('/api/ai-search', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          symbol: selectedSymbol,
          interval,
          currentPrice,
        }),
      });
      const data = (await res.json()) as WebSearchResult & { error?: string };
      if (reqId !== webSearchSeqRef.current) return;
      if (!res.ok) {
        throw new Error(data.error || 'Ошибка поиска Google ИИ');
      }
      setWebSearchResult(data);
    } catch (err) {
      if (reqId !== webSearchSeqRef.current) return;
      setWebSearchError(err instanceof Error ? err.message : 'Ошибка соединения с сервером');
    } finally {
      if (reqId === webSearchSeqRef.current) {
        setWebSearchLoading(false);
      }
    }
  };

  const isFav = favorites.includes(selectedSymbol);
  const priceChange = activeMarket?.priceChangePercent ?? 0;
  const freshPoiCount =
    visibleLtfZones.filter((z) => !z.mitigated).length +
    visibleHtfZones.filter((z) => !z.mitigated).length;

  void countdownTick;

  return (
    <div
      className="flex flex-col h-full w-full bg-terminal-bg text-[#e6edf3] overflow-hidden"
      style={{ backgroundImage: 'var(--app-bg-image)' }}
    >
      {/* Top Bar: Clean Single-Row Terminal Header */}
      <header className="flex items-center justify-between gap-4 px-3 h-12 border-b border-terminal-border bg-terminal-panel shrink-0">
        {/* Left: Brand Wordmark + Active Pair Switch */}
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => {
              if (window.innerWidth < 1024) setMobileMarketsOpen(true);
              else setLeftOpen((v) => !v);
            }}
            className="p-1.5 text-[#94a3b8] hover:text-white hover:bg-[#1b2434] rounded transition-colors cursor-pointer shrink-0"
            title="Показать / скрыть список пар"
            aria-label="Переключить список пар"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <span className="text-base font-bold tracking-tight text-white whitespace-nowrap shrink-0">
            Zona Scriner
          </span>

          <div className="w-px h-5 bg-terminal-border shrink-0 hidden sm:block" />

          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => toggleFavorite(selectedSymbol)}
              className={`p-0.5 cursor-pointer shrink-0 ${
                isFav ? 'text-amber-400' : 'text-[#475569] hover:text-[#94a3b8]'
              }`}
              aria-label="Добавить в избранное"
            >
              <Star className="w-3.5 h-3.5" fill={isFav ? 'currentColor' : 'none'} />
            </button>
            <span className="text-sm font-semibold text-white whitespace-nowrap shrink-0">
              {selectedSymbol}
            </span>
            {activeMarket && (
              <span className="text-[11px] text-[#64748b] whitespace-nowrap shrink-0 hidden sm:inline">
                {activeMarket.category === 'tradfi'
                  ? `TradFi · ${underlyingTypeLabel(activeMarket.underlyingType)}`
                  : 'Binance Futures'}
              </span>
            )}
          </div>
        </div>

        {/* Center: Live Ticker Telemetry */}
        <div className="hidden md:flex items-center gap-5 text-xs font-mono tabular-nums overflow-hidden">
          <div>
            <span className="text-[#e6edf3] font-semibold">
              {formatPrice(currentPrice, tickSize)}
            </span>
            <span
              className={`ml-2 text-[11px] ${
                priceChange >= 0 ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {formatPercent(priceChange)}
            </span>
          </div>

          <div className="hidden xl:flex items-center gap-1.5 text-[11px]">
            <span className="text-[#64748b] font-sans">Объём 24ч</span>
            <span className="text-[#cbd5e1]">
              {activeMarket ? formatCompactUSD(activeMarket.quoteVolume) : '—'}
            </span>
          </div>

          <div
            className="hidden lg:flex items-center gap-1.5 text-[11px]"
            title="Открытый интерес и изменение за 24 часа"
          >
            <span className="text-[#64748b] font-sans">OI 24ч</span>
            <span className="text-[#cbd5e1]">
              {chartData ? formatCompactUSD(chartData.openInterest.currentValue) : '—'}
            </span>
            {chartData && chartData.openInterest.change24hPct !== null && (
              <span
                className={
                  chartData.openInterest.change24hPct >= 0
                    ? 'text-emerald-400'
                    : 'text-red-400'
                }
              >
                {formatPercent(chartData.openInterest.change24hPct)}
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 text-[11px]">
            <span className="text-[#64748b] font-sans">Фандинг</span>
            <span
              className={
                (chartData?.funding.lastFundingRate ?? activeMarket?.fundingRate ?? 0) >= 0
                  ? 'text-emerald-400'
                  : 'text-red-400'
              }
            >
              {formatFunding(
                chartData?.funding.lastFundingRate ?? activeMarket?.fundingRate ?? 0
              )}
            </span>
            {(chartData?.funding.nextFundingTime || activeMarket?.nextFundingTime) ? (
              <span className="text-[#64748b] hidden lg:inline">
                {formatCountdown(
                  chartData?.funding.nextFundingTime || activeMarket?.nextFundingTime || 0
                )}
              </span>
            ) : null}
          </div>
        </div>

        {/* Right: Panel Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setStrategyModalOpen(true)}
            className="px-3 py-1.5 text-xs font-medium text-[#e6edf3] bg-terminal-elevated hover:bg-[#1e293b] border border-terminal-border rounded-md transition-colors cursor-pointer whitespace-nowrap shrink-0 hidden sm:inline-flex"
          >
            Стратегия POI
          </button>
          <button
            type="button"
            onClick={() => {
              setChartSettingsTab('appearance');
              setChartSettingsOpen(true);
            }}
            className="p-1.5 text-[#94a3b8] hover:text-white hover:bg-[#1b2434] rounded transition-colors cursor-pointer shrink-0"
            title="Настройки оформления и фона"
            aria-label="Настройки оформления"
          >
            <Palette className="w-4 h-4" />
          </button>
          <button
            type="button"
            onClick={() => setRightOpen((v) => !v)}
            className="p-1.5 text-[#94a3b8] hover:text-white hover:bg-[#1b2434] rounded transition-colors cursor-pointer shrink-0 hidden lg:inline-flex"
            title="Показать / скрыть панель анализа"
            aria-label="Переключить панель анализа"
          >
            <PanelRight className="w-4 h-4" />
          </button>
        </div>
      </header>

      {/* Main Workspace Grid */}
      <div className="flex-1 flex flex-col lg:flex-row min-h-0 overflow-hidden">
        {/* Left Market Screener (Desktop) */}
        {leftOpen && (
          <div className="hidden lg:block w-[324px] xl:w-[348px] shrink-0 h-full overflow-hidden">
            <MarketSidebar
              markets={markets}
              selectedSymbol={selectedSymbol}
              onSelectSymbol={setSelectedSymbol}
              favorites={favorites}
              onToggleFavorite={toggleFavorite}
              loading={marketsLoading}
              error={marketsError}
              onRetry={() => fetchMarkets(true)}
              counts={counts}
            />
          </div>
        )}

        {/* Mobile Markets Drawer */}
        {mobileMarketsOpen && (
          <div
            className="fixed inset-0 z-40 lg:hidden bg-black/70 flex"
            onClick={() => setMobileMarketsOpen(false)}
          >
            <div
              className="w-[348px] max-w-[92vw] h-full bg-terminal-panel"
              onClick={(e) => e.stopPropagation()}
            >
              <MarketSidebar
                markets={markets}
                selectedSymbol={selectedSymbol}
                onSelectSymbol={setSelectedSymbol}
                favorites={favorites}
                onToggleFavorite={toggleFavorite}
                loading={marketsLoading}
                error={marketsError}
                onRetry={() => fetchMarkets(true)}
                counts={counts}
                onCloseMobile={() => setMobileMarketsOpen(false)}
              />
            </div>
          </div>
        )}

        {/* Dominant Center Chart Viewport */}
        <main className="flex-1 min-w-0 min-h-[460px] lg:min-h-0 lg:h-full overflow-hidden">
          <TradingChart
            symbol={selectedSymbol}
            interval={interval}
            onIntervalChange={setIntervalTf}
            candles={chartData?.candles || []}
            tickSize={tickSize || 0.01}
            zones={visibleLtfZones}
            htfZones={visibleHtfZones}
            fvgs={ltfAnalysis.fvgs}
            structureBreaks={ltfAnalysis.structureBreaks}
            sweeps={ltfAnalysis.sweeps}
            inducements={ltfAnalysis.inducements}
            swingRange={ltfAnalysis.swingRange}
            orderBookWalls={chartData?.orderBook.walls || []}
            liquidationClusters={liquidationClusters}
            liquidations={symbolLiquidations}
            toggles={toggles}
            onToggleIndicator={toggleIndicator}
            poiFilters={poiFilters}
            defaultPoiFilters={DEFAULT_FILTERS}
            indicatorSettings={effectiveIndicatorSettings}
            onUpdateIndicatorSection={updateIndicatorSection}
            onApplyLiquidationSettings={handleApplyLiquidationSettings}
            onUpdatePoiFilters={updatePoiFilters}
            onResetIndicatorSettings={resetIndicatorSettings}
            highlightedZoneId={highlightedZoneId}
            loading={chartLoading}
            error={chartError}
            onRefresh={() => fetchChart(selectedSymbol, interval, false)}
            onOpenStrategyModal={() => setStrategyModalOpen(true)}
            freshPoiCount={freshPoiCount}
            chartAppearance={chartAppearance}
            indicatorHighlights={indicatorHighlights}
            onOpenChartSettings={() => {
              setChartSettingsTab('symbol');
              setChartSettingsOpen(true);
            }}
          />
        </main>

        {/* Right Inspector Panel (POI / Liquidity / AI) */}
        {rightOpen && (
          <div className="w-full lg:w-[316px] xl:w-[336px] shrink-0 lg:h-full border-t lg:border-t-0 border-terminal-border overflow-hidden">
            <InspectorPanel
              symbol={selectedSymbol}
              interval={interval}
              currentPrice={currentPrice}
              tickSize={tickSize || 0.01}
              zones={visibleLtfZones}
              htfZones={visibleHtfZones}
              swingRange={ltfAnalysis.swingRange}
              highlightedZoneId={highlightedZoneId}
              onSelectZone={setHighlightedZoneId}
              orderBookWalls={chartData?.orderBook.walls || []}
              totalBidNotional={chartData?.orderBook.totalBidNotional || 0}
              totalAskNotional={chartData?.orderBook.totalAskNotional || 0}
              spreadPct={chartData?.orderBook.spreadPct || 0}
              oiCurrentValue={chartData?.openInterest.currentValue || 0}
              oiChangePct={chartData?.openInterest.changePct || 0}
              fundingRate={
                chartData?.funding.lastFundingRate ?? activeMarket?.fundingRate ?? 0
              }
              takerRatio={chartData?.takerRatio || []}
              liquidationClusters={liquidationClusters}
              symbolLiquidations={symbolLiquidations}
              marketLiquidations={marketLiquidations}
              analysis={analysis}
              analysisLoading={analysisLoading}
              analysisError={analysisError}
              onRunAnalysis={handleRunAnalysis}
              webSearchResult={webSearchResult}
              webSearchLoading={webSearchLoading}
              webSearchError={webSearchError}
              onRunWebSearch={handleRunWebSearch}
              onOpenStrategyModal={() => setStrategyModalOpen(true)}
            />
          </div>
        )}
      </div>

      {/* Strategy Guide & Filters Modal */}
      <StrategyModal
        open={strategyModalOpen}
        onClose={() => setStrategyModalOpen(false)}
        filters={poiFilters}
        onChangeFilters={setPoiFilters}
      />

      {/* TradingView-style Appearance & Chart Settings Modal */}
      <ChartSettingsModal
        open={chartSettingsOpen}
        value={chartAppearance}
        onChange={setChartAppearance}
        indicatorHighlights={indicatorHighlights}
        indicatorToggles={toggles}
        onChangeIndicatorHighlights={setIndicatorHighlights}
        onClose={() => setChartSettingsOpen(false)}
        initialTab={chartSettingsTab}
      />
    </div>
  );
}
