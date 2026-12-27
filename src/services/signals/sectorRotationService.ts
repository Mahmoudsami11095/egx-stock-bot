import https from 'https';
import { SectorContext, SectorRotationPhase } from '../../types/stock';

export const CANONICAL_STOCK_SECTORS: Record<string, string> = {
  MASR: 'Real Estate',
  MNHD: 'Real Estate',
  TMGH: 'Real Estate',
  HELI: 'Real Estate',
  PHDC: 'Real Estate',
  OCDI: 'Real Estate',
  ORHD: 'Real Estate',
  AMER: 'Real Estate',
  EHDR: 'Real Estate',
  RREI: 'Real Estate',
  COPR: 'Real Estate',
  PORT: 'Real Estate',
  ELKA: 'Real Estate',
  EMFD: 'Real Estate',
  AREH: 'Real Estate',
  ZMID: 'Real Estate',
  ELSH: 'Real Estate',
  UNIT: 'Real Estate',
  ARAB: 'Real Estate',
  PRDC: 'Real Estate',
  MAAL: 'Real Estate',
  OBRI: 'Real Estate',
  ADRI: 'Real Estate',
  NHPS: 'Real Estate',
  MENA: 'Real Estate',
  GPIM: 'Real Estate',
  DAPH: 'Real Estate',
  GPPL: 'Real Estate',
  ROTO: 'Tourism & Leisure',
  DCRC: 'Real Estate',
  FIRE: 'Real Estate',
  UTOP: 'Real Estate',
  CCRS: 'Real Estate',
  TANM: 'Real Estate',
  ACAP: 'Real Estate',
  EALR: 'Real Estate',
  AALR: 'Real Estate',
  BONY: 'Real Estate',
  LUTS: 'Food & Beverage',
  OFH: 'Non-Banking Financial Services',
  AIDC: 'Non-Banking Financial Services',
  COMI: 'Banks',
  ADIB: 'Banks',
  CIEB: 'Banks',
  HDBK: 'Banks',
  FAIT: 'Banks',
  FAITA: 'Banks',
  QNBA: 'Banks',
  QNBE: 'Banks',
  SAIB: 'Banks',
  EGBE: 'Banks',
  CANA: 'Banks',
  EXPA: 'Banks',
  SAUD: 'Banks',
  NBKE: 'Banks',
  UBEE: 'Banks',
  HRHO: 'Non-Banking Financial Services',
  BTFH: 'Non-Banking Financial Services',
  CICH: 'Non-Banking Financial Services',
  VALU: 'Non-Banking Financial Services',
  CNFN: 'Non-Banking Financial Services',
  ATLC: 'Non-Banking Financial Services',
  ICLE: 'Non-Banking Financial Services',
  BINV: 'Non-Banking Financial Services',
  CCAP: 'Non-Banking Financial Services',
  PRMH: 'Non-Banking Financial Services',
  MOIN: 'Insurance',
  DEIN: 'Insurance',
  SWDY: 'Industrial Cables & Energy',
  AMOC: 'Oil & Gas',
  ORAS: 'Construction',
  SCEM: 'Building Materials',
  ARCC: 'Building Materials',
  ETEL: 'Telecommunications',
  FWRY: 'Technology & FinTech',
  EGAL: 'Basic Resources',
  ABUK: 'Fertilizers',
  MFPC: 'Fertilizers',
  SKPC: 'Petrochemicals',
  EGAS: 'Petrochemicals',
  JUFO: 'Food & Beverage',
  DOMT: 'Food & Beverage',
  EFID: 'Food & Beverage',
  ORWE: 'Textiles & Consumer Goods',
  AUTO: 'Consumer Goods',
  RMDA: 'Pharmaceuticals',
  ISPH: 'Pharmaceuticals',
  MPCI: 'Pharmaceuticals',
  CLHO: 'Healthcare',
  // Building Materials & Cement
  SVCE: 'Building Materials',
  CERA: 'Building Materials',
  LCSW: 'Building Materials',
  PRCL: 'Building Materials',
  MISR: 'Building Materials',
  ALUM: 'Building Materials',
  RUBX: 'Building Materials',
  // Construction & Engineering
  NCCW: 'Construction',
  IEEC: 'Construction',
  INEG: 'Construction',
  // Pharmaceuticals & Healthcare
  AXPH: 'Pharmaceuticals',
  CPCI: 'Pharmaceuticals',
  NIPH: 'Pharmaceuticals',
  BIOC: 'Pharmaceuticals',
  MCRO: 'Pharmaceuticals',
  AMES: 'Healthcare',
  PHGC: 'Healthcare',
  SPMD: 'Healthcare',
  // Food, Beverage, Poultry, Oils & Agro
  AIFI: 'Food & Beverage',
  AJWA: 'Food & Beverage',
  INFI: 'Food & Beverage',
  POUL: 'Food & Beverage',
  EPCO: 'Food & Beverage',
  ISMA: 'Food & Beverage',
  MPCO: 'Food & Beverage',
  ZEOT: 'Food & Beverage',
  MOSC: 'Food & Beverage',
  COSG: 'Food & Beverage',
  ELNA: 'Food & Beverage',
  IFAP: 'Food & Beverage',
  NEDA: 'Food & Beverage',
  GGRN: 'Food & Beverage',
  KRDI: 'Food & Beverage',
  // Fertilizers
  EFIC: 'Fertilizers',
  SMFR: 'Fertilizers',
  // Consumer Services & Education
  CAED: 'Consumer Services',
  MOED: 'Consumer Services',
  TALM: 'Consumer Services',
  FTNS: 'Consumer Services',
  // Consumer Goods, Distribution & Packaging
  MTIE: 'Consumer Goods',
  NAPR: 'Consumer Goods',
  EPPK: 'Consumer Goods',
  BIGP: 'Consumer Goods',
  GMCI: 'Consumer Goods',
  // Textiles
  GTWL: 'Textiles & Consumer Goods',
  // Technology & FinTech
  EFIH: 'Technology & FinTech',
  DGTZ: 'Technology & FinTech',
  VERT: 'Technology & FinTech',
  // Oil & Gas
  NDRL: 'Oil & Gas',
  // Non-Banking Financial Services
  GTEX: 'Non-Banking Financial Services',
};

