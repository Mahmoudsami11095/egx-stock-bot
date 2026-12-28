# EGX Multi-Factor Signal Recommendation Engine — Architecture & Implementation Plan

> **Stack Correction:** This document replaces `C:\Users\Msamy\Downloads\gemini-code-1798315269346.md` (which assumed a Python-only Telegram bot). The actual `e:\Stocks` repository is a **TypeScript / Node.js** backend (Express + Telegraf + `node-cron` + WebSocket), an **Angular 22** SPA (`frontend/`), and **Vercel** serverless APIs (`api/` and `frontend/api/`). Python is used only for external harvesters (`harvest_egx_official.py`, `harvest_stockastic.py`). All signal logic lives in shared TypeScript modules under `src/services/signals/` so Telegram alerts, `/api/stocks`, and the Angular UI share a single source of truth.

---

## 1. Signal Collection Framework & Weighted Scoring Model (`-100` to `+100`)

Every active pillar returns a normalized score in **`[-100, +100]`**, a `completeness` ratio (`0..1`), triggered `reasons[]`, and `missing[]` sub-metric names.

| # | Pillar | Weight | Key Sub-Metrics & Formulas | Bullish Threshold | Bearish Threshold |
| --- | --- | --- | --- | --- | --- |
| 1 | **Trend & Market Structure** | **22%** | Weekly alignment (`EMA20\|1W`, `SMA50\|1W`), Daily MA stack (`EMA20`, `EMA50`, `EMA200`, `SMA20/50`), Directional ADX (`ADX` × sign of `DI+ - DI-`), Structural S/R + Pivot (`Pivot.M.Classic.*`) + `VWAP` | `>= +30` (stack aligned, `DI+ > DI-`, above pivot/VWAP or confirmed breakout) | `<= -30` (bearish stack, `DI- > DI+`, below support/pivot) |
| 2 | **Momentum & Timing** | **14%** | Regime-aware `RSI(14)` + `RSI\|1W`, `MACD` line/signal & histogram polarity, trend-filtered `Stoch.K/D` cross, `ROC` clamped `[-15%, +15%]` | `>= +25` (healthy pullback or bullish cross in trend) | `<= -25` (negative histogram, bearish cross, extreme overbought in range) |
| 3 | **Signal Liquidity & Flows** | **16%** | **Directional RVOL** (`volume / average_volume_30d_calc` signed by `changePercent`), `ChaikinMoneyFlow` (`[-0.25, +0.25]` → `[-100, +100]`), `MoneyFlow` (MFI 14), investor flows | `>= +25` (up-day volume spike + positive CMF) | `<= -25` (high-volume sell-off or negative CMF/distribution) |
| 4 | **Sector Liquidity & Capital Flow** | **10%** | Value-weighted directional sector turnover surge (`turnoverRatio`, 45%), direction-modulated capital concentration (`inflowRank` + `liquiditySharePercent`, 30%), net directional turnover flow (`directionalFlowRatio`, 25%); also adjusts intraday scalping (`intraday.sectorLiquidityWeight = 0.75`) | `>= +25` (expanding sector turnover with positive net flow) | `<= -25` (heavy sector outflow or dry bottom-ranked liquidity) |
| 5 | **Sector Rotation & Relative Strength** | **13%** | Excess performance vs `EGX30` and `EGX70EWI` across `Perf.W` (25%), `Perf.1M` (45%), `Perf.3M` (30%); `±15%` excess → `±100`, plus stock RS vs own sector and sector rotation phase & breadth (`% > EMA50`) | `>= +20` (outperforming EGX30/70 & sector) | `<= -20` (persistent laggard) |
| 6 | **Fundamental & Valuation Gate** | **15%** | Margin of safety vs `fairValue` (60% of pillar, scaled by `fairValueConfidence`: HIGH `1.0`, MEDIUM `0.75`, LOW `0.35`) + Quality/Growth/Balance Sheet (40%): `ROE`, `net_margin`, `debt_to_equity` (skipped for Banks), `revenue_yoy_growth`, `FCF_TTM`, `dividend_yield` | `>= +25` (undervalued with sound quality) | `<= -25` (overvalued or weak fundamentals) |
| 7 | **Macro, FX, News & Catalyst Context** | **10%** | 3-state Market Regime (`EGX30` + `EGX70EWI`, 45%), FX devaluation tailwind/headwind (`fxSensitivity × (usdEgp - 48.0)/48.0`, 20%), market breadth (10%), AI/news sentiment (15%), catalyst impact (10%) | `>= +20` (Risk-On + FX exporter tailwind) | `<= -20` (Risk-Off + FX importer headwind) |

