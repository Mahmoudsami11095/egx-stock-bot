# Price Compare Analysis (Commit `89ec608`)

- **Date:** 2026-12-26
- **Branch:** `main` (`origin/main`)
- **HEAD Commit:** `89ec6080f183cbaffa492ec59ed8dba5408fa82c`
- **Pull Status:** Already up to date (clean tracked working tree; untracked local files: `check_vm.bat`, `scratch/test_*.js`)

---

## 1. Summary of Recent Commits (`2dd03d5` → `89ec608`)

| Commit | Summary |
| --- | --- |
| `2dd03d5` | Added EPS scaling safeguard for Stockastic and Gemini. |
| `084d660` | Enforced strict zero-fallback across cells/sources in `price-compare.js` and `fair-value-compare.js`. |
| `ddd3b77` | Derived per-source EPS from authentic source net income (`netProfit / sharesCount`) and computed all 4 valuation models (Graham, Sector P/E, Peter Lynch, P/B-ROE) plus Consensus across all 6 sources (`egx`, `tradingview`, `mubasher`, `gemini`, `gemini_4q`, `stockastic`). |
| `96f78d9` | Ordered results by Gemini 4Q TTM fair value gap descending on both backend and frontend. |
| `89ec608` | Fixed frontend sorting in `price-comparator.component.ts` to strictly sort by model gap percentage (`GAP_PERCENT`) by default and added a 3-mode sort switcher (`نسبة الفارق %`, `الفارق (ج.م)`, `حجم التداول`). |

---

## 2. Issues & Findings

### High Priority

#### 1. Drift Between `api/price-compare.js` and `frontend/api/price-compare.js`
The two copies of the serverless API handler are out of sync:
- **Gemini earnings error/timeout fallback:**
  - `api/price-compare.js` falls back to `localOverrides` on request error or timeout.
  - `frontend/api/price-compare.js` (`L1015-L1021`) resolves to an empty `Map`.
- **Stockastic inclusion in consensus averages:**
  - `api/price-compare.js` pushes Stockastic's `stConsensusFv`, `stGraham`, `stPeFv`, `stLynch`, `stPbFv`, and `stUpside` into the `valid*` consensus arrays (`validConsensusFv`, `validGrahamFv`, `validPeFv`, `validLynchFv`, `validPbFv`, `validUpsides`).
  - `frontend/api/price-compare.js` (`L1625-L1628`) omits them, excluding Stockastic from consensus fair values and average upside.
- **Note:** `api/fair-value-compare.js` and `frontend/api/fair-value-compare.js` are currently in sync.

---

### Medium Priority

#### 2. "Strict Zero-Fallback" Violated in Valuation Math
Despite comments stating strict zero-fallback in `frontend/api/price-compare.js`:
- **Cross-source EPS fallback (`tvEps`):**
  - `egx` (`L1318`), `mubasher` (`L1419`), `gemini` (`L1479`), `gemini_4q` (`L1534`), and `stockastic` (`L1590`) fall back to TradingView's `tvEps` when their own EPS cannot be derived.
- **Shared TradingView fundamentals & hardcoded defaults:**
  - All sources reuse TradingView's `bvps`, `roe` (default `15.0`), and `dy` (default `0`).
  - `gemini` (`L1497-L1499`) and `gemini_4q` (`L1551-L1553`) copy `tvInfo?.pe` and `tvInfo?.pb`.
- **Synthetic +5% consensus fallback:**
  - `computeConsensusFV()` (`L289`) returns `price * 1.05` when no valuation model produces a valid number, creating an artificial +5% upside for stocks lacking fundamentals.

#### 3. Backend vs. Frontend Default Sort Mismatch
- **Backend** (`frontend/api/price-compare.js`, `L1710-L1720`): sorts descending by **absolute EGP gap** (`fv - averagePrice`) using `gemini_4q.fairValue` only.
- **Frontend** (`frontend/src/app/features/price-comparator/price-comparator.component.ts`, `L765-L772`): overrides backend ordering and sorts descending by **percentage upside** (`GAP_PERCENT`) for the selected model.
- Any direct API consumer receives a different sort order than the UI.

#### 4. Currency Mismatch Risk on USD Stocks (e.g., `ORAS`)
- `ORAS` is tagged `currency: 'USD'` on `egx`, `gemini`, and `gemini_4q`, whereas `averagePrice` aggregates prices across sources.
- `getGemini4QGap()` and `getGemini4QUpside()` (`price-comparator.component.ts`, `L989-L1021`) and the backend sort (`frontend/api/price-compare.js`, `L1711-L1718`) compare `fv` directly against `averagePrice` without verifying currency alignment or normalizing USD/EGP.

---

### Low Priority

#### 5. Missing `gemini_4q` Metadata in Detail Modal
- `getSourceName()` and `getSourceIcon()` in `frontend/src/app/features/price-comparator/price-comparator.component.ts` (`L1035-L1059`) lack an entry for `gemini_4q`, causing it to display as raw `gemini_4q` with `🔹`.
- Both maps still retain unused legacy entries for `investing` and `yahoo`.

#### 6. Stale CSV Export Columns
- `exportCSV()` in `frontend/src/app/features/price-comparator/price-comparator.component.ts` (`L1068-L1108`) exports `Investing` and `Yahoo` columns (no longer populated) instead of `Gemini`, `Gemini 4Q`, and `Stockastic`.

#### 7. Unused `PRICE` Sort Mode
- `sortBy` signal (`price-comparator.component.ts`, `L724`, `L778-L779`) implements a `'PRICE'` mode, but the UI switcher only exposes `GAP_PERCENT`, `GAP_EGP`, and `VOLUME`.

---

## 3. Recommended Action Plan (For Later)

- [x] Decided canonical behavior (`localOverrides` fallback preserved on error/timeout; Stockastic included in consensus averages) and synced `api/price-compare.js` and `frontend/api/price-compare.js` byte-for-byte.
- [x] Removed synthetic `price * 1.05` fallback in `computeConsensusFV()` (returns `undefined` when no model produces a valid value).
- [x] Aligned backend default sort in `price-compare.js` to percentage upside (`((fv - price) / price) * 100`) to match the frontend default.
- [x] Normalized USD-to-EGP EPS/fair-value math for USD-reporting symbols trading in EGP (`ORAS`) and aligned `getGemini4QGap` / `getGemini4QUpside` to prefer `src.price` over `averagePrice`.
- [x] Added `gemini_4q` display name/icon in `price-comparator.component.ts` and updated `exportCSV()` to export `Gemini Audited`, `Gemini 4Q TTM`, and `Stockastic LTM` columns.
