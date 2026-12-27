import express from 'express';
import dotenv from 'dotenv';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createServer as createViteServer } from 'vite';
import { GoogleGenAI } from '@google/genai';
import type {
  ChartPayload,
  ChartStreamMetrics,
  Candle,
  ForceOrderEvent,
  MarketTicker,
  MarketTickerPatch,
  OrderBookLevel,
  OrderBookWall,
  Timeframe,
} from './src/types/market.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const BINANCE_FAPI = 'https://fapi.binance.com';
const BINANCE_WS_MARKET_STREAM = 'wss://fstream.binance.com/market/stream';
const BINANCE_WS_PUBLIC_WS = 'wss://fstream.binance.com/public/ws';
const BINANCE_WS_FORCE_ORDER = 'wss://fstream.binance.com/market/ws/!forceOrder@arr';

const VALID_INTERVALS = new Set<Timeframe>(['5m', '15m', '1h', '4h', '1d']);
const HTF_MAP: Record<Timeframe, Timeframe | null> = {
  '5m': '1h',
  '15m': '4h',
  '1h': '4h',
  '4h': '1d',
  '1d': null,
};

const SYMBOL_RE = /^[A-Z0-9]{2,24}$/;

// Shared Gemini client initialized strictly server-side
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

// ---- In-memory caches & real-time liquidation stream buffer ----

interface ExchangeSymbolMeta {
  symbol: string;
  baseAsset: string;
  quoteAsset: string;
  category: 'crypto' | 'tradfi';
  underlyingType: string;
  underlyingSubType: string[];
  pricePrecision: number;
  quantityPrecision: number;
  tickSize: number;
}

let exchangeInfoCache: { data: ExchangeSymbolMeta[]; expiresAt: number } | null = null;
let marketsCache: { data: MarketTicker[]; expiresAt: number } | null = null;

const MAX_LIQ_EVENTS = 400;
const recentLiquidations: ForceOrderEvent[] = [];
const sseClients = new Set<express.Response>();
const marketSseClients = new Set<express.Response>();

function writeSseEvent(res: express.Response, eventName: string, data: unknown): boolean {
  try {
    res.write(`event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`);
    return true;
  } catch {
    return false;
  }
}

function broadcastLiquidation(evt: ForceOrderEvent): void {
  const payload = `data: ${JSON.stringify(evt)}\n\n`;
  for (const res of sseClients) {
    try {
      res.write(payload);
    } catch {
      sseClients.delete(res);
    }
  }
}

function connectLiquidationStream(attempt = 0): void {
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;

  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(attempt, 4)));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectLiquidationStream(attempt + 1);
    }, delay);
  };

  try {
    ws = new WebSocket(BINANCE_WS_FORCE_ORDER);
    ws.onopen = () => {
      attempt = 0;
    };
    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const msg = JSON.parse(raw) as {
          e?: string;
          E?: number;
          o?: {
            s?: string;
            S?: 'SELL' | 'BUY';
            ap?: string;
            p?: string;
            q?: string;
            l?: string;
            T?: number;
          };
        };
        const o = msg?.o;
        if (!o || !o.s || (o.S !== 'SELL' && o.S !== 'BUY')) return;
        const price = Number(o.ap && Number(o.ap) > 0 ? o.ap : o.p || 0);
        const qty = Number(o.l && Number(o.l) > 0 ? o.l : o.q || 0);
        if (!Number.isFinite(price) || !Number.isFinite(qty) || price <= 0 || qty <= 0) return;

        const evt: ForceOrderEvent = {
          id: `${o.s}-${o.T || msg.E || Date.now()}-${qty}-${price}`,
          symbol: o.s,
          side: o.S,
          price,
          qty,
          notional: price * qty,
          time: Number(o.T || msg.E || Date.now()),
        };

        if (recentLiquidations.some((item) => item.id === evt.id)) return;
        recentLiquidations.unshift(evt);
        if (recentLiquidations.length > MAX_LIQ_EVENTS) {
          recentLiquidations.length = MAX_LIQ_EVENTS;
        }
        broadcastLiquidation(evt);
      } catch {
        // Ignore malformed tick messages
      }
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      scheduleReconnect();
    };
  } catch {
    scheduleReconnect();
  }
}

// ---- Global live markets WS stream (!ticker@arr + !markPrice@arr@1s) ----

const liveTickerPatches = new Map<string, MarketTickerPatch>();
const dirtyMarketPatches = new Map<string, MarketTickerPatch>();

function queueMarketPatch(patch: MarketTickerPatch): void {
  const prev = liveTickerPatches.get(patch.symbol);
  liveTickerPatches.set(patch.symbol, prev ? { ...prev, ...patch } : patch);
  if (marketSseClients.size > 0) {
    const dirty = dirtyMarketPatches.get(patch.symbol);
    dirtyMarketPatches.set(patch.symbol, dirty ? { ...dirty, ...patch } : patch);
  }
}

function flushDirtyMarketPatches(): void {
  if (marketSseClients.size === 0 || dirtyMarketPatches.size === 0) {
    dirtyMarketPatches.clear();
    return;
  }
  const batch = Array.from(dirtyMarketPatches.values());
  dirtyMarketPatches.clear();
  for (const res of marketSseClients) {
    if (!writeSseEvent(res, 'patch', batch)) {
      marketSseClients.delete(res);
    }
  }
}

// Coalesce high-frequency WS deltas into compact SSE frames every 500ms (only when real updates arrive)
setInterval(flushDirtyMarketPatches, 500);

function connectMarketsStream(attempt = 0): void {
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let ws: WebSocket | null = null;

  const scheduleReconnect = () => {
    if (reconnectTimer) return;
    const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(attempt, 4)));
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      connectMarketsStream(attempt + 1);
    }, delay);
  };

  try {
    ws = new WebSocket(BINANCE_WS_MARKET_STREAM);
    ws.onopen = () => {
      attempt = 0;
      ws?.send(
        JSON.stringify({
          method: 'SUBSCRIBE',
          params: ['!ticker@arr', '!markPrice@arr@1s'],
          id: 1,
        })
      );
    };
    ws.onmessage = (event) => {
      try {
        const raw = typeof event.data === 'string' ? event.data : String(event.data);
        const envelope = JSON.parse(raw) as {
          stream?: string;
          data?: unknown;
        };
        if (!envelope?.stream || !Array.isArray(envelope.data)) return;

        if (envelope.stream === '!ticker@arr') {
          for (const item of envelope.data as Array<{
            s?: string;
            c?: string;
            P?: string;
            h?: string;
            l?: string;
            q?: string;
            v?: string;
            n?: number;
          }>) {
            if (!item?.s || !item.s.endsWith('USDT')) continue;
            const lastPrice = Number(item.c);
            if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;
            queueMarketPatch({
              symbol: item.s,
              lastPrice,
              priceChangePercent: Number(item.P) || 0,
              highPrice: Number(item.h) || lastPrice,
              lowPrice: Number(item.l) || lastPrice,
              quoteVolume: Number(item.q) || 0,
              baseVolume: Number(item.v) || 0,
              tradeCount: Number(item.n) || 0,
            });
          }
        } else if (envelope.stream === '!markPrice@arr@1s') {
          for (const item of envelope.data as Array<{
            s?: string;
            p?: string;
            i?: string;
            r?: string;
            T?: number;
          }>) {
            if (!item?.s || !item.s.endsWith('USDT')) continue;
            const markPrice = Number(item.p);
            if (!Number.isFinite(markPrice) || markPrice <= 0) continue;
            queueMarketPatch({
              symbol: item.s,
              markPrice,
              indexPrice: Number(item.i) || markPrice,
              fundingRate: Number(item.r) || 0,
              nextFundingTime: Number(item.T) || 0,
            });
          }
        }
      } catch {
        // Ignore malformed market frames
      }
    };
    ws.onerror = () => {
      try {
        ws?.close();
      } catch {
        // noop
      }
    };
    ws.onclose = () => {
      scheduleReconnect();
    };
  } catch {
    scheduleReconnect();
  }
}