### Missing-Data Renormalization
```text
compositeScore = sum(w_i * score_i for available pillars) / sum(w_i for available pillars)
dataCompletenessPercent = round(sum(w_i * completeness_i for all pillars) * 100)
```
No missing metric is replaced with fabricated neutral values (`50`, `0.98 * price`, etc.). Each pillar marks unavailable fields in `missing[]` and renormalizes internally over available sub-metrics; if an entire pillar has no inputs, its `score` is `null` and the composite score renormalizes across the remaining pillars.

### Confidence Level Rules
Based on both `dataCompletenessPercent` and directional agreement among active non-neutral pillars (`|score| >= 10`):
- **`HIGH`**: `dataCompletenessPercent >= 70%` AND `>= 70%` of active non-neutral pillars agree in sign with `compositeScore`.
- **`MEDIUM`**: `dataCompletenessPercent >= 45%` AND `>= 50%` agreement.
- **`LOW`**: otherwise.

---

## 2. Hard Veto & Risk-Control Rules

All vetoes run in `src/services/signals/riskVeto.ts` after computing the structural trade plan and before finalizing `signalType` and position size. Externalized thresholds live in `src/config/signalEngineConfig.json`.

| Veto Code | Condition | Enforcement Action |
| --- | --- | --- |
| `INVALID_OR_STALE_DATA` | `currentPrice <= 0`, non-finite quote, or missing core indicators (`rsi`, `sma20`, `sma50`) | Hard block to `NEUTRAL`, position size `0%` |
| `LOW_LIQUIDITY_VETO` | Average Daily Traded Value `ADV < 250,000 EGP` | Hard veto `BUY` / `STRONG_BUY` → `NEUTRAL`, block intraday auto-open, attach warning |
| `MEDIUM_LOW_LIQUIDITY` | `250,000 EGP <= ADV < 1,000,000 EGP` | Cap `STRONG_BUY` → `BUY`, cap position size `<= 5%`, attach slippage warning |
| `EGX_LIMIT_LOCKED` | `\|changePercent\| >= 9.5%` AND (`high === low` OR price pinned within `0.2%` of session extreme) | Hard veto `BUY` / `STRONG_BUY` → `NEUTRAL`, block intraday auto-open |
| `ABNORMAL_VOLATILITY` | `ATR / price > 8.0%` | Downgrade `STRONG_BUY` → `BUY`, cap position size `<= 5%` |
| `EXTREME_GAP` | `\|open - previousClose\| / previousClose > 6.0%` | Downgrade `STRONG_BUY` → `BUY`, warn no-chase |
| `INSUFFICIENT_RR` | `R:R to TP1 < 1.5` AND `R:R to TP2 < 2.0` (on `BUY`/`STRONG_BUY`) | Downgrade `BUY` / `STRONG_BUY` → `NEUTRAL` |
| `RISK_OFF_REGIME_CAP` | Market regime is `BEARISH` | Raise `BUY` cutoff from `+25` → `+40`, `STRONG_BUY` from `+60` → `+75`; cap position size `<= 7.5%` |

---

## 3. Signal Classification & Output Specification

### 6-Tier Score Bands (`-100` to `+100`)

| Signal Tier (`SignalType`) | Standard Score Band | Risk-Off (`BEARISH`) Band | Trade Plan Direction | Action Meaning |
| --- | --- | --- | --- | --- |
| `STRONG_BUY` | `>= +60` | `>= +75` | `LONG` | High-conviction entry inside non-chase range |
| `BUY` | `+25` to `+59.99` | `+40` to `+74.99` | `LONG` | Constructive entry with defined SL & R:R |
| `NEUTRAL` | `-14.99` to `+24.99` | `-14.99` to `+39.99` | `LONG` (reference) | Hold / Watch — wait for better confirmation |
| `TRIM` | `-34.99` to `-15` | `-34.99` to `-15` | `SHORT` (exit levels) | Partial profit-taking / reduce exposure |
| `SELL` | `-59.99` to `-35` | `-59.99` to `-35` | `SHORT` (exit levels) | Exit / defensive risk reduction |
| `STRONG_SELL` | `<= -60` | `<= -60` | `SHORT` (exit levels) | High-conviction exit / breakdown |

