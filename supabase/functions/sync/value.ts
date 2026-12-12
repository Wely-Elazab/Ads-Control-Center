// «ما حققته مع Ads Center» على الخادم (تصميم ٦ ديسمبر ٢٠٢٦ اللي اعتمده صاحب المنتج — Live/audit/2026-12-06-value-panel-redesign.md،
// والمواصفات 2026-12-06-value-panel-build-spec.md). الملف ده:
//  - التخطيط (دوال نقية — من غير شبكة ولا قاعدة بيانات): من الإعلانات بأرقام أيامها والتنبيهات العاجلة والتعديلات → مشكلات جديدة، وتحديث
//    المشكلات القايمة (البداية الحقيقية، والتصرّف، والنهاية، وأرقام كل يوم بخسارته وتوفيره التقديري). الحساب نفسه من الوحدة المشتركة
//    Live/js/value.js (PauseProofValue) — الواجهة بتحسب بيها هي كمان، فبيتمرر هنا (V) بدل ما يتنسخ
//  - التنفيذ على قاعدة البيانات (value_problems / value_problem_days / value_accounts — ترحيل 20261212122333_value_ledger)
//  - العمليات من الواجهة (handleValue تحت): value.sync و value.list و value.untrack (إيقاف القراءة اليومية لحساب)
// المشكلة = تنبيه «عاجل» على إعلان بيصرف من غير ولا نتيجة أو بعائد أقل من الهدف (حتى لو بيكسب — قرار ٦ ديسمبر)، والخسارة زي ما هي:
// الإنفاق ناقص المبيعات (من غير نقطة التعادل — قرار صاحب المنتج). وبتفضل قايمة طول ما الإعلان عليه التنبيه — نفس اللي ظاهر في الصفحة
// والبريد (updateOf تحت)
// التسجيل شغّال لوحده (قرار صاحب المنتج ٨ ديسمبر ٢٠٢٦: «يبدأ التسجيل تلقائياً منذ وقت تسجيل حسابهم في Ads Center الغاء فكرة ان يضغطوا حسناً»):
// valueOn تحت، ومفيش يوم قبل يوم تسجيل حساب صاحب السجل بيتحسب في أي مشكلة (joinedAt — after_on)
import { USER_ID, db, reply, rpc, stripHidden } from './lib.ts';
import { verifyAccount } from './settings.ts';
import { accountsOfStores, storesOf } from './stores.ts';
import { SEALED, storeSealed, storeToken } from './digest.ts';

export type VDay = { day: string; spend: number; results: number; sales: number };
// يوم محفوظ: أرقامه، وخسارته وتوفيره التقديري (null = مش يوم توفير)، وsettled = أرقامه اتقرت بعد ما نسب المبيعات خلص
export type StoredDay = VDay & { loss: number; saving_est: number | null; settled: boolean };
export type DayRow = { problem_id: number; day: string; spend: number; results: number; sales: number; loss: number; saving_est: number | null; settled: boolean };
export type AdType = 'sales' | 'results';
// adId = رقم الإعلان في المنصة (السجل بيه — مش رقم كارته: Snapchat «s-…» وGoogle «g-…»/«gp-…»)
export type VAd = { adId: string; name: string | null; adsetId: string | null; campaignId: string | null; campaignName: string | null; adType: AdType; days: VDay[] };
// إعلان عليه مشكلة دلوقتي (حكم المحرك على كل إعلان — js/value.js problemsOf): رقمه في المنصة ورمز تنبيهه
export type Hot = { ad: string; code: string };
export type VAction = { level: string; id: string; kind: string; time: string; from?: number | null; to?: number | null };
export type Kind = 'no_result' | 'below_target';
export type Owner = { store: string | null; user: string };
// مصدر التسجيل ومصدر التنبيه: 'app' = Ads Center المفتوح عرضها (والأرقام من المتصفح)، 'server' = خادمنا رصدها من المنصة (الفحص العاجل للبريد أو
// القراءة اليومية) ولسه موصلتش للمستخدم، 'email' = وصلته في رسالة عاجلة (notifyProblems تحت — مش مصدر تسجيل)
export type Source = 'email' | 'app' | 'server';
export type VProblem = {
  id: number; ad_id: string; ad_type: AdType; kind: Kind; status: 'open' | 'handled' | 'ended'; tz: string; settings: Record<string, unknown>;
  started_on: string; alerted_at: string; handled_at: string | null; action_kind: string | null; action_level: string | null; ended_on: string | null;
  adset_id: string | null; campaign_id: string | null;
  // نصيب يوم التصرّف قبل التصرّف من أرقام الساعات (٠–١)، والمجاميع المحفوظة (القائمة بتقراها من غير ما تقرا الأيام)
  action_share?: number | null; lost?: number; lost_before?: number; saving?: number | null; missing_days?: number;
  // منقولة من السجل القديم بمبالغها القديمة (لحد ما تتحسب تاني من أرقام المنصة)
  legacy?: boolean;
  alert_source?: Source; detected_at?: string;
  // after_on = آخر يوم محسوب في مشكلة قبلها على نفس الإعلان (بدايتها مبتعدّيهوش لورا)، وseen_on = آخر يوم شفنا فيه التنبيه، وcleared_at = أول مرة
  // شفنا الإعلان من غيره (بيفضى لو رجع قبل ما تخلص)، وlog_until = آخر مرة راجعنا سجل التعديلات من وقت التنبيه ومفيهوش تصرّف
  after_on?: string | null; seen_on?: string | null; cleared_at?: string | null; log_until?: string | null;
};
export type VRow = VProblem & {
  store_id: string | null; user_id: string | null; platform: string; account_id: string; ad_name: string | null; campaign_name: string | null;
  currency: string | null; detected_at: string; alert_source: Source; final_at: string | null;
};
// الوحدة المشتركة (js/value.js) — النوع اللي محتاجينه منها بس
export type ValueLib = {
  SAVE_DAYS: number; BASE_DAYS: number; END_DAYS: number; SETTLE_DAYS: number; LOG_DAYS: number;
  streakStart(days: VDay[], from: string, kind: AdType, target: number | null, after?: string | null): { start: string; edge: boolean; bad: boolean };
  typeOf(kind: AdType, days: VDay[]): AdType;
  isOver(days: VDay[], clearDay: string, today: string, kind: AdType, target: number | null): boolean;
  lastDayOf(days: VDay[], clearDay: string, today: string): string;
  lastBad(days: VDay[], start: string, to: string, kind: AdType, target: number | null, had: string | null): string;
  amounts(p: Record<string, unknown>, days: VDay[], opts: Record<string, unknown>): {
    lost: number; lostBefore: number; lostAfter: number; saving: number | null; base: number | null;
    byDay: Record<string, { lost: number; saving: number }>; missing: string[]; final: boolean };
  _: { shiftKey(key: string, d: number): string; keyInTz(when: string, tz: string): string | null };
};

const AD_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
function n0(v: unknown): number { const x = Number(v); return isFinite(x) && x > 0 ? x : 0; }
// نص جاي من المنصة (اسم إعلان أو حملة): من غير محارف مخفية (lib.ts stripHidden — بيتعرض للعميل)
function s0(v: unknown, max = 300): string | null {
  if (typeof v !== 'string') return null;
  const s = stripHidden(v).replace(/\s+/g, ' ').trim().slice(0, max);
  return s || null;
}
function idOf(v: unknown): string | null { const s = v == null ? '' : String(v); return AD_ID.test(s) ? s : null; }
function r2(v: number): number { return Math.round((v || 0) * 100) / 100; }

// الإعلان بأيامه. إعلان مبيعات = الحساب بيسجّل قيمة الطلبات وفيه مبيعات في أيامه (زي المحرك — alerts.js profitAd)
function buildAd(adId: string, name: unknown, adset: unknown, campaign: unknown, campaignName: unknown, days: VDay[], hasSales: boolean): VAd {
  const sold = days.some((d) => d.sales > 0);
  return { adId, name: s0(name), adsetId: idOf(adset), campaignId: idOf(campaign), campaignName: s0(campaignName), adType: hasSales && sold ? 'sales' : 'results', days };
}
// إعلان المحرك (نفس شكل الواجهة: daily / dailyResults / dailySales / dailyDates) → إعلان «ما حققته». hasSales = الحساب بيسجّل قيمة الطلبات
export function adOf(c: any, hasSales: boolean): VAd | null {
  const adId = idOf(c && (c.nativeId || c.id));
  if (!adId) return null;
  const dates: string[] = Array.isArray(c.dailyDates) ? c.dailyDates : [];
  const days: VDay[] = dates.map((day, i) => ({
    day, spend: n0((c.daily || [])[i]), results: n0((c.dailyResults || [])[i]), sales: n0((c.dailySales || [])[i])
  })).filter((d) => DAY.test(d.day));
  return buildAd(adId, c.offer || c.headline || c.name, c.adsetId, c.campaignId, c.campaignName, days, hasSales);
}

// أرقام الإعلانات اللي الرسالة العاجلة اتبعتت بيها (العاجل بس، والمدموجة لكل إعلان). أي تنبيه عاجل على الإعلان مش «مشكلة» بس: «التكلفة فوق الحد»
// ممكن يكون هو المضيف واللي بيخسر بيه الإعلان مدموج جوّاه (alerts.js also). رقم زيادة مبيأثرش: notifyProblems تحت بتلمس المشكلات القايمة بس.
// التنبيه برقم الكارت: الرقم زي ما هو، ومن غير بادئة الكارت (Snapchat «s-»، وGoogle «g-»/«gp-») — أرقام المنصات نفسها مبتبدأش بيها
// (Meta وGoogle أرقام، وSnapchat حروف ستة عشرية)، فالاتنين مع بعض مبيلخبطوش
export function alertAdIds(alerts: any[]): string[] {
  const out: string[] = [];
  const add = (id: string | null) => { if (id && out.indexOf(id) < 0) out.push(id); };
  (alerts || []).forEach((a) => {
    if (!(a && a.level === 'critical' && a.adId)) return;
    [a.adId].concat(Array.isArray(a.setMerged) ? a.setMerged : []).forEach((raw: unknown) => {
      const id = idOf(raw);
      add(id);
      if (id) add(idOf(id.replace(/^(s|gp|g)-/, '')));
    });
  });
  return out;
}

