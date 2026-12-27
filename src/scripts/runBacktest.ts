import fs from 'fs';
import path from 'path';
import { INITIAL_STOCKS, StockMeta } from '../constants/stocks';
import { fetchYahooHistoricalCandles } from '../backtest/historicalCandleFetcher';
import { Candle } from '../types/stock';
import { buildCompositeBenchmark, runPillarAblation, runWalkForwardBacktest } from '../backtest/egxBacktester';
import { evaluateShadowTelemetry } from '../backtest/shadowTelemetry';

function fmtReport(label: string, r: ReturnType<typeof runWalkForwardBacktest>['full']): string {
  return (
    `  ${label.padEnd(13)} | Trades: ${String(r.totalTrades).padStart(3)} | ` +
    `Win%: ${r.winRatePercent.toFixed(1).padStart(5)}% | PF: ${r.profitFactor.toFixed(2).padStart(5)} | ` +
    `Ret: ${(r.totalReturnPercent >= 0 ? '+' : '') + r.totalReturnPercent.toFixed(2)}% | ` +
    `MaxDD: ${r.maxDrawdownPercent.toFixed(2)}% | Sharpe: ${r.sharpeRatio.toFixed(2)} | ` +
    `AvgHold: ${r.avgHoldingDays.toFixed(1)}d`
  );
}

async function main(): Promise<void> {
  const rawArgs = process.argv.slice(2);
  const rangeArg = rawArgs.find((a) => a.startsWith('--range='));
  const range = rangeArg ? rangeArg.split('=')[1] : '2y';
  const modeArg = rawArgs.find((a) => a.startsWith('--mode='));
  const mode: 'MAIN' | 'WEEKLY' = modeArg && modeArg.split('=')[1].toLowerCase() === 'weekly' ? 'WEEKLY' : 'MAIN';
  const args = rawArgs.filter((a) => !a.startsWith('--')).map((s) => s.toUpperCase());
  const symbols = args.length > 0 ? args : ['COMI', 'ABUK', 'AMOC'];

  console.log(`\n📊 EGX Walk-Forward Backtest & Pillar Ablation (mode=${mode}, range=${range}, 0.50% round-trip EGX costs)`);
  console.log(`Symbols: ${symbols.join(', ')}\n`);

  const latestPrices = new Map<string, number>();
  const candlesBySym = new Map<string, Candle[]>();

  for (const sym of symbols) {
    const candles = await fetchYahooHistoricalCandles(sym, range);
    if (candles.length < 80) {
      console.log(`⚠️ ${sym}: insufficient historical bars (${candles.length} < 80). Skipping.\n`);
      continue;
    }
    candlesBySym.set(sym, candles);
    latestPrices.set(sym, candles[candles.length - 1].close);
  }

  const hasComposite = candlesBySym.size >= 2;
  const { benchmarkCandles, breadthByDate, sectorContextsByDate } = hasComposite
    ? buildCompositeBenchmark(candlesBySym)
    : { benchmarkCandles: undefined, breadthByDate: undefined, sectorContextsByDate: undefined };

  if (hasComposite && benchmarkCandles) {
    console.log(`Composite EGX Benchmark: ${benchmarkCandles.length} aligned bars across ${candlesBySym.size} stocks\n`);
  }

  for (const [sym, candles] of candlesBySym.entries()) {
    const meta: StockMeta =
      INITIAL_STOCKS.find((s) => s.symbol.toUpperCase() === sym) || {
        symbol: sym,
        yahooSymbol: `${sym}.CA`,
        nameEn: sym,
        nameAr: sym,
        sector: sym === 'COMI' ? 'Banking' : 'General',
      };

    const opts = { warmupBars: 60, maxHoldingBars: 20, mode, benchmarkCandles, breadthByDate, sectorContextsByDate };
    const wf = runWalkForwardBacktest(meta, candles, opts);
    console.log(`═══ ${sym} (${candles.length} daily bars: ${candles[0].date.toISOString().slice(0, 10)} → ${candles[candles.length - 1].date.toISOString().slice(0, 10)}) ═══`);
    console.log(fmtReport('In-Sample', wf.inSample));
    console.log(fmtReport('Out-of-Sample', wf.outOfSample));
    console.log(fmtReport(`Full ${range.toUpperCase()}`, wf.full));

    const abl = runPillarAblation(meta, candles, opts);
    console.log('  Pillar Ablation (Δ when pillar weight set to 0):');
    for (const row of abl.ablations) {
      const sign = row.totalReturnDelta >= 0 ? '+' : '';
      console.log(
        `    - ${row.removedPillar.padEnd(23)} | ΔRet: ${sign}${row.totalReturnDelta.toFixed(2)}% | ΔWin: ${(row.winRateDelta >= 0 ? '+' : '') + row.winRateDelta.toFixed(1)}% | ΔPF: ${(row.profitFactorDelta >= 0 ? '+' : '') + row.profitFactorDelta.toFixed(2)} | Trades: ${row.totalTrades}`
      );
    }
    console.log('');
  }

  // Shadow telemetry from signal_history.json if present
  const histPath = path.join(process.cwd(), 'data', 'signal_history.json');
  if (fs.existsSync(histPath)) {
    try {
      const entries = JSON.parse(fs.readFileSync(histPath, 'utf-8'));
      if (Array.isArray(entries) && entries.length > 0) {
        const telemetry = evaluateShadowTelemetry(entries, latestPrices);
        console.log(`═══ Shadow Telemetry (${telemetry.totalSignals} logged signals) ═══`);
        console.log(`  By Signal:     ${JSON.stringify(telemetry.bySignalType)}`);
        console.log(`  Avg Complete:  ${telemetry.avgCompletenessPercent}%`);
        console.log(`  Top Vetoes:    ${JSON.stringify(telemetry.topVetoes)}`);
        if (telemetry.buyEvaluatedCount > 0) {
          console.log(
            `  BUY Forward:   ${telemetry.buyEvaluatedCount} evaluated | Win%: ${telemetry.buyWinRatePercent}% | AvgRet: ${telemetry.avgBuyReturnPercent}%`
          );
        }
      }
    } catch (_) {
      // Ignore malformed history
    }
  }
}

main().catch((err) => {
  console.error('Backtest failed:', err);
  process.exit(1);
});