### Output Payload Fields (`StockAnalysisResult`)
- **Metadata:** `signalId` (`${symbol}_${YYYYMMDD}_${signalType}`), `timestamp`, `expiresAt` (24h TTL), `marketRegime` (`BULLISH` / `NEUTRAL` / `BEARISH` / `UNKNOWN`).
- **Summary:** `signalType`, `signalScore` (`-100..+100`), `signalConfidence` (`HIGH` / `MEDIUM` / `LOW`), `dataCompletenessPercent` (`0..100`).
- **Trade Plan (Direction-Aware):**
  - Entry zone: `[price - 0.35×ATR, price + 0.25×ATR]` (LONG) or inverted (SHORT/exit).
  - Stop-Loss: Structural support (`support - 0.35×ATR`) when within `0.8–2.5×ATR` below price, else `price - 1.5×ATR`, clamped to `[1.5%, 10%]`.
  - Targets: `TP1` (realistic nearest resistance or `2R`), `TP2` (`max(3R, pivotR2, fairValue)`), `TP3` (`max(TP2 + 1R, 4.5R)`). Inverted for `TRIM` / `SELL` / `STRONG_SELL`.
  - Risk/Reward: `riskRewardRatio` (to `TP1`) and `riskRewardToTp2`.
  - Position Sizing: `1.5%` account risk per trade (`riskPerTradePercent / riskPercent`), capped at `15%` (`BULLISH`), `10%` (`NEUTRAL`), `7.5%` (`BEARISH`), and `5%` under liquidity/volatility soft vetoes.
- **Evidence Breakdown:** `pillarBreakdown` (all 6 pillars), `reasons[]`, `activeVetoes[]`, `liquidityCapWarning`.
- **Output Payload Fields (`StockAnalysisResult`):** Includes `intradaySignal`, `intradayRvol`, `intradayRiskReward`, `intradayLateSessionWarning` from `src/services/signals/intradayEngine.ts` (15m/60m indicators, pace-adjusted RVOL, session pivots capped inside EGX ±9.5% daily band, Risk-Off cutoff, and 13:45 Cairo late-session guard) plus `weeklyRec` (`1 - 4 أسابيع`) from `src/services/signals/weeklyEngine.ts` (EMA10W/20W/SMA50W, RSI/MACD 1W, signal + sector liquidity, 1W/1M RS, macro/valuation guard, and 3%–14% weekly ATR stop plan).
- **Alert Hygiene:** Persisted in `data/signal_store.json` (`SignalStore`). Alerts fire ONLY on first actionable signal, signal state transition (`lastSignalType !== currentSignal`), or after 4-hour cooldown with `>= 4%` price move. Standard non-financial-advice disclaimer appended to Telegram cards.

---

## 4. Data Architecture & Gap Analysis

### Bugs Identified & Fixed in Phase 1
1. **Dead S/R Breakout/Breakdown Logic:** `dataFetcher.ts` clamped `resistance >= price + 2×ATR` and `support <= price - 2×ATR`, making breakout/breakdown checks impossible to trigger. Fixed by using real `Pivot.M.Classic.*` levels without forced clamping.
2. **Direction-Blind Volume:** High-volume sell-offs previously added bullish points. Fixed with signed directional RVOL in both swing and intraday scoring.
3. **Hardcoded `1:1.33` R:R & Long Plans on `SELL`:** Fixed with structural targets/stops and inverted exit plans for `TRIM` / `SELL` / `STRONG_SELL`.
4. **Intraday Lookback Closure Bug:** `IntradayTrackerService` checked full-day `dayHigh`/`dayLow` (including pre-entry prices), prematurely closing fresh afternoon trades. Fixed to evaluate `currentPrice` and added Sun–Thu 14:30 Cairo EOD auto-close (`CLOSED_EOD`).
5. **Unbounded 24/7 Cron & Volatile Alert State:** Added `egxCalendar.ts` (Sun–Thu `Africa/Cairo` session + holiday list) and persistent `data/signal_store.json`.
6. **Live Google Sheets Overrides Unused in Batch Scan:** `getBatchQuoteAndIndicators()` now calls `fetchGoogleSheetOverridesDF()` (with 60s cache + JSON fallback).

### Data Input Mapping (Live-Verified HTTP 200 on TradingView Egypt Scanner)

