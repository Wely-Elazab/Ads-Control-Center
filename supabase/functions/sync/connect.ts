// ربط المتجر لـ Google وSnapchat (المرحلة ٢ — قرارات صاحب المنتج ٢٧–٢٨ نوفمبر ٢٠٢٦: المالك بس اللي بيربط، والفريق كله بيقرا عن طريق
// خادمنا). التصميم: Live/audit/2026-11-27-team-design.md (القسم ١١).
// المالك بيربط المتجر مرة لكل منصة بشاشة موافقة المنصة نفسها (مفتاح تجديد خاص بالمتجر — مش نسخة مفتاحه على جهازه، عشان لو المنصة
// بدّلت المفتاح مع التجديد ميبوّظوش بعض): Cloudflare (Live/api/store-fetch.js) بيبدّل الكود ويرجّع نسخة مقفولة مربوطة بالمتجر، وبنشفّرها
// تاني هنا (TOKEN_ENC_KEY — digest.ts seal) ونحفظها في store_connections. أي عضو بيقرا أرقام حساب المتجر بـ store.fetch: بنتأكد من
// دوره (roleIn) وإن الطلب لحساب المتجر بس، ونبعت النسخة لـ Cloudflare يفتحها ويجدد وينفّذ نفس دالة الأداة. مفتاح المنصة عمره ما بيوصل
// لمتصفح عضو (صلاحية Google Ads بتسمح بالتعديل).
//   store.connect        ← { store, platform, code, redirectUri, codeVerifier? } → { ok, accounts }   المالك بس
//   store.disconnect     ← { store, platform }                                                       المالك بس
//   store.link.accounts  ← { store, platform } → { accounts }   المالك بس: حسابات ربط المتجر عشان يختار منها حساب المتجر
//   store.fetch          ← { store, platform, endpoint, params } → { status, data }   أي عضو: حساب المتجر بس
// مفتاح الجلسة (ساعة) بيتحفظ مشفّر كاش، فمعظم الطلبات من غير تجديد. والتجديد بقفل (refreshing_until + version): Snapchat ممكن تبدّل مفتاح
// التجديد مع كل تجديد، فتجديدين مع بعض كان واحد منهم هيبوّظ التاني — اللي بعد القفل بيستنى ويقرا الكاش الجديد.
// الموافقة على المنصة شخصية: الربط شغّال طول ما اللي ربطه هو مالك المتجر دلوقتي (connOf). نقل الملكية بيمسحه (stores.ts)، وحذف حسابه
// بيمسحه (references auth.users)، والمسح اليومي بيمسح أي ربط فضل من مالك قديم (purge_store_data).
//
// مخاطرة متبقية (موثّقة في التصميم): أفعال Snapchat اللي بتجيب كائن برقمه (سجل التعديلات، والصور، والمنتجات، والمعاينات) مبتاخدش رقم
// الحساب، فمنقدرش نربطها بحساب المتجر. اللي يجيب بيها كائن من حساب تاني عند اللي ربط المتجر (المالك نفسه) لازم يعرف رقمه بالظبط — والأداة
// عمرها ما بتعرضه. Google كل أفعاله بحساب واحد (customerId) فمحمي بالكامل
//
// Meta (المرحلة ٣ — ٢٩ نوفمبر ٢٠٢٦، metastore.ts): Facebook Login for Business بإعداد المتجر — مفتاح «مستخدم نظام» للحسابات اللي المالك
// اختارها في شاشة Meta بس (قراءة بس، ٦٠ يوم بتتجدد). مفيش Cloudflare: سر تطبيق Meta هنا أصلاً (زي الملخص بالبريد)، فالخادم بيبدّل الكود
// ويطلب Graph بنفسه. store.connect لـ Meta ← { store, platform: 'meta', code, redirectUri }، وstore.fetch ← endpoint 'meta-graph' وparams
// { path, query } أو دفعة { path: '/', method: 'POST', ids, fields }. والمفتاح بيتمسح من أي رد (روابط الصفحة التالية فيها المفتاح)
import { USER_ID, SITE, db, rpc, reply } from './lib.ts';
import { seal, unseal, setStoreLinks } from './digest.ts';
import { roleIn, storeAccounts, audit, LINK_PLATFORMS } from './stores.ts';
import { META_REFRESH_MS, metaAccounts, metaBatch, metaDead, metaExchange, metaGraph, metaPath, metaQuery, metaRefresh, metaRevoke, onlyStoreMetaAccount } from './metastore.ts';
const ENDPOINTS: Record<string, string[]> = { google: ['google-ads-fetch', 'google-diagnosis', 'google-list-accounts'], snapchat: ['snapchat-ads-fetch'], meta: ['meta-graph'] };
const SNAP_ACTIONS = ['accounts', 'ads', 'changes', 'daily', 'thumbs', 'products', 'preview', 'diagnosis'];
// أفعال Snapchat بحساب: رقم الحساب لازم يكون حساب المتجر
const SNAP_BY_ACCOUNT = ['ads', 'daily', 'diagnosis'];
const PARAMS_MAX = 16000, LOCK_MS = 30000, WAIT_MS = 700, WAIT_TRIES = 6, MARGIN_MS = 2 * 60000, TOUCH_MS = 3600000;
const STORE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const GET = { method: 'GET' };
const PATCH = (body: unknown, back = false) => ({ method: 'PATCH', headers: { 'prefer': back ? 'return=representation' : 'return=minimal' }, body: JSON.stringify(body) });
let sleepFn = (ms: number) => new Promise((ok) => setTimeout(ok, ms));
export function setSleepForTests(f: (ms: number) => Promise<unknown>) { sleepFn = f as (ms: number) => Promise<unknown>; }

