import fs from 'fs';
import path from 'path';
import signalEngineConfig from '../config/signalEngineConfig.json';
import {
  BenchmarkContext,
  FairValueConfidence,
  MarketRegime,
  PillarBreakdown,
  SignalConfidence,
  SignalType,
  StockAnalysisResult,
  StockQuote,
  TechnicalIndicators,
} from '../types/stock';
import { StockMeta, getStockFxSensitivity, BASE_USD_EGP_RATE } from '../constants/stocks';
import {
  applyHardVetoes,
  computeIntradayRecommendation,
  computeInvestorFlowScore,
  computeStructuralTradePlan,
  computeWeeklyRecommendation,
  evaluateCatalystStatus,
  getCairoDateParts,
  resolveCanonicalSector,
  scoreFundamentalValuation,
  scoreMacroContext,
  scoreMomentumAndTiming,
  scoreSectorAndRelativeStrength,
  scoreSectorLiquidity,
  scoreTrendAndStructure,
  scoreVolumeAndLiquidity,
  weightedAverage,
} from './signals';

export class SignalDetectorService {
  private historyFilePath = path.join(process.cwd(), 'data', 'signal_history.json');

  constructor() {
    if (process.env.VERCEL) return;
    try {
      const dataDir = path.join(process.cwd(), 'data');
      if (!fs.existsSync(dataDir)) {
        fs.mkdirSync(dataDir, { recursive: true });
      }
    } catch (_) {
      // Ignore
    }
  }

  private logSignalHistory(analysis: StockAnalysisResult): void {
    if (process.env.VERCEL) return;
    try {
      const historyFilePath = this.historyFilePath;
      const maxEntries = signalEngineConfig.alertHygiene.historyMaxEntries || 2000;
      const entry = {
        signalId: analysis.signalId,
        symbol: analysis.quote.symbol,
        timestamp: new Date().toISOString(),
        expiresAt: analysis.expiresAt,
        signalType: analysis.signalType,
        signalScore: analysis.signalScore,
        signalConfidence: analysis.signalConfidence,
        dataCompletenessPercent: analysis.dataCompletenessPercent,
        activeVetoes: analysis.activeVetoes,
        currentPrice: analysis.quote.currentPrice,
        fairValue: analysis.fairValue,
        fairValueConfidence: analysis.fairValueConfidence,
        marketRegime: analysis.marketRegime,
        suggestedTarget1: analysis.suggestedTarget.target1,
        suggestedTarget2: analysis.suggestedTarget.target2,
        suggestedTarget3: analysis.suggestedTarget.target3,
        suggestedStopLoss: analysis.suggestedStopLoss,
        positionSizePercent: analysis.positionSizePercent,
        riskRewardRatio: analysis.riskRewardRatio,
        riskRewardToTp2: analysis.riskRewardToTp2,
      };

      setImmediate(() => {
        try {
          let history: any[] = [];
          if (fs.existsSync(historyFilePath)) {
            const raw = fs.readFileSync(historyFilePath, 'utf8');
            history = JSON.parse(raw);
          }
          history.push(entry);
          if (history.length > maxEntries) history = history.slice(-maxEntries);
          fs.writeFileSync(historyFilePath, JSON.stringify(history, null, 2), 'utf8');
        } catch (_) {
          // Gracefully ignore filesystem write errors on read-only serverless hosts
        }
      });
    } catch (_) {
      // Gracefully ignore filesystem write errors on read-only serverless hosts
    }
  }