// الإعدادات اللي اتحكم بيها (بتتحفظ مع المشكلة — تغييرها بعدين مبيعيدش كتابة الماضي): الهدف، وأقصى تكلفة لأنواع النتائج، وحد حملة الإعلان
// لو ليها حد (القائمة كلها ممكن تبقى ٢٬٠٠٠ حملة — alerts.js campaignMaxCost)
export function settingsSnap(acs: Record<string, unknown> | null, campaignId: string | null): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (!acs) return out;
  const r = Number(acs.roasTarget);
  if (r > 0) out.roasTarget = r;
  const mc = acs.maxCost;
  if (mc && typeof mc === 'object' && !Array.isArray(mc) && Object.keys(mc).length) out.maxCost = mc;
  const cm = acs.campaignMaxCost as Record<string, unknown> | null | undefined;
  if (campaignId && cm && typeof cm === 'object' && Number(cm[campaignId]) > 0) out.campaignMaxCost = { [campaignId]: Number(cm[campaignId]) };
  return out;
}

// مشكلة سابقة على نفس الإعلان ← آخر يوم محسوب فيها (المشكلة الجديدة بتبدأ بعده)، أو null = لسه شغّالة، فالتنبيه ده بتاعها:
//  - خلصت: آخر يوم سيئ فيها، أو يوم التصرّف لو بعده (خسارتها بتتحسب لحده)
//  - اتعالجت والتنبيه لسه موجود: أسبوع التنبيه فيه أيام قبل التصرّف لحد ما يعدّي JUDGE_DAYS، فمش دليل إن التصرّف منفعش. بعدها ولسه عاجل = منفعش:
//    مشكلة جديدة من بعد يوم التصرّف (كانت بتفضل «عولجت» والإعلان بيخسر شهور). أيام توفير الأولى (٣ بعد التصرّف) ممكن تبقى أيام خسارة في الجديدة:
//    التوفير = اللي قلّ من الخسارة، و«ضاع» = اللي فضل منها — مفيش مبلغ بيتحسب مرتين
const JUDGE_DAYS = 7;
export function coveredOf(V: ValueLib, p: VProblem, today: string): string | null {
  const act = p.handled_at ? V._.keyInTz(p.handled_at, p.tz) : null;
  if (p.ended_on) return act && act > p.ended_on ? act : p.ended_on;
  return act && V._.shiftKey(act, JUDGE_DAYS) < today ? act : null;
}
// مشكلات جديدة: إعلان عليه تنبيه دلوقتي (hot) ومالوش مشكلة لسه شغّالة (prior = مشكلاته السابقة، والنهائية كمان). البداية من الأيام السيئة المتصلة لحد
// أمس، وبعد آخر يوم محسوب قبلها. ليه مشكلة قبلها ومفيش يوم سيئ جديد بعدها = التنبيه من أيامها هي (الأسبوع لسه شايلها): مفيش مشكلة جديدة.
// العائد تحت الهدف لإعلان فيه مبيعات = below_target، وغيره (من غير ولا نتيجة أو مبيعات) = no_result.
// joined = وقت تسجيل حساب صاحب السجل في Ads Center (joinedAt تحت): البداية مبتعدّيش يومه لورا — مشكلة كانت قايمة قبله بتتحسب من يومه (after_on = اليوم
// اللي قبله، زي آخر يوم محسوب في مشكلة سابقة)
// ctx: { owner, platform, account, tz, currency, target, settings (إعدادات الحساب كلها)، now (ISO)، source، joined (ISO — null = من غير حد) }
export function newProblems(V: ValueLib, prior: VProblem[], hot: Hot[], ads: Record<string, VAd>,
  ctx: { owner: Owner; platform: string; account: string; tz: string; currency: string | null; target: number | null; settings: Record<string, unknown>; now: string; source: Source;
    joined?: string | null }) {
  const today = V._.keyInTz(ctx.now, ctx.tz) || ctx.now.slice(0, 10), seen: Record<string, true> = {}, out: Record<string, unknown>[] = [];
  const joinDay = ctx.joined ? V._.keyInTz(ctx.joined, ctx.tz) : null, floor = joinDay ? V._.shiftKey(joinDay < today ? joinDay : today, -1) : null;
  hot.forEach((x) => {
    const ad = ads[x.ad];
    if (!ad || seen[x.ad]) return;
    seen[x.ad] = true;
    const before = prior.filter((p) => p.ad_id === x.ad).map((p) => coveredOf(V, p, today));
    if (before.some((d) => !d)) return;
    const prev = (before as string[]).sort().pop() || null, after = prev && (!floor || prev > floor) ? prev : floor;
    const kind: Kind = x.code === 'loss' && ad.days.some((d) => d.sales > 0) ? 'below_target' : 'no_result', adType: AdType = kind === 'below_target' ? 'sales' : ad.adType;
    const st = V.streakStart(ad.days, V._.shiftKey(today, -1), adType, ctx.target, after);
    if (prev && !st.bad) return;
    out.push({
      store_id: ctx.owner.store, user_id: ctx.owner.user, platform: ctx.platform, account_id: ctx.account,
      ad_id: ad.adId, ad_name: ad.name, adset_id: ad.adsetId, campaign_id: ad.campaignId, campaign_name: ad.campaignName,
      ad_type: adType, kind, status: 'open', tz: ctx.tz, currency: ctx.currency && /^[A-Z]{3}$/.test(ctx.currency) ? ctx.currency : null,
      settings: settingsSnap(ctx.settings, ad.campaignId), started_on: st.bad ? st.start : today, after_on: after,
      detected_at: ctx.now, alerted_at: ctx.now, alert_source: ctx.source, seen_on: today
    });
  });
  return out;
}

