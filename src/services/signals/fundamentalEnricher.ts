import fs from 'fs';
import https from 'https';
import path from 'path';

export interface StockasticEntry {
  symbol: string;
  netIncome?: number;
  revenue?: number;
  grossProfit?: number;
  eps?: number;
  peRatio?: number;
  period?: string;
  currency?: string;
}

export interface FourQuartersEntry {
  trailing4QSum: number;
  quarterCount: number;
  periodLabel: string;
}

export interface EnrichedFundamentalsResult {
  eps?: number;
  epsConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
  netMargin?: number;
  provenance: string;
}

let stockasticCache: Record<string, StockasticEntry> | null = null;
let stockasticCacheTime = 0;
const STOCKASTIC_CACHE_TTL_MS = 60_000;

export function loadStockasticLive(): Record<string, StockasticEntry> {
  const now = Date.now();
  if (stockasticCache && now - stockasticCacheTime < STOCKASTIC_CACHE_TTL_MS) {
    return stockasticCache;
  }

  const candidatePaths = [
    path.join(process.cwd(), 'data', 'stockastic-live.json'),
    path.join(__dirname, '..', '..', '..', 'data', 'stockastic-live.json'),
    path.join(__dirname, '..', '..', 'data', 'stockastic-live.json'),
    path.join(process.cwd(), 'frontend', 'data', 'stockastic-live.json'),
  ];

  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
          const normalized: Record<string, StockasticEntry> = {};
          for (const [k, v] of Object.entries(parsed)) {
            if (v && typeof v === 'object') {
              normalized[k.toUpperCase()] = v as StockasticEntry;
            }
          }
          stockasticCache = normalized;
          stockasticCacheTime = now;
          return normalized;
        }
      }
    } catch (_) {
      // Try next path
    }
  }

  stockasticCache = {};
  stockasticCacheTime = now;
  return stockasticCache;
}

function parsePeriodMonths(quarterStr?: string): number {
  const q = String(quarterStr || '').toLowerCase();
  if (/full|annual|fy|12|سنو|كامل/i.test(q)) return 12;
  if (/9\s*m|nine|q3|ثالث|9\s*أشهر|تسعة/i.test(q)) return 9;
  if (/6\s*m|half|h1|q2|نصف|ثاني|6\s*أشهر|ستة/i.test(q)) return 6;
  if (/3\s*m|q1|أول|3\s*أشهر|ثلاثة/i.test(q)) return 3;
  return 12;
}

function calculateFourQuartersFromRows(rows: any[], override?: any): FourQuartersEntry | null {
  const byYear = new Map<number, { q1?: number; q2?: number; q3?: number; fy?: number }>();

  for (const r of rows || []) {
    const val = typeof r.announced === 'number' ? r.announced : parseFloat(r.announced);
    const year = parseInt(String(r.year), 10);
    if (!Number.isFinite(val) || !Number.isFinite(year)) continue;

    const pMonths = parsePeriodMonths(r.quarter);
    const bucket = byYear.get(year) || {};
    if (pMonths === 3 && bucket.q1 === undefined) bucket.q1 = val;
    else if (pMonths === 6 && bucket.q2 === undefined) bucket.q2 = val;
    else if (pMonths === 9 && bucket.q3 === undefined) bucket.q3 = val;
    else if (pMonths === 12 && bucket.fy === undefined) bucket.fy = val;
    byYear.set(year, bucket);
  }

  const years = Array.from(byYear.keys()).sort((a, b) => a - b);
  const quarters: Array<{ value: number; count: number }> = [];

  for (const year of years) {
    const y = byYear.get(year)!;
    if (y.q1 !== undefined) quarters.push({ value: y.q1, count: 1 });
    if (y.q2 !== undefined) {
      if (y.q1 !== undefined) quarters.push({ value: y.q2 - y.q1, count: 1 });
      else quarters.push({ value: y.q2, count: 2 });
    }
    if (y.q3 !== undefined) {
      if (y.q2 !== undefined) quarters.push({ value: y.q3 - y.q2, count: 1 });
      else quarters.push({ value: y.q3, count: 3 });
    }
    if (y.fy !== undefined) {
      if (y.q3 !== undefined) quarters.push({ value: y.fy - y.q3, count: 1 });
      else if (y.q2 !== undefined) quarters.push({ value: y.fy - y.q2, count: 2 });
      else if (y.q1 !== undefined) quarters.push({ value: y.fy - y.q1, count: 3 });
      else quarters.push({ value: y.fy, count: 4 });
    }
  }

  if (quarters.length === 0 && override && typeof override.netProfit === 'number' && override.netProfit > 0) {
    const pMonths = Number(override.periodMonths) || 12;
    const annualized = override.netProfit * (12 / pMonths);
    return {
      trailing4QSum: Number(annualized.toFixed(2)),
      quarterCount: 4,
      periodLabel: pMonths === 12 ? 'سنوي كامل (مدقق)' : `معدل سنوي (${pMonths} أشهر)`,
    };
  }

  if (quarters.length === 0) return null;

  let count = 0;
  let sum = 0;
  for (let i = quarters.length - 1; i >= 0; i--) {
    const q = quarters[i];
    if (count + q.count <= 4) {
      sum += q.value;
      count += q.count;
    } else {
      break;
    }
  }

  if (count === 0) return null;
  return {
    trailing4QSum: Number(sum.toFixed(2)),
    quarterCount: count,
    periodLabel: count === 4 ? 'مجموع 4 أرباع (TTM)' : `مجموع ${count} أرباع`,
  };
}

