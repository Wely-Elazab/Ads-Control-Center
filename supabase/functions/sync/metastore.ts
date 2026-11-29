// ربط المتجر بـ Meta (المرحلة ٣ — ٢٩ نوفمبر ٢٠٢٦): Facebook Login for Business بإعداد «Ads Center store connection» (config_id
// 1497929718860056 — اتعمل في لوحة التطبيق بموافقة صاحب المنتج): مفتاح «مستخدم نظام» (BISU) للنشاط التجاري بتاع المالك، بيوصل للحسابات
// الإعلانية اللي المالك اختارها في شاشة Meta بس، بمهمة ANALYZE وصلاحية ads_read (قراءة بس)، ومدته ٦٠ يوم بتتجدد طول ما المتجر بيتفتح
// (توصية Meta: المفتاح اللي بينتهي «أفضل ممارسة أمنية»، وفيه أنشطة مُلزمة بيه). التصميم والمراجع: Live/audit/2026-11-27-team-design.md
// (القسم ١٢). هنا الحاجات الصافية بس — تبديل الكود، والتجديد، والإلغاء، وطلب Graph، والتحقق من المسار، ومسح المفتاح من الرد. connect.ts هو
// اللي بيحفظ ويقرا (store_connections)
import { GRAPH, META_APP_ID } from './lib.ts';

// المسارات اللي الأداة بتطلبها من Meta (Live/js/meta.js وui.js — اتحصرت كلها ٢٩ نوفمبر ٢٠٢٦). أي مسار تاني = ٤٠٠
const ACCOUNT_EDGES = ['adsets', 'insights', 'ads', 'adimages', 'activities'];
const OBJECT_EDGES = ['previews', 'products'];
// باراميترات مبتعديش أبداً: المفتاح بيتحط هنا، وmethod/batch/callback بيغيّروا نوع الطلب نفسه (GET بـ method=post في Graph القديم)
const BLOCKED = ['access_token', 'appsecret_proof', 'method', 'batch', 'callback', 'suppress_http_code', 'transport'];
export const META_BATCH_MAX = 50;
// بنجدد لما يفضل أقل من ٣٠ يوم: يعني مرة كل شهر بالكتير طول ما المتجر بيتفتح، والمفتاح القديم بيفضل شغّال لحد آخر مدته (Meta)
export const META_REFRESH_MS = 30 * 86400000;
const DAY60 = 60 * 86400;
const TIMEOUT = 25000;

