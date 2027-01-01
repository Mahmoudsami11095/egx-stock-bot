import cron from 'node-cron';
import { config } from '../config/environment';
import { StateManager } from '../services/stateManager';
import { DataFetcherService } from '../services/dataFetcher';
import { SignalDetectorService } from '../services/signalDetector';
import { GoldService } from '../services/goldService';
import { ShariaService } from '../services/shariaService';
import { ExportService } from '../services/exportService';
import { GoogleSheetsService } from '../services/googleSheetsService';
import { TelegramBotService } from '../bot/telegramBot';
import { logger } from '../services/logger';
import { StockAnalysisResult } from '../types/stock';
import { IntradayTrackerService } from '../services/intradayTracker';
import { EgxOfficialHarvesterService } from '../services/egxOfficialHarvester';
import { StockasticHarvesterService } from '../services/stockasticHarvester';
import { EgxLiveScraperService } from '../services/egxLiveScraperService';
import { isEgxMarketOpen } from '../services/signals/egxCalendar';
import { harvestCatalystsFromRss, harvestMarketInvestorFlows } from '../services/signals/marketDataHarvester';
import signalEngineConfig from '../config/signalEngineConfig.json';

export class CronSchedulerService {
  private goldService = new GoldService();
  private shariaService = new ShariaService();
  private exportService = new ExportService();
  private googleSheetsService = new GoogleSheetsService();
  private egxHarvester = new EgxOfficialHarvesterService();
  private stockasticHarvester = new StockasticHarvesterService();

  constructor(
    private stateManager: StateManager,
    private dataFetcher: DataFetcherService,
    private signalDetector: SignalDetectorService,
    private telegramBot: TelegramBotService,
    private intradayTracker: IntradayTrackerService,
    private egxLiveScraper?: EgxLiveScraperService
  ) {}

  public startSchedule(): void {
    const cronExpr = config.cronSchedule;
    logger.info(`⏰ Starting Automated Market Monitor Cron Schedule (${cronExpr})`);
    
    // 1. Regular 5-minute stock & gold market scan
    cron.schedule(cronExpr, async () => { await this.runMarketScan(); });
    setImmediate(async () => { await this.runMarketScan(); });

    // 2. Weekly Sharia Audit Sync Cron (Every Sunday at 2:00 AM: '0 2 * * 0')
    logger.info(`🕌 Scheduling Weekly Sharia Audit Sync ('0 2 * * 0')...`);
    cron.schedule('0 2 * * 0', async () => { await this.runWeeklyShariaAudit(); });
    
    // Initial Sharia database sync on startup
    setImmediate(async () => { await this.runWeeklyShariaAudit(); });

    // 3. Daily Market Close Excel & Google Sheet Sync (Sun-Thu at 3:00 PM: '0 15 * * 0-4')
    logger.info(`📁 Scheduling Daily Market Close Excel & Google Sheet Sync ('0 15 * * 0-4')...`);
    cron.schedule('0 15 * * 0-4', async () => { await this.sendDailySheetReport(); });

    // 4. EGX Official Beta Exchange Live Harvester (Every 15 mins during trading hours: Sun-Thu 10:00 to 14:45)
    logger.info(`🏛️ Scheduling EGX Official Exchange Harvester ('*/15 10-14 * * 0-4')...`);
    cron.schedule('*/15 10-14 * * 0-4', async () => {
      await this.egxHarvester.runHarvest();
    });

    // 5. Stockastic Automated LTM Financials Harvester (Every Sunday at 3:00 AM & Wed at 4:00 PM)
    logger.info(`⚡ Scheduling Stockastic Automated LTM Financials Harvester ('0 3 * * 0')...`);
    cron.schedule('0 3 * * 0', async () => {
      await this.stockasticHarvester.runHarvest();
    });

    // 6. EOD Intraday Trade Auto-Close (Sun-Thu at 14:35 Africa/Cairo)
    if ((signalEngineConfig as any).intraday?.autoCloseAtSessionEnd) {
      logger.info(`🏁 Scheduling EOD Intraday Auto-Close ('35 14 * * 0-4' Africa/Cairo)...`);
      cron.schedule(
        '35 14 * * 0-4',
        async () => {
          try {
            if (this.intradayTracker.getOpenTrades('INTRADAY').length === 0) return;
            const watchlist = this.stateManager.getWatchlist();
            const batchResults = await this.dataFetcher.getBatchQuoteAndIndicators(watchlist);
            const priceMap = new Map<string, { price: number; nameAr?: string }>();
            for (const r of batchResults) {
              priceMap.set(r.stock.symbol.toUpperCase(), {
                price: r.quote.currentPrice,
                nameAr: r.quote.nameAr,
              });
            }
            await this.intradayTracker.closeEndOfDayTrades(priceMap, this.telegramBot);
          } catch (err) {
            logger.error(`Error during EOD intraday auto-close: ${err}`);
          }
        },
        { timezone: 'Africa/Cairo' }
      );
    } else {
      logger.info(`🏁 EOD Intraday Auto-Close disabled by config (open trades carry over until TP/SL).`);
    }

    // 7. Daily Post-Close Catalysts & Investor Flows Harvester (Sun-Thu at 16:00 Africa/Cairo)
    logger.info(`📰 Scheduling Daily Catalyst & Investor Flow Harvester ('0 16 * * 0-4' Africa/Cairo)...`);
    cron.schedule(
      '0 16 * * 0-4',
      async () => {
        try {
          const watchlist = this.stateManager.getWatchlist();
          await harvestCatalystsFromRss(watchlist);
          await harvestMarketInvestorFlows();
        } catch (err) {
          logger.error(`Error during daily catalyst/flow harvest: ${err}`);
        }
      },
      { timezone: 'Africa/Cairo' }
    );
  }

