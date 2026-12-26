import signalEngineConfig from '../../config/signalEngineConfig.json';
import {
  BenchmarkContext,
  FairValueConfidence,
  MarketRegime,
  PillarScoreDetail,
  SectorContext,
  StockQuote,
  TechnicalIndicators,
} from '../../types/stock';
import { StockMeta, BASE_USD_EGP_RATE, getStockFxSensitivity } from '../../constants/stocks';

export const PILLAR_WEIGHTS = signalEngineConfig.weights;

export function clamp(val: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, val));
}

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

interface WeightedItem {
  score: number | null;
  weight: number;
}

export function weightedAverage(items: WeightedItem[]): {
  score: number | null;
  completeness: number;
} {
  let totalWeight = 0;
  let availableWeight = 0;
  let weightedSum = 0;

  for (const item of items) {
    totalWeight += item.weight;
    if (item.score !== null && Number.isFinite(item.score)) {
      availableWeight += item.weight;
      weightedSum += item.score * item.weight;
    }
  }

  const completeness = totalWeight > 0 ? Number((availableWeight / totalWeight).toFixed(2)) : 0;
  if (availableWeight <= 0) {
    return { score: null, completeness: 0 };
  }

  return {
    score: Number(clamp(weightedSum / availableWeight, -100, 100).toFixed(2)),
    completeness,
  };
}

/**
 * Pillar 1: Trend & Market Structure (25%)
 * - Weekly alignment (EMA20|1W, SMA50|1W)
 * - Daily MA stack (EMA20/SMA20, EMA50/SMA50, EMA200/SMA200)
 * - ADX + DI+/DI- directional strength
 * - Structural S/R, Pivot & VWAP
 */