  analyzeStockWithIndicators(
    stock: StockMeta,
    quote: StockQuote,
    indicators: TechnicalIndicators,
    automatedFairValue: number,
    fairValueConfidence: FairValueConfidence = 'LOW',
    marketRegime: MarketRegime = 'UNKNOWN',
    benchmarkContext?: BenchmarkContext
  ): StockAnalysisResult {
    const price = quote.currentPrice;
    const fairValue = automatedFairValue;
    const fairValueUpsidePercent = price > 0 ? Number((((fairValue - price) / price) * 100).toFixed(2)) : 0;
    const usdEgpRate = benchmarkContext?.usdEgpRate ?? 49.5;

    // ─── 1. 6-PILLAR MULTI-FACTOR SCORING (-100 to +100) ────────────────────
    const canonicalSectorKey =
      benchmarkContext?.stockSectors?.[stock.symbol.toUpperCase()] ||
      resolveCanonicalSector(stock.symbol, stock.nameAr, stock.nameEn, stock.sector);
    const canonicalStock: StockMeta = { ...stock, sector: canonicalSectorKey };
    const sectorContext = benchmarkContext?.sectors?.[canonicalSectorKey];
    const marketBreadthPercent = benchmarkContext?.marketBreadthAbove50Percent;
    const catalystStatus = evaluateCatalystStatus(stock.symbol);
    const investorFlowScore = computeInvestorFlowScore(stock.symbol, benchmarkContext?.investorFlows);
    const newsSentimentScore = indicators.newsSentimentScore;

    const trendStructure = scoreTrendAndStructure(quote, indicators);
    const momentumTiming = scoreMomentumAndTiming(quote, indicators, trendStructure.score);
    const volumeLiquidity = scoreVolumeAndLiquidity(quote, indicators, investorFlowScore);
    const sectorLiquidity = scoreSectorLiquidity(sectorContext);
    const sectorRelativeStrength = scoreSectorAndRelativeStrength(
      quote,
      indicators,
      benchmarkContext,
      sectorContext
    );
    const fundamentalValuation = scoreFundamentalValuation(
      canonicalStock,
      quote,
      indicators,
      fairValue,
      fairValueConfidence
    );
    const macroContext = scoreMacroContext(
      canonicalStock,
      marketRegime,
      usdEgpRate,
      marketBreadthPercent,
      newsSentimentScore,
      catalystStatus.catalystScore
    );

    const pillarBreakdown: PillarBreakdown = {
      trendStructure,
      momentumTiming,
      volumeLiquidity,
      sectorLiquidity,
      sectorRelativeStrength,
      fundamentalValuation,
      macroContext,
    };

    const ov = benchmarkContext?.weightOverrides;
    const pillarEntries: Array<{ key: keyof PillarBreakdown; p: typeof trendStructure }> = [
      { key: 'trendStructure', p: trendStructure },
      { key: 'momentumTiming', p: momentumTiming },
      { key: 'volumeLiquidity', p: volumeLiquidity },
      { key: 'sectorLiquidity', p: sectorLiquidity },
      { key: 'sectorRelativeStrength', p: sectorRelativeStrength },
      { key: 'fundamentalValuation', p: fundamentalValuation },
      { key: 'macroContext', p: macroContext },
    ];
    const allPillars = pillarEntries.map((e) => e.p);

    // Missing-pillar renormalization (respecting optional backtest weightOverrides)
    const composite = weightedAverage(
      pillarEntries.map(({ key, p }) => ({
        score: p.score,
        weight: ov && ov[key] !== undefined ? (ov[key] as number) : p.weight,
      }))
    );
    const signalScore = composite.score !== null ? Number(composite.score.toFixed(2)) : 0;

    const totalWeight = allPillars.reduce((acc, p) => acc + p.weight, 0);
    const weightedCompleteness = allPillars.reduce((acc, p) => acc + p.weight * p.completeness, 0);
    const dataCompletenessPercent = Math.round((weightedCompleteness / (totalWeight || 1)) * 100);

    // Pillar directional agreement for confidence rating
    const activeNonNeutral = allPillars.filter((p) => p.score !== null && Math.abs(p.score) >= 10);
    const scoreSign = signalScore >= 0 ? 1 : -1;
    const agreeing = activeNonNeutral.filter((p) => (p.score! >= 0 ? 1 : -1) === scoreSign).length;
    const agreementRatio = activeNonNeutral.length > 0 ? agreeing / activeNonNeutral.length : 0;

    let signalConfidence: SignalConfidence = 'LOW';
    if (dataCompletenessPercent >= 70 && agreementRatio >= 0.70) {
      signalConfidence = 'HIGH';
    } else if (dataCompletenessPercent >= 45 && agreementRatio >= 0.50) {
      signalConfidence = 'MEDIUM';
    }

    // ─── 2. 6-TIER SIGNAL CLASSIFICATION (with Risk-Off override) ───────────
    const t = signalEngineConfig.thresholds;
    const to = benchmarkContext?.thresholdOverrides;
    const buyCutoff = marketRegime === 'BEARISH' ? (to?.riskOffBuy ?? t.riskOffBuy) : (to?.buy ?? t.buy);
    const strongBuyCutoff =
      marketRegime === 'BEARISH' ? (to?.riskOffStrongBuy ?? t.riskOffStrongBuy) : (to?.strongBuy ?? t.strongBuy);

    let initialSignal: SignalType = 'NEUTRAL';
    if (signalScore >= strongBuyCutoff) {
      initialSignal = 'STRONG_BUY';
    } else if (signalScore >= buyCutoff) {
      initialSignal = 'BUY';
    } else if (signalScore <= t.strongSell) {
      initialSignal = 'STRONG_SELL';
    } else if (signalScore <= t.sell) {
      initialSignal = 'SELL';
    } else if (signalScore <= t.trim) {
      initialSignal = 'TRIM';
    }

    // ─── 3. DIRECTION-AWARE STRUCTURAL TRADE PLAN ────────────────────────────
    const atr = indicators.atr || price * 0.02;
    const direction: 'LONG' | 'SHORT' =
      initialSignal === 'TRIM' || initialSignal === 'SELL' || initialSignal === 'STRONG_SELL'
        ? 'SHORT'
        : 'LONG';

    const tradePlan = computeStructuralTradePlan(
      direction,
      price,
      atr,
      indicators,
      fairValue,
      marketRegime
    );

    // ─── 4. HARD VETOES & RISK CONTROLS ──────────────────────────────────────
    const vetoResult = applyHardVetoes(
      initialSignal,
      signalScore,
      quote,
      indicators,
      marketRegime,
      tradePlan,
      catalystStatus
    );

    const signalType = vetoResult.finalSignal;
    const positionSizePercent = vetoResult.adjustedPositionSizePercent;
    const activeVetoes = vetoResult.activeVetoes;

    // ─── 5. TRANSPARENT EVIDENCE BREAKDOWN ───────────────────────────────────
    const reasons: string[] = [];
    for (const p of allPillars) {
      for (const r of p.reasons) {
        if (!reasons.includes(r)) reasons.push(r);
      }
    }
    for (const vr of vetoResult.vetoReasons) {
      reasons.push(vr);
    }
    if (dataCompletenessPercent < 70) {
      const missingFields = allPillars.flatMap((p) => p.missing);
      if (missingFields.length > 0) {
        reasons.push(`ℹ️ اكتمال البيانات ${dataCompletenessPercent}% (مؤشرات غير متوفرة: ${missingFields.slice(0, 5).join(', ')}).`);
      }
    }
    if (reasons.length === 0) {
      reasons.push(`السهم يتحرك في نطاق تجميعي حول ${price} ج.م.`);
    }

    const fxSensitivity = getStockFxSensitivity(canonicalSectorKey);
    const devaluationPct = Math.max(0, (usdEgpRate - BASE_USD_EGP_RATE) / BASE_USD_EGP_RATE);
    const devaluationAdjustment = Number((1 + fxSensitivity * devaluationPct).toFixed(3));

    // ─── 6. INTRADAY SCALPING ENGINE (15m/60m + PACE RVOL + RISK GATES) ─────
    const evalTime = benchmarkContext?.evaluationTime ?? new Date();
    const intradayResult = computeIntradayRecommendation({
      quote,
      indicators,
      marketRegime,
      sectorLiquidityScore: sectorLiquidity.score,
      sectorContext,
      activeVetoes,
      openingRange: benchmarkContext?.openingRanges?.[stock.symbol.toUpperCase()],
      mainSignalScore: signalScore,
      trendStructureScore: trendStructure.score,
      marketBreadthPercent,
      now: evalTime,
    });

    // ─── 6B. WEEKLY (1 - 4 WEEKS) SWING ENGINE ──────────────────────────────
    const weeklyRec = computeWeeklyRecommendation({
      quote,
      indicators,
      fairValue,
      fairValueConfidence,
      marketRegime,
      benchmarkContext,
      sectorContext,
      volumeLiquidityScore: volumeLiquidity.score,
      sectorLiquidityScore: sectorLiquidity.score,
      activeVetoes,
    });

    // ─── 7. ALIGNED SHORT-TERM & LONG-TERM RECOMMENDATIONS ───────────────────
    let stAction = 'احتفاظ (Hold)';
    let stBadge = 'ترقب';
    let stReason = 'السهم يتداول في مسار عرضي، يُنصح بالاحتفاظ مع الالتزام بوقف الخسارة.';

    if (signalType === 'STRONG_BUY' || signalType === 'BUY') {
      stAction = signalType === 'STRONG_BUY' ? 'شراء وتجميع قوي (Strong Buy)' : 'تجميع فني (Buy/Accumulate)';
      stBadge = marketRegime === 'BEARISH' ? 'إيجابي بحذر' : 'إيجابي';
      stReason = 'توافق إيجابي متعدد العوامل مع نسبة عائد/مخاطرة مقبولة. التزم بنطاق الدخول الآمن ووقف الخسارة.';
    } else if (signalType === 'STRONG_SELL' || signalType === 'SELL') {
      stAction = 'خروج / تخفيف (Sell)';
      stBadge = 'سلبي';
      stReason = 'ضغط بيعي وكسر فني سلبي. يُنصح بحماية رأس المال والالتزام بوقف الخسارة.';
    } else if (signalType === 'TRIM') {
      stAction = 'جني أرباح جزئي (Trim)';
      stBadge = 'مخاطرة';
      stReason = 'بداية ضعف زخم أو تشبع سعري. يُنصح بتخفيف المراكز وجني جزء من الأرباح.';
    } else if (activeVetoes.includes('LOW_LIQUIDITY_VETO') || activeVetoes.includes('INSUFFICIENT_RR')) {
      stAction = 'مراقبة (Vetoed)';
      stBadge = 'حذر';
      stReason = vetoResult.vetoReasons[0] || 'تم تعليق التوصية بسبب ضوابط المخاطر والسيولة.';
    } else if (indicators.sma20 < indicators.sma50 && indicators.rsi < 40) {
      stAction = 'ترقب ارتداد (Watch)';
      stBadge = 'مراقبة';
      stReason = 'السهم في مسار هابط ويقترب من مناطق تشبع بيعي. ننتظر إشارة انعكاس مؤكدة.';
    }

    const shortTermRec = {
      action: stAction,
      badge: stBadge,
      reason: stReason,
      targetPrice: tradePlan.suggestedTarget.target1,
      stopLoss: tradePlan.suggestedStopLoss,
    };

    let ltAction = 'احتفاظ استثماري (Hold)';
    let ltBadge = 'عادل';
    let ltReason = 'السهم يتداول بالقرب من قيمته العادلة الأساسية.';

    if (fairValueConfidence === 'LOW' && fairValueUpsidePercent >= 15) {
      ltAction = 'مراقبة / بيانات غير مكتملة (Watch)';
      ltBadge = 'ثقة منخفضة';
      ltReason = 'تقدير القيمة العادلة يعتمد على نطاق فني وليس أرباحاً مدققة. انتظر بيانات أساسية موثقة.';
    } else if (fairValueUpsidePercent >= 20 && fairValueConfidence !== 'LOW') {
      ltAction = 'استثمار طويل الأجل (Strong Buy)';
      ltBadge = 'فرصة قيمة';
      ltReason = 'السهم يتداول بخصم كبير عن قيمته العادلة الموثقة، يمثل فرصة استثمارية قوية.';
    } else if (fairValueUpsidePercent >= 5 && fairValueConfidence !== 'LOW') {
      ltAction = 'تجميع استثماري (Accumulate)';
      ltBadge = 'أقل من القيمة';
      ltReason = 'السهم يتداول دون قيمته العادلة، يُنصح ببناء مراكز استثمارية تدريجياً.';
    } else if (fairValueUpsidePercent <= -15 && fairValueConfidence !== 'LOW') {
      ltAction = 'تخفيف مراكز (Reduce)';
      ltBadge = 'مبالغة سعرية';
      ltReason = 'السهم يتداول بعلاوة سعرية عالية فوق قيمته العادلة، يُنصح بجني الأرباح.';
    }

    const longTermRec = {
      action: ltAction,
      badge: ltBadge,
      reason: ltReason,
      targetPrice: fairValue,
    };

    // ─── 8. METADATA & OUTPUT ────────────────────────────────────────────────
    const now = new Date();
    const cairoDate = getCairoDateParts(now).dateStr.replace(/-/g, '');
    const signalId = `${stock.symbol.toUpperCase()}_${cairoDate}_${signalType}`;
    const ttlMs = (signalEngineConfig.alertHygiene.signalTtlHours || 24) * 3600 * 1000;
    const expiresAt = new Date(now.getTime() + ttlMs).toISOString();

    const result: StockAnalysisResult = {
      quote: {
        ...quote,
        dividendYield: quote.dividendYield,
        dividendPerShare: quote.dividendPerShare,
      },
      indicators,
      signalType,
      signalScore,
      reasons,
      fairValue,
      fairValueConfidence,
      fairValueUpsidePercent,
      marketRegime,
      suggestedEntry: tradePlan.suggestedEntry,
      suggestedTarget: tradePlan.suggestedTarget,
      suggestedStopLoss: tradePlan.suggestedStopLoss,
      positionSizePercent,
      riskRewardRatio: tradePlan.riskRewardRatio,
      riskRewardToTp2: tradePlan.riskRewardToTp2,
      signalId,
      signalConfidence,
      dataCompletenessPercent,
      pillarBreakdown,
      activeVetoes,
      expiresAt,
      sectorContext,
      fundamentalProvenance: indicators.fundamentalProvenance,
      marketBreadthPercent,
      catalystStatus,
      newsSentimentScore,
      investorFlowScore: investorFlowScore ?? undefined,
      timestamp: now,
      fxSensitivity,
      devaluationAdjustment,
      liquidityCapWarning: vetoResult.liquidityCapWarning,
      intradaySignal: intradayResult.intradaySignal,
      intradayScore: intradayResult.intradayScore,
      intradayReasons: intradayResult.intradayReasons,
      intradayEntry: intradayResult.intradayEntry,
      intradayTarget: intradayResult.intradayTarget,
      intradayStopLoss: intradayResult.intradayStopLoss,
      intradayTp1: intradayResult.intradayTp1,
      intradayTp2: intradayResult.intradayTp2,
      intradayTp3: intradayResult.intradayTp3,
      intradayRvol: intradayResult.intradayRvol,
      intradayRiskReward: intradayResult.intradayRiskReward,
      intradayLateSessionWarning: intradayResult.intradayLateSessionWarning,
      weeklyRec,
      shortTermRec,
      longTermRec,
    };

    this.logSignalHistory(result);
    return result;
  }

  // Compatibility method
  analyzeStock(stock: StockMeta, quote: StockQuote, _candles: any[]): StockAnalysisResult {
    const indicators: TechnicalIndicators = {
      rsi: 50,
      sma20: quote.currentPrice,
      sma50: quote.currentPrice,
      support: stock.defaultSupport || quote.currentPrice * 0.95,
      resistance: stock.defaultResistance || quote.currentPrice * 1.05,
      volumeSpike: false,
      volumeRatio: 1,
    };
    return this.analyzeStockWithIndicators(stock, quote, indicators, quote.currentPrice * 1.1);
  }
}
