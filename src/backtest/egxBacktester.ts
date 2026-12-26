import { ADX, ATR, EMA, MACD, MFI, ROC, RSI, SMA, Stochastic } from 'technicalindicators';
import {
  BenchmarkContext,
  Candle,
  MarketRegime,
  PillarBreakdown,
  StockQuote,
  TechnicalIndicators,
} from '../types/stock';
import { StockMeta } from '../constants/stocks';
import { SignalDetectorService } from '../services/signalDetector';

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
  weightOverrides?: Partial<Record<keyof PillarBreakdown, number>>;
  thresholdOverrides?: BenchmarkContext['thresholdOverrides'];
  startIndex?: number;
  endIndex?: number;
}

export interface CompositeBenchmarkResult {
  benchmarkCandles: Candle[];
  breadthByDate: Map<string, number>;
}

/**
 * Builds a point-in-time base-100 equal-weight EGX composite index AND
 * daily market breadth (% of constituents >= their 50-bar SMA) from a map
 * of constituent daily candle arrays.
 */
export function buildCompositeBenchmark(
  stockCandlesMap: Map<string, Candle[]>
): CompositeBenchmarkResult {
  const symbols = Array.from(stockCandlesMap.keys());
  const breadthByDate = new Map<string, number>();
  if (symbols.length === 0) {
    return { benchmarkCandles: [], breadthByDate };
  }

  // Precompute date -> { close, above50 } lookup per symbol (strictly point-in-time)
  const dateSet = new Set<string>();
  const perSymByDate = new Map<string, Map<string, { close: number; prevClose?: number; above50?: boolean; date: Date }>>();

  for (const sym of symbols) {
    const arr = stockCandlesMap.get(sym) || [];
    const byDate = new Map<string, { close: number; prevClose?: number; above50?: boolean; date: Date }>();
    const closes = arr.map((c) => c.close);

    for (let i = 0; i < arr.length; i++) {
      const ds = arr[i].date.toISOString().slice(0, 10);
      dateSet.add(ds);
      let above50: boolean | undefined;
      if (i >= 49) {
        const win = closes.slice(i - 49, i + 1);
        const sma50 = win.reduce((a, b) => a + b, 0) / 50;
        above50 = closes[i] >= sma50;
      }
      byDate.set(ds, {
        close: arr[i].close,
        prevClose: i > 0 ? arr[i - 1].close : undefined,
        above50,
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
  }

  return { benchmarkCandles, breadthByDate };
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

  return {
    rsi: rsiVal !== undefined ? Number(rsiVal.toFixed(2)) : 50,
    sma20: sma20Val !== undefined ? Number(sma20Val.toFixed(2)) : price,
    sma50: sma50Val !== undefined ? Number(sma50Val.toFixed(2)) : price,
    sma200: sma200Val !== undefined ? Number(sma200Val.toFixed(2)) : undefined,
    ema20: ema20Val !== undefined ? Number(ema20Val.toFixed(2)) : undefined,
    ema50: ema50Val !== undefined ? Number(ema50Val.toFixed(2)) : undefined,
    ema200: ema200Val !== undefined ? Number(ema200Val.toFixed(2)) : undefined,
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
        } else if (analysis.signalType === 'SELL' || analysis.signalType === 'STRONG_SELL') {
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
      } else if (analysis.signalType === 'BUY' || analysis.signalType === 'STRONG_BUY') {
        // Enter strictly at NEXT bar's open (zero look-ahead)
        const entryPrice = nextBar.open;
        if (entryPrice > 0 && analysis.suggestedStopLoss < entryPrice) {
          openPos = {
            entryDate: nextBar.date.toISOString().slice(0, 10),
            entryPrice,
            stopLoss: analysis.suggestedStopLoss,
            target1: analysis.suggestedTarget.target1 > entryPrice
              ? analysis.suggestedTarget.target1
              : round2(entryPrice * 1.05),
            riskPerShare: Math.max(entryPrice * 0.005, entryPrice - analysis.suggestedStopLoss),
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
