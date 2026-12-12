// المُشغّل: كل دقيقتين (pg_cron → action: run) لملخص كل مستخدم (من ٣١ أكتوبر ٢٠٢٦ الملخص لكل مستخدم بحساباته — digest.ts)،
// وكل تشغيل بيحجز الحسابات واحد ورا التاني (التخطيط والحجز والإرسال تحت):
//   - فحص التنبيهات العاجلة لكل حساب مرة في الساعة (مش بالليل بتوقيت المستخدم) — رسالة عاجلة واحدة فيها كل حساباته
//   - الملخص في الأيام والساعة اللي المستخدم اختارها بتوقيته، رسالة واحدة فيها قسم لكل حساب: الأيام من آخر ملخص، مقارنةً بالفترة اللي قبلها
//     مباشرةً بنفس الطول، + التعديلات على الإعلانات ونتيجتها + حالة التنبيهات العاجلة («حُلّت/مستمرة»).
//     محتوى الرسالة بيتحفظ مؤقتاً (digest_outbox) لحد ما أقسام كل الحسابات تجهز وتتبعت، وبعدها بيتمسح — والباقي آخر يوم غطّاه بس
//
// المنصات: Meta (المرحلة ١) وSnapchat (المرحلة ٢ — ٣١ أكتوبر: الأرقام بتيجي عن طريق الـ Worker، Live/api/digest-fetch.js، لأن
// صلاحية Snapchat المحفوظة متتفتحش غير هناك). Google في المرحلة الجاية.
//
// المحرك هو نفسه اللي في الأداة (js/i18n.js + alerts.js + core.js + diagnosis.js + meta.js + snapchat.js) — مش نسخة تانية منه، عشان اللي
// بيوصل بالبريد يطابق اللي العميل بيشوفه في الأداة بالظبط. الملفات دي سكريبتات متصفح بتتشارك النطاق العام،
// فبتتحمّل بـ eval غير مباشر (نفس النطاق العام) مع بدائل بسيطة للمتصفح (document وlocalStorage وFB.api).
// بتتجاب من GitHub على commit ثابت (ENGINE_COMMIT): محتواه مقفول برقمه، فمحدش يقدر يغيّر الكود اللي بيشتغل
// هنا جنب مفاتيح Meta المحفوظة. لو الموقع اتحدّث بعده، بنسجّل «runner-engine-outdated» في heartbeat
// لحد ما ENGINE_COMMIT يتحدّث والدالة تتنشر تاني.
//
// القواعد المتفق عليها: التنبيه العاجل بيتبعت بس لما يكون فيه عاجل (مش في ميعاد ثابت)، ومنفصل عن الملخص.
// نفس التنبيه ميتكررش: تذكير واحد بس لو استمر يومين كمان. «ساء» = ظهرت مشكلة عاجلة جديدة على نفس
// العنصر أو مشكلة «مهمة» بقت «عاجلة» — دي بصمة جديدة فبتتبعت. مبنحفظش أي أرقام — النوع والعنصر والتواريخ بس (إلا سجل «ما حققته» لصاحب
// موافقته الجديدة — أيام إعلانات المشكلات بس، value.ts — ٦ ديسمبر ٢٠٢٦).

import { GRAPH, SITE, MAIL_REPLY_TO, db, rpc, esc, sendEmail, mailHtml, unsubHeaders } from './lib.ts';
import { seal, unseal, sealedAad, stopUrl, accountName, daysText, hourText } from './digest.ts';
import { joinReminders } from './join.ts';
import { adOf, alertAdIds, daysOf, dropTrack, goneBefore, liveProblems, logDone, neededTo, notifyProblems, ownerOf, recordAccount, valueOn, type Hot, type Owner, type VAction, type VAd, type VDay, type VRow } from './value.ts';
// ربط المتجر (المرحلة ٤ — ٢٩ نوفمبر ٢٠٢٦): الحساب بيتقري بربط متجر المستخدم عضو فيه، والصلاحية الشخصية احتياط (checkMetaAccount وcheckSnapAccount)
import { connOf, digestStoreFor, dropLink, linkCall, metaToken as storeMetaToken, touch } from './connect.ts';

const ENGINE_COMMIT = '5720c6562b5eb81af30dcbcf619fecee08e4a841';
// google.js من المرحلة ٤ب (٢٩ نوفمبر ٢٠٢٦): تحويل أرقام Google لكروت (transformGoogleRows/Pmax) — نفس الأداة، فالبريد يطابقها
// value.js من ٦ ديسمبر ٢٠٢٦: حساب «ما حققته» المشترك (value.ts — القراءة اليومية وتسجيل البريد) — بعد alerts.js زي ترتيب الأداة
const ENGINE_FILES = ['i18n.js', 'alerts.js', 'value.js', 'core.js', 'diagnosis.js', 'meta.js', 'snapchat.js', 'google.js'];
const ENGINE_RAW = 'https://raw.githubusercontent.com/Wely-Elazab/Ads-Control-Center/' + ENGINE_COMMIT + '/Live/js/';

const QUIET_FROM = 23, QUIET_UNTIL = 7;   // مفيش رسائل بالليل بتوقيت الحساب — اللي يظهر بالليل بيتبعت ٧ الصبح لو لسه قائم
const REMIND_AFTER_MS = 48 * 3600000;     // تذكير واحد بس، لو المشكلة استمرت يومين بعد أول رسالة
const RESOLVE_AFTER_MS = 24 * 3600000;    // «اتحلّت» = مظهرتش ٢٤ ساعة كاملة (اختفاء ساعة ورجوع = نفس المشكلة)
const EXPIRY_WARN_MS = 5 * 86400000;      // صلاحية Meta هتخلص خلال ٥ أيام → رسالة واحدة تطلب فتح الأداة
// مهلة لكل طلب Meta، ونهاية للتشغيل كله (مراجعة المرحلة ٢، ١٧ أكتوبر — Google SRE، فصل ٢٢: «Deadlines» و«Queries of death»).
// من غيرهم طلب واحد معلّق كان بيخلّي Supabase تقطع التشغيل كله عند ١٥٠ ثانية من غير «نبض»، ولو نفس الحساب علّق كل مرة
// كان هيفضل أول القايمة (checked_at مبيتسجّلش) فيوقف رسايل كل الحسابات. الطلب اللي مهلته خلصت بيفشل زي عطل الشبكة = «حاول تاني»
const GRAPH_TIMEOUT_MS = 40000;            // الطلب العادي ثواني (قياس ١٢ أكتوبر): ٤٠ هامش واسع عشان الحسابات التقيلة متفشلش، ونهاية التشغيل هي الحماية
const RUN_DEADLINE_MS = 140000;           // ١٠ ثواني قبل حد الدالة لتسجيل اللي حصل و«النبض»
const URGENT_EVERY_MS = 50 * 60000;       // الفحص العاجل مرة في الساعة تقريباً لكل حساب (التشغيل نفسه كل دقيقتين)
const EDITS_LOOKBACK_MS = 24 * 3600000;   // سجل التعديلات بيتقري من آخر قراءة ناجحة ليه (edits_at)، وبحد أقصى ٢٤ ساعة لورا
const SYSTEM_KINDS: Record<string, boolean> = { connection: true, expiry: true };

// ---------- عيلة البصمة (المراجعة الثانية للمرحلة ٥) ----------
// مفتاح ثابت للمشكلة الواحدة (PagerDuty: «dedup key» واحد للحادثة؛ ISA-18.2: إنذار واحد لكل حالة غير طبيعية). المحرك بيطلّع تنبيه
// أداء واحد للإعلان، بس نوعه بيتغيّر من يوم ليوم مع نفس المشكلة: «يومان دون نتائج» بيبقى «أسبوع كامل» لما آخر نتيجة تخرج من
// النافذة، و«الأكبر بالفلوس» بين الخسارة والهدر بيتبدّل. كانت البصمة بالنوع: بريد عاجل جديد عن نفس الإعلان، والملخص يقول عن القديم
// «حُلّت» وهو أسوأ (المحاكاة: إعلان ميت طول الأسبوع — «حُلّت» كاذبة في ٤٦٪ من الأسابيع، وبريد «جديد» تاني في ٢١٪).
// إنفاق الحساب (صفر أمس / نزل للنص) عيلة واحدة كمان. النوع نفسه بيتسجّل في last_code (عنوان سطر الملخص)
const PERF_KINDS: Record<string, boolean> = { 'waste-week': true, waste: true, loss: true, 'cost-max': true, cpr: true, 'waste-early': true, 'waste-new': true,
  spike: true, drop: true, fatigue: true };
const ACCT_SPEND_KINDS: Record<string, boolean> = { 'acct-zero': true, 'acct-drop': true };
export function familyOf(code: string): string { return PERF_KINDS[code] ? 'perf' : (ACCT_SPEND_KINDS[code] ? 'acct-spend' : code); }
// مصدر بيانات التنبيهات اللي بتيجي من طلبات زيادة (extraAlerts): لو المصدر فشل في الفحص ده، غياب تنبيهه مش «حُلّت» — منعرفش
// (معيار م٨: غياب البيانات حالة مستقلة). قبل كده فشل طلب الموقع ٢٤ ساعة كان بيقفل «التتبّع متوقف» كأنه اتصلّح
const SOURCE_OF: Record<string, 'site' | 'links'> = { 'tracking-off': 'site', 'lpv-drop': 'site', 'checkout-off': 'site', 'link-broken': 'links' };
type Failed = { site: boolean; edits: boolean; links: boolean };
// مكتوبة لوحدها عشان تتختبر (tests/sync-test.ts): البصمة دي تتقفل «حُلّت» دلوقتي؟ alive = لسه ظاهرة «مهم» (عتبة تعافٍ مستقلة —
// حد «عاجل» بيتحرك مع اختبارات الحساب كل يوم، فالمشكلة بتنزل «مهم» وترجع: مش «حُلّت» ثم «عاجل» جديد)
export function resolveNow(m: { kind: string; last_code?: string | null; last_seen_at: string }, alive: boolean, failed: Failed, now: number): 'keep' | 'seen' | 'resolve' {
  if (alive) return 'seen';
  const src = SOURCE_OF[m.last_code || m.kind];
  if (src && failed[src]) return 'keep';
  return now - Date.parse(m.last_seen_at) >= RESOLVE_AFTER_MS ? 'resolve' : 'keep';
}

const g = globalThis as any;

// ---------- بدائل المتصفح ----------
function memoryStorage() {
  const m = new Map<string, string>();
  return {
    getItem: (k: string) => (m.has(k) ? m.get(k)! : null),
    setItem: (k: string, v: unknown) => { m.set(k, String(v)); },
    removeItem: (k: string) => { m.delete(k); },
    clear: () => m.clear()
  };
}
function define(name: string, value: unknown) {
  try { Object.defineProperty(g, name, { value, configurable: true, writable: true }); } catch (_) { /* مقفولة — الملفات عندها try */ }
}
function installShims() {
  const noop = () => {};
  const node = () => ({ parentNode: { insertBefore: noop }, style: {}, classList: { add: noop, remove: noop, toggle: noop } });
  define('window', g);
  define('document', {
    documentElement: {}, body: node(),
    getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
    getElementsByTagName: () => [node()], createElement: node, addEventListener: noop
  });
  define('localStorage', memoryStorage());
  define('sessionStorage', memoryStorage());
  define('location', { search: '', hash: '', pathname: '/app', href: SITE + '/app', origin: SITE, host: 'adscenter.online', protocol: 'https:' });
  define('history', { replaceState: noop, pushState: noop });
  define('FB', { api: fbApi, init: noop, login: noop });
}

// استهلاك حدود Meta (Marketing API — Rate Limiting، مراجعة المرحلة ٢): الترويسات دي مبتتقريش من المتصفح (CORS)، فبنقراها هنا.
// tier = مستوى الوصول (development_access = المحدود). accPct = حصة «Ad Account Level» (عندنا ٠٪ دايماً)، وbucPct = حصة
// الحساب في الساعة اللي بتحكم طلبات الأرقام: أعلى نسبة بين العدد ووقت المعالجة والوقت الكلي (تصحيح مراجعة ١٧ أكتوبر —
// الوقت هو اللي بيحدّد عندنا مش العدد). regainMin = دقايق الحجب لو اتحجبنا. أرقام استهلاك بس — من غير أي بيانات حساب
// appPct = حد التطبيق كله (App-Level — توثيق Meta: «When your app is rate limited, all calls for the app are limited»): مشترك بين
// كل الحسابات والمستخدمين والأداة نفسها، فالمُشغّل بيوقف حسابات Meta في التشغيل لما يقرب منه (META_APP_STOP_PCT — ٣١ أكتوبر)
export type MetaUsage = { tier: string | null; accPct: number; bucPct: number; appPct: number; regainMin: number; calls: number };
export function freshUsage(): MetaUsage { return { tier: null, accPct: 0, bucPct: 0, appPct: 0, regainMin: 0, calls: 0 }; }
export function readUsage(h: Headers, u: MetaUsage): MetaUsage {
  const parse = (s: string | null): any => { try { return s ? JSON.parse(s) : null; } catch (_) { return null; } };
  u.calls++;
  for (const name of ['x-ad-account-usage', 'x-fb-ads-insights-throttle']) {
    const j = parse(h.get(name));
    if (!j) continue;
    if (typeof j.ads_api_access_tier === 'string') u.tier = j.ads_api_access_tier;
    u.accPct = Math.max(u.accPct, Number(j.acc_id_util_pct) || 0);
  }
  // بيتسمّى x-business-use-case-usage في الردود (والصفحة الرسمية بتكتبه X-Business-Use-Case) — بنقرا الاتنين
  for (const name of ['x-business-use-case-usage', 'x-business-use-case']) {
    const j = parse(h.get(name));
    if (!j || typeof j !== 'object') continue;
    Object.keys(j).forEach((k) => (Array.isArray(j[k]) ? j[k] : []).forEach((x: any) => {
      u.bucPct = Math.max(u.bucPct, Number(x && x.call_count) || 0, Number(x && x.total_cputime) || 0, Number(x && x.total_time) || 0);
      u.regainMin = Math.max(u.regainMin, Number(x && x.estimated_time_to_regain_access) || 0);
    }));
  }
  const app = parse(h.get('x-app-usage'));
  if (app && typeof app === 'object') u.appPct = Math.max(u.appPct, Number(app.call_count) || 0, Number(app.total_cputime) || 0, Number(app.total_time) || 0);
  return u;
}
function mergeUsage(into: MetaUsage, u: MetaUsage): void {
  into.tier = into.tier || u.tier;
  into.accPct = Math.max(into.accPct, u.accPct);
  into.bucPct = Math.max(into.bucPct, u.bucPct);
  into.appPct = Math.max(into.appPct, u.appPct);
  into.regainMin = Math.max(into.regainMin, u.regainMin);
  into.calls += u.calls;
}
let usage = freshUsage();      // الحساب اللي بنفحصه دلوقتي
let runUsage = freshUsage();   // التشغيل كله (بيطلع في سطر «runner» في السجل)

// FB.api بتاع المتصفح → Graph API بمفتاح الحساب اللي بنفحصه دلوقتي (حساب واحد في المرة — exclusive تحت)
let metaToken = '';
// نهاية التشغيل الحالي (runAll بس — المعاينات من غير نهاية، بمهلة الطلب بس). صفر = مفيش
let runDeadline = 0;
// مفتاح المُشغّل (handler.ts بيبعته لـ runAll من هيدر pg_cron) — بيروح للـ Worker مع طلبات Snapchat (Live/api/digest-fetch.js)
let runnerKey = '';
// مهلة الطلب الجاي: ٤٠ ثانية، أو اللي فاضل للتشغيل لو أقل. الوقت خلص = الطلب ميتبعتش أصلاً
export function callTimeout(deadline: number, now: number): number {
  if (!deadline) return GRAPH_TIMEOUT_MS;
  const left = deadline - now;
  if (left <= 0) throw new Error('run deadline');
  return Math.min(GRAPH_TIMEOUT_MS, left);
}
function fbApi(path: string, a?: any, b?: any, c?: any) {
  let method = 'GET', params: Record<string, unknown> = {}, cb: (r: any) => void = () => {};
  if (typeof a === 'string') { method = a.toUpperCase(); if (typeof b === 'function') cb = b; else { params = b || {}; cb = c || cb; } }
  else if (typeof a === 'function') cb = a;
  else { params = a || {}; cb = b || cb; }
  graph(path, method, params).then(cb, (e) => cb({ error: { message: String((e && e.message) || e) } }));
}
async function graph(path: string, method: string, params: Record<string, unknown>): Promise<any> {
  const url = new URL(GRAPH + (path.charAt(0) === '/' ? path : '/' + path));
  const form = new URLSearchParams();
  const put = (k: string, v: unknown) => {
    if (v == null) return;
    const s = typeof v === 'string' ? v : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    if (method === 'GET') url.searchParams.set(k, s); else form.set(k, s);
  };
  Object.keys(params).forEach((k) => put(k, params[k]));
  put('access_token', metaToken);
  const signal = AbortSignal.timeout(callTimeout(runDeadline, Date.now()));
  const r = await fetch(url, method === 'GET' ? { signal } : { method, body: form, signal });
  readUsage(r.headers, usage);
  return await r.json().catch(() => ({ error: { message: 'http ' + r.status } }));
}

// حساب واحد في المرة: المفتاح ولغة النصوص متغيرات عامة في المحرك، فطلبين في نفس الوقت كانوا هيتلخبطوا
let lock: Promise<unknown> = Promise.resolve();
function exclusive<T>(fn: () => Promise<T>): Promise<T> {
  const p = lock.then(fn, fn);
  lock = p.catch(() => {});
  return p;
}

// ---------- تحميل المحرك ----------
let engine: Promise<string[]> | null = null;
// بيرجّع الملفات اللي نسختها على الموقع دلوقتي مختلفة عن ENGINE_COMMIT (يعني الأداة بقت أحدث من المُشغّل). export للاختبارات
export function loadEngine(): Promise<string[]> {
  if (!engine) {
    engine = (async () => {
      const texts = await Promise.all(ENGINE_FILES.map(async (f) => {
        const r = await fetch(ENGINE_RAW + f, { signal: AbortSignal.timeout(20000) });
        if (!r.ok) throw new Error('engine ' + f + ' ' + r.status);
        return await r.text();
      }));
      installShims();
      for (const src of texts) (0, eval)(src);
      if (!g.PauseProofAlerts || !g.PauseProofValue || !g.I18N || !g.DX || typeof g.transformRealAd !== 'function' || typeof g.adsPromise !== 'function' ||
        typeof g.metaDiagnosisInput !== 'function' || typeof g.metaActivities !== 'function' ||
        typeof g.transformSnapchatAds !== 'function' || typeof g.snapEditsOf !== 'function') throw new Error('engine incomplete');
      const live = await Promise.all(ENGINE_FILES.map((f) => fetch(SITE + '/js/' + f, { signal: AbortSignal.timeout(10000) }).then((r) => (r.ok ? r.text() : null)).catch(() => null)));
      const norm = (s: string) => s.replace(/\r\n/g, '\n');
      return ENGINE_FILES.filter((_f, i) => live[i] != null && norm(live[i] as string) !== norm(texts[i]));
    })().catch((e) => { engine = null; throw e; });
  }
  return engine;
}

// ---------- Meta ----------
const ACCOUNT_FIELDS = 'id,name,account_status,timezone_name,currency,spend_cap,amount_spent';
type Acct = { id: string; name?: string; account_status?: number; timezone_name?: string; currency?: string; spend_cap?: string; amount_spent?: string };
// lost = Meta رفضت الصلاحية نفسها (انتهت، اتلغت، أو الحساب اتشال منها). retry = عطل مؤقت — منقولش حاجة للعميل
async function accountOrFail(accountId: string): Promise<{ acct?: Acct; fail?: 'lost' | 'retry' }> {
  const j = await graph('/' + accountId, 'GET', { fields: ACCOUNT_FIELDS }).catch(() => null);
  if (j && j.id === accountId) return { acct: j };
  const code = j && j.error ? Number(j.error.code) : 0;
  return { fail: code === 190 || code === 102 || code === 10 || (code >= 200 && code <= 299) ? 'lost' : 'retry' };
}

// نفس خطوات loadAdsForAccount في js/meta.js من غير الواجهة: الإعلانات الشغّالة + حالة المجموعات + الأرقام اليومية
// + التكرار، وأي إعلان صرف في الأسبوع ومكانش في الدفعة بيتجاب برقمه. null = الأرقام مجاتش، منحكمش على حاجة
async function loadCandidates(accountId: string, acct: Acct): Promise<any[] | null> {
  const tz = acct.timezone_name || 'UTC';
  const days = g.last7Days(g.todayKeyInTz(tz));
  const timeRange = JSON.stringify({ since: days[0].key, until: days[days.length - 1].key });
  const adsP = g.adsPromise(accountId, { effective_status: JSON.stringify(g.LIVE_STATUSES) }, g.LIVE_ADS_CAP)
    .then((res: any) => (res.err ? g.adsPromise(accountId, {}, g.PAGE_SAFETY_CAP) : res));
  const adsetsP = new Promise((resolve) => g.loadAdsetStatusMap(accountId, resolve));
  const dailyP = g.insightsPromise(accountId, {
    level: 'ad', time_increment: 1, time_range: timeRange, fields: 'ad_id,date_start,spend,actions,action_values', limit: 500
  });
  // التكرار على الأيام المكتملة بس — زي الأداة (js/meta.js loadAdsForAccount، مراجعة المرحلة ٤)
  const reachP = g.fbPagesPromise('/' + accountId + '/insights', {
    level: 'ad', time_range: JSON.stringify({ since: days[0].key, until: days[days.length - 2].key }), fields: 'ad_id,frequency,reach,impressions', limit: 500
  }, g.FULL_SCAN_CAP);
  const [ads, adsets, daily, reach] = await Promise.all([adsP, adsetsP, dailyP, reachP]) as any[];
  if (ads.err || daily.err || daily.truncated) return null;

  const byId: Record<string, any> = {}, order: string[] = [];
  const add = (ad: any) => { if (ad && ad.id && !byId[ad.id]) { byId[ad.id] = ad; order.push(ad.id); } };
  ads.data.forEach(add);
  const missing = [...new Set<string>(daily.data.filter((r: any) => g.num(r.spend) > 0).map((r: any) => String(r.ad_id)))].filter((id) => !byId[id]);
  if (missing.length && ads.fields) {
    await new Promise<void>((resolve) => g.fetchMetaAdsByIds(missing, ads.fields, (extra: any[]) => { extra.forEach(add); resolve(); }));
  }
  const insights: Record<string, any[]> = {}, reachBy: Record<string, any> = {};
  daily.data.forEach((r: any) => { (insights[r.ad_id] = insights[r.ad_id] || []).push(r); });
  if (!reach.err) reach.data.forEach((r: any) => { reachBy[r.ad_id] = r; });
  const info = {
    name: acct.name || null, timeZone: tz, currency: acct.currency || null,
    accountStatus: acct.account_status, spendCap: acct.spend_cap || null, amountSpent: acct.amount_spent || null
  };
  const out = order.map((id) => {
    const c = g.transformRealAd(byId[id], insights[id] || [], adsets, days, reachBy[id], acct.currency || null, info, null);
    c.source = 'meta:' + accountId;
    return c;
  });
  CAND_CTX.set(out, { byId, order, insights, reachBy, adsets, days, info, fields: ads.fields || null, currency: acct.currency || null });
  return out;
}
// اللي اتبنت منه الإعلانات — لأرقام فترة الملخص لكل إعلان (costLine) من غير ما نجيب الإعلانات تاني
type CandCtx = { byId: Record<string, any>; order: string[]; insights: Record<string, any[]>; reachBy: Record<string, any>; adsets: any; days: any[]; info: any; fields: any; currency: string | null };
const CAND_CTX = new WeakMap<any[], CandCtx>();

// سطر «التكلفة مقابل الحد الذي حددته» في رسالة الملخص — زي الأداة بالظبط (قرار صاحب المنتج ٢٥ أكتوبر: «ضيفه في البريد ايضاً»):
// صف واحد لكل إعلان للفترة (js/meta.js periodP)، والإعلان اللي صرف فيها ومش في الدفعة بيتجاب برقمه (fillMissing)، وtransformRealAd
// يطلّع النتيجة حسب هدف الإعلان، ونفس الإعلانات (costAds: نتايجه معروفة ومش وصول)، والحساب في DX.costVsMax. null = مفيش حد
// محدد، أو الطلب فشل (السطر بيتشال والملخص بيكمّل)
async function costLine(accountId: string, cands: any[] | null, since: string, until: string, sens: Sens): Promise<string | null> {
  const ctx = cands ? CAND_CTX.get(cands) : null;
  if (!ctx || !sens || typeof g.DX.costVsMax !== 'function') return null;
  const s = g.PauseProofAlerts.mergeSettings(sens);
  if (!s.maxCost || !Object.keys(s.maxCost).length) return null;
  const res = await g.insightsPromise(accountId, { level: 'ad', time_range: JSON.stringify({ since, until }), fields: 'ad_id,spend,actions,action_values', limit: 500 });
  if (!res || res.err || res.truncated) return null;
  const rows: Record<string, any> = {};
  res.data.forEach((r: any) => { rows[String(r.ad_id)] = r; });
  const byId: Record<string, any> = { ...ctx.byId }, order = ctx.order.slice();
  const missing = Object.keys(rows).filter((id) => g.num(rows[id].spend) > 0 && !byId[id]);
  if (missing.length && ctx.fields) {
    await new Promise<void>((resolve) => g.fetchMetaAdsByIds(missing, ctx.fields, (extra: any[]) => {
      extra.forEach((ad: any) => { if (ad && ad.id && !byId[ad.id]) { byId[ad.id] = ad; order.push(ad.id); } });
      resolve();
    }));
  }
  const ads = order.map((id) => g.transformRealAd(byId[id], ctx.insights[id] || [], ctx.adsets, ctx.days, ctx.reachBy[id], ctx.currency, ctx.info, rows[id] || {}))
    .filter((c: any) => c.results != null && c.resultKey !== 'reach')
    .map((c: any) => ({ resultKey: c.resultKey, campaignId: c.campaignId, currency: c.currency, spend: (c.period && c.period.spend) || 0, results: c.period ? c.period.results : null }));
  return g.DX.costVsMax(ads, s, g.fmtRange(since, until));
}