| Data Input | Source Category | Status in `e:\Stocks` |
| --- | --- | --- |
| OHLCV, `Value.Traded`, `average_volume_10d_calc`, `average_volume_30d_calc` | `Available via TV/API` | Phase 1 wired (44-column scan verified HTTP 200) |
| `EMA20/50/200`, `SMA20/50/200`, `EMA20\|1W`, `SMA50\|1W`, `RSI`, `RSI\|1W`, `ADX`, `ADX+DI`, `ADX-DI`, `ATR`, `MACD`, `Stoch.K/D`, `ROC` | `Available via TV/API` | Phase 1 wired |
| `ChaikinMoneyFlow`, `MoneyFlow`, `VWAP`, `Pivot.M.Classic.S1/S2/R1/R2/Middle` | `Available via TV/API` | Phase 1 wired |
| `EGX30` & `EGX70EWI` benchmark + `Perf.W/1M/3M` | `Available via TV/API` | Phase 1 wired |
| `return_on_equity`, `debt_to_equity`, `net_margin`, `operating_margin`, `free_cash_flow_ttm`, `total_revenue_yoy_growth_ttm` | `Available via TV/API` | Phase 1 wired (null-safe) |
| Audited earnings overrides, `stockastic-live.json`, Gemini 4Q TTM | `Manual Config/JSON` / `API` | Google Sheets wired Phase 1; Stockastic/Gemini 4Q unification in Phase 2 |
| `usdEgpRate`, `CBE_CORRIDOR_INTEREST_RATE`, `SECTOR_FX_SENSITIVITY` | `Available via API` + `Config` | Phase 1 wired |
| Sector rotation phase & breadth (`% > EMA50`) | `Derivable Locally` | Exists in `api/sector-rotation.js`; integrate into Pillar 4 in Phase 2 |
| Daily historical candles (OBV, divergences, walk-forward backtest) | `Available via API` (Yahoo `.CA` / EODHD) | Phase 2/3 |
| Catalyst blackouts (earnings dates, ex-div, splits, suspensions) | `Manual Config/JSON` | Phase 3 (`data/catalysts.json`) |
| EGX investor-type net flows (Egyptian/Arab/Foreign, Inst/Retail) | `Phase 3 External` | Optional daily scraper in Phase 3 |

### Data-Cleaning & Calendar Rules
- **Trading Week:** Sunday–Thursday (`[0, 1, 2, 3, 4]`), `10:00–14:35 Africa/Cairo`, excluding configured EGX public holidays.
- **Timezone Normalization:** Uses native `Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo' })` with zero external date libraries.
- **Null Preservation:** Missing TV fields remain `undefined` rather than coerced to fake defaults so renormalization stays honest.
- **Circuit Breaker:** Existing TradingView failure circuit breaker (5 consecutive failures → 5 min cooldown returning cached batch) remains active.

---

## 5. Modular Code Design & File Plan

```text
e:\Stocks\
├── SIGNAL_ENGINE_ARCHITECTURE.md          # This architectural spec
├── src/
│   ├── config/
│   │   └── signalEngineConfig.json        # Externalized weights, thresholds, vetoes, EGX calendar
│   ├── types/
│   │   └── stock.ts                       # Extended SignalType, MarketRegime, PillarBreakdown, BenchmarkContext
│   ├── services/
│   │   ├── signals/
│   │   │   ├── egxCalendar.ts             # Africa/Cairo Sun–Thu trading calendar & holiday checks
│   │   │   ├── factors.ts                 # 6-pillar scoring modules with renormalization
│   │   │   ├── riskVeto.ts                # Direction-aware structural trade plan & hard veto rules
│   │   │   ├── signalStore.ts             # Persistent JSON alert dedup / state-transition store
│   │   │   └── index.ts                   # Barrel exports
│   │   ├── dataFetcher.ts                 # Expanded 44-col TV scan, EGX30+70 regime, structural Pivots, live Sheet overrides
│   │   ├── signalDetector.ts              # 6-pillar orchestrator, intraday fixes, aligned ST/LT recs
│   │   ├── intradayTracker.ts             # Tick-price closure fix, EOD auto-close, intraday R:R
│   │   └── stateManager.ts                # Delegates alert lifecycle to SignalStore
│   ├── scheduler/
│   │   └── cronScheduler.ts               # Market-hours gating + EOD auto-close + benchmark context
│   ├── bot/
│   │   ├── commands.ts                    # Passes benchmark context to signal detector
│   │   └── templates.ts                   # 6-tier emoji, pillar breakdown, vetoes, TP3, Cairo timestamp
│   ├── index.ts                           # Passes benchmark context in /api/stocks (lazy regime init)
│   └── scripts/
│       └── testSignalEngine.ts            # Zero-dep Node assert unit & edge-case tests (11 scenarios)
└── frontend/src/app/
    ├── core/models/stock.model.ts         # Mirrors updated SignalType, MarketRegime, optional fields
    ├── features/dashboard/dashboard.component.ts
    ├── features/intraday-trading/intraday-trading.component.ts
    ├── features/stock-screener/stock-screener.component.ts
    └── shared/components/stock-modal/stock-modal.component.ts
```

