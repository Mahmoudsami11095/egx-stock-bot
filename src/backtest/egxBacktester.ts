import { ADX, ATR, EMA, MACD, MFI, ROC, RSI, SMA, Stochastic } from 'technicalindicators';
import {
  BenchmarkContext,
  Candle,
  MarketRegime,
  PillarBreakdown,
  SectorContext,
  SectorRotationPhase,
  StockQuote,
  TechnicalIndicators,
} from '../types/stock';
import { StockMeta } from '../constants/stocks';
import { SignalDetectorService } from '../services/signalDetector';
import { resolveCanonicalSector } from '../services/signals/sectorRotationService';

export interface EgxCostModel {
  brokeragePerSidePct: number;
  exchangeFeesPerSidePct: number;
  slippagePerSidePct: number;
}

export const DEFAULT_EGX_COSTS: EgxCostModel = {
  brokeragePerSidePct: 0.15,
  exchangeFeesPerSidePct: 0.03,
  slippagePerSidePct: 0.07,
}; // 0.25% per side = 0.50% round-trip

export interface BacktestOptions {
  warmupBars?: number;
  maxHoldingBars?: number;
  costModel?: EgxCostModel;
  benchmarkCandles?: Candle[];
  breadthByDate?: Map<string, number>;
  sectorContextsByDate?: Map<string, Record<string, SectorContext>>;
  mode?: 'MAIN' | 'WEEKLY';
  weightOverrides?: Partial<Record<keyof PillarBreakdown, number>>;
  thresholdOverrides?: BenchmarkContext['thresholdOverrides'];
  startIndex?: number;
  endIndex?: number;
}

export interface CompositeBenchmarkResult {
  benchmarkCandles: Candle[];
  breadthByDate: Map<string, number>;
  sectorContextsByDate: Map<string, Record<string, SectorContext>>;
}

/**
 * Builds a point-in-time base-100 equal-weight EGX composite index,
 * daily market breadth (% of constituents >= their 50-bar SMA), AND
 * historical point-in-time sectorContextsByDate (sector liquidity + rotation)
 * from a map of constituent daily candle arrays.
 */
