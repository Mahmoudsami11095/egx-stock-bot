import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { SignalDetectorService } from '../services/signalDetector';
import { IntradayTrackerService } from '../services/intradayTracker';
import { SignalStore } from '../services/signals/signalStore';
import { isEgxAfterClose, isEgxMarketOpen, isEgxTradingDay } from '../services/signals/egxCalendar';
import {
  applyHardVetoes,
  computeInvestorFlowScore,
  computeStructuralTradePlan,
  evaluateCatalystStatus,
  loadStockasticLive,
  resolveCanonicalSector,
  resolveEnrichedFundamentals,
  scoreMacroContext,
  scoreNewsSnippetsSentiment,
  scoreSectorAndRelativeStrength,
  scoreVolumeAndLiquidity,
} from '../services/signals';
import { buildCompositeBenchmark, runBacktestOnCandles, runPillarAblation, runWalkForwardBacktest } from '../backtest/egxBacktester';
import { evaluateShadowTelemetry } from '../backtest/shadowTelemetry';
import { BenchmarkContext, Candle, SectorContext, StockQuote, TechnicalIndicators } from '../types/stock';
import { StockMeta } from '../constants/stocks';

const sampleStock: StockMeta = {
  symbol: 'COMI',
  yahooSymbol: 'COMI.CA',
  nameEn: 'Commercial International Bank',
  nameAr: 'البنك التجاري الدولي',
  sector: 'Banking',
};

function makeQuote(overrides: Partial<StockQuote> = {}): StockQuote {
  return {
    symbol: 'COMI',
    yahooSymbol: 'COMI.CA',
    nameEn: 'Commercial International Bank',
    nameAr: 'البنك التجاري الدولي',
    currentPrice: 100,
    previousClose: 98,
    change: 2,
    changePercent: 2.04,
    dayHigh: 101,
    dayLow: 98,
    fiftyTwoWeekHigh: 120,
    fiftyTwoWeekLow: 70,
    volume: 1_500_000,
    avgVolume: 750_000,
    dividendYield: 4.0,
    ...overrides,
  };
}

function makeIndicators(overrides: Partial<TechnicalIndicators> = {}): TechnicalIndicators {
  return {
    rsi: 55,
    sma20: 96,
    sma50: 92,
    macd: { macd: 1.5, signal: 0.8, histogram: 0.7 },
    adx: 30,
    atr: 2.0,
    support: 96,
    resistance: 112,
    volumeSpike: true,
    volumeRatio: 2.0,
    openPrice: 98.5,
    ema20: 97,
    ema50: 93,
    ema200: 85,
    sma200: 84,
    ema20Weekly: 94,
    sma50Weekly: 86,
    rsiWeekly: 58,
    adxPlusDi: 32,
    adxMinusDi: 14,
    stochK: 55,
    stochD: 45,
    roc: 6.5,
    cmf: 0.18,
    mfi: 58,
    vwap: 99,
    pivotMiddle: 97,
    pivotS1: 94,
    pivotS2: 90,
    pivotR1: 112,
    pivotR2: 120,
    perfW: 4,
    perf1M: 10,
    perf3M: 18,
    roe: 28,
    netMargin: 42,
    revenueGrowthYoy: 22,
    freeCashFlowTtm: 15_000_000_000,
    ...overrides,
  };
}

const bullBenchmark: BenchmarkContext = {
  egx30: { close: 50000, perfW: 1, perf1M: 2, perf3M: 5 },
  egx70: { close: 16000, perfW: 1.5, perf1M: 3, perf3M: 6 },
  usdEgpRate: 49.5,
};