// العائد المستهدف (null = مش محدد: الملخص من غير سطر الهدف، وحكم الربح في التنبيهات بيستنى — زي الأداة)، وباقي الإعدادات
type Target = { roas: number } | null;
type Sens = Record<string, unknown> | null;
// إعدادات المستخدم (settings.ts — «لكل مستخدم» من ٢٦ أكتوبر ٢٠٢٦، والملخص نفسه لكل مستخدم من ٣١ أكتوبر): إعداداته لكل حساب بنفس دالة
// الأداة (alerts.js settingsForAccount: إعدادات المنصة الخاصة لو اتخصّصت وإلا «كل الحسابات»، وأقصى تكلفة الأنواع متحوّلة لعملة الحساب
// بسعر الربط الرسمي). مستخدم من غير إعدادات محفوظة = قيم البداية، وحكم الربح بيستنى — زي الأداة بالظبط
async function firstRow(path: string): Promise<any | null> {
  const r = await db(path, { method: 'GET' }).catch(() => null);
  const rows = r ? await r.json().catch(() => null) : null;
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
function objectOrNull(v: unknown): Record<string, unknown> | null {
  return v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
}
// من ٢٧ نوفمبر ٢٠٢٦ الإعدادات للمتجر (stores.ts — صاحبه وفريقه بنفس التنبيهات). ومن ٢٨ نوفمبر (حسابات المتجر — «مثل ثندر»): إعدادات متجر
// بس لو الحساب هو حساب المتجر ده في المنصة — متجر الحساب في الملخص (store_id) لو كده، وإلا متجر للمستخدم (بيملكه الأول، وبعدين عضو فيه)
// حسابه في المنصة دي هو الحساب ده. وإلا سجله القديم (قبل المتاجر) — فحساب متجر تاني عند عضو مبيتحسبش بإعدادات متجره
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export async function userSettingsOf(user: string, platform: string, accountId: string, store?: string | null): Promise<Record<string, unknown> | null> {
  const r = await db('store_accounts?select=store_id&platform=eq.' + encodeURIComponent(platform) + '&account_id=eq.' + encodeURIComponent(accountId),
    { method: 'GET' }).catch(() => null);
  const found = r ? await r.json().catch(() => null) : null;
  const ids: string[] = (Array.isArray(found) ? found : []).map((x: any) => String(x && x.store_id)).filter((id: string) => STORE_ID.test(id));
  let sid: string | null = null;
  if (ids.length) {
    if (store && ids.indexOf(store) > -1) sid = store;
    else {
      const inList = '&store_id=in.(' + ids.join(',') + ')';
      const own = await firstRow('stores?select=id&owner_id=eq.' + user + '&id=in.(' + ids.join(',') + ')&order=created_at.asc&limit=1');
      const mem = own ? null : await firstRow('store_members?select=store_id&user_id=eq.' + user + inList + '&order=created_at.asc&limit=1');
      sid = own ? own.id : (mem ? mem.store_id : null);
    }
  }
  if (sid) {
    const srow = await firstRow('store_settings?select=settings&store_id=eq.' + sid);
    if (srow) return objectOrNull(srow.settings);
  }
  const row = await firstRow('user_settings?select=settings&user_id=eq.' + user);
  return objectOrNull(row && row.settings);
}
// من غير عائد مستهدف حكم الربح بيستنى في البريد زي الأداة بالظبط (قرار صاحب المنتج). النسخة القديمة اللي كانت بتتحفظ مع
// الملخص (digest_settings) مبقتش بتتقري: كانت من آخر متصفح فتح الأداة (اتشاف حياً ٢٤ أكتوبر)
export function settingsChoice(acs: Record<string, unknown> | null): { target: Target; sens: Sens } {
  if (!acs) return { target: null, sens: null };
  // المستهدف بس من ٨ نوفمبر ٢٠٢٦ (حد الخسارة اتشال — قرار صاحب المنتج)
  const r = Number(acs.roasTarget);
  return { target: r > 0 ? { roas: r } : null, sens: acs };
}
// إعدادات الحساب الإعلاني نفسه لو المستخدم حفظها له (من ٨ نوفمبر ٢٠٢٦ — لكل حساب)، وإلا إعداداته القديمة لكل الحسابات (alerts.js)
function effectiveFor(us: Record<string, unknown> | null, platform: string, currency: string | null, accountId: string): { target: Target; sens: Sens } {
  return settingsChoice(us ? g.PauseProofAlerts.settingsForAccount(us, platform, currency, g.DX.pegRate, accountId) : null);
}
// «ما حققته» على الخادم (value.ts — ٦ ديسمبر ٢٠٢٦): الوحدة المشتركة (js/value.js) من نفس المحرك المثبّت، وإعدادات صاحب السجل للحساب بنفس
// دالة الأداة (settingsForAccount — زي التنبيهات والبريد بالظبط). الملف لازم يبقى في ENGINE_FILES ومثبّت مع ENGINE_COMMIT، وإلا = عطل (503)
export async function valueEngine() {
  await loadEngine();
  if (!g.PauseProofValue || typeof g.PauseProofValue.amounts !== 'function') throw new Error('engine incomplete');
  return {
    V: g.PauseProofValue,
    settingsOf: async (owner: { store: string | null; user: string }, platform: string, account: string, currency: string | null) => {
      const us = await userSettingsOf(owner.user, platform, account, owner.store);
      return us ? g.PauseProofAlerts.settingsForAccount(us, platform, currency, g.DX.pegRate, account) as Record<string, unknown> : null;
    }
  };
}
// محرك الأداة بحساسية العميل (ق٥ — قبل كده الإعدادات الافتراضية هنا وحساسية العميل في متصفحه بس، فالبريد كان بيطلع بحساسية
// «متوازن» لعميل اختار «هادي»)، والعائد المستهدف لو حدده. العاجل بس. mergeSettings في المحرك بيتحقق من حدود كل قيمة
// alive = مفاتيح (العيلة|العنصر) للتنبيهات «المهمة» — مبتتبعتش، بس بتقول إن المشكلة لسه قائمة (resolveNow)
function alertKey(a: any): string { return familyOf(String(a.code || 'other')) + '|' + String(a.adId || a.objectId || ''); }
// export للاختبارات (tests/sync-test.ts — بالمحرك الحقيقي)
export function urgentAlerts(accountId: string, acct: Acct, cands: any[], target: Target, sens: Sens = null): { urgent: any[]; alive: Record<string, boolean>; problems: Hot[] } {
  return analyzeUrgent('meta:' + accountId, {
    label: 'Meta — ' + (acct.name || accountId), currency: acct.currency || null, timeZone: acct.timezone_name || null,
    metaAccountStatus: acct.account_status != null ? Number(acct.account_status) : null,
    spendCapReached: Number(acct.spend_cap) > 0 && Number(acct.amount_spent) >= Number(acct.spend_cap),
    spendCap: Number(acct.spend_cap) || 0, amountSpent: Number(acct.amount_spent) || 0
  }, cands, target, sens);
}
// info = بيانات الحساب زي ما الأداة بتديها للمحرك (ui.js accountsMeta). problems = الإعلانات اللي عليها مشكلة لسجل «ما حققته» (js/value.js problemsOf)
function analyzeUrgent(source: string, info: Record<string, unknown>, cands: any[], target: Target, sens: Sens): { urgent: any[]; alive: Record<string, boolean>; problems: Hot[] } {
  const custom = Object.assign({}, sens || {}, target ? { roasTarget: target.roas } : {});
  const res = g.PauseProofAlerts.analyze(cands, { [source]: info }, custom, alertFmt());
  const alive: Record<string, boolean> = {};
  res.alerts.forEach((a: any) => {
    if (a.level === 'warning' && !a.minor) alive[alertKey(a)] = true;
    // إعلانات المجموعة الإعلانية اللي اتدمجت في تنبيه واحد (alerts.js mergeBySet): مشكلتها لسه قايمة — من غيرها كانت هتتقال «حُلّت»
    (a.setMerged || []).forEach((id: string) => { alive[familyOf(String(a.code || 'other')) + '|' + id] = true; });
  });
  return { urgent: res.alerts.filter((a: any) => a.level === 'critical' && !a.minor), alive, problems: g.PauseProofValue ? g.PauseProofValue.problemsOf(res.byAd, cands) : [] };
}
function alertFmt() {
  // int بفاصل الآلاف زي الأداة والكروت (fmtNum — التدقيق الشامل ١٥ نوفمبر ٢٠٢٦، ١٠٦)
  return { money: g.money, currencyLabel: g.currencyLabel, num: g.numAr, num2: g.numAr2, int: (n: number) => g.fmtNum(Math.round(n || 0)) };
}

// ---------- التنبيهات اللي محتاجة بيانات زيادة (قواعدها في js/alerts.js: siteAlerts / editAlerts / linkAlerts) ----------
// editsSince = آخر فحص عاجل: التعديلات الأحدث منه بس، فكل تعديل بيتقيّم مرة واحدة. «توقف أكبر مصدر» و«تعديل كبير» بيتبعتوا عاجل
// في كل الحالات، أيّاً كان اللي عملهم (قرار صاحب المنتج ٢٥ أكتوبر: «طريقة حساب من أوقف… خاطئة تماماً، فاعرض التنبيه عاجلاً
// وارسل التنبيه في كل الحالات») — من ١٩ أكتوبر (ق٣) كان اسم اللي عمل الفعل في سجل Meta بيتقارن باسم صاحب المفتاح (/me)، وفعله
// هو مبيوصلوش: مقارنة بالاسم (زميل بنفس الاسم = هو)، ومكانتش اتجرّبت على حالة حقيقية
async function extraAlerts(accountId: string, acct: Acct, cands: any[], editsSince: number): Promise<{ alerts: any[]; failed: Failed }> {
  const tz = acct.timezone_name || 'UTC', cur = acct.currency || null, fmt = alertFmt(), out: any[] = [];
  const failed: Failed = { site: false, edits: false, links: false };
  const fail = (what: keyof Failed, e: unknown) => { failed[what] = true; console.error('extra alerts ' + what, String((e as Error).message || e).slice(0, 160)); };
  try { out.push(...g.PauseProofAlerts.siteAlerts(await g.metaSiteDays(accountId, tz), fmt)); } catch (e) { fail('site', e); }
  try {
    const acts = await g.metaActivities(accountId, g.shiftKey(g.todayKeyInTz(tz), -2));
    if (acts.err) throw new Error('activities');
    const edits = acts.data.filter((ev: any) => eventMs(ev.event_time) > editsSince)
      .map((ev: any) => g.DX._.actionOf(ev, tz)).filter((ev: any) => ev && (ev.kind === 'budget' || ev.kind === 'pause'));
    if (edits.length) {
      const today = g.todayKeyInTz(tz), groups: any[] = [];
      ['campaign', 'adset', 'ad'].forEach((l) => {
        const ids = [...new Set(edits.filter((ev: any) => ev.level === l).map((ev: any) => ev.id))];
        if (ids.length) groups.push({ level: l, ids });
      });
      // «نصيبه من إنفاق حسابك في آخر ٧ أيام»: نفس الأيام في الاتنين — الـ٧ أيام المكتملة (زي إنفاق الإعلانات c.spend، وزي الأداة). كان العنصر
      // من «النهارده − ٦» لحد النهارده اللي لسه شغّال، والحساب بالـ٧ المكتملة: النسبة منحازة، وحملة كبيرة اتعملت النهارده كانت ممكن تطلع
      // فوق ١٠٠٪ (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢١). والحد الأعلى ١ احتياط
      const objDaily = await g.metaObjectDaily(accountId, groups, g.shiftKey(today, -7), g.shiftKey(today, -1));
      const accSpend = cands.reduce((s0: number, c: any) => s0 + (c.spend || 0), 0);
      edits.forEach((ev: any) => {
        ev.share = accSpend > 0 ? Math.min(1, (objDaily[ev.id] || []).reduce((s0: number, r: any) => s0 + (r.spend || 0), 0) / accSpend) : 0;
        ev.when = whenText(ev.time, tz);
      });
      out.push(...g.PauseProofAlerts.editAlerts(edits, fmt, cur, accSpend / 7));
    }
  } catch (e) { fail('edits', e); }
  try { out.push(...g.PauseProofAlerts.linkAlerts(await brokenLinks(cands), fmt)); } catch (e) { fail('links', e); }
  return { alerts: out, failed };
}
function eventMs(when: string): number {
  const ms = Date.parse(String(when || '').replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
  return isFinite(ms) ? ms : 0;
}
// «٢٤ سبتمبر ١٦:١٥» بتوقيت الحساب (لغة المحرك متظبطة قبلها)
function whenText(when: string, tz: string): string {
  const d = new Date(eventMs(when));
  try {
    const p: Record<string, string> = {};
    new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
      .formatToParts(d).forEach((x) => { p[x.type] = x.value; });
    return g.fmtKey(p.year + '-' + p.month + '-' + p.day) + ' ' + g.ar(p.hour + ':' + p.minute);
  } catch (_) { return d.toISOString().slice(0, 16).replace('T', ' '); }
}

// ---------- فحص روابط الإعلانات ----------
// الإعلانات الشغّالة اللي صرفت امبارح أو النهارده، رابط لكل صفحة (من غير باراميترات التتبّع)، أكبر ١٠ بالإنفاق.
// معطّل = ٤٠٤/٤١٠ من أول مرة، أو خطأ خادم (5xx) أو عدم استجابة مرتين ورا بعض. الحجب الأمني (403/429، تحدّي
// Cloudflare) مش عطل. الروابط من إعلانات العميل: http/https ونطاقات عادية بس (مش عناوين IP ولا شبكات داخلية)
const LINK_MAX = 10, LINK_TIMEOUT_MS = 8000;
const LINK_UA = 'Mozilla/5.0 (compatible; AdsCenterLinkCheck/1.0; +https://adscenter.online)';
// النقطة في آخر الاسم بتتشال قبل الفحص: «localhost.» اسم DNS كامل للجهاز نفسه، وكان بيعدّي (فيه نقطة، ومبينتهيش بـ localhost) — زيه
// «foo.internal.» (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١١٩). export للاختبارات
export function linkAllowed(u: URL): boolean {
  const h = u.hostname.toLowerCase().replace(/\.+$/, '');
  return (u.protocol === 'https:' || u.protocol === 'http:') && h.indexOf('.') > 0 && !/^[\d.]+$/.test(h) && h.indexOf(':') < 0 &&
    !/(^|\.)(localhost|local|internal|lan|home|corp)$/.test(h);
}
// عنوان مش عام = مبيتفتحش (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١١٩): اسم عادي ممكن يتحلّ لعنوان داخلي («127.0.0.1.nip.io» و«localtest.me»
// بيعدّوا linkAllowed) — OWASP SSRF Prevention: «ensure that the domain name resolves to a public IP». المرجع سجلات IANA (RFC 6890):
// في IPv4 كل سطر «مش عام» فيها، والبث المتعدد والمحجوز (224 وفوق). IPv6 العام كله من 2000::/3، فأي حاجة براه مش عامة (::1 وfc00::/7
// وfe80::/10 وff00::/8 …)، وجواه Teredo و2001:2::/48 والتوثيق (2001:db8::/32 و3fff::/20). والـ IPv4 المتشال جوه IPv6 (::ffff: — وNAT64
// 64:ff9b::/96 — و6to4 2002::/16) بيتفحص هو نفسه: «::ffff:127.0.0.1» زي «127.0.0.1». أي صيغة مش مفهومة = مش عامة. export للاختبارات
function v4Parts(s: string): number[] | null {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(s);
  const p = m ? m.slice(1).map(Number) : null;
  return p && p.every((x) => x <= 255) ? p : null;
}
function v4Private(p: number[]): boolean {
  const [a, b, c] = p;
  return a === 0 || a === 10 || a === 127 || a >= 224 || (a === 100 && b >= 64 && b <= 127) || (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 192 && b === 0 && (c === 0 || c === 2)) ||
    (a === 198 && (b === 18 || b === 19)) || (a === 198 && b === 51 && c === 100) || (a === 203 && b === 0 && c === 113);
}
// IPv6 لتماني مجموعات ١٦ بت: بيفهم «::» وآخر ٣٢ بت مكتوبين IPv4 — غير كده null
function v6Groups(ip: string): number[] | null {
  let s = ip;
  const m = /^(.*:)(\d{1,3}(?:\.\d{1,3}){3})$/.exec(s);
  if (m) {
    const p = v4Parts(m[2]);
    if (!p) return null;
    s = m[1] + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const part = (x: string) => (x ? x.split(':') : []);
  const head = part(halves[0]), tail = halves.length === 2 ? part(halves[1]) : [];
  const fill = 8 - head.length - tail.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const all = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...tail];
  return all.every((x) => /^[0-9a-f]{1,4}$/.test(x)) ? all.map((x) => parseInt(x, 16)) : null;
}
export function privateAddr(ip: string): boolean {
  const s = ip.toLowerCase(), v4 = v4Parts(s);
  if (v4) return v4Private(v4);
  const g = v6Groups(s);
  if (!g) return true;
  const inner = (hi: number, lo: number) => v4Private([hi >> 8, hi & 255, lo >> 8, lo & 255]);
  if (g[0] === 0) return g[1] === 0 && g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0xffff ? inner(g[6], g[7]) : true;
  if (g[0] === 0x64 && g[1] === 0xff9b) return g[2] === 0 && g[3] === 0 && g[4] === 0 && g[5] === 0 ? inner(g[6], g[7]) : true;
  if (g[0] === 0x2002) return inner(g[1], g[2]);
  return (g[0] & 0xe000) !== 0x2000 || (g[0] === 0x2001 && (g[1] === 0 || g[1] === 0xdb8 || (g[1] === 2 && g[2] === 0))) ||
    (g[0] === 0x3fff && g[1] < 0x1000);
}
// DNS قبل كل طلب (وكل تحويل): اسم بيتحلّ لعنوان مش عام = مبيتفتحش. Deno.resolveDns متاح في دوال Supabase (denoOverrides في
// supabase/edge-runtime، ومش في قايمة الواجهات المقفولة على دوال المستخدمين). لو مش متاح أو اترفض بنكمّل بالاسم لوحده زي الأول — عطل
// DNS ميبقاش «كل الروابط معطّلة» في بريد العملاء — وبنكتبه في السجل مرة لكل تشغيل، عشان الحماية متقفش من غير ما نعرف.
// الباقي من الخطر: اسم بيتحلّ لعام وقت السؤال ولخاص وقت الطلب (DNS rebinding) — قفله محتاج الاتصال بالعنوان اللي سألنا عنه نفسه، وfetch مفيهوش ده
type Resolver = (host: string, type: 'A' | 'AAAA', signal: AbortSignal) => Promise<string[]>;
const denoNs = (globalThis as any).Deno;
let resolver: Resolver | null = denoNs && typeof denoNs.resolveDns === 'function' ? (h, t, signal) => denoNs.resolveDns(h, t, { signal }) : null;
if (denoNs && !resolver) console.error('link check: no Deno.resolveDns, name-only');
let dnsWarned = false;
// للاختبارات: CI مفيهوش صلاحية شبكة، والمتصفح (الاختبارات المحلية) مفيهوش DNS
export function setResolverForTests(r: Resolver | null): void { resolver = r; dnsWarned = false; }
// الوعد بيخلص مع المهلة حتى لو الـ resolver نفسه مبيحترمهاش: DNS بطيء ميأخرش المُشغّل بعد مهلة الفحص
function untilAbort<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((ok, fail) => {
    const stop = () => fail(signal.reason);
    signal.addEventListener('abort', stop, { once: true });
    p.then((v) => { signal.removeEventListener('abort', stop); ok(v); }, (e) => { signal.removeEventListener('abort', stop); fail(e); });
    if (signal.aborted) stop();
  });
}
async function resolvesPublic(host: string, signal: AbortSignal): Promise<boolean> {
  const r = resolver;
  if (!r) return true;
  const found = await Promise.all((['A', 'AAAA'] as const).map((type) => untilAbort(r(host, type, signal), signal).catch((e) => {
    // NotFound = مفيش سجل من النوع ده (عادي — مواقع كتير من غير IPv6). غير كده (صلاحية، أو DNS واقع) = بالاسم لوحده، ونكتبه مرة
    if (!signal.aborted && (e as Error)?.name !== 'NotFound' && !dnsWarned) {
      dnsWarned = true;
      console.error('link check: dns unavailable, name-only', String((e as Error)?.name || e).slice(0, 60));
    }
    return [] as string[];
  })));
  signal.throwIfAborted();
  return !found.flat().some(privateAddr);
}
// التحويلات بنتبعها بنفسنا، وكل قفزة بتتراجع بنفس linkAllowed (OWASP SSRF Prevention Cheat Sheet — التدقيق الشامل ١١ نوفمبر ٢٠٢٦):
// كان fetch بيتبعها لوحده، فرابط إعلان مسموح يقدر يحوّل لعنوان IP أو اسم داخلي والدالة تفتحه. قفزة لعنوان مش مسموح = مش عطل
// (منقولش «معطّل» على حاجة مفتحناهاش)، وأكتر من LINK_HOPS قفزات = عدم استجابة. المهلة للقفزات كلها مع بعض.
// ٢٠ قفزة = نفس حد fetch نفسه لما كان بيتبعها لوحده (WHATWG Fetch: «redirect count is 20» — ونفس حد Chrome): سلسلة تحويلات تتبّع
// طويلة كانت بتتفتح قبل كده متتحسبش «لا يستجيب» دلوقتي (مرور المختبِر ١٢ نوفمبر ٢٠٢٦ — كانت ١٠)
const LINK_HOPS = 20;
export async function probe(url: string): Promise<{ status: number; blocked: boolean }> {
  try {
    const deadline = AbortSignal.timeout(LINK_TIMEOUT_MS);
    let at = url;
    for (let hop = 0; hop <= LINK_HOPS; hop++) {
      if (!(await resolvesPublic(new URL(at).hostname.replace(/\.+$/, ''), deadline))) return { status: 0, blocked: true };
      const r = await fetch(at, { redirect: 'manual', signal: deadline, headers: { 'user-agent': LINK_UA, 'accept': 'text/html,*/*' } });
      try { await r.body?.cancel(); } catch (_) { /* مش مهم */ }
      const to = r.status >= 300 && r.status < 400 ? r.headers.get('location') : null;
      if (!to) {
        const blocked = !!r.headers.get('cf-mitigated') || (r.status === 503 && /cloudflare/i.test(r.headers.get('server') || ''));
        return { status: r.status, blocked };
      }
      let next: URL;
      try { next = new URL(to, at); } catch (_) { return { status: r.status, blocked: true }; }
      if (!linkAllowed(next)) return { status: r.status, blocked: true };
      at = next.href;
    }
    return { status: 0, blocked: false };
  } catch (_) {
    return { status: 0, blocked: false };
  }
}
async function linkBroken(url: string): Promise<number | null> {
  const a = await probe(url);
  if (a.status === 404 || a.status === 410) return a.status;
  if (a.blocked || !(a.status === 0 || a.status >= 500)) return null;
  await new Promise((r) => setTimeout(r, 2500));
  const b = await probe(url);
  return !b.blocked && (b.status === 0 || b.status >= 500) ? b.status : null;
}
async function sha1Hex(s: string): Promise<string> {
  const d = await crypto.subtle.digest('SHA-1', new TextEncoder().encode(s));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function brokenLinks(cands: any[]): Promise<any[]> {
  const pages: Record<string, { url: string; ads: string[]; spend: number }> = {};
  cands.forEach((c) => {
    const d = c.daily || [];
    if (!c.active || c.landingKind !== 'website' || ((d[d.length - 2] || 0) + (d[d.length - 1] || 0)) <= 0 || /\{\{/.test(c.landing || '')) return;
    let u: URL;
    try { u = new URL(c.landing); } catch (_) { return; }
    if (!linkAllowed(u)) return;
    const key = u.origin + u.pathname, p = pages[key] = pages[key] || { url: c.landing, ads: [], spend: 0 };
    p.ads.push(c.offer || c.headline || c.id); p.spend += c.spend || 0;
  });
  const list = Object.keys(pages).map((k) => ({ k, ...pages[k] })).sort((a, b) => b.spend - a.spend).slice(0, LINK_MAX);
  const res = await Promise.all(list.map(async (x) => {
    const status = await linkBroken(x.url);
    return status == null ? null : { key: 'u:' + (await sha1Hex(x.k)).slice(0, 24), url: x.url, status, ads: x.ads };
  }));
  return res.filter(Boolean);
}
// كل التنبيهات العاجلة للحساب: محرك الأداة + البيانات الزيادة. التعديل الكبير على عنصر عليه «أكبر مصدر وقف» منكررهوش
// alive = المشاكل اللي لسه ظاهرة «مهم» (مبتتبعتش)، وfailed = مصادر البيانات اللي فشلت في الفحص ده (resolveNow)
async function allUrgent(accountId: string, acct: Acct, cands: any[], editsSince: number, target: Target, sens: Sens = null): Promise<{ urgent: any[]; alive: Record<string, boolean>; problems: Hot[]; failed: Failed }> {
  const ex = await extraAlerts(accountId, acct, cands, editsSince), extra = ex.alerts;
  const ua = urgentAlerts(accountId, acct, cands, target, sens);
  const base = ua.urgent;
  const stopped: Record<string, boolean> = {};
  base.forEach((a: any) => { if (a.code === 'top-stopped') stopped[String(a.adId || String(a.objectId || '').replace(/^c:/, ''))] = true; });
  return { urgent: base.concat(extra.filter((a: any) => !(a.code === 'big-edit' && stopped[String(a.objectId || '').split('@')[0]]))), alive: ua.alive, problems: ua.problems, failed: ex.failed };
}

// ---------- «ما حققته» على الخادم (value.ts — تصميم ٦ ديسمبر ٢٠٢٦) ----------
// الفحص العاجل للبريد بيسجّل المشكلات اللي رصدها (قرار صاحب المنتج: «خادم البريد يسجّل المشكلات») — رصد خادم ('server') بيبقى «بريد» لما
// الرسالة تتبعت (valueNotified تحت). بنفس الإعلانات وبنفس الإعدادات اللي التنبيه اتحكم بيها (eff)، ولو التسجيل شغّال له بس (value.ts valueOn).
// spenders = الإعلانات اللي صرفت في نافذة الأرقام من أرقام المنصة الخام (مش من الكروت: إعلان اتمسح ممكن ميتجابش برقمه) — إعلان مشكلة مش فيهم
// مصرفش في النافذة (أيام صفر)، وnull = منعرفش (منفترضش صفر). problems = الإعلانات اللي عليها مشكلة دلوقتي (analyzeUrgent). فشله ميوقفش البريد
async function valueRecord(user: string, platform: string, account: string, prefStore: string | null | undefined, tz: string, currency: string | null,
  cands: any[], spenders: string[] | null, problems: Hot[], eff: { target: Target; sens: Sens }): Promise<void> {
  try {
    if (!g.PauseProofValue || !(await valueOn(user, platform))) return;
    const owner = await ownerOf(user, platform, account, prefStore);
    const hasSales = cands.some((c) => (c.dailySales || []).slice(0, -1).some((v: number) => v > 0));
    const ads: Record<string, VAd> = {};
    cands.forEach((c) => { const ad = adOf(c, hasSales); if (ad) ads[ad.adId] = ad; });
    const dates: string[] = (cands[0] && cands[0].dailyDates) || [];
    const window = dates.length && spenders ? { from: dates[0], to: dates[dates.length - 1] } : null;
    const spent: Record<string, true> = {};
    (spenders || []).forEach((id) => { spent[String(id)] = true; });
    await recordAccount(g.PauseProofValue, {
      owner, platform, account, tz, currency, target: eff.target ? eff.target.roas : null, settings: eff.sens || {}, ads, urgent: problems,
      actions: null, window, spent: window ? spent : null, shares: null, source: 'server', nowMs: Date.now()
    });
  } catch (e) {
    console.error('value record failed', String((e as Error).message || e).slice(0, 160));
  }
}
// الرسالة العاجلة اتبعتت: مشكلاتها (الجديد والتذكير — القائم سطر تذكير بس) وصلت بالبريد في وقت الإرسال، لو لسه رصد خادم (value.ts notifyProblems)
async function valueNotified(user: string, rows: any[], accts: DAcct[], sentIso: string): Promise<void> {
  try {
    const on: Record<string, boolean> = {};
    for (const x of rows) {
      if (!x || typeof x.platform !== 'string') continue;
      if (on[x.platform] === undefined) on[x.platform] = await valueOn(user, x.platform);
      if (!on[x.platform]) continue;
      const sec = (x && x.payload) || {};
      const ids = alertAdIds((sec.fresh || []).concat((sec.remind || []).map((r: any) => r && r.a)));
      if (!ids.length) continue;
      const a = accts.find((y) => y.platform === x.platform && y.account_id === x.account_id);
      const owner = await ownerOf(user, x.platform, x.account_id, a ? a.store_id : null);
      await notifyProblems(owner, x.platform, x.account_id, ids, sentIso);
    }
  } catch (e) {
    console.error('value notified failed', String((e as Error).message || e).slice(0, 160));
  }
}

// ---------- البصمات ----------
// kind = عيلة البصمة (familyOf) للجديد — والصفوف القديمة بنوعها القديم («loss»…) بتتقري تحت مفتاح عيلتها وبتتحدّث بنفس صفها،
// فمفيش ترحيل ولا بريد «جديد» عن مشكلة اتبعتت قبل التغيير. last_code = آخر نوع ظهر (عنوان سطر الملخص)
type Mark = { kind: string; object_id: string; first_at: string; last_sent_at: string; last_seen_at: string; times_sent: number; resolved_at: string | null; last_code?: string | null };
// أكتر من صف لنفس العيلة والعنصر (أنواع قديمة قبل العيلة): المفتوح يكسب، وبين المفتوحين الأقدم
export function markMap(rows: Mark[]): Record<string, Mark> {
  const out: Record<string, Mark> = {};
  (rows || []).forEach((m) => {
    const k = familyOf(m.kind) + '|' + m.object_id, cur = out[k];
    if (!cur || (cur.resolved_at && !m.resolved_at) || (!cur.resolved_at === !m.resolved_at && m.first_at < cur.first_at)) out[k] = m;
  });
  return out;
}
// بصمات المستخدم على الحساب (user_alert_marks — من ٣١ أكتوبر لكل مستخدم: كل واحد «حُلّت/مستمرة» بتاعته بإعداداته)
async function marksOf(user: string, platform: string, account: string): Promise<Record<string, Mark>> {
  const r = await db('user_alert_marks?select=kind,object_id,first_at,last_sent_at,last_seen_at,times_sent,resolved_at,last_code&user_id=eq.' + user +
    '&platform=eq.' + platform + '&account_id=eq.' + encodeURIComponent(account), { method: 'GET' });
  return markMap((await r.json()) as Mark[]);
}
async function saveMarks(user: string, platform: string, account: string, rows: Mark[]): Promise<void> {
  if (!rows.length) return;
  await db('user_alert_marks?on_conflict=user_id,platform,account_id,kind,object_id', {
    method: 'POST', headers: { 'prefer': 'resolution=merge-duplicates,return=minimal' },
    // كل الصفوف بنفس الأعمدة (PostgREST في الإدخال الجماعي)
    body: JSON.stringify(rows.map((r) => ({ user_id: user, platform, account_id: account, kind: r.kind, object_id: r.object_id, first_at: r.first_at,
      last_sent_at: r.last_sent_at, last_seen_at: r.last_seen_at, times_sent: r.times_sent, resolved_at: r.resolved_at, last_code: r.last_code ?? null })))
  });
}
function newMark(kind: string, obj: string, iso: string, code: string | null = null): Mark {
  return { kind, object_id: obj, first_at: iso, last_sent_at: iso, last_seen_at: iso, times_sent: 1, resolved_at: null, last_code: code };
}
async function logSend(user: string, account: string, type: string, status: string, id: string | null, error: string | null): Promise<void> {
  await db('send_log', { method: 'POST', headers: { 'prefer': 'return=minimal' },
    body: JSON.stringify({ user_id: user, account_id: account || '-', type, status, provider_id: id, error: error ? error.slice(0, 200) : null }) }).catch(() => {});
}
// كل رسالة بتتبعت من هنا فيها رابط إيقاف (stop): بيتحط كمان في ترويسات إلغاء الاشتراك بنقرة (lib.ts unsubHeaders — التدقيق الشامل، ٦٩)
async function send(user: string, account: string, type: string, to: string, mail: { subject: string; html: string; text: string; stop: string }): Promise<boolean> {
  try {
    const id = await sendEmail(to, mail.subject, mail.html, mail.text, MAIL_REPLY_TO, unsubHeaders(mail.stop));
    await logSend(user, account, type, 'sent', id, null);
    return true;
  } catch (e) {
    await logSend(user, account, type, 'failed', null, String((e as Error).message || e));
    return false;
  }
}

// ---------- نصوص الرسائل (فصحى) ----------
function hourIn(tz: string): number {
  try { return Number(new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', hourCycle: 'h23' }).format(new Date())) % 24; }
  catch (_) { return new Date().getUTCHours(); }
}
// لغة المحرك لازم تكون متظبطة قبلها (I18N.setLang)
function dateText(iso: string, tz: string, en: boolean): string {
  let day = 0, month = 0;
  try {
    const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, month: 'numeric', day: 'numeric' }).formatToParts(new Date(iso));
    day = Number(parts.find((p) => p.type === 'day')!.value); month = Number(parts.find((p) => p.type === 'month')!.value);
  } catch (_) { const d = new Date(iso); day = d.getUTCDate(); month = d.getUTCMonth() + 1; }
  const months = g.I18N.months();
  return en ? months[month - 1] + ' ' + day : g.ar(day) + ' ' + months[month - 1];
}
// فكّ الهروب بالعكس: الأمبرساند آخر واحد، وإلا «&amp;lt;» اللي أصلها نص مكتوب بترجع «<». لازم يطابق esc في lib.ts
// رابط الأداة بيتكتب جنب اسمها («Ads Center (https://…)»): الوسوم كلها بتتشال، فالنسخة النصية كانت بتقول «التفاصيل الكاملة في Ads Center»
// من غير أي عنوان (التدقيق الشامل ١١ نوفمبر ٢٠٢٦). رابط الإيقاف بيتكتب في آخر الرسالة زي الأول
const APP_LINK = new RegExp('<a href="(' + SITE.replace(/\./g, '\\.') + '/app[^"]*)">([^<]*)</a>', 'g');
function plainLines(lines: string[]): string {
  return lines.map((l) => l.replace(APP_LINK, '$2 ($1)').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')).join('\n\n');
}
function plain(title: string, lines: string[]): string { return title + '\n\n' + plainLines(lines); }
function alertBox(a: any, note: string | null): string {
  const muted = 'margin:0 0 6px;color:#6b7280;font-size:14px;line-height:1.7';
  return '<div style="border-inline-start:4px solid #c2410c;padding:2px 12px;margin:0 0 18px">' +
    '<p style="margin:0 0 6px;font-weight:700;line-height:1.7">' + esc(a.title) + '</p>' +
    '<p style="margin:0 0 6px;line-height:1.8">' + esc(a.detail) + '</p>' +
    (a.impactText ? '<p style="' + muted + '">' + esc(a.impactText) + '</p>' : '') +
    // رقم المنصة جنب «الأقرب للمتجر» اللي اتبنى عليه التنبيه (alerts.js compareText — قرار ٦ أكتوبر ٢٠٢٦)
    (a.compare ? '<p style="' + muted + '">' + esc(a.compare) + '</p>' : '') +
    (note ? '<p style="' + muted + '">' + esc(note) + '</p>' : '') +
    '<p style="margin:0;line-height:1.8">' + esc(a.advice) + '</p></div>';
}
// عدد التنبيهات مع المعدود (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١١٨ — زي ١٠٣ في القاموس: «و١ غيرها» كانت غلط): «تنبيه آخر» و«تنبيهان آخران»
// و«٣ تنبيهات أخرى» و«١١ تنبيهاً آخر». كانت «و١ تنبيه آخر» و«و٢ تنبيهات أخرى» و«و١١ تنبيهات أخرى» في الرسالة العاجلة والملخص. export للاختبارات
export function alertsCountAr(n: number): string {
  if (n === 1) return 'تنبيه آخر';
  if (n === 2) return 'تنبيهان آخران';
  return g.ar(n) + (n <= 10 ? ' تنبيهات أخرى' : ' تنبيهاً آخر');
}
function countPhrase(n: number, en: boolean): string {
  if (en) return n + ' things need action';
  if (n === 2) return 'أمران يحتاجان تدخّلك';
  return g.ar(n) + (n <= 10 ? ' أمور تحتاج' : ' أمراً يحتاج') + ' تدخّلك';
}
// رابط الأداة على الحساب نفسه (Live/js/route.js) — قبل كده /app لوحدها، فكانت بتفتح آخر حساب اتفتح على الجهاز
// (مسؤول الإعلانات عنده كذا عميل). العاجل بيفتح تبويب التنبيهات على طول
function appLink(platform: string, account: string, view = ''): string {
  const q = (account ? platform + '=' + encodeURIComponent(account) : '') + (view ? (account ? '&amp;' : '') + 'view=' + view : '');
  return '<a href="' + SITE + '/app' + (q ? '?' + q : '') + '">Ads Center</a>';
}
const PLAT_NAME: Record<string, string> = { meta: 'Meta', snapchat: 'Snapchat', google: 'Google', tiktok: 'TikTok' };
// رسالة عاجلة واحدة للمستخدم في كل فحص، فيها تنبيهات كل حساباته (قسم لكل حساب). حساب واحد = نفس الرسالة القديمة بالظبط
type Section = { platform: string; account: string; name: string; fresh: any[]; remind: { a: any; m: Mark }[]; ongoing?: Ongoing[] };
// تنبيه عاجل لسه قائم اتبعت قبل كده: عنوانه واسم الإعلان أو الحملة وأول يوم أبلغناه — سطر واحد مش صندوق كامل (مش تكرار للتنبيه)
export type Ongoing = { title: string; name: string; first_at: string };
const ONGOING_MAX = 10;   // سطور القائم لكل حساب في الرسالة العاجلة (الأقدم أول)، والباقي سطر بعدده
export function ongoingItem(a: any, m: Mark): Ongoing {
  return { title: String(a.title || ''), name: String(a.adName || ''), first_at: m.first_at };
}
// كل العاجل القائم في الرسالة: من أقسام الحسابات اللي فيها جديد، ومن الحسابات اللي فحص ساعتها ملقاش جديد (ctx) — الأقدم أول
export function ongoingAll(sections: Section[], ctx: Section[]): { name: string; items: Ongoing[] }[] {
  const out: { name: string; items: Ongoing[] }[] = [];
  sections.concat(ctx).forEach((s) => {
    const items = (s.ongoing || []).slice().sort((x, y) => (x.first_at < y.first_at ? -1 : x.first_at > y.first_at ? 1 : 0));
    if (items.length) out.push({ name: s.name, items });
  });
  return out;
}
// عدد الحسابات بالعربي (التدقيق الشامل ١٣ نوفمبر ٢٠٢٦): بعد «في» مجرور («عاجل: … — في حسابين»)، وخبر لوحده مرفوع
// («ملخص حساباتك (…): حسابان»). قبل كده «— حسابين» في العاجل و«: حسابين» في الملخص
export function accountsPhrase(n: number, en: boolean, nominative = false): string {
  if (en) return n + ' accounts';
  return n === 2 ? (nominative ? 'حسابان' : 'حسابين') : g.ar(n) + (n <= 10 ? ' حسابات' : ' حساباً');
}
function urgentMail(sections: Section[], tz: string, en: boolean, stop: string, ctx: Section[] = []) {
  const fresh = sections.reduce((all: any[], s) => all.concat(s.fresh), []);
  const remind = sections.reduce((all: { a: any; m: Mark }[], s) => all.concat(s.remind), []);
  const one = sections.length === 1 ? sections[0] : null;
  const where = one ? one.name : (en ? 'in ' : 'في ') + accountsPhrase(sections.length, en);
  const subject = fresh.length
    ? (en ? 'Urgent: ' + (fresh.length === 1 ? fresh[0].title : countPhrase(fresh.length, true)) + ' — ' + where
      : 'عاجل: ' + (fresh.length === 1 ? fresh[0].title : countPhrase(fresh.length, false)) + ' — ' + where)
    : (en ? 'Reminder: ' + (remind.length === 1 ? remind[0].a.title + ' is still ongoing' : 'urgent issues still ongoing') + ' — ' + where
      : 'تذكير: ' + (remind.length === 1 ? '«' + remind[0].a.title + '» ما زال قائم' : 'تنبيهات عاجلة ما زالت قائمة') + ' — ' + where);
  const lines: string[] = [];
  sections.forEach((s) => {
    const n = esc(s.name);
    if (!one) lines.push('<p style="margin:18px 0 8px;font-size:16px;font-weight:700;line-height:1.7">' + n + '</p>');
    if (s.fresh.length) {
      lines.push(en ? 'We found something in <strong>' + n + '</strong> that needs your attention now:'
        : 'اكتشفنا في حساب <strong>' + n + '</strong> اللي يحتاج انتباهك الآن:');
      s.fresh.forEach((a) => lines.push(alertBox(a, null)));
    }
    if (s.remind.length) {
      // صياغة صاحب المنتج ١٣ نوفمبر ٢٠٢٦ («تذكير — … منذ يومين») بتعديل: «بعد يومين من إبلاغك به» بدل «منذ أبلغناك به منذ يومين» —
      // «منذ» كانت مكررة، والتذكير بيتبعت بعد ٤٨ ساعة أو أكتر (بالليل QUIET_FROM–QUIET_UNTIL بيستنى لـ ٧ الصبح)، فالجملة دي صح في كل الحالات.
      // تاريخ أول إبلاغ بالظبط في المربع نفسه تحت
      lines.push(en ? 'Reminder — still ongoing two days after we alerted you:' : 'تذكير — ما زال قائم بعد يومين من تنبيهنا لك:');
      s.remind.forEach((r) => lines.push(alertBox(r.a, en ? 'We first alerted you on ' + dateText(r.m.first_at, tz, true) + '.'
        : 'نبّهناك عليه أول مرة يوم ' + dateText(r.m.first_at, tz, false) + '.')));
    }
    if (!one) lines.push(en ? 'Details for this account are in ' + appLink(s.platform, s.account, 'alerts') + '.' : 'تفاصيل هذا الحساب في ' + appLink(s.platform, s.account, 'alerts') + '.');
  });
  if (one) lines.push(en ? 'Full details are in ' + appLink(one.platform, one.account, 'alerts') + '.' : 'التفاصيل الكاملة في ' + appLink(one.platform, one.account, 'alerts') + '.');
  // كل تنبيه عاجل لسه قائم اتبعت قبل كده — في كل حسابات المستخدم، فالرسالة بتقول كل العاجل دلوقتي زي صفحة التنبيهات
  // «أخرى» صح: الجديد والتذكير والقائم مجموعات منفصلة لكل تنبيه (urgentPass). «منذ فترة» بالفصحى (صاحب المنتج كتبها «من فترة»)، وتاريخ كل واحد جنبه
  const still = ongoingAll(sections, ctx), many = still.length > 1 || (still.length === 1 && !one);
  if (still.length) {
    lines.push('<p style="margin:18px 0 8px;font-weight:700;line-height:1.7">' + (en ? 'Other urgent alerts that have been ongoing for a while:' : 'وتنبيهات عاجلة ثانية ما زالت قائمة من فترة:') + '</p>');
    still.forEach((s) => {
      if (many) lines.push('<p style="margin:8px 0 4px;color:#6b7280;font-size:14px">' + esc(s.name) + '</p>');
      s.items.slice(0, ONGOING_MAX).forEach((x) => lines.push('<p style="margin:0 0 4px;line-height:1.8">• <strong>' + esc(x.title) + '</strong>' + (x.name ? ' — ' + esc(x.name) : '') +
        ' <span style="color:#6b7280;font-size:14px">(' + esc(en ? 'since ' + dateText(x.first_at, tz, true) : 'من ' + dateText(x.first_at, tz, false)) + ')</span></p>'));
      const rest = s.items.length - ONGOING_MAX;
      if (rest > 0) lines.push('<p style="margin:0 0 4px;color:#6b7280;font-size:14px">' + esc(en ? 'And ' + rest + ' more — all of them are in Ads Center.'
        : 'و' + alertsCountAr(rest) + ' — كلها في Ads Center.') + '</p>');
    });
  }
  // صياغة وافق عليها صاحب المنتج ١٣ نوفمبر ٢٠٢٦: القديمة كانت بتنفي وبعدين توعد بتذكير («لا نرسل… مرة أخرى: نذكّرك به…»)
  lines.push(en ? 'You won\'t get another email about this alert on its own, except one reminder if it lasts two more days; every urgent email lists what is still ongoing, and your summary shows whether it was resolved.'
    : 'ما توصلك رسالة ثانية عن هذا التنبيه لوحده إلا تذكير واحد إذا استمر يومين؛ وكل رسالة عاجلة تذكر اللي ما زال قائم منها، وملخصك يبيّن إذا انحلّ.');
  lines.push(en ? 'To stop the summary and alerts: <a href="' + stop + '">Stop</a>' : 'عشان توقف الملخص والتنبيهات: <a href="' + stop + '">إيقاف</a>');
  return { subject, html: mailHtml(esc(subject), lines, en ? 'en' : 'ar'), text: plain(subject, lines) + '\n' + stop, stop };
}
export function connectionMail(platform: string, account: string, name: string, en: boolean, stop: string) {
  const n = esc(name), app = appLink(platform, account), p = PLAT_NAME[platform] || platform;
  const subject = en ? 'We lost access to ' + name + ' — open Ads Center to restore it' : 'توقف وصولنا لحساب ' + name + ' — افتح Ads Center عشان ترجّعه';
  const lines = en ? [
    'Hello,',
    'We can no longer read the figures of <strong>' + n + '</strong> on ' + p + ', most likely because the access expired or was removed. The summary and urgent alerts are paused until then.',
    'To restore them, open ' + app + ' and log in with ' + p + ' once — we renew the access automatically.',
    'To stop the summary and alerts instead: <a href="' + stop + '">Stop</a>'
  ] : [
    'مرحباً،',
    'ما عدنا نقدر نقرأ أرقام حساب <strong>' + n + '</strong> على ' + p + '، غالباً لأن صلاحية الدخول انتهت أو تم إلغاؤها. فالملخص والتنبيهات العاجلة توقفت مؤقتاً.',
    'عشان ترجّعها: افتح ' + app + ' وسجّل الدخول بحساب ' + p + ' مرة وحدة، ونجدد الصلاحية تلقائياً.',
    'وإذا تريد توقفها نهائياً: <a href="' + stop + '">إيقاف الملخص والتنبيهات</a>'
  ];
  return { subject, html: mailHtml(esc(subject), lines, en ? 'en' : 'ar'), text: plain(subject, lines) + '\n' + stop, stop };
}
// ربط المتجر وقف (المرحلة ٤) والمستخدم بيقرا الحساب ده بالربط بس: المالك يربط المتجر تاني من «الإعدادات» ← «المتجر وفريقه»، والعضو ميقدرش —
// المالك هو اللي بيربط، وملخص العضو بيرجع لوحده بعدها (نصوص للاعتماد: Live/audit/2026-11-29-digest-store-texts.md)
export function storeLinkMail(platform: string, account: string, name: string, en: boolean, stop: string, owner: boolean) {
  // Google باسمه في الأداة («ربط المتجر بـ Google Ads» — زرار «المتجر وفريقه»)
  const n = esc(name), app = appLink(platform, account), p = platform === 'google' ? 'Google Ads' : PLAT_NAME[platform] || platform;
  const subject = owner
    ? (en ? 'Your store\'s connection to ' + p + ' stopped — reconnect it to keep the summary' : 'ربط متجرك بـ ' + p + ' انقطع — أعد ربطه عشان يستمر الملخص')
    : (en ? 'We lost access to ' + name + ' — the store\'s connection to ' + p + ' stopped' : 'توقف وصولنا لحساب ' + name + ' — انقطع ربط المتجر بـ ' + p);
  const lines = en ? [
    'Hello,',
    owner
      ? 'We can no longer read the figures of <strong>' + n + '</strong> through your store\'s connection to ' + p + ', most likely because the access was removed or expired. The summary and urgent alerts for this account are paused for you and your team.'
      : 'We can no longer read the figures of <strong>' + n + '</strong> because the store\'s connection to ' + p + ' stopped. Your summary and urgent alerts for this account are paused.',
    owner
      ? 'To restore them, open ' + app + ', then "Settings" → "Store & team", and press "Connect the store to ' + p + '". The summary resumes automatically.'
      : 'The store owner can reconnect it in Ads Center, and your summary will resume automatically — nothing to do on your side.',
    'To stop your summary instead: <a href="' + stop + '">Stop</a>'
  ] : [
    'مرحباً،',
    owner
      ? 'ما عدنا نقدر نقرأ أرقام حساب <strong>' + n + '</strong> عن طريق ربط متجرك بـ ' + p + '، غالباً لأن الصلاحية تم إلغاؤها أو انتهت. فالملخص والتنبيهات العاجلة لهذا الحساب توقفت مؤقتاً، لك ولفريقك.'
      : 'ما عدنا نقدر نقرأ أرقام حساب <strong>' + n + '</strong>، لأن ربط المتجر بـ ' + p + ' انقطع. فملخصك وتنبيهاتك العاجلة لهذا الحساب توقفت مؤقتاً.',
    owner
      ? 'عشان ترجّعها: افتح ' + app + '، وبعدها «الإعدادات» ← «المتجر وفريقه»، واضغط «ربط المتجر بـ ' + p + '». والملخص يرجع بعدها تلقائياً.'
      : 'مالك المتجر يقدر يعيد الربط من Ads Center، وملخصك يرجع بعدها تلقائياً بدون أي إجراء منك.',
    'وإذا تريد توقف ملخصك نهائياً: <a href="' + stop + '">إيقاف الملخص والتنبيهات</a>'
  ];
  return { subject, html: mailHtml(esc(subject), lines, en ? 'en' : 'ar'), text: plain(subject, lines) + '\n' + stop, stop };
}
// Meta بتحدد مدة الصلاحية (نحو ٦٠ يوم). Snapchat: إحنا اللي بنحددها — ٦٠ يوم من آخر مرة العميل فتح الحساب ده في الأداة (digest.ts)
export function expiryMail(platform: string, account: string, name: string, expiresAt: string, tz: string, en: boolean, stop: string) {
  const n = esc(name), app = appLink(platform, account), meta = platform === 'meta';
  const subject = en ? 'Open Ads Center to keep alerts for ' + name + ' running' : 'افتح Ads Center عشان يستمر الملخص والتنبيهات لحساب ' + name;
  const lines = en ? [
    'Hello,',
    'Our read access to <strong>' + n + '</strong> ends on ' + dateText(expiresAt, tz, true) +
      (meta ? ' (Meta limits it to about 60 days)' : ' (we keep it for 60 days after you last open this account in Ads Center)') + ', and the summary and alerts stop after that.',
    meta ? 'To renew it, just open ' + app + ' and log in with Meta once — nothing else is needed.'
      : 'To renew it, just open this account in ' + app + ' once — nothing else is needed.',
    'To stop the summary and alerts instead: <a href="' + stop + '">Stop</a>'
  ] : [
    'مرحباً،',
    'صلاحية قراءة حساب <strong>' + n + '</strong> تنتهي يوم ' + dateText(expiresAt, tz, false) +
      (meta ? ' (Meta تحددها بحوالي ٦٠ يوماً)' : ' (نحتفظ بها ٦٠ يوماً من آخر مرة تفتح فيها هذا الحساب في Ads Center)') + '، وبعدها يتوقف الملخص والتنبيهات.',
    meta ? 'عشان تجددها يكفي تفتح ' + app + ' وتسجّل الدخول بحساب Meta مرة وحدة، بدون أي إجراء ثاني.'
      : 'عشان تجددها يكفي تفتح هذا الحساب في ' + app + ' مرة وحدة، بدون أي إجراء ثاني.',
    'وإذا تريد توقفها نهائياً: <a href="' + stop + '">إيقاف الملخص والتنبيهات</a>'
  ];
  return { subject, html: mailHtml(esc(subject), lines, en ? 'en' : 'ar'), text: plain(subject, lines) + '\n' + stop, stop };
}

// ---------- الملخص ----------
const DOW: Record<string, number> = { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 };
function localParts(tz: string): { key: string; dow: number; hour: number } {
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = new Intl.DateTimeFormat('en-US', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit', weekday: 'short', hour: 'numeric', hourCycle: 'h23' }).formatToParts(new Date());
  } catch (_) { return localParts('UTC'); }
  const p: Record<string, string> = {};
  parts.forEach((x) => { p[x.type] = x.value; });
  return { key: p.year + '-' + p.month + '-' + p.day, dow: DOW[p.weekday], hour: Number(p.hour) % 24 };
}
// الفترة كلها أيام مكتملة بتوقيت الحساب (آخر يوم قبل النهارده هناك)؟
export function windowComplete(w: { until: string }, tz: string): boolean { return w.until < localParts(tz || 'UTC').key; }
// تواريخ «YYYY-MM-DD» من غير المحرك — التخطيط بيشتغل في كل تشغيل (كل دقيقتين) من غير ما المحرك يتحمّل. نفس core.js shiftKey/keyDiffDays
export function addDays(key: string, d: number): string {
  const p = key.split('-').map(Number);
  return new Date(Date.UTC(p[0], p[1] - 1, p[2] + d)).toISOString().slice(0, 10);
}
export function daysBetween(a: string, b: string): number {
  const pa = a.split('-').map(Number), pb = b.split('-').map(Number);
  return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
}
// الفترة: من اليوم اللي بعد آخر ملخص لحد أمس. أول ملخص (أو بعد انقطاع طويل): الأيام من آخر يوم ملخص في الجدول
// (الأربعاء بعد الأحد = الأحد–الثلاثاء، والأحد بعد الأربعاء = الأربعاء–السبت)
export function summaryWindow(days: number[], last: string | null, today: string, dow: number): { since: string; until: string } | null {
  const until = addDays(today, -1);
  if (last && last >= until) return null;
  let since: string;
  if (last && daysBetween(last, until) <= 14) since = addDays(last, 1);
  else {
    let gap = 7;
    for (let i = 1; i <= 7; i++) if (days.indexOf((dow - i + 7) % 7) > -1) { gap = i; break; }
    since = addDays(today, -gap);
  }
  return { since: since > until ? until : since, until };
}
// ميعاد الملخص: يوم من أيامه، والساعة عدّت ساعته (الميعاد فات = يتبعت في أول تشغيل بعده)، ومفيش ملخص غطّى أمس. export للاختبارات
export function summaryDue(s: Settings): { since: string; until: string } | null {
  const lp = localParts(s.timezone || 'UTC');
  const days = (s.summary_days || []).map(Number);
  if (days.indexOf(lp.dow) < 0 || lp.hour < (s.summary_hour == null ? 9 : s.summary_hour)) return null;
  return summaryWindow(days, s.last_summary_until, lp.key, lp.dow);
}
// الملخص الشهري (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦): أول أحد في الشهر بعد ساعة الملخص، للشهر اللي فات كله — مرة واحدة
// (last_monthly = الشهر اللي اتبعت ملخصه، مش أرقام)
export function monthlyDue(s: Settings): { since: string; until: string; month: string } | null {
  const lp = localParts(s.timezone || 'UTC');
  if (lp.dow !== 0 || Number(lp.key.slice(8)) > 7 || lp.hour < (s.summary_hour == null ? 9 : s.summary_hour)) return null;
  const until = addDays(lp.key.slice(0, 8) + '01', -1), month = until.slice(0, 7);
  return s.last_monthly === month ? null : { since: month + '-01', until, month };
}
// إجابات «هل كان التشخيص صحيحاً؟» بتاعة المستخدم ده بس (من ٣١ أكتوبر — كانت مشتركة لكل من يفتح الحساب)
async function feedbackOf(user: string, account: string): Promise<any[]> {
  const r = await db('feedback?select=block,since,until,verdict,reasons,note&user_id=eq.' + user + '&view_key=eq.' + encodeURIComponent('meta:' + account) + '&limit=200',
    { method: 'GET' }).catch(() => null);
  const rows = r ? await r.json().catch(() => null) : null;
  return Array.isArray(rows) ? rows : [];
}
// التقرير (DX) + التعديلات ونتيجتها. لو سجل التعديلات فشل، الملخص بيكمّل من غيره
async function buildSummary(user: string, accountId: string, acct: Acct, since: string, until: string, target: Target, cands: any[] | null = null, sens: Sens = null): Promise<{ composed: any; actions: any }> {
  const tz = acct.timezone_name || 'UTC';
  const input = await g.metaDiagnosisInput(accountId, since, until, true);
  input.currency = acct.currency || null;
  input.timezone = tz;
  input.feedback = await feedbackOf(user, accountId);
  // سطر «العائد أعلى/أقل من المستهدف» زي اللي في الأداة — بس لو العميل حدد العائد المستهدف. plat = رقم Meta نفسه جنب كل رقم
  // (diagnosis.js platTotals — «٣ أرقام في كل الأداة»، ٧ نوفمبر ٢٠٢٦: البريد زي الأداة)
  const plat = typeof g.DX.platTotals === 'function' ? g.DX.platTotals(input, 'meta') : null;
  const composed = g.DX.compose(g.DX.analyze(input), { mail: true, target, plat });
  // سطر «ليه رقم Meta أعلى» زي الأداة بالظبط (diagnosis.js DX.platCompare) — من غيره «٥ طلبات» في البريد قصاد ١٦ في مدير الإعلانات
  // من غير ولا كلمة (مراجعة المرحلة ٤، ١٨ أكتوبر ٢٠٢٦). نص البريد (DX.toText) بياخده من composed.platCmp
  composed.platCmp = typeof g.DX.platCompare === 'function' ? g.DX.platCompare(input, 'meta') : null;
  try { composed.costCmp = await costLine(accountId, cands, since, until, sens); } catch (e) {
    composed.costCmp = null;
    console.error('summary cost line failed', String((e as Error).message || e).slice(0, 200));
  }
  let actions = null;
  try {
    const acts = await g.metaActivities(accountId, g.shiftKey(since, -12));
    if (!acts.err) {
      const groups = g.DX.actionGroups(acts.data, tz, since, until);
      const from = g.DX.actionsFrom(groups);
      const objDaily = groups.length ? await g.metaObjectDaily(accountId, groups, from && from < since ? from : since, until) : {};
      actions = g.DX.composeActions(g.DX.evalActions(groups, objDaily, input.daily, until), acct.currency || null);
    }
  } catch (e) {
    console.error('summary actions failed', String((e as Error).message || e).slice(0, 200));
  }
  return { composed, actions };
}

const TONE_COLOR: Record<string, string> = { good: '#15803d', bad: '#b91c1c', mixed: '#c2410c', neutral: '#374151' };
const KIND_COLOR: Record<string, string> = {
  urgent: '#b91c1c', why: '#2563eb', decision: '#b91c1c', watch: '#c2410c', opportunity: '#15803d', follow: '#6b7280', note: '#9ca3af', actions: '#7c3aed'
};
const P = (html: string, extra = '') => '<p style="margin:0 0 6px;line-height:1.8' + (extra ? ';' + extra : '') + '">' + html + '</p>';
const MUTED = 'color:#6b7280;font-size:14px';
function blockHtml(b: any): string {
  const t = g.I18N.t;
  let h = '<div style="border-inline-start:4px solid ' + (KIND_COLOR[b.kind] || '#9ca3af') + ';padding:2px 12px;margin:0 0 20px">';
  if (b.title) h += P(esc(b.title), 'font-weight:700');
  (b.lines || []).forEach((l: string) => { h += P(esc(l)); });
  if (b.bullets && b.bullets.length) {
    h += '<ul style="margin:0 0 6px;padding-inline-start:20px">' + b.bullets.map((x: string) => '<li style="line-height:1.8">' + esc(x) + '</li>').join('') + '</ul>';
  }
  (b.items || []).forEach((it: any) => {
    h += '<div style="border-inline-start:3px solid ' + (TONE_COLOR[it.tone] || '#9ca3af') + ';padding:0 10px;margin:10px 0">' +
      P(esc(it.title), 'font-weight:700') + P(esc(it.meta), MUTED) + it.lines.map((l: string) => P(esc(l))).join('') + '</div>';
  });
  (b.after || []).forEach((l: string) => { h += P(esc(l), b.kind === 'actions' ? MUTED : ''); });
  if (b.causes && b.causes.length) h += P(esc(t('dx.causes') + ' ' + g.DX.listText(b.causes) + '.'));
  if (b.check) h += P('<strong>' + esc(t('dx.check')) + '</strong> ' + esc(b.check));
  if (b.next) h += P('<strong>' + esc(t('dx.next')) + '</strong> ' + esc(b.next));
  return h + '</div>';
}
// عنوان سطر الملخص من آخر نوع ظهر (last_code). المراجعة الثانية للمرحلة ٥: تنبيه الأداء على الإعلان ممكن يبقى أي نوع من عيلته
// (والإرهاق بيعلّي مستوى «انخفاض النتائج» أو «إنفاق أعلى من المعتاد» لـ«عاجل») — كانوا بيقعوا على «توقف الإعلان» لأنهم مش هنا
const KIND_TITLE: Record<string, string> = {
  waste: 'al.waste3.t', 'waste-week': 'al.wasteWeek.t', 'waste-early': 'al.wasteEarly.t', loss: 'al.lowRoas.t', 'cost-max': 'al.costMax.t', stopped: 'al.stopped.t', cpr: 'al.cpr.t', fatigue: 'al.fatigue.t',
  'waste-new': 'al.wasteNew.t', spike: 'al.spike.t', drop: 'al.drop.t',
  'acct-status': 'al.acct.t', 'spend-cap': 'al.cap.t', 'acct-stopped': 'al.acctStopped.t', 'acct-zero': 'al.acctZero.t', 'acct-drop': 'al.acctDrop.t',
  'top-stopped': 'al.topStopped.t', 'spend-cap-near': 'al.capNear.t', 'tracking-off': 'al.trackOff.t', 'lpv-drop': 'al.lpvDrop.t',
  'checkout-off': 'al.buyOff.t', 'link-broken': 'al.link.t'
};
// التعديل الكبير حدث لحظي مش مشكلة ليها «حُلّت/مستمرة» — مبيظهرش في الملخص
const NO_STATUS: Record<string, boolean> = { expiry: true, 'big-edit': true };
// التنبيهات العاجلة اللي اتبعتت من أول الفترة (أو لسه قائمة): «حُلّت» أو «مستمرة» — من البصمات، من غير أي أرقام.
// مراجعة ٨ نوفمبر ٢٠٢٦ (صاحب المنتج: «ليست كل التنبيهات العاجلة تصل للايميل»): القائمة كانت أحدث ٨ بصمات خليط بين «حُلّت»
// و«مستمرة»، والمقارنة مبترجعش صفر للتساوي — حساب Snapchat حقيقي فيه ١١ بصمة منها ٨ مستمرة و٦ بنفس اللحظة عند حد القطع، فكان
// ممكن يسقط تنبيه عاجل لسه قائم من الملخص (وهو المكان الوحيد اللي بيقول عنه بعد التذكير). دلوقتي كل المستمر بيظهر (الأقدم أول:
// أطول مشكلة متسابة فوق)، واللي حُلّ بيكمّل لحد ٨ والزيادة سطر بعددها
export function statusPick(list: Mark[], cap = 8): { pick: Mark[]; more: number } {
  const by = (a: string | null, b: string | null) => (String(a) < String(b) ? -1 : String(a) > String(b) ? 1 : 0);
  const ongoing = list.filter((m) => !m.resolved_at).sort((a, b) => by(a.first_at, b.first_at) || by(a.object_id, b.object_id));
  const resolved = list.filter((m) => m.resolved_at).sort((a, b) => by(b.resolved_at, a.resolved_at) || by(a.object_id, b.object_id));
  const room = Math.max(0, cap - ongoing.length);
  return { pick: ongoing.concat(resolved.slice(0, room)), more: Math.max(0, resolved.length - room) };
}
// export للاختبارات (tests/sync-test.ts — بالمحرك الحقيقي)
export function alertStatusHtml(marks: Record<string, Mark>, cands: any[], since: string, tz: string, en: boolean, target: Target = null): string | null {
  const from = Date.parse(since + 'T00:00:00Z') - 86400000;
  const picked = statusPick(Object.keys(marks).map((k) => marks[k]).filter((m) => !NO_STATUS[m.kind] &&
    (Date.parse(m.first_at) >= from || !m.resolved_at || Date.parse(m.resolved_at as string) >= from)));
  const list = picked.pick;
  if (!list.length) return null;
  const t = g.I18N.t;
  const rows = list.map((m) => {
    // العنصر: إعلان (رقمه)، أو حملة («c:رقمها»)، أو صفحة رابط («u:…» — العنوان كفاية)
    const camp = m.object_id.indexOf('c:') === 0 ? cands.find((x) => x.campaignId === m.object_id.slice(2)) : null;
    const c = m.object_id && !camp && m.object_id.indexOf('u:') !== 0 ? cands.find((x) => x.id === m.object_id) : null;
    const key = (c && c.resultKey) || 'purchase', code = m.last_code || m.kind;
    const title = m.kind === 'connection' ? (en ? 'We lost access to the account' : 'توقف وصولنا للحساب')
      : t(KIND_TITLE[code] || 'al.stopped.t', { label: g.I18N.resultAny(key), one1: t('res1.' + key) });   // تنبيه العائد = «أقل من المستهدف» (حد الخسارة اتشال ٨ نوفمبر ٢٠٢٦)
    const name = !m.object_id || m.object_id.indexOf('u:') === 0 ? ''
      : (camp ? t('al.topStopped.camp', { name: camp.campaignName || '' })
        : (c ? (c.offer || c.headline || '') : (en ? 'an ad that is no longer running' : 'إعلان ما عاد يشتغل')));
    const ok = !!m.resolved_at;
    const status = '<span style="font-weight:700;color:' + (ok ? '#15803d' : '#b91c1c') + '">' + (ok ? (en ? 'resolved' : 'حُلّت') : (en ? 'ongoing' : 'مستمرة')) + '</span>';
    const sent = en ? 'sent ' + dateText(m.first_at, tz, true) : 'أرسلناه ' + dateText(m.first_at, tz, false);
    return P('<strong>' + esc(title) + '</strong>' + (name ? ' — ' + esc(name) : '') + ': ' + status + ' <span style="' + MUTED + '">(' + esc(sent) + ')</span>');
  });
  if (picked.more) rows.push(P(esc(en ? 'And ' + picked.more + ' more resolved.' : 'وحُلّ' + (picked.more >= 3 && picked.more <= 10 ? 'ت ' : ' ') + alertsCountAr(picked.more) + '.'), MUTED));
  return '<div style="border-inline-start:4px solid #b91c1c;padding:2px 12px;margin:0 0 20px">' +
    P(esc(en ? 'Urgent alerts since the previous summary' : 'التنبيهات العاجلة من الملخص اللي قبله'), 'font-weight:700') + rows.join('') + '</div>';
}
// محتوى ملخص حساب واحد (بيتحط في الرسالة كقسم — رسالة واحدة لكل حسابات المستخدم من ٣١ أكتوبر)
type SumSection = { platform: string; account: string; name: string; sum: { composed: any; actions: any }; alerts: string | null };
function summaryParts(sec: SumSection): string[] {
  const o = sec.sum.composed, t = g.I18N.t, parts: string[] = [];
  parts.push('<div style="margin:0 0 16px">' + P(esc(o.period), MUTED) +
    P(esc(o.title), 'font-size:17px;font-weight:700;color:' + (TONE_COLOR[o.tone] || TONE_COLOR.neutral)) + '</div>');
  if (o.basis) parts.push('<div>' + P(esc(o.basis)) + '</div>');
  if (o.kpis && o.kpis.length) {
    const td = 'padding:7px 0;border-bottom:1px solid #e5e7eb';
    // عمود رقم المنصة لو موجود (k.plat — diagnosis.js platKpis)
    parts.push('<div style="margin:0 0 20px"><table role="presentation" style="border-collapse:collapse;width:100%">' +
      o.kpis.map((k: any) => '<tr><td style="' + td + '">' + esc(k.label) + '</td><td style="' + td + ';padding-inline:8px;font-weight:700">' + esc(k.value) +
        '</td><td style="' + td + ';' + MUTED + '">' + esc(t('dx.kpi.prev', { label: o.cmpLabel || t('period.cmpPrev'), v: k.prev })) + '</td>' +
        (k.plat != null ? '<td style="' + td + ';padding-inline-start:8px;' + MUTED + '">' + esc(t('dx.kpi.plat', { v: k.plat })) + '</td>' : '') + '</tr>').join('') + '</table></div>');
  }
  // الشهر بالشهر: عدد أيام الفترتين مختلف، والجملة دي بتقول إزاي الأرقام تتقري (النص المنسوخ فيه نفس السطر — DX.toText)
  if (o.kpiNote) parts.push('<div>' + P(esc(o.kpiNote), MUTED) + '</div>');
  if (o.platCmp) parts.push('<div>' + P(esc(o.platCmp), MUTED) + '</div>');
  if (o.costCmp) parts.push('<div>' + P(esc(o.costCmp), MUTED) + '</div>');
  // بطاقة «مستقر» عنوانها هو نفس العنوان الرئيسي فوق — منكررهوش
  (o.blocks || []).forEach((b: any) => parts.push(blockHtml(b.kind === 'note' && b.title === o.title ? { ...b, title: '' } : b)));
  if (sec.sum.actions) parts.push(blockHtml(sec.sum.actions));
  if (sec.alerts) parts.push(sec.alerts);
  (o.notes || []).forEach((x: string) => parts.push('<div>' + P(esc(x), MUTED) + '</div>'));
  return parts;
}
function summaryText(sec: SumSection): string {
  const acts = sec.sum.actions ? [sec.sum.actions.title].concat(sec.sum.actions.lines || [],
    (sec.sum.actions.items || []).map((it: any) => '• ' + it.title + ' (' + it.meta + ')\n  ' + it.lines.join('\n  ')), sec.sum.actions.after || []).join('\n') : '';
  return g.DX.toText(sec.sum.composed, sec.name) + (acts ? '\n\n' + acts : '');
}
// missing = حسابات في الملخص مقدرناش نقرا أرقامها (الوصول ضاع) — سطر واحد بأسمائها بدل ما تختفي في صمت
function summaryMail(secs: SumSection[], since: string, until: string, s: Settings, en: boolean, stop: string, monthly = false, missing: string[] = []) {
  const one = secs.length === 1 ? secs[0] : null;
  const range = g.fmtRange(since, until);
  // الشهري: «الملخص الشهري لـ X (سبتمبر): …»
  const monthName = g.I18N.months()[Number(since.slice(5, 7)) - 1];
  const who = one ? one.name : (en ? 'your accounts' : 'حساباتك');
  const head = one ? one.sum.composed.title : accountsPhrase(secs.length, en, true);
  const subject = monthly
    ? (en ? (one ? one.name : 'Your accounts') + ' monthly summary, ' + monthName + ': ' : 'الملخص الشهري لـ' + who + ' (' + monthName + '): ') + head
    : (en ? (one ? one.name : 'Your accounts') + ' summary, ' + range + ': ' : 'ملخص ' + who + ' (' + range + '): ') + head;
  const parts: string[] = [];
  // حسابات كتير (أكتر من COMPACT_AFTER): سطر لكل حساب بحكمه في الأول، والتفاصيل للي محتاج انتباه بس (حكمه «سيئ» أو «مختلط»)، والباقي
  // برابطه — عشان الرسالة متطولش (Gmail بيقصّ الرسالة اللي فوق ~١٠٢ كيلوبايت). اقتراح اتوافق عليه ٣١ أكتوبر ٢٠٢٦
  const compact = secs.length > COMPACT_AFTER;
  if (compact) {
    parts.push('<div style="margin:0 0 18px">' + P('<strong>' + esc(en ? 'All your accounts at a glance:' : 'كل حساباتك باختصار:') + '</strong>') +
      secs.map((sec) => P('<strong>' + esc(sec.name) + '</strong>: <span style="color:' + (TONE_COLOR[sec.sum.composed.tone] || TONE_COLOR.neutral) + '">' +
        esc(sec.sum.composed.title) + '</span>' + (needsAttention(sec) ? '' : ' — ' + appLink(sec.platform, sec.account)))).join('') + '</div>');
    if (secs.some(needsAttention)) parts.push(P('<strong>' + esc(en ? 'The accounts that need your attention:' : 'الحسابات اللي تحتاج انتباهك:') + '</strong>'));
  }
  secs.forEach((sec) => {
    if (compact && !needsAttention(sec)) return;
    if (!one) parts.push('<p style="margin:22px 0 10px;font-size:18px;font-weight:700;line-height:1.6;border-bottom:1px solid #e5e7eb;padding-bottom:6px">' +
      esc(sec.name) + '</p>');
    parts.push(...summaryParts(sec));
    if (!one) parts.push('<div>' + P((en ? 'Details: ' : 'التفاصيل: ') + appLink(sec.platform, sec.account), MUTED) + '</div>');
  });
  if (missing.length) {
    parts.push('<div>' + P(esc(en ? 'We could not read the figures of: ' + missing.join(', ') + '; we will try again in the next summary.'
      : 'ما قدرنا نقرأ أرقام: ' + missing.join('، ') + '، ونحاول مرة ثانية في الملخص الجاي.'), MUTED) + '</div>');
  }
  const days = daysText(s.summary_days || [0, 3], en ? 'en' : 'ar'), hour = hourText(s.summary_hour == null ? 9 : s.summary_hour, en ? 'en' : 'ar');
  const target = one ? '<strong>' + esc(one.name) + '</strong>' : (en ? 'your accounts' : 'حساباتك');
  const tz = esc(s.timezone || 'UTC'), app = one ? appLink(one.platform, one.account) : appLink('', '');
  parts.push(monthly
    ? (en ? 'You receive this monthly summary for ' + target + ' on the first Sunday of each month, alongside your summary on ' + days + '. Full details are in ' + app + '.'
      : 'يوصلك هذا الملخص الشهري لـ' + target + ' في أول أحد من كل شهر، مع ملخصك ' + days + '. التفاصيل الكاملة في ' + app + '.')
    : (en
      ? 'You receive this summary for ' + target + ' on ' + days + ' at ' + hour + ' (' + tz + '). Full details are in ' + app + '; to add accounts or change the schedule open Ads Center, then "Settings", then "Automatic summary by email".'
      : 'يوصلك هذا الملخص لـ' + target + ' ' + days + ' الساعة ' + hour + ' (' + tz + '). التفاصيل الكاملة في ' + app + '، وعشان تضيف حسابات أو تعدّل المواعيد: افتح Ads Center، وبعدها «الإعدادات»، وبعدها «الملخص التلقائي بالبريد».'));
  parts.push(en ? 'To stop the summary and alerts: <a href="' + stop + '">Stop</a>' : 'عشان توقف الملخص والتنبيهات: <a href="' + stop + '">إيقاف</a>');
  const heading = esc(monthly ? (en ? 'Monthly summary — ' + (one ? one.name : 'your accounts') + ', ' + monthName : 'الملخص الشهري — ' + who + '، ' + monthName)
    : (en ? 'Store summary — ' + (one ? one.name : 'your accounts') : (one ? 'ملخص المتجر — ' + one.name : 'ملخص حساباتك')));
  const glance = compact ? secs.map((sec) => sec.name + ': ' + sec.sum.composed.title).join('\n') + '\n\n' : '';
  // النسخة النصية بسطر المواعيد وسطر الإيقاف زي HTML (التدقيق الشامل ١٣ نوفمبر ٢٠٢٦): كانت بتنتهي برابط من غير ما تقول إنه للإيقاف
  const text = subject + '\n\n' + glance + (compact ? secs.filter(needsAttention) : secs).map(summaryText).join('\n\n— — —\n\n') + '\n\n' +
    plainLines(parts.slice(-2)) + '\n' + stop;
  return { subject, html: mailHtml(heading, parts, en ? 'en' : 'ar'), text, stop };
}
const COMPACT_AFTER = 3;
export function needsAttention(sec: { sum: { composed: { tone?: string } } }): boolean {
  const tone = sec.sum.composed.tone;
  return tone === 'bad' || tone === 'mixed';
}

// ---------- فحص حساب واحد ----------
// من ٣١ أكتوبر ٢٠٢٦ (قرار صاحب المنتج: «اجعلها لكل مستخدم ملخص خاص به»): ملخص لكل مستخدم فيه حساباته، بإعداداته وعلى بريده.
// كل حساب بيتفحص لوحده (الحجز والإرسال تحت): الفحص العاجل مرة في الساعة، والملخص قسم لكل حساب في رسالة واحدة. نفس الحساب عند أكتر
// من مستخدم: إعلانات Meta بتتجاب مرة في التشغيل (RUN_CANDS)، وكل مستخدم صلاحيته بتتأكد لوحدها
type Settings = { user_id: string; email: string; lang: string; timezone: string; summary_days: number[]; summary_hour: number; last_summary_until: string | null;
  last_monthly?: string | null; summary_pending?: string | null; summary_pending_at?: string | null; monthly_pending?: string | null; monthly_pending_at?: string | null };
type DAcct = { user_id: string; platform: string; account_id: string; name?: string | null; checked_at: string | null; claimed_until?: string | null;
  need_summary?: string | null; need_monthly?: string | null; urgent_due?: boolean; edits_at?: string | null; store_id?: string | null };
// التعديلات تتقري من إمتى؟ من آخر قراءة ناجحة لسجل التعديلات (edits_at — ولو لسه مفيش: آخر فحص)، وبحد أقصى EDITS_LOOKBACK_MS لورا؛
// أول فحص خالص: آخر ساعتين. التدقيق الشامل ١١ نوفمبر ٢٠٢٦: كانت من «آخر فحص» (checked_at)، والفحص اللي فشل مؤقتاً — أو نجح وسجل
// التعديلات نفسه مرجعش — بيحرّك checked_at، فالتعديلات اللي قبله مكانتش بتتقيّم أبداً («تعديل كبير» بيضيع من البريد)
export function editsSince(a: { edits_at?: string | null; checked_at: string | null }, now: number): number {
  const last = Date.parse(a.edits_at || a.checked_at || '');
  return isFinite(last) ? Math.max(last, now - EDITS_LOOKBACK_MS) : now - 2 * 3600000;
}
const RUN_CANDS = new Map<string, any[]>();
// نتايج «حاول تاني» (عطل مؤقت): الحساب بيرجع بعد RETRY_AFTER_MS، وقسم ملخصه بيستناه
const RETRY_OUTCOMES: Record<string, boolean> = { 'meta-retry': true, 'snap-retry': true, 'google-retry': true, error: true };

// summaryRetry = قسم ملخص فشل بناؤه (والفحص العاجل نفسه تم): القسم بيستنى المحاولة الجاية، والتنبيهات اللي اتلاقت بتتبعت عادي
type AcctResult = { platform: string; account: string; name: string; outcome: string; section: Section | null; keep: Mark[]; sentRows: Mark[];
  summary: SumSection | null; monthly: SumSection | null; summaryRetry?: boolean; ongoing?: Ongoing[]; editsAt?: string };
type CheckOpts = { doUrgent: boolean; due: { since: string; until: string } | null; monthly: { since: string; until: string } | null; stop: string };
function blankResult(platform: string, account: string, name: string): AcctResult {
  return { platform, account, name, outcome: 'error', section: null, keep: [], sentRows: [], summary: null, monthly: null };
}

// الوصول ضاع: رسالة واحدة وتذكير واحد بعد يومين (لكل حساب — رسالتها لوحدها زي الأول). viaStore = المستخدم بيقرا الحساب ده بربط
// متجر بس (مفيش صلاحية شخصية) والربط وقف — الرسالة عن ربط المتجر: المالك يربطه تاني، والعضو يستنى المالك (المرحلة ٤)
async function lostAccess(s: Settings, res: AcctResult, marks: Record<string, Mark>, o: CheckOpts, viaStore: { store: string; role: string } | null = null): Promise<AcctResult> {
  const user = s.user_id, now = Date.now(), iso = new Date(now).toISOString();
  res.outcome = 'lost';
  const m = marks['connection|'];
  // الرسالة وتذكيرها في الفحص العاجل بس — وده بالنهار بتوقيت المستخدم (digest_claim: من ٧ لـ ٢٢)، زي التنبيهات ورسالة الصلاحية (accessMarks).
  // حجز الملخص ممكن يبقى بالليل (قسم بيتعاد بعد عطل مؤقت)، وكانت الرسالة بتطلع ساعتها؛ دلوقتي بتستنى أول فحص عاجل بعده (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢٠)
  const due = o.doUrgent && (!m || m.resolved_at || (m.times_sent < 2 && now - Date.parse(m.last_sent_at) >= REMIND_AFTER_MS));
  if (!due) {
    if (m && !m.resolved_at) await saveMarks(user, res.platform, res.account, [{ ...m, last_seen_at: iso }]);
    return res;
  }
  const mail = viaStore ? storeLinkMail(res.platform, res.account, res.name, s.lang === 'en', o.stop, viaStore.role === 'owner')
    : connectionMail(res.platform, res.account, res.name, s.lang === 'en', o.stop);
  if (await send(user, res.account, 'urgent', s.email, mail)) {
    await saveMarks(user, res.platform, res.account, [m && !m.resolved_at ? { ...m, last_sent_at: iso, last_seen_at: iso, times_sent: m.times_sent + 1 } : newMark('connection', '', iso)]);
  }
  return res;
}
// الوصول رجع (بصمة «الوصول ضاع» بتتقفل)، والصلاحية قربت تخلص: رسالة واحدة (بتتحل لوحدها لما العميل يفتح الأداة وتتجدد) — مش بالليل
async function accessMarks(s: Settings, res: AcctResult, marks: Record<string, Mark>, expiresAtIso: string | null, tz: string, o: CheckOpts): Promise<Mark[]> {
  const keep: Mark[] = [], now = Date.now(), iso = new Date(now).toISOString();
  const conn = marks['connection|'];
  if (conn && !conn.resolved_at) keep.push({ ...conn, resolved_at: iso });
  const exp = marks['expiry|'];
  const expiresAt = expiresAtIso ? Date.parse(expiresAtIso) : NaN;
  if (isFinite(expiresAt) && expiresAt - now < EXPIRY_WARN_MS) {
    if (o.doUrgent && (!exp || exp.resolved_at)) {
      if (await send(s.user_id, res.account, 'expiry', s.email, expiryMail(res.platform, res.account, res.name, expiresAtIso as string, tz, s.lang === 'en', o.stop))) {
        keep.push(newMark('expiry', '', iso));
      }
    }
  } else if (exp && !exp.resolved_at) keep.push({ ...exp, resolved_at: iso });
  return keep;
}
// التنبيهات العاجلة قصاد البصمات: الجديد بيتبعت، والمستمر يومين بعد أول رسالة بيتفكّر بيه مرة، والباقي بيتسجّل إنه لسه ظاهر،
// واللي مبقاش ظاهر بيتقفل «حُلّت» بقاعدة resolveNow. export للاختبارات (tests/sync-test.ts)
export function urgentPass(res: AcctResult, all: { urgent: any[]; alive: Record<string, boolean>; failed: Failed }, marks: Record<string, Mark>, keep: Mark[], sentRows: Mark[]): void {
  const now = Date.now(), iso = new Date(now).toISOString();
  const fresh: any[] = [], remind: { a: any; m: Mark }[] = [], ongoing: Ongoing[] = [], seen: Record<string, boolean> = {};
  for (const al of all.urgent) {
    // البصمة بالعيلة (familyOf) — والنوع نفسه في last_code. التذكير بيعرض نص التنبيه الحالي، فلو المشكلة زادت («يومان» بقت
    // «أسبوع كامل») التذكير بيقولها
    const code = String(al.code || 'other'), obj = String(al.adId || al.objectId || '');
    const k = alertKey(al);
    if (seen[k]) continue;
    seen[k] = true;
    const m = marks[k];
    if (!m || m.resolved_at) { fresh.push(al); sentRows.push(newMark(familyOf(code), obj, iso, code)); }
    else if (m.times_sent < 2 && now - Date.parse(m.last_sent_at) >= REMIND_AFTER_MS) {
      remind.push({ a: al, m });
      sentRows.push({ ...m, last_sent_at: iso, last_seen_at: iso, times_sent: m.times_sent + 1, last_code: code });
    } else {
      keep.push({ ...m, last_seen_at: iso, last_code: code });
      // لسه عاجل واتبعت قبل كده (أول مرة + التذكير): مش رسالة لوحده، بس أي رسالة عاجلة بتطلع بتقول إنه لسه قائم
      ongoing.push(ongoingItem(al, m));
    }
  }
  res.ongoing = ongoing;
  for (const k in marks) {
    const m = marks[k];
    if (seen[k] || m.resolved_at || SYSTEM_KINDS[m.kind]) continue;
    const r = resolveNow(m, !!all.alive[k], all.failed, now);
    if (r === 'seen') keep.push({ ...m, last_seen_at: iso });
    else if (r === 'resolve') keep.push({ ...m, resolved_at: iso });
  }
  if (fresh.length || remind.length) res.section = { platform: res.platform, account: res.account, name: res.name, fresh, remind, ongoing };
}
// الملخص (والشهري): «حُلّت/مستمرة» بحالة الساعة دي — اللي هيتبعت دلوقتي معدود كأنه اتبعت
async function summarySections(res: AcctResult, marks: Record<string, Mark>, cands: any[], tz: string, en: boolean, target: Target, o: CheckOpts,
  build: (since: string, until: string) => Promise<{ composed: any; actions: any }>): Promise<void> {
  if (!o.due && !o.monthly) return;
  res.keep.concat(res.sentRows).forEach((m) => { marks[familyOf(m.kind) + '|' + m.object_id] = m; });
  const sec = async (w: { since: string; until: string }): Promise<SumSection> =>
    ({ platform: res.platform, account: res.account, name: res.name, sum: await build(w.since, w.until), alerts: alertStatusHtml(marks, cands, w.since, tz, en, target) });
  // التقرير فشل (مهلة التشغيل أو عطل في المنصة): التنبيهات العاجلة اللي اتلاقت في نفس الفحص متضيعش — القسم بس بيستنى (مراجعة ١ نوفمبر، ر٤)
  for (const [kind, w] of [['summary', o.due], ['monthly', o.monthly]] as ['summary' | 'monthly', { since: string; until: string } | null][]) {
    if (!w) continue;
    // آخر يوم في الفترة لسه مخلصش بتوقيت الحساب (ميعاد الملخص بتوقيت المستخدم، وحساب بتوقيت متأخر زي أمريكا يومه بيخلص بعده): القسم بيستنى
    // لحد ما يكمل، والرسالة بتستناه بحد أقصى SUMMARY_PARTIAL_AFTER_MS (مراجعة ١ نوفمبر، ر٥ — «أيام مكتملة» في الملخص لازم تبقى صح)
    if (!windowComplete(w, tz)) { res.summaryRetry = true; continue; }
    try { res[kind] = await sec(w); } catch (e) {
      res.summaryRetry = true;
      console.error('summary section failed', String((e as Error).message || e).slice(0, 200));
    }
  }
}

function checkUserAccount(s: Settings, a: DAcct, us: Record<string, unknown> | null, o: CheckOpts): Promise<AcctResult> {
  return a.platform === 'snapchat' ? checkSnapAccount(s, a, us, o) : a.platform === 'google' ? checkGoogleAccount(s, a, us, o) : checkMetaAccount(s, a, us, o);
}
// مصادر قراءة حساب Meta بالترتيب (المرحلة ٤): ربط المتجر (المستخدم عضو فيه وحسابه في Meta هو الحساب ده — digestStoreFor) ثم صلاحية المستخدم
// الشخصية المحفوظة — نفس قاعدة الأداة جوّه متجر مربوط. كل مصدر بيرجّع المفتاح وتاريخ انتهائه (الربط: null — بيتجدد لوحده، فمفيش رسالة
// «قرب ينتهي»)، وdrop = اللي بيتعمل لو Meta رفضته (الربط بيتشال بإصداره / الصلاحية بتتعلّم)، أو 'decrypt' (عطل عندنا)، أو null (مفيش)
type MetaSrc = { token: string; expiresAt: string | null; drop: () => Promise<unknown> };
async function metaStoreSrc(store: string, conn: any): Promise<MetaSrc | null> {
  if (!conn) return null;
  const tk = await storeMetaToken(store, conn).catch(() => 'reconnect' as const);
  if (tk === 'reconnect') return null;
  // الملخص استخدام للربط: المسح اليومي ميمسحش ربط فريقه بيقراه بالبريد بس
  await touch(store, 'meta', conn).catch(() => null);
  return { token: tk, expiresAt: null, drop: () => dropLink(store, 'meta', Number(conn.version)) };
}
async function metaPersonalSrc(user: string, account: string): Promise<MetaSrc | 'decrypt' | null> {
  const rows = await rpc('vault_user_get', { p_user: user, p_account: account });
  const t = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!t) return null;
  try {
    const token = await unseal(t.ciphertext, t.iv, account);
    return { token, expiresAt: t.expires_at, drop: () => rpc('vault_user_mark_error', { p_user: user, p_account: account, p_error: 'meta rejected stored token' }) };
  } catch (_) {
    // عطل عندنا (مفتاح التشفير اتغيّر؟) مش عند العميل — منبعتلوش حاجة
    await rpc('vault_user_mark_error', { p_user: user, p_account: account, p_error: 'decrypt failed' });
    return 'decrypt';
  }
}
async function checkMetaAccount(s: Settings, a: DAcct, us: Record<string, unknown> | null, o: CheckOpts): Promise<AcctResult> {
  const user = s.user_id, account = a.account_id, en = s.lang === 'en', tz = s.timezone || 'UTC';
  const res = blankResult('meta', account, (await accountName(account)) || a.name || account);
  const marks = await marksOf(user, 'meta', account);
  // متجر الحساب وربطه — عطل في قاعدة البيانات = نعيد بعدين (مش «الوصول ضاع» لعضو بيقرا بالربط بس)
  let sf: { store: string; role: string } | null = null, conn: any = null;
  try {
    sf = await digestStoreFor(user, 'meta', account, a.store_id);
    conn = sf ? await connOf(sf.store, 'meta') : null;
  } catch (_) { res.outcome = 'meta-retry'; return res; }
  usage = freshUsage();
  try {
    let acct: Acct | undefined, expiresAt: string | null = null, decrypt = false, personal = false;
    const sources: (() => Promise<MetaSrc | 'decrypt' | null>)[] = sf && conn ? [() => metaStoreSrc((sf as { store: string }).store, conn)] : [];
    sources.push(async () => { const p = await metaPersonalSrc(user, account); personal = !!p; return p; });
    for (const next of sources) {
      const src = await next();
      if (src === 'decrypt') { decrypt = true; continue; }
      if (!src) continue;
      metaToken = src.token;
      const got = await accountOrFail(account);
      if (got.fail === 'retry') { res.outcome = 'meta-retry'; return res; }
      if (got.acct) { acct = got.acct; expiresAt = src.expiresAt; break; }
      await src.drop();
    }
    if (!acct) {
      if (decrypt) { res.outcome = 'decrypt-failed'; return res; }
      // المستخدم بيقرا بربط المتجر بس (مفيش صلاحية شخصية خالص) والربط وقف: رسالة «ربط المتجر انقطع» (للمالك: اربطه تاني؛ للعضو: المالك يربطه)
      return await lostAccess(s, res, marks, o, sf && !personal ? sf : null);
    }
    res.name = acct.name || account;
    const keep = await accessMarks(s, res, marks, expiresAt, acct.timezone_name || tz, o);
    // مفيش فحص عاجل، وكل أقسام الملخص المطلوبة آخر يوم فيها لسه مخلصش بتوقيت الحساب: مفيش حاجة تتعمل دلوقتي، فالقسم بيستنى من غير
    // ما الإعلانات تتحمّل (كانت بتتحمّل كاملة كل ١٠ دقايق وبعدها الشرط يتفحص في summarySections — طلبات مهدرة من حد Meta المشترك)
    const tzA = acct.timezone_name || tz;
    if (!o.doUrgent && (o.due || o.monthly) && [o.due, o.monthly].every((w) => !w || !windowComplete(w, tzA))) {
      res.keep = keep;
      res.summaryRetry = true;
      res.outcome = 'ok';
      return res;
    }

    let cands = RUN_CANDS.get(account) || null;
    if (!cands) {
      cands = await loadCandidates(account, acct);
      if (cands) RUN_CANDS.set(account, cands);
    }
    if (!cands) { res.keep = keep; res.outcome = 'meta-retry'; return res; }
    // إعدادات المستخدم لحساب Meta ده — نفس اللي الأداة بتحكم بيه
    const eff = effectiveFor(us, 'meta', acct.currency || null, account);

    const sentRows: Mark[] = [];
    if (o.doUrgent) {
      // التعديلات من آخر قراءة ناجحة لسجل التعديلات (editsSince فوق). العلامة بتتحرك لوقت بداية الفحص ده بس لو السجل اتقرا فعلاً
      const startedAt = Date.now();
      const all = await allUrgent(account, acct, cands, editsSince(a, startedAt), eff.target, eff.sens);
      if (!all.failed.edits) res.editsAt = new Date(startedAt).toISOString();
      urgentPass(res, all, marks, keep, sentRows);
      // «ما حققته»: اللي صرف في النافذة من أرقام Meta الخام (إعلان اتمسح ومتجابش برقمه لسه منهم)
      const cx = CAND_CTX.get(cands);
      await valueRecord(user, 'meta', account, a.store_id, tzA, acct.currency || null, cands,
        cx ? Object.keys(cx.insights).filter((id) => cx.insights[id].some((r: any) => g.num(r.spend) > 0)) : null, all.problems, eff);
    }
    res.keep = keep;
    res.sentRows = sentRows;
    const list = cands;
    await summarySections(res, marks, list, acct.timezone_name || tz, en, eff.target, o,
      (since, until) => buildSummary(user, account, acct, since, until, eff.target, list, eff.sens));
    res.outcome = 'ok';
    return res;
  } finally {
    metaToken = '';
    mergeUsage(runUsage, usage);
  }
}

// ---------- Snapchat (المرحلة ٢ من «الملخص لكل المنصات» — ٣١ أكتوبر ٢٠٢٦) ----------
// النسخة المقفولة بتروح للـ Worker (Live/api/digest-fetch.js) يفتحها لصاحبها ويجدد الجلسة وينفّذ نفس طلب الأداة (api/snapchat-ads-fetch.js)،
// وبيرجّع نسخة جديدة بنحفظها مكان القديمة (تاريخ الانتهاء زي ما هو). auth = Snapchat (أو النسخة) رفضت = المستخدم يربط تاني.
// مفيش مشاركة أرقام بين المستخدمين هنا (زي RUN_CANDS لـ Meta): كل مستخدم بصلاحيته هو، فالرفض بيبان لصاحبه
// store + conn = القراءة بربط المتجر (المرحلة ٤): نفس دالة Snapchat في الـ Worker بالكاش والتجديد بقفل (connect.ts linkCall — زي الفريق في الأداة).
// الربط اتشال (reconnect/connection) أو Snapchat رفضت (٤٠١/٤٠٣) = auth، والمصدر اللي بعده بيتجرّب
type SnapCtx = { user: string; account: string; sealed: string; store?: string; conn?: any };
async function snapCall(ctx: SnapCtx, call: Record<string, unknown>): Promise<{ ok: boolean; auth: boolean; data: any }> {
  if (ctx.store) {
    const out = await linkCall(ctx.store, 'snapchat', ctx.conn, 'snapchat-ads-fetch', call).catch(() => ({ error: 'upstream', http: 502 }));
    if ('error' in out) return { ok: false, auth: out.error === 'reconnect' || out.error === 'connection', data: null };
    if (out.status === 401 || out.status === 403) return { ok: false, auth: true, data: null };
    return { ok: out.status === 200, auth: false, data: out.data };
  }
  let r: Response;
  try {
    r = await fetch(SITE + '/api/digest-fetch', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-key': runnerKey },
      body: JSON.stringify({ platform: 'snapchat', user: ctx.user, sealed: ctx.sealed, call }),
      signal: AbortSignal.timeout(callTimeout(runDeadline, Date.now()))
    });
  } catch (_) { return { ok: false, auth: false, data: null }; }
  const j = await r.json().catch(() => null);
  if (!j) return { ok: false, auth: false, data: null };
  if (r.status === 401 && j.code === 'AUTH') return { ok: false, auth: true, data: null };
  if (!r.ok) return { ok: false, auth: false, data: null };
  if (typeof j.sealed === 'string' && j.sealed && j.sealed !== ctx.sealed) {
    ctx.sealed = j.sealed;
    const c = await seal(j.sealed, sealedAad(ctx.user, 'snapchat', ctx.account));
    await rpc('vault_sealed_rotate', { p_user: ctx.user, p_platform: 'snapchat', p_account: ctx.account, p_cipher: c.ct, p_iv: c.iv }).catch(() => {});
  }
  // رد Snapchat نفسها على الطلب: ٤٠١/٤٠٣ = الصلاحية على الحساب ده اتشالت
  if (j.status === 401 || j.status === 403) return { ok: false, auth: true, data: null };
  return { ok: j.status === 200, auth: false, data: j.data };
}
// نفس خطوات loadSnapchatAdsForAccount في js/snapchat.js من غير الواجهة. needPeriod = الملخص محتاج أرقام الفترة نفسها (من غيرها
// periodOf بيرجّع أرقام الأسبوع). أرقام الأسبوع فشلت = null (منحكمش على حاجة — زي Meta). keepAds = إعلانات لازم ترجع حتى لو متوقفة ومن غير أرقام
// (إعلانات مشكلات «ما حققته» — valueReadSnap)
async function snapCandidates(ctx: SnapCtx, tz: string, period: Record<string, unknown>, needPeriod = false, keepAds: string[] = []): Promise<{ cands: any[] | null; account: any; auth: boolean }> {
  const r = await snapCall(ctx, { action: 'ads', adAccountId: ctx.account, clientTz: tz, period, ...(keepAds.length ? { keepAds } : {}) });
  if (!r.ok || !r.data) return { cands: null, account: null, auth: r.auth };
  const p = r.data;
  // الفترة اللي رجعت لازم تبقى اللي اتطلبت بالظبط — زي الأداة (js/snapchat.js: «تعذّر تحميل الفترة»)، مش أرقام فترة تانية في البريد
  const samePeriod = !needPeriod || (!!p.period && p.period.since === period.since && p.period.until === period.until);
  if (p.statsError || (needPeriod && !p.periodStats) || !samePeriod) return { cands: null, account: p.account || null, auth: false };
  const list = p.ads || [];
  // p.period = مدى الفترة زي الأداة (js/snapchat.js): الـ Worker بيرجّع أرقام الفترة يوم بيوم، ومن غير المدى التحويل بيقراها كأنها مجاميع فتطلع
  // أصفار — سطر «التكلفة مقابل الحد» مكانش بيظهر في أي ملخص Snapchat (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢٢)
  const cands = list.length ? g.transformSnapchatAds(list, (p.stats && p.stats.timeseries_stats) || [], g.daysFromRange(p.range), p.account && p.account.currency,
    p.squads, p.campaigns, p.periodStats, p.storeStats ? p.storeStats.timeseries_stats || [] : null, p.periodStoreStats, p.creatives, p.media, p.period) : [];
  cands.forEach((c: any) => { c.source = 'snapchat:' + ctx.account; });
  return { cands, account: p.account || {}, auth: false };
}
// وسم «عُدّل…» على الإعلانات (زي js/snapchat.js loadSnapchatEdits — المحرك بيحكم بيه): سجل تعديلات الحملات والمجموعات والإعلانات
// الشغّالة في دفعات ٢٠ ورا بعض (حد طلبات Cloudflare وحد سرعة Snapchat)، وتعديلات آخر ٨ أيام على الإعلان ومجموعته وحملته.
// دفعة فشلت = عناصرها من غير وسم (زي الأداة). الوقت قرّب يخلص = منكمّلش الدفعات
const SNAP_CHANGE_BATCH = 20, SNAP_EDIT_DAYS = 8;
// export للاختبارات (tests/sync-test.ts — الوسم بيتحط على الإعلان نفسه، فبيتشاف من غير المحرك)
export async function snapEdits(ctx: SnapCtx, cands: any[], tz: string): Promise<void> {
  const want: Record<string, Record<string, number>> = { campaign: {}, adsquad: {}, ad: {} };
  cands.forEach((c) => {
    if (!c.active) return;
    if (c.campaignId) want.campaign[c.campaignId] = 1;
    if (c.adsetId) want.adsquad[c.adsetId] = 1;
    if (c.nativeId) want.ad[c.nativeId] = 1;
  });
  const all: { level: string; id: string }[] = [];
  ['campaign', 'adsquad', 'ad'].forEach((l) => Object.keys(want[l]).forEach((id) => all.push({ level: l, id })));
  const changes: Record<string, any[]> = {};
  for (let i = 0; i < all.length; i += SNAP_CHANGE_BATCH) {
    if (runDeadline && Date.now() > runDeadline - 30000) break;
    const batch = all.slice(i, i + SNAP_CHANGE_BATCH), ids: Record<string, string[]> = { campaign: [], adsquad: [], ad: [] };
    batch.forEach((x) => ids[x.level].push(x.id));
    const r = await snapCall(ctx, { action: 'changes', ids });
    if (!r.ok || !r.data || !Array.isArray(r.data.changes)) continue;
    (Array.isArray(r.data.done) ? r.data.done : batch.map((x) => x.level + ':' + x.id)).forEach((k: string) => { changes[k] = []; });
    r.data.changes.forEach((ch: any) => { const k = ch.level + ':' + ch.id; if (changes[k]) changes[k].push(ch); });
  }
  const since = g.shiftKey(g.todayKeyInTz(tz), -SNAP_EDIT_DAYS), byObj: Record<string, any[]> = {};
  Object.keys(changes).forEach((k) => changes[k].forEach((ch: any) => {
    g.snapEditsOf(ch, tz).forEach((e: any) => { if (e.date >= since) (byObj[k] = byObj[k] || []).push(e); });
  }));
  cands.forEach((c) => {
    const list = ([] as any[]).concat(byObj['ad:' + c.nativeId] || [], (c.adsetId && byObj['adsquad:' + c.adsetId]) || [], (c.campaignId && byObj['campaign:' + c.campaignId]) || [])
      .sort((x: any, y: any) => (x.time < y.time ? -1 : x.time > y.time ? 1 : 0));
    c.edits = list.length ? list : null;
  });
}
// تنبيهات Snapchat العاجلة: المحرك (ui.js accountsMeta لحساب غير Meta) + الروابط المعطّلة. تنبيهات الموقع (Meta بس) والتعديل
// الكبير (من سجل Meta) مش هنا لسه
async function snapUrgent(account: string, name: string, tz: string, cur: string | null, cands: any[], target: Target, sens: Sens): Promise<{ urgent: any[]; alive: Record<string, boolean>; problems: Hot[]; failed: Failed }> {
  const ua = analyzeUrgent('snapchat:' + account, { label: 'Snapchat — ' + name, currency: cur, timeZone: tz, metaAccountStatus: null, spendCapReached: false,
    spendCap: 0, amountSpent: 0 }, cands, target, sens);
  const failed: Failed = { site: false, edits: false, links: false };
  let links: any[] = [];
  try { links = g.PauseProofAlerts.linkAlerts(await brokenLinks(cands), alertFmt()); } catch (e) {
    failed.links = true;
    console.error('extra alerts links', String((e as Error).message || e).slice(0, 160));
  }
  return { urgent: ua.urgent.concat(links), alive: ua.alive, problems: ua.problems, failed };
}
// «التكلفة مقابل الحد الذي حددته» زي الأداة (ui.js costLines: costAds + periodOf) — إعلانات الحساب بأرقام فترة الملخص
function snapCostLine(cands: any[], sens: Sens, since: string, until: string): string | null {
  if (!sens || typeof g.DX.costVsMax !== 'function') return null;
  const s = g.PauseProofAlerts.mergeSettings(sens);
  if (!s.maxCost || !Object.keys(s.maxCost).length) return null;
  const ads = cands.filter((c: any) => c.results != null && c.resultKey !== 'reach').map((c: any) => {
    const p = g.periodOf(c);
    return { resultKey: c.resultKey, campaignId: c.campaignId, currency: c.currency, spend: p.spend || 0, results: p.results };
  });
  return g.DX.costVsMax(ads, s, g.fmtRange(since, until));
}
// التقرير (DX) زي loadSnapchatDiagnosis في الأداة + سطر المقارنة برقم Snapchat وسطر التكلفة من إعلانات الفترة. لو إعلانات الفترة فشلت
// السطرين بيتشالوا والملخص بيكمّل. التعديلات ونتيجتها (Meta بس لحد دلوقتي) مش هنا
async function snapSummary(ctx: SnapCtx, tz: string, cur: string | null, since: string, until: string, target: Target, sens: Sens): Promise<{ composed: any; actions: any }> {
  const ws = g.DX.windows(since, until);
  const d = await snapCall(ctx, { action: 'diagnosis', adAccountId: ctx.account, clientTz: tz, daily: { since: ws[ws.length - 1].since, until },
    windows: ws.slice(0, 3).map((w: any) => ({ since: w.since, until: w.until })) });
  if (!d.ok || !d.data) throw new Error('snapchat diagnosis ' + (d.auth ? 'auth' : 'failed'));
  // تقييمات «هل كان التشخيص صحيحاً؟» لـ Snapchat على الجهاز بس (ui.js syncableView: Meta بس بتتحفظ عندنا)
  // plat = رقم Snapchat نفسه للفترة (الحساب كله) جنب كل رقم، وnumbers = 'platform' لو الملخص نفسه بأرقام المنصة — زي الأداة
  // (diagnosis.js platTotals، ٧ نوفمبر ٢٠٢٦). سطر «ليه رقم Snapchat أعلى» منهم كمان، مش من إعلانات الشراء بس
  const input = { since, until, currency: cur, timezone: tz, daily: d.data.daily || [], dims: d.data.dims || [], feedback: [],
    plat: d.data.plat || null, numbers: d.data.numbers || null };
  const plat = typeof g.DX.platTotals === 'function' ? g.DX.platTotals(input, 'snapchat') : null;
  const composed = g.DX.compose(g.DX.analyze(input), { mail: true, target, plat });
  composed.platCmp = typeof g.DX.platCompare === 'function' ? g.DX.platCompare(input, 'snapchat') : null;
  composed.costCmp = null;
  try {
    const p = await snapCandidates(ctx, tz, { preset: 'custom', since, until }, true);
    if (p.cands) composed.costCmp = snapCostLine(p.cands, sens, since, until);
  } catch (e) {
    console.error('summary snapchat lines failed', String((e as Error).message || e).slice(0, 200));
  }
  return { composed, actions: null };
}
async function checkSnapAccount(s: Settings, a: DAcct, us: Record<string, unknown> | null, o: CheckOpts): Promise<AcctResult> {
  const user = s.user_id, account = a.account_id, en = s.lang === 'en';
  const res = blankResult('snapchat', account, a.name || account);
  const marks = await marksOf(user, 'snapchat', account);
  const period = { preset: 'last7' };
  let ctx: SnapCtx | null = null, week: Awaited<ReturnType<typeof snapCandidates>> | null = null, expiresAt: string | null = null;
  // ١) ربط المتجر (المرحلة ٤): المستخدم عضو في متجر حسابه في Snapchat هو الحساب ده، والمتجر مربوط — مفيش تاريخ انتهاء (الربط بيتجدد لوحده).
  // عطل في قاعدة البيانات = نعيد بعدين (مش «الوصول ضاع» لعضو بيقرا بالربط بس)
  let sf: { store: string; role: string } | null = null, conn: any = null;
  try {
    sf = await digestStoreFor(user, 'snapchat', account, a.store_id);
    conn = sf ? await connOf(sf.store, 'snapchat') : null;
  } catch (_) { res.outcome = 'snap-retry'; return res; }
  if (sf && conn) {
    const c: SnapCtx = { user, account, sealed: '', store: sf.store, conn };
    const w = await snapCandidates(c, s.timezone || 'UTC', period);
    if (!w.auth) {
      if (!w.cands) { res.outcome = 'snap-retry'; return res; }
      ctx = c; week = w;
    }
  }
  // ٢) الصلاحية الشخصية المحفوظة. مفيش نسخة، أو عدّى ٦٠ يوم من آخر مرة المستخدم فتح الحساب في الأداة = نفس «الوصول ضاع» (افتح الأداة على الحساب)
  let personal = false;
  if (!ctx) {
    const rows = await rpc('vault_sealed_get', { p_user: user, p_platform: 'snapchat', p_account: account });
    const t = Array.isArray(rows) && rows[0] ? rows[0] : null;
    personal = !!t;
    if (t && Date.parse(t.expires_at) > Date.now()) {
      let sealed = '';
      try { sealed = await unseal(t.ciphertext, t.iv, sealedAad(user, 'snapchat', account)); } catch (_) {
        await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'snapchat', p_account: account, p_error: 'decrypt failed' });
        res.outcome = 'decrypt-failed';
        return res;
      }
      const c: SnapCtx = { user, account, sealed };
      const w = await snapCandidates(c, s.timezone || 'UTC', period);
      if (w.auth) {
        await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'snapchat', p_account: account, p_error: 'snapchat rejected stored access' });
      } else if (!w.cands) { res.outcome = 'snap-retry'; return res; }
      else { ctx = c; week = w; expiresAt = t.expires_at; }
    }
  }
  // المستخدم بيقرا بربط المتجر بس (مفيش صلاحية شخصية خالص) والربط وقف: رسالة «ربط المتجر انقطع»
  if (!ctx || !week || !week.cands) return await lostAccess(s, res, marks, o, sf && !personal ? sf : null);
  const use: SnapCtx = ctx;   // ثابت للدوال اللي جوّه (الملخص) — الـ let مبيتضيّقش جوّه الدوال
  const info = week.account || {}, tz = info.timezone || s.timezone || 'UTC', cur = info.currency || null, cands = week.cands;
  const keep = await accessMarks(s, res, marks, expiresAt, tz, o);
  // إعدادات المستخدم لحساب Snapchat ده — نفس اللي الأداة بتحكم بيه
  const eff = effectiveFor(us, 'snapchat', cur, account);
  const sentRows: Mark[] = [];
  if (o.doUrgent) {
    await snapEdits(use, cands, tz);
    const su = await snapUrgent(account, res.name, tz, cur, cands, eff.target, eff.sens);
    urgentPass(res, su, marks, keep, sentRows);
    // «ما حققته»: من غير «مين صرف» (منعرفش لسه إن قائمة Snapchat فيها الإعلان المتمسح — مفيش أيام صفر بالافتراض)
    await valueRecord(user, 'snapchat', account, a.store_id, tz, cur, cands, null, su.problems, eff);
  }
  res.keep = keep;
  res.sentRows = sentRows;
  await summarySections(res, marks, cands, tz, en, eff.target, o, (since, until) => snapSummary(use, tz, cur, since, until, eff.target, eff.sens));
  res.outcome = 'ok';
  return res;
}