// المسار المطلوب: قائمة الحسابات، أو حافة من حافات حساب المتجر، أو كائن برقمه (إعلان، فيديو، مجموعة منتجات…). 'account' = حساب تاني
export type MetaPath = { kind: 'accounts' } | { kind: 'account'; edge: string } | { kind: 'object'; id: string; edge: string | null };
export function metaPath(path: unknown, acct: string): MetaPath | 'account' | null {
  if (typeof path !== 'string' || path.length > 200) return null;
  if (path === '/me/adaccounts') return { kind: 'accounts' };
  let m = /^\/(act_\d{1,30})\/([a-z_]{1,40})$/.exec(path);
  if (m) {
    if (ACCOUNT_EDGES.indexOf(m[2]) < 0) return null;
    return m[1] === acct ? { kind: 'account', edge: m[2] } : 'account';
  }
  // كائن برقمه: مفتاح المتجر نفسه مبيوصلش غير للأصول اللي المالك اختارها في شاشة Meta (BISU) — فكائن من حساب مالوش أصلاً بيترفض عند Meta
  m = /^\/(\d{1,30})(?:\/([a-z_]{1,40}))?$/.exec(path);
  if (m && (!m[2] || OBJECT_EDGES.indexOf(m[2]) > -1)) return { kind: 'object', id: m[1], edge: m[2] || null };
  return null;
}
// باراميترات طلب GET: مفاتيح بالأحرف الصغيرة بس، والقيم نص (اللي مش نص بيتبعت JSON زي مكتبة فيسبوك)، والممنوعة بتتشال
export function metaQuery(q: unknown): Record<string, string> | null {
  if (q === undefined) return {};
  if (!q || typeof q !== 'object' || Array.isArray(q)) return null;
  const out: Record<string, string> = {};
  for (const k of Object.keys(q)) {
    if (!/^[a-z_]{1,40}$/.test(k)) return null;
    if (BLOCKED.indexOf(k) > -1) continue;
    const v = (q as Record<string, unknown>)[k];
    if (v == null) continue;
    const s = typeof v === 'string' ? v : (typeof v === 'object' ? JSON.stringify(v) : String(v));
    if (s.length > 8000) return null;
    out[k] = s;
  }
  return out;
}
// طلب الدفعة (meta.js graphBatch — Meta لغت ?ids= من v26): المتصفح بيبعت أرقام الكائنات والحقول مرة واحدة بس، والخادم بيبني كل عنصر
// بنفسه — GET لكائن برقمه بالحقول دي (من غير أي رابط جاي من المتصفح). ٥٠ إعلان بحقوله الكاملة كانوا هيبقوا أكتر من ١٠٠ ألف حرف
export function metaBatch(ids: unknown, fields: unknown): { method: 'GET'; relative_url: string }[] | null {
  if (!Array.isArray(ids) || !ids.length || ids.length > META_BATCH_MAX) return null;
  if (typeof fields !== 'string' || !/^[A-Za-z0-9_.,{}()]{1,4000}$/.test(fields)) return null;
  const out: { method: 'GET'; relative_url: string }[] = [];
  for (const id of ids) {
    // رقم كائن، أو رقم منشور «صفحة_منشور» (صورة المنشور اللي الإعلان مبني عليه — meta.js)
    if (typeof id !== 'string' || !/^\d{1,30}(?:_\d{1,30})?$/.test(id)) return null;
    out.push({ method: 'GET', relative_url: id + '?fields=' + encodeURIComponent(fields) });
  }
  return out;
}
// روابط الصفحة التالية/السابقة اللي Meta بترجّعها فيها المفتاح نفسه (access_token=…): بيتشال من أي نص في الرد قبل ما يرجع للمتصفح
export function scrub(text: string, token: string): string { return token ? text.split(token).join('') : text; }