connectLiquidationStream();
connectMarketsStream();

// ---- Binance Futures REST helpers ----

async function fetchJson<T>(url: string, timeoutMs = 9000): Promise<T> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'Potok-Terminal/1.0',
      },
    });
    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Binance API ${res.status}: ${body.slice(0, 180)}`);
    }
    return (await res.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}

async function getExchangeSymbols(): Promise<ExchangeSymbolMeta[]> {
  const now = Date.now();
  if (exchangeInfoCache && exchangeInfoCache.expiresAt > now) {
    return exchangeInfoCache.data;
  }

  const info = await fetchJson<{
    symbols: Array<{
      symbol: string;
      status: string;
      contractType: string;
      baseAsset: string;
      quoteAsset: string;
      underlyingType?: string;
      underlyingSubType?: string[];
      pricePrecision?: number;
      quantityPrecision?: number;
      filters?: Array<{ filterType: string; tickSize?: string }>;
    }>;
  }>(`${BINANCE_FAPI}/fapi/v1/exchangeInfo`);

  const list: ExchangeSymbolMeta[] = [];
  for (const s of info.symbols || []) {
    if (s.status !== 'TRADING') continue;
    if (s.contractType !== 'PERPETUAL' && s.contractType !== 'TRADIFI_PERPETUAL') continue;
    if (s.quoteAsset !== 'USDT') continue;

    const subTypes = Array.isArray(s.underlyingSubType) ? s.underlyingSubType : [];
    const uType = (s.underlyingType || 'COIN').toUpperCase();
    const isTradFi =
      s.contractType === 'TRADIFI_PERPETUAL' ||
      subTypes.some((t) => /tradfi/i.test(t)) ||
      uType === 'COMMODITY' ||
      uType === 'EQUITY' ||
      uType === 'FOREX';

    const priceFilter = s.filters?.find((f) => f.filterType === 'PRICE_FILTER');
    const tickSize = Number(priceFilter?.tickSize || 0) || Math.pow(10, -(s.pricePrecision ?? 2));

    list.push({
      symbol: s.symbol,
      baseAsset: s.baseAsset,
      quoteAsset: s.quoteAsset,
      category: isTradFi ? 'tradfi' : 'crypto',
      underlyingType: uType,
      underlyingSubType: subTypes,
      pricePrecision: s.pricePrecision ?? 2,
      quantityPrecision: s.quantityPrecision ?? 2,
      tickSize,
    });
  }

  exchangeInfoCache = { data: list, expiresAt: now + 5 * 60 * 1000 };
  return list;
}

async function getMarkets(): Promise<MarketTicker[]> {
  const now = Date.now();
  let base: MarketTicker[];
  if (marketsCache && marketsCache.expiresAt > now) {
    base = marketsCache.data;
  } else {
    const [symbolsMeta, tickers24h, premiums] = await Promise.all([
      getExchangeSymbols(),
      fetchJson<
        Array<{
          symbol: string;
          lastPrice: string;
          priceChangePercent: string;
          highPrice: string;
          lowPrice: string;
          quoteVolume: string;
          volume: string;
          count?: number;
        }>
      >(`${BINANCE_FAPI}/fapi/v1/ticker/24hr`),
      fetchJson<
        Array<{
          symbol: string;
          markPrice: string;
          indexPrice: string;
          lastFundingRate: string;
          nextFundingTime: number;
        }>
      >(`${BINANCE_FAPI}/fapi/v1/premiumIndex`),
    ]);

    const tickerMap = new Map(tickers24h.map((t) => [t.symbol, t]));
    const premMap = new Map(premiums.map((p) => [p.symbol, p]));

    const merged: MarketTicker[] = [];
    for (const meta of symbolsMeta) {
      const t = tickerMap.get(meta.symbol);
      if (!t) continue;
      const p = premMap.get(meta.symbol);
      const lastPrice = Number(t.lastPrice);
      if (!Number.isFinite(lastPrice) || lastPrice <= 0) continue;

      merged.push({
        symbol: meta.symbol,
        baseAsset: meta.baseAsset,
        quoteAsset: meta.quoteAsset,
        category: meta.category,
        underlyingType: meta.underlyingType,
        underlyingSubType: meta.underlyingSubType,
        pricePrecision: meta.pricePrecision,
        quantityPrecision: meta.quantityPrecision,
        tickSize: meta.tickSize,
        lastPrice,
        priceChangePercent: Number(t.priceChangePercent) || 0,
        highPrice: Number(t.highPrice) || lastPrice,
        lowPrice: Number(t.lowPrice) || lastPrice,
        quoteVolume: Number(t.quoteVolume) || 0,
        baseVolume: Number(t.volume) || 0,
        tradeCount: Number(t.count) || 0,
        markPrice: Number(p?.markPrice) || lastPrice,
        indexPrice: Number(p?.indexPrice) || lastPrice,
        fundingRate: Number(p?.lastFundingRate) || 0,
        nextFundingTime: Number(p?.nextFundingTime) || 0,
      });
    }

    merged.sort((a, b) => b.quoteVolume - a.quoteVolume);
    marketsCache = { data: merged, expiresAt: now + 30000 };
    base = merged;
  }

  // Overlay latest live WebSocket deltas on top of the REST snapshot
  return base.map((item) => {
    const patch = liveTickerPatches.get(item.symbol);
    if (!patch) return item;
    return {
      ...item,
      lastPrice: patch.lastPrice ?? item.lastPrice,
      priceChangePercent: patch.priceChangePercent ?? item.priceChangePercent,
      highPrice: patch.highPrice ?? item.highPrice,
      lowPrice: patch.lowPrice ?? item.lowPrice,
      quoteVolume: patch.quoteVolume ?? item.quoteVolume,
      baseVolume: patch.baseVolume ?? item.baseVolume,
      tradeCount: patch.tradeCount ?? item.tradeCount,
      markPrice: patch.markPrice ?? item.markPrice,
      indexPrice: patch.indexPrice ?? item.indexPrice,
      fundingRate: patch.fundingRate ?? item.fundingRate,
      nextFundingTime: patch.nextFundingTime ?? item.nextFundingTime,
    };
  });
}

function parseKlines(raw: Array<Array<string | number>>): Candle[] {
  return raw.map((k) => {
    const volume = Number(k[5]) || 0;
    const takerBuyBaseVolume = Number(k[9]) || 0;
    const takerSellBaseVolume = Math.max(0, volume - takerBuyBaseVolume);
    return {
      time: Number(k[0]),
      open: Number(k[1]),
      high: Number(k[2]),
      low: Number(k[3]),
      close: Number(k[4]),
      volume,
      quoteVolume: Number(k[7]) || 0,
      takerBuyBaseVolume,
      takerSellBaseVolume,
      delta: takerBuyBaseVolume - takerSellBaseVolume,
      trades: Number(k[8]) || 0,
    };
  });
}

function buildOrderBookWalls(
  bids: OrderBookLevel[],
  asks: OrderBookLevel[],
  midPrice: number
): OrderBookWall[] {
  if (midPrice <= 0) return [];
  const allLevels = [...bids, ...asks];
  if (allLevels.length === 0) return [];

  const bidDists = bids.map((l) => Math.abs(midPrice - l.price)).filter((d) => d > 0).sort((a, b) => a - b);
  const askDists = asks.map((l) => Math.abs(l.price - midPrice)).filter((d) => d > 0).sort((a, b) => a - b);
  const p92 = (arr: number[]) => (arr.length > 0 ? arr[Math.min(arr.length - 1, Math.floor(arr.length * 0.92))] : 0);
  const rawHalf = Math.max(p92(bidDists), p92(askDists), midPrice * 0.004);
  const rangeHalf = Math.min(rawHalf, midPrice * 0.06);

  const binCount = 36;
  const binSize = rangeHalf / binCount;

  const bucketSide = (levels: OrderBookLevel[], side: 'bid' | 'ask') => {
    const bins = new Map<number, { notional: number; qty: number }>();
    for (const lvl of levels) {
      const dist = Math.abs(lvl.price - midPrice);
      if (dist > rangeHalf) continue;
      const idx = Math.floor(dist / binSize);
      const clamped = Math.min(idx, binCount - 1);
      const cur = bins.get(clamped) || { notional: 0, qty: 0 };
      cur.notional += lvl.notional;
      cur.qty += lvl.qty;
      bins.set(clamped, cur);
    }
    const items: OrderBookWall[] = [];
    for (const [idx, val] of bins.entries()) {
      const start = side === 'ask' ? midPrice + idx * binSize : midPrice - (idx + 1) * binSize;
      const end = side === 'ask' ? midPrice + (idx + 1) * binSize : midPrice - idx * binSize;
      const center = (start + end) / 2;
      items.push({
        side,
        priceStart: Math.min(start, end),
        priceEnd: Math.max(start, end),
        midPrice: center,
        notional: val.notional,
        qty: val.qty,
        intensity: 0,
        distancePct: ((center - midPrice) / midPrice) * 100,
      });
    }
    return items;
  };

  const bidWalls = bucketSide(bids, 'bid');
  const askWalls = bucketSide(asks, 'ask');
  const combined = [...bidWalls, ...askWalls];
  const maxNotional = Math.max(...combined.map((w) => w.notional), 1);
  for (const w of combined) {
    w.intensity = Math.min(1, w.notional / maxNotional);
  }
  return combined.sort((a, b) => b.midPrice - a.midPrice);
}

const MAX_ORDERBOOK_LEVELS = 5000;

interface DepthUpdateEvent {
  U: number;
  u: number;
  pu: number;
  b: [string, string][];
  a: [string, string][];
}

function pruneBookSide(
  sideMap: Map<number, number>,
  side: 'bid' | 'ask',
  maxLevels = MAX_ORDERBOOK_LEVELS
): void {
  if (sideMap.size <= maxLevels) return;
  const prices = Array.from(sideMap.keys());
  if (side === 'bid') {
    prices.sort((a, b) => b - a); // keep highest bids (closest to spread)
  } else {
    prices.sort((a, b) => a - b); // keep lowest asks (closest to spread)
  }
  for (let i = maxLevels; i < prices.length; i++) {
    sideMap.delete(prices[i]);
  }
}

function applyDepthDeltas(
  bidsMap: Map<number, number>,
  asksMap: Map<number, number>,
  bidsDelta: [string, string][],
  asksDelta: [string, string][]
): void {
  for (const [pStr, qStr] of bidsDelta) {
    const price = Number(pStr);
    const qty = Number(qStr);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty)) continue;
    if (qty <= 0) bidsMap.delete(price);
    else bidsMap.set(price, qty);
  }
  for (const [pStr, qStr] of asksDelta) {
    const price = Number(pStr);
    const qty = Number(qStr);
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(qty)) continue;
    if (qty <= 0) asksMap.delete(price);
    else asksMap.set(price, qty);
  }
  pruneBookSide(bidsMap, 'bid', MAX_ORDERBOOK_LEVELS);
  pruneBookSide(asksMap, 'ask', MAX_ORDERBOOK_LEVELS);
}

function buildOrderBookFromMaps(
  bidsMap: Map<number, number>,
  asksMap: Map<number, number>,
  fallbackPrice: number
) {
  const bids: OrderBookLevel[] = Array.from(bidsMap.entries())
    .sort((a, b) => b[0] - a[0])
    .map(([price, qty]) => ({ price, qty, notional: price * qty }));
  const asks: OrderBookLevel[] = Array.from(asksMap.entries())
    .sort((a, b) => a[0] - b[0])
    .map(([price, qty]) => ({ price, qty, notional: price * qty }));

  const bestBid = bids.length > 0 ? bids[0].price : fallbackPrice;
  const bestAsk = asks.length > 0 ? asks[0].price : fallbackPrice;
  const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : fallbackPrice;
  const spreadPct = midPrice > 0 ? ((bestAsk - bestBid) / midPrice) * 100 : 0;

  const totalBidNotional = bids.reduce((acc, b) => acc + b.notional, 0);
  const totalAskNotional = asks.reduce((acc, a) => acc + a.notional, 0);
  const walls = buildOrderBookWalls(bids, asks, midPrice);

  return {
    bids: bids.slice(0, 25),
    asks: asks.slice(0, 25),
    bestBid,
    bestAsk,
    spreadPct,
    totalBidNotional,
    totalAskNotional,
    walls,
    midPrice,
  };
}

// ---- Express App ----

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '512kb' }));

  // Health endpoint
  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, time: Date.now() });
  });

  // Live Binance Futures markets list (Crypto + TradFi)
  app.get('/api/markets', async (_req, res) => {
    try {
      const markets = await getMarkets();
      res.json({
        markets,
        updatedAt: Date.now(),
        counts: {
          crypto: markets.filter((m) => m.category === 'crypto').length,
          tradfi: markets.filter((m) => m.category === 'tradfi').length,
        },
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка загрузки рынков Binance Futures';
      res.status(502).json({ error: message });
    }
  });

  // Full chart + orderbook liquidity + OI + taker ratio + funding + liquidations
  app.get('/api/chart', async (req, res) => {
    const rawSymbol = String(req.query.symbol || 'BTCUSDT').toUpperCase().trim();
    const rawInterval = String(req.query.interval || '15m').trim() as Timeframe;
    const limit = Math.min(Math.max(Number(req.query.limit) || 320, 80), 500);
    const includeMtf = req.query.mtf !== 'false';

    if (!SYMBOL_RE.test(rawSymbol)) {
      res.status(400).json({ error: 'Некорректный тикер пары' });
      return;
    }
    if (!VALID_INTERVALS.has(rawInterval)) {
      res.status(400).json({ error: 'Некорректный таймфрейм' });
      return;
    }

    const htfInterval = includeMtf ? HTF_MAP[rawInterval] : null;

    try {
      const [
        klinesRaw,
        htfRaw,
        depthRaw,
        oiCurrentRaw,
        oiHistRaw,
        oi24hRaw,
        takerRaw,
        premRaw,
      ] = await Promise.all([
        fetchJson<Array<Array<string | number>>>(
          `${BINANCE_FAPI}/fapi/v1/klines?symbol=${rawSymbol}&interval=${rawInterval}&limit=${limit}`
        ),
        htfInterval
          ? fetchJson<Array<Array<string | number>>>(
              `${BINANCE_FAPI}/fapi/v1/klines?symbol=${rawSymbol}&interval=${htfInterval}&limit=200`
            ).catch(() => [])
          : Promise.resolve([]),
        fetchJson<{ lastUpdateId?: number; bids: [string, string][]; asks: [string, string][] }>(
          `${BINANCE_FAPI}/fapi/v1/depth?symbol=${rawSymbol}&limit=1000`
        ).catch(() => ({ bids: [] as [string, string][], asks: [] as [string, string][] })),
        fetchJson<{ openInterest: string }>(
          `${BINANCE_FAPI}/fapi/v1/openInterest?symbol=${rawSymbol}`
        ).catch(() => ({ openInterest: '0' })),
        fetchJson<
          Array<{
            sumOpenInterest: string;
            sumOpenInterestValue: string;
            timestamp: number;
          }>
        >(
          `${BINANCE_FAPI}/futures/data/openInterestHist?symbol=${rawSymbol}&period=${rawInterval}&limit=80`
        ).catch(() => []),
        rawInterval !== '1h'
          ? fetchJson<
              Array<{
                sumOpenInterest: string;
                sumOpenInterestValue: string;
                timestamp: number;
              }>
            >(
              `${BINANCE_FAPI}/futures/data/openInterestHist?symbol=${rawSymbol}&period=1h&limit=25`
            ).catch(() => [])
          : Promise.resolve(null),
        fetchJson<
          Array<{
            buySellRatio: string;
            buyVol: string;
            sellVol: string;
            timestamp: number;
          }>
        >(
          `${BINANCE_FAPI}/futures/data/takerlongshortRatio?symbol=${rawSymbol}&period=${rawInterval}&limit=60`
        ).catch(() => []),
        fetchJson<{
          markPrice: string;
          indexPrice: string;
          lastFundingRate: string;
          nextFundingTime: number;
        }>(`${BINANCE_FAPI}/fapi/v1/premiumIndex?symbol=${rawSymbol}`).catch(() => ({
          markPrice: '0',
          indexPrice: '0',
          lastFundingRate: '0',
          nextFundingTime: 0,
        })),
      ]);

      const candles = parseKlines(klinesRaw);
      const htfCandles = parseKlines(htfRaw);
      const lastClose = candles.length > 0 ? candles[candles.length - 1].close : Number(premRaw.markPrice) || 0;

      const restBids: OrderBookLevel[] = (depthRaw.bids || []).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, notional: price * qty };
      });
      const restAsks: OrderBookLevel[] = (depthRaw.asks || []).map(([p, q]) => {
        const price = Number(p);
        const qty = Number(q);
        return { price, qty, notional: price * qty };
      });

      const activeHub = chartHubs.get(`${rawSymbol}:${rawInterval}`);
      const hubBook =
        activeHub &&
        activeHub.bookSynced &&
        activeHub.bidsMap.size + activeHub.asksMap.size >= restBids.length + restAsks.length
          ? buildOrderBookFromMaps(activeHub.bidsMap, activeHub.asksMap, lastClose)
          : null;

      const bestBid = hubBook ? hubBook.bestBid : restBids.length > 0 ? restBids[0].price : lastClose;
      const bestAsk = hubBook ? hubBook.bestAsk : restAsks.length > 0 ? restAsks[0].price : lastClose;
      const midPrice = hubBook ? hubBook.midPrice : bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : lastClose;
      const spreadPct = hubBook ? hubBook.spreadPct : midPrice > 0 ? ((bestAsk - bestBid) / midPrice) * 100 : 0;

      const totalBidNotional = hubBook
        ? hubBook.totalBidNotional
        : restBids.reduce((acc, b) => acc + b.notional, 0);
      const totalAskNotional = hubBook
        ? hubBook.totalAskNotional
        : restAsks.reduce((acc, a) => acc + a.notional, 0);
      const walls = hubBook ? hubBook.walls : buildOrderBookWalls(restBids, restAsks, midPrice);
      const bids = hubBook ? hubBook.bids : restBids.slice(0, 25);
      const asks = hubBook ? hubBook.asks : restAsks.slice(0, 25);

      const oiHistory = (oiHistRaw || []).map((item) => ({
        time: Number(item.timestamp),
        openInterest: Number(item.sumOpenInterest) || 0,
        openInterestValue: Number(item.sumOpenInterestValue) || 0,
      }));
      const currentOi = Number(oiCurrentRaw.openInterest) || (oiHistory.at(-1)?.openInterest ?? 0);
      const currentOiValue = currentOi * lastClose || (oiHistory.at(-1)?.openInterestValue ?? 0);
      const firstOiVal = oiHistory.length > 0 ? oiHistory[0].openInterestValue : currentOiValue;
      const oiChangePct = firstOiVal > 0 ? ((currentOiValue - firstOiVal) / firstOiVal) * 100 : 0;

      // Exact 24h Open Interest change from 1h OI history
      const oi1hSource = oi24hRaw !== null ? oi24hRaw : (oiHistRaw || []).slice(-25);
      let oiChange24hPct: number | null = null;
      if (oi1hSource.length >= 2) {
        const refTarget = Date.now() - 24 * 60 * 60 * 1000;
        let refPoint = oi1hSource[0];
        let bestDiff = Math.abs(Number(refPoint.timestamp) - refTarget);
        for (const item of oi1hSource) {
          const diff = Math.abs(Number(item.timestamp) - refTarget);
          if (diff < bestDiff) {
            bestDiff = diff;
            refPoint = item;
          }
        }
        const refVal = Number(refPoint.sumOpenInterestValue) || 0;
        if (refVal > 0 && currentOiValue > 0) {
          oiChange24hPct = ((currentOiValue - refVal) / refVal) * 100;
        }
      }

      const takerRatio = (takerRaw || []).map((t) => ({
        time: Number(t.timestamp),
        buySellRatio: Number(t.buySellRatio) || 1,
        buyVol: Number(t.buyVol) || 0,
        sellVol: Number(t.sellVol) || 0,
      }));

      const symbolLiqs = recentLiquidations.filter((e) => e.symbol === rawSymbol).slice(0, 80);

      const payload: ChartPayload = {
        symbol: rawSymbol,
        interval: rawInterval,
        candles,
        htfInterval,
        htfCandles,
        orderBook: {
          bids: bids.slice(0, 25),
          asks: asks.slice(0, 25),
          bestBid,
          bestAsk,
          spreadPct,
          totalBidNotional,
          totalAskNotional,
          walls,
        },
        openInterest: {
          current: currentOi,
          currentValue: currentOiValue,
          changePct: oiChangePct,
          change24hPct: oiChange24hPct,
          history: oiHistory,
        },
        takerRatio,
        funding: {
          markPrice: Number(premRaw.markPrice) || lastClose,
          indexPrice: Number(premRaw.indexPrice) || lastClose,
          lastFundingRate: Number(premRaw.lastFundingRate) || 0,
          nextFundingTime: Number(premRaw.nextFundingTime) || 0,
        },
        liquidations: symbolLiqs,
        fetchedAt: Date.now(),
      };

      res.json(payload);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Ошибка загрузки данных графика';
      res.status(502).json({ error: message });
    }
  });

  // Reusable helper for deep orderbook (up to 5000 levels/side from live hub, 1000-level REST fallback) + OI (incl. 24h change) + taker ratio
  async function fetchChartMetricsSnapshot(
    rawSymbol: string,
    rawInterval: Timeframe,
    fallbackPrice = 0,
    hub?: ChartHub
  ): Promise<ChartStreamMetrics> {
    const useHubBook = Boolean(hub && hub.bookSynced && hub.bidsMap.size > 0 && hub.asksMap.size > 0);
    const [depthRaw, oiCurrentRaw, oiHistRaw, oi24hRaw, takerRaw] = await Promise.all([
      !useHubBook
        ? fetchJson<{ bids: [string, string][]; asks: [string, string][] }>(
            `${BINANCE_FAPI}/fapi/v1/depth?symbol=${rawSymbol}&limit=1000`
          ).catch(() => ({ bids: [] as [string, string][], asks: [] as [string, string][] }))
        : Promise.resolve(null),
      fetchJson<{ openInterest: string }>(
        `${BINANCE_FAPI}/fapi/v1/openInterest?symbol=${rawSymbol}`
      ).catch(() => ({ openInterest: '0' })),
      fetchJson<
        Array<{
          sumOpenInterest: string;
          sumOpenInterestValue: string;
          timestamp: number;
        }>
      >(
        `${BINANCE_FAPI}/futures/data/openInterestHist?symbol=${rawSymbol}&period=${rawInterval}&limit=80`
      ).catch(() => []),
      rawInterval !== '1h'
        ? fetchJson<
            Array<{
              sumOpenInterest: string;
              sumOpenInterestValue: string;
              timestamp: number;
            }>
          >(
            `${BINANCE_FAPI}/futures/data/openInterestHist?symbol=${rawSymbol}&period=1h&limit=25`
          ).catch(() => [])
        : Promise.resolve(null),
      fetchJson<
        Array<{
          buySellRatio: string;
          buyVol: string;
          sellVol: string;
          timestamp: number;
        }>
      >(
        `${BINANCE_FAPI}/futures/data/takerlongshortRatio?symbol=${rawSymbol}&period=${rawInterval}&limit=60`
      ).catch(() => []),
    ]);

    const orderBookSummary =
      useHubBook && hub
        ? buildOrderBookFromMaps(hub.bidsMap, hub.asksMap, fallbackPrice)
        : (() => {
            const rawBids: OrderBookLevel[] = (depthRaw?.bids || []).map(([p, q]) => {
              const price = Number(p);
              const qty = Number(q);
              return { price, qty, notional: price * qty };
            });
            const rawAsks: OrderBookLevel[] = (depthRaw?.asks || []).map(([p, q]) => {
              const price = Number(p);
              const qty = Number(q);
              return { price, qty, notional: price * qty };
            });
            const bBid = rawBids.length > 0 ? rawBids[0].price : fallbackPrice;
            const bAsk = rawAsks.length > 0 ? rawAsks[0].price : fallbackPrice;
            const mPrice = bBid > 0 && bAsk > 0 ? (bBid + bAsk) / 2 : fallbackPrice;
            const sPct = mPrice > 0 ? ((bAsk - bBid) / mPrice) * 100 : 0;
            return {
              bids: rawBids.slice(0, 25),
              asks: rawAsks.slice(0, 25),
              bestBid: bBid,
              bestAsk: bAsk,
              spreadPct: sPct,
              totalBidNotional: rawBids.reduce((acc, b) => acc + b.notional, 0),
              totalAskNotional: rawAsks.reduce((acc, a) => acc + a.notional, 0),
              walls: buildOrderBookWalls(rawBids, rawAsks, mPrice),
              midPrice: mPrice,
            };
          })();

    const { bestBid, bestAsk, midPrice, spreadPct, totalBidNotional, totalAskNotional, walls } =
      orderBookSummary;
    const bids = orderBookSummary.bids;
    const asks = orderBookSummary.asks;

    const oiHistory = (oiHistRaw || []).map((item) => ({
      time: Number(item.timestamp),
      openInterest: Number(item.sumOpenInterest) || 0,
      openInterestValue: Number(item.sumOpenInterestValue) || 0,
    }));
    const currentOi = Number(oiCurrentRaw.openInterest) || (oiHistory.at(-1)?.openInterest ?? 0);
    const refClose = midPrice > 0 ? midPrice : fallbackPrice;
    const currentOiValue = currentOi * refClose || (oiHistory.at(-1)?.openInterestValue ?? 0);
    const firstOiVal = oiHistory.length > 0 ? oiHistory[0].openInterestValue : currentOiValue;
    const oiChangePct = firstOiVal > 0 ? ((currentOiValue - firstOiVal) / firstOiVal) * 100 : 0;

    const oi1hSource = oi24hRaw !== null ? oi24hRaw : (oiHistRaw || []).slice(-25);
    let oiChange24hPct: number | null = null;
    if (oi1hSource.length >= 2) {
      const refTarget = Date.now() - 24 * 60 * 60 * 1000;
      let refPoint = oi1hSource[0];
      let bestDiff = Math.abs(Number(refPoint.timestamp) - refTarget);
      for (const item of oi1hSource) {
        const diff = Math.abs(Number(item.timestamp) - refTarget);
        if (diff < bestDiff) {
          bestDiff = diff;
          refPoint = item;
        }
      }
      const refVal = Number(refPoint.sumOpenInterestValue) || 0;
      if (refVal > 0 && currentOiValue > 0) {
        oiChange24hPct = ((currentOiValue - refVal) / refVal) * 100;
      }
    }

    const takerRatio = (takerRaw || []).map((t) => ({
      time: Number(t.timestamp),
      buySellRatio: Number(t.buySellRatio) || 1,
      buyVol: Number(t.buyVol) || 0,
      sellVol: Number(t.sellVol) || 0,
    }));

    return {
      orderBook: {
        bids: bids.slice(0, 25),
        asks: asks.slice(0, 25),
        bestBid,
        bestAsk,
        spreadPct,
        totalBidNotional,
        totalAskNotional,
        walls,
      },
      openInterest: {
        current: currentOi,
        currentValue: currentOiValue,
        changePct: oiChangePct,
        change24hPct: oiChange24hPct,
        history: oiHistory,
      },
      takerRatio,
      fetchedAt: Date.now(),
    };
  }

  // ---- Reference-counted per-(symbol, interval) live chart WebSocket hubs ----

  interface ChartHub {
    key: string;
    symbol: string;
    interval: Timeframe;
    htfInterval: Timeframe | null;
    clients: Set<express.Response>;
    marketWs: WebSocket | null;
    depthWs: WebSocket | null;
    marketReconnectTimer: ReturnType<typeof setTimeout> | null;
    depthReconnectTimer: ReturnType<typeof setTimeout> | null;
    metricsTimer: ReturnType<typeof setInterval> | null;
    cleanupTimer: ReturnType<typeof setTimeout> | null;
    closed: boolean;
    lastMidPrice: number;
    marketAttempt: number;
    depthAttempt: number;
    metricsInFlight: boolean;
    bidsMap: Map<number, number>;
    asksMap: Map<number, number>;
    depthBuffer: DepthUpdateEvent[];
    bookLastUpdateId: number;
    bookSynced: boolean;
    bookSyncing: boolean;
    bookInitialized: boolean;
  }

  const chartHubs = new Map<string, ChartHub>();

  function broadcastChartEvent(hub: ChartHub, eventName: string, data: unknown): void {
    for (const client of hub.clients) {
      if (!writeSseEvent(client, eventName, data)) {
        hub.clients.delete(client);
      }
    }
  }

  function parseWsKline(k: {
    t: number;
    o: string;
    h: string;
    l: string;
    c: string;
    v: string;
    q: string;
    V: string;
    n: number;
    x: boolean;
  }): { candle: Candle; closed: boolean } {
    const volume = Number(k.v) || 0;
    const takerBuyBaseVolume = Number(k.V) || 0;
    const takerSellBaseVolume = Math.max(0, volume - takerBuyBaseVolume);
    return {
      candle: {
        time: Number(k.t),
        open: Number(k.o),
        high: Number(k.h),
        low: Number(k.l),
        close: Number(k.c),
        volume,
        quoteVolume: Number(k.q) || 0,
        takerBuyBaseVolume,
        takerSellBaseVolume,
        delta: takerBuyBaseVolume - takerSellBaseVolume,
        trades: Number(k.n) || 0,
      },
      closed: Boolean(k.x),
    };
  }

  function connectChartMarketWs(hub: ChartHub): void {
    if (hub.closed) return;
    const symLower = hub.symbol.toLowerCase();
    const params = [`${symLower}@kline_${hub.interval}`, `${symLower}@markPrice@1s`];
    if (hub.htfInterval) {
      params.push(`${symLower}@kline_${hub.htfInterval}`);
    }

    const scheduleReconnect = () => {
      if (hub.closed || hub.marketReconnectTimer) return;
      const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(hub.marketAttempt++, 4)));
      hub.marketReconnectTimer = setTimeout(() => {
        hub.marketReconnectTimer = null;
        connectChartMarketWs(hub);
      }, delay);
    };

    try {
      const ws = new WebSocket(BINANCE_WS_MARKET_STREAM);
      hub.marketWs = ws;
      ws.onopen = () => {
        if (hub.closed) {
          ws.close();
          return;
        }
        hub.marketAttempt = 0;
        ws.send(JSON.stringify({ method: 'SUBSCRIBE', params, id: 1 }));
      };
      ws.onmessage = (event) => {
        if (hub.closed || hub.clients.size === 0) return;
        try {
          const raw = typeof event.data === 'string' ? event.data : String(event.data);
          const envelope = JSON.parse(raw) as {
            stream?: string;
            data?: {
              e?: string;
              k?: {
                t: number;
                o: string;
                h: string;
                l: string;
                c: string;
                v: string;
                q: string;
                V: string;
                n: number;
                i: string;
                x: boolean;
              };
              p?: string;
              i?: string;
              r?: string;
              T?: number;
            };
          };
          const d = envelope?.data;
          if (!d) return;
          if (d.e === 'kline' && d.k) {
            const parsed = parseWsKline(d.k);
            if (d.k.i === hub.interval) {
              hub.lastMidPrice = parsed.candle.close;
              broadcastChartEvent(hub, 'kline', parsed);
            } else if (hub.htfInterval && d.k.i === hub.htfInterval) {
              broadcastChartEvent(hub, 'htfKline', parsed);
            }
          } else if (d.e === 'markPriceUpdate') {
            const markPrice = Number(d.p) || 0;
            if (markPrice > 0) {
              broadcastChartEvent(hub, 'mark', {
                markPrice,
                indexPrice: Number(d.i) || markPrice,
                lastFundingRate: Number(d.r) || 0,
                nextFundingTime: Number(d.T) || 0,
              });
            }
          }
        } catch {
          // Ignore malformed frame
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // noop
        }
      };
      ws.onclose = () => {
        if (hub.marketWs === ws) hub.marketWs = null;
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  }

  async function syncHubOrderBook(hub: ChartHub): Promise<void> {
    if (hub.closed || hub.bookSyncing) return;
    hub.bookSyncing = true;
    try {
      const snapshot = await fetchJson<{
        lastUpdateId: number;
        bids: [string, string][];
        asks: [string, string][];
      }>(`${BINANCE_FAPI}/fapi/v1/depth?symbol=${hub.symbol}&limit=1000`);
      if (hub.closed) return;

      const lastId = Number(snapshot.lastUpdateId) || 0;
      if (!lastId || !Array.isArray(snapshot.bids) || !Array.isArray(snapshot.asks)) return;

      const nextBids = new Map<number, number>();
      const nextAsks = new Map<number, number>();
      for (const [pStr, qStr] of snapshot.bids) {
        const price = Number(pStr);
        const qty = Number(qStr);
        if (Number.isFinite(price) && price > 0 && Number.isFinite(qty) && qty > 0) {
          nextBids.set(price, qty);
        }
      }
      for (const [pStr, qStr] of snapshot.asks) {
        const price = Number(pStr);
        const qty = Number(qStr);
        if (Number.isFinite(price) && price > 0 && Number.isFinite(qty) && qty > 0) {
          nextAsks.set(price, qty);
        }
      }

      // Replay buffered diff updates per Binance Futures order book sync rules
      let prevU = lastId;
      let started = false;
      for (const evt of hub.depthBuffer) {
        if (evt.u < lastId) continue;
        if (!started) {
          if (evt.U <= lastId && evt.u >= lastId) {
            applyDepthDeltas(nextBids, nextAsks, evt.b, evt.a);
            prevU = evt.u;
            started = true;
          }
        } else {
          if (evt.pu !== prevU) {
            // Sequence gap during replay; keep snapshot and wait for fresh sync
            break;
          }
          applyDepthDeltas(nextBids, nextAsks, evt.b, evt.a);
          prevU = evt.u;
        }
      }

      hub.bidsMap = nextBids;
      hub.asksMap = nextAsks;
      hub.bookLastUpdateId = prevU;
      hub.bookInitialized = started;
      hub.bookSynced = true;
      hub.depthBuffer.length = 0;
    } catch {
      // Retry on next incoming diff event
    } finally {
      hub.bookSyncing = false;
    }
  }

  function connectChartDepthWs(hub: ChartHub): void {
    if (hub.closed) return;
    const symLower = hub.symbol.toLowerCase();

    const scheduleReconnect = () => {
      if (hub.closed || hub.depthReconnectTimer) return;
      const delay = Math.min(10000, 1000 * Math.pow(2, Math.min(hub.depthAttempt++, 4)));
      hub.depthReconnectTimer = setTimeout(() => {
        hub.depthReconnectTimer = null;
        connectChartDepthWs(hub);
      }, delay);
    };

    try {
      const ws = new WebSocket(`${BINANCE_WS_PUBLIC_WS}/${symLower}@depth@500ms`);
      hub.depthWs = ws;
      ws.onopen = () => {
        if (hub.closed) {
          ws.close();
          return;
        }
        hub.depthAttempt = 0;
        hub.bookSynced = false;
        hub.bookInitialized = false;
        hub.depthBuffer.length = 0;
        void syncHubOrderBook(hub);
      };
      ws.onmessage = (event) => {
        if (hub.closed) return;
        try {
          const raw = typeof event.data === 'string' ? event.data : String(event.data);
          const d = JSON.parse(raw) as {
            U?: number;
            u?: number;
            pu?: number;
            b?: [string, string][];
            a?: [string, string][];
          };
          if (!Array.isArray(d.b) || !Array.isArray(d.a)) return;
          const evt: DepthUpdateEvent = {
            U: Number(d.U) || 0,
            u: Number(d.u) || 0,
            pu: Number(d.pu) || 0,
            b: d.b,
            a: d.a,
          };

          if (!hub.bookSynced) {
            hub.depthBuffer.push(evt);
            if (hub.depthBuffer.length > 200) {
              hub.depthBuffer.splice(0, hub.depthBuffer.length - 200);
            }
            if (!hub.bookSyncing) void syncHubOrderBook(hub);
            return;
          }

          if (evt.u < hub.bookLastUpdateId) return;

          if (!hub.bookInitialized) {
            if (evt.U <= hub.bookLastUpdateId && evt.u >= hub.bookLastUpdateId) {
              applyDepthDeltas(hub.bidsMap, hub.asksMap, evt.b, evt.a);
              hub.bookLastUpdateId = evt.u;
              hub.bookInitialized = true;
            } else if (evt.U > hub.bookLastUpdateId) {
              hub.bookSynced = false;
              hub.depthBuffer = [evt];
              void syncHubOrderBook(hub);
              return;
            } else {
              return;
            }
          } else {
            if (evt.pu !== hub.bookLastUpdateId) {
              hub.bookSynced = false;
              hub.bookInitialized = false;
              hub.depthBuffer = [evt];
              void syncHubOrderBook(hub);
              return;
            }
            applyDepthDeltas(hub.bidsMap, hub.asksMap, evt.b, evt.a);
            hub.bookLastUpdateId = evt.u;
          }

          if (hub.clients.size === 0) return;
          const bids = Array.from(hub.bidsMap.entries())
            .sort((a, b) => b[0] - a[0])
            .slice(0, 25)
            .map(([price, qty]) => ({ price, qty, notional: price * qty }));
          const asks = Array.from(hub.asksMap.entries())
            .sort((a, b) => a[0] - b[0])
            .slice(0, 25)
            .map(([price, qty]) => ({ price, qty, notional: price * qty }));
          const bestBid = bids[0]?.price ?? hub.lastMidPrice;
          const bestAsk = asks[0]?.price ?? hub.lastMidPrice;
          const midPrice = bestBid > 0 && bestAsk > 0 ? (bestBid + bestAsk) / 2 : hub.lastMidPrice;
          const spreadPct = midPrice > 0 ? ((bestAsk - bestBid) / midPrice) * 100 : 0;
          if (midPrice > 0) hub.lastMidPrice = midPrice;
          broadcastChartEvent(hub, 'depth', {
            bids,
            asks,
            bestBid,
            bestAsk,
            spreadPct,
            time: Date.now(),
          });
        } catch {
          // Ignore malformed depth frame
        }
      };
      ws.onerror = () => {
        try {
          ws.close();
        } catch {
          // noop
        }
      };
      ws.onclose = () => {
        if (hub.depthWs === ws) hub.depthWs = null;
        scheduleReconnect();
      };
    } catch {
      scheduleReconnect();
    }
  }

  function destroyChartHub(hub: ChartHub): void {
    hub.closed = true;
    if (hub.cleanupTimer) clearTimeout(hub.cleanupTimer);
    if (hub.marketReconnectTimer) clearTimeout(hub.marketReconnectTimer);
    if (hub.depthReconnectTimer) clearTimeout(hub.depthReconnectTimer);
    if (hub.metricsTimer) clearInterval(hub.metricsTimer);
    hub.bidsMap.clear();
    hub.asksMap.clear();
    hub.depthBuffer.length = 0;
    try {
      hub.marketWs?.close();
    } catch {
      // noop
    }
    try {
      hub.depthWs?.close();
    } catch {
      // noop
    }
    chartHubs.delete(hub.key);
  }

  function getOrCreateChartHub(symbol: string, interval: Timeframe): ChartHub {
    const key = `${symbol}:${interval}`;
    const existing = chartHubs.get(key);
    if (existing) {
      if (existing.cleanupTimer) {
        clearTimeout(existing.cleanupTimer);
        existing.cleanupTimer = null;
      }
      return existing;
    }

    const hub: ChartHub = {
      key,
      symbol,
      interval,
      htfInterval: HTF_MAP[interval],
      clients: new Set(),
      marketWs: null,
      depthWs: null,
      marketReconnectTimer: null,
      depthReconnectTimer: null,
      metricsTimer: null,
      cleanupTimer: null,
      closed: false,
      lastMidPrice: liveTickerPatches.get(symbol)?.lastPrice ?? 0,
      marketAttempt: 0,
      depthAttempt: 0,
      metricsInFlight: false,
      bidsMap: new Map(),
      asksMap: new Map(),
      depthBuffer: [],
      bookLastUpdateId: 0,
      bookSynced: false,
      bookSyncing: false,
      bookInitialized: false,
    };

    chartHubs.set(key, hub);
    connectChartMarketWs(hub);
    connectChartDepthWs(hub);

    // Push refreshed deep orderbook heatmap walls (up to 5000 levels/side), OI (incl. 24h change), and taker ratio every 4s
    hub.metricsTimer = setInterval(async () => {
      if (hub.closed || hub.clients.size === 0 || hub.metricsInFlight) return;
      hub.metricsInFlight = true;
      try {
        const metrics = await fetchChartMetricsSnapshot(hub.symbol, hub.interval, hub.lastMidPrice, hub);
        if (!hub.closed && hub.clients.size > 0) {
          broadcastChartEvent(hub, 'metrics', metrics);
        }
      } catch {
        // Keep last valid metrics on transient upstream failure
      } finally {
        hub.metricsInFlight = false;
      }
    }, 4000);

    return hub;
  }

  // Real-time SSE stream for all Binance Futures tickers & funding/mark prices
  app.get('/api/stream/markets', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    marketSseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        marketSseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      marketSseClients.delete(res);
    });
  });

  // Real-time SSE stream for active chart (kline + HTF kline + mark/funding + top-20 depth + 500-level metrics)
  app.get('/api/stream/chart', (req, res) => {
    const rawSymbol = String(req.query.symbol || 'BTCUSDT').toUpperCase().trim();
    const rawInterval = String(req.query.interval || '15m').trim() as Timeframe;
    if (!SYMBOL_RE.test(rawSymbol) || !VALID_INTERVALS.has(rawInterval)) {
      res.status(400).json({ error: 'Некорректные параметры потока' });
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const hub = getOrCreateChartHub(rawSymbol, rawInterval);
    hub.clients.add(res);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        hub.clients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      hub.clients.delete(res);
      if (hub.clients.size === 0 && !hub.cleanupTimer) {
        hub.cleanupTimer = setTimeout(() => {
          if (hub.clients.size === 0) {
            destroyChartHub(hub);
          }
        }, 5000);
      }
    });
  });

  // Recent real forced liquidations snapshot
  app.get('/api/liquidations', (req, res) => {
    const rawSymbol = String(req.query.symbol || '').toUpperCase().trim();
    if (rawSymbol && SYMBOL_RE.test(rawSymbol)) {
      res.json({
        symbol: rawSymbol,
        events: recentLiquidations.filter((e) => e.symbol === rawSymbol).slice(0, 100),
        marketEvents: recentLiquidations.slice(0, 80),
      });
      return;
    }
    res.json({
      events: recentLiquidations.slice(0, 120),
    });
  });

  // Real-time SSE stream for Binance forced liquidations
  app.get('/api/stream/liquidations', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    sseClients.add(res);
    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
        sseClients.delete(res);
      }
    }, 20000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(res);
    });
  });

  // Deep SMC / POI Strategy Analysis via Gemini (gemini-helium with high thinking)
  app.post('/api/analyze', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'Ключ GEMINI_API_KEY не настроен. Проверьте настройки Secrets.',
      });
      return;
    }

    const body = req.body as {
      symbol?: string;
      interval?: string;
      price?: number;
      swingRange?: unknown;
      zones?: unknown;
      structureBreaks?: unknown;
      sweeps?: unknown;
      inducements?: unknown;
      orderbookSummary?: unknown;
      oiSummary?: unknown;
      fundingRate?: number;
      takerSummary?: unknown;
      liquidationSummary?: unknown;
      question?: string;
    };

    if (!body?.symbol || !SYMBOL_RE.test(String(body.symbol).toUpperCase())) {
      res.status(400).json({ error: 'Укажите корректную торговую пару для анализа.' });
      return;
    }

    const systemInstruction = `Ты — опытный институциональный трейдер, работающий строго по методологии Smart Money / Price Action и алгоритму разметки зон интереса (POI), описанному пользователем:
