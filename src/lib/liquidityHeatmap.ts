import type { Candle, LiquidationCluster } from '../types/market.ts';

export interface HeatmapSegment {
  binIdx: number;
  startIdx: number;
  endIdx: number; // exclusive bar index (or candles.length for unswept)
  priceStart: number;
  priceEnd: number;
  value: number;
  intensity: number; // 0..1 normalized
  swept: boolean;
}

export interface SweptLiquidityHeatmap {
  segments: HeatmapSegment[];
  maxValue: number;
  minPrice: number;
  maxPrice: number;
}

const HEATMAP_STOPS: Array<{ t: number; r: number; g: number; b: number }> = [
  { t: 0.0, r: 46, g: 16, b: 101 },   // deep violet
  { t: 0.25, r: 29, g: 78, b: 216 },  // royal blue
  { t: 0.5, r: 6, g: 182, b: 212 },   // cyan
  { t: 0.76, r: 52, g: 211, b: 153 }, // emerald
  { t: 1.0, r: 250, g: 204, b: 21 },  // bright gold
];

/**
 * CoinGlass-style thermal color ramp for liquidity heatmap intensity (0..1).
 */
export function heatmapColor(intensity: number, alpha: number): string {
  const t = Math.max(0, Math.min(1, intensity));
  let lo = HEATMAP_STOPS[0];
  let hi = HEATMAP_STOPS[HEATMAP_STOPS.length - 1];

  for (let i = 0; i < HEATMAP_STOPS.length - 1; i++) {
    if (t >= HEATMAP_STOPS[i].t && t <= HEATMAP_STOPS[i + 1].t) {
      lo = HEATMAP_STOPS[i];
      hi = HEATMAP_STOPS[i + 1];
      break;
    }
  }

  const span = Math.max(0.0001, hi.t - lo.t);
  const f = (t - lo.t) / span;
  const r = Math.round(lo.r + (hi.r - lo.r) * f);
  const g = Math.round(lo.g + (hi.g - lo.g) * f);
  const b = Math.round(lo.b + (hi.b - lo.b) * f);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(3)})`;
}

/**
 * Computes a swept-liquidity thermal matrix from real historical candles
 * (swing stop-pools + volume-weighted leverage liquidation bands) and optional
 * OI-scaled liquidation clusters. Active ribbons persist forward until a later
 * candle actually trades through that price bin (sweeping the liquidity).
 */
export function buildSweptLiquidityHeatmap(
  candles: Candle[],
  liquidationClusters: LiquidationCluster[],
  binCount = 56,
  lookback = 220,
  minIntensity = 0.14
): SweptLiquidityHeatmap {
  if (candles.length < 10) {
    return { segments: [], maxValue: 0, minPrice: 0, maxPrice: 0 };
  }

  const startBar = Math.max(0, candles.length - Math.max(30, lookback));
  const sliceLen = candles.length - startBar;

  let minPrice = Infinity;
  let maxPrice = -Infinity;
  let sumVol = 0;

  for (let i = startBar; i < candles.length; i++) {
    const c = candles[i];
    if (c.low < minPrice) minPrice = c.low;
    if (c.high > maxPrice) maxPrice = c.high;
    sumVol += c.quoteVolume > 0 ? c.quoteVolume : c.volume * c.close;
  }

  if (!Number.isFinite(minPrice) || !Number.isFinite(maxPrice) || maxPrice <= minPrice) {
    return { segments: [], maxValue: 0, minPrice: 0, maxPrice: 0 };
  }

  // Slight padding so leverage bands just outside recent extremes remain visible
  const pad = (maxPrice - minPrice) * 0.08;
  minPrice = Math.max(0, minPrice - pad);
  maxPrice += pad;

  const span = maxPrice - minPrice;
  const binSize = span / binCount;
  const avgVol = sumVol / Math.max(1, sliceLen);

  // Estimate USD scale factor from real OI liquidation clusters when available
  const clusterUsdSum = liquidationClusters.reduce((acc, cl) => acc + cl.estimatedNotional, 0);
  const usdScale = clusterUsdSum > 0 ? clusterUsdSum / Math.max(avgVol * 6, 1) : 1;

  const priceToBin = (p: number): number => {
    const idx = Math.floor((p - minPrice) / binSize);
    return idx >= 0 && idx < binCount ? idx : -1;
  };

  // Track active open segment per bin
  const openStart = new Int32Array(binCount).fill(-1);
  const openVal = new Float64Array(binCount);
  const rawSegments: Array<{
    binIdx: number;
    startIdx: number;
    endIdx: number;
    value: number;
    swept: boolean;
  }> = [];

  const flushBin = (bin: number, endIdx: number, swept: boolean) => {
    if (openStart[bin] >= 0 && openVal[bin] > 0) {
      if (endIdx - openStart[bin] >= 2) {
        rawSegments.push({
          binIdx: bin,
          startIdx: openStart[bin],
          endIdx,
          value: openVal[bin],
          swept,
        });
      }
    }
    openStart[bin] = -1;
    openVal[bin] = 0;
  };

  const addHeat = (bin: number, barIdx: number, amount: number) => {
    if (bin < 0 || bin >= binCount || amount <= 0) return;
    if (openStart[bin] < 0) {
      openStart[bin] = barIdx;
      openVal[bin] = amount;
    } else {
      openVal[bin] += amount;
    }
  };

  const leverageOffsets: Array<{ pct: number; weight: number }> = [
    { pct: 0.009, weight: 0.42 },  // ~100x
    { pct: 0.0185, weight: 0.65 }, // ~50x
    { pct: 0.036, weight: 0.48 },  // ~25x
  ];

  for (let i = startBar; i < candles.length; i++) {
    const c = candles[i];

    // 1. Sweep any active liquidity bins traded through by this candle
    const lowBin = Math.max(0, Math.floor((c.low - minPrice) / binSize));
    const highBin = Math.min(binCount - 1, Math.floor((c.high - minPrice) / binSize));
    for (let b = lowBin; b <= highBin; b++) {
      if (openStart[b] >= 0 && openStart[b] < i) {
        flushBin(b, i, true);
      }
    }

    // 2. Deposit new liquidity from real candle activity
    const volUsd = c.quoteVolume > 0 ? c.quoteVolume : c.volume * c.close;
    const volRatio = Math.min(4, volUsd / Math.max(avgVol, 1));
    const baseEnergy = Math.max(volUsd * 0.25, avgVol * 0.15) * usdScale;

    // 2a. Local swing pivot resting stop-pools (3-bar left/right check when available)
    if (i >= startBar + 2 && i < candles.length - 1) {
      const prev1 = candles[i - 1];
      const prev2 = candles[i - 2];
      const next1 = candles[i + 1];
      const isSwingHigh = c.high > prev1.high && c.high > next1.high && c.high >= prev2.high;
      const isSwingLow = c.low < prev1.low && c.low < next1.low && c.low <= prev2.low;

      if (isSwingHigh) {
        const stopBin = priceToBin(c.high + binSize * 0.55);
        addHeat(stopBin, i, baseEnergy * (1.2 + volRatio * 0.55));
      }
      if (isSwingLow) {
        const stopBin = priceToBin(c.low - binSize * 0.55);
        addHeat(stopBin, i, baseEnergy * (1.2 + volRatio * 0.55));
      }
    }

    // 2b. Leverage liquidation bands projected from candle anchor (only on active/impulsive bars)
    if (volRatio >= 0.85) {
      const anchor = (c.open + c.close) * 0.5;
      for (const lev of leverageOffsets) {
        const shortLiq = anchor * (1 + lev.pct);
        const longLiq = anchor * (1 - lev.pct);
        if (shortLiq > c.high) {
          addHeat(priceToBin(shortLiq), i, baseEnergy * lev.weight * (0.65 + volRatio * 0.25));
        }
        if (longLiq < c.low) {
          addHeat(priceToBin(longLiq), i, baseEnergy * lev.weight * (0.65 + volRatio * 0.25));
        }
      }
    }
  }

  // Flush all surviving unswept pools extending through the latest candle
  for (let b = 0; b < binCount; b++) {
    flushBin(b, candles.length, false);
  }

  if (rawSegments.length === 0) {
    return { segments: [], maxValue: 0, minPrice, maxPrice };
  }

  // Use p96 as normalization ceiling so one giant cluster doesn't dim all other real levels
  const sortedVals = rawSegments.map((s) => s.value).sort((a, b) => a - b);
  const p96 = sortedVals[Math.min(sortedVals.length - 1, Math.floor(sortedVals.length * 0.96))] || 1;
  const maxValue = sortedVals[sortedVals.length - 1] || p96;

  const segments: HeatmapSegment[] = rawSegments
    .map((s) => {
      const intensity = Math.min(1, s.value / p96);
      return {
        binIdx: s.binIdx,
        startIdx: s.startIdx,
        endIdx: s.endIdx,
        priceStart: minPrice + s.binIdx * binSize,
        priceEnd: minPrice + (s.binIdx + 1) * binSize,
        value: s.value,
        intensity,
        swept: s.swept,
      };
    })
    .filter((s) => s.intensity >= minIntensity);

  return { segments, maxValue, minPrice, maxPrice };
}