// مفتاح المُشغّل من Vault (runner_key_get — للخادم بس): نفس إثبات الملخص بالبريد عند Cloudflare (x-runner-key)
let keyP: Promise<string> | null = null;
function runnerKey(): Promise<string> {
  if (!keyP) {
    keyP = rpc('runner_key_get', {}).then((k: unknown) => {
      if (typeof k !== 'string' || k.length < 32) throw new Error('runner key');
      return k;
    }).catch((e: unknown) => { keyP = null; throw e; });
  }
  return keyP;
}
export function resetConnectForTests() { keyP = null; }
async function worker(body: Record<string, unknown>): Promise<{ status: number; body: any }> {
  const r = await fetch(SITE + '/api/store-fetch', {
    method: 'POST', headers: { 'content-type': 'application/json', 'x-runner-key': await runnerKey() }, body: JSON.stringify(body)
  });
  return { status: r.status, body: await r.json().catch(() => null) };
}
const NO_REPLY = { status: 0, body: null as any };
// التشفير التاني مربوط بالمتجر والمنصة ونوع القيمة: النص المشفّر مينفعش يتفك لو اتنقل لمتجر تاني أو لعمود تاني
export function linkAad(store: string, platform: string, kind: 'sealed' | 'access'): string { return 'store-link:' + kind + ':' + platform + ':' + store; }
// الربط بس لو اللي ربطه لسه مالك المتجر — ربط مالك قديم (لو مسحه وقت النقل اتأخر) كأنه مش موجود. المُشغّل كمان (ملخص البريد — المرحلة ٤)
export async function connOf(store: string, platform: string): Promise<any | null> {
  const r = await db('store_connections?store_id=eq.' + store + '&platform=eq.' + platform + '&select=*,stores(owner_id)', GET);
  const j = await r.json().catch(() => null);
  const row = Array.isArray(j) && j[0] ? j[0] : null;
  return row && row.stores && typeof row.connected_by === 'string' && row.connected_by === row.stores.owner_id ? row : null;
}
const iso = (t: number) => new Date(t).toISOString();
const where = (store: string, platform: string, version?: number) =>
  'store_connections?store_id=eq.' + store + '&platform=eq.' + platform + (version != null ? '&version=eq.' + version : '');
// الربط اللي المنصة شالته بيتمسح — بإصداره: لو المالك ربط تاني في نفس اللحظة، الربط الجديد مبيتمسحش
export async function dropLink(store: string, platform: string, version: number): Promise<void> {
  await db(where(store, platform, version), { method: 'DELETE', headers: { 'prefer': 'return=minimal' } }).catch(() => null);
}

