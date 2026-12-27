import { INITIAL_STOCKS, StockMeta } from '../constants/stocks';
import { Candle, PillarBreakdown } from '../types/stock';
import { fetchYahooHistoricalCandles } from '../backtest/historicalCandleFetcher';
import {
  BacktestReport,
  BacktestTrade,
  buildCompositeBenchmark,
  runPillarAblation,
  runWalkForwardBacktest,
} from '../backtest/egxBacktester';

interface Profile {
  name: string;
  weights: Partial<Record<keyof PillarBreakdown, number>>;
  thresholds: { buy: number; strongBuy: number; riskOffBuy: number; riskOffStrongBuy: number };
}

const UNIVERSE = [
  'COMI', 'TMGH', 'SWDY', 'ABUK', 'AMOC', 'ETEL',
  'ORAS', 'ADIB', 'JUFO', 'EFID', 'ORWE', 'EGAL',
  'FWRY', 'HRHO', 'SKPC', 'MFPC', 'PHDC', 'HELI',
  'EMFD', 'CLHO',
];

const PROFILES: Profile[] = [
  {
    name: 'A_Baseline',
    weights: {
      trendStructure: 0.22,
      momentumTiming: 0.14,
      volumeLiquidity: 0.16,
      sectorLiquidity: 0.10,
      sectorRelativeStrength: 0.13,
      fundamentalValuation: 0.15,
      macroContext: 0.10,
    },
    thresholds: { buy: 25, strongBuy: 60, riskOffBuy: 40, riskOffStrongBuy: 75 },
  },
  {
    name: 'B_RS_Momentum',
    weights: {
      trendStructure: 0.18,
      momentumTiming: 0.18,
      volumeLiquidity: 0.16,
      sectorLiquidity: 0.10,
      sectorRelativeStrength: 0.18,
      fundamentalValuation: 0.10,
      macroContext: 0.10,
    },
    thresholds: { buy: 30, strongBuy: 65, riskOffBuy: 45, riskOffStrongBuy: 75 },
  },
  {
    name: 'C_Selective',
    weights: {
      trendStructure: 0.22,
      momentumTiming: 0.14,
      volumeLiquidity: 0.16,
      sectorLiquidity: 0.10,
      sectorRelativeStrength: 0.13,
      fundamentalValuation: 0.15,
      macroContext: 0.10,
    },
    thresholds: { buy: 35, strongBuy: 65, riskOffBuy: 50, riskOffStrongBuy: 80 },
  },
  {
    name: 'D_Vol_RS',
    weights: {
      trendStructure: 0.15,
      momentumTiming: 0.18,
      volumeLiquidity: 0.20,
      sectorLiquidity: 0.12,
      sectorRelativeStrength: 0.15,
      fundamentalValuation: 0.10,
      macroContext: 0.10,
    },
    thresholds: { buy: 30, strongBuy: 65, riskOffBuy: 45, riskOffStrongBuy: 75 },
  },
  {
    name: 'E_Trend_Strict',
    weights: {
      trendStructure: 0.23,
      momentumTiming: 0.13,
      volumeLiquidity: 0.16,
      sectorLiquidity: 0.10,
      sectorRelativeStrength: 0.18,
      fundamentalValuation: 0.10,
      macroContext: 0.10,
    },
    thresholds: { buy: 35, strongBuy: 65, riskOffBuy: 50, riskOffStrongBuy: 80 },
  },
  {
    name: 'F_MeanRev_Bal',
    weights: {
      trendStructure: 0.15,
      momentumTiming: 0.22,
      volumeLiquidity: 0.15,
      sectorLiquidity: 0.10,
      sectorRelativeStrength: 0.13,
      fundamentalValuation: 0.15,
      macroContext: 0.10,
    },
    thresholds: { buy: 35, strongBuy: 65, riskOffBuy: 50, riskOffStrongBuy: 80 },
  },
];

interface AggregateMetrics {
  trades: number;
  winPct: number;
  pf: number;
  expectancyPct: number;
  avgMaxDdPct: number;
  avgSharpe: number;
}

