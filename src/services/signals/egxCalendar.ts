import signalEngineConfig from '../../config/signalEngineConfig.json';

export interface CairoDateParts {
  year: number;
  month: number;
  day: number;
  weekday: number; // 0=Sun, 1=Mon, ..., 6=Sat
  hour: number;
  minute: number;
  dateStr: string; // YYYY-MM-DD
}

const WEEKDAY_MAP: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

const HOLIDAY_SET = new Set<string>(signalEngineConfig.egxSession.holidays || []);
const TRADING_DAYS = new Set<number>(signalEngineConfig.egxSession.tradingDays || [0, 1, 2, 3, 4]);

export function getCairoDateParts(date: Date = new Date()): CairoDateParts {
  const tz = signalEngineConfig.egxSession.timezone || 'Africa/Cairo';
  const formatter = new Intl.DateTimeFormat('en-US', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });

  const parts = formatter.formatToParts(date);
  const lookup = (type: string): string => parts.find((p) => p.type === type)?.value || '';

  const year = Number(lookup('year'));
  const month = Number(lookup('month'));
  const day = Number(lookup('day'));
  const weekdayStr = lookup('weekday');
  const rawHour = Number(lookup('hour'));
  // Some ICU implementations return 24 for midnight with hour12: false
  const hour = rawHour === 24 ? 0 : rawHour;
  const minute = Number(lookup('minute'));
  const weekday = WEEKDAY_MAP[weekdayStr] ?? 0;

  const pad = (n: number): string => String(n).padStart(2, '0');
  const dateStr = `${year}-${pad(month)}-${pad(day)}`;

  return { year, month, day, weekday, hour, minute, dateStr };
}

export function isEgxTradingDay(date: Date = new Date()): boolean {
  const parts = getCairoDateParts(date);
  if (!TRADING_DAYS.has(parts.weekday)) return false;
  if (HOLIDAY_SET.has(parts.dateStr)) return false;
  return true;
}

export function isEgxMarketOpen(date: Date = new Date()): boolean {
  if (!isEgxTradingDay(date)) return false;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const openMin =
    signalEngineConfig.egxSession.openHour * 60 + signalEngineConfig.egxSession.openMinute;
  const closeMin =
    signalEngineConfig.egxSession.closeHour * 60 +
    signalEngineConfig.egxSession.closeMinute +
    (signalEngineConfig.egxSession.marketOpenGraceMinutes ?? 5);

  return minutesOfDay >= openMin && minutesOfDay <= closeMin;
}

export function isEgxAfterClose(date: Date = new Date()): boolean {
  if (!isEgxTradingDay(date)) return false;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const closeMin =
    signalEngineConfig.egxSession.closeHour * 60 + signalEngineConfig.egxSession.closeMinute;

  return minutesOfDay >= closeMin;
}

export function formatCairoTimestamp(date: Date = new Date()): string {
  const parts = getCairoDateParts(date);
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${parts.dateStr} ${pad(parts.hour)}:${pad(parts.minute)} Cairo`;
}

export function getEgxSessionProgress(date: Date = new Date()): number {
  if (!isEgxMarketOpen(date)) return 1.0;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const openMin =
    signalEngineConfig.egxSession.openHour * 60 + signalEngineConfig.egxSession.openMinute;
  const closeMin =
    signalEngineConfig.egxSession.closeHour * 60 + signalEngineConfig.egxSession.closeMinute;
  const totalMin = Math.max(1, closeMin - openMin);
  const elapsed = Math.max(0, minutesOfDay - openMin);
  return Number(Math.max(0.12, Math.min(1.0, elapsed / totalMin)).toFixed(3));
}

export function isEgxLateSessionCutoff(date: Date = new Date()): boolean {
  if (!isEgxMarketOpen(date)) return false;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const cutoffHour = (signalEngineConfig as any).intraday?.lateEntryCutoffHour ?? 13;
  const cutoffMin = (signalEngineConfig as any).intraday?.lateEntryCutoffMinute ?? 45;
  return minutesOfDay >= cutoffHour * 60 + cutoffMin;
}

export function isEgxOpeningCooldown(date: Date = new Date()): boolean {
  if (!isEgxMarketOpen(date)) return false;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const openMin =
    signalEngineConfig.egxSession.openHour * 60 + signalEngineConfig.egxSession.openMinute;
  const cooldownMin = (signalEngineConfig as any).intraday?.openingCooldownMinutes ?? 15;
  const elapsed = minutesOfDay - openMin;
  return elapsed >= 0 && elapsed < cooldownMin;
}

export function isEgxOrbWindow(date: Date = new Date()): boolean {
  if (!isEgxMarketOpen(date)) return false;
  const parts = getCairoDateParts(date);
  const minutesOfDay = parts.hour * 60 + parts.minute;
  const openMin =
    signalEngineConfig.egxSession.openHour * 60 + signalEngineConfig.egxSession.openMinute;
  const orbMin = (signalEngineConfig as any).intraday?.orbWindowMinutes ?? 30;
  const elapsed = minutesOfDay - openMin;
  return elapsed >= 0 && elapsed < orbMin;
}
