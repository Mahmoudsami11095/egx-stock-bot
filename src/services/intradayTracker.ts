import fs from 'fs';
import path from 'path';
import { IntradayTrade, StockAnalysisResult, TradeStrategy } from '../types/stock';
import signalEngineConfig from '../config/signalEngineConfig.json';
import { logger } from './logger';
import { TelegramBotService } from '../bot/telegramBot';
import { escapeHtml } from '../bot/templates';
import {
  getCairoDateParts,
  isEgxAfterClose,
  isEgxLateSessionCutoff,
  isEgxMarketOpen,
  isEgxOpeningCooldown,
} from './signals/egxCalendar';
import { resolveCanonicalSector } from './signals/sectorRotationService';

interface StrategyOpenCandidate {
  strategy: TradeStrategy;
  analysis: StockAnalysisResult;
  signal: 'BUY' | 'STRONG_BUY';
  entryPrice: number;
  targetPrice: number;
  stopLossPrice: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  reasons: string[];
  maxConcurrent: number;
  maxPerSector: number;
  reopenCooldownMinutes: number;
  banSameDayAfterStop: boolean;
  minPriceEgp: number;
  minAdvEgp: number;
  blockedVetoes: string[];
  requireMinTpGainRatio?: number;
  requireMinRrTp1?: number;
}

export class IntradayTrackerService {
  private filePath: string;
  private trades: IntradayTrade[] = [];
  private closeFullAtTp1Override?: boolean;
  private autoCloseAtSessionEndOverride?: boolean;
  private maxConcurrentStrategiesPerSymbol: number;
  private halalOnlyAutoTrades: boolean;

  constructor(
    customFilePath?: string,
    options?: {
      closeFullAtTp1?: boolean;
      autoCloseAtSessionEnd?: boolean;
      maxConcurrentStrategiesPerSymbol?: number;
      halalOnlyAutoTrades?: boolean;
    }
  ) {
    if (customFilePath) {
      this.filePath = customFilePath;
    } else {
      try {
        const dataDir = path.join(process.cwd(), 'data');
        if (!fs.existsSync(dataDir)) fs.mkdirSync(dataDir, { recursive: true });
        this.filePath = path.join(dataDir, 'intraday_trades.json');
      } catch (_) {
        this.filePath = path.join('/tmp', 'intraday_trades.json');
      }
    }
    this.closeFullAtTp1Override = options?.closeFullAtTp1;
    this.autoCloseAtSessionEndOverride = options?.autoCloseAtSessionEnd;
    this.maxConcurrentStrategiesPerSymbol =
      options?.maxConcurrentStrategiesPerSymbol ??
      (signalEngineConfig as any).tradeTracking?.maxConcurrentStrategiesPerSymbol ??
      1;
    this.halalOnlyAutoTrades =
      options?.halalOnlyAutoTrades ??
      (process.env.AUTO_TRADE_HALAL_ONLY === 'true' ||
        ((signalEngineConfig as any).tradeTracking?.halalOnlyAutoTrades ?? false));
    this.loadTrades();
  }

  private isCloseFullAtTp1(strategy: TradeStrategy): boolean {
    if (this.closeFullAtTp1Override !== undefined) {
      return this.closeFullAtTp1Override;
    }
    const cfg = signalEngineConfig as any;
    if (strategy === 'SWING') {
      return cfg.tradeTracking?.swing?.closeFullAtTp1 ?? cfg.tradeTracking?.closeFullAtTp1 ?? false;
    }
    if (strategy === 'WEEKLY') {
      return cfg.tradeTracking?.weekly?.closeFullAtTp1 ?? cfg.tradeTracking?.closeFullAtTp1 ?? true;
    }
    return cfg.intraday?.closeFullAtTp1 ?? cfg.tradeTracking?.closeFullAtTp1 ?? true;
  }

  private isAutoCloseAtSessionEnd(): boolean {
    return (
      this.autoCloseAtSessionEndOverride ??
      ((signalEngineConfig as any).intraday?.autoCloseAtSessionEnd ?? true)
    );
  }

  private getStrategy(trade: IntradayTrade): TradeStrategy {
    return trade.strategy || 'INTRADAY';
  }

  private getShariaBadge(trade: { shariaTier?: string; isHalal?: boolean; shariaStatusText?: string }): string {
    if (trade.shariaTier === 'NON_COMPLIANT' || trade.isHalal === false) {
      return '🔴 غير متوافق شرعياً';
    }
    if (trade.shariaTier === 'MARGINAL') {
      return '🟡 متوافق حدي (يتطلب تطهير)';
    }
    return '🟢 حلال (متوافق شرعياً)';
  }

