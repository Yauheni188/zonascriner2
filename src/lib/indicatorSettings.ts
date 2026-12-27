import type { IndicatorToggles, POIFilterOptions } from '../types/market.ts';

export interface IndicatorSettings {
  poi: {
    maxZones: number;
    opacity: number; // 10..60 %
    showLabels: boolean;
  };
  mtf: {
    maxZones: number;
    opacity: number; // 5..45 %
    showLabels: boolean;
  };
  fvg: {
    freshOnly: boolean;
    minSizePct: number; // 0..1 %
    maxZones: number;
    opacity: number; // 5..45 %
    showLabels: boolean;
  };
  structure: {
    showBOS: boolean;
    showCHoCH: boolean;
    maxBreaks: number;
    lineWidth: number; // 1..3
    showLabels: boolean;
  };
  sweepsAndIdm: {
    showSweeps: boolean;
    showIDM: boolean;
    freshOnly: boolean;
    showLabels: boolean;
  };
  premiumDiscount: {
    opacity: number; // 1..20 %
    showEquilibrium: boolean;
    showLabels: boolean;
  };
  orderbookHeatmap: {
    minIntensity: number; // 5..70 %
    opacity: number; // 10..70 %
    barWidthPct: number; // 8..40 %
    showLabels: boolean;
    showLoupe: boolean;
    showTrail: boolean;
  };
  liquidityHeatmap: {
    bins: number; // 24..96
    lookback: number; // 60..320
    minIntensity: number; // 5..60 %
    opacity: number; // 25..130 %
    showSwept: boolean;
    showBookTrail: boolean;
    showScale: boolean;
  };
  liquidations: {
    maxLevels: number; // 1..1000 (default 240)
    minVolumeUsd: number; // >= 0 USDT (default 0)
    historyOpacity: number; // 0..100 % (default 72)
    leverages: {
      x5: boolean;
      x10: boolean;
      x25: boolean;
      x50: boolean;
    };
    showHistorical: boolean; // Исторические уровни
    showTooltip: boolean; // Подсказка при наведении
    showLiveMarkers: boolean;
  };
  volume: {
    heightPct: number; // 10..35 %
    opacity: number; // 15..90 %
    showMA: boolean;
    maLength: number; // 5..50
  };
  cvd: {
    paneHeightPct: number; // 12..30 %
    lineWidth: number; // 1..3
    showDeltaBars: boolean;
    showZeroLine: boolean;
    color: string;
  };
}

export type LiquidationSettings = IndicatorSettings['liquidations'];

export const LS_INDICATOR_SETTINGS = 'potok_indicator_settings_v1';
export const LS_LIQUIDATION_OVERRIDES = 'potok_liquidation_overrides_v1';

export const DEFAULT_INDICATOR_SETTINGS: IndicatorSettings = {
  poi: {
    maxZones: 12,
    opacity: 20,
    showLabels: true,
  },
  mtf: {
    maxZones: 6,
    opacity: 9,
    showLabels: true,
  },
  fvg: {
    freshOnly: false,
    minSizePct: 0.0,
    maxZones: 18,
    opacity: 11,
    showLabels: true,
  },
  structure: {
    showBOS: true,
    showCHoCH: true,
    maxBreaks: 16,
    lineWidth: 1,
    showLabels: true,
  },
  sweepsAndIdm: {
    showSweeps: true,
    showIDM: true,
    freshOnly: false,
    showLabels: true,
  },
  premiumDiscount: {
    opacity: 4,
    showEquilibrium: true,
    showLabels: true,
  },
  orderbookHeatmap: {
    minIntensity: 14,
    opacity: 45,
    barWidthPct: 24,
    showLabels: true,
    showLoupe: true,
    showTrail: true,
  },
  liquidityHeatmap: {
    bins: 56,
    lookback: 220,
    minIntensity: 14,
    opacity: 100,
    showSwept: true,
    showBookTrail: true,
    showScale: true,
  },
  liquidations: {
    maxLevels: 240,
    minVolumeUsd: 0,
    historyOpacity: 72,
    leverages: {
      x5: true,
      x10: true,
      x25: true,
      x50: true,
    },
    showHistorical: true,
    showTooltip: true,
    showLiveMarkers: true,
  },
  volume: {
    heightPct: 22,
    opacity: 24,
    showMA: false,
    maLength: 20,
  },
  cvd: {
    paneHeightPct: 20,
    lineWidth: 1.6,
    showDeltaBars: false,
    showZeroLine: true,
    color: '#60a5fa',
  },
};

