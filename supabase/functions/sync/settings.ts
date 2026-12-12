// ومن ٨ نوفمبر ٢٠٢٦ لكل حساب إعلاني جوه سجل المستخدم (قرار صاحب المنتج: «تسجل الارقام لكل حساب اعلاني في كل منصة لكل مستخدم، بحيث
// عند تبديل الحساب الاعلاني يتغير معها العائد المطلوب وباقي اعدادات التنبيهات»): acct = { "<منصة>:<رقم الحساب>": {…} }. all وplat
// (القديمة) بتفضل قيم بداية لأي حساب مالوش سجل لسه (alerts.js settingsForAccount) — مبتتعدّلش من الأداة الجديدة
// إعدادات التنبيهات لكل مستخدم (قرار صاحب المنتج ٢٦ أكتوبر ٢٠٢٦: «نعم اجعلها لكل مستخدم»، و«الوضع الافتراضي… لكل الحسابات
// المتصلة، ويكون هناك خيار تخصيص التنبيه لكل منصة»). سجل واحد لحساب الدخول في الأداة (جدول user_settings) بيتقري من أي جهاز
// يدخل بيه، والبريد بيقراه هو كمان لصاحب الملخص (runner.ts):
//   { all: {…}, plat: { meta?: {…}, snapchat?: {…}, google?: {…}, tiktok?: {…} }, asked?: true }
// all = «كل الحسابات المتصلة» (الافتراضي)، plat = منصة اتخصّصت (بتاخد مكان all في حساباتها كلها)، asked = نافذة أول مرة اتعرضت.
// أقصى تكلفة لكل نوع نتيجة متسجّلة بعملتها (maxCostCur) وبتتحوّل لعملة كل حساب وقت الاستخدام (alerts.js settingsForAccount).
//
//   usettings.get ← { store? }    → { settings, store, others: [{ store, settings }], personal }   (others = متاجر المستخدم التانية، وpersonal =
//                   سجله الشخصي للحسابات اللي مش تبع أي متجر منهم — «كل حساب بمتجره»، ٥ ديسمبر ٢٠٢٦)
//   usettings.set ← { changes?, goals?, asked?, base?, store? | personal: true } → { ok, settings }   (المجموعات اللي اتغيّرت بس، والرد = السجل
//                   كله بعد الدمج — cleanUserWrite تحت، من ٣١ أكتوبر)
//
// الشرط: دخول الأداة (handler.ts requireLogin قبل الدالة دي) — السجل بتاع صاحب الدخول نفسه بس، فمفيش رقم مستخدم في الطلب أصلاً.
// أرقام بس، من غير أي أرقام إعلانات.
//
// سجل الحساب الإعلاني القديم (account_settings — من ٢٤ أكتوبر لحد التحديث ده) بيتقري بس (settings.get): الأداة بتنقله مرة واحدة
// لإعدادات المستخدم، والبريد بيرجعله لو الملخص لسه مالوش صاحب. نفس شرطه القديم: مفتاح المنصة بيثبت إن صاحبه شايف الحساب
//   settings.get ← { platform, accountId, platformToken }  → { settings | null }
import { META_ID, UUID_SHAPE, USER_ID, db, rpc, reply, metaAccount } from './lib.ts';
import { VALUE_CONSENT_FROM, VALUE3_CONSENT_FROM, VALUE4_CONSENT_FROM } from './join.ts';
import { storeFor, storesOf, canManage, storeAccounts, accountsOfStores, roleIn, audit, LINK_PLATFORMS } from './stores.ts';
import { linkAccounts, setLinkLogin } from './connect.ts';

const SNAP_API = 'https://adsapi.snapchat.com/v1';
const SNAP_ID = new RegExp('^' + UUID_SHAPE + '$', 'i');   // نفس digest.ts — رقم حساب Snapchat معرّف UUID
const PLATFORM_TOKEN = /^[A-Za-z0-9._~+\/=|-]{20,4096}$/;
const CURRENCY = /^[A-Z]{3}$/;

