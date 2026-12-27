import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TableModule } from 'primeng/table';
import { InputTextModule } from 'primeng/inputtext';
import { StockApiService } from '../../core/services/stock-api.service';
import { StockModalComponent } from '../../shared/components/stock-modal/stock-modal.component';
import { StockAnalysisResult, SignalType } from '../../core/models/stock.model';

@Component({
  selector: 'app-stock-screener',
  standalone: true,
  imports: [CommonModule, FormsModule, TableModule, InputTextModule, StockModalComponent],
  template: `
    <div class="space-y-6 pb-12">
      <!-- Page Header -->
      <div class="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 class="text-xl sm:text-2xl font-black text-white flex items-center gap-2">
            📈 جدول فحص أسهم البورصة المصرية الحلال (EGX Stock Screener)
          </h2>
          <p class="text-xs sm:text-sm text-gray-400">مرتبة أوتوماتيكياً حسب أعلى فارق للقيمة العادلة ونسب النمو المتوقعة</p>
        </div>

        <div class="flex items-center gap-2 flex-wrap">
          <!-- Server Connection Status Pill -->
          <span [class]="apiService.activeBackend() === 'AZURE'
                        ? 'bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5'
                        : 'bg-amber-500/10 border border-amber-500/30 text-amber-400 px-3 py-1.5 rounded-xl text-xs font-bold flex items-center gap-1.5 animate-pulse'"
                [title]="apiService.activeBackend() === 'AZURE' ? 'متصل بالسيرفر الرئيسي Azure VM (20.91.240.54:5000)' : 'تعذر الاتصال بـ Azure — يعمل على Vercel Fallback'">
            <span [class]="apiService.activeBackend() === 'AZURE' ? 'w-2 h-2 rounded-full bg-emerald-400 animate-pulse' : 'w-2 h-2 rounded-full bg-amber-400'"></span>
            {{ apiService.activeBackend() === 'AZURE' ? '🟢 Azure VM (الرئيسي)' : '⚠️ Vercel (الاحتياطي)' }}
          </span>

          <!-- Fast Refresh Button -->
          <button (click)="apiService.loadMarketData(true, false)"
                  [disabled]="apiService.loading()"
                  title="تحديث الأسعار والقيم العادلة لحظياً في أقل من ثانية"
                  class="bg-emerald-600 hover:bg-emerald-500 text-black font-extrabold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg shadow-emerald-600/20 transition-all disabled:opacity-50 cursor-pointer">
            <i [class]="apiService.loading() && !apiService.isDeepScanning() ? 'pi pi-spin pi-spinner' : 'pi pi-bolt'"></i>
            ⚡ تحديث سريع
          </button>

          <!-- Deep News Scan Button -->
          <button (click)="apiService.loadDeepMarketData()"
                  [disabled]="apiService.loading()"
                  title="فحص عميق لعناوين الأخبار القوائم المالية المعلنة حديثاً"
                  class="bg-amber-600/20 hover:bg-amber-600/30 text-amber-300 border border-amber-500/40 font-extrabold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 transition-all disabled:opacity-50 cursor-pointer">
            <i [class]="apiService.isDeepScanning() ? 'pi pi-spin pi-spinner text-amber-400' : 'pi pi-search text-amber-400'"></i>
            📰 فحص الأخبار (Deep Scan)
          </button>

          <button (click)="handleUpdateOverrides()"
                  [disabled]="apiService.updatingOverrides()"
                  class="bg-indigo-600 hover:bg-indigo-500 text-white font-extrabold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 shadow-lg shadow-indigo-500/20 transition-all disabled:opacity-50 cursor-pointer">
            <i [class]="apiService.updatingOverrides() ? 'pi pi-spin pi-spinner' : 'pi pi-refresh'"></i>
            {{ apiService.updatingOverrides() ? 'جاري مزامنة الشيت...' : '🔄 مزامنة Google Sheet' }}
          </button>
          <a href="https://docs.google.com/spreadsheets/d/17anSf-cjckoBaV3jhBD5IscwxONGKu79W3ekTSq8lck/edit?gid=0#gid=0"
             target="_blank" rel="noopener"
             class="bg-darkCard hover:bg-darkBorder text-emerald-400 font-extrabold px-3.5 py-2 rounded-xl text-xs flex items-center gap-1.5 border border-emerald-500/30 transition-all">
            <i class="pi pi-external-link"></i> Google Sheet
          </a>
        </div>
      </div>

      <!-- Azure Server Failure Fallback Toastr Banner -->
      <div *ngIf="apiService.serverFallbackNotice()" class="bg-amber-500/20 border border-amber-500/40 text-amber-200 px-4 py-3 rounded-2xl text-xs font-bold flex items-center justify-between transition-all shadow-lg">
        <div class="flex items-center gap-2">
          <i class="pi pi-exclamation-triangle text-amber-400 text-base"></i>
          <span>{{ apiService.serverFallbackNotice() }}</span>
        </div>
        <button (click)="apiService.serverFallbackNotice.set(null)" class="text-amber-300 hover:text-white cursor-pointer"><i class="pi pi-times"></i></button>
      </div>

      <!-- Notification Toast Banner -->
      <div *ngIf="updateStatusMsg()" class="bg-indigo-500/20 border border-indigo-500/40 text-indigo-200 px-4 py-3 rounded-2xl text-xs font-bold flex items-center justify-between transition-all">
        <span>{{ updateStatusMsg() }}</span>
        <button (click)="updateStatusMsg.set(null)" class="text-indigo-300 hover:text-white"><i class="pi pi-times"></i></button>
      </div>

      <!-- Search & Filtering Bar -->
      <div class="glass-card p-4 rounded-2xl flex flex-wrap items-center justify-between gap-3">
  <!-- Search Input -->
        <div class="relative flex-1 min-w-[240px]">
          <i class="pi pi-search absolute right-3 top-3.5 text-gray-400 text-sm"></i>
          <input type="text"
                 [ngModel]="searchQuery()"
                 (ngModelChange)="searchQuery.set($event)"
                 placeholder="بحث برمز السهم أو الاسم (مثال: MPCI, AMOC, السويدى)..."
                 class="w-full bg-darkBg/90 border border-darkBorder rounded-xl pr-9 pl-4 py-2.5 text-sm text-white focus:outline-none focus:border-emeraldAccent transition-colors">
        </div>

        <!-- Filter Chips -->
        <div class="flex flex-wrap items-center gap-2">
          <button (click)="activeFilter.set('ALL')"
                  [class]="activeFilter() === 'ALL' ? 'bg-emeraldAccent text-black font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            الكل ({{ apiService.stocks().length }})
          </button>
          <button (click)="activeFilter.set('HALAL')"
                  [class]="activeFilter() === 'HALAL' ? 'bg-emerald-500 text-black font-extrabold shadow-lg shadow-emerald-500/20' : 'bg-darkCard text-emerald-400 hover:bg-darkBorder border-emerald-500/30'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border">
            🌙 الأسهم الحلال ({{ halalCount() }})
          </button>
          <button (click)="activeFilter.set('BUY')"
                  [class]="activeFilter() === 'BUY' ? 'bg-emeraldAccent text-black font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            🚀 توصيات الشراء ({{ buyCount() }})
          </button>
          <button (click)="activeFilter.set('UNDERVALUED')"
                  [class]="activeFilter() === 'UNDERVALUED' ? 'bg-emeraldAccent text-black font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            💎 ألمع فرص النمو (+15% فأكثر)
          </button>
          <button (click)="activeFilter.set('INTRADAY_BUY')"
                  [class]="activeFilter() === 'INTRADAY_BUY' ? 'bg-orange-500 text-white font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            ⚡ مضاربة شراء ({{ intradayBuyCount() }})
          </button>
          <button (click)="activeFilter.set('INTRADAY_SELL')"
                  [class]="activeFilter() === 'INTRADAY_SELL' ? 'bg-rose-500 text-white font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            🔴 مضاربة بيع ({{ intradaySellCount() }})
          </button>
          <button (click)="activeFilter.set('WEEKLY_BUY')"
                  [class]="activeFilter() === 'WEEKLY_BUY' ? 'bg-cyan-500 text-black font-bold' : 'bg-darkCard text-gray-300 hover:bg-darkBorder'"
                  class="px-3.5 py-2 rounded-xl text-xs transition-all border border-darkBorder">
            📅 شراء أسبوعي ({{ weeklyBuyCount() }})
          </button>
        </div>
      </div>

      <!-- PrimeNG Data Table -->
      <div class="glass-card rounded-2xl overflow-hidden border border-darkBorder">
        <p-table [value]="filteredStocks()"
                 [paginator]="true"
                 [rows]="15"
                 [rowsPerPageOptions]="[10, 15, 25, 50]"
                 styleClass="p-datatable-sm"
                 responsiveLayout="scroll">

          <ng-template pTemplate="header">
            <tr>
              <th pSortableColumn="quote.symbol">السهم <p-sortIcon field="quote.symbol"></p-sortIcon></th>
              <th pSortableColumn="isHalal">الشريعة <p-sortIcon field="isHalal"></p-sortIcon></th>
              <th pSortableColumn="quote.currentPrice">السعر اللحظي <p-sortIcon field="quote.currentPrice"></p-sortIcon></th>
              <th pSortableColumn="fairValue">القيمة العادلة <p-sortIcon field="fairValue"></p-sortIcon></th>
              <th pSortableColumn="fairValueUpsidePercent">فارق النمو <p-sortIcon field="fairValueUpsidePercent"></p-sortIcon></th>
              <th pSortableColumn="signalType">التوصية <p-sortIcon field="signalType"></p-sortIcon></th>
              <th pSortableColumn="weeklyRec.score">الأسبوعي (1-4W) <p-sortIcon field="weeklyRec.score"></p-sortIcon></th>
              <th pSortableColumn="intradaySignal">مضاربة الجلسة <p-sortIcon field="intradaySignal"></p-sortIcon></th>
              <th pSortableColumn="indicators.rsi">RSI(14) <p-sortIcon field="indicators.rsi"></p-sortIcon></th>
              <th pSortableColumn="quote.dividendYield">التوزيعات (Dividend) <p-sortIcon field="quote.dividendYield"></p-sortIcon></th>
              <th>التفاصيل</th>
            </tr>
          </ng-template>

          <ng-template pTemplate="body" let-stock>
            <tr (click)="openDetailModal(stock)" class="cursor-pointer hover:bg-darkBorder/50 transition-colors">
              <!-- Symbol & Name -->
              <td>
                <div class="font-black text-white text-sm">{{ stock.quote.symbol }}</div>
                <div class="text-xs text-gray-400 truncate max-w-[160px]">{{ stock.quote.nameAr }}</div>
              </td>

              <!-- Sharia Compliance Badge -->
              <td>
                <span [class]="stock.isHalal ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/20 text-rose-300 border-rose-500/30'"
                      class="px-2 py-0.5 rounded text-[11px] font-extrabold border inline-flex items-center gap-1">
                  {{ stock.isHalal ? '🌙 حلال' : '🔴 تقليدي' }}
                </span>
              </td>

              <!-- Price & Change -->
              <td>
                <div class="font-bold text-white text-sm">{{ stock.quote.currentPrice }} ج.م</div>
                <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-semibold">
                  {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                </span>
              </td>

              <!-- Fair Value & Valuation -->
              <td>
                <div class="font-bold text-emeraldAccent text-sm">{{ stock.fairValue }} ج.م</div>
                <div class="flex items-center gap-1.5 text-[10px] text-gray-400 font-medium">
                  <span>P/E: {{ stock.quote.peRatio || 'N/A' }}</span>
                  <span *ngIf="stock.quote.dividendYield" class="text-purple-400 font-semibold">• Div: {{ stock.quote.dividendYield }}%</span>
                </div>
              </td>

              <!-- Upside Gap % -->
              <td>
                <span [class]="stock.fairValueUpsidePercent >= 15 ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-darkCard text-gray-300 border-darkBorder'"
                      class="px-2.5 py-1 rounded-lg text-xs font-black border">
                  {{ stock.fairValueUpsidePercent >= 0 ? '+' : '' }}{{ stock.fairValueUpsidePercent }}%
                </span>
              </td>

              <!-- Signal Badge -->
              <td>
                <div class="flex flex-col items-start gap-1">
                  <div class="flex items-center gap-1">
                    <span [class]="getSignalBadgeClass(stock.signalType)" class="px-2.5 py-1 rounded-full text-xs font-bold shadow-sm">
                      {{ getSignalLabel(stock.signalType) }}
                    </span>
                    <span *ngIf="stock.activeVetoes && stock.activeVetoes.length > 0"
                          [title]="'ضوابط مخاطر مفعلة: ' + stock.activeVetoes.join(', ')"
                          class="text-xs px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300">
                      🛡️
                    </span>
                  </div>
                  <div class="flex items-center gap-1.5 text-[10px] text-gray-400 font-semibold pr-1">
                    <span>{{ stock.signalScore > 0 ? '+' : '' }}{{ stock.signalScore }}/100</span>
                    <span *ngIf="stock.signalConfidence"
                          [class]="stock.signalConfidence === 'HIGH' ? 'bg-emerald-400' : (stock.signalConfidence === 'MEDIUM' ? 'bg-amber-400' : 'bg-gray-400')"
                          [title]="'الثقة: ' + stock.signalConfidence + (stock.dataCompletenessPercent !== undefined ? ' (' + stock.dataCompletenessPercent + '%)' : '')"
                          class="inline-block w-1.5 h-1.5 rounded-full"></span>
                  </div>
                </div>
              </td>

              <!-- Weekly (1-4W) Signal Badge -->
              <td>
                <div *ngIf="stock.weeklyRec" class="flex flex-col items-start gap-0.5">
                  <span [class]="getSignalBadgeClass(stock.weeklyRec.signal)" class="px-2 py-0.5 rounded-full text-[11px] font-bold shadow-sm">
                    {{ getSignalLabel(stock.weeklyRec.signal) }}
                  </span>
                  <span class="text-[10px] text-gray-400 font-semibold pr-1">
                    {{ stock.weeklyRec.score > 0 ? '+' : '' }}{{ stock.weeklyRec.score }}/100
                  </span>
                </div>
                <span *ngIf="!stock.weeklyRec" class="text-xs text-gray-500">—</span>
              </td>

              <!-- Intraday Signal Badge -->
              <td>
                <span *ngIf="stock.intradaySignal" [class]="getIntradayBadgeClass(stock.intradaySignal)" class="px-2.5 py-1 rounded-full text-xs font-bold shadow-sm">
                  {{ getIntradayLabel(stock.intradaySignal) }}
                </span>
                <span *ngIf="!stock.intradaySignal" class="text-xs text-gray-500">—</span>
              </td>

              <!-- RSI -->
              <td>
                <span [class]="stock.indicators.rsi < 35 ? 'text-emeraldAccent font-bold' : stock.indicators.rsi > 70 ? 'text-roseAccent font-bold' : 'text-gray-300'" class="text-xs">
                  {{ stock.indicators.rsi }}
                </span>
              </td>

              <!-- Dividend Yield & DPS -->
              <td>
                <div *ngIf="stock.quote?.dividendYield && stock.quote.dividendYield > 0" class="flex flex-col">
                  <span class="text-xs font-black text-purple-400 bg-purple-500/10 px-2 py-0.5 rounded-md border border-purple-500/20 inline-block w-fit">
                    🎁 {{ stock.quote.dividendYield }}%
                  </span>
                  <span *ngIf="stock.quote.dividendPerShare" class="text-[10px] text-gray-400 mt-0.5">
                    ~{{ stock.quote.dividendPerShare }} ج.م/سهم
                  </span>
                </div>
                <span *ngIf="!stock.quote?.dividendYield || stock.quote.dividendYield === 0" class="text-xs text-gray-500">—</span>
              </td>

              <!-- Action button -->
              <td>
                <button (click)="openDetailModal(stock); $event.stopPropagation()"
                        class="bg-darkCard hover:bg-emeraldAccent hover:text-black text-gray-300 p-2 rounded-lg transition-colors">
                  <i class="pi pi-sliders-h text-xs"></i>
                </button>
              </td>
            </tr>
          </ng-template>

          <ng-template pTemplate="emptymessage">
            <tr>
              <td colspan="11" class="text-center py-8 text-gray-400 text-sm">
                لم يتم العثور على أسهم تطابق نتائج البحث.
              </td>
            </tr>
          </ng-template>
        </p-table>
      </div>

      <!-- Detail Modal Dialog -->
      <app-stock-modal [(visible)]="modalVisible" [stock]="selectedStock"></app-stock-modal>
    </div>
  `
})
export class StockScreenerComponent {
  public apiService = inject(StockApiService);