// ---------- Google (المرحلة ٤ب — ٢٩ نوفمبر ٢٠٢٦ بربط المتجر، ومن ١٢ ديسمبر ٢٠٢٦ بالصلاحية الشخصية زي Snapchat) ----------
// قرار صاحب المنتج ٥ ديسمبر ٢٠٢٦: «اضف ملخص جوجل مثل ميتا وسناب شات، وارسال التنبيهات العاجلة والملخص على الايميل» — وربط المتجر بيتشال.
// مصدرين بالترتيب (checkGoogleAccount): ربط المتجر لو لسه موجود (connect.ts linkCall، ورقم المدير MCC من الربط)، وبعده النسخة الشخصية
// المقفولة (user + sealed) اللي بتروح للـ Worker يفتحها لصاحبها (api/digest-fetch.js — زي snapCall)، ورقم المدير من قائمة حسابات صاحبها
// (google-list-accounts بيرجّع loginCustomerId لكل حساب — زي الأداة). نفس طلبات الأداة (js/google.js loadGoogleAdsForAccount
// وloadGoogleDiagnosis)، والكروت من نفس دوال الأداة (google.js في المحرك)، فالبريد يطابقها. وسم «عُدّل…» مفيش لـ Google في الأداة نفسها،
// فمفيش سجل تعديلات في الفحص (سجل «ما حققته» في القراءة اليومية بس — valueActionsGoogle)
type GoogleCtx = { user: string; sealed: string; store?: string; conn?: any; account: string; login: string | null;
  info: { name?: string; currency?: string | null; timeZone?: string | null; loginCustomerId?: string | null } };
