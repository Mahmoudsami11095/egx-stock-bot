import signalEngineConfig from '../../config/signalEngineConfig.json';
import {
  BenchmarkContext,
  FairValueConfidence,
  MarketRegime,
  SectorContext,
  SignalConfidence,
  SignalType,
  StockQuote,
  TechnicalIndicators,
  WeeklyRecommendation,
} from '../../types/stock';
import { clamp, weightedAverage } from './factors';

export interface WeeklyEngineInput {
  quote: StockQuote;
  indicators: TechnicalIndicators;
  fairValue: number;
  fairValueConfidence: FairValueConfidence;
  marketRegime: MarketRegime;
  benchmarkContext?: BenchmarkContext;
  sectorContext?: SectorContext;
  volumeLiquidityScore: number | null;
  sectorLiquidityScore: number | null;
  activeVetoes: string[];
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function computeExcessW1M(
  stock: { perfW?: number; perf1M?: number },
  bench: { perfW?: number; perf1M?: number }
): number | null {
  const parts: Array<{ score: number | null; weight: number }> = [];
  if (isFiniteNum(stock.perfW) && isFiniteNum(bench.perfW)) {
    parts.push({ score: clamp(((stock.perfW - bench.perfW) / 12) * 100, -100, 100), weight: 0.45 });
  }
  if (isFiniteNum(stock.perf1M) && isFiniteNum(bench.perf1M)) {
    parts.push({ score: clamp(((stock.perf1M - bench.perf1M) / 12) * 100, -100, 100), weight: 0.55 });
  }
  return weightedAverage(parts).score;
}

export function computeWeeklyRecommendation(input: WeeklyEngineInput): WeeklyRecommendation {
  const {
    quote,
    indicators,
    fairValue,
    fairValueConfidence,
    marketRegime,
    benchmarkContext,
    sectorContext,
    volumeLiquidityScore,
    sectorLiquidityScore,
    activeVetoes,
  } = input;

  const wCfg = (signalEngineConfig as any).weekly || {};
  const weights = wCfg.weights || {
    weeklyTrend: 0.30,
    weeklyMomentum: 0.20,
    signalLiquidity: 0.15,
    sectorLiquidity: 0.12,
    weeklyRelativeStrength: 0.15,
    macroValuationGuard: 0.08,
  };
  const thresholds = wCfg.thresholds || {
    strongBuy: 58,
    buy: 25,
    trim: -15,
    sell: -35,
    strongSell: -58,
    riskOffBuy: 40,
    riskOffStrongBuy: 72,
  };
  const minRrTp1: number = wCfg.minRrTp1 ?? 1.8;
  const minRrTp2: number = wCfg.minRrTp2 ?? 2.2;

  const price = quote.currentPrice;
  const reasons: string[] = [];
  const weeklyVetoes: string[] = [];

  // 1. Weekly Trend (30%)
  const e10w = isFiniteNum(indicators.ema10Weekly) ? indicators.ema10Weekly : null;
  const e20w = isFiniteNum(indicators.ema20Weekly) ? indicators.ema20Weekly : null;
  const s50w = isFiniteNum(indicators.sma50Weekly) ? indicators.sma50Weekly : null;

  let maStackScore: number | null = null;
  if (e10w !== null && e20w !== null && s50w !== null) {
    if (price > e10w && e10w > e20w && e20w > s50w) {
      maStackScore = 100;
      reasons.push(`🗓️ ترتيب أسبوعي صاعد مكتمل (Price > EMA10W > EMA20W > SMA50W).`);
    } else if (price < e10w && e10w < e20w && e20w < s50w) {
      maStackScore = -100;
      reasons.push(`🗓️ ترتيب أسبوعي هابط مكتمل (Price < EMA10W < EMA20W < SMA50W).`);
    } else {
      let pts = 0;
      pts += price > e10w ? 35 : -35;
      pts += e10w > e20w ? 35 : -35;
      pts += e20w > s50w ? 30 : -30;
      maStackScore = pts;
      if (pts >= 30) {
        reasons.push(`📈 ميل أسبوعي إيجابي (EMA10W=${e10w.toFixed(2)}, EMA20W=${e20w.toFixed(2)}).`);
      } else if (pts <= -30) {
        reasons.push(`📉 ميل أسبوعي سلبي (EMA10W=${e10w.toFixed(2)}, EMA20W=${e20w.toFixed(2)}).`);
      }
    }
  } else if (e20w !== null && s50w !== null) {
    let pts = 0;
    pts += price > e20w ? 35 : -35;
    pts += price > s50w ? 35 : -35;
    pts += e20w > s50w ? 30 : -30;
    maStackScore = pts;
    reasons.push(
      pts >= 30
        ? `📈 السعر أعلى متوسطات الأسبوعي (EMA20W=${e20w.toFixed(2)}, SMA50W=${s50w.toFixed(2)}).`
        : `📉 السعر دون متوسطات الأسبوعي (EMA20W=${e20w.toFixed(2)}, SMA50W=${s50w.toFixed(2)}).`
    );
  } else if (e20w !== null) {
    maStackScore = price > e20w ? 55 : -55;
  }

  if (maStackScore !== null && isFiniteNum(indicators.adxWeekly) && indicators.adxWeekly < 15) {
    maStackScore = Number((maStackScore * 0.75).toFixed(2));
  }

  let pivotPosScore: number | null = null;
  if (isFiniteNum(indicators.pivotMiddle) && indicators.pivotMiddle > 0) {
    const diffPct = ((price - indicators.pivotMiddle) / indicators.pivotMiddle) * 100;
    pivotPosScore = Number(clamp(diffPct * 12, -80, 80).toFixed(2));
  }

  const weeklyTrend = weightedAverage([
    { score: maStackScore, weight: 0.75 },
    { score: pivotPosScore, weight: 0.25 },
  ]);

  const inWeeklyUptrend = weeklyTrend.score !== null && weeklyTrend.score >= 20;

  // 2. Weekly Momentum (20%)
  let wRsiScore: number | null = null;
  if (isFiniteNum(indicators.rsiWeekly)) {
    const r = indicators.rsiWeekly;
    if (inWeeklyUptrend) {
      if (r >= 42 && r <= 65) {
        wRsiScore = 75;
        reasons.push(`✅ زخم أسبوعي صحي (RSI 1W: ${r.toFixed(1)}).`);
      } else if (r >= 35 && r < 42) {
        wRsiScore = 60;
        reasons.push(`📈 تراجع أسبوعي إيجابي داخل اتجاه صاعد (RSI 1W: ${r.toFixed(1)}).`);
      } else if (r > 76) {
        wRsiScore = -55;
        reasons.push(`⚠️ تشبع شرائي أسبوعي ممتد (RSI 1W: ${r.toFixed(1)}).`);
      } else if (r > 65) {
        wRsiScore = 25;
      } else {
        wRsiScore = 0;
      }
    } else {
      if (r < 32) {
        wRsiScore = 75;
        reasons.push(`🚀 تشبع بيعي أسبوعي (RSI 1W: ${r.toFixed(1)}) — مرشح لارتداد.`);
      } else if (r > 68) {
        wRsiScore = -80;
        reasons.push(`⚠️ RSI أسبوعي مرتفع في اتجاه ضعيف (${r.toFixed(1)}).`);
      } else if (r < 42) {
        wRsiScore = 25;
      } else if (r > 58) {
        wRsiScore = -30;
      } else {
        wRsiScore = 0;
      }
    }
  }

  let wMacdScore: number | null = null;
  if (isFiniteNum(indicators.macdWeekly) && isFiniteNum(indicators.macdSignalWeekly)) {
    const m = indicators.macdWeekly;
    const s = indicators.macdSignalWeekly;
    if (m > s && m > 0) {
      wMacdScore = 85;
      reasons.push(`✨ MACD أسبوعي إيجابي أعلى الصفر.`);
    } else if (m > s) {
      wMacdScore = 50;
      reasons.push(`📈 تقاطع MACD أسبوعي إيجابي.`);
    } else if (m < s && m < 0) {
      wMacdScore = -85;
      reasons.push(`🔻 MACD أسبوعي سلبي أسفل الصفر.`);
    } else if (m < s) {
      wMacdScore = -45;
      reasons.push(`📉 تقاطع MACD أسبوعي سلبي.`);
    } else {
      wMacdScore = 0;
    }
  } else if (isFiniteNum(indicators.macd?.macd) && isFiniteNum(indicators.macd?.signal)) {
    const m = indicators.macd!.macd!;
    const s = indicators.macd!.signal!;
    wMacdScore = m > s ? (m > 0 ? 52 : 30) : m < s ? (m < 0 ? -52 : -30) : 0;
  }

  const weeklyMomentum = weightedAverage([
    { score: wRsiScore, weight: 0.55 },
    { score: wMacdScore, weight: 0.45 },
  ]);

  // 3 & 4. Signal & Sector Liquidity (15% / 12%)
  const sigLiqScore = isFiniteNum(volumeLiquidityScore) ? clamp(volumeLiquidityScore, -100, 100) : null;
  const secLiqScore = isFiniteNum(sectorLiquidityScore) ? clamp(sectorLiquidityScore, -100, 100) : null;
  if (sigLiqScore !== null && sigLiqScore >= 30) {
    reasons.push(`💰 سيولة السهم داعمة للتجميع الأسبوعي (+${sigLiqScore.toFixed(0)}).`);
  }
  if (secLiqScore !== null && secLiqScore >= 30) {
    reasons.push(`💧 سيولة القطاع داعمة للحركة الأسبوعية (+${secLiqScore.toFixed(0)}).`);
  } else if (secLiqScore !== null && secLiqScore <= -30) {
    reasons.push(`⚠️ ضغط خروج سيولة على القطاع (${secLiqScore.toFixed(0)}).`);
  }

  // 5. Weekly Relative Strength & Sector Phase (15%)
  const hasStockPerf = isFiniteNum(indicators.perfW) || isFiniteNum(indicators.perf1M);
  let rsScore: number | null = null;
  if (hasStockPerf && benchmarkContext) {
    const e30 = benchmarkContext.egx30 ? computeExcessW1M(indicators, benchmarkContext.egx30) : null;
    const e70 = benchmarkContext.egx70 ? computeExcessW1M(indicators, benchmarkContext.egx70) : null;
    rsScore = weightedAverage([
      { score: e30, weight: 0.70 },
      { score: e70, weight: 0.30 },
    ]).score;
    if (rsScore !== null && rsScore >= 25) {
      reasons.push(`💪 تفوق نسبي أسبوعي/شهري على مؤشر السوق.`);
    } else if (rsScore !== null && rsScore <= -25) {
      reasons.push(`📉 أداء نسبي أسبوعي/شهري أضعف من السوق.`);
    }
  }

  let phaseBreadthScore: number | null = null;
  if (sectorContext) {
    const phaseVal =
      sectorContext.rotationPhase === 'ACCUMULATION'
        ? 75
        : sectorContext.rotationPhase === 'MARKUP'
        ? 60
        : sectorContext.rotationPhase === 'DISTRIBUTION'
        ? -65
        : 0;
    const breadthVal = clamp((sectorContext.breadthAboveEma50Percent - 50) * 2, -100, 100);
    phaseBreadthScore = Number((0.60 * phaseVal + 0.40 * breadthVal).toFixed(2));
  }

  const weeklyRs = weightedAverage([
    { score: rsScore, weight: 0.65 },
    { score: phaseBreadthScore, weight: 0.35 },
  ]);

  // 6. Macro & Valuation Guard (8%)
  const regimeScore =
    marketRegime === 'BULLISH' ? 65 : marketRegime === 'NEUTRAL' ? 0 : marketRegime === 'BEARISH' ? -70 : null;

  let valGuardScore: number | null = null;
  if (isFiniteNum(fairValue) && fairValue > 0 && price > 0) {
    const upside = ((fairValue - price) / price) * 100;
    const confMult = fairValueConfidence === 'HIGH' ? 1.0 : fairValueConfidence === 'MEDIUM' ? 0.75 : 0.35;
    let raw = 0;
    if (upside >= 20) raw = 60;
    else if (upside >= 10) raw = 30;
    else if (upside <= -25) raw = -80;
    else if (upside <= -15) raw = -45;
    valGuardScore = Number((raw * confMult).toFixed(2));
  }

  const macroVal = weightedAverage([
    { score: regimeScore, weight: 0.55 },
    { score: valGuardScore, weight: 0.45 },
  ]);

  // Composite Score & Completeness
  const components = [
    { score: weeklyTrend.score, weight: weights.weeklyTrend, completeness: weeklyTrend.completeness },
    { score: weeklyMomentum.score, weight: weights.weeklyMomentum, completeness: weeklyMomentum.completeness },
    { score: sigLiqScore, weight: weights.signalLiquidity, completeness: sigLiqScore !== null ? 1 : 0 },
    { score: secLiqScore, weight: weights.sectorLiquidity, completeness: secLiqScore !== null ? 1 : 0 },
    { score: weeklyRs.score, weight: weights.weeklyRelativeStrength, completeness: weeklyRs.completeness },
    { score: macroVal.score, weight: weights.macroValuationGuard, completeness: macroVal.completeness },
  ];

  const composite = weightedAverage(components.map((c) => ({ score: c.score, weight: c.weight })));
  const score = composite.score !== null ? Number(composite.score.toFixed(2)) : 0;

  const totalW = components.reduce((acc, c) => acc + c.weight, 0);
  const weightedComp = components.reduce((acc, c) => acc + c.weight * c.completeness, 0);
  const completenessPct = Math.round((weightedComp / (totalW || 1)) * 100);

  const activeNonNeutral = components.filter((c) => c.score !== null && Math.abs(c.score) >= 10);
  const sign = score >= 0 ? 1 : -1;
  const agreeing = activeNonNeutral.filter((c) => (c.score! >= 0 ? 1 : -1) === sign).length;
  const agreeRatio = activeNonNeutral.length > 0 ? agreeing / activeNonNeutral.length : 0;

  let confidence: SignalConfidence = 'LOW';
  if (completenessPct >= 70 && agreeRatio >= 0.7) confidence = 'HIGH';
  else if (completenessPct >= 45 && agreeRatio >= 0.5) confidence = 'MEDIUM';

  // Classification (Risk-Off aware)
  const buyCutoff = marketRegime === 'BEARISH' ? thresholds.riskOffBuy : thresholds.buy;
  const strongBuyCutoff = marketRegime === 'BEARISH' ? thresholds.riskOffStrongBuy : thresholds.strongBuy;

  let signal: SignalType = 'NEUTRAL';
  if (score >= strongBuyCutoff) signal = 'STRONG_BUY';
  else if (score >= buyCutoff) signal = 'BUY';
  else if (score <= thresholds.strongSell) signal = 'STRONG_SELL';
  else if (score <= thresholds.sell) signal = 'SELL';
  else if (score <= thresholds.trim) signal = 'TRIM';

  // Weekly Trade Plan (1 - 4 Weeks)
  const safePrice = isFiniteNum(price) && price > 0 ? price : 1;
  const wAtr =
    isFiniteNum(indicators.atrWeekly) && indicators.atrWeekly > 0
      ? indicators.atrWeekly
      : isFiniteNum(indicators.atr) && indicators.atr > 0
      ? indicators.atr * 2.2
      : safePrice * 0.045;

  const isShortSide = signal === 'TRIM' || signal === 'SELL' || signal === 'STRONG_SELL';
  let entryMin = 0;
  let entryMax = 0;
  let stopLoss = 0;
  let target1 = 0;
  let target2 = 0;
  let risk = safePrice * 0.01;

  if (isShortSide) {
    entryMin = round2(Math.max(0.01, safePrice - 0.2 * wAtr));
    entryMax = round2(safePrice + 0.35 * wAtr);

    let rawStop = safePrice + 1.25 * wAtr;
    const resCandidates = [e20w, indicators.pivotR1].filter(
      (v): v is number => isFiniteNum(v) && v > safePrice && v - safePrice >= 0.6 * wAtr && v - safePrice <= 2.0 * wAtr
    );
    if (resCandidates.length > 0) {
      rawStop = Math.min(...resCandidates) + 0.25 * wAtr;
    }
    stopLoss = round2(clamp(rawStop, safePrice * 1.03, safePrice * 1.14));
    risk = Math.max(safePrice * 0.01, stopLoss - safePrice);

    const supCand = isFiniteNum(indicators.pivotS1) && indicators.pivotS1 < safePrice ? indicators.pivotS1 : null;
    target1 =
      supCand !== null && safePrice - supCand >= 1.4 * risk && safePrice - supCand <= 3.5 * risk
        ? round2(Math.max(0.01, supCand))
        : round2(Math.max(0.01, safePrice - 2.0 * risk));

    const tp2Pool = [safePrice - 3.2 * risk, target1 - 0.8 * risk];
    if (isFiniteNum(indicators.pivotS2) && indicators.pivotS2 < target1 && indicators.pivotS2 > 0) {
      tp2Pool.push(indicators.pivotS2);
    }
    target2 = round2(Math.max(0.01, Math.min(...tp2Pool)));
  } else {
    entryMin = round2(Math.max(0.01, safePrice - 0.35 * wAtr));
    entryMax = round2(safePrice + 0.2 * wAtr);

    let rawStop = safePrice - 1.25 * wAtr;
    const supCandidates = [e20w, indicators.pivotS1].filter(
      (v): v is number => isFiniteNum(v) && v < safePrice && safePrice - v >= 0.6 * wAtr && safePrice - v <= 2.0 * wAtr
    );
    if (supCandidates.length > 0) {
      rawStop = Math.max(...supCandidates) - 0.25 * wAtr;
    }
    stopLoss = round2(Math.max(0.01, clamp(rawStop, safePrice * 0.86, safePrice * 0.97)));
    risk = Math.max(safePrice * 0.01, safePrice - stopLoss);

    const r1 = isFiniteNum(indicators.pivotR1) && indicators.pivotR1 > safePrice ? indicators.pivotR1 : null;
    target1 =
      r1 !== null && r1 - safePrice >= 1.4 * risk && r1 - safePrice <= 3.5 * risk
        ? round2(r1)
        : round2(safePrice + 2.0 * risk);

    const tp2Pool = [target1 + 0.8 * risk, safePrice + 3.2 * risk];
    if (isFiniteNum(indicators.pivotR2) && indicators.pivotR2 > target1 && indicators.pivotR2 <= safePrice * 1.8) {
      tp2Pool.push(indicators.pivotR2);
    }
    if (isFiniteNum(fairValue) && fairValue > target1 && fairValue <= safePrice * 1.8) {
      tp2Pool.push(fairValue);
    }
    target2 = round2(Math.max(...tp2Pool));
  }

  const riskRewardRatio = Number(Math.max(0, Math.abs(target1 - safePrice) / risk).toFixed(2));
  const riskRewardToTp2 = Number(Math.max(0, Math.abs(target2 - safePrice) / risk).toFixed(2));

  // Weekly Risk Vetoes
  if (signal === 'BUY' || signal === 'STRONG_BUY') {
    if (
      activeVetoes.includes('LOW_LIQUIDITY_VETO') ||
      activeVetoes.includes('SUSPENDED_VETO') ||
      activeVetoes.includes('EGX_LIMIT_LOCKED')
    ) {
      const matched = activeVetoes.filter((v) =>
        v === 'LOW_LIQUIDITY_VETO' || v === 'SUSPENDED_VETO' || v === 'EGX_LIMIT_LOCKED'
      );
      weeklyVetoes.push(...matched);
      signal = 'NEUTRAL';
      reasons.push(`🛑 تم تعليق التوصية الأسبوعية بسبب ضوابط المخاطر (${matched.join(', ')}).`);
    } else if (riskRewardRatio < minRrTp1 && riskRewardToTp2 < minRrTp2) {
      weeklyVetoes.push('WEEKLY_INSUFFICIENT_RR');
      signal = 'NEUTRAL';
      reasons.push(
        `🛑 عائد/مخاطرة أسبوعي غير كافٍ (TP1=${riskRewardRatio}, TP2=${riskRewardToTp2}) — تم خفض الإشارة لمراقبة.`
      );
    } else if (
      signal === 'STRONG_BUY' &&
      (activeVetoes.includes('MEDIUM_LOW_LIQUIDITY') || activeVetoes.includes('CATALYST_BLACKOUT'))
    ) {
      const matched = activeVetoes.filter((v) =>
        v === 'MEDIUM_LOW_LIQUIDITY' || v === 'CATALYST_BLACKOUT'
      );
      weeklyVetoes.push(...matched);
      signal = 'BUY';
    }
  }
  if (marketRegime === 'BEARISH') {
    weeklyVetoes.push('RISK_OFF_REGIME_CAP');
  }

  // Arabic Action & Badge
  let action = 'انتظار ومراقبة (Weekly Hold)';
  let badge = 'مراقبة';
  if (signal === 'STRONG_BUY') {
    action = 'شراء أسبوعي قوي (Weekly Strong Buy)';
    badge = marketRegime === 'BEARISH' ? 'إيجابي بحذر' : 'زخم أسبوعي قوي';
  } else if (signal === 'BUY') {
    action = 'تجميع أسبوعي (Weekly Buy)';
    badge = marketRegime === 'BEARISH' ? 'إيجابي بحذر' : 'تجميع 1-4 أسابيع';
  } else if (signal === 'TRIM') {
    action = 'تخفيف أسبوعي جزئي (Weekly Trim)';
    badge = 'جني أرباح';
  } else if (signal === 'SELL' || signal === 'STRONG_SELL') {
    action = 'خروج أسبوعي (Weekly Sell)';
    badge = 'ضغط أسبوعي';
  }

  if (reasons.length === 0) {
    reasons.push(`السهم في نطاق عرضي على الفاصل الأسبوعي حول ${safePrice.toFixed(2)} ج.م.`);
  }

  return {
    signal,
    score,
    confidence,
    action,
    badge,
    horizonLabel: '1 - 4 أسابيع',
    entryZone: { min: entryMin, max: entryMax },
    target1,
    target2,
    stopLoss,
    riskRewardRatio,
    riskRewardToTp2,
    reasons,
    activeVetoes: weeklyVetoes,
  };
}
