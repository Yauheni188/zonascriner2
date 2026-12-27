export type BackgroundType = 'solid' | 'gradient';
export type GridMode = 'both' | 'vert' | 'horz' | 'none';
export type ChartSeriesType = 'candles' | 'bars';

export interface ChartAppearanceSettings {
  seriesType: ChartSeriesType;
  appBackground: {
    type: BackgroundType;
    color: string;
    gradientTop: string;
    gradientBottom: string;
  };
  candles: {
    showBody: boolean;
    bullBody: string;
    bearBody: string;
    showBorders: boolean;
    bullBorder: string;
    bearBorder: string;
    showWicks: boolean;
    bullWick: string;
    bearWick: string;
    showLastPriceLine: boolean;
  };
  bars: {
    bullColor: string;
    bearColor: string;
    thinBars: boolean;
  };
  background: {
    type: BackgroundType;
    color: string;
    gradientTop: string;
    gradientBottom: string;
  };
  grid: {
    mode: GridMode;
    vertColor: string;
    vertOpacity: number; // 0..100
    horzColor: string;
    horzOpacity: number; // 0..100
  };
  crosshair: {
    color: string;
  };
  scales: {
    textColor: string;
    lineColor: string;
  };
}

export const LS_CHART_APPEARANCE = 'potok_chart_appearance_v1';

export const DEFAULT_CHART_APPEARANCE: ChartAppearanceSettings = {
  seriesType: 'candles',
  appBackground: {
    type: 'solid',
    color: '#0b0e14',
    gradientTop: '#0b0e14',
    gradientBottom: '#141d2e',
  },
  candles: {
    showBody: true,
    bullBody: '#10b981',
    bearBody: '#ef4444',
    showBorders: true,
    bullBorder: '#10b981',
    bearBorder: '#ef4444',
    showWicks: true,
    bullWick: '#10b981',
    bearWick: '#ef4444',
    showLastPriceLine: true,
  },
  bars: {
    bullColor: '#10b981',
    bearColor: '#ef4444',
    thinBars: false,
  },
  background: {
    type: 'solid',
    color: '#0b0e14',
    gradientTop: '#0b0e14',
    gradientBottom: '#131b2b',
  },
  grid: {
    mode: 'both',
    vertColor: '#1e2736',
    vertOpacity: 55,
    horzColor: '#1e2736',
    horzOpacity: 55,
  },
  crosshair: {
    color: '#94a3b8',
  },
  scales: {
    textColor: '#64748b',
    lineColor: '#1e2736',
  },
};

export function sanitizeChartAppearance(
  raw?: Partial<ChartAppearanceSettings> | null
): ChartAppearanceSettings {
  const def = DEFAULT_CHART_APPEARANCE;
  const seriesType: ChartSeriesType =
    raw?.seriesType === 'bars' ? 'bars' : 'candles';
  const appBgType: BackgroundType =
    raw?.appBackground?.type === 'gradient' ? 'gradient' : 'solid';
  const bgType: BackgroundType =
    raw?.background?.type === 'gradient' ? 'gradient' : 'solid';
  const gridMode: GridMode =
    raw?.grid?.mode === 'vert' ||
    raw?.grid?.mode === 'horz' ||
    raw?.grid?.mode === 'none'
      ? raw.grid.mode
      : 'both';

  const clampPct = (v: unknown, fallback: number) => {
    const n = Number(v);
    return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : fallback;
  };

  const str = (v: unknown, fallback: string) =>
    typeof v === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(v.trim())
      ? v.trim()
      : fallback;

  return {
    seriesType,
    appBackground: {
      type: appBgType,
      color: str(raw?.appBackground?.color, def.appBackground.color),
      gradientTop: str(
        raw?.appBackground?.gradientTop,
        def.appBackground.gradientTop
      ),
      gradientBottom: str(
        raw?.appBackground?.gradientBottom,
        def.appBackground.gradientBottom
      ),
    },
    candles: {
      showBody:
        typeof raw?.candles?.showBody === 'boolean'
          ? raw.candles.showBody
          : def.candles.showBody,
      bullBody: str(raw?.candles?.bullBody, def.candles.bullBody),
      bearBody: str(raw?.candles?.bearBody, def.candles.bearBody),
      showBorders:
        typeof raw?.candles?.showBorders === 'boolean'
          ? raw.candles.showBorders
          : def.candles.showBorders,
      bullBorder: str(raw?.candles?.bullBorder, def.candles.bullBorder),
      bearBorder: str(raw?.candles?.bearBorder, def.candles.bearBorder),
      showWicks:
        typeof raw?.candles?.showWicks === 'boolean'
          ? raw.candles.showWicks
          : def.candles.showWicks,
      bullWick: str(raw?.candles?.bullWick, def.candles.bullWick),
      bearWick: str(raw?.candles?.bearWick, def.candles.bearWick),
      showLastPriceLine:
        typeof raw?.candles?.showLastPriceLine === 'boolean'
          ? raw.candles.showLastPriceLine
          : def.candles.showLastPriceLine,
    },
    bars: {
      bullColor: str(raw?.bars?.bullColor, def.bars.bullColor),
      bearColor: str(raw?.bars?.bearColor, def.bars.bearColor),
      thinBars:
        typeof raw?.bars?.thinBars === 'boolean'
          ? raw.bars.thinBars
          : def.bars.thinBars,
    },
    background: {
      type: bgType,
      color: str(raw?.background?.color, def.background.color),
      gradientTop: str(raw?.background?.gradientTop, def.background.gradientTop),
      gradientBottom: str(
        raw?.background?.gradientBottom,
        def.background.gradientBottom
      ),
    },
    grid: {
      mode: gridMode,
      vertColor: str(raw?.grid?.vertColor, def.grid.vertColor),
      vertOpacity: clampPct(raw?.grid?.vertOpacity, def.grid.vertOpacity),
      horzColor: str(raw?.grid?.horzColor, def.grid.horzColor),
      horzOpacity: clampPct(raw?.grid?.horzOpacity, def.grid.horzOpacity),
    },
    crosshair: {
      color: str(raw?.crosshair?.color, def.crosshair.color),
    },
    scales: {
      textColor: str(raw?.scales?.textColor, def.scales.textColor),
      lineColor: str(raw?.scales?.lineColor, def.scales.lineColor),
    },
  };
}