// inactive = حساب المتجر مقفول أو إعداده ما خلصش على Google Ads نفسها (CUSTOMER_NOT_ENABLED — نفس api/google-list-accounts.js
// INACTIVE_CODES): مش الربط، فمفيش «انقطع ربط متجرك» (المالك هيربط تاني ومفيش فايدة) — الحساب بيطلع في سطر «لم نستطع قراءة» في الملخص
type GoogleOut = { ok: boolean; auth: boolean; inactive: boolean; data: any };
async function googleCall(ctx: GoogleCtx, endpoint: string, params: Record<string, unknown>): Promise<GoogleOut> {
  const p: Record<string, unknown> = endpoint === 'google-list-accounts' ? { ...params }
    : { ...params, customerId: ctx.account, ...(ctx.login ? { loginCustomerId: ctx.login } : {}) };
  const out = ctx.store ? await linkCall(ctx.store, 'google', ctx.conn, endpoint, p).catch(() => ({ error: 'upstream', http: 502 }))
    : await googlePersonal(ctx, endpoint, p);
  if ('error' in out) return { ok: false, auth: out.error === 'reconnect' || out.error === 'connection', inactive: false, data: null };
  if (out.status === 403 && out.data && out.data.code === 'CUSTOMER_NOT_ENABLED') return { ok: false, auth: false, inactive: true, data: null };
  if (out.status === 401 || out.status === 403) return { ok: false, auth: true, inactive: false, data: null };
  return { ok: out.status === 200, auth: false, inactive: false, data: out.data };
}
// الصلاحية الشخصية: نفس snapCall — النسخة الجديدة (تاريخ جديد) بتتحفظ مكان القديمة، وتاريخ الانتهاء زي ما هو (الأداة بس اللي بتمدّه).
// الرد بشكل linkCall عشان googleCall يفرّق بنفس القواعد: النسخة مبقتش تنفع أو Google رفضت مفتاح التجديد = 'connection' (الوصول ضاع)،
// وأي عطل تاني (الـ Worker أو Google واقعة وقت التجديد) = 'upstream' (نعيد بعدين)
async function googlePersonal(ctx: GoogleCtx, endpoint: string, params: Record<string, unknown>): Promise<{ status: number; data: any } | { error: string; http: number }> {
  let r: Response;
  try {
    r = await fetch(SITE + '/api/digest-fetch', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-key': runnerKey },
      body: JSON.stringify({ platform: 'google', user: ctx.user, sealed: ctx.sealed, endpoint, params }),
      signal: AbortSignal.timeout(callTimeout(runDeadline, Date.now()))
    });
  } catch (_) { return { error: 'upstream', http: 502 }; }
  const j = await r.json().catch(() => null);
  if (r.status === 401 && j && j.code === 'AUTH') return { error: 'connection', http: 401 };
  if (!r.ok || !j) return { error: 'upstream', http: r.status || 502 };
  if (typeof j.sealed === 'string' && j.sealed && j.sealed !== ctx.sealed) {
    ctx.sealed = j.sealed;
    const c = await seal(j.sealed, sealedAad(ctx.user, 'google', ctx.account));
    await rpc('vault_sealed_rotate', { p_user: ctx.user, p_platform: 'google', p_account: ctx.account, p_cipher: c.ct, p_iv: c.iv }).catch(() => {});
  }
  return { status: Number(j.status) || 0, data: j.data };
}
// الاسم والعملة والتوقيت من قائمة حسابات الربط (زي الأداة accountInfo). حساب المتجر مش في القائمة: مقفول على Google Ads (inactive)، أو جزء
// من القائمة فشل عند Google (errors — ممكن يكون هو اللي فيه) = نعيد بعدين، وغير كده الربط مبقاش شايفه = الوصول ضاع
async function googleInfo(ctx: GoogleCtx): Promise<{ info: any; auth: boolean; inactive: boolean }> {
  const r = await googleCall(ctx, 'google-list-accounts', {});
  if (!r.ok || !r.data) return { info: null, auth: r.auth, inactive: r.inactive };
  const a = (Array.isArray(r.data.accounts) ? r.data.accounts : []).find((x: any) => x && String(x.id) === ctx.account);
  if (a) return { info: a, auth: false, inactive: false };
  if ((Array.isArray(r.data.inactive) ? r.data.inactive : []).map(String).indexOf(ctx.account) > -1) return { info: null, auth: false, inactive: true };
  if (Array.isArray(r.data.errors) && r.data.errors.length) return { info: null, auth: false, inactive: false };
  return { info: null, auth: true, inactive: false };
}
// نفس loadGoogleAdsForAccount في الأداة: الإعلانات وحملات PMax بأرقامها، والفترة اللي رجعت لازم تبقى اللي اتطلبت (needPeriod — الملخص).
// orders = نوع الطلب في كروت الحساب (الملاحظة ١٣٣)، وstore = الكروت على «الأقرب للمتجر» (الإعلانات وحملات PMax كل واحدة لوحدها — استعلامها
// فشل = رقم المنصة، زي transformGoogleRows/Pmax) — القراءة اليومية بتجيب الأيام الأقدم بنفس التعريف (valueOlderGoogle)
type GoogleWeek = { cands: any[] | null; auth: boolean; inactive: boolean; orders?: string; store?: { ads: boolean; pmax: boolean } };
async function googleCandidates(ctx: GoogleCtx, tz: string, period: Record<string, unknown>, needPeriod = false): Promise<GoogleWeek> {
  const r = await googleCall(ctx, 'google-ads-fetch', { timeZone: ctx.info.timeZone || null, clientTz: tz, period });
  if (!r.ok || !r.data || r.data.error) return { cands: null, auth: r.auth, inactive: r.inactive };
  const p = r.data;
  const samePeriod = !needPeriod || (!!p.period && p.period.since === period.since && p.period.until === period.until && Array.isArray(p.periodMetrics));
  if (!samePeriod) return { cands: null, auth: false, inactive: false };
  const days = g.daysFromRange(p.range), extra = g.googleExtra(p), cur = ctx.info.currency || null;
  const pmax = g.transformGooglePmax(p.pmax, p.pmaxPeriod, days, cur, p.storePmax, p.storePmaxPeriod, p.pmaxPeriodDaily, p.storePmaxPeriodDaily, p.period, extra);
  const cands = g.googleWholeOrders(g.transformGoogleRows(p.ads || [], p.metrics || [], days, cur, p.periodMetrics, p.storeMetrics, p.storePeriodMetrics,
    p.periodDaily, p.storePeriodDaily, p.period, extra).concat(pmax));
  cands.forEach((c: any) => { c.source = 'google:' + ctx.account; });
  return { cands, auth: false, inactive: false, orders: extra.orders, store: { ads: Array.isArray(p.storeMetrics), pmax: Array.isArray(p.storePmax) } };
}
// تنبيهات Google العاجلة: نفس محرك Snapchat (حساب غير Meta) + الروابط المعطّلة. problems = مشكلات «ما حققته» (زي snapUrgent)
async function googleUrgent(account: string, name: string, tz: string, cur: string | null, cands: any[], target: Target, sens: Sens): Promise<{ urgent: any[]; alive: Record<string, boolean>; problems: Hot[]; failed: Failed }> {
  const ua = analyzeUrgent('google:' + account, { label: 'Google Ads — ' + name, currency: cur, timeZone: tz, metaAccountStatus: null, spendCapReached: false,
    spendCap: 0, amountSpent: 0 }, cands, target, sens);
  const failed: Failed = { site: false, edits: false, links: false };
  let links: any[] = [];
  try { links = g.PauseProofAlerts.linkAlerts(await brokenLinks(cands), alertFmt()); } catch (e) {
    failed.links = true;
    console.error('extra alerts links', String((e as Error).message || e).slice(0, 160));
  }
  return { urgent: ua.urgent.concat(links), alive: ua.alive, problems: ua.problems, failed };
}
// التقرير (DX) زي loadGoogleDiagnosis في الأداة (api/google-diagnosis.js بيرجّع شكل المحرك على طول) + سطر المقارنة برقم Google وسطر التكلفة
// من إعلانات الفترة (snapCostLine — نفس حساب الأداة لأي منصة). إعلانات الفترة فشلت = السطر بيتشال والملخص بيكمّل
async function googleSummary(ctx: GoogleCtx, tz: string, cur: string | null, since: string, until: string, target: Target, sens: Sens): Promise<{ composed: any; actions: any }> {
  const ws = g.DX.windows(since, until);
  const d = await googleCall(ctx, 'google-diagnosis', { daily: g.DX.spans(ws), windows: ws.slice(0, 3).map((w: any) => ({ since: w.since, until: w.until })) });
  if (!d.ok || !d.data || d.data.error) throw new Error('google diagnosis ' + (d.auth ? 'auth' : 'failed'));
  const input = { since, until, currency: cur, timezone: tz, daily: d.data.daily || [], dims: d.data.dims || [], feedback: [],
    plat: d.data.plat || null, numbers: d.data.numbers || null };
  const plat = typeof g.DX.platTotals === 'function' ? g.DX.platTotals(input, 'google') : null;
  const composed = g.DX.compose(g.DX.analyze(input), { mail: true, target, plat });
  composed.platCmp = typeof g.DX.platCompare === 'function' ? g.DX.platCompare(input, 'google') : null;
  composed.costCmp = null;
  try {
    const p = await googleCandidates(ctx, tz, { preset: 'custom', since, until }, true);
    if (p.cands) composed.costCmp = snapCostLine(p.cands, sens, since, until);
  } catch (e) {
    console.error('summary google lines failed', String((e as Error).message || e).slice(0, 200));
  }
  return { composed, actions: null };
}
async function checkGoogleAccount(s: Settings, a: DAcct, us: Record<string, unknown> | null, o: CheckOpts): Promise<AcctResult> {
  const user = s.user_id, account = a.account_id, en = s.lang === 'en';
  const res = blankResult('google', account, a.name || account);
  const marks = await marksOf(user, 'google', account);
  // ١) ربط المتجر (لحد ما يتمسح — قرار ٥ ديسمبر ٢٠٢٦): متجر الحساب وربطه — عطل في قاعدة البيانات = نعيد بعدين (مش «الوصول ضاع»)
  let sf: { store: string; role: string } | null = null, conn: any = null;
  try {
    sf = await digestStoreFor(user, 'google', account, a.store_id);
    conn = sf ? await connOf(sf.store, 'google') : null;
  } catch (_) { res.outcome = 'google-retry'; return res; }
  let ctx: GoogleCtx | null = null, info: GoogleCtx['info'] | null = null, expiresAt: string | null = null;
  if (sf && conn) {
    const c: GoogleCtx = { user, sealed: '', store: sf.store, conn, account, login: conn.login_customer_id || null, info: {} };
    const inf = await googleInfo(c);
    // مقفول على Google Ads: من غير رسالة ولا إعادة كل ١٠ دقايق — قسم الملخص بيبقى سطر «لم نستطع قراءة» (runJob unreadable)
    if (inf.inactive) { res.outcome = 'google-inactive'; return res; }
    if (!inf.auth) {
      if (!inf.info) { res.outcome = 'google-retry'; return res; }
      ctx = c; info = inf.info;
    }
  }
  // ٢) الصلاحية الشخصية المحفوظة (زي Snapchat). مفيش نسخة، أو عدّى ٦٠ يوم من آخر مرة المستخدم فتح الحساب في الأداة = «الوصول ضاع»
  // (افتح Ads Center على الحساب). رقم المدير (MCC) من قائمة حسابات صاحب النسخة نفسها
  let personal = false;
  if (!ctx) {
    const rows = await rpc('vault_sealed_get', { p_user: user, p_platform: 'google', p_account: account });
    const t = Array.isArray(rows) && rows[0] ? rows[0] : null;
    personal = !!t;
    if (t && Date.parse(t.expires_at) > Date.now()) {
      let sealed = '';
      try { sealed = await unseal(t.ciphertext, t.iv, sealedAad(user, 'google', account)); } catch (_) {
        await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'google', p_account: account, p_error: 'decrypt failed' });
        res.outcome = 'decrypt-failed';
        return res;
      }
      const c: GoogleCtx = { user, sealed, account, login: null, info: {} };
      const inf = await googleInfo(c);
      if (inf.inactive) { res.outcome = 'google-inactive'; return res; }
      if (inf.auth) {
        await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'google', p_account: account, p_error: 'google rejected stored access' });
      } else if (!inf.info) { res.outcome = 'google-retry'; return res; }
      else { c.login = inf.info.loginCustomerId || null; ctx = c; info = inf.info; expiresAt = t.expires_at; }
    }
  }
  // المستخدم بيقرا بربط المتجر بس (مفيش صلاحية شخصية خالص) والربط وقف: رسالة «ربط المتجر انقطع»، وغير كده «افتح Ads Center»
  if (!ctx || !info) return await lostAccess(s, res, marks, o, sf && !personal ? sf : null);
  const use: GoogleCtx = ctx;   // ثابت للدوال اللي جوّه (الملخص) — الـ let مبيتضيّقش جوّه الدوال
  const via = use.store ? sf : null;
  use.info = info;
  res.name = info.name || account;
  const tz = info.timeZone || s.timezone || 'UTC', cur = info.currency || null;
  const week = await googleCandidates(use, tz, { preset: 'last7' });
  if (week.auth) return await lostAccess(s, res, marks, o, via);
  if (week.inactive) { res.outcome = 'google-inactive'; return res; }
  if (!week.cands) { res.outcome = 'google-retry'; return res; }
  // الربط بيتجدد لوحده (مفيش تاريخ انتهاء)، والصلاحية الشخصية بتاريخها زي Snapchat («قرب ينتهي» — افتح Ads Center)
  const keep = await accessMarks(s, res, marks, expiresAt, tz, o);
  const eff = effectiveFor(us, 'google', cur, account);
  const sentRows: Mark[] = [];
  const cands = week.cands;
  if (o.doUrgent) {
    const gu = await googleUrgent(account, res.name, tz, cur, cands, eff.target, eff.sens);
    urgentPass(res, gu, marks, keep, sentRows);
    // «ما حققته» زي Snapchat (من غير «مين صرف» — أيام الإعلان من الكروت بس)، ولو التسجيل شغّال لـ Google بس (valueOn: موافقة السياسة)
    await valueRecord(user, 'google', account, a.store_id, tz, cur, cands, null, gu.problems, eff);
  }
  res.keep = keep;
  res.sentRows = sentRows;
  await summarySections(res, marks, cands, tz, en, eff.target, o, (since, until) => googleSummary(use, tz, cur, since, until, eff.target, eff.sens));
  res.outcome = 'ok';
  return res;
}