// طلب Graph بمفتاح المتجر: GET للمسار، أو POST للدفعة. null = الشبكة. الخطأ بيرجع زي ما Graph بيرجّعه ({ error }) بحالته
export async function metaGraph(token: string, path: string, query: Record<string, string>, batch?: { method: 'GET'; relative_url: string }[] | null):
    Promise<{ status: number; data: unknown } | null> {
  const r = batch
    ? await fetch(GRAPH + '/', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ batch: JSON.stringify(batch), include_headers: 'false', access_token: token }).toString(), signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null)
    : await fetch(GRAPH + path + '?' + new URLSearchParams({ ...query, access_token: token }).toString(), { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
  if (!r) return null;
  const text = await r.text().catch(() => '');
  let data: unknown;
  try { data = JSON.parse(scrub(text, token)); } catch (_) { data = { error: { message: 'http ' + r.status } }; }
  return { status: r.status, data };
}
// Meta شالت المفتاح (انتهى، أو اتلغى، أو المالك شال التطبيق من إعدادات نشاطه) = الربط بيتشال والمالك يربط تاني
export function metaDead(data: unknown): boolean {
  const e = data && typeof data === 'object' ? (data as { error?: { code?: unknown } }).error : null;
  const code = e ? Number(e.code) : 0;
  return code === 190 || code === 102;
}

type Got = { token: string; expiresIn: number };
function got(j: any): Got | null {
  if (!j || typeof j.access_token !== 'string' || !j.access_token) return null;
  const secs = Number(j.expires_in);
  return { token: j.access_token, expiresIn: isFinite(secs) && secs > 0 ? Math.min(secs, DAY60) : DAY60 };
}
function oauth(params: Record<string, string>): string | null {
  const secret = Deno.env.get('META_APP_SECRET');
  if (!secret) return null;
  return GRAPH + '/oauth/access_token?' + new URLSearchParams({ client_id: META_APP_ID, client_secret: secret, ...params }).toString();
}
// كود شاشة Login for Business ← مفتاح المتجر (طلب من خادم لخادم بسر التطبيق — وثيقة Meta). 'code' = الكود اتستخدم أو انتهى أو مش لتطبيقنا.
// الشاشة بتتفتح بإعادة توجيه (meta.js connectStoreMeta)، ووثيقة Meta «Manually Build a Login Flow»: redirect_uri مطلوب هنا ولازم يطابق
// الرابط اللي الشاشة اتفتحت بيه (connect.ts بيتأكد إنه رابط الأداة المسجّل)
export async function metaExchange(code: string, redirectUri: string): Promise<Got | 'code' | 'config' | null> {
  const url = oauth({ code, redirect_uri: redirectUri });
  if (!url) return 'config';
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
  if (!r) return null;
  const j = await r.json().catch(() => null);
  if (r.ok) return got(j);
  return r.status >= 400 && r.status < 500 ? 'code' : null;
}
// تجديد مفتاح «مستخدم النظام» اللي مدته ٦٠ يوم (وثيقة Meta: fb_exchange_token + set_token_expires_in_60_days) ← مفتاح جديد لـ ٦٠ يوم،
// والقديم بيفضل شغّال لحد آخر مدته. 'dead' = Meta رفضته (الربط بيتشال)، null = عطل مؤقت (بنكمّل بالقديم)
export async function metaRefresh(token: string): Promise<Got | 'dead' | null> {
  const url = oauth({ grant_type: 'fb_exchange_token', set_token_expires_in_60_days: 'true', fb_exchange_token: token });
  if (!url) return null;
  const r = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
  if (!r) return null;
  const j = await r.json().catch(() => null);
  if (r.ok) return got(j);
  return metaDead(j) ? 'dead' : null;
}
// إلغاء المفتاح عند Meta لما المالك يلغي الربط (وثيقة Meta: oauth/revoke بيلغيه فوراً) — محاولة بس: الربط بيتمسح عندنا في كل الأحوال
export async function metaRevoke(token: string): Promise<void> {
  const secret = Deno.env.get('META_APP_SECRET');
  if (!secret) return;
  const q = new URLSearchParams({ client_id: META_APP_ID, client_secret: secret, revoke_token: token, access_token: token }).toString();
  await fetch(GRAPH + '/oauth/revoke?' + q, { signal: AbortSignal.timeout(TIMEOUT) }).catch(() => null);
}
// الحسابات الإعلانية اللي المالك اختارها في شاشة Meta (للمالك يختار منها حساب المتجر) — لحد ٥ صفحات × ١٠٠
export async function metaAccounts(token: string): Promise<{ id: string; name: string }[] | null> {
  const out: { id: string; name: string }[] = [];
  let after = '';
  for (let i = 0; i < 5; i++) {
    const res = await metaGraph(token, '/me/adaccounts', { fields: 'id,name', limit: '100', ...(after ? { after } : {}) });
    const d: any = res && res.status === 200 ? res.data : null;
    if (!d || !Array.isArray(d.data)) return i ? out : null;
    d.data.forEach((a: any) => { if (a && typeof a.id === 'string') out.push({ id: a.id, name: String(a.name || a.id) }); });
    after = d.paging && d.paging.next && d.paging.cursors && typeof d.paging.cursors.after === 'string' ? d.paging.cursors.after : '';
    if (!after) break;
  }
  return out;
}
// قائمة الحسابات للفريق: حساب المتجر بس، ومن غير صفحات تانية
export function onlyStoreMetaAccount(data: any, acct: string): unknown {
  const list = Array.isArray(data && data.data) ? data.data : [];
  return { data: list.filter((a: any) => a && a.id === acct) };
}