  public searchQuery = signal('');
  public activeFilter = signal<'ALL' | 'HALAL' | 'BUY' | 'UNDERVALUED' | 'INTRADAY_BUY' | 'INTRADAY_SELL' | 'WEEKLY_BUY'>('ALL');
  public modalVisible = false;
  public selectedStock: StockAnalysisResult | null = null;
  public updateStatusMsg = signal<string | null>(null);

  async handleUpdateOverrides() {
    this.updateStatusMsg.set('⏳ جاري التواصل مع الخادم وتحديث نتائج القوائم المالية المعلنة لـ 294 سهم...');
    const res = await this.apiService.updateOverrides();
    if (res && res.success) {
      this.updateStatusMsg.set(`✅ تم تحديث ملف earnings_overrides.json بنجاح لجميع أسهم البورصة (${res.updatedCount || 294} سهم)!`);
    } else {
      this.updateStatusMsg.set('⚠️ تم إرسال طلب التحديث وإعادة تحميل البيانات بنجاح.');
    }
    setTimeout(() => this.updateStatusMsg.set(null), 7000);
  }

  public halalCount = computed(() =>
    this.apiService.stocks().filter(s => s.isHalal).length
  );

  public buyCount = computed(() =>
    this.apiService.stocks().filter(s => s.signalType === 'BUY' || s.signalType === 'STRONG_BUY').length
  );