// ---------- Meta: المفتاح نفسه محفوظ مشفّر (مفيش مفتاح تجديد ولا كاش)، وبيتجدد لما يفضل أقل من ٣٠ يوم ----------
export async function metaToken(store: string, conn: any): Promise<string | 'reconnect'> {
  let token: string;
  try { token = await unseal(conn.sealed_ct, conn.sealed_iv, linkAad(store, 'meta', 'sealed')); } catch (_) { return 'reconnect'; }
  const exp = Date.parse(conn.access_exp), v = Number(conn.version);
  // انتهى (محدش فتح المتجر ٦٠ يوم والمسح اليومي لسه مجاش): Meta مبتجددش مفتاح منتهي، فالمالك يربط تاني
  if (!(exp > Date.now())) { await dropLink(store, 'meta', v); return 'reconnect'; }
  if (exp - Date.now() >= META_REFRESH_MS) return token;
  const fresh = await metaRefresh(token);
  if (fresh === 'dead') { await dropLink(store, 'meta', v); return 'reconnect'; }
  if (!fresh) return token;   // عطل مؤقت: القديم لسه شغّال لحد آخر مدته، والطلب الجاي يحاول تاني
  const s = await seal(fresh.token, linkAad(store, 'meta', 'sealed'));
  const now = Date.now();
  await db(where(store, 'meta', v), PATCH({ sealed_ct: s.ct, sealed_iv: s.iv, access_exp: iso(now + fresh.expiresIn * 1000), version: v + 1, used_at: iso(now) })).catch(() => null);
  return fresh.token;
}
// القراءة بربط Meta: نفس مسار الأداة وباراميتراتها — مسارات الحساب لحساب المتجر بس، وقائمة الحسابات بحساب المتجر بس (حتى في الخطأ:
// الرسالة والرمز بس)، والدفعة بيبنيها الخادم (metaBatch)
async function metaFetch(store: string, conn: any, acct: string, p: any, origin: string | null): Promise<Response> {
  let path = '/', query: Record<string, string> = {}, batch: ReturnType<typeof metaBatch> = null, accountsList = false;
  if (p.method === 'POST') {
    if (p.path !== '/' || !(batch = metaBatch(p.ids, p.fields))) return reply(400, { error: 'request' }, origin);
  } else {
    if (p.method !== undefined && p.method !== 'GET') return reply(400, { error: 'request' }, origin);
    const mp = metaPath(p.path, acct);
    if (mp === 'account') return reply(409, { error: 'account' }, origin);
    const q = metaQuery(p.query);
    if (!mp || !q) return reply(400, { error: 'request' }, origin);
    path = p.path; query = q; accountsList = mp.kind === 'accounts';
  }
  const token = await metaToken(store, conn);
  if (token === 'reconnect') return reply(409, { error: 'reconnect' }, origin);
  const res = await metaGraph(token, path, query, batch);
  if (!res) return reply(502, { error: 'upstream' }, origin);
  if (metaDead(res.data)) { await dropLink(store, 'meta', Number(conn.version)); return reply(409, { error: 'reconnect' }, origin); }
  await touch(store, 'meta', conn);
  let data = res.data;
  if (accountsList) {
    const e: any = res.status === 200 ? null : (res.data && (res.data as any).error) || {};
    data = e ? { error: { message: typeof e.message === 'string' ? e.message : null, code: typeof e.code === 'number' ? e.code : null } } : onlyStoreMetaAccount(res.data, acct);
  }
  return reply(200, { status: res.status, data }, origin);
}

