import signalEngineConfig from '../../config/signalEngineConfig.json';
import { CatalystStatus, MarketRegime, SignalType, StockQuote, TechnicalIndicators } from '../../types/stock';
import { clamp } from './factors';

export interface TradePlanResult {
  suggestedEntry: { min: number; max: number };
  suggestedTarget: { target1: number; target2: number; target3: number };
  suggestedStopLoss: number;
  positionSizePercent: number;
  riskRewardRatio: number;
  riskRewardToTp2: number;
}

export interface VetoResult {
  finalSignal: SignalType;
  adjustedPositionSizePercent: number;
  activeVetoes: string[];
  vetoReasons: string[];
  liquidityCapWarning?: string;
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

function isFinitePos(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

export function computeStructuralTradePlan(
  direction: 'LONG' | 'SHORT',
  price: number,
  atr: number,
  indicators: TechnicalIndicators,
  fairValue: number,
  marketRegime: MarketRegime
): TradePlanResult {
  const safePrice = isFinitePos(price) ? price : 1;
  const safeAtr = isFinitePos(atr) ? atr : safePrice * 0.02;

  const maxPos =
    marketRegime === 'BEARISH'
      ? signalEngineConfig.sizing.riskOffMaxPositionPercent
      : marketRegime === 'BULLISH'
      ? signalEngineConfig.sizing.maxPositionPercent
      : signalEngineConfig.sizing.neutralMaxPositionPercent;

  const riskBudgetPct = signalEngineConfig.sizing.riskPerTradePercent;

  if (direction === 'SHORT') {
    const entryMin = round2(Math.max(0.01, safePrice - 0.25 * safeAtr));
    const entryMax = round2(safePrice + 0.35 * safeAtr);

    // Stop loss above resistance when within 0.8..2.5 ATR above price
    let rawStop = safePrice + 1.5 * safeAtr;
    if (isFinitePos(indicators.resistance) && indicators.resistance > safePrice) {
      const dist = indicators.resistance - safePrice;
      if (dist >= 0.8 * safeAtr && dist <= 2.5 * safeAtr) {
        rawStop = indicators.resistance + 0.35 * safeAtr;
      }
    }
    const minStop = safePrice + Math.max(safePrice * 0.015, 0.01);
    const maxStop = safePrice * 1.10;
    const stopLoss = round2(clamp(rawStop, minStop, maxStop));
    const riskPerShare = Math.max(safePrice * 0.005, stopLoss - safePrice);

    let tp1 = Math.max(0.01, safePrice - 2.0 * riskPerShare);
    if (isFinitePos(indicators.support) && indicators.support < safePrice) {
      const supDist = safePrice - indicators.support;
      if (supDist >= 1.2 * riskPerShare && supDist <= 3.5 * riskPerShare) {
        tp1 = indicators.support;
      }
    }
    tp1 = round2(Math.max(0.01, tp1));

    const fvCandidate = isFinitePos(fairValue) && fairValue < tp1 ? fairValue : safePrice - 3.0 * riskPerShare;
    const tp2Raw = Math.min(tp1 - 0.5 * riskPerShare, fvCandidate);
    const tp2 = round2(Math.max(0.01, tp2Raw));
    const tp3 = round2(Math.max(0.01, tp2 - 1.0 * riskPerShare));

    const rr1 = Number(Math.max(0, (safePrice - tp1) / riskPerShare).toFixed(2));
    const rr2 = Number(Math.max(0, (safePrice - tp2) / riskPerShare).toFixed(2));
    const riskFraction = Math.max(riskPerShare / safePrice, 0.005);
    const posSize = round2(clamp(riskBudgetPct / riskFraction, 1, maxPos));

    return {
      suggestedEntry: { min: entryMin, max: entryMax },
      suggestedTarget: { target1: tp1, target2: tp2, target3: tp3 },
      suggestedStopLoss: stopLoss,
      positionSizePercent: posSize,
      riskRewardRatio: rr1,
      riskRewardToTp2: rr2,
    };
  }

  // LONG trade plan
  const entryMin = round2(Math.max(0.01, safePrice - 0.35 * safeAtr));
  const entryMax = round2(safePrice + 0.25 * safeAtr);

  // Structural stop loss below support when within 0.8..2.5 ATR below price
  let rawStop = safePrice - 1.5 * safeAtr;
  if (isFinitePos(indicators.support) && indicators.support < safePrice) {
    const dist = safePrice - indicators.support;
    if (dist >= 0.8 * safeAtr && dist <= 2.5 * safeAtr) {
      rawStop = indicators.support - 0.35 * safeAtr;
    }
  }
  const minStopDist = Math.max(safePrice * 0.015, 0.01);
  const maxStopDist = safePrice * 0.10;
  const stopLoss = round2(Math.max(0.01, clamp(rawStop, safePrice - maxStopDist, safePrice - minStopDist)));
  const riskPerShare = Math.max(safePrice * 0.005, safePrice - stopLoss);

  // Realistic TP1: honor nearby resistance ceiling so R:R gate catches choked upside
  let tp1 = safePrice + 2.0 * riskPerShare;
  if (isFinitePos(indicators.resistance) && indicators.resistance > safePrice) {
    const resDist = indicators.resistance - safePrice;
    if (resDist <= 3.5 * riskPerShare) {
      tp1 = indicators.resistance;
    }
  }
  tp1 = round2(tp1);

  const structuralTp2: number[] = [];
  if (isFinitePos(indicators.pivotR2) && indicators.pivotR2 > tp1 && indicators.pivotR2 <= safePrice * 1.8) {
    structuralTp2.push(indicators.pivotR2);
  }
  if (isFinitePos(fairValue) && fairValue > safePrice && fairValue <= safePrice * 2.0) {
    structuralTp2.push(fairValue);
  }
  const tp2 = structuralTp2.length > 0
    ? round2(Math.max(tp1, ...structuralTp2))
    : round2(Math.max(tp1 + 0.5 * riskPerShare, safePrice + 3.0 * riskPerShare));
  const tp3 = round2(Math.max(tp2 + 1.0 * riskPerShare, safePrice + 4.5 * riskPerShare));

  const rr1 = Number(Math.max(0, (tp1 - safePrice) / riskPerShare).toFixed(2));
  const rr2 = Number(Math.max(0, (tp2 - safePrice) / riskPerShare).toFixed(2));
  const riskFraction = Math.max(riskPerShare / safePrice, 0.005);
  const posSize = round2(clamp(riskBudgetPct / riskFraction, 1, maxPos));

  return {
    suggestedEntry: { min: entryMin, max: entryMax },
    suggestedTarget: { target1: tp1, target2: tp2, target3: tp3 },
    suggestedStopLoss: stopLoss,
    positionSizePercent: posSize,
    riskRewardRatio: rr1,
    riskRewardToTp2: rr2,
  };
}

export function applyHardVetoes(
  initialSignal: SignalType,
  _compositeScore: number,
  quote: StockQuote,
  indicators: TechnicalIndicators,
  marketRegime: MarketRegime,
  tradePlan: TradePlanResult,
  catalystStatus?: CatalystStatus
): VetoResult {
  const activeVetoes: string[] = [];
  const vetoReasons: string[] = [];
  let finalSignal: SignalType = initialSignal;
  let posSize = tradePlan.positionSizePercent;
  let liquidityCapWarning: string | undefined;

  const price = quote.currentPrice;
  const isBullish = (s: SignalType) => s === 'BUY' || s === 'STRONG_BUY';

  // 1. Invalid / stale data check
  if (
    !isFinitePos(price) ||
    !Number.isFinite(indicators.rsi) ||
    !Number.isFinite(indicators.sma20) ||
    !Number.isFinite(indicators.sma50)
  ) {
    activeVetoes.push('INVALID_OR_STALE_DATA');
    vetoReasons.push('🛑 بيانات السعر أو المؤشرات الأساسية غير مكتملة أو غير صالحة.');
    return {
      finalSignal: 'NEUTRAL',
      adjustedPositionSizePercent: 0,
      activeVetoes,
      vetoReasons,
    };
  }

  // 2. Liquidity filter (ADV in EGP)
  const adv = (quote.avgVolume || 0) * price;
  if (adv < signalEngineConfig.vetoes.hardMinAdvEgp) {
    activeVetoes.push('LOW_LIQUIDITY_VETO');
    liquidityCapWarning = `🛑 حظر سيولة منخفضة جداً: متوسط التداول اليومي (${(adv / 1000).toFixed(0)} ألف ج.م < 250 ألف ج.م).`;
    if (isBullish(finalSignal)) {
      finalSignal = 'NEUTRAL';
      vetoReasons.push(`🛑 تم حظر إشارة الشراء بسبب ضعف السيولة (${(adv / 1000).toFixed(0)} ألف ج.م).`);
    }
    posSize = 0;
  } else if (adv < signalEngineConfig.vetoes.softMinAdvEgp) {
    activeVetoes.push('MEDIUM_LOW_LIQUIDITY');
    liquidityCapWarning = `⚠️ سيولة متوسطة-منخفضة: متوسط التداول اليومي (${(adv / 1000).toFixed(0)} ألف ج.م). تم تقليل حجم المركز وتقييد الشراء القوي.`;
    if (finalSignal === 'STRONG_BUY') {
      finalSignal = 'BUY';
      vetoReasons.push(`⚠️ خفض الإشارة من STRONG_BUY إلى BUY بسبب السيولة المتوسطة-المنخفضة.`);
    }
    posSize = Math.min(posSize, signalEngineConfig.sizing.softVetoMaxPositionPercent);
  }

  // 3. EGX Limit-Lock / Circuit Breaker detection
  const absChg = Math.abs(quote.changePercent || 0);
  const tol = price * (signalEngineConfig.vetoes.limitPinTolerancePercent / 100);
  const dayHigh = isFinitePos(quote.dayHigh) ? quote.dayHigh : price;
  const dayLow = isFinitePos(quote.dayLow) ? quote.dayLow : price;
  const pinnedExtreme =
    dayHigh === dayLow ||
    (quote.changePercent > 0 && Math.abs(dayHigh - price) <= tol) ||
    (quote.changePercent < 0 && Math.abs(price - dayLow) <= tol);

  if (absChg >= signalEngineConfig.vetoes.limitLockPercent && pinnedExtreme) {
    activeVetoes.push('EGX_LIMIT_LOCKED');
    if (isBullish(finalSignal)) {
      finalSignal = 'NEUTRAL';
    }
    vetoReasons.push(`🛑 السهم مقيد على الحد السعري (Limit Lock: ${quote.changePercent.toFixed(2)}%) — تم حظر الدخول.`);
  }

  // 4. Abnormal Volatility (ATR spike)
  const atrPct = isFinitePos(indicators.atr) ? (indicators.atr / price) * 100 : 0;
  if (atrPct > signalEngineConfig.vetoes.maxAtrPercent) {
    activeVetoes.push('ABNORMAL_VOLATILITY');
    if (finalSignal === 'STRONG_BUY') {
      finalSignal = 'BUY';
    }
    posSize = Math.min(posSize, signalEngineConfig.sizing.softVetoMaxPositionPercent);
    vetoReasons.push(`⚠️ تذبذب مرتفع جداً (ATR = ${atrPct.toFixed(1)}% من السعر) — تم تقليل المخاطرة.`);
  }

  // 5. Extreme Opening Gap
  if (isFinitePos(indicators.openPrice) && isFinitePos(quote.previousClose)) {
    const gapPct = Math.abs((indicators.openPrice - quote.previousClose) / quote.previousClose) * 100;
    if (gapPct > signalEngineConfig.vetoes.maxGapPercent) {
      activeVetoes.push('EXTREME_GAP');
      if (finalSignal === 'STRONG_BUY') {
        finalSignal = 'BUY';
      }
      vetoReasons.push(`⚠️ فجوة سعرية افتتاحية كبيرة (${gapPct.toFixed(1)}%) — لا تطارد السعر.`);
    }
  }

  // 6. Minimum Risk-to-Reward check (on BUY/STRONG_BUY)
  if (
    isBullish(finalSignal) &&
    tradePlan.riskRewardRatio < signalEngineConfig.vetoes.minRrTp1 &&
    tradePlan.riskRewardToTp2 < signalEngineConfig.vetoes.minRrTp2
  ) {
    activeVetoes.push('INSUFFICIENT_RR');
    finalSignal = 'NEUTRAL';
    vetoReasons.push(
      `🛑 نسبة عائد/مخاطرة غير كافية (TP1=${tradePlan.riskRewardRatio}, TP2=${tradePlan.riskRewardToTp2}) — تم خفض الإشارة لمراقبة.`
    );
  }

  // 7. Risk-Off Regime Cap
  if (marketRegime === 'BEARISH') {
    activeVetoes.push('RISK_OFF_REGIME_CAP');
    posSize = Math.min(posSize, signalEngineConfig.sizing.riskOffMaxPositionPercent);
  }

  // 8. Suspended Trading Veto (Hard Block)
  if (catalystStatus?.isSuspended) {
    activeVetoes.push('SUSPENDED_VETO');
    finalSignal = 'NEUTRAL';
    posSize = 0;
    vetoReasons.push('🛑 السهم موقوف عن التداول حالياً — تم حظر الإشارة والمراكز.');
  }

  // 9. Catalyst Blackout Window (Soft Cap: Earnings / Ex-Dividend / Rights Issue / Split)
  if (catalystStatus?.inBlackoutWindow) {
    activeVetoes.push('CATALYST_BLACKOUT');
    if (finalSignal === 'STRONG_BUY') {
      finalSignal = 'BUY';
    }
    posSize = Math.min(posSize, signalEngineConfig.sizing.softVetoMaxPositionPercent);
    const evDesc = catalystStatus.activeEvents[0]?.description || 'حدث جوهري قريب';
    vetoReasons.push(`⚠️ فترة حظر حدث جوهري (${evDesc}) — تم تقليل حجم المركز وتقييد الشراء القوي.`);
  }

  return {
    finalSignal,
    adjustedPositionSizePercent: round2(posSize),
    activeVetoes,
    vetoReasons,
    liquidityCapWarning,
  };
}
