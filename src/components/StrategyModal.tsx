import React from 'react';
import { ExternalLink, GripHorizontal, X } from 'lucide-react';
import type { POIFilterOptions } from '../types/market.ts';
import { useDraggableModal } from '../lib/useDraggableModal.ts';

interface StrategyModalProps {
  open: boolean;
  onClose: () => void;
  filters: POIFilterOptions;
  onChangeFilters: (next: POIFilterOptions) => void;
}

const PDF_ASSET_URL = '/assets/aistudio/__________________________________________d624f540.pdf';

export const StrategyModal: React.FC<StrategyModalProps> = ({
  open,
  onClose,
  filters,
  onChangeFilters,
}) => {
  const { dialogRef, dragging, handleHeaderPointerDown, dialogStyle } =
    useDraggableModal(open);

  if (!open) return null;

  const toggle = (key: keyof POIFilterOptions) => {
    onChangeFilters({ ...filters, [key]: !filters[key] });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-labelledby="strategy-modal-title"
    >
      <div
        ref={dialogRef}
        style={dialogStyle}
        className="w-full max-w-2xl max-h-[88vh] flex flex-col bg-terminal-panel border border-terminal-border rounded-lg overflow-hidden shadow-2xl"
      >
        {/* Header (Draggable) */}
        <div
          onPointerDown={handleHeaderPointerDown}
          title="Перетащите, чтобы переместить окно"
          className={`flex items-center justify-between px-5 py-3.5 border-b border-terminal-border select-none ${
            dragging ? 'cursor-grabbing' : 'cursor-grab'
          }`}
        >
          <div className="flex items-center gap-2">
            <GripHorizontal className="w-4 h-4 text-[#64748b] shrink-0" />
            <h2 id="strategy-modal-title" className="text-sm font-semibold text-white">
              Алгоритм зон интереса (POI) и фильтры
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 text-[#94a3b8] hover:text-white rounded cursor-pointer"
            aria-label="Закрыть окно"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto terminal-scroll p-5 space-y-5 text-xs leading-relaxed">
          {/* Interactive Strategy Filters */}
          <div className="space-y-2.5">
            <div className="text-xs font-semibold text-[#e6edf3]">Фильтры разметки на графике</div>
            <div className="grid sm:grid-cols-2 gap-2">
              {([
                ['freshOnly', 'Только свежие зоны (Unmitigated)'],
                ['requireFVG', 'Требовать имбаланс (FVG)'],
                ['requireStructureBreak', 'Требовать слом (BOS / CHoCH)'],
                ['trimLongWicks', 'Подрезать длинные тени OB'],
                ['showOB', 'Показывать Order Block (OB)'],
                ['showSD', 'Показывать проторговку (S/D)'],
              ] as const).map(([key, label]) => (
                <label
                  key={key}
                  className="flex items-center gap-2.5 px-3 py-2 rounded-md bg-terminal-bg border border-terminal-border hover:border-blue-500/40 cursor-pointer transition-colors select-none"
                >
                  <input
                    type="checkbox"
                    checked={filters[key]}
                    onChange={() => toggle(key)}
                    className="accent-blue-500 w-3.5 h-3.5 rounded cursor-pointer"
                  />
                  <span className="text-[#cbd5e1]">{label}</span>
                </label>
              ))}
            </div>
          </div>

          <div className="border-t border-terminal-border" />

          {/* 4-Step Methodology Summary from User's PDF */}
          <div className="space-y-3.5 text-[#94a3b8]">
            <div className="flex items-center justify-between gap-2">
              <div className="text-xs font-semibold text-[#e6edf3]">
                Методология из приложенного документа
              </div>
              <a
                href={PDF_ASSET_URL}
                target="_blank"
                rel="noreferrer"
                className="flex items-center gap-1 text-[11px] text-blue-400 hover:text-blue-300"
              >
                <span>Открыть PDF</span>
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-[#e6edf3]">1. Поиск импульса и слома структуры</div>
              <p>
                Истинная зона интереса предшествует резкому выходу цены (крупным направленным свечам) и
                обязана ломать рыночную структуру (<span className="text-[#e6edf3]">BOS / CHoCH</span>)
                или обновлять значимый экстремум.
              </p>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-[#e6edf3]">2. Определение границ зоны</div>
              <p>
                Выделяется либо <span className="text-[#e6edf3]">Order Block</span> (последняя
                противоположная свеча перед импульсом; при длинной тени граница подрезается ближе к телу),
                либо проторговка <span className="text-[#e6edf3]">Supply / Demand</span> (1–3 узкие свечи
                от проксимальной до дистальной границы). Наличие{' '}
                <span className="text-[#e6edf3]">FVG</span> (имбаланса) подтверждает крупный объём.
              </p>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-[#e6edf3]">3. Фильтрация через ликвидность</div>
              <p>
                Усиливающие признаки: снятие стопов перед импульсом (
                <span className="text-[#e6edf3]">Sweep</span>), полочка побуждения перед зоной (
                <span className="text-[#e6edf3]">Inducement · EQH/EQL</span>) и свежесть зоны (
                <span className="text-[#e6edf3]">Unmitigated</span> — без повторного теста).
              </p>
            </div>

            <div className="space-y-1">
              <div className="font-semibold text-[#e6edf3]">4. Синхронизация таймфреймов</div>
              <p>
                Старшие зоны (4ч / 1ч) размечаются по контексту тренда: покупки в нижней половине
                импульса (<span className="text-emerald-400">Discount</span>), продажи в верхней (
                <span className="text-red-400">Premium</span>). На младшем ТФ (15м / 5м) вход ищут
                после подтверждения слома структуры при касании старшей POI.
              </p>
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-terminal-border flex items-center justify-end bg-terminal-bg">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 text-xs font-medium bg-blue-600 hover:bg-blue-500 text-white rounded-md cursor-pointer transition-colors"
          >
            Применить и закрыть
          </button>
        </div>
      </div>
    </div>
  );
};