let fourQCache: Map<string, FourQuartersEntry> | null = null;
let fourQCacheTime = 0;
const FOUR_Q_CACHE_TTL_MS = 5 * 60_000;

export async function fetchMubasherFourQuartersMap(
  localOverrides: Record<string, any> = {}
): Promise<Map<string, FourQuartersEntry>> {
  const now = Date.now();
  if (fourQCache && now - fourQCacheTime < FOUR_Q_CACHE_TTL_MS) {
    return fourQCache;
  }

  return new Promise((resolve) => {
    const buildFallback = (): Map<string, FourQuartersEntry> => {
      if (fourQCache) return fourQCache;
      const m = new Map<string, FourQuartersEntry>();
      for (const [sym, ov] of Object.entries(localOverrides || {})) {
        const res = calculateFourQuartersFromRows([], ov);
        if (res) m.set(sym.toUpperCase(), res);
      }
      return m;
    };

    const req = https.get(
      'https://www.mubasher.info/api/1/earnings?country=eg&size=1000',
      {
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
          Accept: 'application/json, text/plain, */*',
        },
        timeout: 5000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            const rowsBySym = new Map<string, any[]>();
            for (const r of json.rows || []) {
              const sym = String(r?.url || '').split('/').pop()?.toUpperCase();
              if (!sym) continue;
              const arr = rowsBySym.get(sym) || [];
              arr.push(r);
              rowsBySym.set(sym, arr);
            }

            const result = new Map<string, FourQuartersEntry>();
            for (const [sym, rows] of rowsBySym.entries()) {
              const entry = calculateFourQuartersFromRows(rows, localOverrides[sym]);
              if (entry) result.set(sym, entry);
            }
            for (const [sym, ov] of Object.entries(localOverrides || {})) {
              const key = sym.toUpperCase();
              if (!result.has(key)) {
                const entry = calculateFourQuartersFromRows([], ov);
                if (entry) result.set(key, entry);
              }
            }

            if (result.size > 0) {
              fourQCache = result;
              fourQCacheTime = now;
            }
            resolve(result);
          } catch (_) {
            resolve(buildFallback());
          }
        });
      }
    );

    req.on('error', () => resolve(buildFallback()));
    req.on('timeout', () => {
      req.destroy();
      resolve(buildFallback());
    });
  });
}

function isFinitePos(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v) && v > 0;
}

export interface ResolveFundamentalsParams {
  symbol: string;
  currentPrice: number;
  totalShares?: number | null;
  tvEps?: number;
  tvEpsConfidence?: 'HIGH' | 'MEDIUM' | 'LOW';
  tvNetMargin?: number;
  override?: any;
  stockasticEntry?: StockasticEntry;
  fourQEntry?: FourQuartersEntry;
  usdEgpRate?: number;
}

