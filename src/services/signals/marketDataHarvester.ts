import fs from 'fs';
import path from 'path';
import Parser from 'rss-parser';
import { StockMeta } from '../../constants/stocks';
import { CatalystEventType, InvestorFlowData, InvestorFlowSnapshot } from '../../types/stock';
import { logger } from '../logger';
import { getCairoDateParts } from './egxCalendar';
import { CatalystCatalog, CatalystEvent } from './catalystService';

export function classifyCatalystHeadline(
  text: string
): { type: CatalystEventType; impact: 'POSITIVE' | 'NEGATIVE' | 'NEUTRAL' } | null {
  if (!text || !text.trim()) return null;

  if (/إيقاف\s*(?:التداول|السهم)|وقف\s*التداول|\bsuspended\b|\btrading\s*halt\b/i.test(text)) {
    return { type: 'SUSPENDED', impact: 'NEGATIVE' };
  }
  if (/توزيع(?:ات)?\s*(?:كوبون|أرباح|نقدية)|نهاية\s*الحق\s*في\s*الكوبون|\bex-?dividend\b|\bcash\s*dividend\b/i.test(text)) {
    return { type: 'EX_DIVIDEND', impact: 'POSITIVE' };
  }
  if (/زيادة\s*رأس\s*المال|اكتتاب\s*زيادة|\brights\s*issue\b/i.test(text)) {
    return { type: 'RIGHTS_ISSUE', impact: 'NEUTRAL' };
  }
  if (/تجزئة\s*(?:السهم|القيمة\s*الاسمية)|\bstock\s*split\b/i.test(text)) {
    return { type: 'SPLIT', impact: 'POSITIVE' };
  }
  if (/نتائج\s*أعمال|القوائم\s*المالية|صافي\s*(?:الربح|الأرباح|خسارة)|\bearnings\s*release\b/i.test(text)) {
    if (/نمو|ارتفاع|قفز|قياسي|\bgrowth\b|\brecord\b|\bbeat\b/i.test(text)) {
      return { type: 'EARNINGS', impact: 'POSITIVE' };
    }
    if (/تراجع|انخفاض|خسار|خسائر|هبوط|\bloss\b|\bdecline\b/i.test(text)) {
      return { type: 'EARNINGS', impact: 'NEGATIVE' };
    }
    return { type: 'EARNINGS', impact: 'NEUTRAL' };
  }
  return null;
}

function parseArabicAmount(rawNum: string, unit: string): number {
  const cleaned = rawNum.replace(/,/g, '').replace(/[^\d.]/g, '');
  const val = Number(cleaned);
  if (!Number.isFinite(val) || val <= 0) return 0;
  return /مليار/.test(unit) ? Math.round(val * 1_000_000_000) : Math.round(val * 1_000_000);
}

function extractActorNetFlow(text: string, actorPattern: string): number | undefined {
  // Pattern 1: actor ... صافي شراء/بيع ... number مليون/مليار
  const p1 = new RegExp(
    `(?:${actorPattern})[^.،\\n]{0,40}صافي\\s*(شراء|بيع)[^\\d]{0,20}([\\d.,]+)\\s*(مليون|مليار)`,
    'i'
  );
  const m1 = text.match(p1);
  if (m1) {
    const mag = parseArabicAmount(m1[2], m1[3]);
    if (mag > 0) return m1[1] === 'شراء' ? mag : -mag;
  }

  // Pattern 2: صافي شراء/بيع ... actor ... number مليون/مليار
  const p2 = new RegExp(
    `صافي\\s*(شراء|بيع)[^.،\\n]{0,30}(?:${actorPattern})[^\\d]{0,20}([\\d.,]+)\\s*(مليون|مليار)`,
    'i'
  );
  const m2 = text.match(p2);
  if (m2) {
    const mag = parseArabicAmount(m2[2], m2[3]);
    if (mag > 0) return m2[1] === 'شراء' ? mag : -mag;
  }
  return undefined;
}

export function parseArabicFlowHeadline(text: string): Partial<InvestorFlowSnapshot> {
  if (!text || !text.trim()) return {};
  const result: Partial<InvestorFlowSnapshot> = {};

  const inst = extractActorNetFlow(text, 'المؤسسات');
  if (inst !== undefined) result.institutionsNetEgp = inst;

  const foreign = extractActorNetFlow(text, 'الأجانب|الاجانب');
  if (foreign !== undefined) result.foreignNetEgp = foreign;

  const arab = extractActorNetFlow(text, 'العرب');
  if (arab !== undefined) result.arabNetEgp = arab;

  return result;
}

