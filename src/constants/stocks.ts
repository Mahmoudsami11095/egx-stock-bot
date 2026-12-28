export interface StockMeta {
  symbol: string;
  yahooSymbol: string;
  nameEn: string;
  nameAr: string;
  sector: string;
  defaultSupport?: number;
  defaultResistance?: number;
  fxSensitivity?: number;
}

// Current CBE (Central Bank of Egypt) Corridor Interest Rate (~27.25%)
// Configurable via environment variable to avoid redeployment on rate changes
export const CBE_CORRIDOR_INTEREST_RATE = Number(process.env.CBE_RATE || 0.2725);

// Baseline USD/EGP rate prior to major floatations/adjustments
export const BASE_USD_EGP_RATE = 48.0;

export const SECTOR_FX_SENSITIVITY: Record<string, number> = {
  'Pharmaceuticals': -0.10, // import-dependent APIs
  'Healthcare': -0.05,
  'Food & Beverage': -0.05,  // import-dependent commodities
  'Telecommunications': 0.05, // dollar-linked infrastructure but local pricing power
  'Technology & FinTech': 0.05,
  'Construction': 0.05,      // regional USD contracting exposure (e.g. ORAS)
  'Building Materials': -0.05, // energy/import input costs
  'Textiles & Consumer Goods': 0.10, // export-heavy (e.g. Oriental Weavers exports globally)
  'Consumer Goods': -0.05,
  'Consumer Services': 0.0,
  'Industrial Cables & Energy': 0.20, // heavy exporter (Elsewedy SWDY)
  'Oil & Gas': 0.25,          // heavily dollarized parity (AMOC)
  'Petrochemicals': 0.20,     // dollar-denominated prices (SKPC)
  'Fertilizers': 0.20,        // dollar-denominated export fertilizers (ABUK, MFPC)
  'Petrochemicals & Fertilizers': 0.20,
  'Metals & Mining': 0.15,    // global metal pricing (EGAL)
  'Basic Resources': 0.15,
  'Shipping & Transportation': 0.20, // USD port/freight tariffs (ALCN)
  'Tourism & Leisure': 0.20,  // USD tourism inflows
  'Banks': -0.05,             // localized assets
  'Banking': -0.05,           // legacy alias
  'Non-Banking Financial Services': 0.0,
  'Insurance': 0.0,
  'Real Estate': 0.05,        // dollar-linked asset values
  'Utilities': -0.05,
  'Investment Fund': 0.0,     // NAV-based, local currency
  'General': 0.0
};

export function getStockFxSensitivity(sector?: string): number {
  if (!sector) return 0.0;
  for (const [key, val] of Object.entries(SECTOR_FX_SENSITIVITY)) {
    if (sector.toLowerCase().includes(key.toLowerCase()) || key.toLowerCase().includes(sector.toLowerCase())) {
      return val;
    }
  }
  return 0.0;
}

/**
 * Calculates macro equity discount factor based on interest rate environment.
 * Base baseline: 12% interest rate -> factor 1.0.
 * Above 12%: discounts valuation multiples by ~1.2% per interest percentage point.
 */
export function getCbeMacroDiscountFactor(cbeRate: number = CBE_CORRIDOR_INTEREST_RATE): number {
  const excessInterest = Math.max(0, cbeRate - 0.12);
  const discountFactor = Math.max(0.75, 1 - (excessInterest * 0.80)); // ~0.878 at 27.25%
  return Number(discountFactor.toFixed(3));
}

/**
 * Effective macro discount with HIGH-confidence uplift.
 * Applied symmetrically to both the P/E and P/B models.
 */
export function getEffectiveCbeMacroDiscountFactor(cbeRate: number = CBE_CORRIDOR_INTEREST_RATE): number {
  const baseDiscount = getCbeMacroDiscountFactor(cbeRate);
  return Number(Math.min(1, baseDiscount + 0.042).toFixed(3));
}

/**
 * Required return for the Dividend Discount Model, derived from the CBE corridor
 * rate so it stays consistent with the prevailing interest-rate environment.
 */
export function getRequiredReturn(cbeRate: number = CBE_CORRIDOR_INTEREST_RATE): number {
  return Math.max(0.12, cbeRate * 0.60);
}

export const SECTOR_PE_MULTIPLIERS: Record<string, number> = {
  'Banks': 8.2,
  'Banking': 8.2,
  'Non-Banking Financial Services': 10.5,
  'Insurance': 9.5,
  'Oil & Gas': 9.5,
  'Basic Resources': 9.5,
  'Metals & Mining': 9.5,
  'Fertilizers': 10.0,
  'Petrochemicals': 10.0,
  'Petrochemicals & Fertilizers': 10.0,
  'Building Materials': 9.5,
  'Construction': 10.5,
  'Shipping & Transportation': 10.5,
  'Real Estate': 12.5,
  'Textiles & Consumer Goods': 10.5,
  'Industrial Cables & Energy': 12.5,
  'Telecommunications': 11.5,
  'Consumer Goods': 12.0,
  'Tourism & Leisure': 12.5,
  'Consumer Services': 13.0,
  'Utilities': 10.5,
  'Food & Beverage': 15.5,
  'Pharmaceuticals': 15.5,
  'Healthcare': 16.5,
  'Technology & FinTech': 20.5,
  'Investment Fund': 9.0,
  'Halal EGX': 11.0, // Standard baseline fallback
  'General': 11.0
};

export function getSectorPE(sector?: string): number {
  if (!sector) return 11.0;
  for (const [key, val] of Object.entries(SECTOR_PE_MULTIPLIERS)) {
    if (sector.toLowerCase().includes(key.toLowerCase()) || key.toLowerCase().includes(sector.toLowerCase())) {
      return val;
    }
  }
  return 11.0;
}

