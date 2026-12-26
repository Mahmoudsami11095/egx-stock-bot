import fs from 'fs';
import path from 'path';
import { CatalystEventType, CatalystStatus } from '../../types/stock';
import { getCairoDateParts } from './egxCalendar';
import { clamp } from './factors';

export interface CatalystEvent {
  symbol: string;
  type: CatalystEventType;
  date: string; // YYYY-MM-DD
  endDate?: string; // Optional YYYY-MM-DD for SUSPENDED periods
  description: string;
  impact?: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL';
}

export interface CatalystCatalog {
  updatedAt?: string;
  blackoutWindowDays?: number;
  events: CatalystEvent[];
}

let cachedCatalog: CatalystCatalog | null = null;
let cachedCatalogTime = 0;
const CACHE_TTL_MS = 60_000;

export function loadCatalysts(customPath?: string): CatalystCatalog {
  const now = Date.now();
  if (!customPath && cachedCatalog && now - cachedCatalogTime < CACHE_TTL_MS) {
    return cachedCatalog;
  }

  const candidatePaths = customPath
    ? [customPath]
    : [
        path.join(process.cwd(), 'data', 'catalysts.json'),
        path.join(__dirname, '..', '..', '..', 'data', 'catalysts.json'),
        path.join(__dirname, '..', '..', 'data', 'catalysts.json'),
      ];

  for (const p of candidatePaths) {
    try {
      if (fs.existsSync(p)) {
        const raw = fs.readFileSync(p, 'utf-8');
        const parsed = JSON.parse(raw);
        if (parsed && Array.isArray(parsed.events)) {
          const catalog: CatalystCatalog = {
            updatedAt: parsed.updatedAt,
            blackoutWindowDays: Number(parsed.blackoutWindowDays) || 3,
            events: parsed.events,
          };
          if (!customPath) {
            cachedCatalog = catalog;
            cachedCatalogTime = now;
          }
          return catalog;
        }
      }
    } catch (_) {
      // Try next path
    }
  }

  const empty: CatalystCatalog = { blackoutWindowDays: 3, events: [] };
  if (!customPath) {
    cachedCatalog = empty;
    cachedCatalogTime = now;
  }
  return empty;
}

function diffDaysUtc(dateStrA: string, dateStrB: string): number {
  const a = Date.parse(`${dateStrA}T00:00:00Z`);
  const b = Date.parse(`${dateStrB}T00:00:00Z`);
  if (!Number.isFinite(a) || !Number.isFinite(b)) return 9999;
  return Math.round((a - b) / (24 * 3600 * 1000));
}

const BLACKOUT_TYPES = new Set<CatalystEventType>([
  'EARNINGS',
  'EX_DIVIDEND',
  'RIGHTS_ISSUE',
  'SPLIT',
]);

export function evaluateCatalystStatus(
  symbol: string,
  nowDate: Date = new Date(),
  catalog?: CatalystCatalog
): CatalystStatus {
  const cat = catalog || loadCatalysts();
  const sym = symbol.toUpperCase();
  const todayStr = getCairoDateParts(nowDate).dateStr;
  const windowDays = cat.blackoutWindowDays ?? 3;

  const matching = (cat.events || []).filter(
    (e) => e && e.symbol && e.symbol.toUpperCase() === sym && e.date
  );

  let isSuspended = false;
  let inBlackoutWindow = false;
  const activeEvents: CatalystStatus['activeEvents'] = [];
  const disclosureScores: number[] = [];

  for (const ev of matching) {
    const daysAhead = diffDaysUtc(ev.date, todayStr);

    if (ev.type === 'SUSPENDED') {
      const stillActive = ev.endDate
        ? diffDaysUtc(ev.endDate, todayStr) >= 0
        : daysAhead <= 0 && daysAhead >= -30;
      if (stillActive) {
        isSuspended = true;
        activeEvents.push({
          type: ev.type,
          date: ev.date,
          description: ev.description,
          impact: ev.impact || 'NEGATIVE',
        });
      }
      continue;
    }

    if (BLACKOUT_TYPES.has(ev.type) && Math.abs(daysAhead) <= windowDays) {
      inBlackoutWindow = true;
      activeEvents.push({
        type: ev.type,
        date: ev.date,
        description: ev.description,
        impact: ev.impact,
      });
    }

    if (Math.abs(daysAhead) <= 7 && ev.impact) {
      if (ev.impact === 'POSITIVE') disclosureScores.push(60);
      else if (ev.impact === 'NEGATIVE') disclosureScores.push(-60);
      if (!activeEvents.some((a) => a.type === ev.type && a.date === ev.date)) {
        activeEvents.push({
          type: ev.type,
          date: ev.date,
          description: ev.description,
          impact: ev.impact,
        });
      }
    }
  }

  const catalystScore =
    disclosureScores.length > 0
      ? Number(
          clamp(
            disclosureScores.reduce((a, b) => a + b, 0) / disclosureScores.length,
            -100,
            100
          ).toFixed(2)
        )
      : null;

  return {
    isSuspended,
    inBlackoutWindow,
    activeEvents,
    catalystScore,
  };
}

