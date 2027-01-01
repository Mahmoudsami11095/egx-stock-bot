import { Component, inject, signal, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, ActivatedRoute } from '@angular/router';
import { FormsModule } from '@angular/forms';
import { StockApiService } from '../../core/services/stock-api.service';
import { StockModalComponent } from '../../shared/components/stock-modal/stock-modal.component';
import { StockAnalysisResult, SignalType, IntradayTrade, TradeStrategy } from '../../core/models/stock.model';

type IntradayFilter = 'ALL' | 'BUY' | 'SELL';
type ActiveTab = 'SIGNALS' | 'OPEN_TRADES' | 'CLOSED_TRADES';

@Component({
  selector: 'app-intraday-trading',
  standalone: true,
  imports: [CommonModule, RouterModule, FormsModule, StockModalComponent],
  template: `
    <div class="space-y-6 pb-12">
      <!-- Page Header Banner -->
      <div class="relative overflow-hidden glass-card rounded-3xl p-6 sm:p-8 border border-orange-400/20">
        <div class="absolute -top-24 -left-24 w-72 h-72 bg-orange-400/15 rounded-full blur-3xl"></div>
        <div class="absolute -bottom-24 -right-24 w-72 h-72 bg-amber-400/10 rounded-full blur-3xl"></div>

        <div class="relative z-10 max-w-3xl space-y-3">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full text-xs font-bold bg-orange-500/10 border border-orange-500/30 text-orange-300">
            <span class="w-2 h-2 rounded-full bg-orange-400 animate-pulse"></span>
            ⚡ تحليل لحظي للزخم وحجم التداول داخل الجلسة
          </div>

          <h2 class="text-2xl sm:text-3xl font-black text-white leading-tight">
            توصيات المضاربة داخل الجلسة
            <span class="text-transparent bg-clip-text bg-gradient-to-r from-orange-400 via-amber-400 to-yellow-300">
              (Intraday Session Trading)
            </span>
          </h2>

          <p class="text-gray-300 text-sm leading-relaxed">
            تحليل آلي لحظي لأفضل فرص المضاربة اليومية — أسهم الشراء السريع وإشارات البيع داخل جلسة التداول مع نقاط الدخول والأهداف ووقف الخسارة.
          </p>
        </div>
      </div>

      <!-- Quick Stats Row -->
      <div class="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-emeraldAccent">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>إشارات شراء مضاربة</span>
            <i class="pi pi-arrow-up text-emeraldAccent text-lg"></i>
          </div>
          <div class="text-2xl font-black text-emeraldAccent">{{ allIntradayBuys().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">جميع أسهم البورصة (مع تصنيف شرعي)</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-roseAccent">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>إشارات بيع / تجنب</span>
            <i class="pi pi-arrow-down text-roseAccent text-lg"></i>
          </div>
          <div class="text-2xl font-black text-roseAccent">{{ allIntradaySells().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">جميع أسهم البورصة (مع تصنيف شرعي)</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-amberAccent">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>الصفقات النشطة المفتوحة</span>
            <i class="pi pi-box text-amberAccent text-lg"></i>
          </div>
          <div class="text-2xl font-black text-amberAccent">{{ apiService.openTrades().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">قيد المتابعة والتحقق</span>
        </div>

        <div class="glass-card p-4 rounded-2xl border-l-4 border-l-cyanAccent">
          <div class="flex items-center justify-between text-gray-400 text-xs font-bold mb-1.5">
            <span>إجمالي الصفقات المغلقة</span>
            <i class="pi pi-check-circle text-cyanAccent text-lg"></i>
          </div>
          <div class="text-2xl font-black text-white">{{ apiService.closedTrades().length }}</div>
          <span class="text-xs text-gray-400 block mt-0.5">في أرشيف الجلسات</span>
        </div>
      </div>

      <!-- Parent Navigation Tabs -->
      <div class="flex items-center gap-2 border-b border-darkBorder/60 pb-1 flex-wrap">
        <button (click)="activeTab.set('SIGNALS')"
                [class]="activeTab() === 'SIGNALS' ? 'text-orange-400 border-b-2 border-orange-500 font-black' : 'text-gray-400 hover:text-white'"
                class="px-4 py-2 text-sm transition-all flex items-center gap-2 pb-3">
          <i class="pi pi-bolt"></i>
          إشارات ومسح الجلسة اللحظي
        </button>
        <button (click)="activeTab.set('OPEN_TRADES')"
                [class]="activeTab() === 'OPEN_TRADES' ? 'text-orange-400 border-b-2 border-orange-500 font-black' : 'text-gray-400 hover:text-white'"
                class="px-4 py-2 text-sm transition-all flex items-center gap-2 pb-3 relative">
          <i class="pi pi-box"></i>
          الصفقات المفتوحة حالياً
          <span *ngIf="apiService.openTrades().length > 0" class="bg-emerald-500 text-black text-[10px] font-black px-1.5 py-0.5 rounded-full">
            {{ apiService.openTrades().length }}
          </span>
        </button>
        <button (click)="activeTab.set('CLOSED_TRADES')"
                [class]="activeTab() === 'CLOSED_TRADES' ? 'text-orange-400 border-b-2 border-orange-500 font-black' : 'text-gray-400 hover:text-white'"
                class="px-4 py-2 text-sm transition-all flex items-center gap-2 pb-3">
          <i class="pi pi-history"></i>
          أرشيف الصفقات المغلقة
        </button>
      </div>

      <!-- ===== TAB 1: LIVE SIGNALS SCAN ===== -->
      <div *ngIf="activeTab() === 'SIGNALS'" class="space-y-6">
        <!-- Filter & Sort Bar -->
        <div class="flex items-center justify-between gap-3 flex-wrap bg-darkCard/40 p-3 rounded-2xl border border-darkBorder/60">
          <div class="flex items-center gap-2 flex-wrap">
            <button (click)="activeFilter.set('ALL')"
                    [class]="activeFilter() === 'ALL' ? 'bg-orange-500 text-black font-black shadow-lg shadow-orange-500/20' : 'bg-darkCard text-gray-300 hover:bg-darkBorder border border-darkBorder'"
                    class="px-4 py-2 rounded-xl text-xs transition-all flex items-center gap-1.5">
              <i class="pi pi-list"></i>
              الكل ({{ allIntradayBuys().length + allIntradaySells().length + allIntradayNeutral().length }})
            </button>
            <button (click)="activeFilter.set('BUY')"
                    [class]="activeFilter() === 'BUY' ? 'bg-emerald-500 text-black font-black shadow-lg shadow-emerald-500/20' : 'bg-darkCard text-gray-300 hover:bg-darkBorder border border-darkBorder'"
                    class="px-4 py-2 rounded-xl text-xs transition-all flex items-center gap-1.5">
              <i class="pi pi-arrow-up"></i>
              🟢 شراء ({{ allIntradayBuys().length }})
            </button>
            <button (click)="activeFilter.set('SELL')"
                    [class]="activeFilter() === 'SELL' ? 'bg-rose-500 text-black font-black shadow-lg shadow-rose-500/20' : 'bg-darkCard text-gray-300 hover:bg-darkBorder border border-darkBorder'"
                    class="px-4 py-2 rounded-xl text-xs transition-all flex items-center gap-1.5">
              <i class="pi pi-arrow-down"></i>
              🔴 بيع ({{ allIntradaySells().length }})
            </button>
          </div>

          <!-- Sort Selector -->
          <div class="flex items-center gap-2 flex-wrap mr-auto">
            <span class="text-xs text-gray-400 font-bold flex items-center gap-1">
              <i class="pi pi-sort-alt text-orange-400"></i>
              ترتيب الفرص:
            </span>
            <div class="flex items-center gap-1 bg-darkBg/90 p-1 rounded-xl border border-darkBorder/60 text-xs">
              <button (click)="sortBy.set('BEST_TA')"
                      [class]="sortBy() === 'BEST_TA' ? 'bg-orange-500 text-black font-black' : 'text-gray-400 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg transition-all"
                      title="الترتيب الأفضل فنياً: العائد للمخاطرة + حجم السيولة + الزخم">
                🏆 الأفضل فنياً
              </button>
              <button (click)="sortBy.set('RISK_REWARD')"
                      [class]="sortBy() === 'RISK_REWARD' ? 'bg-emerald-500 text-black font-black' : 'text-gray-400 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg transition-all"
                      title="أعلى نسبة عائد إلى مخاطرة">
                🎯 العائد/المخاطرة
              </button>
              <button (click)="sortBy.set('VOLUME')"
                      [class]="sortBy() === 'VOLUME' ? 'bg-amber-500 text-black font-black' : 'text-gray-400 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg transition-all"
                      title="أعلى انفجار في حجم التداول مقارنة بالمتوسط">
                🔥 أعلى سيولة
              </button>
              <button (click)="sortBy.set('POTENTIAL_GAIN')"
                      [class]="sortBy() === 'POTENTIAL_GAIN' ? 'bg-cyan-500 text-black font-black' : 'text-gray-400 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg transition-all"
                      title="أعلى نسبة ربح متوقع للهدف">
                📈 أعلى هدف %
              </button>
              <button (click)="sortBy.set('PRICE_CHANGE')"
                      [class]="sortBy() === 'PRICE_CHANGE' ? 'bg-purple-500 text-black font-black' : 'text-gray-400 hover:text-white'"
                      class="px-2.5 py-1 rounded-lg transition-all"
                      title="أعلى صعود لحظي خلال الجلسة">
                ⚡ نسبة التغير
              </button>
            </div>

            <!-- Search -->
            <div class="relative min-w-[140px] max-w-xs">
              <i class="pi pi-search absolute right-3 top-1/2 -translate-y-1/2 text-gray-500 text-xs"></i>
              <input type="text" [ngModel]="searchTerm()" (ngModelChange)="searchTerm.set($event)"
                     placeholder="بحث باسم أو رمز..."
                     class="w-full bg-darkBg/90 border border-darkBorder rounded-xl py-1.5 pr-8 pl-3 text-xs text-white placeholder:text-gray-500 focus:outline-none focus:border-orange-400/50 transition-colors" />
            </div>
          </div>
        </div>

        <!-- ===== BUY SECTION ===== -->
        <div *ngIf="activeFilter() === 'ALL' || activeFilter() === 'BUY'" class="space-y-4">
          <h3 class="text-lg font-black text-white flex flex-wrap items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-emeraldAccent"></span>
            ↑ 🟢 أفضل أسهم للمضاربة الشراء داخل الجلسة
            <span class="text-xs text-gray-400 font-normal">({{ filteredBuys().length }} سهم)</span>
          </h3>

          <div *ngIf="filteredBuys().length === 0" class="glass-card p-8 rounded-2xl text-center text-sm text-gray-400">
            <div class="text-3xl mb-2">📊</div>
            {{ searchTerm() ? 'لا توجد نتائج تطابق البحث' : 'لا توجد فرص مضاربة شراء قوية في الجلسة الحالية - انتظر تكون الزخم' }}
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            <div *ngFor="let stock of filteredBuys()"
                 (click)="selectStock(stock)"
                 class="glass-card p-5 rounded-2xl hover:border-emeraldAccent/50 transition-all cursor-pointer group space-y-3 border-l-4 border-l-emeraldAccent">
              <!-- Header Row -->
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <span class="font-black text-white text-base group-hover:text-emeraldAccent transition-colors">
                    {{ stock.quote.symbol }}
                  </span>
                  <!-- Risk Reward Badge -->
                  <span *ngIf="getRiskRewardRatio(stock) > 1"
                        [class]="getRiskRewardRatio(stock) >= 2.5 ? 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30' : 'bg-cyan-500/15 text-cyan-300 border-cyan-500/20'"
                        class="text-[10px] font-extrabold px-2 py-0.5 rounded-full border">
                    🎯 R:R {{ getRiskRewardRatio(stock) }}:1
                  </span>
                </div>
                <span [class]="getIntradaySignalBadgeClass(stock.intradaySignal!)" class="text-xs font-bold px-2.5 py-0.5 rounded-full border flex items-center gap-1">
                  <i class="pi pi-pencil text-[10px]"></i>
                  {{ getIntradaySignalLabel(stock.intradaySignal!) }}
                </span>
              </div>
              <div>
                <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                      [title]="stock.shariaStatusText || ''"
                      class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                  {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
                </span>
              </div>

              <!-- Name & Price -->
              <div>
                <h4 class="text-xs text-gray-300 font-semibold truncate">{{ stock.quote.nameAr || stock.quote.nameEn }}</h4>
                <div class="flex items-baseline justify-between mt-2">
                  <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-xs font-normal">ج.م</small></span>
                  <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-bold">
                    {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                  </span>
                </div>
              </div>

              <!-- Targets and Stops -->
              <div class="pt-2 border-t border-darkBorder/60 space-y-1.5 text-[10px] text-gray-400">
                <div class="flex justify-between items-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <span>دخول: <strong class="text-emeraldAccent text-xs">{{ stock.intradayEntry }}</strong></span>
                  <span>وقف: <strong class="text-roseAccent text-xs">{{ stock.intradayStopLoss }}</strong> <span class="text-rose-400/80">({{ getPercentage(stock.intradayEntry, stock.intradayStopLoss) }}%)</span></span>
                </div>
                <div class="grid grid-cols-3 gap-1 text-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <div><span class="block text-cyan-400/80">هدف 1</span><strong class="text-cyan-400">{{ stock.intradayTp1 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp1) }}%)</span></div>
                  <div class="border-x border-darkBorder/40"><span class="block text-cyan-400/80">هدف 2</span><strong class="text-cyan-400">{{ stock.intradayTp2 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp2) }}%)</span></div>
                  <div><span class="block text-cyan-400/80">هدف 3</span><strong class="text-cyan-400">{{ stock.intradayTp3 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp3) }}%)</span></div>
                </div>
              </div>

              <!-- Volume & Sector Liquidity Info -->
              <div class="flex flex-wrap items-center justify-between gap-1 text-[10px] text-gray-400 pt-1">
                <span>حجم التداول: <strong class="text-gray-200">{{ formatVolume(stock.quote.volume) }}</strong></span>
                <span [class]="(stock.intradayRvol ?? stock.indicators.volumeRatio) >= 1.5 ? 'text-orange-400 font-bold' : ''">
                  {{ stock.intradayRvol ?? stock.indicators.volumeRatio }}x الوتيرة
                  <span *ngIf="(stock.intradayRvol ?? stock.indicators.volumeRatio) >= 1.5">🔥</span>
                </span>
              </div>
              <div *ngIf="stock.pillarBreakdown?.sectorLiquidity?.score !== null && stock.pillarBreakdown?.sectorLiquidity?.score !== undefined" class="flex items-center justify-between text-[10px] text-gray-400">
                <span>سيولة القطاع:</span>
                <span [class]="stock.pillarBreakdown!.sectorLiquidity!.score! >= 20 ? 'text-emerald-400 font-bold' : stock.pillarBreakdown!.sectorLiquidity!.score! <= -20 ? 'text-rose-400 font-bold' : 'text-amber-300 font-bold'">
                  {{ stock.pillarBreakdown!.sectorLiquidity!.score! > 0 ? '+' : '' }}{{ stock.pillarBreakdown!.sectorLiquidity!.score }}
                </span>
              </div>

              <!-- Reasons -->
              <div *ngIf="stock.intradayReasons && stock.intradayReasons.length > 0" class="space-y-1">
                <div *ngFor="let reason of stock.intradayReasons; let i = index" class="text-[10px] text-gray-400 truncate">
                  <span class="text-orange-400">⚡</span> {{ reason }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ===== SELL SECTION ===== -->
        <div *ngIf="activeFilter() === 'ALL' || activeFilter() === 'SELL'" class="space-y-4">
          <h3 class="text-lg font-black text-white flex flex-wrap items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-roseAccent"></span>
            🔴 أسهم للمضاربة البيع / تجنب داخل الجلسة
            <span class="text-xs text-gray-400 font-normal">({{ filteredSells().length }} سهم)</span>
          </h3>

          <div *ngIf="filteredSells().length === 0" class="glass-card p-8 rounded-2xl text-center text-sm text-gray-400">
            <div class="text-3xl mb-2">✅</div>
            {{ searchTerm() ? 'لا توجد نتائج تطابق البحث' : 'لا توجد إشارات بيع قوية في الجلسة الحالية - السوق في وضع صاعد' }}
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            <div *ngFor="let stock of filteredSells()"
                 (click)="selectStock(stock)"
                 class="glass-card p-5 rounded-2xl hover:border-rose-400/50 transition-all cursor-pointer group space-y-3 border-l-4 border-l-roseAccent">
              <!-- Header Row -->
              <div class="flex items-center justify-between">
                <div class="flex items-center gap-2">
                  <span class="font-black text-white text-base group-hover:text-rose-400 transition-colors">
                    {{ stock.quote.symbol }}
                  </span>
                  <!-- Risk Reward Badge -->
                  <span *ngIf="getRiskRewardRatio(stock) > 1"
                        class="bg-rose-500/15 text-rose-300 border-rose-500/20 text-[10px] font-extrabold px-2 py-0.5 rounded-full border">
                    🎯 R:R {{ getRiskRewardRatio(stock) }}:1
                  </span>
                </div>
                <span [class]="getIntradaySignalBadgeClass(stock.intradaySignal!)" class="text-xs font-bold px-2.5 py-0.5 rounded-full border flex items-center gap-1">
                  {{ getIntradaySignalLabel(stock.intradaySignal!) }}
                </span>
              </div>
              <div>
                <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                      [title]="stock.shariaStatusText || ''"
                      class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                  {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
                </span>
              </div>

              <!-- Name & Price -->
              <div>
                <h4 class="text-xs text-gray-300 font-semibold truncate">{{ stock.quote.nameAr || stock.quote.nameEn }}</h4>
                <div class="flex items-baseline justify-between mt-2">
                  <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-xs font-normal">ج.م</small></span>
                  <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-bold">
                    {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                  </span>
                </div>
              </div>

              <!-- Targets and Stops -->
              <div class="pt-2 border-t border-darkBorder/60 space-y-1.5 text-[10px] text-gray-400">
                <div class="flex justify-between items-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <span>دخول: <strong class="text-roseAccent text-xs">{{ stock.intradayEntry }}</strong></span>
                  <span>وقف: <strong class="text-emeraldAccent text-xs">{{ stock.intradayStopLoss }}</strong> <span class="text-emerald-400/80">({{ getPercentage(stock.intradayEntry, stock.intradayStopLoss) }}%)</span></span>
                </div>
                <div class="grid grid-cols-3 gap-1 text-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <div><span class="block text-cyan-400/80">هدف 1</span><strong class="text-cyan-400">{{ stock.intradayTp1 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp1) }}%)</span></div>
                  <div class="border-x border-darkBorder/40"><span class="block text-cyan-400/80">هدف 2</span><strong class="text-cyan-400">{{ stock.intradayTp2 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp2) }}%)</span></div>
                  <div><span class="block text-cyan-400/80">هدف 3</span><strong class="text-cyan-400">{{ stock.intradayTp3 || '-' }}</strong> <span class="block opacity-80">({{ getPercentage(stock.intradayEntry, stock.intradayTp3) }}%)</span></div>
                </div>
              </div>

              <!-- Volume & Sector Liquidity Info -->
              <div class="flex flex-wrap items-center justify-between gap-1 text-[10px] text-gray-400 pt-1">
                <span>حجم التداول: <strong class="text-gray-200">{{ formatVolume(stock.quote.volume) }}</strong></span>
                <span [class]="(stock.intradayRvol ?? stock.indicators.volumeRatio) >= 1.5 ? 'text-orange-400 font-bold' : ''">
                  {{ stock.intradayRvol ?? stock.indicators.volumeRatio }}x الوتيرة
                  <span *ngIf="(stock.intradayRvol ?? stock.indicators.volumeRatio) >= 1.5">🔥</span>
                </span>
              </div>
              <div *ngIf="stock.pillarBreakdown?.sectorLiquidity?.score !== null && stock.pillarBreakdown?.sectorLiquidity?.score !== undefined" class="flex items-center justify-between text-[10px] text-gray-400">
                <span>سيولة القطاع:</span>
                <span [class]="stock.pillarBreakdown!.sectorLiquidity!.score! >= 20 ? 'text-emerald-400 font-bold' : stock.pillarBreakdown!.sectorLiquidity!.score! <= -20 ? 'text-rose-400 font-bold' : 'text-amber-300 font-bold'">
                  {{ stock.pillarBreakdown!.sectorLiquidity!.score! > 0 ? '+' : '' }}{{ stock.pillarBreakdown!.sectorLiquidity!.score }}
                </span>
              </div>

              <!-- Reasons -->
              <div *ngIf="stock.intradayReasons && stock.intradayReasons.length > 0" class="space-y-1">
                <div *ngFor="let reason of stock.intradayReasons; let i = index" class="text-[10px] text-gray-400 truncate">
                  <span class="text-rose-400">⚠️</span> {{ reason }}
                </div>
              </div>
            </div>
          </div>
        </div>

        <!-- ===== NEUTRAL SECTION (only shown when filter is ALL) ===== -->
        <div *ngIf="activeFilter() === 'ALL' && filteredNeutral().length > 0" class="space-y-4">
          <h3 class="text-lg font-black text-white flex flex-wrap items-center gap-2">
            <span class="w-3 h-3 rounded-full bg-amberAccent"></span>
            🟡 أسهم محايدة — انتظر تكون الزخم
            <span class="text-xs text-gray-400 font-normal">({{ filteredNeutral().length }} سهم)</span>
          </h3>

          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
            <div *ngFor="let stock of filteredNeutral()"
                 (click)="selectStock(stock)"
                 class="glass-card p-5 rounded-2xl hover:border-amber-400/50 transition-all cursor-pointer group space-y-3 border-l-4 border-l-amberAccent opacity-80 hover:opacity-100">
              <div class="flex items-center justify-between">
                <span class="font-black text-white text-base group-hover:text-amber-400 transition-colors">
                  {{ stock.quote.symbol }}
                </span>
                <span class="bg-amber-500/15 text-amber-300 border-amber-500/20 text-xs font-bold px-2.5 py-0.5 rounded-full border">
                  🟡 محايد
                </span>
              </div>
              <div>
                <span [class]="getShariaBadgeClass(stock.shariaTier, stock.shariaInfo?.isHalal)"
                      [title]="stock.shariaStatusText || ''"
                      class="text-[10px] font-bold px-2 py-0.5 rounded-full border inline-flex items-center gap-1">
                  {{ getShariaBadgeLabel(stock.shariaTier, stock.shariaInfo?.isHalal) }}
                </span>
              </div>

              <div>
                <h4 class="text-xs text-gray-300 font-semibold truncate">{{ stock.quote.nameAr || stock.quote.nameEn }}</h4>
                <div class="flex items-baseline justify-between mt-2">
                  <span class="text-xl font-black text-white">{{ stock.quote.currentPrice }} <small class="text-xs font-normal">ج.م</small></span>
                  <span [class]="stock.quote.changePercent >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-xs font-bold">
                    {{ stock.quote.changePercent >= 0 ? '+' : '' }}{{ stock.quote.changePercent }}%
                  </span>
                </div>
              </div>

              <!-- Targets and Stops -->
              <div class="pt-2 border-t border-darkBorder/60 space-y-1.5 text-[10px] text-gray-400">
                <div class="flex justify-between items-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <span>دخول: <strong class="text-amberAccent text-xs">{{ stock.intradayEntry || '-' }}</strong></span>
                  <span>وقف: <strong class="text-roseAccent text-xs">{{ stock.intradayStopLoss || '-' }}</strong></span>
                </div>
                <div class="grid grid-cols-3 gap-1 text-center bg-darkCard/50 p-1.5 rounded-lg border border-darkBorder/40">
                  <div><span class="block text-cyan-400/80">هدف 1</span><strong class="text-cyan-400">{{ stock.intradayTp1 || '-' }}</strong></div>
                  <div class="border-x border-darkBorder/40"><span class="block text-cyan-400/80">هدف 2</span><strong class="text-cyan-400">{{ stock.intradayTp2 || '-' }}</strong></div>
                  <div><span class="block text-cyan-400/80">هدف 3</span><strong class="text-cyan-400">{{ stock.intradayTp3 || '-' }}</strong></div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== TAB 2: OPEN TRADES ACTIVE TRACKING ===== -->
      <div *ngIf="activeTab() === 'OPEN_TRADES'" class="space-y-4">
        <div class="flex flex-wrap items-center justify-between gap-3">
          <h3 class="text-lg font-black text-white flex flex-wrap items-center gap-2">
            <span [class]="isEgxMarketOpenNow() ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'" class="w-3 h-3 rounded-full shrink-0"></span>
            💼 الصفقات المفتوحة حالياً (إغلاق تلقائي كامل عند TP1 أو SL)
            <span class="text-xs text-gray-400 font-normal">({{ filteredOpenTrades().length }} / {{ apiService.openTrades().length }} صفقة نشطة)</span>
          </h3>
          <span [class]="isEgxMarketOpenNow() ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-amber-500/15 text-amber-300 border-amber-500/30'"
                class="text-[11px] font-bold px-2.5 py-0.5 rounded-full border">
            {{ isEgxMarketOpenNow() ? '🟢 الجلسة نشطة (10:00–14:30 القاهرة)' : '⏸️ السوق مغلق حالياً — يفتح الأحد–الخميس 10:00 ص القاهرة' }}
          </span>
        </div>

        <!-- Strategy Filter Pills -->
        <div class="flex items-center gap-2 flex-wrap bg-darkCard/40 p-2.5 rounded-2xl border border-darkBorder/60">
          <button (click)="tradeStrategyFilter.set('ALL')"
                  [class]="tradeStrategyFilter() === 'ALL' ? 'bg-white text-black font-black' : 'bg-darkCard text-gray-300 hover:bg-darkBorder border border-darkBorder'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            الكل ({{ apiService.openTrades().length }})
          </button>
          <button (click)="tradeStrategyFilter.set('SWING')"
                  [class]="tradeStrategyFilter() === 'SWING' ? 'bg-emerald-500 text-black font-black' : 'bg-darkCard text-emerald-300 hover:bg-darkBorder border border-emerald-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            ⭐ توصيات رئيسية ({{ countTradesByStrategy(apiService.openTrades(), 'SWING') }})
          </button>
          <button (click)="tradeStrategyFilter.set('WEEKLY')"
                  [class]="tradeStrategyFilter() === 'WEEKLY' ? 'bg-cyan-400 text-black font-black' : 'bg-darkCard text-cyan-300 hover:bg-darkBorder border border-cyan-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            📅 أسبوعي ({{ countTradesByStrategy(apiService.openTrades(), 'WEEKLY') }})
          </button>
          <button (click)="tradeStrategyFilter.set('INTRADAY')"
                  [class]="tradeStrategyFilter() === 'INTRADAY' ? 'bg-orange-400 text-black font-black' : 'bg-darkCard text-orange-300 hover:bg-darkBorder border border-orange-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            ⚡ لحظي ({{ countTradesByStrategy(apiService.openTrades(), 'INTRADAY') }})
          </button>
        </div>

        <div *ngIf="filteredOpenTrades().length === 0" class="glass-card p-12 rounded-3xl text-center text-sm text-gray-400">
          <div class="text-4xl mb-3">💼</div>
          <p class="font-bold text-white text-base mb-1">لا توجد صفقات مفتوحة ضمن هذا التصنيف حالياً</p>
          <p *ngIf="isEgxMarketOpenNow()" class="text-xs text-gray-400">يتم فتح الصفقات تلقائياً فور ظهور توصية شراء (رئيسية أو أسبوعية أو لحظية)، وتُغلق بالكامل تلقائياً عند لمس TP1 أو SL.</p>
          <p *ngIf="!isEgxMarketOpenNow()" class="text-xs text-amber-300/90">السوق المصري مغلق حالياً — يتم فتح الصفقات الجديدة خلال أوقات التداول (الأحد–الخميس 10:00 ص حتى 2:30 م بتوقيت القاهرة)، وتبقى الصفقات المفتوحة نشطة عبر الجلسات حتى لمس TP1 أو SL.</p>
        </div>

        <div *ngIf="filteredOpenTrades().length > 0" class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
          <div *ngFor="let trade of filteredOpenTrades()"
               (click)="selectStockBySymbol(trade.symbol)"
               class="glass-card p-5 rounded-2xl hover:border-emerald-500/50 transition-all cursor-pointer group space-y-4 border-l-4"
               [ngClass]="getTradeStrategy(trade) === 'SWING' ? 'border-l-emerald-500' : (getTradeStrategy(trade) === 'WEEKLY' ? 'border-l-cyan-400' : 'border-l-orange-400')">
            <!-- Header -->
            <div class="flex items-start justify-between gap-2">
              <div>
                <span class="font-black text-white text-base group-hover:text-emerald-400 transition-colors">
                  {{ trade.symbol }}
                </span>
                <span class="text-[10px] text-gray-400 block mt-0.5">بدأت: {{ formatDate(trade.entryTime) }}</span>
              </div>
              <div class="flex flex-col items-end gap-1">
                <span [class]="getStrategyBadgeClass(getTradeStrategy(trade))" class="text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap">
                  {{ getStrategyLabel(getTradeStrategy(trade)) }}
                </span>
                <span [class]="getShariaBadgeClass(getTradeShariaTier(trade), trade.isHalal)"
                      [title]="trade.shariaStatusText || ''"
                      class="text-[10px] font-bold px-2 py-0.5 rounded-full border whitespace-nowrap">
                  {{ getShariaBadgeLabel(getTradeShariaTier(trade), trade.isHalal) }}
                </span>
                <span *ngIf="trade.tp1Hit" class="bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 text-[10px] font-bold px-2 py-0.5 rounded-full">
                  ✅ TP1 محقق — الوقف عند التعادل
                </span>
              </div>
            </div>

            <!-- Prices and Live P&L -->
            <div class="grid grid-cols-2 gap-2 bg-darkCard/50 p-3 rounded-xl border border-darkBorder/40">
              <div>
                <span class="text-[10px] text-gray-400 block">سعر الدخول</span>
                <strong class="text-white text-base font-black">{{ trade.entryPrice }} <small class="text-[10px] font-normal">ج.م</small></strong>
              </div>
              <div class="text-left">
                <span class="text-[10px] text-gray-400 block">السعر الحالي</span>
                <strong class="text-white text-base font-black">{{ getLivePriceForSymbol(trade.symbol) || trade.entryPrice }} <small class="text-[10px] font-normal">ج.م</small></strong>
              </div>
              <div class="col-span-2 pt-2 border-t border-darkBorder/40 flex items-center justify-between">
                <span class="text-[10px] text-gray-400 font-bold">الربح / الخسارة اللحظية:</span>
                <span [class]="getLivePnlForOpenTrade(trade) >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'" class="text-sm font-black">
                  {{ getLivePnlForOpenTrade(trade) >= 0 ? '▲ +' : '▼ ' }}{{ getLivePnlForOpenTrade(trade) }}%
                </span>
              </div>
            </div>

            <!-- Targets / Stop loss detail -->
            <div class="space-y-2">
              <div class="grid grid-cols-2 gap-1.5 text-[10px] text-gray-400 bg-darkCard/50 p-2 rounded-lg border border-darkBorder/40">
                <div>
                  <span class="block text-emerald-400/90 font-bold">{{ trade.tp1Hit ? 'الهدف التالي (TP2)' : 'هدف الإغلاق (TP1)' }}</span>
                  <strong class="text-emerald-400 text-xs">{{ trade.tp1Hit ? trade.targetPrice : (trade.tp1 || trade.targetPrice) }}</strong>
                  <span class="opacity-80 mr-1">(+{{ getPercentage(trade.entryPrice, trade.tp1Hit ? trade.targetPrice : (trade.tp1 || trade.targetPrice)) }}%)</span>
                </div>
                <div class="text-left">
                  <span class="block text-rose-400/90 font-bold">وقف الخسارة (SL)</span>
                  <strong class="text-rose-400 text-xs">{{ trade.stopLossPrice }}</strong>
                  <span class="opacity-80 mr-1">({{ getPercentage(trade.entryPrice, trade.stopLossPrice) }}%)</span>
                </div>
              </div>
              <div *ngIf="trade.tp2 || trade.tp3" class="grid grid-cols-2 gap-1 text-[10px] text-center bg-darkCard/30 p-1.5 rounded-lg border border-darkBorder/30">
                <div><span class="block text-gray-500">هدف 2 (مرجعي)</span><strong class="text-cyan-400/80">{{ trade.tp2 || '-' }}</strong></div>
                <div class="border-r border-darkBorder/40"><span class="block text-gray-500">هدف 3 (مرجعي)</span><strong class="text-cyan-400/80">{{ trade.tp3 || '-' }}</strong></div>
              </div>
              
              <!-- ProgressBar visual guide -->
              <div class="w-full bg-darkCard/80 h-2 rounded-full overflow-hidden flex relative mt-2">
                <div class="bg-rose-500/60 h-full" style="width: 33%"></div>
                <div class="bg-darkBorder h-full" style="width: 34%"></div>
                <div class="bg-emerald-500/60 h-full" style="width: 33%"></div>
                <!-- Current Price Marker -->
                <div class="absolute w-1.5 h-3 bg-white top-1/2 -translate-y-1/2 rounded-full shadow"
                     [style.right.%]="getProgressBarPercentage(trade)"></div>
              </div>
            </div>

            <!-- Live Indicators context -->
            <div class="flex items-center justify-between text-[10px] text-gray-400 border-t border-darkBorder/40 pt-2">
              <span>التغير اليومي: <strong [class]="(getLiveChangePercentForSymbol(trade.symbol) || 0) >= 0 ? 'text-emeraldAccent' : 'text-roseAccent'">{{ (getLiveChangePercentForSymbol(trade.symbol) || 0) >= 0 ? '+' : '' }}{{ getLiveChangePercentForSymbol(trade.symbol) }}%</strong></span>
              <span class="text-gray-300">عرض التفاصيل ←</span>
            </div>
          </div>
        </div>
      </div>

      <!-- ===== TAB 3: CLOSED TRADES HISTORICAL ARCHIVE ===== -->
      <div *ngIf="activeTab() === 'CLOSED_TRADES'" class="space-y-4">
        <h3 class="text-lg font-black text-white flex flex-wrap items-center gap-2">
          <span class="w-3 h-3 rounded-full bg-gray-500"></span>
          📁 أرشيف وسجل الصفقات المنتهية والمغلقة
          <span class="text-xs text-gray-400 font-normal">({{ filteredClosedTrades().length }} / {{ apiService.closedTrades().length }} صفقة مغلقة)</span>
        </h3>

        <!-- Strategy Filter Pills -->
        <div class="flex items-center gap-2 flex-wrap bg-darkCard/40 p-2.5 rounded-2xl border border-darkBorder/60">
          <button (click)="tradeStrategyFilter.set('ALL')"
                  [class]="tradeStrategyFilter() === 'ALL' ? 'bg-white text-black font-black' : 'bg-darkCard text-gray-300 hover:bg-darkBorder border border-darkBorder'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            الكل ({{ apiService.closedTrades().length }})
          </button>
          <button (click)="tradeStrategyFilter.set('SWING')"
                  [class]="tradeStrategyFilter() === 'SWING' ? 'bg-emerald-500 text-black font-black' : 'bg-darkCard text-emerald-300 hover:bg-darkBorder border border-emerald-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            ⭐ توصيات رئيسية ({{ countTradesByStrategy(apiService.closedTrades(), 'SWING') }})
          </button>
          <button (click)="tradeStrategyFilter.set('WEEKLY')"
                  [class]="tradeStrategyFilter() === 'WEEKLY' ? 'bg-cyan-400 text-black font-black' : 'bg-darkCard text-cyan-300 hover:bg-darkBorder border border-cyan-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            📅 أسبوعي ({{ countTradesByStrategy(apiService.closedTrades(), 'WEEKLY') }})
          </button>
          <button (click)="tradeStrategyFilter.set('INTRADAY')"
                  [class]="tradeStrategyFilter() === 'INTRADAY' ? 'bg-orange-400 text-black font-black' : 'bg-darkCard text-orange-300 hover:bg-darkBorder border border-orange-500/20'"
                  class="px-3.5 py-1.5 rounded-xl text-xs transition-all">
            ⚡ لحظي ({{ countTradesByStrategy(apiService.closedTrades(), 'INTRADAY') }})
          </button>
        </div>

        <div *ngIf="filteredClosedTrades().length === 0" class="glass-card p-12 rounded-3xl text-center text-sm text-gray-400">
          <div class="text-4xl mb-3">📁</div>
          <p class="font-bold text-white text-base mb-1">لا توجد صفقات منتهية ضمن هذا التصنيف</p>
          <p class="text-xs text-gray-400">سيتم حفظ تاريخ الصفقات هنا تلقائياً فور تحقيق الهدف الأول (TP1) أو تفعيل وقف الخسارة (SL).</p>
        </div>

        <div *ngIf="filteredClosedTrades().length > 0" class="overflow-x-auto glass-card rounded-2xl border border-darkBorder/60">
          <table class="w-full text-right text-sm">
            <thead>
              <tr class="bg-darkCard text-gray-400 border-b border-darkBorder">
                <th class="p-4 font-black">السهم</th>
                <th class="p-4 font-black">نوع التوصية</th>
                <th class="p-4 font-black">الحالة والنتيجة</th>
                <th class="p-4 font-black">سعر الدخول</th>
                <th class="p-4 font-black">سعر الإغلاق</th>
                <th class="p-4 font-black">الربح / الخسارة</th>
                <th class="p-4 font-black">تاريخ الدخول</th>
                <th class="p-4 font-black">تاريخ الإغلاق</th>
              </tr>
            </thead>
            <tbody>
              <tr *ngFor="let trade of filteredClosedTrades()" class="border-b border-darkBorder/40 hover:bg-darkCard/25 transition-colors">
                <td class="p-4 font-black text-white">
                  <div class="flex flex-col gap-1">
                    <span>{{ trade.symbol }}</span>
                    <span [class]="getShariaBadgeClass(getTradeShariaTier(trade), trade.isHalal)"
                          [title]="trade.shariaStatusText || ''"
                          class="text-[10px] font-bold px-2 py-0.5 rounded-full border w-fit whitespace-nowrap">
                      {{ getShariaBadgeLabel(getTradeShariaTier(trade), trade.isHalal) }}
                    </span>
                  </div>
                </td>
                <td class="p-4">
                  <span [class]="getStrategyBadgeClass(getTradeStrategy(trade))" class="text-[11px] font-bold px-2.5 py-1 rounded-full border whitespace-nowrap">
                    {{ getStrategyLabel(getTradeStrategy(trade)) }}
                  </span>
                </td>
                <td class="p-4">
                  <span [class]="trade.status === 'CLOSED_TARGET_HIT' ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' : (trade.status === 'CLOSED_EOD' ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20' : (trade.tp1Hit && (trade.pnlPercentage || 0) >= 0 ? 'bg-cyan-500/10 text-cyan-300 border-cyan-500/20' : 'bg-rose-500/10 text-rose-400 border-rose-500/20'))"
                        class="text-xs font-bold px-2.5 py-1 rounded-full border whitespace-nowrap">
                    {{ trade.status === 'CLOSED_TARGET_HIT' ? (trade.tp1Hit ? '🎯 تحقيق TP2' : '🎯 تحقيق TP1') : (trade.status === 'CLOSED_EOD' ? '🏁 إغلاق الجلسة' : (trade.tp1Hit && (trade.pnlPercentage || 0) >= 0 ? '🛡️ تعادل بعد TP1' : '🚨 وقف خسارة')) }}
                  </span>
                </td>
                <td class="p-4 text-gray-300 font-bold">{{ trade.entryPrice }} ج.م</td>
                <td class="p-4 text-white font-bold">{{ trade.closePrice || '-' }} ج.م</td>
                <td class="p-4">
                  <span [class]="(trade.pnlPercentage || 0) >= 0 ? 'text-emerald-400 font-black' : 'text-rose-400 font-black'">
                    {{ (trade.pnlPercentage || 0) >= 0 ? '+' : '' }}{{ trade.pnlPercentage }}%
                  </span>
                </td>
                <td class="p-4 text-gray-400 text-xs">{{ formatDate(trade.entryTime) }}</td>
                <td class="p-4 text-gray-400 text-xs">{{ formatDate(trade.closeTime || '') }}</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <!-- Disclaimer -->
      <div class="glass-card p-4 rounded-2xl text-xs text-gray-400 border border-amber-500/20 bg-amber-500/5 flex items-start gap-3">
        <i class="pi pi-exclamation-triangle text-amberAccent text-lg mt-0.5 shrink-0"></i>
        <div class="space-y-1 min-w-0 flex-1 break-words">
          <p class="font-bold text-amber-300">⚠️ تحذير هام — المضاربة اليومية عالية المخاطر</p>
          <p>توصيات المضاربة داخل الجلسة (Intraday/Scalping) مبنية على تحليل فني آلي لحظي. المضاربة اليومية تتطلب خبرة متقدمة وإدارة مخاطر صارمة. التزم بوقف الخسارة ولا تبيت بمراكز المضاربة. هذه ليست نصيحة مالية — استشر مستشارك المالي المعتمد.</p>
        </div>
      </div>

      <!-- Detail Modal -->
      <app-stock-modal [(visible)]="modalVisible" [stock]="selectedStock"></app-stock-modal>
    </div>
  `
})
export class IntradayTradingComponent {
  public apiService = inject(StockApiService);
  private route = inject(ActivatedRoute);
  public modalVisible = false;
  public selectedStock: StockAnalysisResult | null = null;

