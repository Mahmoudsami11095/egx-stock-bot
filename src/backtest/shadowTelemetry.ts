export interface SignalHistoryRecord {
  symbol: string;
  signalType: string;
  signalConfidence?: string;
  dataCompletenessPercent?: number;
  activeVetoes?: string[];
  currentPrice?: number;
}

export interface ShadowTelemetrySummary {
  totalSignals: number;
  bySignalType: Record<string, number>;
  byConfidence: Record<string, number>;
  topVetoes: Record<string, number>;
  avgCompletenessPercent: number;
  buyEvaluatedCount: number;
  buyWinRatePercent: number;
  avgBuyReturnPercent: number;
}

export function evaluateShadowTelemetry(
  entries: SignalHistoryRecord[],
  latestPrices?: Map<string, number>
): ShadowTelemetrySummary {
  const bySignalType: Record<string, number> = {};
  const byConfidence: Record<string, number> = {};
  const topVetoes: Record<string, number> = {};
  let compSum = 0;
  let compCount = 0;

  let buyCount = 0;
  let buyWins = 0;
  let buyReturnSum = 0;

  for (const e of entries || []) {
    const st = e.signalType || 'UNKNOWN';
    bySignalType[st] = (bySignalType[st] || 0) + 1;

    if (e.signalConfidence) {
      byConfidence[e.signalConfidence] = (byConfidence[e.signalConfidence] || 0) + 1;
    }

    if (typeof e.dataCompletenessPercent === 'number' && Number.isFinite(e.dataCompletenessPercent)) {
      compSum += e.dataCompletenessPercent;
      compCount++;
    }

    if (Array.isArray(e.activeVetoes)) {
      for (const v of e.activeVetoes) {
        topVetoes[v] = (topVetoes[v] || 0) + 1;
      }
    }

    if (
      latestPrices &&
      (st === 'BUY' || st === 'STRONG_BUY') &&
      typeof e.currentPrice === 'number' &&
      e.currentPrice > 0
    ) {
      const nowPrice = latestPrices.get(e.symbol.toUpperCase());
      if (nowPrice !== undefined && nowPrice > 0) {
        const retPct = ((nowPrice - e.currentPrice) / e.currentPrice) * 100;
        buyCount++;
        buyReturnSum += retPct;
        if (retPct > 0) buyWins++;
      }
    }
  }

  return {
    totalSignals: entries.length,
    bySignalType,
    byConfidence,
    topVetoes,
    avgCompletenessPercent: compCount > 0 ? Number((compSum / compCount).toFixed(1)) : 0,
    buyEvaluatedCount: buyCount,
    buyWinRatePercent: buyCount > 0 ? Number(((buyWins / buyCount) * 100).toFixed(1)) : 0,
    avgBuyReturnPercent: buyCount > 0 ? Number((buyReturnSum / buyCount).toFixed(2)) : 0,
  };
}