// ---------- التخطيط والحجز والإرسال (الملخص بحسابات كتير — ٣١ أكتوبر ٢٠٢٦) ----------
// قرار صاحب المنتج: «اجعلها اكبر عدد ممكن للحسابات لكل منصة... المهم انه لا يحصل بينهم تعارض». قبل كده كل حسابات المستخدم كانت
// بتتفحص ورا بعض في تشغيل واحد (حدّه دقيقتين)، فيوم الملخص مكانش بيساع غير ~٣ حسابات (قياس: ~٢٠ ثانية للحساب، و~٣٨ يوم الملخص).
// دلوقتي المُشغّل كل دقيقتين، وكل تشغيل بيحجز حساب واحد في المرة (digest_claim — تشغيلين في نفس الوقت مبيحجزوش نفس الحساب أبداً)،
// ونتيجته بتتحفظ مؤقتاً (digest_outbox) لحد ما رسالة المستخدم تتبعت، وبعدها بتتمسح:
//   - العاجل: رسالة واحدة للمستخدم بعد ما فحص ساعته يخلص (أو بعد URGENT_WAIT_MS)
//   - الملخص والشهري: التخطيط بيعلّم حسابات المستخدم إنها محتاجة قسمها للفترة (need_summary)، وأول ما كل الأقسام تجهز (أو بعد ٣ ساعات
//     بالموجود) بتتبعت رسالة واحدة
// حسابات Snapchat للمستخدم الواحد ورا بعض (دخول واحد)، وحسابات Meta بتقف في التشغيل لو حد التطبيق كله قرّب (META_APP_STOP_PCT)
const CLAIM_SECS = 180;                       // الحجز أطول من التشغيل: تشغيل وقع في النص = الحساب يرجع بعد ٣ دقايق
const CLAIM_UNTIL_MS = 90000;                 // منحجزش حساب جديد بعد ٩٠ ثانية (الحساب بياخد لحد ~٤٠ ثانية يوم الملخص، والتشغيل ١٤٠)
const RETRY_AFTER_MS = 10 * 60000;            // عطل مؤقت: الحساب يرجع بعد ١٠ دقايق مش في التشغيل الجاي على طول
const URGENT_WAIT_MS = 15 * 60000;            // العاجل بيستنى باقي حسابات المستخدم بحد أقصى ربع ساعة
const SUMMARY_PARTIAL_AFTER_MS = 3 * 3600000; // الملخص بيستنى الأقسام ٣ ساعات، وبعدها بيتبعت بالموجود وأسماء اللي متقريتش
const SUMMARY_GIVEUP_MS = 24 * 3600000;       // من غير ولا قسم مقروء (عطل مؤقت): بيستنى لحد هنا، وبعدها الفترة بتتقفل من غير ما تتسجّل «اتبعتت»
const META_APP_STOP_PCT = 75;                 // استهلاك حد Meta للتطبيق كله: من هنا باقي حسابات Meta في تشغيلات جاية
// Google من المرحلة ٤ب (٢٩ نوفمبر ٢٠٢٦) بربط المتجر، ومن ١٢ ديسمبر ٢٠٢٦ بالصلاحية الشخصية كمان (checkGoogleAccount)
const RUN_PLATFORM_LIST = ['meta', 'snapchat', 'google'];