---

## 6. Backtesting, Validation & Monitoring Plan

- **Backtest Methodology:** Point-in-time daily OHLCV simulation (Yahoo `.CA` / EODHD) with strict next-open execution (no look-ahead bias) and split/dividend adjustment.
- **EGX Transaction Costs:** Model **`0.35%–0.50%` round-trip** (brokerage commissions, EGX/FRA/MCDR regulatory fees, stamp/applicable taxes, and liquidity-tiered slippage).
- **Required Performance Metrics:** Win Rate, Profit Factor, Expectancy per trade (in R multiples), Max Drawdown, Sharpe / Sortino ratios, average holding period, performance breakdown by market regime (`BULLISH` / `NEUTRAL` / `BEARISH`), and **pillar ablation** (leave-one-pillar-out delta).
- **Shadow Mode Checklist:** Log signals to `data/signal_history.json` (2,000-entry rolling window), verify alert cooldown hygiene for 10 trading sessions, confirm zero false intraday morning closures, and calibrate weights only on out-of-sample data.

### Live 12-Stock EGX Calibration Run (2026-12-26)
- **Universe:** `COMI, TMGH, SWDY, ABUK, AMOC, ETEL, ORAS, ADIB, JUFO, EFID, ORWE, EGAL` (12/12 loaded, `242` composite equal-weight benchmark bars, `194` daily breadth entries, `0.50%` round-trip EGX costs).
- **Split:** In-Sample (first 70%) / Out-of-Sample (last 30%, Risk-Off regime).

| Profile | IS Trades | IS Win% | IS PF | IS Exp | IS MaxDD | OOS Trades | OOS Win% | OOS PF | OOS Exp |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `A_Baseline` (kept) | 112 | 48.2% | 0.77 | -0.61% | 16.8% | 5 | 0.0% | 0.00 | -6.87% |
| `B_RS_Momentum` | 94 | 50.0% | 0.81 | -0.51% | 14.0% | 4 | 0.0% | 0.00 | -7.03% |
| `C_Selective` | 79 | 48.1% | 0.88 | -0.28% | 11.6% | 2 | 0.0% | 0.00 | -6.92% |
| `D_Vol_RS` | 82 | 50.0% | 0.91 | -0.21% | 11.2% | 4 | 0.0% | 0.00 | -7.03% |
| `E_Trend_Strict` | 78 | 51.3% | 0.93 | -0.15% | 10.8% | 2 | 0.0% | 0.00 | -6.98% |
| `F_MeanRev_Bal` | 71 | 50.7% | 1.03 | +0.08% | 8.8% | 2 | 0.0% | 0.00 | -6.98% |

- **Aggregate 6-Pillar Ablation (`A_Baseline`, Full 1Y — Δ when pillar weight = 0):**
  - `macroContext`: `Avg ΔRet -2.48% | Avg ΔWin -2.0% | Avg ΔPF -0.07`
  - `momentumTiming`: `Avg ΔRet -1.74% | Avg ΔWin -1.3% | Avg ΔPF -0.19`
  - `trendStructure`: `Avg ΔRet -1.12% | Avg ΔWin -1.0% | Avg ΔPF +0.01`
  - `fundamentalValuation`: `Avg ΔRet -0.82% | Avg ΔWin -0.9% | Avg ΔPF -0.03`
  - `sectorRelativeStrength`: `Avg ΔRet -0.53% | Avg ΔWin -1.6% | Avg ΔPF -0.21`
  - `volumeLiquidity`: `Avg ΔRet +1.03% | Avg ΔWin -0.2% | Avg ΔPF -0.13`
