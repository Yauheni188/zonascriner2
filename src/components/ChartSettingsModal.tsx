import React, { useEffect, useRef, useState } from 'react';
import { CandlestickChart, Check, GripHorizontal, Layers, Palette, RotateCcw, X } from 'lucide-react';
import {
  APP_BACKGROUND_PRESETS,
  DEFAULT_CHART_APPEARANCE,
  TV_BACKGROUND_PRESETS,
  TV_CANDLE_PRESETS,
  type BackgroundType,
  type ChartAppearanceSettings,
  type GridMode,
} from '../lib/chartAppearance.ts';
import {
  DEFAULT_INDICATOR_HIGHLIGHT,
  INDICATOR_HIGHLIGHT_PRESETS,
  INDICATOR_ITEMS,
  type IndicatorHighlightMap,
} from '../lib/indicatorSettings.ts';
import type { IndicatorToggles } from '../types/market.ts';
import { useDraggableModal } from '../lib/useDraggableModal.ts';
import { hexToRgba } from '../lib/drawings.ts';

const OhlcBarIcon: React.FC<{ className?: string }> = ({ className = 'w-4 h-4' }) => (
  <svg
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    className={className}
    aria-hidden="true"
  >
    <path d="M4.5 2.5v11M2.2 6.5h2.3M4.5 10.5h2.3" />
    <path d="M11.5 2v12M9.2 9.5h2.3M11.5 5h2.3" />
  </svg>
);

interface ChartSettingsModalProps {
  open: boolean;
  value: ChartAppearanceSettings;
  onChange: (next: ChartAppearanceSettings) => void;
  indicatorHighlights: IndicatorHighlightMap;
  indicatorToggles: IndicatorToggles;
  onChangeIndicatorHighlights: (next: IndicatorHighlightMap) => void;
  onClose: () => void;
  initialTab?: SettingsTab;
}

type SettingsTab = 'symbol' | 'appearance' | 'indicators';

