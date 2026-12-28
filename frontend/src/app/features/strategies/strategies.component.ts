import { Component, inject, signal, computed, ChangeDetectorRef } from '@angular/core';
// @ts-ignore
import html2pdf from 'html2pdf.js';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { StockApiService } from '../../core/services/stock-api.service';
import { StockModalComponent } from '../../shared/components/stock-modal/stock-modal.component';
import { StockAnalysisResult } from '../../core/models/stock.model';

type StrategyTab = 'WEEKLY' | 'SHORT_TERM' | 'LONG_TERM';

@Component({
  selector: 'app-strategies',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, StockModalComponent],
  template: `
    <div class="space-y-6 pb-12">
      <!-- Page Header Banner -->
      <div class="relative overflow-hidden glass-card rounded-3xl p-6 sm:p-8 border border-blue-400/20">
        <div class="absolute -top-24 -left-24 w-72 h-72 bg-blue-400/15 rounded-full blur-3xl"></div>
        <div class="absolute -bottom-24 -right-24 w-72 h-72 bg-indigo-400/10 rounded-full blur-3xl"></div>

        <div class="relative z-10 max-w-3xl space-y-3">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-blue-500/10 border border-blue-500/30 text-blue-300">
            <i class="pi pi-briefcase text-blue-400"></i>
            التوصيات الاستراتيجية للمحترفين
          </div>

          <h2 class="text-2xl sm:text-3xl font-black text-white leading-tight">
            خطط التداول والاستثمار
            <span class="text-transparent bg-clip-text bg-gradient-to-r from-blue-400 via-indigo-400 to-purple-400">
              (Professional Strategies)
            </span>
          </h2>

          <p class="text-gray-300 text-sm leading-relaxed">
            استكشف أفضل الفرص الاستثمارية بناءً على أفقك الزمني. سواء كنت تبحث عن تداولات متوسطة الأجل تعتمد على الزخم الفني، أو استثمارات طويلة الأجل مبنية على القيم العادلة للشركات.
          </p>
        </div>
      </div>

      <!-- Quick Stats Row -->
      <div class="grid grid-cols-2 lg:grid-cols-5 gap-4">
        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-cyan-500">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>فرص تداول أسبوعي (1-4 أسابيع)</span>
            <i class="pi pi-calendar-plus text-cyan-400 text-lg"></i>
          </div>
          <div class="text-2xl font-black text-cyan-400">{{ weeklyBuys().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">اتجاه وسيولة أسبوعية</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-emerald-500">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>فرص تجميع (مدى قصير)</span>
            <i class="pi pi-clock text-emerald-500 text-lg"></i>
          </div>
          <div class="text-2xl font-black text-emerald-400">{{ shortTermBuys().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">زخم فني إيجابي</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-purple-500">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>فرص استثمار (مدى طويل)</span>
            <i class="pi pi-chart-pie text-purple-500 text-lg"></i>
          </div>
          <div class="text-2xl font-black text-purple-400">{{ longTermBuys().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">أقل من القيمة العادلة</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-amber-500">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>تخفيف مراكز</span>
            <i class="pi pi-exclamation-triangle text-amber-500 text-lg"></i>
          </div>
          <div class="text-2xl font-black text-amber-400">{{ reducingPositions().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">أسهم وصلت للهدف أو مبالغ فيها</span>
        </div>
        
        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-cyanAccent">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>إجمالي الأسهم المحللة</span>
            <i class="pi pi-verified text-cyanAccent text-lg"></i>
          </div>
          <div class="text-2xl font-black text-white">{{ apiService.stocks().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">البورصة المصرية EGX</span>
        </div>
      </div>

      <!-- Filter Tabs & Actions -->
      <div class="flex flex-col sm:flex-row items-center justify-between gap-3 w-full">
        <div class="flex items-center gap-2 p-1 bg-darkCard/80 border border-darkBorder rounded-2xl w-full sm:w-auto overflow-x-auto">
          <button (click)="activeTab.set('WEEKLY')"
                  [class]="activeTab() === 'WEEKLY' ? 'bg-cyan-500/20 text-cyan-300 font-bold border-cyan-500/30' : 'text-gray-400 hover:text-white border-transparent hover:bg-darkBorder'"
                  class="px-5 py-2.5 rounded-xl text-sm transition-all flex items-center gap-2 border whitespace-nowrap flex-1 sm:flex-none justify-center">
            <i class="pi pi-calendar-plus"></i>
            تداول أسبوعي (1 - 4 أسابيع)
          </button>
          <button (click)="activeTab.set('SHORT_TERM')"
                  [class]="activeTab() === 'SHORT_TERM' ? 'bg-emerald-500/20 text-emerald-300 font-bold border-emerald-500/30' : 'text-gray-400 hover:text-white border-transparent hover:bg-darkBorder'"
                  class="px-5 py-2.5 rounded-xl text-sm transition-all flex items-center gap-2 border whitespace-nowrap flex-1 sm:flex-none justify-center">
            <i class="pi pi-stopwatch"></i>
            المدى القصير (1 - 3 أشهر)
          </button>
          <button (click)="activeTab.set('LONG_TERM')"
                  [class]="activeTab() === 'LONG_TERM' ? 'bg-purple-500/20 text-purple-300 font-bold border-purple-500/30' : 'text-gray-400 hover:text-white border-transparent hover:bg-darkBorder'"
                  class="px-5 py-2.5 rounded-xl text-sm transition-all flex items-center gap-2 border whitespace-nowrap flex-1 sm:flex-none justify-center">
            <i class="pi pi-calendar"></i>
            المدى الطويل (1 - 3 سنوات)
          </button>
        </div>

        <div class="flex items-center gap-3 w-full sm:w-auto">
          <!-- Search -->
          <div class="flex-1 sm:w-56">
            <div class="relative">
              <i class="pi pi-search absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 text-sm"></i>
              <input type="text" [ngModel]="searchTerm()" (ngModelChange)="searchTerm.set($event)"
                     placeholder="بحث باسم أو رمز السهم..."
                     class="w-full bg-darkCard border border-darkBorder rounded-xl py-2 pr-9 pl-4 text-sm text-white placeholder:text-gray-500 focus:outline-none focus:border-blue-400/50 transition-colors" />
            </div>
          </div>
          
          <!-- Download Button -->
          <button (click)="downloadReport(activeTab())" 
                  [disabled]="isGeneratingPdf"
                  class="bg-blue-600 hover:bg-blue-500 text-white px-4 py-2 rounded-xl text-sm font-bold transition-all flex items-center justify-center gap-2 border border-blue-400/30 whitespace-nowrap disabled:opacity-50 disabled:cursor-wait">
            <i class="pi" [ngClass]="isGeneratingPdf ? 'pi-spinner pi-spin' : 'pi-file-pdf'"></i>
            {{ isGeneratingPdf ? 'جاري التحضير...' : (activeTab() === 'WEEKLY' ? 'التقرير الأسبوعي' : (activeTab() === 'SHORT_TERM' ? 'تقرير المدى القصير' : 'تقرير المدى الطويل')) }}
          </button>
        </div>
      </div>

      <!-- ===== WEEKLY SECTION (1 - 4 WEEKS) ===== -->
      <div *ngIf="activeTab() === 'WEEKLY'" class="space-y-4 animate-fade-in">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-1.5 h-6 bg-cyan-500 rounded-full"></div>
          <div>
            <h3 class="text-lg font-black text-white">الأسهم المرشحة للتداول الأسبوعي (1 - 4 أسابيع)</h3>
            <p class="text-xs text-gray-400">تعتمد على اتجاه الفاصل الأسبوعي (EMA10W/20W/SMA50W)، زخم RSI/MACD الأسبوعي، سيولة السهم والقطاع، والقوة النسبية.</p>
          </div>
        </div>

        <div *ngIf="filteredWeekly().length === 0" class="glass-card p-8 rounded-2xl text-center text-sm text-gray-400">
          <div class="text-3xl mb-2">📅</div>
          {{ searchTerm() ? 'لا توجد نتائج تطابق البحث' : 'لا توجد توصيات أسبوعية مكتملة حالياً — يرجى تحديث البيانات' }}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <div *ngFor="let stock of filteredWeekly()"
               (click)="selectStock(stock)"
               class="glass-card p-5 rounded-2xl hover:border-cyan-500/50 transition-all cursor-pointer group space-y-3 border-t-4"
               [ngClass]="isWeeklyBearish(stock.weeklyRec!.signal) ? 'border-t-rose-500' : isWeeklyBullish(stock.weeklyRec!.signal) ? 'border-t-cyan-400' : 'border-t-amber-500'">

            <!-- Header Row -->
            <div class="flex items-start justify-between gap-2">
              <div>
                <span class="font-black text-white text-base group-hover:text-cyan-400 transition-colors">
                  {{ stock.quote.symbol }}
                </span>
                <h4 class="text-[10px] text-gray-400 font-semibold truncate max-w-[140px]" [title]="stock.quote.nameAr || stock.quote.nameEn">
                  {{ stock.quote.nameAr || stock.quote.nameEn }}
                </h4>
              </div>
              <span [class]="getWeeklyBadgeClass(stock.weeklyRec!.signal)" class="text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap">
                {{ stock.weeklyRec!.badge }}
              </span>
            </div>
            <div>
              <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                    [title]="stock.shariaStatusText || ''"
                    class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
              </span>
            </div>

            <!-- Price, Score & Action -->
            <div class="py-1.5">
              <div class="flex items-baseline justify-between mb-1">
                <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-[10px] font-normal text-gray-400">ج.م</small></span>
                <span [class]="stock.weeklyRec!.score >= 25 ? 'text-cyan-400' : stock.weeklyRec!.score <= -15 ? 'text-rose-400' : 'text-amber-300'" class="text-xs font-black">
                  {{ stock.weeklyRec!.score > 0 ? '+' : '' }}{{ stock.weeklyRec!.score }}/100
                </span>
              </div>
              <p class="text-[11px] font-bold" [ngClass]="isWeeklyBearish(stock.weeklyRec!.signal) ? 'text-rose-400' : isWeeklyBullish(stock.weeklyRec!.signal) ? 'text-cyan-300' : 'text-amber-300'">
                {{ stock.weeklyRec!.action }}
              </p>
            </div>

            <!-- Entry / Targets / Stop -->
            <div class="pt-2 border-t border-darkBorder/60 space-y-1.5 text-[10px]">
              <div class="flex justify-between items-center bg-darkBg/50 p-1.5 rounded-lg border border-darkBorder">
                <span class="text-gray-400">نطاق الدخول: <strong class="text-white">{{ stock.weeklyRec!.entryZone.min }} - {{ stock.weeklyRec!.entryZone.max }}</strong></span>
                <span class="text-cyan-300 font-bold">R:R 1:{{ stock.weeklyRec!.riskRewardRatio }}</span>
              </div>
              <div class="grid grid-cols-3 gap-1 text-center">
                <div class="bg-darkBg/50 p-1.5 rounded-lg border border-darkBorder">
                  <span class="block text-[9px] text-gray-500 font-bold">هدف 1</span>
                  <strong class="text-emeraldAccent">{{ stock.weeklyRec!.target1 }}</strong>
                </div>
                <div class="bg-darkBg/50 p-1.5 rounded-lg border border-darkBorder">
                  <span class="block text-[9px] text-gray-500 font-bold">هدف 2</span>
                  <strong class="text-cyanAccent">{{ stock.weeklyRec!.target2 }}</strong>
                </div>
                <div class="bg-darkBg/50 p-1.5 rounded-lg border border-darkBorder">
                  <span class="block text-[9px] text-gray-500 font-bold">وقف</span>
                  <strong class="text-roseAccent">{{ stock.weeklyRec!.stopLoss }}</strong>
                </div>
              </div>
            </div>

            <!-- Weekly RSI & Top Reason -->
            <div class="space-y-1 pt-0.5 text-[10px] text-gray-400">
              <div *ngIf="stock.indicators.rsiWeekly !== undefined" class="flex justify-between">
                <span>RSI الأسبوعي (1W):</span>
                <strong class="text-gray-200">{{ stock.indicators.rsiWeekly }}</strong>
              </div>
              <p class="leading-snug line-clamp-2" [title]="stock.weeklyRec!.reasons.join(' • ')">
                {{ stock.weeklyRec!.reasons[0] }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== SHORT TERM SECTION ===== -->
      <div *ngIf="activeTab() === 'SHORT_TERM'" class="space-y-4 animate-fade-in">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-1.5 h-6 bg-emerald-500 rounded-full"></div>
          <div>
            <h3 class="text-lg font-black text-white">الأسهم المرشحة للمدى القصير (Swing Trading)</h3>
            <p class="text-xs text-gray-400">تعتمد على المؤشرات الفنية للزخم، المتوسطات المتحركة، والانعكاسات السعرية.</p>
          </div>
        </div>

        <div *ngIf="filteredShortTerm().length === 0" class="glass-card p-8 rounded-2xl text-center text-sm text-gray-400">
          <div class="text-3xl mb-2">📊</div>
          {{ searchTerm() ? 'لا توجد نتائج تطابق البحث' : 'لا توجد فرص تجميع فنية واضحة حالياً' }}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <div *ngFor="let stock of filteredShortTerm()"
               (click)="selectStock(stock)"
               class="glass-card p-5 rounded-2xl hover:border-emerald-500/50 transition-all cursor-pointer group space-y-3 border-t-4"
               [ngClass]="isShortTermBearish(stock.shortTermRec?.action!) ? 'border-t-rose-500' : 'border-t-emerald-500'">
            
            <!-- Header Row -->
            <div class="flex items-start justify-between">
              <div>
                <span class="font-black text-white text-base group-hover:text-emerald-400 transition-colors">
                  {{ stock.quote.symbol }}
                </span>
                <h4 class="text-[10px] text-gray-400 font-semibold truncate max-w-[140px]" [title]="stock.quote.nameAr || stock.quote.nameEn">
                  {{ stock.quote.nameAr || stock.quote.nameEn }}
                </h4>
              </div>
              <span [class]="getShortTermBadgeClass(stock.shortTermRec?.action!)" class="text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap">
                {{ stock.shortTermRec?.badge }}
              </span>
            </div>
            <div>
              <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                    [title]="stock.shariaStatusText || ''"
                    class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
              </span>
            </div>

            <!-- Price & Action -->
            <div class="py-2">
              <div class="flex items-baseline justify-between mb-1">
                <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-[10px] font-normal text-gray-400">ج.م</small></span>
                <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-bold">
                  {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                </span>
              </div>
              <p class="text-[11px] font-bold" [ngClass]="isShortTermBearish(stock.shortTermRec?.action!) ? 'text-rose-400' : 'text-emerald-400'">
                القرار: {{ stock.shortTermRec?.action }}
              </p>
            </div>

            <!-- Targets -->
            <div class="pt-2 border-t border-darkBorder/60 grid grid-cols-2 gap-2 text-xs">
              <div class="bg-darkBg/50 p-2 rounded-lg border border-darkBorder">
                <span class="block text-[9px] text-gray-500 font-bold mb-0.5">الهدف المتوقع</span>
                <strong class="text-cyanAccent">{{ stock.shortTermRec?.targetPrice }}</strong>
              </div>
              <div class="bg-darkBg/50 p-2 rounded-lg border border-darkBorder">
                <span class="block text-[9px] text-gray-500 font-bold mb-0.5">وقف الخسارة</span>
                <strong class="text-roseAccent">{{ stock.shortTermRec?.stopLoss }}</strong>
              </div>
            </div>

            <!-- Reason -->
            <div class="pt-1">
              <p class="text-[10px] text-gray-400 leading-snug line-clamp-2" [title]="stock.shortTermRec?.reason">
                {{ stock.shortTermRec?.reason }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== LONG TERM SECTION ===== -->
      <div *ngIf="activeTab() === 'LONG_TERM'" class="space-y-4 animate-fade-in">
        <div class="flex items-center gap-3 mb-2">
          <div class="w-1.5 h-6 bg-purple-500 rounded-full"></div>
          <div>
            <h3 class="text-lg font-black text-white">الأسهم المرشحة للمدى الطويل (Value Investing)</h3>
            <p class="text-xs text-gray-400">تعتمد على الفجوة بين القيمة العادلة للشركة (Intrinsic Value) وسعرها السوقي الحالي.</p>
          </div>
        </div>

        <div *ngIf="filteredLongTerm().length === 0" class="glass-card p-8 rounded-2xl text-center text-sm text-gray-400">
          <div class="text-3xl mb-2">💎</div>
          {{ searchTerm() ? 'لا توجد نتائج تطابق البحث' : 'السوق مبالغ في تقييمه حالياً - لا توجد فرص شراء واضحة بناءً على الأساسيات' }}
        </div>

        <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <div *ngFor="let stock of filteredLongTerm()"
               (click)="selectStock(stock)"
               class="glass-card p-5 rounded-2xl hover:border-purple-500/50 transition-all cursor-pointer group space-y-3 border-t-4"
               [ngClass]="stock.longTermRec?.action === 'تخفيف مراكز (Reduce)' ? 'border-t-rose-500' : 'border-t-purple-500'">
            
            <!-- Header Row -->
            <div class="flex items-start justify-between">
              <div>
                <span class="font-black text-white text-base group-hover:text-purple-400 transition-colors">
                  {{ stock.quote.symbol }}
                </span>
                <h4 class="text-[10px] text-gray-400 font-semibold truncate max-w-[140px]" [title]="stock.quote.nameAr || stock.quote.nameEn">
                  {{ stock.quote.nameAr || stock.quote.nameEn }}
                </h4>
              </div>
              <span [class]="getLongTermBadgeClass(stock.longTermRec?.action!)" class="text-[10px] font-bold px-2 py-0.5 rounded-md border whitespace-nowrap">
                {{ stock.longTermRec?.badge }}
              </span>
            </div>
            <div>
              <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                    [title]="stock.shariaStatusText || ''"
                    class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
              </span>
            </div>

            <!-- Price & Action -->
            <div class="py-2">
              <div class="flex items-baseline justify-between mb-1">
                <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-[10px] font-normal text-gray-400">ج.م</small></span>
                <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-bold">
                  {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                </span>
              </div>
              <p class="text-[11px] font-bold" [ngClass]="stock.longTermRec?.action === 'تخفيف مراكز (Reduce)' ? 'text-rose-400' : 'text-purple-400'">
                القرار: {{ stock.longTermRec?.action }}
              </p>
            </div>

            <!-- Targets -->
            <div class="pt-2 border-t border-darkBorder/60 grid grid-cols-2 gap-2 text-xs">
              <div class="bg-darkBg/50 p-2 rounded-lg border border-darkBorder">
                <span class="block text-[9px] text-gray-500 font-bold mb-0.5">القيمة العادلة المستهدفة</span>
                <strong class="text-emeraldAccent">{{ stock.longTermRec?.targetPrice }} <small class="text-[9px]">ج.م</small></strong>
              </div>
              <div class="bg-darkBg/50 p-2 rounded-lg border border-darkBorder">
                <span class="block text-[9px] text-gray-500 font-bold mb-0.5">نمو رأس المال</span>
                <strong [class]="stock.fairValueUpsidePercent >= 0 ? 'text-amberAccent' : 'text-roseAccent'">
                  {{ stock.fairValueUpsidePercent >= 0 ? '+' : '' }}{{ stock.fairValueUpsidePercent }}%
                </strong>
              </div>
            </div>

            <!-- Reason -->
            <div class="pt-1">
              <p class="text-[10px] text-gray-400 leading-snug line-clamp-2" [title]="stock.longTermRec?.reason">
                {{ stock.longTermRec?.reason }}
              </p>
            </div>
          </div>
        </div>
      </div>

      <!-- Detail Modal -->
      <app-stock-modal [(visible)]="modalVisible" [stock]="selectedStock"></app-stock-modal>

      <!-- Hidden PDF Template -->
      <!-- Hidden PDF Template: Weekly -->
      <div style="display: none;">
        <div id="pdf-report-weekly" class="text-white p-8 font-sans border" dir="rtl" style="width: 800px; min-height: 1122px; border-radius: 12px; background-color: #0A0F1E; border-color: #0E7490;">
          <div class="text-center mb-8 pb-6 border-b" style="border-color: #1F2937;">
            <div class="inline-flex items-center justify-center gap-2 px-4 py-1 rounded-full text-xs font-bold mb-4" style="background-color: rgba(6, 182, 212, 0.1); border: 1px solid rgba(6, 182, 212, 0.3); color: #22D3EE;">
              تقرير التداول الأسبوعي (1 - 4 أسابيع)
            </div>
            <h1 class="text-3xl font-black mb-2" style="color: #FFFFFF;">أفضل 10 أسهم للتداول الأسبوعي</h1>
            <p class="text-sm" style="color: #9CA3AF;">فرص مبنية على اتجاه وزخم الفاصل الأسبوعي وتدفقات سيولة السهم والقطاع</p>
            <p class="text-xs mt-2" style="color: #6B7280;">تاريخ التقرير: {{ currentDate }}</p>
          </div>
          <div class="space-y-4">
            <div *ngFor="let s of topWeeklyStocks(); let i = index" class="p-4 rounded-xl border" style="background-color: #111827; border-color: #1F2937;">
              <div class="flex items-start justify-between border-b pb-3 mb-3" style="border-color: #374151;">
                <div class="flex items-center gap-3">
                  <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold" style="background-color: rgba(6, 182, 212, 0.1); color: #22D3EE;">{{ i + 1 }}</div>
                  <div>
                    <h3 class="font-bold text-lg">{{ s.quote.symbol }} <span class="text-xs font-normal mr-1" style="color: #9CA3AF;">{{ s.quote.nameAr }}</span></h3>
                    <div class="text-xs font-bold px-2 py-0.5 rounded mt-1 inline-block" style="background-color: rgba(6, 182, 212, 0.1); color: #22D3EE;">{{ s.weeklyRec?.action }} ({{ s.weeklyRec?.score }}/100)</div>
                  </div>
                </div>
                <div class="text-left">
                  <div class="text-xl font-black" style="color: #FFFFFF;">{{ s.quote.currentPrice }} <span class="text-[10px]" style="color: #9CA3AF;">ج.م</span></div>
                  <div class="text-xs font-bold" style="color: #22D3EE;">هدف 1: {{ s.weeklyRec?.target1 }} | هدف 2: {{ s.weeklyRec?.target2 }}</div>
                </div>
              </div>
              <div class="grid grid-cols-4 gap-2 mb-3">
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">نطاق الدخول</span>
                  <strong class="text-xs" style="color: #FFFFFF;">{{ s.weeklyRec?.entryZone?.min }} - {{ s.weeklyRec?.entryZone?.max }}</strong>
                </div>
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">العائد/المخاطرة</span>
                  <strong class="text-xs" style="color: #34D399;">1:{{ s.weeklyRec?.riskRewardRatio }}</strong>
                </div>
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">RSI الأسبوعي</span>
                  <strong class="text-xs" style="color: #FBBF24;">{{ s.indicators.rsiWeekly ?? 'N/A' }}</strong>
                </div>
                <div class="p-2 rounded border" style="background-color: rgba(239, 68, 68, 0.05); border-color: rgba(239, 68, 68, 0.2);">
                  <span class="block text-[9px]" style="color: #EF4444;">وقف الخسارة</span>
                  <strong class="text-xs" style="color: #EF4444;">{{ s.weeklyRec?.stopLoss }} ج.م</strong>
                </div>
              </div>
              <p class="text-xs" style="color: #D1D5DB; line-height: 1.6;"><strong>السبب: </strong>{{ s.weeklyRec?.reasons?.[0] }}</p>
            </div>
          </div>
          <div class="mt-8 pt-4 border-t text-center text-[10px]" style="border-color: #1F2937; color: #6B7280;">
            هذا التقرير تم إنشاؤه آلياً بواسطة EGX Stock Bot. لا يعتبر توصية صريحة بالبيع أو الشراء.
          </div>
        </div>
      </div>

      <!-- Hidden PDF Template: Short Term -->
      <div style="display: none;">
        <div id="pdf-report-short" class="text-white p-8 font-sans border" dir="rtl" style="width: 800px; min-height: 1122px; border-radius: 12px; background-color: #0A0F1E; border-color: #1E3A8A;">
          <!-- Header -->
          <div class="text-center mb-8 pb-6 border-b" style="border-color: #1F2937;">
            <div class="inline-flex items-center justify-center gap-2 px-4 py-1 rounded-full text-xs font-bold mb-4" style="background-color: rgba(16, 185, 129, 0.1); border: 1px solid rgba(16, 185, 129, 0.3); color: #34D399;">
              تقرير التوصيات الاستراتيجية
            </div>
            <h1 class="text-3xl font-black mb-2" style="color: #FFFFFF;">أفضل 10 أسهم للمضاربة (المدى القصير)</h1>
            <p class="text-sm" style="color: #9CA3AF;">فرص تجميع فنية مبنية على الزخم الإيجابي والانعكاسات السعرية</p>
            <p class="text-xs mt-2" style="color: #6B7280;">تاريخ التقرير: {{ currentDate }}</p>
          </div>

          <div class="space-y-4">
            <div *ngFor="let s of topShortTermStocks(); let i = index" class="p-4 rounded-xl border" style="background-color: #111827; border-color: #1F2937;">
              <div class="flex items-start justify-between border-b pb-3 mb-3" style="border-color: #374151;">
                <div class="flex items-center gap-3">
                  <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold" style="background-color: rgba(16, 185, 129, 0.1); color: #34D399;">{{ i + 1 }}</div>
                  <div>
                    <h3 class="font-bold text-lg">{{ s.quote.symbol }} <span class="text-xs font-normal mr-1" style="color: #9CA3AF;">{{ s.quote.nameAr }}</span></h3>
                    <div class="text-xs font-bold px-2 py-0.5 rounded mt-1 inline-block" style="background-color: rgba(16, 185, 129, 0.1); color: #34D399;">{{ s.shortTermRec?.action }}</div>
                  </div>
                </div>
                <div class="text-left">
                  <div class="text-xl font-black" style="color: #FFFFFF;">{{ s.quote.currentPrice }} <span class="text-[10px]" style="color: #9CA3AF;">ج.م</span></div>
                  <div class="text-xs font-bold" style="color: #34D399;">الهدف: {{ s.shortTermRec?.targetPrice }} ج.م</div>
                </div>
              </div>
              <div class="grid grid-cols-4 gap-2 mb-3">
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">RSI الزخم</span>
                  <strong class="text-xs" [style.color]="s.indicators.rsi > 70 ? '#EF4444' : s.indicators.rsi < 30 ? '#34D399' : '#FBBF24'">{{ s.indicators.rsi | number:'1.0-1' }}</strong>
                </div>
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">SMA (20)</span>
                  <strong class="text-xs" [style.color]="s.quote.currentPrice > s.indicators.sma20 ? '#34D399' : '#EF4444'">{{ s.indicators.sma20 | number:'1.2-2' }}</strong>
                </div>
                <div class="p-2 rounded" style="background-color: #1F2937;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">الماكد (MACD)</span>
                  <strong class="text-xs" [style.color]="(s.indicators.macd?.macd || 0) > (s.indicators.macd?.signal || 0) ? '#34D399' : '#EF4444'">
                    {{ (s.indicators.macd?.macd || 0) > (s.indicators.macd?.signal || 0) ? 'إيجابي' : 'سلبي' }}
                  </strong>
                </div>
                <div class="p-2 rounded border" style="background-color: rgba(239, 68, 68, 0.05); border-color: rgba(239, 68, 68, 0.2);">
                  <span class="block text-[9px]" style="color: #EF4444;">وقف الخسارة</span>
                  <strong class="text-xs" style="color: #EF4444;">{{ s.shortTermRec?.stopLoss }} ج.م</strong>
                </div>
              </div>
              <p class="text-xs" style="color: #D1D5DB; line-height: 1.6;"><strong>التحليل: </strong>{{ s.shortTermRec?.reason }}</p>
            </div>
          </div>

          <div class="mt-8 pt-4 border-t text-center text-[10px]" style="border-color: #1F2937; color: #6B7280;">
            هذا التقرير تم إنشاؤه آلياً بواسطة EGX Stock Bot بناءً على التحليل الفني. لا يعتبر توصية صريحة بالبيع أو الشراء.
          </div>
        </div>
      </div>

      <!-- Hidden PDF Template: Long Term -->
      <div style="display: none;">
        <div id="pdf-report-long" class="text-white p-8 font-sans border" dir="rtl" style="width: 800px; min-height: 1122px; border-radius: 12px; background-color: #0A0F1E; border-color: #4C1D95;">
          <!-- Header -->
          <div class="text-center mb-8 pb-6 border-b" style="border-color: #1F2937;">
            <div class="inline-flex items-center justify-center gap-2 px-4 py-1 rounded-full text-xs font-bold mb-4" style="background-color: rgba(139, 92, 246, 0.1); border: 1px solid rgba(139, 92, 246, 0.3); color: #A78BFA;">
              تقرير التوصيات الاستراتيجية
            </div>
            <h1 class="text-3xl font-black mb-2" style="color: #FFFFFF;">أفضل 10 أسهم استثمارية (المدى الطويل)</h1>
            <p class="text-sm" style="color: #9CA3AF;">أسهم تتداول بخصم كبير عن قيمتها العادلة، تمثل فرصاً استثمارية ممتازة بناءً على الأساسيات</p>
            <p class="text-xs mt-2" style="color: #6B7280;">تاريخ التقرير: {{ currentDate }}</p>
          </div>

          <div class="space-y-4">
            <div *ngFor="let s of topLongTermStocks(); let i = index" class="p-4 rounded-xl border" style="background-color: #111827; border-color: #1F2937;">
              <div class="flex items-start justify-between border-b pb-3 mb-3" style="border-color: #374151;">
                <div class="flex items-center gap-3">
                  <div class="w-8 h-8 rounded-full flex items-center justify-center font-bold" style="background-color: rgba(139, 92, 246, 0.1); color: #A78BFA;">{{ i + 1 }}</div>
                  <div>
                    <h3 class="font-bold text-lg">{{ s.quote.symbol }} <span class="text-xs font-normal mr-1" style="color: #9CA3AF;">{{ s.quote.nameAr }}</span></h3>
                    <div class="text-xs font-bold px-2 py-0.5 rounded mt-1 inline-block" style="background-color: rgba(139, 92, 246, 0.1); color: #A78BFA;">{{ s.longTermRec?.action }}</div>
                  </div>
                </div>
                <div class="text-left">
                  <div class="text-xl font-black" style="color: #FFFFFF;">{{ s.quote.currentPrice }} <span class="text-[10px]" style="color: #9CA3AF;">ج.م</span></div>
                  <div class="text-xs font-bold" style="color: #FBBF24;">القيمة العادلة: {{ s.longTermRec?.targetPrice }}</div>
                </div>
              </div>
              <div class="grid grid-cols-4 gap-2 mb-3">
                <div class="p-2 rounded border" style="background-color: #1F2937; border-color: #374151;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">النمو المتوقع (Upside)</span>
                  <strong class="text-sm" style="color: #A78BFA;">+{{ s.fairValueUpsidePercent | number:'1.0-0' }}%</strong>
                </div>
                <div class="p-2 rounded border" style="background-color: #1F2937; border-color: #374151;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">موثوقية القيمة</span>
                  <strong class="text-xs" [style.color]="s.fairValueConfidence === 'HIGH' ? '#34D399' : s.fairValueConfidence === 'MEDIUM' ? '#FBBF24' : '#EF4444'">
                    {{ s.fairValueConfidence === 'HIGH' ? 'عالية' : s.fairValueConfidence === 'MEDIUM' ? 'متوسطة' : 'منخفضة' }}
                  </strong>
                </div>
                <div class="p-2 rounded border" style="background-color: #1F2937; border-color: #374151;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">مكرر الربحية (P/E)</span>
                  <strong class="text-xs" style="color: #FFFFFF;">{{ s.quote.peRatio ? (s.quote.peRatio | number:'1.1-1') : 'غير متوفر' }}</strong>
                </div>
                <div class="p-2 rounded border" style="background-color: #1F2937; border-color: #374151;">
                  <span class="block text-[9px]" style="color: #9CA3AF;">ربحية السهم (EPS)</span>
                  <strong class="text-xs" style="color: #FFFFFF;">{{ (s.quote.peRatio && s.quote.peRatio > 0) ? (s.quote.currentPrice / s.quote.peRatio | number:'1.2-2') : 'غير متوفر' }}</strong>
                </div>
              </div>
              <p class="text-xs" style="color: #D1D5DB; line-height: 1.6;"><strong>التحليل الأساسي: </strong>{{ s.longTermRec?.reason }}</p>
            </div>
          </div>

          <div class="mt-8 pt-4 border-t text-center text-[10px]" style="border-color: #1F2937; color: #6B7280;">
            هذا التقرير تم إنشاؤه آلياً بواسطة EGX Stock Bot بناءً على التحليل الأساسي. لا يعتبر توصية صريحة بالبيع أو الشراء.
          </div>
        </div>
      </div>
    </div>
  `,
  styles: [`
    .animate-fade-in {
      animation: fadeIn 0.3s ease-in-out;
    }
    @keyframes fadeIn {
      from { opacity: 0; transform: translateY(5px); }
      to { opacity: 1; transform: translateY(0); }
    }
  `]
})
export class StrategiesComponent {
  public apiService = inject(StockApiService);
  private cdr = inject(ChangeDetectorRef);
  public modalVisible = false;
  public selectedStock: StockAnalysisResult | null = null;
  public isGeneratingPdf = false;
  public currentDate = new Date().toLocaleDateString('ar-EG', { year: 'numeric', month: 'long', day: 'numeric' });