export function scoreTrendAndStructure(
  quote: StockQuote,
  indicators: TechnicalIndicators
): PillarScoreDetail {
  const price = quote.currentPrice;
  const reasons: string[] = [];
  const missing: string[] = [];

  // 1A. Weekly alignment
  let weeklyScore: number | null = null;
  if (isFiniteNum(indicators.ema20Weekly) && isFiniteNum(indicators.sma50Weekly)) {
    const e20w = indicators.ema20Weekly;
    const s50w = indicators.sma50Weekly;
    if (price > e20w && price > s50w && e20w > s50w) {
      weeklyScore = 100;
      reasons.push(`🗓️ اتجاه أسبوعي صاعد قوي (أعلى من EMA20W=${e20w.toFixed(2)} وSMA50W=${s50w.toFixed(2)}).`);
    } else if (price > s50w) {
      weeklyScore = 50;
      reasons.push(`🗓️ السعر أعلى من المتوسط الأسبوعي SMA50W (${s50w.toFixed(2)}).`);
    } else if (price < e20w && price < s50w && e20w < s50w) {
      weeklyScore = -100;
      reasons.push(`🗓️ اتجاه أسبوعي هابط (أسفل من EMA20W=${e20w.toFixed(2)} وSMA50W=${s50w.toFixed(2)}).`);
    } else {
      weeklyScore = -50;
      reasons.push(`🗓️ السعر أسفل من المتوسط الأسبوعي SMA50W (${s50w.toFixed(2)}).`);
    }
  } else {
    missing.push('weeklyMAs');
  }

  // 1B. Daily MA structure
  const ma20 = isFiniteNum(indicators.ema20) ? indicators.ema20 : (isFiniteNum(indicators.sma20) ? indicators.sma20 : null);
  const ma50 = isFiniteNum(indicators.ema50) ? indicators.ema50 : (isFiniteNum(indicators.sma50) ? indicators.sma50 : null);
  const ma200 = isFiniteNum(indicators.ema200) ? indicators.ema200 : (isFiniteNum(indicators.sma200) ? indicators.sma200 : null);

  let dailyMaScore: number | null = null;
  if (ma20 !== null && ma50 !== null) {
    if (ma200 !== null) {
      if (price > ma20 && ma20 > ma50 && ma50 > ma200) {
        dailyMaScore = 100;
        reasons.push(`✨ ترتيب يومي صاعد مكتمل (Price > MA20 > MA50 > MA200).`);
      } else if (price < ma20 && ma20 < ma50 && ma50 < ma200) {
        dailyMaScore = -100;
        reasons.push(`🔻 ترتيب يومي هابط مكتمل (Price < MA20 < MA50 < MA200).`);
      } else {
        let pts = 0;
        pts += price > ma20 ? 30 : -30;
        pts += ma20 > ma50 ? 35 : -35;
        pts += ma50 > ma200 ? 35 : -35;
        dailyMaScore = pts;
        if (pts >= 30) {
          reasons.push(`📈 ميل إيجابي للمتوسطات اليومية (MA20=${ma20.toFixed(2)}, MA50=${ma50.toFixed(2)}).`);
        } else if (pts <= -30) {
          reasons.push(`📉 ميل سلبي للمتوسطات اليومية (MA20=${ma20.toFixed(2)}, MA50=${ma50.toFixed(2)}).`);
        }
      }
    } else {
      missing.push('ema200');
      let pts = 0;
      pts += price > ma20 ? 40 : -40;
      pts += ma20 > ma50 ? 60 : -60;
      dailyMaScore = pts;
      reasons.push(
        ma20 > ma50
          ? `✨ إيجابي: MA20 (${ma20.toFixed(2)}) > MA50 (${ma50.toFixed(2)}).`
          : `🔻 سلبي: MA20 (${ma20.toFixed(2)}) < MA50 (${ma50.toFixed(2)}).`
      );
    }
  } else {
    missing.push('dailyMAs');
  }

  // 1C. ADX + DI+/DI-
  let adxScore: number | null = null;
  if (isFiniteNum(indicators.adx)) {
    const adx = indicators.adx;
    const trendFactor = adx < 18 ? 0.5 : adx < 25 ? 0.85 : 1.0;
    if (isFiniteNum(indicators.adxPlusDi) && isFiniteNum(indicators.adxMinusDi)) {
      const diff = indicators.adxPlusDi - indicators.adxMinusDi;
      const rawDir = clamp((diff / 25) * 100, -100, 100);
      adxScore = Number((rawDir * trendFactor).toFixed(2));
      if (adx < 18) {
        reasons.push(`ℹ️ ADX (${adx.toFixed(1)}) اتجاه ضعيف — تم تخفيف الوزن.`);
      } else if (diff >= 5) {
        reasons.push(`📈 زخم اتجاهي صاعد ADX=${adx.toFixed(1)} (DI+=${indicators.adxPlusDi.toFixed(1)} > DI-=${indicators.adxMinusDi.toFixed(1)}).`);
      } else if (diff <= -5) {
        reasons.push(`📉 زخم اتجاهي هابط ADX=${adx.toFixed(1)} (DI-=${indicators.adxMinusDi.toFixed(1)} > DI+=${indicators.adxPlusDi.toFixed(1)}).`);
      }
    } else {
      missing.push('adxDi');
      const dir = ma20 !== null && ma50 !== null ? (ma20 >= ma50 ? 1 : -1) : 0;
      adxScore = dir * clamp((adx - 10) * 3, 0, 75) * trendFactor;
    }
  } else {
    missing.push('adx');
  }

  // 1D. Structural S/R, Pivot & VWAP
  const structParts: WeightedItem[] = [];
  if (isFiniteNum(indicators.pivotMiddle)) {
    const pDiffPct = ((price - indicators.pivotMiddle) / indicators.pivotMiddle) * 100;
    structParts.push({ score: clamp(pDiffPct * 12, -80, 80), weight: 0.3 });
  } else {
    missing.push('pivotMiddle');
  }

  if (isFiniteNum(indicators.vwap) && indicators.vwap > 0) {
    const vDiffPct = ((price - indicators.vwap) / indicators.vwap) * 100;
    structParts.push({ score: clamp(vDiffPct * 20, -70, 70), weight: 0.25 });
  } else {
    missing.push('vwap');
  }

  if (isFiniteNum(indicators.resistance) && isFiniteNum(indicators.support) && price > 0) {
    const distToRes = ((indicators.resistance - price) / price) * 100;
    const distToSup = ((price - indicators.support) / price) * 100;
    let srScore = 0;

    if (price >= indicators.resistance && indicators.volumeSpike && quote.changePercent > 0) {
      srScore = 85;
      reasons.push(`🔥 اختراق مؤكد للمقاومة (${indicators.resistance.toFixed(2)} ج.م) بحجم ${indicators.volumeRatio}x!`);
    } else if (price >= indicators.resistance && quote.changePercent > 0) {
      srScore = 45;
      reasons.push(`📈 السعر يختبر/يخترق المقاومة (${indicators.resistance.toFixed(2)} ج.م).`);
    } else if (price < indicators.support) {
      srScore = -80;
      reasons.push(`🚨 كسر هيكلي أسفل الدعم (${indicators.support.toFixed(2)} ج.م).`);
    } else if (distToSup >= 0 && distToSup <= 3.0) {
      srScore = 55;
      reasons.push(`🎯 بالقرب من منطقة دعم هيكلية (${indicators.support.toFixed(2)} ج.م).`);
    } else if (distToRes > 0 && distToRes <= 2.0) {
      srScore = -15;
    }
    structParts.push({ score: srScore, weight: 0.45 });
  }

  const structResult = weightedAverage(structParts);
  const overall = weightedAverage([
    { score: weeklyScore, weight: 0.30 },
    { score: dailyMaScore, weight: 0.30 },
    { score: adxScore, weight: 0.20 },
    { score: structResult.score, weight: 0.20 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.trendStructure,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

/**
 * Pillar 2: Momentum & Timing (15%)
 * - Regime-aware RSI(14) + RSI|1W
 * - MACD line/signal + histogram polarity
 * - Trend-filtered Stochastic K/D + ROC
 */
export function scoreMomentumAndTiming(
  quote: StockQuote,
  indicators: TechnicalIndicators,
  trendScore: number | null
): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];
  const inUptrend = trendScore !== null && trendScore >= 20;

  // 2A. Regime-aware RSI(14)
  let rsiScore: number | null = null;
  if (isFiniteNum(indicators.rsi)) {
    const rsi = indicators.rsi;
    if (inUptrend) {
      if (rsi >= 35 && rsi < 45) {
        rsiScore = 75;
        reasons.push(`📈 RSI (${rsi.toFixed(1)}) تراجع مثالي داخل اتجاه صاعد.`);
      } else if (rsi >= 45 && rsi <= 65) {
        rsiScore = 65;
        reasons.push(`✅ RSI (${rsi.toFixed(1)}) زخم صاعد صحي.`);
      } else if (rsi > 65 && rsi <= 75) {
        rsiScore = 25;
        reasons.push(`📊 RSI (${rsi.toFixed(1)}) زخم قوي — تجنب المطاردة.`);
      } else if (rsi > 78) {
        rsiScore = -45;
        reasons.push(`⚠️ RSI (${rsi.toFixed(1)}) تشبع شرائي ممتد داخل الاتجاه الصاعد.`);
      } else if (rsi < 35) {
        rsiScore = 40;
      } else {
        rsiScore = -10;
      }
    } else {
      if (rsi < 30) {
        rsiScore = 80;
        reasons.push(`🚀 RSI (${rsi.toFixed(1)}) تشبع بيعي (<30) — فرصة ارتداد.`);
      } else if (rsi < 40) {
        rsiScore = 45;
        reasons.push(`📈 RSI (${rsi.toFixed(1)}) منطقة تجميع مبكر.`);
      } else if (rsi <= 55) {
        rsiScore = 0;
      } else if (rsi <= 68) {
        rsiScore = -35;
        reasons.push(`⚠️ RSI (${rsi.toFixed(1)}) مرتفع في سوق عرضي/هابط.`);
      } else if (rsi <= 75) {
        rsiScore = -65;
        reasons.push(`⚠️ RSI (${rsi.toFixed(1)}) تشبع شرائي.`);
      } else {
        rsiScore = -90;
        reasons.push(`🚨 RSI (${rsi.toFixed(1)}) تشبع شرائي متطرف (>75).`);
      }
    }

    // Blend in Weekly RSI when available
    if (isFiniteNum(indicators.rsiWeekly)) {
      const wRsi = indicators.rsiWeekly;
      const wScore = wRsi > 55 ? 60 : wRsi > 50 ? 30 : wRsi < 40 ? -60 : wRsi < 45 ? -30 : 0;
      rsiScore = Number((0.75 * rsiScore + 0.25 * wScore).toFixed(2));
    } else {
      missing.push('rsiWeekly');
    }
  } else {
    missing.push('rsi');
  }

  // 2B. MACD
  let macdScore: number | null = null;
  if (isFiniteNum(indicators.macd?.macd) && isFiniteNum(indicators.macd?.signal)) {
    const m = indicators.macd!.macd!;
    const s = indicators.macd!.signal!;
    const hist = isFiniteNum(indicators.macd?.histogram) ? indicators.macd!.histogram! : (m - s);

    if (hist > 0 && m > 0) {
      macdScore = 80;
      reasons.push(`✨ MACD إيجابي وقوي (Line=${m.toFixed(3)} > Signal=${s.toFixed(3)}).`);
    } else if (hist > 0) {
      macdScore = 45;
      reasons.push(`📈 تقاطع MACD إيجابي أسفل الصفر.`);
    } else if (hist < 0 && m < 0) {
      macdScore = -80;
      reasons.push(`🔻 MACD سلبي وهبوطي (Line=${m.toFixed(3)} < Signal=${s.toFixed(3)}).`);
    } else if (hist < 0) {
      macdScore = -45;
      reasons.push(`📉 ضعف زخم MACD (تقاطع سلبي).`);
    } else {
      macdScore = 0;
    }
  } else {
    missing.push('macd');
  }

  // 2C. Trend-filtered Stochastic + ROC
  let stochScore: number | null = null;
  if (isFiniteNum(indicators.stochK) && isFiniteNum(indicators.stochD)) {
    const k = indicators.stochK;
    const d = indicators.stochD;
    if (k > d) {
      if (k < 40) stochScore = 60;
      else if (k <= 75) stochScore = 30;
      else if (k > 82 && !inUptrend) stochScore = -30;
      else stochScore = 10;
    } else {
      if (k > 80 && !inUptrend) stochScore = -60;
      else if (k > 50) stochScore = -30;
      else stochScore = -10;
    }
  } else {
    missing.push('stoch');
  }

  let rocScore: number | null = null;
  if (isFiniteNum(indicators.roc)) {
    rocScore = Number(clamp((indicators.roc / 15) * 80, -80, 80).toFixed(2));
  } else {
    missing.push('roc');
  }

  const overall = weightedAverage([
    { score: rsiScore, weight: 0.40 },
    { score: macdScore, weight: 0.30 },
    { score: stochScore, weight: 0.15 },
    { score: rocScore, weight: 0.15 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.momentumTiming,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

/**
 * Pillar 3: Volume, Liquidity & Flows (20%)
 * - Directional RVOL (signed by price change — fixes direction-blind bug)
 * - Chaikin Money Flow (CMF)
 * - Money Flow Index (MFI)
 */
export function scoreVolumeAndLiquidity(
  quote: StockQuote,
  indicators: TechnicalIndicators,
  investorFlowScore?: number | null
): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];

  // 3A. Directional RVOL
  let rvolScore: number | null = null;
  if (isFiniteNum(indicators.volumeRatio)) {
    const vr = indicators.volumeRatio;
    const chg = quote.changePercent || 0;
    const dir = chg > 0.2 ? 1 : chg < -0.2 ? -1 : 0;

    if (dir > 0) {
      if (vr >= 2.0) {
        rvolScore = 90;
        reasons.push(`🔥 طفرة سيولة شرائية قوية (${vr}x المتوسط مع صعود +${chg.toFixed(2)}%).`);
      } else if (vr >= 1.5) {
        rvolScore = 70;
        reasons.push(`🔥 ارتفاع حجم تداول مؤكد للصعود (${vr}x المتوسط).`);
      } else if (vr >= 1.1) {
        rvolScore = 35;
      } else if (vr < 0.7) {
        rvolScore = -20;
        reasons.push(`📉 صعود بحجم تداول ضعيف (${vr}x المتوسط).`);
      } else {
        rvolScore = 10;
      }
    } else if (dir < 0) {
      if (vr >= 2.0) {
        rvolScore = -90;
        reasons.push(`🚨 ضغط بيعي كثيف (${vr}x المتوسط مع هبوط ${chg.toFixed(2)}%).`);
      } else if (vr >= 1.5) {
        rvolScore = -70;
        reasons.push(`🔻 هبوط مؤكد بحجم تداول مرتفع (${vr}x المتوسط).`);
      } else if (vr >= 1.1) {
        rvolScore = -35;
      } else if (vr < 0.7) {
        rvolScore = 15;
        reasons.push(`ℹ️ جني أرباح هادئ بسيولة منخفضة (${vr}x المتوسط).`);
      } else {
        rvolScore = -10;
      }
    } else {
      rvolScore = 0;
    }
  } else {
    missing.push('volumeRatio');
  }

  // 3B. Chaikin Money Flow (CMF)
  let cmfScore: number | null = null;
  if (isFiniteNum(indicators.cmf)) {
    cmfScore = Number(clamp((indicators.cmf / 0.25) * 100, -100, 100).toFixed(2));
    if (indicators.cmf >= 0.1) {
      reasons.push(`💰 تدفق سيولة تجميعية CMF (+${indicators.cmf.toFixed(2)}).`);
    } else if (indicators.cmf <= -0.1) {
      reasons.push(`⚠️ تدفق سيولة تصريفية CMF (${indicators.cmf.toFixed(2)}).`);
    }
  } else {
    missing.push('cmf');
  }

  // 3C. Money Flow Index (MFI)
  let mfiScore: number | null = null;
  if (isFiniteNum(indicators.mfi)) {
    const mfi = indicators.mfi;
    if (mfi < 25) {
      mfiScore = 65;
      reasons.push(`📈 MFI (${mfi.toFixed(1)}) تشبع بيعي مالي.`);
    } else if (mfi >= 50 && mfi <= 72) {
      mfiScore = 45;
    } else if (mfi > 72 && mfi <= 82) {
      mfiScore = -15;
    } else if (mfi > 82) {
      mfiScore = -65;
      reasons.push(`⚠️ MFI (${mfi.toFixed(1)}) تشبع شرائي سيولي.`);
    } else {
      mfiScore = 0;
    }
  } else {
    missing.push('mfi');
  }

  const flowScore: number | null = isFiniteNum(investorFlowScore) ? clamp(investorFlowScore, -100, 100) : null;
  if (flowScore !== null) {
    if (flowScore >= 25) {
      reasons.push(`🏦 صافي شراء مؤسسي/أجنبي إيجابي (تدفقات +${flowScore.toFixed(0)}).`);
    } else if (flowScore <= -25) {
      reasons.push(`🏦 صافي بيع مؤسسي/أجنبي ضاغط (تدفقات ${flowScore.toFixed(0)}).`);
    }
  } else {
    missing.push('investorFlows');
  }

  const overall = weightedAverage([
    { score: rvolScore, weight: 0.40 },
    { score: cmfScore, weight: 0.30 },
    { score: mfiScore, weight: 0.15 },
    { score: flowScore, weight: 0.15 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.volumeLiquidity,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

/**
 * Pillar 4: Sector Liquidity & Capital Flow (10%)
 * - Directional Sector Turnover Surge (45%)
 * - Capital Concentration: Inflow Rank & Liquidity Share (30%, direction-modulated)
 * - Net Directional Turnover Flow (25%)
 */
export function scoreSectorLiquidity(sectorContext?: SectorContext): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];

  if (!sectorContext) {
    return {
      score: null,
      weight: PILLAR_WEIGHTS.sectorLiquidity,
      completeness: 0,
      reasons,
      missing: ['sectorContext'],
    };
  }

  const sectorLabel = sectorContext.nameAr || sectorContext.sectorKey;

  // Determine flow direction (1 | -1 | 0)
  let dir: 1 | -1 | 0 = 0;
  if (isFiniteNum(sectorContext.directionalFlowRatio)) {
    dir =
      Math.abs(sectorContext.directionalFlowRatio) >= 0.1
        ? sectorContext.directionalFlowRatio > 0
          ? 1
          : -1
        : 0;
  } else if (isFiniteNum(sectorContext.avgPriceChange)) {
    dir = sectorContext.avgPriceChange > 0.2 ? 1 : sectorContext.avgPriceChange < -0.2 ? -1 : 0;
  } else if (sectorContext.rotationPhase === 'ACCUMULATION' || sectorContext.rotationPhase === 'MARKUP') {
    dir = 1;
  } else if (sectorContext.rotationPhase === 'DISTRIBUTION') {
    dir = -1;
  } else {
    dir = 0;
  }

  // 4A. Directional Sector Turnover Surge (45%)
  const surge = isFiniteNum(sectorContext.turnoverRatio)
    ? sectorContext.turnoverRatio
    : isFiniteNum(sectorContext.avgVolumeSurge)
    ? sectorContext.avgVolumeSurge
    : null;

  let surgeScore: number | null = null;
  if (surge === null) {
    missing.push('sectorTurnoverRatio');
  } else if (dir > 0) {
    if (surge >= 1.8) {
      surgeScore = 90;
      reasons.push(`🔥 طفرة سيولة شرائية قوية بالقطاع (${sectorLabel}: ${surge.toFixed(2)}x المتوسط).`);
    } else if (surge >= 1.35) {
      surgeScore = 70;
      reasons.push(`🔥 تدفق سيولة قطاعية مرتفع (${sectorLabel}: ${surge.toFixed(2)}x المتوسط).`);
    } else if (surge >= 1.1) {
      surgeScore = 40;
    } else if (surge >= 0.85) {
      surgeScore = 15;
    } else if (surge < 0.7) {
      surgeScore = -25;
      reasons.push(`📉 ضعف سيولة القطاع مقارنة بالمتوسط (${sectorLabel}: ${surge.toFixed(2)}x).`);
    } else {
      surgeScore = 0;
    }
  } else if (dir < 0) {
    if (surge >= 1.8) {
      surgeScore = -90;
      reasons.push(`🚨 خروج سيولة قطاعية كثيف (${sectorLabel}: ${surge.toFixed(2)}x المتوسط).`);
    } else if (surge >= 1.35) {
      surgeScore = -70;
      reasons.push(`🔻 ضغط بيعي سيولي مرتفع على القطاع (${sectorLabel}: ${surge.toFixed(2)}x المتوسط).`);
    } else if (surge >= 1.1) {
      surgeScore = -45;
    } else if (surge >= 0.85) {
      surgeScore = -25;
    } else {
      surgeScore = -20;
    }
  } else {
    if (surge >= 1.4) surgeScore = 25;
    else if (surge < 0.7) surgeScore = -25;
    else surgeScore = 0;
  }

  // 4B. Sector Capital Concentration: Inflow Rank & Liquidity Share (30%)
  let rankScore: number | null = null;
  if (
    isFiniteNum(sectorContext.inflowRank) &&
    isFiniteNum(sectorContext.totalSectors) &&
    sectorContext.totalSectors >= 2
  ) {
    const pct = clamp((sectorContext.totalSectors - sectorContext.inflowRank) / (sectorContext.totalSectors - 1), 0, 1);
    rankScore = clamp((pct - 0.5) * 160, -80, 80);
  } else {
    missing.push('sectorInflowRank');
  }

  let shareScore: number | null = null;
  if (
    isFiniteNum(sectorContext.liquiditySharePercent) &&
    isFiniteNum(sectorContext.totalSectors) &&
    sectorContext.totalSectors >= 1
  ) {
    const equalShare = 100 / Math.max(sectorContext.totalSectors, 1);
    const relShare = sectorContext.liquiditySharePercent / equalShare;
    shareScore = clamp((relShare - 1.0) * 65, -75, 85);
  } else {
    missing.push('sectorLiquidityShare');
  }

  const rawConcentration = weightedAverage([
    { score: rankScore, weight: 0.55 },
    { score: shareScore, weight: 0.45 },
  ]).score;

  let concentrationScore: number | null = null;
  if (rawConcentration !== null) {
    if (dir < 0 && rawConcentration > 0) {
      if (isFiniteNum(sectorContext.directionalFlowRatio) && sectorContext.directionalFlowRatio <= -0.35) {
        concentrationScore = Number((-0.75 * rawConcentration).toFixed(2));
      } else {
        concentrationScore = Number((-0.4 * rawConcentration).toFixed(2));
      }
    } else {
      concentrationScore = rawConcentration;
    }
  }

  if (
    isFiniteNum(sectorContext.inflowRank) &&
    isFiniteNum(sectorContext.totalSectors) &&
    sectorContext.totalSectors >= 2
  ) {
    const shareText = isFiniteNum(sectorContext.liquiditySharePercent)
      ? `${sectorContext.liquiditySharePercent.toFixed(1)}%`
      : 'N/A';
    if (
      sectorContext.inflowRank <= Math.max(3, Math.ceil(sectorContext.totalSectors * 0.25)) &&
      dir >= 0
    ) {
      reasons.push(
        `💧 سيولة قطاعية متصدرة (${sectorLabel}: حصة ${shareText} | ترتيب #${sectorContext.inflowRank}/${sectorContext.totalSectors}).`
      );
    } else if (sectorContext.inflowRank >= Math.ceil(sectorContext.totalSectors * 0.75)) {
      reasons.push(
        `⚠️ قطاع ضعيف السيولة (${sectorLabel}: حصة ${shareText} | ترتيب #${sectorContext.inflowRank}/${sectorContext.totalSectors}).`
      );
    }
  }

  // 4C. Net Directional Turnover Flow (25%)
  let dirFlowScore: number | null = null;
  if (isFiniteNum(sectorContext.directionalFlowRatio)) {
    dirFlowScore = Number(clamp(sectorContext.directionalFlowRatio * 100, -100, 100).toFixed(2));
    if (sectorContext.directionalFlowRatio >= 0.4) {
      reasons.push(
        `🌊 تدفق سيولة قطاعية شرائية صافية (${Math.round(((sectorContext.directionalFlowRatio + 1) / 2) * 100)}% من تداولات القطاع صاعدة).`
      );
    } else if (sectorContext.directionalFlowRatio <= -0.4) {
      reasons.push(
        `🌊 خروج سيولة قطاعية صافية (${Math.round(((1 - sectorContext.directionalFlowRatio) / 2) * 100)}% من تداولات القطاع هابطة).`
      );
    }
  } else {
    missing.push('sectorDirectionalFlow');
  }

  const overall = weightedAverage([
    { score: surgeScore, weight: 0.45 },
    { score: concentrationScore, weight: 0.30 },
    { score: dirFlowScore, weight: 0.25 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.sectorLiquidity,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

function computeExcessPerformance(
  stock: { perfW?: number; perf1M?: number; perf3M?: number },
  bench: { perfW?: number; perf1M?: number; perf3M?: number }
): { score: number | null; excess1M: number | null } {
  const parts: WeightedItem[] = [];
  let excess1M: number | null = null;

  if (isFiniteNum(stock.perfW) && isFiniteNum(bench.perfW)) {
    parts.push({ score: clamp(((stock.perfW - bench.perfW) / 15) * 100, -100, 100), weight: 0.25 });
  }
  if (isFiniteNum(stock.perf1M) && isFiniteNum(bench.perf1M)) {
    excess1M = stock.perf1M - bench.perf1M;
    parts.push({ score: clamp((excess1M / 15) * 100, -100, 100), weight: 0.45 });
  }
  if (isFiniteNum(stock.perf3M) && isFiniteNum(bench.perf3M)) {
    parts.push({ score: clamp(((stock.perf3M - bench.perf3M) / 15) * 100, -100, 100), weight: 0.30 });
  }

  const res = weightedAverage(parts);
  return { score: res.score, excess1M };
}

/**
 * Pillar 4: Sector Rotation & Relative Strength (15%)
 * Phase 2:
 * - Stock RS vs EGX30 (70%) + EGX70EWI (30%) [40%]
 * - Stock RS vs own Sector [30%]
 * - Sector Rotation Phase, Breadth (% > EMA50) & Momentum [30%]
 * Automatically renormalizes across available sub-components.
 */
export function scoreSectorAndRelativeStrength(
  _quote: StockQuote,
  indicators: TechnicalIndicators,
  benchmarkContext?: BenchmarkContext,
  sectorContext?: SectorContext
): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];

  if (!benchmarkContext && !sectorContext) {
    return {
      score: null,
      weight: PILLAR_WEIGHTS.sectorRelativeStrength,
      completeness: 0,
      reasons,
      missing: ['benchmarkContext', 'sectorContext'],
    };
  }

  const hasStockPerf =
    isFiniteNum(indicators.perfW) || isFiniteNum(indicators.perf1M) || isFiniteNum(indicators.perf3M);

  // 4A. Stock RS vs Market Indices (40%)
  let marketRsScore: number | null = null;
  if (hasStockPerf && benchmarkContext) {
    const egx30Rs = benchmarkContext.egx30
      ? computeExcessPerformance(indicators, benchmarkContext.egx30)
      : { score: null, excess1M: null };
    if (egx30Rs.score === null) missing.push('egx30Rs');

    const egx70Rs = benchmarkContext.egx70
      ? computeExcessPerformance(indicators, benchmarkContext.egx70)
      : { score: null, excess1M: null };
    if (egx70Rs.score === null) missing.push('egx70Rs');

    const marketRs = weightedAverage([
      { score: egx30Rs.score, weight: 0.70 },
      { score: egx70Rs.score, weight: 0.30 },
    ]);
    marketRsScore = marketRs.score;

    if (marketRsScore !== null) {
      const ex = egx30Rs.excess1M;
      const suffix = ex !== null ? ` (فارق شهري ${ex >= 0 ? '+' : ''}${ex.toFixed(1)}%)` : '';
      if (marketRsScore >= 20) {
        reasons.push(`💪 قوة نسبية متفوقة على مؤشر السوق${suffix}.`);
      } else if (marketRsScore <= -20) {
        reasons.push(`📉 أداء نسبي أضعف من مؤشر السوق${suffix}.`);
      }
    }
  } else {
    missing.push('marketRs');
  }

  // 4B. Stock RS vs Own Sector (30%)
  let sectorRsScore: number | null = null;
  if (hasStockPerf && sectorContext && (isFiniteNum(sectorContext.perfW) || isFiniteNum(sectorContext.perf1M) || isFiniteNum(sectorContext.perf3M))) {
    const parts: WeightedItem[] = [];
    if (isFiniteNum(indicators.perfW) && isFiniteNum(sectorContext.perfW)) {
      parts.push({ score: clamp(((indicators.perfW - sectorContext.perfW) / 12) * 100, -100, 100), weight: 0.25 });
    }
    if (isFiniteNum(indicators.perf1M) && isFiniteNum(sectorContext.perf1M)) {
      parts.push({ score: clamp(((indicators.perf1M - sectorContext.perf1M) / 12) * 100, -100, 100), weight: 0.45 });
    }
    if (isFiniteNum(indicators.perf3M) && isFiniteNum(sectorContext.perf3M)) {
      parts.push({ score: clamp(((indicators.perf3M - sectorContext.perf3M) / 12) * 100, -100, 100), weight: 0.30 });
    }
    const secRs = weightedAverage(parts);
    sectorRsScore = secRs.score;
    if (sectorRsScore !== null) {
      if (sectorRsScore >= 25) {
        reasons.push(`🏆 يتفوق على أداء قطاعه (${sectorContext.nameAr || sectorContext.sectorKey}).`);
      } else if (sectorRsScore <= -25) {
        reasons.push(`⚠️ يتأخر عن أداء قطاعه (${sectorContext.nameAr || sectorContext.sectorKey}).`);
      }
    }
  } else {
    missing.push('sectorRs');
  }

  // 4C. Sector Rotation Phase, Breadth (% > EMA50) & Momentum (30%)
  let rotationComponent: number | null = null;
  if (sectorContext) {
    const phaseScore =
      sectorContext.rotationPhase === 'ACCUMULATION'
        ? 75
        : sectorContext.rotationPhase === 'MARKUP'
        ? 55
        : sectorContext.rotationPhase === 'DISTRIBUTION'
        ? -65
        : 0;
    const breadthScore = clamp((sectorContext.breadthAboveEma50Percent - 50) * 2, -100, 100);
    const rotMomScore = clamp((sectorContext.rotationScore - 50) * 2, -100, 100);
    rotationComponent = Number((0.50 * phaseScore + 0.35 * breadthScore + 0.15 * rotMomScore).toFixed(2));

    const phaseLabel =
      sectorContext.rotationPhase === 'ACCUMULATION'
        ? 'تجميع صامت'
        : sectorContext.rotationPhase === 'MARKUP'
        ? 'انطلاق وزخم'
        : sectorContext.rotationPhase === 'DISTRIBUTION'
        ? 'تشبع وجني أرباح'
        : 'بناء قاعدة';
    reasons.push(
      `🔄 قطاع ${sectorContext.nameAr || sectorContext.sectorKey}: ${phaseLabel} (اتساع ${sectorContext.breadthAboveEma50Percent}% > EMA50).`
    );
  } else {
    missing.push('sectorRotation');
  }

  const overall = weightedAverage([
    { score: marketRsScore, weight: 0.40 },
    { score: sectorRsScore, weight: 0.30 },
    { score: rotationComponent, weight: 0.30 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.sectorRelativeStrength,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

/**
 * Pillar 5: Fundamental & Valuation Gate (15%)
 * - Margin of safety vs Fair Value (60%), scaled by fairValueConfidence
 * - Quality, Growth & Balance Sheet (40%)
 */
export function scoreFundamentalValuation(
  stock: StockMeta,
  quote: StockQuote,
  indicators: TechnicalIndicators,
  fairValue: number,
  fairValueConfidence: FairValueConfidence
): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];
  const price = quote.currentPrice;

  // 5A. Margin of safety (60%)
  let valuationScore: number | null = null;
  if (isFiniteNum(fairValue) && fairValue > 0 && isFiniteNum(price) && price > 0) {
    const upsidePercent = ((fairValue - price) / price) * 100;
    const confMultiplier =
      fairValueConfidence === 'HIGH' ? 1.0 : fairValueConfidence === 'MEDIUM' ? 0.75 : 0.35;
    // Linear map: +40% -> +100, -30% -> -100 (asymmetric margin of safety)
    const rawVal = upsidePercent >= 0
      ? clamp((upsidePercent / 40) * 100, 0, 100)
      : clamp((upsidePercent / 30) * 100, -100, 0);
    valuationScore = Number((rawVal * confMultiplier).toFixed(2));

    const provTag = indicators.fundamentalProvenance ? ` [${indicators.fundamentalProvenance}]` : '';
    if (upsidePercent >= 25 && fairValueConfidence !== 'LOW') {
      reasons.push(`💎 خصم قوي عن القيمة العادلة (+${upsidePercent.toFixed(1)}% إلى ${fairValue.toFixed(2)} ج.م)${provTag}.`);
    } else if (upsidePercent >= 12 && fairValueConfidence !== 'LOW') {
      reasons.push(`💎 أقل من القيمة العادلة (+${upsidePercent.toFixed(1)}%)${provTag}.`);
    } else if (upsidePercent <= -20 && fairValueConfidence !== 'LOW') {
      reasons.push(`🚨 مبالغة سعرية واضحة (${upsidePercent.toFixed(1)}% فوق القيمة العادلة)${provTag}.`);
    } else if (fairValueConfidence === 'LOW') {
      missing.push('highConfidenceFV');
    }
  } else {
    missing.push('fairValue');
  }

  // 5B. Quality, growth & balance sheet (40%)
  const qualityParts: WeightedItem[] = [];
  const isBank = /bank/i.test(stock.sector || '');

  if (isFiniteNum(indicators.roe)) {
    const r = indicators.roe;
    qualityParts.push({
      score: r >= 25 ? 90 : r >= 15 ? 50 : r >= 8 ? 10 : r >= 0 ? -35 : -80,
      weight: 0.25,
    });
  } else {
    missing.push('roe');
  }

  if (isFiniteNum(indicators.netMargin)) {
    const nm = indicators.netMargin;
    qualityParts.push({
      score: nm >= 20 ? 75 : nm >= 10 ? 35 : nm >= 0 ? 0 : -75,
      weight: 0.20,
    });
  } else {
    missing.push('netMargin');
  }

  if (!isBank) {
    if (isFiniteNum(indicators.debtToEquity)) {
      const de = indicators.debtToEquity;
      qualityParts.push({
        score: de < 0.5 ? 65 : de <= 1.2 ? 20 : de <= 2.5 ? -30 : -80,
        weight: 0.20,
      });
    } else {
      missing.push('debtToEquity');
    }
  }

  if (isFiniteNum(indicators.revenueGrowthYoy)) {
    const g = indicators.revenueGrowthYoy;
    qualityParts.push({
      score: g >= 20 ? 75 : g >= 5 ? 35 : g >= -5 ? 0 : -60,
      weight: 0.15,
    });
  } else {
    missing.push('revenueGrowthYoy');
  }

  if (isFiniteNum(indicators.freeCashFlowTtm)) {
    qualityParts.push({
      score: indicators.freeCashFlowTtm > 0 ? 50 : -45,
      weight: 0.10,
    });
  } else {
    missing.push('freeCashFlowTtm');
  }

  if (isFiniteNum(quote.dividendYield) && quote.dividendYield > 0) {
    qualityParts.push({
      score: quote.dividendYield >= 6 ? 55 : quote.dividendYield >= 2 ? 25 : 5,
      weight: 0.10,
    });
  } else {
    missing.push('dividendYield');
  }

  const qualityResult = weightedAverage(qualityParts);
  const overall = weightedAverage([
    { score: valuationScore, weight: 0.60 },
    { score: qualityResult.score, weight: 0.40 },
  ]);

  if (qualityResult.score !== null && qualityResult.score >= 45) {
    reasons.push(`🏛️ جودة مالية عالية وربحية قوية.`);
  } else if (qualityResult.score !== null && qualityResult.score <= -35) {
    reasons.push(`⚠️ ضعف في المؤشرات المالية أو الملاءة.`);
  }

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.fundamentalValuation,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}

/**
 * Pillar 6: Macro, FX, News & Catalyst Context (10%)
 * - Market Regime (45%)
 * - USD/EGP FX sensitivity (20%)
 * - Market Breadth % > EMA50 (10%)
 * - News Sentiment (15%)
 * - Catalyst / Disclosure Impact (10%)
 */
export function scoreMacroContext(
  stock: StockMeta,
  marketRegime: MarketRegime,
  usdEgpRate?: number,
  marketBreadthPercent?: number,
  newsSentimentScore?: number | null,
  catalystScore?: number | null
): PillarScoreDetail {
  const reasons: string[] = [];
  const missing: string[] = [];

  let regimeScore: number | null = null;
  if (marketRegime === 'BULLISH') {
    regimeScore = 65;
  } else if (marketRegime === 'NEUTRAL') {
    regimeScore = 0;
  } else if (marketRegime === 'BEARISH') {
    regimeScore = -70;
    reasons.push(`⚠️ السوق العام في وضع حذر/هابط (Risk-Off).`);
  } else {
    missing.push('marketRegime');
  }

  let fxScore: number | null = null;
  const effectiveFx = isFiniteNum(usdEgpRate) && usdEgpRate > 0 ? usdEgpRate : null;
  if (effectiveFx !== null) {
    const fxSens = getStockFxSensitivity(stock.sector);
    const devalPct = (effectiveFx - BASE_USD_EGP_RATE) / BASE_USD_EGP_RATE;
    fxScore = Number(clamp(fxSens * devalPct * 1500, -80, 80).toFixed(2));
    if (fxScore >= 25) {
      reasons.push(`💵 استفادة إيجابية من تسعير الدولار (${effectiveFx.toFixed(2)} ج.م).`);
    } else if (fxScore <= -25) {
      reasons.push(`💵 ضغط تكلفة استيراد بسبب سعر الصرف (${effectiveFx.toFixed(2)} ج.م).`);
    }
  } else {
    missing.push('usdEgpRate');
  }

  let breadthScore: number | null = null;
  if (isFiniteNum(marketBreadthPercent)) {
    breadthScore = Number(clamp((marketBreadthPercent - 50) * 2, -100, 100).toFixed(2));
    if (marketBreadthPercent >= 65) {
      reasons.push(`📊 اتساع سوقي قوي (${marketBreadthPercent}% من الأسهم أعلى EMA50).`);
    } else if (marketBreadthPercent <= 35) {
      reasons.push(`📊 ضعف الاتساع السوقي (${marketBreadthPercent}% فقط أعلى EMA50).`);
    }
  } else {
    missing.push('marketBreadth');
  }

  const sentimentScore: number | null = isFiniteNum(newsSentimentScore) ? clamp(newsSentimentScore, -100, 100) : null;
  if (sentimentScore !== null) {
    if (sentimentScore >= 25) {
      reasons.push(`📰 توجه إخباري إيجابي للسهم (+${sentimentScore.toFixed(0)}).`);
    } else if (sentimentScore <= -25) {
      reasons.push(`📰 توجه إخباري سلبي للسهم (${sentimentScore.toFixed(0)}).`);
    }
  } else {
    missing.push('newsSentiment');
  }

  const catScore: number | null = isFiniteNum(catalystScore) ? clamp(catalystScore, -100, 100) : null;
  if (catScore !== null) {
    if (catScore >= 25) {
      reasons.push(`📣 محفز إيجابي معلن مؤخراً.`);
    } else if (catScore <= -25) {
      reasons.push(`📣 إفصاح سلبي حديث يتطلب الحذر.`);
    }
  } else {
    missing.push('catalystScore');
  }

  const overall = weightedAverage([
    { score: regimeScore, weight: 0.45 },
    { score: fxScore, weight: 0.20 },
    { score: breadthScore, weight: 0.10 },
    { score: sentimentScore, weight: 0.15 },
    { score: catScore, weight: 0.10 },
  ]);

  return {
    score: overall.score,
    weight: PILLAR_WEIGHTS.macroContext,
    completeness: overall.completeness,
    reasons,
    missing,
  };
}
