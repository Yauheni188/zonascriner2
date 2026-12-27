import React, { useEffect, useState } from 'react';
import { Check, GripHorizontal, X } from 'lucide-react';
import {
  sanitizeLiquidationSettings,
  type LiquidationSettings,
} from '../lib/indicatorSettings.ts';
import { useDraggableModal } from '../lib/useDraggableModal.ts';

interface LiquidationSettingsModalProps {
  open: boolean;
  settings: LiquidationSettings;
  onClose: () => void;
  onApply: (next: LiquidationSettings, applyToAll: boolean) => void;
}

const GreenCheckbox: React.FC<{
  label: string;
  checked: boolean;
  onChange: (next: boolean) => void;
}> = ({ label, checked, onChange }) => (
  <button
    type="button"
    role="checkbox"
    aria-checked={checked}
    onClick={() => onChange(!checked)}
    className="flex items-center gap-2 text-[12px] text-[#e2e8f0] hover:text-white cursor-pointer select-none text-left py-0.5 transition-colors"
  >
    <span
      className={`w-[15px] h-[15px] rounded-[2px] flex items-center justify-center border shrink-0 transition-colors ${
        checked
          ? 'bg-[#16a34a] border-[#22c55e]/70 text-[#052e16]'
          : 'bg-[#0d0f13] border-[#3a414e] text-transparent'
      }`}
    >
      <Check className="w-3 h-3" strokeWidth={3} />
    </span>
    <span className="leading-none">{label}</span>
  </button>
);

