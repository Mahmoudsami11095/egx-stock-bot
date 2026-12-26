import fs from 'fs';
import path from 'path';
import { IntradayTrade, StockAnalysisResult } from '../types/stock';
import { logger } from './logger';
import { TelegramBotService } from '../bot/telegramBot';
import { getCairoDateParts, isEgxAfterClose, isEgxLateSessionCutoff, isEgxMarketOpen } from './signals/egxCalendar';

export class IntradayTrackerService {
  private filePath: string;
  private trades: IntradayTrade[] = [];

  constructor(customFilePath?: string) {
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
    this.loadTrades();
  }

  private loadTrades(): void {
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        this.trades = JSON.parse(raw);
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

  public getOpenTrades(): IntradayTrade[] {
    return this.trades.filter((t) => t.status === 'OPEN');
  }

  public getClosedTrades(): IntradayTrade[] {
    return this.trades.filter((t) => t.status !== 'OPEN');
  }

  public getAllTrades(): IntradayTrade[] {
    return this.trades;
  }

  public getOpenTradeBySymbol(symbol: string): IntradayTrade | undefined {
    return this.trades.find((t) => t.symbol.toUpperCase() === symbol.toUpperCase() && t.status === 'OPEN');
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
      const openTrade = this.getOpenTradeBySymbol(update.symbol);
      if (!openTrade) continue;

      // Always evaluate strictly against live currentPrice (never full-day high/low from before entry!)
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

    if (updated) {
      this.saveTrades();
    }
  }

  /**
   * Closes any OPEN intraday trades from a previous Cairo date or once the EGX session ends (14:30 Cairo).
   */
  public async closeEndOfDayTrades(
    latestPrices: Map<string, { price: number; nameAr?: string }>,
    telegramBot: TelegramBotService,
    now: Date = new Date()
  ): Promise<number> {
    const todayStr = getCairoDateParts(now).dateStr;
    const afterClose = isEgxAfterClose(now);
    let closedCount = 0;

    for (const trade of this.getOpenTrades()) {
      const entryDateStr = getCairoDateParts(new Date(trade.entryTime)).dateStr;
      if (entryDateStr < todayStr || afterClose) {
        const latest = latestPrices.get(trade.symbol.toUpperCase());
        const closePrice = latest?.price ?? trade.entryPrice;
        const displayName = latest?.nameAr || trade.symbol;

        trade.status = 'CLOSED_EOD';
        trade.closePrice = closePrice;
        trade.closeTime = now.toISOString();
        trade.pnlPercentage = Number((((closePrice - trade.entryPrice) / trade.entryPrice) * 100).toFixed(2));
        closedCount++;

        logger.info(`🏁 [Intraday EOD] Closed ${trade.symbol} @ ${closePrice} (${trade.pnlPercentage}%)`);
        const sign = trade.pnlPercentage >= 0 ? '+' : '';
        const message = `
🏁 <b>إغلاق توصية مضاربة لحظية بنهاية الجلسة (EOD) — ${trade.symbol}</b>

💼 سهم: <b>${trade.symbol}</b> (${displayName})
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

  private async evaluateAndCloseTrade(
    openTrade: IntradayTrade,
    currentPrice: number,
    _high: number,
    _low: number,
    telegramBot: TelegramBotService,
    nameAr?: string
  ): Promise<boolean> {
    const symbol = openTrade.symbol;
    const now = new Date().toISOString();

    // Fix lookback-closure bug: evaluate ONLY live currentPrice so pre-entry
    // session highs/lows never prematurely close a newly opened afternoon trade.
    const targetHit = currentPrice >= openTrade.targetPrice;
    const stopLossHit = currentPrice <= openTrade.stopLossPrice;

    if (!targetHit && !stopLossHit) return false;

    openTrade.closePrice = currentPrice;
    openTrade.closeTime = now;
    openTrade.pnlPercentage = Number((((currentPrice - openTrade.entryPrice) / openTrade.entryPrice) * 100).toFixed(2));
    const displayName = nameAr || symbol;

    if (targetHit) {
      openTrade.status = 'CLOSED_TARGET_HIT';
      logger.info(`🎯 [Intraday] Target Hit for ${symbol}: Price ${currentPrice} >= Target ${openTrade.targetPrice}`);

      const message = `
🎯 <b>تم تحقيق الهدف اللحظي لـ ${symbol}!</b> 🟢

💰 سهم: <b>${symbol}</b> (${displayName})
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
🚀 سعر الإغلاق: <code>${currentPrice} ج.م</code>
🎯 الهدف المحقق: <code>${openTrade.targetPrice} ج.م</code>
📉 وقف الخسارة: <code>${openTrade.stopLossPrice} ج.م</code>
📊 نسبة الربح: <b>+${openTrade.pnlPercentage}%</b> 📈
⏰ وقت التوصية: <i>${new Date(openTrade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
      await telegramBot.broadcastRawMessage(message);
    } else {
      openTrade.status = 'CLOSED_STOP_LOSS_HIT';
      logger.info(`🚨 [Intraday] Stop Loss Hit for ${symbol}: Price ${currentPrice} <= Stop Loss ${openTrade.stopLossPrice}`);

      const message = `
🚨 <b>تم تفعيل وقف الخسارة اللحظي لـ ${symbol}!</b> 🔴

📉 سهم: <b>${symbol}</b> (${displayName})
💵 سعر الدخول: <code>${openTrade.entryPrice} ج.م</code>
💔 سعر الإغلاق: <code>${currentPrice} ج.م</code>
🎯 الهدف المفقود: <code>${openTrade.targetPrice} ج.م</code>
📉 وقف الخسارة: <code>${openTrade.stopLossPrice} ج.م</code>
📊 نسبة الخسارة: <b>${openTrade.pnlPercentage}%</b> 📉
⏰ وقت التوصية: <i>${new Date(openTrade.entryTime).toLocaleString('ar-EG')}</i>
`.trim();
      await telegramBot.broadcastRawMessage(message);
    }

    return true;
  }

  public async trackAndCheck(
    analyses: StockAnalysisResult[],
    telegramBot: TelegramBotService
  ): Promise<void> {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    let updated = false;

    // 1. Auto-close stale prior-day or EOD open trades first
    const priceMap = new Map<string, { price: number; nameAr?: string }>();
    for (const a of analyses) {
      priceMap.set(a.quote.symbol.toUpperCase(), {
        price: a.quote.currentPrice,
        nameAr: a.quote.nameAr,
      });
    }
    const todayStr = getCairoDateParts(nowDate).dateStr;
    const hasStaleOpen = this.getOpenTrades().some(
      (t) => getCairoDateParts(new Date(t.entryTime)).dateStr < todayStr
    );
    if (isEgxAfterClose(nowDate) || hasStaleOpen) {
      await this.closeEndOfDayTrades(priceMap, telegramBot, nowDate);
    }

    const canOpenNew =
      (isEgxMarketOpen(nowDate) && !isEgxLateSessionCutoff(nowDate)) ||
      process.env.ALLOW_OFF_HOURS_INTRADAY === 'true';

    for (const analysis of analyses) {
      const symbol = analysis.quote.symbol;
      const currentPrice = analysis.quote.currentPrice;
      const openTrade = this.getOpenTradeBySymbol(symbol);

      if (openTrade) {
        // Evaluate strictly against live currentPrice (no pre-entry dayHigh/dayLow lookback!)
        const closed = await this.evaluateAndCloseTrade(
          openTrade,
          currentPrice,
          currentPrice,
          currentPrice,
          telegramBot,
          analysis.quote.nameAr
        );
        if (closed) updated = true;
      } else if (canOpenNew) {
        // Block intraday BUY/STRONG_BUY when limit-locked, illiquid, or suspended
        const vetoes = analysis.activeVetoes || [];
        if (
          vetoes.includes('EGX_LIMIT_LOCKED') ||
          vetoes.includes('LOW_LIQUIDITY_VETO') ||
          vetoes.includes('SUSPENDED_VETO')
        ) {
          continue;
        }

        const signal = analysis.intradaySignal;
        const entryPrice = analysis.intradayEntry || currentPrice;
        const targetPrice = analysis.intradayTarget;
        const stopLossPrice = analysis.intradayStopLoss;
        const tp1 = analysis.intradayTp1;
        const tp2 = analysis.intradayTp2;
        const tp3 = analysis.intradayTp3;

        if (signal === 'BUY' || signal === 'STRONG_BUY') {
          logger.info(`[DEBUG IntradayTracker] Evaluating ${symbol}: Signal=${signal}, Entry=${entryPrice}, Target=${targetPrice}, StopLoss=${stopLossPrice}`);
        }

        if ((signal === 'BUY' || signal === 'STRONG_BUY') && targetPrice && stopLossPrice && targetPrice > entryPrice && stopLossPrice < entryPrice) {
          // 30-minute cooldown to avoid immediate reopening of recently closed trades
          const recentClosedTrades = this.trades.filter(
            (t) =>
              t.symbol.toUpperCase() === symbol.toUpperCase() &&
              t.status !== 'OPEN' &&
              Date.now() - new Date(t.closeTime || '').getTime() < 30 * 60 * 1000
          );

          if (recentClosedTrades.length === 0) {
            const newTrade: IntradayTrade = {
              id: `${symbol}_${Date.now()}`,
              symbol,
              recommendationType: signal,
              entryPrice,
              targetPrice,
              stopLossPrice,
              tp1,
              tp2,
              tp3,
              entryTime: now,
              status: 'OPEN',
            };

            this.trades.push(newTrade);
            updated = true;
            logger.info(`🆕 [Intraday] Opened new trade recommendation for ${symbol} @ ${entryPrice}`);

            const tp1Percent = tp1 ? (((tp1 - entryPrice) / entryPrice) * 100).toFixed(2) : '0.00';
            const tp2Percent = tp2 ? (((tp2 - entryPrice) / entryPrice) * 100).toFixed(2) : '0.00';
            const tp3Percent = tp3 ? (((tp3 - entryPrice) / entryPrice) * 100).toFixed(2) : '0.00';
            const slPercent = (((stopLossPrice - entryPrice) / entryPrice) * 100).toFixed(2);
            const intradayRisk = Math.max(0.01, entryPrice - stopLossPrice);
            const intradayRr = ((targetPrice - entryPrice) / intradayRisk).toFixed(2);

            const signalEmoji = signal === 'STRONG_BUY' ? '🔥 شراء قوي' : '🟢 شراء';
            const message = `
🆕 <b>توصية مضاربة لحظية جديدة!</b> 🚀

💎 سهم: <b>${symbol}</b> (${analysis.quote.nameAr || symbol})
📊 الإشارة: <b>${signalEmoji}</b>
💵 سعر الدخول المقترح: <code>${entryPrice} ج.م</code>

🎯 <b>الأهداف:</b>
• هدف 1: <code>${tp1} ج.م</code> (+${tp1Percent}%)
• هدف 2: <code>${tp2} ج.م</code> (+${tp2Percent}%)
• هدف 3: <code>${tp3} ج.م</code> (+${tp3Percent}%)

📉 وقف الخسارة: <code>${stopLossPrice} ج.م</code> (${slPercent}%)
⚖️ نسبة العائد للمخاطرة اللحظية: <b>1:${intradayRr}</b>
💼 النسبة المقترحة من المحفظة: <b>${analysis.positionSizePercent}%</b>

💡 <b>أسباب التوصية اللحظية:</b>
${analysis.intradayReasons?.map((r) => `• ${r}`).join('\n') || '• زخم تداول إيجابي'}

⚠️ <i>تنويه: تحليل آلي لأغراض المتابعة التعليمية وليس توصية استثمارية ملزمة.</i>
`.trim();
            await telegramBot.broadcastRawMessage(message);
          }
        }
      }
    }

    if (updated) {
      this.saveTrades();
    }
  }
}