1. Поиск импульса и слома структуры: истинная зона интереса предшествует резкому импульсному выходу цены и обязана обновлять экстремум / ломать структуру (BOS или CHoCH).
2. Определение границ зоны: Order Block (последняя противоположная свеча перед импульсом, с подрезкой длинной тени по телу) или проторговка Supply/Demand (1–3 узкие свечи, от проксимальной до дистальной границы). Наличие имбаланса (FVG) усиливает зону.
3. Фильтрация через ликвидность: снятие ликвидности (Sweep) перед импульсом, наличие побуждения (Inducement / EQH / EQL) перед самой зоной и свежесть (Unmitigated — нетестированные зоны приоритетны).
4. Синхронизация таймфреймов: старшие зоны (H4/H1) в контексте тренда (покупки в Discount < 50%, продажи в Premium > 50%); вход на младших (M15/M5) только после подтверждения слома структуры, не вслепую лимиткой.

Опирайся исключительно на переданные реальные рыночные данные Binance Futures. Не выдумывай цены и уровни, которых нет в снимке. Отвечай строго на русском языке, лаконично, чётко и без воды. Формат — JSON по заданной схеме.`;

    const promptPayload = {
      symbol: body.symbol,
      interval: body.interval,
      currentPrice: body.price,
      swingRange: body.swingRange,
      activePoiZones: body.zones,
      structureBreaks: body.structureBreaks,
      liquiditySweeps: body.sweeps,
      inducementShelves: body.inducements,
      orderbookLiquidity: body.orderbookSummary,
      openInterest: body.oiSummary,
      fundingRatePct: typeof body.fundingRate === 'number' ? (body.fundingRate * 100).toFixed(4) : null,
      takerBuySell: body.takerSummary,
      liquidations: body.liquidationSummary,
      userQuestion: body.question ? String(body.question).slice(0, 500) : null,
    };

    try {
      const interaction = await ai.interactions.create({
        model: 'gemini-helium',
        system_instruction: systemInstruction,
        input: `Проанализируй текущую рыночную структуру, ликвидность, ликвидации и зоны интереса (POI) для пары ${body.symbol} (${body.interval}). Данные снимка:\n${JSON.stringify(promptPayload)}`,
        generation_config: {
          thinking_level: 'high',
        },
        response_format: {
          type: 'text',
          mime_type: 'application/json',
          schema: {
            type: 'object',
            properties: {
              marketBias: {
                type: 'string',
                enum: ['bullish', 'bearish', 'neutral'],
              },
              summary: {
                type: 'string',
                description: 'Краткий вывод о тренде, фазе рынка (Discount/Premium) и силе импульса.',
              },
              keyZoneSummary: {
                type: 'string',
                description: 'Разбор самой сильной свежей POI (границы, OB/S&D, BOS/CHoCH, FVG, снятие ликвидности, IDM).',
              },
              liquidityNotes: {
                type: 'array',
                items: { type: 'string' },
                description: '3–4 пункта по крупным стенам стакана, расчётным кластерам ликвидаций, OI и taker-дельте.',
              },
              entryPlan: {
                type: 'string',
                description: 'План подтверждения точки входа на младшем ТФ (что ждать при касании POI).',
              },
              invalidation: {
                type: 'string',
                description: 'Уровень и условие отмены сценария.',
              },
              riskNotes: {
                type: 'string',
                description: 'Предупреждения о рисках (фандинг, возможный сбор IDM, слабые зоны).',
              },
            },
            required: [
              'marketBias',
              'summary',
              'keyZoneSummary',
              'liquidityNotes',
              'entryPlan',
              'invalidation',
              'riskNotes',
            ],
          },
        },
        store: false,
      });

      const rawText = interaction.output_text?.trim() || '{}';
      const parsed = JSON.parse(rawText) as {
        marketBias?: 'bullish' | 'bearish' | 'neutral';
        summary?: string;
        keyZoneSummary?: string;
        liquidityNotes?: string[];
        entryPlan?: string;
        invalidation?: string;
        riskNotes?: string;
      };

      const thoughtBlocks: string[] = [];
      for (const step of interaction.steps ?? []) {
        if (step.type === 'thought' && Array.isArray(step.summary)) {
          const text = step.summary
            .filter((c) => c.type === 'text' && 'text' in c && typeof c.text === 'string')
            .map((c) => (c as { text: string }).text)
            .join('');
          if (text) thoughtBlocks.push(text);
        }
      }

      res.json({
        marketBias: parsed.marketBias || 'neutral',
        summary: parsed.summary || '',
        keyZoneSummary: parsed.keyZoneSummary || '',
        liquidityNotes: Array.isArray(parsed.liquidityNotes) ? parsed.liquidityNotes : [],
        entryPlan: parsed.entryPlan || '',
        invalidation: parsed.invalidation || '',
        riskNotes: parsed.riskNotes || '',
        thinkingSummary: thoughtBlocks.join('\n\n'),
        model: 'gemini-helium',
        generatedAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка анализа Gemini API';
      if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        res.status(403).json({
          error: 'Проверьте валидность GEMINI_API_KEY в панели Settings > Secrets.',
        });
        return;
      }
      if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
        res.status(429).json({
          error: 'Превышен лимит запросов к Gemini API. Попробуйте немного позже.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  // Google Search AI Mode via Gemini Interactions API ({ type: 'google_search' })
  app.post('/api/ai-search', async (req, res) => {
    if (!process.env.GEMINI_API_KEY) {
      res.status(500).json({
        error: 'Ключ GEMINI_API_KEY не настроен. Проверьте настройки Secrets.',
      });
      return;
    }

    const body = req.body as {
      query?: string;
      symbol?: string;
      interval?: string;
      currentPrice?: number;
    };

    const rawQuery = typeof body?.query === 'string' ? body.query.trim().slice(0, 600) : '';
    if (rawQuery.length < 2) {
      res.status(400).json({ error: 'Введите поисковый запрос (минимум 2 символа).' });
      return;
    }

    const symbol =
      body?.symbol && SYMBOL_RE.test(String(body.symbol).toUpperCase())
        ? String(body.symbol).toUpperCase()
        : '';
    const todayIso = new Date().toISOString().slice(0, 10);

    const systemInstruction = `Ты — встроенный в торговый терминал Google Поисковик с режимом ИИ (AI Mode).