export function sanitizeLiquidationSettings(
  raw?: Partial<LiquidationSettings> | null
): LiquidationSettings {
  const def = DEFAULT_INDICATOR_SETTINGS.liquidations;
  const maxLevelsRaw = Number(raw?.maxLevels);
  const minVolumeRaw = Number(raw?.minVolumeUsd);
  const historyOpacityRaw = Number(raw?.historyOpacity);
  return {
    maxLevels:
      Number.isFinite(maxLevelsRaw) && maxLevelsRaw >= 1
        ? Math.min(1000, Math.round(maxLevelsRaw))
        : def.maxLevels,
    minVolumeUsd:
      Number.isFinite(minVolumeRaw) && minVolumeRaw >= 0
        ? Math.round(minVolumeRaw)
        : def.minVolumeUsd,
    historyOpacity:
      Number.isFinite(historyOpacityRaw) && historyOpacityRaw >= 0
        ? Math.min(100, Math.round(historyOpacityRaw))
        : def.historyOpacity,
    leverages: {
      x5: typeof raw?.leverages?.x5 === 'boolean' ? raw.leverages.x5 : def.leverages.x5,
      x10: typeof raw?.leverages?.x10 === 'boolean' ? raw.leverages.x10 : def.leverages.x10,
      x25: typeof raw?.leverages?.x25 === 'boolean' ? raw.leverages.x25 : def.leverages.x25,
      x50: typeof raw?.leverages?.x50 === 'boolean' ? raw.leverages.x50 : def.leverages.x50,
    },
    showHistorical:
      typeof raw?.showHistorical === 'boolean' ? raw.showHistorical : def.showHistorical,
    showTooltip:
      typeof raw?.showTooltip === 'boolean' ? raw.showTooltip : def.showTooltip,
    showLiveMarkers:
      typeof raw?.showLiveMarkers === 'boolean' ? raw.showLiveMarkers : def.showLiveMarkers,
  };
}

export function loadIndicatorSettings(): IndicatorSettings {
  try {
    const raw = localStorage.getItem(LS_INDICATOR_SETTINGS);
    if (!raw) return DEFAULT_INDICATOR_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<{
      [K in keyof IndicatorSettings]: Partial<IndicatorSettings[K]>;
    }>;
    return {
      poi: { ...DEFAULT_INDICATOR_SETTINGS.poi, ...parsed.poi },
      mtf: { ...DEFAULT_INDICATOR_SETTINGS.mtf, ...parsed.mtf },
      fvg: { ...DEFAULT_INDICATOR_SETTINGS.fvg, ...parsed.fvg },
      structure: { ...DEFAULT_INDICATOR_SETTINGS.structure, ...parsed.structure },
      sweepsAndIdm: { ...DEFAULT_INDICATOR_SETTINGS.sweepsAndIdm, ...parsed.sweepsAndIdm },
      premiumDiscount: {
        ...DEFAULT_INDICATOR_SETTINGS.premiumDiscount,
        ...parsed.premiumDiscount,
      },
      orderbookHeatmap: {
        ...DEFAULT_INDICATOR_SETTINGS.orderbookHeatmap,
        ...parsed.orderbookHeatmap,
      },
      liquidityHeatmap: {
        ...DEFAULT_INDICATOR_SETTINGS.liquidityHeatmap,
        ...parsed.liquidityHeatmap,
      },
      liquidations: sanitizeLiquidationSettings(parsed.liquidations),
      volume: { ...DEFAULT_INDICATOR_SETTINGS.volume, ...parsed.volume },
      cvd: { ...DEFAULT_INDICATOR_SETTINGS.cvd, ...parsed.cvd },
    };
  } catch {
    return DEFAULT_INDICATOR_SETTINGS;
  }
}

