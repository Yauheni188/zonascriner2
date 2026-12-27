import React, { useEffect, useRef, useState } from 'react';
import {
  MousePointer2,
  TrendingUp,
  Minus,
  ArrowRightToLine,
  MoveUpRight,
  Square,
  Ruler,
  ArrowUpRight,
  ArrowDownRight,
  BarChartHorizontal,
  Pencil,
  Magnet,
  Trash2,
  ChevronLeft,
  ChevronRight,
  Lock,
  Unlock,
} from 'lucide-react';
import {
  DRAWING_COLOR_PRESETS,
  DRAWING_WIDTH_OPTIONS,
  type ChartDrawing,
  type DrawableTool,
  type DrawingTool,
  type DrawingToolStyle,
} from '../lib/drawings.ts';

interface DrawingToolbarProps {
  activeTool: DrawingTool;
  onSelectTool: (tool: DrawingTool) => void;
  toolStyles: Record<DrawableTool, DrawingToolStyle>;
  onUpdateToolStyle: (tool: DrawableTool, patch: Partial<DrawingToolStyle>) => void;
  symbolDrawings: ChartDrawing[];
  onToggleDrawingLock: (id: string) => void;
  onSetToolLockAll: (tool: DrawableTool, locked: boolean) => void;
  onSelectDrawing: (id: string) => void;
  magnet: boolean;
  onToggleMagnet: () => void;
  unlockedCount: number;
  lockedCount: number;
  onClearAll: () => void;
  onCollapse: () => void;
}

interface ToolItem {
  id: DrawingTool;
  label: string;
  icon: React.FC<{ className?: string }>;
  accent?: 'long' | 'short';
}

const TOOL_ITEMS: ToolItem[] = [
  { id: 'cursor', label: 'Курсор', icon: MousePointer2 },
  { id: 'trendline', label: 'Трендовая линия', icon: TrendingUp },
  { id: 'hline', label: 'Горизонтальная линия', icon: Minus },
  { id: 'hray', label: 'Горизонтальный луч', icon: ArrowRightToLine },
  { id: 'ray', label: 'Луч', icon: MoveUpRight },
  { id: 'rect', label: 'Прямоугольник', icon: Square },
  { id: 'ruler', label: 'Линейка', icon: Ruler },
  { id: 'long', label: 'Позиция Long', icon: ArrowUpRight, accent: 'long' },
  { id: 'short', label: 'Позиция Short', icon: ArrowDownRight, accent: 'short' },
  { id: 'frvp', label: 'Профиль объёма (участок)', icon: BarChartHorizontal },
  { id: 'brush', label: 'Кисть для рисования', icon: Pencil },
];