export function buildCompositeBenchmark(
  stockCandlesMap: Map<string, Candle[]>
): CompositeBenchmarkResult {
  const symbols = Array.from(stockCandlesMap.keys());
  const breadthByDate = new Map<string, number>();
  const sectorContextsByDate = new Map<string, Record<string, SectorContext>>();
  if (symbols.length === 0) {
    return { benchmarkCandles: [], breadthByDate, sectorContextsByDate };
  }

  interface SymDayEntry {
    close: number;
    prevClose?: number;
    changePct: number;
    volume: number;
    avgVol10d: number;
    turnover: number;
    above50?: boolean;
    perfW?: number;
    perf1M?: number;
    perf3M?: number;
    date: Date;
  }

  // Precompute date -> entry lookup per symbol (strictly point-in-time)
  const dateSet = new Set<string>();
  const perSymByDate = new Map<string, Map<string, SymDayEntry>>();
  const symSectorMap = new Map<string, string>();

  for (const sym of symbols) {
    symSectorMap.set(sym, resolveCanonicalSector(sym));
    const arr = stockCandlesMap.get(sym) || [];
    const byDate = new Map<string, SymDayEntry>();
    const closes = arr.map((c) => c.close);
    const vols = arr.map((c) => c.volume);

    for (let i = 0; i < arr.length; i++) {
      const ds = arr[i].date.toISOString().slice(0, 10);
      dateSet.add(ds);
      const close = arr[i].close;
      const prevClose = i > 0 ? arr[i - 1].close : undefined;
      const changePct = prevClose && prevClose > 0 ? ((close - prevClose) / prevClose) * 100 : 0;
      let above50: boolean | undefined;
      if (i >= 49) {
        const win = closes.slice(i - 49, i + 1);
        const sma50 = win.reduce((a, b) => a + b, 0) / 50;
        above50 = close >= sma50;
      }
      const volWin = vols.slice(Math.max(0, i - 10), i);
      const avgVol10d = volWin.length > 0 ? volWin.reduce((a, b) => a + b, 0) / volWin.length : arr[i].volume;
      const perfW = i >= 5 && closes[i - 5] > 0 ? ((close - closes[i - 5]) / closes[i - 5]) * 100 : undefined;
      const perf1M = i >= 21 && closes[i - 21] > 0 ? ((close - closes[i - 21]) / closes[i - 21]) * 100 : undefined;
      const perf3M = i >= 63 && closes[i - 63] > 0 ? ((close - closes[i - 63]) / closes[i - 63]) * 100 : undefined;

      byDate.set(ds, {
        close,
        prevClose,
        changePct,
        volume: arr[i].volume,
        avgVol10d,
        turnover: close * arr[i].volume,
        above50,
        perfW,
        perf1M,
        perf3M,
        date: arr[i].date,
      });
    }
    perSymByDate.set(sym, byDate);
  }

  const sortedDates = Array.from(dateSet).sort();
  const minConstituents = Math.max(1, Math.ceil(symbols.length * 0.5));
  const benchmarkCandles: Candle[] = [];
  let indexLevel = 100;

  for (const ds of sortedDates) {
    const rets: number[] = [];
    let withSma50 = 0;
    let aboveSma50 = 0;
    let dateObj: Date | null = null;
    let totalMarketTurnover = 0;
    const secBuckets = new Map<string, SymDayEntry[]>();

    for (const sym of symbols) {
      const entry = perSymByDate.get(sym)?.get(ds);
      if (!entry) continue;
      if (!dateObj) dateObj = entry.date;
      if (entry.prevClose !== undefined && entry.prevClose > 0) {
        rets.push((entry.close - entry.prevClose) / entry.prevClose);
      }
      if (entry.above50 !== undefined) {
        withSma50++;
        if (entry.above50) aboveSma50++;
      }
      totalMarketTurnover += entry.turnover;
      const secKey = symSectorMap.get(sym) || 'General';
      const arr = secBuckets.get(secKey) || [];
      arr.push(entry);
      secBuckets.set(secKey, arr);
    }

    if (dateObj && rets.length >= minConstituents) {
      const avgRet = rets.reduce((a, b) => a + b, 0) / rets.length;
      const prevLevel = indexLevel;
      indexLevel = Number((indexLevel * (1 + avgRet)).toFixed(4));
      benchmarkCandles.push({
        date: dateObj,
        open: prevLevel,
        high: Math.max(prevLevel, indexLevel),
        low: Math.min(prevLevel, indexLevel),
        close: indexLevel,
        volume: rets.length,
      });
    }

    if (withSma50 >= minConstituents) {
      breadthByDate.set(ds, Number(((aboveSma50 / withSma50) * 100).toFixed(1)));
    }

    if (secBuckets.size > 0 && totalMarketTurnover > 0) {
      interface TempSec {
        sectorKey: string;
        turnover: number;
        share: number;
        avgSurge: number;
        turnoverRatio: number;
        dirFlow: number;
        avgChg: number;
        breadth: number;
        phase: SectorRotationPhase;
        perfW?: number;
        perf1M?: number;
        perf3M?: number;
        stocksCount: number;
      }
      const list: TempSec[] = [];
      for (const [sectorKey, entries] of secBuckets.entries()) {
        const turnover = entries.reduce((s, e) => s + e.turnover, 0);
        const share = Number(((turnover / totalMarketTurnover) * 100).toFixed(2));
        const active = entries.filter((e) => e.volume > 0 && e.avgVol10d > 0);
        const avgSurge =
          active.length > 0
            ? Number((active.reduce((s, e) => s + e.volume / e.avgVol10d, 0) / active.length).toFixed(2))
            : 1.0;

        let matchedCurr = 0;
        let matchedExp = 0;
        let upT = 0;
        let downT = 0;
        for (const e of entries) {
          if (e.avgVol10d > 0 && e.close > 0) {
            matchedCurr += e.turnover;
            matchedExp += e.avgVol10d * e.close;
          }
          if (e.changePct > 0.15) upT += e.turnover;
          else if (e.changePct < -0.15) downT += e.turnover;
        }
        const turnoverRatio = matchedExp > 0 ? Number((matchedCurr / matchedExp).toFixed(2)) : avgSurge;
        const dirFlow = turnover > 0 ? Number(Math.max(-1, Math.min(1, (upT - downT) / turnover)).toFixed(3)) : 0;
        const avgChg = Number((entries.reduce((s, e) => s + e.changePct, 0) / entries.length).toFixed(2));
        const w50 = entries.filter((e) => e.above50 !== undefined);
        const breadth = w50.length > 0 ? Number(((w50.filter((e) => e.above50).length / w50.length) * 100).toFixed(1)) : 50;

        let phase: SectorRotationPhase = 'BASE_BUILDING';
        if (avgSurge >= 1.2 && avgChg >= -1.0 && avgChg <= 2.5 && breadth >= 45) phase = 'ACCUMULATION';
        else if (avgSurge >= 1.05 && avgChg > 1.5 && breadth >= 55) phase = 'MARKUP';
        else if (breadth < 35 && avgChg < 0) phase = 'DISTRIBUTION';

        const avgOpt = (vals: Array<number | undefined>) => {
          const valid = vals.filter((v): v is number => v !== undefined);
          return valid.length > 0 ? Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)) : undefined;
        };

        list.push({
          sectorKey,
          turnover,
          share,
          avgSurge,
          turnoverRatio,
          dirFlow,
          avgChg,
          breadth,
          phase,
          perfW: avgOpt(entries.map((e) => e.perfW)),
          perf1M: avgOpt(entries.map((e) => e.perf1M)),
          perf3M: avgOpt(entries.map((e) => e.perf3M)),
          stocksCount: entries.length,
        });
      }

      list.sort((a, b) => b.turnover - a.turnover);
      const secRecord: Record<string, SectorContext> = {};
      list.forEach((s, idx) => {
        const phaseBonus = s.phase === 'ACCUMULATION' ? 100 : s.phase === 'MARKUP' ? 80 : s.phase === 'BASE_BUILDING' ? 45 : 0;
        const rotScore = Math.max(10, Math.min(99, Math.round(Math.min(100, s.avgSurge * 50) * 0.35 + s.breadth * 0.35 + Math.min(100, s.share * 2) * 0.15 + phaseBonus * 0.15)));
        secRecord[s.sectorKey] = {
          sectorKey: s.sectorKey,
          rotationPhase: s.phase,
          rotationScore: rotScore,
          breadthAboveEma50Percent: s.breadth,
          liquiditySharePercent: s.share,
          avgVolumeSurge: s.avgSurge,
          inflowRank: idx + 1,
          totalSectors: list.length,
          totalTurnoverEgp: Math.round(s.turnover),
          turnoverRatio: s.turnoverRatio,
          directionalFlowRatio: s.dirFlow,
          avgPriceChange: s.avgChg,
          stocksCount: s.stocksCount,
          perfW: s.perfW,
          perf1M: s.perf1M,
          perf3M: s.perf3M,
        };
      });
      sectorContextsByDate.set(ds, secRecord);
    }
  }

  return { benchmarkCandles, breadthByDate, sectorContextsByDate };
}