// مفتاح فترة الملخص اللي بتتجمّع أقسامه («2026-11-01..2026-11-04»)، والشهري بالشهر («2026-10»)
export function windowKey(w: { since: string; until: string }): string { return w.since + '..' + w.until; }
export function keyWindow(k: string | null | undefined): { since: string; until: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})\.\.(\d{4}-\d{2}-\d{2})$/.exec(k || '');
  return m ? { since: m[1], until: m[2] } : null;
}
export function monthWindow(month: string | null | undefined): { since: string; until: string; month: string } | null {
  if (!month || !/^\d{4}-\d{2}$/.test(month)) return null;
  const y = Number(month.slice(0, 4)), m = Number(month.slice(5, 7));
  return { since: month + '-01', until: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10), month };
}
// العاجل يتبعت دلوقتي؟ فحص ساعة المستخدم خلص (مفيش حساب محجوز ولا عليه فحص عاجل مستني)، أو أقدم نتيجة عدّى عليها URGENT_WAIT_MS
export function urgentReady(accts: { claimed_until?: string | null; checked_at: string | null }[], oldestMs: number, dayTime: boolean, now: number): boolean {
  if (now - oldestMs >= URGENT_WAIT_MS) return true;
  return !accts.some((a) => (a.claimed_until && Date.parse(a.claimed_until) > now) ||
    (dayTime && (!a.checked_at || now - Date.parse(a.checked_at) >= URGENT_EVERY_MS)));
}

const USER_COLS = 'user_id,email,lang,timezone,summary_days,summary_hour,last_summary_until,last_monthly,summary_pending,summary_pending_at,monthly_pending,monthly_pending_at';
async function enabledUsers(): Promise<Settings[]> {
  const r = await db('user_digests?select=' + USER_COLS + '&enabled=is.true&limit=500', { method: 'GET' });
  return (await r.json()) as Settings[];
}
async function accountsNow(user: string): Promise<DAcct[]> {
  const r = await db('user_digest_accounts?select=user_id,platform,account_id,name,checked_at,claimed_until,need_summary,need_monthly,store_id&user_id=eq.' + user +
    '&platform=in.(' + RUN_PLATFORM_LIST.join(',') + ')&order=added_at.asc', { method: 'GET' });
  return (await r.json()) as DAcct[];
}
function patchJson(body: Record<string, unknown>): RequestInit {
  return { method: 'PATCH', headers: { 'prefer': 'return=minimal' }, body: JSON.stringify(body) };
}

// التخطيط (كل تشغيل، من غير المحرك): ملخص ميعاده جه ← كل حسابات المستخدم محتاجة قسمها للفترة دي. فترة اتغيّرت (ملخص قديم ماتبعتش) ←
// الجديدة مكانها (بتغطي أيامها كمان — summaryWindow من آخر ملخص اتبعت)، وأقسام القديمة بتتمسح
async function plan(users: Settings[]): Promise<void> {
  for (const s of users) {
    const wins: { kind: 'summary' | 'monthly'; key: string | null }[] = [
      { kind: 'summary', key: (() => { const w = summaryDue(s); return w ? windowKey(w) : null; })() },
      { kind: 'monthly', key: (() => { const w = monthlyDue(s); return w ? w.month : null; })() }
    ];
    for (const w of wins) {
      const cur = w.kind === 'summary' ? s.summary_pending : s.monthly_pending;
      if (!w.key || cur === w.key) continue;
      const now = new Date().toISOString();
      // التغيير مشروط بالقيمة القديمة: تشغيلين في نفس الوقت — واحد بس اللي بيعلّم الحسابات (التاني كان هيرجّع حساب اتبنى قسمه)
      const r = await db('user_digests?user_id=eq.' + s.user_id + '&or=(' + w.kind + '_pending.is.null,' + w.kind + '_pending.neq."' + w.key + '")', {
        method: 'PATCH', headers: { 'prefer': 'return=representation' }, body: JSON.stringify({ [w.kind + '_pending']: w.key, [w.kind + '_pending_at']: now })
      });
      if ((((await r.json()) as any[]) || []).length) {
        await db('user_digest_accounts?user_id=eq.' + s.user_id + '&platform=in.(' + RUN_PLATFORM_LIST.join(',') + ')', patchJson({ ['need_' + w.kind]: w.key }));
        await db('digest_outbox?user_id=eq.' + s.user_id + '&kind=eq.' + w.kind + '&period=neq.' + encodeURIComponent(w.key), { method: 'DELETE' });
      }
      if (w.kind === 'summary') { s.summary_pending = w.key; s.summary_pending_at = now; } else { s.monthly_pending = w.key; s.monthly_pending_at = now; }
    }
  }
}

// صف «العاجل القائم» للحساب (مراجعة ٨ نوفمبر ٢٠٢٦): kind = urgent وperiod = ctx — مش رسالة، سياق لأي رسالة عاجلة، وبيتمسح معاها.
// بيتقري لو اتكتب خلال CTX_FRESH_MS بس (فحص ساعته): حساب وقف فحصه منقولش عنه قائم من أيام
const CTX_PERIOD = 'ctx', CTX_FRESH_MS = 2 * 3600000;
async function dropCtx(user: string, a: DAcct): Promise<void> {
  await db('digest_outbox?user_id=eq.' + user + '&platform=eq.' + a.platform + '&account_id=eq.' + encodeURIComponent(a.account_id) +
    '&kind=eq.urgent&period=eq.' + CTX_PERIOD, { method: 'DELETE' });
}
// نتيجة حساب لحد ما رسالة المستخدم تتبعت (وبعدها بتتمسح). نفس الحساب والنوع والفترة = صف واحد (الأحدث)
async function outbox(user: string, a: DAcct, kind: string, period: string, payload: unknown, marks: Mark[] | null): Promise<void> {
  await db('digest_outbox?on_conflict=user_id,platform,account_id,kind,period', {
    method: 'POST', headers: { 'prefer': 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: user, platform: a.platform, account_id: a.account_id, kind, period, payload, marks, created_at: new Date().toISOString() })
  });
}
type RunCtx = { stop: Record<string, string>; us: Record<string, Record<string, unknown> | null> };
async function rowStoreOf(a: DAcct): Promise<string | null> {
  const row = await firstRow('user_digest_accounts?select=store_id&user_id=eq.' + a.user_id + '&platform=eq.' + encodeURIComponent(a.platform) +
    '&account_id=eq.' + encodeURIComponent(a.account_id));
  return row && typeof row.store_id === 'string' && STORE_ID.test(row.store_id) ? row.store_id : null;
}
// حساب واحد محجوز: الفحص العاجل (لو عليه) وقسم الملخص (لو محتاجه). البصمات اللي مش مستنية رسالة بتتحفظ دلوقتي، واللي هتتبعت
// بتستنى الإرسال (sendUrgent). الحجز بيتفك في الآخر، ولو عطل مؤقت الحساب بيرجع بعد RETRY_AFTER_MS
async function runJob(a: DAcct, s: Settings, ctx: RunCtx): Promise<string> {
  const user = s.user_id;
  g.I18N.setLang(s.lang === 'en' ? 'en' : 'ar');
  const stop = ctx.stop[user] || (ctx.stop[user] = await stopUrl(user));
  // متجر الصف: digest_claim مبيرجّعش store_id (الدالة من قبل المتاجر — supabase/migrations/20261111120000_full_audit.sql)، فلحد ٢٩ نوفمبر
  // ٢٠٢٦ الإعدادات والربط كانوا بيبدأوا بالمتجر اللي المستخدم بيملكه مش متجر الحساب في الملخص (اتلاقت في مراجعة ٤ب — المحاكاة كانت بترجّع الصف
  // كله). عطل في القراءة = زي من غير متجر صف (الترتيب العادي: بيملكه، وبعدين عضو فيه)
  if (a.store_id === undefined) a.store_id = await rowStoreOf(a);
  // الإعدادات لكل (مستخدم، حساب، متجر) — من متجر الحساب لو هو حساب المتجر ده (٢٨ نوفمبر ٢٠٢٦)
  const usKey = user + '|' + a.platform + '|' + a.account_id + '|' + (a.store_id || '');
  if (!(usKey in ctx.us)) ctx.us[usKey] = await userSettingsOf(user, a.platform, a.account_id, a.store_id);
  const o: CheckOpts = { doUrgent: !!a.urgent_due, due: keyWindow(a.need_summary), monthly: monthWindow(a.need_monthly), stop };
  let r: AcctResult;
  try { r = await checkUserAccount(s, a, ctx.us[usKey], o); } catch (e) {
    console.error('runner account failed', String((e as Error).message || e).slice(0, 200));
    r = blankResult(a.platform, a.account_id, a.name || a.account_id);
  }
  await saveMarks(user, a.platform, a.account_id, r.keep);
  if (r.section) await outbox(user, a, 'urgent', '', r.section, r.sentRows);
  // العاجل القائم من غير جديد في الحساب ده: صف سياق (period = ctx) بيتقري مع أي رسالة عاجلة للمستخدم ومبيبعتش لوحده. بيتحدّث مع كل
  // فحص عاجل للحساب، وبيتمسح لو مبقاش فيه قائم أو بقى فيه جديد (القائم جوه قسمه). اللي اتساب بالغلط بيتمسح بعد يومين (purge)
  if (a.urgent_due && r.outcome === 'ok') {
    try {
      if (!r.section && r.ongoing && r.ongoing.length) {
        await outbox(user, a, 'urgent', CTX_PERIOD, { platform: a.platform, account: a.account_id, name: r.name, fresh: [], remind: [], ongoing: r.ongoing }, null);
      } else await dropCtx(user, a);
    } catch (e) {
      // السياق تكميلي: فشله ميوقفش الفحص ولا تحديث الحساب تحت
      console.error('urgent context failed', String((e as Error).message || e).slice(0, 160));
    }
  }
  // unreadable = أرقامه مش هتتقري قريب: الوصول ضاع، أو حساب Google مقفول على Google Ads نفسها (٤ب — من غير رسالة «انقطع»)
  const retry = !!RETRY_OUTCOMES[r.outcome] || !!r.summaryRetry,
    unreadable = r.outcome === 'lost' || r.outcome === 'decrypt-failed' || r.outcome === 'google-inactive';
  // الحجز بيتفك دايماً (Snapchat: باقي حسابات المستخدم متستناش)، والعطل المؤقت ليه مهلته لوحدها
  const patch: Record<string, unknown> = { claimed_until: null, retry_after: retry ? new Date(Date.now() + RETRY_AFTER_MS).toISOString() : null };
  if (a.urgent_due || r.outcome !== 'ok') patch.checked_at = new Date().toISOString();
  for (const [kind, need, sec] of [['summary', a.need_summary, r.summary], ['monthly', a.need_monthly, r.monthly]] as [string, string | null | undefined, SumSection | null][]) {
    if (!need) continue;
    // الوصول ضاع: الحساب بيطلع في الملخص في سطر «لم نستطع قراءة أرقام» بدل ما الملخص يستناه. عطل مؤقت: القسم بيستنى المحاولة الجاية
    if (sec) { await outbox(user, a, kind, need, sec, null); patch['need_' + kind] = null; }
    else if (unreadable) { await outbox(user, a, kind, need, { missing: true, name: r.name }, null); patch['need_' + kind] = null; }
  }
  const acctPath = 'user_digest_accounts?user_id=eq.' + user + '&platform=eq.' + a.platform + '&account_id=eq.' + encodeURIComponent(a.account_id);
  await db(acctPath, patchJson(patch));
  // علامة سجل التعديلات لوحدها وبعد التحديث الأساسي: لو العمود لسه مش موجود (الدالة اتنشرت قبل قاعدة البيانات) الحجز بيتفك عادي
  if (r.outcome === 'ok' && r.editsAt) await db(acctPath, patchJson({ edits_at: r.editsAt })).catch(() => {});
  return r.outcome;
}

