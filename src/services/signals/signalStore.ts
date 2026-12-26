import fs from 'fs';
import path from 'path';
import signalEngineConfig from '../../config/signalEngineConfig.json';
import { SignalType } from '../../types/stock';
import { logger } from '../logger';

export interface StoredSignalState {
  signalId: string;
  lastSignalType: SignalType;
  lastScore: number;
  lastPrice: number;
  lastAlertTime: number;
  expiresAt?: string;
}

export class SignalStore {
  private filePath: string;
  private states: Map<string, StoredSignalState> = new Map();
  private cooldownMs: number;
  private significantMovePercent: number;

  constructor(customFilePath?: string) {
    this.cooldownMs = signalEngineConfig.alertHygiene.cooldownMs;
    this.significantMovePercent = signalEngineConfig.alertHygiene.significantMovePercent;

    if (customFilePath) {
      this.filePath = customFilePath;
    } else {
      try {
        const dataDir = path.join(process.cwd(), 'data');
        if (!process.env.VERCEL && !fs.existsSync(dataDir)) {
          fs.mkdirSync(dataDir, { recursive: true });
        }
        this.filePath = path.join(dataDir, 'signal_store.json');
      } catch (_) {
        this.filePath = path.join('/tmp', 'signal_store.json');
      }
    }

    this.load();
  }

  private load(): void {
    if (process.env.VERCEL) return;
    try {
      if (fs.existsSync(this.filePath)) {
        const raw = fs.readFileSync(this.filePath, 'utf-8');
        const parsed: Record<string, StoredSignalState> = JSON.parse(raw);
        for (const [sym, state] of Object.entries(parsed || {})) {
          if (state && state.lastSignalType) {
            this.states.set(sym.toUpperCase(), state);
          }
        }
      }
    } catch (err) {
      logger.warn(`Could not load signal_store.json: ${err}`);
    }
  }

  private save(): void {
    if (process.env.VERCEL) return;
    try {
      const dir = path.dirname(this.filePath);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      const obj: Record<string, StoredSignalState> = {};
      for (const [sym, state] of this.states.entries()) {
        obj[sym] = state;
      }
      fs.writeFileSync(this.filePath, JSON.stringify(obj, null, 2), 'utf-8');
    } catch (err) {
      logger.warn(`Could not save signal_store.json: ${err}`);
    }
  }

  public getState(symbol: string): StoredSignalState | undefined {
    return this.states.get(symbol.toUpperCase());
  }

  /**
   * Returns true ONLY when an actionable alert should be broadcast:
   * - First actionable signal for the symbol
   * - Signal state transition (e.g., NEUTRAL -> BUY, BUY -> STRONG_BUY, BUY -> SELL)
   * - Cooldown elapsed AND price moved >= significantMovePercent since last alert
   *
   * When currentSignal === 'NEUTRAL', updates stored state silently so a future
   * re-entry into BUY/SELL is recognized as a fresh state transition.
   */
  public shouldSendAlert(
    symbol: string,
    currentSignal: SignalType,
    currentPrice: number,
    currentScore: number = 0,
    signalId?: string,
    expiresAt?: string
  ): boolean {
    const key = symbol.toUpperCase();
    const now = Date.now();
    const existing = this.states.get(key);
    const id = signalId || `${key}_${new Date(now).toISOString().slice(0, 10).replace(/-/g, '')}_${currentSignal}`;

    if (currentSignal === 'NEUTRAL') {
      if (existing && existing.lastSignalType !== 'NEUTRAL') {
        this.states.set(key, {
          signalId: id,
          lastSignalType: 'NEUTRAL',
          lastScore: currentScore,
          lastPrice: currentPrice,
          lastAlertTime: existing.lastAlertTime,
          expiresAt,
        });
        this.save();
      }
      return false;
    }

    if (!existing) {
      this.states.set(key, {
        signalId: id,
        lastSignalType: currentSignal,
        lastScore: currentScore,
        lastPrice: currentPrice,
        lastAlertTime: now,
        expiresAt,
      });
      this.save();
      return true;
    }

    if (existing.lastSignalType !== currentSignal) {
      this.states.set(key, {
        signalId: id,
        lastSignalType: currentSignal,
        lastScore: currentScore,
        lastPrice: currentPrice,
        lastAlertTime: now,
        expiresAt,
      });
      this.save();
      return true;
    }

    const elapsed = now - existing.lastAlertTime;
    const movePct =
      existing.lastPrice > 0
        ? Math.abs(((currentPrice - existing.lastPrice) / existing.lastPrice) * 100)
        : 0;

    if (elapsed >= this.cooldownMs && movePct >= this.significantMovePercent) {
      this.states.set(key, {
        signalId: id,
        lastSignalType: currentSignal,
        lastScore: currentScore,
        lastPrice: currentPrice,
        lastAlertTime: now,
        expiresAt,
      });
      this.save();
      return true;
    }

    return false;
  }
}