// ---------- القراءة بربط المتجر: الكاش، وإلا التجديد بقفل ----------
type LinkOut = { status: number; data: unknown } | { error: string; http: number };
async function cachedAccess(store: string, platform: string, c: any): Promise<string | null> {
  if (!c || !c.access_ct || !c.access_iv || !(Date.parse(c.access_exp) > Date.now() + MARGIN_MS)) return null;
  try { return await unseal(c.access_ct, c.access_iv, linkAad(store, platform, 'access')); } catch (_) { return null; }
}
// «آخر استخدام» للربط (المسح اليومي بيمسح ربط عدّى عليه ٦٠ يوم من غير استخدام) — مرة في الساعة بالكتير. المُشغّل كمان: الملخص استخدام
export async function touch(store: string, platform: string, c: any): Promise<void> {
  if (Date.parse(c.used_at) > Date.now() - TOUCH_MS) return;
  await db(where(store, platform), PATCH({ used_at: iso(Date.now()) })).catch(() => null);
}
async function lock(store: string, platform: string, version: number): Promise<boolean> {
  const now = Date.now();
  const r = await db(where(store, platform, version) + '&or=(refreshing_until.is.null,refreshing_until.lt.' + encodeURIComponent(iso(now)) + ')',
    PATCH({ refreshing_until: iso(now + LOCK_MS) }, true)).catch(() => null);
  const rows = r ? await r.json().catch(() => null) : null;
  return Array.isArray(rows) && rows.length === 1;
}
async function unlock(store: string, platform: string, version: number): Promise<void> {
  await db(where(store, platform, version), PATCH({ refreshing_until: null })).catch(() => null);
}
async function viaCache(base: Record<string, unknown>, store: string, platform: string, c: any): Promise<LinkOut | null> {
  const access = await cachedAccess(store, platform, c);
  if (!access) return null;
  const w = await worker({ ...base, access }).catch(() => NO_REPLY);
  if (w.status === 200 && w.body && w.body.code === 'ACCESS') return null;          // الكاش خلص قبل وقته: تجديد
  if (w.status !== 200 || !w.body) return { error: 'upstream', http: 502 };
  await touch(store, platform, c);
  return { status: Number(w.body.status) || 502, data: w.body.data };
}
export async function linkCall(store: string, platform: string, conn: any, endpoint: string, params: Record<string, unknown>): Promise<LinkOut> {
  const base = { op: 'fetch', platform, store, endpoint, params };
  const fast = await viaCache(base, store, platform, conn);
  if (fast) return fast;
  let cur = conn;
  for (let i = 0; !(await lock(store, platform, Number(cur.version))); i++) {
    // جهاز تاني بيجدد دلوقتي: نستنى ونقرا الكاش الجديد اللي هيحفظه
    if (i >= WAIT_TRIES) return { error: 'busy', http: 503 };
    await sleepFn(WAIT_MS);
    const fresh = await connOf(store, platform);
    if (!fresh) return { error: 'connection', http: 404 };
    if (Number(fresh.version) !== Number(cur.version)) {
      const again = await viaCache(base, store, platform, fresh);
      if (again) return again;
    }
    cur = fresh;
  }
  const v = Number(cur.version);
  let sealed: string;
  try { sealed = await unseal(cur.sealed_ct, cur.sealed_iv, linkAad(store, platform, 'sealed')); } catch (_) {
    await unlock(store, platform, v);
    return { error: 'reconnect', http: 409 };
  }
  // الشبكة وقعت والقفل ماسك: بيتفك تحت (upstream) — من غير ما الفريق يستنى ٣٠ ثانية «مشغول»
  const w = await worker({ ...base, sealed }).catch(() => NO_REPLY);
  // المنصة شالت الصلاحية، أو الربط عدّى عليه ٦٠ يوم من غير استخدام: الربط بيتشال والمالك يربط تاني
  if (w.body && w.body.code === 'AUTH') {
    await db(where(store, platform, v), { method: 'DELETE', headers: { 'prefer': 'return=minimal' } }).catch(() => null);
    return { error: 'reconnect', http: 409 };
  }
  if (w.status !== 200 || !w.body || typeof w.body.sealed !== 'string' || typeof w.body.access !== 'string') {
    await unlock(store, platform, v);
    return { error: 'upstream', http: 502 };
  }
  const s = await seal(w.body.sealed, linkAad(store, platform, 'sealed'));
  const a = await seal(w.body.access, linkAad(store, platform, 'access'));
  const now = Date.now();
  await db(where(store, platform, v), PATCH({
    sealed_ct: s.ct, sealed_iv: s.iv, access_ct: a.ct, access_iv: a.iv, access_exp: iso(now + (Number(w.body.expiresIn) || 3600) * 1000),
    refreshing_until: null, version: v + 1, used_at: iso(now)
  })).catch(() => null);
  return { status: Number(w.body.status) || 502, data: w.body.data };
}

