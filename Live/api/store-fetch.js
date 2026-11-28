// المسار: https://adscenter.online/api/store-fetch (بيشتغل جوه cloudflare/worker.js) — لخادمنا بس (supabase/functions/sync/connect.ts)
//
// ربط المتجر لـ Google وSnapchat (المرحلة ٢ — قرارات صاحب المنتج ٢٧–٢٨ نوفمبر ٢٠٢٦): المالك بيربط المتجر مرة لكل منصة بمفتاح تجديد
// خاص بالمتجر (شاشة موافقة المنصة نفسها — مش نسخة مفتاحه على جهازه، عشان تجديد واحد منهم ميبوّظش التاني لو المنصة بدّلت المفتاح)، والفريق
// كله بيقرا أرقام حساب المتجر عن طريق خادمنا: مفتاح المنصة عمره ما بيوصل لمتصفح عضو (صلاحية Google Ads بتسمح بالتعديل).
// النسخة المقفولة مربوطة بالمتجر (_seal.js بـ «store:<رقم المتجر>» مكان صاحب الدخول، وبنفس مفتاح سر التطبيق اللي هنا بس)، وsync بيشفّرها
// تاني ويحفظها ويبعتها هنا تتفتح. sync هو الحارس (الدور، وحساب المتجر، وفلترة القوائم) — وده بينفّذ بس:
//   { op: 'connect', platform, store, code, redirectUri, codeVerifier? } → { sealed, access, expiresIn }
//       كود شاشة الموافقة → مفتاح تجديد للمتجر (لازم — من غيره ٤٠٩ NO_REFRESH) + مفتاح جلسة لكاش sync
//   { op: 'fetch', platform, store, access?, sealed?, endpoint, params } → { status, data, sealed?, access?, expiresIn? }
//       access (كاش sync — ساعة) بيتجرّب الأول؛ المنصة رفضته (٤٠١) = { status: 401, code: 'ACCESS' } وsync يعيد بالنسخة المقفولة.
//       sealed = تجديد → نسخة جديدة بتاريخ جديد (أو بمفتاح تجديد جديد لو المنصة بعتت واحد) + مفتاح جلسة جديد للكاش
//   endpoint = دالة الأداة نفسها اللي الطلب رايح لها (google-ads-fetch، google-diagnosis، google-list-accounts، snapchat-ads-fetch)
//   بنفس باراميتراتها بالظبط — من غير accessToken (بيتحط هنا)
// الإثبات إن الطلب من خادمنا: هيدر x-runner-key (worker.js ← _login.js runnerKeyOk — نفس digest-fetch). من غير دخول للأداة

import { text, shaped, badRequest, UUID } from './_input.js';
import { sealToken, unsealToken, SEALED_MAX } from './_seal.js';
import { tokenRequest } from './snapchat-token.js';
import { callHandler } from './digest-fetch.js';
import googleAdsFetch from './google-ads-fetch.js';
import googleDiagnosis from './google-diagnosis.js';
import googleListAccounts from './google-list-accounts.js';
import snapchatAdsFetch from './snapchat-ads-fetch.js';

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const PKCE_VERIFIER = /^[A-Za-z0-9\-._~]{43,128}$/;   // RFC 7636 §4.1 — زي google-token.js
const ACCESS_MAX = 4096;
export const STORE_ENDPOINTS = {
  google: { 'google-ads-fetch': googleAdsFetch, 'google-diagnosis': googleDiagnosis, 'google-list-accounts': googleListAccounts },
  snapchat: { 'snapchat-ads-fetch': snapchatAdsFetch }
};

function keysOf(platform) {
  return platform === 'google' ? { id: process.env.GOOGLE_CLIENT_ID, secret: process.env.GOOGLE_CLIENT_SECRET }
    : { id: process.env.SNAPCHAT_CLIENT_ID, secret: process.env.SNAPCHAT_CLIENT_SECRET };
}
// رابط الرجوع الوحيد المسموح: /app على نفس الدومين (نفس اللي مسجّل عند المنصتين — google-token.js وsnapchat-token.js)
function expectedRedirect(req) {
  const host = String(req.headers.host || '');
  const local = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(host);
  return (local ? 'http://' : 'https://') + host + '/app';
}
// النسخة المقفولة مربوطة بالمتجر مش بصاحب دخول: نسخة متجر متتفتحش لمتجر تاني ولا لحد بدخوله
export function storeBound(store) { return 'store:' + store; }

async function googleToken(params) {
  const response = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams(params).toString()
  });
  const data = await response.json().catch(function () { return null; });
  return { response: response, data: data };
}
function tokenCall(platform, keys, params) {
  const all = Object.assign({ client_id: keys.id, client_secret: keys.secret }, params);
  return platform === 'google' ? googleToken(all) : tokenRequest(all);
}
function seconds(v) { const n = Number(v); return n > 0 && n < 86400 ? Math.floor(n) : 3600; }