export interface BacktestTrade {
  symbol: string;
  entryDate: string;
  exitDate: string;
  entryPrice: number;
  exitPrice: number;
  exitReason: 'TP1' | 'SL' | 'SELL_SIGNAL' | 'TIME_STOP' | 'EOD';
  holdingDays: number;
  grossReturnPercent: number;
  netReturnPercent: number;
  rMultiple: number;
  regimeAtEntry: MarketRegime;
}

export interface RegimeStats {
  trades: number;
  winRatePercent: number;
  avgNetReturnPercent: number;
}

export interface BacktestReport {
  symbol: string;
  barsEvaluated: number;
  totalTrades: number;
  wins: number;
  losses: number;
  winRatePercent: number;
  profitFactor: number;
  expectancyPercent: number;
  expectancyR: number;
  totalReturnPercent: number;
  maxDrawdownPercent: number;
  sharpeRatio: number;
  sortinoRatio: number;
  avgHoldingDays: number;
  byRegime: Record<string, RegimeStats>;
  trades: BacktestTrade[];
}

export interface WalkForwardResult {
  inSample: BacktestReport;
  outOfSample: BacktestReport;
  full: BacktestReport;
}

export interface AblationRow {
  removedPillar: keyof PillarBreakdown;
  totalReturnPercent: number;
  totalReturnDelta: number;
  winRateDelta: number;
  profitFactorDelta: number;
  totalTrades: number;
}

export interface AblationResult {
  baseline: BacktestReport;
  ablations: AblationRow[];
}

