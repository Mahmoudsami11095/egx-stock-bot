import fs from 'fs';
import path from 'path';
import { InvestorFlowData, InvestorFlowSnapshot } from '../../types/stock';
import { clamp } from './factors';

let cachedFlows: InvestorFlowData | null = null;
let cachedFlowsTime = 0;
const CACHE_TTL_MS = 60_000;

export function loadInvestorFlows(customPath?: string): InvestorFlowData {
  const now = Date.now();
  if (!customPath && cachedFlows && now - cachedFlowsTime < CACHE_TTL_MS) {
    return cachedFlows;
  }

  const candidatePaths = customPath
    ? [customPath]
    : [
        path.join(process.cwd(), 'data', 'investor_flows.json'),
        path.join(__dirname, '..', '..', '..', 'data', 'investor_flows.json'),
        path.join(__dirname, '..', '..', 'data', 'investor_flows.json'),
      ];

  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const data: InvestorFlowData = {
            date: parsed.date,
            source: parsed.source,
            market: parsed.market,
            bySymbol: parsed.bySymbol || {},
          };
          if (!customPath) {
            cachedFlows = data;
            cachedFlowsTime = now;
          }
          return data;
        }
      }
    } catch (_) {
      // Try next path
    }
  }

  const empty: InvestorFlowData = { market: {}, bySymbol: {} };
  if (!customPath) {
    cachedFlows = empty;
    cachedFlowsTime = now;
  }
  return empty;
}

function isNonZeroNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v !== 0;
}

function scoreFlowSnapshot(snap: InvestorFlowSnapshot, isSymbolLevel: boolean): number | null {
  const inst = isNonZeroNum(snap.institutionsNetEgp) ? snap.institutionsNetEgp : null;
  const foreign = typeof snap.foreignNetEgp === 'number' && Number.isFinite(snap.foreignNetEgp) ? snap.foreignNetEgp : 0;
  const arab = typeof snap.arabNetEgp === 'number' && Number.isFinite(snap.arabNetEgp) ? snap.arabNetEgp : 0;
  const crossBorder = foreign + arab !== 0 ? foreign + arab : null;

  if (inst === null && crossBorder === null) {
    return null;
  }

  const instScale = isSymbolLevel ? 15_000_000 : 150_000_000;
  const cbScale = isSymbolLevel ? 10_000_000 : 100_000_000;

  let totalWeight = 0;
  let weightedSum = 0;

  if (inst !== null) {
    totalWeight += 0.60;
    weightedSum += clamp((inst / instScale) * 100, -100, 100) * 0.60;
  }
  if (crossBorder !== null) {
    totalWeight += 0.40;
    weightedSum += clamp((crossBorder / cbScale) * 100, -100, 100) * 0.40;
  }

  return totalWeight > 0 ? Number(clamp(weightedSum / totalWeight, -100, 100).toFixed(2)) : null;
}

/**
 * Computes investor-type flow score in [-100, +100].
 * Prefers symbol-specific flows, falls back to market-wide EGX flows.
 * Returns null when all flow values are zero/absent so Pillar 3 renormalizes cleanly.
 */
export function computeInvestorFlowScore(
  symbol: string,
  data?: InvestorFlowData
): number | null {
  if (!data) return null;
  const symKey = symbol.toUpperCase();
  const symSnap = data.bySymbol?.[symKey];
  if (symSnap) {
    const score = scoreFlowSnapshot(symSnap, true);
    if (score !== null) return score;
  }

  if (data.market) {
    return scoreFlowSnapshot(data.market, false);
  }
  return null;
}