- **Decision (Anti-Overfitting Rule):** Initially kept at `A_Baseline` on the 1Y sample (too few OOS trades). Subsequently re-calibrated on **2Y history across 20 liquid EGX stocks (`481` bars, `471` historical sector days, `0.50%` round-trip costs)**:
  - `A_Baseline`: IS `T=403 | Win=51.4% | PF=0.95 | Exp=-0.11% | DD=20.8%` | OOS `T=132 | Win=44.7% | PF=0.62 | Exp=-1.01% | DD=13.7%`
  - `C_Selective` *(adopted 2026-12-27)*: IS `T=280 | Win=49.6% | PF=0.99 | Exp=-0.02% | DD=16.9%` | OOS `T=93 | Win=45.2% | PF=0.70 | Exp=-0.77% | DD=9.2%` (**beat `A_Baseline` on both IS & OOS**)
  - `Weekly Swing Mode (1-4 Weeks)`: IS `T=202 | Win=47.5% | PF=1.29 | Exp=+1.08% | DD=21.8%` | OOS `T=85 | Win=44.7% | PF=0.89 | Exp=-0.47% | DD=16.4%`
  - **2Y 7-Pillar Ablation (`Δ` when weight = 0):** `trendStructure (+5.15% / +0.08 PF)`, `volumeLiquidity (+3.38% / +0.04 PF)`, `sectorLiquidity (+1.89% / +0.03 PF)`, `fundamentalValuation (+0.64%)`, `sectorRelativeStrength (+0.33%)`, `momentumTiming (+0.31%)`, `macroContext (-0.78%)`.
  - **Intraday Accuracy Overhaul (2026-12-27):** Following live session audit (`22.9%` WR / `0.52` PF across 83 trades), raised intraday `buyCutoff: 2.0`, `strongBuyCutoff: 2.5`, `riskOffBuyCutoff: 2.5`; added `minIntradayRvol: 1.3`, `minHigherTimeframeScore: 10`, anti-chase (`<= 2.0%` above VWAP, `<= 4.0%` daily change), penny/liquidity floor (`>= 2.00 EGP`, `ADV >= 2M EGP`), widened stop band (`1.5%–2.5%`), and banned same-day re-entry after `CLOSED_STOP_LOSS_HIT`.
  - **Session-End Carryover Toggle (2026-12-27):** Added `intraday.autoCloseAtSessionEnd` (default `false`) in `signalEngineConfig.json`. When `false`, the 14:30/14:35 Cairo EOD auto-close and next-day stale carryover close are disabled so open intraday trades remain active until hitting TP or SL.
  - **Canonical Sector Mapping Fix (2026-12-27):** Mapped 50 previously uncategorized EGX watchlist stocks (including `SVCE` → `Building Materials`), normalized Arabic hamza/taa-marbuta/yaa in `resolveCanonicalSector`, collapsed raw TradingView English sectors into canonical Arabic-named buckets, and synced `BenchmarkContext.stockSectors` from `fetchSectorRotationSnapshot()` so `SignalDetectorService` always matches the exact sector context.
  - **Unified Multi-Strategy Trade Tracking (2026-12-28):** Extended `IntradayTrackerService` to track `SWING` (Top Buy), `WEEKLY` (1–4 Weeks), and `INTRADAY` trades independently with `tradeTracking.closeFullAtTp1: true` (100% automatic close on `TP1` or `SL` across all 3 strategies), per-strategy concurrency/sector caps, strategy filtering in `/api/intraday-trades`, `/trades`, `/performance`, and Angular Dashboard/Intraday tabs.
  - **Forensic Intraday Accuracy Guards (2026-12-28):** After auditing `AJWA`, `SCEM`, and `SVCE` stop-outs, raised `openingCooldownMinutes` to `30` (past TradingView's opening feed lag), added zero-range stale-quote guard, pure technical HTF gate (`trendStructure >= 10`, `price >= EMA20`, daily `RSI >= 45`), hard `RSI 15m <= 72` & overhead `EMA50/SMA200` resistance checks, effective Risk-Off on weak market breadth (`< 35%`), `DISTRIBUTION` weak-breadth sector block (`< 30%`), extreme `ATR% <= 4.2%` filter, and `0.5 × daily ATR` stop floor.
  - **Full EGX Universe with Sharia Tags (2026-12-28):** Stopped excluding/removing non-Halal stocks; all ~238 EGX stocks now flow through signals, automated trade tracking, Telegram alerts/commands, and Angular UI with explicit compliance badges (`🟢 حلال` / `🟡 حدي` / `🔴 غير متوافق شرعياً`).
- **Automated Unit Tests (`src/scripts/testSignalEngine.ts`):**
  1. Full 6-pillar bullish setup (`BUY`/`STRONG_BUY`, `HIGH` confidence, `R:R >= 2`, `TP1 < TP2 < TP3`).
  2. High-volume sell-off yields negative Volume/Liquidity score.
  3. Missing fundamentals renormalize cleanly with finite score and `< 100%` completeness.
  4. Illiquid stock (`ADV < 250k EGP`) triggers `LOW_LIQUIDITY_VETO`.
  5. Limit-locked stock (`+10%`, `H == L`) triggers `EGX_LIMIT_LOCKED`.
  6. Choked upside resistance triggers `INSUFFICIENT_RR`.
  7. `BEARISH` regime raises `BUY` cutoff and caps position size `<= 7.5%`.
  8. Bearish setup generates inverted exit plan (`SL > price > TP1 > TP2`).
  9. `IntradayTracker` does not close new trade based on earlier `dayLow`/`dayHigh`.
  10. `egxCalendar` respects Sun–Thu week and Cairo session hours.
  11. `SignalStore` persists across reloads, deduplicates unchanged signals, fires on transitions, and resets silently on `NEUTRAL`.

---

## 7. Phased Rollout Roadmap

### Phase 1 — MVP Foundations, 6-Pillar Core & Hard Vetoes *(Completed)*
- [x] Externalized config (`signalEngineConfig.json`) and shared TypeScript/Angular types (`TRIM`, `NEUTRAL`, `CLOSED_EOD`, `PillarBreakdown`).
- [x] Expanded 61-column TradingView scan, EGX30 + EGX70EWI 3-state regime, live USD/EGP fetch, Google Sheets override loading, structural pivot S/R.
- [x] Modular 6-pillar scoring engine (`-100..+100`) with missing-data renormalization and confidence calculation.
- [x] Direction-aware structural trade plan + hard veto engine (`riskVeto.ts`).
- [x] Fixed `IntradayTrackerService` (no morning lookback closures, EOD auto-close, intraday R:R) + `egxCalendar.ts` + persistent `SignalStore`.
- [x] Updated Telegram templates + Angular compatibility + 11-scenario automated test suite.
- **Acceptance Criteria:** `tsc --noEmit`, `tsc`, `testSignalEngine.ts`, and `frontend` `ng build --configuration development` all pass with zero errors.

### Phase 2 — Sector Rotation, Multi-Source Valuation & UI Breakdown *(Completed)*
- [x] Extracted canonical EGX sector rotation & breadth into shared `src/services/signals/sectorRotationService.ts` and wired phase, breadth (`% > EMA50`), inflow rank, and sector RS into Pillar 4 (plus market-wide breadth into Pillar 6).
- [x] Unified `stockastic-live.json`, Mubasher/Gemini 4Q TTM, and Google Sheets overrides inside `src/services/signals/fundamentalEnricher.ts` feeding Pillar 5 & Fair Value with explicit provenance badges.
- [x] Surfaced the 6-pillar scorecard, signal confidence/completeness, sector rotation strip, active risk vetoes, fundamental provenance, and `TP3` / `R:R (TP2)` in the Angular Stock Modal & Screener UI.

### Phase 3 — Catalysts, Investor Flows & Walk-Forward Verification *(Completed)*
- [x] Added `data/catalysts.json` + `src/services/signals/catalystService.ts` (`SUSPENDED_VETO`, `CATALYST_BLACKOUT`, deterministic Arabic/English news sentiment scorer wired into Pillar 6 and `dataFetcher.ts`).
- [x] Added `data/investor_flows.json` + `src/services/signals/investorFlowService.ts` wired into Pillar 3 with missing-data renormalization.
- [x] Implemented zero-lookahead walk-forward backtester (`src/backtest/egxBacktester.ts`), Yahoo `.CA` historical candle fetcher (`src/backtest/historicalCandleFetcher.ts`, wired into `DataFetcherService.getHistoricalCandles()`), shadow telemetry (`src/backtest/shadowTelemetry.ts`), and CLI runner (`src/scripts/runBacktest.ts` / `npm run backtest`).
