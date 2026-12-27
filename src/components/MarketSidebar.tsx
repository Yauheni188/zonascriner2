import React, { useEffect, useMemo, useState } from 'react';
import { Search, Star, ArrowUpDown, X, SlidersHorizontal } from 'lucide-react';
import type {
  CryptoFilter,
  MarketCategory,
  MarketTicker,
  TradFiSubType,
} from '../types/market.ts';
import {
  formatCompactCount,
  formatCompactUSD,
  formatFunding,
  formatPercent,
  formatPrice,
  underlyingTypeLabel,
} from '../lib/format.ts';

type SortKey = 'symbol' | 'lastPrice' | 'tradeCount' | 'priceChangePercent' | 'quoteVolume';

const LS_MIN_VOL = 'potok_min_vol_m_v1';
const LS_MIN_TRADES = 'potok_min_trades_k_v1';
const LS_FILTER_OPEN = 'potok_filter_open_v1';
const VOL_PRESETS = ['10', '50', '100', '500'] as const;
const TRADE_PRESETS = [
  { value: '50', label: '≥50K' },
  { value: '100', label: '≥100K' },
  { value: '500', label: '≥500K' },
  { value: '1000', label: '≥1M' },
] as const;

interface MarketSidebarProps {
  markets: MarketTicker[];
  selectedSymbol: string;
  onSelectSymbol: (symbol: string) => void;
  favorites: string[];
  onToggleFavorite: (symbol: string) => void;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
  counts: { crypto: number; tradfi: number };
  onCloseMobile?: () => void;
}

