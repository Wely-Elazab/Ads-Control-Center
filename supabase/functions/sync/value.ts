// «ما حققته مع Ads Center» على الخادم (تصميم ٦ ديسمبر ٢٠٢٦ اللي اعتمده صاحب المنتج — Live/audit/2026-12-06-value-panel-redesign.md،
// والمواصفات 2026-12-06-value-panel-build-spec.md). الملف ده:
//  - التخطيط (دوال نقية — من غير شبكة ولا قاعدة بيانات): من الإعلانات بأرقام أيامها والتنبيهات العاجلة والتعديلات → مشكلات جديدة، وتحديث
//    المشكلات القايمة (البداية الحقيقية، والتصرّف، والنهاية، وأرقام كل يوم بخسارته وتوفيره التقديري). الحساب نفسه من الوحدة المشتركة
//    Live/js/value.js (PauseProofValue) — الواجهة بتحسب بيها هي كمان، فبيتمرر هنا (V) بدل ما يتنسخ
//  - التنفيذ على قاعدة البيانات (value_problems / value_problem_days — ترحيل 20261206220000_value_ledger)
// المشكلة = تنبيه «عاجل» على إعلان بيصرف من غير ولا نتيجة أو بعائد أقل من الهدف (حتى لو بيكسب — قرار ٦ ديسمبر)، والخسارة زي ما هي:
// الإنفاق ناقص المبيعات (من غير نقطة التعادل — قرار صاحب المنتج)

export type VDay = { day: string; spend: number; results: number; sales: number };
export type AdType = 'sales' | 'results';
export type VAd = { adId: string; name: string | null; adsetId: string | null; campaignId: string | null; campaignName: string | null; adType: AdType; days: VDay[] };
export type VAction = { level: string; id: string; kind: string; time: string; from?: number | null; to?: number | null };
export type Kind = 'no_result' | 'below_target';
export type Owner = { store: string | null; user: string };
export type VProblem = {
  id: number; ad_id: string; ad_type: AdType; kind: Kind; status: 'open' | 'handled' | 'ended'; tz: string; settings: Record<string, unknown>;
  started_on: string; alerted_at: string; handled_at: string | null; action_kind: string | null; action_level: string | null; ended_on: string | null;
  adset_id: string | null; campaign_id: string | null;
};
// الوحدة المشتركة (js/value.js) — النوع اللي محتاجينه منها بس
export type ValueLib = {
  SAVE_DAYS: number; BASE_DAYS: number; SETTLE_DAYS: number;
  badDay(d: VDay, kind: AdType, target: number | null): boolean;
  streakStart(days: VDay[], alertDay: string, kind: AdType, target: number | null): { start: string; edge: boolean };
  problemEnd(days: VDay[], start: string, lastComplete: string, kind: AdType, target: number | null): string | null;
  amounts(p: Record<string, unknown>, days: VDay[], opts: Record<string, unknown>): {
    lost: number; lostBefore: number; lostAfter: number; saving: number | null; base: number | null;
    byDay: Record<string, { lost: number; saving: number }>; missing: string[]; final: boolean };
  _: { shiftKey(key: string, d: number): string; keyInTz(when: string, tz: string): string | null };
};

const AD_ID = /^[A-Za-z0-9_-]{1,64}$/;
// تنبيهات المحرك اللي بتبقى «مشكلة»: الصرف من غير ولا نتيجة بكل درجاته، والعائد تحت الهدف
const WASTE_CODES: Record<string, true> = { 'waste-week': true, waste: true, 'waste-early': true, 'waste-new': true };
function n0(v: unknown): number { const x = Number(v); return isFinite(x) && x > 0 ? x : 0; }
function s0(v: unknown, max = 300): string | null { return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null; }

// إعلان المحرك (نفس شكل الواجهة: daily / dailyResults / dailySales / dailyDates) → إعلان «ما حققته». hasSales = الحساب بيسجّل قيمة
// الطلبات (زي المحرك: إعلان مبيعات = الحساب بيسجّل قيمة وفيه مبيعات في أيامه — alerts.js profitAd)
export function adOf(c: any, hasSales: boolean): VAd | null {
  const adId = String((c && (c.nativeId || c.id)) || '');
  if (!AD_ID.test(adId)) return null;
  const dates: string[] = Array.isArray(c.dailyDates) ? c.dailyDates : [];
  const days: VDay[] = dates.map((day, i) => ({
    day, spend: n0((c.daily || [])[i]), results: n0((c.dailyResults || [])[i]), sales: n0((c.dailySales || [])[i])
  })).filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d.day));
  const sold = days.some((d) => d.sales > 0);
  return {
    adId, name: s0(c.offer || c.headline || c.name), adsetId: s0(c.adsetId == null ? null : String(c.adsetId), 64),
    campaignId: s0(c.campaignId == null ? null : String(c.campaignId), 64), campaignName: s0(c.campaignName),
    adType: hasSales && sold ? 'sales' : 'results', days
  };
}