export const SECTOR_ARABIC_NAMES: Record<string, string> = {
  'Real Estate': 'العقارات والتطوير العمراني',
  Banks: 'البنوك والقطاع المصرفي',
  'Non-Banking Financial Services': 'الخدمات المالية غير المصرفية',
  Insurance: 'التأمين',
  'Building Materials': 'مواد البناء والأسمنت',
  Construction: 'المقاولات والإنشاءات',
  'Food & Beverage': 'الأغذية والمشروبات',
  Pharmaceuticals: 'الأدوية والرعاية الصحية',
  Healthcare: 'المستشفيات والخدمات الطبية',
  'Petrochemicals & Fertilizers': 'البتروكيماويات والأسمدة',
  Petrochemicals: 'البتروكيماويات والكيماويات',
  Fertilizers: 'الأسمدة والكيماويات الزراعية',
  'Oil & Gas': 'الطاقة والبترول والغاز',
  'Industrial Cables & Energy': 'الكابلات والمنتجات الصناعية',
  'Basic Resources': 'الموارد الأساسية والتعدين',
  Telecommunications: 'الاتصالات وتكنولوجيا المعلومات',
  'Technology & FinTech': 'التكنولوجيا والمدفوعات الإلكترونية',
  'Shipping & Transportation': 'النقل والشحن',
  'Tourism & Leisure': 'السياحة والفنادق',
  'Textiles & Consumer Goods': 'المنسوجات والسلع المعمرة',
  'Consumer Goods': 'السلع الاستهلاكية والتجزئة',
  'Consumer Services': 'الخدمات التعليمية والمستهلك',
  Utilities: 'المرافق العامة',
  General: 'استثمارات عامة وقابضة',
};

function normalizeArabic(s: string): string {
  return s
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[\u064B-\u065F]/g, '');
}