export const MarketSidebar: React.FC<MarketSidebarProps> = ({
  markets,
  selectedSymbol,
  onSelectSymbol,
  favorites,
  onToggleFavorite,
  loading,
  error,
  onRetry,
  counts,
  onCloseMobile,
}) => {
  const [category, setCategory] = useState<MarketCategory>('crypto');
  const [tradfiSub, setTradfiSub] = useState<TradFiSubType>('all');
  const [cryptoFilter, setCryptoFilter] = useState<CryptoFilter>('all');
  const [query, setQuery] = useState('');
  const [minVolInput, setMinVolInput] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_MIN_VOL) || '';
    } catch {
      return '';
    }
  });
  const [minTradesInput, setMinTradesInput] = useState<string>(() => {
    try {
      return localStorage.getItem(LS_MIN_TRADES) || '';
    } catch {
      return '';
    }
  });
  const [filtersOpen, setFiltersOpen] = useState<boolean>(() => {
    try {
      const saved = localStorage.getItem(LS_FILTER_OPEN);
      if (saved === 'true' || saved === 'false') return saved === 'true';
      return Boolean(localStorage.getItem(LS_MIN_VOL) || localStorage.getItem(LS_MIN_TRADES));
    } catch {
      return false;
    }
  });
  const [sortKey, setSortKey] = useState<SortKey>('quoteVolume');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');

  useEffect(() => {
    try {
      if (minVolInput.trim()) localStorage.setItem(LS_MIN_VOL, minVolInput.trim());
      else localStorage.removeItem(LS_MIN_VOL);
    } catch {
      // ignore
    }
  }, [minVolInput]);

  useEffect(() => {
    try {
      if (minTradesInput.trim()) localStorage.setItem(LS_MIN_TRADES, minTradesInput.trim());
      else localStorage.removeItem(LS_MIN_TRADES);
    } catch {
      // ignore
    }
  }, [minTradesInput]);

  useEffect(() => {
    try {
      localStorage.setItem(LS_FILTER_OPEN, String(filtersOpen));
    } catch {
      // ignore
    }
  }, [filtersOpen]);

  const minVolumeUSD = useMemo(() => {
    const cleaned = minVolInput.trim().replace(',', '.');
    if (!cleaned) return 0;
    const num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? num * 1_000_000 : 0;
  }, [minVolInput]);

  const minTrades = useMemo(() => {
    const cleaned = minTradesInput.trim().replace(',', '.');
    if (!cleaned) return 0;
    const num = Number(cleaned);
    return Number.isFinite(num) && num > 0 ? num * 1_000 : 0;
  }, [minTradesInput]);

  const activeFilterCount = (minVolumeUSD > 0 ? 1 : 0) + (minTrades > 0 ? 1 : 0);

  const favSet = useMemo(() => new Set(favorites), [favorites]);

  const handleSort = (key: SortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'desc' ? 'asc' : 'desc'));
    } else {
      setSortKey(key);
      setSortDir(key === 'symbol' ? 'asc' : 'desc');
    }
  };

  const filtered = useMemo(() => {
    const q = query.trim().toUpperCase();
    let list = markets.filter((m) => {
      if (category === 'favorites') {
        if (!favSet.has(m.symbol)) return false;
      } else if (m.category !== category) {
        return false;
      }
      if (category === 'tradfi' && tradfiSub !== 'all') {
        const ut = m.underlyingType.toUpperCase();
        if (tradfiSub === 'EQUITY' && !ut.includes('EQUITY') && ut !== 'PREMARKET') return false;
        if (tradfiSub === 'COMMODITY' && ut !== 'COMMODITY') return false;
        if (tradfiSub === 'FX' && ut !== 'FX' && ut !== 'FOREX') return false;
      }
      if (category === 'crypto') {
        if (cryptoFilter === 'gainers' && m.priceChangePercent <= 0) return false;
        if (cryptoFilter === 'losers' && m.priceChangePercent >= 0) return false;
      }
      if (minVolumeUSD > 0 && m.quoteVolume < minVolumeUSD) return false;
      if (minTrades > 0 && m.tradeCount < minTrades) return false;
      if (q && !m.symbol.includes(q) && !m.baseAsset.includes(q)) return false;
      return true;
    });

    list = [...list].sort((a, b) => {
      const mul = sortDir === 'asc' ? 1 : -1;
      if (sortKey === 'symbol') return a.symbol.localeCompare(b.symbol) * mul;
      return (a[sortKey] - b[sortKey]) * mul;
    });

    if (category === 'crypto' && cryptoFilter === 'topVol') {
      list = list.slice(0, 40);
    }
    if (category === 'crypto' && cryptoFilter === 'gainers') {
      list = list.sort((a, b) => b.priceChangePercent - a.priceChangePercent).slice(0, 40);
    }
    if (category === 'crypto' && cryptoFilter === 'losers') {
      list = list.sort((a, b) => a.priceChangePercent - b.priceChangePercent).slice(0, 40);
    }

    return list;
  }, [markets, category, tradfiSub, cryptoFilter, query, minVolumeUSD, minTrades, sortKey, sortDir, favSet]);

  return (
    <aside className="flex flex-col h-full bg-terminal-panel border-r border-terminal-border select-none min-w-0">
      {/* Category Switcher: Crypto / TradFi / Favorites */}
      <div className="p-2.5 border-b border-terminal-border space-y-2.5 shrink-0">
        <div className="flex items-center justify-between gap-2 lg:hidden">
          <span className="text-xs font-semibold text-[#e6edf3]">Котировки Binance Futures</span>
          {onCloseMobile && (
            <button
              type="button"
              onClick={onCloseMobile}
              className="p-1 text-[#94a3b8] hover:text-white rounded cursor-pointer"
              aria-label="Закрыть список пар"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="grid grid-cols-3 gap-1 p-0.5 bg-terminal-bg rounded-md border border-terminal-border">
          <button
            type="button"
            onClick={() => setCategory('crypto')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'crypto'
                ? 'bg-terminal-elevated text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            Крипто <span className="text-[11px] text-[#64748b] tabular-nums ml-0.5">{counts.crypto}</span>
          </button>
          <button
            type="button"
            onClick={() => setCategory('tradfi')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              category === 'tradfi'
                ? 'bg-terminal-elevated text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            TradFi <span className="text-[11px] text-[#64748b] tabular-nums ml-0.5">{counts.tradfi}</span>
          </button>
          <button
            type="button"
            onClick={() => setCategory('favorites')}
            className={`px-2 py-1.5 text-xs font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center justify-center gap-1 ${
              category === 'favorites'
                ? 'bg-terminal-elevated text-white'
                : 'text-[#94a3b8] hover:text-[#e6edf3]'
            }`}
          >
            <Star className="w-3 h-3" />
            <span className="tabular-nums">{favorites.length}</span>
          </button>
        </div>

        {/* Sub-filters */}
        {category === 'tradfi' && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {([
              ['all', 'Все'],
              ['EQUITY', 'Акции'],
              ['COMMODITY', 'Сырьё'],
              ['FX', 'Форекс'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTradfiSub(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  tradfiSub === id
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                    : 'text-[#94a3b8] hover:text-[#e6edf3] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {category === 'crypto' && (
          <div className="flex items-center gap-1 overflow-x-auto">
            {([
              ['all', 'Все'],
              ['topVol', 'Топ объём'],
              ['gainers', 'Рост'],
              ['losers', 'Падение'],
            ] as const).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setCryptoFilter(id)}
                className={`px-2 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  cryptoFilter === id
                    ? 'bg-blue-500/15 text-blue-300 border border-blue-500/30'
                    : 'text-[#94a3b8] hover:text-[#e6edf3] border border-transparent'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        )}

        {/* Search + Filter Toggle */}
        <div className="flex items-center gap-1.5">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-[#64748b] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Поиск пары (BTC, XAU, TSLA)..."
              className="w-full h-8 pl-8 pr-7 bg-terminal-bg border border-terminal-border focus:border-blue-500/60 focus:outline-none rounded-md text-xs text-[#e6edf3] placeholder:text-[#64748b] transition-colors"
            />
            {query && (
              <button
                type="button"
                onClick={() => setQuery('')}
                className="absolute right-2 top-1/2 -translate-y-1/2 text-[#64748b] hover:text-[#e6edf3] cursor-pointer"
                aria-label="Очистить поиск"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <button
            type="button"
            onClick={() => setFiltersOpen((prev) => !prev)}
            title={filtersOpen ? 'Скрыть фильтры' : 'Открыть фильтры'}
            aria-label={filtersOpen ? 'Скрыть фильтры' : 'Открыть фильтры'}
            aria-expanded={filtersOpen}
            className={`h-8 px-2 flex items-center gap-1 rounded-md border text-[11px] font-medium transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              filtersOpen || activeFilterCount > 0
                ? 'bg-blue-500/15 border-blue-500/40 text-blue-300'
                : 'bg-terminal-bg border-terminal-border text-[#94a3b8] hover:text-[#e6edf3] hover:border-terminal-border'
            }`}
          >
            <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
            <span className="sr-only sm:not-sr-only">Фильтр</span>
            {activeFilterCount > 0 && (
              <span className="font-mono tabular-nums text-[10px] text-blue-200">
                ({activeFilterCount})
              </span>
            )}
          </button>
        </div>

        {/* Collapsible Filters: Minimum 24h Volume & Trade Count */}
        {filtersOpen && (
          <div className="space-y-2.5 pt-1 border-t border-terminal-border">
            {/* Minimum Volume */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="min-vol-input"
                  className="text-[11px] text-[#94a3b8] whitespace-nowrap shrink-0 w-[56px]"
                >
                  Объём ≥
                </label>
                <div className="relative flex-1 min-w-0">
                  <input
                    id="min-vol-input"
                    type="text"
                    inputMode="decimal"
                    value={minVolInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^[0-9]*[.,]?[0-9]*$/.test(val)) {
                        setMinVolInput(val);
                      }
                    }}
                    placeholder="0"
                    className="w-full h-7 pl-2 pr-12 bg-terminal-bg border border-terminal-border focus:border-blue-500/60 focus:outline-none rounded-md text-xs font-mono tabular-nums text-[#e6edf3] placeholder:text-[#475569] transition-colors"
                  />
                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <span className="text-[10px] font-mono text-[#64748b] pointer-events-none">
                      M$
                    </span>
                    {minVolInput && (
                      <button
                        type="button"
                        onClick={() => setMinVolInput('')}
                        className="text-[#64748b] hover:text-[#e6edf3] cursor-pointer"
                        aria-label="Сбросить фильтр объёма"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 pl-[62px] flex-wrap">
                <button
                  type="button"
                  onClick={() => setMinVolInput('')}
                  className={`px-1.5 py-0.5 text-[10px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                    !minVolInput
                      ? 'bg-terminal-elevated text-[#e6edf3] border-terminal-border'
                      : 'text-[#64748b] hover:text-[#cbd5e1] border-transparent'
                  }`}
                >
                  Все
                </button>
                {VOL_PRESETS.map((preset) => {
                  const active = minVolInput.trim() === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() => setMinVolInput(active ? '' : preset)}
                      className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                          : 'text-[#64748b] hover:text-[#cbd5e1] border-transparent'
                      }`}
                    >
                      ≥{preset}M
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Minimum 24h Trade Count */}
            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5">
                <label
                  htmlFor="min-trades-input"
                  className="text-[11px] text-[#94a3b8] whitespace-nowrap shrink-0 w-[56px]"
                >
                  Сделки ≥
                </label>
                <div className="relative flex-1 min-w-0">
                  <input
                    id="min-trades-input"
                    type="text"
                    inputMode="decimal"
                    value={minTradesInput}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (/^[0-9]*[.,]?[0-9]*$/.test(val)) {
                        setMinTradesInput(val);
                      }
                    }}
                    placeholder="0"
                    className="w-full h-7 pl-2 pr-14 bg-terminal-bg border border-terminal-border focus:border-blue-500/60 focus:outline-none rounded-md text-xs font-mono tabular-nums text-[#e6edf3] placeholder:text-[#475569] transition-colors"
                  />
                  <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-1">
                    <span className="text-[10px] font-mono text-[#64748b] pointer-events-none">
                      тыс.
                    </span>
                    {minTradesInput && (
                      <button
                        type="button"
                        onClick={() => setMinTradesInput('')}
                        className="text-[#64748b] hover:text-[#e6edf3] cursor-pointer"
                        aria-label="Сбросить фильтр сделок"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 pl-[62px] flex-wrap">
                <button
                  type="button"
                  onClick={() => setMinTradesInput('')}
                  className={`px-1.5 py-0.5 text-[10px] rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                    !minTradesInput
                      ? 'bg-terminal-elevated text-[#e6edf3] border-terminal-border'
                      : 'text-[#64748b] hover:text-[#cbd5e1] border-transparent'
                  }`}
                >
                  Все
                </button>
                {TRADE_PRESETS.map((preset) => {
                  const active = minTradesInput.trim() === preset.value;
                  return (
                    <button
                      key={preset.value}
                      type="button"
                      onClick={() => setMinTradesInput(active ? '' : preset.value)}
                      className={`px-1.5 py-0.5 text-[10px] font-mono tabular-nums rounded transition-colors cursor-pointer whitespace-nowrap shrink-0 border ${
                        active
                          ? 'bg-blue-500/15 text-blue-300 border-blue-500/30'
                          : 'text-[#64748b] hover:text-[#cbd5e1] border-transparent'
                      }`}
                    >
                      {preset.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {activeFilterCount > 0 && (
              <div className="flex items-center justify-between text-[10px] pt-0.5">
                <span className="text-[#64748b] font-mono tabular-nums">
                  Найдено: {filtered.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setMinVolInput('');
                    setMinTradesInput('');
                  }}
                  className="text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Сбросить фильтры
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Column Headers */}
      <div className="grid grid-cols-[1fr_72px_54px_56px] items-center px-2.5 py-1.5 border-b border-terminal-border text-[11px] text-[#64748b] shrink-0">
        <button
          type="button"
          onClick={() => handleSort('symbol')}
          className="flex items-center gap-1 hover:text-[#e6edf3] transition-colors text-left cursor-pointer whitespace-nowrap min-w-0"
        >
          <span>Пара</span>
          <span className="text-[#475569]">/</span>
          <span
            onClick={(e) => {
              e.stopPropagation();
              handleSort('quoteVolume');
            }}
            className="hover:text-[#e6edf3]"
          >
            Объём
          </span>
          {(sortKey === 'symbol' || sortKey === 'quoteVolume') && (
            <ArrowUpDown className="w-2.5 h-2.5 opacity-70 shrink-0" />
          )}
        </button>
        <button
          type="button"
          onClick={() => handleSort('lastPrice')}
          className="flex items-center justify-end gap-0.5 hover:text-[#e6edf3] transition-colors cursor-pointer whitespace-nowrap pr-1"
        >
          <span>Цена</span>
          {sortKey === 'lastPrice' && <ArrowUpDown className="w-2.5 h-2.5 opacity-70 shrink-0" />}
        </button>
        <button
          type="button"
          onClick={() => handleSort('tradeCount')}
          title="Количество сделок за 24 часа"
          className="flex items-center justify-end gap-0.5 hover:text-[#e6edf3] transition-colors cursor-pointer whitespace-nowrap pr-1"
        >
          <span>Сделки</span>
          {sortKey === 'tradeCount' && <ArrowUpDown className="w-2.5 h-2.5 opacity-70 shrink-0" />}
        </button>
        <button
          type="button"
          onClick={() => handleSort('priceChangePercent')}
          className="flex items-center justify-end gap-0.5 hover:text-[#e6edf3] transition-colors cursor-pointer whitespace-nowrap"
        >
          <span>24ч %</span>
          {sortKey === 'priceChangePercent' && (
            <ArrowUpDown className="w-2.5 h-2.5 opacity-70 shrink-0" />
          )}
        </button>
      </div>

      {/* Market List */}
      <div className="flex-1 overflow-y-auto terminal-scroll">
        {loading && markets.length === 0 ? (
          <div className="p-2 space-y-1">
            {Array.from({ length: 14 }).map((_, i) => (
              <div
                key={i}
                className="h-[42px] rounded bg-terminal-elevated/70 animate-pulse"
              />
            ))}
          </div>
        ) : error && markets.length === 0 ? (
          <div className="p-5 text-center space-y-3">
            <p className="text-xs text-red-400 leading-relaxed">{error}</p>
            <button
              type="button"
              onClick={onRetry}
              className="px-3 py-1.5 text-xs font-medium bg-terminal-elevated hover:bg-terminal-border text-[#e6edf3] rounded-md cursor-pointer transition-colors"
            >
              Повторить
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="p-6 text-center space-y-2">
            <p className="text-xs text-[#94a3b8]">
              {category === 'favorites'
                ? 'Список избранного пуст. Нажмите на звезду рядом с нужной парой.'
                : 'Пары по заданному фильтру не найдены.'}
            </p>
            <div className="flex items-center justify-center flex-wrap gap-3">
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Сбросить поиск
                </button>
              )}
              {minVolumeUSD > 0 && (
                <button
                  type="button"
                  onClick={() => setMinVolInput('')}
                  className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Сбросить объём
                </button>
              )}
              {minTrades > 0 && (
                <button
                  type="button"
                  onClick={() => setMinTradesInput('')}
                  className="text-xs text-blue-400 hover:text-blue-300 cursor-pointer"
                >
                  Сбросить сделки
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="divide-y divide-terminal-border/70">
            {filtered.map((m) => {
              const isActive = m.symbol === selectedSymbol;
              const isFav = favSet.has(m.symbol);
              const isUp = m.priceChangePercent >= 0;

              return (
                <div
                  key={m.symbol}
                  onClick={() => {
                    onSelectSymbol(m.symbol);
                    onCloseMobile?.();
                  }}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      onSelectSymbol(m.symbol);
                      onCloseMobile?.();
                    }
                  }}
                  className={`grid grid-cols-[1fr_72px_54px_56px] items-center px-2.5 h-[44px] cursor-pointer transition-colors ${
                    isActive
                      ? 'bg-terminal-elevated text-white'
                      : 'hover:bg-terminal-elevated/70 text-[#e6edf3]'
                  }`}
                >
                  <div className="flex items-center gap-1.5 min-w-0 pr-1">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onToggleFavorite(m.symbol);
                      }}
                      aria-label={isFav ? 'Убрать из избранного' : 'Добавить в избранное'}
                      className={`p-0.5 rounded shrink-0 cursor-pointer transition-colors ${
                        isFav
                          ? 'text-amber-400 hover:text-amber-300'
                          : 'text-[#475569] hover:text-[#94a3b8]'
                      }`}
                    >
                      <Star className="w-3 h-3" fill={isFav ? 'currentColor' : 'none'} />
                    </button>
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <span className="text-xs font-semibold truncate">{m.baseAsset}</span>
                        <span className="text-[10px] text-[#64748b] shrink-0">
                          {m.category === 'tradfi' ? underlyingTypeLabel(m.underlyingType) : 'USDT'}
                        </span>
                      </div>
                      <div className="text-[10px] text-[#64748b] tabular-nums font-mono truncate">
                        {formatCompactUSD(m.quoteVolume)} · {formatFunding(m.fundingRate)}
                      </div>
                    </div>
                  </div>

                  <div className="text-right font-mono text-[11px] tabular-nums text-[#e6edf3] pr-1">
                    {formatPrice(m.lastPrice, m.tickSize)}
                  </div>

                  <div
                    className="text-right font-mono text-[11px] tabular-nums text-[#94a3b8] pr-1"
                    title={`${m.tradeCount.toLocaleString('ru-RU')} сделок за 24ч`}
                  >
                    {formatCompactCount(m.tradeCount)}
                  </div>

                  <div
                    className={`text-right font-mono text-[11px] font-medium tabular-nums ${
                      isUp ? 'text-emerald-400' : 'text-red-400'
                    }`}
                  >
                    {formatPercent(m.priceChangePercent)}
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </aside>
  );
};