async function runTests(): Promise<void> {
  const prevVercel = process.env.VERCEL;
  process.env.VERCEL = '1'; // prevent writing to real data/signal_history.json during unit tests

  const detector = new SignalDetectorService();
  let passed = 0;

  async function test(name: string, fn: () => void | Promise<void>): Promise<void> {
    await fn();
    passed++;
    console.log(`✅ [PASS] ${name}`);
  }

  // 1. Full 6-pillar bullish setup
  await test('1. Full 6-pillar bullish setup produces BUY/STRONG_BUY, HIGH confidence, R:R >= 2, TP1 < TP2 < TP3', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote(),
      makeIndicators(),
      140,
      'HIGH',
      'BULLISH',
      bullBenchmark
    );
    assert.ok(res.signalType === 'BUY' || res.signalType === 'STRONG_BUY', `Expected BUY/STRONG_BUY, got ${res.signalType}`);
    assert.ok(res.signalScore >= 25, `Expected score >= 25, got ${res.signalScore}`);
    assert.strictEqual(res.signalConfidence, 'HIGH', `Expected HIGH confidence, got ${res.signalConfidence}`);
    assert.ok(res.riskRewardRatio >= 2.0, `Expected R:R >= 2.0, got ${res.riskRewardRatio}`);
    assert.ok(res.suggestedStopLoss < res.quote.currentPrice);
    assert.ok(res.suggestedTarget.target1 < res.suggestedTarget.target2);
    assert.ok((res.suggestedTarget.target3 ?? 0) > res.suggestedTarget.target2);
    assert.ok(res.positionSizePercent >= 10 && res.positionSizePercent <= 15, `Expected realistic position size 10..15%, got ${res.positionSizePercent}`);
  });

  // 2. High-volume sell-off yields negative volumeLiquidity score
  await test('2. High-volume sell-off scores negative in Volume & Liquidity pillar', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ changePercent: -5.0, change: -5.0 }),
      makeIndicators({ volumeRatio: 2.5, volumeSpike: true, cmf: -0.2 }),
      100,
      'MEDIUM',
      'NEUTRAL',
      bullBenchmark
    );
    const volScore = res.pillarBreakdown?.volumeLiquidity.score;
    assert.ok(volScore !== null && volScore !== undefined && volScore < 0, `Expected negative volume score, got ${volScore}`);
  });

  // 3. Missing fundamentals renormalize cleanly
  await test('3. Missing fundamentals renormalize cleanly with finite score and < 100% completeness', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ dividendYield: undefined }),
      makeIndicators({
        roe: undefined,
        netMargin: undefined,
        debtToEquity: undefined,
        revenueGrowthYoy: undefined,
        freeCashFlowTtm: undefined,
      }),
      115,
      'LOW',
      'NEUTRAL',
      bullBenchmark
    );
    assert.ok(Number.isFinite(res.signalScore));
    assert.ok(res.signalScore >= -100 && res.signalScore <= 100);
    assert.ok((res.dataCompletenessPercent ?? 100) < 100, `Expected completeness < 100, got ${res.dataCompletenessPercent}`);
  });

  // 4. Illiquid stock triggers LOW_LIQUIDITY_VETO
  await test('4. Illiquid stock (ADV < 250k EGP) triggers LOW_LIQUIDITY_VETO and blocks BUY', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ currentPrice: 10, avgVolume: 10_000, volume: 12_000, dayHigh: 10.2, dayLow: 9.8 }),
      makeIndicators({ support: 9.5, resistance: 12, ema20: 9.6, ema50: 9.2, ema200: 8.5, ema20Weekly: 9.4, sma50Weekly: 8.6, pivotMiddle: 9.7, vwap: 9.9 }),
      15,
      'HIGH',
      'BULLISH',
      bullBenchmark
    );
    assert.ok(res.activeVetoes?.includes('LOW_LIQUIDITY_VETO'), `Expected LOW_LIQUIDITY_VETO, got ${res.activeVetoes}`);
    assert.strictEqual(res.signalType, 'NEUTRAL');
    assert.strictEqual(res.positionSizePercent, 0);
  });

  // 5. EGX limit-locked stock triggers EGX_LIMIT_LOCKED
  await test('5. EGX limit-locked stock (+10%, H == L) triggers EGX_LIMIT_LOCKED veto', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ changePercent: 10.0, currentPrice: 100, dayHigh: 100, dayLow: 100 }),
      makeIndicators(),
      140,
      'HIGH',
      'BULLISH',
      bullBenchmark
    );
    assert.ok(res.activeVetoes?.includes('EGX_LIMIT_LOCKED'), `Expected EGX_LIMIT_LOCKED, got ${res.activeVetoes}`);
    assert.strictEqual(res.signalType, 'NEUTRAL');
  });

  // 6. Choked upside resistance triggers INSUFFICIENT_RR
  await test('6. Choked resistance triggers INSUFFICIENT_RR veto and downgrades BUY to NEUTRAL', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ currentPrice: 100 }),
      makeIndicators({ resistance: 100.4, pivotR2: undefined }),
      102, // fair value also below price + 1.5*risk (risk >= 3.0)
      'HIGH',
      'BULLISH',
      bullBenchmark
    );
    assert.ok(res.activeVetoes?.includes('INSUFFICIENT_RR'), `Expected INSUFFICIENT_RR, got ${res.activeVetoes}`);
    assert.strictEqual(res.signalType, 'NEUTRAL');
  });

  // 7. BEARISH (Risk-Off) regime raises BUY cutoff and caps position size <= 7.5%
  await test('7. BEARISH regime requires higher score for BUY and caps position size <= 7.5%', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ changePercent: 0.5, currentPrice: 100 }),
      makeIndicators({
        rsi: 55,
        macd: { macd: 0.2, signal: 0.1, histogram: 0.1 },
        cmf: 0.05,
        volumeRatio: 1.1,
        volumeSpike: false,
        perfW: 2,
        perf1M: 4,
        perf3M: 8,
        roe: 16,
        netMargin: 14,
        revenueGrowthYoy: 8,
      }),
      115,
      'MEDIUM',
      'BEARISH',
      bullBenchmark
    );
    assert.ok(res.activeVetoes?.includes('RISK_OFF_REGIME_CAP'), `Expected RISK_OFF_REGIME_CAP`);
    assert.ok(res.positionSizePercent <= 7.5, `Expected pos <= 7.5%, got ${res.positionSizePercent}`);
    if (res.signalScore >= 25 && res.signalScore < 40) {
      assert.strictEqual(res.signalType, 'NEUTRAL', `Score ${res.signalScore} in BEARISH should stay NEUTRAL`);
    }
  });

  // 8. Bearish setup generates inverted exit plan
  await test('8. Bearish setup (SELL/STRONG_SELL) outputs inverted plan (SL > price > TP1 > TP2)', () => {
    const res = detector.analyzeStockWithIndicators(
      sampleStock,
      makeQuote({ changePercent: -4.0, currentPrice: 100, dayHigh: 104, dayLow: 99 }),
      makeIndicators({
        rsi: 68,
        sma20: 104,
        sma50: 110,
        ema20: 103,
        ema50: 109,
        ema200: 115,
        ema20Weekly: 108,
        sma50Weekly: 116,
        rsiWeekly: 38,
        adx: 32,
        adxPlusDi: 12,
        adxMinusDi: 34,
        macd: { macd: -2.0, signal: -1.0, histogram: -1.0 },
        stochK: 85,
        stochD: 88,
        roc: -10,
        cmf: -0.22,
        mfi: 84,
        volumeRatio: 2.2,
        volumeSpike: true,
        support: 90,
        resistance: 103,
        pivotMiddle: 105,
        vwap: 102,
        perfW: -5,
        perf1M: -12,
        perf3M: -20,
        roe: 4,
        netMargin: -2,
        revenueGrowthYoy: -10,
        freeCashFlowTtm: -500_000,
      }),
      65,
      'HIGH',
      'BEARISH',
      bullBenchmark
    );
    assert.ok(res.signalType === 'SELL' || res.signalType === 'STRONG_SELL', `Expected SELL/STRONG_SELL, got ${res.signalType} (${res.signalScore})`);
    assert.ok(res.suggestedStopLoss > res.quote.currentPrice, `Expected SL > price`);
    assert.ok(res.suggestedTarget.target1 < res.quote.currentPrice, `Expected TP1 < price`);
    assert.ok(res.suggestedTarget.target2 < res.suggestedTarget.target1, `Expected TP2 < TP1`);
  });

  // 9. IntradayTrackerService lookback-closure regression
  await test('9. IntradayTrackerService ignores pre-entry dayLow/dayHigh and stays OPEN', async () => {
    const tmpFile = path.join(os.tmpdir(), `egx_test_intraday_${Date.now()}.json`);
    const seedTrade = [
      {
        id: 'TEST_1',
        symbol: 'COMI',
        recommendationType: 'BUY',
        entryPrice: 10.0,
        targetPrice: 10.4,
        stopLossPrice: 9.8,
        entryTime: new Date().toISOString(),
        status: 'OPEN',
      },
    ];
    fs.writeFileSync(tmpFile, JSON.stringify(seedTrade, null, 2), 'utf-8');
    const tracker = new IntradayTrackerService(tmpFile);
    const noopBot: any = { broadcastRawMessage: async () => {} };

    await tracker.checkTradeClosures(
      [{ symbol: 'COMI', price: 10.05, high: 10.8, low: 9.5 }],
      noopBot
    );

    const open = tracker.getOpenTrades();
    fs.unlinkSync(tmpFile);
    assert.strictEqual(open.length, 1, 'Trade must remain OPEN when live price is 10.05');
    assert.strictEqual(open[0].status, 'OPEN');
  });

  // 10. egxCalendar Sun-Thu Cairo checks
  await test('10. egxCalendar enforces Sun-Thu Africa/Cairo trading hours', () => {
    // 2026-12-25 is Friday; 2026-12-27 is Sunday (Cairo UTC+2 in winter)
    const fridayNoon = new Date('2026-12-25T10:00:00Z'); // 12:00 Cairo Friday
    const sunday11 = new Date('2026-12-27T09:00:00Z');   // 11:00 Cairo Sunday
    const sunday15 = new Date('2026-12-27T13:00:00Z');   // 15:00 Cairo Sunday

    assert.strictEqual(isEgxTradingDay(fridayNoon), false, 'Friday must be non-trading');
    assert.strictEqual(isEgxMarketOpen(sunday11), true, 'Sunday 11:00 Cairo must be open');
    assert.strictEqual(isEgxMarketOpen(sunday15), false, 'Sunday 15:00 Cairo must be closed');
    assert.strictEqual(isEgxAfterClose(sunday15), true, 'Sunday 15:00 Cairo must be after close');
  });

  // 11. SignalStore persistence & deduplication
  await test('11. SignalStore persists state, deduplicates unchanged BUY, alerts on transition, resets on NEUTRAL', () => {
    delete process.env.VERCEL; // allow temp file persistence for this test
    const tmpStore = path.join(os.tmpdir(), `egx_test_signal_store_${Date.now()}.json`);
    const store1 = new SignalStore(tmpStore);

    assert.strictEqual(store1.shouldSendAlert('COMI', 'BUY', 100, 35), true, 'First BUY must alert');
    assert.strictEqual(store1.shouldSendAlert('COMI', 'BUY', 100.5, 36), false, 'Unchanged BUY must dedup');

    // Reload from disk in a fresh instance
    const store2 = new SignalStore(tmpStore);
    assert.strictEqual(store2.shouldSendAlert('COMI', 'BUY', 100.8, 37), false, 'Reloaded unchanged BUY must dedup');
    assert.strictEqual(store2.shouldSendAlert('COMI', 'STRONG_BUY', 102, 65), true, 'BUY -> STRONG_BUY must alert');
    assert.strictEqual(store2.shouldSendAlert('COMI', 'NEUTRAL', 99, 10), false, 'NEUTRAL must be silent');
    assert.strictEqual(store2.shouldSendAlert('COMI', 'BUY', 101, 40), true, 'NEUTRAL -> BUY must alert again');

    fs.unlinkSync(tmpStore);
    process.env.VERCEL = '1';
  });

  // 12. Phase 2: Sector Rotation & Breadth in Pillar 4
  await test('12. Pillar 4 rewards ACCUMULATION/high-breadth sector and penalizes DISTRIBUTION/low-breadth', () => {
    const bullSector: SectorContext = {
      sectorKey: 'Banks',
      nameAr: 'البنوك',
      rotationPhase: 'ACCUMULATION',
      rotationScore: 82,
      breadthAboveEma50Percent: 75,
      liquiditySharePercent: 22,
      avgVolumeSurge: 1.45,
      inflowRank: 1,
      totalSectors: 12,
      perfW: 2,
      perf1M: 4,
      perf3M: 8,
    };
    const bearSector: SectorContext = {
      sectorKey: 'Banks',
      nameAr: 'البنوك',
      rotationPhase: 'DISTRIBUTION',
      rotationScore: 22,
      breadthAboveEma50Percent: 20,
      liquiditySharePercent: 4,
      avgVolumeSurge: 0.7,
      inflowRank: 10,
      totalSectors: 12,
      perfW: 2,
      perf1M: 4,
      perf3M: 8,
    };

    const bullP4 = scoreSectorAndRelativeStrength(
      makeQuote(),
      makeIndicators({ perfW: 5, perf1M: 10, perf3M: 16 }),
      bullBenchmark,
      bullSector
    );
    const bearP4 = scoreSectorAndRelativeStrength(
      makeQuote(),
      makeIndicators({ perfW: -3, perf1M: -6, perf3M: -10 }),
      bullBenchmark,
      bearSector
    );

    assert.ok((bullP4.score ?? 0) > 40, `Expected bullish Pillar 4 > 40, got ${bullP4.score}`);
    assert.ok((bearP4.score ?? 0) < -30, `Expected bearish Pillar 4 < -30, got ${bearP4.score}`);
  });

  // 13. Phase 2: Multi-source Fundamental Enricher (Stockastic LTM + USD handling)
  await test('13. resolveEnrichedFundamentals enriches ABUK from Stockastic and safely converts ORAS USD EPS', () => {
    const stockastic = loadStockasticLive();
    const abuk = resolveEnrichedFundamentals({
      symbol: 'ABUK',
      currentPrice: 71,
      stockasticEntry: stockastic['ABUK'],
      tvEps: 8.0,
      tvEpsConfidence: 'MEDIUM',
      tvNetMargin: undefined,
    });
    assert.strictEqual(abuk.eps, 10.14, `Expected ABUK EPS 10.14, got ${abuk.eps}`);
    assert.strictEqual(abuk.provenance, 'Stockastic LTM');
    assert.ok(abuk.netMargin !== undefined && Math.abs(abuk.netMargin - 48.48) < 0.2, `Expected ABUK margin ~48.48%, got ${abuk.netMargin}`);

    const oras = resolveEnrichedFundamentals({
      symbol: 'ORAS',
      currentPrice: 520,
      stockasticEntry: stockastic['ORAS'],
      usdEgpRate: 50,
    });
    assert.ok(oras.eps !== undefined && oras.eps > 50 && oras.eps < 520 * 1.5, `Expected converted ORAS EPS in EGP, got ${oras.eps}`);
    assert.strictEqual(oras.provenance, 'Stockastic LTM');
  });

  // 14. Phase 2: Market-wide breadth shifts Pillar 6 macroContext
  await test('14. marketBreadthAbove50Percent shifts Pillar 6 macroContext score', () => {
    const strong = scoreMacroContext(sampleStock, 'NEUTRAL', 49.5, 78);
    const weak = scoreMacroContext(sampleStock, 'NEUTRAL', 49.5, 18);
    assert.ok((strong.score ?? -999) > (weak.score ?? 999), `Expected strong breadth (${strong.score}) > weak (${weak.score})`);
  });

  // 15. Phase 2: Canonical sector resolution matches across tickers
  await test('15. resolveCanonicalSector maps COMI, TMGH, ABUK, and AMOC consistently', () => {
    assert.strictEqual(resolveCanonicalSector('COMI'), 'Banks');
    assert.strictEqual(resolveCanonicalSector('TMGH'), 'Real Estate');
    assert.strictEqual(resolveCanonicalSector('ABUK'), 'Fertilizers');
    assert.strictEqual(resolveCanonicalSector('AMOC'), 'Oil & Gas');
  });

  // 16. Phase 3: Catalyst SUSPENDED_VETO and CATALYST_BLACKOUT enforcement
  await test('16. Catalyst service enforces SUSPENDED_VETO and CATALYST_BLACKOUT', () => {
    const now = new Date('2026-12-27T10:00:00Z');
    const q = makeQuote();
    const ind = makeIndicators();
    const plan = computeStructuralTradePlan('LONG', q.currentPrice, 2, ind, 140, 'BULLISH');

    const suspendedCat = evaluateCatalystStatus('COMI', now, {
      blackoutWindowDays: 3,
      events: [{ symbol: 'COMI', type: 'SUSPENDED', date: '2026-12-25', description: 'Trading halted' }],
    });
    const suspVeto = applyHardVetoes('STRONG_BUY', 70, q, ind, 'BULLISH', plan, suspendedCat);
    assert.strictEqual(suspVeto.finalSignal, 'NEUTRAL');
    assert.strictEqual(suspVeto.adjustedPositionSizePercent, 0);
    assert.ok(suspVeto.activeVetoes.includes('SUSPENDED_VETO'));

    const earnCat = evaluateCatalystStatus('COMI', now, {
      blackoutWindowDays: 3,
      events: [{ symbol: 'COMI', type: 'EARNINGS', date: '2026-12-29', description: 'FY earnings release' }],
    });
    const earnVeto = applyHardVetoes('STRONG_BUY', 70, q, ind, 'BULLISH', plan, earnCat);
    assert.strictEqual(earnVeto.finalSignal, 'BUY');
    assert.ok(earnVeto.adjustedPositionSizePercent <= 5);
    assert.ok(earnVeto.activeVetoes.includes('CATALYST_BLACKOUT'));
  });

  // 17. Phase 3: Arabic/English news sentiment scorer + Pillar 6 shift
  await test('17. scoreNewsSnippetsSentiment scores positive/negative headlines and shifts Pillar 6', () => {
    const pos = scoreNewsSnippetsSentiment([
      { title: 'قفزة في الأرباح القياسية وتوزيع كوبون نقدي', snippet: 'نمو في الإيرادات' },
    ]);
    const neg = scoreNewsSnippetsSentiment([
      { title: 'تراجع الأرباح وخسائر فصلية مع إيقاف التداول', snippet: 'تحقيق رقابي وغرامات' },
    ]);
    assert.ok(pos !== null && pos > 40, `Expected positive sentiment > 40, got ${pos}`);
    assert.ok(neg !== null && neg < -40, `Expected negative sentiment < -40, got ${neg}`);

    const mPos = scoreMacroContext(sampleStock, 'NEUTRAL', 49.5, 50, pos, 60);
    const mNeg = scoreMacroContext(sampleStock, 'NEUTRAL', 49.5, 50, neg, -60);
    assert.ok((mPos.score ?? -999) > (mNeg.score ?? 999));
  });

  // 18. Phase 3: Investor-type flow score + Pillar 3 shift
  await test('18. computeInvestorFlowScore handles inflows, outflows, and zero-null renormalization', () => {
    const inflow = computeInvestorFlowScore('COMI', {
      market: { institutionsNetEgp: 120_000_000, foreignNetEgp: 80_000_000, arabNetEgp: 20_000_000 },
    });
    const outflow = computeInvestorFlowScore('COMI', {
      bySymbol: { COMI: { institutionsNetEgp: -20_000_000, foreignNetEgp: -10_000_000 } },
    });
    const empty = computeInvestorFlowScore('COMI', {
      market: { institutionsNetEgp: 0, foreignNetEgp: 0, arabNetEgp: 0 },
    });
    assert.ok(inflow !== null && inflow > 30, `Expected inflow > 30, got ${inflow}`);
    assert.ok(outflow !== null && outflow < -30, `Expected outflow < -30, got ${outflow}`);
    assert.strictEqual(empty, null);

    const vIn = scoreVolumeAndLiquidity(makeQuote(), makeIndicators(), inflow);
    const vOut = scoreVolumeAndLiquidity(makeQuote(), makeIndicators(), outflow);
    assert.ok((vIn.score ?? -999) > (vOut.score ?? 999));
  });

  // 19. Phase 3: Walk-forward backtester & 6-pillar ablation on synthetic OHLCV
  await test('19. runWalkForwardBacktest & runPillarAblation produce valid zero-lookahead reports', () => {
    const candles: Candle[] = [];
    let price = 50;
    const startMs = Date.parse('2026-01-01T00:00:00Z');
    for (let i = 0; i < 160; i++) {
      // Alternating trend regimes with clear momentum & volume surges
      const drift = i < 100 ? 0.45 : i < 130 ? -0.35 : 0.55;
      const wave = Math.sin(i / 5) * 0.6;
      const open = price;
      const close = Math.max(10, Number((price + drift + wave).toFixed(2)));
      const high = Number((Math.max(open, close) + 0.8).toFixed(2));
      const low = Number((Math.min(open, close) - 0.6).toFixed(2));
      const volume = Math.round((drift > 0 ? 1_200_000 : 600_000) * (1 + 0.3 * Math.cos(i)));
      candles.push({ date: new Date(startMs + i * 86_400_000), open, high, low, close, volume });
      price = close;
    }

    const wf = runWalkForwardBacktest(sampleStock, candles, { warmupBars: 60, maxHoldingBars: 15 });
    assert.ok(wf.full.barsEvaluated > 50);
    assert.ok(wf.inSample.barsEvaluated > 30);
    assert.ok(wf.outOfSample.barsEvaluated > 15);
    assert.ok(Number.isFinite(wf.full.totalReturnPercent));
    assert.ok(wf.full.maxDrawdownPercent >= 0);

    const abl = runPillarAblation(sampleStock, candles, { warmupBars: 60, maxHoldingBars: 15 });
    assert.strictEqual(abl.ablations.length, 6, 'Expected 6 ablation rows (one per pillar)');
  });

  // 20. Phase 3: Shadow telemetry summary
  await test('20. evaluateShadowTelemetry aggregates tiers, vetoes, completeness, and BUY win rate', () => {
    const prices = new Map<string, number>([
      ['COMI', 110],
      ['ABUK', 65],
    ]);
    const summary = evaluateShadowTelemetry(
      [
        { symbol: 'COMI', signalType: 'BUY', signalConfidence: 'HIGH', dataCompletenessPercent: 90, activeVetoes: [], currentPrice: 100 },
        { symbol: 'ABUK', signalType: 'STRONG_BUY', signalConfidence: 'MEDIUM', dataCompletenessPercent: 70, activeVetoes: ['RISK_OFF_REGIME_CAP'], currentPrice: 70 },
        { symbol: 'AMOC', signalType: 'NEUTRAL', signalConfidence: 'LOW', dataCompletenessPercent: 50, activeVetoes: ['LOW_LIQUIDITY_VETO'], currentPrice: 11 },
      ],
      prices
    );
    assert.strictEqual(summary.totalSignals, 3);
    assert.strictEqual(summary.bySignalType['BUY'], 1);
    assert.strictEqual(summary.avgCompletenessPercent, 70);
    assert.strictEqual(summary.buyEvaluatedCount, 2);
    assert.strictEqual(summary.buyWinRatePercent, 50);
    assert.strictEqual(summary.topVetoes['LOW_LIQUIDITY_VETO'], 1);
  });

  // 21. Composite benchmark & date-aligned breadth calculation
  await test('21. buildCompositeBenchmark produces base-100 index and daily breadth map for backtester', () => {
    const startMs = Date.parse('2026-01-01T00:00:00Z');
    const makeSeries = (start: number, step: number): Candle[] => {
      const out: Candle[] = [];
      let p = start;
      for (let i = 0; i < 90; i++) {
        const open = p;
        const close = Number((p + step + Math.sin(i / 4) * 0.4).toFixed(2));
        out.push({
          date: new Date(startMs + i * 86_400_000),
          open,
          high: Math.max(open, close) + 0.5,
          low: Math.min(open, close) - 0.5,
          close,
          volume: 1_000_000,
        });
        p = close;
      }
      return out;
    };

    const map = new Map<string, Candle[]>([
      ['COMI', makeSeries(50, 0.3)],
      ['ABUK', makeSeries(40, -0.1)],
    ]);
    const { benchmarkCandles, breadthByDate } = buildCompositeBenchmark(map);
    assert.ok(benchmarkCandles.length >= 80, `Expected >= 80 benchmark bars, got ${benchmarkCandles.length}`);
    assert.ok(breadthByDate.size >= 30, `Expected >= 30 breadth entries, got ${breadthByDate.size}`);
    for (const v of breadthByDate.values()) {
      assert.ok(v >= 0 && v <= 100, `Breadth must be 0..100, got ${v}`);
    }

    const rep = runBacktestOnCandles(sampleStock, map.get('COMI')!, {
      warmupBars: 60,
      benchmarkCandles,
      breadthByDate,
    });
    assert.ok(rep.barsEvaluated >= 25);
  });

  if (prevVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = prevVercel;

  console.log(`\n🎉 All ${passed}/21 Signal Engine unit tests passed!`);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
