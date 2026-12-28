import { StockAnalysisResult, SignalType } from '../types/stock';
import { ShariaComplianceInfo } from '../services/shariaService';
import { formatCairoTimestamp } from '../services/signals/egxCalendar';

export function escapeHtml(text: string | undefined | null): string {
  if (!text) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

export function formatCompactShariaTag(analysis: StockAnalysisResult): string {
  const tier = analysis.shariaTier || analysis.shariaInfo?.tier;
  if (tier === 'NON_COMPLIANT' || analysis.shariaInfo?.isHalal === false) {
    return '🔴 غير متوافق شرعياً';
  }
  if (tier === 'MARGINAL') {
    return '🟡 متوافق حدي';
  }
  return '🟢 حلال';
}

export function getSignalEmoji(signal: SignalType): string {
  switch (signal) {
    case 'STRONG_BUY':
      return '🚀🟢 شراء قوي (Strong Buy)';
    case 'BUY':
      return '🟢 شراء (Buy)';
    case 'NEUTRAL':
      return '🟡 احتفاظ / مراقبة (Hold / Watch)';
    case 'TRIM':
      return '🟠 تخفيف جزئي (Trim / Partial Sell)';
    case 'SELL':
      return '🔴 بيع / جني أرباح (Sell)';
    case 'STRONG_SELL':
      return '🚨🔴 بيع قوي (Strong Sell)';
    default:
      return '🟡 احتفاظ / مراقبة';
  }
}

function formatPillarScore(label: string, score: number | null | undefined): string {
  if (score === null || score === undefined) return `${label}: N/A`;
  const icon = score >= 25 ? '🟢' : score <= -25 ? '🔴' : '🟡';
  const sign = score > 0 ? '+' : '';
  return `${icon} ${label}: <code>${sign}${score.toFixed(0)}</code>`;
}

export function formatSignalCard(analysis: StockAnalysisResult, shariaInfo?: ShariaComplianceInfo): string {
  const {
    quote,
    indicators,
    signalType,
    signalScore,
    reasons,
    suggestedEntry,
    suggestedTarget,
    suggestedStopLoss,
    fairValue,
    fairValueConfidence,
    fairValueUpsidePercent,
    marketRegime,
    positionSizePercent,
    riskRewardRatio,
    riskRewardToTp2,
    signalConfidence,
    dataCompletenessPercent,
    pillarBreakdown,
    activeVetoes,
    signalId,
  } = analysis;

  const icon = quote.change >= 0 ? '📈' : '📉';
  const sign = quote.change >= 0 ? '+' : '';
  const upsideSign = fairValueUpsidePercent >= 0 ? '+' : '';
  const signalBadge = getSignalEmoji(signalType);
  const shariaBadge = shariaInfo
    ? escapeHtml(shariaInfo.statusText)
    : analysis.shariaInfo?.statusText
    ? escapeHtml(analysis.shariaInfo.statusText)
    : formatCompactShariaTag(analysis);
  const confidenceBadge = fairValueConfidence === 'HIGH' ? '🟢 تقييم أرباح موثق' : fairValueConfidence === 'MEDIUM' ? '🟡 تقييم متوسط الثقة' : '🟠 نطاق فني هيكلي';
  const regimeBadge =
    marketRegime === 'BULLISH'
      ? '🟢 سوق صاعد (Risk-On)'
      : marketRegime === 'BEARISH'
      ? '🔴 سوق هابط (Risk-Off)'
      : '🟡 سوق متوازن (Neutral)';

  const signalConfLabel =
    signalConfidence === 'HIGH' ? '🟢 عالية' : signalConfidence === 'MEDIUM' ? '🟡 متوسطة' : '🟠 منخفضة';
  const compText = dataCompletenessPercent !== undefined ? ` | اكتمال: ${dataCompletenessPercent}%` : '';

  const macdStr = indicators.macd?.macd !== undefined ? `${indicators.macd.macd} (Signal: ${indicators.macd.signal})` : 'N/A';
  const adxStr = indicators.adx !== undefined ? `${indicators.adx}` : 'N/A';
  const atrStr = indicators.atr !== undefined ? `${indicators.atr} ج.م` : 'N/A';

  const pillarsSection = pillarBreakdown
    ? `\n<b>🧩 تفصيل الركائز السبع (-100 إلى +100):</b>\n` +
      `• ${formatPillarScore('الاتجاه', pillarBreakdown.trendStructure.score)} | ${formatPillarScore('الزخم', pillarBreakdown.momentumTiming.score)}\n` +
      `• ${formatPillarScore('سيولة السهم', pillarBreakdown.volumeLiquidity.score)} | ${formatPillarScore('سيولة القطاع', pillarBreakdown.sectorLiquidity?.score)}\n` +
      `• ${formatPillarScore('القوة النسبية', pillarBreakdown.sectorRelativeStrength.score)} | ${formatPillarScore('الأساسيات', pillarBreakdown.fundamentalValuation.score)}\n` +
      `• ${formatPillarScore('الماكرو', pillarBreakdown.macroContext.score)}\n`
    : '';

  const vetoesSection =
    activeVetoes && activeVetoes.length > 0
      ? `\n<b>🛡️ ضوابط المخاطر المفعلة:</b> <code>${activeVetoes.join(', ')}</code>\n`
      : '';
  const catalystLine =
    analysis.catalystStatus?.isSuspended
      ? `\n<b>⛔ تنبيه تداول:</b> السهم موقوف عن التداول حالياً.\n`
      : analysis.catalystStatus?.inBlackoutWindow
      ? `\n<b>📅 حدث جوهري قريب:</b> ${escapeHtml(analysis.catalystStatus.activeEvents[0]?.description || 'فترة حظر أرباح/توزيعات')}\n`
      : '';

  const tp3Line =
    suggestedTarget.target3 !== undefined
      ? `• 🏆 <b>الهدف الثالث (Target 3):</b> <code>${suggestedTarget.target3} ج.م</code>\n`
      : '';

  const rr2Text = riskRewardToTp2 !== undefined ? ` (TP2: <code>1:${riskRewardToTp2}</code>)` : '';
  const weeklyLine = analysis.weeklyRec
    ? `\n<b>📅 التداول الأسبوعي (1-4 أسابيع):</b> ${escapeHtml(analysis.weeklyRec.action)} (النتيجة: <code>${analysis.weeklyRec.score > 0 ? '+' : ''}${analysis.weeklyRec.score}/100</code> | هدف 1: <code>${analysis.weeklyRec.target1}</code> | وقف: <code>${analysis.weeklyRec.stopLoss}</code> | R:R: <code>1:${analysis.weeklyRec.riskRewardRatio}</code>)\n`
    : '';
  const idFooter = signalId ? ` | ID: <code>${escapeHtml(signalId)}</code>` : '';
  const provLine = analysis.fundamentalProvenance ? ` | المصدر: <i>${escapeHtml(analysis.fundamentalProvenance)}</i>` : '';
  const sectorLine = analysis.sectorContext
    ? `\n<b>🔄 تدوير القطاع (${escapeHtml(analysis.sectorContext.nameAr || analysis.sectorContext.sectorKey)}):</b> ${
        analysis.sectorContext.rotationPhase === 'ACCUMULATION'
          ? '🎯 تجميع صامت'
          : analysis.sectorContext.rotationPhase === 'MARKUP'
          ? '🚀 انطلاق وزخم'
          : analysis.sectorContext.rotationPhase === 'DISTRIBUTION'
          ? '⚠️ تشبع وجني أرباح'
          : '💤 بناء قاعدة'
      } | اتساع: <code>${analysis.sectorContext.breadthAboveEma50Percent}%</code> | حصة السيولة: <code>${analysis.sectorContext.liquiditySharePercent}%</code> | ترتيب السيولة: <code>#${analysis.sectorContext.inflowRank}/${analysis.sectorContext.totalSectors}</code>`
    : '';

  return `
<b>${signalBadge}</b> (النتيجة: <code>${signalScore > 0 ? '+' : ''}${signalScore}/100</code>)
<b>🎯 الثقة في الإشارة:</b> ${signalConfLabel}${compText}
<b>🌐 اتجاه السوق العام (EGX30/70):</b> ${regimeBadge}
<b>🕌 موقف التوافق الشرعي:</b> ${shariaBadge}${sectorLine}

<b>📊 تقرير التحليل متعدد العوامل لسهم ${escapeHtml(quote.nameAr)} (${escapeHtml(quote.symbol)})</b>

💵 <b>السعر اللحظي:</b> <code>${quote.currentPrice} ج.م</code> (${icon} ${sign}${quote.changePercent}%)
💎 <b>القيمة العادلة (Fair Value):</b> <code>${fairValue} ج.م</code> [${confidenceBadge}]${provLine} (فارق <b>${upsideSign}${fairValueUpsidePercent}%</b>)
📊 <b>مؤشر RSI (14):</b> <code>${indicators.rsi}</code> | 📉 <b>MACD:</b> <code>${macdStr}</code>
📈 <b>ADX:</b> <code>${adxStr}</code> | ⚡ <b>ATR:</b> <code>${atrStr}</code>
🔹 <b>المتوسطات:</b> SMA20: <code>${indicators.sma20}</code> | SMA50: <code>${indicators.sma50}</code>
🛡️ <b>الدعم الهيكلي:</b> <code>${indicators.support} ج.م</code> | 🛡️ <b>المقاومة الهيكلية:</b> <code>${indicators.resistance} ج.م</code>
${pillarsSection}${vetoesSection}${catalystLine}
<b>💡 أسباب التوصية:</b>
${reasons.map((r) => `• ${escapeHtml(r)}`).join('\n')}

----------------------------------------
🎯 <b>خطة التداول ونسبة المخاطرة (Trading & Risk Plan):</b>
• 📥 <b>نطاق الدخول الآمن:</b> <code>${suggestedEntry.min} - ${suggestedEntry.max} ج.م</code>
• 🎯 <b>الهدف الأول (Target 1):</b> <code>${suggestedTarget.target1} ج.م</code>
• 🚀 <b>الهدف الثاني (Target 2):</b> <code>${suggestedTarget.target2} ج.م</code>
${tp3Line}• 🛑 <b>وقف الخسارة (Stop Loss):</b> <code>${suggestedStopLoss} ج.م</code>
• 💰 <b>حجم المحفظة المقترح:</b> <code>${positionSizePercent}%</code> من إجمالي المحفظة
• ⚖️ <b>نسبة العائد للمخاطرة (Risk/Reward):</b> <code>1:${riskRewardRatio}</code>${rr2Text}
${weeklyLine}
⚠️ <i>إخلاء مسؤولية: التحليل رقمي آلي وليس توصية استثمارية ملزمة. رأس المال المستثمر في خطر. الفحص الشرعي آلي ولا يغني عن استشارة هيئة شريعة معتمدة.</i>
⏰ <i>توقيت الفحص: ${formatCairoTimestamp(analysis.timestamp ? new Date(analysis.timestamp) : new Date())}${idFooter}</i>
`.trim();
}

export function formatWatchlistStatus(analyses: StockAnalysisResult[]): string {
  // Sort descending by Fair Value Upside % (Highest gap first!)
  const sorted = [...analyses].sort((a, b) => b.fairValueUpsidePercent - a.fairValueUpsidePercent);

  // Top recommended buy stocks (BUY or STRONG_BUY with highest upside)
  const topBuys = sorted.filter((a) => a.signalType === 'BUY' || a.signalType === 'STRONG_BUY').slice(0, 3);

  let text = `<b>📊 ملخص أسهم البورصة المصرية مرتبة حسب أعلى فارق للقيمة العادلة (EGX Upside Ranking)</b>\n\n`;

  if (topBuys.length > 0) {
    text += `<b>⭐ أفضل الأسهم الموصى بشرائها حالياً (Top Recommended Buy Opportunities):</b>\n`;
    for (const b of topBuys) {
      text += `🏆 <b>${escapeHtml(b.quote.symbol)} (${escapeHtml(b.quote.nameAr)}):</b> سعر <code>${b.quote.currentPrice} ج.م</code> ⬅️ قيمة عادلة <code>${b.fairValue} ج.م</code> (نمو متوقع <b>+${b.fairValueUpsidePercent}%</b>)\n`;
    }
    text += `----------------------------------------\n\n`;
  }

  for (const a of sorted) {
    const icon = a.quote.change >= 0 ? '🟢' : '🔴';
    const sign = a.quote.change >= 0 ? '+' : '';
    const signalBadge = getSignalEmoji(a.signalType);
    const upsideSign = a.fairValueUpsidePercent >= 0 ? '+' : '';

    text += `<b>${icon} ${escapeHtml(a.quote.symbol)} - ${escapeHtml(a.quote.nameAr)}</b> (${formatCompactShariaTag(a)})\n`;
    text += `السعر اللحظي: <code>${a.quote.currentPrice} ج.م</code> (${sign}${a.quote.changePercent}%)\n`;
    text += `💎 <b>القيمة العادلة:</b> <code>${a.fairValue} ج.م</code> (فارق نمو <b>${upsideSign}${a.fairValueUpsidePercent}%</b>)\n`;
    text += `الإشارة: ${signalBadge}\n`;
    text += `الدعم: <code>${a.indicators.support}</code> | المقاومة: <code>${a.indicators.resistance}</code>\n\n`;
  }

  text += `<i>💡 استخدم <code>/signals TICKER</code> للحصول على خطة تداول تفصيلية لسهم محدد.</i>`;
  return text;
}

export function formatWeeklyOpportunities(analyses: StockAnalysisResult[]): string {
  const withWeekly = analyses.filter((a) => a.weeklyRec);
  const buys = withWeekly
    .filter((a) => a.weeklyRec!.signal === 'STRONG_BUY' || a.weeklyRec!.signal === 'BUY')
    .sort((a, b) => b.weeklyRec!.score - a.weeklyRec!.score);

  const list = (buys.length > 0 ? buys : [...withWeekly].sort((a, b) => b.weeklyRec!.score - a.weeklyRec!.score)).slice(0, buys.length > 0 ? 8 : 3);

  let text = `<b>📅 أفضل فرص التداول الأسبوعي (1 - 4 أسابيع)</b>\n`;
  text += buys.length > 0
    ? `<i>مرتبة حسب أعلى درجة توافق أسبوعية (الاتجاه + الزخم + سيولة السهم والقطاع + القوة النسبية)</i>\n\n`
    : `<i>⚠️ لا توجد إشارات شراء أسبوعية مؤكدة حالياً — أعلى 3 أسهم مراقبة:</i>\n\n`;

  for (const a of list) {
    const w = a.weeklyRec!;
    const badge = getSignalEmoji(w.signal);
    const sign = w.score > 0 ? '+' : '';
    text += `<b>${escapeHtml(a.quote.symbol)} - ${escapeHtml(a.quote.nameAr)}</b>\n`;
    text += `• 🕌 الشريعة: <b>${formatCompactShariaTag(a)}</b>\n`;
    text += `${badge} | النتيجة: <code>${sign}${w.score}/100</code>\n`;
    text += `• 📥 دخول: <code>${w.entryZone.min} - ${w.entryZone.max} ج.م</code>\n`;
    text += `• 🎯 هدف 1: <code>${w.target1}</code> | 🚀 هدف 2: <code>${w.target2}</code>\n`;
    text += `• 🛑 وقف: <code>${w.stopLoss}</code> | ⚖️ R:R: <code>1:${w.riskRewardRatio}</code>\n`;
    if (a.indicators.rsiWeekly !== undefined) {
      text += `• 📊 RSI (1W): <code>${a.indicators.rsiWeekly}</code>\n`;
    }
    if (w.reasons[0]) {
      text += `• 💡 ${escapeHtml(w.reasons[0])}\n`;
    }
    text += `\n`;
  }

  text += `⚠️ <i>تحليل آلي لأغراض المتابعة التعليمية وليس توصية استثمارية ملزمة.</i>`;
  return text;
}