// قائمة الحسابات بتاعة ربط المتجر (للمالك يختار منها): { id, name, loginCustomerId?, currency?, timeZone? } — أو null لو القراءة فشلت
export async function linkAccounts(store: string, platform: string): Promise<{ id: string; name: string; loginCustomerId?: string | null }[] | null> {
  const conn = await connOf(store, platform);
  if (!conn) return null;
  // Meta: الحسابات اللي المالك اختارها في شاشة Meta نفسها
  if (platform === 'meta') {
    const token = await metaToken(store, conn);
    return token === 'reconnect' ? null : await metaAccounts(token);
  }
  const out = await linkCall(store, platform, conn, platform === 'google' ? 'google-list-accounts' : 'snapchat-ads-fetch',
    platform === 'google' ? {} : { action: 'accounts' });
  if ('error' in out || out.status !== 200) return null;
  const d: any = out.data;
  if (platform === 'google') {
    return (Array.isArray(d && d.accounts) ? d.accounts : []).filter((x: any) => x && typeof x.id === 'string')
      .map((x: any) => ({ id: x.id, name: String(x.name || x.id), loginCustomerId: x.loginCustomerId || null }));
  }
  const list: { id: string; name: string }[] = [];
  (Array.isArray(d && d.organizations) ? d.organizations : []).forEach((o: any) => {
    const org = (o && o.organization) || o;
    (Array.isArray(org && org.ad_accounts) ? org.ad_accounts : []).forEach((aa: any) => {
      const acc = (aa && aa.ad_account) || aa;
      if (acc && typeof acc.id === 'string') list.push({ id: acc.id, name: String(acc.name || acc.id) });
    });
  });
  return list;
}
// قائمة الحسابات اللي الفريق بيشوفها بربط المتجر: حساب المتجر بس — باقي حسابات اللي ربط المتجر عمرها ما بتطلع. ولو القراءة فشلت: الرسالة
// والرمز بس (خطأ Google لما كل الحسابات تفشل فيه أرقام حسابات اللي ربط المتجر — errors وinactive)
export function onlyStoreAccount(platform: string, data: any, acct: string, ok = true): unknown {
  if (!ok) return { error: data && typeof data.error === 'string' ? data.error : null, code: data && typeof data.code === 'string' ? data.code : null };
  if (platform === 'google') {
    const accounts = (Array.isArray(data && data.accounts) ? data.accounts : []).filter((x: any) => x && String(x.id) === acct);
    // حساب المتجر نفسه لو مقفول على Google Ads: رقمه هو بس، عشان الفريق يعرف السبب بدل «مفيش حسابات»
    const inactive = (Array.isArray(data && data.inactive) ? data.inactive : []).filter((x: any) => String(x) === acct);
    return { accounts, errors: [], inactive };
  }
  let mine: any = null;
  (Array.isArray(data && data.organizations) ? data.organizations : []).forEach((o: any) => {
    const org = (o && o.organization) || o;
    (Array.isArray(org && org.ad_accounts) ? org.ad_accounts : []).forEach((aa: any) => {
      const acc = (aa && aa.ad_account) || aa;
      if (acc && typeof acc.id === 'string' && acc.id.toLowerCase() === acct.toLowerCase()) mine = acc;
    });
  });
  return { organizations: mine ? [{ organization: { ad_accounts: [{ ad_account: mine }] } }] : [] };
}
// المتجر مربوط في المنصة؟ (سجل «ما حققته» لعضو بيقرا عن طريق الربط — episodes.ts)
export async function hasLink(store: string, platform: string): Promise<boolean> {
  if (!STORE_ID.test(String(store)) || LINK_PLATFORMS.indexOf(platform) < 0) return false;
  return !!(await connOf(store, platform).catch(() => null));
}
// رقم المدير (MCC) اللي ربط المتجر بيوصل منه لحساب المتجر في Google
export async function setLinkLogin(store: string, login: string | null): Promise<void> {
  await db(where(store, 'google'), PATCH({ login_customer_id: login && /^\d{10}$/.test(login) ? login : null })).catch(() => null);
}

