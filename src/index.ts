import path from 'path';
import zlib from 'zlib';
import express from 'express';
import { StateManager } from './services/stateManager';
import { DataFetcherService } from './services/dataFetcher';
import { SignalDetectorService } from './services/signalDetector';
import { TelegramBotService } from './bot/telegramBot';
import { CronSchedulerService } from './scheduler/cronScheduler';
import { logger } from './services/logger';

import { GoldService } from './services/goldService';
import { ShariaService } from './services/shariaService';
import { IntradayTrackerService } from './services/intradayTracker';

import http from 'http';
import { WebSocketServer, WebSocket } from 'ws';
import { EgxLiveScraperService } from './services/egxLiveScraperService';
import { DataSource } from './types/stock';

async function bootstrap() {
  logger.info('=====================================================');
  logger.info('🚀 Launching EGX Stock Signal Telegram Bot & Web System');
  logger.info('=====================================================');

  const stateManager = new StateManager();
  const dataFetcher = new DataFetcherService();
  const signalDetector = new SignalDetectorService();
  const goldService = new GoldService();
  const shariaService = new ShariaService();
  const intradayTracker = new IntradayTrackerService();
  const telegramBot = new TelegramBotService(stateManager, dataFetcher, signalDetector, intradayTracker);
  const egxLiveScraper = new EgxLiveScraperService();
  const cronScheduler = new CronSchedulerService(stateManager, dataFetcher, signalDetector, telegramBot, intradayTracker, egxLiveScraper);

  // 1. Create HTTP & WebSocket Server for Angular SPA & Live Tick Feed
  const app = express();
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  const port = process.env.PORT || 5000;
  const angularDistPath = path.join(process.cwd(), 'frontend', 'dist', 'frontend', 'browser');

  server.on('upgrade', (request, socket, head) => {
    try {
      const url = new URL(request.url || '', `http://${request.headers.host || 'localhost'}`);
      if (url.pathname === '/ws/live-stocks' || url.pathname === '/ws/live-stocks/') {
        wss.handleUpgrade(request, socket, head, (ws) => {
          wss.emit('connection', ws, request);
        });
      } else {
        socket.destroy();
      }
    } catch (e) {
      socket.destroy();
    }
  });

  app.get('/ws/live-stocks', (req, res) => {
    res.status(200).send('EGX WebSocket Server is Active. Upgrade to WebSocket protocol (ws:// or wss://) to stream live prices.');
  });

  wss.on('connection', (ws: WebSocket) => {
    logger.info('🔌 New WebSocket client connected for live EGX updates.');
    // Send cached snapshot immediately on connect
    const initialQuotes = egxLiveScraper.getAllCachedQuotes();
    if (initialQuotes.length > 0) {
      ws.send(JSON.stringify({ type: 'SNAPSHOT', data: initialQuotes }));
    }

    ws.on('close', () => {
      logger.info('🔌 WebSocket client disconnected.');
    });
  });

  // Broadcast price ticks to all connected clients and check live intraday trade closures
  egxLiveScraper.on('priceTick', async (update) => {
    const payload = JSON.stringify({ type: 'TICK', data: update });
    wss.clients.forEach((client) => {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    });

    if (intradayTracker.getOpenTrades().length > 0) {
      try {
        await intradayTracker.checkTradeClosures(
          [{ symbol: update.symbol, price: update.price, high: update.high, low: update.low }],
          telegramBot
        );
      } catch (err) {
        logger.error(`Error in live priceTick intraday trade closure check: ${err}`);
      }
    }
  });

  // Start EGX Live Scraper background engine
  const watchlist = stateManager.getWatchlist();
  egxLiveScraper.start(watchlist);

  // REST API Endpoints for Angular SPA
  const stocksApiCache = new Map<string, { json: string; gzip: Buffer; ts: number }>();
  const STOCKS_API_CACHE_TTL_MS = 30_000;

  app.get('/api/stocks', async (req, res) => {
    try {
      const source = (req.query.source as any) || 'tradingview';
      const useOverrides = req.query.use_overrides === 'true';
      const bypassCache = req.query.force === 'true' || req.query.rss === 'true';
      const cacheKey = `${source}:${useOverrides}`;
      const acceptsGzip = String(req.headers['accept-encoding'] || '').toLowerCase().includes('gzip');

      const sendPayload = (payload: { json: string; gzip: Buffer; ts: number }) => {
        res.setHeader('X-Data-Timestamp', String(payload.ts));
        res.setHeader('Content-Type', 'application/json; charset=utf-8');
        if (acceptsGzip) {
          res.setHeader('Content-Encoding', 'gzip');
          res.setHeader('Vary', 'Accept-Encoding');
          return res.send(payload.gzip);
        }
        return res.send(payload.json);
      };

      const cached = stocksApiCache.get(cacheKey);
      if (!bypassCache && cached && Date.now() - cached.ts < STOCKS_API_CACHE_TTL_MS) {
        return sendPayload(cached);
      }

      if (dataFetcher.getMarketRegime() === 'UNKNOWN') {
        await dataFetcher.detectMarketRegime();
      }
      const watchlist = stateManager.getWatchlist();
      const batchResults = await dataFetcher.getBatchQuoteAndIndicators(watchlist, source);
      const regime = dataFetcher.getMarketRegime();
      const benchmarkContext = {
        ...dataFetcher.getBenchmarkContext(),
        openingRanges: egxLiveScraper.getOpeningRangesMap(),
      };
      const results = [];
      for (const item of batchResults) {
        const analysis = signalDetector.analyzeStockWithIndicators(
          item.stock,
          item.quote,
          item.indicators,
          item.automatedFairValue,
          item.fairValueConfidence,
          regime,
          benchmarkContext
        );

        // Enrich with real-time Sharia Compliance metrics (Zakat & Purification)
        const shariaInfo = shariaService.getShariaInfo(item.stock.symbol);
        analysis.shariaInfo = {
          isHalal: shariaInfo.isHalal,
          tier: shariaInfo.tier,
          statusText: shariaInfo.statusText,
          haramRevenuePercent: shariaInfo.haramRevenuePercent,
          debtRatioPercent: shariaInfo.debtRatioPercent,
          purificationPercent: shariaInfo.purificationPercent,
          reason: shariaInfo.reason
        };

        // Flat compatibility fields for legacy frontend bindings
        (analysis as any).shariaTier = shariaInfo.tier;
        (analysis as any).shariaStatusText = shariaInfo.statusText;
        (analysis as any).purificationPercent = shariaInfo.purificationPercent;

        results.push(analysis);
      }
      const json = JSON.stringify(results);
      const entry = { json, gzip: zlib.gzipSync(json), ts: Date.now() };
      stocksApiCache.set(cacheKey, entry);
      return sendPayload(entry);
    } catch (err: any) {
      logger.error(`Error in /api/stocks: ${err}`);
      res.status(500).json({ error: err.message });
    }
  });

  const fairValueCompareHandler = require(path.join(__dirname, '../api/fair-value-compare.js'));
  app.get('/api/fair-value-compare', (req, res) => {
    fairValueCompareHandler(req, res);
  });

  const priceCompareHandler = require(path.join(__dirname, '../api/price-compare.js'));
  app.get('/api/price-compare', (req, res) => {
    priceCompareHandler(req, res);
  });

  const sectorRotationHandler = require(path.join(__dirname, '../api/sector-rotation.js'));
  app.get('/api/sector-rotation', (req, res) => {
    sectorRotationHandler(req, res);
  });

  app.get('/api/gold', async (req, res) => {
    try {
      const goldPrices = await goldService.getLiveGoldPrices();
      res.json({
        goldUsdPerOz: goldPrices.goldUsdPerOz,
        usdEgpRate: goldPrices.usdToEgp,
        gold24kEgp: goldPrices.gold24kEgp,
        gold21kEgp: goldPrices.gold21kEgp,
        gold18kEgp: goldPrices.gold18kEgp,
        goldCoinEgp: goldPrices.goldSovereignEgp,
        signalType: goldPrices.signalType,
        rsi: goldPrices.rsi
      });
    } catch (err: any) {
      logger.error(`Error fetching live gold prices: ${err}`);
      res.status(500).json({ error: err.message });
    }
  });

  app.get('/api/intraday-trades', async (req, res) => {
    try {
      const rawStrategy = typeof req.query.strategy === 'string' ? req.query.strategy.toUpperCase() : undefined;
      const validStrategy =
        rawStrategy === 'INTRADAY' || rawStrategy === 'SWING' || rawStrategy === 'WEEKLY'
          ? rawStrategy
          : undefined;
      res.json({
        success: true,
        open: intradayTracker.getOpenTrades(validStrategy),
        closed: intradayTracker.getClosedTrades(validStrategy)
      });
    } catch (err: any) {
      logger.error(`Error in /api/intraday-trades: ${err}`);
      res.status(500).json({ error: err.message });
    }
  });

  app.all('/api/update-overrides', async (req, res) => {
    try {
      const updateOverridesHandler = require('../api/update-overrides.js');
      await updateOverridesHandler(req, res);
    } catch (err: any) {
      logger.error(`Error in /api/update-overrides: ${err}`);
      res.status(500).json({ error: err.message });
    }
  });

  app.post('/api/github-webhook', (req, res) => {
    const { exec } = require('child_process');
    logger.info('⚡ GitHub Webhook received! Syncing latest code...');
    exec('/home/azureuser/egx-stock-bot/auto_git_pull.sh', (err: any, stdout: any, stderr: any) => {
      if (err) logger.error(`Webhook sync error: ${stderr}`);
      else logger.info(`Webhook sync output: ${stdout}`);
    });
    res.json({ status: 'ok', message: 'Deployment triggered successfully' });
  });

  app.use(express.static(angularDistPath));

  // Fallback route for Angular SPA client-side routing
  app.get('*', (req, res) => {
    res.sendFile(path.join(angularDistPath, 'index.html'));
  });

  server.listen(Number(port), '0.0.0.0', () => {
    logger.info(`🌐 Angular Web Application & WebSocket Server live at: http://0.0.0.0:${port} (Public Access)`);
    logger.info(`⚡ Live WebSocket Stream Endpoint: ws://localhost:${port}/ws/live-stocks`);
  });

  const disableBot = process.env.DISABLE_TELEGRAM_BOT === 'true';

  if (!disableBot) {
    // 2. Start Telegram bot instance
    await telegramBot.start();
  } else {
    logger.info('⚠️ Telegram Bot polling is DISABLED via DISABLE_TELEGRAM_BOT=true to save RAM.');
  }

  // 3. Start scheduled market monitoring (Website automation requires this to run)
  cronScheduler.startSchedule();

  // Graceful shutdown handling
  process.once('SIGINT', () => {
    logger.info('Stopping application...');
    if (!disableBot) telegramBot.stop('SIGINT');
    process.exit(0);
  });

  process.once('SIGTERM', () => {
    logger.info('Stopping application...');
    if (!disableBot) telegramBot.stop('SIGTERM');
    process.exit(0);
  });
}

bootstrap().catch((error) => {
  logger.error(`Fatal application startup failure: ${error}`);
});
