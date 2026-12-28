export interface Candle {
  date: Date;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface StockQuote {
  symbol: string;
  yahooSymbol: string;
  nameEn: string;
  nameAr: string;
  currentPrice: number;
  previousClose: number;
  change: number;
  changePercent: number;
  dayHigh: number;
  dayLow: number;
  fiftyTwoWeekHigh: number;
  fiftyTwoWeekLow: number;
  volume: number;
  avgVolume: number;
  peRatio?: number;
  marketCap?: number;
  dividendYield?: number;
  dividendPerShare?: number;
  currency?: 'EGP' | 'USD';
}

export type SignalType = 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'TRIM' | 'SELL' | 'STRONG_SELL';
export type FairValueConfidence = 'HIGH' | 'MEDIUM' | 'LOW';
export type SignalConfidence = 'HIGH' | 'MEDIUM' | 'LOW';
export type MarketRegime = 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'UNKNOWN';
export type DataSource = 'tradingview' | 'investing' | 'yahoo' | 'eodhd' | 'egx_live_ws' | 'mubasher' | 'egx_beta';

export interface PillarScoreDetail {
  score: number | null;
  weight: number;
  completeness: number;
  reasons: string[];
  missing: string[];
}

export interface PillarBreakdown {
  trendStructure: PillarScoreDetail;
  momentumTiming: PillarScoreDetail;
  volumeLiquidity: PillarScoreDetail;
  sectorLiquidity: PillarScoreDetail;
  sectorRelativeStrength: PillarScoreDetail;
  fundamentalValuation: PillarScoreDetail;
  macroContext: PillarScoreDetail;
}

export type SectorRotationPhase = 'ACCUMULATION' | 'MARKUP' | 'BASE_BUILDING' | 'DISTRIBUTION';
export type CatalystEventType = 'EARNINGS' | 'EX_DIVIDEND' | 'RIGHTS_ISSUE' | 'SPLIT' | 'SUSPENDED' | 'DISCLOSURE';

export interface CatalystStatus {
  isSuspended: boolean;
  inBlackoutWindow: boolean;
  activeEvents: Array<{
    type: CatalystEventType;
    date: string;
    description: string;
    impact?: string;
  }>;
  catalystScore: number | null;
}

export interface InvestorFlowSnapshot {
  institutionsNetEgp?: number;
  retailNetEgp?: number;
  foreignNetEgp?: number;
  arabNetEgp?: number;
  egyptianNetEgp?: number;
}

export interface InvestorFlowData {
  date?: string;
  source?: string;
  market?: InvestorFlowSnapshot;
  bySymbol?: Record<string, InvestorFlowSnapshot>;
}

export interface SectorContext {
  sectorKey: string;
  nameAr?: string;
  rotationPhase: SectorRotationPhase;
  rotationScore: number; // 0..100
  breadthAboveEma50Percent: number; // 0..100
  liquiditySharePercent: number;
  avgVolumeSurge: number;
  inflowRank: number;
  totalSectors: number;
  totalTurnoverEgp?: number;
  turnoverRatio?: number;        // Value-weighted sector turnover / 10d avg sector turnover
  directionalFlowRatio?: number; // (upTurnover - downTurnover) / totalSectorTurnover in [-1, +1]
  avgPriceChange?: number;
  stocksCount?: number;
  perfW?: number;
  perf1M?: number;
  perf3M?: number;
}

export interface BenchmarkContext {
  egx30?: {
    close: number;
    perfW?: number;
    perf1M?: number;
    perf3M?: number;
  };
  egx70?: {
    close: number;
    perfW?: number;
    perf1M?: number;
    perf3M?: number;
  };
  usdEgpRate?: number;
  sectors?: Record<string, SectorContext>;
  stockSectors?: Record<string, string>;
  marketBreadthAbove50Percent?: number;
  investorFlows?: InvestorFlowData;
  openingRanges?: Record<string, { high: number; low: number }>;
  evaluationTime?: Date;
  weightOverrides?: Partial<Record<keyof PillarBreakdown, number>>;
  thresholdOverrides?: {
    buy?: number;
    strongBuy?: number;
    riskOffBuy?: number;
    riskOffStrongBuy?: number;
  };
}

export interface WsPriceUpdate {
  symbol: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  high: number;
  low: number;
  timestamp: number;
  source: DataSource;
}

export interface TechnicalIndicators {
  rsi: number;
  sma20: number;
  sma50: number;
  macd?: {
    macd?: number;
    signal?: number;
    histogram?: number;
  };
  adx?: number;
  atr?: number;
  support: number;
  resistance: number;
  volumeSpike: boolean;
  volumeRatio: number;
  // Extended Phase 1 multi-factor fields (optional for backward compatibility)
  openPrice?: number;
  ema20?: number;
  ema50?: number;
  ema200?: number;
  sma200?: number;
  ema20Weekly?: number;
  sma50Weekly?: number;
  rsiWeekly?: number;
  adxPlusDi?: number;
  adxMinusDi?: number;
  stochK?: number;
  stochD?: number;
  roc?: number;
  cmf?: number;
  mfi?: number;
  vwap?: number;
  pivotMiddle?: number;
  pivotS1?: number;
  pivotS2?: number;
  pivotR1?: number;
  pivotR2?: number;
  valueTraded?: number;
  avgVolume10d?: number;
  perfW?: number;
  perf1M?: number;
  perf3M?: number;
  roe?: number;
  debtToEquity?: number;
  netMargin?: number;
  operatingMargin?: number;
  freeCashFlowTtm?: number;
  revenueGrowthYoy?: number;
  fundamentalProvenance?: string;
  newsSentimentScore?: number;
  // Multi-timeframe intraday (15m/60m) & weekly (1W) indicators
  rsi15m?: number;
  macd15m?: number;
  macdSignal15m?: number;
  ema20_15m?: number;
  ema20_60m?: number;
  atr15m?: number;
  ema10Weekly?: number;
  macdWeekly?: number;
  macdSignalWeekly?: number;
  atrWeekly?: number;
  adxWeekly?: number;
}

export interface WeeklyRecommendation {
  signal: SignalType;
  score: number; // -100..+100
  confidence: SignalConfidence;
  action: string;
  badge: string;
  horizonLabel: string; // '1 - 4 أسابيع'
  entryZone: { min: number; max: number };
  target1: number;
  target2: number;
  stopLoss: number;
  riskRewardRatio: number;
  riskRewardToTp2: number;
  reasons: string[];
  activeVetoes: string[];
}

export interface StockAnalysisResult {
  quote: StockQuote;
  indicators: TechnicalIndicators;
  signalType: SignalType;
  signalScore: number;
  reasons: string[];
  fairValue: number;
  fairValueConfidence: FairValueConfidence;
  fairValueUpsidePercent: number;
  marketRegime: MarketRegime;
  suggestedEntry: { min: number; max: number };
  suggestedTarget: { target1: number; target2: number; target3?: number };
  suggestedStopLoss: number;
  positionSizePercent: number;
  riskRewardRatio: number;
  riskRewardToTp2?: number;
  signalId?: string;
  signalConfidence?: SignalConfidence;
  dataCompletenessPercent?: number;
  pillarBreakdown?: PillarBreakdown;
  activeVetoes?: string[];
  expiresAt?: string;
  sectorContext?: SectorContext;
  fundamentalProvenance?: string;
  marketBreadthPercent?: number;
  catalystStatus?: CatalystStatus;
  newsSentimentScore?: number;
  investorFlowScore?: number;
  timestamp: Date;
  shariaInfo?: {
    isHalal: boolean;
    tier: string;
    statusText: string;
    haramRevenuePercent: number;
    debtRatioPercent: number;
    purificationPercent?: number;
    reason?: string;
  };
  shariaTier?: string;
  fxSensitivity?: number;
  devaluationAdjustment?: number;
  liquidityCapWarning?: string;

  // Intraday (scalping/session) trading fields
  intradaySignal?: SignalType;
  intradayScore?: number;
  intradayReasons?: string[];
  intradayEntry?: number;
  intradayTarget?: number;
  intradayStopLoss?: number;
  intradayTp1?: number;
  intradayTp2?: number;
  intradayTp3?: number;
  intradayRvol?: number;
  intradayRiskReward?: number;
  intradayLateSessionWarning?: boolean;

  // Weekly (1 - 4 weeks) swing recommendation
  weeklyRec?: WeeklyRecommendation;

  // Professional Strategic Recommendations
  shortTermRec?: {
    action: string;
    badge: string;
    reason: string;
    targetPrice: number;
    stopLoss: number;
  };
  longTermRec?: {
    action: string;
    badge: string;
    reason: string;
    targetPrice: number;
  };

  // AI-Extracted Fundamental Data
  fundamentals?: {
    netProfit: number | null;
    revenue: number | null;
    fiscalYear: string | null;
    currency: string | null;
    lastUpdated: number;
  };
}

export interface AlertState {
  lastSignalType: SignalType;
  lastAlertTime: number;
  lastPrice: number;
}

export type TradeStrategy = 'INTRADAY' | 'SWING' | 'WEEKLY';

export interface IntradayTrade {
  id: string;
  symbol: string;
  strategy?: TradeStrategy;
  recommendationType: 'BUY' | 'STRONG_BUY' | 'NEUTRAL';
  entryPrice: number;
  targetPrice: number;
  stopLossPrice: number;
  tp1?: number;
  tp2?: number;
  tp3?: number;
  entryTime: string;
  closeTime?: string;
  status: 'OPEN' | 'CLOSED_TARGET_HIT' | 'CLOSED_STOP_LOSS_HIT' | 'CLOSED_EOD';
  closePrice?: number;
  pnlPercentage?: number;
  sectorKey?: string;
  initialStopLossPrice?: number;
  tp1Hit?: boolean;
  tp1HitTime?: string;
  tp1HitPrice?: number;
  shariaTier?: 'COMPLIANT' | 'MARGINAL' | 'NON_COMPLIANT' | 'UNDER_REVIEW';
  isHalal?: boolean;
  shariaStatusText?: string;
}
