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
  classifyCatalystHeadline,
  computeIntradayRecommendation,
  computeInvestorFlowScore,
  computeStructuralTradePlan,
  computeWeeklyRecommendation,
  evaluateCatalystStatus,
  getEgxSessionProgress,
  isEgxOpeningCooldown,
  loadStockasticLive,
  parseArabicFlowHeadline,
  PILLAR_WEIGHTS,
  resolveCanonicalSector,
  resolveEnrichedFundamentals,
  scoreMacroContext,
  scoreNewsSnippetsSentiment,
  scoreSectorAndRelativeStrength,
  scoreSectorLiquidity,
  scoreVolumeAndLiquidity,
} from '../services/signals';
import { escapeHtml, formatSignalCard, formatWeeklyOpportunities } from '../bot/templates';
import { buildCompositeBenchmark, runBacktestOnCandles, runPillarAblation, runWalkForwardBacktest } from '../backtest/egxBacktester';
import { evaluateShadowTelemetry } from '../backtest/shadowTelemetry';
import { BenchmarkContext, Candle, SectorContext, StockQuote, TechnicalIndicators } from '../types/stock';
import { StockMeta } from '../constants/stocks';
import { computeFairValue, inferInstrumentType, FUND_SYMBOLS } from '../services/fairValueEngine';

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
    assert.strictEqual(abl.ablations.length, 7, 'Expected 7 ablation rows (one per pillar)');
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

  // 22. 7-pillar weight sum & directional scoreSectorLiquidity behavior
  await test('22. PILLAR_WEIGHTS sums to 1.00 and scoreSectorLiquidity is direction-aware', () => {
    const sum = Object.values(PILLAR_WEIGHTS).reduce((a, b) => a + b, 0);
    assert.ok(Math.abs(sum - 1.0) < 1e-6, `Expected weights to sum to 1.0, got ${sum}`);
    assert.strictEqual(PILLAR_WEIGHTS.volumeLiquidity, 0.16);
    assert.strictEqual(PILLAR_WEIGHTS.sectorLiquidity, 0.10);

    const bullLeading: SectorContext = {
      sectorKey: 'Banks',
      nameAr: 'البنوك',
      rotationPhase: 'MARKUP',
      rotationScore: 85,
      breadthAboveEma50Percent: 80,
      liquiditySharePercent: 25,
      avgVolumeSurge: 1.9,
      turnoverRatio: 1.95,
      directionalFlowRatio: 0.72,
      avgPriceChange: 2.1,
      inflowRank: 1,
      totalSectors: 12,
    };
    const bearDumpTopRank: SectorContext = {
      sectorKey: 'Banks',
      nameAr: 'البنوك',
      rotationPhase: 'DISTRIBUTION',
      rotationScore: 20,
      breadthAboveEma50Percent: 20,
      liquiditySharePercent: 24,
      avgVolumeSurge: 1.95,
      turnoverRatio: 2.0,
      directionalFlowRatio: -0.75,
      avgPriceChange: -2.8,
      inflowRank: 1,
      totalSectors: 12,
    };
    const neglectedBottom: SectorContext = {
      sectorKey: 'Utilities',
      nameAr: 'المرافق',
      rotationPhase: 'BASE_BUILDING',
      rotationScore: 25,
      breadthAboveEma50Percent: 40,
      liquiditySharePercent: 0.8,
      avgVolumeSurge: 0.55,
      turnoverRatio: 0.55,
      directionalFlowRatio: 0.0,
      avgPriceChange: 0.0,
      inflowRank: 12,
      totalSectors: 12,
    };

    const sBull = scoreSectorLiquidity(bullLeading);
    const sDump = scoreSectorLiquidity(bearDumpTopRank);
    const sDead = scoreSectorLiquidity(neglectedBottom);
    const sMissing = scoreSectorLiquidity(undefined);

    assert.ok(sBull.score !== null && sBull.score > 50, `Expected bullish sectorLiquidity > 50, got ${sBull.score}`);
    assert.ok(sDump.score !== null && sDump.score < -50, `Expected high-volume sector dump < -50, got ${sDump.score}`);
    assert.ok(sDead.score !== null && sDead.score < -15, `Expected neglected bottom sector < -15, got ${sDead.score}`);
    assert.strictEqual(sMissing.score, null);
    assert.strictEqual(sMissing.completeness, 0);
  });

  // 23. Main signal recommendation incorporates sectorLiquidity pillar & renormalizes when absent
  await test('23. Main signal reflects sectorLiquidity pillar (10%) alongside volumeLiquidity (16%)', () => {
    const bullCtx: BenchmarkContext = {
      ...bullBenchmark,
      sectors: {
        Banks: {
          sectorKey: 'Banks',
          nameAr: 'البنوك',
          rotationPhase: 'ACCUMULATION',
          rotationScore: 80,
          breadthAboveEma50Percent: 75,
          liquiditySharePercent: 24,
          avgVolumeSurge: 1.8,
          turnoverRatio: 1.9,
          directionalFlowRatio: 0.7,
          avgPriceChange: 1.8,
          inflowRank: 1,
          totalSectors: 12,
        },
      },
    };
    const bearCtx: BenchmarkContext = {
      ...bullBenchmark,
      sectors: {
        Banks: {
          sectorKey: 'Banks',
          nameAr: 'البنوك',
          rotationPhase: 'DISTRIBUTION',
          rotationScore: 20,
          breadthAboveEma50Percent: 20,
          liquiditySharePercent: 24,
          avgVolumeSurge: 1.8,
          turnoverRatio: 1.9,
          directionalFlowRatio: -0.7,
          avgPriceChange: -2.2,
          inflowRank: 1,
          totalSectors: 12,
        },
      },
    };

    const rBull = detector.analyzeStockWithIndicators(sampleStock, makeQuote(), makeIndicators(), 130, 'HIGH', 'BULLISH', bullCtx);
    const rBear = detector.analyzeStockWithIndicators(sampleStock, makeQuote(), makeIndicators(), 130, 'HIGH', 'BULLISH', bearCtx);
    const rNone = detector.analyzeStockWithIndicators(sampleStock, makeQuote(), makeIndicators(), 130, 'HIGH', 'BULLISH', bullBenchmark);

    assert.strictEqual(rBull.pillarBreakdown?.volumeLiquidity.weight, 0.16);
    assert.strictEqual(rBull.pillarBreakdown?.sectorLiquidity.weight, 0.10);
    assert.ok((rBull.pillarBreakdown?.sectorLiquidity.score ?? 0) > 50);
    assert.ok((rBear.pillarBreakdown?.sectorLiquidity.score ?? 0) < -50);
    assert.ok(rBull.signalScore > rBear.signalScore, `Expected bull signalScore (${rBull.signalScore}) > bear (${rBear.signalScore})`);
    assert.strictEqual(rNone.pillarBreakdown?.sectorLiquidity.score, null);
    assert.ok(Number.isFinite(rNone.signalScore));
  });

  // 24. Intraday recommendation adjusts score, signal, and reasons for sector liquidity
  await test('24. Intraday scalping score and signal respond to strong sector liquidity inflow/outflow', () => {
    // At 11:30 Cairo (90/270 = 0.333 progress), volumeRatio=0.55 => paceRvol = 1.65x (+1.5 on +1.2% day).
    // price (100) > vwap (99) => +1.0; macd15m < signal15m => -0.5; RSI 50 => 0.
    // Base intradayScore = +2.0 (BUY).
    // With strong inflow (+0.75): +2.75 (STRONG_BUY + Arabic reason).
    // With heavy outflow (-0.75): +1.25 (downgraded to NEUTRAL!).
    const baseQuote = makeQuote({ currentPrice: 100, changePercent: 1.2, dayHigh: 101, dayLow: 98.5, previousClose: 98.8 });
    const baseInd = makeIndicators({
      rsi: 50,
      macd: undefined,
      macd15m: -0.1,
      macdSignal15m: 0.1,
      volumeRatio: 0.55,
      volumeSpike: false,
      vwap: 99,
      pivotMiddle: 99,
    });

    const midSessionTime = new Date('2026-12-27T09:30:00Z'); // 11:30 Cairo Sunday
    const inflowCtx: BenchmarkContext = {
      ...bullBenchmark,
      evaluationTime: midSessionTime,
      sectors: {
        Banks: {
          sectorKey: 'Banks',
          nameAr: 'البنوك',
          rotationPhase: 'MARKUP',
          rotationScore: 85,
          breadthAboveEma50Percent: 75,
          liquiditySharePercent: 26,
          avgVolumeSurge: 1.9,
          turnoverRatio: 1.9,
          directionalFlowRatio: 0.75,
          avgPriceChange: 2.0,
          inflowRank: 1,
          totalSectors: 12,
        },
      },
    };
    const outflowCtx: BenchmarkContext = {
      ...bullBenchmark,
      evaluationTime: midSessionTime,
      sectors: {
        Banks: {
          sectorKey: 'Banks',
          nameAr: 'البنوك',
          rotationPhase: 'DISTRIBUTION',
          rotationScore: 15,
          breadthAboveEma50Percent: 18,
          liquiditySharePercent: 22,
          avgVolumeSurge: 1.9,
          turnoverRatio: 1.9,
          directionalFlowRatio: -0.75,
          avgPriceChange: -2.5,
          inflowRank: 1,
          totalSectors: 12,
        },
      },
    };

    const rBase = detector.analyzeStockWithIndicators(sampleStock, baseQuote, baseInd, 120, 'HIGH', 'BULLISH', { ...bullBenchmark, evaluationTime: midSessionTime });
    const rIn = detector.analyzeStockWithIndicators(sampleStock, baseQuote, baseInd, 120, 'HIGH', 'BULLISH', inflowCtx);
    const rOut = detector.analyzeStockWithIndicators(sampleStock, baseQuote, baseInd, 120, 'HIGH', 'BULLISH', outflowCtx);

    assert.strictEqual(rBase.intradaySignal, 'BUY');
    assert.ok((rIn.intradayScore ?? 0) > (rBase.intradayScore ?? 0), `Expected inflow intradayScore (${rIn.intradayScore}) > base (${rBase.intradayScore})`);
    assert.ok((rOut.intradayScore ?? 0) < (rBase.intradayScore ?? 0), `Expected outflow intradayScore (${rOut.intradayScore}) < base (${rBase.intradayScore})`);
    assert.strictEqual(rOut.intradaySignal, 'NEUTRAL', `Expected outflow to downgrade borderline BUY to NEUTRAL, got ${rOut.intradaySignal} (${rOut.intradayScore})`);
    assert.ok(rIn.intradayReasons?.some((r) => r.includes('سيولة قطاعية')));
    assert.ok(rOut.intradayReasons?.some((r) => r.includes('سيولة قطاعية')));
  });

  // 25. Intraday 15m/60m multi-timeframe + pace-adjusted morning RVOL + EGX daily cap
  await test('25. Intraday engine amplifies morning RVOL, uses 15m/60m indicators, and caps targets within EGX ±9.5% band', () => {
    const morning1045 = new Date('2026-12-27T08:45:00Z'); // 10:45 Cairo (45/270 = 0.167, right after 45m cooldown)
    const progress = getEgxSessionProgress(morning1045);
    assert.ok(progress >= 0.15 && progress <= 0.18, `Expected morning progress ~0.167, got ${progress}`);

    const res = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 99, dayHigh: 101, dayLow: 98.5, changePercent: 1.0 }),
      indicators: makeIndicators({
        volumeRatio: 0.35,
        rsi: 45, // daily neutral
        rsi15m: 62, // 15m bullish
        macd15m: 0.25,
        macdSignal15m: 0.10,
        ema20_15m: 99.4,
        ema20_60m: 98.8,
        atr15m: 0.6,
        vwap: 99.5,
      }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: morning1045,
    });

    assert.ok(res.intradayRvol > 2.0, `Expected pace-adjusted RVOL > 2.0, got ${res.intradayRvol}`);
    assert.strictEqual(res.intradaySignal, 'STRONG_BUY', `Expected STRONG_BUY with morning surge + 15m/60m alignment, got ${res.intradaySignal} (${res.intradayScore})`);
    assert.ok(res.intradayReasons.some((r) => r.includes('RSI 15m')));
    assert.ok(res.intradayReasons.some((r) => r.includes('15m/60m EMA20')));
    assert.ok(res.intradayTp3 <= Number((99 * 1.095).toFixed(2)), `Expected TP3 capped within EGX +9.5%, got ${res.intradayTp3}`);
  });

  // 26. Intraday risk gates: late-session cutoff, BEARISH regime cutoff, near-ceiling R:R block, SUSPENDED
  await test('26. Intraday risk gates enforce late-session cutoff, BEARISH threshold, and near-ceiling R:R block', () => {
    const midTime = new Date('2026-12-27T09:30:00Z'); // 11:30 Cairo
    const lateTime = new Date('2026-12-27T12:00:00Z'); // 14:00 Cairo

    const lateRes = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98, dayHigh: 101, dayLow: 98, changePercent: 2.0 }),
      indicators: makeIndicators({ rsi15m: 60, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 99, ema20_60m: 98, vwap: 99 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 50,
      activeVetoes: [],
      mainSignalScore: 40,
      now: lateTime,
    });
    assert.strictEqual(lateRes.intradayLateSessionWarning, true);
    assert.strictEqual(lateRes.intradaySignal, 'NEUTRAL');

    const bearRes = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 99.0, dayHigh: 101, dayLow: 98.5, changePercent: 1.0 }),
      indicators: makeIndicators({ rsi: 50, macd: undefined, macd15m: -0.1, macdSignal15m: 0.1, volumeRatio: 0.55, vwap: 99 }),
      marketRegime: 'BEARISH',
      sectorLiquidityScore: null,
      activeVetoes: [],
      mainSignalScore: 40,
      now: midTime,
    });
    assert.strictEqual(bearRes.intradayScore, 2.0);
    assert.strictEqual(bearRes.intradaySignal, 'NEUTRAL', 'Score 2.0 must remain NEUTRAL in BEARISH regime (cutoff 2.5)');

    const ceilingRes = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 109.0, previousClose: 100, dayHigh: 109.1, dayLow: 100, changePercent: 9.0 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.3, macdSignal15m: 0.1, ema20_15m: 105, ema20_60m: 103, vwap: 104, atr15m: 0.4 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 60,
      activeVetoes: [],
      mainSignalScore: 40,
      now: midTime,
    });
    assert.strictEqual(ceilingRes.intradaySignal, 'NEUTRAL', `Expected near-ceiling stock to fail intraday R:R, got ${ceilingRes.intradaySignal} (RR=${ceilingRes.intradayRiskReward})`);
  });

  // 27. Weekly (1-4W) swing recommendation: bullish & bearish plans
  await test('27. Weekly swing engine outputs BUY/STRONG_BUY with wide stop for bullish stack and inverted exit plan for bearish', () => {
    const bullWeekly = computeWeeklyRecommendation({
      quote: makeQuote({ currentPrice: 100 }),
      indicators: makeIndicators({
        ema10Weekly: 96,
        ema20Weekly: 92,
        sma50Weekly: 85,
        rsiWeekly: 58,
        macdWeekly: 2.1,
        macdSignalWeekly: 1.2,
        atrWeekly: 4.5,
        adxWeekly: 26,
        pivotMiddle: 95,
        pivotS1: 93,
        pivotR1: 114,
        pivotR2: 125,
        perfW: 4,
        perf1M: 10,
      }),
      fairValue: 135,
      fairValueConfidence: 'HIGH',
      marketRegime: 'BULLISH',
      benchmarkContext: bullBenchmark,
      sectorContext: {
        sectorKey: 'Banks',
        rotationPhase: 'MARKUP',
        rotationScore: 82,
        breadthAboveEma50Percent: 78,
        liquiditySharePercent: 24,
        avgVolumeSurge: 1.6,
        inflowRank: 1,
        totalSectors: 12,
      },
      volumeLiquidityScore: 65,
      sectorLiquidityScore: 70,
      activeVetoes: [],
    });

    assert.ok(bullWeekly.signal === 'BUY' || bullWeekly.signal === 'STRONG_BUY', `Expected weekly BUY/STRONG_BUY, got ${bullWeekly.signal} (${bullWeekly.score})`);
    const stopPct = ((100 - bullWeekly.stopLoss) / 100) * 100;
    assert.ok(stopPct >= 3 && stopPct <= 14, `Expected weekly stop distance 3..14%, got ${stopPct.toFixed(2)}%`);
    assert.ok(
      bullWeekly.riskRewardRatio >= 1.8 || bullWeekly.riskRewardToTp2 >= 2.2,
      `Expected weekly R:R TP1 >= 1.8 or TP2 >= 2.2, got TP1=${bullWeekly.riskRewardRatio}, TP2=${bullWeekly.riskRewardToTp2}`
    );

    const bearWeekly = computeWeeklyRecommendation({
      quote: makeQuote({ currentPrice: 100 }),
      indicators: makeIndicators({
        ema10Weekly: 104,
        ema20Weekly: 109,
        sma50Weekly: 116,
        rsiWeekly: 69,
        macdWeekly: -2.0,
        macdSignalWeekly: -0.9,
        atrWeekly: 5.0,
        adxWeekly: 28,
        pivotMiddle: 106,
        pivotS1: 86,
        pivotS2: 75,
        pivotR1: 108,
        perfW: -6,
        perf1M: -14,
      }),
      fairValue: 70,
      fairValueConfidence: 'HIGH',
      marketRegime: 'BEARISH',
      benchmarkContext: bullBenchmark,
      sectorContext: {
        sectorKey: 'Banks',
        rotationPhase: 'DISTRIBUTION',
        rotationScore: 20,
        breadthAboveEma50Percent: 20,
        liquiditySharePercent: 18,
        avgVolumeSurge: 1.5,
        inflowRank: 2,
        totalSectors: 12,
      },
      volumeLiquidityScore: -60,
      sectorLiquidityScore: -65,
      activeVetoes: [],
    });

    assert.ok(bearWeekly.signal === 'SELL' || bearWeekly.signal === 'STRONG_SELL', `Expected weekly SELL/STRONG_SELL, got ${bearWeekly.signal} (${bearWeekly.score})`);
    assert.ok(bearWeekly.stopLoss > 100 && bearWeekly.target1 < 100 && bearWeekly.target2 < bearWeekly.target1);
  });

  // 28. Weekly vetoes & missing-data renormalization
  await test('28. Weekly engine blocks BUY on LOW_LIQUIDITY/SUSPENDED and renormalizes cleanly when optional 1W fields are missing', () => {
    const vetoed = computeWeeklyRecommendation({
      quote: makeQuote({ currentPrice: 100 }),
      indicators: makeIndicators({ ema10Weekly: 96, ema20Weekly: 92, sma50Weekly: 85, rsiWeekly: 58, macdWeekly: 2.0, macdSignalWeekly: 1.0 }),
      fairValue: 135,
      fairValueConfidence: 'HIGH',
      marketRegime: 'BULLISH',
      benchmarkContext: bullBenchmark,
      volumeLiquidityScore: 60,
      sectorLiquidityScore: 60,
      activeVetoes: ['SUSPENDED_VETO'],
    });
    assert.strictEqual(vetoed.signal, 'NEUTRAL');
    assert.ok(vetoed.activeVetoes.includes('SUSPENDED_VETO'));

    const sparse = computeWeeklyRecommendation({
      quote: makeQuote({ currentPrice: 100 }),
      indicators: makeIndicators({
        ema10Weekly: undefined,
        macdWeekly: undefined,
        macdSignalWeekly: undefined,
        atrWeekly: undefined,
        adxWeekly: undefined,
      }),
      fairValue: 120,
      fairValueConfidence: 'LOW',
      marketRegime: 'NEUTRAL',
      volumeLiquidityScore: 20,
      sectorLiquidityScore: null,
      activeVetoes: [],
    });
    assert.ok(Number.isFinite(sparse.score) && sparse.score >= -100 && sparse.score <= 100);
    assert.strictEqual(sparse.horizonLabel, '1 - 4 أسابيع');
  });

  // 29. Intraday Opening Cooldown & ORB confirmation
  await test('29. Opening cooldown blocks 10:05 Cairo buys and ORB breakout boosts score with volume surge', () => {
    const open1005 = new Date('2026-12-27T08:05:00Z'); // 10:05 Cairo
    const mid1130 = new Date('2026-12-27T09:30:00Z');  // 11:30 Cairo
    assert.strictEqual(isEgxOpeningCooldown(open1005), true);
    assert.strictEqual(isEgxOpeningCooldown(mid1130), false);

    const cooled = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98, dayHigh: 101, dayLow: 98, changePercent: 2.0 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 99, ema20_60m: 98, vwap: 99, volumeRatio: 0.4 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: open1005,
    });
    assert.strictEqual(cooled.intradaySignal, 'NEUTRAL');
    assert.ok(cooled.intradayReasons.some((r) => r.includes('تذبذب الافتتاح')));

    const baseOrb = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 101, previousClose: 99, dayHigh: 101.2, dayLow: 99, changePercent: 2.0 }),
      indicators: makeIndicators({ rsi: 50, macd: undefined, vwap: 99.5, volumeRatio: 0.8 }), // paceRvol = 2.4x
      marketRegime: 'BULLISH',
      sectorLiquidityScore: null,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid1130,
    });
    const withOrb = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 101, previousClose: 99, dayHigh: 101.2, dayLow: 99, changePercent: 2.0 }),
      indicators: makeIndicators({ rsi: 50, macd: undefined, vwap: 99.5, volumeRatio: 0.8 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: null,
      openingRange: { high: 100.2, low: 98.8 },
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid1130,
    });
    assert.ok(withOrb.intradayScore > baseOrb.intradayScore, `Expected ORB breakout score (${withOrb.intradayScore}) > base (${baseOrb.intradayScore})`);
    assert.ok(withOrb.intradayReasons.some((r) => r.includes('ORB')));
  });

  // 30. Staged TP1 partial exit + breakeven stop + blended PnL
  await test('30. IntradayTracker staged TP1 raises stop to breakeven, targets TP2, and computes 50/50 blended PnL', async () => {
    const tmpFile = path.join(os.tmpdir(), `egx_test_tp1_${Date.now()}.json`);
    fs.writeFileSync(
      tmpFile,
      JSON.stringify([
        {
          id: 'TP1_TEST',
          symbol: 'COMI',
          recommendationType: 'BUY',
          entryPrice: 100,
          targetPrice: 104,
          stopLossPrice: 98.5,
          tp1: 102,
          tp2: 104,
          tp3: 106,
          entryTime: new Date().toISOString(),
          status: 'OPEN',
        },
      ]),
      'utf-8'
    );
    const tracker = new IntradayTrackerService(tmpFile, { closeFullAtTp1: false });
    const noopBot: any = { broadcastRawMessage: async () => {} };

    // Hit TP1 (102.0) -> partial exit, stop raised to breakeven (100.3), target moved to TP2 (104)
    await tracker.checkTradeClosures([{ symbol: 'COMI', price: 102.0 }], noopBot);
    let open = tracker.getOpenTrades();
    assert.strictEqual(open.length, 1);
    assert.strictEqual(open[0].tp1Hit, true);
    assert.strictEqual(open[0].targetPrice, 104);
    assert.ok(open[0].stopLossPrice >= 100.3 && open[0].stopLossPrice < 102.0, `Expected breakeven stop ~100.3, got ${open[0].stopLossPrice}`);

    // Now hit TP2 (104.0) -> blended PnL = 0.5*(+2%) + 0.5*(+4%) = +3.0%
    await tracker.checkTradeClosures([{ symbol: 'COMI', price: 104.0 }], noopBot);
    open = tracker.getOpenTrades();
    const closed = tracker.getClosedTrades();
    fs.unlinkSync(tmpFile);
    assert.strictEqual(open.length, 0);
    assert.strictEqual(closed.length, 1);
    assert.strictEqual(closed[0].status, 'CLOSED_TARGET_HIT');
    assert.strictEqual(closed[0].pnlPercentage, 3.0);
  });

  // 31. Concurrency, per-sector caps, and daily max loss pause
  await test('31. IntradayTracker enforces maxConcurrent (4), maxPerSector (2), and dailyMaxLoss (-2.5%) pause', async () => {
    const tmpFile = path.join(os.tmpdir(), `egx_test_caps_${Date.now()}.json`);
    const tracker = new IntradayTrackerService(tmpFile);
    const noopBot: any = { broadcastRawMessage: async () => {} };
    const midTime = new Date('2026-12-27T09:30:00Z'); // 11:30 Cairo Sunday

    const mkAnalysis = (sym: string, sectorKey: string): any => ({
      quote: makeQuote({ symbol: sym, currentPrice: 100 }),
      intradaySignal: 'BUY',
      intradayEntry: 100,
      intradayTarget: 103,
      intradayStopLoss: 98.0,
      intradayTp1: 103,
      intradayTp2: 104,
      intradayTp3: 105,
      intradayReasons: ['test'],
      activeVetoes: [],
      positionSizePercent: 5,
      sectorContext: { sectorKey, rotationPhase: 'MARKUP', rotationScore: 80, breadthAboveEma50Percent: 70, liquiditySharePercent: 15, avgVolumeSurge: 1.5, inflowRank: 1, totalSectors: 10 },
    });

    // Try opening 3 Banks (cap 2) + 2 Real Estate + 1 Fertilizers (total cap 4)
    await tracker.trackAndCheck(
      [
        mkAnalysis('COMI', 'Banks'),
        mkAnalysis('ADIB', 'Banks'),
        mkAnalysis('CIEB', 'Banks'), // blocked by per-sector cap (2)
        mkAnalysis('TMGH', 'Real Estate'),
        mkAnalysis('PHDC', 'Real Estate'),
        mkAnalysis('ABUK', 'Fertilizers'), // blocked by total cap (4)
      ],
      noopBot,
      midTime
    );

    const openSyms = tracker.getOpenTrades().map((t) => t.symbol);
    assert.strictEqual(openSyms.length, 4, `Expected max 4 open trades, got ${openSyms.length}: ${openSyms.join(',')}`);
    assert.ok(!openSyms.includes('CIEB'), 'CIEB must be blocked by max 2 per sector');
    assert.ok(!openSyms.includes('ABUK'), 'ABUK must be blocked by max 4 concurrent');

    // Now test daily max loss pause (-2.5%)
    const tmpLoss = path.join(os.tmpdir(), `egx_test_loss_${Date.now()}.json`);
    fs.writeFileSync(
      tmpLoss,
      JSON.stringify([
        {
          id: 'LOSS_1',
          symbol: 'AMOC',
          recommendationType: 'BUY',
          entryPrice: 10,
          targetPrice: 10.5,
          stopLossPrice: 9.7,
          entryTime: midTime.toISOString(),
          closeTime: midTime.toISOString(),
          closePrice: 9.7,
          pnlPercentage: -3.0,
          status: 'CLOSED_STOP_LOSS_HIT',
        },
      ]),
      'utf-8'
    );
    const lossTracker = new IntradayTrackerService(tmpLoss);
    await lossTracker.trackAndCheck([mkAnalysis('COMI', 'Banks')], noopBot, midTime);
    assert.strictEqual(lossTracker.getOpenTrades().length, 0, 'Daily max loss (-3.0% <= -2.5%) must pause new opens');

    fs.unlinkSync(tmpFile);
    fs.unlinkSync(tmpLoss);
  });

  // 32. Automated catalyst & investor flow headline parsers
  await test('32. marketDataHarvester parses EGX suspension/dividend/earnings and Arabic net flow headlines', () => {
    const susp = classifyCatalystHeadline('البورصة تقرر إيقاف التداول على سهم شركة XYZ');
    assert.deepStrictEqual(susp, { type: 'SUSPENDED', impact: 'NEGATIVE' });

    const div = classifyCatalystHeadline('توزيع كوبون نقدي بقيمة 2 جنيه للسهم');
    assert.deepStrictEqual(div, { type: 'EX_DIVIDEND', impact: 'POSITIVE' });

    const earn = classifyCatalystHeadline('ارتفاع صافي الأرباح في نتائج أعمال الربع الثالث');
    assert.deepStrictEqual(earn, { type: 'EARNINGS', impact: 'POSITIVE' });

    const flows = parseArabicFlowHeadline('المؤسسات تتجه نحو صافي شراء بقيمة 150.5 مليون جنيه والأجانب صافي بيع 80 مليون جنيه');
    assert.strictEqual(flows.institutionsNetEgp, 150_500_000);
    assert.strictEqual(flows.foreignNetEgp, -80_000_000);
  });

  // 33. Telegram /weekly HTML formatter
  await test('33. formatWeeklyOpportunities renders ranked weekly setups cleanly', () => {
    const sample = detector.analyzeStockWithIndicators(sampleStock, makeQuote(), makeIndicators({ ema10Weekly: 96, ema20Weekly: 92, sma50Weekly: 85, rsiWeekly: 58, macdWeekly: 1.5, macdSignalWeekly: 0.7 }), 135, 'HIGH', 'BULLISH', bullBenchmark);
    const html = formatWeeklyOpportunities([sample]);
    assert.ok(html.includes('COMI') && html.includes('1 - 4 أسابيع') && html.includes('هدف 1'));
  });

  // 34. Backtester emits point-in-time sectorContextsByDate & runs WEEKLY mode
  await test('34. buildCompositeBenchmark builds sectorContextsByDate and backtester runs WEEKLY mode', () => {
    const startMs = Date.parse('2026-01-01T00:00:00Z');
    const makeSeries = (start: number, step: number): Candle[] => {
      const out: Candle[] = [];
      let p = start;
      for (let i = 0; i < 120; i++) {
        const open = p;
        const close = Number((p + step + Math.sin(i / 4) * 0.4).toFixed(2));
        out.push({
          date: new Date(startMs + i * 86_400_000),
          open,
          high: Math.max(open, close) + 0.5,
          low: Math.min(open, close) - 0.5,
          close,
          volume: 1_000_000 + (i % 5) * 150_000,
        });
        p = close;
      }
      return out;
    };

    const map = new Map<string, Candle[]>([
      ['COMI', makeSeries(50, 0.25)],
      ['ABUK', makeSeries(40, 0.1)],
      ['TMGH', makeSeries(30, -0.05)],
    ]);
    const { benchmarkCandles, breadthByDate, sectorContextsByDate } = buildCompositeBenchmark(map);
    assert.ok(sectorContextsByDate.size >= 100, `Expected >= 100 sectorContext days, got ${sectorContextsByDate.size}`);
    const firstDay = Array.from(sectorContextsByDate.values())[0];
    assert.ok(firstDay['Banks'] && firstDay['Fertilizers'] && firstDay['Real Estate']);

    const weeklyRep = runBacktestOnCandles(sampleStock, map.get('COMI')!, {
      warmupBars: 60,
      mode: 'WEEKLY',
      benchmarkCandles,
      breadthByDate,
      sectorContextsByDate,
    });
    assert.ok(weeklyRep.barsEvaluated >= 50);
    assert.ok(Number.isFinite(weeklyRep.totalReturnPercent));
  });

  // 35. Anti-chase, higher-timeframe alignment & minimum volume gates
  await test('35. Intraday engine blocks chasing (+3% above VWAP / +5% day), bearish HTF, and weak volume', () => {
    const mid = new Date('2026-12-27T09:30:00Z'); // 11:30 Cairo
    const chaseRes = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 103.5, previousClose: 98, dayHigh: 103.8, dayLow: 98, changePercent: 5.6 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 102, ema20_60m: 100, vwap: 100, volumeRatio: 0.7 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 60,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid,
    });
    assert.strictEqual(chaseRes.intradaySignal, 'NEUTRAL');
    assert.ok(chaseRes.intradayReasons.some((r) => r.includes('ممتد')));

    const bearishHtf = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.5, dayLow: 98.5, changePercent: 1.5 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 99.4, ema20_60m: 99, vwap: 99, volumeRatio: 0.6 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: -10,
      now: mid,
    });
    assert.strictEqual(bearishHtf.intradaySignal, 'NEUTRAL');
    assert.ok(bearishHtf.intradayReasons.some((r) => r.includes('الاتجاه العام')));

    const weakVol = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 99, dayHigh: 100.5, dayLow: 99, changePercent: 1.0 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 99.4, ema20_60m: 99, vwap: 99, volumeRatio: 0.3 }), // paceRvol = 0.9x < 1.3x
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid,
    });
    assert.strictEqual(weakVol.intradaySignal, 'NEUTRAL');
    assert.ok(weakVol.intradayReasons.some((r) => r.includes('سيولة شرائية لحظية')));
  });

  // 36. Penny-stock block, low-ADV block & 1.8%-3.0% stop band
  await test('36. Intraday engine blocks low-price stocks (<3 EGP) and low ADV (<2M EGP) and enforces 1.8%-3.0% stops', () => {
    const mid = new Date('2026-12-27T09:30:00Z');
    const penny = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 2.21, previousClose: 2.18, dayHigh: 2.23, dayLow: 2.18, changePercent: 1.38, avgVolume: 10_000_000 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.02, macdSignal15m: 0.01, ema20_15m: 2.19, ema20_60m: 2.17, vwap: 2.19, atr: 0.05, volumeRatio: 0.7 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid,
    });
    assert.strictEqual(penny.intradaySignal, 'NEUTRAL');
    assert.ok(penny.intradayReasons.some((r) => r.includes('3.00 ج.م')));

    const lowAdv = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 10, previousClose: 9.85, dayHigh: 10.1, dayLow: 9.8, changePercent: 1.5, avgVolume: 50_000 }), // ADV = 500k
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.1, macdSignal15m: 0.05, ema20_15m: 9.9, ema20_60m: 9.8, vwap: 9.9, volumeRatio: 0.7 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid,
    });
    assert.strictEqual(lowAdv.intradaySignal, 'NEUTRAL');
    assert.ok(lowAdv.intradayReasons.some((r) => r.includes('ADV')));

    const clean = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.5, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20_15m: 99.4, ema20_60m: 99, vwap: 99, atr15m: 0.7, volumeRatio: 0.7 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      now: mid,
    });
    assert.ok(clean.intradaySignal === 'BUY' || clean.intradaySignal === 'STRONG_BUY');
    const slPct = ((100 - clean.intradayStopLoss) / 100) * 100;
    assert.ok(slPct >= 1.79 && slPct <= 3.01, `Expected SL distance in 1.8%-3.0%, got ${slPct.toFixed(2)}%`);
  });

  // 37. Same-day post-SL re-entry ban
  await test('37. IntradayTracker bans same-day re-entry after CLOSED_STOP_LOSS_HIT while allowing fresh symbols', async () => {
    const tmpFile = path.join(os.tmpdir(), `egx_test_slban_${Date.now()}.json`);
    const slTime = new Date('2026-12-27T08:25:00Z'); // 10:25 Cairo
    const laterMid = new Date('2026-12-27T10:30:00Z'); // 12:30 Cairo (2+ hours later, past 30m cooldown)
    fs.writeFileSync(
      tmpFile,
      JSON.stringify([
        {
          id: 'SL_1',
          symbol: 'AMER',
          recommendationType: 'BUY',
          entryPrice: 10,
          targetPrice: 10.3,
          stopLossPrice: 9.8,
          entryTime: '2026-12-27T08:15:00Z',
          closeTime: slTime.toISOString(),
          closePrice: 9.8,
          pnlPercentage: -2.0,
          status: 'CLOSED_STOP_LOSS_HIT',
        },
      ]),
      'utf-8'
    );
    const tracker = new IntradayTrackerService(tmpFile);
    const noopBot: any = { broadcastRawMessage: async () => {} };
    const mk = (sym: string): any => ({
      quote: makeQuote({ symbol: sym, currentPrice: 10, avgVolume: 1_000_000 }),
      intradaySignal: 'BUY',
      intradayEntry: 10,
      intradayTarget: 10.3,
      intradayStopLoss: 9.8,
      intradayTp1: 10.3,
      intradayTp2: 10.5,
      intradayTp3: 10.7,
      intradayReasons: ['test'],
      activeVetoes: [],
      positionSizePercent: 5,
    });

    await tracker.trackAndCheck([mk('AMER'), mk('COMI')], noopBot, laterMid);
    const openSyms = tracker.getOpenTrades().map((t) => t.symbol);
    fs.unlinkSync(tmpFile);
    assert.deepStrictEqual(openSyms, ['COMI'], 'AMER must be banned for the rest of the day after SL hit; COMI allowed');
  });

  // 38. Session-end EOD auto-close: enabled by default for INTRADAY only; overrideable to false
  await test('38. IntradayTracker auto-closes INTRADAY at EOD by default while keeping SWING/WEEKLY open, and honors autoCloseAtSessionEnd=false override', async () => {
    const tmpEod = path.join(os.tmpdir(), `egx_test_eod_on_${Date.now()}.json`);
    fs.writeFileSync(
      tmpEod,
      JSON.stringify([
        {
          id: 'INTRADAY_SVCE_1',
          symbol: 'SVCE',
          strategy: 'INTRADAY',
          recommendationType: 'BUY',
          entryPrice: 8.8,
          targetPrice: 9.2,
          stopLossPrice: 8.55,
          initialStopLossPrice: 8.55,
          entryTime: '2026-12-27T11:15:00Z',
          status: 'OPEN',
        },
        {
          id: 'SWING_EFID_1',
          symbol: 'EFID',
          strategy: 'SWING',
          recommendationType: 'BUY',
          entryPrice: 22.0,
          targetPrice: 26.0,
          stopLossPrice: 21.0,
          initialStopLossPrice: 21.0,
          entryTime: '2026-12-27T11:15:00Z',
          status: 'OPEN',
        },
        {
          id: 'WEEKLY_ETEL_1',
          symbol: 'ETEL',
          strategy: 'WEEKLY',
          recommendationType: 'BUY',
          entryPrice: 140.0,
          targetPrice: 165.0,
          stopLossPrice: 130.0,
          initialStopLossPrice: 130.0,
          entryTime: '2026-12-27T11:15:00Z',
          status: 'OPEN',
        },
      ]),
      'utf-8'
    );
    const eodTracker = new IntradayTrackerService(tmpEod);
    const noopBot: any = { broadcastRawMessage: async () => {} };
    const mk = (sym: string, price: number): any => ({
      quote: makeQuote({ symbol: sym, currentPrice: price, avgVolume: 1_000_000 }),
      intradaySignal: 'NEUTRAL',
      activeVetoes: [],
      positionSizePercent: 5,
    });

    // After session close on same day (15:00 Cairo) — INTRADAY closes as CLOSED_EOD; SWING & WEEKLY stay OPEN
    const afterClose = new Date('2026-12-27T13:00:00Z');
    await eodTracker.trackAndCheck([mk('SVCE', 8.9), mk('EFID', 22.5), mk('ETEL', 142.0)], noopBot, afterClose);
    assert.strictEqual(eodTracker.getOpenTrades('INTRADAY').length, 0, 'INTRADAY must auto-close at EOD by default');
    assert.strictEqual(eodTracker.getClosedTrades('INTRADAY')[0]?.status, 'CLOSED_EOD');
    assert.strictEqual(eodTracker.getClosedTrades('INTRADAY')[0]?.closePrice, 8.9);
    assert.strictEqual(eodTracker.getOpenTrades('SWING').length, 1, 'SWING must never auto-close at EOD');
    assert.strictEqual(eodTracker.getOpenTrades('WEEKLY').length, 1, 'WEEKLY must never auto-close at EOD');
    fs.unlinkSync(tmpEod);

    // Explicit override: autoCloseAtSessionEnd = false keeps prior-day INTRADAY trade open until TP/SL
    const tmpFile = path.join(os.tmpdir(), `egx_test_no_eod_${Date.now()}.json`);
    fs.writeFileSync(
      tmpFile,
      JSON.stringify([
        {
          id: 'SVCE_1',
          symbol: 'SVCE',
          strategy: 'INTRADAY',
          recommendationType: 'BUY',
          entryPrice: 8.8,
          targetPrice: 9.05,
          stopLossPrice: 8.63,
          initialStopLossPrice: 8.63,
          entryTime: '2026-12-27T11:15:00Z',
          status: 'OPEN',
        },
      ]),
      'utf-8'
    );
    const tracker = new IntradayTrackerService(tmpFile, { autoCloseAtSessionEnd: false });
    await tracker.trackAndCheck([mk('SVCE', 8.78)], noopBot, afterClose);
    assert.strictEqual(tracker.getOpenTrades().length, 1, 'Trade must remain OPEN after session close when override is false');

    const priceMap = new Map([['SVCE', { price: 8.78, nameAr: 'SVCE' }]]);
    const eodClosed = await tracker.closeEndOfDayTrades(priceMap, noopBot, afterClose);
    assert.strictEqual(eodClosed, 0, 'closeEndOfDayTrades must return 0 when disabled');

    const nextDay = new Date('2026-12-28T08:30:00Z');
    await tracker.trackAndCheck([mk('SVCE', 8.9)], noopBot, nextDay);
    assert.strictEqual(tracker.getOpenTrades().length, 1, 'Prior-day trade must carry over OPEN into next session');

    const nextDayTp = new Date('2026-12-28T08:35:00Z');
    await tracker.trackAndCheck([mk('SVCE', 9.1)], noopBot, nextDayTp);
    const closed = tracker.getClosedTrades();
    fs.unlinkSync(tmpFile);
    assert.strictEqual(tracker.getOpenTrades().length, 0, 'Trade must close once TP is hit');
    assert.strictEqual(closed[0].status, 'CLOSED_TARGET_HIT', 'Carryover trade must close as CLOSED_TARGET_HIT on TP');
  });

  // 39. Canonical sector mapping for 50 EGX stocks + Arabic normalization + benchmarkContext.stockSectors parity
  await test('39. Canonical sector mapping covers SVCE and unmapped EGX stocks with Arabic normalization and stockSectors parity', () => {
    assert.strictEqual(resolveCanonicalSector('SVCE'), 'Building Materials');
    assert.strictEqual(resolveCanonicalSector('UNKNOWN_CEMENT', 'شركة جنوب الوادي للاسمنت'), 'Building Materials');
    assert.strictEqual(resolveCanonicalSector('ALUM'), 'Building Materials');
    assert.strictEqual(resolveCanonicalSector('CERA'), 'Building Materials');
    assert.strictEqual(resolveCanonicalSector('LCSW'), 'Building Materials');
    assert.strictEqual(resolveCanonicalSector('CPCI'), 'Pharmaceuticals');
    assert.strictEqual(resolveCanonicalSector('POUL'), 'Food & Beverage');
    assert.strictEqual(resolveCanonicalSector('EFIH'), 'Technology & FinTech');
    assert.strictEqual(resolveCanonicalSector('TALM'), 'Consumer Services');
    assert.strictEqual(resolveCanonicalSector('NDRL'), 'Oil & Gas');
    assert.strictEqual(resolveCanonicalSector('EFIC'), 'Fertilizers');
    assert.strictEqual(resolveCanonicalSector('SMFR'), 'Fertilizers');

    const detector = new SignalDetectorService();
    const bmSector = {
      sectorKey: 'Building Materials',
      nameAr: 'مواد البناء والأسمنت',
      rotationPhase: 'DISTRIBUTION' as const,
      rotationScore: 20,
      breadthAboveEma50Percent: 13,
      liquiditySharePercent: 10.04,
      avgVolumeSurge: 1.14,
      inflowRank: 3,
      totalSectors: 20,
      totalTurnoverEgp: 446_000_000,
      turnoverRatio: 1.58,
      directionalFlowRatio: 0.12,
    };
    const res = detector.analyzeStockWithIndicators(
      { symbol: 'SVCE', nameEn: 'SVCE', nameAr: 'جنوب الوادي للاسمنت', sector: 'General' } as any,
      makeQuote({ symbol: 'SVCE', currentPrice: 8.77, avgVolume: 4_000_000 }),
      makeIndicators({}),
      10,
      'MEDIUM',
      'NEUTRAL',
      {
        sectors: { 'Building Materials': bmSector },
        stockSectors: { SVCE: 'Building Materials' },
      }
    );
    assert.strictEqual(res.sectorContext?.sectorKey, 'Building Materials', 'SVCE must resolve to Building Materials via stockSectors');
    assert.strictEqual(res.sectorContext?.inflowRank, 3, 'SVCE must receive Building Materials inflowRank');
  });

  // 40. Telegram HTML entity escaping prevents 400 parse errors on < EMA50 / & / >
  await test('40. formatSignalCard escapes HTML special chars in dynamic reasons while keeping Telegram tags', () => {
    assert.strictEqual(escapeHtml('< EMA50 & > 20%'), '&lt; EMA50 &amp; &gt; 20%');
    const detector = new SignalDetectorService();
    const res = detector.analyzeStockWithIndicators(
      { symbol: 'SVCE', nameEn: 'SVCE', nameAr: 'جنوب الوادي <أسمنت> & مواد', sector: 'Building Materials' } as any,
      makeQuote({ symbol: 'SVCE', nameAr: 'جنوب الوادي <أسمنت> & مواد', currentPrice: 8.77, avgVolume: 4_000_000 }),
      makeIndicators({}),
      10,
      'MEDIUM',
      'NEUTRAL'
    );
    res.reasons = ['اتساع 24% < EMA50 & زخم > 10%'];
    const html = formatSignalCard(res);
    assert.ok(html.includes('&lt; EMA50 &amp; زخم &gt; 10%'), 'Reason HTML entities must be escaped');
    assert.ok(html.includes('&lt;أسمنت&gt; &amp; مواد'), 'Stock Arabic name HTML entities must be escaped');
    assert.ok(!html.includes('24% < EMA50'), 'Must not contain raw < EMA50 in Telegram HTML');
    assert.ok(html.includes('<b>') && html.includes('<code>'), 'Formatting tags must remain intact');
  });

  // 41. Multi-strategy automated tracking (SWING staged TP1/TP2, WEEKLY & INTRADAY full close at TP1)
  await test('41. Tracker opens SWING, WEEKLY, and INTRADAY independently when cap allows, tags NON_COMPLIANT, partials SWING at TP1, and closes WEEKLY/INTRADAY at TP1', async () => {
    const tmpFile = path.join(os.tmpdir(), `egx_test_multistrat_${Date.now()}.json`);
    const tracker = new IntradayTrackerService(tmpFile, { maxConcurrentStrategiesPerSymbol: 3 });
    const msgs: string[] = [];
    const mockBot: any = { broadcastRawMessage: async (m: string) => { msgs.push(m); } };
    const midTime = new Date('2026-12-28T09:30:00Z'); // 11:30 Cairo Monday

    // 1) Verify full 100% close at TP1 for INTRADAY
    const efidIntraday: any = {
      quote: makeQuote({ symbol: 'SVCE', currentPrice: 100, avgVolume: 2_000_000 }),
      shariaTier: 'COMPLIANT',
      intradaySignal: 'BUY',
      intradayScore: 2.5,
      intradayEntry: 100,
      intradayTarget: 103,
      intradayTp1: 103,
      intradayTp2: 105,
      intradayStopLoss: 98,
      intradayReasons: ['orb'],
      activeVetoes: [],
      positionSizePercent: 5,
    };
    await tracker.trackAndCheck([efidIntraday], mockBot, midTime);
    assert.strictEqual(tracker.getOpenTrades('INTRADAY').length, 1);

    await tracker.checkTradeClosures([{ symbol: 'SVCE', price: 103 }], mockBot);
    assert.strictEqual(tracker.getOpenTrades('INTRADAY').length, 0, 'INTRADAY must close 100% at TP1');
    const svceClosed = tracker.getClosedTrades('INTRADAY')[0];
    assert.strictEqual(svceClosed.status, 'CLOSED_TARGET_HIT');
    assert.strictEqual(svceClosed.pnlPercentage, 3.0);

    // 2) Verify SWING & WEEKLY open independently on same symbol (EFID) when cap=3 AND NON_COMPLIANT is tagged
    const efidMulti: any = {
      quote: makeQuote({ symbol: 'EFID', currentPrice: 22, avgVolume: 1_000_000 }),
      shariaTier: 'COMPLIANT',
      signalType: 'BUY',
      signalScore: 52,
      reasons: ['strong swing'],
      suggestedTarget: { target1: 25, target2: 30 },
      suggestedStopLoss: 20.5,
      weeklyRec: {
        signal: 'BUY',
        score: 56,
        action: 'شراء أسبوعي',
        badge: 'شراء',
        horizonLabel: '1 - 4 أسابيع',
        entryZone: { min: 21.5, max: 22.5 },
        target1: 26,
        target2: 31,
        stopLoss: 20,
        riskRewardRatio: 2,
        reasons: ['weekly stack'],
        activeVetoes: [],
      },
      activeVetoes: [],
      positionSizePercent: 10,
      sectorContext: { sectorKey: 'Food & Beverage', rotationPhase: 'MARKUP', rotationScore: 70, breadthAboveEma50Percent: 60, liquiditySharePercent: 10, avgVolumeSurge: 1.4, inflowRank: 2, totalSectors: 20 },
    };
    const nonHalal: any = {
      ...efidMulti,
      quote: makeQuote({ symbol: 'COMI', currentPrice: 22, avgVolume: 1_000_000 }),
      shariaTier: 'NON_COMPLIANT',
      shariaInfo: { isHalal: false, tier: 'NON_COMPLIANT', statusText: '🔴 غير متوافق شرعياً (نشاط غير متوافق)', haramRevenuePercent: 15, debtRatioPercent: 45 },
      sectorContext: { sectorKey: 'Banks', rotationPhase: 'MARKUP', rotationScore: 70, breadthAboveEma50Percent: 60, liquiditySharePercent: 15, avgVolumeSurge: 1.4, inflowRank: 1, totalSectors: 20 },
    };
    await tracker.trackAndCheck([efidMulti, nonHalal], mockBot, midTime);
    const swingOpen = tracker.getOpenTrades('SWING');
    const weeklyOpen = tracker.getOpenTrades('WEEKLY');
    assert.strictEqual(swingOpen.length, 2, 'SWING must open for both EFID (Halal) and COMI (Non-Halal tagged)');
    assert.strictEqual(weeklyOpen.length, 2, 'WEEKLY must open independently for both EFID and COMI');
    const comiSwing = swingOpen.find((t) => t.symbol === 'COMI')!;
    assert.strictEqual(comiSwing.shariaTier, 'NON_COMPLIANT');
    assert.strictEqual(comiSwing.isHalal, false);
    assert.ok(msgs.some((m) => m.includes('غير متوافق شرعياً')), 'Telegram open alert must display Non-Halal tag');

    // Hit SWING TP1 (25) — takes 50% partial exit, raises SL to breakeven, keeps SWING open toward TP2 (30)
    await tracker.checkTradeClosures([{ symbol: 'EFID', price: 25 }], mockBot);
    const efidSwingAfterTp1 = tracker.getOpenTrades('SWING').find((t) => t.symbol === 'EFID');
    assert.ok(efidSwingAfterTp1, 'EFID SWING must remain OPEN after TP1 partial exit');
    assert.strictEqual(efidSwingAfterTp1!.tp1Hit, true);
    assert.strictEqual(efidSwingAfterTp1!.targetPrice, 30);
    assert.ok(efidSwingAfterTp1!.stopLossPrice >= 22.06, `Expected SWING breakeven stop >= 22.06, got ${efidSwingAfterTp1!.stopLossPrice}`);
    assert.strictEqual(tracker.getOpenTrades('WEEKLY').filter((t) => t.symbol === 'EFID').length, 1, 'EFID WEEKLY must stay OPEN until TP1 (26)');

    // Hit WEEKLY TP1 (26) — closes WEEKLY 100% as CLOSED_TARGET_HIT; SWING stays open toward TP2 (30)
    await tracker.checkTradeClosures([{ symbol: 'EFID', price: 26 }], mockBot);
    assert.strictEqual(tracker.getOpenTrades('WEEKLY').filter((t) => t.symbol === 'EFID').length, 0, 'EFID WEEKLY must close at its TP1 (26)');
    assert.strictEqual(tracker.getOpenTrades('SWING').filter((t) => t.symbol === 'EFID').length, 1, 'EFID SWING must stay OPEN until TP2 (30)');

    // Hit SWING TP2 (30) — closes remaining 50% with blended PnL = 0.5*(3/22) + 0.5*(8/22) = 25.00%
    await tracker.checkTradeClosures([{ symbol: 'EFID', price: 30 }], mockBot);
    assert.strictEqual(tracker.getOpenTrades('SWING').filter((t) => t.symbol === 'EFID').length, 0, 'EFID SWING must close at TP2 (30)');
    assert.strictEqual(tracker.getClosedTrades('SWING')[0].status, 'CLOSED_TARGET_HIT');
    assert.strictEqual(tracker.getClosedTrades('SWING')[0].pnlPercentage, 25);
    assert.strictEqual(tracker.getClosedTrades('WEEKLY')[0].status, 'CLOSED_TARGET_HIT');

    fs.unlinkSync(tmpFile);
  });

  // 42. Forensic intraday accuracy guards (AJWA / SCEM / SVCE post-mortem)
  await test('42. Intraday guards enforce 45m cooldown, stale-quote block, pure technical HTF, RSI15m/MA resistance, breadth Risk-Off, and ATR guards', () => {
    const t1040 = new Date('2026-12-28T08:40:00Z'); // 10:40 Cairo (inside 45m cooldown)
    const t1045 = new Date('2026-12-28T08:45:00Z'); // 10:45 Cairo (cooldown ended)
    const mid = new Date('2026-12-28T09:30:00Z');   // 11:30 Cairo
    assert.strictEqual(isEgxOpeningCooldown(t1040), true, '10:40 Cairo must be inside 45m cooldown');
    assert.strictEqual(isEgxOpeningCooldown(t1045), false, '10:45 Cairo must exit 45m cooldown');

    // Stale zero-range quote inside early session
    const staleQuote = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 310, previousClose: 307, dayHigh: 310, dayLow: 310, changePercent: 1.0, avgVolume: 200_000 }),
      indicators: makeIndicators({ rsi: 59, rsi15m: 62, macd15m: 0.3, macdSignal15m: 0.1, ema20: 301, ema20_15m: 309, ema20_60m: 307, vwap: 308, volumeRatio: 0.5, atr: 6 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 50,
      activeVetoes: [],
      mainSignalScore: 35,
      trendStructureScore: 30,
      now: t1045,
    });
    assert.strictEqual(staleQuote.intradaySignal, 'NEUTRAL');
    assert.ok(staleQuote.intradayReasons.some((r) => r.includes('نطاق صفري')));

    // SCEM-style falling knife (high mainSignalScore from Fair Value must NOT mask bearish trend/EMA20/RSI)
    const fallingKnife = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 82.5, previousClose: 81.5, dayHigh: 83.2, dayLow: 81.5, changePercent: 1.2, avgVolume: 400_000 }),
      indicators: makeIndicators({ rsi: 28.4, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 86.75, ema50: 89.45, ema20_15m: 82, ema20_60m: 81.5, vwap: 81.8, volumeRatio: 0.7, atr: 3.0 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 50,
      activeVetoes: [],
      mainSignalScore: 25,
      trendStructureScore: -25,
      now: mid,
    });
    assert.strictEqual(fallingKnife.intradaySignal, 'NEUTRAL');
    assert.ok(fallingKnife.intradayReasons.some((r) => r.includes('السكين الساقط')));

    // SVCE-style overbought RSI 15m (77.1)
    const overbought15m = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 8.8, previousClose: 8.5, dayHigh: 8.95, dayLow: 8.5, changePercent: 3.5, avgVolume: 4_000_000 }),
      indicators: makeIndicators({ rsi: 53, rsi15m: 77.1, macd15m: 0.08, macdSignal15m: 0.05, ema20: 8.56, ema50: 8.1, sma200: 7.9, ema20_15m: 8.67, ema20_60m: 8.53, vwap: 8.73, volumeRatio: 0.9, atr: 0.3 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 36,
      trendStructureScore: 25,
      now: mid,
    });
    assert.strictEqual(overbought15m.intradaySignal, 'NEUTRAL');
    assert.ok(overbought15m.intradayReasons.some((r) => r.includes('RSI 15m')));

    // SVCE-style overhead EMA50 (8.89 = +1.0% above 8.80, blocking TP1)
    const overheadMa = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 8.8, previousClose: 8.5, dayHigh: 8.95, dayLow: 8.5, changePercent: 3.5, avgVolume: 4_000_000 }),
      indicators: makeIndicators({ rsi: 53, rsi15m: 65, macd15m: 0.08, macdSignal15m: 0.05, ema20: 8.56, ema50: 8.89, sma200: 9.5, ema20_15m: 8.67, ema20_60m: 8.53, vwap: 8.73, volumeRatio: 0.9, atr: 0.3 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 36,
      trendStructureScore: 25,
      now: mid,
    });
    assert.strictEqual(overheadMa.intradaySignal, 'NEUTRAL');
    assert.ok(overheadMa.intradayReasons.some((r) => r.includes('مقاومة متوسط يومي')));

    // Weak market breadth (24%) enforces effective Risk-Off cutoff (2.5)
    const weakBreadth = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 99, dayHigh: 101, dayLow: 98.5, changePercent: 1.0 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: undefined, macd: undefined, macd15m: -0.1, macdSignal15m: 0.1, volumeRatio: 0.55, vwap: 99 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: null,
      activeVetoes: [],
      mainSignalScore: 40,
      trendStructureScore: 30,
      marketBreadthPercent: 24,
      now: mid,
    });
    assert.strictEqual(weakBreadth.intradayScore, 2.0);
    assert.strictEqual(weakBreadth.intradaySignal, 'NEUTRAL', 'Score 2.0 must stay NEUTRAL when marketBreadth < 35%');
    assert.ok(weakBreadth.intradayReasons.some((r) => r.includes('ضعف اتساع السوق')));

    // DISTRIBUTION sector with weak breadth (13%) blocked
    const distSector = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.8, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 97, ema50: 93, sma200: 84, ema20_15m: 99.4, ema20_60m: 98.8, vwap: 99, volumeRatio: 0.7, atr: 2.5 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 55,
      sectorContext: { sectorKey: 'Building Materials', nameAr: 'مواد البناء والأسمنت', rotationPhase: 'DISTRIBUTION', rotationScore: 25, breadthAboveEma50Percent: 13, liquiditySharePercent: 10, avgVolumeSurge: 1.1, inflowRank: 4, totalSectors: 24 },
      activeVetoes: [],
      mainSignalScore: 40,
      trendStructureScore: 30,
      now: mid,
    });
    assert.strictEqual(distSector.intradaySignal, 'NEUTRAL');
    assert.ok(distSector.intradayReasons.some((r) => r.includes('تصريف واتساع ضعيف')));

    // Extreme daily ATR% (> 3.2%) blocked
    const extremeAtr = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.8, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 97, ema50: 93, sma200: 84, ema20_15m: 99.4, ema20_60m: 98.8, vwap: 99, volumeRatio: 0.7, atr: 3.6 }),
      marketRegime: 'NEUTRAL',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 40,
      trendStructureScore: 30,
      now: mid,
    });
    assert.strictEqual(extremeAtr.intradaySignal, 'NEUTRAL');
    assert.ok(extremeAtr.intradayReasons.some((r) => r.includes('تذبذب يومي مرتفع')));

    // Daily ATR-aware stop widens stop to >= 0.85 * ATR (3.0 * 0.85 = 2.55%)
    const volStop = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.8, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 97, ema50: 93, sma200: 84, ema20_15m: 99.4, ema20_60m: 98.8, vwap: 99, volumeRatio: 0.7, atr: 3.0, atr15m: 0.4 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 40,
      trendStructureScore: 30,
      now: mid,
    });
    const slPct = ((100 - volStop.intradayStopLoss) / 100) * 100;
    assert.ok(slPct >= 2.54 && slPct <= 3.01, `Expected daily ATR-aware stop >= 2.55%, got ${slPct.toFixed(2)}%`);
  });

  // 43. Telegram templates display accurate Halal / Non-Halal tags without hiding stocks
  await test('43. formatSignalCard and formatWeeklyOpportunities render explicit Halal and Non-Halal tags', () => {
    const detector = new SignalDetectorService();
    const nonHalal = detector.analyzeStockWithIndicators(
      { symbol: 'COMI', nameEn: 'CIB', nameAr: 'البنك التجاري الدولي', sector: 'Banks' } as any,
      makeQuote({ symbol: 'COMI', currentPrice: 100 }),
      makeIndicators({ ema10Weekly: 96, ema20Weekly: 92, sma50Weekly: 85, rsiWeekly: 58, pivotR1: 115, pivotR2: 125 }),
      125,
      'HIGH',
      'BULLISH'
    );
    nonHalal.shariaTier = 'NON_COMPLIANT';
    nonHalal.shariaInfo = { isHalal: false, tier: 'NON_COMPLIANT', statusText: '🔴 غير متوافق شرعياً (نشاط غير متوافق)', haramRevenuePercent: 15, debtRatioPercent: 45 };

    const halal = detector.analyzeStockWithIndicators(
      { symbol: 'EFID', nameEn: 'Edita', nameAr: 'ايديتا', sector: 'Food & Beverage' } as any,
      makeQuote({ symbol: 'EFID', currentPrice: 22 }),
      makeIndicators({ ema10Weekly: 21, ema20Weekly: 20, sma50Weekly: 18, rsiWeekly: 58, pivotR1: 26, pivotR2: 30 }),
      30,
      'HIGH',
      'BULLISH'
    );
    halal.shariaTier = 'COMPLIANT';
    halal.shariaInfo = { isHalal: true, tier: 'COMPLIANT', statusText: '🟢 متوافق تام مع أحكام الشريعة الإسلامية', haramRevenuePercent: 0.5, debtRatioPercent: 10 };

    const cardHtml = formatSignalCard(nonHalal);
    assert.ok(cardHtml.includes('🔴 غير متوافق شرعياً'), 'Signal card must show Non-Halal tag');

    const weeklyHtml = formatWeeklyOpportunities([nonHalal, halal]);
    assert.ok(weeklyHtml.includes('🔴 غير متوافق شرعياً'), 'Weekly summary must tag Non-Halal stock');
    assert.ok(weeklyHtml.includes('🟢 حلال'), 'Weekly summary must tag Halal stock');
  });

  // 44. Fair Value overhaul: value traps, loss-making guard, USD normalization, canonical Banks & EFIH
  await test('44. Fair Value overhaul fixes value traps, losses, USD tickers, Banks, EFIH & override precedence', () => {
    // 44a. High-P/E low-ROE value trap (SVCE-style: px=8.66, single-quarter EPS=0.06 LOW, bvps=15.66)
    const svce = computeFairValue({
      symbol: 'SVCE',
      sector: 'Building Materials',
      currentPrice: 8.66,
      eps: 0.06,
      bvps: 15.66,
      epsConfidence: 'LOW',
      low52: 5.5,
      high52: 11.0,
    });
    assert.ok(svce.fairValue < 8.66, `Expected SVCE FV < 8.66, got ${svce.fairValue}`);
    assert.strictEqual(svce.confidence, 'LOW', `Expected SVCE confidence LOW, got ${svce.confidence}`);

    // 44b. Low-ROE asset-heavy stock (LCSW-style: px=30.49, eps=1.00, bvps=51.81, roe=2.6)
    const lcsw = computeFairValue({
      symbol: 'LCSW',
      sector: 'Building Materials',
      currentPrice: 30.49,
      eps: 1.00,
      bvps: 51.81,
      roe: 2.6,
      epsConfidence: 'HIGH',
    });
    assert.ok(lcsw.fairValue <= 18, `Expected LCSW FV <= 18 (not +100%), got ${lcsw.fairValue}`);

    // 44c. Loss-making guard ignores stale positive override and caps FV below inflated book value
    const lossFv = computeFairValue({
      symbol: 'EGCH',
      sector: 'Petrochemicals & Fertilizers',
      currentPrice: 9.48,
      eps: null,
      bvps: 18.45,
      isLossMaking: true,
    });
    assert.ok(lossFv.fairValue < 10, `Expected loss-making EGCH FV < 10, got ${lossFv.fairValue}`);
    assert.strictEqual(lossFv.confidence, 'MEDIUM', `Expected loss-making confidence MEDIUM, got ${lossFv.confidence}`);

    const lossEnriched = resolveEnrichedFundamentals({
      symbol: 'EGCH',
      currentPrice: 9.48,
      totalShares: 1_986_600_000,
      isTvLossMaking: true,
      override: { netProfit: 1_000_000_000, periodMonths: 12, totalShares: 1_986_600_000, source: 'Audited FY2025' },
      stockasticEntry: { symbol: 'EGCH', eps: 2.0, currency: 'EGP' },
    });
    assert.strictEqual(lossEnriched.eps, undefined, 'Loss-making stock must ignore stale positive override/Stockastic EPS');
    assert.strictEqual(lossEnriched.epsConfidence, 'LOW');

    // 44d. USD-quoted stock normalizes EGP fundamentals instead of 50x explosion
    const egbeEnriched = resolveEnrichedFundamentals({
      symbol: 'EGBE',
      currentPrice: 0.50,
      quoteCurrency: 'USD',
      usdEgpRate: 50,
      stockasticEntry: { symbol: 'EGBE', eps: 7.93, currency: 'EGP' },
    });
    assert.ok(
      egbeEnriched.eps !== undefined && egbeEnriched.eps > 0.10 && egbeEnriched.eps < 0.25,
      `Expected EGBE normalized USD EPS in (0.10, 0.25), got ${egbeEnriched.eps}`
    );

    // 44e. Canonical 'Banks' maps to BANK and produces realistic COMI Fair Value
    assert.strictEqual(inferInstrumentType('COMI', 'Banks'), 'BANK');
    const comiFv = computeFairValue({
      symbol: 'COMI',
      sector: 'Banks',
      currentPrice: 127,
      eps: 20.12,
      bvps: 75.89,
      roe: 29.2,
      epsConfidence: 'HIGH',
    });
    assert.ok(
      comiFv.fairValue >= 125 && comiFv.fairValue <= 160,
      `Expected COMI FV in [125, 160], got ${comiFv.fairValue}`
    );
    assert.strictEqual(comiFv.confidence, 'HIGH');

    // 44f. EFIH is FinTech EQUITY, not FUND
    assert.strictEqual(FUND_SYMBOLS.has('EFIH'), false);
    assert.strictEqual(inferInstrumentType('EFIH', 'Technology & FinTech'), 'EQUITY');

    // 44g. Direct live TV TTM beats stale pre-split override and stale Stockastic
    const orhdEnriched = resolveEnrichedFundamentals({
      symbol: 'ORHD',
      currentPrice: 10.1,
      totalShares: 3_650_100_000,
      tvEps: 1.59,
      tvEpsConfidence: 'HIGH',
      tvEpsIsDirectTtm: true,
      override: { netProfit: 5_200_000_000, periodMonths: 12, totalShares: 1_130_500_000, source: 'Audited Old' },
      stockasticEntry: { symbol: 'ORHD', eps: 4.75, currency: 'EGP' },
    });
    assert.strictEqual(orhdEnriched.eps, 1.59);
    assert.strictEqual(orhdEnriched.provenance, 'TradingView TTM');

    // 44h. SignalDetector canonicalizes 'Halal EGX' -> 'Banks' so COMI is exempt from debtToEquity penalty
    const comiAnalysis = detector.analyzeStockWithIndicators(
      { symbol: 'COMI', yahooSymbol: 'COMI.CA', nameEn: 'CIB', nameAr: 'التجاري الدولي', sector: 'Halal EGX' },
      makeQuote({ symbol: 'COMI', currentPrice: 127 }),
      makeIndicators({ roe: 29, netMargin: 45, debtToEquity: 8.5, revenueGrowthYoy: 25, freeCashFlowTtm: 1e10 }),
      comiFv.fairValue,
      'HIGH',
      'BULLISH'
    );
    const comiFund = comiAnalysis.pillarBreakdown!.fundamentalValuation;
    assert.ok(
      !comiFund.missing.includes('debtToEquity') && (comiFund.score ?? 0) > 20,
      `Expected COMI canonical Banks D/E exemption & positive fundamental score, got ${comiFund.score}`
    );

    // 44i. Reject wildly divergent (>2.5x) stale override & Stockastic when live TV MEDIUM EPS exists
    const arccEnriched = resolveEnrichedFundamentals({
      symbol: 'ARCC',
      currentPrice: 55.48,
      totalShares: 374_900_000,
      tvEps: 9.33,
      tvEpsConfidence: 'MEDIUM',
      override: { netProfit: 780_000_000, periodMonths: 12, totalShares: 378_700_000, source: 'Audited FY2025' },
    });
    assert.strictEqual(arccEnriched.eps, 9.33, `Expected ARCC to reject divergent 2.06 override, got ${arccEnriched.eps}`);
    assert.strictEqual(arccEnriched.provenance, 'TradingView TTM');

    const domtEnriched = resolveEnrichedFundamentals({
      symbol: 'DOMT',
      currentPrice: 23.1,
      tvEps: 0.46,
      tvEpsConfidence: 'MEDIUM',
      stockasticEntry: { symbol: 'DOMT', eps: 2.89, currency: 'EGP' },
    });
    assert.strictEqual(domtEnriched.eps, 0.46, `Expected DOMT to reject divergent 2.89 Stockastic, got ${domtEnriched.eps}`);
    assert.strictEqual(domtEnriched.provenance, 'TradingView TTM');
  });

  // 45. Live post-mortem enhancements: SWING R:R gate + breakeven trail, Intraday guards, cross-strategy cap, Halal toggle
  await test('45. Post-mortem enhancements enforce SWING TP1 R:R + staged exit, Intraday 10:40/2.21/3.9% blocks, per-symbol cap, and halalOnly toggle', async () => {
    const mid = new Date('2026-12-28T09:30:00Z'); // 11:30 Cairo
    const t1040 = new Date('2026-12-28T08:40:00Z'); // 10:40 Cairo (blocked by 45m cooldown)
    const noopMsgs: string[] = [];
    const mockBot: any = { broadcastRawMessage: async (m: string) => { noopMsgs.push(m); } };

    // 45a. SWING < 1.2R TP1 (EFID-like 0.82R) is rejected; >= 1.2R opens and protects remaining 50% at breakeven after TP1
    const tmpSwing = path.join(os.tmpdir(), `egx_test_p45_swing_${Date.now()}.json`);
    const swingTracker = new IntradayTrackerService(tmpSwing);
    const lowRrSwing: any = {
      quote: makeQuote({ symbol: 'EFID', currentPrice: 22.07, avgVolume: 1_000_000 }),
      shariaTier: 'COMPLIANT',
      signalType: 'BUY',
      signalScore: 55,
      reasons: ['low rr'],
      suggestedTarget: { target1: 22.8, target2: 26.0 }, // +0.73 vs -0.89 risk = 0.82R
      suggestedStopLoss: 21.18,
      activeVetoes: [],
      positionSizePercent: 8,
    };
    await swingTracker.trackAndCheck([lowRrSwing], mockBot, mid);
    assert.strictEqual(swingTracker.getOpenTrades('SWING').length, 0, 'SWING with 0.82R TP1 must be rejected (< 1.2R)');

    const goodRrSwing: any = {
      quote: makeQuote({ symbol: 'ETEL', currentPrice: 100, avgVolume: 1_000_000 }),
      shariaTier: 'MARGINAL',
      shariaInfo: { isHalal: true, tier: 'MARGINAL', statusText: '🟡 متوافق حدي', haramRevenuePercent: 2, debtRatioPercent: 25 },
      signalType: 'BUY',
      signalScore: 60,
      reasons: ['good rr'],
      suggestedTarget: { target1: 106, target2: 112 }, // +6 vs -4 = 1.5R
      suggestedStopLoss: 96,
      activeVetoes: [],
      positionSizePercent: 8,
    };
    await swingTracker.trackAndCheck([goodRrSwing], mockBot, mid);
    assert.strictEqual(swingTracker.getOpenTrades('SWING').length, 1);
    assert.ok(noopMsgs.some((m) => m.includes('جني 50%')), 'SWING open alert should describe staged 50% TP1 exit');

    // Hit TP1 (106) -> SL moves to breakeven (100.3), target becomes TP2 (112)
    await swingTracker.checkTradeClosures([{ symbol: 'ETEL', price: 106 }], mockBot);
    const etelAfterTp1 = swingTracker.getOpenTrades('SWING')[0];
    assert.strictEqual(etelAfterTp1.tp1Hit, true);
    assert.strictEqual(etelAfterTp1.stopLossPrice, 100.3);
    assert.strictEqual(etelAfterTp1.targetPrice, 112);

    // Pull back to breakeven stop (100.3) -> blended PnL = 0.5*(+6%) + 0.5*(+0.3%) = +3.15%
    await swingTracker.checkTradeClosures([{ symbol: 'ETEL', price: 100.3 }], mockBot);
    const etelClosed = swingTracker.getClosedTrades('SWING')[0];
    assert.strictEqual(etelClosed.status, 'CLOSED_STOP_LOSS_HIT');
    assert.strictEqual(etelClosed.pnlPercentage, 3.15);
    assert.ok(noopMsgs.some((m) => m.includes('وقف التعادل بعد تحقيق TP1')), 'Protected exit should send breakeven Telegram alert');
    fs.unlinkSync(tmpSwing);

    // 45b. INTRADAY blocks 10:40 Cairo, 2.21 EGP, and 3.9% daily ATR
    const blocked1040 = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.8, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 97, ema50: 93, sma200: 84, ema20_15m: 99.4, ema20_60m: 98.8, vwap: 99, volumeRatio: 0.7, atr: 2.0 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      trendStructureScore: 30,
      now: t1040,
    });
    assert.strictEqual(blocked1040.intradaySignal, 'NEUTRAL');
    assert.ok(blocked1040.intradayReasons.some((r) => r.includes('10:00-10:45')), `Expected dynamic 10:00-10:45 cooldown message, got ${blocked1040.intradayReasons.join(' | ')}`);

    const blockedMpco = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 2.21, previousClose: 2.18, dayHigh: 2.23, dayLow: 2.18, changePercent: 1.4, avgVolume: 5_000_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.02, macdSignal15m: 0.01, ema20: 2.15, ema50: 2.05, sma200: 1.9, ema20_15m: 2.19, ema20_60m: 2.17, vwap: 2.19, volumeRatio: 0.7, atr: 0.05 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 45,
      trendStructureScore: 30,
      now: mid,
    });
    assert.strictEqual(blockedMpco.intradaySignal, 'NEUTRAL');

    const blockedAtr39 = computeIntradayRecommendation({
      quote: makeQuote({ currentPrice: 100, previousClose: 98.5, dayHigh: 100.8, dayLow: 98.5, changePercent: 1.5, avgVolume: 500_000 }),
      indicators: makeIndicators({ rsi: 55, rsi15m: 62, macd15m: 0.2, macdSignal15m: 0.1, ema20: 97, ema50: 93, sma200: 84, ema20_15m: 99.4, ema20_60m: 98.8, vwap: 99, volumeRatio: 0.7, atr: 3.9 }),
      marketRegime: 'BULLISH',
      sectorLiquidityScore: 55,
      activeVetoes: [],
      mainSignalScore: 40,
      trendStructureScore: 30,
      now: mid,
    });
    assert.strictEqual(blockedAtr39.intradaySignal, 'NEUTRAL');
    assert.ok(blockedAtr39.intradayReasons.some((r) => r.includes('3.2%')));

    // 45c. Default maxConcurrentStrategiesPerSymbol=1 blocks duplicate across strategies and prioritizes SWING over INTRADAY
    const tmpCap = path.join(os.tmpdir(), `egx_test_p45_cap_${Date.now()}.json`);
    const capTracker = new IntradayTrackerService(tmpCap);
    const sameStockAll3: any = {
      quote: makeQuote({ symbol: 'KABO', currentPrice: 10, avgVolume: 2_000_000 }),
      shariaTier: 'COMPLIANT',
      signalType: 'BUY',
      signalScore: 50,
      reasons: ['swing'],
      suggestedTarget: { target1: 11, target2: 12 },
      suggestedStopLoss: 9.5,
      weeklyRec: {
        signal: 'BUY',
        score: 55,
        action: 'شراء أسبوعي',
        badge: 'شراء',
        horizonLabel: '1 - 4 أسابيع',
        entryZone: { min: 9.8, max: 10.2 },
        target1: 12,
        target2: 14,
        stopLoss: 9.0,
        riskRewardRatio: 2,
        reasons: ['weekly'],
        activeVetoes: [],
      },
      intradaySignal: 'BUY',
      intradayScore: 2.5,
      intradayEntry: 10,
      intradayTarget: 10.4,
      intradayTp1: 10.4,
      intradayTp2: 10.6,
      intradayStopLoss: 9.8,
      intradayReasons: ['intra'],
      activeVetoes: [],
      positionSizePercent: 8,
    };
    await capTracker.trackAndCheck([sameStockAll3], mockBot, mid);
    const capOpen = capTracker.getOpenTrades();
    assert.strictEqual(capOpen.length, 1, 'Default per-symbol cap (1) must open only one strategy for KABO');
    assert.strictEqual(capOpen[0].strategy, 'SWING', 'SWING must take priority over WEEKLY and INTRADAY');
    fs.unlinkSync(tmpCap);

    // 45d. halalOnlyAutoTrades=true blocks NON_COMPLIANT while allowing COMPLIANT and MARGINAL
    const tmpHalal = path.join(os.tmpdir(), `egx_test_p45_halal_${Date.now()}.json`);
    const halalTracker = new IntradayTrackerService(tmpHalal, { halalOnlyAutoTrades: true });
    const mkSwing = (sym: string, tier: 'COMPLIANT' | 'MARGINAL' | 'NON_COMPLIANT', isHalal: boolean, sectorKey: string): any => ({
      quote: makeQuote({ symbol: sym, currentPrice: 20, avgVolume: 1_000_000 }),
      shariaTier: tier,
      shariaInfo: { isHalal, tier, statusText: tier, haramRevenuePercent: 0, debtRatioPercent: 0 },
      signalType: 'BUY',
      signalScore: 55,
      reasons: ['test'],
      suggestedTarget: { target1: 22, target2: 24 },
      suggestedStopLoss: 19,
      activeVetoes: [],
      positionSizePercent: 8,
      sectorContext: { sectorKey, rotationPhase: 'MARKUP', rotationScore: 70, breadthAboveEma50Percent: 60, liquiditySharePercent: 10, avgVolumeSurge: 1.4, inflowRank: 1, totalSectors: 10 },
    });
    await halalTracker.trackAndCheck(
      [
        mkSwing('EFID', 'COMPLIANT', true, 'Food & Beverage'),
        mkSwing('ETEL', 'MARGINAL', true, 'Telecom'),
        mkSwing('MHOT', 'NON_COMPLIANT', false, 'Tourism'),
      ],
      mockBot,
      mid
    );
    const halalOpenSyms = halalTracker.getOpenTrades().map((t) => t.symbol).sort();
    assert.deepStrictEqual(halalOpenSyms, ['EFID', 'ETEL'], 'halalOnlyAutoTrades must block NON_COMPLIANT and allow COMPLIANT & MARGINAL');
    fs.unlinkSync(tmpHalal);
  });

  if (prevVercel === undefined) delete process.env.VERCEL;
  else process.env.VERCEL = prevVercel;

  console.log(`\n🎉 All ${passed}/45 Signal Engine unit tests passed!`);
}

runTests().catch((err) => {
  console.error('❌ Test failed:', err);
  process.exit(1);
});