  public activeTab = signal<StrategyTab>('SHORT_TERM');
  public searchTerm = signal<string>('');

  // Stats Data (all EGX stocks with Sharia tags)
  weeklyBuys = computed(() => {
    return this.apiService.stocks().filter(s => s.weeklyRec && this.isWeeklyBullish(s.weeklyRec.signal));
  });

  shortTermBuys = computed(() => {
    return this.apiService.stocks().filter(s => s.shortTermRec && (s.shortTermRec.action.includes('شراء') || s.shortTermRec.action.includes('تجميع')));
  });

  longTermBuys = computed(() => {
    return this.apiService.stocks().filter(s => s.longTermRec && (s.longTermRec.action === 'استثمار طويل الأجل (Strong Buy)' || s.longTermRec.action === 'تجميع استثماري (Accumulate)'));
  });

  reducingPositions = computed(() => {
    return this.apiService.stocks().filter(s => (s.shortTermRec && this.isShortTermBearish(s.shortTermRec.action)) || (s.longTermRec && s.longTermRec.action === 'تخفيف مراكز (Reduce)'));
  });

  // Filtered Lists for UI
  private matchesSearch(stock: StockAnalysisResult): boolean {
    const term = this.searchTerm().toLowerCase().trim();
    if (!term) return true;
    return stock.quote.symbol.toLowerCase().includes(term) ||
           (stock.quote.nameAr || '').includes(term) ||
           (stock.quote.nameEn || '').toLowerCase().includes(term);
  }