// نفس حدود محرك الأداة (alerts.js SETTINGS_META — النسب ٠–١). المحرك نفسه بيتحقق تاني وقت الاستخدام (mergeSettings)
const SCALAR: Record<string, [number, number]> = {
  learningDays: [0, 30], minSpendShare: [0, 0.5], cprWarnMultiple: [1, 20],
  lowDeliveryRatio: [0.01, 1], spikeMultiple: [1.1, 20], frequencyHigh: [1, 50], accountSpikeMultiple: [1.1, 20],
  accountDropRatio: [0.01, 1], roasTarget: [0.1, 50]
};
const MAP_KEY = /^[A-Za-z0-9_.:-]{1,64}$/;
// أقصى عدد حدود في القائمة الواحدة (أنواع النتائج، أو الحملات). كان ٥٠٠ والزيادة بتتقطع في صمت؛ من ٣١ أكتوبر (مراجعة الإعدادات لكل
// مستخدم) «كل الحسابات» فيها حدود حملات كل الحسابات مع بعض، فالحد ٢٬٠٠٠، والزيادة بترفض الحفظ كله بسببها ('too many') بدل ما حدود
// تضيع من غير ما حد يعرف. نفس الرقم في المحرك (alerts.js costMap)
export const MAX_KEYS = 2000;
function cleanMap(v: unknown): Record<string, number> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, number> = {};
  Object.keys(v as Record<string, unknown>).slice(0, MAX_KEYS).forEach((k) => {
    const n = (v as Record<string, unknown>)[k];
    if (MAP_KEY.test(k) && typeof n === 'number' && isFinite(n) && n > 0 && n <= 1e9) out[k] = Math.round(n * 10000) / 10000;
  });
  return Object.keys(out).length ? out : null;
}
// المفاتيح المعروفة بس وأرقام جوه حدودها. حد الخسارة (roasBreakEven) اتشال ٨ نوفمبر ٢٠٢٦ — المحفوظ منه بيتشال مع أول حفظ
export function cleanAccountSettings(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const src = v as Record<string, unknown>, out: Record<string, unknown> = {};
  Object.keys(SCALAR).forEach((k) => {
    const n = src[k], [lo, hi] = SCALAR[k];
    if (typeof n === 'number' && isFinite(n) && n >= lo - 1e-9 && n <= hi + 1e-9) out[k] = Math.round(n * 10000) / 10000;
  });
  const mc = cleanMap(src.maxCost), cc = cleanMap(src.campaignMaxCost);
  if (mc) out.maxCost = mc;
  if (cc) out.campaignMaxCost = cc;
  // عملة أقصى تكلفة الأنواع (إعدادات المستخدم — بتتحوّل لعملة كل حساب). من غير الحد نفسه مالهاش لازمة
  if (mc && typeof src.maxCostCur === 'string' && CURRENCY.test(src.maxCostCur)) out.maxCostCur = src.maxCostCur;
  return out;
}
export const USER_PLATFORMS = ['meta', 'snapchat', 'google', 'tiktok'];
// مفتاح الحساب الإعلاني: «منصة:رقم الحساب» زي مصدر الأداة بالظبط (ui.js sourceOf). الرقم بشكل كل منصة (Meta act_…، Snapchat UUID،
// Google وTikTok أرقام) فبناخد أي رقم حساب معقول زي باقي الأفعال (digest.ts ACCOUNT_ID) — المفتاح مفتاح بحث وبس. لحد ٣٠٠ حساب للمستخدم
export const ACCT_KEY = /^(meta|snapchat|google|tiktok):[A-Za-z0-9_.-]{1,64}$/;
export const ACCT_MAX = 300;
function cleanAcctMap(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const out: Record<string, unknown> = {};
  Object.keys(v as Record<string, unknown>).slice(0, ACCT_MAX).forEach((k) => {
    if (!ACCT_KEY.test(k)) return;
    const one = cleanAccountSettings((v as Record<string, unknown>)[k]);
    if (one) out[k] = one;
  });
  return Object.keys(out).length ? out : null;
}
// إعدادات المستخدم: «كل الحسابات» دايماً موجودة (ولو فاضية = قيم البداية)، والمنصات المعروفة بس
export function cleanUserSettings(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const src = v as Record<string, unknown>;
  const all = src.all == null ? {} : cleanAccountSettings(src.all);
  if (!all) return null;
  const out: Record<string, unknown> = { all };
  const plat: Record<string, unknown> = {};
  const p = src.plat;
  if (p != null && (typeof p !== 'object' || Array.isArray(p))) return null;
  USER_PLATFORMS.forEach((k) => {
    const one = p ? cleanAccountSettings((p as Record<string, unknown>)[k]) : null;
    if (one) plat[k] = one;
  });
  if (Object.keys(plat).length) out.plat = plat;
  const acct = cleanAcctMap(src.acct);
  if (acct) out.acct = acct;
  if (src.asked === true) out.asked = true;
  const prefs = cleanPrefs(src.prefs);
  if (prefs) out.prefs = prefs;
  return out;
}
// تفضيلات المستخدم (من ٣١ أكتوبر — كانت على كل جهاز لوحده): currency = عملة الأرقام المجمّعة (null = من غير تفضيل)، valueAck = وافق على
// ملاحظة سجل لوحة «ما حققته مع الأداة». أي حاجة تانية بتتشال
export function cleanPrefs(v: unknown): Record<string, unknown> | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const src = v as Record<string, unknown>, out: Record<string, unknown> = {};
  if (src.currency === null || (typeof src.currency === 'string' && CURRENCY.test(src.currency))) out.currency = src.currency;
  if (src.valueAck === true) out.valueAck = true;
  // الموافقة على النسخة التانية من ملاحظة لوحة «ما حققته» (٢٦ نوفمبر ٢٠٢٦ — التسجيل اتوسّع: خسارة الإعلان اليومية والمبالغ على الخادم والسجل
  // طول عمر الحساب، فلازم موافقة جديدة قبل ما يبدأ — سياسة الخصوصية: «نوضّح التغيير قبل تفعيله»)
  if (src.valueAck2 === true) out.valueAck2 = true;
  // النسخة التالتة (١٢ ديسمبر ٢٠٢٦ — «ما حققته» على خادمنا: أرقام أيام إعلانات المشكلات وأسماؤها وسجل التعديلات وصلاحية القراءة اليومية): الموافقة على
  // سياسة الخصوصية المحدّثة (value.ts valueOn — Google محتاجاها)، وvalueSeen3 = ملاحظتها ظهرت له في Ads Center (التسجيل بيبدأ بعدها لـ Meta وSnapchat
  // من غير ضغط — قرار صاحب المنتج ٨ ديسمبر: «الغاء فكرة ان يضغطوا حسناً»)
  if (src.valueAck3 === true) out.valueAck3 = true;
  if (src.valueSeen3 === true) out.valueSeen3 = true;
  // النسخة الرابعة (١٣ ديسمبر ٢٠٢٦): الموافقة على سياسة الخصوصية اللي فيها القراءة اليومية لحسابات Google (value.ts valueOn بـ daily)
  if (src.valueAck4 === true) out.valueAck4 = true;
  // التسجيل كله واقف (valueOff: true — value.ts stopAll هو اللي بيحطها، لأنها بتمسح الصلاحيات معاها). من هنا الرجوع بس: الموافقة من اللوحة بتبعت
  // valueAck3 ومعاها valueOff: false
  if (src.valueOff === false) out.valueOff = false;
  return Object.keys(out).length ? out : null;
}
// قائمة حدود أكبر من المسموح (قبل التنظيف — التنظيف بيقطع)
function tooManyIn(set: unknown): boolean {
  if (!set || typeof set !== 'object') return false;
  return ['maxCost', 'campaignMaxCost'].some((k) => {
    const m = (set as Record<string, unknown>)[k];
    return !!m && typeof m === 'object' && Object.keys(m as Record<string, unknown>).length > MAX_KEYS;
  });
}