export function resolveCanonicalSector(
  sym?: string,
  nameAr?: string,
  nameEn?: string,
  rawSector?: string,
  rawIndustry?: string
): string {
  const upper = sym ? sym.toUpperCase() : '';
  if (upper && CANONICAL_STOCK_SECTORS[upper]) {
    return CANONICAL_STOCK_SECTORS[upper];
  }

  // Direct sector key normalization for internal callers (e.g. 'Banking' -> 'Banks')
  if (rawSector) {
    const rs = rawSector.trim().toLowerCase();
    if (rs === 'banking' || rs === 'banks') return 'Banks';
    if (rs === 'metals & mining') return 'Basic Resources';
    if (SECTOR_ARABIC_NAMES[rawSector]) return rawSector;
  }

  const ind = rawIndustry || '';
  if (ind === 'Real Estate Development' || ind === 'Homebuilding') return 'Real Estate';
  if (ind === 'Regional Banks' || ind === 'Major Banks') return 'Banks';
  if (ind.includes('Insurance')) return 'Insurance';
  if (
    ind.includes('Investment') ||
    ind.includes('Financial') ||
    ind.includes('Brokers') ||
    ind.includes('Leasing') ||
    ind.includes('Finance/Rental')
  ) {
    return 'Non-Banking Financial Services';
  }
  if (ind.includes('Pharmaceutical') || ind.includes('Health') || ind.includes('Medical')) {
    return 'Pharmaceuticals';
  }
  if (
    ind.includes('Food') ||
    ind.includes('Milling') ||
    ind.includes('Agricultural Commodities') ||
    ind.includes('Candy') ||
    ind.includes('Dairy')
  ) {
    return 'Food & Beverage';
  }
  if (ind.includes('Chemical') || ind.includes('Fertilizer') || ind.includes('Petrochemical')) {
    return 'Petrochemicals & Fertilizers';
  }
  if (
    ind.includes('Construction Materials') ||
    ind.includes('Building Products') ||
    ind.includes('Steel') ||
    ind.includes('Aluminum') ||
    ind.includes('Metal Fabrication')
  ) {
    return 'Building Materials';
  }
  if (ind.includes('Engineering & Construction')) return 'Construction';
  if (ind.includes('Telecommunication')) return 'Telecommunications';
  if (ind.includes('Software') || ind.includes('Technology')) return 'Technology & FinTech';
  if (ind.includes('Oil') || ind.includes('Gas') || ind.includes('Drilling') || ind.includes('Oil Refining')) {
    return 'Oil & Gas';
  }
  if (ind.includes('Shipping') || ind.includes('Transportation') || ind.includes('Marine')) {
    return 'Shipping & Transportation';
  }
  if (ind.includes('Hotels') || ind.includes('Tourism') || ind.includes('Cruise')) {
    return 'Tourism & Leisure';
  }
  if (ind.includes('Textile') || ind.includes('Apparel') || ind.includes('Furnishings')) {
    return 'Textiles & Consumer Goods';
  }

  const text = normalizeArabic(`${upper} ${nameEn || ''} ${nameAr || ''}`.toLowerCase());
  if (/اسكان|تعمير|عقارات|عقاري|تطوير عمراني|تنميه عمرانيه|اراضي|real estate|housing|development|properties/i.test(text)) {
    return 'Real Estate';
  }
  if (/بنك|مصرف|مصرفي|bank/i.test(text)) return 'Banks';
  if (/تامين|insurance/i.test(text)) return 'Insurance';
  if (/اوراق ماليه|سمسره|تاجير تمويلي|holding|invest|capital|leasing|securities/i.test(text)) {
    return 'Non-Banking Financial Services';
  }
  if (/ادويه|فارما|صيدل|مستحضرات طبيه|pharma/i.test(text)) return 'Pharmaceuticals';
  if (/طبيه|مستشفي|ميديكال|هيلثكير|medical|health|hospital/i.test(text)) return 'Healthcare';
  if (/مطاحن|اغذيه|غذائيه|مشروبات|البان|سكر|دواجن|زيوت|زراعي|محاصيل|food|beverage|mills|sugar|dairy|poultry/i.test(text)) return 'Food & Beverage';
  if (/اسمده|سماد|fertilizer/i.test(text)) return 'Fertilizers';
  if (/بتروكيماويات|كيماويات|chemical|petro/i.test(text)) return 'Petrochemicals & Fertilizers';
  if (/اسمنت|حديد|صلب|الومنيوم|سيراميك|خزف|صيني|جرانيت|رخام|بلاستيك|اكريلك|cement|ceramic|steel|aluminum|marble|granite/i.test(text)) return 'Building Materials';
  if (/مقاولات|انشاءات|اعمال مدنيه|هندسيه|construction|contracting/i.test(text)) return 'Construction';
  if (/تعليم|تعليميه|انديه صحيه|education|fitness/i.test(text)) return 'Consumer Services';
  if (/اتصالات|telecom|communication/i.test(text)) return 'Telecommunications';
  if (/تكنولوجيا|مدفوعات|برمجيات|تقنيه|فاينانس|ديجيتايز|fintech|software|tech/i.test(text)) return 'Technology & FinTech';
  if (/بترول|غاز|تكرير|حفر|oil|gas|petroleum|drilling/i.test(text)) return 'Oil & Gas';
  if (/ملاحه|شحن|نقل|shipping|transport|maritime|port/i.test(text)) return 'Shipping & Transportation';
  if (/سياحه|فنادق|tourism|hotels|resort/i.test(text)) return 'Tourism & Leisure';
  if (/غزل|نسيج|ملابس|سجاد|اصواف|textile|weavers|apparel/i.test(text)) return 'Textiles & Consumer Goods';
  if (/طباعه|تغليف|printing|packaging/i.test(text)) return 'Consumer Goods';

  const TV_SECTOR_MAP: Record<string, string> = {
    'Health Services': 'Healthcare',
    'Health Technology': 'Pharmaceuticals',
    'Technology Services': 'Technology & FinTech',
    'Electronic Technology': 'Technology & FinTech',
    'Distribution Services': 'Consumer Goods',
    'Retail Trade': 'Consumer Goods',
    'Consumer Non-Durables': 'Consumer Goods',
    'Consumer Durables': 'Consumer Goods',
    'Commercial Services': 'Consumer Services',
    'Non-Energy Minerals': 'Building Materials',
    'Industrial Services': 'Construction',
    'Process Industries': 'Basic Resources',
    'Producer Manufacturing': 'Industrial Cables & Energy',
    'Energy Minerals': 'Oil & Gas',
    Transportation: 'Shipping & Transportation',
    Communications: 'Telecommunications',
  };
  if (rawSector && TV_SECTOR_MAP[rawSector]) {
    return TV_SECTOR_MAP[rawSector];
  }

  if (rawSector && rawSector !== 'Finance' && rawSector !== 'General' && rawSector !== 'Halal EGX') {
    return rawSector;
  }
  return 'General';
}