  public activeTab = signal<ActiveTab>('SIGNALS');
  public activeFilter = signal<IntradayFilter>('ALL');
  public tradeStrategyFilter = signal<'ALL' | TradeStrategy>('ALL');
  public searchTerm = signal<string>('');
  public sortBy = signal<'BEST_TA' | 'RISK_REWARD' | 'VOLUME' | 'POTENTIAL_GAIN' | 'PRICE_CHANGE'>('BEST_TA');

  constructor() {
    this.route.queryParamMap.subscribe((params) => {
      const tab = params.get('tab');
      if (tab === 'OPEN_TRADES' || tab === 'CLOSED_TRADES' || tab === 'SIGNALS') {
        this.activeTab.set(tab);
      }
      const strategy = params.get('strategy');
      if (strategy === 'ALL' || strategy === 'SWING' || strategy === 'WEEKLY' || strategy === 'INTRADAY') {
        this.tradeStrategyFilter.set(strategy);
      }
    });
  }

  public filteredOpenTrades = computed(() => {
    const f = this.tradeStrategyFilter();
    const list = this.apiService.openTrades();
    return f === 'ALL' ? list : list.filter((t) => this.getTradeStrategy(t) === f);
  });

  public filteredClosedTrades = computed(() => {
    const f = this.tradeStrategyFilter();
    const list = this.apiService.closedTrades();
    const filtered = f === 'ALL' ? list : list.filter((t) => this.getTradeStrategy(t) === f);
    return [...filtered].sort((a, b) => {
      const ta = new Date(a.closeTime || a.entryTime || 0).getTime();
      const tb = new Date(b.closeTime || b.entryTime || 0).getTime();
      return tb - ta;
    });
  });