// طلب الحفظ (usettings.set) بالمجموعات اللي اتغيّرت بس (مراجعة الإعدادات لكل مستخدم ٣١ أكتوبر — الحفظ بالسجل كله كان بيمسح تعديل
// جهاز تاني). الدمج في قاعدة البيانات وهو مقفول (الترحيل 20261031100000_user_settings_apply.sql):
//   changes = { all?: {…}, meta?|snapchat?|google?|tiktok?: {…} | null }   مجموعة كاملة مكان القديمة، وnull = إلغاء تخصيص المنصة
//             acct?: { "<منصة>:<رقم الحساب>": {…} | null }   إعدادات حساب إعلاني كاملة مكان القديمة، وnull = مسحها (من ٨ نوفمبر ٢٠٢٦)
//   goals   = { roasTarget } بيتدمج في «كل الحسابات» (نافذة أول مرة — من غير ما تلمس باقي قيمها)
//   asked   = true (نافذة أول مرة اتعرضت)
//   base    = السجل كله لو المستخدم لسه مالوش سجل (نقل الإعدادات القديمة) — بيتجاهل لو السجل موجود
// أي جزء غلط = null (الطلب كله بيترفض — مبنحفظش نص طلب)، وقائمة أكبر من MAX_KEYS = 'too many'
export type UserWrite = { base: Record<string, unknown> | null; changes: Record<string, unknown>; goals: Record<string, unknown> | null; asked: boolean };
export function cleanUserWrite(body: any): UserWrite | 'too many' | null {
  if (!body || typeof body !== 'object') return null;
  const raw: unknown[] = [];
  let base: Record<string, unknown> | null = null;
  if (body.base != null) {
    base = cleanUserSettings(body.base);
    if (!base) return null;
    raw.push(body.base.all);
    if (body.base.plat && typeof body.base.plat === 'object') USER_PLATFORMS.forEach((k) => raw.push(body.base.plat[k]));
    if (body.base.acct && typeof body.base.acct === 'object') Object.keys(body.base.acct).forEach((k) => raw.push(body.base.acct[k]));
  }
  const changes: Record<string, unknown> = {};
  if (body.changes != null) {
    if (typeof body.changes !== 'object' || Array.isArray(body.changes)) return null;
    for (const k of Object.keys(body.changes)) {
      const v = body.changes[k];
      if (k === 'prefs') {
        const p = cleanPrefs(v);
        if (!p) return null;
        changes.prefs = p;
        continue;
      }
      if (k === 'acct') {
        if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
        const keys = Object.keys(v);
        if (keys.length > ACCT_MAX) return 'too many';
        const acct: Record<string, unknown> = {};
        for (const key of keys) {
          if (!ACCT_KEY.test(key)) return null;
          const one = (v as Record<string, unknown>)[key];
          if (one === null) { acct[key] = null; continue; }
          const clean = cleanAccountSettings(one);
          if (!clean) return null;
          raw.push(one);
          acct[key] = clean;
        }
        if (!keys.length) return null;
        changes.acct = acct;
        continue;
      }
      if (k !== 'all' && USER_PLATFORMS.indexOf(k) < 0) return null;
      if (v === null) {
        if (k === 'all') return null;   // «كل الحسابات» مبتتمسحش — بتتحفظ فاضية لو لازم
        changes[k] = null;
        continue;
      }
      const clean = cleanAccountSettings(v);
      if (!clean) return null;
      raw.push(v);
      changes[k] = clean;
    }
  }
  let goals: Record<string, unknown> | null = null;
  if (body.goals != null) {
    if (typeof body.goals !== 'object' || Array.isArray(body.goals)) return null;
    const g = cleanAccountSettings({ roasTarget: body.goals.roasTarget });
    if (!g || g.roasTarget == null) return null;
    goals = { roasTarget: g.roasTarget };
  }
  const asked = body.asked === true;
  if (!base && !Object.keys(changes).length && !goals && !asked) return null;
  if (raw.some(tooManyIn)) return 'too many';
  return { base, changes, goals, asked };
}