export interface SectorRotationSnapshot {
  sectors: Record<string, SectorContext>;
  stockSectors: Record<string, string>;
  marketBreadthAbove50Percent?: number;
  timestamp: number;
}

const CACHE_TTL_MS = 60_000;
let cachedSnapshot: SectorRotationSnapshot | null = null;

function isFiniteNum(v: unknown): v is number {
  return typeof v === 'number' && Number.isFinite(v);
}

function meanOf(nums: number[]): number | undefined {
  if (nums.length === 0) return undefined;
  return Number((nums.reduce((a, b) => a + b, 0) / nums.length).toFixed(2));
}

interface RawSectorStock {
  close: number;
  changePercent: number;
  volume: number;
  avgVol10d: number;
  turnover: number;
  rsi?: number;
  ma50?: number;
  perfW?: number;
  perf1M?: number;
  perf3M?: number;
}

function fetchAllEgxStocksForRotation(): Promise<any[]> {
  return new Promise((resolve) => {
    const postData = JSON.stringify({
      symbols: { tickers: [] },
      columns: [
        'name',
        'description',
        'close',
        'change',
        'volume',
        'average_volume_10d_calc',
        'Value.Traded',
        'sector',
        'industry',
        'RSI',
        'EMA50',
        'SMA50',
        'Perf.W',
        'Perf.1M',
        'Perf.3M',
        'market_cap_basic',
      ],
    });

    const req = https.request(
      {
        hostname: 'scanner.tradingview.com',
        port: 443,
        path: `/egypt/scan?_ts=${Date.now()}`,
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': Buffer.byteLength(postData),
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)',
        },
        timeout: 6000,
      },
      (res) => {
        let body = '';
        res.on('data', (c) => (body += c));
        res.on('end', () => {
          try {
            const json = JSON.parse(body);
            resolve(Array.isArray(json.data) ? json.data : []);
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
    req.write(postData);
    req.end();
  });
}

export async function fetchSectorRotationSnapshot(): Promise<SectorRotationSnapshot> {
  const now = Date.now();
  if (cachedSnapshot && now - cachedSnapshot.timestamp < CACHE_TTL_MS) {
    return cachedSnapshot;
  }

  const rows = await fetchAllEgxStocksForRotation();
  if (rows.length === 0) {
    return cachedSnapshot || { sectors: {}, stockSectors: {}, timestamp: now };
  }

  const groups = new Map<string, RawSectorStock[]>();
  const stockSectors: Record<string, string> = {};
  let totalMarketTurnover = 0;
  let marketWithMa50 = 0;
  let marketAboveMa50 = 0;

  for (const item of rows) {
    if (!item?.s || !Array.isArray(item.d)) continue;
    const sym = String(item.s).replace('EGX:', '').toUpperCase();
    const [
      name,
      desc,
      close,
      changePercent,
      volume,
      avgVol10d,
      valueTraded,
      rawSector,
      rawIndustry,
      rsi,
      ema50,
      sma50,
      perfW,
      perf1M,
      perf3M,
    ] = item.d;

    if (!isFiniteNum(close) || close <= 0) continue;

    const sectorKey = resolveCanonicalSector(sym, undefined, desc || name, rawSector, rawIndustry);
    stockSectors[sym] = sectorKey;
    const vol = isFiniteNum(volume) ? volume : 0;
    const avgVol = isFiniteNum(avgVol10d) && avgVol10d > 0 ? avgVol10d : vol;
    const turnover = isFiniteNum(valueTraded) ? valueTraded : vol * close;
    const ma50 = isFiniteNum(ema50) && ema50 > 0 ? ema50 : (isFiniteNum(sma50) && sma50 > 0 ? sma50 : undefined);

    if (ma50 !== undefined) {
      marketWithMa50++;
      if (close >= ma50) marketAboveMa50++;
    }

    const entry: RawSectorStock = {
      close,
      changePercent: isFiniteNum(changePercent) ? changePercent : 0,
      volume: vol,
      avgVol10d: avgVol,
      turnover,
      rsi: isFiniteNum(rsi) ? rsi : undefined,
      ma50,
      perfW: isFiniteNum(perfW) ? perfW : undefined,
      perf1M: isFiniteNum(perf1M) ? perf1M : undefined,
      perf3M: isFiniteNum(perf3M) ? perf3M : undefined,
    };

    const arr = groups.get(sectorKey) || [];
    arr.push(entry);
    groups.set(sectorKey, arr);
    totalMarketTurnover += turnover;
  }

  interface TempSector {
    sectorKey: string;
    turnover: number;
    liquiditySharePercent: number;
    avgVolumeSurge: number;
    turnoverRatio: number;
    directionalFlowRatio: number;
    avgPriceChange: number;
    stocksCount: number;
    avgRsi?: number;
    breadthAboveEma50Percent: number;
    rotationPhase: SectorRotationPhase;
    rotationScore: number;
    perfW?: number;
    perf1M?: number;
    perf3M?: number;
  }

  const tempSectors: TempSector[] = [];

  for (const [sectorKey, stocks] of groups.entries()) {
    const turnover = stocks.reduce((s, x) => s + x.turnover, 0);
    const liquiditySharePercent =
      totalMarketTurnover > 0 ? Number(((turnover / totalMarketTurnover) * 100).toFixed(2)) : 0;

    const active = stocks.filter((x) => x.volume > 0 && x.avgVol10d > 0);
    const avgVolumeSurge =
      active.length > 0
        ? Number((active.reduce((s, x) => s + x.volume / x.avgVol10d, 0) / active.length).toFixed(2))
        : 1.0;

    let matchedCurrTurnover = 0;
    let matchedExpectedTurnover = 0;
    let upTurnover = 0;
    let downTurnover = 0;
    for (const x of stocks) {
      if (x.avgVol10d > 0 && x.close > 0) {
        matchedCurrTurnover += x.turnover;
        matchedExpectedTurnover += x.avgVol10d * x.close;
      }
      if (x.changePercent > 0.15) upTurnover += x.turnover;
      else if (x.changePercent < -0.15) downTurnover += x.turnover;
    }
    const turnoverRatio =
      matchedExpectedTurnover > 0
        ? Number((matchedCurrTurnover / matchedExpectedTurnover).toFixed(2))
        : avgVolumeSurge;
    const directionalFlowRatio =
      turnover > 0
        ? Number(Math.max(-1, Math.min(1, (upTurnover - downTurnover) / turnover)).toFixed(3))
        : 0;

    const avgPriceChange =
      stocks.length > 0
        ? Number((stocks.reduce((s, x) => s + x.changePercent, 0) / stocks.length).toFixed(2))
        : 0;

    const avgRsi = meanOf(stocks.map((x) => x.rsi).filter(isFiniteNum));

    const withMa50 = stocks.filter((x) => x.ma50 !== undefined);
    const aboveMa50 = withMa50.filter((x) => x.close >= (x.ma50 as number)).length;
    const breadthAboveEma50Percent =
      withMa50.length > 0 ? Number(((aboveMa50 / withMa50.length) * 100).toFixed(1)) : 50;

    const perfW = meanOf(stocks.map((x) => x.perfW).filter(isFiniteNum));
    const perf1M = meanOf(stocks.map((x) => x.perf1M).filter(isFiniteNum));
    const perf3M = meanOf(stocks.map((x) => x.perf3M).filter(isFiniteNum));

    let rotationPhase: SectorRotationPhase = 'BASE_BUILDING';
    if (
      avgVolumeSurge >= 1.2 &&
      avgPriceChange >= -1.0 &&
      avgPriceChange <= 2.5 &&
      breadthAboveEma50Percent >= 45
    ) {
      rotationPhase = 'ACCUMULATION';
    } else if (avgVolumeSurge >= 1.05 && avgPriceChange > 1.5 && breadthAboveEma50Percent >= 55) {
      rotationPhase = 'MARKUP';
    } else if (
      (avgRsi !== undefined && avgRsi > 68) ||
      (avgPriceChange > 2.5 && avgVolumeSurge < 0.85) ||
      (breadthAboveEma50Percent < 35 && avgPriceChange < 0)
    ) {
      rotationPhase = 'DISTRIBUTION';
    }

    tempSectors.push({
      sectorKey,
      turnover,
      liquiditySharePercent,
      avgVolumeSurge,
      turnoverRatio,
      directionalFlowRatio,
      avgPriceChange,
      stocksCount: stocks.length,
      avgRsi,
      breadthAboveEma50Percent,
      rotationPhase,
      rotationScore: 50,
      perfW,
      perf1M,
      perf3M,
    });
  }

  // Min-max normalized rotationScore (10..99)
  if (tempSectors.length > 0) {
    const maxSurge = Math.max(...tempSectors.map((s) => s.avgVolumeSurge), 1.0);
    const minSurge = Math.min(...tempSectors.map((s) => s.avgVolumeSurge), 0.5);
    const maxShare = Math.max(...tempSectors.map((s) => s.liquiditySharePercent), 1.0);
    const minShare = Math.min(...tempSectors.map((s) => s.liquiditySharePercent), 0.1);

    for (const s of tempSectors) {
      const normSurge = Math.max(0, Math.min(100, ((s.avgVolumeSurge - minSurge) / (maxSurge - minSurge || 1)) * 100));
      const normBreadth = Math.max(0, Math.min(100, s.breadthAboveEma50Percent));
      const normShare = Math.max(0, Math.min(100, ((s.liquiditySharePercent - minShare) / (maxShare - minShare || 1)) * 100));
      const phaseBonus =
        s.rotationPhase === 'ACCUMULATION'
          ? 100
          : s.rotationPhase === 'MARKUP'
          ? 80
          : s.rotationPhase === 'BASE_BUILDING'
          ? 45
          : 0;

      const raw = normSurge * 0.35 + normBreadth * 0.35 + normShare * 0.15 + phaseBonus * 0.15;
      s.rotationScore = Math.max(10, Math.min(99, Math.round(raw)));
    }
  }

  // Assign inflowRank by total turnover descending
  tempSectors.sort((a, b) => b.turnover - a.turnover);
  const totalSectors = tempSectors.length;
  const sectors: Record<string, SectorContext> = {};

  tempSectors.forEach((s, idx) => {
    sectors[s.sectorKey] = {
      sectorKey: s.sectorKey,
      nameAr: SECTOR_ARABIC_NAMES[s.sectorKey] || s.sectorKey,
      rotationPhase: s.rotationPhase,
      rotationScore: s.rotationScore,
      breadthAboveEma50Percent: s.breadthAboveEma50Percent,
      liquiditySharePercent: s.liquiditySharePercent,
      avgVolumeSurge: s.avgVolumeSurge,
      inflowRank: idx + 1,
      totalSectors,
      totalTurnoverEgp: Math.round(s.turnover),
      turnoverRatio: s.turnoverRatio,
      directionalFlowRatio: s.directionalFlowRatio,
      avgPriceChange: s.avgPriceChange,
      stocksCount: s.stocksCount,
      perfW: s.perfW,
      perf1M: s.perf1M,
      perf3M: s.perf3M,
    };
  });

  const marketBreadthAbove50Percent =
    marketWithMa50 > 0 ? Number(((marketAboveMa50 / marketWithMa50) * 100).toFixed(1)) : undefined;

  cachedSnapshot = {
    sectors,
    stockSectors,
    marketBreadthAbove50Percent,
    timestamp: now,
  };

  return cachedSnapshot;
}
