import signalEngineConfig from '../../config/signalEngineConfig.json';
import {
  MarketRegime,
  SectorContext,
  SignalType,
  StockQuote,
  TechnicalIndicators,
} from '../../types/stock';
import {
  getEgxSessionProgress,
  isEgxLateSessionCutoff,
  isEgxMarketOpen,
  isEgxOpeningCooldown,
} from './egxCalendar';
import { clamp } from './factors';

export interface IntradayEngineInput {
  quote: StockQuote;
  indicators: TechnicalIndicators;
  marketRegime: MarketRegime;
  sectorLiquidityScore: number | null;
  sectorContext?: SectorContext;
  activeVetoes: string[];
  openingRange?: { high: number; low: number };
  mainSignalScore?: number;
  trendStructureScore?: number | null;
  marketBreadthPercent?: number;
  now?: Date;
}

export interface IntradayRecommendationResult {
  intradaySignal: SignalType;
  intradayScore: number;
  intradayReasons: string[];
  intradayEntry: number;
  intradayTarget: number;
  intradayStopLoss: number;
  intradayTp1: number;
  intradayTp2: number;
  intradayTp3: number;
  intradayRvol: number;
  intradayRiskReward: number;
  intradayLateSessionWarning: boolean;
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function round2(n: number): number {
  return Number(n.toFixed(2));
}

export function computeIntradayRecommendation(
  input: IntradayEngineInput
): IntradayRecommendationResult {
  const {
    quote,
    indicators,
    marketRegime,
    sectorLiquidityScore,
    sectorContext,
    activeVetoes,
    openingRange,
    mainSignalScore,
    trendStructureScore,
    marketBreadthPercent,
    now = new Date(),
  } = input;

  const cfg = (signalEngineConfig as any).intraday || {};
  const secLiqWeight: number = cfg.sectorLiquidityWeight ?? 0.75;
  const buyCutoffCfg: number = cfg.buyCutoff ?? 2.0;
  const strongBuyCutoffCfg: number = cfg.strongBuyCutoff ?? 2.5;
  const riskOffBuyCutoff: number = cfg.riskOffBuyCutoff ?? 2.5;
  const riskOffStrongBuyCutoff: number = cfg.riskOffStrongBuyCutoff ?? 2.8;
  const minIntradayRvol: number = cfg.minIntradayRvol ?? 1.3;
  const minHigherTimeframeScore: number = cfg.minHigherTimeframeScore ?? 10;
  const maxChaseAboveVwapPct: number = cfg.maxChaseAboveVwapPercent ?? 2.0;
  const maxDailyChangeChasePct: number = cfg.maxDailyChangeChasePercent ?? 4.0;
  const minStopPct: number = cfg.minStopPercent ?? 1.5;
  const maxStopPct: number = cfg.maxStopPercent ?? 2.5;
  const minPriceEgp: number = cfg.minPriceEgp ?? 2.0;
  const minAdvEgp: number = cfg.minAdvEgp ?? 2_000_000;
  const minRr: number = cfg.minRr ?? 1.5;
  const minRrTp2: number = cfg.minRrTp2 ?? 2.0;
  const minTrendStructureScore: number = cfg.minTrendStructureScore ?? 10;
  const minDailyRsiForBuy: number = cfg.minDailyRsiForBuy ?? 45;
  const maxRsi15mForBuy: number = cfg.maxRsi15mForBuy ?? 72;
  const overheadMaBufferPct: number = cfg.overheadMaBufferPercent ?? 1.5;
  const riskOffMarketBreadthPct: number = cfg.riskOffMarketBreadthPercent ?? 35;
  const blockDistSectorBreadthPct: number = cfg.blockDistributionSectorBreadthPercent ?? 30;
  const maxDailyAtrPctForBuy: number = cfg.maxDailyAtrPercentForBuy ?? 3.2;
  const minStopAtrMultiple: number = cfg.minStopAtrMultiple ?? 0.85;
  const openingCooldownMinutes: number = cfg.openingCooldownMinutes ?? 45;
  const closeFullAtTp1: boolean = cfg.closeFullAtTp1 ?? true;

  const price = quote.currentPrice;
  const dayHigh = quote.dayHigh || price;
  const dayLow = quote.dayLow || price;
  const prevClose = quote.previousClose || price;

  // 1. Pace-adjusted RVOL (accounts for elapsed EGX session time)
  const sessionProgress = getEgxSessionProgress(now);
  const rawRvol = isFiniteNum(indicators.volumeRatio) ? indicators.volumeRatio : 1;
  const intradayRvol = Number((rawRvol / sessionProgress).toFixed(2));
  const paceVolumeSpike = intradayRvol >= 1.5;

  // 2. Session Pivot & Anchor (±1.0)
  const sessionPivot = (dayHigh + dayLow + prevClose) / 3;
  const anchor = indicators.vwap && indicators.vwap > 0 ? indicators.vwap : sessionPivot;
  const anchorLabel = indicators.vwap && indicators.vwap > 0 ? 'VWAP' : 'نقطة ارتكاز الجلسة';

  let intradayScore = 0;
  const intradayReasons: string[] = [];

  if (price > anchor) {
    intradayScore += 1.0;
    intradayReasons.push(`السعر يتداول أعلى ${anchorLabel} (${anchor.toFixed(2)}) - إيجابي لحظياً`);
  } else if (price < anchor) {
    intradayScore -= 1.0;
    intradayReasons.push(`السعر يتداول أسفل ${anchorLabel} (${anchor.toFixed(2)}) - سلبي لحظياً`);
  }

  // 3. Intraday 15m/60m EMA Alignment (±0.5 when available)
  if (isFiniteNum(indicators.ema20_15m) && isFiniteNum(indicators.ema20_60m)) {
    if (price > indicators.ema20_15m && indicators.ema20_15m >= indicators.ema20_60m) {
      intradayScore += 0.5;
      intradayReasons.push('📈 توافق اتجاه لحظي صاعد (15m/60m EMA20)');
    } else if (price < indicators.ema20_15m && indicators.ema20_15m <= indicators.ema20_60m) {
      intradayScore -= 0.5;
      intradayReasons.push('📉 توافق اتجاه لحظي هابط (15m/60m EMA20)');
    }
  } else if (isFiniteNum(indicators.ema20_15m)) {
    if (price > indicators.ema20_15m) intradayScore += 0.25;
    else if (price < indicators.ema20_15m) intradayScore -= 0.25;
  }

  // 4. Directional Pace-Adjusted Volume (±1.5 / -0.5)
  const chg = quote.changePercent || 0;
  if (paceVolumeSpike) {
    if (chg > 0) {
      intradayScore += 1.5;
      intradayReasons.push(`🔥 سيولة شرائية لحظية عالية (${intradayRvol}x الوتيرة اليومية)`);
    } else if (chg < 0) {
      intradayScore -= 1.5;
      intradayReasons.push(`🚨 سيولة بيعية لحظية عالية (${intradayRvol}x الوتيرة اليومية)`);
    }
  } else if (intradayRvol < 0.5) {
    intradayScore -= 0.5;
    intradayReasons.push(`ضعف في السيولة اللحظية (${intradayRvol}x الوتيرة اليومية)`);
  }

  // 4B. Opening Range Breakout (ORB) confirmation (±0.5)
  if (openingRange && openingRange.high > 0 && openingRange.low > 0) {
    if (price > openingRange.high && paceVolumeSpike && chg > 0) {
      intradayScore += 0.5;
      intradayReasons.push(`🚀 اختراق نطاق الافتتاح (ORB > ${openingRange.high.toFixed(2)} ج.م) بسيولة مرتفعة`);
    } else if (price < openingRange.low && paceVolumeSpike && chg < 0) {
      intradayScore -= 0.5;
      intradayReasons.push(`🔻 كسر نطاق الافتتاح (ORB < ${openingRange.low.toFixed(2)} ج.م) بضغط بيعي`);
    }
  }

  // 5. Intraday Momentum — RSI|15 preferred over daily RSI (+0.5 / -1.0)
  const hasRsi15 = isFiniteNum(indicators.rsi15m);
  const effRsi = hasRsi15 ? indicators.rsi15m! : indicators.rsi;
  const rsiTag = hasRsi15 ? 'RSI 15m' : 'RSI';
  if (isFiniteNum(effRsi)) {
    if (effRsi > 55 && effRsi < 70) {
      intradayScore += 0.5;
      intradayReasons.push(`عزم إيجابي متصاعد (${rsiTag}: ${effRsi.toFixed(1)})`);
    } else if (effRsi < 30) {
      intradayScore += 0.5;
      intradayReasons.push(`تشبع بيعي - فرصة ارتداد لحظي (${rsiTag}: ${effRsi.toFixed(1)})`);
    } else if (effRsi > 75) {
      intradayScore -= 1.0;
      intradayReasons.push(`تشبع شرائي خطر للمضارب (${rsiTag}: ${effRsi.toFixed(1)})`);
    }
  }

  // 6. Intraday MACD — MACD|15 preferred over daily MACD (±0.5)
  if (isFiniteNum(indicators.macd15m) && isFiniteNum(indicators.macdSignal15m)) {
    if (indicators.macd15m > indicators.macdSignal15m) intradayScore += 0.5;
    else if (indicators.macd15m < indicators.macdSignal15m) intradayScore -= 0.5;
  } else if (
    isFiniteNum(indicators.macd?.macd) &&
    isFiniteNum(indicators.macd?.signal)
  ) {
    if (indicators.macd!.macd! > indicators.macd!.signal!) intradayScore += 0.5;
    else if (indicators.macd!.macd! < indicators.macd!.signal!) intradayScore -= 0.5;
  }

  // 7. Sector Liquidity Contribution (±secLiqWeight)
  if (sectorLiquidityScore !== null && Number.isFinite(sectorLiquidityScore)) {
    const secName = sectorContext?.nameAr || sectorContext?.sectorKey || 'القطاع';
    const rankSuffix = sectorContext
      ? ` | ترتيب #${sectorContext.inflowRank}/${sectorContext.totalSectors}`
      : '';
    if (sectorLiquidityScore >= 40) {
      intradayScore += secLiqWeight;
      intradayReasons.push(
        `🔥 تدفق سيولة قطاعية قوي (${secName}: +${sectorLiquidityScore.toFixed(0)}${rankSuffix})`
      );
    } else if (sectorLiquidityScore >= 20) {
      intradayScore += Number((secLiqWeight * 0.5).toFixed(2));
      intradayReasons.push(
        `💧 سيولة قطاعية إيجابية داعمة (${secName}: +${sectorLiquidityScore.toFixed(0)})`
      );
    } else if (sectorLiquidityScore <= -40) {
      intradayScore -= secLiqWeight;
      intradayReasons.push(
        `🚨 خروج سيولة قطاعية حاد (${secName}: ${sectorLiquidityScore.toFixed(0)}${rankSuffix})`
      );
    } else if (sectorLiquidityScore <= -20) {
      intradayScore -= Number((secLiqWeight * 0.5).toFixed(2));
      intradayReasons.push(
        `📉 ضعف/تراجع سيولة القطاع (${secName}: ${sectorLiquidityScore.toFixed(0)})`
      );
    }
  }

  // 8. Clamp & Regime-Aware Classification (with weak market breadth Risk-Off override)
  intradayScore = clamp(Number(intradayScore.toFixed(2)), -3, 3);
  const weakMarketBreadth =
    isFiniteNum(marketBreadthPercent) && marketBreadthPercent < riskOffMarketBreadthPct;
  const effectiveRiskOff = marketRegime === 'BEARISH' || weakMarketBreadth;
  const buyCutoff = effectiveRiskOff ? riskOffBuyCutoff : buyCutoffCfg;
  const strongBuyCutoff = effectiveRiskOff ? riskOffStrongBuyCutoff : strongBuyCutoffCfg;

  let intradaySignal: SignalType = 'NEUTRAL';
  if (intradayScore >= strongBuyCutoff) intradaySignal = 'STRONG_BUY';
  else if (intradayScore >= buyCutoff) intradaySignal = 'BUY';
  else if (intradayScore <= -2.0) intradaySignal = 'STRONG_SELL';
  else if (intradayScore <= -1.0) intradaySignal = 'SELL';

  if (marketRegime === 'BEARISH' && intradayScore >= buyCutoffCfg && intradayScore < buyCutoff) {
    intradayReasons.push('⚠️ تشديد شروط الشراء اللحظي بسبب اتجاه السوق الهابط (Risk-Off).');
  } else if (
    weakMarketBreadth &&
    marketRegime !== 'BEARISH' &&
    intradayScore >= buyCutoffCfg &&
    intradayScore < buyCutoff
  ) {
    intradayReasons.push(
      `⚠️ تشديد شروط الشراء اللحظي بسبب ضعف اتساع السوق (${marketBreadthPercent!.toFixed(0)}% < ${riskOffMarketBreadthPct}% > EMA50).`
    );
  }

  // 9. Realistic EGX Stop-Loss (1.5%–2.5%) & Targets (ATR|15 + Session Pivots, EGX ±9.5% cap)
  const sessRange = Math.max(0, dayHigh - dayLow);
  const sessR1 = 2 * sessionPivot - dayLow;
  const sessR2 = sessionPivot + sessRange;
  const sessR3 = sessionPivot + 2 * sessRange;
  const sessS1 = 2 * sessionPivot - dayHigh;
  const sessS2 = sessionPivot - sessRange;
  const sessS3 = sessionPivot - 2 * sessRange;

  const egxUpperCap = round2(prevClose * 1.095);
  const egxLowerCap = round2(Math.max(0.01, prevClose * 0.905));

  const intradayEntry = round2(price);
  const isSellSide = intradaySignal === 'SELL' || intradaySignal === 'STRONG_SELL';

  let sl = 0;
  let tp1 = 0;
  let tp2 = 0;
  let tp3 = 0;
  let risk = price * 0.015;

  if (isSellSide) {
    const minStop = price * (1 + minStopPct / 100);
    const maxStop = price * (1 + maxStopPct / 100);
    const atrStop =
      isFiniteNum(indicators.atr15m) && indicators.atr15m > 0
        ? price + 2.5 * indicators.atr15m
        : price * 1.018;
    const structStop = price < anchor ? anchor : sessR1;
    const rawStop = structStop >= minStop && structStop <= maxStop ? structStop : atrStop;
    sl = round2(clamp(rawStop, minStop, maxStop));
    risk = Math.max(price * 0.01, sl - price);
    const step = Math.max(
      risk * 1.5,
      isFiniteNum(indicators.atr15m) && indicators.atr15m > 0 ? indicators.atr15m * 2.5 : risk * 1.5
    );
    const rawTp1 = sessS1 < price - risk * 1.2 ? Math.min(sessS1, price - step) : price - step;
    tp1 = round2(Math.max(egxLowerCap, rawTp1));
    const rawTp2 = Math.min(sessS2 < tp1 ? sessS2 : tp1 - risk, tp1 - risk);
    tp2 = round2(Math.max(egxLowerCap, rawTp2));
    const rawTp3 = Math.min(sessS3 < tp2 ? sessS3 : tp2 - risk, tp2 - risk);
    tp3 = round2(Math.max(egxLowerCap, rawTp3));
  } else {
    const minStopPrice = price * (1 - maxStopPct / 100);
    const maxStopPrice = price * (1 - minStopPct / 100);
    const atrStop =
      isFiniteNum(indicators.atr15m) && indicators.atr15m > 0
        ? price - 2.5 * indicators.atr15m
        : price * 0.982;
    const dailyAtrStop =
      isFiniteNum(indicators.atr) && indicators.atr > 0
        ? price - minStopAtrMultiple * indicators.atr
        : atrStop;
    const volAwareAtrStop = Math.min(atrStop, dailyAtrStop);
    const structStop = price > anchor ? anchor : sessS1;
    const rawStop =
      structStop >= minStopPrice && structStop <= maxStopPrice
        ? Math.min(structStop, dailyAtrStop)
        : volAwareAtrStop;
    sl = round2(clamp(rawStop, minStopPrice, maxStopPrice));
    risk = Math.max(price * 0.01, price - sl);
    const step = Math.max(
      risk * 1.5,
      isFiniteNum(indicators.atr15m) && indicators.atr15m > 0 ? indicators.atr15m * 2.5 : risk * 1.5
    );
    const rawTp1 = sessR1 > price + risk * 1.2 ? Math.max(sessR1, price + step) : price + step;
    tp1 = round2(Math.min(egxUpperCap, rawTp1));
    const rawTp2 = Math.max(sessR2 > tp1 ? sessR2 : tp1 + risk, tp1 + risk);
    tp2 = round2(Math.min(egxUpperCap, rawTp2));
    const rawTp3 = Math.max(sessR3 > tp2 ? sessR3 : tp2 + risk, tp2 + risk);
    tp3 = round2(Math.min(egxUpperCap, rawTp3));
  }

  const intradayRiskReward = Number(Math.max(0, Math.abs(tp1 - price) / risk).toFixed(2));
  const rrTp2 = Number(Math.max(0, Math.abs(tp2 - price) / risk).toFixed(2));
  let intradayLateSessionWarning = false;

  // 10. High-Conviction Intraday Risk Gates on BUY/STRONG_BUY
  if (intradaySignal === 'BUY' || intradaySignal === 'STRONG_BUY') {
    const adv = (quote.avgVolume || 0) * price;
    const distAboveVwapPct = anchor > 0 ? ((price - anchor) / anchor) * 100 : 0;

    if (
      activeVetoes.includes('EGX_LIMIT_LOCKED') ||
      activeVetoes.includes('LOW_LIQUIDITY_VETO') ||
      activeVetoes.includes('SUSPENDED_VETO')
    ) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push('🛑 تم حجب التوصية اللحظية بسبب قيد السيولة أو الإيقاف أو الحد السعري.');
    } else if (price < minPriceEgp) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 السهم أقل من ${minPriceEgp.toFixed(2)} ج.م (حساسية عالية للـ Tick) — غير مناسب للمضاربة اللحظية.`
      );
    } else if (adv > 0 && adv < minAdvEgp) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 سيولة السهم غير كافية للمضاربة السريعة (ADV ${(adv / 1_000_000).toFixed(2)}M < ${(minAdvEgp / 1_000_000).toFixed(1)}M ج.م).`
      );
    } else if (intradayRvol < minIntradayRvol || chg <= 0) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 لا يوجد تأكيد سيولة شرائية لحظية كافٍ (الوتيرة ${intradayRvol}x < ${minIntradayRvol}x).`
      );
    } else if (isFiniteNum(mainSignalScore) && mainSignalScore < minHigherTimeframeScore) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 الاتجاه العام للسهم غير داعم للمضاربة الشرائية (الدرجة العامة ${mainSignalScore.toFixed(0)} < +${minHigherTimeframeScore}).`
      );
    } else if (distAboveVwapPct > maxChaseAboveVwapPct || chg > maxDailyChangeChasePct) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 السعر ممتد لحظياً (+${distAboveVwapPct.toFixed(1)}% أعلى VWAP / +${chg.toFixed(1)}% اليوم) — لا تطارد الصعود.`
      );
    } else if (closeFullAtTp1 ? intradayRiskReward < minRr : intradayRiskReward < minRr && rrTp2 < minRrTp2) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 عائد/مخاطرة لحظي غير كافٍ (R:R=${intradayRiskReward}:1) قرب الحد السعري — تم تعليق الشراء اللحظي.`
      );
    } else if (isEgxOpeningCooldown(now)) {
      const openHour = signalEngineConfig.egxSession.openHour ?? 10;
      const openMinute = signalEngineConfig.egxSession.openMinute ?? 0;
      const endTotalMin = openHour * 60 + openMinute + openingCooldownMinutes;
      const pad = (n: number): string => String(n).padStart(2, '0');
      const openLabel = `${pad(openHour)}:${pad(openMinute)}`;
      const endLabel = `${pad(Math.floor(endTotalMin / 60))}:${pad(endTotalMin % 60)}`;
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `⏳ فترة تذبذب الافتتاح (${openLabel}-${endLabel} القاهرة) — انتظار استقرار السعر قبل فتح صفقات لحظية.`
      );
    } else if (isEgxLateSessionCutoff(now)) {
      intradaySignal = 'NEUTRAL';
      intradayLateSessionWarning = true;
      intradayReasons.push(
        '⏰ اقتراب إغلاق الجلسة (بعد 13:45 القاهرة) — تم تعليق فتح صفقات مضاربة جديدة.'
      );
    } else if (isEgxMarketOpen(now) && sessionProgress < 0.35 && dayHigh <= dayLow) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        '⏳ بيانات الجلسة غير محدثة بعد (نطاق صفري) — تجنب الدخول على إغلاق الأمس.'
      );
    } else if (
      (isFiniteNum(trendStructureScore) && trendStructureScore < minTrendStructureScore) ||
      (isFiniteNum(indicators.ema20) && indicators.ema20 > 0 && price < indicators.ema20 * 0.995) ||
      (isFiniteNum(indicators.rsi) && indicators.rsi < minDailyRsiForBuy)
    ) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        '🛑 الاتجاه الفني اليومي ضعيف/هابط (عكس الاتجاه أو أسفل EMA20) — تجنب السكين الساقط.'
      );
    } else if (hasRsi15 && indicators.rsi15m! > maxRsi15mForBuy) {
      intradaySignal = 'NEUTRAL';
      intradayReasons.push(
        `🛑 تشبع شرائي لحظي مرتفع (RSI 15m = ${indicators.rsi15m!.toFixed(1)} > ${maxRsi15mForBuy}) — تجنب مطاردة القمة.`
      );
    } else {
      const blockingMa = [indicators.ema50, indicators.sma200].find(
        (m): m is number =>
          isFiniteNum(m) && m > price && m < tp1 && ((m - price) / price) * 100 < overheadMaBufferPct
      );
      const dailyAtrPct = isFiniteNum(indicators.atr) && price > 0 ? (indicators.atr / price) * 100 : 0;

      if (blockingMa !== undefined) {
        intradaySignal = 'NEUTRAL';
        intradayReasons.push(
          `🛑 مقاومة متوسط يومي ثقيل (${blockingMa.toFixed(2)} ج.م) مباشرة قبل الهدف الأول — خطر رفض سعري.`
        );
      } else if (
        sectorContext &&
        sectorContext.rotationPhase === 'DISTRIBUTION' &&
        sectorContext.breadthAboveEma50Percent < blockDistSectorBreadthPct
      ) {
        intradaySignal = 'NEUTRAL';
        intradayReasons.push(
          `🛑 قطاع ${sectorContext.nameAr || sectorContext.sectorKey} في مرحلة تصريف واتساع ضعيف (${sectorContext.breadthAboveEma50Percent}% < ${blockDistSectorBreadthPct}% > EMA50).`
        );
      } else if (dailyAtrPct > maxDailyAtrPctForBuy) {
        intradaySignal = 'NEUTRAL';
        intradayReasons.push(
          `🛑 تذبذب يومي مرتفع جداً (ATR ${dailyAtrPct.toFixed(1)}% > ${maxDailyAtrPctForBuy}%) — وقف المضاربة معرض للضرب العشوائي.`
        );
      }
    }
  }

  // Primary target is TP1 (tracker takes 50% at TP1, raises SL to breakeven, and trails to TP2)
  const intradayTarget = tp1;

  if (intradayReasons.length === 0) {
    intradayReasons.push('حركة عرضية وضعف في الزخم اللحظي');
  }

  return {
    intradaySignal,
    intradayScore,
    intradayReasons,
    intradayEntry,
    intradayTarget,
    intradayStopLoss: sl,
    intradayTp1: tp1,
    intradayTp2: tp2,
    intradayTp3: tp3,
    intradayRvol,
    intradayRiskReward,
    intradayLateSessionWarning,
  };
}
