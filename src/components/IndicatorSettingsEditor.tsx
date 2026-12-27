import React from 'react';
import { ArrowLeft, RotateCcw } from 'lucide-react';
import type { IndicatorToggles, POIFilterOptions } from '../types/market.ts';
import {
  CVD_COLOR_PRESETS,
  type IndicatorSettings,
} from '../lib/indicatorSettings.ts';

interface IndicatorSettingsEditorProps {
  indicatorKey: keyof IndicatorToggles;
  label: string;
  settings: IndicatorSettings;
  poiFilters: POIFilterOptions;
  onUpdateSection: <K extends keyof IndicatorSettings>(
    section: K,
    patch: Partial<IndicatorSettings[K]>
  ) => void;
  onUpdatePoiFilters: (patch: Partial<POIFilterOptions>) => void;
  onResetIndicator: (key: keyof IndicatorToggles) => void;
  onBack: () => void;
}

const ToggleRow: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    onClick={() => onChange(!checked)}
    className="w-full flex items-center justify-between gap-2 px-1 py-1 text-[11px] text-[#cbd5e1] hover:text-white transition-colors cursor-pointer"
  >
    <span className="truncate">{label}</span>
    <span
      className={`relative w-7 h-4 rounded-full transition-colors shrink-0 ${
        checked ? 'bg-blue-600' : 'bg-[#253144]'
      }`}
    >
      <span
        className={`absolute top-0.5 w-3 h-3 rounded-full bg-white transition-all ${
          checked ? 'left-3.5' : 'left-0.5'
        }`}
      />
    </span>
  </button>
);

const SliderRow: React.FC<{
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  formatValue?: (v: number) => string;
  onChange: (val: number) => void;
}> = ({ label, value, min, max, step = 1, suffix = '', formatValue, onChange }) => (
  <div className="px-1 py-1 space-y-1">
    <div className="flex items-center justify-between text-[11px]">
      <span className="text-[#94a3b8]">{label}</span>
      <span className="font-mono tabular-nums text-[#e6edf3]">
        {formatValue ? formatValue(value) : `${value}${suffix}`}
      </span>
    </div>
    <input
      type="range"
      min={min}
      max={max}
      step={step}
      value={value}
      onChange={(e) => onChange(Number(e.target.value))}
      className="w-full h-1 bg-terminal-border rounded-lg appearance-none cursor-pointer accent-blue-500"
    />
  </div>
);