  getTradeStrategy(trade: IntradayTrade): TradeStrategy {
    return trade.strategy || 'INTRADAY';
  }

  getStrategyLabel(strategy: TradeStrategy): string {
    switch (strategy) {
      case 'SWING': return '⭐ توصية رئيسية';
      case 'WEEKLY': return '📅 أسبوعي (1-4 أسابيع)';
      case 'INTRADAY':
      default: return '⚡ مضاربة لحظية';
    }
  }

  getStrategyBadgeClass(strategy: TradeStrategy): string {
    switch (strategy) {
      case 'SWING': return 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30';
      case 'WEEKLY': return 'bg-cyan-500/15 text-cyan-300 border-cyan-500/30';
      case 'INTRADAY':
      default: return 'bg-orange-500/15 text-orange-300 border-orange-500/30';
    }
  }

  countTradesByStrategy(list: IntradayTrade[], strategy: TradeStrategy): number {
    return list.filter((t) => this.getTradeStrategy(t) === strategy).length;
  }

  // ─── Computed lists: ALL intraday stocks (Halal & Non-Halal with Sharia badges) ───
  getTradeShariaTier(trade: IntradayTrade): string | undefined {
    if (trade.shariaTier) return trade.shariaTier;
    const stock = this.apiService.stocks().find((s) => s.quote.symbol.toUpperCase() === trade.symbol.toUpperCase());
    return stock?.shariaTier;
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

  // Institutional Multi-factor Technical Analysis Quality Calculator
  calculateTechnicalQualityScore(stock: StockAnalysisResult, isBuy: boolean): number {
    const rr = this.getRiskRewardRatio(stock);
    const volumeRatio = stock.intradayRvol ?? stock.indicators.volumeRatio ?? 1;
    const rsi = stock.indicators.rsi15m ?? stock.indicators.rsi ?? 50;
    const signalWeight = stock.intradaySignal === 'STRONG_BUY' || stock.intradaySignal === 'STRONG_SELL' ? 2 : 1;

    // Optimal RSI sweet spot for breakout is 55-68
    let rsiScore = 0;
    if (isBuy) {
      if (rsi >= 55 && rsi <= 68) rsiScore = 3;
      else if (rsi > 68 && rsi <= 75) rsiScore = 1.5;
      else if (rsi < 55 && rsi >= 45) rsiScore = 1;
      else if (rsi > 75) rsiScore = -2; // overbought risk
    } else {
      if (rsi <= 45 && rsi >= 30) rsiScore = 3;
      else if (rsi < 30) rsiScore = -2; // oversold bounce risk
    }

    const secLiqRaw = stock.pillarBreakdown?.sectorLiquidity?.score;
    const secLiqBonus =
      secLiqRaw !== null && secLiqRaw !== undefined
        ? Math.max(-3, Math.min(4, secLiqRaw / 25))
        : 0;
    const regimePenalty = stock.marketRegime === 'BEARISH' && isBuy ? -2 : 0;

    const expectedGain = this.getExpectedGainPercent(stock);

    // Multi-factor composite: Signal weight (10x) + R:R (4x) + Pace Volume ratio (3x) + RSI sweet spot + Sector Liquidity + Expected gain + Regime
    return (signalWeight * 10) + (Math.min(rr, 6) * 4) + (Math.min(volumeRatio, 5) * 3) + rsiScore + secLiqBonus + (Math.min(Math.abs(expectedGain), 10) * 0.5) + regimePenalty;
  }

  getRiskRewardRatio(stock: StockAnalysisResult): number {
    const entry = stock.intradayEntry || stock.quote.currentPrice;
    const target = stock.intradayTp1 || stock.intradayTarget;
    const stop = stock.intradayStopLoss;
    if (!entry || !target || !stop) return 1;
    const reward = Math.abs(target - entry);
    const risk = Math.abs(entry - stop);
    if (risk === 0) return 1;
    return Number((reward / risk).toFixed(2));
  }

  getExpectedGainPercent(stock: StockAnalysisResult): number {
    const entry = stock.intradayEntry || stock.quote.currentPrice;
    const target = stock.intradayTp1 || stock.intradayTarget;
    if (!entry || !target) return 0;
    return Number((((target - entry) / entry) * 100).toFixed(2));
  }

  private sortStocks(stocks: StockAnalysisResult[], isBuy: boolean): StockAnalysisResult[] {
    const sortMode = this.sortBy();
    return [...stocks].sort((a, b) => {
      switch (sortMode) {
        case 'RISK_REWARD':
          return this.getRiskRewardRatio(b) - this.getRiskRewardRatio(a);
        case 'VOLUME':
          return (b.indicators.volumeRatio || 0) - (a.indicators.volumeRatio || 0);
        case 'POTENTIAL_GAIN':
          return Math.abs(this.getExpectedGainPercent(b)) - Math.abs(this.getExpectedGainPercent(a));
        case 'PRICE_CHANGE':
          return Math.abs(b.quote.changePercent) - Math.abs(a.quote.changePercent);
        case 'BEST_TA':
        default:
          return this.calculateTechnicalQualityScore(b, isBuy) - this.calculateTechnicalQualityScore(a, isBuy);
      }
    });
  }

  allIntradayBuys = computed(() => {
    const filtered = this.apiService.stocks().filter(s => s.intradaySignal === 'BUY' || s.intradaySignal === 'STRONG_BUY');
    return this.sortStocks(filtered, true);
  });

  allIntradaySells = computed(() => {
    const filtered = this.apiService.stocks().filter(s => s.intradaySignal === 'SELL' || s.intradaySignal === 'STRONG_SELL');
    return this.sortStocks(filtered, false);
  });

  allIntradayNeutral = computed(() => {
    const filtered = this.apiService.stocks().filter(s => s.intradaySignal === 'NEUTRAL' || !s.intradaySignal);
    return [...filtered].sort((a, b) => (b.indicators.volumeRatio || 0) - (a.indicators.volumeRatio || 0));
  });

  // ─── Filtered lists (with search) ───
  private matchesSearch(stock: StockAnalysisResult): boolean {
    const term = this.searchTerm().toLowerCase().trim();
    if (!term) return true;
    return stock.quote.symbol.toLowerCase().includes(term) ||
           (stock.quote.nameAr || '').includes(term) ||
           (stock.quote.nameEn || '').toLowerCase().includes(term);
  }

  filteredBuys = computed(() => this.allIntradayBuys().filter(s => this.matchesSearch(s)));
  filteredSells = computed(() => this.allIntradaySells().filter(s => this.matchesSearch(s)));
  filteredNeutral = computed(() => this.allIntradayNeutral().filter(s => this.matchesSearch(s)));

  selectStock(stock: StockAnalysisResult) {
    this.selectedStock = stock;
    this.modalVisible = true;
  }

  selectStockBySymbol(symbol: string) {
    const stock = this.apiService.stocks().find(s => s.quote.symbol.toUpperCase() === symbol.toUpperCase());
    if (stock) {
      this.selectStock(stock);
    }
  }

  getLivePriceForSymbol(symbol: string): number | null {
    const stock = this.apiService.stocks().find(s => s.quote.symbol.toUpperCase() === symbol.toUpperCase());
    return stock ? stock.quote.currentPrice : null;
  }

  getLiveChangePercentForSymbol(symbol: string): number | null {
    const stock = this.apiService.stocks().find(s => s.quote.symbol.toUpperCase() === symbol.toUpperCase());
    return stock ? stock.quote.changePercent : null;
  }

  getPercentage(entry: number | undefined, target: number | undefined): string {
    if (!entry || !target) return '0.00';
    return (((target - entry) / entry) * 100).toFixed(2);
  }

  getLivePnlForOpenTrade(trade: any): number {
    const livePrice = this.getLivePriceForSymbol(trade.symbol);
    if (!livePrice || !trade?.entryPrice) return 0;
    const leg2 = ((livePrice - trade.entryPrice) / trade.entryPrice) * 100;
    if (trade.tp1Hit && trade.tp1HitPrice) {
      const leg1 = ((trade.tp1HitPrice - trade.entryPrice) / trade.entryPrice) * 100;
      return Number((0.5 * leg1 + 0.5 * leg2).toFixed(2));
    }
    return Number(leg2.toFixed(2));
  }

  getProgressBarPercentage(trade: any): number {
    const livePrice = this.getLivePriceForSymbol(trade.symbol) || trade.entryPrice;
    const min = trade.stopLossPrice;
    const max = trade.targetPrice;
    if (max === min) return 50;
    const percentage = ((livePrice - min) / (max - min)) * 100;
    // marker goes right-to-left in RTL view, so clamp percentage to [0, 100]
    return Math.min(Math.max(percentage, 0), 100);
  }

  formatDate(dateStr: string): string {
    if (!dateStr) return '';
    try {
      const d = new Date(dateStr);
      return d.toLocaleDateString('ar-EG', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    } catch (_) {
      return dateStr;
    }
  }

  formatVolume(vol: number): string {
    if (!vol) return '0';
    if (vol >= 1_000_000) return (vol / 1_000_000).toFixed(1) + 'M';
    if (vol >= 1_000) return (vol / 1_000).toFixed(0) + 'K';
    return vol.toString();
  }

  getIntradaySignalLabel(signal: SignalType): string {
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

  getIntradaySignalBadgeClass(signal: SignalType): string {
    switch (signal) {
      case 'STRONG_BUY': return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/30';
      case 'BUY': return 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20';
      case 'NEUTRAL': return 'bg-amber-500/15 text-amber-300 border-amber-500/20';
      case 'TRIM': return 'bg-orange-500/15 text-orange-300 border-orange-500/25';
      case 'SELL': return 'bg-rose-500/15 text-rose-300 border-rose-500/20';
      case 'STRONG_SELL': return 'bg-rose-500/25 text-rose-200 border-rose-500/40';
      default: return 'bg-amber-500/15 text-amber-300 border-amber-500/20';
    }
  }

  isEgxMarketOpenNow(): boolean {
    try {
      const formatter = new Intl.DateTimeFormat('en-US', {
        timeZone: 'Africa/Cairo',
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false,
      });
      const parts = formatter.formatToParts(new Date());
      const get = (t: string) => parts.find(p => p.type === t)?.value || '';
      const weekday = get('weekday');
      if (!['Sun', 'Mon', 'Tue', 'Wed', 'Thu'].includes(weekday)) return false;
      const rawHour = Number(get('hour'));
      const hour = rawHour === 24 ? 0 : rawHour;
      const minute = Number(get('minute'));
      const mins = hour * 60 + minute;
      return mins >= 10 * 60 && mins <= 14 * 60 + 35;
    } catch {
      return false;
    }
  }
}
