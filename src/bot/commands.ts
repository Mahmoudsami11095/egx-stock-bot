import { Telegraf, Context } from 'telegraf';
import { DataFetcherService } from '../services/dataFetcher';
import { SignalDetectorService } from '../services/signalDetector';
import { StateManager } from '../services/stateManager';
import { GoldService } from '../services/goldService';
import { ShariaService } from '../services/shariaService';
import { ExportService } from '../services/exportService';
import { GoogleSheetsService } from '../services/googleSheetsService';
import { formatSignalCard, formatWatchlistStatus, formatWeeklyOpportunities } from './templates';
import { logger } from '../services/logger';
import { IntradayTrackerService } from '../services/intradayTracker';

export function setupCommands(
  bot: Telegraf,
  stateManager: StateManager,
  dataFetcher: DataFetcherService,
  signalDetector: SignalDetectorService,
  goldService: GoldService = new GoldService(),
  shariaService: ShariaService = new ShariaService(),
  exportService: ExportService = new ExportService(),
  googleSheetsService: GoogleSheetsService = new GoogleSheetsService(),
  intradayTracker: IntradayTrackerService = new IntradayTrackerService()
) {
  // Middleware: Automatically register user Chat ID for push notifications on ANY command
  bot.use((ctx: Context, next) => {
    const chatId = ctx.chat?.id.toString();
    if (chatId) {
      const added = stateManager.addSubscriber(chatId);
      if (added) {
        logger.info(`📲 Automatically registered new Telegram subscriber Chat ID: ${chatId}`);
      }
    }
    return next();
  });
  // 1. /start & /help
  bot.command(['start', 'help'], (ctx: Context) => {
    const chatId = ctx.chat?.id.toString();
    if (chatId) {
      stateManager.addSubscriber(chatId);
    }

    const helpMsg = `
<b>🤖 أهلاً بك في بوت توصيات البورصة المصرية والذهب (EGX & Gold Signals Bot)</b>

تم تفعيل التنبيهات اللحظية والإشعارات التلقائية لحسابك بنجاح! 🎉

هذا البوت يراقب حركة <b>جميع أسهم البورصة المصرية</b> (مع توضيح حالة التوافق الشرعي لكل سهم: 🟢 حلال / 🟡 حدي / 🔴 غير متوافق شرعياً) وأسعار الذهب لحظياً، ويحسب <b>القيمة العادلة تلقائياً</b>، ويحدّث Google Sheets و CSV أوتوماتيكياً!

<b>📋 الأوامر المتاحة (Commands):</b>
• <code>/status</code> - 📊 ملخص للأسهم المتابعة وتحديث شيت Google Sheets و Excel تلقائياً.
• <code>/sheet</code> - 📁 إرسال شيت Excel/CSV الحالي وتحديث Google Sheet أونلاين.
• <code>/halal</code> - 🕌 عرض قائمة الأسهم الحلال المتوافقة مع الشريعة في البورصة المصرية.
• <code>/gold</code> - ⚜️ أسعار الذهب اللحظية في مصر (عيار 24، 21، 18 والجنيه الذهب) وعالمياً.
• <code>/signals TICKER</code> - تحليل فني شامل وتفصيلي لأي سهم (مثال: <code>/signals ABUK</code> أو <code>/signals MPCI</code>).
• <code>/trades</code> - 🎯 عرض توصيات المضاربة اللحظية المفتوحة والنشطة حالياً.
• <code>/weekly</code> - 📅 أفضل فرص التداول الأسبوعي (1 - 4 أسابيع) مرتبة حسب القوة والسيولة.
• <code>/performance</code> - 📈 تقرير أداء وإحصائيات توصيات المضاربة اللحظية المغلقة.
• <code>/add TICKER</code> - إضافة سهم جديد لقائمة المتابعة الحلال.
• <code>/remove TICKER</code> - حذف سهم من قائمة المتابعة.

<b>📊 الأسهم المتابعة حالياً:</b>
<code>${stateManager.getWatchlist().map((s) => s.symbol).join(', ')}</code>
`;
    ctx.replyWithHTML(helpMsg);
  });

  // 2. /sheet - Generate CSV and sync to live Google Sheet
  bot.command(['sheet', 'excel', 'csv'], async (ctx: Context) => {
    ctx.reply('📊 جاري تجهيز وتحديث شيت Excel و Google Sheets أونلاين...');
    try {
      const { regime, benchmarkContext } = await dataFetcher.detectMarketRegime();
      const watchlist = stateManager.getWatchlist();
      const batchResults = await dataFetcher.getBatchQuoteAndIndicators(watchlist);
      const analyses = batchResults.map((r) => {
        const analysis = signalDetector.analyzeStockWithIndicators(
          r.stock,
          r.quote,
          r.indicators,
          r.automatedFairValue,
          r.fairValueConfidence,
          regime,
          benchmarkContext
        );
        const shariaInfo = shariaService.getShariaInfo(r.stock.symbol);
        analysis.shariaInfo = shariaInfo;
        analysis.shariaTier = shariaInfo.tier;
        return analysis;
      });

      analyses.sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent);

      // Sync to Live Google Sheet
      await googleSheetsService.syncToGoogleSheet(analyses);

      const filePath = exportService.generateCsv(analyses);
      await ctx.replyWithDocument({ source: filePath }, { caption: '📊 شيت تحليل أسهم البورصة المصرية المحدث والقيم العادلة وتوصيات الشراء (Excel / Google Sheets Compatible)' });
    } catch (error) {
      logger.error(`Error generating sheet: ${error}`);
      ctx.reply('❌ حدث خطأ أثناء إنشاء شيت البيانات.');
    }
  });

  // 3. /halal or /sharia
  bot.command(['halal', 'sharia'], (ctx: Context) => {
    const watchlist = stateManager.getWatchlist();
    const msg = shariaService.formatHalalStocksListMessage(watchlist);
    ctx.replyWithHTML(msg);
  });

  // 4. /gold
  bot.command('gold', async (ctx: Context) => {
    ctx.reply('🔍 جاري فحص أسعار الذهب المباشرة في مصر وعالمياً...');
    try {
      const prices = await goldService.getLiveGoldPrices();
      const goldHtml = goldService.formatGoldMessage(prices);
      ctx.replyWithHTML(goldHtml);
    } catch (err) {
      logger.error(`Error handling /gold: ${err}`);
      ctx.reply('❌ تعذر جلب أسعار الذهب حالياً. يرجى المحاولة لاحقاً.');
    }
  });

  // 5. /status - BATCH SCAN & AUTO SYNC TO GOOGLE SHEETS & EXCEL
  bot.command('status', async (ctx: Context) => {
    ctx.reply('🔍 جاري فحص الأسعار اللحظية وتحديث شيت Google Sheets وشيت Excel المحدث...');
    try {
      const { regime, benchmarkContext } = await dataFetcher.detectMarketRegime();
      const watchlist = stateManager.getWatchlist();
      const batchResults = await dataFetcher.getBatchQuoteAndIndicators(watchlist);

      if (batchResults.length === 0) {
        return ctx.reply('⚠️ تعذر جلب بيانات الأسهم حالياً. يرجى المحاولة لاحقاً.');
      }

      const analyses = batchResults.map((r) => {
        const analysis = signalDetector.analyzeStockWithIndicators(
          r.stock,
          r.quote,
          r.indicators,
          r.automatedFairValue,
          r.fairValueConfidence,
          regime,
          benchmarkContext
        );
        const shariaInfo = shariaService.getShariaInfo(r.stock.symbol);
        analysis.shariaInfo = shariaInfo;
        analysis.shariaTier = shariaInfo.tier;
        return analysis;
      });

      // Sort descending by Fair Value Upside %
      analyses.sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent);

      // 1. Sync Live Data to Google Sheet
      await googleSheetsService.syncToGoogleSheet(analyses);

      // 2. Send HTML status text cards in chunks
      const chunkSize = 6;
      for (let i = 0; i < analyses.length; i += chunkSize) {
        const chunk = analyses.slice(i, i + chunkSize);
        const htmlMsg = formatWatchlistStatus(chunk);
        await ctx.replyWithHTML(htmlMsg);
      }

      // 3. Automatically generate and attach updated Excel/CSV sheet
      const filePath = exportService.generateCsv(analyses);
      await ctx.replyWithDocument({ source: filePath }, { caption: '📊 شيت Excel/CSV المحدث لجميع أسهم البورصة وقيمها العادلة وتوصيات الشراء' });
    } catch (error) {
      logger.error(`Error handling /status: ${error}`);
      ctx.reply('❌ حدث خطأ أثناء جلب حالة الأسهم.');
    }
  });

  // 6. /signals [TICKER] - Allow technical analysis for ANY stock, with Sharia Compliance Badge!
  bot.command('signals', async (ctx: Context) => {
    const messageText = (ctx.message as any)?.text || '';
    const parts = messageText.trim().split(/\s+/);
    const symbol = parts[1]?.toUpperCase();
    if (!symbol) return ctx.reply('⚠️ يرجى تحديد رمز السهم. مثال: `/signals ABUK` أو `/signals MPCI`', { parse_mode: 'Markdown' });

    if (symbol === 'GOLD' || symbol === 'الذهب') {
      try {
        const prices = await goldService.getLiveGoldPrices();
        return ctx.replyWithHTML(goldService.formatGoldMessage(prices));
      } catch {
        return ctx.reply('❌ تعذر جلب أسعار الذهب.');
      }
    }

    const shariaInfo = shariaService.getShariaInfo(symbol);
    const stock = stateManager.findStock(symbol) || { symbol, yahooSymbol: `${symbol}.CA`, nameEn: symbol, nameAr: shariaInfo.nameAr || symbol, sector: 'General' };

    ctx.reply(`📊 جاري إجراء التحليل الفني وحساب القيمة العادلة لسهم ${stock.nameAr} (${symbol})...`);

    try {
      const { regime, benchmarkContext } = await dataFetcher.detectMarketRegime();
      const { quote, indicators, automatedFairValue, fairValueConfidence } = await dataFetcher.getQuoteAndIndicators(stock);
      const analysis = signalDetector.analyzeStockWithIndicators(
        stock,
        quote,
        indicators,
        automatedFairValue,
        fairValueConfidence,
        regime,
        benchmarkContext
      );
      ctx.replyWithHTML(formatSignalCard(analysis, shariaInfo));
    } catch (err) { logger.error(`Error in /signals for ${symbol}: ${err}`); ctx.reply(`❌ تعذر جلب التحليل لسهم ${symbol}. تأكد من صحة الرمز.`); }
  });

  // 7. /add [TICKER] - Allow adding any EGX stock with Sharia compliance note
  bot.command('add', (ctx: Context) => {
    const messageText = (ctx.message as any)?.text || '';
    const parts = messageText.trim().split(/\s+/);
    const symbol = parts[1]?.toUpperCase();
    if (!symbol) return ctx.reply('⚠️ اكتب رمز السهم. مثال: `/add EGAL`', { parse_mode: 'Markdown' });

    const shariaInfo = shariaService.getShariaInfo(symbol);
    const added = stateManager.addStock({ symbol, yahooSymbol: `${symbol}.CA`, nameEn: symbol, nameAr: shariaInfo.nameAr || symbol, sector: 'Custom' });
    if (added) ctx.reply(`✅ تم إضافة السهم <b>${symbol}</b> بنجاح إلى قائمة المتابعة!\n🕌 التوافق الشرعي: ${shariaInfo.statusText}`, { parse_mode: 'HTML' });
    else ctx.reply(`ℹ️ السهم <b>${symbol}</b> موجود بالفعل في القائمة.\n🕌 التوافق الشرعي: ${shariaInfo.statusText}`, { parse_mode: 'HTML' });
  });

  // 8. /remove [TICKER]
  bot.command('remove', (ctx: Context) => {
    const messageText = (ctx.message as any)?.text || '';
    const parts = messageText.trim().split(/\s+/);
    const symbol = parts[1]?.toUpperCase();
    if (!symbol) return ctx.reply('⚠️ اكتب رمز السهم. مثال: `/remove MPCI`', { parse_mode: 'Markdown' });

    const removed = stateManager.removeStock(symbol);
    if (removed) ctx.reply(`🗑️ تم حذف السهم <b>${symbol}</b> من القائمة.`, { parse_mode: 'HTML' });
    else ctx.reply(`⚠️ لم يتم العثور على السهم <b>${symbol}</b> في القائمة.`, { parse_mode: 'HTML' });
  });

  // 9. /trades - List open tracked trades across SWING, WEEKLY, and INTRADAY
  bot.command('trades', (ctx: Context) => {
    const openTrades = intradayTracker.getOpenTrades();
    if (openTrades.length === 0) {
      return ctx.replyWithHTML('ℹ️ <b>لا توجد صفقات مفتوحة حالياً.</b>');
    }

    const badgeFor = (strategy?: string): string => {
      if (strategy === 'SWING') return '⭐ رئيسي';
      if (strategy === 'WEEKLY') return '📅 أسبوعي';
      return '⚡ لحظي';
    };

    const swingCount = openTrades.filter((t) => t.strategy === 'SWING').length;
    const weeklyCount = openTrades.filter((t) => t.strategy === 'WEEKLY').length;
    const intradayCount = openTrades.filter((t) => !t.strategy || t.strategy === 'INTRADAY').length;

    let msg = `🎯 <b>الصفقات المفتوحة حالياً (${openTrades.length}):</b>\n`;
    msg += `<i>⭐ رئيسي: ${swingCount} | 📅 أسبوعي: ${weeklyCount} | ⚡ لحظي: ${intradayCount}</i>\n`;
    msg += `<i>الإغلاق تلقائي بالكامل عند TP1 أو SL</i>\n\n`;

    for (const t of openTrades) {
      const entryDate = new Date(t.entryTime).toLocaleString('ar-EG');
      const tp1 = t.tp1 ?? t.targetPrice;
      const shariaTag =
        t.shariaTier === 'NON_COMPLIANT' || t.isHalal === false
          ? '🔴 غير متوافق شرعياً'
          : t.shariaTier === 'MARGINAL'
          ? '🟡 متوافق حدي'
          : '🟢 حلال';
      msg += `🔹 <b>${t.symbol}</b> [${badgeFor(t.strategy)}] (${t.recommendationType === 'STRONG_BUY' ? 'شراء قوي' : 'شراء'})\n`;
      msg += `🕌 الشريعة: <b>${shariaTag}</b>\n`;
      msg += `💵 سعر الدخول: <code>${t.entryPrice} ج.م</code>\n`;
      msg += `🎯 هدف الإغلاق (TP1): <code>${tp1} ج.م</code>\n`;
      msg += `🛑 وقف الخسارة (SL): <code>${t.stopLossPrice} ج.م</code>\n`;
      msg += `⏰ وقت الفتح: <i>${entryDate}</i>\n\n`;
    }
    ctx.replyWithHTML(msg);
  });

  // 9B. /weekly - Top 1-4 week swing opportunities (all stocks with Sharia tags)
  bot.command('weekly', async (ctx: Context) => {
    ctx.reply('📅 جاري فحص أفضل فرص التداول الأسبوعي (1 - 4 أسابيع)...');
    try {
      const { regime, benchmarkContext } = await dataFetcher.detectMarketRegime();
      const watchlist = stateManager.getWatchlist();
      const batchResults = await dataFetcher.getBatchQuoteAndIndicators(watchlist);
      if (batchResults.length === 0) {
        return ctx.reply('⚠️ تعذر جلب بيانات الأسهم حالياً.');
      }

      const analyses = batchResults.map((r) => {
        const analysis = signalDetector.analyzeStockWithIndicators(
          r.stock,
          r.quote,
          r.indicators,
          r.automatedFairValue,
          r.fairValueConfidence,
          regime,
          benchmarkContext
        );
        const shariaInfo = shariaService.getShariaInfo(r.stock.symbol);
        analysis.shariaInfo = shariaInfo;
        analysis.shariaTier = shariaInfo.tier;
        return analysis;
      });

      ctx.replyWithHTML(formatWeeklyOpportunities(analyses));
    } catch (error) {
      logger.error(`Error handling /weekly: ${error}`);
      ctx.reply('❌ حدث خطأ أثناء تحليل فرص التداول الأسبوعي.');
    }
  });

  // 10. /performance - Show statistics for closed trades overall and per strategy
  bot.command('performance', (ctx: Context) => {
    const closedTrades = intradayTracker.getClosedTrades();
    if (closedTrades.length === 0) {
      return ctx.replyWithHTML('ℹ️ <b>لا توجد صفقات مغلقة لتحديد إحصائيات الأداء بعد.</b>');
    }

    const badgeFor = (strategy?: string): string => {
      if (strategy === 'SWING') return '⭐ رئيسي';
      if (strategy === 'WEEKLY') return '📅 أسبوعي';
      return '⚡ لحظي';
    };

    const total = closedTrades.length;
    const targetHits = closedTrades.filter((t) => t.status === 'CLOSED_TARGET_HIT');
    const stopLossHits = closedTrades.filter((t) => t.status === 'CLOSED_STOP_LOSS_HIT');

    const winCount = targetHits.length;
    const lossCount = stopLossHits.length;
    const winRate = Number(((winCount / total) * 100).toFixed(1));

    let totalPnl = 0;
    for (const t of closedTrades) {
      totalPnl += t.pnlPercentage || 0;
    }
    const avgPnl = Number((totalPnl / total).toFixed(2));

    let msg = `📈 <b>إحصائيات أداء الصفقات المغلقة (Performance):</b>\n\n`;
    msg += `📊 إجمالي الصفقات المغلقة: <b>${total}</b>\n`;
    msg += `🟢 الأهداف المحققة (TP1): <b>${winCount}</b>\n`;
    msg += `🔴 وقف الخسارة المفعل (SL): <b>${lossCount}</b>\n`;
    msg += `🎯 نسبة النجاح (Win Rate): <b>${winRate}%</b>\n`;
    msg += `📈 إجمالي الأرباح/الخسائر المجمعة: <b>${totalPnl > 0 ? '+' : ''}${totalPnl.toFixed(2)}%</b>\n`;
    msg += `📊 متوسط الأرباح/الخسائر لكل صفقة: <b>${avgPnl > 0 ? '+' : ''}${avgPnl}%</b>\n\n`;

    msg += `<b>📋 تفصيل الأداء حسب نوع التوصية:</b>\n`;
    for (const st of ['SWING', 'WEEKLY', 'INTRADAY'] as const) {
      const list = closedTrades.filter((t) => (t.strategy || 'INTRADAY') === st);
      if (list.length === 0) continue;
      const stWins = list.filter((t) => t.status === 'CLOSED_TARGET_HIT').length;
      const stPnl = list.reduce((s, t) => s + (t.pnlPercentage || 0), 0);
      const stWr = Number(((stWins / list.length) * 100).toFixed(1));
      msg += `• ${badgeFor(st)}: <b>${list.length}</b> صفقة | نجاح <b>${stWr}%</b> | العائد <b>${stPnl > 0 ? '+' : ''}${stPnl.toFixed(2)}%</b>\n`;
    }
    msg += `\n`;

    msg += `🕒 <i>آخر 5 صفقات مغلقة:</i>\n`;
    const recent = closedTrades.slice(-5).reverse();
    for (const t of recent) {
      const icon =
        t.status === 'CLOSED_TARGET_HIT'
          ? '🟢 🎯'
          : t.status === 'CLOSED_EOD'
          ? '🏁'
          : '🔴 🛑';
      const shariaIcon =
        t.shariaTier === 'NON_COMPLIANT' || t.isHalal === false
          ? '🔴'
          : t.shariaTier === 'MARGINAL'
          ? '🟡'
          : '🟢';
      const pnl = t.pnlPercentage !== undefined ? t.pnlPercentage : 0;
      msg += `${icon} <b>${t.symbol}</b> [${badgeFor(t.strategy)} | ${shariaIcon}]: الدخول <code>${t.entryPrice}</code> | الإغلاق <code>${t.closePrice}</code> | العائد <b>${pnl > 0 ? '+' : ''}${pnl}%</b>\n`;
    }

    ctx.replyWithHTML(msg);
  });
}