// نسخة الشروط اللي وافق عليها وهو بيطلب الانضمام (join.ts) — null = طلب مش موجود أو فشل القراءة
async function joinConsentVersion(email: string): Promise<string | null> {
  const r = await db('pilot_requests?email=eq.' + encodeURIComponent(email) + '&select=consent_version&limit=1', { method: 'GET' }).catch(() => null);
  const rows = r ? await r.json().catch(() => null) : null;
  const v = Array.isArray(rows) && rows[0] ? rows[0].consent_version : null;
  return typeof v === 'string' ? v : null;
}
// وافق على سجل لوحة «ما حققته» وهو بيطلب الانضمام؟
export async function joinConsented(email: string): Promise<boolean> {
  const v = await joinConsentVersion(email);
  return !!v && v >= VALUE_CONSENT_FROM;
}

// الشكل اللي الأداة بتشوفه زي ما هو (alerts.js settingsForAccount): { all, plat, acct } من إعدادات المتجر (المرحلة ١ — ٢٧ نوفمبر ٢٠٢٦:
// إعدادات التنبيهات للمتجر كله، فصاحب المتجر وفريقه بيشوفوا نفس التنبيهات)، و{ prefs, asked } من سجل المستخدم نفسه (حاجات شخصية)
// accounts = حسابات المتجر (store_accounts): الإعدادات لكل حساب بتطلع لحساباته بس — رقم حساب تاني اتحفظ قبل «حسابات المتجر» (متجر كان
// فيه حسابات كذا عميل) مبيوصلش لأعضائه
export function acctOfStore(acct: unknown, accounts: Record<string, string> | null): Record<string, unknown> | null {
  if (!acct || typeof acct !== 'object' || Array.isArray(acct)) return null;
  if (!accounts) return acct as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  Object.keys(acct as Record<string, unknown>).forEach((k) => {
    const p = k.split(':')[0];
    if (accounts[p] && k === p + ':' + accounts[p]) out[k] = (acct as Record<string, unknown>)[k];
  });
  return Object.keys(out).length ? out : null;
}
// كل مفاتيح التعديل لحسابات المتجر؟ (المسح null كمان — مفيش مسح لحساب مش بتاعه)
export function acctOfStoreOk(acct: Record<string, unknown>, accounts: Record<string, string>): boolean {
  return Object.keys(acct).every((k) => { const p = k.split(':')[0]; return !!accounts[p] && k === p + ':' + accounts[p]; });
}
export function settingsView(storeSet: unknown, userSet: unknown, accounts: Record<string, string> | null = null): Record<string, unknown> {
  const obj = (v: unknown) => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, any> : {};
  const s = obj(storeSet), u = obj(userSet);
  const out: Record<string, unknown> = { all: obj(s.all) };
  if (s.plat && typeof s.plat === 'object') out.plat = s.plat;
  const acct = acctOfStore(s.acct, accounts);
  if (acct) out.acct = acct;
  if (u.prefs && typeof u.prefs === 'object') out.prefs = u.prefs;
  if (u.asked === true) out.asked = true;
  return out;
}
// السجل الشخصي (٥ ديسمبر ٢٠٢٦ — «كل حساب بمتجره»): إعدادات الحسابات اللي مش تبع أي متجر من متاجر المستخدم بتتحفظ في سجله هو (user_settings)
// — نفس اللي البريد بيقراه لها (runner.ts userSettingsOf). نفس الشكل، بكل حساباته
export function personalView(userSet: unknown): Record<string, unknown> {
  return settingsView(userSet, userSet, null);
}
async function firstSettings(path: string): Promise<{ settings: unknown; updated_at?: string; used_at?: string } | null> {
  const r = await db(path, { method: 'GET' });
  const rows = await r.json().catch(() => null);
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}