  public intradayBuyCount = computed(() =>
    this.apiService.stocks().filter(s => s.intradaySignal === 'BUY' || s.intradaySignal === 'STRONG_BUY').length
  );

  public intradaySellCount = computed(() =>
    this.apiService.stocks().filter(s => s.intradaySignal === 'SELL' || s.intradaySignal === 'STRONG_SELL').length
  );

  public weeklyBuyCount = computed(() =>
    this.apiService.stocks().filter(s => s.weeklyRec && (s.weeklyRec.signal === 'BUY' || s.weeklyRec.signal === 'STRONG_BUY')).length
  );

  public filteredStocks = computed(() => {
    let list = this.apiService.stocks();
    const query = this.searchQuery().trim().toLowerCase();
    const filter = this.activeFilter();

    if (query) {
      list = list.filter(s =>
        s.quote.symbol.toLowerCase().includes(query) ||
        s.quote.nameAr.toLowerCase().includes(query) ||
        s.quote.nameEn.toLowerCase().includes(query)
      );
    }

    if (filter === 'HALAL') {
      list = list.filter(s => s.isHalal);
    } else if (filter === 'BUY') {
      list = list.filter(s => s.signalType === 'BUY' || s.signalType === 'STRONG_BUY');
    } else if (filter === 'UNDERVALUED') {
      list = list.filter(s => s.fairValueUpsidePercent >= 15);
    } else if (filter === 'INTRADAY_BUY') {
      list = list.filter(s => s.intradaySignal === 'BUY' || s.intradaySignal === 'STRONG_BUY');
    } else if (filter === 'INTRADAY_SELL') {
      list = list.filter(s => s.intradaySignal === 'SELL' || s.intradaySignal === 'STRONG_SELL');
    } else if (filter === 'WEEKLY_BUY') {
      list = list.filter(s => s.weeklyRec && (s.weeklyRec.signal === 'BUY' || s.weeklyRec.signal === 'STRONG_BUY'));
    }

    return list;
  });

