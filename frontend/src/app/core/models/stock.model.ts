export type SignalType = 'STRONG_BUY' | 'BUY' | 'NEUTRAL' | 'TRIM' | 'SELL' | 'STRONG_SELL';
export type SignalConfidence = 'HIGH' | 'MEDIUM' | 'LOW';
export type MarketRegime = 'BULLISH' | 'NEUTRAL' | 'BEARISH' | 'UNKNOWN';
export type ShariaTier = 'COMPLIANT' | 'MARGINAL' | 'NON_COMPLIANT' | 'UNDER_REVIEW';
export type DataSource = 'tradingview' | 'investing' | 'yahoo' | 'eodhd' | 'mubasher' | 'egx_beta';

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
  turnoverRatio?: number;
  directionalFlowRatio?: number;
  avgPriceChange?: number;
  stocksCount?: number;
  perfW?: number;
  perf1M?: number;
  perf3M?: number;
}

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
  sectorLiquidity?: PillarScoreDetail;
  sectorRelativeStrength: PillarScoreDetail;
  fundamentalValuation: PillarScoreDetail;
  macroContext: PillarScoreDetail;
}

export interface StockQuote {
  symbol: string;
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
  sector?: string;
  dividendYield?: number;
  dividendPerShare?: number;
}

export interface TechnicalIndicators {
  rsi: number;
  sma20: number;
  sma50: number;
  macd?: { macd?: number; signal?: number; histogram?: number };
  adx?: number;
  atr?: number;
  support: number;
  resistance: number;
  volumeSpike: boolean;
  volumeRatio: number;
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
  score: number;
  confidence: SignalConfidence;
  action: string;
  badge: string;
  horizonLabel: string;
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
  fairValueConfidence: 'HIGH' | 'MEDIUM' | 'LOW';
  fairValueUpsidePercent: number;
  marketRegime: MarketRegime;
  isHalal?: boolean;
  shariaTier: ShariaTier;
  shariaStatusText: string;
  purificationPercent?: number;
  shariaInfo?: {
    isHalal: boolean;
    tier: string;
    statusText: string;
    haramRevenuePercent: number;
    debtRatioPercent: number;
    purificationPercent?: number;
    reason?: string;
  };
  fxSensitivity?: number;
  devaluationAdjustment?: number;
  liquidityCapWarning?: string;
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
}

export interface GoldPrices {
  goldUsdPerOz: number;
  usdEgpRate: number;
  fairGold24kEgp?: number;
  fairGold21kEgp?: number;
  fairGold18kEgp?: number;
  fairGoldCoinEgp?: number;
  gold24kEgp: number;
  gold21kEgp: number;
  gold18kEgp: number;
  goldCoinEgp: number;
  saghaPremiumEgp?: number;
  saghaPremiumPercent?: number;
  provider?: string;
  isCached?: boolean;
  charts?: {
    dates: string[];
    ounceSeries: number[];
    usdEgpSeries: number[];
    gold24kSeries: number[];
  };
  signalType: SignalType;
  rsi: number;
  shortTermRec?: {
    action: string;
    badge: string;
    reason: string;
    targetPrice24k: number;
    stopLoss24k: number;
    targetOunceUsd?: number;
    stopLossOunceUsd?: number;
  };
  longTermRec?: {
    action: string;
    badge: string;
    reason: string;
    targetPrice24k: number;
    targetOunceUsd?: number;
  };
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
  shariaTier?: ShariaTier;
  isHalal?: boolean;
  shariaStatusText?: string;
}

export interface SourceFairValueData {
  currentPrice: number;
  fairValue: number;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  upsidePercent: number;
  changePercent: number;
  volume: number;
  dayHigh?: number;
  dayLow?: number;
}

export type ConsensusStatus = 'STRONGLY_UNDERVALUED' | 'UNDERVALUED' | 'FAIR' | 'OVERVALUED' | 'STRONGLY_OVERVALUED';

export interface FairValueComparisonResult {
  symbol: string;
  nameEn: string;
  nameAr: string;
  sector: string;
  yahooSymbol?: string;
  isHalal?: boolean;
  shariaTier?: ShariaTier;
  currentPrice: number;
  sources: Record<string, SourceFairValueData>;
  fairValues: number[];
  averageFairValue: number;
  medianFairValue: number;
  minFairValue: number;
  maxFairValue: number;
  spreadPercent: number;
  averageUpsidePercent: number;
  consensusStatus: ConsensusStatus;
  highestDiscrepancySource: string | null;
}