export const INITIAL_STOCKS: StockMeta[] = [
  { symbol: 'AMOC', yahooSymbol: 'AMOC.CA', nameEn: 'Alexandria Mineral Oils Company', nameAr: 'الإسكندرية للزيوت المعدنية', sector: 'Oil & Gas' },
  { symbol: 'MPCI', yahooSymbol: 'MPCI.CA', nameEn: 'Memphis Pharmaceutical', nameAr: 'ممفيس للأدوية والصناعات الكيماوية', sector: 'Pharmaceuticals' },
  { symbol: 'ORAS', yahooSymbol: 'ORAS.CA', nameEn: 'Orascom Construction PLC', nameAr: 'أوراسكوم كونستراكشون', sector: 'Construction' },
  { symbol: 'ADIB', yahooSymbol: 'ADIB.CA', nameEn: 'Abu Dhabi Islamic Bank', nameAr: 'مصرف أبوظبي الإسلامي - مصر', sector: 'Banking' },
  { symbol: 'SWDY', yahooSymbol: 'SWDY.CA', nameEn: 'Elsewedy Electric', nameAr: 'السويدى إليكتريك', sector: 'Industrial Cables & Energy' },
  { symbol: 'ABUK', yahooSymbol: 'ABUK.CA', nameEn: 'Abu Qir Fertilizers', nameAr: 'أبوقير للأسمدة والصناعات الكيماوية', sector: 'Petrochemicals' },
  { symbol: 'TMGH', yahooSymbol: 'TMGH.CA', nameEn: 'Talaat Moustafa Group', nameAr: 'مجموعة طلعت مصطفى القابضة', sector: 'Construction' },
  { symbol: 'ETEL', yahooSymbol: 'ETEL.CA', nameEn: 'Telecom Egypt', nameAr: 'المصرية للاتصالات', sector: 'Telecommunications' },
  { symbol: 'JUFO', yahooSymbol: 'JUFO.CA', nameEn: 'Juhayna Food Industries', nameAr: 'جهينة للصناعات الغذائية', sector: 'Food & Beverage' },
  { symbol: 'HELI', yahooSymbol: 'HELI.CA', nameEn: 'Heliopolis Housing', nameAr: 'مصر الجديدة للإسكان والتعمير', sector: 'Construction' },
  { symbol: 'ISPH', yahooSymbol: 'ISPH.CA', nameEn: 'Ibn Sina Pharma', nameAr: 'ابن سينا فارما', sector: 'Pharmaceuticals' },
  { symbol: 'AMER', yahooSymbol: 'AMER.CA', nameEn: 'Amer Group Holding', nameAr: 'مجموعة عامر القابضة', sector: 'Construction' },
  { symbol: 'ORWE', yahooSymbol: 'ORWE.CA', nameEn: 'Oriental Weavers', nameAr: 'النساجون الشرقيون', sector: 'Textiles & Consumer Goods' },
  { symbol: 'EGAL', yahooSymbol: 'EGAL.CA', nameEn: 'Egypt Aluminium', nameAr: 'مصر للألومنيوم', sector: 'Metals & Mining' },
  { symbol: 'SKPC', yahooSymbol: 'SKPC.CA', nameEn: 'Sidi Kerir Petrochemicals', nameAr: 'سيدى كرير للبتروكيماويات', sector: 'Petrochemicals' },
  { symbol: 'EFID', yahooSymbol: 'EFID.CA', nameEn: 'Edita Food Industries', nameAr: 'ايديتا للصناعات الغذائية', sector: 'Food & Beverage' },
  { symbol: 'RMDA', yahooSymbol: 'RMDA.CA', nameEn: 'Rameda Pharmaceuticals', nameAr: 'العاشر من رمضان - راميدا', sector: 'Pharmaceuticals' },
  { symbol: 'ARCC', yahooSymbol: 'ARCC.CA', nameEn: 'Arabian Cement Company', nameAr: 'العربية للأسمنت', sector: 'Construction' }
];

export const SECTOR_PB_MULTIPLIERS: Record<string, number> = {
  'Banks': 1.8,
  'Banking': 1.8,
  'Non-Banking Financial Services': 2.0,
  'Insurance': 2.0,
  'Oil & Gas': 2.0,
  'Basic Resources': 2.5,
  'Metals & Mining': 2.5,
  'Fertilizers': 2.5,
  'Petrochemicals': 2.2,
  'Petrochemicals & Fertilizers': 2.4,
  'Building Materials': 2.2,
  'Construction': 2.2,
  'Shipping & Transportation': 2.6,
  'Real Estate': 2.2,
  'Textiles & Consumer Goods': 2.0,
  'Industrial Cables & Energy': 2.8,
  'Telecommunications': 2.8,
  'Consumer Goods': 2.6,
  'Tourism & Leisure': 2.5,
  'Consumer Services': 2.6,
  'Utilities': 2.0,
  'Food & Beverage': 3.2,
  'Pharmaceuticals': 3.2,
  'Healthcare': 3.5,
  'Technology & FinTech': 4.0,
  'Investment Fund': 1.0,
  'Halal EGX': 2.0,
  'General': 2.0
};

export function getSectorPB(sector?: string): number {
  if (!sector) return 2.0;
  for (const [key, val] of Object.entries(SECTOR_PB_MULTIPLIERS)) {
    if (sector.toLowerCase().includes(key.toLowerCase()) || key.toLowerCase().includes(sector.toLowerCase())) {
      return val;
    }
  }
  return 2.0;
}