  public async sendDailySheetReport(): Promise<void> {
    logger.info('📊 Generating Daily Market Close Excel/CSV Sheet Report...');
    try {
      const { regime, benchmarkContext: rawBenchCtx } = await this.dataFetcher.detectMarketRegime();
      const benchmarkContext = {
        ...rawBenchCtx,
        openingRanges: this.egxLiveScraper?.getOpeningRangesMap(),
      };
      const watchlist = this.stateManager.getWatchlist();
      const batchResults = await this.dataFetcher.getBatchQuoteAndIndicators(watchlist);
      const analyses = batchResults.map((r) => {
        const analysis = this.signalDetector.analyzeStockWithIndicators(
          r.stock,
          r.quote,
          r.indicators,
          r.automatedFairValue,
          r.fairValueConfidence,
          regime,
          benchmarkContext
        );
        const shariaInfo = this.shariaService.getShariaInfo(r.stock.symbol);
        analysis.shariaInfo = shariaInfo;
        analysis.shariaTier = shariaInfo.tier;
        return analysis;
      });

      analyses.sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent);

      // 1. Sync Live Google Sheet (Online)
      await this.googleSheetsService.syncToGoogleSheet(analyses);

      // 2. Generate and send CSV file
      const filePath = this.exportService.generateCsv(analyses);
      await this.telegramBot.sendDocumentToSubscribers(
        filePath,
        '📊 **تقرير شيت البيانات اليومي الختامي لأسهم البورصة المصرية والقيم العادلة وتوصيات الشراء**'
      );
    } catch (err) {
      logger.error(`Error sending daily sheet report: ${err}`);
    }
  }

  public async runWeeklyShariaAudit(): Promise<void> {
    logger.info('🕌 Running Live Sharia Compliance Sync from stocks.templatesnippet.com (tagging all EGX stocks)...');
    try {
      const { added } = await this.shariaService.syncHalalWatchlist(this.stateManager);
      logger.info(`🕌 Sharia audit/sync completed (${added} stocks added; all stocks retained with compliance tags).`);
    } catch (err) {
      logger.error(`Error running weekly Sharia audit: ${err}`);
    }
  }

  public async runMarketScan(): Promise<void> {
    logger.info('🔍 Starting automated market scan via TradingView...');

    // 1. Scan Gold
    try {
      const goldPrices = await this.goldService.getLiveGoldPrices();
      logger.info(`[Gold Scan] XAU/USD: $${goldPrices.goldUsdPerOz} | 21K: ${goldPrices.gold21kEgp} EGP | Signal: ${goldPrices.signalType} | RSI: ${goldPrices.rsi}`);

      if (this.stateManager.shouldSendAlert('GOLD', goldPrices.signalType, goldPrices.goldUsdPerOz)) {
        logger.info(`🚨 New Gold Buy/Sell Signal triggered! Sending Telegram alert...`);
        const goldMsg = this.goldService.formatGoldMessage(goldPrices);
        await this.telegramBot.broadcastRawMessage(goldMsg);
      }
    } catch (err) {
      logger.error(`Error scanning Gold: ${err}`);
    }

    // 2. Batch Scan Stocks Watchlist (<1s) — honor MARKET_HOURS_ONLY using Sun-Thu Cairo calendar
    if (config.marketHoursOnly && !isEgxMarketOpen()) {
      logger.info('⏸️ Skipping stock watchlist scan — EGX market is currently closed (Africa/Cairo).');
      logger.info('✅ Market scan completed.');
      return;
    }

    try {
      const { regime, benchmarkContext: rawBenchCtx } = await this.dataFetcher.detectMarketRegime();
      const benchmarkContext = {
        ...rawBenchCtx,
        openingRanges: this.egxLiveScraper?.getOpeningRangesMap(),
      };
      const watchlist = this.stateManager.getWatchlist();
      const batchResults = await this.dataFetcher.getBatchQuoteAndIndicators(watchlist);
      const analyses: StockAnalysisResult[] = [];

      for (const r of batchResults) {
        const analysis = this.signalDetector.analyzeStockWithIndicators(
          r.stock,
          r.quote,
          r.indicators,
          r.automatedFairValue,
          r.fairValueConfidence,
          regime,
          benchmarkContext
        );
        const shariaInfo = this.shariaService.getShariaInfo(r.stock.symbol);
        analysis.shariaInfo = shariaInfo;
        analysis.shariaTier = shariaInfo.tier;
        analyses.push(analysis);
        logger.info(`[Scan] ${r.stock.symbol}: ${r.quote.currentPrice} EGP | FV: ${r.automatedFairValue} | Score: ${analysis.signalScore} (${analysis.signalType}) | Regime: ${regime}`);

        if (
          this.stateManager.shouldSendAlert(
            r.stock.symbol,
            analysis.signalType,
            r.quote.currentPrice,
            analysis.signalScore,
            analysis.signalId,
            analysis.expiresAt
          )
        ) {
          logger.info(`🚨 New signal for ${r.stock.symbol}! Sending Telegram alert...`);
          await this.telegramBot.sendNotificationCard(analysis);
        }
      }

      // Track and check intraday recommendations
      await this.intradayTracker.trackAndCheck(analyses, this.telegramBot);
    } catch (error) {
      logger.error(`Error scanning stocks watchlist: ${error}`);
    }

    logger.info('✅ Market scan completed.');
  }
}