export const IndicatorSettingsEditor: React.FC<IndicatorSettingsEditorProps> = ({
  indicatorKey,
  label,
  settings,
  poiFilters,
  onUpdateSection,
  onUpdatePoiFilters,
  onResetIndicator,
  onBack,
}) => {
  return (
    <div className="space-y-2">
      {/* Header */}
      <div className="flex items-center justify-between gap-2 px-1 pb-1.5 border-b border-terminal-border">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 text-[11px] font-semibold text-[#e6edf3] hover:text-blue-300 cursor-pointer transition-colors min-w-0"
        >
          <ArrowLeft className="w-3.5 h-3.5 shrink-0 text-[#94a3b8]" />
          <span className="truncate">{label}</span>
        </button>
        <button
          type="button"
          onClick={() => onResetIndicator(indicatorKey)}
          title="Сбросить настройки"
          className="flex items-center gap-1 text-[10.5px] text-[#94a3b8] hover:text-white cursor-pointer transition-colors shrink-0"
        >
          <RotateCcw className="w-3 h-3" />
          <span>Сброс</span>
        </button>
      </div>

      {/* Indicator-specific controls */}
      <div className="space-y-1 max-h-[320px] overflow-y-auto terminal-scroll pr-0.5">
        {indicatorKey === 'poi' && (
          <>
            <ToggleRow
              label="Только свежие (Unmitigated)"
              checked={poiFilters.freshOnly}
              onChange={(v) => onUpdatePoiFilters({ freshOnly: v })}
            />
            <ToggleRow
              label="Order Blocks (OB)"
              checked={poiFilters.showOB}
              onChange={(v) => onUpdatePoiFilters({ showOB: v })}
            />
            <ToggleRow
              label="Supply / Demand"
              checked={poiFilters.showSD}
              onChange={(v) => onUpdatePoiFilters({ showSD: v })}
            />
            <ToggleRow
              label="Требовать имбаланс (FVG)"
              checked={poiFilters.requireFVG}
              onChange={(v) => onUpdatePoiFilters({ requireFVG: v })}
            />
            <ToggleRow
              label="Требовать слом (BOS/CHoCH)"
              checked={poiFilters.requireStructureBreak}
              onChange={(v) => onUpdatePoiFilters({ requireStructureBreak: v })}
            />
            <ToggleRow
              label="Подрезать длинные тени"
              checked={poiFilters.trimLongWicks}
              onChange={(v) => onUpdatePoiFilters({ trimLongWicks: v })}
            />
            <ToggleRow
              label="Подписи на графике"
              checked={settings.poi.showLabels}
              onChange={(v) => onUpdateSection('poi', { showLabels: v })}
            />
            <SliderRow
              label="Макс. зон на графике"
              value={settings.poi.maxZones}
              min={2}
              max={24}
              onChange={(v) => onUpdateSection('poi', { maxZones: v })}
            />
            <SliderRow
              label="Прозрачность заливки"
              value={settings.poi.opacity}
              min={5}
              max={55}
              suffix="%"
              onChange={(v) => onUpdateSection('poi', { opacity: v })}
            />
          </>
        )}

        {indicatorKey === 'mtf' && (
          <>
            <SliderRow
              label="Макс. зон старшего ТФ"
              value={settings.mtf.maxZones}
              min={1}
              max={12}
              onChange={(v) => onUpdateSection('mtf', { maxZones: v })}
            />
            <SliderRow
              label="Прозрачность заливки"
              value={settings.mtf.opacity}
              min={4}
              max={40}
              suffix="%"
              onChange={(v) => onUpdateSection('mtf', { opacity: v })}
            />
            <ToggleRow
              label="Подписи зон"
              checked={settings.mtf.showLabels}
              onChange={(v) => onUpdateSection('mtf', { showLabels: v })}
            />
          </>
        )}

        {indicatorKey === 'fvg' && (
          <>
            <ToggleRow
              label="Только незаполненные"
              checked={settings.fvg.freshOnly}
              onChange={(v) => onUpdateSection('fvg', { freshOnly: v })}
            />
            <ToggleRow
              label="Подписи FVG"
              checked={settings.fvg.showLabels}
              onChange={(v) => onUpdateSection('fvg', { showLabels: v })}
            />
            <SliderRow
              label="Мин. размер гэпа"
              value={settings.fvg.minSizePct}
              min={0}
              max={1}
              step={0.05}
              formatValue={(v) => `${v.toFixed(2)}%`}
              onChange={(v) => onUpdateSection('fvg', { minSizePct: v })}
            />
            <SliderRow
              label="Макс. FVG на графике"
              value={settings.fvg.maxZones}
              min={4}
              max={40}
              onChange={(v) => onUpdateSection('fvg', { maxZones: v })}
            />
            <SliderRow
              label="Прозрачность заливки"
              value={settings.fvg.opacity}
              min={4}
              max={45}
              suffix="%"
              onChange={(v) => onUpdateSection('fvg', { opacity: v })}
            />
          </>
        )}

        {indicatorKey === 'structure' && (
          <>
            <ToggleRow
              label="Показывать BOS"
              checked={settings.structure.showBOS}
              onChange={(v) => onUpdateSection('structure', { showBOS: v })}
            />
            <ToggleRow
              label="Показывать CHoCH"
              checked={settings.structure.showCHoCH}
              onChange={(v) => onUpdateSection('structure', { showCHoCH: v })}
            />
            <ToggleRow
              label="Подписи уровней"
              checked={settings.structure.showLabels}
              onChange={(v) => onUpdateSection('structure', { showLabels: v })}
            />
            <SliderRow
              label="Макс. сломов"
              value={settings.structure.maxBreaks}
              min={4}
              max={30}
              onChange={(v) => onUpdateSection('structure', { maxBreaks: v })}
            />
            <SliderRow
              label="Толщина линий"
              value={settings.structure.lineWidth}
              min={1}
              max={3}
              step={0.5}
              formatValue={(v) => `${v.toFixed(1)} px`}
              onChange={(v) => onUpdateSection('structure', { lineWidth: v })}
            />
          </>
        )}

        {indicatorKey === 'sweepsAndIdm' && (
          <>
            <ToggleRow
              label="Снятия ликвидности (Sweep)"
              checked={settings.sweepsAndIdm.showSweeps}
              onChange={(v) => onUpdateSection('sweepsAndIdm', { showSweeps: v })}
            />
            <ToggleRow
              label="Полки IDM (EQH/EQL)"
              checked={settings.sweepsAndIdm.showIDM}
              onChange={(v) => onUpdateSection('sweepsAndIdm', { showIDM: v })}
            />
            <ToggleRow
              label="Только неснятые IDM"
              checked={settings.sweepsAndIdm.freshOnly}
              onChange={(v) => onUpdateSection('sweepsAndIdm', { freshOnly: v })}
            />
            <ToggleRow
              label="Подписи на графике"
              checked={settings.sweepsAndIdm.showLabels}
              onChange={(v) => onUpdateSection('sweepsAndIdm', { showLabels: v })}
            />
          </>
        )}

        {indicatorKey === 'premiumDiscount' && (
          <>
            <SliderRow
              label="Прозрачность зон"
              value={settings.premiumDiscount.opacity}
              min={1}
              max={20}
              suffix="%"
              onChange={(v) => onUpdateSection('premiumDiscount', { opacity: v })}
            />
            <ToggleRow
              label="Линия Equilibrium 50%"
              checked={settings.premiumDiscount.showEquilibrium}
              onChange={(v) =>
                onUpdateSection('premiumDiscount', { showEquilibrium: v })
              }
            />
            <ToggleRow
              label="Подпись 50%"
              checked={settings.premiumDiscount.showLabels}
              onChange={(v) => onUpdateSection('premiumDiscount', { showLabels: v })}
            />
          </>
        )}

        {indicatorKey === 'orderbookHeatmap' && (
          <>
            <SliderRow
              label="Мин. сила стен"
              value={settings.orderbookHeatmap.minIntensity}
              min={5}
              max={70}
              suffix="%"
              onChange={(v) =>
                onUpdateSection('orderbookHeatmap', { minIntensity: v })
              }
            />
            <SliderRow
              label="Прозрачность"
              value={settings.orderbookHeatmap.opacity}
              min={10}
              max={85}
              suffix="%"
              onChange={(v) => onUpdateSection('orderbookHeatmap', { opacity: v })}
            />
            <SliderRow
              label="Ширина баров справа"
              value={settings.orderbookHeatmap.barWidthPct}
              min={8}
              max={42}
              suffix="%"
              onChange={(v) =>
                onUpdateSection('orderbookHeatmap', { barWidthPct: v })
              }
            />
            <ToggleRow
              label="Подписи сумм ($)"
              checked={settings.orderbookHeatmap.showLabels}
              onChange={(v) =>
                onUpdateSection('orderbookHeatmap', { showLabels: v })
              }
            />
            <ToggleRow
              label="Лупа объёма ($)"
              checked={settings.orderbookHeatmap.showLoupe}
              onChange={(v) =>
                onUpdateSection('orderbookHeatmap', { showLoupe: v })
              }
            />
            <ToggleRow
              label="Тепловой след на графике"
              checked={settings.orderbookHeatmap.showTrail}
              onChange={(v) =>
                onUpdateSection('orderbookHeatmap', { showTrail: v })
              }
            />
          </>
        )}

        {indicatorKey === 'liquidityHeatmap' && (
          <>
            <SliderRow
              label="Детализация (уровней)"
              value={settings.liquidityHeatmap.bins}
              min={24}
              max={96}
              step={4}
              onChange={(v) => onUpdateSection('liquidityHeatmap', { bins: v })}
            />
            <SliderRow
              label="Глубина (свечей)"
              value={settings.liquidityHeatmap.lookback}
              min={60}
              max={320}
              step={20}
              onChange={(v) => onUpdateSection('liquidityHeatmap', { lookback: v })}
            />
            <SliderRow
              label="Порог фильтра"
              value={settings.liquidityHeatmap.minIntensity}
              min={5}
              max={60}
              suffix="%"
              onChange={(v) =>
                onUpdateSection('liquidityHeatmap', { minIntensity: v })
              }
            />
            <SliderRow
              label="Яркость карты"
              value={settings.liquidityHeatmap.opacity}
              min={25}
              max={130}
              step={5}
              suffix="%"
              onChange={(v) => onUpdateSection('liquidityHeatmap', { opacity: v })}
            />
            <ToggleRow
              label="Снятая ликвидность"
              checked={settings.liquidityHeatmap.showSwept}
              onChange={(v) =>
                onUpdateSection('liquidityHeatmap', { showSwept: v })
              }
            />
            <ToggleRow
              label="Живой след стакана"
              checked={settings.liquidityHeatmap.showBookTrail}
              onChange={(v) =>
                onUpdateSection('liquidityHeatmap', { showBookTrail: v })
              }
            />
            <ToggleRow
              label="Шкала интенсивности"
              checked={settings.liquidityHeatmap.showScale}
              onChange={(v) =>
                onUpdateSection('liquidityHeatmap', { showScale: v })
              }
            />
          </>
        )}

        {indicatorKey === 'liquidations' && (
          <div className="px-1 py-1.5 space-y-2 text-[11px] text-[#94a3b8]">
            <div>
              Активные плечи:{' '}
              <span className="font-mono text-[#e6edf3]">
                {(['x5', 'x10', 'x25', 'x50'] as const)
                  .filter((k) => settings.liquidations.leverages[k])
                  .join(', ') || 'нет'}
              </span>
            </div>
            <div>
              Макс. уровней:{' '}
              <span className="font-mono text-[#e6edf3]">
                {settings.liquidations.maxLevels}
              </span>
            </div>
            <div>
              Мин. объём:{' '}
              <span className="font-mono text-[#e6edf3]">
                {settings.liquidations.minVolumeUsd} USDT
              </span>
            </div>
          </div>
        )}

        {indicatorKey === 'volume' && (
          <>
            <SliderRow
              label="Высота баров"
              value={settings.volume.heightPct}
              min={10}
              max={38}
              suffix="%"
              onChange={(v) => onUpdateSection('volume', { heightPct: v })}
            />
            <SliderRow
              label="Прозрачность"
              value={settings.volume.opacity}
              min={10}
              max={90}
              suffix="%"
              onChange={(v) => onUpdateSection('volume', { opacity: v })}
            />
            <ToggleRow
              label="Скользящая средняя (MA)"
              checked={settings.volume.showMA}
              onChange={(v) => onUpdateSection('volume', { showMA: v })}
            />
            {settings.volume.showMA && (
              <SliderRow
                label="Период MA"
                value={settings.volume.maLength}
                min={5}
                max={60}
                onChange={(v) => onUpdateSection('volume', { maLength: v })}
              />
            )}
          </>
        )}

        {indicatorKey === 'cvd' && (
          <>
            <SliderRow
              label="Высота панели CVD"
              value={settings.cvd.paneHeightPct}
              min={12}
              max={32}
              suffix="%"
              onChange={(v) => onUpdateSection('cvd', { paneHeightPct: v })}
            />
            <SliderRow
              label="Толщина линии"
              value={settings.cvd.lineWidth}
              min={1}
              max={3}
              step={0.2}
              formatValue={(v) => `${v.toFixed(1)} px`}
              onChange={(v) => onUpdateSection('cvd', { lineWidth: v })}
            />
            <ToggleRow
              label="Столбики дельты (Δ)"
              checked={settings.cvd.showDeltaBars}
              onChange={(v) => onUpdateSection('cvd', { showDeltaBars: v })}
            />
            <ToggleRow
              label="Нулевая линия"
              checked={settings.cvd.showZeroLine}
              onChange={(v) => onUpdateSection('cvd', { showZeroLine: v })}
            />
            <div className="px-1 py-1 space-y-1.5">
              <div className="text-[11px] text-[#94a3b8]">Цвет линии</div>
              <div className="flex items-center gap-1.5">
                {CVD_COLOR_PRESETS.map((c) => {
                  const selected = settings.cvd.color.toLowerCase() === c.toLowerCase();
                  return (
                    <button
                      key={c}
                      type="button"
                      onClick={() => onUpdateSection('cvd', { color: c })}
                      aria-label={`Цвет ${c}`}
                      className={`w-5 h-5 rounded-sm border transition-transform cursor-pointer ${
                        selected ? 'border-white scale-110' : 'border-[#334155] hover:scale-105'
                      }`}
                      style={{ backgroundColor: c }}
                    />
                  );
                })}
                <input
                  type="color"
                  value={settings.cvd.color}
                  onChange={(e) => onUpdateSection('cvd', { color: e.target.value })}
                  aria-label="Свой цвет CVD"
                  className="w-5 h-5 p-0 bg-transparent border border-[#334155] rounded-sm cursor-pointer"
                />
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
};