// email = بريد الدخول (من الرمز الموقّع — handler.ts requireLogin)، للموافقة اللي في طلب الانضمام بس. body.store = المتجر اللي فاتحه (من غيره:
// أول متجر ليه — الصفحات القديمة مبتبعتهوش)؛ متجر مش عضو فيه = ٤٠٤ store
export async function handleUserSettings(action: string, body: any, userId: string, origin: string | null, email?: string): Promise<Response> {
  if (typeof userId !== 'string' || !USER_ID.test(userId)) return reply(401, { error: 'login', code: 'LOGIN' }, origin);
  const where = 'user_settings?user_id=eq.' + userId;
  const now = new Date().toISOString();
  const storeArg = body && body.store;
  if (action === 'usettings.get') {
    const store = await storeFor(userId, storeArg);
    if (storeArg != null && !store) return reply(404, { error: 'store' }, origin);
    const row = await firstSettings(where + '&select=settings,updated_at,used_at');
    // آخر استخدام (مدة الاحتفاظ — السجل بيتمسح بعد ١٢ شهر من غير فتح، purge_stale): مرة في اليوم بالكتير، وفشله مبيوقفش القراءة
    if (row && !(Date.parse(String(row.used_at)) > Date.now() - 86400000)) {
      await db(where, { method: 'PATCH', headers: { 'prefer': 'return=minimal' }, body: JSON.stringify({ used_at: now }) }).catch(() => null);
    }
    let userRec: any = row ? row.settings : null;
    // وافق على سجل لوحة «ما حققته» في نموذج الانضمام (٢٦ نوفمبر ٢٠٢٦): بتتحفظ في سجله مرة واحدة (طلب الانضمام نفسه بيتمسح بعد ١٢ شهر من آخر
    // تحديث له) فاللوحة بتبدأ له لوحدها من غير ملاحظتها. فشل الحفظ = الملاحظة بتظهر المرة دي بس، وضغطتها بتحفظ نفس الموافقة
    // ومن ١٢ ديسمبر ٢٠٢٦ النسخة التالتة (valueAck3 — VALUE3_CONSENT_FROM) بنفس الطريقة، ومعاها valueSeen3: اللي انضم بشروطها مبيشوفش ملاحظتها
    // (نص الموافقة نفسه بيشرح السجل). ومن ١٣ ديسمبر الرابعة (valueAck4 — VALUE4_CONSENT_FROM): القراءة اليومية لحسابات Google
    const prefs = userRec && typeof userRec === 'object' ? userRec.prefs : null;
    const has2 = !!(prefs && prefs.valueAck2 === true), has3 = !!(prefs && prefs.valueAck3 === true), seen3 = !!(prefs && prefs.valueSeen3 === true);
    const has4 = !!(prefs && prefs.valueAck4 === true);
    const ver = typeof email === 'string' && email && !(has2 && has3 && seen3 && has4) ? await joinConsentVersion(email) : null;
    const add: Record<string, true> = {};
    if (ver && ver >= VALUE_CONSENT_FROM && !has2) add.valueAck2 = true;
    if (ver && ver >= VALUE3_CONSENT_FROM && !has3) add.valueAck3 = true;
    if (ver && ver >= VALUE3_CONSENT_FROM && !seen3) add.valueSeen3 = true;
    if (ver && ver >= VALUE4_CONSENT_FROM && !has4) add.valueAck4 = true;
    if (Object.keys(add).length) {
      const merged = await rpc('user_settings_apply', { p_user: userId, p_base: null, p_changes: { prefs: add }, p_goals: null, p_asked: false })
        .catch(() => null);
      if (merged && typeof merged === 'object' && !Array.isArray(merged)) userRec = merged;
    }
    const srow = store ? await firstSettings('store_settings?store_id=eq.' + store.id + '&select=settings,updated_at') : null;
    const accounts = store ? await storeAccounts(store.id) : null;
    // «كل حساب بمتجره» (قرار صاحب المنتج ٥ ديسمبر ٢٠٢٦): المنتقي بيعرض كل الحسابات، فالحساب اللي اختاره متجر تاني من متاجر المستخدم بيتحكم
    // بإعدادات متجره، واللي مش تبع أي متجر منهم بسجله الشخصي — فالأداة بتاخد الاتنين مع المتجر المفتوح في نفس الطلب
    const others: { store: { id: string; role: string; accounts: Record<string, string> }; settings: Record<string, unknown> }[] = [];
    const rest = (await storesOf(userId)).filter((s) => !store || s.id !== store.id);
    if (rest.length) {
      const ids = rest.map((s) => s.id), accs = await accountsOfStores(ids);
      const r2 = await db('store_settings?store_id=in.(' + ids.join(',') + ')&select=store_id,settings', { method: 'GET' });
      const found = await r2.json().catch(() => null), byId: Record<string, unknown> = {};
      (Array.isArray(found) ? found : []).forEach((x: any) => { if (x && typeof x.store_id === 'string') byId[x.store_id] = x.settings; });
      rest.forEach((s) => { others.push({ store: { id: s.id, role: s.role, accounts: accs[s.id] || {} }, settings: settingsView(byId[s.id], userRec, accs[s.id] || {}) }); });
    }
    return reply(200, { settings: settingsView(srow ? srow.settings : null, userRec, accounts), updatedAt: srow ? srow.updated_at : (row ? row.updated_at : null),
      store: store ? { id: store.id, role: store.role, accounts } : null, others, personal: personalView(userRec) }, origin);
  }
  if (action === 'usettings.set') {
    let req = body;
    // صفحة اتفتحت قبل ٣١ أكتوبر بتبعت السجل كله (settings): بيتحفظ كتعديل لـ«كل الحسابات» وللمنصات اللي فيه — من غير ما يشيل
    // تخصيص منصة مش فيه (اتعمل من جهاز تاني). بعد ما الصفحات القديمة تتحدّث يتشال
    if (body && body.settings != null && body.changes == null && body.base == null && body.goals == null) {
      const s = body.settings, changes: Record<string, unknown> = {};
      if (s && typeof s === 'object' && !Array.isArray(s)) {
        if (s.all != null) changes.all = s.all;
        if (s.plat && typeof s.plat === 'object') Object.keys(s.plat).forEach((k) => { if (USER_PLATFORMS.indexOf(k) > -1) changes[k] = s.plat[k]; });
      }
      req = { changes, asked: s && s.asked === true };
    }
    const w = cleanUserWrite(req);
    if (w === 'too many') return reply(400, { error: 'too many' }, origin);
    if (!w) return reply(400, { error: 'settings' }, origin);
    // السجل الشخصي (٥ ديسمبر ٢٠٢٦): حساب مش تبع أي متجر من متاجر المستخدم — كله في سجله هو، من غير دور ولا متجر. النقل القديم (base)
    // للمتجر بس
    if (body && body.personal === true) {
      if (storeArg != null) return reply(400, { error: 'store' }, origin);
      const rec = await rpc('user_settings_apply', { p_user: userId, p_base: null, p_changes: w.changes, p_goals: w.goals, p_asked: w.asked });
      return reply(200, { ok: true, settings: personalView(rec), store: null, personal: true }, origin);
    }
    // التفضيلات و«شاف نافذة أول مرة» لسجل المستخدم؛ وكل الباقي (الإعدادات لكل حساب، و«كل الحسابات»، والعائد المستهدف، والنقل) للمتجر —
    // للمالك والمدير بس (المشاهد بيشوف من غير ما يغيّر)
    const storeChanges: Record<string, unknown> = { ...w.changes };
    delete storeChanges.prefs;
    const toStore = Object.keys(storeChanges).length > 0 || !!w.goals || !!w.base;
    const store = await storeFor(userId, storeArg);
    if ((toStore || storeArg != null) && !store) return reply(404, { error: 'store' }, origin);
    if (toStore && !canManage(store!.role)) return reply(403, { error: 'role' }, origin);
    // الإعدادات لكل حساب: لحسابات المتجر بس («مثل ثندر» — حساب واحد لكل منصة). حساب تاني = ٤٠٩ account (عضو فاتح حساب متجر تاني جوّه المتجر
    // ده)، والنقل القديم (base) بيتفلتر عليها
    const accounts = store ? await storeAccounts(store.id) : null;
    if (accounts && w.changes.acct && !acctOfStoreOk(w.changes.acct as Record<string, unknown>, accounts)) return reply(409, { error: 'account' }, origin);
    if (accounts && w.base && w.base.acct) {
      const kept = acctOfStore(w.base.acct, accounts);
      if (kept) w.base.acct = kept; else delete w.base.acct;
    }
    let userRec: unknown = null, storeRec: unknown = null;
    if (w.changes.prefs || w.asked) {
      userRec = await rpc('user_settings_apply', { p_user: userId, p_base: null, p_changes: w.changes.prefs ? { prefs: w.changes.prefs } : {}, p_goals: null, p_asked: w.asked });
    } else {
      const u = await firstSettings(where + '&select=settings');
      userRec = u ? u.settings : null;
    }
    if (toStore) storeRec = await rpc('store_settings_apply', { p_store: store!.id, p_base: w.base, p_changes: storeChanges, p_goals: w.goals });
    else if (store) { const s = await firstSettings('store_settings?store_id=eq.' + store.id + '&select=settings'); storeRec = s ? s.settings : null; }
    return reply(200, { ok: true, settings: settingsView(storeRec, userRec, accounts), store: store ? { id: store.id, role: store.role, accounts } : null }, origin);
  }
  return reply(400, { error: 'action' }, origin);
}