function aggregate(reports: BacktestReport[]): AggregateMetrics {
  const allTrades: BacktestTrade[] = reports.flatMap((r) => r.trades);
  const n = allTrades.length;
  const wins = allTrades.filter((t) => t.netReturnPercent > 0).length;
  const grossWin = allTrades.filter((t) => t.netReturnPercent > 0).reduce((s, t) => s + t.netReturnPercent, 0);
  const grossLoss = Math.abs(
    allTrades.filter((t) => t.netReturnPercent <= 0).reduce((s, t) => s + t.netReturnPercent, 0)
  );
  const pf = grossLoss > 0 ? grossWin / grossLoss : grossWin > 0 ? 99.99 : 0;
  const expectancyPct = n > 0 ? allTrades.reduce((s, t) => s + t.netReturnPercent, 0) / n : 0;

  const activeReports = reports.filter((r) => r.totalTrades > 0);
  const avgMaxDdPct =
    activeReports.length > 0
      ? activeReports.reduce((s, r) => s + r.maxDrawdownPercent, 0) / activeReports.length
      : 0;
  const avgSharpe =
    activeReports.length > 0
      ? activeReports.reduce((s, r) => s + r.sharpeRatio, 0) / activeReports.length
      : 0;

  return {
    trades: n,
    winPct: n > 0 ? Number(((wins / n) * 100).toFixed(1)) : 0,
    pf: Number(pf.toFixed(2)),
    expectancyPct: Number(expectancyPct.toFixed(2)),
    avgMaxDdPct: Number(avgMaxDdPct.toFixed(2)),
    avgSharpe: Number(avgSharpe.toFixed(2)),
  };
}

function fmtAgg(m: AggregateMetrics): string {
  return `T=${String(m.trades).padStart(3)} | Win=${m.winPct.toFixed(1).padStart(5)}% | PF=${m.pf.toFixed(2).padStart(5)} | Exp=${(m.expectancyPct >= 0 ? '+' : '') + m.expectancyPct.toFixed(2)}% | DD=${m.avgMaxDdPct.toFixed(1)}% | Sh=${m.avgSharpe.toFixed(2)}`;
}

async function fetchUniverse(symbols: string[], range: string = '2y'): Promise<Map<string, Candle[]>> {
  const map = new Map<string, Candle[]>();
  const batchSize = 4;
  for (let i = 0; i < symbols.length; i += batchSize) {
    const chunk = symbols.slice(i, i + batchSize);
    const results = await Promise.all(
      chunk.map(async (sym) => ({ sym, candles: await fetchYahooHistoricalCandles(sym, range) }))
    );
    for (const r of results) {
      if (r.candles.length >= 80) {
        map.set(r.sym, r.candles);
      } else {
        console.log(`⚠️ Skipping ${r.sym}: only ${r.candles.length} bars`);
      }
    }
    if (i + batchSize < symbols.length) {
      await new Promise((res) => setTimeout(res, 150));
    }
  }
  return map;
}