// التنبيهات العاجلة → إعلانات عليها مشكلة. التنبيه المدموج لمجموعة (alerts.js mergeBySet — setMerged) = مشكلة لكل إعلان فيه.
// العائد تحت الهدف لإعلان فيه مبيعات = below_target، وغيره (من غير ولا نتيجة أو مبيعات) = no_result
export function problemAdsOf(urgent: any[], ads: Record<string, VAd>): { adId: string; kind: Kind }[] {
  const out: { adId: string; kind: Kind }[] = [], seen: Record<string, true> = {};
  (urgent || []).forEach((a) => {
    const code = String((a && a.code) || '');
    if (!(a && a.level === 'critical') || !(WASTE_CODES[code] || code === 'loss')) return;
    [a.adId].concat(Array.isArray(a.setMerged) ? a.setMerged : []).forEach((raw: unknown) => {
      const id = raw == null ? '' : String(raw), ad = ads[id];
      if (!ad || seen[id]) return;
      seen[id] = true;
      const sold = ad.days.some((d) => d.sales > 0);
      out.push({ adId: id, kind: code === 'loss' && sold ? 'below_target' : 'no_result' });
    });
  });
  return out;
}

// مشكلات جديدة: إعلان عليه مشكلة ومالوش مشكلة لسه شغّالة (مفتوحة، أو اتعالجت ولسه مخلصتش) — البداية من الأيام السيئة المتصلة لحد يوم
// التنبيه. ctx: { owner, platform, account, tz, currency, target, settings, now (ISO), source }
export function newProblems(V: ValueLib, live: { ad_id: string }[], problemAds: { adId: string; kind: Kind }[], ads: Record<string, VAd>,
  ctx: { owner: Owner; platform: string; account: string; tz: string; currency: string | null; target: number | null; settings: Record<string, unknown>; now: string; source: 'email' | 'app' | 'daily' }) {
  const busy: Record<string, true> = {};
  live.forEach((p) => { busy[p.ad_id] = true; });
  const alertDay = V._.keyInTz(ctx.now, ctx.tz) || ctx.now.slice(0, 10);
  return problemAds.filter((x) => !busy[x.adId]).map((x) => {
    const ad = ads[x.adId];
    const adType: AdType = x.kind === 'below_target' ? 'sales' : ad.adType;
    return {
      store_id: ctx.owner.store, user_id: ctx.owner.user, platform: ctx.platform, account_id: ctx.account,
      ad_id: ad.adId, ad_name: ad.name, adset_id: ad.adsetId, campaign_id: ad.campaignId, campaign_name: ad.campaignName,
      ad_type: adType, kind: x.kind, status: 'open', tz: ctx.tz, currency: ctx.currency && /^[A-Z]{3}$/.test(ctx.currency) ? ctx.currency : null,
      settings: ctx.settings, started_on: V.streakStart(ad.days, alertDay, adType, ctx.target).start, alerted_at: ctx.now, alert_source: ctx.source
    };
  });
}