export const DrawingToolbar: React.FC<DrawingToolbarProps> = ({
  activeTool,
  onSelectTool,
  toolStyles,
  onUpdateToolStyle,
  symbolDrawings,
  onToggleDrawingLock,
  onSetToolLockAll,
  onSelectDrawing,
  magnet,
  onToggleMagnet,
  unlockedCount,
  lockedCount,
  onClearAll,
  onCollapse,
}) => {
  const railRef = useRef<HTMLDivElement | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const [menuState, setMenuState] = useState<{ tool: DrawableTool; top: number } | null>(null);

  useEffect(() => {
    if (!menuState) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (menuRef.current?.contains(target)) return;
      if (railRef.current?.contains(target)) return;
      setMenuState(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setMenuState(null);
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuState]);

  const openMenuFor = (tool: DrawableTool, el: HTMLElement) => {
    if (menuState?.tool === tool) {
      setMenuState(null);
      return;
    }
    const railRect = railRef.current?.getBoundingClientRect();
    const btnRect = el.getBoundingClientRect();
    const rawTop = railRect ? btnRect.top - railRect.top : 0;
    const maxTop = railRect ? Math.max(8, railRect.height - 245) : 320;
    setMenuState({ tool, top: Math.max(4, Math.min(rawTop, maxTop)) });
  };

  const activeMenuItem = menuState ? TOOL_ITEMS.find((t) => t.id === menuState.tool) : null;
  const activeMenuStyle = menuState ? toolStyles[menuState.tool] : null;
  const activeMenuDrawings = menuState
    ? symbolDrawings.filter((d) => d.type === menuState.tool)
    : [];
  const allMenuLocked =
    activeMenuDrawings.length > 0 && activeMenuDrawings.every((d) => Boolean(d.locked));

  return (
    <div ref={railRef} className="relative flex shrink-0">
      <aside
        aria-label="Панель инструментов рисования"
        className="flex flex-col items-center justify-between w-11 py-1.5 bg-terminal-panel border-r border-terminal-border shrink-0 select-none overflow-y-auto"
      >
        <div className="flex flex-col items-center gap-0.5 w-full px-1">
          {TOOL_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = activeTool === item.id;
            const isDrawable = item.id !== 'cursor';
            const style = isDrawable ? toolStyles[item.id as DrawableTool] : null;
            const countOfType = isDrawable
              ? symbolDrawings.filter((d) => d.type === item.id).length
              : 0;
            const anyLocked = isDrawable
              ? symbolDrawings.some((d) => d.type === item.id && d.locked)
              : false;
            const menuOpen = menuState?.tool === item.id;

            let activeCls = 'bg-blue-600/20 text-blue-300 border-blue-500/40';
            if (item.accent === 'long') {
              activeCls = 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
            } else if (item.accent === 'short') {
              activeCls = 'bg-red-500/20 text-red-300 border-red-500/40';
            }

            return (
              <div
                key={item.id}
                className="relative w-full flex items-center justify-center group"
              >
                <button
                  type="button"
                  onClick={() => onSelectTool(item.id)}
                  onContextMenu={(e) => {
                    if (!isDrawable) return;
                    e.preventDefault();
                    openMenuFor(item.id as DrawableTool, e.currentTarget);
                  }}
                  title={
                    isDrawable
                      ? `${item.label}${countOfType ? ` (${countOfType})` : ''} · ПКМ или ▸ — цвет, толщина, блокировка`
                      : item.label
                  }
                  aria-label={item.label}
                  aria-pressed={active}
                  className={`relative w-8 h-8 flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
                    active || menuOpen
                      ? activeCls
                      : 'border-transparent text-[#94a3b8] hover:text-white hover:bg-terminal-elevated'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {style && (
                    <span
                      className="absolute bottom-0.5 left-1.5 right-1.5 h-[2px] rounded-full opacity-80"
                      style={{ backgroundColor: style.color }}
                    />
                  )}
                  {anyLocked && (
                    <Lock className="w-2.5 h-2.5 text-amber-400 absolute top-0.5 left-0.5" />
                  )}
                </button>

                {isDrawable && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      openMenuFor(item.id as DrawableTool, e.currentTarget);
                    }}
                    title={`Настройки: ${item.label}`}
                    aria-label={`Настройки инструмента ${item.label}`}
                    aria-expanded={menuOpen}
                    className={`absolute right-0 top-1/2 -translate-y-1/2 w-3 h-5 flex items-center justify-center rounded-sm transition-opacity cursor-pointer ${
                      menuOpen
                        ? 'opacity-100 text-blue-300 bg-[#1b273a]'
                        : 'opacity-45 group-hover:opacity-100 text-[#94a3b8] hover:text-white'
                    }`}
                  >
                    <ChevronRight className="w-2.5 h-2.5" />
                  </button>
                )}
              </div>
            );
          })}

          <div className="w-5 h-px bg-terminal-border my-1 shrink-0" />

          <button
            type="button"
            onClick={onToggleMagnet}
            title={magnet ? 'Магнит: вкл (привязка к OHLC)' : 'Магнит: выкл'}
            aria-label="Магнит"
            aria-pressed={magnet}
            className={`w-8 h-8 flex items-center justify-center rounded-md border transition-colors cursor-pointer shrink-0 ${
              magnet
                ? 'bg-amber-500/20 text-amber-300 border-amber-500/40'
                : 'border-transparent text-[#94a3b8] hover:text-white hover:bg-terminal-elevated'
            }`}
          >
            <Magnet className="w-4 h-4" />
          </button>

          <button
            type="button"
            onClick={onClearAll}
            disabled={unlockedCount === 0}
            title={
              unlockedCount > 0
                ? lockedCount > 0
                  ? `Удалить незаблокированные (${unlockedCount}); защищено: ${lockedCount}`
                  : `Удалить все рисунки (${unlockedCount})`
                : lockedCount > 0
                ? `Все рисунки заблокированы (${lockedCount})`
                : 'Нет рисунков для удаления'
            }
            aria-label="Удалить все рисунки"
            className="relative w-8 h-8 flex items-center justify-center rounded-md border border-transparent text-[#94a3b8] hover:text-red-400 hover:bg-red-500/10 disabled:text-[#3b475c] disabled:hover:bg-transparent disabled:cursor-default transition-colors cursor-pointer shrink-0"
          >
            <Trash2 className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={onCollapse}
          title="Скрыть панель инструментов"
          aria-label="Скрыть панель инструментов"
          className="w-8 h-7 mt-1 flex items-center justify-center rounded-md text-[#64748b] hover:text-white hover:bg-terminal-elevated transition-colors cursor-pointer shrink-0"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>
      </aside>

      {/* Per-tool style & lock dropdown menu */}
      {menuState && activeMenuItem && activeMenuStyle && (
        <div
          ref={menuRef}
          role="menu"
          style={{ top: menuState.top }}
          className="absolute left-full ml-1.5 z-40 w-[232px] bg-terminal-panel border border-terminal-border rounded-lg shadow-2xl p-2.5 space-y-2.5 text-xs"
        >
          <div className="flex items-center justify-between border-b border-terminal-border pb-1.5">
            <span className="font-semibold text-[#e6edf3] truncate pr-2">
              {activeMenuItem.label}
            </span>
            <span
              className="w-3.5 h-3.5 rounded-sm border border-white/20 shrink-0"
              style={{ backgroundColor: activeMenuStyle.color }}
            />
          </div>

          {/* Color swatches + custom color */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] uppercase tracking-wider text-[#64748b]">
                Цвет
              </span>
              <label className="text-[10.5px] text-blue-400 hover:text-blue-300 cursor-pointer flex items-center gap-1">
                <span>Свой</span>
                <input
                  type="color"
                  value={activeMenuStyle.color}
                  onChange={(e) =>
                    onUpdateToolStyle(menuState.tool, { color: e.target.value })
                  }
                  className="w-4 h-4 p-0 bg-transparent border-0 cursor-pointer"
                />
              </label>
            </div>
            <div className="grid grid-cols-8 gap-1">
              {DRAWING_COLOR_PRESETS.map((c) => {
                const selected = activeMenuStyle.color.toLowerCase() === c.toLowerCase();
                return (
                  <button
                    key={c}
                    type="button"
                    onClick={() => onUpdateToolStyle(menuState.tool, { color: c })}
                    title={c}
                    className={`h-5 rounded-sm border cursor-pointer transition-transform ${
                      selected
                        ? 'border-white scale-110'
                        : 'border-white/15 hover:scale-105'
                    }`}
                    style={{ backgroundColor: c }}
                  />
                );
              })}
            </div>
          </div>

          {/* Line thickness */}
          <div className="space-y-1.5">
            <span className="text-[10.5px] uppercase tracking-wider text-[#64748b] block">
              Толщина
            </span>
            <div className="grid grid-cols-4 gap-1">
              {DRAWING_WIDTH_OPTIONS.map((w) => {
                const selected = activeMenuStyle.lineWidth === w;
                return (
                  <button
                    key={w}
                    type="button"
                    onClick={() => onUpdateToolStyle(menuState.tool, { lineWidth: w })}
                    className={`h-7 flex flex-col items-center justify-center gap-0.5 rounded border cursor-pointer transition-colors ${
                      selected
                        ? 'bg-terminal-elevated border-blue-500/50 text-white'
                        : 'bg-terminal-bg border-terminal-border text-[#94a3b8] hover:text-white hover:border-terminal-border'
                    }`}
                  >
                    <span
                      className="w-6 rounded-full"
                      style={{
                        height: `${w}px`,
                        backgroundColor: selected ? activeMenuStyle.color : '#94a3b8',
                      }}
                    />
                    <span className="text-[9px] font-mono leading-none">{w}px</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Lock / Unlock section for drawings of this tool on current symbol */}
          <div className="pt-1.5 border-t border-terminal-border space-y-1.5">
            <div className="flex items-center justify-between">
              <span className="text-[10.5px] uppercase tracking-wider text-[#64748b]">
                Блокировка ({activeMenuDrawings.length})
              </span>
              {activeMenuDrawings.length > 0 && (
                <button
                  type="button"
                  onClick={() => onSetToolLockAll(menuState.tool, !allMenuLocked)}
                  className="flex items-center gap-1 text-[11px] font-medium text-amber-300 hover:text-amber-200 cursor-pointer"
                >
                  {allMenuLocked ? (
                    <>
                      <Unlock className="w-3 h-3" />
                      <span>Разблокир. все</span>
                    </>
                  ) : (
                    <>
                      <Lock className="w-3 h-3" />
                      <span>Заблокир. все</span>
                    </>
                  )}
                </button>
              )}
            </div>

            {activeMenuDrawings.length === 0 ? (
              <p className="text-[11px] text-[#64748b]">
                На этом графике пока нет элементов. Стиль применится к новым рисункам.
              </p>
            ) : (
              <div className="max-h-28 overflow-y-auto space-y-1 pr-0.5">
                {activeMenuDrawings.map((d, idx) => (
                  <div
                    key={d.id}
                    className="flex items-center justify-between gap-2 px-1.5 py-1 rounded bg-terminal-bg border border-terminal-border"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onSelectDrawing(d.id);
                        setMenuState(null);
                      }}
                      className="flex items-center gap-1.5 text-[11px] text-[#cbd5e1] hover:text-white truncate cursor-pointer"
                    >
                      <span
                        className="w-2.5 h-2.5 rounded-full shrink-0 border border-white/20"
                        style={{ backgroundColor: d.color || activeMenuStyle.color }}
                      />
                      <span className="truncate">
                        #{idx + 1} · {d.lineWidth ?? activeMenuStyle.lineWidth}px
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleDrawingLock(d.id)}
                      title={d.locked ? 'Разблокировать элемент' : 'Заблокировать элемент'}
                      className={`p-1 rounded cursor-pointer transition-colors shrink-0 ${
                        d.locked
                          ? 'text-amber-300 bg-amber-500/15 hover:bg-amber-500/25'
                          : 'text-[#64748b] hover:text-white hover:bg-terminal-elevated'
                      }`}
                    >
                      {d.locked ? (
                        <Lock className="w-3 h-3" />
                      ) : (
                        <Unlock className="w-3 h-3" />
                      )}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