// ---------- ملخص البريد بربط المتجر (المرحلة ٤ — ٢٩ نوفمبر ٢٠٢٦، التصميم القسم ١٣) ----------
// متجر الحساب ده للمستخدم ده: متجر هو مالكه أو عضو فيه دلوقتي، وحسابه في المنصة هو الحساب نفسه. الترتيب: متجر صف الملخص (لو لسه مطابق)،
// وبعدين متجر بيملكه، وبعدين متجر هو عضو فيه — نفس ترتيب الإعدادات في المُشغّل (runner.ts userSettingsOf). العضوية بتتأكد عند كل فحص
// (OWASP ASVS: التحقق عند كل وصول، مش وقت الاشتراك بس) — عضو اتشال ميتقريش له بالربط ولا فحص واحد بعدها
export async function digestStoreFor(user: string, platform: string, account: string, rowStore?: string | null): Promise<{ store: string; role: string } | null> {
  if (LINK_PLATFORMS.indexOf(platform) < 0 || !USER_ID.test(String(user)) || typeof account !== 'string' || !account) return null;
  // عطل في قاعدة البيانات بيطلع (throw) مش «مفيش متجر»: المُشغّل بيعيد بعدين بدل ما يبعت «الوصول ضاع» غلط لعضو بيقرا بالربط بس
  const r = await db('store_accounts?select=store_id&platform=eq.' + platform + '&account_id=eq.' + encodeURIComponent(account), GET);
  const found = await r.json().catch(() => null);
  const ids: string[] = (Array.isArray(found) ? found : []).map((x: any) => String(x && x.store_id)).filter((id: string) => STORE_ID.test(id));
  const mine: { store: string; role: string }[] = [];
  for (const id of ids) {
    const role = await roleIn(user, id);
    if (role) mine.push({ store: id, role });
  }
  const order = mine.filter((x) => x.store === rowStore)
    .concat(mine.filter((x) => x.store !== rowStore && x.role === 'owner'), mine.filter((x) => x.store !== rowStore && x.role !== 'owner'));
  // الحساب نفسه في أكتر من متجر للمستخدم (وكالة عملت متجر لعميلها، والعميل دعاها لمتجره): أول متجر ربطه شغّال بالترتيب. مفيش ربط شغّال =
  // الأول بالترتيب (رسالة «ربط المتجر انقطع» بدوره فيه)
  for (const x of order) if (await connOf(x.store, platform)) return x;
  return order[0] || null;
}
// الاشتراك في الملخص بربط المتجر (digest.enable/add/refresh — digest.ts): عضو في المتجر (أي دور)، والحساب حساب المتجر، والمتجر مربوط
export async function digestStoreProof(user: string, store: unknown, platform: string, account: string): Promise<'ok' | 'store' | 'account' | 'connection'> {
  if (LINK_PLATFORMS.indexOf(platform) < 0 || !STORE_ID.test(String(store)) || !(await roleIn(user, store))) return 'store';
  if ((await storeAccounts(String(store)))[platform] !== account) return 'account';
  return (await connOf(String(store), platform)) ? 'ok' : 'connection';
}
// digest.ts مبيستوردش الملف ده (stores.ts بيستورد digest.ts — دايرة)، فالدالتين بيتسجّلوا عنده أول ما الملف ده يتحمّل (handler.ts بيستورده)
setStoreLinks({
  proof: digestStoreProof,
  source: async (user, platform, account, rowStore) => {
    const f = await digestStoreFor(user, platform, account, rowStore);
    return f && (await connOf(f.store, platform)) ? f.store : null;
  }
});