export function loadChartAppearance(): ChartAppearanceSettings {
  try {
    const raw = localStorage.getItem(LS_CHART_APPEARANCE);
    if (!raw) return DEFAULT_CHART_APPEARANCE;
    return sanitizeChartAppearance(
      JSON.parse(raw) as Partial<ChartAppearanceSettings>
    );
  } catch {
    return DEFAULT_CHART_APPEARANCE;
  }
}

function parseHexRgb(hex: string): { r: number; g: number; b: number } {
  const clean = hex.trim().replace('#', '');
  if (clean.length === 3) {
    return {
      r: parseInt(clean[0] + clean[0], 16) || 11,
      g: parseInt(clean[1] + clean[1], 16) || 14,
      b: parseInt(clean[2] + clean[2], 16) || 20,
    };
  }
  if (clean.length >= 6) {
    return {
      r: parseInt(clean.slice(0, 2), 16) || 0,
      g: parseInt(clean.slice(2, 4), 16) || 0,
      b: parseInt(clean.slice(4, 6), 16) || 0,
    };
  }
  return { r: 11, g: 14, b: 20 };
}

function mixRgb(
  base: { r: number; g: number; b: number },
  target: { r: number; g: number; b: number },
  ratio: number
): { r: number; g: number; b: number } {
  return {
    r: Math.round(base.r + (target.r - base.r) * ratio),
    g: Math.round(base.g + (target.g - base.g) * ratio),
    b: Math.round(base.b + (target.b - base.b) * ratio),
  };
}

function toHex({ r, g, b }: { r: number; g: number; b: number }): string {
  const c = (n: number) => Math.max(0, Math.min(255, n)).toString(16).padStart(2, '0');
  return `#${c(r)}${c(g)}${c(b)}`;
}

export function applyAppBackgroundTheme(
  appBg: ChartAppearanceSettings['appBackground']
): void {
  if (typeof document === 'undefined') return;
  const root = document.documentElement;
  const isDefaultSolid =
    appBg.type === 'solid' &&
    appBg.color.toLowerCase() === DEFAULT_CHART_APPEARANCE.appBackground.color;

  if (isDefaultSolid) {
    root.style.setProperty('--color-terminal-bg', '#0b0e14');
    root.style.setProperty('--color-terminal-panel', '#10151e');
    root.style.setProperty('--color-terminal-elevated', '#151c27');
    root.style.setProperty('--color-terminal-border', '#1e2736');
    root.style.setProperty('--app-bg-image', 'none');
    root.removeAttribute('data-theme');
    return;
  }

  const baseRgb =
    appBg.type === 'gradient'
      ? mixRgb(parseHexRgb(appBg.gradientTop), parseHexRgb(appBg.gradientBottom), 0.45)
      : parseHexRgb(appBg.color);

  const luminance = (0.2126 * baseRgb.r + 0.7152 * baseRgb.g + 0.0722 * baseRgb.b) / 255;
  const isLight = luminance > 0.48;
  const target = isLight ? { r: 15, g: 23, b: 42 } : { r: 230, g: 237, b: 243 };

  const panelRgb = mixRgb(baseRgb, target, isLight ? 0.04 : 0.045);
  const elevatedRgb = mixRgb(baseRgb, target, isLight ? 0.08 : 0.085);
  const borderRgb = mixRgb(baseRgb, target, isLight ? 0.16 : 0.13);

  if (appBg.type === 'gradient') {
    root.style.setProperty('--color-terminal-bg', appBg.gradientTop);
    root.style.setProperty(
      '--color-terminal-panel',
      `rgba(${panelRgb.r}, ${panelRgb.g}, ${panelRgb.b}, 0.84)`
    );
    root.style.setProperty(
      '--color-terminal-elevated',
      `rgba(${elevatedRgb.r}, ${elevatedRgb.g}, ${elevatedRgb.b}, 0.88)`
    );
    root.style.setProperty('--color-terminal-border', toHex(borderRgb));
    root.style.setProperty(
      '--app-bg-image',
      `linear-gradient(180deg, ${appBg.gradientTop} 0%, ${appBg.gradientBottom} 100%)`
    );
  } else {
    root.style.setProperty('--color-terminal-bg', appBg.color);
    root.style.setProperty('--color-terminal-panel', toHex(panelRgb));
    root.style.setProperty('--color-terminal-elevated', toHex(elevatedRgb));
    root.style.setProperty('--color-terminal-border', toHex(borderRgb));
    root.style.setProperty('--app-bg-image', 'none');
  }

  if (isLight) {
    root.setAttribute('data-theme', 'light');
  } else {
    root.removeAttribute('data-theme');
  }
}