// صاحب المفتاح شايف حساب Snapchat ده؟ (نفس طلب Cloudflare — api/snapchat-ads-fetch.js)
export async function snapAccount(token: string, id: string): Promise<boolean> {
  const r = await fetch(SNAP_API + '/adaccounts/' + encodeURIComponent(id), { headers: { 'Authorization': 'Bearer ' + token } }).catch(() => null);
  if (!r || !r.ok) return false;
  const j = await r.json().catch(() => null);
  const acc = j && j.adaccounts && j.adaccounts[0] && j.adaccounts[0].adaccount;
  return !!acc && String(acc.id) === id;
}

// رقم حساب Google Ads (١٠ أرقام من غير شرطات — نفس اللي الأداة بتبعته)، ومعرّف عميل OAuth بتاع الأداة (عام — نفسه في js/google.js):
// الرمز لازم يكون صادر له وبصلاحية Google Ads، زي api/_verify.js في Cloudflare
const GOOGLE_ID = /^\d{10}$/;
const GOOGLE_CLIENT_ID = '755601072390-jvljtdc8799o59fjffvtq43p70765jqn.apps.googleusercontent.com';
const GOOGLE_ADS_API = 'https://googleads.googleapis.com/v24';
// صاحب الرمز شايف حساب Google ده؟ (لوحة «ما حققته مع الأداة» — Google دخل السجل ٢٦ نوفمبر ٢٠٢٦). الحساب تحت حساب مدير (MCC) محتاج
// رقم المدير في الهيدر، زي api/_google.js
export async function googleAccount(token: string, id: string, loginId: string | null): Promise<boolean> {
  const t = await fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + encodeURIComponent(token)).catch(() => null);
  const info = t && t.ok ? await t.json().catch(() => null) : null;
  if (!info || (info.azp !== GOOGLE_CLIENT_ID && info.aud !== GOOGLE_CLIENT_ID) || String(info.scope || '').indexOf('adwords') < 0) return false;
  const headers: Record<string, string> = { 'Authorization': 'Bearer ' + token, 'Content-Type': 'application/json' };
  if (loginId) headers['login-customer-id'] = loginId;
  const r = await fetch(GOOGLE_ADS_API + '/customers/' + id + '/googleAds:search', {
    method: 'POST', headers, body: JSON.stringify({ query: 'SELECT customer.id FROM customer LIMIT 1' })
  }).catch(() => null);
  if (!r || !r.ok) return false;
  const j = await r.json().catch(() => null);
  const row = j && Array.isArray(j.results) ? j.results[0] : null;
  return !!row && String(row.customer && row.customer.id) === id;
}

