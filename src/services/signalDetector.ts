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
  computeInvestorFlowScore,
  computeStructuralTradePlan,
  evaluateCatalystStatus,
  getCairoDateParts,
  resolveCanonicalSector,
  scoreFundamentalValuation,
  scoreMacroContext,
  scoreMomentumAndTiming,
  scoreSectorAndRelativeStrength,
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
    const canonicalSectorKey = resolveCanonicalSector(stock.symbol, stock.nameAr, stock.nameEn, stock.sector);
    const sectorContext = benchmarkContext?.sectors?.[canonicalSectorKey];
    const marketBreadthPercent = benchmarkContext?.marketBreadthAbove50Percent;
    const catalystStatus = evaluateCatalystStatus(stock.symbol);
    const investorFlowScore = computeInvestorFlowScore(stock.symbol, benchmarkContext?.investorFlows);
    const newsSentimentScore = indicators.newsSentimentScore;

    const trendStructure = scoreTrendAndStructure(quote, indicators);
    const momentumTiming = scoreMomentumAndTiming(quote, indicators, trendStructure.score);
    const volumeLiquidity = scoreVolumeAndLiquidity(quote, indicators, investorFlowScore);
    const sectorRelativeStrength = scoreSectorAndRelativeStrength(
      quote,
      indicators,
      benchmarkContext,
      sectorContext
    );
    const fundamentalValuation = scoreFundamentalValuation(
      stock,
      quote,
      indicators,
      fairValue,
      fairValueConfidence
    );
    const macroContext = scoreMacroContext(
      stock,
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
      sectorRelativeStrength,
      fundamentalValuation,
      macroContext,
    };

    const ov = benchmarkContext?.weightOverrides;
    const pillarEntries: Array<{ key: keyof PillarBreakdown; p: typeof trendStructure }> = [
      { key: 'trendStructure', p: trendStructure },
      { key: 'momentumTiming', p: momentumTiming },
      { key: 'volumeLiquidity', p: volumeLiquidity },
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

    const fxSensitivity = getStockFxSensitivity(stock.sector);
    const devaluationPct = Math.max(0, (usdEgpRate - BASE_USD_EGP_RATE) / BASE_USD_EGP_RATE);
    const devaluationAdjustment = Number((1 + fxSensitivity * devaluationPct).toFixed(3));

    // ─── 6. INTRADAY SCALPING ALGORITHM (FIXED PIVOT + DIRECTIONAL VOLUME) ───
    const dayHigh = quote.dayHigh || price;
    const dayLow = quote.dayLow || price;
    const prevClose = quote.previousClose || price;
    const pivotPoint =
      indicators.vwap && indicators.vwap > 0
        ? indicators.vwap
        : indicators.pivotMiddle && indicators.pivotMiddle > 0
        ? indicators.pivotMiddle
        : (dayHigh + dayLow + prevClose) / 3;

    const r1 = indicators.pivotR1 ?? (2 * pivotPoint - dayLow);
    const r2 = indicators.pivotR2 ?? (pivotPoint + (dayHigh - dayLow));
    const r3 = pivotPoint + 2 * (dayHigh - dayLow);
    const s1 = indicators.pivotS1 ?? (2 * pivotPoint - dayHigh);
    const s2 = indicators.pivotS2 ?? (pivotPoint - (dayHigh - dayLow));
    const s3 = pivotPoint - 2 * (dayHigh - dayLow);

    let intradayScore = 0;
    const intradayReasons: string[] = [];

    // Price vs Anchor Pivot/VWAP
    if (price > pivotPoint) {
      intradayScore += 1;
      intradayReasons.push(`السعر يتداول أعلى نقطة الارتكاز/VWAP (${pivotPoint.toFixed(2)}) - إيجابي لحظياً`);
    } else if (price < pivotPoint) {
      intradayScore -= 1;
      intradayReasons.push(`السعر يتداول أسفل نقطة الارتكاز/VWAP (${pivotPoint.toFixed(2)}) - سلبي لحظياً`);
    }

    // Directional Volume Velocity (fixes direction-blind intraday volume!)
    const chg = quote.changePercent || 0;
    if (indicators.volumeSpike) {
      if (chg > 0) {
        intradayScore += 1.5;
        intradayReasons.push(`🔥 سيولة شرائية عالية (${indicators.volumeRatio}x المتوسط)`);
      } else if (chg < 0) {
        intradayScore -= 1.5;
        intradayReasons.push(`🚨 سيولة بيعية عالية (${indicators.volumeRatio}x المتوسط)`);
      }
    } else if (indicators.volumeRatio < 0.5) {
      intradayScore -= 0.5;
      intradayReasons.push(`ضعف في السيولة اللحظية (${indicators.volumeRatio}x المتوسط)`);
    }

    // Momentum (RSI)
    if (indicators.rsi > 55 && indicators.rsi < 70) {
      intradayScore += 0.5;
      intradayReasons.push(`عزم إيجابي متصاعد (RSI: ${indicators.rsi.toFixed(1)})`);
    } else if (indicators.rsi < 30) {
      intradayScore += 0.5;
      intradayReasons.push(`تشبع بيعي - فرصة ارتداد لحظي (RSI: ${indicators.rsi.toFixed(1)})`);
    } else if (indicators.rsi > 75) {
      intradayScore -= 1;
      intradayReasons.push(`تشبع شرائي خطر للمضارب (RSI: ${indicators.rsi.toFixed(1)})`);
    }

    // Trend (MACD)
    if (indicators.macd?.macd !== undefined && indicators.macd?.signal !== undefined) {
      if (indicators.macd.macd > indicators.macd.signal) {
        intradayScore += 0.5;
      } else {
        intradayScore -= 0.5;
      }
    }

    intradayScore = Math.max(-3, Math.min(3, Number(intradayScore.toFixed(2))));

    let intradaySignal: SignalType = 'NEUTRAL';
    if (intradayScore >= 2) intradaySignal = 'STRONG_BUY';
    else if (intradayScore >= 1) intradaySignal = 'BUY';
    else if (intradayScore <= -2) intradaySignal = 'STRONG_SELL';
    else if (intradayScore <= -1) intradaySignal = 'SELL';

    // Block intraday BUY/STRONG_BUY when limit-locked or illiquid
    if (
      (intradaySignal === 'BUY' || intradaySignal === 'STRONG_BUY') &&
      (activeVetoes.includes('EGX_LIMIT_LOCKED') || activeVetoes.includes('LOW_LIQUIDITY_VETO'))
    ) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push('🛑 تم حجب التوصية اللحظية بسبب قيد السيولة أو الحد السعري.');
    }

    const intradayEntry = Number(price.toFixed(2));
    let tp1 = Number(r1.toFixed(2));
    let tp2 = Number(r2.toFixed(2));
    let tp3 = Number(r3.toFixed(2));
    let sl = 0;

    if (intradaySignal === 'SELL' || intradaySignal === 'STRONG_SELL') {
      tp1 = Number(s1.toFixed(2));
      tp2 = Number(s2.toFixed(2));
      tp3 = Number(s3.toFixed(2));
      const rawStop = price < pivotPoint ? pivotPoint : r1;
      const minStop = price * 1.0075;
      const maxStop = price * 1.02;
      sl = Number(Math.max(minStop, Math.min(rawStop, maxStop)).toFixed(2));
    } else {
      const rawStop = price > pivotPoint ? pivotPoint : s1;
      const minStopPrice = price * 0.98;   // max 2.0% loss
      const maxStopPrice = price * 0.9925; // min 0.75% stop distance
      sl = Number(Math.min(maxStopPrice, Math.max(rawStop, minStopPrice)).toFixed(2));
    }

    const intradayStopLoss = sl;
    const intradayTarget = intradaySignal === 'STRONG_BUY' ? tp2 : tp1;

    if (intradayReasons.length === 0) {
      intradayReasons.push(`حركة عرضية وضعف في الزخم اللحظي`);
    }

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
      intradaySignal,
      intradayScore,
      intradayReasons,
      intradayEntry,
      intradayTarget,
      intradayStopLoss,
      intradayTp1: tp1,
      intradayTp2: tp2,
      intradayTp3: tp3,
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