// العاجل: رسالة واحدة بكل الحسابات اللي ظهر فيها عاجل. الصفوف بتتمسح وهي بتتقري (DELETE … RETURNING): تشغيلين في نفس الوقت مبيبعتوش
// نفس الرسالة مرتين. لو الإرسال فشل البصمات المستنية متتحفظش، فالفحص الجاي بيلاقي التنبيه ويبعته تاني (زي الأول)
async function sendUrgent(s: Settings, accts: DAcct[], oldestMs: number, ctx: RunCtx): Promise<string | null> {
  const user = s.user_id, tz = s.timezone || 'UTC', hour = hourIn(tz);
  if (!urgentReady(accts, oldestMs, !(hour >= QUIET_FROM || hour < QUIET_UNTIL), Date.now())) return 'urgent-waiting';
  const r = await db('digest_outbox?user_id=eq.' + user + '&kind=eq.urgent&period=neq.' + CTX_PERIOD, { method: 'DELETE', headers: { 'prefer': 'return=representation' } });
  const rows = ((await r.json()) as any[]) || [];
  if (!rows.length) return null;
  // العاجل القائم في باقي الحسابات (صفوف ctx من فحص ساعتها) — بيتقري ويتمسح مع الرسالة زي باقي نتيجة الفحص (سياسة الخصوصية:
  // «تُرسل إليك في رسالة واحدة، ثم تُحذف فوراً»). الفحص الجاي بيكتبه تاني، والرسالة الجاية بتستنى فحص كل الحسابات (urgentReady)
  const cr = await db('digest_outbox?user_id=eq.' + user + '&kind=eq.urgent&period=eq.' + CTX_PERIOD, { method: 'DELETE', headers: { 'prefer': 'return=representation' } });
  const ctxRows = (((await cr.json()) as any[]) || []).filter((x) => Date.now() - Date.parse(x.created_at) <= CTX_FRESH_MS &&
    !rows.some((y) => y.platform === x.platform && y.account_id === x.account_id));
  const order = (x: any) => { const i = accts.findIndex((a) => a.platform === x.platform && a.account_id === x.account_id); return i < 0 ? 999 : i; };
  rows.sort((x, y) => order(x) - order(y));
  const sections = rows.map((x) => x.payload as Section);
  const en = s.lang === 'en', anyFresh = sections.some((x) => x.fresh && x.fresh.length > 0);
  g.I18N.setLang(en ? 'en' : 'ar');
  const stop = ctx.stop[user] || (ctx.stop[user] = await stopUrl(user));
  ctxRows.sort((x, y) => order(x) - order(y));
  const sent = await send(user, sections[0].account, anyFresh ? 'urgent' : 'reminder', s.email, urgentMail(sections, tz, en, stop, ctxRows.map((x) => x.payload as Section)));
  if (sent) for (const x of rows) await saveMarks(user, x.platform, x.account_id, (x.marks || []) as Mark[]);
  // «ما حققته»: مشكلات الرسالة وصلت بالبريد دلوقتي
  if (sent) await valueNotified(user, rows, accts, new Date().toISOString());
  return sent ? (anyFresh ? 'urgent-sent' : 'urgent-reminded') : 'urgent-failed';
}
// الملخص والشهري: أول ما أقسام كل الحسابات تجهز (أو بعد SUMMARY_PARTIAL_AFTER_MS بالموجود). الإرسال محجوز لتشغيل واحد (sending_until)
async function sendSummary(s: Settings, kind: 'summary' | 'monthly', accts: DAcct[], ctx: RunCtx): Promise<string | null> {
  const user = s.user_id, key = kind === 'summary' ? s.summary_pending : s.monthly_pending;
  if (!key) return null;
  const win = kind === 'summary' ? keyWindow(key) : monthWindow(key);
  const pendingAt = kind === 'summary' ? s.summary_pending_at : s.monthly_pending_at;
  const waiting = accts.filter((a) => (kind === 'summary' ? a.need_summary : a.need_monthly) === key);
  const late = !!pendingAt && Date.now() - Date.parse(pendingAt) >= SUMMARY_PARTIAL_AFTER_MS;
  if (win && waiting.length && !late) return kind + '-waiting';
  const nowIso = new Date().toISOString();
  const claim = await db('user_digests?user_id=eq.' + user + '&' + kind + '_pending=eq.' + encodeURIComponent(key) +
    '&or=(sending_until.is.null,sending_until.lt."' + nowIso + '")', { method: 'PATCH', headers: { 'prefer': 'return=representation' },
    body: JSON.stringify({ sending_until: new Date(Date.now() + 5 * 60000).toISOString() }) });
  if (!(((await claim.json()) as any[]) || []).length) return null;
  // drop = الفترة بتتقفل من غير ما تتسجّل «اتبعتت» (ولا قسم اتقرا لحد SUMMARY_GIVEUP_MS): الملخص الجاي بيبدأ من آخر ملخص اتبعت فعلاً
  const done = async (sentOk: boolean, drop = false) => {
    const close = sentOk || !win || drop;
    // الإرسال فشل (خدمة البريد واقعة): المحاولة الجاية بعد ١٠ دقايق مش كل تشغيل
    const patch: Record<string, unknown> = { sending_until: close ? null : new Date(Date.now() + 10 * 60000).toISOString() };
    if (close) {
      patch[kind + '_pending'] = null;
      patch[kind + '_pending_at'] = null;
      if (win && !drop) patch[kind === 'summary' ? 'last_summary_until' : 'last_monthly'] = kind === 'summary' ? win.until : key;
      await db('digest_outbox?user_id=eq.' + user + '&kind=eq.' + kind + '&period=eq.' + encodeURIComponent(key), { method: 'DELETE' });
      await db('user_digest_accounts?user_id=eq.' + user + '&need_' + kind + '=eq.' + encodeURIComponent(key), patchJson({ ['need_' + kind]: null }));
    }
    await db('user_digests?user_id=eq.' + user, patchJson(patch));
  };
  if (!win) { await done(false); return kind + '-bad-period'; }
  const r = await db('digest_outbox?select=platform,account_id,payload&user_id=eq.' + user + '&kind=eq.' + kind + '&period=eq.' + encodeURIComponent(key), { method: 'GET' });
  const rows = ((await r.json()) as any[]) || [];
  const order = (x: any) => { const i = accts.findIndex((a) => a.platform === x.platform && a.account_id === x.account_id); return i < 0 ? 999 : i; };
  rows.sort((x, y) => order(x) - order(y));
  const secs = rows.filter((x) => x.payload && !x.payload.missing).map((x) => x.payload as SumSection);
  const missing = rows.filter((x) => x.payload && x.payload.missing).map((x) => String(x.payload.name || x.account_id));
  // مفيش ولا قسم مقروء:
  //  - وحسابات لسه مستنية (عطل مؤقت في المنصة أو عندنا): بنستنى لحد SUMMARY_GIVEUP_MS، وبعدها الفترة بتتقفل من غير ما تتسجّل «اتبعتت»
  //    فالملخص الجاي بيغطي أيامها. التدقيق الشامل ١١ نوفمبر ٢٠٢٦: كانت بتتسجّل «اتبعتت» بعد ٣ ساعات من غير أي رسالة، وأيامها مبتظهرش
  //    في أي ملخص بعد كده — وده بيحصل كمان في أول تشغيل بعد أي انقطاع أطول من ٣ ساعات (الإرسال بيشتغل قبل فحص الحسابات)
  //  - والحسابات كلها الوصول ليها ضاع (رسائل «توقف وصولنا» اتبعتت لكل حساب): الفترة بتتقفل من غير رسالة فاضية زي الأول
  if (!secs.length) {
    if (waiting.length) {
      if (!(pendingAt && Date.now() - Date.parse(pendingAt) >= SUMMARY_GIVEUP_MS)) {
        await db('user_digests?user_id=eq.' + user, patchJson({ sending_until: null }));
        return kind + '-waiting';
      }
      await done(false, true);
      return kind + '-dropped';
    }
    await done(true);
    return kind + '-empty';
  }
  // اللي لسه متقريش بعد ٣ ساعات: باسمه (Meta من ad_accounts، والباقي اللي اتحفظ مع الحساب)
  for (const a of waiting) missing.push((a.platform === 'meta' ? await accountName(a.account_id) : a.name) || a.account_id);
  const en = s.lang === 'en';
  g.I18N.setLang(en ? 'en' : 'ar');
  const stop = ctx.stop[user] || (ctx.stop[user] = await stopUrl(user));
  const ok = await send(user, secs[0].account, kind, s.email, summaryMail(secs, win.since, win.until, s, en, stop, kind === 'monthly', missing));
  await done(ok);
  return ok ? kind : kind + '-failed';
}
// الإرسال في أول التشغيل (من نتايج التشغيلات اللي قبله): الرسالة بتخرج بعد آخر حساب بدقيقتين بالكتير. المحرك بيتحمّل بس لو فيه إرسال.
// export للاختبارات (tests/sync-test.ts — قاعدة بيانات وهمية ومحرك بأقل الأسماء)
export async function assemble(users: Settings[], ensureEngine: () => Promise<void>, ctx: RunCtx): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  const ur = await db('digest_outbox?select=user_id,created_at&kind=eq.urgent&period=neq.' + CTX_PERIOD, { method: 'GET' });
  const oldest: Record<string, number> = {};
  (((await ur.json()) as any[]) || []).forEach((x) => { const t = Date.parse(x.created_at); oldest[x.user_id] = Math.min(oldest[x.user_id] || t, t); });
  for (const s of users) {
    if (!(s.user_id in oldest) && !s.summary_pending && !s.monthly_pending) continue;
    try {
      const accts = await accountsNow(s.user_id);
      const results: (string | null)[] = [];
      if (s.user_id in oldest) {
        await ensureEngine();
        results.push(await exclusive(() => sendUrgent(s, accts, oldest[s.user_id], ctx)));
      }
      for (const kind of ['summary', 'monthly'] as const) {
        const key = kind === 'summary' ? s.summary_pending : s.monthly_pending;
        if (!key) continue;
        // لسه فيه أقسام مستنية والوقت مخلصش — من غير المحرك ولا أي طلب زيادة
        const at = kind === 'summary' ? s.summary_pending_at : s.monthly_pending_at;
        const age = at ? Date.now() - Date.parse(at) : 0;
        const waitingNow = accts.some((a) => (kind === 'summary' ? a.need_summary : a.need_monthly) === key);
        if (waitingNow && !(age >= SUMMARY_PARTIAL_AFTER_MS)) { results.push(kind + '-waiting'); continue; }
        // بعد ٣ ساعات ولسه مفيش ولا قسم مقروء (عطل مؤقت — الحسابات لسه بتتعاد): بنستنى لحد SUMMARY_GIVEUP_MS بدل ما الفترة تتقفل من
        // غير رسالة (sendSummary). سؤال واحد لقاعدة البيانات، من غير المحرك
        if (waitingNow && !(age >= SUMMARY_GIVEUP_MS)) {
          const got = await db('digest_outbox?select=payload&user_id=eq.' + s.user_id + '&kind=eq.' + kind + '&period=eq.' + encodeURIComponent(key), { method: 'GET' });
          const have = ((await got.json()) as any[]) || [];
          if (!have.some((x) => x.payload && !x.payload.missing)) { results.push(kind + '-waiting'); continue; }
        }
        await ensureEngine();
        results.push(await exclusive(() => sendSummary(s, kind, accts, ctx)));
      }
      results.forEach((x) => { if (x) out[x] = (out[x] || 0) + 1; });
    } catch (e) {
      console.error('runner send failed', String((e as Error).message || e).slice(0, 200));
      out.error = (out.error || 0) + 1;
    }
  }
  return out;
}