const POSITIVE_PATTERNS: RegExp[] = [
  /نمو\s*(?:في\s*)?(?:الأرباح|صافي\s*الربح|الإيرادات)/i,
  /قفز(?:ة|ت)?\s*(?:في\s*)?(?:الأرباح|صافي\s*الربح|الإيرادات)/i,
  /ارتفاع\s*(?:صافي\s*)?(?:الأرباح|الربح|الإيرادات)/i,
  /أرباح\s*قياسية/i,
  /توزيع(?:ات)?\s*(?:كوبون|أرباح|نقدية)/i,
  /زيادة\s*(?:الإيرادات|المبيعات|رأس\s*المال\s*المجاني)/i,
  /استحواذ|توسعات|صفقة\s*كبرى|ترقية\s*تصنيف/i,
  /\bprofit\s*growth\b|\brecord\s*profit\b|\bdividend\b|\bbeat\b|\bsurge\b|\bacquisition\b|\bexpansion\b/i,
];

const NEGATIVE_PATTERNS: RegExp[] = [
  /تراجع\s*(?:في\s*)?(?:الأرباح|صافي\s*الربح|الإيرادات)/i,
  /انخفاض\s*(?:صافي\s*)?(?:الأرباح|الربح|الإيرادات)/i,
  /خسائر|تحول\s*للخسارة|عجز\s*مالي/i,
  /هبوط\s*(?:حاد|الأرباح|السهم)/i,
  /إيقاف\s*(?:التداول|السهم)|وقف\s*التداول/i,
  /غرامة|غرامات|تحقيق\s*رقابي|مخالفات|تخفيض\s*تصنيف/i,
  /\bloss(?:es)?\b|\bdecline\b|\bsuspended\b|\bpenalty\b|\bdowngrade\b|\bprobe\b|\bdefault\b/i,
];

/**
 * Deterministic Arabic & English EGX news headline sentiment scorer.
 * Returns score in [-100, +100], or null if no financial sentiment keywords matched.
 */
export function scoreNewsSnippetsSentiment(
  snippets: Array<{ title?: string; snippet?: string }>
): number | null {
  if (!Array.isArray(snippets) || snippets.length === 0) return null;

  let posHits = 0;
  let negHits = 0;

  for (const s of snippets) {
    const text = `${s.title || ''} ${s.snippet || ''}`.trim();
    if (!text) continue;
    for (const re of POSITIVE_PATTERNS) {
      if (re.test(text)) posHits++;
    }
    for (const re of NEGATIVE_PATTERNS) {
      if (re.test(text)) negHits++;
    }
  }

  const total = posHits + negHits;
  if (total === 0) return null;

  const raw = ((posHits - negHits) / Math.max(total, 2)) * 100;
  return Number(clamp(raw, -100, 100).toFixed(2));
}