export const TV_BACKGROUND_PRESETS: Array<{
  name: string;
  type: BackgroundType;
  color: string;
  gradientTop: string;
  gradientBottom: string;
  gridColor: string;
  textColor: string;
  lineColor: string;
}> = [
  {
    name: 'Терминал',
    type: 'solid',
    color: '#0b0e14',
    gradientTop: '#0b0e14',
    gradientBottom: '#131b2b',
    gridColor: '#1e2736',
    textColor: '#64748b',
    lineColor: '#1e2736',
  },
  {
    name: 'TradingView',
    type: 'solid',
    color: '#131722',
    gradientTop: '#131722',
    gradientBottom: '#1b2130',
    gridColor: '#242938',
    textColor: '#787b86',
    lineColor: '#2a2e39',
  },
  {
    name: 'Градиент',
    type: 'gradient',
    color: '#0e131f',
    gradientTop: '#0a0e17',
    gradientBottom: '#162033',
    gridColor: '#232f44',
    textColor: '#7c8ba1',
    lineColor: '#222d40',
  },
  {
    name: 'Угольный',
    type: 'solid',
    color: '#000000',
    gradientTop: '#000000',
    gradientBottom: '#111318',
    gridColor: '#1c1f26',
    textColor: '#71717a',
    lineColor: '#27272a',
  },
  {
    name: 'Светлая',
    type: 'solid',
    color: '#f8fafc',
    gradientTop: '#ffffff',
    gradientBottom: '#e2e8f0',
    gridColor: '#cbd5e1',
    textColor: '#475569',
    lineColor: '#cbd5e1',
  },
];

export const APP_BACKGROUND_PRESETS: Array<{
  name: string;
  type: BackgroundType;
  color: string;
  gradientTop: string;
  gradientBottom: string;
}> = [
  {
    name: 'Терминал',
    type: 'solid',
    color: '#0b0e14',
    gradientTop: '#0b0e14',
    gradientBottom: '#141d2e',
  },
  {
    name: 'TradingView',
    type: 'solid',
    color: '#131722',
    gradientTop: '#131722',
    gradientBottom: '#1b2130',
  },
  {
    name: 'Синий',
    type: 'solid',
    color: '#091124',
    gradientTop: '#091124',
    gradientBottom: '#102042',
  },
  {
    name: 'Графит',
    type: 'solid',
    color: '#16181d',
    gradientTop: '#16181d',
    gradientBottom: '#22262e',
  },
  {
    name: 'Градиент',
    type: 'gradient',
    color: '#0c1220',
    gradientTop: '#090d16',
    gradientBottom: '#162138',
  },
  {
    name: 'Светлый',
    type: 'solid',
    color: '#f1f5f9',
    gradientTop: '#f8fafc',
    gradientBottom: '#e2e8f0',
  },
];

export const TV_CANDLE_PRESETS: Array<{
  name: string;
  bull: string;
  bear: string;
}> = [
  { name: 'Классика', bull: '#10b981', bear: '#ef4444' },
  { name: 'TradingView', bull: '#089981', bear: '#f23645' },
  { name: 'Голубой / Розовый', bull: '#00bcd4', bear: '#e91e63' },
  { name: 'Белый / Синий', bull: '#e2e8f0', bear: '#3b82f6' },
  { name: 'Лайм / Оранж', bull: '#84cc16', bear: '#f97316' },
];