// ---------- «ما حققته»: القراءة اليومية (value_accounts — تصميم ٦ ديسمبر ٢٠٢٦: «الخادم يقرأ كل حساب يومياً») ----------
// كل حساب اتفتح في Ads Center بعد الموافقة الجديدة (value.ts trackAccount) بيتقري مرة في اليوم بعد ما يومه يخلص بتوقيته، في الوقت اللي فاضل
// من التشغيل بعد البريد (البريد أهم في وقته): الأرقام (نافذة الكروت + أيام أقدم لإعلانات المشكلات)، والمحرك بيحكم «الآن»، وسجل التعديلات من أقدم
// تنبيه لسه من غير تصرّف، والتسجيل (value.ts recordAccount — المرجع للأيام المقفولة). حساب المتجر اللي بيتابعه أكتر من عضو = قراءة واحدة للسجل
// VALUE_SNAP_ADS: حد الإعلانات في طلب أيام Snapchat (api/snapchat-ads-fetch.js action=daily)
const VALUE_CLAIM_SECS = 180, VALUE_RETRY_MS = 3600000, VALUE_STREAK_DAYS = 7, VALUE_ACTION_DAYS = 30, VALUE_AD_CHUNK = 50, VALUE_SHARE_DAYS = 10, VALUE_SNAP_ADS = 200;
type VAcct = { user_id: string; platform: string; account_id: string; store_id: string | null; tz: string | null; read_on: string | null };
// القراءة الجاية: الساعة ١ الصبح بتوقيت الحساب اليوم اللي بعده (اليوم اللي قبلها خلص)
function valueNext(tz: string): string { return new Date(Date.now() + (25 - localParts(tz).hour) * 3600000).toISOString(); }
// المستخدم وقّف القراءة اليومية والحساب بيتقري دلوقتي (status 'off' — value.ts untrack): نتيجة القراءة مبترجّعهاش
async function valueDone(a: VAcct, patch: Record<string, unknown>): Promise<void> {
  await db('value_accounts?user_id=eq.' + a.user_id + '&platform=eq.' + a.platform + '&account_id=eq.' + encodeURIComponent(a.account_id) + '&status=neq.off',
    patchJson({ claimed_until: null, ...patch }));
}
const retryLater = () => ({ next_at: new Date(Date.now() + VALUE_RETRY_MS).toISOString() });
// اللي صرف في نافذة الكروت من أرقام Meta الخام (زي valueRecord)
function metaSpenders(cands: any[]): string[] | null {
  const cx = CAND_CTX.get(cands);
  return cx ? Object.keys(cx.insights).filter((id) => cx.insights[id].some((r: any) => g.num(r.spend) > 0)) : null;
}
function salesAccount(cands: any[]): boolean { return cands.some((c) => (c.dailySales || []).slice(0, -1).some((v: number) => v > 0)); }
function windowOf(cands: any[], tz: string): { from: string; to: string } {
  const dates: string[] = (cands[0] && cands[0].dailyDates) || g.last7Days(g.todayKeyInTz(tz)).map((d: any) => d.key);
  return { from: dates[0], to: dates[dates.length - 1] };
}
// الأيام الأقدم من نافذة الكروت اللي مشكلات الحساب الشغّالة لسه محتاجاها: كل إعلان من أنهي يوم (want)، وhi = اليوم اللي قبل النافذة. من ٣ قبل البداية
// (و٧ زيادة لورا لو اليوم اللي قبل البداية مش معروف — البداية الحقيقية ممكن تبقى أقدم) لحد آخر يوم محتاجينه
// (value.ts neededTo)، وبحد value.ts goneBefore لورا (٤٠ يوم، والمنقولة من السجل القديم ١٢٠). بس لو فيها يوم ناقص أو لسه مش مقفول — فبتتقري كل يوم
// لحد ما تتقفل، حتى لو قراءة يوم فاتت
async function valueWanted(live: VRow[], win: { from: string; to: string }, today: string): Promise<{ want: Record<string, string>; hi: string } | null> {
  const V = g.PauseProofValue, hi = g.shiftKey(win.from, -1), floorOf = (p: VRow) => goneBefore(V, !!p.legacy, today), low = live.map(floorOf).sort()[0];
  if (!low || hi < low) return null;
  const stored = await daysOf(live.map((p) => p.id), low, hi), want: Record<string, string> = {};
  live.forEach((p) => {
    const have: Record<string, { settled: boolean }> = {};
    (stored[p.id] || []).forEach((d) => { have[d.day] = d; });
    // اليوم اللي قبل البداية جوّه نافذة الكروت = معروف (أرقامه جاية دلوقتي)؛ قبلها = معروف لو محفوظ
    const before = g.shiftKey(p.started_on, -1), edge = before < win.from && !have[before];
    const from = [g.shiftKey(p.started_on, -3 - (edge ? VALUE_STREAK_DAYS : 0)), floorOf(p)].sort()[1], last = [neededTo(V, p, today), hi].sort()[0];
    for (let k = from; k <= last; k = g.shiftKey(k, 1)) {
      if (!have[k] || !have[k].settled) { want[p.ad_id] = want[p.ad_id] && want[p.ad_id] < from ? want[p.ad_id] : from; break; }
    }
  });
  return Object.keys(want).length ? { want, hi } : null;
}
// أيام Meta الأقدم (valueWanted): طلب لإعلاناتها بس وبكل الحالات (المؤرشف والمتمسح بيختفوا من غيرها — meta.js scopeToCampaigns)، ٧ أيام في الطلب. نفس
// تحويل الأداة (transformRealAd) بإعلانه: إعلان مقدرناش نجيبه أيامه القديمة بتفضل ناقصة (مبنخمّنهاش). اليوم اللي مفيهوش صف = مصرفش (طلبنا الإعلان ده
// بالذات بكل حالاته)
async function valueOlderMeta(account: string, cur: string | null, cands: any[], live: VRow[], ads: Record<string, VAd>, hasSales: boolean,
  win: { from: string; to: string }, today: string, spent: Record<string, true> | null): Promise<void> {
  const cx = CAND_CTX.get(cands), w = cx ? await valueWanted(live, win, today) : null;
  if (!cx || !w) return;
  const { want, hi } = w, ids = Object.keys(want), lo = ids.map((id) => want[id]).sort()[0];
  const byId: Record<string, any> = { ...cx.byId }, missing = ids.filter((id) => !byId[id]);
  if (missing.length && cx.fields) {
    await new Promise<void>((resolve) => g.fetchMetaAdsByIds(missing, cx.fields, (extra: any[]) => { extra.forEach((ad: any) => { if (ad && ad.id) byId[ad.id] = ad; }); resolve(); }));
  }
  const rows: Record<string, any[]> = {};
  for (let i = 0; i < ids.length; i += VALUE_AD_CHUNK) {
    const part = ids.slice(i, i + VALUE_AD_CHUNK);
    for (let s = lo; s <= hi; s = g.shiftKey(s, 7)) {
      const e = g.shiftKey(s, 6) < hi ? g.shiftKey(s, 6) : hi;
      const res = await g.insightsPromise(account, {
        level: 'ad', time_increment: 1, time_range: JSON.stringify({ since: s, until: e }), fields: 'ad_id,date_start,spend,actions,action_values', limit: 500,
        filtering: JSON.stringify([{ field: 'ad.id', operator: 'IN', value: part }, { field: 'ad.effective_status', operator: 'IN', value: g.AD_ALL_STATUSES }])
      });
      // جزء ناقص = الأيام دي بتفضل زي ما هي النهارده (منكتبش أصفار مكان أرقام مجاتش)
      if (!res || res.err || res.truncated) return;
      res.data.forEach((r: any) => { (rows[String(r.ad_id)] = rows[String(r.ad_id)] || []).push(r); });
    }
  }
  const days: any[] = [];
  for (let k = lo; k <= hi; k = g.shiftKey(k, 1)) days.push({ key: k });
  ids.forEach((id) => {
    if (!byId[id]) return;
    const older = adOf(g.transformRealAd(byId[id], rows[id] || [], cx.adsets, days, null, cur, cx.info, null), hasSales);
    if (!older) return;
    const cur0 = ads[id];
    // الإعلان مش في الكروت: أيام النافذة صفر لو مصرفش فيها (من أرقام Meta الخام)، وإلا بتفضل زي ما هي
    const winDays = cur0 ? cur0.days : (spent && !spent[id] ? g.last7Days(today).map((d: any) => ({ day: d.key, spend: 0, results: 0, sales: 0 })) : []);
    ads[id] = { ...(cur0 || older), days: older.days.filter((d) => d.day < win.from).concat(winDays) };
  });
}
// أيام Snapchat الأقدم (valueWanted): أرقام الحساب يوم بيوم مقسومة بالإعلان، بنافذة «الأقرب للمتجر» زي الكروت (api/snapchat-ads-fetch.js action=daily)،
// ٢٨ يوم في الطلب زي أرقام الفترة. النتيجة بتعريف كارت الإعلان (js/snapchat.js transformSnapchatAds): إعلان الشراء = مشترياته وقيمتها، وغيره = السوايب من غير مبيعات.
// إعلان مش في الكروت (اتمسح من Snapchat — المتوقف بيرجع بـ keepAds) أيامه بتفضل ناقصة، ويوم من غير صف لإعلان موجود = مصرفش. طلب فشل، أو الوقت قرّب
// يخلص، أو الـ Worker لسه قبل التحديث (من غير orders) = الأيام زي ما هي لحد القراءة الجاية
async function valueOlderSnap(ctx: SnapCtx, tz: string, cands: any[], live: VRow[], ads: Record<string, VAd>, win: { from: string; to: string }, today: string): Promise<void> {
  const w = await valueWanted(live, win, today), ids = w ? Object.keys(w.want).filter((id) => ads[id]).slice(0, VALUE_SNAP_ADS) : [];
  if (!w || !ids.length) return;
  const buys: Record<string, boolean> = {}, rows: Record<string, VDay[]> = {};
  cands.forEach((c) => { buys[String(c.nativeId)] = c.resultKey === 'purchase'; });
  for (let s = ids.map((id) => w.want[id]).sort()[0]; s <= w.hi; s = g.shiftKey(s, 28)) {
    if (runDeadline && Date.now() > runDeadline - 30000) return;
    const e = g.shiftKey(s, 27) < w.hi ? g.shiftKey(s, 27) : w.hi;
    const r = await snapCall(ctx, { action: 'daily', adAccountId: ctx.account, clientTz: tz, adIds: ids, since: s, until: e }), d = r.ok ? r.data : null;
    if (!d || !d.spend || !d.sales || !d.orders || !d.swipes) return;
    ids.forEach((id) => {
      const v = (m: any, k: string) => Number((m[id] || {})[k]) || 0;
      rows[id] = rows[id] || [];
      for (let k = s; k <= e; k = g.shiftKey(k, 1)) rows[id].push({ day: k, spend: v(d.spend, k), results: Math.round(v(buys[id] ? d.orders : d.swipes, k)), sales: buys[id] ? v(d.sales, k) : 0 });
    });
  }
  ids.forEach((id) => { ads[id] = { ...ads[id], days: rows[id].concat(ads[id].days) }; });
}
// نصيب يوم التصرّف اللي قبل التصرّف، من إنفاق ساعاته (التصميم المعتمد: «يوم التصرّف يُقسم بأرقام الساعات من المنصة إن توفرت»): خفض ميزانية أو تعديل
// والإعلان كمّل صرف باقي اليوم — الباقي ده بعد التصرّف، مش «ضاع قبله». الإيقاف مش محتاج (مفيش إنفاق بعده). مرة واحدة لكل مشكلة بعد ما يوم تصرّفها
// يخلص (بيتحفظ على صفها)، وطلب فشل = اليوم كله زي ما هو لحد القراءة الجاية. بالإنفاق بس: Meta مبتديش مشتريات الموقع بالساعة (Insights API
// Breakdowns، off-Meta action metrics). إعلان مالوش صفوف في اليوم = اليوم كله (وبيتحفظ — مبيتطلبش تاني كل يوم)
async function valueSharesMeta(account: string, tz: string, live: VRow[], today: string): Promise<Record<string, number> | null> {
  const byDay: Record<string, { p: VRow; at: number }[]> = {}, out: Record<string, number> = {};
  live.forEach((p) => {
    if (!p.handled_at || p.action_kind === 'pause' || p.action_share != null) return;
    const day = g.DX._.keyInTz(p.handled_at, tz);
    // يوم تصرّف المشكلة بتوقيتها المحفوظ (value.ts updateOf) لازم يبقى نفس يوم الحساب: الساعات بتوقيت الحساب
    if (!day || day >= today || g.DX._.keyInTz(p.handled_at, p.tz) !== day) return;
    const hm = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).format(new Date(p.handled_at)).split(':').map(Number);
    (byDay[day] = byDay[day] || []).push({ p, at: (hm[0] % 24) + hm[1] / 60 });
  });
  for (const day of Object.keys(byDay).sort().reverse().slice(0, VALUE_SHARE_DAYS)) {
    const ids = [...new Set(byDay[day].map((x) => x.p.ad_id))].slice(0, VALUE_AD_CHUNK);
    const res = await g.fbPagesPromise('/' + account + '/insights', {
      level: 'ad', time_range: JSON.stringify({ since: day, until: day }), fields: 'ad_id,spend', breakdowns: 'hourly_stats_aggregated_by_advertiser_time_zone', limit: 500,
      filtering: JSON.stringify([{ field: 'ad.id', operator: 'IN', value: ids }, { field: 'ad.effective_status', operator: 'IN', value: g.AD_ALL_STATUSES }])
    }, 5000);
    if (!res || res.err || res.truncated) continue;
    byDay[day].filter((x) => ids.indexOf(x.p.ad_id) > -1).forEach(({ p, at }) => {
      let all = 0, before = 0;
      res.data.forEach((r: any) => {
        const h = parseInt(String(r.hourly_stats_aggregated_by_advertiser_time_zone), 10), s = g.num(r.spend);
        if (String(r.ad_id) !== p.ad_id || !(h >= 0 && h < 24) || !(s > 0)) return;
        all += s;
        before += s * Math.min(1, Math.max(0, at - h));
      });
      out[String(p.id)] = all > 0 ? before / all : 1;
    });
  }
  return Object.keys(out).length ? out : null;
}
// سجل تعديلات Meta من أقدم مشكلة لسه محتاجاه (value.ts logDone): من تنبيهها، أو من آخر مراجعة للسجل (log_until)، بحد ٣٠ يوم، أو من امبارح لو مفيش.
// Meta بترجّع السجل من اليوم اللي بنطلبه (metaActivities بيطلب من قبله بيوم عشان فرق التوقيت) — since = بداية اللي اتطلب فعلاً. فشل أو سجل ناقص = null
// (مفيش حكم بتصرّف ولا بنهاية النهارده)
async function valueActionsMeta(account: string, tz: string, live: VRow[]): Promise<{ since: string; list: VAction[] } | null> {
  const open = live.filter((p) => !logDone(g.PauseProofValue, p)).map((p) => Math.max(Date.parse(p.alerted_at) || 0, Date.parse(p.log_until || '') || 0)).filter((t) => t > 0);
  const sinceMs = Math.max(Date.now() - VALUE_ACTION_DAYS * 86400000, open.length ? Math.min(...open) : Date.now() - 86400000);
  const sinceKey = g.DX._.keyInTz(new Date(sinceMs).toISOString(), tz) || new Date(sinceMs).toISOString().slice(0, 10);
  const acts = await g.metaActivities(account, sinceKey).catch(() => null);
  if (!acts || acts.err || acts.truncated) return null;
  const list: VAction[] = (acts.data || []).map((ev: any) => g.DX._.actionOf(ev, tz)).filter((x: any) => x && x.kind)
    .map((x: any) => ({ level: x.level, id: String(x.id), kind: x.kind, time: String(x.time), from: x.from != null ? Number(x.from) : null, to: x.to != null ? Number(x.to) : null }));
  return { since: new Date(Date.parse(sinceKey + 'T00:00:00Z') - 86400000).toISOString(), list };
}
// سجل تعديلات Snapchat لعناصر المشكلات اللي لسه محتاجاه (value.ts logDone — الإعلان ومجموعته وحملته، حتى المتوقف: وسوم الكروت بتجيب الشغّالة بس)، دفعات
// ٢٠ زي snapEdits. Snapchat بترجّع آخر ٥٠ تغيير لكل عنصر: عنصر رجع ٥٠ = سجله ممكن يكون مقطوع قبل أقدمهم، فـ since من هناك. أي دفعة فشلت أو
// عنصر سجله موصلش = null
async function valueActionsSnap(ctx: SnapCtx, tz: string, live: VRow[]): Promise<{ since: string; list: VAction[] } | null> {
  const open = live.filter((p) => !logDone(g.PauseProofValue, p));
  if (!open.length) return { since: new Date(Date.now() - 86400000).toISOString(), list: [] };
  const objs: { level: string; id: string }[] = [], seen: Record<string, true> = {};
  open.forEach((p) => {
    ([['ad', p.ad_id], ['adsquad', p.adset_id], ['campaign', p.campaign_id]] as [string, string | null][]).forEach(([level, id]) => {
      if (id && !seen[level + ':' + id]) { seen[level + ':' + id] = true; objs.push({ level, id }); }
    });
  });
  const list: VAction[] = [];
  let since = Math.min(...open.map((p) => Date.parse(p.alerted_at)).filter((t) => isFinite(t)));
  if (!isFinite(since)) since = Date.now() - 86400000;
  for (let i = 0; i < objs.length; i += SNAP_CHANGE_BATCH) {
    if (runDeadline && Date.now() > runDeadline - 30000) return null;
    const batch = objs.slice(i, i + SNAP_CHANGE_BATCH), ids: Record<string, string[]> = { campaign: [], adsquad: [], ad: [] };
    batch.forEach((x) => ids[x.level].push(x.id));
    const r = await snapCall(ctx, { action: 'changes', ids });
    if (!r.ok || !r.data || !Array.isArray(r.data.changes)) return null;
    if (Array.isArray(r.data.done) && r.data.done.length < batch.length) return null;
    const per: Record<string, number[]> = {};
    r.data.changes.forEach((ch: any) => {
      (per[ch.level + ':' + ch.id] = per[ch.level + ':' + ch.id] || []).push(Date.parse(ch.at));
      list.push(...g.snapValueActionsOf(ch, tz));
    });
    Object.keys(per).forEach((k) => { if (per[k].length >= 50) since = Math.max(since, Math.min(...per[k])); });
  }
  return { since: new Date(since).toISOString(), list };
}
async function valueReadMeta(a: VAcct, owner: Owner): Promise<string> {
  const user = a.user_id, account = a.account_id;
  const src = await metaPersonalSrc(user, account);
  if (src === 'decrypt') { await valueDone(a, { status: 'error', error: 'decrypt failed', ...retryLater() }); return 'decrypt-failed'; }
  if (!src) { await valueDone(a, { status: 'lost', error: 'no stored access' }); return 'lost'; }
  usage = freshUsage();
  try {
    metaToken = src.token;
    const got = await accountOrFail(account);
    if (got.fail === 'retry') { await valueDone(a, retryLater()); return 'retry'; }
    if (!got.acct) { await src.drop(); await valueDone(a, { status: 'lost', error: 'meta rejected stored access' }); return 'lost'; }
    const acct = got.acct, tz = acct.timezone_name || a.tz || 'UTC', cur = acct.currency || null, today = g.todayKeyInTz(tz);
    const cands = await loadCandidates(account, acct);
    if (!cands) { await valueDone(a, retryLater()); return 'retry'; }
    const us = await userSettingsOf(owner.user, 'meta', account, owner.store);
    const eff = effectiveFor(us, 'meta', cur, account);
    const urgent = urgentAlerts(account, acct, cands, eff.target, eff.sens).problems;
    const hasSales = salesAccount(cands), ads: Record<string, VAd> = {};
    cands.forEach((c) => { const ad = adOf(c, hasSales); if (ad) ads[ad.adId] = ad; });
    const win = windowOf(cands, tz), spenders = metaSpenders(cands), spent: Record<string, true> | null = spenders ? {} : null;
    (spenders || []).forEach((id) => { (spent as Record<string, true>)[id] = true; });
    const live = await liveProblems(owner, 'meta', account);
    await valueOlderMeta(account, cur, cands, live, ads, hasSales, win, today, spent);
    const actions = await valueActionsMeta(account, tz, live), shares = await valueSharesMeta(account, tz, live, today);
    await recordAccount(g.PauseProofValue, {
      owner, platform: 'meta', account, tz, currency: cur, target: eff.target ? eff.target.roas : null, settings: eff.sens || {}, ads, urgent, actions,
      window: spent ? win : null, spent, shares, source: 'server', nowMs: Date.now()
    });
    await valueDone(a, { status: 'ok', error: null, read_on: today, next_at: valueNext(tz), tz, store_id: owner.store });
    return 'ok';
  } finally {
    metaToken = '';
    mergeUsage(runUsage, usage);
  }
}
async function valueReadSnap(a: VAcct, owner: Owner): Promise<string> {
  const user = a.user_id, account = a.account_id;
  const rows = await rpc('vault_sealed_get', { p_user: user, p_platform: 'snapchat', p_account: account });
  const t = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!t || !(Date.parse(t.expires_at) > Date.now())) { await valueDone(a, { status: 'lost', error: 'no stored access' }); return 'lost'; }
  let sealed = '';
  try { sealed = await unseal(t.ciphertext, t.iv, sealedAad(user, 'snapchat', account)); } catch (_) {
    await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'snapchat', p_account: account, p_error: 'decrypt failed' });
    await valueDone(a, { status: 'error', error: 'decrypt failed', ...retryLater() });
    return 'decrypt-failed';
  }
  const ctx: SnapCtx = { user, account, sealed }, live = await liveProblems(owner, 'snapchat', account);
  // وإعلانات المشكلات اللي وقفت كمان (كروت Snapchat الشغّالة أو اللي ليها أرقام في الأسبوع بس): أيامها صفر بجد، ونوع نتيجتها لأيامها الأقدم
  const w = await snapCandidates(ctx, a.tz || 'UTC', { preset: 'last7' }, false, [...new Set(live.map((p) => p.ad_id))].slice(0, 500));
  if (w.auth) {
    await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'snapchat', p_account: account, p_error: 'snapchat rejected stored access' });
    await valueDone(a, { status: 'lost', error: 'snapchat rejected stored access' });
    return 'lost';
  }
  if (!w.cands) { await valueDone(a, retryLater()); return 'retry'; }
  const info = w.account || {}, tz = info.timezone || a.tz || 'UTC', cur = info.currency || null, cands = w.cands, today = g.todayKeyInTz(tz);
  const us = await userSettingsOf(owner.user, 'snapchat', account, owner.store);
  const eff = effectiveFor(us, 'snapchat', cur, account);
  // المحرك بس (من غير فحص الروابط — مش من مشكلات «ما حققته»)
  const urgent = analyzeUrgent('snapchat:' + account, { label: 'Snapchat — ' + (info.name || account), currency: cur, timeZone: tz, metaAccountStatus: null,
    spendCapReached: false, spendCap: 0, amountSpent: 0 }, cands, eff.target, eff.sens).problems;
  const hasSales = salesAccount(cands), ads: Record<string, VAd> = {};
  cands.forEach((c) => { const ad = adOf(c, hasSales); if (ad) ads[ad.adId] = ad; });
  const actions = await valueActionsSnap(ctx, tz, live);
  await valueOlderSnap(ctx, tz, cands, live, ads, windowOf(cands, tz), today);
  // من غير «مين صرف» (منعرفش لسه إن قائمة Snapchat فيها الإعلان المتمسح — مفيش أيام صفر بالافتراض)
  await recordAccount(g.PauseProofValue, {
    owner, platform: 'snapchat', account, tz, currency: cur, target: eff.target ? eff.target.roas : null, settings: eff.sens || {}, ads, urgent, actions,
    window: null, spent: null, shares: null, source: 'server', nowMs: Date.now()
  });
  await valueDone(a, { status: 'ok', error: null, read_on: today, next_at: valueNext(tz), tz, store_id: owner.store });
  return 'ok';
}
// أيام Google الأقدم (valueWanted): أرقام الإعلانات وحملات PMax يوم بيوم (api/google-ads-fetch.js action=daily — ٩٠ يوم في الطلب، و٥٠٠ من كل نوع)
// بتعريف كروت الحساب: نوع الطلب (orders)، و«الأقرب للمتجر» ومش أكبر من رقم المنصة في أي يوم لو الكروت عليه (googleDays نفسها — والمفتاح اللي
// Google مصنّفش تحويلاته في الأيام دي برقم المنصة)، والطلبات أعداد صحيحة متوزّعة على الأيام زي الكارت. إعلان مش في الكروت (اتمسح من Google ومصرفش
// في الأسبوع) أيامه بتفضل ناقصة، ويوم من غير صف لإعلان طلبناه بالذات = مصرفش. طلب فشل، أو الوقت قرّب يخلص، أو الـ Worker لسه قبل التحديث (من غير
// store)، أو «الأقرب للمتجر» فشل والكروت عليه = الأيام زي ما هي لحد القراءة الجاية (الكل أو لا شيء)
const VALUE_GOOGLE_DAYS = 90, VALUE_GOOGLE_ADS = 500;
async function valueOlderGoogle(ctx: GoogleCtx, tz: string, week: GoogleWeek, live: VRow[], ads: Record<string, VAd>, win: { from: string; to: string },
  today: string): Promise<void> {
  const w = await valueWanted(live, win, today);
  if (!w || !week.cands) return;
  // مفتاح كل إعلان من نفس الكارت اللي سجله منه (adOf — الأخير لو نفس الإعلان في أكتر من مجموعة)
  const keyOf: Record<string, string> = {}, camp: Record<string, boolean> = {};
  week.cands.forEach((c) => {
    const id = String(c.nativeId || '');
    if (!w.want[id] || !ads[id]) return;
    if (c.campaignLevel) { keyOf[id] = id; camp[id] = true; }
    else if (c.adsetId) { keyOf[id] = c.adsetId + '-' + id; camp[id] = false; }
  });
  const all = Object.keys(keyOf), adIds = all.filter((id) => !camp[id]).slice(0, VALUE_GOOGLE_ADS), campIds = all.filter((id) => camp[id]).slice(0, VALUE_GOOGLE_ADS);
  const ids = adIds.concat(campIds), adKeys = adIds.map((id) => keyOf[id]), onStore: Record<string, boolean> = {};
  ids.forEach((id) => { onStore[id] = !!(week.store && (camp[id] ? week.store.pmax : week.store.ads)); });
  const needStore = ids.some((id) => onStore[id]);
  if (!ids.length) return;
  const rows: Record<string, VDay[]> = {};
  for (let s = ids.map((id) => w.want[id]).sort()[0]; s <= w.hi; s = g.shiftKey(s, VALUE_GOOGLE_DAYS)) {
    if (runDeadline && Date.now() > runDeadline - 30000) return;
    const e = g.shiftKey(s, VALUE_GOOGLE_DAYS - 1) < w.hi ? g.shiftKey(s, VALUE_GOOGLE_DAYS - 1) : w.hi;
    const r = await googleCall(ctx, 'google-ads-fetch', { timeZone: ctx.info.timeZone || null, clientTz: tz, action: 'daily', adKeys, campaignIds: campIds,
      since: s, until: e, orders: week.orders || 'conversion' });
    const d = r.ok ? r.data : null;
    if (!d || !d.daily || typeof d.daily !== 'object' || !('store' in d) || (needStore && !(d.store && typeof d.store === 'object'))) return;
    const gaps: Record<string, true> = {};
    (Array.isArray(d.gaps) ? d.gaps : []).forEach((k: unknown) => { gaps[String(k)] = true; });
    // أيام الطلب وبعدها خانة فاضية (googleDays بتعتبر آخر خانة «النهارده» ومبتجمعهاش)
    const days = g.googlePeriodDays({ since: s, until: e });
    ids.forEach((id) => {
      const k = keyOf[id], sd = onStore[id] && !gaps[k] ? (d.store[k] || {}) : null, o = g.googleDays(days, d.daily[k] || {}, sd);
      rows[id] = rows[id] || [];
      days.slice(0, -1).forEach((x: any, i: number) => rows[id].push({ day: x.key, spend: o.daily[i] || 0, results: o.dailyResults[i] || 0, sales: o.dailySales[i] || 0 }));
    });
  }
  ids.forEach((id) => { ads[id] = { ...ads[id], days: rows[id].concat(ads[id].days) }; });
}
// سجل تعديلات Google (api/google-ads-fetch.js action=changes — _google.js changeActions بيرجّع التصرّف بشكله: المستوى والرقم والنوع والوقت): من يوم
// أقدم مشكلة لسه محتاجاه بتوقيت الحساب (value.ts logDone — من تنبيهها أو من آخر مراجعة للسجل log_until زي Meta، فالطلب أصغر)، لحد ٣٠ يوم (حد Google
// نفسها — الـ Worker بيبدأ من قبل النهارده بـ ٢٩ يوم لو طلبنا أقدم). البداية = sinceAt (اللحظة اللي السجل بيبدأ منها فعلاً). الحد اتملا
// (complete = false — ١٠ آلاف تعديل) أو الـ Worker لسه قبل التحديث (من غير sinceAt) = مش معروف: مفيش حكم بتصرّف ولا بنهاية (زي الأداة)
async function valueActionsGoogle(ctx: GoogleCtx, tz: string, live: VRow[]): Promise<{ since: string; list: VAction[] } | null> {
  const open = live.filter((p) => !logDone(g.PauseProofValue, p)).map((p) => Math.max(Date.parse(p.alerted_at) || 0, Date.parse(p.log_until || '') || 0)).filter((t) => t > 0);
  if (!open.length) return { since: new Date(Date.now() - 86400000).toISOString(), list: [] };
  const since = g.DX._.keyInTz(new Date(Math.max(Date.now() - VALUE_ACTION_DAYS * 86400000, Math.min(...open))).toISOString(), tz);
  const r = await googleCall(ctx, 'google-ads-fetch', { timeZone: ctx.info.timeZone || null, clientTz: tz, action: 'changes', ...(since ? { since } : {}) });
  const d = r.ok ? r.data : null, at = d && typeof d.sinceAt === 'string' ? Date.parse(d.sinceAt) : NaN;
  if (!d || !Array.isArray(d.changes) || d.complete === false || !isFinite(at)) return null;
  // نفس شروط التصرّف اللي جاي من الأداة (value.ts parseSync): المستوى والرقم والنوع والوقت
  const list: VAction[] = d.changes.filter((x: any) => x && (x.level === 'ad' || x.level === 'adset' || x.level === 'campaign') && typeof x.id === 'string' &&
    /^[A-Za-z0-9_-]{1,64}$/.test(x.id) && typeof x.kind === 'string' && /^[a-z_]{1,24}$/.test(x.kind) && typeof x.time === 'string' && x.time.length <= 40 &&
    isFinite(Date.parse(x.time.replace(/([+-]\d{2})(\d{2})$/, '$1:$2'))))
    .map((x: any) => ({ level: x.level, id: x.id, kind: x.kind, time: x.time, from: Number(x.from) > 0 ? Number(x.from) : null, to: Number(x.to) > 0 ? Number(x.to) : null }));
  return { since: new Date(at).toISOString(), list };
}
// القراءة اليومية لحساب Google (١٣ ديسمبر ٢٠٢٦ — بعد «Google في البريد»): زي Snapchat — النسخة المقفولة الشخصية (مشتركة مع الملخص)، ورقم المدير
// (MCC) من قائمة حسابات صاحبها، والإعلانات وحملات PMax بأرقام الكروت، والمحرك بيحكم «الآن»، وسجل التعديلات، والأيام الأقدم لإعلانات المشكلات.
// الحساب مقفول على Google Ads (CUSTOMER_NOT_ENABLED): مفيش أرقام تتقري — بكرة تاني من غير «الوصول ضاع» (لو اتفتح القراءة بترجع لوحدها)
async function valueReadGoogle(a: VAcct, owner: Owner): Promise<string> {
  const user = a.user_id, account = a.account_id;
  const rows = await rpc('vault_sealed_get', { p_user: user, p_platform: 'google', p_account: account });
  const t = Array.isArray(rows) && rows[0] ? rows[0] : null;
  if (!t || !(Date.parse(t.expires_at) > Date.now())) { await valueDone(a, { status: 'lost', error: 'no stored access' }); return 'lost'; }
  let sealed = '';
  try { sealed = await unseal(t.ciphertext, t.iv, sealedAad(user, 'google', account)); } catch (_) {
    await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'google', p_account: account, p_error: 'decrypt failed' });
    await valueDone(a, { status: 'error', error: 'decrypt failed', ...retryLater() });
    return 'decrypt-failed';
  }
  const ctx: GoogleCtx = { user, sealed, account, login: null, info: {} };
  const rejected = async () => {
    await rpc('vault_sealed_mark_error', { p_user: user, p_platform: 'google', p_account: account, p_error: 'google rejected stored access' });
    await valueDone(a, { status: 'lost', error: 'google rejected stored access' });
    return 'lost';
  };
  const closed = async () => { await valueDone(a, { error: 'account not enabled', next_at: valueNext(a.tz || 'UTC') }); return 'inactive'; };
  const inf = await googleInfo(ctx);
  if (inf.auth) return await rejected();
  if (inf.inactive) return await closed();
  if (!inf.info) { await valueDone(a, retryLater()); return 'retry'; }
  ctx.login = inf.info.loginCustomerId || null;
  ctx.info = inf.info;
  const tz = inf.info.timeZone || a.tz || 'UTC', cur = inf.info.currency || null, today = g.todayKeyInTz(tz);
  const week = await googleCandidates(ctx, tz, { preset: 'last7' });
  if (week.auth) return await rejected();
  if (week.inactive) return await closed();
  if (!week.cands) { await valueDone(a, retryLater()); return 'retry'; }
  const cands = week.cands;
  const us = await userSettingsOf(owner.user, 'google', account, owner.store);
  const eff = effectiveFor(us, 'google', cur, account);
  // المحرك بس (من غير فحص الروابط — مش من مشكلات «ما حققته»)
  const urgent = analyzeUrgent('google:' + account, { label: 'Google Ads — ' + (inf.info.name || account), currency: cur, timeZone: tz, metaAccountStatus: null,
    spendCapReached: false, spendCap: 0, amountSpent: 0 }, cands, eff.target, eff.sens).problems;
  const hasSales = salesAccount(cands), ads: Record<string, VAd> = {};
  cands.forEach((c) => { const ad = adOf(c, hasSales); if (ad) ads[ad.adId] = ad; });
  const live = await liveProblems(owner, 'google', account);
  const actions = await valueActionsGoogle(ctx, tz, live);
  await valueOlderGoogle(ctx, tz, week, live, ads, windowOf(cands, tz), today);
  // من غير «مين صرف» زي Snapchat (إعلان اتمسح ومصرفش في الأسبوع مش في الكروت — مفيش أيام صفر بالافتراض)
  await recordAccount(g.PauseProofValue, {
    owner, platform: 'google', account, tz, currency: cur, target: eff.target ? eff.target.roas : null, settings: eff.sens || {}, ads, urgent, actions,
    window: null, spent: null, shares: null, source: 'server', nowMs: Date.now()
  });
  await valueDone(a, { status: 'ok', error: null, read_on: today, next_at: valueNext(tz), tz, store_id: owner.store });
  return 'ok';
}
async function valueRead(a: VAcct): Promise<string> {
  // التسجيل مش شغّال لصاحب المتابعة (وقّف التسجيل كله، أو سجله اتمسح) — أو لـ Google من غير موافقة القراءة اليومية (value.ts valueOn بـ daily):
  // مفيش قراءة، ولا متابعة ولا صلاحية بتفضل
  if (!(await valueOn(a.user_id, a.platform, true))) { await dropTrack(a.user_id, a.platform, a.account_id); return 'consent'; }
  const owner = await ownerOf(a.user_id, a.platform, a.account_id, a.store_id);
  // حساب المتجر اتقرا النهارده من عضو تاني بيتابعه: نفس السجل — قراءة واحدة
  const today0 = g.todayKeyInTz(a.tz || 'UTC');
  if (owner.store) {
    const r = await db('value_accounts?store_id=eq.' + owner.store + '&platform=eq.' + a.platform + '&account_id=eq.' + encodeURIComponent(a.account_id) +
      '&read_on=eq.' + today0 + '&user_id=neq.' + a.user_id + '&select=user_id', { method: 'GET' });
    const rows = await r.json().catch(() => null);
    if (Array.isArray(rows) && rows.length) { await valueDone(a, { read_on: today0, next_at: valueNext(a.tz || 'UTC'), store_id: owner.store }); return 'shared'; }
  }
  if (a.platform === 'meta') return await valueReadMeta(a, owner);
  return a.platform === 'google' ? await valueReadGoogle(a, owner) : await valueReadSnap(a, owner);
}
// الحسابات اللي عليها الدور (value_claim — حساب واحد في المرة، ومحجوز) لحد CLAIM_UNTIL_MS من بداية التشغيل. حد Meta للتطبيق كله قرّب = Meta بتستنى
async function valueDaily(started: number, platforms: string[], ensureEngine: () => Promise<void>): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  let plats = platforms.filter((p) => p === 'meta' || p === 'snapchat' || p === 'google');
  while (Date.now() - started < CLAIM_UNTIL_MS && plats.length) {
    const rows = await rpc('value_claim', { p_secs: VALUE_CLAIM_SECS, p_platforms: plats }).catch((e) => {
      console.error('value claim failed', String((e as Error).message || e).slice(0, 160));
      return null;
    });
    const a = Array.isArray(rows) && rows[0] ? rows[0] as VAcct : null;
    if (!a) break;
    let res = 'error';
    try {
      await ensureEngine();
      res = await exclusive(() => {
        runDeadline = started + RUN_DEADLINE_MS;
        return valueRead(a).finally(() => { runDeadline = 0; });
      });
    } catch (e) {
      console.error('value read failed', String((e as Error).message || e).slice(0, 200));
      await valueDone(a, retryLater()).catch(() => {});
    }
    out[a.platform + ':' + res] = (out[a.platform + ':' + res] || 0) + 1;
    if (runUsage.appPct >= META_APP_STOP_PCT || runUsage.regainMin > 0) plats = plats.filter((p) => p !== 'meta');
  }
  return out;
}

// ---------- نقاط الدخول ----------
// pg_cron كل دقيقتين: الإرسال الأول، وبعده الحسابات واحد ورا التاني لحد CLAIM_UNTIL_MS. تشغيل مفيهوش شغل بيخلص في ثواني من غير المحرك
export async function runAll(key = ''): Promise<Record<string, unknown>> {
  const started = Date.now();
  runnerKey = key;
  runUsage = freshUsage();
  RUN_CANDS.clear();
  // تذكير طلبات الانضمام المتأخرة (join.ts) كل ١٠ دقايق زي الأول — قبل المحرك، عشان لو GitHub وقع التذكير ميتأخرش
  let joinReminded = 0;
  if (new Date().getUTCMinutes() % 10 < 2) {
    try { joinReminded = await joinReminders(); } catch (e) { console.error('join reminders failed', String((e as Error).message || e).slice(0, 200)); }
  }
  let outdated: string[] | null = null;
  const ensureEngine = async () => {
    if (outdated) return;
    outdated = await loadEngine();
    if (outdated.length) await rpc('beat', { p_source: 'runner-engine-outdated' }).catch(() => {});
  };
  const users = await enabledUsers();
  const byId: Record<string, Settings> = {};
  users.forEach((s) => { byId[s.user_id] = s; });
  await plan(users);
  const ctx: RunCtx = { stop: {}, us: {} };
  const sent = await assemble(users, ensureEngine, ctx);
  const outcomes: Record<string, number> = {};
  let platforms = RUN_PLATFORM_LIST.slice(), claimed = 0;
  while (Date.now() - started < CLAIM_UNTIL_MS && platforms.length) {
    const rows = await rpc('digest_claim', { p_secs: CLAIM_SECS, p_platforms: platforms });
    const a = Array.isArray(rows) && rows[0] ? rows[0] as DAcct : null;
    if (!a) break;
    claimed++;
    const s = byId[a.user_id];
    if (!s) {
      await db('user_digest_accounts?user_id=eq.' + a.user_id + '&platform=eq.' + a.platform + '&account_id=eq.' + encodeURIComponent(a.account_id), patchJson({ claimed_until: null }));
      continue;
    }
    let out = 'error';
    try {
      await ensureEngine();
      out = await exclusive(() => {
        runDeadline = started + RUN_DEADLINE_MS;
        return runJob(a, s, ctx).finally(() => { runDeadline = 0; });
      });
    } catch (e) {
      // النوع والرسالة بس — من غير أي بيانات حساب. الحجز بيخلص لوحده بعد CLAIM_SECS
      console.error('runner job failed', String((e as Error).message || e).slice(0, 200));
    }
    outcomes[a.platform + ':' + out] = (outcomes[a.platform + ':' + out] || 0) + 1;
    // حد Meta للتطبيق كله قرّب (مشترك بين كل المستخدمين والأداة نفسها) أو اتحجبنا: باقي حسابات Meta في تشغيلات جاية
    if (runUsage.appPct >= META_APP_STOP_PCT || runUsage.regainMin > 0) platforms = platforms.filter((p) => p !== 'meta');
  }
  // «ما حققته»: القراءة اليومية في الوقت اللي فاضل (بعد البريد)
  const value = await valueDaily(started, platforms, ensureEngine);
  await rpc('beat', { p_source: 'runner' }).catch(() => {});
  // meta = مستوى الوصول وأعلى استهلاك لحدود Meta في التشغيل ده (من غير أي بيانات حساب)
  return { users: users.length, claimed, outcomes, sent, value, engineOutdated: outdated, joinReminded, meta: runUsage };
}

// معاينة الملخص لمدير التطبيق بس: نفس الرسالة بالظبط لفترة معيّنة (أو زي ما كانت هتتبعت النهارده بالمواعيد الافتراضية)،
// بمفتاح المدير نفسه وإعداداته هو (user)، من غير إرسال ولا تسجيل أي حاجة
const DAY_KEY = /^\d{4}-\d{2}-\d{2}$/;
export async function previewSummary(token: string, accountId: string, lang: string, since?: string, until?: string, monthly = false, user = ''): Promise<Record<string, unknown>> {
  const outdated = await loadEngine();
  return await exclusive(async () => {
    metaToken = token;
    usage = freshUsage();
    try {
      const en = lang === 'en';
      g.I18N.setLang(en ? 'en' : 'ar');
      const { acct, fail } = await accountOrFail(accountId);
      if (!acct) return { error: fail };
      const tz = acct.timezone_name || 'UTC';
      let win = since && until && DAY_KEY.test(since) && DAY_KEY.test(until) && since <= until && g.keyDiffDays(since, until) < 31 ? { since, until } : null;
      // الشهري من غير فترة = الشهر اللي فات كله (زي ما هيتبعت أول أحد)
      if (!win && monthly) { const lp = localParts(tz); const u = g.shiftKey(lp.key.slice(0, 8) + '01', -1); win = { since: u.slice(0, 8) + '01', until: u }; }
      if (!win) { const lp = localParts(tz); win = summaryWindow([0, 3], null, lp.key, lp.dow); }
      if (!win) return { error: 'window' };
      const s: Settings = { user_id: user, email: '', lang: en ? 'en' : 'ar', timezone: tz, summary_days: [0, 3], summary_hour: 9, last_summary_until: null };
      const cands = (await loadCandidates(accountId, acct)) || [];
      const eff = effectiveFor(user ? await userSettingsOf(user, 'meta', accountId) : null, 'meta', acct.currency || null, accountId);
      const sum = await buildSummary(user, accountId, acct, win.since, win.until, eff.target, cands, eff.sens);
      const alerts = alertStatusHtml(user ? await marksOf(user, 'meta', accountId) : {}, cands, win.since, tz, en, eff.target);
      const mail = summaryMail([{ platform: 'meta', account: accountId, name: acct.name || accountId, sum, alerts }], win.since, win.until, s, en, await stopUrl(user), monthly);
      return { engineCommit: ENGINE_COMMIT, engineOutdated: outdated, metaUsage: usage, since: win.since, until: win.until, subject: mail.subject, html: mail.html, text: mail.text };
    } finally {
      metaToken = '';
    }
  });
}

// معاينة لمدير التطبيق بس (handler.ts بيتأكد): الرسالة العاجلة اللي كانت هتتبعت للحساب دلوقتي — بمفتاح المدير نفسه وإعداداته،
// من غير إرسال ولا بصمات. للتجربة قبل ما أي عميل يفعّل الملخص
export async function preview(token: string, accountId: string, lang: string, user = ''): Promise<Record<string, unknown>> {
  const outdated = await loadEngine();
  return await exclusive(async () => {
    metaToken = token;
    usage = freshUsage();
    try {
      const en = lang === 'en';
      g.I18N.setLang(en ? 'en' : 'ar');
      const { acct, fail } = await accountOrFail(accountId);
      if (!acct) return { error: fail };
      const cands = await loadCandidates(accountId, acct);
      if (!cands) return { error: 'retry' };
      // المعاينة: التعديلات الكبيرة من آخر ٢٤ ساعة (عشان تبان أمثلة)
      const eff = effectiveFor(user ? await userSettingsOf(user, 'meta', accountId) : null, 'meta', acct.currency || null, accountId);
      const urgent = (await allUrgent(accountId, acct, cands, Date.now() - 24 * 3600000, eff.target, eff.sens)).urgent;
      const mail = urgentMail([{ platform: 'meta', account: accountId, name: acct.name || accountId, fresh: urgent, remind: [] }], acct.timezone_name || 'UTC', en, await stopUrl(user));
      return {
        engineCommit: ENGINE_COMMIT, engineOutdated: outdated, metaUsage: usage, ads: cands.length,
        urgent: urgent.map((a: any) => ({ code: a.code || null, adId: a.adId || null, objectId: a.objectId || null, title: a.title, detail: a.detail })),
        subject: urgent.length ? mail.subject : null, html: urgent.length ? mail.html : null
      };
    } finally {
      metaToken = '';
    }
  });
}