// التصرّف اللي بيتحسب: إيقاف، أو تصميم أو استهداف أو مزايدة، أو خفض الميزانية (٢٠٪ أو أكتر — الأقل مبيوصلش من سجل المنصة أصلاً،
// diagnosis.js actionOf / snapchat). رفع الميزانية أو إعادة التشغيل مش تصرّف على مشكلة
const ACTS: Record<string, true> = { pause: true, budget: true, targeting: true, creative: true, bid: true };
export function counts(a: VAction): boolean {
  return !!ACTS[a.kind] && (a.kind !== 'budget' || (n0(a.from) > 0 && n0(a.to) > 0 && n0(a.to) < n0(a.from)));
}
function ms(s: string | null | undefined): number { return Date.parse(String(s || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); }
// أول تصرّف على الإعلان أو مجموعته أو حملته بعد التنبيه، والمشكلة لسه قايمة (قبل آخر يومها لو خلصت). nowMs = حد المستقبل (ساعة المنصة)
export function firstAction(p: VProblem, actions: VAction[], endDay: string | null, tz: string, keyInTz: (w: string, tz: string) => string | null, nowMs: number): VAction | null {
  const from = ms(p.alerted_at);
  if (isNaN(from)) return null;
  const hits = (actions || []).filter((a) => {
    const t = ms(a.time);
    if (isNaN(t) || t < from || t > nowMs + 5 * 60000 || !counts(a)) return false;
    if (endDay && (keyInTz(a.time, tz) || '') > endDay) return false;
    return (a.level === 'ad' && a.id === p.ad_id) || (a.level === 'adset' && !!p.adset_id && a.id === p.adset_id) ||
      (a.level === 'campaign' && !!p.campaign_id && a.id === p.campaign_id);
  });
  hits.sort((x, y) => ms(x.time) - ms(y.time));
  return hits[0] || null;
}

// أيام المشكلة المعروفة: المحفوظة، وفوقها الأحدث من الإعلان (أرقام المنصة دلوقتي — النسب بيتحدّث لحد ما يخلص)
export function mergeDays(stored: VDay[], fresh: VDay[]): VDay[] {
  const m: Record<string, VDay> = {};
  (stored || []).forEach((d) => { if (d && d.day) m[d.day] = { day: d.day, spend: n0(d.spend), results: n0(d.results), sales: n0(d.sales) }; });
  (fresh || []).forEach((d) => { if (d && d.day) m[d.day] = { day: d.day, spend: n0(d.spend), results: n0(d.results), sales: n0(d.sales) }; });
  return Object.keys(m).sort().map((k) => m[k]);
}

// تحديث مشكلة شغّالة: البداية (لو الأيام وصلت لأقدم)، والتصرّف، والنهاية، والحالة، وأرقام أيامها بخسارة وتوفير كل يوم. opts: { today، nowMs،
// actionShare (نصيب يوم التصرّف قبله من أرقام الساعات — اختياري) }. الأيام المحفوظة: من البداية بـ٣ أيام لحد آخر يوم يخص المشكلة (أو النهارده)
export function updateOf(V: ValueLib, p: VProblem, days: VDay[], actions: VAction[], opts: { today: string; nowMs: number; actionShare?: number | null }) {
  const target = Number((p.settings || {}).roasTarget) > 0 ? Number((p.settings || {}).roasTarget) : null;
  const tz = p.tz || 'UTC', lastComplete = V._.shiftKey(opts.today, -1);
  const alertDay = V._.keyInTz(p.alerted_at, tz) || p.started_on;
  const st = V.streakStart(days, alertDay, p.ad_type, target);
  const start = st.start < p.started_on ? st.start : p.started_on;
  const patch: Record<string, unknown> = {};
  if (start !== p.started_on) patch.started_on = start;
  let end = p.ended_on;
  let handledAt = p.handled_at;
  if (!handledAt) {
    const endNow = end || V.problemEnd(days, start, lastComplete, p.ad_type, target);
    const a = firstAction(p, actions, endNow, tz, V._.keyInTz, opts.nowMs);
    if (a) {
      handledAt = new Date(ms(a.time)).toISOString();
      patch.handled_at = handledAt; patch.action_kind = a.kind; patch.action_level = a.level; patch.status = 'handled';
    }
  }
  if (!end) {
    end = V.problemEnd(days, start, lastComplete, p.ad_type, target);
    if (end) { patch.ended_on = end; if (!handledAt) patch.status = 'ended'; }
  }
  const am = V.amounts({ start, alertAt: p.alerted_at, handledAt, end, kind: p.ad_type }, days, { tz, today: opts.today, actionShare: opts.actionShare });
  const actDay = handledAt ? V._.keyInTz(handledAt, tz) : null;
  // آخر يوم بيتحفظ: آخر يوم توفير لو اتعالجت (حتى لو المشكلة خلصت قبله — أيام التوفير بعد التصرّف)، وإلا النهاية، وبالكتير النهارده
  const lastOf = actDay ? V._.shiftKey(actDay, V.SAVE_DAYS) : (end || opts.today);
  const lastDay = lastOf < opts.today ? lastOf : opts.today;
  const settleBy = V._.shiftKey(opts.today, -V.SETTLE_DAYS);
  // يوم التوفير (من الـ ٣ اللي بعد يوم التصرّف والأساس معروف) بيتحفظ بتوفيره حتى لو صفر — «تقدير صفر» غير «مش يوم توفير» (null)
  const savingDay = (k: string) => !!actDay && am.saving != null && k > actDay && k <= V._.shiftKey(actDay, V.SAVE_DAYS) && k <= lastComplete;
  const rows = days.filter((d) => d.day >= V._.shiftKey(start, -V.BASE_DAYS) && d.day <= lastDay).map((d) => {
    const b = am.byDay[d.day];
    return {
      problem_id: p.id, day: d.day, spend: r2(d.spend), results: r2(d.results), sales: r2(d.sales),
      loss: r2(b ? b.lost : 0), saving_est: savingDay(d.day) ? r2(b ? b.saving : 0) : null, settled: d.day <= settleBy
    };
  });
  if (am.final) patch.final_at = new Date(opts.nowMs).toISOString();
  return { patch, rows, amounts: am };
}
function r2(v: number): number { return Math.round((v || 0) * 100) / 100; }