const TvCheckbox: React.FC<{
  label: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex items-center gap-2.5 text-[12px] text-[#d1d4dc] hover:text-white cursor-pointer select-none transition-colors"
  >
    <span
      className={`w-4 h-4 rounded-[3px] flex items-center justify-center border shrink-0 transition-colors ${
        checked
          ? 'bg-[#2962ff] border-[#2962ff] text-white'
          : 'bg-[#1e222d] border-[#434651] text-transparent'
      }`}
    >
      <Check className="w-3 h-3" strokeWidth={3} />
    </span>
    <span>{label}</span>
  </button>
);

const ColorSwatch: React.FC<{
  color: string;
  label: string;
  disabled?: boolean;
  onChange: (hex: string) => void;
}> = ({ color, label, disabled, onChange }) => (
  <label
    title={`${label}: ${color}`}
    className={`relative inline-flex items-center gap-1.5 px-1.5 py-1 rounded-[4px] border border-[#363a45] bg-[#1e222d] hover:border-[#50535e] transition-colors ${
      disabled ? 'opacity-40 pointer-events-none' : 'cursor-pointer'
    }`}
  >
    <span
      className="w-4 h-4 rounded-[2px] border border-white/20 shrink-0"
      style={{ backgroundColor: color }}
    />
    <span className="text-[10.5px] font-mono text-[#b2b5be] uppercase hidden sm:inline">
      {color}
    </span>
    <input
      type="color"
      value={color}
      disabled={disabled}
      aria-label={label}
      onChange={(e) => onChange(e.target.value)}
      className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
    />
  </label>
);

export const ChartSettingsModal: React.FC<ChartSettingsModalProps> = ({
  open,
  value,
  onChange,
  indicatorHighlights,
  indicatorToggles,
  onChangeIndicatorHighlights,
  onClose,
  initialTab = 'appearance',
}) => {
  const [tab, setTab] = useState<SettingsTab>(initialTab);
  const snapshotRef = useRef<ChartAppearanceSettings>(value);
  const highlightsSnapshotRef = useRef<IndicatorHighlightMap>(indicatorHighlights);
  const { dialogRef, dragging, handleHeaderPointerDown, dialogStyle } =
    useDraggableModal(open);

  useEffect(() => {
    if (open) {
      snapshotRef.current = value;
      highlightsSnapshotRef.current = indicatorHighlights;
      setTab(initialTab);
    }
    // Capture snapshot only when modal transitions to open
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onChange(snapshotRef.current);
        onChangeIndicatorHighlights(highlightsSnapshotRef.current);
        onClose();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onChange, onChangeIndicatorHighlights, onClose]);

  if (!open) return null;

  const handleCancel = () => {
    onChange(snapshotRef.current);
    onChangeIndicatorHighlights(highlightsSnapshotRef.current);
    onClose();
  };

  const handleReset = () => {
    onChange(DEFAULT_CHART_APPEARANCE);
    onChangeIndicatorHighlights({});
  };

  const setOneIndicatorHighlight = (key: keyof IndicatorToggles, color: string | null) => {
    const next = { ...indicatorHighlights };
    if (!color || color.toLowerCase() === DEFAULT_INDICATOR_HIGHLIGHT) {
      delete next[key];
    } else {
      next[key] = color;
    }
    onChangeIndicatorHighlights(next);
  };

  const applyHighlightToGroup = (onlyActive: boolean, color: string | null) => {
    const next = { ...indicatorHighlights };
    for (const item of INDICATOR_ITEMS) {
      if (onlyActive && !indicatorToggles[item.key]) continue;
      if (!color || color.toLowerCase() === DEFAULT_INDICATOR_HIGHLIGHT) {
        delete next[item.key];
      } else {
        next[item.key] = color;
      }
    }
    onChangeIndicatorHighlights(next);
  };

  const updateCandles = (patch: Partial<ChartAppearanceSettings['candles']>) => {
    onChange({
      ...value,
      candles: { ...value.candles, ...patch },
    });
  };

  const updateBars = (patch: Partial<ChartAppearanceSettings['bars']>) => {
    onChange({
      ...value,
      bars: { ...value.bars, ...patch },
    });
  };

  const updateAppBackground = (
    patch: Partial<ChartAppearanceSettings['appBackground']>
  ) => {
    onChange({
      ...value,
      appBackground: { ...value.appBackground, ...patch },
    });
  };

  const updateBackground = (
    patch: Partial<ChartAppearanceSettings['background']>
  ) => {
    onChange({
      ...value,
      background: { ...value.background, ...patch },
    });
  };

  const updateGrid = (patch: Partial<ChartAppearanceSettings['grid']>) => {
    onChange({
      ...value,
      grid: { ...value.grid, ...patch },
    });
  };

  const updateScales = (patch: Partial<ChartAppearanceSettings['scales']>) => {
    onChange({
      ...value,
      scales: { ...value.scales, ...patch },
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) handleCancel();
      }}
    >
      <div
        ref={dialogRef}
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Настройки графика"
        data-force-dark="true"
        className="w-full max-w-[580px] bg-[#1e222d] border border-[#363a45] rounded-[6px] shadow-2xl text-[#d1d4dc] overflow-hidden flex flex-col max-h-[90vh]"
      >
        {/* Header (Draggable) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          title="Перетащите, чтобы переместить окно"
          className={`flex items-center justify-between px-5 py-3.5 border-b border-[#2a2e39] select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <GripHorizontal className="w-4 h-4 text-[#64748b] shrink-0" />
            <h2 className="text-[16px] font-semibold text-[#f0f3fa]">
              Настройки
            </h2>
          </div>
          <button
            type="button"
            onClick={handleCancel}
            aria-label="Закрыть"
            className="p-1 rounded hover:bg-[#2a2e39] text-[#868993] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Two-column body (TradingView style) */}
        <div className="flex flex-col sm:flex-row flex-1 min-h-[340px] overflow-hidden">
          {/* Left Navigation */}
          <nav className="sm:w-[172px] shrink-0 border-b sm:border-b-0 sm:border-r border-[#2a2e39] bg-[#181c26] p-2 flex sm:flex-col gap-1">
            <button
              type="button"
              onClick={() => setTab('symbol')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-[4px] text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                tab === 'symbol'
                  ? 'bg-[#2a2e39] text-white'
                  : 'text-[#868993] hover:text-[#d1d4dc] hover:bg-[#222631]'
              }`}
            >
              <CandlestickChart className="w-4 h-4 shrink-0 text-[#5b8def]" />
              <span>Инструмент</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('appearance')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-[4px] text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                tab === 'appearance'
                  ? 'bg-[#2a2e39] text-white'
                  : 'text-[#868993] hover:text-[#d1d4dc] hover:bg-[#222631]'
              }`}
            >
              <Palette className="w-4 h-4 shrink-0 text-[#5b8def]" />
              <span>Оформление</span>
            </button>

            <button
              type="button"
              onClick={() => setTab('indicators')}
              className={`flex items-center gap-2.5 px-3 py-2 rounded-[4px] text-[12.5px] font-medium transition-colors cursor-pointer text-left ${
                tab === 'indicators'
                  ? 'bg-[#2a2e39] text-white'
                  : 'text-[#868993] hover:text-[#d1d4dc] hover:bg-[#222631]'
              }`}
            >
              <Layers className="w-4 h-4 shrink-0 text-[#5b8def]" />
              <span>Индикаторы</span>
            </button>
          </nav>

          {/* Right Content */}
          <div className="flex-1 overflow-y-auto terminal-scroll px-5 py-4 space-y-5">
            {tab === 'symbol' && (
              <>
                {/* Series Type Selector: Candles vs OHLC Bars */}
                <div className="space-y-2.5 pb-3.5 border-b border-[#2a2e39]">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    Тип графика
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => onChange({ ...value, seriesType: 'candles' })}
                      className={`flex items-center justify-center gap-2 px-3 py-2 rounded-[4px] border text-[12px] font-medium transition-colors cursor-pointer ${
                        value.seriesType === 'candles'
                          ? 'bg-[#2a2e39] border-[#2962ff] text-white'
                          : 'bg-[#181c26] border-[#2a2e39] text-[#94a3b8] hover:text-white hover:border-[#434651]'
                      }`}
                    >
                      <CandlestickChart className="w-4 h-4 text-[#5b8def] shrink-0" />
                      <span>Свечи</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onChange({ ...value, seriesType: 'bars' })}
                      className={`flex items-center justify-center gap-2 px-3 py-2 rounded-[4px] border text-[12px] font-medium transition-colors cursor-pointer ${
                        value.seriesType === 'bars'
                          ? 'bg-[#2a2e39] border-[#2962ff] text-white'
                          : 'bg-[#181c26] border-[#2a2e39] text-[#94a3b8] hover:text-white hover:border-[#434651]'
                      }`}
                    >
                      <OhlcBarIcon className="w-4 h-4 text-[#5b8def] shrink-0" />
                      <span>Бары</span>
                    </button>
                  </div>
                </div>

                {value.seriesType === 'candles' ? (
                  <div className="space-y-3">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                      Свечи
                    </div>

                    {/* Body */}
                    <div className="flex items-center justify-between gap-3">
                      <TvCheckbox
                        label="Тело"
                        checked={value.candles.showBody}
                        onChange={(checked) => updateCandles({ showBody: checked })}
                      />
                      <div className="flex items-center gap-2">
                        <ColorSwatch
                          color={value.candles.bullBody}
                          label="Тело бычьей свечи"
                          disabled={!value.candles.showBody}
                          onChange={(c) => updateCandles({ bullBody: c })}
                        />
                        <ColorSwatch
                          color={value.candles.bearBody}
                          label="Тело медвежьей свечи"
                          disabled={!value.candles.showBody}
                          onChange={(c) => updateCandles({ bearBody: c })}
                        />
                      </div>
                    </div>

                    {/* Borders */}
                    <div className="flex items-center justify-between gap-3">
                      <TvCheckbox
                        label="Границы"
                        checked={value.candles.showBorders}
                        onChange={(checked) =>
                          updateCandles({ showBorders: checked })
                        }
                      />
                      <div className="flex items-center gap-2">
                        <ColorSwatch
                          color={value.candles.bullBorder}
                          label="Граница бычьей свечи"
                          disabled={!value.candles.showBorders}
                          onChange={(c) => updateCandles({ bullBorder: c })}
                        />
                        <ColorSwatch
                          color={value.candles.bearBorder}
                          label="Граница медвежьей свечи"
                          disabled={!value.candles.showBorders}
                          onChange={(c) => updateCandles({ bearBorder: c })}
                        />
                      </div>
                    </div>

                    {/* Wicks */}
                    <div className="flex items-center justify-between gap-3">
                      <TvCheckbox
                        label="Фитиль"
                        checked={value.candles.showWicks}
                        onChange={(checked) =>
                          updateCandles({ showWicks: checked })
                        }
                      />
                      <div className="flex items-center gap-2">
                        <ColorSwatch
                          color={value.candles.bullWick}
                          label="Фитиль бычьей свечи"
                          disabled={!value.candles.showWicks}
                          onChange={(c) => updateCandles({ bullWick: c })}
                        />
                        <ColorSwatch
                          color={value.candles.bearWick}
                          label="Фитиль медвежьей свечи"
                          disabled={!value.candles.showWicks}
                          onChange={(c) => updateCandles({ bearWick: c })}
                        />
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3">
                    <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                      Бары
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-[#d1d4dc]">Цвет вверх</span>
                      <ColorSwatch
                        color={value.bars.bullColor}
                        label="Бычий бар"
                        onChange={(c) => updateBars({ bullColor: c })}
                      />
                    </div>

                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[12px] text-[#d1d4dc]">Цвет вниз</span>
                      <ColorSwatch
                        color={value.bars.bearColor}
                        label="Медвежий бар"
                        onChange={(c) => updateBars({ bearColor: c })}
                      />
                    </div>

                    <TvCheckbox
                      label="Тонкие бары"
                      checked={value.bars.thinBars}
                      onChange={(checked) => updateBars({ thinBars: checked })}
                    />
                  </div>
                )}

                {/* Color Presets (apply to Candles & Bars) */}
                <div className="pt-2 border-t border-[#2a2e39] space-y-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    Быстрые палитры
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {TV_CANDLE_PRESETS.map((preset) => {
                      const activeBull =
                        value.seriesType === 'bars'
                          ? value.bars.bullColor
                          : value.candles.bullBody;
                      const activeBear =
                        value.seriesType === 'bars'
                          ? value.bars.bearColor
                          : value.candles.bearBody;
                      const active =
                        activeBull.toLowerCase() === preset.bull.toLowerCase() &&
                        activeBear.toLowerCase() === preset.bear.toLowerCase();
                      return (
                        <button
                          key={preset.name}
                          type="button"
                          onClick={() =>
                            onChange({
                              ...value,
                              candles: {
                                ...value.candles,
                                showBody: true,
                                showBorders: true,
                                showWicks: true,
                                bullBody: preset.bull,
                                bullBorder: preset.bull,
                                bullWick: preset.bull,
                                bearBody: preset.bear,
                                bearBorder: preset.bear,
                                bearWick: preset.bear,
                              },
                              bars: {
                                ...value.bars,
                                bullColor: preset.bull,
                                bearColor: preset.bear,
                              },
                            })
                          }
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[11px] transition-colors cursor-pointer ${
                            active
                              ? 'bg-[#2a2e39] border-[#2962ff] text-white'
                              : 'bg-[#181c26] border-[#2a2e39] text-[#b2b5be] hover:text-white hover:border-[#434651]'
                          }`}
                        >
                          <span className="flex items-center gap-0.5">
                            <span
                              className="w-2 h-3 rounded-[1px]"
                              style={{ backgroundColor: preset.bull }}
                            />
                            <span
                              className="w-2 h-3 rounded-[1px]"
                              style={{ backgroundColor: preset.bear }}
                            />
                          </span>
                          <span>{preset.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="pt-2 border-t border-[#2a2e39] space-y-2.5">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    Ценовые линии
                  </div>
                  <TvCheckbox
                    label="Линия последней цены"
                    checked={value.candles.showLastPriceLine}
                    onChange={(checked) =>
                      updateCandles({ showLastPriceLine: checked })
                    }
                  />
                </div>
              </>
            )}

            {tab === 'appearance' && (
              <>
                {/* App Background */}
                <div className="space-y-3 pb-3.5 border-b border-[#2a2e39]">
                  <div className="flex items-center justify-between">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                      Приложение
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        updateBackground({
                          type: value.appBackground.type,
                          color: value.appBackground.color,
                          gradientTop: value.appBackground.gradientTop,
                          gradientBottom: value.appBackground.gradientBottom,
                        })
                      }
                      className="text-[10.5px] text-[#5b8def] hover:text-blue-300 transition-colors cursor-pointer"
                    >
                      Копировать на график
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[#d1d4dc]">
                      Фон приложения
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={value.appBackground.type}
                        onChange={(e) =>
                          updateAppBackground({
                            type: e.target.value as BackgroundType,
                          })
                        }
                        className="bg-[#181c26] border border-[#363a45] focus:border-[#2962ff] outline-none rounded-[4px] px-2.5 py-1 text-[12px] text-[#e2e8f0] cursor-pointer"
                      >
                        <option value="solid">Сплошной</option>
                        <option value="gradient">Градиент</option>
                      </select>

                      {value.appBackground.type === 'solid' ? (
                        <ColorSwatch
                          color={value.appBackground.color}
                          label="Цвет фона приложения"
                          onChange={(c) => updateAppBackground({ color: c })}
                        />
                      ) : (
                        <>
                          <ColorSwatch
                            color={value.appBackground.gradientTop}
                            label="Верхний цвет градиента приложения"
                            onChange={(c) =>
                              updateAppBackground({ gradientTop: c })
                            }
                          />
                          <ColorSwatch
                            color={value.appBackground.gradientBottom}
                            label="Нижний цвет градиента приложения"
                            onChange={(c) =>
                              updateAppBackground({ gradientBottom: c })
                            }
                          />
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5">
                    {APP_BACKGROUND_PRESETS.map((preset) => {
                      const isMatch =
                        value.appBackground.type === preset.type &&
                        (preset.type === 'solid'
                          ? value.appBackground.color.toLowerCase() ===
                            preset.color.toLowerCase()
                          : value.appBackground.gradientTop.toLowerCase() ===
                              preset.gradientTop.toLowerCase() &&
                            value.appBackground.gradientBottom.toLowerCase() ===
                              preset.gradientBottom.toLowerCase());
                      return (
                        <button
                          key={preset.name}
                          type="button"
                          onClick={() =>
                            updateAppBackground({
                              type: preset.type,
                              color: preset.color,
                              gradientTop: preset.gradientTop,
                              gradientBottom: preset.gradientBottom,
                            })
                          }
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[11px] transition-colors cursor-pointer ${
                            isMatch
                              ? 'bg-[#2a2e39] border-[#2962ff] text-white'
                              : 'bg-[#181c26] border-[#2a2e39] text-[#b2b5be] hover:text-white hover:border-[#434651]'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-[2px] border border-white/20 shrink-0"
                            style={{
                              background:
                                preset.type === 'gradient'
                                  ? `linear-gradient(180deg, ${preset.gradientTop}, ${preset.gradientBottom})`
                                  : preset.color,
                            }}
                          />
                          <span>{preset.name}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Chart Background */}
                <div className="space-y-3">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    График
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[#d1d4dc]">Фон графика</span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={value.background.type}
                        onChange={(e) =>
                          updateBackground({
                            type: e.target.value as BackgroundType,
                          })
                        }
                        className="bg-[#181c26] border border-[#363a45] focus:border-[#2962ff] outline-none rounded-[4px] px-2.5 py-1 text-[12px] text-[#e2e8f0] cursor-pointer"
                      >
                        <option value="solid">Сплошной</option>
                        <option value="gradient">Градиент</option>
                      </select>

                      {value.background.type === 'solid' ? (
                        <ColorSwatch
                          color={value.background.color}
                          label="Цвет фона"
                          onChange={(c) => updateBackground({ color: c })}
                        />
                      ) : (
                        <>
                          <ColorSwatch
                            color={value.background.gradientTop}
                            label="Верхний цвет градиента"
                            onChange={(c) =>
                              updateBackground({ gradientTop: c })
                            }
                          />
                          <ColorSwatch
                            color={value.background.gradientBottom}
                            label="Нижний цвет градиента"
                            onChange={(c) =>
                              updateBackground({ gradientBottom: c })
                            }
                          />
                        </>
                      )}
                    </div>
                  </div>

                  {/* Background Themes */}
                  <div className="flex flex-wrap gap-1.5">
                    {TV_BACKGROUND_PRESETS.map((theme) => {
                      const isMatch =
                        value.background.type === theme.type &&
                        (theme.type === 'solid'
                          ? value.background.color.toLowerCase() ===
                            theme.color.toLowerCase()
                          : value.background.gradientTop.toLowerCase() ===
                              theme.gradientTop.toLowerCase() &&
                            value.background.gradientBottom.toLowerCase() ===
                              theme.gradientBottom.toLowerCase());
                      return (
                        <button
                          key={theme.name}
                          type="button"
                          onClick={() =>
                            onChange({
                              ...value,
                              background: {
                                type: theme.type,
                                color: theme.color,
                                gradientTop: theme.gradientTop,
                                gradientBottom: theme.gradientBottom,
                              },
                              grid: {
                                ...value.grid,
                                vertColor: theme.gridColor,
                                horzColor: theme.gridColor,
                              },
                              scales: {
                                textColor: theme.textColor,
                                lineColor: theme.lineColor,
                              },
                            })
                          }
                          className={`flex items-center gap-1.5 px-2.5 py-1 rounded-[4px] border text-[11px] transition-colors cursor-pointer ${
                            isMatch
                              ? 'bg-[#2a2e39] border-[#2962ff] text-white'
                              : 'bg-[#181c26] border-[#2a2e39] text-[#b2b5be] hover:text-white hover:border-[#434651]'
                          }`}
                        >
                          <span
                            className="w-3.5 h-3.5 rounded-[2px] border border-white/20 shrink-0"
                            style={{
                              background:
                                theme.type === 'gradient'
                                  ? `linear-gradient(180deg, ${theme.gradientTop}, ${theme.gradientBottom})`
                                  : theme.color,
                            }}
                          />
                          <span>{theme.name}</span>
                        </button>
                      );
                    })}
                  </div>

                  {/* Grid lines */}
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[12px] text-[#d1d4dc]">
                      Линии сетки
                    </span>
                    <div className="flex items-center gap-2 flex-wrap">
                      <select
                        value={value.grid.mode}
                        onChange={(e) =>
                          updateGrid({ mode: e.target.value as GridMode })
                        }
                        className="bg-[#181c26] border border-[#363a45] focus:border-[#2962ff] outline-none rounded-[4px] px-2.5 py-1 text-[12px] text-[#e2e8f0] cursor-pointer"
                      >
                        <option value="both">Верт. и гориз.</option>
                        <option value="vert">Только верт.</option>
                        <option value="horz">Только гориз.</option>
                        <option value="none">Нет</option>
                      </select>

                      {value.grid.mode !== 'none' && (
                        <>
                          {(value.grid.mode === 'both' ||
                            value.grid.mode === 'vert') && (
                            <ColorSwatch
                              color={value.grid.vertColor}
                              label="Цвет вертикальной сетки"
                              onChange={(c) => updateGrid({ vertColor: c })}
                            />
                          )}
                          {(value.grid.mode === 'both' ||
                            value.grid.mode === 'horz') && (
                            <ColorSwatch
                              color={value.grid.horzColor}
                              label="Цвет горизонтальной сетки"
                              onChange={(c) => updateGrid({ horzColor: c })}
                            />
                          )}
                        </>
                      )}
                    </div>
                  </div>

                  {value.grid.mode !== 'none' && (
                    <div className="flex items-center justify-between gap-3">
                      <span className="text-[11.5px] text-[#868993]">
                        Яркость сетки
                      </span>
                      <div className="flex items-center gap-2.5">
                        <input
                          type="range"
                          min={0}
                          max={100}
                          value={value.grid.horzOpacity}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            updateGrid({ horzOpacity: v, vertOpacity: v });
                          }}
                          className="w-28 h-1 bg-[#2a2e39] rounded-lg appearance-none cursor-pointer accent-[#2962ff]"
                        />
                        <span className="text-[11px] font-mono tabular-nums text-[#b2b5be] w-8 text-right">
                          {value.grid.horzOpacity}%
                        </span>
                      </div>
                    </div>
                  )}

                  {/* Crosshair */}
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[12px] text-[#d1d4dc]">
                      Перекрестие
                    </span>
                    <ColorSwatch
                      color={value.crosshair.color}
                      label="Цвет перекрестия"
                      onChange={(c) => onChange({ ...value, crosshair: { color: c } })}
                    />
                  </div>
                </div>

                {/* Scales */}
                <div className="pt-3 border-t border-[#2a2e39] space-y-3">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    Шкалы
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[12px] text-[#d1d4dc]">Текст шкал</span>
                    <ColorSwatch
                      color={value.scales.textColor}
                      label="Цвет текста шкал"
                      onChange={(c) => updateScales({ textColor: c })}
                    />
                  </div>

                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[12px] text-[#d1d4dc]">Линии шкал</span>
                    <ColorSwatch
                      color={value.scales.lineColor}
                      label="Цвет линий шкал"
                      onChange={(c) => updateScales({ lineColor: c })}
                    />
                  </div>
                </div>
              </>
            )}

            {tab === 'indicators' && (
              <>
                {/* Bulk highlight color controls */}
                <div className="space-y-3 pb-3.5 border-b border-[#2a2e39]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                      Подсветка в списке индикаторов
                    </span>
                    {Object.keys(indicatorHighlights).length > 0 && (
                      <button
                        type="button"
                        onClick={() => onChangeIndicatorHighlights({})}
                        className="text-[10.5px] text-[#5b8def] hover:text-blue-300 transition-colors cursor-pointer"
                      >
                        Сбросить цвета
                      </button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[#d1d4dc]">
                      Для выбранных сейчас
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {INDICATOR_HIGHLIGHT_PRESETS.slice(0, 6).map((c) => (
                        <button
                          key={`active-${c}`}
                          type="button"
                          onClick={() => applyHighlightToGroup(true, c)}
                          title={`Применить ${c} ко всем включённым`}
                          aria-label={`Цвет ${c} для выбранных`}
                          className="w-4 h-4 rounded-[3px] border border-white/20 hover:scale-110 transition-transform cursor-pointer"
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <ColorSwatch
                        color={DEFAULT_INDICATOR_HIGHLIGHT}
                        label="Свой цвет для выбранных"
                        onChange={(c) => applyHighlightToGroup(true, c)}
                      />
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[12px] text-[#d1d4dc]">
                      Для всех индикаторов
                    </span>
                    <div className="flex items-center gap-1.5 flex-wrap">
                      {INDICATOR_HIGHLIGHT_PRESETS.slice(0, 6).map((c) => (
                        <button
                          key={`all-${c}`}
                          type="button"
                          onClick={() => applyHighlightToGroup(false, c)}
                          title={`Применить ${c} ко всем`}
                          aria-label={`Цвет ${c} для всех`}
                          className="w-4 h-4 rounded-[3px] border border-white/20 hover:scale-110 transition-transform cursor-pointer"
                          style={{ backgroundColor: c }}
                        />
                      ))}
                      <ColorSwatch
                        color={DEFAULT_INDICATOR_HIGHLIGHT}
                        label="Свой цвет для всех"
                        onChange={(c) => applyHighlightToGroup(false, c)}
                      />
                    </div>
                  </div>
                </div>

                {/* Per-indicator highlight color list */}
                <div className="space-y-2">
                  <div className="text-[10.5px] font-semibold uppercase tracking-wider text-[#787b86]">
                    По каждому индикатору
                  </div>

                  <div className="space-y-1.5">
                    {INDICATOR_ITEMS.map((item) => {
                      const isActive = indicatorToggles[item.key];
                      const hlColor =
                        indicatorHighlights[item.key] || DEFAULT_INDICATOR_HIGHLIGHT;
                      const isCustom =
                        hlColor.toLowerCase() !== DEFAULT_INDICATOR_HIGHLIGHT;

                      return (
                        <div
                          key={item.key}
                          style={
                            isActive
                              ? {
                                  backgroundColor: hexToRgba(hlColor, 0.14),
                                  borderColor: hexToRgba(hlColor, 0.38),
                                  borderLeftColor: hlColor,
                                }
                              : undefined
                          }
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-[4px] border border-l-[3px] transition-colors ${
                            isActive
                              ? ''
                              : 'bg-[#181c26] border-[#2a2e39] border-l-[#2a2e39]'
                          }`}
                        >
                          <div className="flex items-center gap-2 min-w-0">
                            <span className="text-[12px] text-[#e2e8f0] truncate">
                              {item.label}
                            </span>
                            {isActive && (
                              <span
                                className="text-[9.5px] px-1.5 py-0.5 rounded-[3px] font-medium shrink-0"
                                style={{
                                  backgroundColor: hexToRgba(hlColor, 0.22),
                                  color: '#f8fafc',
                                }}
                              >
                                Вкл
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1.5 shrink-0">
                            <div className="hidden sm:flex items-center gap-1">
                              {INDICATOR_HIGHLIGHT_PRESETS.slice(0, 5).map((c) => {
                                const selected =
                                  hlColor.toLowerCase() === c.toLowerCase();
                                return (
                                  <button
                                    key={c}
                                    type="button"
                                    onClick={() => setOneIndicatorHighlight(item.key, c)}
                                    aria-label={`${item.label}: ${c}`}
                                    className={`w-3.5 h-3.5 rounded-[2px] border transition-transform cursor-pointer ${
                                      selected
                                        ? 'border-white scale-110'
                                        : 'border-white/15 hover:scale-105'
                                    }`}
                                    style={{ backgroundColor: c }}
                                  />
                                );
                              })}
                            </div>

                            <ColorSwatch
                              color={hlColor}
                              label={`Цвет подсветки: ${item.label}`}
                              onChange={(c) => setOneIndicatorHighlight(item.key, c)}
                            />

                            {isCustom && (
                              <button
                                type="button"
                                onClick={() => setOneIndicatorHighlight(item.key, null)}
                                title="Сбросить цвет"
                                aria-label={`Сбросить цвет ${item.label}`}
                                className="p-1 text-[#868993] hover:text-white cursor-pointer"
                              >
                                <RotateCcw className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Footer */}
        <div className="flex items-center justify-between gap-2 px-5 py-3 border-t border-[#2a2e39] bg-[#181c26]">
          <button
            type="button"
            onClick={handleReset}
            className="flex items-center gap-1.5 px-3 py-1.5 text-[12px] font-medium bg-[#222631] hover:bg-[#2a2e39] border border-[#363a45] rounded-[4px] text-[#b2b5be] hover:text-white transition-colors cursor-pointer"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>По умолчанию</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleCancel}
              className="px-4 py-1.5 text-[12px] font-medium bg-[#222631] hover:bg-[#2a2e39] border border-[#363a45] rounded-[4px] text-[#d1d4dc] transition-colors cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-5 py-1.5 text-[12px] font-medium bg-[#2962ff] hover:bg-[#1e53e5] rounded-[4px] text-white transition-colors cursor-pointer"
            >
              ОК
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