  filteredWeekly = computed(() => {
    const activeStocks = this.apiService.stocks().filter(s => s.weeklyRec);
    const sorted = [...activeStocks].sort((a, b) => (b.weeklyRec!.score ?? 0) - (a.weeklyRec!.score ?? 0));
    return sorted.filter(s => this.matchesSearch(s));
  });

  filteredShortTerm = computed(() => {
    const activeStocks = this.apiService.stocks().filter(s => s.shortTermRec);

    // Sort by action priority (Strong Buy/Buy first, then Watch, then Hold, then Trim/Sell)
    const sorted = [...activeStocks].sort((a, b) => {
      const getScore = (action: string) => {
        if (action.includes('قوي')) return 5;
        if (action.includes('تجميع') || action.includes('شراء')) return 4;
        if (action.includes('ترقب') || action.includes('مراقبة')) return 3;
        if (action.includes('احتفاظ')) return 2;
        return 1;
      };
      return getScore(b.shortTermRec!.action) - getScore(a.shortTermRec!.action);
    });

    return sorted.filter(s => this.matchesSearch(s));
  });

  filteredLongTerm = computed(() => {
    const activeStocks = this.apiService.stocks().filter(s => s.longTermRec);
    // Sort by highest upside
    const sorted = [...activeStocks].sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent);
    return sorted.filter(s => this.matchesSearch(s));
  });

  // Top Stocks For PDF Report
  topWeeklyStocks = computed(() => {
    const activeStocks = this.apiService.stocks().filter(s =>
      s.weeklyRec && this.isWeeklyBullish(s.weeklyRec.signal)
    );
    return [...activeStocks].sort((a, b) => (b.weeklyRec!.score ?? 0) - (a.weeklyRec!.score ?? 0)).slice(0, 10);
  });

  topShortTermStocks = computed(() => {
    // Only return top 10 stocks that have actual BUY/ACCUMULATE actions
    const activeStocks = this.apiService.stocks().filter(s =>
      s.shortTermRec &&
      (s.shortTermRec.action.includes('تجميع') || s.shortTermRec.action.includes('شراء'))
    );
    return [...activeStocks].sort((a, b) => b.quote.changePercent - a.quote.changePercent).slice(0, 10);
  });

  topLongTermStocks = computed(() => {
    const activeStocks = this.apiService.stocks().filter(s =>
      s.longTermRec && s.fairValueUpsidePercent > 10
    );
    return [...activeStocks].sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent).slice(0, 10);
  });

  async downloadReport(type: StrategyTab) {
    this.isGeneratingPdf = true;
    try {
      const targetId =
        type === 'WEEKLY'
          ? 'pdf-report-weekly'
          : type === 'SHORT_TERM'
          ? 'pdf-report-short'
          : 'pdf-report-long';
      const element = document.getElementById(targetId);
      if (!element) return;

      // Temporarily display for rendering
      element.parentElement!.style.display = 'block';

      // IMPORTANT: Wait for browser to reflow the DOM and calculate sizes!
      await new Promise(resolve => setTimeout(resolve, 100));

      const datePart = new Date().toISOString().split('T')[0];
      const fileName =
        type === 'WEEKLY'
          ? `EGX_Weekly_Strategies_${datePart}.pdf`
          : type === 'SHORT_TERM'
          ? `EGX_ShortTerm_Strategies_${datePart}.pdf`
          : `EGX_LongTerm_Strategies_${datePart}.pdf`;

      const opt = {
        margin:       0,
        filename:     fileName,
        image:        { type: 'jpeg' as const, quality: 0.95 },
        html2canvas:  { scale: 1.5, useCORS: true, logging: false },
        jsPDF:        { unit: 'in', format: 'a4', orientation: 'portrait' as const }
      };

      await html2pdf().set(opt).from(element).save();
    } catch (err) {
      console.error('Failed to generate PDF', err);
    } finally {
      const elementWeekly = document.getElementById('pdf-report-weekly');
      if (elementWeekly) elementWeekly.parentElement!.style.display = 'none';

      const elementShort = document.getElementById('pdf-report-short');
      if (elementShort) elementShort.parentElement!.style.display = 'none';

      const elementLong = document.getElementById('pdf-report-long');
      if (elementLong) elementLong.parentElement!.style.display = 'none';

      this.isGeneratingPdf = false;
      this.cdr.detectChanges();
    }
  }

  selectStock(stock: StockAnalysisResult) {
    this.selectedStock = stock;
    this.modalVisible = true;
  }

  isWeeklyBullish(signal: string): boolean {
    return signal === 'BUY' || signal === 'STRONG_BUY';
  }

  isWeeklyBearish(signal: string): boolean {
    return signal === 'TRIM' || signal === 'SELL' || signal === 'STRONG_SELL';
  }

  isShortTermBearish(action: string): boolean {
    if (!action) return false;
    return action.includes('جني') || action.includes('خروج') || action.includes('تخفيف');
  }

  getWeeklyBadgeClass(signal: string): string {
    if (signal === 'STRONG_BUY' || signal === 'BUY') return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/30';
    if (signal === 'TRIM' || signal === 'SELL' || signal === 'STRONG_SELL') return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
    return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
  }

  getShortTermBadgeClass(action: string): string {
    if (action.includes('تجميع') || action.includes('شراء')) return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
    if (this.isShortTermBearish(action)) return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
    if (action.includes('ترقب') || action.includes('مراقبة')) return 'bg-amber-500/20 text-amber-300 border-amber-500/30';
    return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
  }

  getLongTermBadgeClass(action: string): string {
    if (action.includes('استثمار')) return 'bg-purple-500/20 text-purple-300 border-purple-500/30';
    if (action.includes('تجميع')) return 'bg-blue-500/20 text-blue-300 border-blue-500/30';
    if (action.includes('تخفيف')) return 'bg-rose-500/20 text-rose-300 border-rose-500/30';
    return 'bg-gray-500/20 text-gray-300 border-gray-500/30';
  }

  getShariaBadgeLabel(tier?: string, isHalal?: boolean): string {
    if (tier === 'NON_COMPLIANT' || isHalal === false) return '🔴 غير حلال';
    if (tier === 'MARGINAL') return '🟡 حدي';
    return '🟢 حلال';
  }

  getShariaBadgeClass(tier?: string, isHalal?: boolean): string {
    if (tier === 'NON_COMPLIANT' || isHalal === false) {
      return 'bg-rose-500/15 text-rose-300 border-rose-500/30';
    }
    if (tier === 'MARGINAL') {
      return 'bg-amber-500/15 text-amber-300 border-amber-500/30';
    }
    return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
  }
}