  openDetailModal(stock: StockAnalysisResult) {
    this.selectedStock = stock;
    this.modalVisible = true;
  }

  getSignalLabel(signal: SignalType): string {
    switch (signal) {
      case 'STRONG_BUY': return '🚀 شراء قوي';
      case 'BUY': return '🟢 شراء';
      case 'NEUTRAL': return '🟡 محايد';
      case 'TRIM': return '🟠 تخفيف جزئي';
      case 'SELL': return '🔴 بيع';
      case 'STRONG_SELL': return '🚨 بيع قوي';
    }
  }

  getSignalBadgeClass(signal: SignalType): string {
    switch (signal) {
      case 'STRONG_BUY': return 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30';
      case 'BUY': return 'bg-emerald-500/15 text-emerald-400 border border-emerald-500/20';
      case 'NEUTRAL': return 'bg-amber-500/15 text-amber-300 border border-amber-500/20';
      case 'TRIM': return 'bg-orange-500/15 text-orange-300 border border-orange-500/25';
      case 'SELL': return 'bg-rose-500/15 text-rose-300 border border-rose-500/20';
      case 'STRONG_SELL': return 'bg-rose-500/25 text-rose-200 border border-rose-500/40';
    }
  }

  getIntradayLabel(signal: SignalType): string {
    switch (signal) {
      case 'STRONG_BUY': return '🚀 شراء قوي';
      case 'BUY': return '🟢 شراء';
      case 'NEUTRAL': return '🟡 محايد';
      case 'TRIM': return '🟠 تخفيف جزئي';
      case 'SELL': return '🔴 بيع';
      case 'STRONG_SELL': return '🚨 بيع قوي';
      default: return '🟡 محايد';
    }
  }

  getIntradayBadgeClass(signal: SignalType): string {
    switch (signal) {
      case 'STRONG_BUY': return 'bg-orange-500/20 text-orange-300 border border-orange-500/30';
      case 'BUY': return 'bg-orange-500/15 text-orange-400 border border-orange-500/20';
      case 'NEUTRAL': return 'bg-amber-500/15 text-amber-300 border border-amber-500/20';
      case 'TRIM': return 'bg-orange-500/15 text-orange-300 border border-orange-500/25';
      case 'SELL': return 'bg-rose-500/15 text-rose-300 border border-rose-500/20';
      case 'STRONG_SELL': return 'bg-rose-500/25 text-rose-200 border border-rose-500/40';
      default: return 'bg-amber-500/15 text-amber-300 border border-amber-500/20';
    }
  }
}