export type ComparatorMetricType =
  | 'PRICE'
  | 'CHANGE_PERCENT'
  | 'VOLUME'
  | 'DAY_HIGH'
  | 'DAY_LOW'
  | 'FAIR_VALUE'
  | 'FAIR_VALUE_GRAHAM'
  | 'FAIR_VALUE_PE'
  | 'FAIR_VALUE_LYNCH'
  | 'FAIR_VALUE_PB'
  | 'UPSIDE_PERCENT'
  | 'NET_INCOME'
  | 'NET_PROFIT_MARGIN'
  | 'GROSS_PROFIT'
  | 'PE_RATIO'
  | 'EPS';

export interface SourcePriceData {
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  dayHigh?: number;
  dayLow?: number;
  open?: number;
  fairValue?: number;
  fairValueGraham?: number;
  fairValuePE?: number;
  fairValueLynch?: number;
  fairValuePB?: number;
  upsidePercent?: number;
  peRatio?: number;
  eps?: number;
  pbRatio?: number;
  bvps?: number;
  roe?: number;
  dividendYield?: number;
  netIncome?: number;
  netIncomeRaw?: number;
  netIncomePeriod?: string;
  netIncomePeriodMonths?: number;
  netIncomeYear?: string;
  netProfitMargin?: number;
  grossProfit?: number;
  marketCap?: number;
  sharesCount?: number;
  periodNote?: string;
  quarterlyBreakdown?: string;
  quarterCount?: number;
  currency?: string;
}

export type PriceAlignmentStatus = 'SYNCED' | 'MINOR_LAG' | 'DIVERGENT';

export interface PriceComparisonResult {
  symbol: string;
  nameEn: string;
  nameAr: string;
  sector: string;
  yahooSymbol?: string;
  isHalal?: boolean;
  shariaTier?: ShariaTier;
  sources: Record<string, SourcePriceData>;
  averagePrice: number;
  medianPrice: number;
  minPrice: number;
  maxPrice: number;
  priceSpreadPercent: number;
  alignmentStatus: PriceAlignmentStatus;
  highestVolumeSource: string;
  maxVolume: number;
  averageFairValue?: number;
  averageFairValueGraham?: number;
  averageFairValuePE?: number;
  averageFairValueLynch?: number;
  averageFairValuePB?: number;
  averageUpsidePercent?: number;
  averagePeRatio?: number;
  averageEps?: number;
  averageNetIncome?: number;
  averageNetProfitMargin?: number;
  averageGrossProfit?: number;
}

export type RotationPhaseType = 'ACCUMULATION' | 'MARKUP' | 'DISTRIBUTION' | 'BASE_BUILDING';

export interface SectorRotationStock {
  symbol: string;
  nameAr: string;
  nameEn: string;
  price: number;
  change: number;
  changePercent: number;
  volume: number;
  avgVolume10d: number;
  volumeSurge: number;
  turnoverEgp: number;
  rsi?: number;
  sma20?: number;
  sma50?: number;
  aboveSma20: boolean;
  marketCap: number;
  fairValue?: number;
  upsidePercent: number;
  peRatio?: number;
  eps?: number;
  pbRatio?: number;
  dividendYield?: number;
  netIncome?: number;
  netProfitMargin?: number;
  grossProfit?: number;
}

export interface SectorRotationGroup {
  sectorKey: string;
  nameAr: string;
  nameEn: string;
  icon: string;
  category: string;
  stocksCount: number;
  totalTurnoverEgp: number;
  totalVolume: number;
  totalMarketCap: number;
  liquiditySharePercent: number;
  avgVolumeSurge: number;
  avgPriceChange: number;
  avgRsi?: number;
  avgPe?: number;
  avgUpsidePercent: number;
  avgNetMargin?: number;
  rotationPhase: RotationPhaseType;
  phaseLabelAr: string;
  phaseDescriptionAr: string;
  rotationScore: number;
  stocks: SectorRotationStock[];
}

export interface SectorRotationSummary {
  totalMarketTurnover: number;
  totalMarketVolume: number;
  totalMarketCap: number;
  totalStocksCount: number;
  totalSectorsCount: number;
  leadingSector: {
    sectorKey?: string;
    nameAr?: string;
    icon?: string;
    turnoverEgp?: number;
    liquiditySharePercent?: number;
  };
  topAccumulationSector: {
    sectorKey?: string;
    nameAr?: string;
    icon?: string;
    rotationScore?: number;
    avgVolumeSurge?: number;
    avgUpsidePercent?: number;
  };
  timestamp: string;
}

export interface SectorRotationResponse {
  summary: SectorRotationSummary;
  sectors: SectorRotationGroup[];
}