/**
 * Pure deterministic multi-source fundamental resolver.
 * Priority: Audited Override > Trailing 4Q TTM (Gemini/Mubasher) > Stockastic LTM > TradingView TTM.
 * Backfills missing netMargin from Stockastic (netIncome / revenue * 100) when TV lacks it.
 */
export function resolveEnrichedFundamentals(
  params: ResolveFundamentalsParams
): EnrichedFundamentalsResult {
  const {
    currentPrice,
    totalShares,
    tvEps,
    tvEpsConfidence = 'LOW',
    tvNetMargin,
    override,
    stockasticEntry,
    fourQEntry,
    usdEgpRate = 50.0,
  } = params;

  const maxSaneEps = currentPrice > 0 ? currentPrice * 1.5 : Infinity;
  let eps: number | undefined;
  let epsConfidence: 'HIGH' | 'MEDIUM' | 'LOW' = tvEpsConfidence;
  let provenance = 'TradingView TTM';
  let usedStockastic = false;

  // 1. Audited Override (highest priority when valid and non-placeholder)
  if (override && isFinitePos(override.netProfit)) {
    const isEstimated = override.source && /(Estimated|Baseline)/i.test(String(override.source));
    const isPlaceholder =
      Number(override.totalShares) === 100_000_000 && Number(override.netProfit) === 120_000_000;
    const shares = isFinitePos(override.totalShares) && Number(override.totalShares) !== 100_000_000
      ? Number(override.totalShares)
      : (isFinitePos(totalShares) ? totalShares : undefined);

    if (!isEstimated && !isPlaceholder && shares) {
      const pMonths = Number(override.periodMonths) || 12;
      const annualized = Number(override.netProfit) * (12 / pMonths);
      let candidate = annualized / shares;
      if (override.currency === 'USD' && currentPrice > 50 && candidate < currentPrice * 0.15) {
        candidate *= usdEgpRate;
      }
      if (candidate > 0 && candidate < maxSaneEps) {
        eps = Number(candidate.toFixed(2));
        epsConfidence = 'HIGH';
        provenance = 'Audited Override';
      }
    }
  }

  // 2. Trailing 4Q TTM (Mubasher / Gemini 4Q)
  if (
    eps === undefined &&
    fourQEntry &&
    fourQEntry.quarterCount === 4 &&
    isFinitePos(fourQEntry.trailing4QSum) &&
    isFinitePos(totalShares)
  ) {
    const candidate = fourQEntry.trailing4QSum / totalShares;
    if (candidate > 0 && candidate < maxSaneEps) {
      eps = Number(candidate.toFixed(2));
      epsConfidence = 'HIGH';
      provenance = 'Gemini 4Q TTM';
    }
  }

  // 3. Stockastic LTM
  if (eps === undefined && stockasticEntry && isFinitePos(stockasticEntry.eps)) {
    let candidate = stockasticEntry.eps;
    if (stockasticEntry.currency === 'USD' && currentPrice > 50 && candidate < currentPrice * 0.15) {
      candidate *= usdEgpRate;
    }
    if (candidate > 0 && candidate < maxSaneEps) {
      eps = Number(candidate.toFixed(2));
      epsConfidence = 'HIGH';
      provenance = 'Stockastic LTM';
      usedStockastic = true;
    }
  }

  // 4. TradingView TTM fallback
  if (eps === undefined && isFinitePos(tvEps)) {
    eps = Number(tvEps.toFixed(2));
    epsConfidence = tvEpsConfidence;
    provenance = 'TradingView TTM';
  }

  // Backfill missing Net Margin from Stockastic LTM
  let netMargin = typeof tvNetMargin === 'number' && Number.isFinite(tvNetMargin) ? tvNetMargin : undefined;
  if (
    netMargin === undefined &&
    stockasticEntry &&
    typeof stockasticEntry.netIncome === 'number' &&
    Number.isFinite(stockasticEntry.netIncome) &&
    isFinitePos(stockasticEntry.revenue)
  ) {
    netMargin = Number(((stockasticEntry.netIncome / stockasticEntry.revenue) * 100).toFixed(2));
    if (!usedStockastic) {
      provenance = `${provenance} + Stockastic Margin`;
    }
  }

  return { eps, epsConfidence, netMargin, provenance };
}