// الطلب نفسه: حساب المتجر بس (Google: customerId — ورقم المدير من الربط؛ Snapchat: adAccountId لأفعال الحساب)، والقوائم بتتفلتر
async function storeFetch(store: string, platform: string, body: any, origin: string | null): Promise<Response> {
  const endpoint = body.endpoint, params = body.params;
  if (ENDPOINTS[platform].indexOf(endpoint) < 0 || !params || typeof params !== 'object' || Array.isArray(params)) return reply(400, { error: 'request' }, origin);
  let raw = '';
  try { raw = JSON.stringify(params); } catch (_) { return reply(400, { error: 'request' }, origin); }
  if (raw.length > PARAMS_MAX) return reply(400, { error: 'request' }, origin);
  const p: Record<string, unknown> = JSON.parse(raw);
  delete p.accessToken;
  const acct = (await storeAccounts(store))[platform];
  if (!acct) return reply(409, { error: 'account' }, origin);
  const conn = await connOf(store, platform);
  if (!conn) return reply(404, { error: 'connection' }, origin);
  if (platform === 'meta') return metaFetch(store, conn, acct, p, origin);
  let filter = false;
  if (platform === 'google') {
    if (endpoint === 'google-list-accounts') filter = true;
    else {
      if (String(p.customerId || '').replace(/-/g, '') !== acct) return reply(409, { error: 'account' }, origin);
      p.customerId = acct;
      if (conn.login_customer_id) p.loginCustomerId = conn.login_customer_id; else delete p.loginCustomerId;
    }
  } else {
    if (SNAP_ACTIONS.indexOf(String(p.action)) < 0) return reply(400, { error: 'request' }, origin);
    if (p.action === 'accounts') filter = true;
    else if (SNAP_BY_ACCOUNT.indexOf(String(p.action)) > -1 || p.adAccountId !== undefined) {
      if (String(p.adAccountId || '').toLowerCase() !== acct.toLowerCase()) return reply(409, { error: 'account' }, origin);
      p.adAccountId = acct;
    }
  }
  const out = await linkCall(store, platform, conn, endpoint, p);
  if ('error' in out) return reply(out.http, { error: out.error }, origin);
  return reply(200, { status: out.status, data: filter ? onlyStoreAccount(platform, out.data, acct, out.status === 200) : out.data }, origin);
}

function str(v: unknown, max: number): string | null { return typeof v === 'string' && v.length > 0 && v.length <= max ? v : null; }