function getStockMeta(sym: string): StockMeta {
  return (
    INITIAL_STOCKS.find((s) => s.symbol.toUpperCase() === sym) || {
      symbol: sym,
      yahooSymbol: `${sym}.CA`,
      nameEn: sym,
      nameAr: sym,
      sector: sym === 'COMI' || sym === 'ADIB' ? 'Banking' : 'General',
    }
  );
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const rangeArg = rawArgs.find((a) => a.startsWith('--range='));
  const range = rangeArg ? rangeArg.split('=')[1] : '2y';
  const args = rawArgs.filter((a) => !a.startsWith('--')).map((s) => s.toUpperCase());
  const symbols = args.length > 0 ? args : UNIVERSE;

  console.log(`\n🔬 EGX Multi-Stock Signal Weight Calibration (${symbols.length} tickers, range=${range}, 0.50% round-trip EGX costs)`);
  const candlesMap = await fetchUniverse(symbols, range);
  console.log(`✅ Loaded ${candlesMap.size}/${symbols.length} tickers with >= 80 daily bars`);

  if (candlesMap.size < 2) {
    console.error('Need at least 2 symbols for composite EGX benchmark.');
    process.exit(1);
  }

  const { benchmarkCandles, breadthByDate, sectorContextsByDate } = buildCompositeBenchmark(candlesMap);
  console.log(`📈 Composite EGX Benchmark built: ${benchmarkCandles.length} bars, ${breadthByDate.size} breadth days, ${sectorContextsByDate.size} sector days\n`);

  console.log('═══ Profile Comparison (IS = first 70% | OOS = last 30%) ═══');
  let baselineIs: AggregateMetrics | null = null;
  let baselineOos: AggregateMetrics | null = null;

  for (const p of PROFILES) {
    const isReports: BacktestReport[] = [];
    const oosReports: BacktestReport[] = [];

    for (const [sym, candles] of candlesMap.entries()) {
      const wf = runWalkForwardBacktest(getStockMeta(sym), candles, {
        warmupBars: 60,
        maxHoldingBars: 20,
        benchmarkCandles,
        breadthByDate,
        sectorContextsByDate,
        weightOverrides: p.weights,
        thresholdOverrides: p.thresholds,
      });
      isReports.push(wf.inSample);
      oosReports.push(wf.outOfSample);
    }

    const isAgg = aggregate(isReports);
    const oosAgg = aggregate(oosReports);
    if (p.name === 'A_Baseline') {
      baselineIs = isAgg;
      baselineOos = oosAgg;
    }

    const beatsBoth =
      baselineIs &&
      baselineOos &&
      p.name !== 'A_Baseline' &&
      oosAgg.trades >= 10 &&
      isAgg.pf > baselineIs.pf &&
      isAgg.expectancyPct > baselineIs.expectancyPct &&
      oosAgg.pf > baselineOos.pf &&
      oosAgg.expectancyPct > baselineOos.expectancyPct;

    console.log(`\n${p.name}${beatsBoth ? '  ⭐ BEATS BASELINE IS+OOS' : ''}`);
    console.log(`  IS : ${fmtAgg(isAgg)}`);
    console.log(`  OOS: ${fmtAgg(oosAgg)}`);
  }

  // Weekly (1-4W) swing mode summary
  const weeklyIs: BacktestReport[] = [];
  const weeklyOos: BacktestReport[] = [];
  for (const [sym, candles] of candlesMap.entries()) {
    const wfW = runWalkForwardBacktest(getStockMeta(sym), candles, {
      warmupBars: 60,
      maxHoldingBars: 20,
      mode: 'WEEKLY',
      benchmarkCandles,
      breadthByDate,
      sectorContextsByDate,
    });
    weeklyIs.push(wfW.inSample);
    weeklyOos.push(wfW.outOfSample);
  }
  console.log('\n═══ Weekly Swing Mode (1-4 Weeks) ═══');
  console.log(`  IS : ${fmtAgg(aggregate(weeklyIs))}`);
  console.log(`  OOS: ${fmtAgg(aggregate(weeklyOos))}`);

  // Aggregate 7-pillar ablation on A_Baseline across full universe
  console.log(`\n═══ Aggregate 7-Pillar Ablation (A_Baseline, Full ${range.toUpperCase()}) ═══`);
  const pillarTotals = new Map<keyof PillarBreakdown, { retSum: number; winSum: number; pfSum: number; count: number }>();

  for (const [sym, candles] of candlesMap.entries()) {
    const abl = runPillarAblation(getStockMeta(sym), candles, {
      warmupBars: 60,
      maxHoldingBars: 20,
      benchmarkCandles,
      breadthByDate,
      sectorContextsByDate,
    });
    for (const row of abl.ablations) {
      const acc = pillarTotals.get(row.removedPillar) || { retSum: 0, winSum: 0, pfSum: 0, count: 0 };
      acc.retSum += row.totalReturnDelta;
      acc.winSum += row.winRateDelta;
      acc.pfSum += row.profitFactorDelta;
      acc.count++;
      pillarTotals.set(row.removedPillar, acc);
    }
  }

  for (const [pillar, acc] of pillarTotals.entries()) {
    const dRet = acc.retSum / acc.count;
    const dWin = acc.winSum / acc.count;
    const dPf = acc.pfSum / acc.count;
    console.log(
      `  - ${pillar.padEnd(23)} | Avg ΔRet: ${(dRet >= 0 ? '+' : '') + dRet.toFixed(2)}% | Avg ΔWin: ${(dWin >= 0 ? '+' : '') + dWin.toFixed(1)}% | Avg ΔPF: ${(dPf >= 0 ? '+' : '') + dPf.toFixed(2)}`
    );
  }
}

main().catch((err) => {
  console.error('Calibration failed:', err);
  process.exit(1);
});