export const LiquidationSettingsModal: React.FC<LiquidationSettingsModalProps> = ({
  open,
  settings,
  onClose,
  onApply,
}) => {
  const [maxLevelsInput, setMaxLevelsInput] = useState(String(settings.maxLevels));
  const [minVolumeInput, setMinVolumeInput] = useState(String(settings.minVolumeUsd));
  const [historyOpacityInput, setHistoryOpacityInput] = useState(
    String(settings.historyOpacity)
  );
  const [leverages, setLeverages] = useState(settings.leverages);
  const [showHistorical, setShowHistorical] = useState(settings.showHistorical);
  const [showTooltip, setShowTooltip] = useState(settings.showTooltip);
  const { dialogRef, dragging, handleHeaderPointerDown, dialogStyle } =
    useDraggableModal(open);

  useEffect(() => {
    if (!open) return;
    setMaxLevelsInput(String(settings.maxLevels));
    setMinVolumeInput(String(settings.minVolumeUsd));
    setHistoryOpacityInput(String(settings.historyOpacity));
    setLeverages({ ...settings.leverages });
    setShowHistorical(settings.showHistorical);
    setShowTooltip(settings.showTooltip);
  }, [open, settings]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const buildNext = (): LiquidationSettings =>
    sanitizeLiquidationSettings({
      maxLevels: Number(maxLevelsInput),
      minVolumeUsd: Number(minVolumeInput),
      historyOpacity: Number(historyOpacityInput),
      leverages,
      showHistorical,
      showTooltip,
      showLiveMarkers: settings.showLiveMarkers,
    });

  const handleSubmit = (applyToAll: boolean) => {
    onApply(buildNext(), applyToAll);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        style={dialogStyle}
        role="dialog"
        aria-modal="true"
        aria-label="Binance PERP Liquidations"
        data-force-dark="true"
        className="w-full max-w-[492px] bg-[#14171c] border border-[#2b313c] rounded-[3px] shadow-2xl text-[#e2e8f0]"
      >
        {/* Header (Draggable) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          title="Перетащите, чтобы переместить окно"
          className={`flex items-center justify-between px-4 py-2.5 border-b border-[#252a34] select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <GripHorizontal className="w-3.5 h-3.5 text-[#64748b] shrink-0" />
            <h2 className="text-[13px] font-medium text-[#e6edf3]">
              Binance PERP Liquidations
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Закрыть"
            className="w-7 h-7 flex items-center justify-center bg-[#232730] hover:bg-[#2f3541] border border-[#343a46] rounded-[2px] text-[#cbd5e1] hover:text-white transition-colors cursor-pointer"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>

        {/* Body */}
        <div className="px-4 py-4 space-y-3.5">
          {/* Numeric inputs grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5 gap-y-3">
            <label className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-[#d1d5db]">Максимум уровней</span>
              <input
                type="number"
                min={1}
                max={1000}
                step={1}
                value={maxLevelsInput}
                onChange={(e) => setMaxLevelsInput(e.target.value)}
                className="w-[104px] bg-[#0d0f13] border border-[#2d333d] focus:border-[#4b5563] outline-none rounded-[2px] px-2.5 py-1.5 text-[12px] font-mono tabular-nums text-[#e6edf3]"
              />
            </label>

            <label className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-[#d1d5db] leading-tight">
                Минимальный объём, USDT
              </span>
              <input
                type="number"
                min={0}
                step={1000}
                value={minVolumeInput}
                onChange={(e) => setMinVolumeInput(e.target.value)}
                className="w-[104px] bg-[#0d0f13] border border-[#2d333d] focus:border-[#4b5563] outline-none rounded-[2px] px-2.5 py-1.5 text-[12px] font-mono tabular-nums text-[#e6edf3]"
              />
            </label>

            <label className="flex items-center justify-between gap-3">
              <span className="text-[12px] text-[#d1d5db]">Прозрачность истории</span>
              <input
                type="number"
                min={0}
                max={100}
                step={1}
                value={historyOpacityInput}
                onChange={(e) => setHistoryOpacityInput(e.target.value)}
                className="w-[104px] bg-[#0d0f13] border border-[#2d333d] focus:border-[#4b5563] outline-none rounded-[2px] px-2.5 py-1.5 text-[12px] font-mono tabular-nums text-[#e6edf3]"
              />
            </label>
          </div>

          {/* Leverages 2x2 checkboxes */}
          <div className="grid grid-cols-2 gap-x-5 gap-y-2 pt-0.5 max-w-[340px]">
            <GreenCheckbox
              label="x5"
              checked={leverages.x5}
              onChange={(checked) => setLeverages((prev) => ({ ...prev, x5: checked }))}
            />
            <GreenCheckbox
              label="x10"
              checked={leverages.x10}
              onChange={(checked) => setLeverages((prev) => ({ ...prev, x10: checked }))}
            />
            <GreenCheckbox
              label="x25"
              checked={leverages.x25}
              onChange={(checked) => setLeverages((prev) => ({ ...prev, x25: checked }))}
            />
            <GreenCheckbox
              label="x50"
              checked={leverages.x50}
              onChange={(checked) => setLeverages((prev) => ({ ...prev, x50: checked }))}
            />
          </div>

          {/* Additional toggles */}
          <div className="space-y-2 pt-0.5">
            <GreenCheckbox
              label="Исторические уровни"
              checked={showHistorical}
              onChange={setShowHistorical}
            />
            <GreenCheckbox
              label="Подсказка при наведении"
              checked={showTooltip}
              onChange={setShowTooltip}
            />
          </div>

          {/* Footer actions */}
          <div className="flex items-center justify-end gap-2 pt-2">
            <button
              type="button"
              onClick={() => handleSubmit(true)}
              className="px-3 py-1.5 text-[12px] font-medium bg-[#2b303a] hover:bg-[#383f4d] border border-[#3a414e] rounded-[2px] text-[#e2e8f0] transition-colors cursor-pointer"
            >
              Применить ко всем
            </button>
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 text-[12px] font-medium bg-[#2b303a] hover:bg-[#383f4d] border border-[#3a414e] rounded-[2px] text-[#e2e8f0] transition-colors cursor-pointer"
            >
              Отмена
            </button>
            <button
              type="button"
              onClick={() => handleSubmit(false)}
              className="px-3.5 py-1.5 text-[12px] font-medium bg-[#0a5c3a] hover:bg-[#0c7449] border border-[#15803d]/60 rounded-[2px] text-[#f0fdf4] transition-colors cursor-pointer"
            >
              Применить
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