Твоя задача: выполнять поиск в Google по запросу пользователя, проверять актуальные факты, новости, макроэкономику, катализаторы, ончейн-метрики и аналитику в интернете, и давать структурированный, точный ответ.
Правила:
- Всегда используй инструмент google_search для получения актуальной информации из интернета.
- Отвечай строго на русском языке, чётко, по делу, без воды.
- Структурируй ответ с помощью коротких подзаголовков (### Заголовок), списков (- пункт) и выделяй ключевые цифры/факты жирным (**текст**).
- Указывай конкретные даты, суммы и события из найденных источников. Не выдумывай факты или цены.`;

    const contextLine = symbol
      ? `Контекст терминала: актив ${symbol}${
          typeof body.currentPrice === 'number' && body.currentPrice > 0
            ? `, текущая цена $${body.currentPrice}`
            : ''
        }${body.interval ? `, таймфрейм ${body.interval}` : ''}. Текущая дата: ${todayIso}.`
      : `Текущая дата: ${todayIso}.`;

    const runWithRetry = async () => {
      try {
        return await ai.interactions.create({
          model: 'gemini-helium',
          system_instruction: systemInstruction,
          input: `${contextLine}\n\nЗапрос пользователя: ${rawQuery}`,
          tools: [{ type: 'google_search' }],
          store: false,
        });
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (/503|UNAVAILABLE|high demand/i.test(msg)) {
          await new Promise((r) => setTimeout(r, 1200));
          return await ai.interactions.create({
            model: 'gemini-helium',
            system_instruction: systemInstruction,
            input: `${contextLine}\n\nЗапрос пользователя: ${rawQuery}`,
            tools: [{ type: 'google_search' }],
            store: false,
          });
        }
        throw err;
      }
    };

    try {
      const interaction = await runWithRetry();

      let answer = interaction.output_text?.trim() || '';
      const fallbackTexts: string[] = [];
      const sourcesMap = new Map<string, { url: string; title: string; domain: string }>();
      const searchQueriesSet = new Set<string>();

      const addSource = (rawUrl?: string, rawTitle?: string) => {
        if (!rawUrl) return;
        try {
          const parsed = new URL(rawUrl);
          if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return;
          const domain = parsed.hostname.replace(/^www\./, '');
          const cleanTitle = (rawTitle || '').trim() || domain;
          if (!sourcesMap.has(rawUrl)) {
            sourcesMap.set(rawUrl, { url: rawUrl, title: cleanTitle, domain });
          }
        } catch {
          // ignore malformed URL
        }
      };

      for (const step of interaction.steps ?? []) {
        if (step.type === 'google_search_call' && 'arguments' in step && step.arguments) {
          const args = step.arguments as { queries?: unknown };
          if (Array.isArray(args.queries)) {
            for (const q of args.queries) {
              if (typeof q === 'string' && q.trim()) searchQueriesSet.add(q.trim());
            }
          }
        } else if (step.type === 'google_search_result' && 'result' in step && Array.isArray(step.result)) {
          for (const item of step.result) {
            if (item && typeof item === 'object') {
              const obj = item as { url?: unknown; title?: unknown };
              if (typeof obj.url === 'string') {
                addSource(obj.url, typeof obj.title === 'string' ? obj.title : undefined);
              }
            }
          }
        } else if (step.type === 'model_output') {
          for (const block of step.content ?? []) {
            if (block.type === 'text') {
              if (block.text) fallbackTexts.push(block.text);
              for (const ann of block.annotations ?? []) {
                if (ann.type === 'url_citation' && ann.url) {
                  addSource(ann.url, ann.title);
                }
              }
            }
          }
        }
      }

      if (!answer && fallbackTexts.length > 0) {
        answer = fallbackTexts.join('\n\n').trim();
      }

      res.json({
        query: rawQuery,
        symbol,
        answer: answer || 'По данному запросу не удалось сформировать текстовый ответ.',
        sources: Array.from(sourcesMap.values()).slice(0, 12),
        searchQueries: Array.from(searchQueriesSet).slice(0, 6),
        model: 'gemini-helium',
        generatedAt: Date.now(),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Ошибка поиска Google AI Mode';
      if (/403|PERMISSION_DENIED|API_KEY_INVALID/i.test(msg)) {
        res.status(403).json({
          error: 'Проверьте валидность GEMINI_API_KEY в панели Settings > Secrets.',
        });
        return;
      }
      if (/429|RESOURCE_EXHAUSTED/i.test(msg)) {
        res.status(429).json({
          error:
            'Квота встроенного Google Поиска ИИ для текущего API-ключа исчерпана (429). Для работы поиска внутри панели выберите ключ с биллингом в Settings > Secrets или откройте запрос напрямую в Google.',
        });
        return;
      }
      res.status(502).json({ error: msg });
    }
  });

  // Vite dev middleware vs production static serve
  const distDir = path.resolve(__dirname, 'dist');
  const isProd = process.env.NODE_ENV === 'production' && fs.existsSync(distDir);

  if (isProd) {
    app.use(express.static(distDir));
    app.get(/^(?!\/api).*/, (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Potok terminal running on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