function round2(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function computeCmf(candles: Candle[], period: number = 20): number | undefined {
  if (candles.length < period) return undefined;
  const slice = candles.slice(-period);
  let mfvSum = 0;
  let volSum = 0;
  for (const c of slice) {
    const range = c.high - c.low;
    if (range > 0 && c.volume > 0) {
      const mfm = (c.close - c.low - (c.high - c.close)) / range;
      mfvSum += mfm * c.volume;
    }
    volSum += c.volume;
  }
  return volSum > 0 ? Number((mfvSum / volSum).toFixed(4)) : undefined;
}

function last<T>(arr: T[]): T | undefined {
  return arr.length > 0 ? arr[arr.length - 1] : undefined;
}

function pctChange(closes: number[], lookback: number): number | undefined {
  if (closes.length <= lookback) return undefined;
  const prev = closes[closes.length - 1 - lookback];
  const curr = closes[closes.length - 1];
  return prev > 0 ? Number((((curr - prev) / prev) * 100).toFixed(2)) : undefined;
}

/**
 * Strictly point-in-time indicator builder using ONLY candles[0..idx].
 * Zero look-ahead bias guaranteed.
 */
export function buildPointInTimeIndicators(
  candles: Candle[],
  idx: number
): TechnicalIndicators {
  const slice = candles.slice(0, idx + 1);
  const closes = slice.map((c) => c.close);
  const highs = slice.map((c) => c.high);
  const lows = slice.map((c) => c.low);
  const volumes = slice.map((c) => c.volume);
  const current = slice[slice.length - 1];
  const price = current.close;

  const rsiVal = last(RSI.calculate({ values: closes, period: 14 }));
  const sma20Val = last(SMA.calculate({ values: closes, period: 20 }));
  const sma50Val = last(SMA.calculate({ values: closes, period: 50 }));
  const sma200Val = closes.length >= 200 ? last(SMA.calculate({ values: closes, period: 200 })) : undefined;
  const ema20Val = last(EMA.calculate({ values: closes, period: 20 }));
  const ema50Val = last(EMA.calculate({ values: closes, period: 50 }));
  const ema200Val = closes.length >= 200 ? last(EMA.calculate({ values: closes, period: 200 })) : undefined;
  const macdVal = last(
    MACD.calculate({
      values: closes,
      fastPeriod: 12,
      slowPeriod: 26,
      signalPeriod: 9,
      SimpleMAOscillator: false,
      SimpleMASignal: false,
    })
  );
  const adxVal = last(ADX.calculate({ high: highs, low: lows, close: closes, period: 14 }));
  const atrVal = last(ATR.calculate({ high: highs, low: lows, close: closes, period: 14 }));
  const stochVal = last(Stochastic.calculate({ high: highs, low: lows, close: closes, period: 14, signalPeriod: 3 }));
  const mfiVal = last(MFI.calculate({ high: highs, low: lows, close: closes, volume: volumes, period: 14 }));
  const rocVal = last(ROC.calculate({ values: closes, period: 9 }));
  const cmfVal = computeCmf(slice, 20);

  // Structural S/R from PRIOR 30 completed bars (excluding current bar so breakouts trigger truthfully!)
  const prior = slice.slice(-31, -1);
  const support = prior.length > 0 ? Math.min(...prior.map((c) => c.low)) : price * 0.95;
  const resistance = prior.length > 0 ? Math.max(...prior.map((c) => c.high)) : price * 1.05;

  const volSlice = volumes.slice(-31, -1);
  const avgVol30 = volSlice.length > 0 ? volSlice.reduce((a, b) => a + b, 0) / volSlice.length : current.volume;
  const volumeRatio = avgVol30 > 0 ? Number((current.volume / avgVol30).toFixed(2)) : 1;

  // Point-in-time weekly proxy indicators (derived strictly from candles[0..idx])
  const ema10Weekly = closes.length >= 50 ? last(EMA.calculate({ values: closes, period: 50 })) : undefined;
  const ema20Weekly = closes.length >= 100 ? last(EMA.calculate({ values: closes, period: 100 })) : undefined;
  const sma50Weekly = closes.length >= 200 ? last(SMA.calculate({ values: closes, period: 200 })) : undefined;
  const atrWeekly = atrVal !== undefined ? Number((atrVal * 2.24).toFixed(2)) : undefined;
  let rsiWeekly: number | undefined;
  if (closes.length >= 75) {
    const weeklyCloses: number[] = [];
    for (let k = closes.length - 1; k >= 0; k -= 5) {
      weeklyCloses.push(closes[k]);
    }
    weeklyCloses.reverse();
    const wRsi = last(RSI.calculate({ values: weeklyCloses, period: 14 }));
    if (wRsi !== undefined) rsiWeekly = Number(wRsi.toFixed(2));
  }

  return {
    rsi: rsiVal !== undefined ? Number(rsiVal.toFixed(2)) : 50,
    sma20: sma20Val !== undefined ? Number(sma20Val.toFixed(2)) : price,
    sma50: sma50Val !== undefined ? Number(sma50Val.toFixed(2)) : price,
    sma200: sma200Val !== undefined ? Number(sma200Val.toFixed(2)) : undefined,
    ema20: ema20Val !== undefined ? Number(ema20Val.toFixed(2)) : undefined,
    ema50: ema50Val !== undefined ? Number(ema50Val.toFixed(2)) : undefined,
    ema200: ema200Val !== undefined ? Number(ema200Val.toFixed(2)) : undefined,
    ema10Weekly: ema10Weekly !== undefined ? Number(ema10Weekly.toFixed(2)) : undefined,
    ema20Weekly: ema20Weekly !== undefined ? Number(ema20Weekly.toFixed(2)) : undefined,
    sma50Weekly: sma50Weekly !== undefined ? Number(sma50Weekly.toFixed(2)) : undefined,
    rsiWeekly,
    atrWeekly,
    macd: macdVal
      ? {
          macd: macdVal.MACD !== undefined ? Number(macdVal.MACD.toFixed(4)) : undefined,
          signal: macdVal.signal !== undefined ? Number(macdVal.signal.toFixed(4)) : undefined,
          histogram: macdVal.histogram !== undefined ? Number(macdVal.histogram.toFixed(4)) : undefined,
        }
      : undefined,
    adx: adxVal ? Number(adxVal.adx.toFixed(2)) : undefined,
    adxPlusDi: adxVal ? Number(adxVal.pdi.toFixed(2)) : undefined,
    adxMinusDi: adxVal ? Number(adxVal.mdi.toFixed(2)) : undefined,
    atr: atrVal !== undefined ? Number(atrVal.toFixed(2)) : Number((price * 0.02).toFixed(2)),
    stochK: stochVal ? Number(stochVal.k.toFixed(2)) : undefined,
    stochD: stochVal ? Number(stochVal.d.toFixed(2)) : undefined,
    mfi: mfiVal !== undefined ? Number(mfiVal.toFixed(2)) : undefined,
    roc: rocVal !== undefined ? Number(rocVal.toFixed(2)) : undefined,
    cmf: cmfVal,
    openPrice: current.open,
    support: Number(support.toFixed(2)),
    resistance: Number(resistance.toFixed(2)),
    volumeSpike: volumeRatio >= 1.5,
    volumeRatio,
    perfW: pctChange(closes, 5),
    perf1M: pctChange(closes, 21),
    perf3M: pctChange(closes, 63),
  };
}

function inferRegimeAtBar(candles: Candle[], idx: number): MarketRegime {
  if (idx < 50) return 'UNKNOWN';
  const closes = candles.slice(0, idx + 1).map((c) => c.close);
  const sma20 = last(SMA.calculate({ values: closes, period: 20 }));
  const sma50 = last(SMA.calculate({ values: closes, period: 50 }));
  const close = closes[closes.length - 1];
  if (sma20 === undefined || sma50 === undefined) return 'UNKNOWN';
  if (close > sma20 && sma20 > sma50) return 'BULLISH';
  if (close < sma20 && close < sma50) return 'BEARISH';
  return 'NEUTRAL';
}

function computeReportMetrics(
  symbol: string,
  barsEvaluated: number,
  trades: BacktestTrade[]
): BacktestReport {
  const totalTrades = trades.length;
  const wins = trades.filter((t) => t.netReturnPercent > 0).length;
  const losses = totalTrades - wins;
  const winRatePercent = totalTrades > 0 ? round2((wins / totalTrades) * 100) : 0;

  const grossWins = trades.filter((t) => t.netReturnPercent > 0).reduce((s, t) => s + t.netReturnPercent, 0);
  const grossLossesAbs = Math.abs(
    trades.filter((t) => t.netReturnPercent <= 0).reduce((s, t) => s + t.netReturnPercent, 0)
  );
  const profitFactor =
    grossLossesAbs > 0 ? round2(grossWins / grossLossesAbs) : grossWins > 0 ? 99.99 : 0;

  const expectancyPercent =
    totalTrades > 0 ? round2(trades.reduce((s, t) => s + t.netReturnPercent, 0) / totalTrades) : 0;
  const expectancyR =
    totalTrades > 0 ? round2(trades.reduce((s, t) => s + t.rMultiple, 0) / totalTrades) : 0;

  // Compound equity curve for total return & max drawdown
  let equity = 1.0;
  let peak = 1.0;
  let maxDd = 0;
  for (const t of trades) {
    equity *= 1 + t.netReturnPercent / 100;
    if (equity > peak) peak = equity;
    const dd = peak > 0 ? ((peak - equity) / peak) * 100 : 0;
    if (dd > maxDd) maxDd = dd;
  }
  const totalReturnPercent = round2((equity - 1) * 100);
  const maxDrawdownPercent = round2(maxDd);

  // Per-trade annualized Sharpe & Sortino estimates
  let sharpeRatio = 0;
  let sortinoRatio = 0;
  if (totalTrades >= 2) {
    const rets = trades.map((t) => t.netReturnPercent);
    const mean = rets.reduce((a, b) => a + b, 0) / totalTrades;
    const variance = rets.reduce((s, r) => s + Math.pow(r - mean, 2), 0) / (totalTrades - 1);
    const std = Math.sqrt(variance);
    const avgHold = Math.max(1, trades.reduce((s, t) => s + t.holdingDays, 0) / totalTrades);
    const tradesPerYear = 252 / avgHold;
    if (std > 0) sharpeRatio = round2((mean / std) * Math.sqrt(tradesPerYear));

    const downside = rets.filter((r) => r < 0);
    if (downside.length > 0) {
      const ddVar = downside.reduce((s, r) => s + r * r, 0) / totalTrades;
      const ddStd = Math.sqrt(ddVar);
      if (ddStd > 0) sortinoRatio = round2((mean / ddStd) * Math.sqrt(tradesPerYear));
    }
  }

  const avgHoldingDays =
    totalTrades > 0 ? round2(trades.reduce((s, t) => s + t.holdingDays, 0) / totalTrades) : 0;

  const byRegime: Record<string, RegimeStats> = {};
  for (const reg of ['BULLISH', 'NEUTRAL', 'BEARISH', 'UNKNOWN']) {
    const rt = trades.filter((t) => t.regimeAtEntry === reg);
    if (rt.length > 0) {
      const rWins = rt.filter((t) => t.netReturnPercent > 0).length;
      const rAvg = rt.reduce((s, t) => s + t.netReturnPercent, 0) / rt.length;
      byRegime[reg] = {
        trades: rt.length,
        winRatePercent: round2((rWins / rt.length) * 100),
        avgNetReturnPercent: round2(rAvg),
      };
    }
  }

  return {
    symbol,
    barsEvaluated,
    totalTrades,
    wins,
    losses,
    winRatePercent,
    profitFactor,
    expectancyPercent,
    expectancyR,
    totalReturnPercent,
    maxDrawdownPercent,
    sharpeRatio,
    sortinoRatio,
    avgHoldingDays,
    byRegime,
    trades,
  };
}

export function runBacktestOnCandles(
  stock: StockMeta,
  candles: Candle[],
  options: BacktestOptions = {}
): BacktestReport {
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = '1'; // Never pollute data/signal_history.json during backtests

  try {
    const warmup = options.warmupBars ?? 60;
    const maxHold = options.maxHoldingBars ?? 20;
    const costs = options.costModel ?? DEFAULT_EGX_COSTS;
    const roundTripCostPct =
      2 * (costs.brokeragePerSidePct + costs.exchangeFeesPerSidePct + costs.slippagePerSidePct);

    const startIdx = Math.max(warmup, options.startIndex ?? warmup);
    const endIdx = Math.min(candles.length - 2, options.endIndex ?? candles.length - 2);

    if (endIdx <= startIdx) {
      return computeReportMetrics(stock.symbol, 0, []);
    }

    const detector = new SignalDetectorService();
    const trades: BacktestTrade[] = [];

    let openPos: {
      entryDate: string;
      entryPrice: number;
      stopLoss: number;
      target1: number;
      riskPerShare: number;
      entryIdx: number;
      regime: MarketRegime;
    } | null = null;

    const bench = options.benchmarkCandles;
    const benchIndexByDate = new Map<string, number>();
    if (bench && bench.length > 0) {
      for (let k = 0; k < bench.length; k++) {
        benchIndexByDate.set(bench[k].date.toISOString().slice(0, 10), k);
      }
    }

    for (let i = startIdx; i <= endIdx; i++) {
      const bar = candles[i];
      const prevBar = candles[i - 1];
      const nextBar = candles[i + 1];
      const dateStr = bar.date.toISOString().slice(0, 10);

      const indicators = buildPointInTimeIndicators(candles, i);
      const benchIdx = bench ? benchIndexByDate.get(dateStr) : undefined;
      const regime =
        bench && benchIdx !== undefined
          ? inferRegimeAtBar(bench, benchIdx)
          : inferRegimeAtBar(candles, i);

      const change = bar.close - prevBar.close;
      const changePercent = prevBar.close > 0 ? (change / prevBar.close) * 100 : 0;

      const avgVolSlice = candles.slice(Math.max(0, i - 30), i).map((c) => c.volume);
      const avgVolume = avgVolSlice.length > 0 ? avgVolSlice.reduce((a, b) => a + b, 0) / avgVolSlice.length : bar.volume;

      const quote: StockQuote = {
        symbol: stock.symbol,
        yahooSymbol: stock.yahooSymbol,
        nameEn: stock.nameEn,
        nameAr: stock.nameAr,
        currentPrice: bar.close,
        previousClose: prevBar.close,
        change: round2(change),
        changePercent: round2(changePercent),
        dayHigh: bar.high,
        dayLow: bar.low,
        fiftyTwoWeekHigh: Math.max(...candles.slice(Math.max(0, i - 252), i + 1).map((c) => c.high)),
        fiftyTwoWeekLow: Math.min(...candles.slice(Math.max(0, i - 252), i + 1).map((c) => c.low)),
        volume: bar.volume,
        avgVolume: Math.round(avgVolume),
      };

      const benchCtx: BenchmarkContext = {
        weightOverrides: options.weightOverrides,
        thresholdOverrides: options.thresholdOverrides,
        usdEgpRate: 49.5,
        marketBreadthAbove50Percent: options.breadthByDate?.get(dateStr),
        sectors: options.sectorContextsByDate?.get(dateStr),
      };
      if (bench && benchIdx !== undefined) {
        const bCloses = bench.slice(0, benchIdx + 1).map((c) => c.close);
        benchCtx.egx30 = {
          close: bCloses[bCloses.length - 1],
          perfW: pctChange(bCloses, 5),
          perf1M: pctChange(bCloses, 21),
          perf3M: pctChange(bCloses, 63),
        };
      }

      // Conservative neutral fair value proxy (bar close * 1.15, MEDIUM) so backtest
      // avoids look-ahead leakage from today's earnings/fair value into historical bars!
      const analysis = detector.analyzeStockWithIndicators(
        stock,
        quote,
        indicators,
        round2(bar.close * 1.15),
        'MEDIUM',
        regime,
        benchCtx
      );

      // Exit evaluation on current bar (conservative: SL checked before TP1)
      const isWeeklyMode = options.mode === 'WEEKLY' && Boolean(analysis.weeklyRec);
      const effSignal = isWeeklyMode ? analysis.weeklyRec!.signal : analysis.signalType;
      const effStopLoss = isWeeklyMode ? analysis.weeklyRec!.stopLoss : analysis.suggestedStopLoss;
      const effTarget1 = isWeeklyMode ? analysis.weeklyRec!.target1 : analysis.suggestedTarget.target1;

      if (openPos) {
        let exitPrice: number | null = null;
        let exitReason: BacktestTrade['exitReason'] | null = null;
        const holdDays = i - openPos.entryIdx;

        if (bar.low <= openPos.stopLoss) {
          exitPrice = openPos.stopLoss;
          exitReason = 'SL';
        } else if (bar.high >= openPos.target1) {
          exitPrice = openPos.target1;
          exitReason = 'TP1';
        } else if (effSignal === 'SELL' || effSignal === 'STRONG_SELL') {
          exitPrice = nextBar.open;
          exitReason = 'SELL_SIGNAL';
        } else if (holdDays >= maxHold) {
          exitPrice = nextBar.open;
          exitReason = 'TIME_STOP';
        }

        if (exitPrice !== null && exitReason !== null) {
          const grossPct = ((exitPrice - openPos.entryPrice) / openPos.entryPrice) * 100;
          const netPct = grossPct - roundTripCostPct;
          const rMult =
            openPos.riskPerShare > 0
              ? (exitPrice - openPos.entryPrice) / openPos.riskPerShare
              : 0;
          trades.push({
            symbol: stock.symbol,
            entryDate: openPos.entryDate,
            exitDate: bar.date.toISOString().slice(0, 10),
            entryPrice: round2(openPos.entryPrice),
            exitPrice: round2(exitPrice),
            exitReason,
            holdingDays: Math.max(1, holdDays),
            grossReturnPercent: round2(grossPct),
            netReturnPercent: round2(netPct),
            rMultiple: round2(rMult),
            regimeAtEntry: openPos.regime,
          });
          openPos = null;
        }
      } else if (effSignal === 'BUY' || effSignal === 'STRONG_BUY') {
        // Enter strictly at NEXT bar's open (zero look-ahead)
        const entryPrice = nextBar.open;
        if (entryPrice > 0 && effStopLoss < entryPrice) {
          openPos = {
            entryDate: nextBar.date.toISOString().slice(0, 10),
            entryPrice,
            stopLoss: effStopLoss,
            target1: effTarget1 > entryPrice
              ? effTarget1
              : round2(entryPrice * 1.05),
            riskPerShare: Math.max(entryPrice * 0.005, entryPrice - effStopLoss),
            entryIdx: i + 1,
            regime,
          };
        }
      }
    }

    // Close remaining open position at final bar close
    if (openPos) {
      const lastBar = candles[candles.length - 1];
      const grossPct = ((lastBar.close - openPos.entryPrice) / openPos.entryPrice) * 100;
      const netPct = grossPct - roundTripCostPct;
      trades.push({
        symbol: stock.symbol,
        entryDate: openPos.entryDate,
        exitDate: lastBar.date.toISOString().slice(0, 10),
        entryPrice: round2(openPos.entryPrice),
        exitPrice: round2(lastBar.close),
        exitReason: 'EOD',
        holdingDays: Math.max(1, candles.length - 1 - openPos.entryIdx),
        grossReturnPercent: round2(grossPct),
        netReturnPercent: round2(netPct),
        rMultiple: round2((lastBar.close - openPos.entryPrice) / openPos.riskPerShare),
        regimeAtEntry: openPos.regime,
      });
    }

    return computeReportMetrics(stock.symbol, endIdx - startIdx + 1, trades);
  } finally {
    if (prevVercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = prevVercel;
  }
}

export function runWalkForwardBacktest(
  stock: StockMeta,
  candles: Candle[],
  options: BacktestOptions = {}
): WalkForwardResult {
  const warmup = options.warmupBars ?? 60;
  const totalEvalBars = Math.max(0, candles.length - 2 - warmup);
  const splitIdx = warmup + Math.floor(totalEvalBars * 0.7);

  const inSample = runBacktestOnCandles(stock, candles, {
    ...options,
    warmupBars: warmup,
    startIndex: warmup,
    endIndex: Math.max(warmup, splitIdx - 1),
  });
  const outOfSample = runBacktestOnCandles(stock, candles, {
    ...options,
    warmupBars: warmup,
    startIndex: splitIdx,
    endIndex: candles.length - 2,
  });
  const full = runBacktestOnCandles(stock, candles, { ...options, warmupBars: warmup });

  return { inSample, outOfSample, full };
}

export function runPillarAblation(
  stock: StockMeta,
  candles: Candle[],
  options: BacktestOptions = {}
): AblationResult {
  const baseline = runBacktestOnCandles(stock, candles, options);
  const pillarKeys: Array<keyof PillarBreakdown> = [
    'trendStructure',
    'momentumTiming',
    'volumeLiquidity',
    'sectorLiquidity',
    'sectorRelativeStrength',
    'fundamentalValuation',
    'macroContext',
  ];

  const ablations: AblationRow[] = pillarKeys.map((key) => {
    const ablated = runBacktestOnCandles(stock, candles, {
      ...options,
      weightOverrides: { ...(options.weightOverrides || {}), [key]: 0 },
    });
    return {
      removedPillar: key,
      totalReturnPercent: ablated.totalReturnPercent,
      totalReturnDelta: round2(ablated.totalReturnPercent - baseline.totalReturnPercent),
      winRateDelta: round2(ablated.winRatePercent - baseline.winRatePercent),
      profitFactorDelta: round2(ablated.profitFactor - baseline.profitFactor),
      totalTrades: ablated.totalTrades,
    };
  });

  return { baseline, ablations };
}