export async function handleConnect(action: string, body: any, userId: string, origin: string | null): Promise<Response> {
  if (typeof userId !== 'string' || !USER_ID.test(userId)) return reply(401, { error: 'login', code: 'LOGIN' }, origin);
  const store = body && typeof body.store === 'string' ? body.store.toLowerCase() : '';
  if (!STORE_ID.test(store)) return reply(404, { error: 'store' }, origin);
  const role = await roleIn(userId, store);
  if (!role) return reply(404, { error: 'store' }, origin);
  const platform = body.platform;
  if (LINK_PLATFORMS.indexOf(platform) < 0) return reply(400, { error: 'platform' }, origin);
  if (action === 'store.fetch') return storeFetch(store, platform, body, origin);
  // ربط المتجر وإلغاؤه وحساباته: المالك بس (قرار صاحب المنتج ٢٨ نوفمبر ٢٠٢٦)
  if (role !== 'owner') return reply(403, { error: 'role' }, origin);

  // Meta: كود شاشة Login for Business (إعادة توجيه لـ Meta ورجوع على /app — meta.js) ← الخادم بيبدّله بسر التطبيق بنفس رابط الرجوع
  // ويحفظ المفتاح مشفّر. رابط الرجوع لازم يكون رابط الأداة المسجّل عند Meta بس (Strict Mode بيرفض غيره أصلاً — ده تأكيد من عندنا قبل الطلب).
  // ربط قديم بيتبدّل، ومفتاحه بيتلغي عند Meta (محاولة)
  if (action === 'store.connect' && platform === 'meta') {
    const code = str(body.code, 2048);
    if (!code || body.redirectUri !== SITE + '/app') return reply(400, { error: 'request' }, origin);
    const ex = await metaExchange(code, SITE + '/app');
    if (ex === 'code') return reply(409, { error: 'code' }, origin);
    if (!ex || ex === 'config') return reply(502, { error: 'upstream' }, origin);
    const old = await connOf(store, 'meta').catch(() => null);
    const s = await seal(ex.token, linkAad(store, 'meta', 'sealed'));
    const now = Date.now();
    await db('store_connections?on_conflict=store_id,platform', { method: 'POST', headers: { 'prefer': 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({
      store_id: store, platform: 'meta', sealed_ct: s.ct, sealed_iv: s.iv, access_ct: null, access_iv: null, access_exp: iso(now + ex.expiresIn * 1000),
      login_customer_id: null, connected_by: userId, connected_at: iso(now), used_at: iso(now), refreshing_until: null, version: now
    }) });
    await audit(store, userId, 'connect', 'meta');
    if (old) { try { await metaRevoke(await unseal(old.sealed_ct, old.sealed_iv, linkAad(store, 'meta', 'sealed'))); } catch (_) { /* مفتاح قديم متفكّش: مفيش حاجة نلغيها */ } }
    return reply(200, { ok: true, accounts: (await metaAccounts(ex.token)) || [] }, origin);
  }
  if (action === 'store.connect') {
    const code = str(body.code, 2048), redirectUri = str(body.redirectUri, 512);
    const verifier = body.codeVerifier === undefined ? undefined : str(body.codeVerifier, 128);
    if (!code || !redirectUri || verifier === null) return reply(400, { error: 'request' }, origin);
    const w = await worker({ op: 'connect', platform, store, code, redirectUri, ...(verifier ? { codeVerifier: verifier } : {}) }).catch(() => NO_REPLY);
    if (w.status !== 200 || !w.body || typeof w.body.sealed !== 'string' || typeof w.body.access !== 'string') {
      const c = w.body && w.body.code;
      // NO_SCOPE = العلامة اتشالت من صلاحية Google Ads؛ NO_REFRESH = المنصة مدّتش مفتاح تجديد؛ AUTH = الكود اتستخدم أو انتهى
      if (c === 'NO_SCOPE') return reply(403, { error: 'scope' }, origin);
      if (c === 'NO_REFRESH') return reply(409, { error: 'refresh' }, origin);
      if (c === 'AUTH') return reply(409, { error: 'code' }, origin);
      return reply(502, { error: 'upstream' }, origin);
    }
    const s = await seal(w.body.sealed, linkAad(store, platform, 'sealed'));
    const a = await seal(w.body.access, linkAad(store, platform, 'access'));
    const now = Date.now();
    await db('store_connections?on_conflict=store_id,platform', { method: 'POST', headers: { 'prefer': 'resolution=merge-duplicates,return=minimal' }, body: JSON.stringify({
      store_id: store, platform, sealed_ct: s.ct, sealed_iv: s.iv, access_ct: a.ct, access_iv: a.iv,
      access_exp: iso(now + (Number(w.body.expiresIn) || 3600) * 1000), login_customer_id: null, connected_by: userId,
      connected_at: iso(now), used_at: iso(now), refreshing_until: null, version: now
    }) });
    await audit(store, userId, 'connect', platform);
    // حسابات الربط عشان المالك يختار حساب المتجر منها — ولو حساب المتجر في Google موجود: رقم المدير اللي الربط بيوصل منه
    const accounts = (await linkAccounts(store, platform)) || [];
    if (platform === 'google') {
      const acct = (await storeAccounts(store)).google, hit = acct ? accounts.filter((x) => x.id === acct)[0] : null;
      await setLinkLogin(store, hit ? hit.loginCustomerId || null : null);
    }
    return reply(200, { ok: true, accounts }, origin);
  }
  if (action === 'store.disconnect') {
    // Meta: المفتاح بيتلغي عند Meta كمان (محاولة — الربط بيتمسح عندنا في كل الأحوال)
    const metaOld = platform === 'meta' ? await connOf(store, 'meta').catch(() => null) : null;
    // سطر السجل بس لو كان فيه ربط فعلاً واتشال
    const r = await db(where(store, platform) + '&select=platform', { method: 'DELETE', headers: { 'prefer': 'return=representation' } });
    const gone = await r.json().catch(() => null);
    if (Array.isArray(gone) && gone.length) await audit(store, userId, 'disconnect', platform);
    if (metaOld) { try { await metaRevoke(await unseal(metaOld.sealed_ct, metaOld.sealed_iv, linkAad(store, 'meta', 'sealed'))); } catch (_) { /* متفكّش */ } }
    return reply(200, { ok: true }, origin);
  }
  if (action === 'store.link.accounts') {
    const accounts = await linkAccounts(store, platform);
    if (!accounts) return reply(404, { error: 'connection' }, origin);
    return reply(200, { accounts }, origin);
  }
  return reply(400, { error: 'action' }, origin);
}

