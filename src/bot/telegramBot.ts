import { Telegraf } from 'telegraf';
import { config } from '../config/environment';
import { StateManager } from '../services/stateManager';
import { DataFetcherService } from '../services/dataFetcher';
import { SignalDetectorService } from '../services/signalDetector';
import { setupCommands } from './commands';
import { StockAnalysisResult } from '../types/stock';
import { formatSignalCard } from './templates';
import { logger } from '../services/logger';
import { IntradayTrackerService } from '../services/intradayTracker';

export class TelegramBotService {
  public bot: Telegraf | null = null;

  constructor(
    private stateManager: StateManager,
    private dataFetcher: DataFetcherService,
    private signalDetector: SignalDetectorService,
    private intradayTracker: IntradayTrackerService = new IntradayTrackerService()
  ) {
    if (config.telegramBotToken) {
      this.bot = new Telegraf(config.telegramBotToken);
      setupCommands(
        this.bot,
        this.stateManager,
        this.dataFetcher,
        this.signalDetector,
        undefined, // goldService
        undefined, // shariaService
        undefined, // exportService
        undefined, // googleSheetsService
        this.intradayTracker
      );
    }
  }

  public async start(): Promise<void> {
    if (!this.bot) return;
    const bot = this.bot;
    await new Promise<void>((resolve) => {
      let settled = false;
      const done = () => {
        if (!settled) {
          settled = true;
          resolve();
        }
      };
      const timer = setTimeout(() => {
        logger.warn('⚠️ Telegram Bot launch timed out after 10s — continuing startup in background.');
        done();
      }, 10_000);

      bot
        .launch(() => {
          clearTimeout(timer);
          logger.info('🤖 Telegram Bot launched successfully!');
          done();
        })
        .catch((error) => {
          clearTimeout(timer);
          logger.error(`Failed to launch Telegram Bot: ${error}`);
          done();
        });
    });
  }

  public async sendDocumentToSubscribers(filePath: string, caption?: string): Promise<void> {
    if (!this.bot) return;

    const subscribers = this.stateManager.getSubscribers();
    if (config.telegramChatId && !subscribers.includes(config.telegramChatId)) {
      subscribers.push(config.telegramChatId);
    }

    for (const chatId of subscribers) {
      try {
        await this.bot.telegram.sendDocument(chatId, { source: filePath }, { caption });
        logger.info(`📄 Spreadsheet document sent to Chat ID (${chatId}).`);
      } catch (error) {
        logger.error(`Failed to send document to ${chatId}: ${error}`);
      }
    }
  }

  public async broadcastRawMessage(htmlMessage: string): Promise<void> {
    if (!this.bot) return;

    const subscribers = this.stateManager.getSubscribers();
    if (config.telegramChatId && !subscribers.includes(config.telegramChatId)) {
      subscribers.push(config.telegramChatId);
    }

    if (subscribers.length === 0) return;

    for (const chatId of subscribers) {
      try {
        await this.bot.telegram.sendMessage(chatId, htmlMessage, { parse_mode: 'HTML' });
        logger.info(`✅ Broadcast message sent to Chat ID (${chatId}).`);
      } catch (error) {
        logger.error(`Failed to send broadcast message to ${chatId}: ${error}`);
      }
    }
  }

  public async broadcastNotificationCard(analysis: StockAnalysisResult): Promise<void> {
    const htmlCard = formatSignalCard(analysis, analysis.shariaInfo as any);
    await this.broadcastRawMessage(htmlCard);
  }

  public async sendNotificationCard(analysis: StockAnalysisResult, chatId?: string): Promise<boolean> {
    await this.broadcastNotificationCard(analysis);
    return true;
  }

  public stop(reason: string): void { if (this.bot) this.bot.stop(reason); }
}