export async function harvestCatalystsFromRss(
  watchlist: StockMeta[],
  customFilePath?: string
): Promise<number> {
  const filePath = customFilePath || path.join(process.cwd(), 'data', 'catalysts.json');
  const parser = new Parser();

  let catalog: CatalystCatalog = { blackoutWindowDays: 3, events: [] };
  if (fs.existsSync(filePath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      if (parsed && Array.isArray(parsed.events)) {
        catalog = {
          updatedAt: parsed.updatedAt,
          blackoutWindowDays: Number(parsed.blackoutWindowDays) || 3,
          events: parsed.events,
        };
      }
    } catch (_) {
      // Keep default catalog
    }
  }

  try {
    const query =
      '"البورصة المصرية" ("إيقاف التداول" OR "توزيع كوبون" OR "تجزئة السهم" OR "زيادة رأس المال" OR "نتائج أعمال") when:7d';
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ar&gl=EG&ceid=EG:ar`;
    const feed = await parser.parseURL(url);
    const items = feed.items || [];

    let added = 0;
    const existingKeys = new Set(
      catalog.events.map((e) => `${e.symbol.toUpperCase()}|${e.type}|${e.date}`)
    );

    for (const item of items) {
      const text = `${item.title || ''} ${item.contentSnippet || ''}`;
      const cls = classifyCatalystHeadline(text);
      if (!cls) continue;

      const pubDate = item.pubDate ? new Date(item.pubDate) : new Date();
      const dateStr = getCairoDateParts(
        Number.isNaN(pubDate.getTime()) ? new Date() : pubDate
      ).dateStr;

      for (const stock of watchlist) {
        const sym = stock.symbol.toUpperCase();
        const nameAr = (stock.nameAr || '').trim();
        const matched =
          (nameAr.length >= 4 && text.includes(nameAr)) ||
          new RegExp(`\\b${sym}\\b`, 'i').test(text);
        if (!matched) continue;

        const key = `${sym}|${cls.type}|${dateStr}`;
        if (existingKeys.has(key)) continue;

        const ev: CatalystEvent = {
          symbol: sym,
          type: cls.type,
          date: dateStr,
          description: (item.title || '').slice(0, 140),
          impact: cls.impact,
        };
        catalog.events.push(ev);
        existingKeys.add(key);
        added++;
      }
    }

    if (added > 0) {
      catalog.updatedAt = new Date().toISOString();
      const dir = path.dirname(filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(filePath, JSON.stringify(catalog, null, 2), 'utf-8');
      logger.info(`📰 [CatalystHarvester] Added ${added} new catalyst event(s) to ${filePath}`);
    }
    return added;
  } catch (err) {
    logger.error(`❌ [CatalystHarvester] Error harvesting catalysts: ${err}`);
    return 0;
  }
}

export async function harvestMarketInvestorFlows(customFilePath?: string): Promise<boolean> {
  const filePath = customFilePath || path.join(process.cwd(), 'data', 'investor_flows.json');
  const parser = new Parser();

  try {
    const query =
      '"البورصة المصرية" ("المؤسسات" OR "الأجانب" OR "العرب") ("صافي شراء" OR "صافي بيع") when:3d';
    const url = `https://news.google.com/rss/search?q=${encodeURIComponent(query)}&hl=ar&gl=EG&ceid=EG:ar`;
    const feed = await parser.parseURL(url);
    const items = feed.items || [];

    const market: InvestorFlowSnapshot = {};
    for (const item of items) {
      const text = `${item.title || ''} ${item.contentSnippet || ''}`;
      const parsed = parseArabicFlowHeadline(text);
      if (parsed.institutionsNetEgp !== undefined && market.institutionsNetEgp === undefined) {
        market.institutionsNetEgp = parsed.institutionsNetEgp;
      }
      if (parsed.foreignNetEgp !== undefined && market.foreignNetEgp === undefined) {
        market.foreignNetEgp = parsed.foreignNetEgp;
      }
      if (parsed.arabNetEgp !== undefined && market.arabNetEgp === undefined) {
        market.arabNetEgp = parsed.arabNetEgp;
      }
    }

    const hasAny =
      market.institutionsNetEgp !== undefined ||
      market.foreignNetEgp !== undefined ||
      market.arabNetEgp !== undefined;
    if (!hasAny) {
      logger.info('ℹ️ [FlowHarvester] No structured investor flow figures found in recent RSS.');
      return false;
    }

    let existing: InvestorFlowData = { bySymbol: {} };
    if (fs.existsSync(filePath)) {
      try {
        existing = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
      } catch (_) {
        existing = { bySymbol: {} };
      }
    }

    const updated: InvestorFlowData = {
      date: getCairoDateParts().dateStr,
      source: 'Google News RSS (EGX Daily Flows)',
      market: {
        ...(existing.market || {}),
        ...market,
      },
      bySymbol: existing.bySymbol || {},
    };

    const dir = path.dirname(filePath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(updated, null, 2), 'utf-8');
    logger.info(`🏦 [FlowHarvester] Updated ${filePath}: ${JSON.stringify(market)}`);
    return true;
  } catch (err) {
    logger.error(`❌ [FlowHarvester] Error harvesting investor flows: ${err}`);
    return false;
  }
}
