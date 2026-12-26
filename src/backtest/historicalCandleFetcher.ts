import https from 'https';
import { Candle } from '../types/stock';

/**
 * Fetches historical daily OHLCV candles from Yahoo Finance v8 Chart API.
 * Appends `.CA` for EGX equity tickers unless already suffixed or prefixed with `^`.
 */
export function fetchYahooHistoricalCandles(
  symbol: string,
  range: string = '1y'
): Promise<Candle[]> {
  const upper = symbol.trim().toUpperCase();
  const yahooSym = upper.startsWith('^') || upper.endsWith('.CA') ? upper : `${upper}.CA`;

  return new Promise((resolve) => {
    const req = https.get(
      {
        hostname: 'query1.finance.yahoo.com',
        port: 443,
        path: `/v8/finance/chart/${encodeURIComponent(yahooSym)}?interval=1d&range=${encodeURIComponent(range)}`,
        headers: {
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
          Accept: 'application/json',
        },
        timeout: 8000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            if (res.statusCode !== 200) return resolve([]);
            const json = JSON.parse(body);
            const result = json?.chart?.result?.[0];
            const timestamps: number[] = result?.timestamp || [];
            const q = result?.indicators?.quote?.[0];
            if (!q || timestamps.length === 0) return resolve([]);

            const candles: Candle[] = [];
            for (let i = 0; i < timestamps.length; i++) {
              const open = q.open?.[i];
              const high = q.high?.[i];
              const low = q.low?.[i];
              const close = q.close?.[i];
              const volume = q.volume?.[i] ?? 0;
              if (
                typeof open === 'number' &&
                typeof high === 'number' &&
                typeof low === 'number' &&
                typeof close === 'number' &&
                Number.isFinite(close) &&
                close > 0 &&
                open > 0 &&
                high > 0 &&
                low > 0
              ) {
                candles.push({
                  date: new Date(timestamps[i] * 1000),
                  open: Number(open.toFixed(2)),
                  high: Number(high.toFixed(2)),
                  low: Number(low.toFixed(2)),
                  close: Number(close.toFixed(2)),
                  volume: Number.isFinite(volume) && volume > 0 ? Math.round(volume) : 0,
                });
              }
            }

            candles.sort((a, b) => a.date.getTime() - b.date.getTime());
            resolve(candles);
          } catch (_) {
            resolve([]);
          }
        });
      }
    );

    req.on('error', () => resolve([]));
    req.on('timeout', () => {
      req.destroy();
      resolve([]);
    });
  });
}