// التصرّف اللي بيتحسب: إيقاف، أو تصميم أو استهداف أو مزايدة، أو خفض الميزانية (٢٠٪ أو أكتر — الأقل مبيوصلش من سجل المنصة أصلاً،
// diagnosis.js actionOf / snapchat). رفع الميزانية أو إعادة التشغيل مش تصرّف على مشكلة
const ACTS: Record<string, true> = { pause: true, budget: true, targeting: true, creative: true, bid: true };
export function counts(a: VAction): boolean {
  return !!ACTS[a.kind] && (a.kind !== 'budget' || (n0(a.from) > 0 && n0(a.to) > 0 && n0(a.to) < n0(a.from)));
}
function ms(s: string | null | undefined): number { return Date.parse(String(s || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2')); }
// أول تصرّف على الإعلان أو مجموعته أو حملته بعد التنبيه، والمشكلة لسه قايمة (لحد يوم اختفاء التنبيه — clearDay). nowMs = حد المستقبل (ساعة المنصة)
export function firstAction(p: VProblem, actions: VAction[], clearDay: string | null, tz: string, keyInTz: (w: string, tz: string) => string | null, nowMs: number): VAction | null {
  const from = ms(p.alerted_at);
  if (isNaN(from)) return null;
  const hits = (actions || []).filter((a) => {
    const t = ms(a.time);
    if (isNaN(t) || t < from || t > nowMs + 5 * 60000 || !counts(a)) return false;
    if (clearDay && (keyInTz(a.time, tz) || '') > clearDay) return false;
    return (a.level === 'ad' && a.id === p.ad_id) || (a.level === 'adset' && !!p.adset_id && a.id === p.adset_id) ||
      (a.level === 'campaign' && !!p.campaign_id && a.id === p.campaign_id);
  });
  hits.sort((x, y) => ms(x.time) - ms(y.time));
  return hits[0] || null;
}

// أيام المشكلة المعروفة: المحفوظة، وفوقها الأحدث من المصدر (أرقام المنصة دلوقتي — النسب بيتحدّث لحد ما يخلص)
export function mergeDays(stored: VDay[], fresh: VDay[]): VDay[] {
  const m: Record<string, VDay> = {};
  (stored || []).forEach((d) => { if (d && d.day) m[d.day] = { day: d.day, spend: n0(d.spend), results: n0(d.results), sales: n0(d.sales) }; });
  (fresh || []).forEach((d) => { if (d && d.day) m[d.day] = { day: d.day, spend: n0(d.spend), results: n0(d.results), sales: n0(d.sales) }; });
  return Object.keys(m).sort().map((k) => m[k]);
}

// أقدم يوم لسه ممكن يوصل: القراءة اليومية بتجيب أيام المشكلات لحد OLDER_DAYS لورا (runner.ts valueWanted)، والمنقولة من السجل القديم LEGACY_DAYS
// (التصميم: «من تاريخ بدايتك مع Ads Center»). يوم ناقص قبله مش هيوصل خلاص فمبيمنعش «نهائية»، والمحفوظ قبله مقفول (محدش هيقراه تاني)
export const OLDER_DAYS = 40, LEGACY_DAYS = 120;
export function goneBefore(V: ValueLib, legacy: boolean, today: string): string { return V._.shiftKey(today, -(legacy ? LEGACY_DAYS : OLDER_DAYS)); }
// آخر يوم محتاجين أرقامه للمشكلة: آخر يوم توفير لو اتعالجت، وإلا اليوم اللي بعد اختفاء التنبيه (الإعلان وقف في يومها؟ — js/value.js lastDayOf)،
// وإلا النهارده
export function neededTo(V: ValueLib, p: { handled_at?: string | null; cleared_at?: string | null; ended_on?: string | null; tz: string }, today: string): string {
  const day = (w: string) => V._.keyInTz(w, p.tz) || today;
  const last = p.handled_at ? V._.shiftKey(day(p.handled_at), V.SAVE_DAYS) : (p.cleared_at ? V._.shiftKey(day(p.cleared_at), 1) : (p.ended_on || today));
  return last < today ? last : today;
}

// السجل اتراجع (log_until) بعد ما يوم اختفاء التنبيه خلص ومفيهوش تصرّف = مفيش تصرّف لسه ممكن يظهر
function reviewed(V: ValueLib, tz: string, cleared: string | null | undefined, log: string | null | undefined): boolean {
  return !!cleared && !!log && (V._.keyInTz(log, tz) || '') > (V._.keyInTz(cleared, tz) || '9');
}
// المشكلة دي مش محتاجة سجل التعديلات تاني؟ (تصرّفها معروف، أو السجل اتراجع) — الأداة والمُشغّل بيطلبوا سجل عناصر اللي لسه محتاجة بس
export function logDone(V: ValueLib, p: VProblem): boolean { return !!p.handled_at || reviewed(V, p.tz || 'UTC', p.cleared_at, p.log_until); }

// تحديث مشكلة شغّالة (final_at فاضي) من أيامها المحفوظة (stored) والأحدث من المصدر (fresh — أرقام المنصة دلوقتي). بيرجّع التعديل على الصف
// (patch)، وصفوف الأيام اللي اتغيّرت بس (rows)، والمبالغ. opts:
//  - today: النهارده بتوقيت المشكلة، وnowMs: الساعة (حد المستقبل للتصرّف)
//  - hot: الإعلان عليه التنبيه العاجل دلوقتي؟
//  - known: سجل التعديلات معروف من وقت التنبيه (أو من آخر مراجعة — log_until). من غيره مبنحكمش بتصرّف، ولا بـ«انتهت دون تصرّف» لحد ما يعدّي
//    SETTLE_DAYS على اختفاء التنبيه (ممكن يكون فيه تصرّف مشفناهوش، ووقت تصرّف أتأخر من الحقيقي كان هيفضل على طول — التصرّف بيتسجّل مرة واحدة)
//  - before: آخر يوم بيتحسب هنا لو فيه مشكلة أحدث على نفس الإعلان (after_on بتاعتها)، وgone: أقدم يوم لسه ممكن يوصل (goneBefore فوق)
//  - actionShare: نصيب يوم التصرّف قبله من أرقام الساعات (لو وصل) — بيتحفظ على المشكلة
// التصرّف على مشكلة لسه رصد خادم بس (alert_source = 'server' — تنبيهها موصلش للمستخدم): «عولجت» بوقت التصرّف، ومن غير توفير (مش ردّ على تنبيهنا —
// «التصرّف أول تعديل بعد التنبيه»). كان بيتوقف على مين شاف التعديل الأول: الأداة المفتوحة مكانتش بتحسبه، والقراءة اليومية كانت بتحسب له توفير
// النهاية (js/value.js «نهاية المشكلة»): التنبيه اختفى (cleared_at) ومرجعش يومين. ended_on = آخر يوم سيئ قبل ما يختفي، وبيتحسب من جديد لحد ما
// تبقى نهائية (المبيعات بتتنسب متأخر: يوم سيئ ممكن يطلع كويس). رجع بعد يومين أو أكتر = دي خلصت، واللي رجع مشكلة جديدة (التحديث الجاي بيسجّلها)
// فجوة من غير قراءة بين آخر مرة شفنا التنبيه (seen_on) وأول مرة شفنا الإعلان من غيره (صلاحية انتهت، أو Google لحد ما الخادم يقراه، أو السجل القديم):
// اختفى في أول يوم منها قبله يومين مكتملين ورا بعض مش سيئين — من غيرها أيامه السيئة بعد ما اتعافى كانت بتتحسب «ضاع» لحد يوم ما الحساب اتفتح
// «ضاع»: لحد التصرّف، أو لحد آخر يوم ممكن يبقى منها بعد ما التنبيه يختفي، أو لحد النهارده وهو لسه موجود.
// الأيام المحفوظة: من البداية بـ٣ أيام لحد آخر يوم محتاجينه (neededTo). يوم محفوظ برّه المدى (التصرّف اتعرف بعد ما أيام بعده
// اتحفظت) بيفضل بأرقامه وخسارته صفر ومن غير توفير. settled = أرقام اليوم اتقرت (fresh) بعد ما نسبه خلص — مش مجرد إن تاريخه عدّى.
// «نهائية» (final_at — القراءة بتسيبها بعدها): الأيام كلها موجودة ومقفولة، والتصرّف معروف أو السجل اتراجع ومفيهوش تصرّف (أو بقى أقدم من أي سجل)
const LOG_EVERY_MS = 12 * 3600000;
export function updateOf(V: ValueLib, p: VProblem, stored: StoredDay[], fresh: VDay[], actions: VAction[],
  opts: { today: string; nowMs: number; known: boolean; hot: boolean; gone: string; before?: string | null; actionShare?: number | null }) {
  const target = Number((p.settings || {}).roasTarget) > 0 ? Number((p.settings || {}).roasTarget) : null;
  const tz = p.tz || 'UTC', lastComplete = V._.shiftKey(opts.today, -1), nowIso = new Date(opts.nowMs).toISOString(), dayOf = (w: string) => V._.keyInTz(w, tz) || opts.today;
  const old: Record<string, StoredDay> = {}, isFresh: Record<string, true> = {};
  (stored || []).forEach((d) => { if (d && d.day) old[d.day] = d; });
  (fresh || []).forEach((d) => { if (d && d.day) isFresh[d.day] = true; });
  const days = mergeDays(stored, fresh), patch: Record<string, unknown> = {};
  const type = V.typeOf(p.ad_type, days);
  if (type !== p.ad_type) patch.ad_type = type;
  // البداية من وقت الرصد (مش وقت ما التنبيه وصل — ممكن يوصل بعده بأيام): بتتصحّح لأقدم بس، لما أيام أقدم توصل
  const st = V.streakStart(days, V._.shiftKey(dayOf(p.detected_at || p.alerted_at), -1), type, target, p.after_on || null);
  const start = st.bad && st.start < p.started_on ? st.start : p.started_on;
  if (start !== p.started_on) patch.started_on = start;
  // التنبيه موجود ولا اختفى. مشكلة اتعالجت وبعدها مشكلة أحدث (التصرّف منفعش): التنبيه بتاع الأحدث
  const had = p.cleared_at || null;
  let cleared = had, back = false;
  if (!p.ended_on && !(opts.before && p.handled_at)) {
    if (opts.hot && had && V._.shiftKey(dayOf(had), V.END_DAYS) <= opts.today) back = true;
    else if (opts.hot) {
      cleared = null;
      if (p.seen_on !== opts.today) patch.seen_on = opts.today;
    } else if (!had) cleared = nowIso;
  }
  if (cleared !== had) patch.cleared_at = cleared;
  let clearDay = cleared ? dayOf(cleared) : null, to: string | null = null;
  if (clearDay) {
    let k = V._.shiftKey(p.seen_on || dayOf(p.alerted_at), 1);
    while (k < clearDay && !V.isOver(days, k, k, type, target)) k = V._.shiftKey(k, 1);
    if (k < clearDay) clearDay = k;
    to = V.lastDayOf(days, clearDay, opts.today);
    if (p.ended_on && p.ended_on > to) to = p.ended_on;
    if (opts.before && opts.before < to) to = opts.before;
    if (to < start) to = start;
  }
  const over = !!clearDay && (!!p.ended_on || back || V.isOver(days, clearDay, opts.today, type, target));
  const end = over && to ? V.lastBad(days, start, to, type, target, p.ended_on) : p.ended_on;
  let handledAt = p.handled_at;
  if (!handledAt && opts.known) {
    const a = firstAction(p, actions, clearDay, tz, V._.keyInTz, opts.nowMs);
    if (a) {
      handledAt = new Date(ms(a.time)).toISOString();
      patch.handled_at = handledAt; patch.action_kind = a.kind; patch.action_level = a.level; patch.status = 'handled';
    }
  }
  // وقت مراجعة السجل بيتكتب مرتين في اليوم بالكتير، وأول ما التنبيه يختفي
  const logMs = ms(p.log_until), checked = reviewed(V, tz, cleared, p.log_until);
  if (!handledAt && opts.known && !checked && (!(logMs > opts.nowMs - LOG_EVERY_MS) || (!!cleared && logMs < ms(cleared)))) patch.log_until = nowIso;
  const sure = !!handledAt || opts.known || checked || back || (!!clearDay && V._.shiftKey(clearDay, V.SETTLE_DAYS) <= opts.today);
  if (over && sure) {
    if (end !== p.ended_on) patch.ended_on = end;
    if (!handledAt && p.status !== 'ended') patch.status = 'ended';
  }
  const share0 = p.action_share != null && isFinite(Number(p.action_share)) ? Number(p.action_share) : null;
  const shareIn = opts.actionShare != null && opts.actionShare >= 0 && opts.actionShare <= 1 ? Math.round(opts.actionShare * 10000) / 10000 : null;
  const share = shareIn != null ? shareIn : share0;
  if (handledAt && share !== share0) patch.action_share = share;
  const am = V.amounts({ start, alertAt: p.alerted_at, handledAt, end: end || to, kind: type, credit: p.alert_source !== 'server' }, days,
    { tz, today: opts.today, actionShare: handledAt ? share : null, gone: opts.gone, cap: opts.before || null });
  const actDay = handledAt ? V._.keyInTz(handledAt, tz) : null;
  // آخر يوم بيتحسب: آخر يوم توفير لو اتعالجت (حتى لو المشكلة خلصت قبله — أيام التوفير بعد التصرّف)، وإلا النهاية، وبالكتير النهارده
  const lastOf = actDay ? V._.shiftKey(actDay, V.SAVE_DAYS) : (end || to || opts.today);
  const lastDay = lastOf < opts.today ? lastOf : opts.today, need = neededTo(V, { handled_at: handledAt, cleared_at: cleared, ended_on: end, tz }, opts.today);
  const keepTo = need > lastDay ? need : lastDay;
  const settleBy = V._.shiftKey(opts.today, -V.SETTLE_DAYS), from = V._.shiftKey(start, -V.BASE_DAYS);
  // يوم التوفير (من الـ ٣ اللي بعد يوم التصرّف والأساس معروف) بيتحفظ بتوفيره حتى لو صفر — «تقدير صفر» غير «مش يوم توفير» (null)
  const savingDay = (k: string) => !!actDay && am.saving != null && k > actDay && k <= V._.shiftKey(actDay, V.SAVE_DAYS) && k <= lastComplete;
  const rows: DayRow[] = [];
  let settledAll = true;
  days.forEach((d) => {
    const o = old[d.day];
    if (d.day < from || (d.day > keepTo && !o)) return;
    const b = am.byDay[d.day];
    const row: DayRow = {
      problem_id: p.id, day: d.day, spend: r2(d.spend), results: r2(d.results), sales: r2(d.sales),
      loss: r2(b ? b.lost : 0), saving_est: savingDay(d.day) ? r2(b ? b.saving : 0) : null,
      settled: (!!isFresh[d.day] && d.day <= settleBy) || !!(o && o.settled) || d.day < opts.gone
    };
    if (d.day >= start && d.day <= lastDay && !row.settled) settledAll = false;
    const same = !!o && r2(o.spend) === row.spend && r2(o.results) === row.results && r2(o.sales) === row.sales && r2(o.loss) === row.loss &&
      (o.saving_est == null ? null : r2(o.saving_est)) === row.saving_est && !!o.settled === row.settled;
    if (!same) rows.push(row);
  });
  // المجاميع على الصف (القائمة بتقراها من غير الأيام). الأيام الناقصة بالعدد (من غير تكرار — يوم الأساس ممكن يبقى يوم خسارة كمان)
  const totals: Record<string, number | null> = {
    lost: r2(am.lost), lost_before: r2(am.lostBefore), saving: am.saving == null ? null : r2(am.saving), missing_days: new Set(am.missing).size
  };
  const was: Record<string, number | null> = {
    lost: r2(Number(p.lost) || 0), lost_before: r2(Number(p.lost_before) || 0), saving: p.saving == null ? null : r2(Number(p.saving)), missing_days: Number(p.missing_days) || 0
  };
  // مشكلة منقولة من السجل القديم (legacy): مبالغها القديمة بتفضل لحد ما أيامها تكمل من المنصة (أرقام ناقصة متتكتبش فوقها)، وبعدها بتتحسب
  // بالتعريفات الجديدة والوسم بيتشال (التصميم المعتمد: «إن تعذّر، يبقى بنسخته القديمة موسوماً»)
  const complete = !am.missing.length;
  if (!p.legacy || complete) Object.keys(totals).forEach((k) => { if (totals[k] !== was[k]) patch[k] = totals[k]; });
  if (p.legacy && complete) patch.legacy = false;
  const ended = !!p.ended_on || !!patch.ended_on;
  const noMore = !!handledAt || (ended && (opts.known || checked || (!!end && end < V._.shiftKey(opts.today, -V.LOG_DAYS))));
  if (am.final && settledAll && noMore) patch.final_at = nowIso;
  return { patch, rows, amounts: am, lastDay };
}

// ---------- التنفيذ على قاعدة البيانات ----------
const LIVE_MAX = 500;      // المشكلات الشغّالة لكل حساب في المرة
const LIST_MAX = 2000;     // سجل الحساب كله في القائمة
const ID_CHUNK = 50;       // أرقام مشكلات في طلب أيام واحد
const PAGE = 1000;         // صفوف الصفحة الواحدة (حد PostgREST في Supabase — max_rows)
const WRITE_CHUNK = 500;
const GET = { method: 'GET' };
const PROBLEM_COLS = 'id,store_id,user_id,platform,account_id,ad_id,ad_name,adset_id,campaign_id,campaign_name,ad_type,kind,status,tz,currency,settings,' +
  'started_on,after_on,detected_at,alerted_at,alert_source,handled_at,action_kind,action_level,action_share,seen_on,cleared_at,log_until,ended_on,lost,lost_before,saving,' +
  'missing_days,final_at,legacy';
const DAY_COLS = 'problem_id,day,spend,results,sales,loss,saving_est,settled';

function ownerFilter(o: Owner): string { return o.store ? 'store_id=eq.' + o.store : 'store_id=is.null&user_id=eq.' + o.user; }
function accountFilter(platform: string, account: string): string { return '&platform=eq.' + platform + '&account_id=eq.' + encodeURIComponent(account); }
// كل صفوف الطلب صفحة صفحة لحد cap: العدد الكلي من Content-Range (count=exact)، فحد الصفوف في الرد (max_rows) ميقطعش النتيجة في صمت.
// path لازم يكون مرتّب بمفتاح فريد (الصفحات بالـ offset)
async function getAll(path: string, cap: number): Promise<any[]> {
  const out: any[] = [];
  let total = Infinity;
  while (out.length < Math.min(total, cap)) {
    const r = await db(path + '&limit=' + Math.min(PAGE, cap - out.length) + '&offset=' + out.length, { method: 'GET', headers: { prefer: 'count=exact' } });
    const m = /\/(\d+)$/.exec(r.headers.get('content-range') || '');
    if (m) total = Number(m[1]);
    const rows = await r.json().catch(() => null);
    if (!Array.isArray(rows)) throw new Error('db rows');
    if (!rows.length) break;
    out.push(...rows);
  }
  return out.slice(0, cap);
}

// وقت تسجيل حساب صاحب السجل في Ads Center (value_since — ترحيل value_ledger): صاحب المتجر لو السجل للمتجر، وإلا صاحب السجل نفسه. null = القراءة
// فشلت أو الحساب مش موجود (recordAccount مبيسجّلش مشكلات جديدة من غيره — كانت ممكن تبدأ قبله)
export async function joinedAt(o: Owner): Promise<string | null> {
  const v = await rpc('value_since', { p_store: o.store, p_user: o.user }).catch(() => null);
  const t = typeof v === 'string' ? Date.parse(v) : NaN;
  return isNaN(t) ? null : new Date(t).toISOString();
}
// صاحب السجل: متجر من متاجر المستخدم حسابه في المنصة دي هو الحساب ده — المفضّل (المتجر المفتوح) لو كده، وإلا اللي بيملكه الأقدم وبعدين اللي
// عضو فيه — وإلا سجله الشخصي. نفس ترتيب الأداة («كل حساب بمتجره» — ui.js ownerStoreOf) والبريد (runner.ts userSettingsOf)، والمفضّل
// بيتقارن بمتاجر المستخدم نفسه بس (متجر مش عضو فيه مبيتقبلش)
export async function ownerOf(user: string, platform: string, account: string, prefer?: unknown): Promise<Owner> {
  const mine = await storesOf(user);
  if (!mine.length) return { store: null, user };
  const accs = await accountsOfStores(mine.map((s) => s.id));
  const hits = mine.filter((s) => (accs[s.id] || {})[platform] === account);
  const pick = hits.filter((s) => s.id === prefer)[0] || hits[0];
  return { store: pick ? pick.id : null, user };
}
// المشكلات اللي لسه بتتحسب (مش نهائية) لصاحب السجل والحساب
export async function liveProblems(o: Owner, platform: string, account: string): Promise<VRow[]> {
  return await getAll('value_problems?' + ownerFilter(o) + accountFilter(platform, account) + '&final_at=is.null&select=' + PROBLEM_COLS + '&order=id.asc', LIVE_MAX);
}
// المشكلات النهائية لإعلانات محددة (التنبيه رجع على إعلان مالوش مشكلة شغّالة — الجديدة بتبدأ بعد آخر يوم محسوب قبلها)
async function finalProblems(o: Owner, platform: string, account: string, ads: string[]): Promise<VRow[]> {
  const out: VRow[] = [];
  for (let i = 0; i < ads.length; i += ID_CHUNK) {
    out.push(...await getAll('value_problems?' + ownerFilter(o) + accountFilter(platform, account) + '&final_at=not.is.null&ad_id=in.(' + ads.slice(i, i + ID_CHUNK).join(',') +
      ')&select=' + PROBLEM_COLS + '&order=id.desc', LIST_MAX));
  }
  return out;
}
function storedDay(r: any): StoredDay {
  return { day: String(r.day), spend: Number(r.spend) || 0, results: Number(r.results) || 0, sales: Number(r.sales) || 0, loss: Number(r.loss) || 0,
    saving_est: r.saving_est == null ? null : Number(r.saving_est), settled: r.settled === true };
}
// أيام مشكلات (كلها، أو في مدى [since، until])
export async function daysOf(ids: number[], since?: string, until?: string): Promise<Record<number, StoredDay[]>> {
  const out: Record<number, StoredDay[]> = {};
  ids.forEach((id) => { out[id] = []; });
  const range = (since ? '&day=gte.' + since : '') + (until ? '&day=lte.' + until : '');
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const part = ids.slice(i, i + ID_CHUNK);
    const rows = await getAll('value_problem_days?problem_id=in.(' + part.join(',') + ')' + range + '&select=' + DAY_COLS + '&order=problem_id.asc,day.asc', 100000);
    rows.forEach((r) => { if (out[r.problem_id]) out[r.problem_id].push(storedDay(r)); });
  }
  return out;
}
// مشكلات جديدة. جهاز تاني (أو البريد) سجّل نفس المشكلة في نفس اللحظة: الفهرس الفريد للمفتوحة بيرفض الدفعة كلها، فواحدة واحدة ونسيب المكررة
async function insertProblems(rows: Record<string, unknown>[]): Promise<number> {
  const post = (b: unknown) => db('value_problems', { method: 'POST', headers: { prefer: 'return=minimal' }, body: JSON.stringify(b) });
  try { await post(rows); return rows.length; } catch (_) { /* واحدة واحدة تحت */ }
  let n = 0;
  for (const row of rows) { try { await post(row); n++; } catch (_) { /* مكررة */ } }
  return n;
}
async function writeDays(rows: DayRow[], now: string): Promise<void> {
  for (let i = 0; i < rows.length; i += WRITE_CHUNK) {
    await db('value_problem_days?on_conflict=problem_id,day', {
      method: 'POST', headers: { prefer: 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify(rows.slice(i, i + WRITE_CHUNK).map((r) => ({ ...r, updated_at: now })))
    });
  }
}
// التعديل بشرط حالة الصف وقت ما اتقرا (التصرّف ونهائية): تحديثين في نفس اللحظة (جهازين، أو البريد والأداة) — اللي يوصل متأخر بيلاقي الصف
// اتغيّر فمبيكتبش فوقه (مثلاً «انتهت دون تصرّف» فوق تصرّف لسه متسجّل). false = متكتبش (التحديث الجاي بيحسبها من الأول)
// ووصول التنبيه (alert_source من 'server') بشرط إنه لسه 'server': تنبيهين في نفس اللحظة (الأداة والبريد) — الأول بس اللي بيتسجّل
async function patchProblem(p: VRow, patch: Record<string, unknown>, now: string): Promise<boolean> {
  const where = 'value_problems?id=eq.' + p.id + '&final_at=is.null' + (p.handled_at ? '&handled_at=not.is.null' : '&handled_at=is.null') +
    (patch.alert_source ? '&alert_source=eq.server' : '');
  try {
    const r = await db(where, { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ ...patch, updated_at: now }) });
    const rows = await r.json().catch(() => null);
    return Array.isArray(rows) && rows.length === 1;
  } catch (_) { return false; }
}
// أيام صفر لإعلان مصرفش خالص في نافذة المصدر (مش في الإعلانات ولا في اللي صرفوا) — لحد النهارده بس
function zeroDays(V: ValueLib, w: { from: string; to: string }, today: string): VDay[] {
  const out: VDay[] = [], last = w.to < today ? w.to : today;
  for (let k = w.from, g = 0; k <= last && g < 100; k = V._.shiftKey(k, 1), g++) out.push({ day: k, spend: 0, results: 0, sales: 0 });
  return out;
}

// تسجيل حساب واحد من مصدر واحد (Ads Center المفتوح 'app'، أو خادمنا 'server' — الفحص العاجل للبريد أو القراءة اليومية):
//  - المشكلات الجديدة من الإعلانات اللي عليها مشكلة دلوقتي (urgent — js/value.js problemsOf)، والبداية الحقيقية من أيام الإعلان (ومش قبل يوم تسجيل
//    الحساب — joinedAt: لو مش معروف مفيش مشكلات جديدة المرة دي). وقت الرصد detected_at ووقت التنبيه alerted_at = دلوقتي. إعلان مش في urgent =
//    تنبيهه مش موجود (المصدر حمّل الحساب كله دلوقتي — تحميل ناقص أو قديم مبيوصلش هنا)
//  - التنبيه وصل: مشكلة رصدها الخادم ولسه موصلتش (alert_source = 'server') والأداة عرضتها دلوقتي (لسه عاجلة) = وقت تنبيهها بيبقى دلوقتي،
//    مرة واحدة وهي لسه مفتوحة ومن غير تصرّف (والبريد في notifyProblems تحت). «التصرّف أول تعديل بعد التنبيه» (التصميم المعتمد): تعديل
//    عمله المستخدم قبل ما التنبيه يوصله مش ردّ على تنبيهنا، ومفيش توفير بيتنسب له
//  - المشكلات الشغّالة: أيامها بأرقام المصدر، والتصرّف من سجل التعديلات، والنهاية، والمبالغ — والأيام اللي اتغيّرت بس بتتكتب
// ads = الإعلانات اللي عند المصدر أيامها. window + spent = نافذة الأرقام اللي المصدر حمّلها كاملة، واللي صرفوا فيها: إعلان مشكلة مش في
// الاتنين مصرفش في النافذة (أيام صفر). من غيرهم الإعلان الغايب أيامه بتفضل زي ما هي (ممكن المصدر محمّلهوش — مش صفر).
// actions = سجل التعديلات من وقت since (null = مش معروف — مفيش حكم بتصرّف ولا بنهاية). shares = نصيب يوم التصرّف من الساعات لكل مشكلة.
// يوم أرقامه اتقفلت (settled) مبيتغيّرش إلا من قراءة الخادم (المرجع) — الأداة بتحدّث اللي لسه بيتنسب بس
export type RecordInput = {
  owner: Owner; platform: string; account: string; tz: string; currency: string | null; target: number | null; settings: Record<string, unknown>;
  ads: Record<string, VAd>; urgent: Hot[]; actions: { since: string; list: VAction[] } | null;
  window: { from: string; to: string } | null; spent: Record<string, true> | null; shares: Record<string, number> | null;
  source: Source; nowMs: number;
};
export async function recordAccount(V: ValueLib, x: RecordInput): Promise<{ created: number; changed: number; failed: number; days: number }> {
  const out = { created: 0, changed: 0, failed: 0, days: 0 };
  const nowIso = new Date(x.nowMs).toISOString();
  let live = await liveProblems(x.owner, x.platform, x.account);
  const hot: Record<string, true> = {}, day0 = V._.keyInTz(nowIso, x.tz) || nowIso.slice(0, 10);
  x.urgent.forEach((h) => { hot[h.ad] = true; });
  // عليه تنبيه ومالوش مشكلة لسه شغّالة
  const open = x.urgent.filter((h) => !!x.ads[h.ad] && !live.some((p) => p.ad_id === h.ad && !coveredOf(V, p, day0)));
  const joined = open.length ? await joinedAt(x.owner) : null;
  if (open.length && joined) {
    const prior = live.concat(await finalProblems(x.owner, x.platform, x.account, [...new Set(open.map((h) => h.ad))]));
    const fresh = newProblems(V, prior, open, x.ads, {
      owner: x.owner, platform: x.platform, account: x.account, tz: x.tz, currency: x.currency, target: x.target, settings: x.settings, now: nowIso, source: x.source, joined
    });
    if (fresh.length) {
      out.created = await insertProblems(fresh);
      live = await liveProblems(x.owner, x.platform, x.account);
    }
  }
  if (!live.length) return out;
  const stored = await daysOf(live.map((p) => p.id));
  const writes: DayRow[] = [], patches: { p: VRow; patch: Record<string, unknown> }[] = [];
  // المشكلة الأحدث على نفس الإعلان بتبدأ بعد after_on: اللي قبلها مبيتحسبش فيها يوم بعده
  const later = (a: VRow, b: VRow) => ms(a.detected_at) > ms(b.detected_at) || (ms(a.detected_at) === ms(b.detected_at) && a.id > b.id);
  const capOf = (p: VRow) => live.filter((q) => q.ad_id === p.ad_id && q.id !== p.id && later(q, p)).map((q) => q.after_on || V._.shiftKey(q.started_on, -1)).sort()[0] || null;
  for (const p0 of live) {
    // التنبيه وصل دلوقتي (الأداة عرضت مشكلة رصدها الخادم): الحساب كله بوقت التنبيه الجديد
    const reached = x.source === 'app' && p0.alert_source === 'server' && p0.status === 'open' && !p0.handled_at && !!hot[p0.ad_id];
    // المنقولة من السجل القديم توقيتها تقديري (ad_accounts فيها حسابات Meta بس): أول قراءة من الخادم بتصحّحه بتوقيت الحساب
    const tzNew = x.source === 'server' && p0.legacy && x.tz !== p0.tz ? x.tz : null;
    const p: VRow = { ...p0, ...(reached ? { alerted_at: nowIso, alert_source: 'app' as Source } : {}), ...(tzNew ? { tz: tzNew } : {}) };
    const today = V._.keyInTz(nowIso, p.tz) || nowIso.slice(0, 10);
    const have = stored[p.id] || [];
    const closed: Record<string, true> = {};
    have.forEach((d) => { if (d.settled) closed[d.day] = true; });
    const ad = x.ads[p.ad_id];
    let freshDays: VDay[] = ad ? ad.days : (x.window && x.spent && !x.spent[p.ad_id] ? zeroDays(V, x.window, today) : []);
    if (x.source !== 'server') freshDays = freshDays.filter((d) => !closed[d.day]);
    // السجل بيغطّي من وقت التنبيه، أو من آخر مراجعة ليه (مشكلة أقدم من مدة السجل: ٣٠ يوم للخادم، و٨ لـ Meta في الأداة)
    const known = !!x.actions && ms(x.actions.since) <= Math.max(ms(p.alerted_at) || 0, ms(p.log_until) || 0);
    const share = x.shares && x.shares[String(p.id)] != null ? x.shares[String(p.id)] : null;
    const u = updateOf(V, p, have, freshDays, known && x.actions ? x.actions.list : [],
      { today, nowMs: x.nowMs, known, hot: !!hot[p.ad_id], gone: goneBefore(V, !!p.legacy, today), before: capOf(p0), actionShare: share });
    if (reached) { u.patch.alerted_at = nowIso; u.patch.alert_source = 'app'; }
    if (tzNew) u.patch.tz = tzNew;
    // اسم الإعلان وحملته ومجموعته لو ناقصين في السجل (المنقول من السجل القديم مكانش بيحفظ أسماء، أو المصدر مكانش عارفهم وقتها)
    if (ad) {
      if (!p.ad_name && ad.name) u.patch.ad_name = ad.name;
      if (!p.campaign_name && ad.campaignName) u.patch.campaign_name = ad.campaignName;
      if (!p.adset_id && ad.adsetId) u.patch.adset_id = ad.adsetId;
      if (!p.campaign_id && ad.campaignId) u.patch.campaign_id = ad.campaignId;
    }
    writes.push(...u.rows);
    // الشرط على الصف بحالته وقت القراءة (p0): «لسه 'server'» لو التنبيه جزء من التعديل
    if (Object.keys(u.patch).length) patches.push({ p: p0, patch: u.patch });
  }
  // الأيام الأول وبعدها الصف: لو كتابة الأيام فشلت مفيش مشكلة بتبقى «نهائية» على أيام قديمة
  await writeDays(writes, nowIso);
  out.days = writes.length;
  for (const x2 of patches) { if (await patchProblem(x2.p, x2.patch, nowIso)) out.changed++; else out.failed++; }
  return out;
}
// الرسالة العاجلة اتبعتت (runner.ts sendUrgent): المشكلات اللي فيها (جديدة أو تذكير) ولسه رصد خادم بس (alert_source = 'server')، وتنبيهها قايم
// ومن غير تصرّف = وصلت بالبريد في وقت الإرسال (مرة واحدة — التنبيه الأول بس). مجاميعها بتتحسب بالوقت الجديد في التحديث الجاي (الفحص الجاي
// أو الأداة أو القراءة اليومية). بيرجّع عدد اللي اتحدّثت
export async function notifyProblems(owner: Owner, platform: string, account: string, adIds: string[], atIso: string): Promise<number> {
  const ids = [...new Set(adIds.filter((id) => AD_ID.test(id)))];
  let n = 0;
  for (let i = 0; i < ids.length; i += ID_CHUNK) {
    const r = await db('value_problems?' + ownerFilter(owner) + accountFilter(platform, account) + '&ad_id=in.(' + ids.slice(i, i + ID_CHUNK).join(',') + ')' +
      '&final_at=is.null&status=eq.open&handled_at=is.null&cleared_at=is.null&alert_source=eq.server',
      { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify({ alerted_at: atIso, alert_source: 'email', updated_at: atIso }) });
    const rows = await r.json().catch(() => null);
    n += Array.isArray(rows) ? rows.length : 0;
  }
  return n;
}

// ---------- العمليات من الأداة ----------
// كل العمليات لصاحب الدخول، وvalue.sync و value.list بإثبات الوصول للحساب من المنصة نفسها (settings.ts verifyAccount — مفتاح المنصة).
// السجل لصاحبه (ownerOf فوق): متجر الحساب من متاجر المستخدم، أو سجله الشخصي.
//   value.list    ← { platform, accountId, platformToken, loginCustomerId?, store?, since?, until?, problem? }
//                   → { consent, joined, tracked, problems }: مشكلات الحساب بمجاميعها (period لما since/until يوصلوا — مبلغ كل يوم في فترته)، وأيام
//                   مشكلة واحدة كاملة لما problem يوصل (القائمة التفصيلية). consent = التسجيل شغّال للحساب ده (valueOn)، وjoined = وقت تسجيل حساب
//                   صاحب السجل (joinedAt — المشكلات مبتبدأش قبل يومه)
//   value.sync    ← نفس الإثبات + { tz, day, currency?, sales, ads, urgent, actions, window?, spent?, shares?, sealed?, resume? } → نفس رد value.list
//                   بعد التسجيل. resume: المستخدم ضغط «استأنفها» (القراءة اليومية اللي كان وقّفها)
//                   (لو التسجيل شغّال للحساب ده بس — valueOn: وقّفه = قراءة بس، والأداة بتعرض «شغّله من جديد»)
//                   day: آخر يوم في أرقام الأداة — تبويب مفتوح من امبارح (مش النهارده بتوقيت الحساب) مبيتسجّلش منه حاجة؛
//                   ads: [{ id, name?, adset?, campaign?, campaignName?, days: [[يوم، إنفاق، نتائج، مبيعات]] }] — إعلانات المشكلات وإعلانات
//                   المشكلات الشغّالة؛ urgent: [{ ad, code }] الإعلانات اللي عليها مشكلة دلوقتي (js/value.js problemsOf)؛ actions: { since, list } | null؛
//                   window + spent: النافذة اللي اتحمّلت كاملة واللي صرفوا فيها؛ shares: { رقم المشكلة: نصيب يوم التصرّف من الساعات }
//   value.untrack ← { platform, accountId } → { ok }   إيقاف القراءة اليومية للحساب (من غير مفتاح منصة — الوصول ممكن يكون ضاع أصلاً): بتفضل
//                   واقفة (status 'off') لحد ما المستخدم يستأنفها بنفسه، وصلاحيته بتتمسح لو الحساب مش في الملخص بالبريد
//   value.stop    ← {} → { ok }   «أوقف التسجيل كله»: سحب الموافقة في كل الحسابات، والمتابعات كلها وصلاحياتها (stopAll تحت)
export type ValueEngine = () => Promise<{
  V: ValueLib;
  settingsOf: (owner: Owner, platform: string, account: string, currency: string | null) => Promise<Record<string, unknown> | null>;
}>;
const PLATFORMS = ['meta', 'snapchat', 'google'];
const MAX_ADS = 400, MAX_AD_DAYS = 400, MAX_DAYS = 6000, MAX_URGENT = 2000, MAX_ACTIONS = 3000, MAX_SPENT = 5000, MAX_SHARES = 500;
const MAX_MONEY = 1e11, BACK_DAYS = 400, WINDOW_DAYS = 62, PERIOD_DAYS = 800;
const LEVELS: Record<string, string> = { ad: 'ad', adset: 'adset', adsquad: 'adset', campaign: 'campaign' };
function validDay(s: unknown): s is string {
  return typeof s === 'string' && DAY.test(s) && new Date(s + 'T00:00:00Z').toISOString().slice(0, 10) === s;
}
function money(v: unknown): v is number { return typeof v === 'number' && isFinite(v) && v >= 0 && v < MAX_MONEY; }
function cleanTz(v: unknown): string | null {
  if (typeof v !== 'string' || v.length > 64 || !/^[A-Za-z_]+(\/[A-Za-z0-9_+-]+){0,2}$/.test(v)) return null;
  try { new Intl.DateTimeFormat('en-US', { timeZone: v }); return v; } catch (_) { return null; }
}
function optId(v: unknown): string | null | undefined {
  if (v == null) return null;
  return typeof v === 'string' && AD_ID.test(v) ? v : undefined;
}

// طلب التسجيل بعد التنظيف — أي شكل غريب = رفض الطلب كله (مبنسجّلش أرقام ناقصة أو غلط). العملة الغلط بس بتتشال.
// stale = أرقام الأداة لحد يوم غير النهارده (تبويب مفتوح من امبارح): أقدم من اللي القراءة اليومية كتبته، وحكمها على أسبوع قديم، وسجل تعديلاتها ناقص
// آخر اليوم — مبيتسجّلش منها حاجة
export type SyncInput = {
  tz: string; today: string; stale: boolean; currency: string | null; sales: boolean; ads: Record<string, VAd>; urgent: Hot[];
  actions: { since: string; list: VAction[] } | null; window: { from: string; to: string } | null; spent: Record<string, true> | null;
  shares: Record<string, number> | null;
};
export function cleanSync(b: any, V: ValueLib, nowMs: number): SyncInput | null {
  if (!b || typeof b !== 'object') return null;
  const tz = cleanTz(b.tz);
  const today = tz ? V._.keyInTz(new Date(nowMs).toISOString(), tz) : null;
  if (!tz || !today || !validDay(b.day)) return null;
  const lo = V._.shiftKey(today, -BACK_DAYS), hi = V._.shiftKey(today, 1);
  const currency = typeof b.currency === 'string' && /^[A-Z]{3}$/.test(b.currency) ? b.currency : null;
  const sales = b.sales === true;
  if (!Array.isArray(b.ads) || b.ads.length > MAX_ADS) return null;
  const ads: Record<string, VAd> = {};
  let total = 0;
  for (const a of b.ads) {
    if (!a || typeof a !== 'object' || typeof a.id !== 'string' || !AD_ID.test(a.id) || ads[a.id]) return null;
    if (!Array.isArray(a.days) || a.days.length > MAX_AD_DAYS || (total += a.days.length) > MAX_DAYS) return null;
    const adset = optId(a.adset), campaign = optId(a.campaign);
    if (adset === undefined || campaign === undefined) return null;
    const days: VDay[] = [], seen: Record<string, true> = {};
    for (const d of a.days) {
      if (!Array.isArray(d) || d.length !== 4 || !validDay(d[0]) || d[0] < lo || d[0] > hi || seen[d[0]] || !money(d[1]) || !money(d[2]) || !money(d[3])) return null;
      seen[d[0]] = true;
      days.push({ day: d[0], spend: d[1], results: d[2], sales: d[3] });
    }
    days.sort((x, y) => (x.day < y.day ? -1 : 1));
    ads[a.id] = buildAd(a.id, a.name, adset, campaign, a.campaignName, days, sales);
  }
  if (!Array.isArray(b.urgent) || b.urgent.length > MAX_URGENT) return null;
  const urgent: Hot[] = [];
  for (const u of b.urgent) {
    if (!u || typeof u.code !== 'string' || !/^[a-z-]{1,24}$/.test(u.code) || typeof u.ad !== 'string' || !AD_ID.test(u.ad)) return null;
    urgent.push({ ad: u.ad, code: u.code });
  }
  let actions: SyncInput['actions'] = null;
  if (b.actions != null) {
    const a = b.actions;
    if (typeof a !== 'object' || typeof a.since !== 'string' || a.since.length > 40 || isNaN(ms(a.since)) || !Array.isArray(a.list) || a.list.length > MAX_ACTIONS) return null;
    const list: VAction[] = [];
    for (const x of a.list) {
      if (!x || typeof x.level !== 'string' || !LEVELS[x.level] || typeof x.id !== 'string' || !AD_ID.test(x.id) || typeof x.kind !== 'string' ||
        !/^[a-z_]{1,24}$/.test(x.kind) || typeof x.time !== 'string' || x.time.length > 40 || isNaN(ms(x.time))) return null;
      if ((x.from != null && !money(x.from)) || (x.to != null && !money(x.to))) return null;
      list.push({ level: LEVELS[x.level], id: x.id, kind: x.kind, time: x.time, from: x.from == null ? null : x.from, to: x.to == null ? null : x.to });
    }
    actions = { since: new Date(ms(a.since)).toISOString(), list };
  }
  let window: SyncInput['window'] = null, spent: SyncInput['spent'] = null;
  if (b.window != null || b.spent != null) {
    const w = b.window;
    if (!w || !validDay(w.from) || !validDay(w.to) || w.from > w.to || w.to > hi || w.from < V._.shiftKey(w.to, -WINDOW_DAYS)) return null;
    if (!Array.isArray(b.spent) || b.spent.length > MAX_SPENT || !b.spent.every((id: unknown) => typeof id === 'string' && AD_ID.test(id))) return null;
    window = { from: w.from, to: w.to };
    const s: Record<string, true> = {};
    b.spent.forEach((id: string) => { s[id] = true; });
    spent = s;
  }
  let shares: SyncInput['shares'] = null;
  if (b.shares != null) {
    if (typeof b.shares !== 'object' || Array.isArray(b.shares) || Object.keys(b.shares).length > MAX_SHARES) return null;
    const s: Record<string, number> = {};
    for (const k of Object.keys(b.shares)) {
      const v = b.shares[k];
      if (!/^[1-9]\d{0,14}$/.test(k) || typeof v !== 'number' || !(v >= 0 && v <= 1)) return null;
      s[k] = v;
    }
    shares = s;
  }
  return { tz, today, stale: b.day !== today, currency, sales, ads, urgent, actions, window, spent, shares };
}

// التسجيل شغّال للمنصة دي؟ لوحده من غير ما المستخدم يضغط حاجة (قرار صاحب المنتج ٨ ديسمبر ٢٠٢٦: «يبدأ التسجيل تلقائياً… الغاء فكرة ان يضغطوا حسناً»):
//  - Meta وSnapchat: بعد ما ملاحظته تظهر له في Ads Center (prefs.valueSeen3 — الأداة بتسجّلها أول ما تظهر، من غير زرار). سياسة الخصوصية اللي
//    وافق عليها قبل كده بتوعد «نوضّح التغيير قبل تفعيله». واللي انضم بالشروط الجديدة بتتسجّل له لوحدها (settings.ts usettings.get)
//  - Google: بعد موافقته على سياسة الخصوصية المحدّثة (prefs.valueAck3: طلب الانضمام بشروطها، أو أول دخول بعدها — auth.ts login.verify، أو
//    «شغّله من جديد») — سياسة بيانات مستخدمي Google API: «prompt them to consent to an updated privacy policy before you make use of Google user
//    data in a new way». valueAck3 بتغطّي المنصات كلها (السياسة نفسها)
//  - valueOff = وقّف التسجيل كله (stopAll تحت) — بتغلب أي حاجة. والسجل بيتحسب من يوم تسجيل حسابه (joinedAt فوق)، مش من يوم ما التسجيل بدأ
//  - daily = القراءة اليومية (trackAccount تحت والمُشغّل): لـ Google بعد الموافقة على السياسة اللي فيها قراءتها اليومية (prefs.valueAck4 — ١٣ ديسمبر
//    ٢٠٢٦: طلب الانضمام بشروطها، أو أول دخول بعدها، أو «شغّله من جديد»). نسخة مفتاح Google على خادمنا لكل حساب بيتفتح استخدام جديد لبيانات Google
//    (نفس السياسة فوق) — السياسة اللي اتوافق عليها بـ valueAck3 كانت بتقول «لا نقرأ حسابات Google يومياً». والسجل من فتح Ads Center زي ما هو
//    (valueAck3 كفاية). Meta وSnapchat القراءة اليومية زي التسجيل
// من سجل المستخدم نفسه — مش من الطلب. المُشغّل بيسأل نفس السؤال (runner.ts): مفيش كتابة في «ما حققته» والتسجيل مش شغّال. رد مش مفهوم = خطأ
// مش «لأ»: المُشغّل بيشيل متابعة اللي «لأ»
export async function valueOn(user: string, platform: string, daily = false): Promise<boolean> {
  const rows = await (await db('user_settings?user_id=eq.' + user + '&select=settings', GET)).json();
  if (!Array.isArray(rows)) throw new Error('settings reply');
  const s = rows[0] && rows[0].settings, p = s && typeof s === 'object' && s.prefs && typeof s.prefs === 'object' ? s.prefs : {};
  if (p.valueOff === true) return false;
  if (platform === 'google' && daily) return p.valueAck4 === true;
  return p.valueAck3 === true || p.valueAck4 === true || (platform !== 'google' && p.valueSeen3 === true);
}

// صلاحية القراءة اليومية للحساب (والتسجيل شغّال — valueOn): Meta = المفتاح الطويل بنفس طريقة الملخص (digest.ts storeToken — صف واحد للحساب بيشاركه
// الملخص)، وSnapchat وGoogle = النسخة المقفولة (storeSealed). بتتجدد مرة في اليوم بالكتير: Meta لو اتحفظت من أقل من يوم (مفيش طلب تبديل لـ Meta مع كل
// تحديث)، وSnapchat وGoogle لو انتهاؤها عندنا لسه أكتر من ٥٩ يوم (المُشغّل بيدوّر النسخة مع كل استخدام من غير ما يمد الانتهاء — فوقت التحديث مش
// بيقول حاجة). والحساب في value_accounts بمتجره وتوقيته. Google من ١٣ ديسمبر ٢٠٢٦ (بعد «Google في البريد»)، وبموافقة القراءة اليومية بس
// (valueOn بـ daily — من غيرها سجله بيتحدّث من فتح Ads Center زي الأول، ومفيش نسخة بتتحفظ).
// المستخدم وقّفها (status 'off' — untrack تحت): فتح الحساب مبيرجّعهاش ومفيش صلاحية بتتحفظ، لحد ما هو يستأنفها (resume). والكتابة بشرط «لسه مش
// واقفة»: ضغط «أوقف» (أو فصل المنصة) والطلب ده شغّال = مفيش كتابة، والصلاحية اللي لسه اتحفظت بتتمسح. وبعد الكتابة valueOn بتتسأل تاني:
// «أوقف التسجيل كله» والطلب شغّال = المتابعة اللي لسه اتكتبت بتتشال هي وصلاحيتها
const RENEW_MS = 86400000, SEALED_KEEP_MS = 60 * 86400000;
// الصلاحية المحفوظة للحساب بتتمسح لو مش محتاجها الملخص بالبريد (نفس الصف للاتنين)
async function dropAccess(user: string, platform: string, account: string): Promise<void> {
  const r = await db('user_digest_accounts?user_id=eq.' + user + accountFilter(platform, account) + '&select=account_id', GET);
  const rows = await r.json().catch(() => null);
  if (Array.isArray(rows) && rows.length) return;
  if (platform === 'meta') await rpc('vault_user_delete', { p_user: user, p_account: account });
  else await rpc('vault_sealed_delete', { p_user: user, p_platform: platform, p_account: account });
}
// متابعة حساب التسجيل مش شغّال لصاحبها (وقّف التسجيل كله، أو سجله اتمسح بعد ١٢ شهر): بتتشال هي وصلاحيتها. اللي المستخدم وقّف قراءته بنفسه ('off') صفّه
// بيفضل — لو رجع شغّل التسجيل، الحساب ده لسه واقف زي ما سابه. والمُشغّل بينادي نفس الدالة (runner.ts valueRead): خطوة وقعت في نص الإيقاف بتكمّل
export async function dropTrack(user: string, platform: string, account: string): Promise<void> {
  await db('value_accounts?user_id=eq.' + user + accountFilter(platform, account) + '&status=neq.off', { method: 'DELETE' });
  await dropAccess(user, platform, account);
}
export async function trackAccount(user: string, owner: Owner, platform: string, account: string, body: any, tz: string): Promise<'ok' | 'failed' | 'skip' | 'off'> {
  if (platform !== 'meta' && platform !== 'snapchat' && platform !== 'google') return 'skip';
  if (platform === 'google' && !(await valueOn(user, platform, true))) return 'skip';
  const where = 'value_accounts?user_id=eq.' + user + accountFilter(platform, account), resume = body.resume === true;
  const rowNow = async () => {
    const rows = await (await db(where + '&select=store_id,tz,status', GET)).json().catch(() => null);
    return Array.isArray(rows) && rows[0] ? rows[0] : null;
  };
  const row = await rowNow();
  if (row && row.status === 'off' && !resume) return 'off';
  const st = await rpc(platform === 'meta' ? 'vault_user_status' : 'vault_sealed_status', { p_user: user });
  const tok = (Array.isArray(st) ? st : []).filter((t: any) => t && t.account_id === account && (platform === 'meta' || t.platform === platform))[0];
  const now = Date.now();
  const fresh = !!tok && !tok.last_error && (platform === 'meta' ? Date.parse(tok.updated_at) > now - RENEW_MS : Date.parse(tok.expires_at) > now + SEALED_KEEP_MS - RENEW_MS);
  if (fresh && row && row.status === 'ok' && row.store_id === owner.store && row.tz === tz) return 'ok';
  if (!fresh) {
    if (platform === 'meta') {
      if (!(await storeToken(user, body.platformToken, account))) return 'failed';
    } else {
      if (typeof body.sealed !== 'string' || body.sealed.length > 4096 || !SEALED.test(body.sealed)) return 'failed';
      await storeSealed(user, platform, account, body.sealed);
    }
  }
  const iso = new Date(now).toISOString();
  const up: Record<string, unknown> = { store_id: owner.store, tz, opened_at: iso, status: 'ok', error: null };
  // جديد أو كان واقف (الوصول ضاع، أو المستخدم استأنفها): القراءة الجاية دلوقتي
  if (!row || row.status !== 'ok') up.next_at = iso;
  const w = row
    ? await db(where + (resume ? '' : '&status=neq.off'), { method: 'PATCH', headers: { prefer: 'return=representation' }, body: JSON.stringify(up) })
    : await db('value_accounts?on_conflict=user_id,platform,account_id', { method: 'POST', headers: { prefer: 'resolution=ignore-duplicates,return=representation' },
      body: JSON.stringify({ user_id: user, platform, account_id: account, ...up }) });
  const wrote = await w.json().catch(() => null);
  // مكتبناش: جهاز تاني سجّله في نفس اللحظة (شغّال = تمام)، أو المستخدم وقّفها أو فصل المنصة والطلب ده شغّال
  const later = Array.isArray(wrote) && wrote.length ? wrote[0] : await rowNow();
  if (later && later.status !== 'off' && (await valueOn(user, platform, true))) return 'ok';
  await dropTrack(user, platform, account);
  return 'off';
}

// القراءة اليومية للحساب ده في السجل ده: حد من أصحابه بيقراه؟ (متجر: أي عضو تابعه؛ شخصي: صاحبه). الأحسن حالة، وآخر يوم اتقرا، وown = متابعة
// المستخدم نفسه (null = مش متابعه، و'off' = وقّفها) — بصفّه هو مهما كان متجره وقتها (الحساب ممكن يكون اتنقل لمتجر تاني بعدها)، وothers = عضو
// تاني في المتجر بيقراه بصلاحيته
async function trackedOf(owner: Owner, platform: string, account: string): Promise<{ status: string; readOn: string | null; own: string | null; others: boolean } | null> {
  const r = await db('value_accounts?' + (owner.store ? 'or=(store_id.eq.' + owner.store + ',user_id.eq.' + owner.user + ')' : 'user_id=eq.' + owner.user) +
    accountFilter(platform, account) + '&select=user_id,status,read_on', GET);
  const rows: any[] = (await r.json().catch(() => null)) || [];
  if (!Array.isArray(rows) || !rows.length) return null;
  const rank: Record<string, number> = { ok: 0, error: 1, lost: 2, off: 3 };
  rows.sort((a, b) => (rank[a.status] ?? 4) - (rank[b.status] ?? 4));
  const reads = rows.map((x) => x.read_on).filter(Boolean).sort(), own = rows.filter((x) => x.user_id === owner.user)[0];
  return { status: rows[0].status, readOn: reads.length ? reads[reads.length - 1] : null, own: own ? own.status : null,
    others: rows.some((x) => x.user_id !== owner.user && x.status === 'ok') };
}

// الحالة للعرض: التنبيه اختفى وراجعنا السجل بعدها ومفيهوش تصرّف = «انتهت دون تصرّف» على طول (في القاعدة بتفضل مفتوحة لحد ما يتأكد إنه مرجعش — updateOf).
// السجل لسه متراجعش = «تحتاج تدخّلك» زي ما هي: إعلان وقّفه المستخدم من دقيقة كان هيتقال عليه «دون تصرّف» لحد ما السجل يوصل
// needLog = الأداة محتاجة تبعت سجل تعديلات عناصرها (logDone فوق)
function problemOut(V: ValueLib, p: VRow) {
  const num = (v: unknown) => (v == null ? null : Number(v)), quiet = p.status === 'open' && !!p.cleared_at && ms(p.log_until) >= ms(p.cleared_at);
  return {
    id: p.id, ad: p.ad_id, adName: p.ad_name, adset: p.adset_id, campaign: p.campaign_id, campaignName: p.campaign_name, type: p.ad_type, kind: p.kind,
    status: quiet ? 'ended' : p.status, tz: p.tz, currency: p.currency, settings: p.settings || {}, startedOn: p.started_on, detectedAt: p.detected_at, alertedAt: p.alerted_at, source: p.alert_source,
    handledAt: p.handled_at, actionKind: p.action_kind, actionLevel: p.action_level, actionShare: num(p.action_share), endedOn: p.ended_on, final: !!p.final_at, legacy: !!p.legacy,
    needLog: !p.final_at && !logDone(V, p),
    lost: Number(p.lost) || 0, lostBefore: Number(p.lost_before) || 0, saving: num(p.saving), missing: Number(p.missing_days) || 0
  };
}
// السجل للعرض: المشكلات بمجاميعها المحفوظة. الفترة [since، until] = مجموع أيامها هي (قرار ٦ ديسمبر: مبلغ كل يوم في فترته) — بتتقري الأيام
// اللي في الفترة بس، للمشكلات اللي ممكن يكون ليها أيام فيها. وproblem = أيام مشكلة واحدة كاملة (القائمة التفصيلية لما تتفتح)
async function listOf(V: ValueLib, owner: Owner, platform: string, account: string, body: any, nowMs: number) {
  const rows: VRow[] = await getAll('value_problems?' + ownerFilter(owner) + accountFilter(platform, account) + '&select=' + PROBLEM_COLS +
    '&order=alerted_at.desc,id.desc', LIST_MAX);
  const problems: any[] = rows.map((p) => problemOut(V, p));
  const since = validDay(body && body.since) ? body.since : null, until = validDay(body && body.until) ? body.until : null;
  const nowIso = new Date(nowMs).toISOString();
  if (since && until && since <= until && V._.shiftKey(since, PERIOD_DAYS) >= until) {
    const lastOf = (p: VRow) => {
      const act = p.handled_at ? V._.keyInTz(p.handled_at, p.tz) : null;
      return act ? V._.shiftKey(act, V.SAVE_DAYS) : (p.ended_on || V._.keyInTz(nowIso, p.tz) || until);
    };
    const near = rows.filter((p) => V._.shiftKey(p.started_on, -V.BASE_DAYS) <= until && lastOf(p) >= since);
    const days = await daysOf(near.map((p) => p.id), since, until);
    const byId: Record<number, any> = {};
    problems.forEach((x) => { byId[x.id] = x; });
    near.forEach((p) => {
      const alertDay = V._.keyInTz(p.alerted_at, p.tz) || p.started_on;
      const sum = { lost: 0, lostBefore: 0, saving: 0 };
      (days[p.id] || []).forEach((d) => {
        sum.lost += d.loss;
        if (d.day < alertDay) sum.lostBefore += d.loss;
        sum.saving += d.saving_est || 0;
      });
      byId[p.id].period = { lost: r2(sum.lost), lostBefore: r2(sum.lostBefore), saving: r2(sum.saving) };
    });
  }
  const one = body && Number.isSafeInteger(body.problem) && body.problem > 0 ? rows.filter((p) => p.id === body.problem)[0] : null;
  if (one) {
    const days = (await daysOf([one.id]))[one.id] || [];
    problems.filter((x) => x.id === one.id)[0].days = days.map((d) => ({ day: d.day, spend: d.spend, results: d.results, sales: d.sales, loss: d.loss, saving: d.saving_est, settled: d.settled }));
  }
  return { joined: await joinedAt(owner), tracked: await trackedOf(owner, platform, account), problems };
}

// «أوقف القراءة اليومية»: بتفضل واقفة (status 'off' — مش صف ممسوح: فتح الحساب كان هيرجّعها لوحدها)، وقراءة شغّالة دلوقتي مبتشغّلهاش تاني
// (runner.ts valueDone). صف موجود بس — المتابعة بتبدأ من value.sync بإثبات الوصول للحساب
async function untrack(body: any, user: string, origin: string | null): Promise<Response> {
  const platform = body && body.platform, account = body && body.accountId;
  if (PLATFORMS.indexOf(platform) < 0 || typeof account !== 'string' || !AD_ID.test(account)) return reply(400, { error: 'account' }, origin);
  await db('value_accounts?user_id=eq.' + user + accountFilter(platform, account),
    { method: 'PATCH', headers: { prefer: 'return=minimal' }, body: JSON.stringify({ status: 'off', error: null, claimed_until: null }) });
  await dropAccess(user, platform, account);
  return reply(200, { ok: true }, origin);
}

// «أوقف التسجيل كله» — سحب الموافقة لازم يبقى بسهولة إعطائها (GDPR المادة ٧(٣)، واللائحة التنفيذية لنظام حماية البيانات الشخصية السعودي المادة
// ١٢). العلامة في سجل المستخدم الأول (valueOn بيشوفها في الأداة والبريد والقراءة اليومية)، وبعدها المتابعات كلها وصلاحياتها (إلا اللي
// الملخص بالبريد محتاجها). اللي اتسجّل بيفضل — حذفه بطلب (سياسة الخصوصية)، وسجل المتجر بتاع المتجر وفريقه
async function stopAll(user: string, origin: string | null): Promise<Response> {
  await rpc('user_settings_apply', { p_user: user, p_base: null, p_changes: { prefs: { valueOff: true } }, p_goals: null, p_asked: false });
  const rows = await (await db('value_accounts?user_id=eq.' + user + '&select=platform,account_id', GET)).json();
  await Promise.all((Array.isArray(rows) ? rows : []).map((x: any) => dropTrack(user, x.platform, x.account_id)));
  return reply(200, { ok: true }, origin);
}

export async function handleValue(action: string, body: any, userId: string, origin: string | null, engine: ValueEngine): Promise<Response> {
  if (typeof userId !== 'string' || !USER_ID.test(userId)) return reply(401, { error: 'login', code: 'LOGIN' }, origin);
  if (action === 'value.untrack') return await untrack(body, userId, origin);
  if (action === 'value.stop') return await stopAll(userId, origin);
  if (action !== 'value.sync' && action !== 'value.list') return reply(400, { error: 'action' }, origin);
  const acc = await verifyAccount(body, origin);
  if (acc instanceof Response) return acc;
  let eng: Awaited<ReturnType<ValueEngine>>;
  try { eng = await engine(); } catch (_) { return reply(503, { error: 'engine' }, origin); }
  const nowMs = Date.now();
  const owner = await ownerOf(userId, acc.platform, acc.id, body.store);
  const consent = await valueOn(userId, acc.platform);
  let track: string | null = null;
  if (action === 'value.sync') {
    const x = cleanSync(body, eng.V, nowMs);
    if (!x) return reply(400, { error: 'input' }, origin);
    if (consent && !x.stale) {
      const acs = await eng.settingsOf(owner, acc.platform, acc.id, x.currency);
      const target = acs && Number(acs.roasTarget) > 0 ? Number(acs.roasTarget) : null;
      await recordAccount(eng.V, {
        owner, platform: acc.platform, account: acc.id, tz: x.tz, currency: x.currency, target, settings: acs || {}, ads: x.ads, urgent: x.urgent,
        actions: x.actions, window: x.window, spent: x.spent, shares: x.shares, source: 'app', nowMs
      });
    }
    if (consent) track = await trackAccount(userId, owner, acc.platform, acc.id, body, x.tz);
  }
  return reply(200, { consent, track, ...(await listOf(eng.V, owner, acc.platform, acc.id, body, nowMs)) }, origin);
}