export function loadLiquidationOverrides(): Record<string, LiquidationSettings> {
  try {
    const raw = localStorage.getItem(LS_LIQUIDATION_OVERRIDES);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, Partial<LiquidationSettings>>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: Record<string, LiquidationSettings> = {};
    for (const [sym, val] of Object.entries(parsed)) {
      out[sym] = sanitizeLiquidationSettings(val);
    }
    return out;
  } catch {
    return {};
  }
}

function shallowOrNestedEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (
    typeof a === 'object' &&
    a !== null &&
    typeof b === 'object' &&
    b !== null &&
    !Array.isArray(a) &&
    !Array.isArray(b)
  ) {
    const ka = Object.keys(a as Record<string, unknown>);
    const kb = Object.keys(b as Record<string, unknown>);
    if (ka.length !== kb.length) return false;
    return ka.every((k) =>
      shallowOrNestedEqual(
        (a as Record<string, unknown>)[k],
        (b as Record<string, unknown>)[k]
      )
    );
  }
  return false;
}

export function isIndicatorModified(
  key: keyof IndicatorToggles,
  settings: IndicatorSettings,
  poiFilters?: POIFilterOptions,
  defaultPoiFilters?: POIFilterOptions
): boolean {
  const cur = settings[key] as Record<string, unknown>;
  const def = DEFAULT_INDICATOR_SETTINGS[key] as Record<string, unknown>;
  for (const field of Object.keys(def)) {
    if (!shallowOrNestedEqual(cur[field], def[field])) return true;
  }
  if (key === 'poi' && poiFilters && defaultPoiFilters) {
    for (const field of Object.keys(defaultPoiFilters) as Array<keyof POIFilterOptions>) {
      if (poiFilters[field] !== defaultPoiFilters[field]) return true;
    }
  }
  return false;
}

export const CVD_COLOR_PRESETS = [
  '#60a5fa',
  '#34d399',
  '#f59e0b',
  '#f87171',
  '#a78bfa',
  '#e2e8f0',
] as const;

export const LS_INDICATOR_HIGHLIGHTS = 'potok_indicator_highlights_v1';
export const DEFAULT_INDICATOR_HIGHLIGHT = '#3b82f6';

export const INDICATOR_HIGHLIGHT_PRESETS = [
  '#3b82f6',
  '#10b981',
  '#f59e0b',
  '#ef4444',
  '#a855f7',
  '#06b6d4',
  '#ec4899',
  '#e2e8f0',
] as const;

export type IndicatorHighlightMap = Partial<Record<keyof IndicatorToggles, string>>;

export const INDICATOR_ITEMS: Array<{
  key: keyof IndicatorToggles;
  label: string;
  group: 'poi' | 'market';
}> = [
  { key: 'poi', label: 'POI зоны', group: 'poi' },
  { key: 'mtf', label: 'Старший ТФ', group: 'poi' },
  { key: 'fvg', label: 'FVG', group: 'poi' },
  { key: 'structure', label: 'BOS/CHoCH', group: 'poi' },
  { key: 'sweepsAndIdm', label: 'Снятия/IDM', group: 'poi' },
  { key: 'premiumDiscount', label: 'Prem/Disc', group: 'poi' },
  { key: 'orderbookHeatmap', label: 'Стакан (стены)', group: 'market' },
  { key: 'liquidityHeatmap', label: 'Тепловая карта ликв.', group: 'market' },
  { key: 'liquidations', label: 'Ликвидации', group: 'market' },
  { key: 'volume', label: 'Объём', group: 'market' },
  { key: 'cvd', label: 'CVD', group: 'market' },
];

export function loadIndicatorHighlights(): IndicatorHighlightMap {
  try {
    const raw = localStorage.getItem(LS_INDICATOR_HIGHLIGHTS);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    if (!parsed || typeof parsed !== 'object') return {};
    const out: IndicatorHighlightMap = {};
    for (const [key, val] of Object.entries(parsed)) {
      if (typeof val === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(val.trim())) {
        out[key as keyof IndicatorToggles] = val.trim();
      }
    }
    return out;
  } catch {
    return {};
  }
}