// المنصة والحساب بعد ما المنصة نفسها تأكد إن صاحب المفتاح شايف الحساب — أو رد الرفض. الإعدادات هنا وسجل المشكلات (episodes.ts)
export async function verifyAccount(body: any, origin: string | null): Promise<{ platform: 'meta' | 'snapchat' | 'google'; id: string } | Response> {
  const platform = body && body.platform, id = body && body.accountId, token = body && body.platformToken;
  if (platform !== 'meta' && platform !== 'snapchat' && platform !== 'google') return reply(400, { error: 'platform' }, origin);
  const shape = platform === 'meta' ? META_ID : (platform === 'snapchat' ? SNAP_ID : GOOGLE_ID);
  if (typeof id !== 'string' || !shape.test(id)) return reply(400, { error: 'account' }, origin);
  if (typeof token !== 'string' || !PLATFORM_TOKEN.test(token)) return reply(400, { error: 'token' }, origin);
  const login = body && body.loginCustomerId;
  if (platform === 'google' && login != null && !(typeof login === 'string' && GOOGLE_ID.test(login))) return reply(400, { error: 'account' }, origin);
  const ok = platform === 'meta' ? !!(await metaAccount(token, id))
    : (platform === 'snapchat' ? await snapAccount(token, id) : await googleAccount(token, id, login || null));
  if (!ok) return reply(403, { error: 'not verified' }, origin);
  return { platform, id };
}

// الإعدادات بتتبع الحساب لما المالك يغيّر حساب المتجر (٥ ديسمبر ٢٠٢٦ — «كل حساب بمتجره»): الحساب الجديد كان بيتحكم بسجل المالك الشخصي،
// فلو المتجر مالوش سجل له بياخد نسخة منه؛ والقديم بيرجع لسجل المالك الشخصي، فلو مالوش سجل هناك بياخد نسخة من المتجر — عشان الأحكام
// (والبريد — runner.ts userSettingsOf) متتغيّرش في صمت مع التبديل. اللي له سجل في المكان التاني بيفضل زي ما هو
function acctMap(v: unknown): Record<string, unknown> {
  const a = v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, any>).acct : null;
  return a && typeof a === 'object' && !Array.isArray(a) ? a as Record<string, unknown> : {};
}
export async function carrySettings(store: string, userId: string, platform: string, id: string, old: string | null): Promise<void> {
  const s = await firstSettings('store_settings?store_id=eq.' + store + '&select=settings');
  const u = await firstSettings('user_settings?user_id=eq.' + userId + '&select=settings');
  const sAcct = acctMap(s && s.settings), uAcct = acctMap(u && u.settings);
  const key = platform + ':' + id, oldKey = old ? platform + ':' + old : null;
  if (!sAcct[key] && uAcct[key]) await rpc('store_settings_apply', { p_store: store, p_base: null, p_changes: { acct: { [key]: uAcct[key] } }, p_goals: null });
  if (oldKey && sAcct[oldKey] && !uAcct[oldKey]) {
    await rpc('user_settings_apply', { p_user: userId, p_base: null, p_changes: { acct: { [oldKey]: sAcct[oldKey] } }, p_goals: null, p_asked: false });
  }
}