export default async function handler(req, res) {
  const body = req.body || {};
  const platform = body.platform === 'google' || body.platform === 'snapchat' ? body.platform : null;
  const store = typeof body.store === 'string' && UUID.test(body.store) ? body.store.toLowerCase() : null;
  if (!platform || !store || (body.op !== 'connect' && body.op !== 'fetch')) { badRequest(res, 'طلب ربط المتجر غير صالح.'); return; }
  const keys = keysOf(platform);
  if (!keys.id || !keys.secret) { res.status(500).json({ error: 'config', code: 'CONFIG' }); return; }
  try {
    // ---- ربط المتجر: كود شاشة الموافقة → مفتاح تجديد للمتجر ----
    if (body.op === 'connect') {
      const code = text(body.code, 2048), redirectUri = text(body.redirectUri, 512);
      if (!code || !redirectUri || redirectUri !== expectedRedirect(req)) { badRequest(res, 'الكود أو رابط الرجوع غير صالح.'); return; }
      const params = { grant_type: 'authorization_code', code: code, redirect_uri: redirectUri };
      if (body.codeVerifier !== undefined) {
        const v = shaped(body.codeVerifier, PKCE_VERIFIER, 128);
        if (!v || platform !== 'google') { badRequest(res, 'الحقل codeVerifier غير صالح.'); return; }
        params.code_verifier = v;
      }
      const r = await tokenCall(platform, keys, params);
      if (!r.response.ok || !r.data || !r.data.access_token) {
        // الكود اتستخدم أو انتهى أو مش لتطبيقنا = يربط من الأول؛ غير كده عطل عند المنصة
        const bad = r.response.status === 400 || r.response.status === 401;
        res.status(bad ? 401 : 502).json({ error: bad ? 'code rejected' : 'exchange failed', code: bad ? 'AUTH' : 'UPSTREAM' });
        return;
      }
      // Google: العلامة اتشالت من صلاحية Google Ads في شاشة الموافقة
      if (platform === 'google' && String(r.data.scope || '').indexOf('adwords') < 0) { res.status(403).json({ error: 'no ads scope', code: 'NO_SCOPE' }); return; }
      // من غير مفتاح تجديد مفيش ربط للمتجر (Google بيدّيه مع prompt=consent بس)
      if (!r.data.refresh_token) { res.status(409).json({ error: 'no refresh token', code: 'NO_REFRESH' }); return; }
      res.status(200).json({ sealed: await sealToken(platform, keys.secret, r.data.refresh_token, undefined, storeBound(store)),
        access: r.data.access_token, expiresIn: seconds(r.data.expires_in) });
      return;
    }

    // ---- القراءة بربط المتجر: نفس دالة الأداة وباراميتراتها، بمفتاح الجلسة اللي هنا ----
    const fn = STORE_ENDPOINTS[platform][body.endpoint];
    const params = body.params && typeof body.params === 'object' && !Array.isArray(body.params) ? body.params : null;
    if (!fn || !params) { badRequest(res, 'طلب القراءة غير صالح.'); return; }
    const run = function (access) {
      return callHandler(fn, { host: req.headers.host || '' }, Object.assign({}, params, { accessToken: access }), '/api/' + body.endpoint);
    };
    const access = body.access === undefined ? null : text(body.access, ACCESS_MAX);
    if (access) {
      const inner = await run(access);
      // مفتاح الكاش خلص قبل وقته (اتلغى مثلاً): sync يعيد بالنسخة المقفولة
      if (inner.status === 401) { res.status(200).json({ status: 401, code: 'ACCESS' }); return; }
      res.status(200).json({ status: inner.status, data: inner.body });
      return;
    }
    const sealed = text(body.sealed, SEALED_MAX);
    const refreshToken = sealed ? await unsealToken(platform, keys.secret, sealed, undefined, storeBound(store)) : null;
    // النسخة مبقتش تنفع (اتعدّلت، أو لمتجر تاني، أو عدّى عليها ٦٠ يوم من غير استخدام) = المالك يربط المتجر تاني
    if (!refreshToken) { res.status(401).json({ error: 'sealed', code: 'AUTH' }); return; }
    const r = await tokenCall(platform, keys, { grant_type: 'refresh_token', refresh_token: refreshToken });
    if (!r.response.ok || !r.data || !r.data.access_token) {
      // المنصة رفضت مفتاح التجديد (الصلاحية اتشالت) = ربط من جديد. غير كده عطل مؤقت — sync بيسيب الربط
      const lost = r.response.status === 400 || r.response.status === 401;
      res.status(lost ? 401 : 502).json({ error: lost ? 'refresh rejected' : 'refresh failed', code: lost ? 'AUTH' : 'UPSTREAM' });
      return;
    }
    const next = await sealToken(platform, keys.secret, r.data.refresh_token || refreshToken, undefined, storeBound(store));
    // النسخة الجديدة بترجع حتى لو القراءة نفسها وقعت: Snapchat ممكن تكون بدّلت مفتاح التجديد دلوقتي، والقديم اللي عند sync مبقاش ينفع
    let inner;
    try { inner = await run(r.data.access_token); } catch (_) { inner = { status: 500, body: { error: 'حدث خطأ غير متوقع في الخادم.', code: 'SERVER' } }; }
    res.status(200).json({ status: inner.status, data: inner.body, sealed: next, access: r.data.access_token, expiresIn: seconds(r.data.expires_in) });
  } catch (err) {
    // من غير نص الخطأ الداخلي في الرد (OWASP ASVS: معالجة الأخطاء) — زي حارس الـ Worker
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.', code: 'SERVER' });
  }
}