  private getStrategyMeta(strategy: TradeStrategy): { labelAr: string; shortAr: string; emoji: string } {
    switch (strategy) {
      case 'SWING':
        return { labelAr: 'توصية رئيسية (Top Buy)', shortAr: 'رئيسي', emoji: '⭐' };
      case 'WEEKLY':
        return { labelAr: 'تداول أسبوعي (1-4 أسابيع)', shortAr: 'أسبوعي', emoji: '📅' };
      case 'INTRADAY':
      default:
        return { labelAr: 'مضاربة لحظية (Intraday)', shortAr: 'لحظي', emoji: '⚡' };
    }
  }

  private loadTrades(): void {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed = JSON.parse(raw);
        this.trades = Array.isArray(parsed)
          ? parsed.map((t: IntradayTrade) => ({ ...t, strategy: t.strategy || 'INTRADAY' }))
          : [];
      } catch (err) {
        logger.error(`Error loading intraday_trades.json: ${err}`);
        this.trades = [];
      }
    } else {
      this.trades = [];
    }
  }

  private saveTrades(): void {
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(this.filePath, JSON.stringify(this.trades, null, 2), 'utf-8');
    } catch (err) {
      logger.error(`Failed to save intraday_trades.json: ${err}`);
    }
  }

  public getOpenTrades(strategy?: TradeStrategy): IntradayTrade[] {
    return this.trades.filter(
      (t) => t.status === 'OPEN' && (!strategy || this.getStrategy(t) === strategy)
    );
  }

  public getClosedTrades(strategy?: TradeStrategy): IntradayTrade[] {
    return this.trades.filter(
      (t) => t.status !== 'OPEN' && (!strategy || this.getStrategy(t) === strategy)
    );
  }

  public getAllTrades(): IntradayTrade[] {
    return this.trades;
  }

  public getOpenTradesBySymbol(symbol: string): IntradayTrade[] {
    const upper = symbol.toUpperCase();
    return this.trades.filter((t) => t.symbol.toUpperCase() === upper && t.status === 'OPEN');
  }

  public getOpenTradeBySymbolAndStrategy(
    symbol: string,
    strategy: TradeStrategy
  ): IntradayTrade | undefined {
    const upper = symbol.toUpperCase();
    return this.trades.find(
      (t) =>
        t.symbol.toUpperCase() === upper &&
        t.status === 'OPEN' &&
        this.getStrategy(t) === strategy
    );
  }

  public getOpenTradeBySymbol(symbol: string): IntradayTrade | undefined {
    return this.getOpenTradesBySymbol(symbol)[0];
  }

  public clearAllTrades(): void {
    this.trades = [];
    this.saveTrades();
  }

  public async checkTradeClosures(
    updates: { symbol: string; price: number; high?: number; low?: number; nameAr?: string }[],
    telegramBot: TelegramBotService
  ): Promise<void> {
    let updated = false;

    for (const update of updates) {
      const openTrades = this.getOpenTradesBySymbol(update.symbol);
      if (openTrades.length === 0) continue;

      // Evaluate strictly against live currentPrice (never full-day high/low from before entry!)
      for (const openTrade of openTrades) {
        const closed = await this.evaluateAndCloseTrade(
          openTrade,
          update.price,
          update.price,
          update.price,
          telegramBot,
          update.nameAr
        );
        if (closed) updated = true;
      }
    }

    if (updated) {
      this.saveTrades();
    }
  }

  /**
   * Closes any OPEN INTRADAY trades from a previous Cairo date or once the EGX session ends (14:30 Cairo).
   * Multi-day SWING and WEEKLY trades are never auto-closed at session end.
   */
  public async closeEndOfDayTrades(
    latestPrices: Map<string, { price: number; nameAr?: string }>,
    telegramBot: TelegramBotService,
    now: Date = new Date(),
    force: boolean = false
  ): Promise<number> {
    const autoCloseAtSessionEnd = this.isAutoCloseAtSessionEnd();
    if (!force && !autoCloseAtSessionEnd) {
      return 0;
    }

    const todayStr = getCairoDateParts(now).dateStr;
    const afterClose = isEgxAfterClose(now);
    let closedCount = 0;

    for (const trade of this.getOpenTrades('INTRADAY')) {
      const entryDateStr = getCairoDateParts(new Date(trade.entryTime)).dateStr;
      if (entryDateStr < todayStr || afterClose) {
        const latest = latestPrices.get(trade.symbol.toUpperCase());
        const closePrice = latest?.price ?? trade.entryPrice;
        const displayName = escapeHtml(latest?.nameAr || trade.symbol);

        trade.status = 'CLOSED_EOD';
        trade.closePrice = closePrice;
        trade.closeTime = now.toISOString();
        trade.pnlPercentage = this.computeBlendedPnl(trade, closePrice);
        closedCount++;

        logger.info(`🏁 [Intraday EOD] Closed ${trade.symbol} @ ${closePrice} (${trade.pnlPercentage}%)`);
        const sign = trade.pnlPercentage >= 0 ? '+' : '';
        const message = `
🏁 <b>إغلاق توصية مضاربة لحظية بنهاية الجلسة (EOD) — ${escapeHtml(trade.symbol)}</b>

💼 سهم: <b>${escapeHtml(trade.symbol)}</b> (${displayName})
💵 سعر الدخول: <code>${trade.entryPrice} ج.م</code>
🔚 سعر الإغلاق: <code>${closePrice} ج.م</code>
📊 النتيجة: <b>${sign}${trade.pnlPercentage}%</b>
⏰ وقت التوصية: <i>${new Date(trade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
        await telegramBot.broadcastRawMessage(message);
      }
    }

    if (closedCount > 0) {
      this.saveTrades();
    }
    return closedCount;
  }

  private computeBlendedPnl(trade: IntradayTrade, exitPrice: number): number {
    if (trade.tp1Hit && trade.tp1HitPrice) {
      const leg1 = ((trade.tp1HitPrice - trade.entryPrice) / trade.entryPrice) * 100;
      const leg2 = ((exitPrice - trade.entryPrice) / trade.entryPrice) * 100;
      return Number((0.5 * leg1 + 0.5 * leg2).toFixed(2));
    }
    return Number((((exitPrice - trade.entryPrice) / trade.entryPrice) * 100).toFixed(2));
  }

  private async evaluateAndCloseTrade(
    openTrade: IntradayTrade,
    currentPrice: number,
    _high: number,
    _low: number,
    telegramBot: TelegramBotService,
    nameAr?: string,
    nowIso: string = new Date().toISOString()
  ): Promise<boolean> {
    const symbol = openTrade.symbol;
    const strategy = this.getStrategy(openTrade);
    const meta = this.getStrategyMeta(strategy);
    const displayName = escapeHtml(nameAr || symbol);
    const beBufferPct = (signalEngineConfig as any).intraday?.breakevenBufferPercent ?? 0.3;

    // Optional staged TP1 partial exit (50% out) when closeFullAtTp1 is disabled for this strategy
    const fullCloseAtTp1 = this.isCloseFullAtTp1(strategy);
    if (
      !fullCloseAtTp1 &&
      !openTrade.tp1Hit &&
      openTrade.tp1 &&
      openTrade.tp2 &&
      openTrade.tp2 > openTrade.tp1 &&
      currentPrice >= openTrade.tp1 &&
      currentPrice < openTrade.tp2
    ) {
      openTrade.tp1Hit = true;
      openTrade.tp1HitTime = nowIso;
      openTrade.tp1HitPrice = currentPrice;
      openTrade.initialStopLossPrice = openTrade.initialStopLossPrice ?? openTrade.stopLossPrice;
      const beStop = Number((openTrade.entryPrice * (1 + beBufferPct / 100)).toFixed(2));
      openTrade.stopLossPrice = Math.min(
        Number((currentPrice * 0.998).toFixed(2)),
        Math.max(openTrade.stopLossPrice, beStop)
      );
      openTrade.targetPrice = openTrade.tp2;
      const tp1GainPct = (((currentPrice - openTrade.entryPrice) / openTrade.entryPrice) * 100).toFixed(2);
      logger.info(
        `✅ [${strategy} TP1] ${symbol} hit TP1 @ ${currentPrice} (+${tp1GainPct}%) — Stop raised to breakeven ${openTrade.stopLossPrice}, next target TP2 ${openTrade.tp2}`
      );

      const message = `
${meta.emoji} <b>تحقيق الهدف الأول (TP1) لصفقة ${meta.labelAr} — جني 50% ورفع الوقف لنقطة التعادل!</b> 🟢

💎 سهم: <b>${escapeHtml(symbol)}</b> (${displayName})
🕌 التوافق الشرعي: <b>${escapeHtml(openTrade.shariaStatusText || this.getShariaBadge(openTrade))}</b>
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
🎯 سعر TP1 المحقق: <code>${currentPrice} ج.م</code> (<b>+${tp1GainPct}%</b>)
🛡️ وقف الخسارة الجديد (التعادل): <code>${openTrade.stopLossPrice} ج.م</code>
🚀 الهدف القادم (TP2): <code>${openTrade.tp2} ج.م</code>
`.trim();
      await telegramBot.broadcastRawMessage(message);
      return true;
    }

    // Full 100% close at TP1 (when enabled for strategy), TP2 (after TP1 hit), or SL
    const effectiveTarget =
      !openTrade.tp1Hit && fullCloseAtTp1 && openTrade.tp1
        ? openTrade.tp1
        : openTrade.targetPrice;

    const targetHit = currentPrice >= effectiveTarget;
    const stopLossHit = currentPrice <= openTrade.stopLossPrice;

    if (!targetHit && !stopLossHit) return false;

    openTrade.closePrice = currentPrice;
    openTrade.closeTime = nowIso;
    openTrade.pnlPercentage = this.computeBlendedPnl(openTrade, currentPrice);

    if (targetHit) {
      openTrade.status = 'CLOSED_TARGET_HIT';
      const targetLabel = openTrade.tp1Hit ? 'الهدف الثاني (TP2)' : 'الهدف الأول (TP1)';
      logger.info(
        `🎯 [${strategy}] ${openTrade.tp1Hit ? 'TP2' : 'TP1'} Hit for ${symbol}: Price ${currentPrice} >= Target ${effectiveTarget} (+${openTrade.pnlPercentage}%)`
      );

      const message = `
${openTrade.tp1Hit ? '🎯' : meta.emoji} <b>تم تحقيق ${targetLabel} وإغلاق صفقة ${meta.labelAr} لـ ${escapeHtml(symbol)}!</b> 🟢

💰 سهم: <b>${escapeHtml(symbol)}</b> (${displayName})
🕌 التوافق الشرعي: <b>${escapeHtml(openTrade.shariaStatusText || this.getShariaBadge(openTrade))}</b>
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
🚀 سعر الإغلاق: <code>${currentPrice} ج.م</code>
🎯 الهدف المحقق (${openTrade.tp1Hit ? 'TP2' : 'TP1'}): <code>${effectiveTarget} ج.م</code>
📉 وقف الخسارة (SL): <code>${openTrade.stopLossPrice} ج.م</code>
📊 نسبة الربح: <b>+${openTrade.pnlPercentage}%</b> 📈
⏰ وقت الفتح: <i>${new Date(openTrade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
      await telegramBot.broadcastRawMessage(message);
    } else {
      openTrade.status = 'CLOSED_STOP_LOSS_HIT';
      const isProtectedExit = Boolean(openTrade.tp1Hit && openTrade.pnlPercentage >= 0);
      if (isProtectedExit) {
        logger.info(
          `🛡️ [${strategy}] Breakeven Stop Hit after TP1 for ${symbol}: Price ${currentPrice} <= Stop ${openTrade.stopLossPrice} (+${openTrade.pnlPercentage}%)`
        );

        const message = `
🛡️ <b>إغلاق النصف المتبقي عند وقف التعادل بعد تحقيق TP1 (${meta.labelAr}) لـ ${escapeHtml(symbol)}!</b> 🟢

💼 سهم: <b>${escapeHtml(symbol)}</b> (${displayName})
🕌 التوافق الشرعي: <b>${escapeHtml(openTrade.shariaStatusText || this.getShariaBadge(openTrade))}</b>
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
🔚 سعر الإغلاق: <code>${currentPrice} ج.م</code>
🛡️ وقف التعادل (SL): <code>${openTrade.stopLossPrice} ج.م</code>
📊 إجمالي النتيجة (50% TP1 + 50% تعادل): <b>+${openTrade.pnlPercentage}%</b>
⏰ وقت الفتح: <i>${new Date(openTrade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
        await telegramBot.broadcastRawMessage(message);
      } else {
        logger.info(
          `🚨 [${strategy}] Stop Loss Hit for ${symbol}: Price ${currentPrice} <= Stop Loss ${openTrade.stopLossPrice} (${openTrade.pnlPercentage}%)`
        );

        const message = `
🚨 <b>تم تفعيل وقف الخسارة (${meta.labelAr}) لـ ${escapeHtml(symbol)}!</b> 🔴

📉 سهم: <b>${escapeHtml(symbol)}</b> (${displayName})
🕌 التوافق الشرعي: <b>${escapeHtml(openTrade.shariaStatusText || this.getShariaBadge(openTrade))}</b>
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
💔 سعر الإغلاق: <code>${currentPrice} ج.م</code>
🎯 الهدف المفقود (${openTrade.tp1Hit ? 'TP2' : 'TP1'}): <code>${effectiveTarget} ج.م</code>
📉 وقف الخسارة (SL): <code>${openTrade.stopLossPrice} ج.م</code>
📊 نسبة الخسارة: <b>${openTrade.pnlPercentage}%</b> 📉
⏰ وقت الفتح: <i>${new Date(openTrade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
        await telegramBot.broadcastRawMessage(message);
      }
    }

    return true;
  }

  private async tryOpenStrategyTrade(
    c: StrategyOpenCandidate,
    telegramBot: TelegramBotService,
    nowDate: Date,
    todayStr: string
  ): Promise<boolean> {
    const { strategy, analysis, signal, entryPrice, targetPrice, stopLossPrice } = c;
    const symbol = analysis.quote.symbol;
    const currentPrice = analysis.quote.currentPrice;

    const vetoes = new Set<string>([
      ...(analysis.activeVetoes || []),
      ...(strategy === 'WEEKLY' ? analysis.weeklyRec?.activeVetoes || [] : []),
    ]);
    for (const v of c.blockedVetoes) {
      if (vetoes.has(v)) return false;
    }

    if (!targetPrice || !stopLossPrice || targetPrice <= entryPrice || stopLossPrice >= entryPrice) {
      return false;
    }
    if (c.requireMinTpGainRatio && targetPrice < entryPrice * (1 + c.requireMinTpGainRatio)) {
      return false;
    }

    if (c.requireMinRrTp1) {
      const risk = entryPrice - stopLossPrice;
      const rrTp1 = risk > 0 ? ((c.tp1 ?? targetPrice) - entryPrice) / risk : 0;
      if (rrTp1 + 1e-6 < c.requireMinRrTp1) {
        return false;
      }
    }

    const adv = (analysis.quote.avgVolume || 0) * currentPrice;
    if (currentPrice < c.minPriceEgp || (adv > 0 && adv < c.minAdvEgp)) {
      return false;
    }

    // Do not open duplicate position for the same (symbol, strategy)
    if (this.getOpenTradeBySymbolAndStrategy(symbol, strategy)) {
      return false;
    }

    // Cross-strategy per-symbol exposure cap
    if (this.getOpenTradesBySymbol(symbol).length >= this.maxConcurrentStrategiesPerSymbol) {
      return false;
    }

    // Ban same-day re-entry after a stop-loss hit for the same (symbol, strategy)
    if (c.banSameDayAfterStop) {
      const stoppedToday = this.trades.some(
        (t) =>
          this.getStrategy(t) === strategy &&
          t.symbol.toUpperCase() === symbol.toUpperCase() &&
          t.status === 'CLOSED_STOP_LOSS_HIT' &&
          t.closeTime &&
          getCairoDateParts(new Date(t.closeTime)).dateStr === todayStr
      );
      if (stoppedToday) return false;
    }

    // Reopen cooldown scoped to (symbol, strategy) using nowDate for deterministic testing
    const cooldownMs = c.reopenCooldownMinutes * 60 * 1000;
    const recentlyClosed = this.trades.some(
      (t) =>
        this.getStrategy(t) === strategy &&
        t.symbol.toUpperCase() === symbol.toUpperCase() &&
        t.status !== 'OPEN' &&
        t.closeTime &&
        nowDate.getTime() - new Date(t.closeTime).getTime() < cooldownMs
    );
    if (recentlyClosed) return false;

    // Enforce per-strategy concurrency & sector exposure caps
    const openForStrategy = this.getOpenTrades(strategy);
    if (openForStrategy.length >= c.maxConcurrent) return false;

    const sectorKey = analysis.sectorContext?.sectorKey || resolveCanonicalSector(symbol);
    const openInSector = openForStrategy.filter(
      (t) => (t.sectorKey || resolveCanonicalSector(t.symbol)) === sectorKey
    ).length;
    if (openInSector >= c.maxPerSector) return false;

    const shariaTier = (analysis.shariaTier || analysis.shariaInfo?.tier || 'COMPLIANT') as IntradayTrade['shariaTier'];
    const isHalal = analysis.shariaInfo ? analysis.shariaInfo.isHalal : shariaTier !== 'NON_COMPLIANT';
    if (this.halalOnlyAutoTrades && (shariaTier === 'NON_COMPLIANT' || !isHalal)) {
      return false;
    }
    const shariaStatusText =
      analysis.shariaInfo?.statusText || this.getShariaBadge({ shariaTier, isHalal });

    const nowIso = nowDate.toISOString();
    const newTrade: IntradayTrade = {
      id: `${strategy}_${symbol}_${Date.now()}`,
      symbol,
      strategy,
      recommendationType: signal,
      entryPrice,
      targetPrice,
      stopLossPrice,
      initialStopLossPrice: stopLossPrice,
      sectorKey,
      tp1: c.tp1 ?? targetPrice,
      tp2: c.tp2,
      tp3: c.tp3,
      entryTime: nowIso,
      status: 'OPEN',
      shariaTier,
      isHalal,
      shariaStatusText,
    };

    this.trades.push(newTrade);
    logger.info(`🆕 [${strategy}] Opened new trade recommendation for ${symbol} @ ${entryPrice} (TP1: ${newTrade.tp1}, SL: ${stopLossPrice})`);

    const meta = this.getStrategyMeta(strategy);
    const fullCloseAtTp1 = this.isCloseFullAtTp1(strategy);
    const tp1Percent = newTrade.tp1 ? (((newTrade.tp1 - entryPrice) / entryPrice) * 100).toFixed(2) : '0.00';
    const tp2Line =
      c.tp2 && c.tp2 > (newTrade.tp1 || entryPrice)
        ? `\n• ${fullCloseAtTp1 ? 'هدف 2 (مرجعي)' : 'هدف 2 (TP2 — إغلاق المتبقي 50%)'}: <code>${c.tp2} ج.م</code> (+${(((c.tp2 - entryPrice) / entryPrice) * 100).toFixed(2)}%)`
        : '';
    const tp3Line =
      c.tp3 && c.tp3 > (c.tp2 || newTrade.tp1 || entryPrice)
        ? `\n• هدف 3 (مرجعي): <code>${c.tp3} ج.م</code> (+${(((c.tp3 - entryPrice) / entryPrice) * 100).toFixed(2)}%)`
        : '';
    const slPercent = (((stopLossPrice - entryPrice) / entryPrice) * 100).toFixed(2);
    const risk = Math.max(0.01, entryPrice - stopLossPrice);
    const rr = (((newTrade.tp1 ?? targetPrice) - entryPrice) / risk).toFixed(2);
    const signalEmoji = signal === 'STRONG_BUY' ? '🔥 شراء قوي' : '🟢 شراء';
    const topReasons = c.reasons.slice(0, 3);

    const headerTitle =
      strategy === 'SWING'
        ? '⭐ <b>فتح صفقة توصية رئيسية جديدة (Top Buy)!</b>'
        : strategy === 'WEEKLY'
        ? '📅 <b>فتح صفقة تداول أسبوعي جديدة (1-4 أسابيع)!</b>'
        : '🆕 <b>توصية مضاربة لحظية جديدة!</b> 🚀';

    const targetSectionTitle = fullCloseAtTp1
      ? '🎯 <b>هدف الإغلاق التلقائي:</b>'
      : '🎯 <b>خطة جني الأرباح التدريجية:</b>';
    const tp1LineLabel = fullCloseAtTp1
      ? 'هدف 1 (TP1 — إغلاق كامل 100%)'
      : 'هدف 1 (TP1 — جني 50% ورفع الوقف للتعادل)';

    const message = `
${headerTitle}

💎 سهم: <b>${escapeHtml(symbol)}</b> (${escapeHtml(analysis.quote.nameAr || symbol)})
🏷️ النوع: <b>${meta.emoji} ${meta.labelAr}</b>
🕌 التوافق الشرعي: <b>${escapeHtml(shariaStatusText)}</b>
📊 الإشارة: <b>${signalEmoji}</b>
💵 سعر الدخول: <code>${entryPrice} ج.م</code>

${targetSectionTitle}
• ${tp1LineLabel}: <code>${newTrade.tp1} ج.م</code> (+${tp1Percent}%)${tp2Line}${tp3Line}

📉 وقف الخسارة (SL): <code>${stopLossPrice} ج.م</code> (${slPercent}%)
⚖️ نسبة العائد للمخاطرة (TP1): <b>1:${rr}</b>
💼 النسبة المقترحة من المحفظة: <b>${analysis.positionSizePercent}%</b>

💡 <b>أهم الأسباب:</b>
${topReasons.map((r) => `• ${escapeHtml(r)}`).join('\n') || '• زخم تداول إيجابي'}

⚠️ <i>تحليل آلي لأغراض المتابعة التعليمية وليس توصية استثمارية ملزمة.</i>
`.trim();
    await telegramBot.broadcastRawMessage(message);
    return true;
  }

  public async trackAndCheck(
    analyses: StockAnalysisResult[],
    telegramBot: TelegramBotService,
    nowDate: Date = new Date()
  ): Promise<void> {
    let updated = false;
    const intradayCfg = (signalEngineConfig as any).intraday || {};
    const trackingCfg = (signalEngineConfig as any).tradeTracking || {};
    const swingCfg = trackingCfg.swing || {};
    const weeklyCfg = trackingCfg.weekly || {};
    const autoCloseAtSessionEnd = this.isAutoCloseAtSessionEnd();
    const todayStr = getCairoDateParts(nowDate).dateStr;
    const nowIso = nowDate.toISOString();

    // 1. Auto-close stale prior-day or EOD INTRADAY open trades only when enabled in config
    if (autoCloseAtSessionEnd) {
      const priceMap = new Map<string, { price: number; nameAr?: string }>();
      for (const a of analyses) {
        priceMap.set(a.quote.symbol.toUpperCase(), {
          price: a.quote.currentPrice,
          nameAr: a.quote.nameAr,
        });
      }
      const hasStaleOpen = this.getOpenTrades('INTRADAY').some(
        (t) => getCairoDateParts(new Date(t.entryTime)).dateStr < todayStr
      );
      if (isEgxAfterClose(nowDate) || hasStaleOpen) {
        await this.closeEndOfDayTrades(priceMap, telegramBot, nowDate);
      }
    }

    // 2. First evaluate ALL existing open trades (INTRADAY, SWING, WEEKLY) against live currentPrice
    for (const analysis of analyses) {
      const openTrades = this.getOpenTradesBySymbol(analysis.quote.symbol);
      for (const openTrade of openTrades) {
        const closed = await this.evaluateAndCloseTrade(
          openTrade,
          analysis.quote.currentPrice,
          analysis.quote.currentPrice,
          analysis.quote.currentPrice,
          telegramBot,
          analysis.quote.nameAr,
          nowIso
        );
        if (closed) updated = true;
      }
    }

    // 3. Intraday daily max loss circuit breaker (scoped to INTRADAY closed trades today)
    const intradayDailyMaxLoss: number = intradayCfg.dailyMaxLossPercent ?? -2.5;
    const todayIntradayPnl = this.getClosedTrades('INTRADAY')
      .filter((t) => t.closeTime && getCairoDateParts(new Date(t.closeTime)).dateStr === todayStr)
      .reduce((sum, t) => sum + (t.pnlPercentage || 0), 0);
    const intradayLossTripped = todayIntradayPnl <= intradayDailyMaxLoss;
    if (intradayLossTripped) {
      logger.warn(
        `🛑 [Intraday] Daily max loss limit hit (${todayIntradayPnl.toFixed(2)}% <= ${intradayDailyMaxLoss}%) — pausing new intraday opens.`
      );
    }

    const allowOffHours = process.env.ALLOW_OFF_HOURS_INTRADAY === 'true';
    const marketOpen = isEgxMarketOpen(nowDate) || allowOffHours;
    const canOpenIntraday =
      !intradayLossTripped &&
      ((isEgxMarketOpen(nowDate) &&
        !isEgxOpeningCooldown(nowDate) &&
        !isEgxLateSessionCutoff(nowDate)) ||
        allowOffHours);

    // 4A. Open SWING (Top Buy Opportunities) trades first (highest priority for per-symbol cap)
    if (marketOpen && swingCfg.enabled !== false) {
      const sortedSwing = [...analyses].sort(
        (a, b) => (b.signalScore ?? -999) - (a.signalScore ?? -999)
      );
      const swingFullClose = this.isCloseFullAtTp1('SWING');
      for (const analysis of sortedSwing) {
        const sig = analysis.signalType;
        if (sig !== 'BUY' && sig !== 'STRONG_BUY') continue;
        const entryPrice = analysis.quote.currentPrice;
        const tp1 = analysis.suggestedTarget?.target1;
        const tp2 = analysis.suggestedTarget?.target2;
        const targetPrice = !swingFullClose && tp1 && tp2 && tp2 > tp1 ? tp2 : tp1;
        const stopLossPrice = analysis.suggestedStopLoss;
        if (!tp1 || !targetPrice || !stopLossPrice) continue;

        const opened = await this.tryOpenStrategyTrade(
          {
            strategy: 'SWING',
            analysis,
            signal: sig,
            entryPrice,
            targetPrice,
            stopLossPrice,
            tp1,
            tp2,
            tp3: analysis.suggestedTarget?.target3,
            reasons: analysis.reasons || [],
            maxConcurrent: swingCfg.maxConcurrentOpenTrades ?? 6,
            maxPerSector: swingCfg.maxOpenTradesPerSector ?? 2,
            reopenCooldownMinutes: swingCfg.reopenCooldownMinutes ?? 240,
            banSameDayAfterStop: swingCfg.banSameDayReentryAfterStop ?? true,
            minPriceEgp: swingCfg.minPriceEgp ?? 1.0,
            minAdvEgp: swingCfg.minAdvEgp ?? 500_000,
            blockedVetoes: ['EGX_LIMIT_LOCKED', 'LOW_LIQUIDITY_VETO', 'SUSPENDED_VETO', 'INSUFFICIENT_RR'],
            requireMinTpGainRatio: 0.01,
            requireMinRrTp1: swingCfg.minRrTp1 ?? 1.2,
          },
          telegramBot,
          nowDate,
          todayStr
        );
        if (opened) updated = true;
      }
    }

    // 4B. Open WEEKLY (1-4 Weeks) trades (sorted by weeklyRec.score desc)
    if (marketOpen && weeklyCfg.enabled !== false) {
      const sortedWeekly = [...analyses].sort(
        (a, b) => (b.weeklyRec?.score ?? -999) - (a.weeklyRec?.score ?? -999)
      );
      const weeklyFullClose = this.isCloseFullAtTp1('WEEKLY');
      for (const analysis of sortedWeekly) {
        const w = analysis.weeklyRec;
        if (!w || (w.signal !== 'BUY' && w.signal !== 'STRONG_BUY')) continue;
        const entryPrice = analysis.quote.currentPrice;
        const tp1 = w.target1;
        const tp2 = w.target2;
        const targetPrice = !weeklyFullClose && tp1 && tp2 && tp2 > tp1 ? tp2 : tp1;
        const stopLossPrice = w.stopLoss;
        if (!tp1 || !targetPrice || !stopLossPrice) continue;

        const opened = await this.tryOpenStrategyTrade(
          {
            strategy: 'WEEKLY',
            analysis,
            signal: w.signal,
            entryPrice,
            targetPrice,
            stopLossPrice,
            tp1,
            tp2,
            reasons: w.reasons || [],
            maxConcurrent: weeklyCfg.maxConcurrentOpenTrades ?? 6,
            maxPerSector: weeklyCfg.maxOpenTradesPerSector ?? 2,
            reopenCooldownMinutes: weeklyCfg.reopenCooldownMinutes ?? 1440,
            banSameDayAfterStop: weeklyCfg.banSameDayReentryAfterStop ?? true,
            minPriceEgp: weeklyCfg.minPriceEgp ?? 1.0,
            minAdvEgp: weeklyCfg.minAdvEgp ?? 500_000,
            blockedVetoes: ['EGX_LIMIT_LOCKED', 'LOW_LIQUIDITY_VETO', 'SUSPENDED_VETO', 'INSUFFICIENT_RR'],
            requireMinTpGainRatio: 0.01,
            requireMinRrTp1: weeklyCfg.minRrTp1 ?? 1.5,
          },
          telegramBot,
          nowDate,
          todayStr
        );
        if (opened) updated = true;
      }
    }

    // 4C. Open INTRADAY trades (sorted by intradayScore desc)
    if (canOpenIntraday) {
      const sortedIntraday = [...analyses].sort(
        (a, b) => (b.intradayScore ?? -999) - (a.intradayScore ?? -999)
      );
      const intradayFullClose = this.isCloseFullAtTp1('INTRADAY');
      for (const analysis of sortedIntraday) {
        const sig = analysis.intradaySignal;
        if (sig !== 'BUY' && sig !== 'STRONG_BUY') continue;
        const entryPrice = analysis.intradayEntry || analysis.quote.currentPrice;
        const tp1 = analysis.intradayTp1 || analysis.intradayTarget;
        const tp2 = analysis.intradayTp2;
        const targetPrice = intradayFullClose && tp1 ? tp1 : (tp2 && tp1 && tp2 > tp1 ? tp2 : analysis.intradayTarget);
        const stopLossPrice = analysis.intradayStopLoss;
        if (!targetPrice || !stopLossPrice) continue;

        logger.info(
          `[DEBUG IntradayTracker] Evaluating ${analysis.quote.symbol}: Signal=${sig}, Entry=${entryPrice}, Target=${targetPrice}, StopLoss=${stopLossPrice}`
        );

        const opened = await this.tryOpenStrategyTrade(
          {
            strategy: 'INTRADAY',
            analysis,
            signal: sig,
            entryPrice,
            targetPrice,
            stopLossPrice,
            tp1,
            tp2,
            tp3: analysis.intradayTp3,
            reasons: analysis.intradayReasons || [],
            maxConcurrent: intradayCfg.maxConcurrentOpenTrades ?? 4,
            maxPerSector: intradayCfg.maxOpenTradesPerSector ?? 2,
            reopenCooldownMinutes: 30,
            banSameDayAfterStop: intradayCfg.banSameDayReentryAfterStop ?? true,
            minPriceEgp: intradayCfg.minPriceEgp ?? 3.0,
            minAdvEgp: intradayCfg.minAdvEgp ?? 2_000_000,
            blockedVetoes: ['EGX_LIMIT_LOCKED', 'LOW_LIQUIDITY_VETO', 'SUSPENDED_VETO'],
            requireMinRrTp1: intradayCfg.minRr ?? 1.5,
          },
          telegramBot,
          nowDate,
          todayStr
        );
        if (opened) updated = true;
      }
    }

    if (updated) {
      this.saveTrades();
    }
  }
}