// حساب المتجر في المنصة (store.account — قرار صاحب المنتج ٢٨ نوفمبر ٢٠٢٦، «مثل ثندر»): واحد لكل منصة، المالك بس اللي بيختاره ويغيّره
// («اليس من المفترض المالك فقط؟»). الإثبات من المنصة نفسها زي settings.get: صاحب المفتاح شايف الحساب، فمحدش يحط حساب ملوش صلاحية عليه.
// التغيير بيبدّل القديم وبيتسجّل في سجل تغييرات الفريق بالمنصة بس (من غير رقم الحساب)؛ ونفس الحساب تاني = مفيش تغيير ولا سطر في السجل
export async function handleStoreAccount(body: any, userId: string, origin: string | null): Promise<Response> {
  if (typeof userId !== 'string' || !USER_ID.test(userId)) return reply(401, { error: 'login', code: 'LOGIN' }, origin);
  const store = body && body.store;
  const role = await roleIn(userId, store);
  if (!role) return reply(404, { error: 'store' }, origin);
  if (role !== 'owner') return reply(403, { error: 'role' }, origin);
  // الإثبات: بمفتاح المالك الشخصي في المنصة (زي قبل)، أو — من غير مفتاح والمتجر مربوط في المنصة (connect.ts — المرحلة ٢) — بحسابات ربط
  // المتجر نفسه: الحساب لازم يكون منها
  let acc: { platform: string; id: string };
  if (body.platformToken == null && LINK_PLATFORMS.indexOf(body.platform) > -1) {
    const list = await linkAccounts(store, body.platform);
    if (!list) return reply(404, { error: 'connection' }, origin);
    const id = typeof body.accountId === 'string' ? body.accountId : '';
    const hit = list.filter((x) => x.id === id || (body.platform === 'snapchat' && x.id.toLowerCase() === id.toLowerCase()))[0];
    if (!hit) return reply(403, { error: 'not verified' }, origin);
    acc = { platform: body.platform, id: hit.id };
  } else {
    const v = await verifyAccount(body, origin);
    if (v instanceof Response) return v;
    acc = v;
  }
  const accounts = await storeAccounts(store);
  if (accounts[acc.platform] !== acc.id) {
    const old = accounts[acc.platform] || null;
    await db('store_accounts?on_conflict=store_id,platform', { method: 'POST', headers: { 'prefer': 'resolution=merge-duplicates,return=minimal' },
      body: JSON.stringify({ store_id: store, platform: acc.platform, account_id: acc.id, chosen_by: userId, chosen_at: new Date().toISOString() }) });
    await audit(store, userId, 'account', acc.platform);
    accounts[acc.platform] = acc.id;
    await carrySettings(store, userId, acc.platform, acc.id, old).catch((e) => console.error('carry settings failed', String((e as Error).message || e).slice(0, 160)));
    // Google والمتجر مربوط: رقم المدير (MCC) اللي الربط بيوصل منه لحساب المتجر الجديد
    if (acc.platform === 'google') {
      const list = await linkAccounts(store, 'google');
      if (list) { const hit = list.filter((x) => x.id === acc.id)[0]; await setLinkLogin(store, hit ? hit.loginCustomerId || null : null); }
    }
  }
  return reply(200, { ok: true, accounts }, origin);
}

// سجل الحساب القديم: قراءة بس (النقل لإعدادات المستخدم). الحفظ اتشال — إعدادات المستخدم هي المصدر من التحديث ده
export async function handleSettings(action: string, body: any, origin: string | null): Promise<Response> {
  if (action !== 'settings.get') return reply(400, { error: 'action' }, origin);
  const acc = await verifyAccount(body, origin);
  if (acc instanceof Response) return acc;
  const r = await db('account_settings?platform=eq.' + acc.platform + '&account_id=eq.' + encodeURIComponent(acc.id) + '&select=settings,updated_at', { method: 'GET' });
  const rows = await r.json().catch(() => null);
  const row = Array.isArray(rows) && rows[0] ? rows[0] : null;
  return reply(200, { settings: row ? row.settings : null, updatedAt: row ? row.updated_at : null }, origin);
}
