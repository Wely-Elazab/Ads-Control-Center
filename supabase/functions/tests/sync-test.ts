// اختبارات دالة sync (مراجعة المرحلة ٢، ١٢ أكتوبر ٢٠٢٦ — ب٢: الخادم كان من غير أي اختبار).
// من غير شبكة ولا قاعدة بيانات: fetch بيتبدّل ببديل في كل اختبار محتاجه، ومفتاح التشفير مفتاح تجريبي عشوائي.
// بتتشغّل في التكامل المستمر (.github/workflows/tests.yml):
//   deno test --allow-env --no-check supabase/functions/tests/sync-test.ts
// مكان الملف حسب توصية Supabase («Testing your Edge Functions»): supabase/functions/tests/<اسم الدالة>-test.ts

import { assert, assertEquals, assertMatch, assertRejects } from 'jsr:@std/assert@1';
import { authAdmin, corsHeaders, db, esc, isAppAdmin, reply, sendEmail, str, stripHidden, unsubHeaders } from '../sync/lib.ts';
import { MAX_PER_PLATFORM, SNAP_ID, cleanEmail, daysText, dropStoreDigests, hourText, handleDigest, linkSig, longLived, sameString, seal, sealedAad, unseal } from '../sync/digest.ts';
import { bearer, cleanCode, counterMissing, handleLogin, newCode, requireLogin, verifyJwt } from '../sync/auth.ts';
import { handleMetaLink } from '../sync/metalink.ts';
import {
  addDays, assemble, callTimeout, daysBetween, familyOf, freshUsage, keyWindow, markMap, monthWindow, needsAttention, readUsage, resolveNow, settingsChoice,
  summaryWindow, urgentReady, windowComplete, windowKey, statusPick, ongoingAll, editsSince, probe, accountsPhrase, connectionMail, expiryMail, urgentPass, loadEngine, urgentAlerts, summaryDue, monthlyDue, alertsCountAr, alertStatusHtml, linkAllowed, privateAddr, setResolverForTests, runAll, preview, previewSummary, snapEdits,
  userSettingsOf
} from '../sync/runner.ts';
import { ACCT_MAX, MAX_KEYS, acctOfStore, acctOfStoreOk, cleanAccountSettings, cleanPrefs, cleanUserSettings, cleanUserWrite, googleAccount, handleSettings, handleStoreAccount, handleUserSettings, verifyAccount, type UserWrite } from '../sync/settings.ts';
import { amountsFinal, cleanAmounts, cleanDecisions, cleanOpen, decisionOk, handleEpisodes, moneyOf } from '../sync/episodes.ts';
import { adOf, alertAdIds, cleanSync, counts, coveredOf, firstAction, goneBefore, handleValue, logDone, neededTo, newProblems, notifyProblems, ownerOf, recordAccount, settingsSnap, updateOf, valueOn, type RecordInput, type StoredDay, type ValueEngine, type ValueLib, type VAction, type VAd, type VDay, type VProblem } from '../sync/value.ts';
import { handle } from '../sync/handler.ts';
import { activationMail, adminMail, handleJoin, joinReminders, VALUE3_CONSENT_FROM, VALUE4_CONSENT_FROM } from '../sync/join.ts';
import { TEAM, handleInvite, handleStores, inviteMail, newInviteToken, storeName, tokenHash } from '../sync/stores.ts';
import { digestStoreFor, handleConnect, hasLink, linkAad, onlyStoreAccount, resetConnectForTests, setLinkLogin, setSleepForTests } from '../sync/connect.ts';
import { META_REFRESH_MS, metaBatch, metaDead, metaPath, metaQuery, onlyStoreMetaAccount, scrub } from '../sync/metastore.ts';

// مفتاح تشفير تجريبي (٣٢ بايت) — بيتقري وقت أول استخدام، مش وقت الاستيراد
Deno.env.set('TOKEN_ENC_KEY', btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32)))));
Deno.env.set('META_APP_SECRET', 'test-app-secret');

const realFetch = globalThis.fetch;
type Route = (url: string, init?: RequestInit) => Response | Promise<Response>;
function stubFetch(route: Route) {
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) =>
    Promise.resolve().then(() => route(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url, init))) as typeof fetch;
}
function restoreFetch() { globalThis.fetch = realFetch; }
// DNS الحقيقي مقفول في كل الاختبارات (CI مفيهوش صلاحية شبكة، والمتصفح مفيهوش DNS) — اختبار DNS بيحط واحد مزيف ويرجّعه null (١١٩)
setResolverForTests(null);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

// متجر مزيف (٢٧ نوفمبر ٢٠٢٦ — الإعدادات وسجل المشكلات بقوا للمتجر — stores.ts): مالكه owner، وأعضاؤه members (رقم ← دور)، وإعداداته
// settings. بيرد على stores / store_members / store_settings / store_settings_apply، وأي طلب تاني = null (الاختبار بيكمّل بطريقته)
const STORE = '99999999-8888-7777-6666-555555555555';
// accounts = حسابات المتجر (store_accounts — واحد لكل منصة، ٢٨ نوفمبر ٢٠٢٦)؛ chosen/audit = اللي اتكتب فيهم
type StoreWorld = { owner: string; members?: Record<string, string>; settings?: any; applied?: any[]; accounts?: Record<string, string>; chosen?: any[]; audit?: any[] };
function storeRest(url: string, init: RequestInit | undefined, w: StoreWorld): Response | null {
  const method = (init && init.method) || 'GET';
  if (url.indexOf('/rest/v1/store_accounts?') > -1) {
    const acc = w.accounts || {};
    if (method === 'POST') {
      const b = JSON.parse(String(init && init.body));
      (w.chosen = w.chosen || []).push(b);
      w.accounts = { ...acc, [b.platform]: b.account_id };
      return new Response(null, { status: 201 });
    }
    if (url.indexOf('store_id=eq.' + STORE) > -1) return json(Object.keys(acc).map((p) => ({ platform: p, account_id: acc[p] })));
    // المُشغّل بيدوّر على متجر الحساب (runner userSettingsOf)
    const p = /platform=eq\.([a-z]+)/.exec(url), a = /account_id=eq\.([^&]+)/.exec(url);
    return json(p && a && acc[p[1]] === decodeURIComponent(a[1]) ? [{ store_id: STORE }] : []);
  }
  if (url.indexOf('/rest/v1/store_audit') > -1 && method === 'POST') {
    (w.audit = w.audit || []).push(JSON.parse(String(init && init.body)));
    return new Response(null, { status: 201 });
  }
  if (url.indexOf('/rest/v1/stores?') > -1 && method === 'GET') {
    if (url.indexOf('owner_id=eq.') > -1) return json(url.indexOf('owner_id=eq.' + w.owner) > -1 ? [{ id: STORE, name: 'متجر', owner_id: w.owner }] : []);
    return json(url.indexOf('id=eq.' + STORE) > -1 ? [{ id: STORE, name: 'متجر', owner_id: w.owner }] : []);
  }
  if (url.indexOf('/rest/v1/store_members?') > -1 && method === 'GET') {
    const m = /user_id=eq\.([0-9a-f-]+)/.exec(url), role = m ? (w.members || {})[m[1]] : undefined;
    if (url.indexOf('stores(') > -1) return json(role ? [{ role, stores: { id: STORE, name: 'متجر' } }] : []);
    return json(role ? [{ role, store_id: STORE }] : []);
  }
  if (url.indexOf('/rest/v1/store_settings?') > -1 && method === 'GET') return json(w.settings ? [{ settings: w.settings, updated_at: '2026-11-27T00:00:00Z' }] : []);
  if (url.indexOf('/rest/v1/rpc/store_settings_apply') > -1) {
    const a = JSON.parse(String(init && init.body));
    (w.applied = w.applied || []).push(a);
    // الإعدادات لكل حساب بتتدمج بالمفاتيح زي user_settings_merge (null = مسح) — والباقي مجموعة كاملة مكان القديمة
    const ch = a.p_changes || {}, acct = ch.acct ? { ...((w.settings || {}).acct || {}), ...ch.acct } : null;
    w.settings = { ...(w.settings || { all: {} }), ...ch };
    if (acct) { Object.keys(acct).forEach((k) => { if (acct[k] === null) delete acct[k]; }); w.settings.acct = acct; }
    if (a.p_goals) w.settings.all = { ...(w.settings.all || {}), ...a.p_goals };
    return json(w.settings);
  }
  return null;
}

// الدعوات في النشر نفسه مفتوحة (حسابات المتجر موجودة — ٢٨ نوفمبر ٢٠٢٦). أول اختبار في الملف: اختبارات الفريق بعده بتغيّر المفتاح بنفسها
Deno.test('المتجر وفريقه: الدعوات مفتوحة في النشر — حسابات المتجر بتمنع أي حساب تاني يدخل بياناته', () => {
  assertEquals(TEAM.invitesOpen, true);
});

// ---------- lib.ts ----------
Deno.test('CORS: موقعنا بس هو اللي يقدر يكلّم الدالة من المتصفح', () => {
  assertEquals(corsHeaders('https://adscenter.online')['Access-Control-Allow-Origin'], 'https://adscenter.online');
  assertEquals(corsHeaders('https://evil.example')['Access-Control-Allow-Origin'], undefined);
  assertEquals(corsHeaders(null)['Access-Control-Allow-Origin'], undefined);
});
Deno.test('الردود مبتتخزّنش، والنصوص اللي جاية من برّه بتتأمّن قبل ما تدخل رسالة', () => {
  assertEquals(reply(200, { ok: true }, null).headers.get('cache-control'), 'no-store');
  assertEquals(esc('<a href="x">&</a>'), '&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;');
  // الخمسة اللي OWASP بيطلبها: الفاصلة العليا كمان، عشان سمة بعلامة واحدة متتكسرش
  assertEquals(esc("' onerror='x"), '&#39; onerror=&#39;x');
  assertEquals(esc('a&b'), 'a&amp;b');
});
// مراجعة ١ نوفمبر ٢٠٢٦: النص اللي بيتعرض لينا أو للعميل من غير محارف مخفية
// (رموز تحكم، واتجاه ومنها علامة الحرف العربي، وصفرية العرض، وفواصل السطور، وعلامة ترتيب البايتات)
Deno.test('المحارف المخفية بتتشال من أي نص جاي من برّه', () => {
  const marks = ['\u0000', '\u001f', '\u007f', '؜', '​', '‍', '‎', '‮', ' ', ' ', '⁩', '﻿'];
  for (const m of marks) {
    const hex = m.charCodeAt(0).toString(16);
    assertEquals(stripHidden('a' + m + 'b'), 'a b', 'فضل في النص: ' + hex);
    assertEquals((str('a' + m + 'b', 50) || '').indexOf(m), -1, 'فضل بعد القصّ: ' + hex);
  }
  // الدالة مش بتفتكر آخر موضع: نفس النتيجة لو اتنادت مرتين ورا بعض (علم g)
  assertEquals(stripHidden('a‎b'), stripHidden('a‎b'));
  // الحروف العادية والعربية متتلمسش
  assertEquals(str('أحمد — Ads', 50), 'أحمد — Ads');
  assertEquals(str('', 50), null);
  assertEquals(str(5 as unknown as string, 50), null);
});

// ---------- digest.ts ----------
Deno.test('البريد: بيتنضّف ويتحوّل لحروف صغيرة، والغلط بيترفض', () => {
  assertEquals(cleanEmail('  Name@Example.Co '), 'name@example.co');
  for (const bad of ['', 'name', 'a@b', 'a b@c.com', 'a@b.c', '<a@b.com>', 'a@b.com,c@d.com', 42]) assertEquals(cleanEmail(bad), null, String(bad));
});
Deno.test('مواعيد الملخص في الرسائل: الساعة والأيام بالعربي والإنجليزي', () => {
  assertEquals(hourText(0, 'ar'), '١٢:٠٠ صباحاً');
  assertEquals(hourText(13, 'en'), '1:00 PM');
  assertEquals(daysText([0, 3], 'ar'), 'يومي الأحد والأربعاء');
  assertEquals(daysText([0, 3, 5], 'ar'), 'أيام الأحد والأربعاء والجمعة');
  assertEquals(daysText([0, 3, 5], 'en'), 'Sunday, Wednesday and Friday');
});
Deno.test('إلغاء الاشتراك بنقرة (RFC 8058): الترويستان لرابط الإيقاف بتاعنا بس، والرابط بين <> زي ما هو', () => {
  const stop = 'https://adscenter.online/stop?u=11111111-2222-3333-4444-555555555555&s=abcdefghijklmnopqrstuvwxyz_-';
  assertEquals(unsubHeaders(stop), { 'List-Unsubscribe': '<' + stop + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
  // رابط تاني، أو حروف بتكسر الترويسة (<> أو فاصلة بتبدأ رابط تاني، أو سطر جديد بيبدأ ترويسة تانية): من غير ترويسات
  for (const bad of ['', 'http://adscenter.online/stop?u=1&s=2', 'https://evil.example/stop?u=1&s=2', 'https://adscenter.online.evil.example/stop?u=1',
    'https://adscenter.online/app', 'https://adscenter.online/stop?u=1&s=2>, <https://evil.example/x', 'https://adscenter.online/stop?u=1\r\nBcc: x@y.z']) {
    assertEquals(unsubHeaders(bad), undefined, bad);
  }
});
Deno.test('المقارنة الآمنة: نفس النتيجة من غير اختصار', () => {
  assert(sameString('abc', 'abc'));
  assert(!sameString('abc', 'abd'));
  assert(!sameString('abc', 'abcd'));
});
Deno.test('الروابط الموقّعة: ثابتة لنفس الرسالة، ومختلفة لكل غرض، وحروفها آمنة في الرابط', async () => {
  const a = await linkSig('ads-center/stop-link/v1:', 'stop:act_1');
  assertEquals(await linkSig('ads-center/stop-link/v1:', 'stop:act_1'), a);
  assert(a !== await linkSig('ads-center/join-invited/v1:', 'stop:act_1'), 'another purpose, another signature');
  assert(a !== await linkSig('ads-center/stop-link/v1:', 'stop:act_2'), 'another account, another signature');
  assertMatch(a, /^[A-Za-z0-9_-]{40,}$/);
});
Deno.test('التشفير: المفتاح المحفوظ بيرجع زي ما هو لنفس الحساب بس', async () => {
  const s = await seal('EAA-test-token', 'act_1');
  assertEquals(await unseal(s.ct, s.iv, 'act_1'), 'EAA-test-token');
  // نفس النص المشفّر لو اتنقل لصف حساب تاني مبيتفكّش
  await assertRejects(() => unseal(s.ct, s.iv, 'act_2'));
  const s2 = await seal('EAA-test-token', 'act_1');
  assert(s2.iv !== s.iv && s2.ct !== s.ct, 'a fresh IV every time');
});

// مراجعة ١ نوفمبر ٢٠٢٦ (ح٣): شكل المعرّف صارم — الشكل القديم كان بيقبل ٣٦ شرطة ورا بعض
Deno.test('شكل رقم الحساب: UUID بالظبط، مش أي ٣٦ حرف', () => {
  assertEquals(SNAP_ID.test('a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0'), true);
  assertEquals(SNAP_ID.test('A1B2C3D4-E5F6-4A7B-8C9D-0123456789A0'), true, 'الحروف الكبيرة مقبولة');
  for (const bad of ['------------------------------------', 'a1b2c3d4e5f64 a7b8c9d0123456789a0',
    'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a', 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0x', '']) {
    assertEquals(SNAP_ID.test(bad), false, 'لازم يترفض: ' + bad);
  }
});

// ---------- auth.ts ----------
Deno.test('رمز الدخول: الأرقام العربية والفارسية والمسافات مقبولة، وأي طول غير ٦ مرفوض', () => {
  assertEquals(cleanCode('١٢٣٤٥٦'), '123456');
  assertEquals(cleanCode('۱۲۳ ۴۵۶'), '123456');
  assertEquals(cleanCode(' 123 456 '), '123456');
  for (const bad of ['12345', '1234567', 'abcdef', '', null, undefined]) assertEquals(cleanCode(bad), null, String(bad));
});
// مراجعة ١ نوفمبر ٢٠٢٦ (ق٨): انحياز باقي القسمة — القيم من ٤٬٢٩٤٬٠٠٠٬٠٠٠ لفوق بتترمي ونسحب غيرها.
// من غير الإصلاح أول قيمة كانت هتطلع «000000»
Deno.test('رمز الدخول: ٦ أرقام، والقيم اللي فوق أكبر مضاعف للمليون بتترمي', () => {
  for (let i = 0; i < 50; i++) assertMatch(newCode(), /^\d{6}$/);
  const seq = [4294000000, 4294967295, 1234567];
  const own = Object.getOwnPropertyDescriptor(crypto, 'getRandomValues');   // غالباً undefined (الدالة على النموذج الأصلي)
  Object.defineProperty(crypto, 'getRandomValues', {
    configurable: true, writable: true,
    value: (a: Uint32Array) => { a[0] = seq.shift() as number; return a; }
  });
  try {
    assertEquals(newCode(), '234567');
    assertEquals(seq.length, 0, 'لازم القيمتين الأوليين يترموا');
  } finally {
    // الاختبارات اللي بعده (seal وغيره) محتاجة الدالة الأصلية — بترجع زي ما كانت بالظبط
    if (own) Object.defineProperty(crypto, 'getRandomValues', own);
    else delete (crypto as unknown as Record<string, unknown>).getRandomValues;
  }
});
Deno.test('مفتاح الدخول في الهيدر: Bearer بس', () => {
  assertEquals(bearer(new Request('https://x.test', { headers: { authorization: 'Bearer abc.def.ghi' } })), 'abc.def.ghi');
  assertEquals(bearer(new Request('https://x.test', { headers: { authorization: 'Basic abc' } })), null);
  assertEquals(bearer(new Request('https://x.test')), null);
});

const ISSUER = 'https://rhrrnxsgodiideqeollo.supabase.co/auth/v1';
const te = new TextEncoder();
const b64u = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const part = (o: unknown) => b64u(te.encode(JSON.stringify(o)));
const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const otherPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']) as CryptoKeyPair;
const publicJwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
async function jwt(payload: Record<string, unknown>, header: Record<string, unknown> = { alg: 'ES256', kid: 'k1', typ: 'JWT' }, key = keyPair.privateKey) {
  const head = part(header) + '.' + part(payload);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, te.encode(head)));
  return head + '.' + b64u(sig);
}
const now = () => Math.floor(Date.now() / 1000);
const good = () => ({ iss: ISSUER, aud: 'authenticated', exp: now() + 3600, sub: 'user-1', session_id: 'session-1', email: 'a@b.co', amr: [{ method: 'password' }] });

Deno.test('مفتاح الدخول: بيتقبل بس لو توقيعه ومُصدِره وجمهوره وصلاحيته سليمين', async () => {
  let jwksCalls = 0;
  stubFetch((url) => {
    if (url === ISSUER + '/.well-known/jwks.json') { jwksCalls++; return json({ keys: [{ ...publicJwk, kid: 'k1' }] }); }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const p = await verifyJwt(await jwt(good()));
    assertEquals(p && p.sub, 'user-1');

    const t = await jwt(good());
    const [h, , s] = t.split('.');
    assertEquals(await verifyJwt(h + '.' + part({ ...good(), sub: 'someone-else' }) + '.' + s), null, 'payload changed after signing');
    assertEquals(await verifyJwt(await jwt(good(), undefined, otherPair.privateKey)), null, 'signed with another key');
    assertEquals(await verifyJwt(await jwt(good(), { alg: 'none', kid: 'k1' })), null, 'alg none');
    assertEquals(await verifyJwt(await jwt(good(), { alg: 'HS256', kid: 'k1' })), null, 'alg HS256');
    assertEquals(await verifyJwt(await jwt({ ...good(), exp: now() - 5 })), null, 'expired');
    assertEquals(await verifyJwt(await jwt({ ...good(), iss: 'https://evil.example/auth/v1' })), null, 'another issuer');
    assertEquals(await verifyJwt(await jwt({ ...good(), aud: 'anon' })), null, 'not a signed-in user');
    const noSession: Record<string, unknown> = good(); delete noSession.session_id;
    assertEquals(await verifyJwt(await jwt(noSession)), null, 'no session id');
    assertEquals(await verifyJwt('a.b'), null, 'two parts');
    assertEquals(await verifyJwt('x'.repeat(5000)), null, 'too long');
    assertEquals(await verifyJwt(null), null, 'no token');

    // مفتاح برقم مش معروف: بيسأل Supabase مرة تانية (المفتاح ممكن يكون اتغيّر) وبعدين بيرفض
    const before = jwksCalls;
    assertEquals(await verifyJwt(await jwt(good(), { alg: 'ES256', kid: 'unknown' })), null, 'unknown kid');
    assertEquals(jwksCalls, before + 1, 'refetched the keys once');
    // التدقيق الشامل ١١ نوفمبر ٢٠٢٦: رقم مفتاح تاني مش معروف خلال دقيقة = مفيش جلب جديد (كان كل طلب مزوّر بيجيب القائمة)
    assertEquals(await verifyJwt(await jwt(good(), { alg: 'ES256', kid: 'unknown-2' })), null, 'another unknown kid');
    assertEquals(jwksCalls, before + 1, 'not fetched again within a minute');
    assertEquals(((await verifyJwt(await jwt(good()))) || {}).sub, 'user-1', 'the real key still works');
  } finally { restoreFetch(); }
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦): بوابة كل العمليات بعد الدخول (requireLogin — handler.ts) مكانش ليها اختبار: مفتاح موقّع سليم «و» جلسة
// لسه شغالة في قاعدة البيانات (الخروج من جهاز تاني أو تغيير كلمة المرور بيقفلها). الجلسة والمستخدم من المفتاح الموقّع مش من الطلب،
// و«true» بالظبط بس، وقاعدة بيانات واقعة = مفيش دخول (مقفولة وقت الشك — بس عطل بيرمي فالدالة بترد ٥٠٢، مش «مش داخل» ٤٠١: ١٢٣)، ومفتاح
// مرفوض مبيوصلش لقاعدة البيانات أصلاً
Deno.test('بوابة الدخول: مفتاح موقّع وجلسة شغالة، والجلسة من المفتاح، و«true» بالظبط، وقاعدة بيانات واقعة = مفيش دخول', async () => {
  let ok: unknown = true, asked: any[] = [];
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) {
      asked.push(JSON.parse(String(init && init.body)));
      return ok === 'down' ? json({ message: 'down' }, 500) : new Response(JSON.stringify(ok), { status: 200 });
    }
    throw new Error('unexpected fetch ' + url);
  });
  const req = async (payload: Record<string, unknown> | null) => new Request('https://x.test', { method: 'POST',
    headers: payload ? { authorization: 'Bearer ' + (await jwt(payload)) } : {}, body: JSON.stringify({ session_id: 'forged', sub: 'forged' }) });
  try {
    assertEquals(await requireLogin(await req({ ...good(), email: 'A@B.Co' })), { id: 'user-1', email: 'a@b.co' });
    assertEquals(asked, [{ p_session: 'session-1', p_user: 'user-1' }], 'the session and user come from the signed key, not the request body');
    asked = [];
    assertEquals(await requireLogin(await req(null)), null, 'no key');
    assertEquals(await requireLogin(await req({ ...good(), exp: now() - 5 })), null, 'an expired key');
    assertEquals(asked.length, 0, 'a refused key never reaches the database');
    for (const v of [false, 'true', 1, { ok: true }, null]) {
      ok = v;
      assertEquals(await requireLogin(await req(good())), null, 'session_ok ' + JSON.stringify(v) + ' is not a yes');
    }
    ok = 'down';
    await assertRejects(async () => requireLogin(await req(good())), Error, 'db 500', 'the database down: no login (closed when unsure), as an outage not a sign-out');
  } finally { restoreFetch(); }
});
// ---------- نقطة الدخول (handler.ts) — التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦) ----------
// المعالج كان جوه Deno.serve في index.ts فمكانش بيتختبر خالص. التوجيه والفحوص اللي قبل أي عملية: الطرق، وCORS للموقع بس، وحد حجم الجسم،
// والعمليات العامة بس من غير دخول (النبض والإيقاف والانضمام والدخول)، والمُشغّل بمفتاحه، وكل الباقي دخول مكتمل الأول (٤٠١) قبل ما
// يتسأل Meta عن أي حاجة، وبعد الدخول فحص المدخلات، والخطأ الداخلي ٥٠٢ من غير أي تفاصيل
Deno.test('نقطة الدخول: الطرق وCORS وحد الحجم، والعامة بس من غير دخول، والمُشغّل بمفتاحه، والخطأ من غير تفاصيل', async () => {
  const SITE_O = 'https://adscenter.online', TOK = 'EAAB' + 'x'.repeat(40), asked: string[] = [];
  let sessionOk = false, beatFails = false;
  stubFetch((url) => {
    asked.push(url);
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/beat') > -1) return beatFails ? json({ message: 'db said secret-XYZ' }, 500) : new Response('', { status: 200 });
    if (url.indexOf('/rest/v1/rpc/runner_key_check') > -1) return json(false);
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return json(sessionOk);
    if (url.indexOf('graph.facebook.com') > -1) return json({ error: { code: 190, message: 'invalid' } }, 400);
    return json({ message: 'unexpected' }, 500);
  });
  // طلب بسيط بنفس الشكل اللي المعالج بيقراه: هيدر origin ممنوع في Request جوه المتصفح (الاختبارات المحلية) فبيتشال بصمت، وHeaders لوحده مسموح
  const fake = (method: string, headers: Record<string, string>, raw = '') => ({ method, headers: new Headers(headers), text: () => Promise.resolve(raw) }) as unknown as Request;
  const post = async (body: unknown, headers: Record<string, string> = {}, raw?: string) => {
    const r = await handle(fake('POST', { origin: SITE_O, ...headers }, raw !== undefined ? raw : JSON.stringify(body)));
    return { status: r.status, body: await r.json().catch(() => null), cors: r.headers.get('access-control-allow-origin') };
  };
  try {
    // الطرق وCORS
    const opt = await handle(fake('OPTIONS', { origin: SITE_O }));
    assertEquals([opt.status, opt.headers.get('access-control-allow-origin')], [204, SITE_O]);
    const evil = await handle(fake('OPTIONS', { origin: 'https://evil.example' }));
    assertEquals(evil.headers.get('access-control-allow-origin'), null, 'another site gets no CORS');
    assertEquals((await handle(fake('GET', { origin: SITE_O }))).status, 405);
    // الجسم: JSON بس، و١٦ كيلو — إلا حفظ الإعدادات لحد ٢٥٦
    assertEquals((await post(null, {}, '{bad')).status, 400);
    assertEquals((await post(null, {}, JSON.stringify({ action: 'ping', pad: 'x'.repeat(17 * 1024) }))).status, 413, 'over 16 KB');
    assertEquals((await post(null, {}, JSON.stringify({ action: 'usettings.set', pad: 'x'.repeat(100 * 1024) }))).status, 401, 'settings may be bigger (then the login check)');
    assertEquals((await post(null, {}, JSON.stringify({ action: 'usettings.set', pad: 'x'.repeat(300 * 1024) }))).status, 413, 'but not over 256 KB');
    // العامة من غير دخول، والمُشغّل بمفتاحه بس
    const ping = await post({ action: 'ping' });
    assertEquals([ping.status, ping.cors], [200, SITE_O]);
    assertEquals((await post({ action: 'run' }, { 'x-runner-key': 'guess' })).status, 403, 'the runner only with its key');
    // كل الباقي: دخول مكتمل الأول — حتى لو الطلب فيه مفتاح Meta، مفيش سؤال لـ Meta قبل الدخول
    for (const action of ['seen', 'list', 'save', 'selfcheck', 'testmail', 'digest.preview', 'digest.previewSummary', 'digest.status', 'meta.seal', 'meta.renew',
      'usettings.get', 'usettings.set', 'settings.get', 'episodes.sync', 'episodes.decide', 'episodes.amounts',
      // المتجر وفريقه (٢٧ نوفمبر ٢٠٢٦): كل عمليات «store.» بدخول — الدعوة بس من غير دخول (invite.*)
      'store.list', 'store.create', 'store.team', 'store.invite', 'store.remove', 'store.role', 'store.leave', 'store.transfer', 'store.delete', 'nonsense', '']) {
      asked.length = 0;
      const r = await post({ action, token: TOK, accountId: 'act_1', viewKey: 'meta:act_1' });
      assertEquals([r.status, r.body], [401, { error: 'login', code: 'LOGIN' }], JSON.stringify(action));
      assert(asked.every((u) => u.indexOf('graph.facebook.com') < 0), action + ': nothing asked of Meta before the login check');
    }
    // بعد الدخول: مفتاح Meta بشكل غلط قبل أي حاجة، وعملية مش معروفة، والحساب والعرض بالشكل الصحيح بس، ورفض Meta = مفيش كتابة
    sessionOk = true;
    const auth = { authorization: 'Bearer ' + (await jwt(good())) };
    assertEquals((await post({ action: 'nonsense' }, auth)).body, { error: 'token' }, 'a malformed Meta key first');
    assertEquals((await post({ action: 'nonsense', token: TOK }, auth)).body, { error: 'action' });
    assertEquals((await post({ action: 'seen', token: TOK, accountId: 'act_x' }, auth)).body, { error: 'account' });
    assertEquals((await post({ action: 'list', token: TOK, viewKey: 'google:1' }, auth)).body, { error: 'view' }, 'only Meta views are kept on the server');
    asked.length = 0;
    assertEquals((await post({ action: 'seen', token: TOK, accountId: 'act_1' }, auth)).body, { error: 'not verified' });
    assert(!asked.some((u) => u.indexOf('touch_account') > -1), 'Meta said no: nothing written');
    // الخطأ الداخلي: ٥٠٢ من غير أي تفاصيل (ولا رسالة قاعدة البيانات)
    beatFails = true;
    const up = await post({ action: 'ping' });
    assertEquals([up.status, up.body], [502, { error: 'upstream' }]);
  } finally { restoreFetch(); }
});
// إجابة «هل كان التشخيص صحيحاً؟» (save — cleanEntry): أي حقل غريب بيترفض أو بيتشال قبل قاعدة البيانات، والمستخدم من الدخول مش من الطلب.
// و(١١٧) الملاحظة كانت بتتحفظ بالمحارف المخفية (علامات الاتجاه والصفرية العرض) خلافاً لكل النصوص التانية — دلوقتي بتتشال، والسطور بتفضل
Deno.test('إجابة التشخيص: الحقول الغريبة بتترفض أو بتتشال، والمستخدم من الدخول، والملاحظة من غير محارف مخفية وسطورها باقية', async () => {
  const TOK = 'EAAB' + 'x'.repeat(40), saved: any[] = [];
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return json(true);
    if (url.indexOf('graph.facebook.com') > -1) return json({ id: 'act_1', name: 'A', currency: 'SAR', timezone_name: 'Asia/Riyadh' });
    if (url.indexOf('/rest/v1/feedback') > -1) { saved.push(JSON.parse(String(init && init.body))); return new Response(null, { status: 201 }); }
    return json({ message: 'unexpected' }, 500);
  });
  const auth = { authorization: 'Bearer ' + (await jwt(good())) };
  const save = async (entry: unknown, info: unknown = {}) => {
    const r = await handle(({ method: 'POST', headers: new Headers(auth), text: () => Promise.resolve(JSON.stringify({ action: 'save', token: TOK, viewKey: 'meta:act_1', entry, info })) }) as unknown as Request);
    return [r.status, await r.json()];
  };
  const ok = { block: 'why|cpa', since: '2026-11-01', until: '2026-11-07', verdict: 'no', reasons: ['price', 'evil', 'stock'], note: 'السعر\u202e اتغيّر\r\nوالمخزون\u200b خلص', at: '2099-01-01T00:00:00Z', user_id: 'forged' };
  try {
    assertEquals(await save(ok, { kind: 'why', title: 'عنوان\u2066', head: 'cpa', lang: 'ar' }), [200, { ok: true }]);
    const row = saved[0];
    assertEquals([row.user_id, row.view_key, row.block, row.verdict, row.reasons, row.block_kind, row.head_type, row.lang], ['user-1', 'meta:act_1', 'why|cpa', 'no', ['stock', 'price'], 'why', 'cpa', 'ar'],
      'the user from the login; unknown reasons dropped, the rest in the known order');
    assertEquals(row.note, 'السعر  اتغيّر\nوالمخزون  خلص', 'hidden characters out, lines kept');
    assertEquals(row.block_title, 'عنوان ');
    assert(Date.parse(row.answered_at) <= Date.now(), 'an answer time in the future becomes the time it arrived');
    // كل حقل غلط = ٤٠٠ ومفيش كتابة
    for (const bad of [null, { ...ok, block: '' }, { ...ok, block: 'a\u0001b' }, { ...ok, block: 'x'.repeat(201) }, { ...ok, since: '2026-02-30' }, { ...ok, until: '2026-10-31' },
      { ...ok, since: '1/11/2026' }, { ...ok, verdict: 'maybe' }]) {
      assertEquals(await save(bad), [400, { error: 'entry' }], JSON.stringify(bad && { block: (bad as any).block, since: (bad as any).since, until: (bad as any).until, verdict: (bad as any).verdict }));
    }
    assertEquals(saved.length, 1, 'nothing written from a bad answer');
    // معلومات الكتلة الغريبة بتتشال من غير ما ترفض الإجابة
    assertEquals(await save(ok, { kind: 'evil', head: 'a b', lang: 'fr' }), [200, { ok: true }]);
    assertEquals([saved[1].block_kind, saved[1].head_type, saved[1].lang, saved[1].block_title], [null, null, null, null]);
  } finally { restoreFetch(); }
});
// الفحص الذاتي والرسالة التجريبية (لمدير التطبيق بس): الرد بيقول السر موجود وشكله سليم من غير أي جزء منه، وأسماء المتغيرات من غير قيمها،
// والرسالة التجريبية لعنوان الدعم الثابت بس (مبتاخدش مستلم من الطلب — مش أداة إرسال لأي حد)
Deno.test('الفحص الذاتي والرسالة التجريبية: للمدير بس، من غير أي قيمة سر في الرد، والمستلم ثابت', async () => {
  const TOK = 'EAAB' + 'x'.repeat(40), mails: any[] = [], hadResend = Deno.env.get('RESEND_API_KEY');
  Deno.env.set('RESEND_API_KEY', 're_SECRET_resend_value_123');
  let admin = true;
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return json(true);
    if (url.indexOf('/roles?') > -1) return json({ data: [{ user: '111', role: 'administrators' }] });
    if (url.indexOf('/me?') > -1) return json({ id: admin ? '111' : '222' });
    if (url.indexOf('api.resend.com/domains') > -1) return json({ data: [{ name: 'adscenter.online', status: 'verified', region: 'eu-west-1' }] });
    if (url.indexOf('api.resend.com/emails') > -1) { mails.push(JSON.parse(String(init && init.body))); return json({ id: 'm1' }); }
    return json({ message: 'unexpected' }, 500);
  });
  const auth = { authorization: 'Bearer ' + (await jwt(good())) };
  const call = async (action: string, extra: Record<string, unknown> = {}) => {
    const r = await handle(({ method: 'POST', headers: new Headers(auth), text: () => Promise.resolve(JSON.stringify({ action, token: TOK, ...extra })) }) as unknown as Request);
    return [r.status, await r.json()];
  };
  try {
    const [st, out] = await call('selfcheck');
    assertEquals([st, out.ok, out.metaSecretValid, out.tokenKey.set, out.tokenKey.ok, out.metaSecret.set, out.resend.set, out.resend.domains[0].status], [200, true, true, true, true, true, true, 'verified']);
    assert(out.custom.indexOf('META_APP_SECRET') > -1 && out.custom.indexOf('RESEND_API_KEY') > -1, 'variable names are listed');
    const text = JSON.stringify(out);
    for (const secret of [Deno.env.get('TOKEN_ENC_KEY') as string, Deno.env.get('META_APP_SECRET') as string, 're_SECRET_resend_value_123']) {
      assert(text.indexOf(secret) < 0 && text.indexOf(secret.slice(0, 8)) < 0, 'no secret value, not even its start, in the reply');
    }
    // الرسالة التجريبية: لعنوان الدعم بس، حتى لو الطلب فيه مستلم
    assertEquals((await call('testmail', { to: 'someone@evil.example', email: 'someone@evil.example' }))[0], 200);
    assertEquals(mails.map((m) => m.to), [['support@adscenter.online']]);
    // غير المدير: ٤٠٣ ومفيش رسالة
    admin = false;
    assertEquals((await call('selfcheck'))[0], 403);
    assertEquals([(await call('testmail'))[0], mails.length], [403, 1]);
  } finally {
    restoreFetch();
    if (hadResend === undefined) Deno.env.delete('RESEND_API_KEY'); else Deno.env.set('RESEND_API_KEY', hadResend);
  }
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦): «نسيت كلمة المرور» على الخادم (forgotMail) مكانش ليه أي اختبار — والرد واحد في كل الحالات (التدقيق
// ١١ نوفمبر، ٢: فرق الزمن كان بيقول مين مسجّل). بريد مش مسموح له مبيوصلوش حاجة، ورابط واحد كل دقيقتين و٥ في اليوم، وأول مرة الحساب
// بيتعمل، والرابط على موقعنا بالرمز اللي شكله سليم بس (رمز غريب عمره ما يدخل رابط)
Deno.test('نسيت كلمة المرور: رد واحد في كل الحالات، والرابط للمسموح له بس، ودقيقتين بين الرسائل و٥ في اليوم، وأول مرة الحساب بيتعمل', async () => {
  const st = { access: true, userId: 'u1' as string | null, log: [] as any[], made: [] as any[], links: 0, hashed: 'abcDEF_123-xyz', mails: [] as any[], logged: [] as any[] };
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    const body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (url.indexOf('api.resend.com') > -1) { st.mails.push(body); return json({ id: 'm' + st.mails.length }); }
    if (url.indexOf('/rest/v1/app_access') > -1) return json(st.access ? [{ role: 'pilot' }] : []);
    if (url.indexOf('/rest/v1/auth_mail_log') > -1) {
      if (init && init.method === 'POST') { st.logged.push(body); return new Response(null, { status: 201 }); }
      return json(st.log);
    }
    if (url.indexOf('/rest/v1/rpc/auth_user_id') > -1) return json(st.userId);
    if (url.indexOf('/auth/v1/admin/users') > -1) { st.made.push(body); return json({ id: 'new' }); }
    if (url.indexOf('/auth/v1/admin/generate_link') > -1) { st.links++; return json({ properties: { hashed_token: st.hashed } }); }
    return json({ message: 'unexpected ' + url }, 500);
  });
  const forgot = async (email: string, lang = 'ar') => {
    const r = await handleLogin('login.forgot', { email, lang }, new Request('https://x.test'), null);
    return [r.status, await r.json()];
  };
  try {
    // بريد مش مسموح له: «تم» زي أي حد، ومفيش رابط ولا حساب
    st.access = false;
    assertEquals(await forgot('who@x.example'), [200, { ok: true }]);
    assertEquals([st.mails.length, st.links, st.made.length], [0, 0, 0], 'not allowed: nothing sent, nothing made');
    // مسموح له، أول مرة: الحساب بيتعمل (بريد مأكَّد — هو اللي هيستقبل الرابط) والرابط على موقعنا
    st.access = true; st.userId = null;
    assertEquals(await forgot('Sara@X.example', 'en'), [200, { ok: true }]);
    assertEquals(st.made, [{ email: 'sara@x.example', email_confirm: true }]);
    assertEquals([st.mails.length, st.mails[0].to, st.mails[0].subject], [1, ['sara@x.example'], 'Set your Ads Center password']);
    assert(st.mails[0].html.indexOf('href="https://adscenter.online/login?reset=abcDEF_123-xyz&amp;lang=en"') > -1, 'the link on our site, escaped in the button');
    assert(st.mails[0].text.indexOf('https://adscenter.online/login?reset=abcDEF_123-xyz&lang=en') > -1, 'and in the plain text');
    assertEquals(st.logged, [{ email: 'sara@x.example', kind: 'password' }]);
    // الحساب موجود: مفيش حساب جديد، والرسالة بالعربي
    st.userId = 'u1'; st.made = []; st.mails = [];
    await forgot('sara@x.example');
    assertEquals([st.made.length, st.mails.length, st.mails[0].subject], [0, 1, 'إنشاء كلمة مرور الدخول إلى Ads Center']);
    // آخر رابط من أقل من دقيقتين، أو ٥ في آخر ٢٤ ساعة: مفيش رابط جديد — والرد «تم» برضه
    st.mails = [];
    st.log = [{ sent_at: new Date(Date.now() - 60000).toISOString() }];
    assertEquals(await forgot('sara@x.example'), [200, { ok: true }]);
    st.log = Array.from({ length: 5 }, (_, i) => ({ sent_at: new Date(Date.now() - (i + 1) * 3600000).toISOString() }));
    assertEquals(await forgot('sara@x.example'), [200, { ok: true }]);
    assertEquals(st.mails.length, 0, 'within two minutes, or the fifth today: no new link');
    st.log = [{ sent_at: new Date(Date.now() - 3 * 60000).toISOString() }];
    await forgot('sara@x.example');
    assertEquals(st.mails.length, 1, 'after two minutes: a new link');
    // رمز الرابط بشكل غريب: مفيش رسالة، والرد «تم»
    st.mails = []; st.log = []; st.hashed = 'x"><script>';
    assertEquals(await forgot('sara@x.example'), [200, { ok: true }]);
    assertEquals(st.mails.length, 0, 'an odd token never goes into a link');
    // بريد بشكل غلط: ٤٠٠ قبل أي بحث
    assertEquals((await forgot('nope'))[0], 400);
  } finally { restoreDigestEnv(); }
});

// التدقيق الشامل ١١ نوفمبر ٢٠٢٦ (NIST SP 800-63B §5.2.2): عدّاد المحاولات كان بيتقري وبعدين يتكتب، فطلبات في نفس اللحظة تعدّي الحد،
// ومفيش حد لكل مستخدم عبر جلساته. دلوقتي الخصم في قاعدة البيانات قبل المقارنة (login_try)
Deno.test('رمز الدخول: المحاولة بتتخصم في قاعدة البيانات قبل المقارنة، وحد اليوم بيقفل، وقاعدة بيانات من غير الدالة بتكمّل بالعدّ القديم', async () => {
  const hash = await linkSig('ads-center/login-code/v1:', 'session-1:123456');
  let tryReply: unknown = 3, tryStatus = 200, saved: any[] = [], tries = 0;
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/app_access') > -1) return json([{ role: 'pilot' }]);
    if (url.indexOf('/rest/v1/login_sessions') > -1) {
      if (init && init.method === 'POST') { saved.push(JSON.parse(String(init.body))); return new Response(null, { status: 201 }); }
      return json([{ session_id: 'session-1', user_id: 'user-1', code_hash: hash, code_expires_at: new Date(Date.now() + 60000).toISOString(),
        attempts: 2, sends: 1, verified_at: null }]);
    }
    if (url.indexOf('/rest/v1/rpc/login_try') > -1) { tries++; return tryStatus === 200 ? json(tryReply) : json({ code: 'PGRST202' }, tryStatus); }
    throw new Error('unexpected fetch ' + url);
  });
  const call = async (code: string) => {
    const req = new Request('https://x.test/', { method: 'POST', headers: { authorization: 'Bearer ' + (await jwt(good())) } });
    const r = await handleLogin('login.verify', { code }, req, null);
    return { status: r.status, body: await r.json() };
  };
  try {
    // رمز غلط: المحاولة اتخصمت الأول (التالتة من خمسة)، والباقي من العدّاد اللي رجع من قاعدة البيانات — مش من القراءة اللي قبلها
    assertEquals(await call('000000'), { status: 400, body: { error: 'code', left: 2 } });
    assertEquals([tries, saved.length], [1, 0], 'counted in the database, no read-then-write');
    // الرمز الصح: الجلسة بتتأكد
    const ok = await call('123456');
    assertEquals([ok.status, ok.body.verified, saved.length, !!saved[0].verified_at], [200, true, 1, true]);
    // محاولات الرمز خلصت (الدالة مرجّعتش رقم)، وحد اليوم للمستخدم (-1): مفيش تأكيد حتى بالرمز الصح
    tryReply = null;
    assertEquals(await call('123456'), { status: 429, body: { error: 'tries' } });
    tryReply = -1;
    assertEquals(await call('123456'), { status: 429, body: { error: 'locked' } });
    assertEquals(saved.length, 1, 'nothing verified past the limits');
    // قاعدة بيانات لسه من غير الدالة (٤٠٤ — الترحيل ماتطبّقش): العدّ القديم بيكمّل والدخول مبيقفش
    tryStatus = 404; saved = [];
    assertEquals(await call('000000'), { status: 400, body: { error: 'code', left: 2 } });
    assertEquals(saved.map((x) => x.attempts), [3], 'the old counter');
    assertEquals([counterMissing(new Error('db 404 {}')), counterMissing(new Error('db 500 boom'))], [true, false]);
  } finally { restoreFetch(); }
});
// صفحة الدخول (٨ ديسمبر ٢٠٢٦): «بدخولك توافق على شروط الاستخدام وسياسة الخصوصية» — تأكيد الرمز بنسخة الشروط الجديدة بيحفظ الموافقة على السياسة
// المحدّثة (سجل «ما حققته» لـ Google بيبدأ بيها — value.ts valueOn). صفحة قديمة أو نسخة أقدم أو شكل غريب أو رمز غلط = مفيش حفظ، وفشل الحفظ مبيوقفش الدخول
Deno.test('رمز الدخول: نسخة الشروط اللي صفحة الدخول عرضتها بتتحفظ موافقة على السياسة المحدّثة، ومن غيرها أو بنسخة أقدم مفيش حاجة، وفشل الحفظ مبيوقفش الدخول', async () => {
  const hash = await linkSig('ads-center/login-code/v1:', 'session-1:123456');
  const applies: any[] = [], errs: string[] = [], logErr = console.error;
  let applyFails = false;
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/app_access') > -1) return json([{ role: 'pilot' }]);
    if (url.indexOf('/rest/v1/login_sessions') > -1) {
      if (init && init.method === 'POST') return new Response(null, { status: 201 });
      return json([{ session_id: 'session-1', user_id: 'user-1', code_hash: hash, code_expires_at: new Date(Date.now() + 60000).toISOString(), attempts: 0, sends: 1, verified_at: null }]);
    }
    if (url.indexOf('/rest/v1/rpc/login_try') > -1) return json(1);
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) {
      applies.push(JSON.parse(String(init && init.body)));
      return applyFails ? json({ message: 'down' }, 500) : json({ all: {} });
    }
    throw new Error('unexpected fetch ' + url);
  });
  const call = async (body: Record<string, unknown>) => {
    const req = new Request('https://x.test/', { method: 'POST', headers: { authorization: 'Bearer ' + (await jwt(good())) } });
    const r = await handleLogin('login.verify', body, req, null);
    return [r.status, (await r.json()).verified];
  };
  console.error = (...a: unknown[]) => { errs.push(a.map(String).join(' ')); };
  try {
    assertEquals(await call({ code: '123456', terms: VALUE3_CONSENT_FROM }), [200, true]);
    assertEquals(applies, [{ p_user: 'user-1', p_base: null, p_changes: { prefs: { valueAck3: true } }, p_goals: null, p_asked: false }]);
    applies.length = 0;
    // نسخة ١٣ ديسمبر ٢٠٢٦ (القراءة اليومية لحسابات Google) أو أحدث: الاتنين مع بعض
    for (const terms of [VALUE4_CONSENT_FROM, '2027-01-05']) {
      assertEquals(await call({ code: '123456', terms }), [200, true]);
      assertEquals(applies.map((a) => a.p_changes), [{ prefs: { valueAck3: true, valueAck4: true } }], terms);
      applies.length = 0;
    }
    for (const body of [{ code: '123456' }, { code: '123456', terms: '2026-11-26' }, { code: '123456', terms: 'x' + VALUE3_CONSENT_FROM }, { code: '123456', terms: 20261231 }]) {
      assertEquals(await call(body), [200, true], JSON.stringify(body));
    }
    assertEquals((await call({ code: '000000', terms: VALUE3_CONSENT_FROM }))[0], 400);
    assertEquals(applies.length, 0, 'no new terms (or a wrong code): no consent saved');
    applyFails = true;
    assertEquals(await call({ code: '123456', terms: VALUE3_CONSENT_FROM }), [200, true], 'saving failed: still signed in');
    assertEquals([applies.length, errs.some((e) => e.indexOf('sign-in terms not saved') > -1)], [1, true]);
  } finally { console.error = logErr; restoreFetch(); }
});

// ---------- metalink.ts ----------
Deno.test('ربط Meta المحفوظ على الجهاز: بيرجع لنفس حساب الدخول بس، وطول ما Meta قابلاه', async () => {
  let me: 'ok' | 'revoked' | 'down' = 'ok';
  stubFetch((url) => {
    if (url.indexOf('/oauth/access_token') > -1) return json({ access_token: 'LONGTOKEN_abcdefghijklmnopqrstuvwxyz', expires_in: 60 * 86400 });
    if (url.indexOf('/me?') > -1) {
      if (me === 'down') throw new TypeError('network down');
      return me === 'ok' ? json({ id: '42' }) : json({ error: { code: 190, message: 'expired' } }, 400);
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const sealed = await handleMetaLink('meta.seal', { token: 'SHORTTOKEN_abcdefghijklmnop' }, 'user-a', null);
    assertEquals(sealed.status, 200);
    const j = await sealed.json();
    assertEquals(j.access_token, 'LONGTOKEN_abcdefghijklmnopqrstuvwxyz');
    assertMatch(j.sealed, /^m1\./);

    const renew = (sealedText: string, user: string) => handleMetaLink('meta.renew', { sealed: sealedText }, user, null);
    const ok = await renew(j.sealed, 'user-a');
    assertEquals(ok.status, 200);
    assertEquals((await ok.json()).access_token, 'LONGTOKEN_abcdefghijklmnopqrstuvwxyz');

    assertEquals((await renew(j.sealed, 'user-b')).status, 410, 'another sign-in account cannot open it');
    const parts = j.sealed.split('.');
    const flipped = parts[2].charAt(5) === 'A' ? 'B' : 'A';
    assertEquals((await renew(parts[0] + '.' + parts[1] + '.' + parts[2].slice(0, 5) + flipped + parts[2].slice(6), 'user-a')).status, 410, 'tampered');
    assertEquals((await renew('garbage', 'user-a')).status, 410, 'not a sealed link');

    me = 'revoked';
    assertEquals((await renew(j.sealed, 'user-a')).status, 410, 'Meta rejected the token');
    me = 'down';
    assertEquals((await renew(j.sealed, 'user-a')).status, 502, 'Meta unreachable is not the same as rejected');
  } finally { restoreFetch(); }
});

// ---------- runner.ts ----------
Deno.test('حدود Meta: مستوى الوصول وأعلى استهلاك من ترويسات الرد (من غير أي بيانات حساب)', () => {
  const u = freshUsage();
  readUsage(new Headers({ 'x-ad-account-usage': JSON.stringify({ acc_id_util_pct: 42, reset_time_duration: 120, ads_api_access_tier: 'development_access' }) }), u);
  readUsage(new Headers({ 'x-business-use-case-usage': JSON.stringify({ '123': [{ type: 'ads_insights', call_count: 7, total_cputime: 55, total_time: 3, estimated_time_to_regain_access: 0 }] }) }), u);
  readUsage(new Headers({ 'x-ad-account-usage': 'not json' }), u);
  readUsage(new Headers(), u);
  assertEquals(u, { tier: 'development_access', accPct: 42, bucPct: 55, appPct: 0, regainMin: 0, calls: 4 });
  // الاسم اللي في الصفحة الرسمية، والحجب
  readUsage(new Headers({ 'x-business-use-case': JSON.stringify({ '1': [{ call_count: 100, estimated_time_to_regain_access: 5 }] }) }), u);
  assertEquals([u.bucPct, u.regainMin, u.calls], [100, 5, 5]);
  // حد التطبيق كله (٣١ أكتوبر — المُشغّل بيوقف حسابات Meta في التشغيل لما يقرب منه): أعلى نسبة من الثلاثة
  readUsage(new Headers({ 'x-app-usage': JSON.stringify({ call_count: 12, total_cputime: 80, total_time: 30 }) }), u);
  assertEquals(u.appPct, 80);
});
// الملخص بحسابات كتير (٣١ أكتوبر ٢٠٢٦): التخطيط من غير المحرك، ومفاتيح الفترات، وإمتى العاجل يتبعت، وشكل الرسالة المختصر
Deno.test('التواريخ من غير المحرك ومفاتيح فترات الملخص', () => {
  assertEquals([addDays('2026-10-31', 1), addDays('2026-03-01', -1), addDays('2024-03-01', -1)], ['2026-11-01', '2026-02-28', '2024-02-29']);
  assertEquals([daysBetween('2026-10-25', '2026-11-04'), daysBetween('2026-11-04', '2026-10-25')], [10, -10]);
  // الأربعاء بعد ملخص الأحد = الأحد–الثلاثاء، وأول ملخص (أو بعد انقطاع طويل) = من آخر يوم ملخص في الجدول
  assertEquals(summaryWindow([0, 3], '2026-10-24', '2026-10-28', 3), { since: '2026-10-25', until: '2026-10-27' });
  assertEquals(summaryWindow([0, 3], null, '2026-10-28', 3), { since: '2026-10-25', until: '2026-10-27' });
  assertEquals(summaryWindow([0, 3], '2026-10-27', '2026-10-28', 3), null, 'already covered');
  const w = { since: '2026-11-01', until: '2026-11-03' };
  assertEquals([windowKey(w), keyWindow(windowKey(w)), keyWindow('bad'), keyWindow(null)], ['2026-11-01..2026-11-03', w, null, null]);
  assertEquals([monthWindow('2026-02'), monthWindow('2024-02'), monthWindow('2026-13x')],
    [{ since: '2026-02-01', until: '2026-02-28', month: '2026-02' }, { since: '2024-02-01', until: '2024-02-29', month: '2024-02' }, null]);
});
// ر٥ (مراجعة ١ نوفمبر): ميعاد الملخص بتوقيت المستخدم، وحساب بتوقيت متأخر يومه الأخير لسه مخلصش — قسمه بيستنى
Deno.test('قسم الملخص بيستنى لحد ما آخر يوم في الفترة يكمل بتوقيت الحساب نفسه', () => {
  const today = (tz: string) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
  const ahead = 'Pacific/Kiritimati', behind = 'Pacific/Pago_Pago';   // +14 و-11: الفرق ٢٥ ساعة
  assert(!windowComplete({ until: today(ahead) }, behind), 'a day that has not ended there yet');
  assert(!windowComplete({ until: today(behind) }, behind), 'today is never complete');
  assert(windowComplete({ until: addDays(today(behind), -1) }, ahead), 'yesterday there is over everywhere ahead');
});
Deno.test('العاجل بيستنى باقي حسابات المستخدم (محجوز أو عليه فحص) بحد أقصى ربع ساعة', () => {
  const now = Date.parse('2026-10-31T12:00:00Z'), ago = (min: number) => new Date(now - min * 60000).toISOString();
  const done: { checked_at: string | null; claimed_until?: string | null }[] = [{ checked_at: ago(5) }, { checked_at: ago(10), claimed_until: ago(1) }];
  assert(urgentReady(done, now - 60000, true, now), 'the hour\'s checks are done');
  assert(!urgentReady(done.concat([{ checked_at: ago(55) }]), now - 60000, true, now), 'an account still due this hour');
  assert(urgentReady(done.concat([{ checked_at: ago(55) }]), now - 60000, false, now), 'at night no check is coming');
  assert(!urgentReady(done.concat([{ checked_at: ago(1), claimed_until: new Date(now + 60000).toISOString() }]), now - 60000, true, now), 'one being checked now');
  assert(urgentReady(done.concat([{ checked_at: null }]), now - 16 * 60000, true, now), 'at most a quarter of an hour');
});
Deno.test('رسالة الملخص بحسابات كتير: التفاصيل للحسابات اللي محتاجة انتباه بس', () => {
  assertEquals([needsAttention({ sum: { composed: { tone: 'bad' } } }), needsAttention({ sum: { composed: { tone: 'mixed' } } }),
    needsAttention({ sum: { composed: { tone: 'good' } } }), needsAttention({ sum: { composed: { tone: 'neutral' } } })], [true, true, false, false]);
});

// مراجعة المرحلة ٢ (١٧ أكتوبر — Google SRE، فصل ٢٢): كل طلب Meta في المُشغّل له مهلة، ومفيش طلب بيتبعت بعد نهاية التشغيل
Deno.test('مهلة طلبات Meta في المُشغّل: ٤٠ ثانية، أو اللي فاضل للتشغيل، ومفيش طلب بعد النهاية', () => {
  const now = 1_000_000;
  assertEquals(callTimeout(0, now), 40000, 'previews: no run deadline, the per-call timeout only');
  assertEquals(callTimeout(now + 100000, now), 40000, 'plenty of time left');
  assertEquals(callTimeout(now + 4000, now), 4000, 'only what is left of the run');
  let threw = '';
  try { callTimeout(now, now); } catch (e) { threw = String((e as Error).message); }
  assertEquals(threw, 'run deadline', 'no call after the run deadline');
});


// ---------- دورة حياة التنبيه العاجل (المراجعة الثانية للمرحلة ٥) ----------
Deno.test('بصمة المشكلة بالعيلة: أنواع أداء الإعلان كلها بصمة واحدة، وإنفاق الحساب واحدة، والباقي بنوعه', () => {
  for (const k of ['waste', 'waste-week', 'loss', 'cost-max', 'cpr', 'fatigue', 'waste-early', 'drop', 'spike', 'waste-new']) assertEquals(familyOf(k), 'perf', k);
  assertEquals([familyOf('acct-zero'), familyOf('acct-drop')], ['acct-spend', 'acct-spend']);
  for (const k of ['top-stopped', 'stopped', 'tracking-off', 'link-broken', 'big-edit', 'connection', 'expiry', 'spend-cap-near']) assertEquals(familyOf(k), k, k);
});
Deno.test('البصمات القديمة بنوعها («loss») بتتقري تحت مفتاح عيلتها — المفتوح يكسب، وبين المفتوحين الأقدم', () => {
  const row = (kind: string, first: string, resolved: string | null) => ({ kind, object_id: '7', first_at: first, last_sent_at: first, last_seen_at: first, times_sent: 1, resolved_at: resolved });
  const m = markMap([row('waste', '2026-10-01T00:00:00Z', '2026-10-02T00:00:00Z'), row('loss', '2026-10-05T00:00:00Z', null), row('cpr', '2026-10-06T00:00:00Z', null)]);
  assertEquals(Object.keys(m), ['perf|7']);
  assertEquals(m['perf|7'].kind, 'loss');
  // وبيتحدّث بنفس صفه القديم (kind زي ما هو) — مفيش بريد «جديد» عن مشكلة اتبعتت قبل التغيير
  assertEquals(markMap([row('connection', '2026-10-01T00:00:00Z', null)])['connection|7'].kind, 'connection');
});
Deno.test('«حُلّت» بس لما المشكلة تختفي فعلاً: «مهم» = لسه قائمة، ومصدر فشل = منعرفش، وغياب ٢٤ ساعة = حُلّت', () => {
  const now = Date.parse('2026-10-24T12:00:00Z'), ok = { site: false, edits: false, links: false };
  const old = { kind: 'perf', last_code: 'waste', last_seen_at: '2026-10-23T06:00:00Z' };       // ٣٠ ساعة
  const recent = { kind: 'perf', last_code: 'waste', last_seen_at: '2026-10-24T06:00:00Z' };    // ٦ ساعات
  assertEquals(resolveNow(old, false, ok, now), 'resolve');
  assertEquals(resolveNow(recent, false, ok, now), 'keep');
  // نزلت «مهم» (حد «عاجل» اتحرك): لسه قائمة — كانت «حُلّت» بعد ٢٤ ساعة ثم «عاجل» جديد لما ترجع
  assertEquals(resolveNow(old, true, ok, now), 'seen');
  // طلب الموقع فشل في الفحص ده: «التتبّع متوقف» مبيتقفلش — والروابط لوحدها
  const track = { kind: 'tracking-off', last_code: 'tracking-off', last_seen_at: '2026-10-23T06:00:00Z' };
  assertEquals(resolveNow(track, false, { site: true, edits: false, links: false }, now), 'keep');
  assertEquals(resolveNow(track, false, { site: false, edits: false, links: true }, now), 'resolve');
  assertEquals(resolveNow({ kind: 'link-broken', last_seen_at: '2026-10-23T06:00:00Z' }, false, { site: false, edits: false, links: true }, now), 'keep');
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦): قرار العاجل (urgentPass) مكانش ليه أي اختبار — وهو اللي بينفّذ الوعد اللي العميل شايفه في
// الرسالة: «لن تصلك رسالة أخرى عن هذا التنبيه وحده إلا تذكيراً واحداً إذا استمر يومين». الجديد بيتبعت (والمكرر في نفس التشغيل مرة)،
// والمستمر بعد يومين تذكير واحد بنصه الحالي، وبعدها «لسه قائم» بس، واللي اتقفل «حُلّت» ورجع جديد، واللي اختفى بيتقفل بقاعدة resolveNow،
// وتنبيهات النظام (الربط) مبتتقفلش هنا
Deno.test('قرار العاجل: الجديد مرة، وتذكير واحد بعد يومين، وبعدها «قائم» بس، واللي اختفى بيتقفل بقاعدة resolveNow', () => {
  const H = 3600000, now = Date.now(), ago = (h: number) => new Date(now - h * H).toISOString();
  const fam = familyOf('cpr'), famT = familyOf('tracking-off');
  const mark = (kind: string, obj: string, o: Record<string, unknown> = {}) =>
    ({ kind, object_id: obj, first_at: ago(100), last_sent_at: ago(10), last_seen_at: ago(1), times_sent: 1, resolved_at: null as string | null, last_code: 'cpr', ...o });
  const al = (obj: string, title = 'T-' + obj) => ({ code: 'cpr', adId: obj, title, adName: 'N-' + obj });
  const marks: Record<string, any> = {
    [fam + '|Y']: mark(fam, 'Y', { last_sent_at: ago(49) }),                     // اتبعت مرة من ٤٩ ساعة: تذكير
    [fam + '|Y2']: mark(fam, 'Y2', { last_sent_at: ago(47) }),                   // من ٤٧ ساعة: لسه بدري — قائم
    [fam + '|Z']: mark(fam, 'Z', { times_sent: 2, last_sent_at: ago(200) }),     // اتبعت مرتين: قائم بس مهما طال
    [fam + '|W']: mark(fam, 'W', { resolved_at: ago(30) }),                      // اتقفلت «حُلّت» ورجعت: جديد
    [fam + '|V']: mark(fam, 'V'),                                                // مش عاجل دلوقتي بس «مهم»: لسه ظاهرة
    [fam + '|U']: mark(fam, 'U', { last_seen_at: ago(25) }),                     // اختفت ٢٥ ساعة: حُلّت
    [fam + '|U2']: mark(fam, 'U2', { last_seen_at: ago(23) }),                   // ٢٣ ساعة: لسه
    [famT + '|S']: mark(famT, 'S', { last_code: 'tracking-off', last_seen_at: ago(30) }), // طلب الموقع فشل: منعرفش
    ['connection|act_1']: mark('connection', 'act_1', { last_seen_at: ago(500), last_code: 'connection' })  // تنبيه نظام: مش هنا
  };
  const res: any = { platform: 'meta', account: 'act_1', name: 'A', section: null };
  const keep: any[] = [], sent: any[] = [];
  urgentPass(res, { urgent: [al('X'), al('X', 'dup'), al('Y', 'worse now'), al('Y2'), al('Z'), al('W')], alive: { [fam + '|V']: true },
    failed: { site: true, edits: false, links: false } }, marks, keep, sent);
  assertEquals(res.section.fresh.map((a: any) => a.adId), ['X', 'W'], 'new, and back after «resolved»; the duplicate once');
  assertEquals(res.section.remind.map((r: any) => [r.a.adId, r.a.title]), [['Y', 'worse now']], 'one reminder, with the alert as it reads now');
  assertEquals(res.ongoing.map((o: any) => o.name), ['N-Y2', 'N-Z'], 'the rest: still ongoing');
  assertEquals(res.section.ongoing, res.ongoing);
  assertEquals(sent.map((m) => [m.object_id, m.times_sent, m.first_at === m.last_sent_at]), [['X', 1, true], ['Y', 2, false], ['W', 1, true]],
    'a fresh mark for the new; the reminder counts as the second (and last) send');
  assertEquals(keep.map((m) => [m.object_id, !!m.resolved_at]), [['Y2', false], ['Z', false], ['V', false], ['U', true]],
    'seen again (ongoing and «important»), resolved after 24h gone; not after 23h, not with a failed source, not a system alert');
  // مفيش جديد ولا تذكير: مفيش قسم (مفيش رسالة عاجلة)، والقائم بيتسجّل بس
  const res2: any = { platform: 'meta', account: 'act_1', name: 'A', section: null };
  urgentPass(res2, { urgent: [al('Z')], alive: {}, failed: { site: false, edits: false, links: false } }, { [fam + '|Z']: marks[fam + '|Z'] }, [], []);
  assertEquals([res2.section, res2.ongoing.map((o: any) => o.name)], [null, ['N-Z']]);
  // تذكير لوحده (من غير جديد): رسالة عاجلة برضه
  const res3: any = { platform: 'meta', account: 'act_1', name: 'A', section: null };
  urgentPass(res3, { urgent: [al('Y')], alive: {}, failed: { site: false, edits: false, links: false } }, { [fam + '|Y']: marks[fam + '|Y'] }, [], []);
  assertEquals([res3.section && res3.section.fresh.length, res3.section && res3.section.remind.length], [0, 1], 'a reminder alone is a message');
  // القائم واللي لسه «مهم» بيتحدّث آخر ظهورهم دلوقتي — من غيره بيتقفلوا «حُلّت» بعد ٢٤ ساعة وهم لسه ظاهرين
  const fresh = (m: any) => Date.parse(m.last_seen_at) >= now;
  assertEquals(keep.filter((m) => !m.resolved_at).map((m) => [m.object_id, fresh(m)]), [['Y2', true], ['Z', true], ['V', true]]);
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦): بوابة العمليات الإدارية (isAppAdmin — معاينة الملخص والفحص الذاتي والرسالة التجريبية) مكانش ليها
// اختبار: مدير تطبيق Meta بس (administrators) — مش المطوّر ولا مستخدم تاني ولا مفتاح من غير صاحب — والمفتاح مبيروحش غير Graph. ومن غير سر
// التطبيق، أو لو قايمة الأدوار فشلت = null (منعرفش)، والمستدعي في handler.ts بيرفض null بـ 503 زي false بـ 403: مقفولة وقت الشك
Deno.test('بوابة المدير: مدير تطبيق Meta بس، والمفتاح لـ Graph بس، ومن غير سر أو لو القايمة فشلت = منعرفش', async () => {
  const real = globalThis.fetch, hadSecret = Deno.env.get('META_APP_SECRET'), asked: string[] = [];
  let roles: any = { data: [{ user: '111', role: 'administrators' }, { user: '222', role: 'developers' }, { user: 333, role: 'administrators' }] };
  let me: any = { id: '111' };
  globalThis.fetch = ((url: string) => {
    const u = String(url);
    asked.push(u);
    const body = u.indexOf('/roles?') > -1 ? roles : (u.indexOf('/me?') > -1 ? me : null);
    return Promise.resolve(new Response(JSON.stringify(body), { status: body === 'fail' ? 500 : 200 }));
  }) as typeof fetch;
  try {
    Deno.env.delete('META_APP_SECRET');
    assertEquals([await isAppAdmin('TOKEN_A'), asked.length], [null, 0], 'no app secret: we cannot know, and nothing is asked');
    Deno.env.set('META_APP_SECRET', 'sec');
    assertEquals(await isAppAdmin('TOKEN_A'), true, 'an administrator');
    assert(asked.length > 0 && asked.every((u) => u.indexOf('https://graph.facebook.com/') === 0), 'only Graph (hosts — the key is never printed): ' + asked.map((u) => u.split('/')[2]).join(' '));
    me = { id: '222' };
    assertEquals(await isAppAdmin('TOKEN_A'), false, 'a developer is not an admin');
    me = { id: '333' };
    assertEquals(await isAppAdmin('TOKEN_A'), true, 'ids compared as text (Meta may send a number)');
    me = { id: '999' };
    assertEquals(await isAppAdmin('TOKEN_A'), false, 'another person');
    me = { error: { code: 190 } };
    assertEquals(await isAppAdmin('TOKEN_A'), false, 'a token without a person');
    me = { id: '111' }; roles = 'fail';
    assertEquals(await isAppAdmin('TOKEN_A'), null, 'the roles list failed: we cannot know');
    roles = { data: 'x' };
    assertEquals(await isAppAdmin('TOKEN_A'), null, 'a malformed roles list: we cannot know');
  } finally {
    globalThis.fetch = real;
    if (hadSecret === undefined) Deno.env.delete('META_APP_SECRET'); else Deno.env.set('META_APP_SECRET', hadSecret);
  }
});
// ---------- طلب الانضمام على الخادم (join.ts) — التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦) ----------
// النموذج عام (أي حد يبعته) والتحقق في المتصفح بيتعدّى بسهولة، فالخادم هو الحاجز — ومكانش ليه أي اختبار: التنظيف (ورابط فيسبوك بيتفتح
// من إشعار صاحب الأداة: أي دومين تاني مرفوض)، وفخ البرامج، والموافقة، وحد الساعة، والطلب المكرر، وحصة البريد؛ ورابط الدعوة الموقّع
const JOIN_ID = '1a2b3c4d-2222-3333-4444-555555555555';   // فيه حروف: الرقم بحروف كبيرة لازم يترفض
function fakeJoinDb(opts: { budget?: boolean; recent?: number; mailFails?: boolean; race?: string } = {}) {
  const store = { reqs: [] as any[], mails: [] as any[], access: [] as any[], budget: [] as string[] };
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (url.indexOf('api.resend.com') > -1) {
      if (opts.mailFails) return json({ message: 'down' }, 500);
      store.mails.push(body);
      return json({ id: 'mail-' + store.mails.length });
    }
    if (url.indexOf('/rest/v1/rpc/mail_budget_take') > -1) { store.budget.push(body.p_kind); return json(opts.budget !== false); }
    // الترقية من «member» (دعوة متجر بس) لـ«pilot» بتتسجّل بشرطها (٢٧ نوفمبر ٢٠٢٦)
    if (url.indexOf('/rest/v1/app_access') > -1) {
      store.access.push(init && init.method === 'PATCH' ? { patch: decodeURIComponent(url.split('?')[1] || ''), ...body } : body);
      return new Response(null, { status: 201 });
    }
    if (url.indexOf('/rest/v1/pilot_requests') > -1) {
      const p = new URLSearchParams(url.split('?')[1] || '');
      if (method === 'GET') {
        if (p.get('updated_at')) return json(Array.from({ length: opts.recent || 0 }, (_, i) => ({ id: 'r' + i })));
        if (p.get('status') === 'eq.new' && p.get('reminded_at') === 'is.null') {
          const range = p.getAll('created_at'), lte = range.find((x) => x.indexOf('lte.') === 0), gte = range.find((x) => x.indexOf('gte.') === 0);
          return json(store.reqs.filter((r) => r.status === 'new' && !r.reminded_at && (!lte || r.created_at <= lte.slice(4)) && (!gte || r.created_at >= gte.slice(4)))
            .sort((a, b) => (a.created_at < b.created_at ? -1 : 1) * (String(p.get('order')).indexOf('.desc') > -1 ? -1 : 1)).slice(0, Number(p.get('limit') || 1000)));
        }
        return json(store.reqs.filter((r) => p.get('email') === 'eq.' + r.email || p.get('id') === 'eq.' + r.id).slice(0, 1));
      }
      if (method === 'POST') {
        const row = { id: JOIN_ID, submissions: 1, status: 'new', created_at: new Date().toISOString(), activated_at: null, ...body };
        store.reqs.push(row);
        return json([row], 201);
      }
      if (method === 'PATCH') {
        const r = store.reqs.find((x) => p.get('id') === 'eq.' + x.id);
        // الحجز: «لسه من غير تذكير» شرط في نفس التحديث — race = تشغيل تاني حجزه في نفس اللحظة
        if (p.get('reminded_at') === 'is.null') {
          if (!r || r.reminded_at || opts.race === r.id) return json([]);
          Object.assign(r, body);
          return json([r]);
        }
        if (r) Object.assign(r, body);
        return new Response(null, { status: 204 });
      }
    }
    return json({ error: 'unexpected ' + method + ' ' + url }, 500);
  });
  return store;
}
Deno.test('طلب الانضمام: الخادم هو الحاجز — التنظيف، ورابط فيسبوك على facebook.com بس، وفخ البرامج، والموافقة، والمكرر، وحد الساعة، وحصة البريد', async () => {
  // بريد Google وSnapchat جايين من صفحة قديمة متخزّنة (اتشالوا من النموذج ٢٩ نوفمبر ٢٠٢٦): بيتجاهلوا ومبيتحفظوش
  const good = { role: 'owner_self', name: '  سارة   ك  ', business: 'متجر', store: 'shop.example/a', country: 'السعودية', platforms: ['meta', 'evil', 'snapchat', 'google'],
    fb: '@sara.k', email: 'Sara@X.example', googleEmail: 'g@x.example', snapEmail: 's@x.example', whatsapp: '+٩٦٦ ٥٠ ١٢٣ ٤٥٦٧', consent: true, ms: 9000, lang: 'en' };
  const send = async (b: Record<string, unknown>) => { const r = await handleJoin('join', b, null); return [r.status, await r.json()]; };
  try {
    // فخ البرامج: الحقل المخفي أو أسرع من ثانيتين ونص — «تم» من غير حفظ ولا بريد
    let s = fakeJoinDb();
    assertEquals(await send({ ...good, hp: 'x' }), [200, { ok: true }]);
    assertEquals(await send({ ...good, ms: 1200 }), [200, { ok: true }]);
    assertEquals([s.reqs.length, s.mails.length], [0, 0], 'a bot gets «ok» and nothing is kept');
    // كل حقل غلط بيترفض باسمه — والحاجة الأهم: رابط فيسبوك لأي دومين تاني (بيتفتح من إشعار صاحب الأداة)
    // الصفة: صاحب متجر بس من ٢٩ نوفمبر ٢٠٢٦ (OPEN_ROLES) — «مسؤول إعلانات» و«وكالة» القديمة بتترفض في طلب جديد (الوكالة بدعوة من المالك)
    const bad: [Record<string, unknown>, string][] = [
      [{ role: 'admin' }, 'role'], [{ role: '__proto__' }, 'role'], [{ role: 'media_buyer' }, 'role'], [{ role: 'agency' }, 'role'], [{ name: ' ' }, 'name'], [{ store: 'javascript:alert(1)' }, 'store'], [{ store: 'localhost' }, 'store'],
      [{ platforms: ['evil'] }, 'platforms'], [{ fb: 'https://facebook.com.evil.example/sara.k' }, 'fb'], [{ fb: 'https://www.facebook.com@evil.example/sara.k' }, 'fb'], [{ fb: 'https://evil.example/facebook.com/sara.k' }, 'fb'],
      [{ fb: 'evilfacebook.com/sara.k' }, 'fb'], [{ fb: 'evil.com/sara.k' }, 'fb'], [{ fb: "https://www.facebook.com/x'onmouseover=1" }, 'fb'], [{ fb: 'https://www.facebook.com/a(b)' }, 'fb'],
      [{ fb: 'https://www.facebook.com/profile.php?id=12' }, 'fb'], [{ email: 'x' }, 'email'],
      [{ whatsapp: '12' }, 'whatsapp'], [{ whatsapp: 'call me' }, 'whatsapp'], [{ consent: 'yes' }, 'consent']];
    for (const [patch, field] of bad) assertEquals(await send({ ...good, ...patch }), [400, { error: 'field', field }], JSON.stringify(patch));
    assertEquals(s.reqs.length, 0, 'nothing kept from a bad form');
    // السليم: متنظّف ومتحفوظ، وإشعار واحد لصاحب الأداة
    assertEquals(await send(good), [200, { ok: true }]);
    const r = s.reqs[0];
    assertEquals([r.email, r.name, r.store_url, r.fb_profile, r.platforms, r.google_email, r.snap_email, r.whatsapp, r.lang, r.consent_version, r.role],
      ['sara@x.example', 'سارة ك', 'https://shop.example/a', 'https://www.facebook.com/sara.k', ['meta', 'google', 'snapchat'], null, null, '+966 50 123 4567', 'en', '2026-12-13', 'owner_self']);
    assertEquals(s.mails.map((m) => m.to), [['support@adscenter.online']], 'one notice to the owner');
    // نفس البريد تاني على طول: الطلب بيتحدّث (٢) من غير إشعار جديد (١٠ دقايق) — وبريد Google المحفوظ قبل ٢٩ نوفمبر بيتمسح
    s.reqs[0].google_email = 'old@x.example';
    assertEquals(await send({ ...good, name: 'سارة' }), [200, { ok: true }]);
    assertEquals([s.reqs.length, s.reqs[0].submissions, s.reqs[0].name, s.mails.length, s.reqs[0].google_email], [1, 2, 'سارة', 1, null]);
    // «<script>» في رابط فيسبوك: بيتحفظ مترمّز على facebook.com (محلّل الروابط بيرمّز «<» و«>» في المسار) — مفيش «<» يوصل للإشعار
    assertEquals(await send({ ...good, fb: 'https://www.facebook.com/<script>' }), [200, { ok: true }]);
    assertEquals(s.reqs[0].fb_profile, 'https://www.facebook.com/%3Cscript%3E');
    restoreDigestEnv();
    // أكتر من ٣٠ في الساعة: «مشغول» ومفيش حفظ
    s = fakeJoinDb({ recent: 31 });
    assertEquals([await send(good), s.reqs.length], [[429, { error: 'busy' }], 0]);
    restoreDigestEnv();
    // حصة بريد اليوم خلصت: الطلب بيتحفظ والعميل بياخد «تم»، من غير إشعار (رموز الدخول والعاجل أولى بالحصة)
    s = fakeJoinDb({ budget: false });
    assertEquals([await send(good), s.reqs.length, s.mails.length, s.budget], [[200, { ok: true }], 1, 0, ['join', 'join-capped']]);
  } finally { restoreDigestEnv(); }
});
Deno.test('رابط الدعوة: بالتوقيع بس، والعرض من غير الحقول الداخلية، والتفعيل يسمح بالدخول قبل الرسالة', async () => {
  const sig = await linkSig('ads-center/join-invited/v1:', 'join:' + JOIN_ID);
  const call = async (action: string, body: Record<string, unknown>) => { const r = await handleJoin(action, body, null); return [r.status, await r.json()]; };
  try {
    const s = fakeJoinDb();
    s.reqs.push({ id: JOIN_ID, email: 'Sara@X.example', role: 'agency', name: 'سارة', business: 'B', store_url: 'https://shop.example/', country: 'C', platforms: ['meta'],
      fb_profile: null, google_email: null, snap_email: null, whatsapp: null, lang: 'ar', status: 'new', submissions: 1, activated_at: null,
      created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T09:00:00Z', consent_at: '2026-11-20T09:00:00Z' });
    // توقيع غلط، أو رقم بحروف كبيرة، أو توقيع غرض تاني (رابط الإيقاف) = رفض
    assertEquals(await call('join.peek', { id: JOIN_ID, sig: sig.slice(0, -1) + (sig.slice(-1) === 'A' ? 'B' : 'A') }), [403, { error: 'link' }]);
    assertEquals(await call('join.peek', { id: JOIN_ID.toUpperCase(), sig }), [403, { error: 'link' }]);
    assertEquals(await call('join.peek', { id: JOIN_ID, sig: await linkSig('ads-center/stop-link/v1:', 'join:' + JOIN_ID) }), [403, { error: 'link' }]);
    assertEquals(await call('join.peek', { id: '99999999-2222-3333-4444-555555555555', sig: await linkSig('ads-center/join-invited/v1:', 'join:99999999-2222-3333-4444-555555555555') }),
      [404, { error: 'gone' }], 'a signed link to a deleted request');
    const [st, peek] = await call('join.peek', { id: JOIN_ID, sig });
    assertEquals([st, peek.request.role, peek.request.email, 'consent_at' in peek.request, 'id' in peek.request], [200, 'وكالة تسويق', 'Sara@X.example', false, false],
      'the role by name; no internal fields');
    assertEquals([s.access.length, s.mails.length], [0, 0], 'looking sends nothing');
    // التفعيل: الدخول مسموح (بريد صغير) قبل الرسالة، ورسالة للعميل نفسه، والطلب «مفعّل»
    const [st2, act] = await call('join.activate', { id: JOIN_ID, sig });
    assertEquals([st2, act.ok, act.request.status], [200, true, 'activated']);
    // ومن كان داخل بدعوة متجر بس (member) بيتفعّل «pilot» — بشرط الدور، فالمدير (admin) مبيتلمسش
    assertEquals(s.access, [{ email: 'sara@x.example', role: 'pilot' }, { patch: 'email=eq.sara@x.example&role=eq.member', role: 'pilot' }]);
    assertEquals([s.mails.length, s.mails[0].to, s.reqs[0].status, !!s.reqs[0].activated_at], [1, ['Sara@X.example'], 'activated', true]);
    assertEquals(await call('join.other', { id: JOIN_ID, sig }), [400, { error: 'action' }]);
    restoreDigestEnv();
    // الرسالة فشلت: 502 — والدخول اتسمح فعلاً (إعادة المحاولة بتعيد الرسالة بس)، والطلب لسه مش «مفعّل»
    const s2 = fakeJoinDb({ mailFails: true });
    s2.reqs.push({ ...s.reqs[0], status: 'new', activated_at: null });
    assertEquals(await call('join.activate', { id: JOIN_ID, sig }), [502, { error: 'mail' }]);
    assertEquals([s2.access.length, s2.reqs[0].status], [2, 'new'], 'access (and the member upgrade) before the mail');
  } finally { restoreDigestEnv(); }
});
// تذكير الطلبات المتأخرة (المُشغّل كل ١٠ دقايق): الوعد في صفحة الطلب «التفعيل خلال ٢٤ ساعة» — بعد ١٨ ساعة ولحد أسبوع، مرة واحدة بحجز قبل
// الإرسال (تشغيلين ورا بعض ميبعتوش مرتين)، وفك الحجز لو الرسالة فشلت، والوقف عند سقف اليوم، والساعات بالعربي في العنوان
Deno.test('تذكير طلبات الانضمام: بعد ١٨ ساعة لحد أسبوع، مرة واحدة بحجز قبل الإرسال، وفك الحجز لو الرسالة فشلت، والساعات بالعربي', async () => {
  const H = 3600000, at = (h: number) => new Date(Date.now() - h * H).toISOString();
  const req = (id: string, h: number, o: Record<string, unknown> = {}) => ({ id, email: id + '@x.example', role: 'agency', name: 'N' + id, business: 'B',
    store_url: 'https://s.example/', country: 'C', platforms: ['meta'], fb_profile: null, google_email: null, snap_email: null, whatsapp: null, lang: 'ar',
    status: 'new', submissions: 1, activated_at: null, created_at: at(h), updated_at: at(h), reminded_at: null as string | null, ...o });
  try {
    let s = fakeJoinDb();
    s.reqs.push(req('a', 19), req('b', 22), req('c', 30), req('d', 17), req('e', 8 * 24), req('f', 20, { status: 'activated' }), req('g', 20, { reminded_at: at(1) }));
    assertEquals(await joinReminders(), 3, 'a, b and c — not before 18 h, not after a week, not activated, not reminded already');
    assertEquals(s.mails.map((m) => m.subject.split(' — ')[0]), ['تذكير: تجاوز موعد الـ٢٤ ساعة لتفعيل Nc', 'تذكير: باقٍ ساعتان على موعد تفعيل Nb',
      'تذكير: باقٍ ٥ ساعات على موعد تفعيل Na'], 'oldest first; Arabic hours');
    assertEquals(s.mails.map((m) => m.to), [['support@adscenter.online'], ['support@adscenter.online'], ['support@adscenter.online']]);
    assertEquals(await joinReminders(), 0, 'a second run sends nothing (claimed)');
    restoreDigestEnv();
    // تشغيل تاني حجزه في نفس اللحظة: مبيتبعتش تاني
    s = fakeJoinDb({ race: 'a' });
    s.reqs.push(req('a', 19));
    assertEquals([await joinReminders(), s.mails.length], [0, 0]);
    restoreDigestEnv();
    // الرسالة فشلت: الحجز بيتفك فالتشغيل الجاي يحاول تاني
    s = fakeJoinDb({ mailFails: true });
    s.reqs.push(req('a', 19));
    assertEquals([await joinReminders(), s.reqs[0].reminded_at], [0, null]);
    restoreDigestEnv();
    // سقف بريد اليوم: وقف من غير حجز (الطلب يتاخد بكرة)
    s = fakeJoinDb({ budget: false });
    s.reqs.push(req('a', 19));
    assertEquals([await joinReminders(), s.reqs[0].reminded_at, s.mails.length], [0, null, 0]);
  } finally { restoreDigestEnv(); }
});

// ---------- إعدادات التنبيهات لكل حساب إعلاني (مراجعة الإعدادات ٢٤ أكتوبر) ----------
Deno.test('إعدادات الحساب: المفاتيح المعروفة بس جوه حدودها، والعائد المستهدف وحده، والتكلفة المقبولة أرقام موجبة', () => {
  assertEquals(cleanAccountSettings({ cprWarnMultiple: 2, minSpendShare: 0.9, evil: 1, roasTarget: 5,
    maxCost: { lead: 30, message: -1, 'bad key!': 3 }, campaignMaxCost: { '123': 12 } }),
    { cprWarnMultiple: 2, roasTarget: 5, maxCost: { lead: 30 }, campaignMaxCost: { '123': 12 } });
  assertEquals(cleanAccountSettings({ roasTarget: 5 }), { roasTarget: 5 }, 'the target alone is the whole goal now');
  assertEquals(cleanAccountSettings({ roasTarget: 2, roasBreakEven: 4 }), { roasTarget: 2 }, 'a stored loss limit is dropped (8 Nov 2026)');
  assertEquals(cleanAccountSettings([1]), null);
});
Deno.test('سجل الحساب القديم: قراءة بس (للنقل لإعدادات المستخدم)، ومن غير إثبات الوصول للحساب في منصته مفيش قراءة', async () => {
  let metaOk = true, snapOk = true, writes = 0;
  stubFetch((url, init) => {
    if (url.indexOf('graph.facebook.com') > -1) return metaOk ? json({ id: 'act_123', name: 'X' }) : json({ error: { code: 100 } }, 400);
    if (url.indexOf('adsapi.snapchat.com') > -1) return snapOk ? json({ adaccounts: [{ adaccount: { id: 'aaaa-1111' } }] }) : json({ request_status: 'ERROR' }, 403);
    if (url.indexOf('/rest/v1/account_settings') > -1) {
      if (init && init.method && init.method !== 'GET') { writes++; return new Response(null, { status: 204 }); }
      return json([{ settings: { roasTarget: 5, cprWarnMultiple: 2 }, updated_at: '2026-10-24T00:00:00Z' }]);
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
    const get = await handleSettings('settings.get', { platform: 'meta', accountId: 'act_123', platformToken: T }, null);
    assertEquals(get.status, 200);
    assertEquals((await get.json()).settings, { roasTarget: 5, cprWarnMultiple: 2 });
    assertEquals(writes, 0, 'reading writes nothing');
    const set = await handleSettings('settings.set', { platform: 'meta', accountId: 'act_123', platformToken: T, settings: { roasTarget: 1 } }, null);
    assertEquals([set.status, writes], [400, 0], 'saving to the account record is gone');
    metaOk = false;
    assertEquals((await handleSettings('settings.get', { platform: 'meta', accountId: 'act_123', platformToken: T }, null)).status, 403, 'no access on Meta');
    snapOk = false;
    assertEquals((await handleSettings('settings.get', { platform: 'snapchat', accountId: 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0', platformToken: T }, null)).status, 403);
    // رقم حساب Snapchat معرّف UUID بالظبط زي digest.ts (التدقيق الشامل ١١ نوفمبر ٢٠٢٦: كان هنا شكل متساهل)
    assertEquals((await handleSettings('settings.get', { platform: 'snapchat', accountId: 'aaaa-1111', platformToken: T }, null)).status, 400);
    assertEquals((await handleSettings('settings.get', { platform: 'google', accountId: '1', platformToken: T }, null)).status, 400);
    assertEquals((await handleSettings('settings.get', { platform: 'meta', accountId: '123', platformToken: T }, null)).status, 400);
  } finally { restoreFetch(); }
});
// إعدادات التنبيهات لكل مستخدم (قرار صاحب المنتج ٢٦ أكتوبر ٢٠٢٦): «كل الحسابات» ومجموعة لكل منصة اتخصّصت
Deno.test('إعدادات المستخدم: «كل الحسابات» دايماً، والمنصات والحسابات المعروفة بس، وعملة حد النوع معاه بس', () => {
  assertEquals(cleanUserSettings({ all: { roasTarget: 5, maxCost: { lead: 30 }, maxCostCur: 'SAR', evil: 1 },
    plat: { snapchat: { roasTarget: 2 }, myspace: { roasTarget: 9 }, tiktok: [1] }, asked: true, other: 1 }),
    { all: { roasTarget: 5, maxCost: { lead: 30 }, maxCostCur: 'SAR' }, plat: { snapchat: { roasTarget: 2 } }, asked: true });
  // إعدادات الحساب الإعلاني نفسه (٨ نوفمبر ٢٠٢٦): «منصة:رقم الحساب» بس، والباقي بيتشال
  assertEquals(cleanUserSettings({ all: {}, acct: { 'meta:act_1': { roasTarget: 3 }, 'snapchat:aaaa-1111': { roasTarget: 4, evil: 1 },
    'myspace:1': { roasTarget: 9 }, 'meta:act bad!': { roasTarget: 9 }, 'meta:act_2': [1], 'meta:act_3': {} } }),
    { all: {}, acct: { 'meta:act_1': { roasTarget: 3 }, 'snapchat:aaaa-1111': { roasTarget: 4 }, 'meta:act_3': {} } },
    'known keys and real sets only — and an empty set means the account starts fresh instead of inheriting');
  assertEquals(cleanUserSettings({ all: {}, acct: { 'myspace:1': {} } }), { all: {} }, 'nothing usable: no acct key at all');
  assertEquals(cleanUserSettings({ all: {}, acct: [1] }), { all: {} }, 'a bad acct map is dropped, the record is kept');
  assertEquals(cleanUserSettings({}), { all: {} }, 'empty = start values for all accounts');
  assertEquals(cleanUserSettings({ all: { maxCostCur: 'SAR' } }), { all: {} }, 'a currency without a limit is dropped');
  assertEquals(cleanUserSettings({ all: { maxCost: { lead: 30 }, maxCostCur: 'sar1' } }), { all: { maxCost: { lead: 30 } } }, 'a bad currency code is dropped');
  assertEquals(cleanUserSettings({ asked: 'yes' }), { all: {} }, 'asked is true or nothing');
  assertEquals(cleanUserSettings([1]), null);
  assertEquals(cleanUserSettings({ all: [1] }), null, 'a bad all-accounts set is refused, not emptied');
  assertEquals(cleanUserSettings({ plat: 'x' }), null);
});
Deno.test('إعدادات المستخدم: سجل صاحب الدخول بس — القراءة مقصورة على رقمه، وآخر استخدام مرة في اليوم', async () => {
  const U = '11111111-2222-3333-4444-555555555555';
  const calls: { method: string; url: string; body: any }[] = [];
  let usedAt = '2025-01-01T00:00:00Z';
  // من ٢٧ نوفمبر ٢٠٢٦: الإعدادات لكل حساب من المتجر، والتفضيلات من سجل المستخدم
  const w: StoreWorld = { owner: U, settings: { all: { roasTarget: 5 }, acct: { 'meta:act_1': { roasTarget: 3 } } }, accounts: { meta: 'act_1' } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('/rest/v1/user_settings') > -1) {
      const method = (init && init.method) || 'GET';
      calls.push({ method, url, body: init && init.body ? JSON.parse(String(init.body)) : null });
      if (method === 'GET') return json([{ settings: { all: { roasTarget: 9 }, prefs: { currency: 'SAR' } }, updated_at: '2026-10-26T00:00:00Z', used_at: usedAt }]);
      return new Response(null, { status: 204 });
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const get = await handleUserSettings('usettings.get', {}, U, null);
    const body = await get.json();
    assertEquals(body.settings, { all: { roasTarget: 5 }, acct: { 'meta:act_1': { roasTarget: 3 } }, prefs: { currency: 'SAR' } },
      'the store settings with this user own preferences (his old copy of «all» is not shown)');
    assertEquals(body.store, { id: STORE, role: 'owner', accounts: { meta: 'act_1' } }, 'his first store by default, with its accounts');
    assertEquals((await handleUserSettings('usettings.get', { store: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }, U, null)).status, 404, 'a store he is not in');
    calls.length = 0;
    usedAt = '2025-01-01T00:00:00Z';
    await handleUserSettings('usettings.get', { store: STORE }, U, null);
    assert(calls.every((c) => c.url.indexOf('user_id=eq.' + U) > -1), 'only this user record');
    assertEquals(calls.filter((c) => c.method === 'PATCH').length, 1, 'old last-use: touched (12-month retention)');
    calls.length = 0;
    usedAt = new Date().toISOString();
    await handleUserSettings('usettings.get', { userId: 'someone-else' }, U, null);
    assertEquals(calls.map((c) => c.method), ['GET'], 'used today: no extra write');
    assert(calls[0].url.indexOf('someone-else') < 0, 'a user id in the request is ignored');
    assertEquals((await handleUserSettings('usettings.get', {}, 'not-a-user', null)).status, 401);
    assertEquals((await handleUserSettings('usettings.drop', {}, U, null)).status, 400);
  } finally { restoreFetch(); }
});
// الموافقة على سجل لوحة «ما حققته» من نموذج الانضمام (قرار صاحب المنتج ٢٦ نوفمبر ٢٠٢٦: «من ضمن شروط التسجيل بحيث يقبلها قبل التفعيل»): اللي
// وافق على شروط ٢٦ نوفمبر أو أحدث بتتحفظ موافقته في سجله مرة واحدة (فاللوحة بتبدأ له لوحدها)، والأقدم بيشوف ملاحظة اللوحة زي ما هو
Deno.test('إعدادات المستخدم: موافقة نموذج الانضمام على سجل لوحة «ما حققته» بتتحفظ في سجله مرة واحدة — والنسخة الأقدم لأ', async () => {
  const U = '11111111-2222-3333-4444-555555555555';
  let stored: any = { all: { roasTarget: 5 } }, version: string | null = '2026-11-26', joinFails = false, applyFails = false;
  const asks: string[] = [], applies: any[] = [];
  // إعدادات المتجر (all = ٧) بتظهر مع تفضيلات المستخدم — نسخته القديمة من «كل الحسابات» (٥) مبتظهرش (٢٧ نوفمبر ٢٠٢٦)
  const w: StoreWorld = { owner: U, settings: { all: { roasTarget: 7 } } }, view = (prefs: any) => ({ all: { roasTarget: 7 }, prefs });
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET';
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('/rest/v1/user_settings') > -1) {
      if (method === 'GET') return json(stored ? [{ settings: stored, updated_at: '2026-11-26T00:00:00Z', used_at: new Date().toISOString() }] : []);
      return new Response(null, { status: 204 });
    }
    if (url.indexOf('/rest/v1/pilot_requests') > -1) {
      asks.push(url);
      if (joinFails) return json({ message: 'down' }, 500);
      return json(version ? [{ consent_version: version }] : []);
    }
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) {
      const a = JSON.parse(String(init && init.body));
      applies.push(a);
      if (applyFails) return json({ message: 'down' }, 500);
      return json({ ...(stored || { all: {} }), prefs: { ...((stored && stored.prefs) || {}), ...a.p_changes.prefs } });
    }
    throw new Error('unexpected fetch ' + url);
  });
  const get = async (email?: string) => (await (await handleUserSettings('usettings.get', {}, U, null, email)).json()).settings;
  try {
    // وافق على شروط ٢٦ نوفمبر: الموافقة بتتحفظ (بالدمج — من غير ما تلمس باقي سجله)، والبريد مترمّز في الطلب
    assertEquals(await get('a+b@x.example'), view({ valueAck2: true }));
    assertEquals(applies, [{ p_user: U, p_base: null, p_changes: { prefs: { valueAck2: true } }, p_goals: null, p_asked: false }]);
    assert(asks[0].indexOf('email=eq.a%2Bb%40x.example') > -1 && asks[0].indexOf('select=consent_version') > -1, asks[0]);
    // مستخدم جديد مالوش سجل لسه: السجل بيتعمل بالموافقة بس
    stored = null; applies.length = 0;
    assertEquals(await get('new@x.example'), view({ valueAck2: true }));
    assertEquals(applies.length, 1);
    // محفوظة قبل كده (النسخ كلها وظهور ملاحظة التالتة): مفيش سؤال عن طلب الانضمام ولا كتابة
    stored = { all: {}, prefs: { valueAck2: true, valueAck3: true, valueSeen3: true, valueAck4: true } }; asks.length = 0; applies.length = 0;
    assertEquals(await get('a@x.example'), view({ valueAck2: true, valueAck3: true, valueSeen3: true, valueAck4: true }));
    assertEquals([asks.length, applies.length], [0, 0], 'already stored: nothing asked or written');
    // من غير موافقة القراءة اليومية لـ Google (الرابعة — ١٣ ديسمبر ٢٠٢٦) وشروط انضمامه ١٢ ديسمبر: بنسأل ومفيش كتابة
    version = VALUE3_CONSENT_FROM; stored = { all: {}, prefs: { valueAck2: true, valueAck3: true, valueSeen3: true } }; asks.length = 0; applies.length = 0;
    assertEquals([await get('a@x.example'), asks.length, applies.length], [view({ valueAck2: true, valueAck3: true, valueSeen3: true }), 1, 0],
      'terms of 12 December: no daily read of Google yet');
    // انضم بشروط ١٣ ديسمبر: الرابعة بس اللي بتتضاف
    version = VALUE4_CONSENT_FROM; applies.length = 0;
    assertEquals(await get('a@x.example'), view({ valueAck2: true, valueAck3: true, valueSeen3: true, valueAck4: true }));
    assertEquals(applies.map((a) => a.p_changes), [{ prefs: { valueAck4: true } }]);
    version = '2026-11-26';
    // وافق على السياسة المحدّثة وهو بيدخل (الملاحظة لسه مظهرتش له) وشروط انضمامه أقدم: بنسأل ومفيش كتابة — الملاحظة بتظهر
    stored = { all: {}, prefs: { valueAck2: true, valueAck3: true } }; asks.length = 0; applies.length = 0;
    assertEquals([await get('a@x.example'), asks.length, applies.length], [view({ valueAck2: true, valueAck3: true }), 1, 0], 'agreed at sign-in: the notice still shows');
    // النسخة التانية بس وشروط ٢٦ نوفمبر: بنسأل (ممكن يكون انضم بالأحدث) ومفيش كتابة — الملاحظة الجديدة بتظهر
    stored = { all: {}, prefs: { valueAck2: true } }; asks.length = 0; applies.length = 0;
    assertEquals([await get('a@x.example'), asks.length, applies.length], [view({ valueAck2: true }), 1, 0], 'older terms: the new notice still shows');
    // انضم بشروط ١٢ ديسمبر (التسجيل الجديد في «ما حققته»): النسختين بيتحفظوا مرة واحدة، ومعاهم إن الملاحظة «ظهرت» (نص الموافقة نفسه بيشرح السجل)
    version = '2026-12-12'; stored = null; applies.length = 0;
    assertEquals(await get('a@x.example'), view({ valueAck2: true, valueAck3: true, valueSeen3: true }));
    assertEquals(applies.map((a) => a.p_changes), [{ prefs: { valueAck2: true, valueAck3: true, valueSeen3: true } }]);
    // وبشروط ١٣ ديسمبر (ومعاها القراءة اليومية لـ Google): الأربعة مرة واحدة
    version = '2026-12-13'; stored = null; applies.length = 0;
    assertEquals(await get('a@x.example'), view({ valueAck2: true, valueAck3: true, valueSeen3: true, valueAck4: true }));
    assertEquals(applies.map((a) => a.p_changes), [{ prefs: { valueAck2: true, valueAck3: true, valueSeen3: true, valueAck4: true } }]);
    // ووافق قبلها وهو بيدخل: «ظهرت» بس اللي بتتضاف
    version = VALUE3_CONSENT_FROM; stored = { all: {}, prefs: { valueAck2: true, valueAck3: true } }; applies.length = 0;
    assertEquals(await get('a@x.example'), view({ valueAck2: true, valueAck3: true, valueSeen3: true }));
    assertEquals(applies.map((a) => a.p_changes), [{ prefs: { valueSeen3: true } }]);
    version = '2026-11-26';
    // شروط أقدم (٢٦ أكتوبر)، أو مفيش طلب انضمام (حساب اتعمل يدوياً)، أو قراءة الطلب فشلت، أو مفيش بريد: الملاحظة زي ما هي
    stored = { all: {}, prefs: { valueAck: true } };
    for (const [v, fails, email, why] of [['2026-10-26', false, 'a@x.example', 'older terms'], [null, false, 'a@x.example', 'no join request'],
      ['2026-11-26', true, 'a@x.example', 'reading the request failed'], ['2026-11-26', false, undefined, 'no email']] as [string | null, boolean, string | undefined, string][]) {
      version = v; joinFails = fails; applies.length = 0;
      assertEquals([await get(email), applies.length], [view({ valueAck: true }), 0], why);
    }
    // الحفظ فشل: القراءة بتكمل بالسجل زي ما هو (الملاحظة بتظهر المرة دي، وضغطتها بتحفظ نفس الموافقة)
    version = '2026-11-26'; joinFails = false; applyFails = true; applies.length = 0;
    assertEquals([await get('a@x.example'), applies.length], [view({ valueAck: true }), 1], 'saving failed: the record as it is');
  } finally { restoreFetch(); }
});
// مراجعة ٣١ أكتوبر («دقق جيداً»): الحفظ بالسجل كله من نسخة الجهاز كان بيمسح تعديل جهاز تاني — دلوقتي المجموعات اللي اتغيّرت بس،
// والدمج في قاعدة البيانات وهو مقفول (user_settings_apply — اتجرّبت على Postgres نفسه)
Deno.test('حفظ إعدادات المستخدم: المجموعات اللي اتغيّرت بس متنضّفة، وسجل كل حساب إعلاني، وnull = مسح، وأي جزء غلط = رفض الطلب كله', () => {
  assertEquals(cleanUserWrite({ changes: { all: { roasTarget: 4, evil: 1 }, snapchat: null }, asked: true }),
    { base: null, changes: { all: { roasTarget: 4 }, snapchat: null }, goals: null, asked: true });
  assertEquals(cleanUserWrite({ goals: { roasTarget: 5, cprWarnMultiple: 3 }, asked: true }),
    { base: null, changes: {}, goals: { roasTarget: 5 }, asked: true }, 'goals = the target only');
  assertEquals(cleanUserWrite({ base: { all: { roasTarget: 5 }, plat: { snapchat: { roasTarget: 2 } } } }),
    { base: { all: { roasTarget: 5 }, plat: { snapchat: { roasTarget: 2 } } }, changes: {}, goals: null, asked: false }, 'base alone = «create if missing»');
  // إعدادات الحساب الإعلاني نفسه (٨ نوفمبر ٢٠٢٦): مجموعة كاملة مكان القديمة، وnull = مسح سجل الحساب
  assertEquals(cleanUserWrite({ changes: { acct: { 'meta:act_1': { roasTarget: 3, evil: 1 }, 'snapchat:aaaa-1111': null } } }),
    { base: null, changes: { acct: { 'meta:act_1': { roasTarget: 3 }, 'snapchat:aaaa-1111': null } }, goals: null, asked: false });
  assertEquals(cleanUserWrite({ changes: { acct: { 'myspace:1': { roasTarget: 3 } } } }), null, 'unknown platform in the account key');
  assertEquals(cleanUserWrite({ changes: { acct: { 'meta:act 1': { roasTarget: 3 } } } }), null, 'a bad account id');
  assertEquals(cleanUserWrite({ changes: { acct: { 'meta:act_1': [1] } } }), null, 'a bad set refuses the whole request');
  assertEquals(cleanUserWrite({ changes: { acct: {} } }), null, 'an empty account map saves nothing');
  assertEquals(cleanUserWrite({ changes: { acct: [1] } }), null);
  const many: Record<string, unknown> = {};
  for (let i = 0; i <= ACCT_MAX; i++) many['meta:act_' + i] = { roasTarget: 3 };
  assertEquals(cleanUserWrite({ changes: { acct: many } }), 'too many', 'over the account cap: refused, not cut silently');
  assertEquals(cleanUserWrite({ asked: true }), { base: null, changes: {}, goals: null, asked: true });
  assertEquals(cleanUserWrite({ changes: { all: null } }), null, 'all accounts cannot be removed');
  assertEquals(cleanUserWrite({ changes: { myspace: {} } }), null, 'unknown platform');
  assertEquals(cleanUserWrite({ changes: { meta: [1] } }), null, 'a bad set refuses the whole request');
  assertEquals(cleanUserWrite({ changes: [] }), null);
  assertEquals(cleanUserWrite({ goals: { cprWarnMultiple: 3 } }), null, 'goals without a target');
  assertEquals(cleanUserWrite({ goals: { roasTarget: 0 } }), null, 'a target out of range');
  assertEquals(cleanUserWrite({ base: [1] }), null);
  assertEquals(cleanUserWrite({}), null, 'nothing to save');
  assertEquals(cleanUserWrite({ asked: 'yes' }), null);
  const big: Record<string, number> = {};
  for (let i = 0; i <= MAX_KEYS; i++) big['c' + i] = 1;
  assertEquals(cleanUserWrite({ changes: { all: { campaignMaxCost: big } } }), 'too many', 'over the cap: refused, not cut silently');
  assertEquals(cleanUserWrite({ base: { all: {}, plat: { meta: { maxCost: big } } } }), 'too many');
  delete big.c0;
  const ok2000 = cleanUserWrite({ changes: { all: { campaignMaxCost: big } } }) as UserWrite;
  assertEquals(Object.keys((ok2000.changes.all as any).campaignMaxCost).length, MAX_KEYS, 'exactly the cap: all kept');
});
Deno.test('حفظ إعدادات المستخدم: دالة الدمج المقفولة لصاحب الدخول بس، والرد = السجل كله — والصفحة القديمة بالسجل كله مبتمسحش تخصيص مش فيه', async () => {
  const U = '11111111-2222-3333-4444-555555555555', V = '22222222-3333-4444-5555-666666666666', O = '33333333-4444-5555-6666-777777777777';
  const rpcs: any[] = [];
  // من ٢٧ نوفمبر ٢٠٢٦: الإعدادات لكل حساب و«كل الحسابات» والمستهدف للمتجر (store_settings_apply)، و«شاف النافذة» والتفضيلات للمستخدم
  const w: StoreWorld = { owner: U, settings: { all: { roasTarget: 4 } }, accounts: { meta: 'act_1' } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) {
      const args = JSON.parse(String(init && init.body));
      rpcs.push(args);
      return json({ asked: true, prefs: args.p_changes.prefs || undefined });
    }
    if (url.indexOf('/rest/v1/user_settings') > -1) return json([{ settings: { prefs: { currency: 'USD' } } }]);
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const set = await handleUserSettings('usettings.set', { changes: { acct: { 'meta:act_1': { roasTarget: 9, evil: 9 } } }, asked: true, userId: 'someone-else' }, U, null);
    assertEquals(set.status, 200);
    assertEquals(w.applied![0], { p_store: STORE, p_base: null, p_changes: { acct: { 'meta:act_1': { roasTarget: 9 } } }, p_goals: null }, 'cleaned, for his store');
    assertEquals(rpcs[0], { p_user: U, p_base: null, p_changes: {}, p_goals: null, p_asked: true }, '«asked» stays his own');
    const out = await set.json();
    assertEquals(out.settings, { all: { roasTarget: 4 }, acct: { 'meta:act_1': { roasTarget: 9 } }, asked: true }, 'the whole merged view back');
    assertEquals(out.store, { id: STORE, role: 'owner', accounts: { meta: 'act_1' } });
    // صفحة اتفتحت قبل ٣١ أكتوبر (السجل كله): بيتحوّل لتعديل «كل الحسابات» والمنصات اللي فيه — من غير إلغاء تخصيص مش فيه
    await handleUserSettings('usettings.set', { settings: { all: { roasTarget: 6 }, plat: { snapchat: { roasTarget: 2 }, myspace: {} }, asked: true } }, U, null);
    assertEquals(w.applied![1].p_changes, { all: { roasTarget: 6 }, snapchat: { roasTarget: 2 } });
    assertEquals(rpcs[1].p_asked, true);
    assert(!('meta' in w.applied![1].p_changes), 'Meta (customized from another device) is not removed');
    // التفضيلات للمستخدم بس — مفيش كتابة على المتجر
    const nStore = w.applied!.length;
    await handleUserSettings('usettings.set', { changes: { prefs: { currency: 'SAR' } }, store: STORE }, U, null);
    assertEquals([w.applied!.length, rpcs[2].p_changes], [nStore, { prefs: { currency: 'SAR' } }], 'preferences: his record only');
    // المشاهد بيشوف من غير ما يغيّر: إعدادات المتجر = ٤٠٣، وتفضيلاته هو مسموحة؛ والمتجر اللي مش فيه = ٤٠٤
    w.owner = O; w.members = { [V]: 'viewer', [U]: 'manager' };
    const viewer = await handleUserSettings('usettings.set', { changes: { all: { roasTarget: 2 } }, store: STORE }, V, null);
    assertEquals([viewer.status, (await viewer.json()).error, w.applied!.length], [403, 'role', nStore], 'a viewer cannot change the store settings');
    assertEquals((await handleUserSettings('usettings.set', { changes: { prefs: { currency: 'SAR' } }, store: STORE }, V, null)).status, 200, 'his own preferences');
    assertEquals((await handleUserSettings('usettings.set', { changes: { all: { roasTarget: 2 } }, store: STORE }, U, null)).status, 200, 'a manager can');
    assertEquals((await handleUserSettings('usettings.set', { changes: { all: { roasTarget: 2 } }, store: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }, U, null)).status, 404);
    w.owner = U; w.members = {};
    const before = rpcs.length + w.applied!.length;
    const big: Record<string, number> = {};
    for (let i = 0; i <= MAX_KEYS; i++) big['c' + i] = 1;
    const tooMany = await handleUserSettings('usettings.set', { changes: { all: { campaignMaxCost: big } } }, U, null);
    assertEquals([tooMany.status, (await tooMany.json()).error, rpcs.length + w.applied!.length], [400, 'too many', before], 'refused with a clear reason, nothing saved');
    assertEquals((await handleUserSettings('usettings.set', { changes: { all: null } }, U, null)).status, 400);
    assertEquals((await handleUserSettings('usettings.set', {}, U, null)).status, 400);
    assertEquals(rpcs.length + w.applied!.length, before, 'bad requests save nothing');
    assertEquals((await handleUserSettings('usettings.set', { asked: true }, 'not-a-user', null)).status, 401);
  } finally { restoreFetch(); }
});
// سجل مشكلات التنبيه (لوحة «قيمة الأداة» — قرار صاحب المنتج ٢٥ أكتوبر ٢٠٢٦): رقم الإعلان والنوع والأوقات بس، من غير أي أرقام
Deno.test('سجل المشكلات: إعلان ونوع معروفين من غير تكرار، والقرار وقت ونوع مع بعض أو ولا واحد', () => {
  const plain = (ad: string, kind: string) => ({ ad, kind, cur: null });
  assertEquals(cleanOpen([{ ad: '123', kind: 'waste' }, { ad: '123', kind: 'waste' }, { ad: '123', kind: 'loss' }], 'meta'),
    [plain('123', 'waste'), plain('123', 'loss')]);
  assertEquals(cleanOpen([{ ad: 'abc', kind: 'waste' }], 'meta'), null, 'a Meta ad id is digits');
  assertEquals(cleanOpen([{ ad: 'aaaa-1111', kind: 'waste' }], 'snapchat'), [plain('aaaa-1111', 'waste')]);
  // Google دخل السجل (٢٦ نوفمبر ٢٠٢٦): رقم الإعلان أو حملة PMax أرقام
  assertEquals([cleanOpen([{ ad: '9876543210', kind: 'loss' }], 'google'), cleanOpen([{ ad: 'g-1', kind: 'loss' }], 'google')], [[plain('9876543210', 'loss')], null]);
  assertEquals(cleanOpen([{ ad: '1', kind: 'spend', spend: 50 }], 'meta'), null, 'unknown kind');
  assertEquals(cleanOpen({}, 'meta'), null);
  assertEquals(cleanOpen([], 'meta'), [], 'no problems now = every open one ends');
  // عملة الحساب بس (٢٧ نوفمبر ٢٠٢٦ — الخسارة اليومية وقت التنبيه مبقتش بتتحفظ): قيمة غلط بتتشال من غير ما الطلب يترفض، و«daily» من جهاز قديم
  // بيتجاهل
  assertEquals(cleanOpen([{ ad: '1', kind: 'waste', daily: 12.345, cur: 'SAR' }, { ad: '2', kind: 'waste', cur: 'USD' }, { ad: '3', kind: 'waste', daily: -1, cur: 'usd' },
    { ad: '4', kind: 'waste', daily: 7 }], 'meta'),
    [{ ad: '1', kind: 'waste', cur: 'SAR' }, { ad: '2', kind: 'waste', cur: 'USD' }, plain('3', 'waste'), plain('4', 'waste')]);
  assertEquals(cleanDecisions([{ id: 5, handledAt: '2026-10-25T10:00:00Z', action: 'pause' }, { id: 6 }]),
    [{ id: 5, handledAt: '2026-10-25T10:00:00.000Z', action: 'pause' }, { id: 6, handledAt: null, action: null }]);
  assertEquals(cleanDecisions([{ id: 5, handledAt: '2026-10-25T10:00:00Z' }]), null, 'a time without an action kind');
  assertEquals(cleanDecisions([{ id: 5, handledAt: '2026-10-25T10:00:00Z', action: 'delete' }]), null);
  assertEquals(cleanDecisions([{ id: -1 }]), null);
  assertEquals(cleanDecisions([]), null);
});
// التصرّف (قرارات صاحب المنتج ٢٦ نوفمبر ٢٠٢٦): في أي وقت بعد التنبيه والمشكلة قايمة — من غير حد ٢٤ ساعة؛ و«لسه مفيش تصرّف» بعد يوم
Deno.test('سجل المشكلات: التصرّف في أي وقت بعد التنبيه وقبل ما المشكلة تخلص (مش في المستقبل)، و«لسه مفيش» بعد يوم', () => {
  const first = '2026-10-25T10:00:00Z', at = Date.parse(first), H = 3600000;
  assert(decisionOk(first, { handledAt: '2026-10-25T18:00:00Z' }, at + H * 10), 'an edit 8 hours later');
  assert(decisionOk(first, { handledAt: '2026-10-28T11:00:00Z' }, at + 80 * H), 'three days later counts now');
  assert(!decisionOk(first, { handledAt: '2026-10-25T09:00:00Z' }, at + H), 'an edit before the alert is not after it');
  assert(!decisionOk(first, { handledAt: '2026-10-26T10:00:00Z' }, at + H), 'not in the future');
  assert(decisionOk(first, { handledAt: '2026-10-25T10:04:00Z' }, at), 'a few minutes of clock skew');
  assert(!decisionOk(first, { handledAt: '2026-10-27T10:00:00Z' }, at + 80 * H, '2026-10-26T10:00:00Z'), 'after the problem ended: not a reply to the alert');
  assert(decisionOk(first, { handledAt: '2026-10-26T09:00:00Z' }, at + 80 * H, '2026-10-26T10:00:00Z'), 'the action that ended it');
  assert(!decisionOk(first, { handledAt: null }, at + 20 * H), 'no action yet: only once a day is over');
  assert(decisionOk(first, { handledAt: null }, at + 25 * H));
});
// المبالغ (قرار صاحب المنتج ٢٦ نوفمبر ٢٠٢٦: «على خادمنا بعد اكتمالها»): أرقام صالحة بعملة، ومرة واحدة بعد ما أيام المشكلة تكمل
Deno.test('سجل المشكلات: المبالغ أرقام صالحة بعملة، وبتتحفظ بعد ما أيام المشكلة تكمل بس', () => {
  assertEquals([moneyOf(12.345), moneyOf(0), moneyOf(-1), moneyOf(NaN), moneyOf('5'), moneyOf(1e12)], [12.35, 0, null, null, null, null]);
  assertEquals(cleanAmounts([{ id: 5, saved: 204, lost: 30.004, cur: 'SAR', daily: 30 }, { id: 6, saved: 0, lost: 0, cur: 'USD' }]),
    [{ id: 5, saved: 204, lost: 30, cur: 'SAR' }, { id: 6, saved: 0, lost: 0, cur: 'USD' }], 'the daily loss from an old device is dropped');
  assertEquals(cleanAmounts([{ id: 5, saved: 1, lost: 1, cur: 'SAR', daily: -3 }]), [{ id: 5, saved: 1, lost: 1, cur: 'SAR' }], 'ignored, not refused');
  for (const bad of [[], {}, [{ id: 0, saved: 1, lost: 1, cur: 'SAR' }], [{ id: 5, saved: -1, lost: 1, cur: 'SAR' }], [{ id: 5, saved: 1, lost: 1, cur: 'sar' }],
    [{ id: 5, saved: 1, cur: 'SAR' }], Array.from({ length: 101 }, (_, i) => ({ id: i + 1, saved: 0, lost: 0, cur: 'SAR' }))]) {
    assertEquals(cleanAmounts(bad), null, JSON.stringify(bad).slice(0, 80));
  }
  const now = Date.parse('2026-11-20T12:00:00Z'), day = 86400000;
  assert(amountsFinal({ handled_at: new Date(now - 8 * day).toISOString(), ended_at: null }, now), 'acted 8 days ago: the 7 saved days are over');
  assert(!amountsFinal({ handled_at: new Date(now - 7 * day).toISOString(), ended_at: null }, now), 'acted 7 days ago: not yet');
  assert(amountsFinal({ handled_at: null, ended_at: new Date(now - day).toISOString() }, now), 'ended a day ago without an action');
  assert(!amountsFinal({ handled_at: null, ended_at: new Date(now - 3600000).toISOString() }, now), 'ended an hour ago: its day is not over');
  assert(!amountsFinal({ handled_at: null, ended_at: null }, now), 'still open');
});
Deno.test('سجل المشكلات: الجديد بيتسجّل، والقديم اللي اختفى بيخلص، والقرار مرة واحدة — ومن غير إثبات الوصول مفيش حاجة', async () => {
  let metaOk = true;
  const calls: { method: string; url: string; body: any }[] = [];
  const first = new Date(Date.now() - 30 * 3600000).toISOString();
  // السجل للمتجر (٢٧ نوفمبر ٢٠٢٦): المستخدم هنا مالك المتجر STORE
  const w: StoreWorld = { owner: '11111111-2222-3333-4444-555555555555', accounts: { meta: 'act_123' } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('graph.facebook.com') > -1) return metaOk ? json({ id: 'act_123', name: 'X' }) : json({ error: { code: 100 } }, 400);
    if (url.indexOf('/rest/v1/alert_episodes') > -1) {
      const method = (init && init.method) || 'GET';
      calls.push({ method, url, body: init && init.body ? JSON.parse(String(init.body)) : null });
      if (method === 'GET' && url.indexOf('ended_at=is.null') > -1) return json([{ id: 1, ad_id: '11', kind: 'waste' }, { id: 2, ad_id: '22', kind: 'waste' }]);
      if (method === 'GET' && url.indexOf('select=id,first_at,ended_at,decided_at,handled_at') > -1) {
        return json([{ id: 1, first_at: first, ended_at: null, decided_at: null, handled_at: null }, { id: 2, first_at: first, ended_at: null, decided_at: null, handled_at: null }]);
      }
      if (method === 'GET') return json([{ id: 1, ad_id: '11', kind: 'waste', first_at: first, ended_at: null, decided_at: null, handled_at: null, action: null,
        amount_currency: 'SAR', saved_amount: '12.5', lost_amount: null, amounts_at: null }]);
      return new Response(null, { status: method === 'POST' ? 201 : 204 });
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz', who = { platform: 'meta', accountId: 'act_123', platformToken: T };
    const U = '11111111-2222-3333-4444-555555555555';
    // الجديدة بعملة الحساب (والخسارة اليومية من جهاز قديم بتتجاهل — ٢٧ نوفمبر ٢٠٢٦)، واللي متبعتش معاها عملة = من غيرها
    const res = await handleEpisodes('episodes.sync', { ...who, open: [{ ad: '11', kind: 'waste' }, { ad: '33', kind: 'loss', daily: 45.5, cur: 'SAR' }, { ad: '44', kind: 'waste' }] }, U, null);
    assertEquals(res.status, 200);
    const patches = calls.filter((c) => c.method === 'PATCH'), posts = calls.filter((c) => c.method === 'POST');
    assert(patches.some((c) => /id=in\.\(1\)/.test(c.url) && c.body.last_seen_at), 'still open: seen again');
    assert(patches.some((c) => /id=in\.\(2\)/.test(c.url) && c.body.ended_at), 'gone: ended');
    assertEquals(posts.map((c) => c.body), [[{ store_id: STORE, user_id: U, platform: 'meta', account_id: 'act_123', ad_id: '33', kind: 'loss', amount_currency: 'SAR' },
      { store_id: STORE, user_id: U, platform: 'meta', account_id: 'act_123', ad_id: '44', kind: 'waste' }]],
      'only the new ones are added, for his store (recorded by him), with the currency and no daily loss');
    assert(calls.every((c) => c.method === 'POST' || c.url.indexOf('store_id=eq.' + STORE) > -1), 'every read and update is limited to this store');
    // كل المشكلات من أول يوم (سطر «منذ بدأت») — من غير حد بفترة
    assert(calls.some((c) => c.method === 'GET' && /order=first_at\.desc&limit=5000$/.test(c.url) && c.url.indexOf('first_at=gte') < 0), 'all of them, newest first');
    assert(calls.every((c) => c.url.indexOf('baseline_daily') < 0), 'the daily loss is not read');
    const body = await res.json();
    assertEquals(Object.keys(body.episodes[0]).sort(), ['action', 'ad', 'amountsAt', 'cur', 'decided', 'endedAt', 'firstAt', 'handledAt', 'id', 'kind', 'lost', 'saved']);
    assertEquals([body.episodes[0].cur, body.episodes[0].saved, body.episodes[0].lost], ['SAR', 12.5, null], 'numbers as numbers');
    calls.length = 0;
    await handleEpisodes('episodes.sync', { ...who, open: null }, U, null);
    assertEquals(calls.map((c) => c.method), ['GET'], 'read only: nothing recorded');
    calls.length = 0;
    const handledAt = new Date(Date.parse(first) + 2 * 3600000).toISOString();
    const dec = await handleEpisodes('episodes.decide', { ...who, decisions: [{ id: 1, handledAt, action: 'budget' }, { id: 2 }] }, U, null);
    assertEquals((await dec.json()).saved, 2);
    const p = calls.filter((c) => c.method === 'PATCH');
    assert(p.some((c) => /id=eq\.1&handled_at=is\.null/.test(c.url) && c.body.action === 'budget' && c.body.handled_at === handledAt), 'handled');
    assert(p.some((c) => /id=in\.\(2\)/.test(c.url) && c.body.decided_at && !('handled_at' in c.body)), 'no action yet (30 hours later)');
    calls.length = 0;
    metaOk = false;
    assertEquals((await handleEpisodes('episodes.sync', { ...who, open: [] }, U, null)).status, 403);
    assertEquals(calls.length, 0, 'no access: nothing read or written');
    assertEquals((await handleEpisodes('episodes.sync', { platform: 'google', accountId: '1', platformToken: T, open: [] }, U, null)).status, 400);
    assertEquals((await handleEpisodes('episodes.sync', { ...who, open: [] }, '', null)).status, 401, 'no user: refused');
    // متجر مش عضو فيه: ٤٠٤ قبل أي قراءة أو كتابة في السجل (ولا حتى سؤال المنصة)
    metaOk = true; calls.length = 0;
    assertEquals((await handleEpisodes('episodes.sync', { ...who, open: [], store: 'aaaaaaaa-bbbb-cccc-dddd-eeeeeeeeeeee' }, U, null)).status, 404);
    assertEquals(calls.length, 0, 'another store: nothing read or written');
    // عضو في المتجر (مشاهد) بيسجّل في سجل المتجر نفسه — اللي فتح الأداة من الفريق
    const V = '22222222-3333-4444-5555-666666666666';
    w.members = { [V]: 'viewer' };
    await handleEpisodes('episodes.sync', { ...who, open: [{ ad: '55', kind: 'waste' }], store: STORE }, V, null);
    assertEquals(calls.filter((c) => c.method === 'POST').map((c) => c.body[0].store_id + '|' + c.body[0].user_id), [STORE + '|' + V]);
    // حساب متجر تاني عند العضو (مش حساب المتجر في المنصة — ٢٨ نوفمبر ٢٠٢٦): مبيتسجّلش ولا بيتقري، حتى لو المنصة بتأكد إنه شايفه
    calls.length = 0;
    w.accounts = { meta: 'act_999' };
    for (const action of ['episodes.sync', 'episodes.decide', 'episodes.amounts']) {
      const r = await handleEpisodes(action, { ...who, open: [{ ad: '66', kind: 'waste' }], decisions: [{ id: 1, handledAt: null, action: null }],
        amounts: [{ id: 1, saved: 1, lost: 1, cur: 'SAR' }], store: STORE }, V, null);
      assertEquals([r.status, await r.json()], [409, { error: 'account' }], action);
    }
    assertEquals(calls.length, 0, 'another store account: nothing read or written');
  } finally { restoreFetch(); }
});

Deno.test('حسابات المتجر: المالك بس بيختار حساب المتجر في كل منصة بإثبات من المنصة، وواحد لكل منصة، والسجل بالمنصة بس', async () => {
  const U = '11111111-2222-3333-4444-555555555555', M = '22222222-3333-4444-5555-666666666666', V = '33333333-4444-5555-6666-777777777777',
    X = '44444444-5555-6666-7777-888888888888';
  const w: StoreWorld = { owner: U, members: { [M]: 'manager', [V]: 'viewer' } };
  let metaSees = 'act_9';
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('graph.facebook.com') > -1) return url.indexOf('/' + metaSees + '?') > -1 ? json({ id: metaSees, name: 'X' }) : json({ error: { code: 100 } }, 400);
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz', pick = (accountId: string) => ({ store: STORE, platform: 'meta', accountId, platformToken: T });
    const call = async (who: string, b: any) => { const r = await handleStoreAccount(b, who, null); return [r.status, await r.json()]; };
    // المدير والمشاهد مبيختاروش (قرار صاحب المنتج: «المالك فقط»)، واللي برّه المتجر «مش موجود»
    assertEquals(await call(M, pick('act_9')), [403, { error: 'role' }], 'a manager does not choose the store accounts');
    assertEquals(await call(V, pick('act_9')), [403, { error: 'role' }]);
    assertEquals(await call(X, pick('act_9')), [404, { error: 'store' }]);
    assertEquals(await call('not-a-user', pick('act_9')), [401, { error: 'login', code: 'LOGIN' }]);
    assertEquals(await call(U, { ...pick('act_9'), store: 'not-a-store' }), [404, { error: 'store' }]);
    assertEquals([w.chosen, w.audit], [undefined, undefined], 'nothing written');
    // حساب صاحبه مش شايفه في المنصة = مرفوض (محدش يحط حساب ملوش صلاحية عليه)
    assertEquals((await call(U, pick('act_7')))[0], 403, 'the platform must confirm he sees it');
    assertEquals((await call(U, { ...pick('act_9'), platform: 'tiktok' }))[0], 400, 'a platform with no store account');
    assertEquals(w.chosen, undefined);
    // المالك: بيتحفظ، والسجل بالمنصة بس (من غير رقم الحساب)
    assertEquals(await call(U, pick('act_9')), [200, { ok: true, accounts: { meta: 'act_9' } }]);
    assertEquals([w.chosen!.length, w.chosen![0].store_id, w.chosen![0].platform, w.chosen![0].account_id, w.chosen![0].chosen_by], [1, STORE, 'meta', 'act_9', U]);
    assertEquals(w.audit!.map((a) => [a.store_id, a.actor, a.action, a.target]), [[STORE, U, 'account', 'meta']], 'the log says the platform, not the account number');
    // نفس الحساب تاني: مفيش كتابة ولا سطر في السجل
    assertEquals(await call(U, pick('act_9')), [200, { ok: true, accounts: { meta: 'act_9' } }]);
    assertEquals([w.chosen!.length, w.audit!.length], [1, 1], 'the same account again changes nothing');
    // التغيير: واحد لكل منصة — الجديد مكان القديم
    metaSees = 'act_8';
    assertEquals(await call(U, pick('act_8')), [200, { ok: true, accounts: { meta: 'act_8' } }]);
    assertEquals([w.accounts, w.audit!.length], [{ meta: 'act_8' }, 2], 'one account per platform: the new one replaces the old');
  } finally { restoreFetch(); }
});

// ---------- ربط المتجر لـ Google وSnapchat (connect.ts — المرحلة ٢، ٢٨ نوفمبر ٢٠٢٦) ----------
// قاعدة بيانات وهمية للربط (store_connections بفلاتر الإصدار والقفل زي PostgREST) و Cloudflare وهمي (api/store-fetch.js): الكاش صالح لو
// المفتاح هو validAccess، والتجديد بيرجّع نسخة ومفتاح جديدين (B)
const LM = '22222222-3333-4444-5555-666666666666', LV = '33333333-4444-5555-6666-777777777777', LX = '44444444-5555-6666-7777-888888888888';
const SNAP_ACCT = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', SNAP_OTHER = 'ffffffff-bbbb-4ccc-8ddd-eeeeeeeeeeee';
// upstream = رد Cloudflare لكل طلبات القراءة (حالة وجسم)؛ inner = حالة رد المنصة جوّه الرد الناجح؛ onRenew = بيحصل وسط التجديد (المالك ربط
// تاني مثلاً)؛ keyReply = رد runner_key_get؛ workerDown = الشبكة لـ Cloudflare وقعت
type LinkWorld = StoreWorld & { links: Record<string, any>; workerCalls: any[]; refreshFails?: boolean; validAccess?: string; connectReply?: { status: number; body: any };
  upstream?: { status: number; body: any }; inner?: number; onRenew?: () => void; keyReply?: unknown; workerDown?: boolean;
  graph?: (url: string, init?: RequestInit) => Response };   // Graph API الوهمي (ربط Meta — المرحلة ٣)
function linkData(b: any): unknown {
  if (b.endpoint === 'google-list-accounts') {
    return { accounts: [{ id: '1111111111', name: 'Store', loginCustomerId: '9999999999' }, { id: '2222222222', name: 'Other client', loginCustomerId: null }, { name: 'no id' }, { id: 7 }],
      errors: [{ customerId: '5' }], inactive: ['3333333333'] };
  }
  if (b.endpoint === 'snapchat-ads-fetch' && b.params.action === 'accounts') {
    return { organizations: [{ organization: { name: 'Agency', ad_accounts: [{ ad_account: { id: SNAP_ACCT, name: 'Store snap' } }, { ad_account: { id: SNAP_OTHER, name: 'Other client' } }] } }] };
  }
  return { echo: b.params };
}
function linkWorld(extra: Partial<LinkWorld> = {}): LinkWorld {
  const w: LinkWorld = { owner: '11111111-2222-3333-4444-555555555555', members: { [LM]: 'manager', [LV]: 'viewer' },
    accounts: { google: '1111111111', snapchat: SNAP_ACCT, meta: 'act_111' }, links: {}, workerCalls: [], validAccess: 'ACCESS_A', ...extra };
  resetConnectForTests();
  setSleepForTests(() => Promise.resolve());
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    const method = (init && init.method) || 'GET';
    if (url.indexOf('/rest/v1/rpc/runner_key_get') > -1) return json(w.keyReply !== undefined ? w.keyReply : 'k'.repeat(40));
    if (url.indexOf('/rest/v1/store_connections') > -1) {
      const u = new URL(url.replace(/^undefined/, 'http://db'));
      const val = (k: string) => { const v = u.searchParams.get(k); return v && v.indexOf('eq.') === 0 ? v.slice(3) : null; };
      if (method === 'POST') { const b = JSON.parse(String(init!.body)); w.links[b.platform] = { ...b }; return new Response(null, { status: 201 }); }
      // الصفوف اللي بتطابق كل الفلاتر زي PostgREST — من غير المنصة = كل منصات المتجر — و stores(owner_id) = مالك المتجر دلوقتي
      const p = val('platform'), ver = val('version'), or = u.searchParams.get('or');
      const free = (row: any) => !or || (() => { const cut = Date.parse(decodeURIComponent((/lt\.([^,)]+)/.exec(or) || [])[1] || '')); return !row.refreshing_until || Date.parse(row.refreshing_until) < cut; })();
      const hits = Object.keys(w.links).filter((k) => !p || k === p).map((k) => w.links[k])
        .filter((row) => row.store_id === val('store_id') && (!ver || String(row.version) === ver) && free(row));
      const back = String((((init && init.headers) || {}) as any).prefer || '').indexOf('return=representation') > -1;
      if (method === 'GET') return json(hits.map((row) => ({ ...row, stores: { owner_id: w.owner } })));
      if (method === 'DELETE') {
        hits.forEach((row) => { delete w.links[row.platform]; });
        return back ? json(hits.map((row) => ({ platform: row.platform }))) : new Response(null, { status: 204 });
      }
      if (method === 'PATCH') {
        const patch = JSON.parse(String(init!.body));
        hits.forEach((row) => Object.assign(row, patch));
        return back ? json(hits.map((row) => ({ ...row }))) : new Response(null, { status: 204 });
      }
    }
    if (url === 'https://adscenter.online/api/store-fetch') {
      const b = JSON.parse(String(init!.body));
      w.workerCalls.push({ key: ((init!.headers || {}) as any)['x-runner-key'], ...b });
      if (w.workerDown) throw new TypeError('network down');
      if (b.op === 'connect') return w.connectReply ? json(w.connectReply.body, w.connectReply.status) : json({ sealed: 'v2.SEALED_A', access: 'ACCESS_A', expiresIn: 3600 });
      if (w.upstream) return json(w.upstream.body, w.upstream.status);
      const data = linkData(b), inner = w.inner || 200;
      if (b.access !== undefined) return json(b.access === w.validAccess ? { status: inner, data } : { status: 401, code: 'ACCESS' });
      if (w.onRenew) w.onRenew();
      if (w.refreshFails) return json({ error: 'refresh rejected', code: 'AUTH' }, 401);
      w.validAccess = 'ACCESS_B';
      return json({ status: inner, data, sealed: 'v2.SEALED_B', access: 'ACCESS_B', expiresIn: 3600 });
    }
    if (w.graph && url.indexOf('https://graph.facebook.com/') === 0) return w.graph(url, init);
    throw new Error('unexpected fetch ' + url);
  });
  return w;
}
// ربط محفوظ بنسخة ومفتاح مشفّرين بجد (نفس linkAad)
// sealedFor = متجر تاني (نسخة متتفكّش هنا)؛ connectedBy = اللي ربط (من غيره المالك)؛ login = رقم المدير (null = Google من غير مدير)
async function seedLink(w: LinkWorld, platform: string, o: { access?: string | null; accessExp?: number; refreshingUntil?: string | null; version?: number;
  usedAt?: string; sealedFor?: string; connectedBy?: string; login?: string | null } = {}) {
  const s = await seal('v2.SEALED_A', linkAad(o.sealedFor || STORE, platform, 'sealed'));
  const a = o.access === null ? null : await seal(o.access || 'ACCESS_A', linkAad(STORE, platform, 'access'));
  w.links[platform] = { store_id: STORE, platform, sealed_ct: s.ct, sealed_iv: s.iv, access_ct: a ? a.ct : null, access_iv: a ? a.iv : null,
    access_exp: new Date(o.accessExp || Date.now() + 3600000).toISOString(), login_customer_id: platform === 'google' ? (o.login === undefined ? '9999999999' : o.login) : null,
    connected_by: o.connectedBy || w.owner, connected_at: '2026-11-28T10:00:00Z', used_at: o.usedAt || new Date().toISOString(), refreshing_until: o.refreshingUntil || null,
    version: o.version || 1 };
}
async function linkCallAs(who: string, action: string, b: Record<string, unknown>): Promise<[number, any]> {
  const r = await handleConnect(action, { store: STORE, ...b }, who, null);
  return [r.status, await r.json()];
}

Deno.test('ربط المتجر: المالك بس بيربط بكود شاشة الموافقة — النسخة والمفتاح بيتحفظوا مشفّرين ومربوطين بالمتجر، والسجل بالمنصة، وحسابات الربط للمالك يختار منها', async () => {
  const w = linkWorld();
  try {
    const go = { platform: 'google', code: 'CODE_1', redirectUri: 'https://adscenter.online/app', codeVerifier: 'v'.repeat(50) };
    assertEquals(await linkCallAs(LM, 'store.connect', go), [403, { error: 'role' }], 'a manager does not connect the store');
    assertEquals(await linkCallAs(LV, 'store.connect', go), [403, { error: 'role' }]);
    assertEquals(await linkCallAs(LX, 'store.connect', go), [404, { error: 'store' }], 'not in the store = not found');
    assertEquals(await linkCallAs(w.owner, 'store.connect', { ...go, platform: 'tiktok' }), [400, { error: 'platform' }], 'no store link for TikTok');
    assertEquals(await linkCallAs(w.owner, 'store.connect', { ...go, code: '' }), [400, { error: 'request' }]);
    assertEquals(w.workerCalls.length, 0, 'nothing reached Cloudflare');
    const [st, out] = await linkCallAs(w.owner, 'store.connect', go);
    assertEquals(st, 200);
    const c = w.workerCalls[0];
    assertEquals([c.op, c.platform, c.store, c.code, c.redirectUri, c.codeVerifier, c.key], ['connect', 'google', STORE, 'CODE_1', 'https://adscenter.online/app', 'v'.repeat(50), 'k'.repeat(40)],
      'the code goes to Cloudflare with the runner key');
    const row = w.links.google;
    assert(row.sealed_ct.indexOf('SEALED') < 0 && row.access_ct.indexOf('ACCESS') < 0, 'stored encrypted, never as is');
    assertEquals([await unseal(row.sealed_ct, row.sealed_iv, linkAad(STORE, 'google', 'sealed')), await unseal(row.access_ct, row.access_iv, linkAad(STORE, 'google', 'access'))],
      ['v2.SEALED_A', 'ACCESS_A'], 'bound to this store and column');
    await assertRejects(() => unseal(row.sealed_ct, row.sealed_iv, linkAad('aaaaaaaa-8888-7777-6666-555555555555', 'google', 'sealed')), Error, undefined, 'another store cannot open it');
    assertEquals([row.connected_by, row.login_customer_id], [w.owner, '9999999999'], 'the manager account the link reaches the store account through');
    assertEquals(w.audit!.map((a) => [a.action, a.target]), [['connect', 'google']], 'the log says the platform');
    // للمالك بس: حسابات الربط كلها عشان يختار (هو اللي ربط)
    assertEquals(out.accounts.map((a: any) => a.id), ['1111111111', '2222222222']);
    // أخطاء Cloudflare بتتقال واضحة
    const failures: [{ status: number; body: any }, [number, any]][] = [[{ status: 403, body: { code: 'NO_SCOPE' } }, [403, { error: 'scope' }]],
      [{ status: 409, body: { code: 'NO_REFRESH' } }, [409, { error: 'refresh' }]], [{ status: 401, body: { code: 'AUTH' } }, [409, { error: 'code' }]],
      [{ status: 500, body: { code: 'SERVER' } }, [502, { error: 'upstream' }]]];
    for (const [reply, want] of failures) {
      w.connectReply = reply;
      assertEquals(await linkCallAs(w.owner, 'store.connect', { ...go, platform: 'snapchat', codeVerifier: undefined }), want, JSON.stringify(reply));
    }
    assertEquals(w.links.snapchat, undefined, 'nothing saved on failure');
    // الإلغاء: المالك بس، والسجل
    assertEquals(await linkCallAs(LM, 'store.disconnect', { platform: 'google' }), [403, { error: 'role' }]);
    assertEquals(await linkCallAs(w.owner, 'store.disconnect', { platform: 'google' }), [200, { ok: true }]);
    assertEquals([w.links.google, w.audit!.slice(-1)[0].action], [undefined, 'disconnect']);
    assertEquals(await linkCallAs(w.owner, 'store.link.accounts', { platform: 'google' }), [404, { error: 'connection' }], 'not connected');
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: أي عضو بيقرا حساب المتجر بس — Cloudflare بياخد مفتاح الكاش، ورقم المدير من الربط، والقوائم بحساب المتجر بس', async () => {
  const w = linkWorld();
  try {
    await seedLink(w, 'google');
    await seedLink(w, 'snapchat');
    const ads = { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '111-111-1111', loginCustomerId: '0000000000', accessToken: 'stolen', period: 'last7' } };
    const [st, out] = await linkCallAs(LV, 'store.fetch', ads);
    assertEquals([st, out.status], [200, 200], 'a viewer reads through the store');
    const c = w.workerCalls[0];
    assertEquals([c.op, c.access, c.sealed, c.params.customerId, c.params.loginCustomerId, 'accessToken' in c.params], ['fetch', 'ACCESS_A', undefined, '1111111111', '9999999999', false],
      'the cached session key, the store account, the link manager number — never the browser\'s token');
    // حساب تاني (عميل تاني عند اللي ربط): مرفوض قبل ما يوصل لـ Cloudflare
    const before = w.workerCalls.length;
    assertEquals(await linkCallAs(LV, 'store.fetch', { ...ads, params: { customerId: '2222222222' } }), [409, { error: 'account' }]);
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'ads', adAccountId: SNAP_OTHER } }), [409, { error: 'account' }]);
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'daily' } }), [409, { error: 'account' }], 'an account action with no account');
    assertEquals(w.workerCalls.length, before, 'nothing reached Cloudflare');
    // القوائم: حساب المتجر بس، من غير المنظمة ولا الأخطاء ولا المقفولة
    const [, gl] = await linkCallAs(LM, 'store.fetch', { platform: 'google', endpoint: 'google-list-accounts', params: {} });
    assertEquals(gl.data, { accounts: [{ id: '1111111111', name: 'Store', loginCustomerId: '9999999999' }], errors: [], inactive: [] });
    const [, sl] = await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'accounts' } });
    assertEquals(sl.data, { organizations: [{ organization: { ad_accounts: [{ ad_account: { id: SNAP_ACCT, name: 'Store snap' } }] } }] });
    // أفعال Snapchat بالكائن (الصور مثلاً) مسموحة — موثّقة كمخاطرة متبقية
    assertEquals((await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'thumbs', media: ['m1'] } }))[0], 200);
    // طلبات غلط
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'google', endpoint: 'google-token', params: {} }), [400, { error: 'request' }]);
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'delete' } }), [400, { error: 'request' }]);
    assertEquals(await linkCallAs(LV, 'store.fetch', { ...ads, params: { customerId: '1111111111', pad: 'x'.repeat(17000) } }), [400, { error: 'request' }]);
    assertEquals(await linkCallAs(LX, 'store.fetch', ads), [404, { error: 'store' }]);
    delete w.accounts!.google;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [409, { error: 'account' }], 'no store account chosen yet');
    w.accounts!.google = '1111111111';
    delete w.links.google;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [404, { error: 'connection' }]);
    // المالك: حسابات الربط كلها (هو اللي ربط) — والمدير لأ
    assertEquals((await linkCallAs(w.owner, 'store.link.accounts', { platform: 'snapchat' }))[1].accounts.map((a: any) => a.id), [SNAP_ACCT, SNAP_OTHER]);
    assertEquals(await linkCallAs(LM, 'store.link.accounts', { platform: 'snapchat' }), [403, { error: 'role' }]);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: التجديد بقفل — الكاش المنتهي أو المرفوض بيجدد ويحفظ الجديد مشفّر، والربط اللي اتشال بيتمسح، وجهاز بيجدد = نستنى ونقرا الجديد', async () => {
  const w = linkWorld();
  try {
    const ads = { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111' } };
    // ١) الكاش خلص: قفل، وتجديد بالنسخة، وحفظ النسخة والمفتاح الجديدين، والإصدار بيزيد والقفل بيتفك
    await seedLink(w, 'google', { accessExp: Date.now() - 1000 });
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200);
    assertEquals([w.workerCalls[0].sealed, w.workerCalls[0].access], ['v2.SEALED_A', undefined], 'renewed with the sealed copy');
    const row = w.links.google;
    assertEquals([row.version, row.refreshing_until, await unseal(row.sealed_ct, row.sealed_iv, linkAad(STORE, 'google', 'sealed')),
      await unseal(row.access_ct, row.access_iv, linkAad(STORE, 'google', 'access'))], [2, null, 'v2.SEALED_B', 'ACCESS_B']);
    // ٢) الطلب الجاي من الكاش الجديد — من غير تجديد
    w.workerCalls = [];
    await linkCallAs(LM, 'store.fetch', ads);
    assertEquals([w.workerCalls.length, w.workerCalls[0].access], [1, 'ACCESS_B']);
    // ٣) المنصة رفضت مفتاح الكاش (اتلغى قبل وقته): تجديد
    w.validAccess = 'NOT_THIS';
    w.workerCalls = [];
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200);
    assertEquals(w.workerCalls.map((c) => c.access ? 'cache' : 'renew'), ['cache', 'renew']);
    // ٤) جهاز تاني بيجدد دلوقتي (القفل ماسك): نستنى ونقرا الكاش الجديد اللي حفظه
    await seedLink(w, 'google', { access: 'OLD', accessExp: Date.now() - 1000, refreshingUntil: new Date(Date.now() + 20000).toISOString(), version: 7 });
    w.validAccess = 'ACCESS_A';
    let reads = 0;
    setSleepForTests(async () => {
      if (++reads === 2) { const a = await seal('ACCESS_A', linkAad(STORE, 'google', 'access')); Object.assign(w.links.google, { version: 8, refreshing_until: null, access_ct: a.ct, access_iv: a.iv, access_exp: new Date(Date.now() + 3600000).toISOString() }); }
    });
    w.workerCalls = [];
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200);
    assertEquals(w.workerCalls.map((c) => c.access || c.sealed), ['ACCESS_A'], 'no second renewal: the fresh cache');
    // ...ولو فضل ماسك: «مشغول» من غير تجديد
    await seedLink(w, 'google', { access: null, refreshingUntil: new Date(Date.now() + 20000).toISOString(), version: 9 });
    setSleepForTests(() => Promise.resolve());
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [503, { error: 'busy' }]);
    assertEquals(w.workerCalls.length, 0);
    // ٥) المنصة شالت الصلاحية: الربط بيتمسح والمالك يربط تاني
    await seedLink(w, 'google', { access: null });
    w.refreshFails = true;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [409, { error: 'reconnect' }]);
    assertEquals(w.links.google, undefined, 'the dead link is removed');
  } finally { setSleepForTests((ms) => new Promise((ok) => setTimeout(ok, ms))); restoreFetch(); }
  assertEquals(onlyStoreAccount('google', null, '1'), { accounts: [], errors: [], inactive: [] });
  assertEquals(onlyStoreAccount('snapchat', { organizations: 5 }, SNAP_ACCT), { organizations: [] });
});

Deno.test('ربط المتجر: المالك يختار حساب المتجر من حسابات الربط من غير مفتاح شخصي، والعضو بيسجّل «ما حققته» عن طريق الربط', async () => {
  const w = linkWorld({ accounts: {} });
  try {
    await seedLink(w, 'google');
    // من غير مفتاح شخصي: الحساب لازم يكون من حسابات الربط
    let r = await handleStoreAccount({ store: STORE, platform: 'google', accountId: '2222222222' }, w.owner, null);
    assertEquals([r.status, (await r.json()).accounts], [200, { google: '2222222222' }]);
    assertEquals(w.links.google.login_customer_id, null, 'this account is reached directly');
    r = await handleStoreAccount({ store: STORE, platform: 'google', accountId: '1111111111' }, w.owner, null);
    assertEquals([r.status, w.links.google.login_customer_id], [200, '9999999999'], 'the manager number follows the new store account');
    r = await handleStoreAccount({ store: STORE, platform: 'google', accountId: '5555555555' }, w.owner, null);
    assertEquals(r.status, 403, 'not reachable by the store link');
    r = await handleStoreAccount({ store: STORE, platform: 'snapchat', accountId: SNAP_ACCT }, w.owner, null);
    assertEquals([r.status, await r.json()], [404, { error: 'connection' }], 'Snapchat not connected');
    r = await handleStoreAccount({ store: STORE, platform: 'google', accountId: '1111111111' }, LM, null);
    assertEquals(r.status, 403, 'a manager does not choose');
    // العضو بيسجّل ويقرا سجل «ما حققته» لحساب المتجر عن طريق الربط (من غير مفتاح شخصي)، وحساب تاني لأ
    let posted = 0;
    const prev = globalThis.fetch;
    globalThis.fetch = ((input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.indexOf('/rest/v1/alert_episodes') > -1) { if ((init && init.method) === 'POST') posted++; return Promise.resolve(json([])); }
      return prev(input, init);
    }) as typeof fetch;
    const ep = await handleEpisodes('episodes.sync', { store: STORE, platform: 'google', accountId: '1111111111', open: [{ ad: '9', kind: 'waste' }] }, LV, null);
    assertEquals([ep.status, posted], [200, 1], 'recorded through the store link');
    const other = await handleEpisodes('episodes.sync', { store: STORE, platform: 'google', accountId: '2222222222', open: [] }, LV, null);
    assertEquals(other.status, 409, 'another account: no');
    delete w.links.google;
    const noLink = await handleEpisodes('episodes.sync', { store: STORE, platform: 'google', accountId: '1111111111', open: [] }, LV, null);
    assertEquals(noLink.status, 400, 'no link and no key: the platform token is required again');
  } finally { restoreFetch(); }
});

// مرور الطفرات على connect.ts (٢٨ نوفمبر ٢٠٢٦): ٢٦ من ٣٨ طفرة نجت من الاختبارات اللي فوق — الاختبارات دي بتقفل كل فرع منهم
Deno.test('ربط المتجر: القراءة صارمة — رقم المدير من الربط بس، وأفعال Snapchat بالكائن مع حساب تاني مرفوضة، والأحرف بتتوحّد، ومن غير حساب متجر مفيش قراءة', async () => {
  const w = linkWorld();
  try {
    // Google والربط بيوصل للحساب مباشرة (من غير مدير): رقم المدير اللي جاي من المتصفح بيتشال
    await seedLink(w, 'google', { login: null });
    assertEquals((await linkCallAs(LV, 'store.fetch', { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111', loginCustomerId: '0000000000' } }))[0], 200);
    assertEquals('loginCustomerId' in w.workerCalls[0].params, false, 'no manager number from the browser');
    await seedLink(w, 'snapchat');
    // فعل بالكائن (الصور) ومعاه رقم حساب تاني: مرفوض — رقم الحساب لو اتبعت لازم يكون حساب المتجر
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'thumbs', media: ['m1'], adAccountId: SNAP_OTHER } }),
      [409, { error: 'account' }]);
    assertEquals(w.workerCalls.length, 0);
    // رقم حساب المتجر بأحرف كبيرة: مقبول، وبيوصل لـ Cloudflare زي ما هو محفوظ
    assertEquals((await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'ads', adAccountId: SNAP_ACCT.toUpperCase() } }))[0], 200);
    assertEquals(w.workerCalls[0].params.adAccountId, SNAP_ACCT);
    // حالة رد المنصة بتوصل زي ما هي (403 مثلاً) — مش «تمام»
    w.inner = 403;
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'ads', adAccountId: SNAP_ACCT } }),
      [200, { status: 403, data: { echo: { action: 'ads', adAccountId: SNAP_ACCT } } }]);
    w.inner = undefined;
    // من غير حساب متجر في Snapchat: ولا حتى أفعال الكائن (الربط ممكن يوصل لحسابات تانية عند المالك)
    delete w.accounts!.snapchat;
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'thumbs', media: ['m1'] } }), [409, { error: 'account' }]);
    assertEquals(w.workerCalls.length, 0);
    // دخول غلط: «سجّل الدخول» مش «مش موجود»، وعملية مش معروفة
    assertEquals(await linkCallAs('not-a-user', 'store.fetch', { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111' } }), [401, { error: 'login', code: 'LOGIN' }]);
    assertEquals(await linkCallAs(w.owner, 'store.nonsense', { platform: 'google' }), [400, { error: 'action' }]);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: قائمة الحسابات للفريق — حساب المتجر بس حتى في الخطأ (خطأ Google فيه أرقام حسابات المالك)، وحساب المتجر المقفول برقمه هو بس', async () => {
  const w = linkWorld();
  try {
    await seedLink(w, 'google');
    const list = { platform: 'google', endpoint: 'google-list-accounts', params: {} };
    // كل الحسابات فشلت عند Google (502): الرسالة والرمز بس — من غير errors وinactive (أرقام حسابات المالك التانية)
    w.upstream = { status: 200, body: { status: 502, data: { error: 'Google failed', code: 'PERMISSION_DENIED', errors: [{ customerId: '2222222222', error: 'x' }], inactive: ['3333333333'] } } };
    assertEquals(await linkCallAs(LV, 'store.fetch', list), [200, { status: 502, data: { error: 'Google failed', code: 'PERMISSION_DENIED' } }]);
    w.upstream = { status: 200, body: { status: 403, data: 'odd' } };
    assertEquals(await linkCallAs(LV, 'store.fetch', list), [200, { status: 403, data: { error: null, code: null } }]);
    // حساب المتجر مقفول على Google Ads: رقمه هو بس في inactive، والمقفولة التانية لأ
    w.upstream = { status: 200, body: { status: 200, data: { accounts: [{ id: '2222222222' }], errors: [{ customerId: '2222222222' }], inactive: ['1111111111', '3333333333'] } } };
    assertEquals(await linkCallAs(LV, 'store.fetch', list), [200, { status: 200, data: { accounts: [], errors: [], inactive: ['1111111111'] } }]);
    // Snapchat فشلت: الرسالة بس، من غير المنظمات
    await seedLink(w, 'snapchat');
    w.upstream = { status: 200, body: { status: 401, data: { error: 'Snapchat says no', organizations: [{ organization: { ad_accounts: [{ ad_account: { id: SNAP_OTHER } }] } }] } } };
    assertEquals(await linkCallAs(LV, 'store.fetch', { platform: 'snapchat', endpoint: 'snapchat-ads-fetch', params: { action: 'accounts' } }),
      [200, { status: 401, data: { error: 'Snapchat says no', code: null } }]);
    // المالك بيختار من حسابات الربط: اللي من غير رقم بيتشال
    w.upstream = undefined;
    assertEquals((await linkCallAs(w.owner, 'store.link.accounts', { platform: 'google' }))[1].accounts.map((a: any) => a.id), ['1111111111', '2222222222']);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: الكاش وآخر استخدام — المفتاح اللي فاضله أقل من دقيقتين بيتجدد، والاستخدام بيتسجّل، والفشل بيفك القفل من غير ما يمسح الربط', async () => {
  const w = linkWorld();
  const ads = { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111' } };
  try {
    // آخر استخدام من يومين: القراءة من الكاش بتحدّثه (من غيره المسح اليومي كان هيمسح ربط شغّال بعد ٦٠ يوم)
    await seedLink(w, 'google', { usedAt: new Date(Date.now() - 2 * 86400000).toISOString() });
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200);
    assert(Date.parse(w.links.google.used_at) > Date.now() - 60000, 'used now: ' + w.links.google.used_at);
    // ...ولو من دقيقة: مفيش كتابة (مرة في الساعة بالكتير)
    const recent = new Date(Date.now() - 60000).toISOString();
    await seedLink(w, 'google', { usedAt: recent });
    await linkCallAs(LV, 'store.fetch', ads);
    assertEquals(w.links.google.used_at, recent);
    // مفتاح الكاش فاضله دقيقة: بيتجدد قبل ما يخلص وسط الطلب، والجديد عايش الساعة اللي المنصة إدّتها
    await seedLink(w, 'google', { accessExp: Date.now() + 60000 });
    w.workerCalls = [];
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200);
    assertEquals(w.workerCalls.map((c) => c.access ? 'cache' : 'renew'), ['renew']);
    assert(Date.parse(w.links.google.access_exp) > Date.now() + 3500000, 'the new key lasts the hour: ' + w.links.google.access_exp);
    // Cloudflare وقع في الكاش: «خطأ» مش أرقام فاضية
    w.validAccess = 'ACCESS_A';
    await seedLink(w, 'google');
    w.upstream = { status: 500, body: { error: 'boom' } };
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [502, { error: 'upstream' }]);
    // التجديد فشل (مش رفض صلاحية): القفل بيتفك، والنسخة والإصدار زي ما هم — والربط باقي
    await seedLink(w, 'google', { access: null, version: 4 });
    const sealedBefore = w.links.google.sealed_ct;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [502, { error: 'upstream' }]);
    assertEquals([w.links.google.refreshing_until, w.links.google.version, w.links.google.sealed_ct], [null, 4, sealedBefore], 'unlocked, nothing else changed');
    w.upstream = undefined;
    // الشبكة لـ Cloudflare وقعت وسط التجديد: نفس الكلام (من غير «مشغول» ٣٠ ثانية للفريق)، وفي الكاش كمان
    w.workerDown = true;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [502, { error: 'upstream' }]);
    assertEquals([w.links.google.refreshing_until, w.links.google.version], [null, 4]);
    await seedLink(w, 'google');
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [502, { error: 'upstream' }]);
    w.workerDown = false;
    // النسخة متتفكّش (مشفّرة لمتجر تاني): «اربط تاني» والقفل بيتفك — والربط مبيتمسحش (لو مفتاح الخادم اتغيّر غلط، الربط يرجع لما المفتاح يرجع)
    await seedLink(w, 'google', { access: null, sealedFor: 'aaaaaaaa-8888-7777-6666-555555555555' });
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [409, { error: 'reconnect' }]);
    assertEquals([w.links.google.refreshing_until, w.workerCalls.length], [null, 0]);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: السباقات والمالك — الربط بيتشال وسط الانتظار، وإعادة الربط وسط تجديد قديم مبتتمسحش ولا يتكتب فوقها، وربط المالك القديم مبيتقريش', async () => {
  const w = linkWorld();
  const ads = { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111' } };
  try {
    // جهاز تاني بيجدد، وأثناء الانتظار المالك ألغى الربط: «مش مربوط» مش «مشغول»
    await seedLink(w, 'google', { access: null, refreshingUntil: new Date(Date.now() + 20000).toISOString() });
    setSleepForTests(async () => { delete w.links.google; });
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [404, { error: 'connection' }]);
    setSleepForTests(() => Promise.resolve());
    // المالك ربط تاني وسط تجديد قديم: الإصدار الجديد مختلف، فالتجديد القديم مبيكتبش فوق الربط الجديد…
    await seedLink(w, 'google', { version: 1764300000000 });
    const newRow = w.links.google, newCopy = { ...newRow };
    await seedLink(w, 'google', { access: null, version: 1 });
    const oldRow = { ...w.links.google };
    w.onRenew = () => { w.links.google = newRow; };
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200, 'the data from the old renewal is still right');
    assertEquals(w.links.google, newCopy, 'the new link is not overwritten');
    // …ولو المنصة رفضت المفتاح القديم: الربط الجديد مبيتمسحش
    w.links.google = { ...oldRow };
    w.refreshFails = true;
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [409, { error: 'reconnect' }]);
    assertEquals(w.links.google, newCopy, 'the new link is not deleted');
    w.onRenew = undefined;
    w.refreshFails = false;
    // ربط المالك القديم (الملكية اتنقلت والمسح اتأخر): مبيتقريش، ومحدش يشوفه مربوط
    await seedLink(w, 'google', { connectedBy: LM });
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [404, { error: 'connection' }]);
    assertEquals(await linkCallAs(w.owner, 'store.link.accounts', { platform: 'google' }), [404, { error: 'connection' }]);
    assertEquals([await hasLink(STORE, 'google'), w.workerCalls.length], [false, 0]);
    // hasLink: منصات ربط المتجر بس (TikTok مفيش)، ومتجر برقم صحيح بس
    await seedLink(w, 'google');
    w.links.tiktok = { ...w.links.google, platform: 'tiktok' };
    assertEquals([await hasLink(STORE, 'google'), await hasLink(STORE, 'tiktok'), await hasLink('nope', 'google')], [true, false, false]);
    delete w.links.tiktok;
    // رقم المدير بشكله الصحيح بس (١٠ أرقام)
    await setLinkLogin(STORE, '12345');
    assertEquals(w.links.google.login_customer_id, null);
    await setLinkLogin(STORE, '1234567890');
    assertEquals(w.links.google.login_customer_id, '1234567890');
  } finally { setSleepForTests((ms) => new Promise((ok) => setTimeout(ok, ms))); restoreFetch(); }
});

Deno.test('ربط المتجر: الربط والإلغاء — الطلب الناقص مبيوصلش Cloudflare، والإصدار جديد دايماً، ومفتاح المُشغّل الغلط بيتقري تاني، والإلغاء لمنصة واحدة وسطره بس لو كان فيه ربط', async () => {
  const w = linkWorld();
  const ads = { platform: 'google', endpoint: 'google-ads-fetch', params: { customerId: '1111111111' } };
  try {
    const go = { platform: 'google', code: 'CODE_1', redirectUri: 'https://adscenter.online/app', codeVerifier: 'v'.repeat(50) };
    for (const bad of [{ ...go, redirectUri: undefined }, { ...go, codeVerifier: null }, { ...go, codeVerifier: 'v'.repeat(129) }, { ...go, code: 'c'.repeat(2049) }]) {
      assertEquals(await linkCallAs(w.owner, 'store.connect', bad), [400, { error: 'request' }], JSON.stringify(bad).slice(0, 90));
    }
    assertEquals(w.workerCalls.length, 0, 'nothing reached Cloudflare');
    // Cloudflare رد «تمام» من غير النسخة، أو الشبكة وقعت: مفيش حفظ ولا سطر في السجل
    w.connectReply = { status: 200, body: { access: 'ACCESS_A' } };
    assertEquals(await linkCallAs(w.owner, 'store.connect', go), [502, { error: 'upstream' }]);
    w.connectReply = undefined;
    w.workerDown = true;
    assertEquals(await linkCallAs(w.owner, 'store.connect', go), [502, { error: 'upstream' }]);
    w.workerDown = false;
    assertEquals([w.links.google, w.audit], [undefined, undefined], 'nothing saved, nothing logged');
    // الإصدار الجديد مختلف عن أي إصدار قديم ممكن تجديد قديم لسه شايله (مش ١)
    assertEquals((await linkCallAs(w.owner, 'store.connect', go))[0], 200);
    assert(Number(w.links.google.version) > 1e12, 'a fresh version: ' + w.links.google.version);
    // مفتاح المُشغّل من Vault غلط: مفيش طلب لـ Cloudflare، والمحاولة الجاية بتقرا تاني
    resetConnectForTests();
    w.keyReply = 'short';
    w.workerCalls = [];
    assertEquals(await linkCallAs(LV, 'store.fetch', ads), [502, { error: 'upstream' }]);
    assertEquals(w.workerCalls.length, 0);
    w.keyReply = undefined;
    assertEquals((await linkCallAs(LV, 'store.fetch', ads))[0], 200, 'read again after a failure');
    // الإلغاء: Google بس، وSnapchat فاضل
    await seedLink(w, 'snapchat');
    const logged = w.audit!.length;
    assertEquals(await linkCallAs(w.owner, 'store.disconnect', { platform: 'google' }), [200, { ok: true }]);
    assertEquals([w.links.google, !!w.links.snapchat, w.audit!.length], [undefined, true, logged + 1], 'one platform only');
    // إلغاء ربط مش موجود: تمام، من غير سطر في السجل
    assertEquals(await linkCallAs(w.owner, 'store.disconnect', { platform: 'google' }), [200, { ok: true }]);
    assertEquals(w.audit!.length, logged + 1, 'no log line for nothing');
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر: اختيار حساب المتجر من غير مفتاح — Snapchat بأي أحرف بيتحفظ زي ما المنصة كتبته، ومنصة مالهاش ربط متجر مرفوضة كمنصة', async () => {
  const w = linkWorld({ accounts: {} });
  try {
    await seedLink(w, 'snapchat');
    const r = await handleStoreAccount({ store: STORE, platform: 'snapchat', accountId: SNAP_ACCT.toUpperCase() }, w.owner, null);
    assertEquals([r.status, (await r.json()).accounts], [200, { snapchat: SNAP_ACCT }]);
    // TikTok مالوش ربط متجر ولا حساب متجر: «منصة غير مقبولة» مش «مش مربوط»
    const m = await handleStoreAccount({ store: STORE, platform: 'tiktok', accountId: '123' }, w.owner, null);
    assertEquals([m.status, await m.json()], [400, { error: 'platform' }]);
  } finally { restoreFetch(); }
});

// ---------- ربط المتجر بـ Meta (metastore.ts + connect.ts — المرحلة ٣، ٢٩ نوفمبر ٢٠٢٦) ----------
// Graph API الوهمي: كود «GOOD» ← مفتاح MT_A لـ ٦٠ يوم، «GOOD2» ← MT_C، والتجديد ← MT_B، وMT_DEAD = Meta رفضته. روابط الصفحة التالية
// فيها المفتاح زي Graph الحقيقي
const MT_A = 'EAAmetaTokenAAAAAAAAAAAAAAAAAAAA', MT_B = 'EAAmetaTokenBBBBBBBBBBBBBBBBBBBB', MT_C = 'EAAmetaTokenCCCCCCCCCCCCCCCCCCCC', MT_DEAD = 'EAAmetaTokenDEADDDDDDDDDDDDDDDDD';
// رابط الرجوع المسجّل في إعدادات Login for Business (الشاشة بتتفتح بإعادة توجيه — meta.js connectStoreMeta)
const META_RU = 'https://adscenter.online/app';
type MetaCtl = { calls: { url: string; method: string; body: string }[]; down: boolean; accountsFail: boolean };
function metaWorld(extra: Partial<LinkWorld> = {}): { w: LinkWorld; m: MetaCtl } {
  const m: MetaCtl = { calls: [], down: false, accountsFail: false };
  const w = linkWorld({ ...extra, graph: (url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? String(init.body) : '';
    m.calls.push({ url, method, body });
    if (m.down) throw new TypeError('network down');
    const u = new URL(url), q = u.searchParams, path = u.pathname.replace(/^\/v\d+\.\d+/, '');
    if (path === '/oauth/access_token') {
      if (q.get('client_id') !== '2950488078638871' || q.get('client_secret') !== 'test-app-secret') return json({ error: { code: 1, message: 'app' } }, 400);
      const code = q.get('code');
      if (code) {
        // زي Meta الحقيقية (وثيقة «Manually Build a Login Flow»): كود شاشة اتفتحت بإعادة توجيه بيتبدّل بنفس رابط الرجوع المسجّل بس (Strict Mode)
        if (q.get('redirect_uri') !== META_RU) return json({ error: { code: 100, message: 'Error validating verification code. Please make sure your redirect_uri is identical' } }, 400);
        if (code === 'GOOD') return json({ access_token: MT_A, token_type: 'bearer', expires_in: 5184000 });
        if (code === 'GOOD2') return json({ access_token: MT_C, token_type: 'bearer' });
        if (code === 'LONG') return json({ access_token: MT_A, token_type: 'bearer', expires_in: 99999999 });
        return json({ error: { code: 100, message: 'bad code' } }, 400);
      }
      if (q.get('fb_exchange_token') === MT_DEAD) return json({ error: { code: 190, message: 'expired' } }, 400);
      if (q.get('grant_type') !== 'fb_exchange_token' || q.get('set_token_expires_in_60_days') !== 'true') return json({ error: { code: 1, message: 'grant' } }, 400);
      return json({ access_token: MT_B, token_type: 'bearer', expires_in: 5184000 });
    }
    if (path === '/oauth/revoke') return json({ success: true });
    const tok = method === 'POST' ? new URLSearchParams(body).get('access_token') : q.get('access_token');
    if (tok === MT_DEAD) return json({ error: { code: 190, message: 'Session has expired' } }, 400);
    if (path === '/me/adaccounts') {
      if (m.accountsFail) return json({ error: { code: 200, message: 'Permissions error', error_data: { blame: ['act_222', 'act_333'] } } }, 403);
      if (q.get('after') === 'X') return json({ data: [] });
      return json({ data: [{ id: 'act_111', name: 'Store' }, { id: 'act_222', name: 'Other client' }],
        paging: { cursors: { after: 'X' }, next: 'https://graph.facebook.com/v26.0/me/adaccounts?access_token=' + tok + '&after=X' } });
    }
    if (path === '/act_111/insights') return json({ data: [{ spend: '5' }], paging: { cursors: { after: 'Y' }, next: 'https://graph.facebook.com/v26.0/act_111/insights?access_token=' + tok + '&after=Y' } });
    if (path === '/9001/previews') return json({ data: [{ body: '<iframe src="x">' }] });
    if (path === '/9001') return json({ id: '9001', source: 'https://video.example/v.mp4' });
    if (path === '/' && method === 'POST') {
      const batch = JSON.parse(new URLSearchParams(body).get('batch') || '[]');
      return json(batch.map((b: any) => ({ code: 200, body: JSON.stringify({ id: b.relative_url.split('?')[0], link: 'https://graph.facebook.com/x?access_token=' + tok }) })));
    }
    return json({ error: { code: 100, message: 'unknown path ' + path } }, 400);
  } });
  return { w, m };
}
async function seedMeta(w: LinkWorld, o: { token?: string; expMs?: number; version?: number; sealedFor?: string; usedAt?: string } = {}) {
  const s = await seal(o.token || MT_A, linkAad(o.sealedFor || STORE, 'meta', 'sealed'));
  w.links.meta = { store_id: STORE, platform: 'meta', sealed_ct: s.ct, sealed_iv: s.iv, access_ct: null, access_iv: null,
    access_exp: new Date(Date.now() + (o.expMs === undefined ? 50 * 86400000 : o.expMs)).toISOString(), login_customer_id: null,
    connected_by: w.owner, connected_at: '2026-11-29T10:00:00Z', used_at: o.usedAt || new Date().toISOString(), refreshing_until: null, version: o.version || 1 };
}
const metaFetchAs = (who: string, params: Record<string, unknown>) => linkCallAs(who, 'store.fetch', { platform: 'meta', endpoint: 'meta-graph', params });

Deno.test('ربط المتجر بـ Meta: المالك بس بيربط بكود Login for Business — الخادم بيبدّله بسر التطبيق ويحفظ المفتاح مشفّر لـ ٦٠ يوم، وإعادة الربط بتلغي القديم عند Meta', async () => {
  const { w, m } = metaWorld();
  try {
    assertEquals(await linkCallAs(LM, 'store.connect', { platform: 'meta', code: 'GOOD', redirectUri: META_RU }), [403, { error: 'role' }]);
    assertEquals(await linkCallAs(w.owner, 'store.connect', { platform: 'meta', redirectUri: META_RU }), [400, { error: 'request' }]);
    // رابط الرجوع: رابط الأداة المسجّل عند Meta بس (أي رابط تاني بيترفض عندنا قبل ما يوصل Meta)
    for (const ru of [undefined, '', 'https://evil.example/app', 'http://adscenter.online/app', META_RU + '?x=1', META_RU + '/', 'https://adscenter.online/'] as (string | undefined)[]) {
      assertEquals(await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'GOOD', redirectUri: ru }), [400, { error: 'request' }], String(ru));
    }
    assertEquals(m.calls.length, 0, 'nothing reached Meta');
    const [st, out] = await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'GOOD', redirectUri: META_RU });
    assertEquals([st, out.accounts.map((a: any) => a.id)], [200, ['act_111', 'act_222']], 'the owner picks from what they granted');
    const ex = new URL(m.calls[0].url);
    assertEquals([ex.pathname, ex.searchParams.get('code'), ex.searchParams.get('client_secret'), ex.searchParams.get('redirect_uri')], ['/v26.0/oauth/access_token', 'GOOD', 'test-app-secret', META_RU],
      'exchanged with the same return link the screen was opened with');
    const row = w.links.meta;
    assert(row.sealed_ct.indexOf(MT_A) < 0 && row.access_ct === null, 'stored encrypted, no cache');
    assertEquals(await unseal(row.sealed_ct, row.sealed_iv, linkAad(STORE, 'meta', 'sealed')), MT_A);
    const days = (Date.parse(row.access_exp) - Date.now()) / 86400000;
    assert(days > 59.9 && days <= 60, '60 days: ' + days);
    assert(Number(row.version) > 1e12 && row.connected_by === w.owner && row.login_customer_id === null);
    assertEquals(w.audit!.map((a) => [a.action, a.target]), [['connect', 'meta']]);
    // إعادة الربط: المفتاح الجديد مكان القديم، والقديم بيتلغي عند Meta
    m.calls = [];
    assertEquals((await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'GOOD2', redirectUri: META_RU }))[0], 200);
    assertEquals(await unseal(w.links.meta.sealed_ct, w.links.meta.sealed_iv, linkAad(STORE, 'meta', 'sealed')), MT_C);
    assertEquals(m.calls.filter((c) => c.url.indexOf('/oauth/revoke') > -1).map((c) => new URL(c.url).searchParams.get('revoke_token')), [MT_A], 'the replaced key is revoked at Meta');
    // كود مستخدم أو غلط: «اربط تاني»، ومفيش حفظ
    const before = w.links.meta.sealed_ct;
    assertEquals(await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'USED', redirectUri: META_RU }), [409, { error: 'code' }]);
    assertEquals(w.links.meta.sealed_ct, before);
    // مدة أطول من ٦٠ يوم في الرد: بنحسبها ٦٠ (التجديد قبل آخر مدة الإعداد مش بعدها)
    assertEquals((await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'LONG', redirectUri: META_RU }))[0], 200);
    assert((Date.parse(w.links.meta.access_exp) - Date.now()) / 86400000 <= 60, 'capped at 60 days');
    // من غير سر التطبيق: خطأ عندنا مش في الكود
    Deno.env.delete('META_APP_SECRET');
    assertEquals(await linkCallAs(w.owner, 'store.connect', { platform: 'meta', code: 'GOOD', redirectUri: META_RU }), [502, { error: 'upstream' }]);
  } finally { Deno.env.set('META_APP_SECRET', 'test-app-secret'); restoreFetch(); }
});

Deno.test('ربط المتجر بـ Meta: أي عضو بيقرا حساب المتجر بس — المسارات المحصورة، والقائمة بحساب المتجر، والدفعة بيبنيها الخادم، والمفتاح عمره ما بيرجع للمتصفح', async () => {
  const { w, m } = metaWorld();
  try {
    await seedMeta(w, { usedAt: new Date(Date.now() - 2 * 86400000).toISOString() });
    const [st, out] = await metaFetchAs(LV, { path: '/act_111/insights', query: { fields: 'spend', time_range: { since: '2026-11-01', until: '2026-11-28' }, access_token: 'stolen', method: 'post' } });
    assertEquals([st, out.status, out.data.data], [200, 200, [{ spend: '5' }]], 'a viewer reads the store account');
    assert(Date.parse(w.links.meta.used_at) > Date.now() - 60000, 'used now (the daily purge keeps a store in use)');
    const q = new URL(m.calls[0].url).searchParams;
    assertEquals([q.getAll('access_token'), q.get('time_range'), q.has('method')], [[MT_A], '{"since":"2026-11-01","until":"2026-11-28"}', false],
      'the store key only; objects as JSON; no method override');
    assert(JSON.stringify(out).indexOf(MT_A) < 0 && out.data.paging.next.indexOf('access_token=&') > -1, 'the next-page link has no key: ' + out.data.paging.next);
    // حساب تاني، ومسارات مش من اللي الأداة بتطلبها: مرفوضة قبل Meta
    m.calls = [];
    for (const [p, want] of [['/act_222/insights', 409], ['/act_111/customaudiences', 400], ['/act_111', 400], ['/me', 400], ['/9001/likes', 400],
      ['/oauth/access_token', 400], ['/v25.0/act_111/insights', 400]] as [string, number][]) {
      assertEquals((await metaFetchAs(LV, { path: p }))[0], want, p);
    }
    assertEquals((await metaFetchAs(LV, { path: '/act_111/insights', query: { Fields: 'x' } }))[0], 400, 'query keys are lower case');
    assertEquals((await metaFetchAs(LV, { path: '/act_111/insights', method: 'DELETE' }))[0], 400);
    assertEquals(m.calls.length, 0, 'nothing reached Meta');
    // كائن برقمه (المفتاح نفسه مبيوصلش غير للي المالك اختاره)
    assertEquals((await metaFetchAs(LV, { path: '/9001/previews', query: { ad_format: 'MOBILE_FEED_STANDARD' } }))[1].data, { data: [{ body: '<iframe src="x">' }] });
    assertEquals((await metaFetchAs(LV, { path: '/9001', query: { fields: 'source' } }))[1].data.id, '9001');
    // قائمة الحسابات: حساب المتجر بس، من غير صفحات — وفي الخطأ الرسالة والرمز بس
    assertEquals((await metaFetchAs(LM, { path: '/me/adaccounts', query: { fields: 'id,name', limit: 100 } }))[1], { status: 200, data: { data: [{ id: 'act_111', name: 'Store' }] } });
    m.accountsFail = true;
    assertEquals((await metaFetchAs(LM, { path: '/me/adaccounts' }))[1], { status: 403, data: { error: { message: 'Permissions error', code: 200 } } });
    m.accountsFail = false;
    // الدفعة: أرقام وحقول بس — الخادم بيبني كل عنصر، والرد من غير المفتاح
    m.calls = [];
    const [bs, bo] = await metaFetchAs(LV, { path: '/', method: 'POST', ids: ['5', '6'], fields: 'id,name,creative{body}' });
    assertEquals([bs, bo.data.length, bo.data[0].code], [200, 2, 200]);
    const sent = new URLSearchParams(m.calls[0].body);
    assertEquals([m.calls[0].method, JSON.parse(sent.get('batch')!), sent.get('access_token')],
      ['POST', [{ method: 'GET', relative_url: '5?fields=id%2Cname%2Ccreative%7Bbody%7D' }, { method: 'GET', relative_url: '6?fields=id%2Cname%2Ccreative%7Bbody%7D' }], MT_A]);
    assert(JSON.stringify(bo).indexOf(MT_A) < 0, 'no key inside the batch bodies');
    for (const bad of [{ ids: ['act_1'], fields: 'id' }, { ids: Array.from({ length: 51 }, (_, i) => String(i)), fields: 'id' }, { ids: ['5'], fields: 'id&access_token=x' }, { ids: [], fields: 'id' }]) {
      assertEquals((await metaFetchAs(LV, { path: '/', method: 'POST', ...bad }))[0], 400, JSON.stringify(bad).slice(0, 60));
    }
    assertEquals((await metaFetchAs(LV, { path: '/x', method: 'POST', ids: ['5'], fields: 'id' }))[0], 400);
    // الشبكة وقعت: «خطأ» من غير مسح الربط
    m.down = true;
    assertEquals(await metaFetchAs(LV, { path: '/act_111/insights' }), [502, { error: 'upstream' }]);
    m.down = false;
    assert(!!w.links.meta);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر بـ Meta: المفتاح بيتجدد لما يفضل أقل من ٣٠ يوم، والمنتهي أو اللي Meta رفضته بيتمسح، والعطل المؤقت بيكمّل بالقديم', async () => {
  const { w, m } = metaWorld();
  const read = { path: '/act_111/insights' };
  try {
    // ١٠ أيام فاضلين: تجديد بسر التطبيق، والمفتاح الجديد بيتحفظ بإصدار جديد ومدة ٦٠ يوم، والطلب بيروح بيه
    await seedMeta(w, { expMs: 10 * 86400000, version: 3 });
    assertEquals((await metaFetchAs(LV, read))[0], 200);
    const ref = new URL(m.calls[0].url).searchParams;
    assertEquals([ref.get('grant_type'), ref.get('set_token_expires_in_60_days'), ref.get('fb_exchange_token')], ['fb_exchange_token', 'true', MT_A]);
    assertEquals(new URL(m.calls[1].url).searchParams.get('access_token'), MT_B, 'read with the new key');
    const row = w.links.meta;
    assertEquals([await unseal(row.sealed_ct, row.sealed_iv, linkAad(STORE, 'meta', 'sealed')), row.version], [MT_B, 4]);
    assert(Date.parse(row.access_exp) > Date.now() + 59 * 86400000);
    // ٤٠ يوم فاضلين: من غير تجديد
    await seedMeta(w, { expMs: 40 * 86400000 });
    m.calls = [];
    await metaFetchAs(LV, read);
    assertEquals(m.calls.map((c) => new URL(c.url).pathname), ['/v26.0/act_111/insights']);
    // التجديد وقع (الشبكة): الطلب بيكمّل بالقديم — لسه شغّال لحد آخر مدته
    await seedMeta(w, { expMs: 10 * 86400000 });
    let n = 0;
    const g = w.graph!;
    w.graph = (url, init) => { if (url.indexOf('/oauth/access_token') > -1 && !n++) throw new TypeError('down'); return g(url, init); };
    m.calls = [];
    assertEquals((await metaFetchAs(LV, read))[0], 200);
    assertEquals(new URL(m.calls[m.calls.length - 1].url).searchParams.get('access_token'), MT_A);
    w.graph = g;
    // المالك ربط تاني وسط التجديد: المفتاح المجدَّد مبيتكتبش فوق الربط الجديد (بإصدار الربط)
    await seedMeta(w, { expMs: 10 * 86400000, version: 5 });
    const fresh = await seal(MT_C, linkAad(STORE, 'meta', 'sealed'));
    w.graph = (url, init) => {
      if (url.indexOf('fb_exchange_token') > -1) w.links.meta = { ...w.links.meta, sealed_ct: fresh.ct, sealed_iv: fresh.iv, version: 1764400000000 };
      return g(url, init);
    };
    assertEquals((await metaFetchAs(LV, read))[0], 200);
    w.graph = g;
    assertEquals([await unseal(w.links.meta.sealed_ct, w.links.meta.sealed_iv, linkAad(STORE, 'meta', 'sealed')), w.links.meta.version], [MT_C, 1764400000000], 'the new link stays');
    // Meta رفضت المفتاح في التجديد أو في الطلب: الربط بيتمسح والمالك يربط تاني
    await seedMeta(w, { token: MT_DEAD, expMs: 10 * 86400000 });
    assertEquals(await metaFetchAs(LV, read), [409, { error: 'reconnect' }]);
    assertEquals(w.links.meta, undefined);
    await seedMeta(w, { token: MT_DEAD });
    assertEquals(await metaFetchAs(LV, read), [409, { error: 'reconnect' }]);
    assertEquals(w.links.meta, undefined);
    // انتهى (محدش فتح المتجر ٦٠ يوم): من غير ما نسأل Meta
    await seedMeta(w, { expMs: -1000 });
    m.calls = [];
    assertEquals(await metaFetchAs(LV, read), [409, { error: 'reconnect' }]);
    assertEquals([w.links.meta, m.calls.length], [undefined, 0]);
    // مفتاح متشفّر لمتجر تاني (مفتاح الخادم اتغيّر غلط): «اربط تاني» من غير ما يتمسح
    await seedMeta(w, { sealedFor: 'aaaaaaaa-8888-7777-6666-555555555555' });
    assertEquals(await metaFetchAs(LV, read), [409, { error: 'reconnect' }]);
    assert(!!w.links.meta);
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر بـ Meta: الإلغاء بيلغي المفتاح عند Meta، وحسابات الربط للمالك بس، و«ما حققته» للعضو عن طريق الربط', async () => {
  const { w, m } = metaWorld();
  try {
    await seedMeta(w);
    assertEquals((await linkCallAs(w.owner, 'store.link.accounts', { platform: 'meta' }))[1].accounts.map((a: any) => a.id), ['act_111', 'act_222']);
    assertEquals(await linkCallAs(LM, 'store.link.accounts', { platform: 'meta' }), [403, { error: 'role' }]);
    // مفتاح المتجر انتهى: «مش مربوط» من غير ما نسأل Meta بمفتاح ميّت
    await seedMeta(w, { expMs: -1000 });
    m.calls = [];
    assertEquals(await linkCallAs(w.owner, 'store.link.accounts', { platform: 'meta' }), [404, { error: 'connection' }]);
    assertEquals([m.calls.length, w.links.meta], [0, undefined]);
    await seedMeta(w);
    // العضو بيسجّل «ما حققته» لحساب المتجر في Meta عن طريق الربط (من غير مفتاح شخصي)
    let posted = 0;
    const prev = globalThis.fetch;
    globalThis.fetch = ((input: any, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input.url;
      if (url.indexOf('/rest/v1/alert_episodes') > -1) { if ((init && init.method) === 'POST') posted++; return Promise.resolve(json([])); }
      return prev(input, init);
    }) as typeof fetch;
    const ep = await handleEpisodes('episodes.sync', { store: STORE, platform: 'meta', accountId: 'act_111', open: [{ ad: '9', kind: 'waste' }] }, LV, null);
    assertEquals([ep.status, posted], [200, 1]);
    globalThis.fetch = prev;
    m.calls = [];
    assertEquals(await linkCallAs(w.owner, 'store.disconnect', { platform: 'meta' }), [200, { ok: true }]);
    assertEquals(w.links.meta, undefined);
    assertEquals(m.calls.filter((c) => c.url.indexOf('/oauth/revoke') > -1).map((c) => new URL(c.url).searchParams.get('revoke_token')), [MT_A]);
    assertEquals(w.audit!.slice(-1)[0].target, 'meta');
  } finally { restoreFetch(); }
});

Deno.test('ربط المتجر بـ Meta: التحقق الصافي — المسار والباراميترات والدفعة ومسح المفتاح', () => {
  assertEquals(metaPath('/me/adaccounts', 'act_1'), { kind: 'accounts' });
  assertEquals(metaPath('/act_1/ads', 'act_1'), { kind: 'account', edge: 'ads' });
  assertEquals(metaPath('/act_2/ads', 'act_1'), 'account');
  assertEquals(metaPath('/123/previews', 'act_1'), { kind: 'object', id: '123', edge: 'previews' });
  assertEquals(metaPath('/123', 'act_1'), { kind: 'object', id: '123', edge: null });
  assertEquals([metaPath('/act_1/ads/', 'act_1'), metaPath('/123/comments', 'act_1'), metaPath('/me', 'act_1'), metaPath(5, 'act_1'), metaPath('/' + '1'.repeat(250), 'act_1')],
    [null, null, null, null, null]);
  assertEquals(metaQuery({ fields: 'a', limit: 5, time_range: { since: 'x' }, access_token: 't', method: 'post', batch: '[]', callback: 'f', skip: null }),
    { fields: 'a', limit: '5', time_range: '{"since":"x"}' });
  assertEquals([metaQuery({ 'a-b': '1' }), metaQuery([]), metaQuery('x'), metaQuery({ a: 'x'.repeat(8001) })], [null, null, null, null]);
  assertEquals(metaQuery(undefined), {});
  assertEquals(metaBatch(['1'], 'id,name'), [{ method: 'GET', relative_url: '1?fields=id%2Cname' }]);
  assertEquals([metaBatch('1', 'id'), metaBatch(['1'], 'id name'), metaBatch([1], 'id'), metaBatch(['1'], 'x'.repeat(4001))], [null, null, null, null]);
  assertEquals(scrub('a?access_token=TOK&b=TOK', 'TOK'), 'a?access_token=&b=');
  assertEquals(scrub('same', ''), 'same');
  assertEquals([metaDead({ error: { code: 190 } }), metaDead({ error: { code: '102' } }), metaDead({ error: { code: 200 } }), metaDead(null), metaDead('x')], [true, true, false, false, false]);
  assertEquals(onlyStoreMetaAccount({ data: [{ id: 'act_1' }, { id: 'act_2' }], paging: { next: 'u' } }, 'act_2'), { data: [{ id: 'act_2' }] });
  assertEquals(onlyStoreMetaAccount(null, 'act_2'), { data: [] });
  assertEquals(META_REFRESH_MS, 30 * 86400000);
});

Deno.test('حسابات المتجر: الإعدادات لكل حساب لحسابات المتجر بس — القراءة بتتفلتر، والحفظ لحساب تاني بيترفض، والنقل القديم بيتفلتر، والبريد كمان', async () => {
  const U = '11111111-2222-3333-4444-555555555555', M = '22222222-3333-4444-5555-666666666666', X = '44444444-5555-6666-7777-888888888888';
  const w: StoreWorld = { owner: U, accounts: { meta: 'act_1', google: '1234567890' },
    settings: { all: { roasTarget: 4 }, acct: { 'meta:act_1': { roasTarget: 3 }, 'meta:act_2': { roasTarget: 9 }, 'google:1234567890': { roasTarget: 5 }, 'snapchat:abc': { roasTarget: 2 } } } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('/rest/v1/user_settings') > -1) return json(url.indexOf('user_id=eq.' + X) > -1 || url.indexOf('user_id=eq.' + U) > -1 ? [{ settings: { all: { roasTarget: 1 } } }] : []);
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) return json({ all: {} });
    throw new Error('unexpected fetch ' + url);
  });
  try {
    // القراءة: حساب تاني اتحفظ قبل «حسابات المتجر» (متجر كان فيه كذا عميل) مبيوصلش
    const g = await (await handleUserSettings('usettings.get', { store: STORE }, U, null)).json();
    assertEquals(g.settings.acct, { 'meta:act_1': { roasTarget: 3 }, 'google:1234567890': { roasTarget: 5 } }, 'only the store accounts');
    assertEquals(g.store.accounts, { meta: 'act_1', google: '1234567890' });
    // الحفظ لحساب مش حساب المتجر: ٤٠٩ ومفيش حاجة بتتكتب (ولا المسح، ولا لو معاه حساب المتجر)
    for (const acct of [{ 'meta:act_2': { roasTarget: 1 } }, { 'meta:act_2': null }, { 'snapchat:abc': { roasTarget: 1 } }, { 'meta:act_1': { roasTarget: 1 }, 'meta:act_2': { roasTarget: 1 } }]) {
      const r = await handleUserSettings('usettings.set', { store: STORE, changes: { acct } }, U, null);
      assertEquals([r.status, await r.json()], [409, { error: 'account' }], JSON.stringify(acct));
    }
    assertEquals(w.applied, undefined, 'nothing applied');
    // حساب المتجر: بيتحفظ، والرد متفلتر (القديم اللي لسه في السجل مبيرجعش)
    const ok = await handleUserSettings('usettings.set', { store: STORE, changes: { acct: { 'meta:act_1': { roasTarget: 6 } } } }, U, null);
    const out = await ok.json();
    assertEquals([ok.status, out.settings.acct], [200, { 'meta:act_1': { roasTarget: 6 }, 'google:1234567890': { roasTarget: 5 } }]);
    // النقل القديم (base) بيتفلتر بدل ما يترفض
    w.applied = [];
    await handleUserSettings('usettings.set', { store: STORE, base: { all: { roasTarget: 2 }, acct: { 'meta:act_1': { roasTarget: 2 }, 'meta:act_2': { roasTarget: 2 } } }, asked: true }, U, null);
    assertEquals(w.applied[0].p_base.acct, { 'meta:act_1': { roasTarget: 2 } }, 'the old copy keeps the store account only');
    // البريد (المُشغّل): إعدادات المتجر بس لو الحساب حسابه — وإلا سجله القديم
    w.settings = { all: { roasTarget: 4 } };
    assertEquals((await userSettingsOf(U, 'meta', 'act_1', STORE))!.all, { roasTarget: 4 }, 'the store account: the store settings');
    assertEquals((await userSettingsOf(U, 'meta', 'act_1', null))!.all, { roasTarget: 4 }, 'found through his own store');
    assertEquals((await userSettingsOf(U, 'meta', 'act_2', STORE))!.all, { roasTarget: 1 }, 'another account: his own old record, never the store settings');
    w.members = { [M]: 'viewer' };
    assertEquals((await userSettingsOf(M, 'meta', 'act_1', null))!.all, { roasTarget: 4 }, 'a member: the store he belongs to');
    assertEquals((await userSettingsOf(X, 'meta', 'act_1', null))!.all, { roasTarget: 1 }, 'not in the store: never its settings');
  } finally { restoreFetch(); }
  // الدوال نفسها
  assertEquals(acctOfStore({ 'meta:act_1': 1, 'meta:act_10': 2 }, { meta: 'act_1' }), { 'meta:act_1': 1 }, 'act_10 is not act_1');
  assertEquals([acctOfStore({ 'meta:act_2': 1 }, { meta: 'act_1' }), acctOfStore(null, {}), acctOfStore({ a: 1 }, null)], [null, null, { a: 1 }]);
  assertEquals([acctOfStoreOk({ 'meta:act_1': 1 }, { meta: 'act_1' }), acctOfStoreOk({ 'meta:act_1': 1 }, {}), acctOfStoreOk({ 'google:act_1': 1 }, { meta: 'act_1' })],
    [true, false, false]);
});
// «كل حساب بمتجره» (قرار صاحب المنتج ٥ ديسمبر ٢٠٢٦ — المنتقي بقى بيعرض كل الحسابات): متجرين للمستخدم (بيملك الأول، ومشاهد في التاني) وسجله الشخصي.
// القراءة بترجّع الاتنين مع المتجر المفتوح، والحفظ الشخصي في سجله هو، وسجل «ما حققته» الشخصي من غير متجر وباسمه، والبريد بيلاقي نفس الصاحب، والإعدادات
// بتتبع الحساب لما المالك يغيّر حساب المتجر. قاعدة وهمية بنفس فلاتر PostgREST اللي الدوال بتستخدمها
const OS1 = '0a0a0a0a-0000-4000-8000-000000000001', OS2 = '0a0a0a0a-0000-4000-8000-000000000002', OSOWNER = '0f0f0f0f-0000-4000-8000-00000000000f';
function ownerWorld(U: string) {
  const w = {
    stores: [{ id: OS1, name: 'أ', owner_id: U }, { id: OS2, name: 'ب', owner_id: OSOWNER }],
    members: [{ store_id: OS2, user_id: U, role: 'viewer' }],
    accounts: { [OS1]: { meta: 'act_1' }, [OS2]: { meta: 'act_2', snapchat: 'sn2' } } as Record<string, Record<string, string>>,
    settings: { [OS1]: { all: { roasTarget: 3 }, acct: { 'meta:act_1': { roasTarget: 4 }, 'meta:act_9': { roasTarget: 1 } } }, [OS2]: { all: { roasTarget: 5 } } } as Record<string, any>,
    user: { all: { roasTarget: 7 }, acct: { 'meta:act_3': { roasTarget: 8 } }, prefs: { currency: 'SAR' }, asked: true } as any,
    episodes: [] as any[], userApplied: [] as any[], storeApplied: [] as any[], nextId: 1, failApply: false
  };
  const q = (url: string) => new URLSearchParams(url.split('?')[1] || '');
  const eqv = (p: URLSearchParams, k: string) => { const v = p.get(k); return v && v.indexOf('eq.') === 0 ? decodeURIComponent(v.slice(3)) : null; };
  const inList = (p: URLSearchParams, k: string) => { const v = p.get(k); return v && v.indexOf('in.(') === 0 ? v.slice(4, -1).split(',') : null; };
  // نفس user_settings_merge (٨ نوفمبر): all مكان القديمة، والحسابات بالمفتاح (null = مسح)، والتفضيلات بتتدمج، والمنصات مكان القديمة، والهدف جوّه all
  const merge = (cur: any, ch: any, goals: any, asked: boolean) => {
    const out = JSON.parse(JSON.stringify(cur || { all: {} }));
    Object.keys(ch || {}).forEach((k) => {
      const v = ch[k];
      if (k === 'all') out.all = v;
      else if (k === 'prefs') out.prefs = { ...(out.prefs || {}), ...v };
      else if (k === 'acct') { out.acct = { ...(out.acct || {}) }; Object.keys(v).forEach((a) => { if (v[a] === null) delete out.acct[a]; else out.acct[a] = v[a]; }); }
      else if (v === null) { if (out.plat) delete out.plat[k]; } else out.plat = { ...(out.plat || {}), [k]: v };
    });
    if (goals) out.all = { ...(out.all || {}), ...goals };
    if (asked) out.asked = true;
    return out;
  };
  const epMatch = (e: any, p: URLSearchParams) => {
    const sid = p.get('store_id');
    if (sid === 'is.null' ? e.store_id !== null : (sid && e.store_id !== sid.slice(3))) return false;
    const uid = eqv(p, 'user_id'); if (uid && e.user_id !== uid) return false;
    const pl = eqv(p, 'platform'); if (pl && e.platform !== pl) return false;
    const ac = eqv(p, 'account_id'); if (ac && e.account_id !== ac) return false;
    if (p.get('ended_at') === 'is.null' && e.ended_at) return false;
    const ids = inList(p, 'id'); if (ids && ids.indexOf(String(e.id)) < 0) return false;
    const one = eqv(p, 'id'); if (one && String(e.id) !== one) return false;
    return true;
  };
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null, p = q(url);
    if (url.indexOf('graph.facebook.com') > -1) {
      const m = /\/(act_\d+)\?/.exec(url);
      return m && ['act_1', 'act_2', 'act_3', 'act_4'].indexOf(m[1]) > -1 ? json({ id: m[1], name: 'N', currency: 'SAR', timezone_name: 'Asia/Riyadh' }) : json({ error: { code: 100 } }, 400);
    }
    if (url.indexOf('/rest/v1/stores?') > -1) {
      const id = eqv(p, 'id'), own = eqv(p, 'owner_id'), ids = inList(p, 'id');
      return json(w.stores.filter((s) => (!id || s.id === id) && (!own || s.owner_id === own) && (!ids || ids.indexOf(s.id) > -1)));
    }
    if (url.indexOf('/rest/v1/store_members?') > -1) {
      const sid = eqv(p, 'store_id'), uid = eqv(p, 'user_id'), ids = inList(p, 'store_id');
      const rows = w.members.filter((m) => (!sid || m.store_id === sid) && (!uid || m.user_id === uid) && (!ids || ids.indexOf(m.store_id) > -1));
      if (url.indexOf('stores(') > -1) return json(rows.map((m) => ({ role: m.role, stores: { id: m.store_id, name: w.stores.filter((s) => s.id === m.store_id)[0].name } })));
      return json(rows.map((m) => ({ role: m.role, store_id: m.store_id })));
    }
    if (url.indexOf('/rest/v1/store_accounts') > -1) {
      if (method === 'POST') { w.accounts[body.store_id] = { ...(w.accounts[body.store_id] || {}), [body.platform]: body.account_id }; return new Response(null, { status: 201 }); }
      const sid = eqv(p, 'store_id'), ids = inList(p, 'store_id'), pl = eqv(p, 'platform'), ac = eqv(p, 'account_id');
      const rows: any[] = [];
      Object.keys(w.accounts).forEach((s) => Object.keys(w.accounts[s]).forEach((k) => rows.push({ store_id: s, platform: k, account_id: w.accounts[s][k] })));
      return json(rows.filter((r) => (!sid || r.store_id === sid) && (!ids || ids.indexOf(r.store_id) > -1) && (!pl || r.platform === pl) && (!ac || r.account_id === ac)));
    }
    if (url.indexOf('/rest/v1/store_settings?') > -1) {
      const sid = eqv(p, 'store_id'), ids = inList(p, 'store_id');
      return json(Object.keys(w.settings).filter((s) => (!sid || s === sid) && (!ids || ids.indexOf(s) > -1)).map((s) => ({ store_id: s, settings: w.settings[s], updated_at: '2026-12-05T00:00:00Z' })));
    }
    if (url.indexOf('/rest/v1/user_settings?') > -1) return method === 'PATCH' ? new Response(null, { status: 204 }) : json(w.user ? [{ settings: w.user, updated_at: '2026-12-05T00:00:00Z', used_at: new Date().toISOString() }] : []);
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) {
      w.userApplied.push(body);
      if (w.failApply) return json({ message: 'down' }, 500);
      w.user = merge(w.user, body.p_changes, body.p_goals, body.p_asked);
      return json(w.user);
    }
    if (url.indexOf('/rest/v1/rpc/store_settings_apply') > -1) {
      w.storeApplied.push(body);
      if (w.failApply) return json({ message: 'down' }, 500);
      w.settings[body.p_store] = merge(w.settings[body.p_store], body.p_changes, body.p_goals, false);
      return json(w.settings[body.p_store]);
    }
    if (url.indexOf('/rest/v1/store_audit') > -1) return new Response(null, { status: 201 });
    if (url.indexOf('/rest/v1/alert_episodes') > -1) {
      if (method === 'POST') {
        (Array.isArray(body) ? body : [body]).forEach((r: any) => w.episodes.push({ id: w.nextId++, first_at: new Date().toISOString(), ended_at: null, ...r }));
        return new Response(null, { status: 201 });
      }
      const rows = w.episodes.filter((e) => epMatch(e, p));
      if (method === 'PATCH') { rows.forEach((e) => Object.assign(e, body)); return new Response(null, { status: 204 }); }
      return json(rows);
    }
    throw new Error('unexpected fetch ' + method + ' ' + url);
  });
  return w;
}
Deno.test('كل حساب بمتجره: القراءة بترجّع مع المتجر المفتوح متاجرك التانية بدورك وحساباتها، وسجلك الشخصي بكل حساباته — والبريد بيلاقي نفس الصاحب', async () => {
  const U = '11111111-2222-3333-4444-555555555555';
  ownerWorld(U);
  try {
    const g = await (await handleUserSettings('usettings.get', { store: OS1 }, U, null)).json();
    assertEquals(g.settings.acct, { 'meta:act_1': { roasTarget: 4 } }, 'the open store: its account only (act_9 from before the store accounts never shows)');
    assertEquals(g.store, { id: OS1, role: 'owner', accounts: { meta: 'act_1' } });
    assertEquals(g.others, [{ store: { id: OS2, role: 'viewer', accounts: { meta: 'act_2', snapchat: 'sn2' } }, settings: { all: { roasTarget: 5 }, prefs: { currency: 'SAR' }, asked: true } }],
      'your other store, with your role and its accounts');
    assertEquals(g.personal, { all: { roasTarget: 7 }, acct: { 'meta:act_3': { roasTarget: 8 } }, prefs: { currency: 'SAR' }, asked: true }, 'your own record, with all its accounts');
    // من غير متجر مبعوت: أول متجر ليك، والتاني في others
    const g2 = await (await handleUserSettings('usettings.get', {}, U, null)).json();
    assertEquals([g2.store.id, g2.others.map((o: any) => o.store.id)], [OS1, [OS2]]);
    // المتجر التاني مفتوح: الأول في others، وكل متجر متفلتر على حساباته
    const g3 = await (await handleUserSettings('usettings.get', { store: OS2 }, U, null)).json();
    assertEquals([g3.store.id, g3.store.role, g3.others.map((o: any) => [o.store.id, o.store.role])], [OS2, 'viewer', [[OS1, 'owner']]]);
    assertEquals(g3.others[0].settings.acct, { 'meta:act_1': { roasTarget: 4 } }, 'each store filtered to its own accounts');
    // البريد (runner.ts userSettingsOf) بيلاقي نفس الصاحب اللي الأداة بتلاقيه
    assertEquals((await userSettingsOf(U, 'meta', 'act_1', null))!.all, { roasTarget: 3 }, 'your store\'s account: that store');
    assertEquals((await userSettingsOf(U, 'meta', 'act_2', null))!.all, { roasTarget: 5 }, 'a store you are a member of chose it: that store');
    assertEquals((await userSettingsOf(U, 'meta', 'act_3', null))!.acct, { 'meta:act_3': { roasTarget: 8 } }, 'in none of your stores: your own record');
  } finally { restoreFetch(); }
});
Deno.test('كل حساب بمتجره: الحفظ الشخصي في سجلك انت (أي حساب، من غير دور ولا متجر)، ومعاه متجر = ٤٠٠، والمتجر اللي انت فيه «مشاهد» لسه مقفول', async () => {
  const U = '11111111-2222-3333-4444-555555555555';
  const w = ownerWorld(U);
  try {
    const r = await handleUserSettings('usettings.set', { personal: true, changes: { acct: { 'meta:act_3': { roasTarget: 6 }, 'snapchat:sn5': { roasTarget: 2 } } }, asked: true }, U, null);
    const out = await r.json();
    assertEquals([r.status, out.store, out.personal], [200, null, true]);
    assertEquals(out.settings.acct, { 'meta:act_3': { roasTarget: 6 }, 'snapchat:sn5': { roasTarget: 2 } }, 'merged into your own record');
    assertEquals(out.settings.prefs, { currency: 'SAR' }, 'your preferences come back too');
    assertEquals([w.userApplied.length, w.storeApplied.length, w.userApplied[0].p_base, w.userApplied[0].p_asked], [1, 0, null, true], 'nothing in any store, no old copy');
    await handleUserSettings('usettings.set', { personal: true, goals: { roasTarget: 2.5 } }, U, null);
    assertEquals(w.user.all.roasTarget, 2.5, 'the first-time target as your own starting value');
    const both = await handleUserSettings('usettings.set', { personal: true, store: OS1, changes: { acct: { 'meta:act_3': { roasTarget: 1 } } } }, U, null);
    assertEquals([both.status, await both.json()], [400, { error: 'store' }], 'personal and a store at once: refused');
    assertEquals((await handleUserSettings('usettings.set', { personal: true, changes: { acct: { 'bad key': { roasTarget: 1 } } } }, U, null)).status, 400, 'the same cleaning');
    assertEquals((await handleUserSettings('usettings.set', { personal: true }, U, null)).status, 400, 'nothing to save');
    const view = await handleUserSettings('usettings.set', { store: OS2, changes: { acct: { 'meta:act_2': { roasTarget: 1 } } } }, U, null);
    assertEquals(view.status, 403, 'a store you only view stays read only');
    assertEquals(w.userApplied.length, 2, 'only the two good personal saves');
  } finally { restoreFetch(); }
});
Deno.test('كل حساب بمتجره: سجل «ما حققته» الشخصي — من غير متجر وباسمك، بإثبات المنصة، ولأي حساب؛ ومعاه متجر = ٤٠٠، ومبيقراش سجل حد تاني ولا سجل متجر', async () => {
  const U = '11111111-2222-3333-4444-555555555555', OTHER = '22222222-3333-4444-5555-666666666666';
  const w = ownerWorld(U);
  try {
    const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
    const sync = (b: any, account = 'act_3') => handleEpisodes('episodes.sync', { platform: 'meta', accountId: account, platformToken: T, ...b }, U, null);
    const r = await sync({ personal: true, open: [{ ad: '111', kind: 'waste', cur: 'SAR' }] });
    assertEquals(r.status, 200);
    assertEquals(w.episodes.map((e) => [e.store_id, e.user_id, e.account_id, e.ad_id, e.kind, e.amount_currency]), [[null, U, 'act_3', '111', 'waste', 'SAR']], 'no store, yours');
    assertEquals((await r.json()).episodes.map((e: any) => [e.ad, e.kind]), [['111', 'waste']]);
    assertEquals((await sync({ store: OS1, open: null })).status, 409, 'the store path still takes the store\'s account only');
    assertEquals((await sync({ personal: true, store: OS1, open: null })).status, 400, 'personal and a store at once: refused');
    assertEquals((await sync({ personal: true, open: null }, 'act_7')).status, 403, 'the platform must confirm you see the account');
    // سجل مستخدم تاني وسجل متجر لنفس الحساب مبيدخلوش في سجلك
    w.episodes.push({ id: 90, store_id: null, user_id: OTHER, platform: 'meta', account_id: 'act_3', ad_id: '222', kind: 'loss', first_at: '2026-12-01T00:00:00Z', ended_at: null });
    w.episodes.push({ id: 91, store_id: OS1, user_id: U, platform: 'meta', account_id: 'act_3', ad_id: '333', kind: 'loss', first_at: '2026-12-01T00:00:00Z', ended_at: null });
    const mine = await (await sync({ personal: true, open: null })).json();
    assertEquals(mine.episodes.map((e: any) => e.ad), ['111'], 'only your own record');
    // المشكلة اختفت: بتخلص في سجلك بس
    await sync({ personal: true, open: [] });
    assertEquals(w.episodes.map((e) => [e.id, !!e.ended_at]), [[1, true], [90, false], [91, false]], 'ended in your record, the others untouched');
  } finally { restoreFetch(); }
});
Deno.test('كل حساب بمتجره: المالك يغيّر حساب المتجر — الجديد بياخد إعداداته الشخصية للمتجر، والقديم بياخد إعدادات المتجر لسجله الشخصي (اللي مالوش بس)، وفشل النسخ مبيوقفش الاختيار', async () => {
  const U = '11111111-2222-3333-4444-555555555555';
  const w = ownerWorld(U);
  try {
    const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz', pick = (id: string) => handleStoreAccount({ store: OS1, platform: 'meta', accountId: id, platformToken: T }, U, null);
    const r = await pick('act_3');
    assertEquals([r.status, (await r.json()).accounts], [200, { meta: 'act_3' }]);
    assertEquals(w.settings[OS1].acct['meta:act_3'], { roasTarget: 8 }, 'the new store account keeps your numbers');
    assertEquals(w.user.acct['meta:act_1'], { roasTarget: 4 }, 'the old one keeps the store\'s numbers in your own record');
    // الاتنين ليهم سجل في المكانين: مفيش نسخ
    w.storeApplied.length = 0; w.userApplied.length = 0;
    w.settings[OS1].acct['meta:act_4'] = { roasTarget: 2 }; w.user.acct['meta:act_4'] = { roasTarget: 9 };
    await pick('act_4');
    assertEquals([w.storeApplied.length, w.userApplied.length, w.settings[OS1].acct['meta:act_4'], w.user.acct['meta:act_3']], [0, 0, { roasTarget: 2 }, { roasTarget: 8 }],
      'records in both places stay as they are');
    // نفس الحساب تاني: مفيش نسخ ولا تغيير
    await pick('act_4');
    assertEquals([w.storeApplied.length, w.userApplied.length], [0, 0]);
    // النسخ فشل (قاعدة البيانات): الاختيار نفسه بيتحفظ
    w.failApply = true;
    w.user.acct['meta:act_2'] = { roasTarget: 6 };
    const f = await pick('act_2');
    assertEquals([f.status, (await f.json()).accounts, w.accounts[OS1].meta], [200, { meta: 'act_2' }, 'act_2'], 'a failed copy does not stop the choice');
  } finally { restoreFetch(); }
});
// ---------- «ما حققته» على الخادم — التخطيط (value.ts) بالوحدة المشتركة الحقيقية Live/js/value.js (تصميم ٦ ديسمبر ٢٠٢٦) ----------
async function valueLib(): Promise<ValueLib> {
  const w: any = {};
  new Function('window', await repoText('Live/js/value.js'))(w);
  return w.PauseProofValue;
}
const vd = (day: string, spend: number, sales = 0, results = 0) => ({ day, spend, sales, results });
// مشكلة بحقولها الافتراضية، وخيارات updateOf في يوم معيّن (الساعة ١٢، وسجل التعديلات معروف، والإعلان من غير تنبيه)
const vp = (x: Partial<VProblem> = {}): VProblem => ({ id: 1, ad_id: 'a', ad_type: 'results', kind: 'no_result', status: 'open', tz: 'UTC', settings: {}, started_on: '2026-12-01',
  alerted_at: '2026-12-01T09:00:00Z', handled_at: null, action_kind: null, action_level: null, ended_on: null, adset_id: null, campaign_id: null, ...x });
const vo = (today: string, x: Record<string, unknown> = {}) => ({ today, nowMs: Date.parse(today + 'T12:00:00Z'), known: true, hot: false, gone: '2026-01-01', ...x });
Deno.test('«ما حققته» على الخادم: إعلان المحرك → أيامه ونوعه، والمشكلة من حكم المحرك على كل إعلان (مش من قائمة التنبيهات المدموجة)', async () => {
  const V: any = await valueLib();
  const c = { nativeId: '120', offer: ' Summer ', adsetId: 9, campaignId: 7, campaignName: 'Camp', dailyDates: ['2026-12-01', '2026-12-02'], daily: [100, 50], dailyResults: [0, 2], dailySales: [0, 300] };
  const ad = adOf(c, true)!;
  assertEquals([ad.adId, ad.name, ad.adsetId, ad.campaignId, ad.adType, ad.days], ['120', 'Summer', '9', '7', 'sales',
    [{ day: '2026-12-01', spend: 100, results: 0, sales: 0 }, { day: '2026-12-02', spend: 50, results: 2, sales: 300 }]]);
  assertEquals(adOf(c, false)!.adType, 'results', 'the account records no sales value: judged on results');
  assertEquals(adOf({ ...c, dailySales: [0, 0] }, true)!.adType, 'results', 'no sales in its days: results (like the engine profitAd)');
  assertEquals(adOf({ id: 'bad id!' }, true), null);
  // العاجل من مشكلات السجل، أو مدموج جوّه عاجل تاني على نفس الإعلان (also). «مهم»، و«التكلفة فوق الحد» لوحدها، والهامشي (minor) = مش مشكلة
  const is = (level: string, code: string, x: Record<string, unknown> = {}) => ({ issues: [{ level, code, ...x }] });
  assertEquals(V.problemsOf({
    c1: is('critical', 'loss'), 's-ab': is('critical', 'cost-max', { also: ['waste-week'] }), c3: is('warning', 'waste'), c4: is('critical', 'cost-max', { also: [] }),
    c5: is('critical', 'waste', { minor: true }), c6: { issues: [{ level: 'critical', code: 'top-stopped' }, { level: 'critical', code: 'waste' }] }
  }, ['c1', 's-ab', 'c3', 'c4', 'c5', 'c6', 'c7'].map((id) => ({ id, nativeId: id === 's-ab' ? 'ab' : undefined }))),
  [{ ad: 'c1', code: 'loss' }, { ad: 'ab', code: 'waste-week' }, { ad: 'c6', code: 'waste' }], 'by the platform ad id; a losing ad inside «cost over your max» counts');
});
Deno.test('«ما حققته» على الخادم: المشكلة الجديدة ببدايتها الحقيقية لحد أمس، وإعلان له مشكلة قبلها = جديدة بس لو فيه يوم سيئ بعدها، أو تصرّفه عدّى عليه أسبوع والتنبيه لسه موجود', async () => {
  const V = await valueLib();
  const days = (from: number, list: [number, number, number][]) => list.map((x, i) => vd(V._.shiftKey('2026-11-01', from - 1 + i), x[0], x[1], x[2]));
  const ad = (id: string, d: ReturnType<typeof vd>[], adType: 'sales' | 'results' = 'results'): VAd => ({ adId: id, name: id, adsetId: 's', campaignId: 'c', campaignName: 'C', adType, days: d });
  const B: [number, number, number] = [100, 0, 0], G: [number, number, number] = [100, 0, 3];
  const ads: Record<string, VAd> = {
    a: ad('a', days(28, [G, B, B, B])), b: ad('b', days(31, [B])),
    // أمس كويس والنهارده لسه من غير نتيجة (يوم ناقص): البداية من آخر أيام سيئة مكتملة
    g: ad('g', days(28, [B, B, G, [20, 0, 0]])),
    s: ad('s', days(29, [[100, 150, 1], [100, 120, 1], [10, 0, 0]]), 'sales'),
    z: ad('z', days(18, Array.from({ length: 14 }, () => B)))
  };
  const ctx = { owner: { store: 'S1', user: 'U1' }, platform: 'meta', account: 'act_1', tz: 'UTC', currency: 'SAR', target: 3, settings: { roasTarget: 3 },
    now: '2026-12-01T10:00:00.000Z', source: 'server' as const };
  const make = (prior: VProblem[], ...hot: string[][]) => newProblems(V, prior, hot.map((h) => ({ ad: h[0], code: h[1] || 'waste' })), ads, ctx);
  const rows = make([vp({ ad_id: 'b' })], ['a'], ['b'], ['a'], ['404']);
  assertEquals(rows.length, 1, 'b already has an open problem; repeats and ads without numbers are out');
  assertEquals([rows[0].ad_id, rows[0].started_on, rows[0].after_on, rows[0].detected_at, rows[0].alerted_at, rows[0].alert_source, rows[0].store_id, rows[0].user_id, rows[0].status, rows[0].currency,
    rows[0].settings, rows[0].seen_on], ['a', '2026-11-29', null, ctx.now, ctx.now, 'server', 'S1', 'U1', 'open', 'SAR', { roasTarget: 3 }, '2026-12-01'],
    'the real start: 29 Nov, the first of the bad days');
  assertEquals(make([], ['g'])[0].started_on, '2026-11-28', 'today is not finished: the start is looked for from yesterday back');
  assertEquals([make([], ['s', 'loss'])[0], make([], ['a', 'loss'])[0]].map((r) => [r.kind, r.ad_type]), [['below_target', 'sales'], ['no_result', 'results']],
    'below target only for an ad that sold');
  // مشكلة قبلها خلصت: الجديدة بتبدأ بعد آخر يوم فيها، ومن غير يوم سيئ جديد التنبيه من أيامها هي
  const ended = (ad_id: string, day: string, x: Partial<VProblem> = {}) => vp({ ad_id, status: 'ended', started_on: '2026-11-18', ended_on: day, cleared_at: day + 'T10:00:00Z', ...x });
  assertEquals(make([ended('a', '2026-11-29')], ['a']).map((r) => [r.started_on, r.after_on]), [['2026-11-30', '2026-11-29']]);
  assertEquals(make([ended('a', '2026-11-25'), ended('a', '2026-11-30')], ['a']), [], 'no bad day after the last problem: the week still holds its days');
  // اتعالجت: التنبيه بعد التصرّف بأسبوع أو أقل لسه شايل أيام قبله. بعد أسبوع كامل = التصرّف منفعش: مشكلة جديدة من بعد يوم التصرّف
  const handled = (ad_id: string, day: string, x: Partial<VProblem> = {}) => vp({ ad_id, status: 'handled', handled_at: day + 'T10:00:00Z', action_kind: 'budget', action_level: 'ad', started_on: '2026-11-18', ...x });
  assertEquals([make([handled('z', '2026-11-24')], ['z']).length, make([handled('z', '2026-11-23')], ['z']).map((r) => [r.started_on, r.after_on])], [0, [['2026-11-24', '2026-11-23']]]);
  assertEquals(coveredOf(V, handled('z', '2026-11-24', { ended_on: '2026-11-22', cleared_at: '2026-11-24T11:00:00Z' }), '2026-12-01'), '2026-11-24', 'ended: up to the action day');
  // يوم تسجيل الحساب (٨ ديسمبر ٢٠٢٦ — «منذ وقت تسجيل حسابهم»): مشكلة قايمة قبله بتتحسب من يومه، واللي سجّل النهارده من النهارده، والأقدم من المشكلة
  // مبيغيّرش بدايتها (بس بيتحفظ حدّ ليها — التحديث مبيرجّعهاش قبله)، ومشكلة قبلها على نفس الإعلان أحدث منه = الحد بتاعها
  const fromJoin = (joined: string, prior: VProblem[] = [], tz = 'UTC') =>
    newProblems(V, prior, [{ ad: 'a', code: 'waste' }], ads, { ...ctx, tz, joined }).map((r) => [r.started_on, r.after_on]);
  assertEquals(fromJoin('2026-11-30T15:00:00Z'), [['2026-11-30', '2026-11-29']], 'joined on the 30th: the 29th is not counted');
  assertEquals(fromJoin('2026-12-01T08:00:00Z'), [['2026-12-01', '2026-11-30']], 'joined today: from today');
  assertEquals(fromJoin('2026-12-03T08:00:00Z'), [['2026-12-01', '2026-11-30']], 'a clock ahead: today');
  assertEquals(fromJoin('2026-10-06T09:00:00Z'), [['2026-11-29', '2026-10-05']], 'joined long before: the real start, and the floor kept');
  assertEquals(fromJoin('2026-11-29T22:00:00Z', [], 'Asia/Riyadh'), [['2026-11-30', '2026-11-29']], 'the joining day in the account time zone');
  assertEquals([fromJoin('2026-11-30T15:00:00Z', [ended('a', '2026-11-29')]), fromJoin('2026-11-20T15:00:00Z', [ended('a', '2026-11-29')])],
    [[['2026-11-30', '2026-11-29']], [['2026-11-30', '2026-11-29']]], 'an earlier problem after the joining day: its last day');
});
Deno.test('«ما حققته» على الخادم: التصرّف — أول إيقاف أو خفض ميزانية أو تغيير على الإعلان أو مجموعته أو حملته بعد التنبيه، لحد يوم اختفاء التنبيه', () => {
  const p = vp({ adset_id: 's', campaign_id: 'c', alerted_at: '2026-12-01T10:00:00Z' });
  const k = (w: string) => w.slice(0, 10), now = Date.parse('2026-12-10T00:00:00Z');
  assertEquals([counts({ level: 'ad', id: 'a', kind: 'budget', time: '', from: 100, to: 70 }), counts({ level: 'ad', id: 'a', kind: 'budget', time: '', from: 70, to: 100 }),
    counts({ level: 'ad', id: 'a', kind: 'resume', time: '' }), counts({ level: 'ad', id: 'a', kind: 'bid', time: '' })], [true, false, false, true], 'a cut counts, a raise or a resume does not');
  const acts = [
    { level: 'campaign', id: 'other', kind: 'pause', time: '2026-12-02T08:00:00Z' },
    { level: 'ad', id: 'a', kind: 'pause', time: '2026-12-01T09:00:00Z' },
    { level: 'adset', id: 's', kind: 'targeting', time: '2026-12-03T08:00:00Z' },
    { level: 'campaign', id: 'c', kind: 'budget', time: '2026-12-02T12:00:00Z', from: 500, to: 300 }
  ];
  assertEquals(firstAction(p, acts, null, 'UTC', k, now)!.time, '2026-12-02T12:00:00Z', 'the first one after the alert, on its campaign');
  assertEquals(firstAction(p, acts, '2026-12-02', 'UTC', k, now)!.time, '2026-12-02T12:00:00Z', 'the day the alert went away counts (a pause hides it)');
  assertEquals(firstAction(p, acts, '2026-12-01', 'UTC', k, now), null, 'after the alert was gone: not an answer to it');
  assertEquals(firstAction(p, [{ level: 'ad', id: 'a', kind: 'pause', time: '2026-12-20T00:00:00Z' }], null, 'UTC', k, now), null, 'not in the future');
});
Deno.test('«ما حققته» على الخادم: حياة المشكلة — مفتوحة، ثم عولجت بالتصرّف وتوفيرها ٣ أيام، أو انتهت وحدها، والبداية بتتصحّح لأقدم، و«نهائي» بعد النسب', async () => {
  const V = await valueLib();
  const p = vp({ id: 7, adset_id: 's', campaign_id: 'c' });
  const days = [vd('2026-11-28', 0), vd('2026-11-29', 100), vd('2026-11-30', 100), vd('2026-12-01', 100), vd('2026-12-02', 120), vd('2026-12-03', 80),
    vd('2026-12-04', 0), vd('2026-12-05', 0), vd('2026-12-06', 0), vd('2026-12-07', 0)];
  const pause = [{ level: 'ad', id: 'a', kind: 'pause', time: '2026-12-03T16:00:00Z' }];
  // اليوم ٥ ديسمبر: اتعالجت، والبداية الحقيقية اتصححت لـ٢٩ نوفمبر، ويوم ٤ بس توفير (٥ لسه مخلصش)
  let u = updateOf(V, p, [], days, pause, vo('2026-12-05'));
  assertEquals([u.patch.started_on, u.patch.status, u.patch.handled_at, u.patch.action_kind, u.patch.action_level, u.patch.ended_on, u.patch.final_at],
    ['2026-11-29', 'handled', '2026-12-03T16:00:00.000Z', 'pause', 'ad', undefined, undefined]);
  assertEquals([u.amounts.lost, u.amounts.lostBefore, u.amounts.lostAfter], [500, 200, 300], 'lost from the real start, split at the alert');
  const d4 = u.rows.filter((r) => r.day === '2026-12-04')[0], d3 = u.rows.filter((r) => r.day === '2026-12-03')[0];
  assertEquals([u.rows[0].day, d3.loss, d3.saving_est, d4.saving_est, u.rows.some((r) => r.day === '2026-12-05')], ['2026-11-28', 80, null, 106.67, true],
    'days from 3 before the start; the action day is a loss day, the next a saving day; today kept as so far');
  assertEquals(u.rows.filter((r) => r.day === '2026-12-05')[0].saving_est, null, 'today not finished: no saving estimate yet');
  // اليوم ١٣ ديسمبر: التوفير خلص من ٧ أيام = نهائي، والنهاية بتتسجّل والحالة تفضل «عولجت»
  const handled: VProblem = { ...p, started_on: '2026-11-29', status: 'handled', handled_at: '2026-12-03T16:00:00.000Z', action_kind: 'pause', action_level: 'ad' };
  u = updateOf(V, handled, [], days, [], vo('2026-12-13'));
  assertEquals([u.patch.ended_on, u.patch.status, typeof u.patch.final_at, Math.round((u.amounts.saving || 0) * 100) / 100], ['2026-12-03', undefined, 'string', 320]);
  assertEquals(u.rows.filter((r) => r.day === '2026-12-06')[0].settled, true, 'settled after the attribution days');
  // رصد خادم بس والمستخدم عدّل قبل ما التنبيه يوصله: «عولجت» بوقتها ومن غير توفير (مين ما شاف التعديل الأول — الأداة أو القراءة اليومية)
  u = updateOf(V, { ...p, alert_source: 'server' }, [], days, pause, vo('2026-12-13'));
  assertEquals([u.patch.status, u.patch.handled_at, u.patch.lost, u.patch.saving, u.rows.some((r) => r.saving_est != null), typeof u.patch.final_at],
    ['handled', '2026-12-03T16:00:00.000Z', 500, undefined, false, 'string'], 'handled before our alert reached the user: no saving credited');
  // من غير تصرّف والتنبيه اختفى: انتهت دون تصرّف، وآخرها آخر يوم سيئ
  u = updateOf(V, { ...p, started_on: '2026-11-29' }, [], days, [], vo('2026-12-08'));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.handled_at], ['ended', '2026-12-03', undefined], 'ended by itself');
  // إعلان رابح تحت الهدف: مشكلة طول ما التنبيه موجود، وخسارته صفر
  const below = vp({ ad_type: 'sales', kind: 'below_target', settings: { roasTarget: 3 } });
  u = updateOf(V, below, [], [vd('2026-12-01', 100, 200), vd('2026-12-02', 100, 200)], [], vo('2026-12-03', { hot: true }));
  assertEquals([u.patch.status, u.patch.cleared_at, u.patch.seen_on, u.amounts.lost], [undefined, undefined, '2026-12-03', 0], 'below target while selling: still open, loss 0');
});
// التحديث من المحفوظ والأحدث (٦ ديسمبر ٢٠٢٦): الأيام اللي اتغيّرت بس بتتكتب، و«مقفول» من قراءة بعد النسب بس (مش بتاريخه)، ومن غير سجل
// التعديلات مفيش حكم بتصرّف ولا بنهاية، ونصيب يوم التصرّف والمجاميع على الصف
Deno.test('«ما حققته» على الخادم: التحديث — اللي اتغيّر بس، و«مقفول» من قراءة متأخرة بس، ومن غير سجل التعديلات مفيش حكم لحد أسبوع، والنهاية بتتحسب من جديد لحد ما تبقى نهائية', async () => {
  const V = await valueLib();
  const today = '2026-12-08', p = vp({ id: 9, started_on: '2026-11-29' });
  const sd = (day: string, spend: number, loss: number, settled = false): StoredDay => ({ day, spend, results: 0, sales: 0, loss, saving_est: null, settled });
  // محفوظة من قراءة وقتها: تاريخها عدّى ٧ أيام، بس مفيش قراءة بعد النسب = مش مقفولة
  const stored = [sd('2026-11-26', 0, 0), sd('2026-11-27', 0, 0), sd('2026-11-28', 0, 0), sd('2026-11-29', 100, 100), sd('2026-11-30', 100, 100)];
  const fresh = [vd('2026-12-01', 100), vd('2026-12-02', 50), vd('2026-12-03', 0), vd('2026-12-04', 0), vd('2026-12-05', 0), vd('2026-12-06', 0),
    vd('2026-12-07', 0), vd('2026-12-08', 0)];
  let u = updateOf(V, p, stored, fresh, [], vo(today, { known: false }));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.handled_at], [undefined, undefined, undefined], 'no action log from the alert: no end and no action judged');
  u = updateOf(V, p, stored, fresh, [{ level: 'ad', id: 'a', kind: 'pause', time: '2026-12-02T12:00:00Z' }], vo(today, { known: false }));
  assertEquals([u.patch.status, u.patch.handled_at], [undefined, undefined], 'an action from a log that starts after the alert is not taken (an earlier one could be unseen)');
  assertEquals(u.rows.map((r) => r.day), ['2026-12-01', '2026-12-02', '2026-12-03', '2026-12-04', '2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08'],
    'stored days that did not change are not rewritten');
  assertEquals(u.rows.filter((r) => r.settled).map((r) => r.day), ['2026-12-01'], 'only a day read after its 7 attribution days is settled');
  assertEquals([u.patch.lost, u.patch.lost_before, u.patch.saving, u.patch.missing_days], [350, 200, undefined, undefined], 'totals on the row (saving stays empty, no gaps): from the real start, before the alert day');
  u = updateOf(V, p, stored, fresh, [], vo(today));
  assertEquals([u.patch.status, u.patch.ended_on], ['ended', '2026-12-02'], 'log known and no action: ended by itself');
  // النهاية بتتحسب من جديد من أيامها لحد ما تبقى نهائية (المبيعات بتتنسب متأخر)، وأيام ناقصة مبتحرّكهاش
  const ended = (day: string): VProblem => ({ ...p, status: 'ended', ended_on: day, cleared_at: '2026-12-05T10:00:00Z' });
  assertEquals(['2026-12-04', '2026-11-30', '2026-12-02'].map((day) => updateOf(V, ended(day), stored, fresh, [], vo(today)).patch.ended_on), ['2026-12-02', '2026-12-02', undefined]);
  u = updateOf(V, ended('2026-12-03'), stored, fresh.filter((d) => d.day < '2026-12-02'), [], vo(today));
  assertEquals([u.patch.ended_on, u.patch.missing_days], [undefined, 2], 'days after the last known bad one are missing: the recorded end stays, and they show as missing');
  // تصرّف اتعرف بعد ما انتهت دون تصرّف: بقت «عولجت»
  const pause = [{ level: 'ad', id: 'a', kind: 'pause', time: '2026-12-02T12:00:00Z' }];
  u = updateOf(V, ended('2026-12-02'), stored, fresh, pause, vo(today));
  assertEquals([u.patch.status, u.patch.handled_at], ['handled', '2026-12-02T12:00:00.000Z']);
  // نصيب يوم التصرّف من الساعات: بيتحفظ على الصف ويتحسب بيه (ربع يوم ٢ ديسمبر قبل الإيقاف)
  u = updateOf(V, p, stored, fresh, pause, vo(today, { actionShare: 0.25 }));
  assertEquals([u.patch.status, u.patch.action_share, u.patch.lost, u.patch.saving], ['handled', 0.25, 312.5, 300]);
  // مشكلة أحدث على نفس الإعلان بتبدأ بعد ١ ديسمبر: التصرّف المتأخر هنا مبيحسبش يوم بعده (يوم واحد مبيتحسبش في مشكلتين)
  u = updateOf(V, ended('2026-12-01'), stored, fresh, pause, vo(today, { before: '2026-12-01' }));
  assertEquals([u.patch.status, u.patch.lost], ['handled', 300]);
  // أيام قديمة اتقرت وهي لسه بتتنسب: مش «نهائية» لحد ما تتقري تاني بعد النسب
  const q = vp({ started_on: '2026-11-12', alerted_at: '2026-11-12T09:00:00Z' });
  const oldDays = [sd('2026-11-12', 100, 100), sd('2026-11-13', 100, 100), sd('2026-11-14', 0, 0), sd('2026-11-15', 0, 0)], settled = oldDays.map((d) => ({ ...d, settled: true }));
  u = updateOf(V, q, oldDays, [], [], vo(today));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.final_at, u.rows.length], ['ended', '2026-11-13', undefined, 0]);
  assertEquals(typeof updateOf(V, q, settled, [], [], vo(today)).patch.final_at, 'string', 'settled days: final');
  // من غير سجل: بعد أسبوع من اختفاء التنبيه «انتهت»، ومش «نهائية» طول ما السجل لسه ممكن يورّي تصرّف (٣٠ يوم — مدة سجل المنصات)
  u = updateOf(V, q, settled, [], [], vo(today, { known: false }));
  assertEquals([u.patch.status, u.patch.final_at], ['ended', undefined], 'never final while an action could still be unseen');
  u = updateOf(V, q, settled, [], [], vo('2026-12-15', { known: false }));
  assertEquals([u.patch.status, typeof u.patch.final_at], ['ended', 'string'], 'older than any edit log: final');
  // الإعدادات اللي اتحكم بيها: الهدف وأقصى تكلفة، وحد حملة الإعلان بس من قائمة الحملات
  assertEquals(settingsSnap({ roasTarget: 3, maxCost: { purchase: 50 }, campaignMaxCost: { '7': 40, '8': 90 }, cprWarnMultiple: 2 }, '7'),
    { roasTarget: 3, maxCost: { purchase: 50 }, campaignMaxCost: { '7': 40 } });
  assertEquals(settingsSnap(null, '7'), {});
});
// نهاية المشكلة (٧ ديسمبر ٢٠٢٦): باختفاء التنبيه العاجل نفسه اللي العميل شايفه — مش «يومين ورا بعض كويسين»: إعلان بيبيع طلب كل ٣ أيام وعائد أسبوعه فوق
// الهدف مكانش بيخلص أبداً، وإعلان آخر يومين له كويسين وأسبوعه لسه تحت الهدف كانت مشكلته بتخلص وتتفتح من جديد مع كل تحديث
Deno.test('«ما حققته» على الخادم: المشكلة بتخلص لما التنبيه يختفي يومين (إعلان قليل الطلبات كمان)، واختفاؤه يوم واحد مبيقسمهاش، ورجوعه بعد يومين = دي خلصت', async () => {
  const V = await valueLib();
  const d = (n: number, sales = 0) => vd('2026-12-' + String(n).padStart(2, '0'), 100, sales, sales ? 1 : 0);
  // طلب بـ ٥٠٠ كل ٣ أيام والهدف ٢: عمره ما جمع يومين ورا بعض كويسين
  const rare = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13].map((n) => d(n, n % 3 ? 0 : 500));
  const p = vp({ ad_type: 'sales', kind: 'no_result', settings: { roasTarget: 2 }, alerted_at: '2026-12-02T09:00:00Z', seen_on: '2026-12-09' });
  const upTo = (n: number) => rare.slice(0, n);
  // ١٠ ديسمبر: أسبوعه بقى فوق الهدف والتنبيه اختفى — لسه ممكن يرجع بكرة
  let u = updateOf(V, p, [], upTo(10), [], vo('2026-12-10'));
  assertEquals([u.patch.status, u.patch.cleared_at, u.patch.ended_on], [undefined, '2026-12-10T12:00:00.000Z', undefined]);
  const gone: VProblem = { ...p, cleared_at: '2026-12-10T12:00:00.000Z', log_until: '2026-12-10T12:00:00.000Z' };
  assertEquals(updateOf(V, gone, [], upTo(11), [], vo('2026-12-11')).patch.status, undefined, 'one day without the alert: not over yet');
  // رجع تاني يوم: نفس المشكلة
  u = updateOf(V, gone, [], upTo(11), [], vo('2026-12-11', { hot: true }));
  assertEquals([u.patch.cleared_at, u.patch.seen_on, u.patch.status], [null, '2026-12-11', undefined]);
  // يومين من غيره: انتهت، وآخرها آخر يوم سيئ قبل ما يختفي — والأيام بعده مش «ضاع»
  u = updateOf(V, gone, [], upTo(12), [], vo('2026-12-12'));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.lost], ['ended', '2026-12-08', 600]);
  // محدش قرا الحساب لحد ما التنبيه رجع بعد ٣ أيام: دي خلصت (اللي رجع مشكلة جديدة — newProblems)
  u = updateOf(V, gone, [], upTo(13), [], vo('2026-12-13', { hot: true, known: false }));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.cleared_at], ['ended', '2026-12-08', undefined]);
  // فحص من غير سجل التعديلات (البريد): بتخلص لو السجل اتراجع بعد يوم الاختفاء ومفيهوش تصرّف، وإلا بتستنى (ممكن يكون فيه تصرّف مشفناهوش)
  const blind = (log: string) => updateOf(V, { ...gone, log_until: log }, [], upTo(12), [], vo('2026-12-12', { known: false })).patch.status;
  assertEquals([blind('2026-12-11T09:00:00.000Z'), blind('2026-12-10T20:00:00.000Z')], ['ended', undefined]);
  // يوم طلع سيئ متأخر (المبيعات اتغيّرت): نهايتها بتتحرّك له — إلا لو مشكلة أحدث على نفس الإعلان بدأت قبله (before)، فهو بتاعها
  const done: VProblem = { ...p, status: 'ended', ended_on: '2026-12-03', seen_on: '2026-12-05', cleared_at: '2026-12-06T12:00:00.000Z' }, late = [d(1), d(2), d(3), d(4, 500), d(5), d(6, 500), d(7, 500)];
  assertEquals([updateOf(V, done, [], late, [], vo('2026-12-09')).patch.ended_on, updateOf(V, done, [], late, [], vo('2026-12-09', { before: '2026-12-03' })).patch.ended_on], ['2026-12-05', undefined]);
  // تعافى واضح (آخر يومين مكتملين كويسين) والتنبيه اختفى: خلصت على طول. وهما كويسين والتنبيه لسه موجود (أسبوعه تحت الهدف): لسه قايمة
  const well = [d(1), d(2), d(3), d(4, 500), d(5, 500), d(6)];
  assertEquals([updateOf(V, p, [], well, [], vo('2026-12-06')).patch.ended_on, updateOf(V, p, [], well, [], vo('2026-12-06', { hot: true })).patch.ended_on], ['2026-12-03', undefined]);
  // الإعلان وقف في يوم اختفاء التنبيه: صرفه يومها من المشكلة كمان
  const off = [d(1), d(2), d(3), vd('2026-12-04', 60), vd('2026-12-05', 0), vd('2026-12-06', 0)];
  u = updateOf(V, vp({ started_on: '2026-12-01', seen_on: '2026-12-04', cleared_at: '2026-12-04T15:00:00Z', log_until: '2026-12-04T15:00:00Z' }), [], off, [], vo('2026-12-06'));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.lost], ['ended', '2026-12-04', 360]);
});
// محدش قرا الحساب أيام (صلاحية انتهت، أو Google لحد ما الخادم يقراه، أو السجل القديم)
Deno.test('«ما حققته» على الخادم: فجوة من غير قراءة — التنبيه اختفى لما الإعلان اتعافى جوّاها مش يوم ما الحساب اتفتح، والتصرّف بعد التعافي مش ردّ عليها', async () => {
  const V = await valueLib();
  const d = (n: number, res: number) => vd('2026-12-' + String(n).padStart(2, '0'), 100, 0, res);
  // سيئ لحد ٥، وكويس ٦ و٧، وبعدها أيام سيئة متفرقة. آخر مرة شفنا التنبيه ٣، والحساب اتفتح ٢٠ ومفيش تنبيه
  const days = Array.from({ length: 20 }, (_, i) => d(i + 1, i + 1 <= 5 || i + 1 === 11 || i + 1 === 15 ? 0 : 2));
  const p = vp({ seen_on: '2026-12-03' }), act = (day: string) => [{ level: 'ad', id: 'a', kind: 'pause', time: day + 'T10:00:00Z' }];
  let u = updateOf(V, p, [], days, act('2026-12-12'), vo('2026-12-20'));
  assertEquals([u.patch.status, u.patch.ended_on, u.patch.lost, u.patch.cleared_at], ['ended', '2026-12-05', 500, '2026-12-20T12:00:00.000Z'], 'it recovered on the 6th and 7th: the scattered bad days later are not its loss');
  u = updateOf(V, p, [], days, act('2026-12-06'), vo('2026-12-20'));
  assertEquals([u.patch.status, u.patch.handled_at, u.patch.lost], ['handled', '2026-12-06T10:00:00.000Z', 500]);
  // أيام الفجوة مش معروفة: منقولش اتعافى فيها — لحد ما الحساب اتفتح، والأيام الناقصة باينة
  u = updateOf(V, p, [], days.filter((x) => x.day <= '2026-12-04' || x.day >= '2026-12-18'), [], vo('2026-12-20'));
  assertEquals([u.patch.ended_on, u.patch.missing_days], ['2026-12-17', 13]);
});
Deno.test('«ما حققته» على الخادم: مراجعة سجل التعديلات بعد يوم اختفاء التنبيه = مش محتاجينه تاني، ولحد أنهي يوم محتاجين أرقام، ونوع الإعلان اللي باع بعدين', async () => {
  const V = await valueLib();
  const p = vp({ cleared_at: '2026-12-05T10:00:00Z' });
  assertEquals([logDone(V, p), logDone(V, { ...p, log_until: '2026-12-05T20:00:00Z' }), logDone(V, { ...p, log_until: '2026-12-06T01:00:00Z' }), logDone(V, vp({ log_until: '2026-12-09T01:00:00Z' })),
    logDone(V, vp({ handled_at: '2026-12-02T10:00:00Z' }))], [false, false, true, false, true], 'an action later the same day could still show up; a live alert always needs it');
  // وقت المراجعة: أول ما التنبيه يختفي، وبعدها مرتين في اليوم بالكتير، ومن غير سجل أو بعد ما اتراجع خلاص مبيتكتبش
  const bad = [vd('2026-12-03', 100), vd('2026-12-04', 100), vd('2026-12-05', 100)], at = (x: Partial<VProblem>, o: Record<string, unknown> = {}) => updateOf(V, vp(x), [], bad, [], vo('2026-12-05', o)).patch.log_until;
  assertEquals([at({}, { hot: true }), at({ log_until: '2026-12-05T08:00:00Z' }, { hot: true }), at({ log_until: '2026-12-04T20:00:00Z' }, { hot: true }), at({ log_until: '2026-12-05T08:00:00Z' }), at({}, { known: false })],
    ['2026-12-05T12:00:00.000Z', undefined, '2026-12-05T12:00:00.000Z', '2026-12-05T12:00:00.000Z', undefined]);
  // آخر يوم محتاجين أرقامه: أيام التوفير، أو اليوم اللي بعد اختفاء التنبيه، أو النهارده — ومفيش يوم في المستقبل
  assertEquals([neededTo(V, vp({ handled_at: '2026-12-02T10:00:00Z' }), '2026-12-20'), neededTo(V, p, '2026-12-20'), neededTo(V, p, '2026-12-05'), neededTo(V, vp(), '2026-12-20')],
    ['2026-12-05', '2026-12-06', '2026-12-05', '2026-12-20']);
  assertEquals([goneBefore(V, false, '2026-12-20'), goneBefore(V, true, '2026-12-20')], ['2026-11-10', '2026-08-22']);
  // اتسجّل «من غير ولا نتيجة» وبعدها باع: خسارة أيامه الإنفاق ناقص المبيعات. إعلان محادثات اتنسب له طلب مبيتحوّلش
  const sold = [vd('2026-12-01', 100), vd('2026-12-02', 100, 40, 1), vd('2026-12-03', 0)], chat = [vd('2026-12-01', 100, 0, 5), vd('2026-12-02', 100, 40, 3), vd('2026-12-03', 100)];
  let u = updateOf(V, vp(), [], sold, [], vo('2026-12-03', { hot: true }));
  assertEquals([u.patch.ad_type, u.patch.lost], ['sales', 160]);
  u = updateOf(V, vp(), [], chat, [], vo('2026-12-03', { hot: true }));
  assertEquals([u.patch.ad_type, u.patch.lost], [undefined, 100]);
});
// السجل القديم (alert_episodes) اتنقل بمبالغه القديمة موسوم legacy (ترحيل 20261212122333 — التصميم: «إن تعذّر، يبقى بنسخته القديمة موسوماً»)
Deno.test('«ما حققته» على الخادم: المنقولة من السجل القديم — مبالغها القديمة بتفضل لحد ما أيامها تكمل، وبعدها بتتحسب بالتعريفات الجديدة والوسم بيتشال', async () => {
  const V = await valueLib();
  const p = vp({ id: 3, status: 'ended', started_on: '2026-11-20', alerted_at: '2026-11-20T09:00:00Z', seen_on: '2026-11-22', cleared_at: '2026-11-23T09:00:00Z', ended_on: '2026-11-22',
    legacy: true, lost: 500, lost_before: 0, saving: null, missing_days: 0 });
  let u = updateOf(V, p, [], [vd('2026-11-20', 100)], [], vo('2026-12-08'));
  assertEquals([u.patch.lost, u.patch.missing_days, u.patch.ended_on, u.patch.legacy, u.patch.final_at], [undefined, undefined, undefined, undefined, undefined],
    'days still missing: the old amounts and end stay, still marked');
  const all = [vd('2026-11-17', 0), vd('2026-11-18', 0), vd('2026-11-19', 0), vd('2026-11-20', 100), vd('2026-11-21', 100), vd('2026-11-22', 100),
    vd('2026-11-23', 0), vd('2026-11-24', 0)];
  u = updateOf(V, p, [], all, [], vo('2026-12-08'));
  assertEquals([u.patch.lost, u.patch.legacy, typeof u.patch.final_at], [300, false, 'string'], 'complete: counted the new way, the mark goes, and final once settled');
  // أيامها عدّت مدة القراءة (١٢٠ يوم) وهي ناقصة: نهائية بمبالغها القديمة ووسمها
  u = updateOf(V, p, [], [vd('2026-11-20', 100)], [], vo('2027-04-01', { gone: goneBefore(V, true, '2027-04-01') }));
  assertEquals([u.patch.lost, u.patch.legacy, typeof u.patch.final_at], [undefined, undefined, 'string']);
});
Deno.test('«ما حققته» على الخادم: طلب التسجيل من الأداة — الشكل الصح بس، وأي غلط بيرفض الطلب كله (مبنسجّلش أرقام ناقصة أو غلط)، وتبويب من امبارح معروف', async () => {
  const V = await valueLib();
  const now = Date.parse('2026-12-08T10:00:00Z');
  const ad = { id: '120', name: 'Ad' + String.fromCharCode(0x202e) + ' x', adset: '9', campaign: '7', campaignName: 'C', days: [['2026-12-08', 10, 0, 0], ['2026-12-07', 100, 1, 300]] };
  const ok: any = {
    tz: 'Asia/Riyadh', day: '2026-12-08', currency: 'SAR', sales: true, ads: [ad], urgent: [{ code: 'loss', ad: '120', extra: 1 }],
    actions: { since: '2026-11-01T00:00:00+0000', list: [{ level: 'adsquad', id: '9', kind: 'pause', time: '2026-12-07T10:00:00+0000' }] },
    window: { from: '2026-12-01', to: '2026-12-08' }, spent: ['120'], shares: { '5': 0.5 }
  };
  const x = cleanSync(ok, V, now)!;
  assertEquals([x.tz, x.today, x.stale, x.currency, x.ads['120'].adType, x.ads['120'].name, x.ads['120'].days.map((d) => d.day)],
    ['Asia/Riyadh', '2026-12-08', false, 'SAR', 'sales', 'Ad x', ['2026-12-07', '2026-12-08']], 'days sorted, hidden characters out of the name');
  assertEquals([x.actions!.list[0].level, x.actions!.since, x.window, x.spent, x.shares, x.urgent],
    ['adset', '2026-11-01T00:00:00.000Z', { from: '2026-12-01', to: '2026-12-08' }, { '120': true }, { '5': 0.5 }, [{ ad: '120', code: 'loss' }]]);
  const bad: any[] = [
    { ...ok, tz: 'Mars/Base' }, { ...ok, tz: undefined }, { ...ok, day: undefined }, { ...ok, day: '2026-02-30' },
    { ...ok, ads: [{ ...ad, id: 'x y' }] }, { ...ok, ads: [ad, ad] },
    { ...ok, ads: [{ ...ad, days: [['2026-12-10', 1, 0, 0]] }] }, { ...ok, ads: [{ ...ad, days: [['2025-01-01', 1, 0, 0]] }] },
    { ...ok, ads: [{ ...ad, days: [['2026-12-08', -1, 0, 0]] }] }, { ...ok, ads: [{ ...ad, days: [['2026-12-08', 1, 0, 0], ['2026-12-08', 2, 0, 0]] }] },
    { ...ok, ads: [{ ...ad, days: [['2026-02-30', 1, 0, 0]] }] }, { ...ok, ads: [{ ...ad, days: [['2026-12-08', 1, 0]] }] },
    { ...ok, ads: [{ ...ad, adset: 'a b' }] }, { ...ok, ads: Array.from({ length: 401 }, (_, i) => ({ id: 'a' + i, days: [] })) },
    { ...ok, urgent: [{ code: 'LOSS', ad: '120' }] }, { ...ok, urgent: [{ code: 'loss', ad: 'x y' }] }, { ...ok, urgent: [{ code: 'loss', adId: '120' }] }, { ...ok, urgent: null },
    { ...ok, urgent: Array.from({ length: 2001 }, () => ({ code: 'loss', ad: '120' })) },
    { ...ok, actions: { since: 'yesterday', list: [] } },
    { ...ok, actions: { since: ok.actions.since, list: [{ level: 'account', id: '9', kind: 'pause', time: '2026-12-07T10:00:00Z' }] } },
    { ...ok, actions: { since: ok.actions.since, list: [{ level: 'ad', id: '9', kind: 'budget', time: '2026-12-07T10:00:00Z', from: -5, to: 1 }] } },
    { ...ok, window: { from: '2026-12-08', to: '2026-12-01' } }, { ...ok, window: { from: '2026-09-01', to: '2026-12-08' } }, { ...ok, spent: undefined },
    { ...ok, shares: { '0': 0.5 } }, { ...ok, shares: { '5': 1.5 } }, { ...ok, shares: [0.5] }
  ];
  bad.forEach((b, i) => assertEquals(cleanSync(b, V, now), null, 'case ' + i));
  // العملة الغلط بتتشال بس، ومن غير قيمة مبيعات في الحساب = نتائج
  const y = cleanSync({ ...ok, currency: 'riyal', sales: false }, V, now)!;
  assertEquals([y.currency, y.ads['120'].adType], [null, 'results']);
  // التوقيت بيحدد النهارده: ١٠:٣٠ مساءً بتوقيت جرينتش = اليوم اللي بعده في الرياض — فأرقام تبويب لحد ٨ بقت من امبارح
  const late = Date.parse('2026-12-08T22:30:00Z');
  assertEquals([cleanSync({ ...ok, tz: 'UTC' }, V, late)!, cleanSync(ok, V, late)!].map((z) => [z.today, z.stale]), [['2026-12-08', false], ['2026-12-09', true]]);
});

// قاعدة وهمية بنفس فلاتر PostgREST اللي value.ts بيستعملها: المشكلات وأيامها والحسابات المتابَعة، والموافقة في سجل المستخدم، والمتاجر،
// وصلاحيات القراءة (vault_*)، وMeta وSnapchat للإثبات. race = جهاز تاني بيسجّل مشكلة الإعلان ده قبلنا بلحظة؛ onPatch = تعديل بيحصل
// على الصف قبل ما تعديلنا يوصل
const VU = '0c0c0c0c-0000-4000-8000-000000000001', VU2 = '0c0c0c0c-0000-4000-8000-000000000002', VSTORE = '0c0c0c0c-0000-4000-8000-0000000000aa';
const VTOK = 'EAAvalueTokenAAAAAAAAAAAAAAAAAAAAAA', VSEALED = 'v2.' + 'a'.repeat(16) + '.' + 'b'.repeat(40);
// القيم الافتراضية لصف جديد وقيود الجدول زي الترحيل (20261212122333): القاعدة الوهمية بترفض اللي الحقيقية كانت هترفضه. valueBroken = اللي اترفض
// (الكود بيكمّل لو تعديل مشكلة اترفض، فالاختبار هو اللي لازم يقف — valueCall وvalueRecordOk تحت)
const VALUE_ROW = { action_share: null, lost: 0, lost_before: 0, saving: null, missing_days: 0, final_at: null, handled_at: null, action_kind: null, action_level: null,
  after_on: null, seen_on: null, cleared_at: null, log_until: null, ended_on: null };
let valueBroken: string[] = [];
function valueRowBad(r: any): string | null {
  const t = (v: any) => Date.parse(v);
  if ((r.handled_at == null) !== (r.action_kind == null)) return 'handled_at and action_kind';
  if (r.handled_at != null && t(r.handled_at) < t(r.alerted_at)) return 'handled before the alert';
  if (r.detected_at != null && t(r.alerted_at) < t(r.detected_at)) return 'alerted before detected';
  if (r.after_on != null && !(r.after_on < r.started_on)) return 'after_on ' + r.after_on + ' start ' + r.started_on;
  if (r.ended_on != null && !(r.ended_on >= r.started_on && r.cleared_at != null)) return 'ended_on ' + r.ended_on + ' start ' + r.started_on + ' cleared ' + r.cleared_at;
  if (r.status === 'handled' ? r.handled_at == null : (r.handled_at != null || (r.status === 'ended') !== (r.ended_on != null))) return 'status ' + r.status;
  if ([r.lost, r.lost_before, r.missing_days].some((v) => !(v >= 0)) || (r.saving != null && !(r.saving >= 0))) return 'amounts';
  return null;
}
function valueRowsBad(rows: any[]): boolean {
  const bad = rows.map((r) => valueRowBad(r)).filter((x) => !!x) as string[];
  valueBroken.push(...bad);
  return bad.length > 0;
}
function valueWorld() {
  valueBroken = [];
  const w = {
    problems: [] as any[], days: [] as any[], accounts: [] as any[], digestAccounts: [] as any[], tokens: [] as any[], sealed: [] as any[],
    prefs: { [VU]: { valueAck3: true }, [VU2]: { valueAck3: true } } as Record<string, any>,
    stores: [] as any[], members: [] as any[], storeAccounts: [] as any[],
    nextId: 1, exchanges: 0, sealedPuts: 0, dayWrites: 0, race: null as string | null, onPatch: null as { id: number; fn: (row: any) => void } | null,
    // مرة واحدة: حاجة بتحصل من جهاز تاني وصلاحية Meta لسه بتتبدّل (إيقاف أو فصل أو تسجيل في نفس اللحظة)
    onExchange: null as (() => void) | null,
    // نسخة الموافقة في طلب الانضمام (settings.ts joinConsentVersion)
    joined: null as string | null,
    // وقت تسجيل حساب الدخول (value_since): بالمستخدم، و'*' لأي حد تاني. sinceFails = القراءة فشلت
    since: { '*': '2026-01-01T00:00:00Z' } as Record<string, string | null>, sinceFails: false
  };
  const q = (url: string) => new URLSearchParams(url.split('?')[1] || '');
  const match = (row: any, p: URLSearchParams) => {
    for (const [k, v] of p.entries()) {
      if (['select', 'order', 'limit', 'offset', 'on_conflict'].indexOf(k) > -1) continue;
      // or=(a.eq.v,b.eq.v) — متابعة الحساب: أي عضو في المتجر أو صفّ المستخدم نفسه
      if (k === 'or') {
        if (!v.slice(1, -1).split(',').some((part) => { const m = /^(\w+)\.eq\.(.+)$/.exec(part)!; return String(row[m[1]]) === m[2]; })) return false;
        continue;
      }
      if (v === 'is.null') { if (row[k] != null) return false; continue; }
      if (v === 'not.is.null') { if (row[k] == null) return false; continue; }
      if (v.indexOf('neq.') === 0) { if (String(row[k]) === v.slice(4)) return false; continue; }
      if (v.indexOf('eq.') === 0) { if (String(row[k]) !== v.slice(3)) return false; continue; }
      if (v.indexOf('in.(') === 0) { if (v.slice(4, -1).split(',').indexOf(String(row[k])) < 0) return false; continue; }
      if (v.indexOf('gte.') === 0) { if (!(String(row[k]) >= v.slice(4))) return false; continue; }
      if (v.indexOf('lte.') === 0) { if (!(String(row[k]) <= v.slice(4))) return false; continue; }
      throw new Error('filter ' + k + '=' + v);
    }
    return true;
  };
  const sorted = (rows: any[], order: string | null) => {
    if (!order) return rows;
    const keys = order.split(',').map((s) => ({ c: s.split('.')[0], desc: s.split('.')[1] === 'desc' }));
    return rows.slice().sort((a, b) => {
      for (const k of keys) { if (a[k.c] < b[k.c]) return k.desc ? 1 : -1; if (a[k.c] > b[k.c]) return k.desc ? -1 : 1; }
      return 0;
    });
  };
  const page = (rows: any[], p: URLSearchParams) => {
    const all = sorted(rows.filter((r) => match(r, p)), p.get('order'));
    const off = Number(p.get('offset') || 0), lim = p.get('limit') == null ? all.length : Number(p.get('limit')), part = all.slice(off, off + lim);
    return new Response(JSON.stringify(part.map((r) => ({ ...r }))), { status: 200, headers: { 'content-type': 'application/json',
      'content-range': (part.length ? off + '-' + (off + part.length - 1) : '*') + '/' + all.length } });
  };
  const openClash = (a: any, b: any) => a.status === 'open' && b.status === 'open' && a.platform === b.platform && a.account_id === b.account_id &&
    a.ad_id === b.ad_id && (a.store_id ? a.store_id === b.store_id : (!b.store_id && a.user_id === b.user_id));
  const addProblem = (r: any) => { w.problems.push({ id: w.nextId++, ...VALUE_ROW, ...r }); };
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null, p = q(url);
    if (url.indexOf('graph.facebook.com') > -1) {
      if (url.indexOf('/oauth/access_token') > -1) {
        w.exchanges++;
        const hook = w.onExchange;
        w.onExchange = null;
        if (hook) hook();
        return json({ access_token: 'LONGvalueToken_abcdefghijklmnop', expires_in: 5184000 });
      }
      if (url.indexOf('/me?') > -1) return json({ id: '777' });
      const m = /\/(act_\d+)\?/.exec(url);
      return m && (m[1] === 'act_1' || m[1] === 'act_2') ? json({ id: m[1], name: 'N', currency: 'SAR', timezone_name: 'UTC' }) : json({ error: { code: 100 } }, 400);
    }
    if (url.indexOf('adsapi.snapchat.com') > -1) {
      const m = /adaccounts\/([^/?]+)/.exec(url);
      return m ? json({ adaccounts: [{ adaccount: { id: decodeURIComponent(m[1]) } }] }) : json({}, 404);
    }
    // Google (settings.ts googleAccount): الرمز لتطبيقنا وبصلاحية Google Ads، والحساب مفتوح لصاحبه
    if (url.indexOf('oauth2.googleapis.com/tokeninfo') > -1) return json({ azp: '755601072390-jvljtdc8799o59fjffvtq43p70765jqn.apps.googleusercontent.com', scope: 'https://www.googleapis.com/auth/adwords' });
    if (url.indexOf('googleads.googleapis.com/v24/customers/') > -1) {
      const m = /customers\/(\d{10})\/googleAds:search/.exec(url);
      return m ? json({ results: [{ customer: { id: m[1] } }] }) : json({}, 404);
    }
    if (url.indexOf('/rest/v1/rpc/') > -1) {
      const fn = url.split('/rest/v1/rpc/')[1].split('?')[0], nowIso = new Date().toISOString();
      if (fn === 'vault_user_put') {
        w.tokens = w.tokens.filter((t) => !(t.user === body.p_user && t.account === body.p_account))
          .concat([{ user: body.p_user, account: body.p_account, expires_at: body.p_expires, updated_at: nowIso, last_error: null }]);
        return new Response('', { status: 200 });
      }
      if (fn === 'vault_user_status') return json(w.tokens.filter((t) => t.user === body.p_user).map((t) => ({ account_id: t.account, expires_at: t.expires_at, updated_at: t.updated_at, last_error: t.last_error })));
      if (fn === 'vault_user_delete') { w.tokens = w.tokens.filter((t) => !(t.user === body.p_user && (body.p_account == null || t.account === body.p_account))); return new Response('', { status: 200 }); }
      if (fn === 'vault_sealed_put') {
        w.sealedPuts++;
        w.sealed = w.sealed.filter((t) => !(t.user === body.p_user && t.platform === body.p_platform && t.account === body.p_account))
          .concat([{ user: body.p_user, platform: body.p_platform, account: body.p_account, expires_at: body.p_expires, updated_at: nowIso, last_error: null }]);
        return new Response('', { status: 200 });
      }
      if (fn === 'vault_sealed_status') return json(w.sealed.filter((t) => t.user === body.p_user).map((t) => ({ platform: t.platform, account_id: t.account, expires_at: t.expires_at, updated_at: t.updated_at, last_error: t.last_error })));
      if (fn === 'vault_sealed_delete') {
        w.sealed = w.sealed.filter((t) => !(t.user === body.p_user && (body.p_platform == null || t.platform === body.p_platform) && (body.p_account == null || t.account === body.p_account)));
        return new Response('', { status: 200 });
      }
      // وقت تسجيل حساب صاحب السجل: مالك المتجر لو المتجر موجود، وإلا المستخدم نفسه (زي value_since في الترحيل)
      if (fn === 'value_since') {
        if (w.sinceFails) return json({ message: 'down' }, 500);
        const st = body.p_store ? w.stores.filter((x) => x.id === body.p_store)[0] : null, who = st ? st.owner_id : body.p_user;
        return json(who in w.since ? w.since[who] : w.since['*']);
      }
      // التفضيلات بتتدمج بالمفتاح زي user_settings_merge
      if (fn === 'user_settings_apply') {
        const pr = Object.assign({}, w.prefs[body.p_user], (body.p_changes && body.p_changes.prefs) || {});
        w.prefs[body.p_user] = pr;
        return json({ all: {}, prefs: { ...pr } });
      }
      throw new Error('rpc ' + fn);
    }
    const table = (url.split('/rest/v1/')[1] || '').split('?')[0];
    if (table === 'value_problems') {
      if (method === 'GET') return page(w.problems, p);
      if (method === 'POST') {
        const list = Array.isArray(body) ? body : [body];
        if (w.race && list.some((r: any) => r.ad_id === w.race)) { addProblem({ ...list.filter((r: any) => r.ad_id === w.race)[0] }); w.race = null; }
        if (list.some((r: any) => w.problems.some((x) => openClash(x, r)))) return json({ code: '23505', message: 'duplicate key' }, 409);
        if (valueRowsBad(list.map((r: any) => ({ ...VALUE_ROW, ...r })))) return json({ code: '23514', message: 'check' }, 400);
        list.forEach(addProblem);
        return new Response(null, { status: 201 });
      }
      if (method === 'PATCH') {
        if (w.onPatch && p.get('id') === 'eq.' + w.onPatch.id) { const hook = w.onPatch.fn; w.onPatch = null; w.problems.filter((r) => r.id === Number(p.get('id')!.slice(3))).forEach(hook); }
        const hit = w.problems.filter((r) => match(r, p));
        if (valueRowsBad(hit.map((r) => ({ ...r, ...body })))) return json({ code: '23514', message: 'check' }, 400);
        hit.forEach((r) => Object.assign(r, body));
        return json(hit);
      }
    }
    if (table === 'value_problem_days') {
      if (method === 'GET') return page(w.days, p);
      if (method === 'POST') {
        (body as any[]).forEach((r) => {
          w.dayWrites++;
          const had = w.days.filter((d) => d.problem_id === r.problem_id && d.day === r.day)[0];
          if (had) Object.assign(had, r); else w.days.push({ ...r });
        });
        return new Response(null, { status: 201 });
      }
    }
    if (table === 'value_accounts') {
      if (method === 'GET') return page(w.accounts, p);
      if (method === 'POST') {
        // إضافة بس (resolution=ignore-duplicates): صف موجود مبيتلمسش والرد من غيره
        assertEquals(String(((init && init.headers) as Record<string, string>).prefer), 'resolution=ignore-duplicates,return=representation');
        if (w.accounts.some((a) => a.user_id === body.user_id && a.platform === body.platform && a.account_id === body.account_id)) return json([]);
        const row = { read_on: null, next_at: new Date().toISOString(), ...body };
        w.accounts.push(row);
        return json([row], 201);
      }
      if (method === 'PATCH') {
        const hit = w.accounts.filter((a) => match(a, p));
        hit.forEach((a) => Object.assign(a, body));
        return json(hit);
      }
      if (method === 'DELETE') { w.accounts = w.accounts.filter((a) => !match(a, p)); return new Response(null, { status: 204 }); }
    }
    if (table === 'pilot_requests' && method === 'GET') return json(w.joined ? [{ consent_version: w.joined }] : []);
    if (table === 'user_settings' && method === 'GET') {
      const u = (p.get('user_id') || '').slice(3);
      return json(w.prefs[u] ? [{ settings: { all: {}, prefs: w.prefs[u] } }] : []);
    }
    if (table === 'user_digest_accounts' && method === 'GET') return page(w.digestAccounts, p);
    if (table === 'stores' && method === 'GET') return page(w.stores, p);
    if (table === 'store_members' && method === 'GET') {
      const rows = w.members.filter((m) => match(m, p));
      return json(rows.map((m) => ({ role: m.role, stores: { id: m.store_id, name: (w.stores.filter((s) => s.id === m.store_id)[0] || {}).name } })));
    }
    if (table === 'store_accounts' && method === 'GET') return page(w.storeAccounts, p);
    throw new Error('unexpected fetch ' + method + ' ' + url);
  });
  return w;
}
const valueEngineFake: ValueEngine = async () => ({ V: await valueLib(), settingsOf: async () => ({ roasTarget: 3, maxCost: { purchase: 50 }, cprWarnMultiple: 2 }) });
async function valueCall(user: string, action: string, b: Record<string, unknown>, engine: ValueEngine = valueEngineFake): Promise<[number, any]> {
  const r = await handleValue(action, { action, ...b }, user, null, engine);
  assertEquals(valueBroken, [], 'nothing the real table would refuse');
  return [r.status, await r.json()];
}
// أيام بالنسبة للنهارده (UTC — توقيت الحسابات الوهمية)
async function valueDays() {
  const V = await valueLib(), today = new Date().toISOString().slice(0, 10);
  return (k: number) => V._.shiftKey(today, k);
}
function valueBase(D: (k: number) => string, extra: Record<string, unknown> = {}) {
  return {
    platform: 'meta', accountId: 'act_1', platformToken: VTOK, tz: 'UTC', day: D(0), currency: 'SAR', sales: false,
    ads: [{ id: '111', name: 'Ad one', adset: '22', campaign: '33', campaignName: 'Camp', days: [-7, -6, -5, -4, -3, -2, -1, 0].map((k) => [D(k), 100, 0, 0]) }],
    urgent: [{ code: 'waste-week', ad: '111' }], actions: { since: D(-30) + 'T00:00:00Z', list: [] }, window: { from: D(-7), to: D(0) }, spent: ['111'], ...extra
  };
}
Deno.test('«ما حققته» على الخادم: من الأداة — المشكلة ببدايتها الحقيقية وأيامها، والتصرّف بعدها بيعالجها، والفترة والقائمة التفصيلية، والصلاحية مرة في اليوم', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays(), base = valueBase(D);
    let [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, res.consent, res.track, res.problems.length], [200, true, 'ok', 1]);
    const p0 = w.problems[0];
    assertEquals([p0.store_id, p0.user_id, p0.ad_id, p0.ad_name, p0.campaign_name, p0.started_on, p0.alert_source, p0.status, p0.settings, p0.currency, p0.tz],
      [null, VU, '111', 'Ad one', 'Camp', D(-7), 'app', 'open', { roasTarget: 3, maxCost: { purchase: 50 } }, 'SAR', 'UTC'],
      'personal record (no store has this account); the real start = the first known bad day; the judging settings kept');
    assertEquals(w.days.map((d) => d.day), [-7, -6, -5, -4, -3, -2, -1, 0].map(D), 'the problem days kept');
    assertEquals(w.days.filter((d) => d.settled).map((d) => d.day), [D(-7)], 'read 7 days after: settled');
    assertEquals([res.problems[0].lost, res.problems[0].lostBefore, res.problems[0].saving, res.problems[0].missing, res.problems[0].status], [800, 700, null, 0, 'open']);
    assertEquals([w.accounts.length, w.accounts[0].store_id, w.accounts[0].tz, w.accounts[0].status, w.exchanges, w.tokens.length], [1, null, 'UTC', 'ok', 1, 1],
      'the account followed daily, its read access kept (exchanged once)');
    // تاني تحديث: الأيام اللي متغيّرتش مبتتكتبش، ومفيش تبديل صلاحية تاني مع Meta في نفس اليوم، ومفيش مشكلة مكررة
    const writes = w.dayWrites;
    [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, w.problems.length, w.exchanges, w.dayWrites - writes], [200, 1, 1, 0]);
    // يوم مقفول (اتقرا بعد ما نسبه خلص) مبيتغيّرش من الأداة — القراءة اليومية للخادم بس
    await valueCall(VU, 'value.sync', valueBase(D, { ads: [{ ...base.ads[0], days: [[D(-7), 999, 0, 0]].concat(base.ads[0].days.slice(1)) }] }));
    assertEquals(w.days.filter((d) => d.day === D(-7))[0].spend, 100, 'a settled day is not changed by the tool');
    // سجل تعديلات بيبدأ بعد التنبيه: مفيش حكم بتصرّف (ممكن يكون فيه تصرّف قبل بدايته مشفناهوش)
    const at = new Date(Date.parse(p0.alerted_at) + 1000).toISOString(), late = new Date(Date.parse(p0.alerted_at) + 500).toISOString();
    await valueCall(VU, 'value.sync', valueBase(D, { actions: { since: late, list: [{ level: 'ad', id: '111', kind: 'pause', time: at }] } }));
    assertEquals([w.problems[0].status, w.problems[0].handled_at], ['open', null], 'a log that starts after the alert: no action judged');
    // التصرّف: إيقاف الإعلان بعد التنبيه → «عولجت» بوقته الحقيقي (سجل التعديلات من الأداة)
    [s, res] = await valueCall(VU, 'value.sync', valueBase(D, { actions: { since: D(-30) + 'T00:00:00Z', list: [{ level: 'ad', id: '111', kind: 'pause', time: at }] } }));
    assertEquals([w.problems[0].status, w.problems[0].handled_at, w.problems[0].action_kind, w.problems[0].action_level, w.problems[0].saving], ['handled', at, 'pause', 'ad', 0]);
    // نفس التنبيه تاني والمشكلة اتعالجت ولسه مخلصتش: نفس المشكلة (مش واحدة جديدة)
    await valueCall(VU, 'value.sync', base);
    assertEquals(w.problems.length, 1, 'handled and not ended: the same alert is the same problem');
    // الفترة: مجموع أيامها هي (قبل يوم التنبيه منها)، والقائمة التفصيلية بأيام المشكلة كلها
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK, since: D(-3), until: D(0) });
    assertEquals([s, res.problems[0].period], [200, { lost: 400, lostBefore: 300, saving: 0 }]);
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK, problem: p0.id });
    assertEquals([res.problems[0].days.length, res.problems[0].days[0], res.tracked],
      [8, { day: D(-7), spend: 100, results: 0, sales: 0, loss: 100, saving: null, settled: true }, { status: 'ok', readOn: null, own: 'ok', others: false }]);
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: قبل ما التسجيل يشتغل (ملاحظته لسه مظهرتش) قراءة بس، والطلب الغلط بيترفض، والحساب لازم صاحب الدخول يكون شايفه في المنصة', async () => {
  const w = valueWorld();
  try {
    w.prefs[VU] = { valueAck2: true };
    const D = await valueDays(), base = valueBase(D);
    let [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, res.consent, res.track, res.problems, w.problems.length, w.accounts.length, w.tokens.length, w.exchanges], [200, false, null, [], 0, 0, 0, 0],
      'nothing recorded and no read access kept before the new consent');
    [s] = await valueCall(VU, 'value.sync', { ...base, tz: 'Nowhere/Land' });
    assertEquals(s, 400);
    [s] = await valueCall(VU, 'value.sync', { ...base, accountId: 'act_9' });
    assertEquals(s, 403, 'the platform does not show this account to the token owner');
    [s] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1' });
    assertEquals(s, 400, 'no platform token');
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK }, async () => { throw new Error('engine'); });
    assertEquals([s, res.error], [503, 'engine']);
    [s] = await valueCall('not-a-user', 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK });
    assertEquals(s, 401);
    [s] = await valueCall(VU, 'value.other', {});
    assertEquals(s, 400);
    // التسجيل لوحده من غير ضغطة (٨ ديسمبر ٢٠٢٦): ظهور الملاحظة كفاية لـ Meta وSnapchat، وGoogle مستنية موافقته على السياسة المحدّثة، و«وقّف» بيغلب
    w.prefs[VU] = { valueSeen3: true };
    assertEquals(await Promise.all(['meta', 'snapchat', 'google'].map((p) => valueOn(VU, p))), [true, true, false], 'the notice was shown: Meta and Snapchat');
    w.prefs[VU] = { valueAck3: true };
    assertEquals(await Promise.all(['meta', 'google'].map((p) => valueOn(VU, p))), [true, true], 'agreed to the updated policy: every platform');
    // القراءة اليومية لـ Google (١٣ ديسمبر ٢٠٢٦): محتاجة موافقة نسختها (valueAck4) — سجلها من فتح Ads Center بيفضل بالتالتة
    assertEquals(await Promise.all([valueOn(VU, 'google', true), valueOn(VU, 'meta', true), valueOn(VU, 'snapchat', true)]), [false, true, true],
      'the daily read of Google needs its own agreement');
    w.prefs[VU] = { valueAck4: true };
    assertEquals(await Promise.all([valueOn(VU, 'google', true), valueOn(VU, 'google'), valueOn(VU, 'meta'), valueOn(VU, 'meta', true)]), [true, true, true, true],
      'agreed to the policy of 13 December: everything');
    w.prefs[VU] = { valueSeen3: true, valueAck4: false };
    assertEquals(await Promise.all([valueOn(VU, 'google', true), valueOn(VU, 'snapchat', true)]), [false, true], 'the notice alone is not an agreement for Google');
    w.prefs[VU] = { valueAck3: true, valueAck4: true, valueSeen3: true, valueOff: true };
    assertEquals(await Promise.all([valueOn(VU, 'meta'), valueOn(VU, 'google'), valueOn(VU, 'google', true)]), [false, false, false], 'stopped wins');
    delete w.prefs[VU];
    assertEquals(await valueOn(VU, 'meta'), false, 'no settings row');
    w.prefs[VU] = { valueAck2: true, valueSeen3: true };
    [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, res.consent, res.track, res.problems.length, w.accounts.length], [200, true, 'ok', 1, 1], 'recorded and followed with no click');
  } finally { restoreFetch(); }
});
// يوم تسجيل الحساب من قاعدة البيانات (value_since — ٨ ديسمبر ٢٠٢٦: «منذ وقت تسجيل حسابهم»): المشكلة مبتبدأش قبله، وسجل المتجر بيوم مالكه (مش العضو
// اللي فتح)، والقراءة فشلت = مفيش مشكلة جديدة المرة دي (المرة الجاية بتتسجّل). والرد فيه joined (الأداة بتكتب «محسوبة من يوم انضمامك»)
Deno.test('«ما حققته» على الخادم: يوم تسجيل الحساب — المشكلة مبتبدأش قبله، وسجل المتجر بيوم مالكه، ومن غير ما نعرفه مفيش مشكلة جديدة', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays(), base = valueBase(D);
    w.sinceFails = true;
    let [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, res.consent, res.joined, w.problems.length], [200, true, null, 0], 'the joining day unknown: no new problem this time');
    w.sinceFails = false; w.since[VU] = D(-2) + 'T05:00:00Z';
    [s, res] = await valueCall(VU, 'value.sync', base);
    assertEquals([s, res.joined, w.problems.map((p) => [p.started_on, p.after_on])], [200, new Date(D(-2) + 'T05:00:00Z').toISOString(), [[D(-2), D(-3)]]],
      'bad for a week, joined two days ago: counted from the joining day');
    assertEquals([w.days.filter((d) => d.day < D(-2) && d.loss > 0), w.problems[0].lost], [[], 300], 'no loss before the joining day (today so far)');
    // سجل المتجر: يوم مالكه — حتى لو العضو اللي فتح سجّل بعده
    w.problems.length = 0; w.days.length = 0;
    w.stores.push({ id: VSTORE, name: 'S', owner_id: VU, created_at: '2026-11-27' });
    w.members.push({ store_id: VSTORE, user_id: VU2, role: 'viewer', created_at: '2026-11-28' });
    w.storeAccounts.push({ store_id: VSTORE, platform: 'meta', account_id: 'act_1' });
    w.since[VU] = D(-4) + 'T05:00:00Z'; w.since[VU2] = D(0) + 'T01:00:00Z';
    [s, res] = await valueCall(VU2, 'value.sync', base);
    assertEquals([s, res.joined, w.problems.map((p) => [p.store_id, p.started_on, p.after_on])], [200, new Date(D(-4) + 'T05:00:00Z').toISOString(), [[VSTORE, D(-4), D(-5)]]],
      'the store record: from its owner joining day');
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: كل حساب بمتجره — حساب المتجر في سجل المتجر (المالك والعضو بيشوفوا نفس المشكلة)، وحساب برّه متاجره في سجله الشخصي', async () => {
  const w = valueWorld();
  try {
    w.stores.push({ id: VSTORE, name: 'S', owner_id: VU, created_at: '2026-11-27' });
    w.members.push({ store_id: VSTORE, user_id: VU2, role: 'viewer', created_at: '2026-11-28' });
    w.storeAccounts.push({ store_id: VSTORE, platform: 'meta', account_id: 'act_1' });
    const D = await valueDays();
    let [s, res] = await valueCall(VU2, 'value.sync', valueBase(D));
    assertEquals([s, w.problems[0].store_id, w.problems[0].user_id, w.accounts[0].store_id], [200, VSTORE, VU2, VSTORE], 'the member records in the store record');
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK });
    assertEquals([res.problems.length, res.problems[0].id, res.tracked], [1, w.problems[0].id, { status: 'ok', readOn: null, own: null, others: true }],
      'the owner sees the same problem, and that the account is read daily (by a team member)');
    // المالك وقّف قراءته هو: الحساب لسه بيتقري بصلاحية العضو، والعضو شايف متابعته هو بس شغّالة
    await valueCall(VU, 'value.sync', valueBase(D));
    await valueCall(VU, 'value.untrack', { platform: 'meta', accountId: 'act_1' });
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK });
    assertEquals(res.tracked, { status: 'ok', readOn: null, own: 'off', others: true });
    [s, res] = await valueCall(VU2, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK });
    assertEquals(res.tracked, { status: 'ok', readOn: null, own: 'ok', others: false });
    [s, res] = await valueCall(VU2, 'value.sync', valueBase(D, { accountId: 'act_2' }));
    const mine = w.problems.filter((p) => p.account_id === 'act_2');
    assertEquals([mine.length, mine[0].store_id, mine[0].user_id], [1, null, VU2], 'an account outside the store: personal record');
    [s, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_2', platformToken: VTOK });
    assertEquals(res.problems, [], 'someone else\'s personal record is not shown');
    assertEquals(await ownerOf(VU2, 'meta', 'act_2', VSTORE), { store: null, user: VU2 }, 'a store preference does not move an account that is not the store account');
    assertEquals(await ownerOf(VU2, 'meta', 'act_1', 'random'), { store: VSTORE, user: VU2 });
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: جهازين في نفس اللحظة — المشكلة المفتوحة مرة واحدة، والتعديل بشرط الحالة مبيكتبش فوق تصرّف اتسجّل', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    w.race = '111';
    const two = valueBase(D, {
      ads: [valueBase(D).ads[0], { id: '112', days: [-1, 0].map((k) => [D(k), 50, 0, 0]) }],
      urgent: [{ code: 'waste-week', ad: '111' }, { code: 'waste', ad: '112' }], spent: ['111', '112']
    });
    const [s] = await valueCall(VU, 'value.sync', two);
    assertEquals([s, w.problems.filter((p) => p.ad_id === '111').length, w.problems.filter((p) => p.ad_id === '112').length], [200, 1, 1]);
    // جهاز تاني سجّل تصرّف على المشكلة قبل ما «انتهت» توصل: الصف بيفضل «عولجت»
    const p112 = w.problems.filter((p) => p.ad_id === '112')[0];
    const stop = valueBase(D, {
      ads: [{ id: '112', days: [-5, -4, -3, -2, -1, 0].map((k) => [D(k), k < -2 ? 50 : 0, 0, 0]) }], urgent: [], window: undefined, spent: undefined
    });
    p112.alerted_at = D(-5) + 'T09:00:00.000Z';
    p112.started_on = D(-5);
    w.onPatch = { id: p112.id, fn: (row) => { row.handled_at = D(-4) + 'T10:00:00.000Z'; row.action_kind = 'pause'; row.action_level = 'ad'; row.status = 'handled'; } };
    await valueCall(VU, 'value.sync', stop);
    assertEquals([p112.status, p112.handled_at, p112.ended_on], ['handled', D(-4) + 'T10:00:00.000Z', null]);
  } finally { restoreFetch(); }
});
// المشكلة من غير اسم إعلانها أو حملتها (المنقولة من السجل القديم، أو المصدر مكانش عارفهم): بتتكمّل من أول مصدر يعرفهم
Deno.test('«ما حققته» على الخادم: اسم الإعلان وحملته ومجموعته بيتكمّلوا لما يكونوا ناقصين في السجل', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    w.problems.push({ id: 77, store_id: null, user_id: VU, platform: 'meta', account_id: 'act_1', ad_id: '111', ad_name: null, adset_id: null, campaign_id: null,
      campaign_name: null, ad_type: 'results', kind: 'no_result', status: 'ended', tz: 'UTC', currency: 'SAR', settings: {}, started_on: D(-20), detected_at: D(-20) + 'T09:00:00Z',
      alerted_at: D(-20) + 'T09:00:00Z', alert_source: 'app', ...VALUE_ROW, seen_on: D(-18), cleared_at: D(-17) + 'T09:00:00Z', ended_on: D(-18), lost: 300, legacy: true });
    w.nextId = 100;
    const [s, res] = await valueCall(VU, 'value.sync', valueBase(D, { urgent: [], window: undefined, spent: undefined }));
    const p = w.problems.filter((x) => x.id === 77)[0];
    assertEquals([s, p.ad_name, p.campaign_name, p.adset_id, p.campaign_id, p.legacy, p.lost], [200, 'Ad one', 'Camp', '22', '33', true, 300],
      'names filled; the old amounts stay while its days are missing');
    assertEquals(res.problems.filter((x: any) => x.id === 77)[0].legacy, true);
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: إعلان المشكلة مصرفش في النافذة — أيام صفر لو المصدر قال مين صرف، ومن غيرها أيامه بتفضل زي ما هي', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    await valueCall(VU, 'value.sync', valueBase(D));
    const id = w.problems[0].id;
    // الإعلان مش في الإعلانات: من غير «مين صرف» مفيش أيام جديدة
    const before = w.days.length;
    await valueCall(VU, 'value.sync', valueBase(D, { ads: [], urgent: [], window: undefined, spent: undefined }));
    assertEquals(w.days.length, before);
    // المصدر بيقول إنه صرف في النافذة بس أيامه موصلتش: بتفضل زي ما هي (مش صفر)
    await valueCall(VU, 'value.sync', valueBase(D, { ads: [], urgent: [], window: { from: D(-1), to: D(0) }, spent: ['111'] }));
    assertEquals(w.days.filter((d) => d.problem_id === id && d.day >= D(-1)).map((d) => d.spend), [100, 100], 'it spent but its days did not come: kept as they were');
    // بالنافذة واللي صرفوا فيها (هو مش منهم): أيامه في النافذة صفر
    await valueCall(VU, 'value.sync', valueBase(D, { ads: [], urgent: [], window: { from: D(-1), to: D(0) }, spent: ['999'] }));
    assertEquals(w.days.filter((d) => d.problem_id === id && d.day >= D(-1)).map((d) => [d.day, d.spend, d.loss]), [[D(-1), 0, 0], [D(0), 0, 0]]);
  } finally { restoreFetch(); }
});
// وقت التنبيه = أول ما المشكلة توصل للمستخدم (٧ ديسمبر ٢٠٢٦): رصد الخادم (الفحص العاجل أو القراءة اليومية) بيستنى عرض Ads Center أو رسالة البريد —
// مرة واحدة، وهي مفتوحة ومن غير تصرّف. وقت الرصد بيفضل زي ما هو
Deno.test('«ما حققته» على الخادم: وقت التنبيه = أول ما المشكلة توصلك — رصد الخادم بيستنى عرض Ads Center أو رسالة البريد، مرة واحدة ومن غير تصرّف', async () => {
  const w = valueWorld();
  try {
    const V = await valueLib(), D = await valueDays(), owner = { store: null, user: VU };
    const days = [-7, -6, -5, -4, -3, -2, -1, 0].map((k) => ({ day: D(k), spend: 100, results: 0, sales: 0 }));
    const ad = (id: string): VAd => ({ adId: id, name: 'Ad ' + id, adsetId: '22', campaignId: '33', campaignName: 'Camp', adType: 'results', days });
    const server = async (ids: string[], nowMs: number) => {
      await recordAccount(V, {
        owner, platform: 'meta', account: 'act_1', tz: 'UTC', currency: 'SAR', target: 3, settings: {}, ads: Object.fromEntries(ids.map((id) => [id, ad(id)])),
        urgent: ids.map((id) => ({ ad: id, code: 'waste-week' })), actions: null, window: null, spent: null, shares: null, source: 'server', nowMs
      });
      return w.problems.filter((p) => p.ad_id === ids[ids.length - 1])[0];
    };
    const t0 = Date.now() - 1000, t0Iso = new Date(t0).toISOString(), a = await server(['111'], t0);
    assertEquals([a.alert_source, a.detected_at, a.alerted_at, a.lost_before], ['server', t0Iso, t0Iso, 700], 'detected by our server, not shown yet');
    // Ads Center عرضه (لسه عاجل): وقت تنبيهه دلوقتي ومصدره Ads Center، ووقت رصده زي ما هو
    const [s] = await valueCall(VU, 'value.sync', valueBase(D, { window: undefined, spent: undefined }));
    assertEquals([s, a.alert_source, a.detected_at, Date.parse(a.alerted_at) > t0], [200, 'app', t0Iso, true]);
    // الخادم رصد ١١٢ بعدها، والبريد وصل بالاتنين: ١١١ وصل قبل كده فمبيتغيّرش، و١١٢ بقى بريد في وقت الإرسال. واللي اتعالجت، واللي تنبيهها اختفى قبل ما
    // الرسالة توصل، وقت تنبيههم مبيتغيّرش
    const b = await server(['111', '112'], t0);
    w.problems.push({ ...b, id: 500, ad_id: '113', status: 'handled', handled_at: t0Iso, action_kind: 'pause', action_level: 'ad' }, { ...b, id: 501, ad_id: '115', cleared_at: t0Iso });
    const sentAt = new Date().toISOString();
    assertEquals([b.alert_source, await notifyProblems(owner, 'meta', 'act_1', ['111', '112', '113', '115', 'bad id'], sentAt)], ['server', 1]);
    assertEquals([a.alert_source, b.alert_source, b.alerted_at, b.detected_at].concat(w.problems.filter((p) => p.id >= 500).map((p) => p.alert_source)), ['app', 'email', sentAt, t0Iso, 'server', 'server']);
    assertEquals(await notifyProblems({ store: VSTORE, user: VU }, 'meta', 'act_1', ['112'], sentAt), 0, 'another record is not touched');
    // البريد والأداة في نفس اللحظة: الأول بس اللي بيتسجّل (تعديل الأداة بشرط إن التنبيه لسه رصد خادم)
    const c = await server(['114'], Date.now() - 500), emailAt = new Date().toISOString();
    w.onPatch = { id: c.id, fn: (row) => { row.alert_source = 'email'; row.alerted_at = emailAt; } };
    await valueCall(VU, 'value.sync', valueBase(D, { ads: [{ id: '114', days: [-7, -6, -5, -4, -3, -2, -1, 0].map((k) => [D(k), 100, 0, 0]) }],
      urgent: [{ code: 'waste-week', ad: '114' }], window: undefined, spent: undefined }));
    assertEquals([c.alert_source, c.alerted_at], ['email', emailAt], 'the email got there first: the tool does not overwrite it');
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: Snapchat بالنسخة المقفولة (مرة لحد ما انتهاؤها عندنا يقرب)، وإيقاف القراءة اليومية بيفضل لحد ما المستخدم يستأنفها، وبيمسح الصلاحية لو الحساب مش في الملخص', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    // صلاحية Meta محفوظة للملخص من أقل من يوم: الحساب بيتسجّل للمتابعة من غير تبديل تاني مع Meta
    w.tokens.push({ user: VU, account: 'act_2', expires_at: new Date(Date.now() + 50 * 86400000).toISOString(), updated_at: new Date().toISOString(), last_error: null });
    w.digestAccounts.push({ user_id: VU, platform: 'meta', account_id: 'act_2' });
    let [s, res] = await valueCall(VU, 'value.sync', valueBase(D, { accountId: 'act_2' }));
    assertEquals([s, res.track, w.exchanges, w.accounts.map((a) => a.platform + ':' + a.account_id)], [200, 'ok', 0, ['meta:act_2']]);
    const snap = valueBase(D, { platform: 'snapchat', accountId: SNAP_ACCT, platformToken: 'snapAccessToken_abcdefghijklmnop' });
    [s, res] = await valueCall(VU, 'value.sync', snap);
    assertEquals([s, res.track, w.accounts.length, w.sealedPuts], [200, 'failed', 1, 0], 'no sealed copy: not followed (the problems are still recorded)');
    assertEquals(w.problems.filter((p) => p.platform === 'snapchat').length, 1);
    [s, res] = await valueCall(VU, 'value.sync', { ...snap, sealed: VSEALED });
    assertEquals([res.track, w.accounts.length, w.accounts[1].platform, w.sealedPuts], ['ok', 2, 'snapchat', 1]);
    [s, res] = await valueCall(VU, 'value.sync', { ...snap, sealed: VSEALED });
    assertEquals(w.sealedPuts, 1, 'kept within a day: not stored again');
    // إيقاف القراءة اليومية: Snapchat من غير الملخص → الصلاحية بتتمسح؛ Meta في الملخص → بتفضل
    const of = (plat: string) => w.accounts.filter((a) => a.platform === plat)[0];
    [s] = await valueCall(VU, 'value.untrack', { platform: 'snapchat', accountId: SNAP_ACCT });
    assertEquals([s, of('snapchat').status, w.sealed.length], [200, 'off', 0]);
    [s] = await valueCall(VU, 'value.untrack', { platform: 'meta', accountId: 'act_2' });
    assertEquals([s, of('meta').status, w.tokens.length], [200, 'off', 1], 'still in the email summary: its access stays');
    [s] = await valueCall(VU, 'value.untrack', { platform: 'tiktok', accountId: 'x' });
    assertEquals(s, 400);
    [s] = await valueCall(VU, 'value.untrack', { platform: 'meta', accountId: 'act 1' });
    assertEquals(s, 400);
    [s] = await valueCall(VU, 'value.untrack', { platform: 'meta', accountId: 'act_77' });
    assertEquals([s, w.accounts.length], [200, 2], 'an account that was never followed: nothing to stop and no new row');
    // فتح الحساب تاني مبيرجّعش القراءة اليومية ومبيحفظش صلاحية (المشكلات بتتسجّل عادي) — المستخدم نفسه بيستأنفها
    [s, res] = await valueCall(VU, 'value.sync', { ...snap, sealed: VSEALED });
    assertEquals([s, res.track, res.tracked, w.sealed.length, w.sealedPuts], [200, 'off', { status: 'off', readOn: null, own: 'off', others: false }, 0, 1],
      'opening the account does not bring the daily read back');
    [s, res] = await valueCall(VU, 'value.sync', { ...snap, resume: true });
    assertEquals([res.track, of('snapchat').status], ['failed', 'off'], 'no sealed copy to keep: still stopped');
    of('snapchat').next_at = '2020-01-01T00:00:00.000Z';
    [s, res] = await valueCall(VU, 'value.sync', { ...snap, sealed: VSEALED, resume: true });
    assertEquals([res.track, res.tracked.own, of('snapchat').status, w.sealed.length, of('snapchat').next_at > '2026'], ['ok', 'ok', 'ok', 1, true], 'resumed by the user: read now');
  } finally { restoreFetch(); }
});
// القراءة اليومية لـ Google (١٣ ديسمبر ٢٠٢٦ — بعد «Google في البريد»): نفس النسخة المقفولة زي Snapchat، بس بعد الموافقة على سياسة الخصوصية بنسختها
// اللي فيها (valueAck4). قبلها سجله بيتحدّث من فتح Ads Center (الموافقة التالتة) ومفيش نسخة بتتحفظ
Deno.test('«ما حققته» على الخادم: Google بالنسخة المقفولة بعد موافقة قراءته اليومية بس — قبلها السجل من غير متابعة ولا صلاحية، و«أوقف» بيمسحها لو الحساب مش في الملخص', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays(), G = '1234567890';
    const goo = valueBase(D, { platform: 'google', accountId: G, platformToken: 'ya29.TOKEN_abcdefghijklmnopqrstuvwxyz', loginCustomerId: '9876543210', sealed: VSEALED });
    w.prefs[VU] = { valueAck3: true };
    let [s, res] = await valueCall(VU, 'value.sync', goo);
    assertEquals([s, res.consent, res.track, w.accounts.length, w.sealedPuts, w.problems.filter((p) => p.platform === 'google').length], [200, true, 'skip', 0, 0, 1],
      'agreed to the record only: the problems are recorded, no daily read and no stored copy');
    w.prefs[VU] = { valueAck3: true, valueAck4: true };
    [s, res] = await valueCall(VU, 'value.sync', { ...goo, sealed: undefined });
    assertEquals([res.track, w.accounts.length, w.sealedPuts], ['failed', 0, 0], 'no sealed copy: not followed');
    [s, res] = await valueCall(VU, 'value.sync', goo);
    assertEquals([res.track, w.accounts.map((a) => [a.platform, a.account_id, a.status]), w.sealed.map((t) => [t.platform, t.account]), w.sealedPuts],
      ['ok', [['google', G, 'ok']], [['google', G]], 1]);
    [s, res] = await valueCall(VU, 'value.sync', goo);
    assertEquals([res.track, w.sealedPuts], ['ok', 1], 'kept within a day: not stored again');
    [s] = await valueCall(VU, 'value.untrack', { platform: 'google', accountId: G });
    assertEquals([s, w.accounts[0].status, w.sealed.length], [200, 'off', 0], 'not in the email summary: the copy is deleted');
  } finally { restoreFetch(); }
});
Deno.test('«ما حققته» على الخادم: «أوقف» أو فصل المنصة وطلب التسجيل شغّال = القراءة اليومية مبترجعش والصلاحية اللي لسه اتحفظت بتتمسح، وجهازين في نفس اللحظة = متابعة واحدة', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    const stale = () => { w.tokens.forEach((t) => { t.updated_at = '2020-01-01T00:00:00.000Z'; }); };
    let [s, res] = await valueCall(VU, 'value.sync', valueBase(D));
    assertEquals([s, res.track, w.accounts.length, w.tokens.length], [200, 'ok', 1, 1]);
    // الصلاحية محتاجة تجديد، والمستخدم ضغط «أوقف» على جهاز تاني وهي بتتبدّل مع Meta
    stale();
    w.onExchange = () => { w.accounts[0].status = 'off'; w.tokens = []; };
    [s, res] = await valueCall(VU, 'value.sync', valueBase(D));
    assertEquals([res.track, w.accounts[0].status, w.tokens.length, w.exchanges], ['off', 'off', 0, 2], 'stopped meanwhile: stays stopped and the fresh access is deleted');
    // فصل المنصة في نفس اللحظة (الصف اتمسح)
    Object.assign(w.accounts[0], { status: 'ok' });
    w.tokens.push({ user: VU, account: 'act_1', expires_at: '2027-01-01T00:00:00Z', updated_at: '2020-01-01T00:00:00Z', last_error: null });
    w.onExchange = () => { w.accounts = []; w.tokens = []; };
    [s, res] = await valueCall(VU, 'value.sync', valueBase(D));
    assertEquals([res.track, w.accounts.length, w.tokens.length], ['off', 0, 0], 'disconnected meanwhile: not followed again and no access left');
    // جهازين فتحوا الحساب أول مرة في نفس اللحظة: التاني لقاه متسجّل
    w.onExchange = () => { w.accounts.push({ user_id: VU, platform: 'meta', account_id: 'act_1', store_id: null, tz: 'UTC', status: 'ok', read_on: null }); };
    [s, res] = await valueCall(VU, 'value.sync', valueBase(D));
    assertEquals([res.track, w.accounts.length, w.tokens.length], ['ok', 1, 1]);
    // «أوقف التسجيل كله» من جهاز تاني وأول فتح للحساب لسه شغّال: المتابعة والصلاحية اللي اتكتبوا بعده بيتشالوا
    w.accounts = []; w.tokens = [];
    w.onExchange = () => { w.prefs[VU].valueOff = true; };
    [s, res] = await valueCall(VU, 'value.sync', valueBase(D));
    assertEquals([s, res.track, w.accounts.length, w.tokens.length], [200, 'off', 0, 0], 'recording was stopped meanwhile: not followed and no access left');
  } finally { restoreFetch(); }
});
// سحب الموافقة على السجل كله (٧ ديسمبر ٢٠٢٦ — بسهولة إعطائها: GDPR المادة ٧(٣)، واللائحة التنفيذية لنظام حماية البيانات السعودي المادة ١٢)
Deno.test('«ما حققته» على الخادم: «أوقف التسجيل كله» = مفيش تسجيل ولا متابعة ولا صلاحية (إلا اللي الملخص محتاجها)، وموافقة طلب الانضمام مبترجّعهوش، والمستخدم بس اللي بيشغّله تاني', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    // act_1 متابَع، وact_2 متابَع وفي الملخص بالبريد، وSnapchat المستخدم وقّف قراءته بنفسه قبل كده، وعضو تاني بيتابع act_1
    w.digestAccounts.push({ user_id: VU, platform: 'meta', account_id: 'act_2' });
    await valueCall(VU, 'value.sync', valueBase(D));
    await valueCall(VU, 'value.sync', valueBase(D, { accountId: 'act_2' }));
    w.accounts.push({ user_id: VU, platform: 'snapchat', account_id: SNAP_ACCT, store_id: null, tz: 'UTC', status: 'off', read_on: null });
    await valueCall(VU2, 'value.sync', valueBase(D));
    assertEquals([w.accounts.length, w.tokens.length, w.problems.length], [4, 3, 3]);
    let [s, res] = await valueCall(VU, 'value.stop', {});
    assertEquals([s, res, w.prefs[VU], w.prefs[VU2]], [200, { ok: true }, { valueAck3: true, valueOff: true }, { valueAck3: true }]);
    assertEquals(w.accounts.map((a) => (a.user_id === VU ? 'me ' : 'other ') + a.platform + ' ' + a.status), ['me snapchat off', 'other meta ok'], 'the one stopped by hand stays stopped');
    assertEquals(w.tokens.map((t) => (t.user === VU ? 'me ' : 'other ') + t.account), ['me act_2', 'other act_1'], 'only the access the email summary needs is kept');
    // فتح الحساب بعدها: مفيش مشكلة جديدة ولا متابعة ولا صلاحية — واللي اتسجّل لسه بيتعرض
    const more = valueBase(D, { ads: [{ id: '222', days: [-2, -1, 0].map((k) => [D(k), 100, 0, 0]) }], urgent: [{ code: 'waste', ad: '222' }], spent: ['222'] });
    [s, res] = await valueCall(VU, 'value.sync', more);
    assertEquals([s, res.consent, res.track, res.problems.length, w.problems.length, w.accounts.length, w.tokens.length], [200, false, null, 1, 3, 2, 2]);
    // اللي انضم بالنسخة الجديدة من الشروط: موافقته بتتضاف لسجله لوحدها، والتسجيل بيفضل واقف
    w.prefs[VU] = { valueOff: true };
    w.joined = '2026-12-12';
    const got = await (await handleUserSettings('usettings.get', {}, VU, null, 'a@b.co')).json();
    assertEquals([got.settings.prefs, await valueOn(VU, 'meta'), await valueOn(VU, 'google')], [{ valueOff: true, valueAck2: true, valueAck3: true, valueSeen3: true }, false, false],
      'the join consent does not turn it back on');
    // ضغطته هو في اللوحة («شغّله من جديد») بترجّعه
    const back = await handleUserSettings('usettings.set', { changes: { prefs: { valueAck3: true, valueSeen3: true, valueOff: false } } }, VU, null);
    assertEquals([back.status, await valueOn(VU, 'meta'), await valueOn(VU, 'google')], [200, true, true]);
    [s, res] = await valueCall(VU, 'value.sync', more);
    assertEquals([res.consent, res.track, res.problems.length, w.accounts.length], [true, 'ok', 2, 3], 'recorded and followed again');
  } finally { restoreFetch(); }
});
// خلل اتمسك قبل النشر (٧ ديسمبر ٢٠٢٦): آخر يومين للإعلان كويسين وأسبوعه لسه تحت الهدف — المشكلة كانت بتخلص وتتسجّل من جديد مع كل تحديث
Deno.test('«ما حققته» على الخادم: الإعلان لسه عاجل = مشكلة واحدة مفتوحة مهما اتحدّثت الصفحة، واختفاء تنبيهه بيبان «انتهت» بعد ما السجل يتراجع بس، وتبويب من امبارح مبيسجّلش حاجة', async () => {
  const w = valueWorld();
  try {
    const D = await valueDays();
    const good = [-7, -6, -5, -4, -3].map((k) => [D(k), 100, 1, 100]).concat([[D(-2), 100, 5, 500], [D(-1), 100, 5, 500], [D(0), 50, 2, 250]]);
    const ads = [{ id: '111', adset: '22', campaign: '33', days: good }, { id: '112', adset: '22', campaign: '33', days: [-4, -3, -2, -1, 0].map((k) => [D(k), 60, 0, 0]) }];
    const call = async (x: Record<string, unknown> = {}) => {
      const [s, res] = await valueCall(VU, 'value.sync', valueBase(D, { sales: true, ads, urgent: [{ code: 'loss', ad: '111' }, { code: 'waste', ad: '112' }], ...x }));
      assertEquals(s, 200);
      const one = (ad: string) => res.problems.filter((p: any) => p.ad === ad)[0];
      return [one('111').status, one('112').status, one('112').needLog];
    };
    for (let i = 0; i < 4; i++) assertEquals(await call(), ['open', 'open', true]);
    assertEquals(w.problems.map((p) => [p.ad_id, p.status, p.kind, p.started_on, p.lost]), [['111', 'open', 'below_target', D(-7), 0], ['112', 'open', 'no_result', D(-4), 300]]);
    // تبويب مفتوح من امبارح بيقول مفيش ولا تنبيه: مبيتسجّلش منه حاجة، والسجل بيتعرض عادي
    const kept = JSON.stringify([w.problems, w.days]);
    assertEquals([await call({ day: D(-1), urgent: [], actions: { since: D(-30) + 'T00:00:00Z', list: [{ level: 'ad', id: '112', kind: 'pause', time: new Date().toISOString() }] } }),
      JSON.stringify([w.problems, w.days]) === kept], [['open', 'open', true], true]);
    // التنبيه اختفى وسجل التعديلات لسه موصلش: «تحتاج تدخّلك» زي ما هي (ممكن العميل لسه موقّفه بنفسه)
    assertEquals([await call({ urgent: [], actions: null }), w.problems.map((p) => [p.status, !!p.cleared_at])], [['open', 'open', true], [['open', true], ['open', true]]]);
    // السجل وصل ومفيهوش تصرّف: ١١١ (آخر يومين كويسين) خلصت، و١١٢ بتبان «انتهت» وهي في القاعدة لسه مفتوحة — التنبيه ممكن يرجع بكرة
    assertEquals([await call({ urgent: [] }), w.problems.map((p) => [p.status, p.ended_on])], [['ended', 'ended', true], [['ended', D(-3)], ['open', null]]]);
    // رجع: نفس المشكلة. و١١١ رجع عاجل من غير يوم سيئ جديد: التنبيه من أيامها هي (مفيش مشكلة جديدة)
    assertEquals([await call(), w.problems.map((p) => [p.ad_id, p.status, p.cleared_at == null])], [['ended', 'open', true], [['111', 'ended', false], ['112', 'open', true]]]);
  } finally { restoreFetch(); }
});
// قراءة واحدة لحساب وهمي في وقت معيّن، من الأداة أو من الخادم
async function valueRecordOk(V: ValueLib, x: Partial<RecordInput> & { nowMs: number }) {
  const r = await recordAccount(V, { owner: { store: null, user: VU }, platform: 'meta', account: 'act_1', tz: 'UTC', currency: 'SAR', target: 2, settings: { roasTarget: 2 }, ads: {}, urgent: [],
    actions: null, window: null, spent: null, shares: null, source: 'app', ...x });
  assertEquals([valueBroken, r.failed], [[], 0], 'nothing the real table would refuse');
  return r;
}
Deno.test('«ما حققته» على الخادم: تصرّف منفعش — الإعلان لسه عاجل بعد أسبوع كامل من التصرّف = مشكلة جديدة من بعد يومه، ومفيش يوم خسارته بتتحسب مرتين؛ وسجل المراجعة بيغطّي مشكلة أقدم من مدة السجل', async () => {
  const w = valueWorld();
  try {
    const V = await valueLib(), key = (n: number) => V._.shiftKey('2026-10-01', n);
    const cut: VAction = { level: 'ad', id: '111', kind: 'budget', time: key(6) + 'T10:00:00Z', from: 100, to: 50 };
    const read = (n: number, list: VAction[] = [], back = 30) => valueRecordOk(V, {
      ads: { '111': { adId: '111', name: 'A', adsetId: null, campaignId: null, campaignName: null, adType: 'results', days: Array.from({ length: n + 1 }, (_, i) => vd(key(i), 100)) } },
      urgent: [{ ad: '111', code: 'waste-week' }], actions: { since: key(n - back) + 'T00:00:00Z', list }, nowMs: Date.parse(key(n) + 'T12:00:00Z')
    });
    await read(5);
    for (let n = 7; n <= 13; n++) await read(n, [cut]);
    assertEquals(w.problems.map((p) => [p.status, p.started_on, p.lost]), [['handled', key(0), 700]], 'the week after the action still holds days before it: the same problem');
    await read(14, [cut]);
    // after_on للأولى = اليوم اللي قبل يوم تسجيل الحساب (العالم الوهمي: ١ يناير ٢٠٢٦)
    assertEquals(w.problems.map((p) => [p.status, p.started_on, p.after_on, p.alerted_at, p.lost]), [['handled', key(0), '2025-12-31', key(5) + 'T12:00:00.000Z', 700],
      ['open', key(7), key(6), key(14) + 'T12:00:00.000Z', 800]], 'still urgent on days that are all after the action: a new problem from the next day');
    const perDay: Record<string, number> = {};
    w.days.forEach((d) => { perDay[d.day] = (perDay[d.day] || 0) + d.loss; });
    assertEquals([Object.values(perDay).every((v) => v === 100), Object.keys(perDay).length], [true, 15], 'every day counted once');
    // المشكلة عدّت مدة سجل التعديلات بتاع الأداة (٨ أيام) بس اتراجع معاها من التنبيه لحد امبارح: تصرّف جديد بيتشاف. ومن غير المراجعة دي مبيتاخدش
    for (let n = 15; n <= 30; n += 1) await read(n, [cut], 8);
    const pause: VAction = { level: 'ad', id: '111', kind: 'pause', time: key(31) + 'T10:00:00Z' }, b = w.problems[1], seen = b.log_until;
    b.log_until = null;
    await read(31, [cut, pause], 8);
    assertEquals([b.status, seen], ['open', key(30) + 'T12:00:00.000Z'], 'the log starts after the alert and was never reviewed from it');
    b.log_until = seen;
    await read(31, [cut, pause], 8);
    assertEquals([b.status, b.handled_at], ['handled', key(31) + 'T10:00:00.000Z']);
    const a = w.problems[0];
    assertEquals([a.seen_on, a.cleared_at || null, a.ended_on || null], [key(13), null, null], 'from the new problem on, the alert belongs to it and the first one stays as it was');
  } finally { restoreFetch(); }
});
// المنقولة من السجل القديم توقيتها تقديري (ad_accounts فيها Meta بس): قراءة الخادم بتصحّحه بتوقيت الحساب، والأداة لأ (المتصفح ممكن يكون لسه معرفوش)
Deno.test('«ما حققته» على الخادم: توقيت المشكلة المنقولة بيتصحّح من قراءة الخادم بس', async () => {
  const w = valueWorld();
  try {
    const V = await valueLib(), row = (id: number, legacy: boolean) => ({ id, store_id: null, user_id: VU, platform: 'meta', account_id: 'act_1', ad_id: 'x' + id, ad_type: 'results', kind: 'no_result',
      status: 'open', tz: 'Asia/Riyadh', settings: {}, started_on: '2026-11-20', detected_at: '2026-11-20T09:00:00Z', alerted_at: '2026-11-20T09:00:00Z', alert_source: 'app', ...VALUE_ROW, legacy });
    w.problems.push(row(1, true), row(2, false));
    const at = { tz: 'Europe/London', nowMs: Date.parse('2026-11-25T12:00:00Z') };
    await valueRecordOk(V, { ...at, source: 'app' });
    assertEquals(w.problems.map((p) => p.tz), ['Asia/Riyadh', 'Asia/Riyadh']);
    await valueRecordOk(V, { ...at, source: 'server' });
    assertEquals(w.problems.map((p) => p.tz), ['Europe/London', 'Asia/Riyadh']);
  } finally { restoreFetch(); }
});
// محاكاة بأرقام عشوائية ببذرة ثابتة: ٦ إعلانات ٧٠ يوم بتتذبذب حوالين الهدف، وطلبات بتتنسب متأخر، ومستخدم بيوقف أو يخفّض أو ميعملش حاجة، وقراءات بتفوت
// أيام وساعات من غير سجل تعديلات. الحَكَم بسيط على آخر ٧ أيام مكتملة زي المحرك. القواعد بتتفحص بعد كل قراءة، ونفس القراءة تاني مبتغيّرش حاجة.
// SIM_SEEDS=1,2,3 = بذور تانية (قبل النشر اتجرّبت ٤٠ بذرة)
async function valueSim(seed: number): Promise<{ problems: number; acts: number; again: number }> {
  const w = valueWorld();
  try {
    const V: any = await valueLib(), N = 70, key = (n: number): string => V._.shiftKey('2026-06-01', n), ids = ['101', '102', '103', '104', '105', '106'];
    let s = seed;
    const rnd = () => { s = (s + 0x6D2B79F5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
    // يوم الإعلان: إنفاق ١٠٠–١٥٠، وطلب بـ ٤٠٠ باحتمال بيتغيّر كل كام يوم (آخر إعلانين نتائج من غير قيمة)، وممكن يتنسب بعد يوم أو اتنين
    const truth: Record<string, { spend: number; order: boolean; lag: number }[]> = {}, offTo: Record<string, number> = {};
    ids.forEach((id) => {
      let p = rnd();
      offTo[id] = 0;
      truth[id] = Array.from({ length: N + 60 }, () => { if (rnd() < 0.1) p = rnd(); return { spend: 100 + Math.floor(rnd() * 50), order: rnd() < p * 0.9, lag: rnd() < 0.3 ? 1 + Math.floor(rnd() * 2) : 0 }; });
    });
    const dayAt = (id: string, n: number, now: number): VDay => {
      const t = truth[id][n], sold = t.order && t.spend > 0 && now - n >= t.lag;
      return { day: key(n), spend: n === now ? Math.round(t.spend * 0.4) : t.spend, results: sold ? 1 : 0, sales: sold && id < '105' ? 400 : 0 };
    };
    const span = (id: string, from: number, to: number, now: number) => Array.from({ length: to - Math.max(0, from) + 1 }, (_, i) => dayAt(id, Math.max(0, from) + i, now));
    const sum = (d: VDay[], k: 'spend' | 'results' | 'sales') => d.reduce((a, x) => a + x[k], 0);
    const judge = (id: string, now: number): string | null => {
      if (now < offTo[id] || now < 3) return null;
      const wk = span(id, now - 7, now - 1, now), l3 = wk.slice(-3);
      if (sum(wk, 'spend') >= 300 && !sum(wk, 'results')) return 'waste-week';
      if (sum(l3, 'spend') >= 250 && !sum(l3, 'results')) return 'waste';
      return sum(wk, 'sales') && sum(wk, 'sales') / sum(wk, 'spend') < 2 ? 'loss' : null;
    };
    const acts: VAction[] = [], runs: Record<string, number> = {}, was: Record<string, boolean> = {}, acted: Record<string, number> = {}, answered: { id: number; time: string }[] = [];
    let reads = 0;
    const read = async (now: number, hour: number, source: 'app' | 'server', log: boolean) => {
      const nowMs = Date.parse(key(now) + 'T' + String(hour).padStart(2, '0') + ':00:00Z'), ads: Record<string, VAd> = {}, urgent: { ad: string; code: string }[] = [], spent: Record<string, true> = {};
      ids.forEach((id) => {
        const card = span(id, now - 7, now, now), code = judge(id, now);
        if (sum(card, 'spend')) spent[id] = true;
        // الأداة عندها الإعلانات اللي صرفت في الأسبوع أو شغّالة بأيام كروتها؛ والخادم بيزوّد الأيام الأقدم
        const days = source === 'server' ? span(id, now - 40, now, now) : card;
        if (spent[id] || now >= offTo[id]) ads[id] = { adId: id, name: 'Ad ' + id, adsetId: 's' + id, campaignId: 'c', campaignName: 'C', adType: sum(days, 'sales') ? 'sales' : 'results', days };
        if (code) urgent.push({ ad: id, code });
        if (code && !was[id]) runs[id] = (runs[id] || 0) + 1;
        was[id] = !!code;
      });
      const x = { ads, urgent, source, nowMs, actions: log ? { since: key(now - 30) + 'T00:00:00Z', list: acts.filter((a) => Date.parse(a.time) <= nowMs) } : null,
        window: source === 'server' ? { from: key(now - 7), to: key(now) } : null, spent: source === 'server' ? spent : null };
      await valueRecordOk(V, x);
      await valueRecordOk(V, x);   // تنبيه رجع بعد يومين من غير قراءة: الأولى بتخلص والجديدة بتتسجّل في التحديث اللي بعده
      if (++reads % 5 === 0) {
        const state = JSON.stringify([w.problems.map((p) => ({ ...p, updated_at: 0 })), w.days.length]), writes = w.dayWrites;
        await valueRecordOk(V, x);
        assertEquals([JSON.stringify([w.problems.map((p) => ({ ...p, updated_at: 0 })), w.days.length]) === state, w.dayWrites - writes], [true, 0], 'the same numbers again change nothing, day ' + now);
      }
      ids.forEach((id) => {
        const mine = w.problems.filter((p) => p.ad_id === id), hot = urgent.some((u) => u.ad === id), label = 'ad ' + id + ' day ' + now + ' ' + JSON.stringify(mine.slice(-2));
        const act = (p: any) => (p.handled_at ? p.handled_at.slice(0, 10) : ''), lossDays: Record<string, number> = {};
        w.days.filter((d) => d.loss > 0 && mine.some((p) => p.id === d.problem_id)).forEach((d) => { lossDays[d.day] = (lossDays[d.day] || 0) + 1; });
        assert(Object.values(lossDays).every((v) => v === 1), 'a day lost in two problems: ' + label);
        const on = mine.some((p) => p.status === 'open' || (p.status === 'handled' && !p.ended_on && V._.shiftKey(act(p), 7) >= key(now)));
        const covered = mine.map((p) => [p.ended_on || '', act(p)].sort()[1]).sort().pop() || '';
        const bad = span(id, now - 7, now - 1, now).some((d) => d.day > covered && d.spend > 0 && !d.results);
        assert(!hot || on || !bad, 'urgent with a new bad day and no problem: ' + label);
        assert(!log || !mine.some((p) => p.status === 'open' && p.cleared_at && V._.shiftKey(p.cleared_at.slice(0, 10), 2) <= key(now)), 'open two days after its alert went away: ' + label);
        assert(mine.length <= (runs[id] || 0) + (acted[id] || 0), 'more problems than alerts: ' + mine.length + ' ' + label);
        mine.forEach((p) => assertEquals(Math.round(w.days.filter((d) => d.problem_id === p.id).reduce((a, d) => a + d.loss, 0)), Math.round(p.lost), 'the total is the sum of its days: ' + label));
      });
    };
    // حساب بيتقري كل يوم، وحساب مفتوح كتير، وحساب بيتفتح كل كام يوم ومحدش بيقراه غير كده (فجوات)
    const daily = [0.8, 0.95, 0][seed % 3], opened = [0.6, 0.9, 0.25][seed % 3];
    for (let n = 0; n < N; n++) {
      if (rnd() < daily) await read(n, 1, 'server', rnd() < 0.9);
      if (rnd() < opened) {
        await read(n, 10, 'app', rnd() < 0.8);
        // المستخدم شاف التنبيهات: أحياناً بيوقف الإعلان (وساعات بيرجّعه بعد أيام)، أو يخفّض الميزانية (والإعلان ممكن يكمّل زي ما هو)
        ids.forEach((id) => {
          const p = w.problems.filter((x) => x.ad_id === id && x.status === 'open' && !x.cleared_at)[0];
          if (!p || rnd() > 0.15) return;
          const stop = rnd() < 0.6, time = key(n) + 'T11:00:00.000Z', back = rnd() < 0.5 ? n + 2 + Math.floor(rnd() * 12) : N + 60;
          acts.push({ level: 'ad', id, kind: stop ? 'pause' : 'budget', time, from: 200, to: 100 });
          acted[id] = (acted[id] || 0) + 1;
          answered.push({ id: p.id, time });
          if (stop) { offTo[id] = back; for (let k = n + 1; k < back && k < N + 60; k++) truth[id][k].spend = 0; }
        });
      }
    }
    // كل الإعلانات وقفت: شهرين قراءة يومية، والسجل كله بيبقى نهائي
    ids.forEach((id) => { offTo[id] = N + 60; for (let k = N; k < N + 60; k++) truth[id][k].spend = 0; });
    for (let n = N; n < N + 60; n += n < N + 20 ? 1 : 10) await read(n, 1, 'server', true);
    assertEquals([w.problems.filter((p) => !p.final_at), w.problems.filter((p) => p.status === 'open').length], [[], 0]);
    answered.forEach((a) => { const p = w.problems.filter((x) => x.id === a.id)[0]; assert(p.status === 'handled' && p.handled_at <= a.time, 'the answer to an alert is always recorded (the first one): ' + a.time + ' ' + JSON.stringify(p)); });
    w.problems.filter((p) => p.handled_at).forEach((p) => assert(acts.some((a) => a.id === p.ad_id && a.time === p.handled_at && a.time >= p.alerted_at), 'handled by a real action after its alert'));
    // مبالغ الفترات المنفصلة بتجمع المجموع: كل يوم في فترته هو
    const total = { lost: 0, saving: 0 }, parts = { lost: 0, saving: 0 };
    w.problems.forEach((p) => { total.lost += p.lost; total.saving += p.saving || 0; });
    for (let a = -10; a < N + 20; a += 17) {
      const [, res] = await valueCall(VU, 'value.list', { platform: 'meta', accountId: 'act_1', platformToken: VTOK, since: key(a), until: key(a + 16) });
      res.problems.forEach((p: any) => { if (p.period) { parts.lost += p.period.lost; parts.saving += p.period.saving; } });
    }
    assertEquals([Math.round(parts.lost), Math.round(parts.saving)], [Math.round(total.lost), Math.round(total.saving)]);
    return { problems: w.problems.length, acts: acts.length, again: w.problems.filter((p) => p.after_on && p.after_on > '2025-12-31').length };
  } finally { restoreFetch(); }
}
Deno.test('«ما حققته» على الخادم: محاكاة ٧٠ يوم — مفيش خسارة يوم بتتحسب مرتين، والإعلان العاجل له مشكلة واحدة، ومفيش مشكلة مفتوحة بعد يومين من غير تنبيه، وكل تصرّف بيتسجّل، وكلها بتبقى نهائية', async () => {
  const seeds = (Deno.env.get('SIM_SEEDS') || '7,11').split(',').map(Number), all = { problems: 0, acts: 0, again: 0 };
  for (const seed of seeds) {
    const r = await valueSim(seed).catch((e) => { throw new Error('seed ' + seed + ': ' + e.message); });
    all.problems += r.problems; all.acts += r.acts; all.again += r.again;
  }
  assert(all.problems > 25 && all.acts > 12 && all.again > 5, 'enough happened: ' + JSON.stringify(all));
});
// البريد بسجل الحساب بس: من غيره حكم الربح بيستنى زي الأداة (النسخة القديمة اللي كانت مع الملخص كانت ×٣/×١ غلط — اتشاف حياً)
Deno.test('البريد بيقرا سجل الحساب بس — من غيره أو من غير مستهدف فيه حكم الربح بيستنى زي الأداة', () => {
  assertEquals(settingsChoice(null), { target: null, sens: null });
  const acs = { roasTarget: 5, maxCost: { lead: 30 } };
  assertEquals(settingsChoice(acs), { target: { roas: 5 }, sens: acs });
  assertEquals(settingsChoice({ cprWarnMultiple: 2 }).target, null, 'a record without goals: profit waits');
});
// الملخص التلقائي لكل مستخدم (قرار صاحب المنتج ٣١ أكتوبر ٢٠٢٦: «اجعلها لكل مستخدم ملخص خاص به»): ملخصه هو بس، بحساباته (حتى ٥)،
// ورابط إيقافه لكل مستخدم، والروابط القديمة لكل حساب لسه شغالة. قاعدة بيانات وهمية بنفس فلاتر PostgREST اللي الدالة بتستخدمها
function restoreDigestEnv() { Deno.env.delete('RESEND_API_KEY'); restoreFetch(); }
function fakeDigestDb() {
  const store = {
    digests: [] as any[], accounts: [] as any[], tokens: [] as any[], sealed: [] as any[], marks: 0, logs: [] as any[], mails: [] as any[], outboxCleared: [] as any[], mailFails: false,
    names: { act_1: 'Store one', act_2: 'Store two' } as Record<string, string>, legacyOwner: {} as Record<string, string>,
    // المتاجر وربطها (المرحلة ٤ — links.proof وlinks.source من connect.ts بيقروها): { id, owner_id } و{ store_id, user_id, role }
    // و{ store_id, platform, account_id } و{ store_id, platform, connected_by } — فاضية = مفيش متجر
    stores: [] as any[], members: [] as any[], storeAccounts: [] as any[], links: [] as any[],
    // الحسابات المتابَعة يومياً لـ«ما حققته» (value.ts — ٦ ديسمبر ٢٠٢٦): { user_id, platform, account_id }
    valueAccounts: [] as any[]
  };
  const q = (url: string) => new URLSearchParams(url.split('?')[1] || '');
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');   // رسائل التأكيد بتروح لـ api.resend.com الوهمي تحت (بيتشال في restoreDigestEnv)
  const eqv = (p: URLSearchParams, k: string) => { const v = p.get(k); return v && v.indexOf('eq.') === 0 ? decodeURIComponent(v.slice(3)) : null; };
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (url.indexOf('graph.facebook.com') > -1) {
      if (url.indexOf('/oauth/access_token') > -1) return json({ access_token: 'LONG_lived_token_abcdefghijklmnop', expires_in: 5184000 });
      if (url.indexOf('/me?') > -1) return json({ id: '777' });
      const m = url.match(/\/(act_\d+)\?/);
      return m ? json({ id: m[1], name: store.names[m[1]] || m[1], currency: 'SAR', timezone_name: 'Asia/Riyadh' }) : json({ error: { code: 100 } }, 400);
    }
    if (url.indexOf('api.resend.com') > -1) {
      if (store.mailFails) return json({ name: 'internal_server_error', message: 'down' }, 500);   // خدمة البريد واقعة
      store.mails.push(body);
      return json({ id: 'mail-' + store.mails.length });
    }
    const p = q(url), u = eqv(p, 'user_id');
    if (url.indexOf('/rest/v1/rpc/vault_user_put') > -1) {
      store.tokens = store.tokens.filter((t) => !(t.user === body.p_user && t.account === body.p_account)).concat([{ user: body.p_user, account: body.p_account, expires_at: body.p_expires }]);
      return new Response('', { status: 200 });
    }
    if (url.indexOf('/rest/v1/rpc/vault_user_delete') > -1) {
      store.tokens = store.tokens.filter((t) => !(t.user === body.p_user && (body.p_account == null || t.account === body.p_account)));
      return new Response('', { status: 200 });
    }
    if (url.indexOf('/rest/v1/rpc/vault_user_status') > -1) {
      return json(store.tokens.filter((t) => t.user === body.p_user).map((t) => ({ account_id: t.account, expires_at: t.expires_at, updated_at: null, last_error: null })));
    }
    if (url.indexOf('/rest/v1/rpc/vault_user_get') > -1) return json([]);
    // tz_ok: قاعدة البيانات عارفة المنطقة دي؟ (AET اسم قديم Intl بيقبله وPostgreSQL لأ)
    if (url.indexOf('/rest/v1/rpc/tz_ok') > -1) return json(body.p_tz !== 'AET');
    // نسخ Snapchat المقفولة (vault_sealed_*): بنحفظ اللي اتبعت (المشفّر) عشان الاختبار يتأكد إنه مش النسخة نفسها
    if (url.indexOf('/rest/v1/rpc/vault_sealed_put') > -1) {
      store.sealed = store.sealed.filter((t) => !(t.user === body.p_user && t.platform === body.p_platform && t.account === body.p_account))
        .concat([{ user: body.p_user, platform: body.p_platform, account: body.p_account, cipher: body.p_cipher, iv: body.p_iv, expires_at: body.p_expires }]);
      return new Response('', { status: 200 });
    }
    if (url.indexOf('/rest/v1/rpc/vault_sealed_delete') > -1) {
      store.sealed = store.sealed.filter((t) => !(t.user === body.p_user && (body.p_platform == null || t.platform === body.p_platform) &&
        (body.p_account == null || t.account === body.p_account)));
      return new Response('', { status: 200 });
    }
    if (url.indexOf('/rest/v1/rpc/vault_sealed_status') > -1) {
      return json(store.sealed.filter((t) => t.user === body.p_user).map((t) => ({ platform: t.platform, account_id: t.account, expires_at: t.expires_at, updated_at: null, last_error: null })));
    }
    if (url.indexOf('/rest/v1/user_digests') > -1) {
      if (method === 'GET') return json(store.digests.filter((d) => d.user_id === u));
      if (method === 'POST') { store.digests = store.digests.filter((d) => d.user_id !== body.user_id).concat([body]); return new Response(null, { status: 201 }); }
      if (method === 'PATCH') { store.digests.forEach((d) => { if (d.user_id === u) Object.assign(d, body); }); return new Response(null, { status: 204 }); }
      if (method === 'DELETE') {
        store.digests = store.digests.filter((d) => d.user_id !== u);
        store.accounts = store.accounts.filter((a) => a.user_id !== u);   // on delete cascade
        return new Response(null, { status: 204 });
      }
    }
    if (url.indexOf('/rest/v1/user_digest_accounts') > -1) {
      const plat = eqv(p, 'platform'), acc = eqv(p, 'account_id'), sid = eqv(p, 'store_id');
      if (method === 'GET') return json(store.accounts.filter((a) => a.user_id === u && (!sid || a.store_id === sid)));
      if (method === 'POST') {
        const had = store.accounts.find((a) => a.user_id === body.user_id && a.platform === body.platform && a.account_id === body.account_id);
        if (!had) store.accounts.push(body);
        else if (String((init!.headers as Record<string, string>).prefer).indexOf('merge-duplicates') > -1) Object.assign(had, body);
        return new Response(null, { status: 201 });
      }
      if (method === 'DELETE') {
        store.accounts = store.accounts.filter((a) => !(a.user_id === u && a.platform === plat && a.account_id === acc));
        return new Response(null, { status: 204 });
      }
    }
    if (url.indexOf('/rest/v1/user_alert_marks') > -1) { store.marks++; return new Response(null, { status: 204 }); }
    // نتايج الحساب المستنية الإرسال (runner.ts digest_outbox) بتتمسح مع خروجه من الملخص
    if (url.indexOf('/rest/v1/digest_outbox') > -1 && method === 'DELETE') { store.outboxCleared.push(eqv(p, 'account_id')); return new Response(null, { status: 204 }); }
    if (url.indexOf('/rest/v1/send_log') > -1) { store.logs.push(body); return new Response(null, { status: 201 }); }
    if (url.indexOf('/rest/v1/ad_accounts') > -1) { const a = eqv(p, 'account_id') as string; return json(store.names[a] ? [{ name: store.names[a] }] : []); }
    if (url.indexOf('/rest/v1/digest_settings') > -1) { const a = eqv(p, 'account_id') as string; return json(store.legacyOwner[a] ? [{ user_id: store.legacyOwner[a] }] : []); }
    // المتاجر وربطها (المرحلة ٤) — قراءة بس، بالفلاتر اللي connect.ts وstores.ts roleIn بيبعتوها
    if (method === 'GET' && url.indexOf('/rest/v1/store_accounts') > -1) {
      const sid = eqv(p, 'store_id'), plat = eqv(p, 'platform'), acc = eqv(p, 'account_id');
      return json(store.storeAccounts.filter((x) => (!sid || x.store_id === sid) && (!plat || x.platform === plat) && (!acc || x.account_id === acc)));
    }
    if (method === 'GET' && url.indexOf('/rest/v1/store_members') > -1) {
      return json(store.members.filter((x) => x.store_id === eqv(p, 'store_id') && x.user_id === eqv(p, 'user_id')).map((x) => ({ role: x.role })));
    }
    if (method === 'GET' && url.indexOf('/rest/v1/store_connections') > -1) {
      const owner = (id: string) => (store.stores.find((s) => s.id === id) || {}).owner_id;
      return json(store.links.filter((x) => x.store_id === eqv(p, 'store_id') && x.platform === eqv(p, 'platform')).map((x) => ({ ...x, stores: { owner_id: owner(x.store_id) } })));
    }
    if (method === 'GET' && url.indexOf('/rest/v1/stores?') > -1) {
      return json(store.stores.filter((s) => s.id === eqv(p, 'id')).map((s) => ({ owner_id: s.owner_id })));
    }
    if (url.indexOf('/rest/v1/value_accounts') > -1) {
      // status=neq.off: اللي المستخدم وقّف قراءته اليومية مبيحتفظش بصلاحية، و«فصل» المنصة بيسيبه واقف
      assertEquals(p.get('status'), 'neq.off');
      const hit = (a: any) => a.user_id === u && a.status !== 'off' && (!eqv(p, 'platform') || a.platform === eqv(p, 'platform'));
      if (method === 'GET') return json(store.valueAccounts.filter(hit));
      if (method === 'DELETE') {
        store.valueAccounts = store.valueAccounts.filter((a) => !hit(a));
        return new Response(null, { status: 204 });
      }
    }
    throw new Error('unexpected fetch ' + method + ' ' + url);
  });
  return store;
}
// «ما حققته» على الخادم (٦ ديسمبر ٢٠٢٦): صلاحية الحساب مشتركة بين الملخص والقراءة اليومية (نفس الصف) — خروج الحساب من الملخص أو إيقاف الملخص
// مبيمسحش صلاحية حساب متابَع، و«فصل» المنصة بيوقف متابعتها وبيمسح صلاحياتها كلها
Deno.test('الملخص و«ما حققته»: الحساب المتابَع يومياً بيحتفظ بصلاحيته لو خرج من الملخص أو الملخص وقف، و«فصل» المنصة بيوقف متابعته وبيمسحها', async () => {
  const U = '33333333-2222-4111-8000-000000000001';
  const store = fakeDigestDb();
  try {
    store.digests.push({ user_id: U, email: 'a@b.co', enabled: true, lang: 'ar', timezone: 'UTC', summary_days: [0], summary_hour: 9 });
    store.accounts.push({ user_id: U, platform: 'meta', account_id: 'act_1' }, { user_id: U, platform: 'meta', account_id: 'act_2' }, { user_id: U, platform: 'meta', account_id: 'act_3' });
    store.tokens.push({ user: U, account: 'act_1' }, { user: U, account: 'act_2' }, { user: U, account: 'act_3' });
    // act_1 متابَع، وact_2 المستخدم وقّف قراءته اليومية (off — صلاحيته زي أي حساب مش متابَع)
    store.valueAccounts.push({ user_id: U, platform: 'meta', account_id: 'act_1', status: 'ok' }, { user_id: U, platform: 'meta', account_id: 'act_2', status: 'off' });
    let r = await handleDigest('digest.remove', { platform: 'meta', accountId: 'act_1' }, null, U);
    assertEquals([r.status, store.tokens.map((t) => t.account).sort()], [200, ['act_1', 'act_2', 'act_3']], 'followed daily: its access stays');
    r = await handleDigest('digest.remove', { platform: 'meta', accountId: 'act_2' }, null, U);
    assertEquals([r.status, store.tokens.map((t) => t.account).sort()], [200, ['act_1', 'act_3']], 'not followed: deleted with it');
    r = await handleDigest('digest.disable', {}, null, U);
    assertEquals([r.status, store.tokens.map((t) => t.account)], [200, ['act_1']], 'the summary stopped: only the followed account keeps its access');
    r = await handleDigest('digest.disconnect', {}, null, U);
    assertEquals([r.status, store.valueAccounts.map((a) => a.account_id + ':' + a.status), store.tokens.length], [200, ['act_2:off'], 0],
      'disconnecting Meta stops the daily reading and deletes every Meta access — what the user stopped stays stopped');
  } finally { restoreDigestEnv(); }
});
Deno.test('الملخص بربط المتجر (المرحلة ٤): عضو بلا صلاحية في المنصة بيشترك لنفسه بعضويته وحساب المتجر والربط — مفيش مفتاح بيتحفظ له، والعضوية بتتأكد كل مرة، والخروج من المتجر بيخرّج الحساب', async () => {
  const OWN = '11111111-2222-3333-4444-555555555555', MEM = '99999999-8888-7777-6666-555555555555', OUT = '55555555-4444-3333-2222-111111111111';
  const ST = '0b0b0b0b-0000-4000-8000-000000000001', ST2 = '0b0b0b0b-0000-4000-8000-000000000002';
  const SNAP = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const store = fakeDigestDb();
  store.stores.push({ id: ST, owner_id: OWN }, { id: ST2, owner_id: OUT });
  store.members.push({ store_id: ST, user_id: MEM, role: 'viewer' });
  store.storeAccounts.push({ store_id: ST, platform: 'snapchat', account_id: SNAP }, { store_id: ST, platform: 'meta', account_id: 'act_1' });
  store.links.push({ store_id: ST, platform: 'snapchat', connected_by: OWN }, { store_id: ST, platform: 'meta', connected_by: OWN });
  const call = async (action: string, body: Record<string, unknown>, user: string | null) => {
    const r = await handleDigest(action, body, null, user);
    return { status: r.status, body: await r.json() };
  };
  const base = { via: 'store', store: ST, platform: 'snapchat', accountId: SNAP, name: 'Snap Shop', timezone: 'Asia/Riyadh' };
  try {
    // الإثبات: عضو في المتجر ده (أي دور)، والحساب حساب المتجر، والمتجر مربوط
    assertEquals((await call('digest.enable', { ...base, store: ST2, email: 'm@x.com', consent: true }, MEM)), { status: 404, body: { error: 'store' } }, 'not a member of that store');
    assertEquals((await call('digest.enable', { ...base, accountId: 'bbbbbbbb-bbbb-4ccc-8ddd-eeeeeeeeeeee', email: 'm@x.com', consent: true }, MEM)), { status: 409, body: { error: 'account' } });
    const snapLink = store.links.splice(0, 1);
    assertEquals((await call('digest.enable', { ...base, email: 'm@x.com', consent: true }, MEM)), { status: 409, body: { error: 'connection' } });
    store.links.unshift(...snapLink);
    assertEquals(store.digests.length, 0, 'nothing saved before a valid proof');
    // التفعيل بربط المتجر: مفيش مفتاح بيتحفظ للعضو، والحساب في الملخص بمتجره
    const en = await call('digest.enable', { ...base, email: 'm@x.com', consent: true, lang: 'ar' }, MEM);
    assertEquals(en.status, 200);
    assertEquals([store.sealed.length, store.tokens.length], [0, 0], 'no platform key stored for the member');
    assertEquals(store.accounts.map((a) => [a.user_id, a.platform, a.account_id, a.store_id, a.name]), [[MEM, 'snapchat', SNAP, ST, 'Snap Shop']]);
    assertEquals(en.body.accounts.map((a: any) => [a.viaStore, a.tokenProblem, a.tokenExpiresAt]), [[true, false, null]], 'read through the store link: no expiry, no problem');
    assertEquals([en.body.tokenExpiresAt, store.digests[0].timezone], [null, 'Asia/Riyadh']);
    // Meta بربط المتجر: الاسم من ad_accounts لو معروف، والتجديد مبيحفظش حاجة
    const add = await call('digest.add', { via: 'store', store: ST, platform: 'meta', accountId: 'act_1', name: 'From the tool' }, MEM);
    assertEquals(add.body.accounts.map((a: any) => [a.platform, a.name, a.viaStore]), [['snapchat', 'Snap Shop', true], ['meta', 'Store one', true]]);
    // التجديد بربط المتجر: مبيحفظش مفتاح، وبيربط الصف بالمتجر واسمه (حساب كان اتضاف بالصلاحية الشخصية واتفتح جوّه المتجر المربوط)
    const metaRow = store.accounts.find((a) => a.platform === 'meta');
    Object.assign(metaRow, { store_id: null, name: null });
    const ref = await call('digest.refresh', { via: 'store', store: ST, platform: 'meta', accountId: 'act_1' }, MEM);
    assertEquals([ref.body.enabled, ref.body.tokenExpiresAt, store.tokens.length, metaRow.store_id, metaRow.name], [true, null, 0, ST, 'Store one']);
    // digest.get: شغّال طول ما الربط شغّال (Meta كمان — من غير ما نسأل Meta عن مفتاح شخصي مش موجود)؛ الربط اتشال = مشكلة
    assertEquals((await call('digest.get', { platform: 'snapchat', accountId: SNAP }, MEM)).body.current.tokenWorks, true);
    assertEquals((await call('digest.get', { accountId: 'act_1' }, MEM)).body.current.tokenWorks, true, 'Meta through the link works');
    // صلاحية شخصية كمان على نفس الحساب: بيتقري بالربط الأول، فمفيش تاريخ انتهاء يتعرض
    store.sealed.push({ user: MEM, platform: 'snapchat', account: SNAP, expires_at: '2026-12-20T00:00:00Z' });
    assertEquals((await call('digest.get', {}, MEM)).body.accounts[0].tokenExpiresAt, null, 'the link comes first — no expiry date shown');
    store.sealed = [];
    store.links = store.links.filter((l) => l.platform !== 'snapchat');
    const g2 = await call('digest.get', { platform: 'snapchat', accountId: SNAP }, MEM);
    assertEquals([g2.body.current.tokenWorks, g2.body.accounts[0].tokenProblem], [false, true], 'link gone = a problem');
    // ربط اللي ربطه مبقاش المالك = كأنه مش موجود (connOf)
    store.links.push({ store_id: ST, platform: 'snapchat', connected_by: OUT });
    assertEquals((await call('digest.get', {}, MEM)).body.accounts[0].viaStore, false, 'a link by someone who is not the owner does not count');
    store.links = store.links.filter((l) => l.connected_by !== OUT).concat([{ store_id: ST, platform: 'snapchat', connected_by: OWN }]);
    assertEquals((await call('digest.get', {}, MEM)).body.accounts.map((a: any) => a.viaStore), [true, true]);
    // «فصل» Snapchat الشخصي: الحساب اللي بيتقري بربط المتجر بيفضل في الملخص — ربط المتجر مش بتاعه يفصله
    const dis = await call('digest.disconnect', { platform: 'snapchat' }, MEM);
    assertEquals([dis.body.removed, store.accounts.filter((a) => a.user_id === MEM).length], [0, 2], 'the store link is not theirs to disconnect');
    // العضو اتشال من المتجر: مبيتقريش بالربط من أول طلب (العضوية بتتأكد كل مرة، مش وقت الاشتراك بس)
    const members = store.members;
    store.members = [];
    assertEquals((await call('digest.get', {}, MEM)).body.accounts.map((a: any) => a.viaStore), [false, false], 'no longer a member: no link');
    store.members = members;
    // التنظيف وقت الإزالة/المغادرة/حذف المتجر (stores.ts): حسابات المتجر بتخرج إلا اللي ليه عليها صلاحية شخصية، وآخر حساب = الملخص بيقف
    store.sealed.push({ user: MEM, platform: 'snapchat', account: SNAP, expires_at: '2027-01-01T00:00:00Z' });
    await dropStoreDigests(ST, [MEM]);
    assertEquals(store.accounts.filter((a) => a.user_id === MEM).map((a) => a.platform), ['snapchat'], 'kept: the member\'s own Snapchat access');
    store.sealed = [];
    const before = store.mails.length;
    await dropStoreDigests(ST, [MEM]);
    assertEquals([store.accounts.filter((a) => a.user_id === MEM).length, store.digests.filter((d) => d.user_id === MEM).length], [0, 0], 'summary stopped');
    assert(store.mails.length === before + 1 && /أوقفنا الملخص/.test(String(store.mails[before].html)), 'the usual stop mail');
    // متجر غلط أو مستخدم غلط: مفيش حاجة بتحصل
    await dropStoreDigests('not-a-store', [MEM]);
    await dropStoreDigests(ST, ['nobody']);
  } finally { restoreDigestEnv(); }
});
Deno.test('الملخص لحساب Google بالصلاحية الشخصية (١٢ ديسمبر ٢٠٢٦ — زي Snapchat): النسخة المقفولة بتتحفظ مشفّرة تاني ومربوطة بصاحبها، والتجديد، والإزالة، و«فصل» Google بيشيل حساباته ونسخها بس', async () => {
  const OWN = '11111111-2222-3333-4444-555555555555', G = '1234567890', G2 = '2345678901', SNAP = 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0';
  const SEALED = 'v2.' + 'G'.repeat(16) + '.' + 'H'.repeat(40);
  const open = { platform: 'google', accountId: G, sealed: SEALED, name: 'G Store\u0007', timezone: 'Asia/Kuwait' };
  const store = fakeDigestDb();
  const call = async (action: string, body: Record<string, unknown>) => {
    const r = await handleDigest(action, body, null, OWN);
    return { status: r.status, body: await r.json() };
  };
  try {
    // من غير النسخة: مفيش إثبات. ورقم Google ١٠ أرقام بالظبط (من غير شرَط)، والنسخة بشكل _seal.js
    assertEquals(await call('digest.enable', { platform: 'google', accountId: G, email: 'o@x.com', consent: true }), { status: 400, body: { error: 'sealed' } });
    assertEquals(await call('digest.enable', { ...open, accountId: '123-456-7890', email: 'o@x.com', consent: true }), { status: 400, body: { error: 'account' } });
    assertEquals(await call('digest.enable', { ...open, sealed: 'not-sealed', email: 'o@x.com', consent: true }), { status: 400, body: { error: 'sealed' } });
    const en = await call('digest.enable', { ...open, email: 'o@x.com', consent: true, lang: 'ar' });
    assertEquals(en.status, 200);
    assertEquals([en.body.settings.timezone, en.body.accounts.map((a: any) => [a.platform, a.accountId, a.name, a.viaStore, a.tokenProblem])],
      ['Asia/Kuwait', [['google', G, 'G Store', false, false]]], 'the account time zone, and the name without control characters');
    assertEquals(store.sealed.map((t) => [t.user, t.platform, t.account]), [[OWN, 'google', G]]);
    assert(store.sealed[0].cipher.indexOf(SEALED) < 0 && store.sealed[0].cipher.indexOf('GGGGGGGG') < 0, 'stored encrypted again, not as sent');
    assertEquals(await unseal(store.sealed[0].cipher, store.sealed[0].iv, sealedAad(OWN, 'google', G)), SEALED);
    await assertRejects(() => unseal(store.sealed[0].cipher, store.sealed[0].iv, sealedAad(OWN, 'snapchat', G)), Error, undefined, 'bound to the platform');
    const days = (Date.parse(store.sealed[0].expires_at) - Date.now()) / 86400000;
    assert(days > 59.9 && days <= 60, 'kept 60 days from now');
    assertEquals((await call('digest.get', { platform: 'google', accountId: G })).body.current, { platform: 'google', accountId: G, included: true, tokenWorks: true });
    // التجديد: ٦٠ يوم من دلوقتي والاسم بيتحدّث
    store.sealed[0].expires_at = new Date(Date.now() + 86400000).toISOString();
    assertEquals((await call('digest.refresh', { ...open, name: 'G Store new' })).body.enabled, true);
    assert(Date.parse(store.sealed[0].expires_at) - Date.now() > 59 * 86400000, 'renewed');
    assertEquals(store.accounts.find((a) => a.account_id === G).name, 'G Store new');
    // حساب Google تاني، وSnapchat وMeta في نفس الملخص. الإزالة: الحساب ونسخته بس
    assertEquals((await call('digest.add', { ...open, accountId: G2, name: 'G Two' })).status, 200);
    assertEquals((await call('digest.add', { platform: 'snapchat', accountId: SNAP, sealed: SEALED, name: 'Snap' })).status, 200);
    assertEquals((await call('digest.add', { token: 'TOKEN_abcdefghijklmnopqrstuvwxyz', accountId: 'act_1' })).status, 200);
    const rm = await call('digest.remove', { platform: 'google', accountId: G2 });
    assertEquals([rm.body.stopped, store.sealed.map((t) => t.platform + ':' + t.account)], [false, ['google:' + G, 'snapchat:' + SNAP]]);
    // «فصل» Google: حسابات Google ونسخها بس — Snapchat وMeta بيفضلوا (قبل كده أي منصة غير Snapchat كانت بتتقري Meta)
    const dc = await call('digest.disconnect', { platform: 'google' });
    assertEquals([dc.body.removed, dc.body.stopped], [1, false]);
    assertEquals([store.accounts.map((a) => a.platform).sort(), store.sealed.map((t) => t.platform), store.tokens.length], [['meta', 'snapchat'], ['snapchat'], 1]);
    // الحد ١٠ لـ Google
    for (let i = 0; i < 10; i++) store.accounts.push({ user_id: OWN, platform: 'google', account_id: '100000000' + i });
    assertEquals(await call('digest.add', { ...open }), { status: 409, body: { error: 'too many' } });
  } finally { restoreDigestEnv(); }
});
Deno.test('الملخص لحساب Google (٤ب): بربط المتجر لحد ما يتشال — من غير نسخة شخصية، والرقم ١٠ أرقام، والحالة «شغّال» بالربط', async () => {
  const OWN = '11111111-2222-3333-4444-555555555555', ST = '0b0b0b0b-0000-4000-8000-0000000000c3', G = '1234567890';
  const store = fakeDigestDb();
  store.stores.push({ id: ST, owner_id: OWN });
  store.storeAccounts.push({ store_id: ST, platform: 'google', account_id: G });
  store.links.push({ store_id: ST, platform: 'google', connected_by: OWN });
  const call = async (action: string, body: Record<string, unknown>, user: string | null) => {
    const r = await handleDigest(action, body, null, user);
    return { status: r.status, body: await r.json() };
  };
  try {
    assertEquals(await call('digest.enable', { via: 'store', store: ST, platform: 'google', accountId: '123', email: 'o@x.com', consent: true }, OWN), { status: 400, body: { error: 'account' } });
    const en = await call('digest.enable', { via: 'store', store: ST, platform: 'google', accountId: G, name: 'G Store', timezone: 'Asia/Riyadh', email: 'o@x.com', consent: true }, OWN);
    assertEquals(en.status, 200);
    assertEquals(en.body.accounts.map((a: any) => [a.platform, a.accountId, a.name, a.viaStore, a.tokenProblem]), [['google', G, 'G Store', true, false]]);
    assertEquals([store.tokens.length, store.sealed.length], [0, 0], 'nothing stored for Google');
    assertEquals((await call('digest.get', { platform: 'google', accountId: G }, OWN)).body.current, { platform: 'google', accountId: G, included: true, tokenWorks: true });
    // الحد ١٠ لـ Google
    for (let i = 0; i < 9; i++) store.accounts.push({ user_id: OWN, platform: 'google', account_id: '100000000' + i });
    store.storeAccounts[0].account_id = '5555555555';
    store.storeAccounts.push({ store_id: ST, platform: 'google', account_id: '5555555555' });
    assertEquals(await call('digest.add', { via: 'store', store: ST, platform: 'google', accountId: '5555555555', name: 'Another' }, OWN), { status: 409, body: { error: 'too many' } });
  } finally { restoreDigestEnv(); }
});
Deno.test('متجر الحساب للملخص (المرحلة ٤): الحساب نفسه في متجرين للمستخدم = أول متجر ربطه شغّال بالترتيب (متجر الصف، وبعدين اللي بيملكه، وبعدين اللي عضو فيه)، ومفيش ربط = الأول بدوره فيه', async () => {
  const U = '99999999-8888-7777-6666-555555555555', OTHER = '55555555-4444-3333-2222-111111111111', NOBODY = '12121212-3434-4565-8787-909090909090';
  const A = '0b0b0b0b-0000-4000-8000-0000000000a1', B = '0b0b0b0b-0000-4000-8000-0000000000b2', X = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee';
  const store = fakeDigestDb();
  try {
    // وكالة عملت متجر لعميلها (A — بتملكه)، والعميل دعاها لمتجره (B — مشاهد فيه)، والحساب نفسه في الاتنين
    store.stores.push({ id: A, owner_id: U }, { id: B, owner_id: OTHER });
    store.members.push({ store_id: B, user_id: U, role: 'viewer' });
    store.storeAccounts.push({ store_id: A, platform: 'snapchat', account_id: X }, { store_id: B, platform: 'snapchat', account_id: X });
    assertEquals(await digestStoreFor(U, 'snapchat', X, null), { store: A, role: 'owner' }, 'no link anywhere: the store they own (for the mail wording)');
    assertEquals(await digestStoreFor(U, 'snapchat', X, B), { store: B, role: 'viewer' }, 'the summary row\'s store first');
    // متجر العميل بس مربوط: بيتقري بربطه — مش «انقطع» لأن متجره هو مش مربوط
    store.links.push({ store_id: B, platform: 'snapchat', connected_by: OTHER });
    assertEquals(await digestStoreFor(U, 'snapchat', X, A), { store: B, role: 'viewer' }, 'a linked store wins over an unlinked one');
    // الاتنين مربوطين: الترتيب
    store.links.push({ store_id: A, platform: 'snapchat', connected_by: U });
    assertEquals(await digestStoreFor(U, 'snapchat', X, null), { store: A, role: 'owner' }, 'both linked: the one they own');
    assertEquals(await digestStoreFor(U, 'snapchat', X, B), { store: B, role: 'viewer' }, 'both linked: the summary row\'s store');
    // مش عضو في أي منهم، أو منصة مبتتربطش، أو حساب فاضي
    assertEquals([await digestStoreFor(NOBODY, 'snapchat', X, A), await digestStoreFor(U, 'tiktok', X, A), await digestStoreFor(U, 'snapchat', '', A)], [null, null, null]);
  } finally { restoreDigestEnv(); }
});
Deno.test('الملخص لكل مستخدم: التفعيل بحساب Meta المفتوح، والإضافة لحد ٥، والإزالة، وكل مستخدم شايف ملخصه هو بس', async () => {
  const A = '11111111-2222-3333-4444-555555555555', B = '99999999-8888-7777-6666-555555555555';
  const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const store = fakeDigestDb();
  const call = async (action: string, body: Record<string, unknown>, user: string | null) => {
    const r = await handleDigest(action, body, null, user);
    return { status: r.status, body: await r.json() };
  };
  try {
    assertEquals((await call('digest.get', {}, A)).body, { settings: null, accounts: [], current: null });
    assertEquals((await call('digest.get', {}, null)).status, 401, 'login required');
    assertEquals((await call('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', lang: 'ar' }, A)).status, 400, 'no consent');
    const en = await call('digest.enable', { token: T, accountId: 'act_1', email: 'A@Store.com', days: [0, 3], hour: 8, lang: 'ar', consent: true }, A);
    assertEquals(en.status, 200);
    assertEquals([en.body.settings.email, en.body.settings.hour, en.body.accounts.map((a: any) => a.accountId)], ['a@store.com', 8, ['act_1']]);
    assertEquals(store.tokens.map((t) => [t.user, t.account]), [[A, 'act_1']], 'the long-lived access is stored for this user and account');
    const confirm = store.mails[store.mails.length - 1];
    assert(confirm && String(confirm.html).indexOf('/stop?u=' + A + '&') > -1, 'the stop link is for this user');
    // إلغاء الاشتراك بنقرة (٦٩): الترويستان برابط الإيقاف نفسه اللي في آخر الرسالة
    const confirmStop = String(confirm.text).split('\n').pop() as string;
    assertEquals(confirmStop.indexOf('https://adscenter.online/stop?u=' + A + '&s='), 0);
    assertEquals(confirm.headers, { 'List-Unsubscribe': '<' + confirmStop + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    assert(String(confirm.html).indexOf('Store one') > -1, 'names the account');
    // مستخدم تاني: ملخصه هو بس (فاضي)، ومبيقدرش يشيل حساب من ملخص الأول
    assertEquals((await call('digest.get', {}, B)).body.settings, null);
    await call('digest.remove', { platform: 'meta', accountId: 'act_1' }, B);
    assertEquals(store.accounts.filter((a) => a.user_id === A).length, 1, 'user B cannot touch user A\'s summary');
    // إضافة حساب تاني، والحساب المفتوح جوه الملخص بيرجع حالته
    const add = await call('digest.add', { token: T, accountId: 'act_2' }, A);
    assertEquals(add.body.accounts.map((a: any) => [a.accountId, a.name]), [['act_1', 'Store one'], ['act_2', 'Store two']]);
    const got = await call('digest.get', { accountId: 'act_2' }, A);
    assertEquals([got.body.current.accountId, got.body.current.included], ['act_2', true]);
    // الحد لكل منصة (٣١ أكتوبر: Meta ٢٠ وSnapchat ١٠): Meta مليانة ← حساب Meta زيادة مرفوض، وحساب Snapchat لسه ينفع
    assertEquals(MAX_PER_PLATFORM, { meta: 20, snapchat: 10, google: 10 });
    for (let i = 3; i <= MAX_PER_PLATFORM.meta; i++) store.accounts.push({ user_id: A, platform: 'meta', account_id: 'act_' + i });
    assertEquals((await call('digest.add', { token: T, accountId: 'act_99' }, A)).body.error, 'too many');
    const snap = await call('digest.add', { platform: 'snapchat', accountId: 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0', sealed: 'v2.' + 'A'.repeat(16) + '.' + 'B'.repeat(40) }, A);
    assertEquals(snap.status, 200, 'another platform has its own limit');
    store.accounts = store.accounts.filter((a) => !(a.user_id === A && (a.platform === 'snapchat' || Number(a.account_id.slice(4)) >= 3)));
    store.sealed = [];
    // التجديد: حساب مش في الملخص = enabled false مع إن المستخدم عنده ملخص
    store.names.act_5 = 'Five';
    assertEquals((await call('digest.refresh', { token: T, accountId: 'act_5' }, A)).body, { ok: true, enabled: false, hasDigest: true });
    assertEquals((await call('digest.refresh', { token: T, accountId: 'act_1' }, A)).body.enabled, true);
    // الإزالة: الحساب وصلاحيته بس، وآخر حساب = الملخص كله بيقف
    const rm = await call('digest.remove', { platform: 'meta', accountId: 'act_2' }, A);
    assertEquals([rm.body.stopped, rm.body.accounts.map((a: any) => a.accountId)], [false, ['act_1']]);
    assert(!store.tokens.some((t) => t.account === 'act_2'), 'its access is deleted');
    const last = await call('digest.remove', { platform: 'meta', accountId: 'act_1' }, A);
    assertEquals([last.body.stopped, store.digests.length, store.tokens.length], [true, 0, 0], 'last account: the summary stops and nothing is kept');
  } finally { restoreDigestEnv(); }
});
Deno.test('رابط الإيقاف: الجديد لكل مستخدم بيوقف ملخصه، والقديم لكل حساب بيشيل الحساب ده من ملخص صاحبه، والتوقيع الغلط مرفوض', async () => {
  const A = '11111111-2222-3333-4444-555555555555';
  const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const store = fakeDigestDb();
  try {
    await handleDigest('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', lang: 'ar', consent: true }, null, A);
    await handleDigest('digest.add', { token: T, accountId: 'act_2' }, null, A);
    const sig = await linkSig('ads-center/stop-link/v1:', 'stop-user:' + A);
    assertEquals((await handleDigest('stop', { u: A, sig: sig.slice(0, -2) + 'xx' }, null)).status, 403, 'bad signature');
    // الرابط القديم (لكل حساب) في رسالة اتبعتت قبل التحديث
    store.legacyOwner.act_2 = A;
    const old = await linkSig('ads-center/stop-link/v1:', 'stop:act_2');
    const r1 = await handleDigest('stop', { account: 'act_2', sig: old }, null);
    assertEquals([r1.status, (await r1.json()).wasEnabled, store.accounts.map((a) => a.account_id)], [200, true, ['act_1']], 'the old link removes only that account');
    const r2 = await handleDigest('stop', { u: A, sig }, null);
    assertEquals([r2.status, (await r2.json()).wasEnabled, store.digests.length, store.tokens.length], [200, true, 0, 0], 'the new link stops the whole summary');
    assertEquals((await handleDigest('stop', { u: A, sig }, null)).status, 200, 'clicking twice is fine');
    const stopLogs = () => store.logs.filter((l) => l.type === 'disabled' && l.status === 'skipped').map((l) => l.error);
    assertEquals(stopLogs(), ['stop link (old)', 'stop link'], 'the log says which link');
    // زرار «إلغاء الاشتراك» في برنامج البريد (Live/cloudflare/worker.js oneClickStop — ٦٩): نفس الإيقاف بنفس التوقيع، والسجل بيقول الطريق
    await handleDigest('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', lang: 'ar', consent: true }, null, A);
    assertEquals((await handleDigest('stop', { u: A, sig: sig.slice(0, -2) + 'xx', via: 'one-click' }, null)).status, 403, 'the same signature check');
    const r3 = await handleDigest('stop', { u: A, sig, via: 'one-click' }, null);
    assertEquals([r3.status, (await r3.json()).wasEnabled, store.digests.length], [200, true, 0]);
    assertEquals(stopLogs(), ['stop link (old)', 'stop link', 'stop link (one-click)']);
  } finally { restoreDigestEnv(); }
});
Deno.test('«فصل» Meta: حسابات Meta بتخرج من ملخص المستخدم وصلاحياتها بتتمسح', async () => {
  const A = '11111111-2222-3333-4444-555555555555';
  const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const store = fakeDigestDb();
  try {
    await handleDigest('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', lang: 'ar', consent: true }, null, A);
    const r = await handleDigest('digest.disconnect', {}, null, A);
    assertEquals([(await r.json()).removed, store.accounts.length, store.tokens.length, store.digests.length], [1, 0, 0, 0]);
  } finally { restoreDigestEnv(); }
});
// التدقيق الشامل ١١ نوفمبر ٢٠٢٦: منطقة زمنية Intl بيقبلها وقاعدة البيانات مبتعرفهاش كانت بتوقّع طابور البريد لكل المستخدمين
Deno.test('الملخص: منطقة زمنية قاعدة البيانات مبتعرفهاش متتحفظش — بيتحط الافتراضي', async () => {
  const A = '11111111-2222-3333-4444-555555555555';
  const SNAP = 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0', SEALED = 'v2.' + 'A'.repeat(16) + '.' + 'B'.repeat(40);
  const store = fakeDigestDb();
  try {
    const r = await handleDigest('digest.enable', { platform: 'snapchat', accountId: SNAP, sealed: SEALED, name: 'S', timezone: 'AET', email: 'a@store.com', consent: true }, null, A);
    assertEquals(r.status, 200);
    assertEquals(store.digests[0].timezone, 'Asia/Riyadh');
  } finally { restoreDigestEnv(); }
});
// التدقيق الشامل ١١ نوفمبر ٢٠٢٦ (OWASP ASVS 2.5.5): صاحب الحساب يعرف لما وجهة رسائله تتغيّر
Deno.test('الملخص: تغيير البريد بيبلّغ العنوان القديم الأول، وبعده تأكيد للعنوان الجديد', async () => {
  const A = '11111111-2222-3333-4444-555555555555', T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const store = fakeDigestDb();
  try {
    assertEquals((await handleDigest('digest.enable', { token: T, accountId: 'act_1', email: 'old@store.com', lang: 'ar', consent: true }, null, A)).status, 200);
    const before = store.mails.length;
    assertEquals((await handleDigest('digest.update', { email: 'new@store.com' }, null, A)).status, 200);
    const sent = store.mails.slice(before);
    assertEquals(sent.map((m: any) => m.to[0]), ['old@store.com', 'new@store.com']);
    assertEquals(sent[0].subject, 'تغيّر بريد الملخص التلقائي');
    assert(String(sent[0].html).indexOf('new@store.com') < 0, 'the new address is not disclosed to the old one');
    // إلغاء الاشتراك بنقرة (٦٩): العنوان القديم خرج من الملخص فمفيش ترويسة إلغاء، وتأكيد الجديد فيه رابط إيقاف فبياخدها
    assertEquals([sent[0].headers, typeof sent[1].headers], [undefined, 'object'], 'one-click headers only where a stop link is');
    // نفس البريد تاني = مفيش رسائل
    const again = store.mails.length;
    assertEquals((await handleDigest('digest.update', { email: 'new@store.com' }, null, A)).status, 200);
    assertEquals(store.mails.length, again);
  } finally { restoreDigestEnv(); }
});
// المرحلة ٢ (٣١ أكتوبر ٢٠٢٦ — «واجعل الملخص لكل المنصات»): حساب Snapchat بنسخته المقفولة من الأداة، مشفّرة تاني عندنا
Deno.test('الملخص بحساب Snapchat: التفعيل والإضافة بالنسخة المقفولة (مشفّرة تاني)، والتجديد، والإزالة، و«فصل» Snapchat بس', async () => {
  const A = '11111111-2222-3333-4444-555555555555';
  const T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const SNAP = 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0', SNAP2 = '0f0e0d0c-0b0a-4908-8706-050403020100';
  const SEALED = 'v2.' + 'A'.repeat(16) + '.' + 'B'.repeat(40);
  const open = { platform: 'snapchat', accountId: SNAP, sealed: SEALED, name: 'Snap store\u0007', timezone: 'Asia/Dubai' };
  const store = fakeDigestDb();
  const call = async (action: string, body: Record<string, unknown>) => {
    const r = await handleDigest(action, body, null, A);
    return { status: r.status, body: await r.json() };
  };
  try {
    // شكل غلط: منصة مش مدعومة، ورقم حساب مش بتاع Snapchat، ونسخة مش بشكل _seal.js
    assertEquals((await call('digest.enable', { ...open, platform: 'google', email: 'a@store.com', consent: true })).status, 400);
    assertEquals((await call('digest.enable', { ...open, accountId: 'act_1', email: 'a@store.com', consent: true })).status, 400);
    assertEquals((await call('digest.enable', { ...open, sealed: 'not-sealed', email: 'a@store.com', consent: true })).status, 400);
    const en = await call('digest.enable', { ...open, email: 'a@store.com', consent: true, lang: 'ar' });
    assertEquals(en.status, 200);
    assertEquals([en.body.settings.timezone, en.body.accounts.map((a: any) => [a.platform, a.accountId, a.name])], ['Asia/Dubai', [['snapchat', SNAP, 'Snap store']]],
      'the account time zone, and the name without control characters');
    assertEquals(store.sealed.length, 1);
    assert(store.sealed[0].cipher.indexOf(SEALED) < 0 && store.sealed[0].cipher.indexOf('AAAAAAAA') < 0, 'stored encrypted again, not as sent');
    const days = (Date.parse(store.sealed[0].expires_at) - Date.now()) / 86400000;
    assert(days > 59.9 && days <= 60, 'kept 60 days from now');
    assert(String(store.mails[store.mails.length - 1].html).indexOf('Snap store') > -1, 'the confirmation names the account');
    // حساب Meta في نفس الملخص، وحساب Snapchat تاني
    assertEquals((await call('digest.add', { token: T, accountId: 'act_1' })).status, 200);
    const add = await call('digest.add', { ...open, accountId: SNAP2, name: 'Second snap' });
    assertEquals(add.body.accounts.map((a: any) => a.platform + ':' + a.name), ['snapchat:Snap store', 'meta:Store one', 'snapchat:Second snap']);
    const got = await call('digest.get', { platform: 'snapchat', accountId: SNAP2 });
    assertEquals([got.body.current.platform, got.body.current.included, got.body.current.tokenWorks], ['snapchat', true, true]);
    // التجديد: نسخة جديدة + ٦٠ يوم من دلوقتي + الاسم بيتحدّث. حساب مش في الملخص = enabled false
    store.sealed[0].expires_at = new Date(Date.now() + 86400000).toISOString();
    const rf = await call('digest.refresh', { ...open, name: 'Snap store new' });
    assertEquals(rf.body.enabled, true);
    assert(Date.parse(store.sealed.find((t) => t.account === SNAP).expires_at) - Date.now() > 59 * 86400000, 'renewed');
    assertEquals(store.accounts.find((a) => a.account_id === SNAP).name, 'Snap store new');
    assertEquals((await call('digest.refresh', { ...open, accountId: '22222222-3333-4444-5555-666666666666' })).body, { ok: true, enabled: false, hasDigest: true });
    // الإزالة: الحساب ونسخته بس
    const rm = await call('digest.remove', { platform: 'snapchat', accountId: SNAP2 });
    assertEquals([rm.body.stopped, store.sealed.map((t) => t.account)], [false, [SNAP]]);
    // «فصل» Snapchat: حسابات Snapchat ونسخها بتخرج، وMeta بتفضل
    const dc = await call('digest.disconnect', { platform: 'snapchat' });
    assertEquals([dc.body.removed, dc.body.stopped, store.sealed.length, store.accounts.map((a) => a.platform)], [1, false, 0, ['meta']]);
    // الإيقاف بيمسح كل حاجة
    await call('digest.add', { ...open });
    await call('digest.disable', {});
    assertEquals([store.digests.length, store.sealed.length, store.tokens.length], [0, 0, 0]);
  } finally { restoreDigestEnv(); }
});

// ---------- الإرسال من الطابور (runner.ts assemble — ٣١ أكتوبر ٢٠٢٦، مراجعة ١ نوفمبر) ----------
// المحرك الحقيقي بيتحمّل من GitHub في المُشغّل — هنا أقل الأسماء اللي رسائل البريد بتستخدمها
function fakeEngine(): () => void {
  const G = globalThis as any, had = { I18N: G.I18N, ar: G.ar, fmtRange: G.fmtRange, DX: G.DX };
  G.I18N = { setLang() {}, t: (k: string) => k, months: () => ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'] };
  G.ar = (n: number) => String(n);
  G.fmtRange = (a: string, b: string) => a + ' – ' + b;
  G.DX = { toText: (c: any, name: string) => name + ': ' + c.title };
  return () => { Object.assign(G, had); };
}
type QRow = Record<string, any>;
// قاعدة بيانات وهمية بنفس فلاتر PostgREST اللي الإرسال بيستخدمها: نتايج الطابور، وحسابات الملخص، وحجز الإرسال (sending_until)
function fakeQueueDb(st: { outbox: QRow[]; accounts: QRow[]; digest: QRow }) {
  const out = { mails: [] as any[], marks: [] as any[], logs: [] as any[] };
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  const q = (url: string) => new URLSearchParams(url.split('?')[1] || '');
  const eqv = (p: URLSearchParams, k: string) => { const v = p.get(k); return v && v.indexOf('eq.') === 0 ? decodeURIComponent(v.slice(3)) : null; };
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (url.indexOf('api.resend.com') > -1) { out.mails.push(body); return json({ id: 'mail-' + out.mails.length }); }
    const p = q(url);
    if (url.indexOf('/rest/v1/digest_outbox') > -1) {
      const kind = eqv(p, 'kind'), period = eqv(p, 'period'), user = eqv(p, 'user_id');
      const pv = p.get('period'), notPeriod = pv && pv.indexOf('neq.') === 0 ? decodeURIComponent(pv.slice(4)) : null;
      const match = (r: QRow) => (!kind || r.kind === kind) && (period == null || r.period === period) && (notPeriod == null || r.period !== notPeriod) &&
        (!user || r.user_id === user);
      if (method === 'GET') return json(st.outbox.filter(match));
      if (method === 'DELETE') { const gone = st.outbox.filter(match); st.outbox = st.outbox.filter((r) => !match(r)); return json(gone); }
    }
    if (url.indexOf('/rest/v1/user_digest_accounts') > -1) {
      if (method === 'GET') return json(st.accounts.filter((a) => a.user_id === eqv(p, 'user_id')));
      if (method === 'PATCH') {
        const need = eqv(p, 'need_summary');
        st.accounts.forEach((a) => { if (a.user_id === eqv(p, 'user_id') && (need == null || a.need_summary === need)) Object.assign(a, body); });
        return new Response(null, { status: 204 });
      }
    }
    if (url.indexOf('/rest/v1/user_digests') > -1 && method === 'PATCH') {
      const pend = eqv(p, 'summary_pending');
      if (pend != null) {   // حجز الإرسال: نفس الفترة، ومفيش تشغيل تاني بيبعتها دلوقتي
        const free = !st.digest.sending_until || Date.parse(st.digest.sending_until) < Date.now();
        if (st.digest.summary_pending !== pend || !free) return json([]);
        Object.assign(st.digest, body);
        return json([st.digest]);
      }
      Object.assign(st.digest, body);
      return new Response(null, { status: 204 });
    }
    if (url.indexOf('/rest/v1/user_alert_marks') > -1) { out.marks.push(...body); return new Response(null, { status: 201 }); }
    if (url.indexOf('/rest/v1/send_log') > -1) { out.logs.push(body); return new Response(null, { status: 201 }); }
    if (url.indexOf('/rest/v1/ad_accounts') > -1) return json(eqv(p, 'account_id') === 'act_2' ? [{ name: 'Meta two' }] : []);
    throw new Error('unexpected fetch ' + method + ' ' + url);
  });
  return out;
}
const QA = '11111111-2222-3333-4444-555555555555', QKEY = '2026-10-28..2026-10-31';
const qUser = (extra: QRow = {}): any => ({ user_id: QA, email: 'a@store.com', lang: 'ar', timezone: 'Asia/Riyadh', summary_days: [0, 3], summary_hour: 9,
  last_summary_until: '2026-10-27', last_monthly: '2026-10', summary_pending: null, summary_pending_at: null, monthly_pending: null, monthly_pending_at: null, ...extra });
const qAcct = (platform: string, id: string, extra: QRow = {}): QRow => ({ user_id: QA, platform, account_id: id, name: platform === 'meta' ? null : 'Snap ' + id,
  checked_at: new Date(Date.now() - 5 * 60000).toISOString(), claimed_until: null, need_summary: null, need_monthly: null, ...extra });
const qUrgent = (platform: string, id: string, name: string): QRow => ({ user_id: QA, platform, account_id: id, kind: 'urgent', period: '', created_at: new Date().toISOString(),
  payload: { platform, account: id, name, fresh: [{ title: 'TITLE-' + name, detail: 'd', advice: 'a', code: 'loss' }], remind: [] },
  marks: [{ kind: 'perf', object_id: 'ad-' + id, first_at: 'x', last_sent_at: 'x', last_seen_at: 'x', times_sent: 1, resolved_at: null, last_code: 'loss' }] });
const qSum = (platform: string, id: string, name: string, tone: string): QRow => ({ user_id: QA, platform, account_id: id, kind: 'summary', period: QKEY,
  created_at: new Date().toISOString(),
  payload: { platform, account: id, name, sum: { composed: { period: 'PERIOD-' + name, title: 'TITLE-' + name, tone, kpis: [], blocks: [], notes: [] }, actions: null }, alerts: null } });
const noEngine = () => Promise.resolve();

Deno.test('الطابور — العاجل: رسالة واحدة بحسابات المستخدم، والبصمات بعد الإرسال بس، ومبيتبعتش وحساب لسه بيتفحص', async () => {
  const restoreEngine = fakeEngine();
  try {
    // حساب لسه محجوز (بيتفحص دلوقتي): العاجل بيستناه
    const st = { outbox: [qUrgent('meta', 'act_1', 'Meta one'), qUrgent('snapchat', 'S1', 'Snap S1')],
      accounts: [qAcct('meta', 'act_1'), qAcct('snapchat', 'S1'), qAcct('snapchat', 'S2', { claimed_until: new Date(Date.now() + 60000).toISOString() })], digest: {} };
    let out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), { 'urgent-waiting': 1 });
    assertEquals([out.mails.length, st.outbox.length], [0, 2], 'nothing sent, nothing lost');
    restoreFetch();
    // الفحص خلص: رسالة واحدة فيها الحسابين، والبصمات المستنية اتحفظت بمنصة كل حساب، والطابور فضي
    st.accounts[2].claimed_until = null;
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), { 'urgent-sent': 1 });
    assertEquals(out.mails.length, 1);
    const m = out.mails[0];
    assertEquals(m.subject, 'عاجل: أمران يحتاجان تدخّلك — في حسابين');
    // الصياغة اللي وافق عليها صاحب المنتج ١٣ نوفمبر ٢٠٢٦ (القديمة كانت بتنفي وبعدين توعد بتذكير)
    assert(String(m.text).indexOf('ما توصلك رسالة ثانية عن هذا التنبيه لوحده إلا تذكير واحد إذا استمر يومين') > -1, 'the approved wording');
    // إلغاء الاشتراك بنقرة (٦٩): الترويستان برابط الإيقاف نفسه اللي في آخر الرسالة
    const stopLine = String(m.text).split('\n').pop() as string;
    assertEquals(stopLine.indexOf('https://adscenter.online/stop?u=' + QA + '&s='), 0);
    assertEquals(m.headers, { 'List-Unsubscribe': '<' + stopLine + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' });
    assert(String(m.html).indexOf('TITLE-Meta one') > -1 && String(m.html).indexOf('TITLE-Snap S1') > -1, 'both accounts in one email');
    assert(String(m.html).indexOf('snapchat=S1') > -1 && String(m.html).indexOf('meta=act_1') > -1, 'each account links to its own page');
    // التدقيق الشامل ١١ نوفمبر ٢٠٢٦: النسخة النصية كانت بتقول «Ads Center» من غير أي عنوان
    assert(String(m.text).indexOf('Ads Center (https://adscenter.online/app?meta=act_1&view=alerts)') > -1, 'the plain-text part carries the tool link: ' + String(m.text).slice(0, 600));
    assertEquals(out.marks.map((r: any) => r.platform + ':' + r.account_id), ['meta:act_1', 'snapchat:S1']);
    assertEquals(st.outbox.length, 0);
    restoreFetch();
    // تشغيل تاني بعدها: مفيش حاجة تتبعت تاني
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), {});
    assertEquals(out.mails.length, 0);
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});

// مراجعة ٨ نوفمبر ٢٠٢٦ (صاحب المنتج: «ليست كل التنبيهات العاجلة تصل للايميل»): أي رسالة عاجلة بتقول كل العاجل اللي لسه قائم في كل
// الحسابات (زي صفحة التنبيهات)، والقائم لوحده (ctx) مبيبعتش رسالة ولا بيستنى الإرسال، والقديم منه (فحص وقف) متقريش
Deno.test('الطابور — العاجل: الرسالة بتقول العاجل القائم في باقي الحسابات، والسياق لوحده مبيبعتش، والقديم منه متقريش', async () => {
  const restoreEngine = fakeEngine();
  try {
    const ctx = (platform: string, id: string, name: string, minsAgo: number, items: any[]): QRow => ({ user_id: QA, platform, account_id: id, kind: 'urgent', period: 'ctx',
      created_at: new Date(Date.now() - minsAgo * 60000).toISOString(), payload: { platform, account: id, name, fresh: [], remind: [], ongoing: items } });
    const item = (title: string, name: string, first: string) => ({ title, name, first_at: first });
    // سياق بس (مفيش جديد في أي حساب): مفيش رسالة، ومفيش «مستني إرسال»، والصف بيفضل
    const st = { outbox: [ctx('snapchat', 'S1', 'Snap S1', 10, [item('OLD-WASTE', 'Ad w', '2026-10-31T16:10:16Z')])],
      accounts: [qAcct('meta', 'act_1'), qAcct('snapchat', 'S1')], digest: {} };
    let out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), {}, 'context alone is not a message');
    assertEquals([out.mails.length, st.outbox.length], [0, 1], 'nothing sent, the context row stays');
    restoreFetch();
    // جديد في Meta، وفي Meta نفسها قائم قديم، وفي Snapchat قائم (سياق حديث) وسياق تاني قديم من حساب وقف فحصه
    const fresh = qUrgent('meta', 'act_1', 'Meta one');
    fresh.payload.ongoing = [item('OLD-COST', 'Ad c', '2026-11-03T04:00:46Z')];
    st.outbox.push(fresh, ctx('snapchat', 'S2', 'Snap S2', 200, [item('STALE', 'Ad s', '2026-11-01T04:00:00Z')]));
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), { 'urgent-sent': 1 });
    const html = String(out.mails[0].html);
    assertEquals(out.mails[0].subject, 'عاجل: TITLE-Meta one — Meta one', 'the subject is about the new alert only');
    assert(html.indexOf('TITLE-Meta one') > -1, 'the new alert in full');
    assert(html.indexOf('وتنبيهات عاجلة ثانية ما زالت قائمة من فترة:') > -1, 'a still-ongoing section');
    assert(html.indexOf('OLD-COST') > -1 && html.indexOf('OLD-WASTE') > -1, 'ongoing alerts of this account and of the other account');
    assert(html.indexOf('Snap S1') > -1, 'the other account is named');
    assert(html.indexOf('STALE') < 0, 'a context older than 2 hours is not read (its account stopped being checked)');
    assert(html.indexOf('OLD-COST') < html.indexOf('OLD-WASTE'), 'accounts in their order: the one with the new alert first');
    assertEquals(st.outbox.filter((r) => r.period === 'ctx').length, 0, 'context rows go with the message (privacy policy: deleted once sent; the next check rewrites them)');
    assertEquals(st.outbox.filter((r) => r.period === '').length, 0, 'the message rows are gone');
    restoreFetch();
    // حساب فيه ١٣ عاجل قائم: أول ١٠ (الأقدم) وسطر بعدد الباقي
    const lots = qUrgent('meta', 'act_1', 'Meta one');
    lots.payload.ongoing = Array.from({ length: 13 }, (_, i) => item('LOT-' + String(i).padStart(2, '0'), 'Ad', '2026-11-' + String(1 + i).padStart(2, '0') + 'T00:00:00Z'));
    st.outbox = [lots];
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), { 'urgent-sent': 1 });
    const h2 = String(out.mails[0].html);
    assert(h2.indexOf('LOT-00') > -1 && h2.indexOf('LOT-09') > -1 && h2.indexOf('LOT-10') < 0, 'the 10 oldest');
    assert(h2.indexOf('و3 تنبيهات أخرى') > -1, 'and the count of the rest: ' + h2.slice(h2.indexOf('LOT-09'), h2.indexOf('LOT-09') + 400));
    // (١١٨) الباقي ١ و٢ بالكلمة والمعدود الصح — كانت «و1 تنبيه آخر» و«و2 تنبيهات أخرى»
    for (const [n, want] of [[11, 'وتنبيه آخر — كلها في Ads Center.'], [12, 'وتنبيهان آخران — كلها في Ads Center.']] as [number, string][]) {
      lots.payload.ongoing = Array.from({ length: n }, (_, i) => item('LOT-' + String(i).padStart(2, '0'), 'Ad', '2026-11-' + String(1 + i).padStart(2, '0') + 'T00:00:00Z'));
      st.outbox = [lots];
      out = fakeQueueDb(st);
      assertEquals(await assemble([qUser()], noEngine, { stop: {}, us: {} }), { 'urgent-sent': 1 });
      const hn = String(out.mails[0].html);
      assert(hn.indexOf(want) > -1, n + ' ongoing: «' + want + '» in ' + hn.slice(hn.indexOf('LOT-09'), hn.indexOf('LOT-09') + 300));
    }
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});
// صياغة صاحب المنتج ١٣ نوفمبر ٢٠٢٦: عنوان التذكير (بعد يومين) وتاريخ أول إبلاغ في المربع، وبعده القائم («أخرى» — مجموعة منفصلة) — باللغتين
Deno.test('الطابور — التذكير: «تذكير — ما زال قائماً بعد يومين من إبلاغك به» بتاريخ أول إبلاغ، وبعده «وتنبيهات عاجلة أخرى ما زالت قائمة منذ فترة» (باللغتين)', async () => {
  const restoreEngine = fakeEngine();
  try {
    const want = {
      ar: { subject: 'تذكير: «REMIND-T» ما زال قائم — Meta one', remind: 'تذكير — ما زال قائم بعد يومين من تنبيهنا لك:', first: 'نبّهناك عليه أول مرة يوم 10 نوفمبر.',
        still: 'وتنبيهات عاجلة ثانية ما زالت قائمة من فترة:' },
      en: { subject: 'Reminder: REMIND-T is still ongoing — Meta one', remind: 'Reminder — still ongoing two days after we alerted you:', first: 'We first alerted you on ',
        still: 'Other urgent alerts that have been ongoing for a while:' }
    };
    for (const lang of ['ar', 'en'] as const) {
      const rem = qUrgent('meta', 'act_1', 'Meta one');
      rem.payload.fresh = [];
      rem.payload.remind = [{ a: { title: 'REMIND-T', detail: 'd', advice: 'a', code: 'loss' },
        m: { kind: 'perf', object_id: 'ad-act_1', first_at: '2026-11-10T09:00:00Z', last_sent_at: '2026-11-10T09:00:00Z', last_seen_at: 'x', times_sent: 1, resolved_at: null, last_code: 'loss' } }];
      rem.payload.ongoing = [{ title: 'OLD-COST', name: 'Ad c', first_at: '2026-11-03T04:00:46Z' }];
      const out = fakeQueueDb({ outbox: [rem], accounts: [qAcct('meta', 'act_1')], digest: {} });
      assertEquals(await assemble([qUser({ lang })], noEngine, { stop: {}, us: {} }), { 'urgent-reminded': 1 }, lang);
      const w = want[lang], m = out.mails[0], html = String(m.html);
      assertEquals(m.subject, w.subject);
      // بالترتيب، وكل واحد بعد اللي قبله (عنوان التنبيه نفسه موجود كمان في رأس الرسالة فوق)
      let pos = -1;
      for (const x of [w.remind, 'REMIND-T', w.first, w.still, 'OLD-COST']) {
        const i = html.indexOf(x, pos + 1);
        assert(i > pos, lang + ': missing or out of order: ' + x);
        pos = i;
      }
      restoreFetch();
    }
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});
Deno.test('الملخص: كل تنبيه عاجل لسه قائم بيظهر (الأقدم أول)، والقطع على اللي حُلّ بس — بعدده', () => {
  const mk = (id: string, first: string, resolved: string | null) => ({ kind: 'perf', object_id: id, first_at: first, last_sent_at: first, last_seen_at: first,
    times_sent: 2, resolved_at: resolved, last_code: 'loss' });
  // حساب Snapchat حقيقي ٨ نوفمبر: ١١ بصمة، ٨ قائمة و٣ اتحلّت، و٦ منهم بنفس اللحظة عند حد القطع
  const T = '2026-10-31T16:10:16.107Z';
  const list = [mk('o1', '2026-11-08T04:52:18Z', null), mk('o2', '2026-11-06T04:00:19Z', null), mk('o3', '2026-11-06T04:00:19Z', null),
    mk('o4', '2026-11-02T04:00:16Z', null), mk('o5', '2026-11-02T04:00:16Z', null), mk('o6', T, null), mk('o7', T, null), mk('o8', T, null),
    mk('r1', T, '2026-11-05T14:24:18Z'), mk('r2', T, '2026-11-04T09:12:18Z'), mk('r3', T, '2026-11-04T08:20:19Z')];
  for (const order of [list, list.slice().reverse()]) {
    const p = statusPick(order);
    assertEquals(p.pick.filter((m) => !m.resolved_at).length, 8, 'every ongoing alert, whatever the input order');
    assertEquals([p.pick.length, p.more], [8, 3], 'the resolved ones are the ones cut, and counted');
    assertEquals(p.pick.map((m) => m.object_id).slice(0, 3), ['o6', 'o7', 'o8'], 'the longest-standing first');
  }
  // مكان باقي: أحدث اللي اتحلّ يكمّل
  const few = statusPick([mk('o1', T, null), mk('r1', T, '2026-11-05T14:24:18Z'), mk('r2', T, '2026-11-04T09:12:18Z')]);
  assertEquals([few.pick.map((m) => m.object_id), few.more], [['o1', 'r1', 'r2'], 0]);
  // أكتر من ٨ قائمين: كلهم يظهروا (مفيش قطع على القائم أبداً)
  const many = Array.from({ length: 11 }, (_, i) => mk('o' + i, '2026-11-0' + (1 + (i % 7)) + 'T00:00:00Z', null));
  assertEquals(statusPick(many).pick.length, 11);
  // ترتيب القائم في رسالة العاجل: الحساب بحسابه، والأقدم أول
  const sec = (name: string, items: any[]) => ({ platform: 'meta', account: name, name, fresh: [], remind: [], ongoing: items });
  const all = ongoingAll([sec('A', [{ title: 'n', name: '', first_at: '2026-11-07' }, { title: 'o', name: '', first_at: '2026-11-01' }])], [sec('B', [{ title: 'b', name: '', first_at: '2026-11-03' }]), sec('C', [])]);
  assertEquals(all.map((s) => s.name + ':' + s.items.map((x) => x.title).join('')), ['A:on', 'B:b'], 'oldest first, empty accounts left out');
});
Deno.test('الطابور — الملخص: بيستنى أقسام كل الحسابات، وبيتبعت مرة واحدة، وبعد ٣ ساعات بالموجود وأسماء اللي متقريتش', async () => {
  const restoreEngine = fakeEngine();
  try {
    const at = new Date(Date.now() - 10 * 60000).toISOString();
    const st = { outbox: [qSum('snapchat', 'S1', 'Snap S1', 'good')],
      accounts: [qAcct('meta', 'act_2', { need_summary: QKEY }), qAcct('snapchat', 'S1')],
      digest: { summary_pending: QKEY, summary_pending_at: at, sending_until: null } as QRow };
    let out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: at })], noEngine, { stop: {}, us: {} }), { 'summary-waiting': 1 });
    assertEquals(out.mails.length, 0, 'waits for the Meta section');
    restoreFetch();
    // تشغيل تاني بيبعتها دلوقتي (sending_until): التشغيل ده مبيبعتش نفس الملخص
    const late = new Date(Date.now() - 4 * 3600000).toISOString();
    st.digest.summary_pending_at = late;
    st.digest.sending_until = new Date(Date.now() + 60000).toISOString();
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: late })], noEngine, { stop: {}, us: {} }), {});
    assertEquals(out.mails.length, 0, 'never twice');
    restoreFetch();
    // بعد ٣ ساعات: بالموجود، وحساب Meta اللي متقريش باسمه
    st.digest.sending_until = null;
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: late })], noEngine, { stop: {}, us: {} }), { summary: 1 });
    assertEquals(out.mails.length, 1);
    assert(String(out.mails[0].html).indexOf('PERIOD-Snap S1') > -1, 'the Snapchat section');
    assert(String(out.mails[0].html).indexOf('Meta two') > -1, 'the unread Meta account is named, not silently dropped');
    assertEquals([st.digest.summary_pending, st.digest.last_summary_until, st.digest.sending_until, st.outbox.length, st.accounts[0].need_summary],
      [null, '2026-10-31', null, 0, null], 'closed: next window starts after it, contents deleted');
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});

// التدقيق الشامل ١١ نوفمبر ٢٠٢٦: الفترة كانت بتتسجّل «اتبعتت» بعد ٣ ساعات من غير أي رسالة لو ولا حساب اتقرا (عطل مؤقت، أو أول تشغيل
// بعد انقطاع أطول من ٣ ساعات)، فأيامها مبتظهرش في أي ملخص بعد كده
Deno.test('الطابور — الملخص: من غير أي قسم مقروء بيستنى ومبيتقفلش بصمت، وبعد ٢٤ ساعة بيتقفل من غير ما يتسجّل إنه اتبعت', async () => {
  const restoreEngine = fakeEngine();
  try {
    const late = new Date(Date.now() - 4 * 3600000).toISOString();
    const st = { outbox: [] as QRow[], accounts: [qAcct('meta', 'act_2', { need_summary: QKEY })],
      digest: { summary_pending: QKEY, summary_pending_at: late, sending_until: null, last_summary_until: '2026-10-27' } as QRow };
    let out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: late })], noEngine, { stop: {}, us: {} }), { 'summary-waiting': 1 });
    assertEquals([out.mails.length, st.digest.summary_pending, st.digest.last_summary_until, st.accounts[0].need_summary], [0, QKEY, '2026-10-27', QKEY],
      'after 3 hours with nothing read: still waiting, nothing closed');
    restoreFetch();
    // حساب وصوله ضاع (قسم «لم نستطع قراءة أرقامه») مش قسم مقروء: لسه بيستنى الحساب التاني
    st.outbox = [{ user_id: QA, platform: 'snapchat', account_id: 'S9', kind: 'summary', period: QKEY, created_at: late, payload: { missing: true, name: 'Lost' } }];
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: late })], noEngine, { stop: {}, us: {} }), { 'summary-waiting': 1 });
    assertEquals(out.mails.length, 0);
    restoreFetch();
    // بعد ٢٤ ساعة: الفترة بتتقفل من غير رسالة ومن غير ما آخر ملخص يتحرّك — الملخص الجاي بيغطي أيامها
    const dead = new Date(Date.now() - 25 * 3600000).toISOString();
    st.outbox = [];
    st.digest.summary_pending_at = dead;
    out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: dead })], noEngine, { stop: {}, us: {} }), { 'summary-dropped': 1 });
    assertEquals([out.mails.length, st.digest.summary_pending, st.digest.last_summary_until, st.digest.sending_until, st.accounts[0].need_summary],
      [0, null, '2026-10-27', null, null], 'closed without marking the days as sent');
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});
// التدقيق الشامل ١١ نوفمبر ٢٠٢٦: «تعديل كبير» كان بيضيع لو فحص الساعة فشل مؤقتاً — الفحص الجاي كان بيبدأ من وقت الفحص الفاشل
Deno.test('سجل التعديلات بيتقري من آخر قراءة ناجحة ليه، مش من آخر فحص', () => {
  const now = Date.parse('2026-11-11T12:00:00Z'), iso = (h: number) => new Date(now - h * 3600000).toISOString();
  // فحص من ساعة فشل (checked_at اتحرّك)، وآخر قراءة ناجحة للسجل من ساعتين: التعديلات من ساعتين
  assertEquals(editsSince({ edits_at: iso(2), checked_at: iso(1) }, now), now - 2 * 3600000);
  // من غير علامة (حساب من قبل التحديث): آخر فحص زي الأول
  assertEquals(editsSince({ edits_at: null, checked_at: iso(1) }, now), now - 3600000);
  assertEquals(editsSince({ checked_at: iso(1) }, now), now - 3600000);
  // أول فحص خالص: آخر ساعتين
  assertEquals(editsSince({ edits_at: null, checked_at: null }, now), now - 2 * 3600000);
  // انقطاع طويل: ٢٤ ساعة لورا بالكتير
  assertEquals(editsSince({ edits_at: iso(72), checked_at: iso(1) }, now), now - 24 * 3600000);
});
// التدقيق الشامل ١١ نوفمبر ٢٠٢٦ (OWASP SSRF Prevention Cheat Sheet): التحويل كان بيتتبع تلقائياً من غير مراجعة العنوان الجديد
Deno.test('فحص الروابط: التحويلات بتتتبع قفزة قفزة، والتحويل لعنوان IP أو اسم داخلي مبيتفتحش', async () => {
  const seen: string[] = [];
  stubFetch((url, init) => {
    seen.push(url);
    assertEquals((init as RequestInit).redirect, 'manual');
    if (url === 'https://shop.example/a') return new Response(null, { status: 302, headers: { location: 'http://169.254.169.254/latest/meta-data' } });
    if (url === 'https://shop.example/b') return new Response(null, { status: 301, headers: { location: '/gone' } });
    if (url === 'https://shop.example/gone') return new Response('x', { status: 404 });
    if (url === 'https://shop.example/c') return new Response(null, { status: 302, headers: { location: 'https://localhost/admin' } });
    if (url === 'https://shop.example/loop') return new Response(null, { status: 302, headers: { location: 'https://shop.example/loop' } });
    return new Response('ok', { status: 200 });
  });
  try {
    assertEquals(await probe('https://shop.example/a'), { status: 302, blocked: true }, 'a redirect to an IP address is not followed');
    assertEquals(seen.filter((u) => u.indexOf('169.254') > -1).length, 0);
    assertEquals(await probe('https://shop.example/b'), { status: 404, blocked: false }, 'a relative redirect is followed to its end');
    assertEquals(await probe('https://shop.example/c'), { status: 302, blocked: true }, 'nor to an internal name');
    assertEquals(seen.filter((u) => u.indexOf('localhost') > -1).length, 0);
    assertEquals(await probe('https://shop.example/ok'), { status: 200, blocked: false });
    const before = seen.length;
    assertEquals(await probe('https://shop.example/loop'), { status: 0, blocked: false }, 'an endless redirect = no answer');
    assert(seen.length - before === 21, 'as many hops as fetch itself followed (20), then it gives up: ' + (seen.length - before));
  } finally { restoreFetch(); }
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٩): الاسم كان بيتفحص بالنص بس — «localhost.» (النقطة في الآخر) و«foo.internal.» كانوا بيعدّوا، والأسماء اللي
// بتتحلّ لعنوان داخلي («127.0.0.1.nip.io» و«localtest.me») كمان. دلوقتي النقطة بتتشال قبل الفحص، والعنوان بيتصنّف بسجلات IANA (RFC 6890)
Deno.test('فحص الروابط: النقطة في آخر الاسم، وتصنيف العناوين بسجلات IANA — الخاص والمحجوز وIPv4 جوه IPv6 والصيغ الغلط', () => {
  const ok = (s: string) => linkAllowed(new URL(s));
  assertEquals(['http://localhost./', 'http://LOCALHOST./x', 'http://foo.internal./', 'http://%6c%6f%63%61%6c%68%6f%73%74./', 'http://shop.local../'].map(ok),
    [false, false, false, false, false], 'a trailing dot');
  assertEquals(['https://shop.example/a', 'https://shop.example./a'].map(ok), [true, true], 'a normal shop, with or without the trailing dot');
  const inside = [
    '0.0.0.0', '10.1.2.3', '100.64.0.1', '100.127.255.255', '127.0.0.1', '169.254.169.254', '172.16.0.1', '172.31.255.255', '192.0.0.8', '192.0.2.1',
    '192.168.1.1', '198.18.0.1', '198.19.255.255', '198.51.100.7', '203.0.113.9', '224.0.0.1', '240.0.0.1', '255.255.255.255',
    '::', '::1', '::7f00:1', '1::', '1:2:3:4:5:6:7::', 'fc00::1', 'fd00:ec2::254', 'FE80::1', 'febf::1', 'fec0::1', 'ff02::1', '100::1', '5f00::1',
    '2001:db8::1', '2001:0:4136:e378:8000:63bf:3fff:fdd2', '2001:2::1', '3fff::1', '3fff:fff::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '::ffff:a9fe:a9fe', '0:0:0:0:0:ffff:10.0.0.1', '::ffff:0:7f00:1',
    '64:ff9b::7f00:1', '64:ff9b::169.254.169.254', '64:ff9b:1::1', '2002:7f00:1::1', '2002:a00:1::',
    // ترتيب البايتات في الـ IPv4 المتشال: عناوين مش متماثلة (10.1.1.1 بالمقلوب 1.10.1.1 عام، و192.0.2.1 بالمقلوب 192.0.1.2 عام)
    '::ffff:10.1.1.1', '::ffff:a01:101', '::ffff:192.0.2.1', '::ffff:c000:201', '64:ff9b::a01:101', '64:ff9b::c000:201', '2002:a01:101::', '2002:c000:201::',
    'fe80::1%eth0', '1.2.3.256', '1.2.3', 'not-an-ip', '', ':::', '1::2::3', '2001:4860:4860:0:0:0:0:8888::', '2001:4860:4860:0:0:0:0:8888::::',
    '1:2:3:4:5:6:7:8:9', '::ffff:1.2.3.256', '2001:4860:4860::88888'];
  assertEquals(inside.filter((ip) => !privateAddr(ip)), [], 'not public');
  const outside = ['8.8.8.8', '1.1.1.1', '93.184.216.34', '100.63.255.255', '100.128.0.1', '172.15.255.255', '172.32.0.1', '192.0.1.1', '192.0.3.1',
    '192.169.0.1', '198.17.255.255', '198.20.0.1', '198.51.101.1', '203.0.114.1', '223.255.255.255', '2606:4700::1111', '2A03:2880:F12F:83:FACE:B00C::25DE',
    '2001:4860:4860::8888', '2001:4860:4860:0:0:0:0:8888', '2000::1', '2001:3::1', '2001:2:1::1', '3fff:1000::1', '::ffff:8.8.8.8', '::ffff:808:808',
    '64:ff9b::808:808', '64:ff9b::8.8.8.8', '2002:808:808::1'];
  assertEquals(outside.filter(privateAddr), [], 'public');
});
// (١١٩) DNS قبل كل طلب وكل تحويل (OWASP SSRF)، ولو DNS مش متاح بنكمّل بالاسم زي الأول (عطل DNS ميبقاش «كل الروابط معطّلة» في البريد)
// ونكتبه في السجل مرة، وDNS المعلّق بيتقفل بمهلة الفحص نفسها
Deno.test('فحص الروابط: DNS قبل كل طلب وكل تحويل، وDNS مش متاح = بالاسم زي الأول ومرة في السجل، وDNS المعلّق بيتقفل بالمهلة', async () => {
  const notFound = () => Object.assign(new Error('no records'), { name: 'NotFound' });
  const DNS: Record<string, string[]> = { 'shop.example': ['93.184.216.34', '2606:4700::1111'], '127.0.0.1.nip.io': ['127.0.0.1'], 'localtest.me': ['127.0.0.1', '::1'],
    'evil.example': ['10.0.0.5'], 'v6only.example': ['fd00::1'], 'mapped.example': ['93.184.216.34', '::ffff:169.254.169.254'] };
  const asked: string[] = [], fetched: string[] = [], errs: string[] = [];
  const realError = console.error, realTimeout = AbortSignal.timeout;
  console.error = (...a: unknown[]) => { errs.push(a.map(String).join(' ')); };
  setResolverForTests((h, type) => {
    asked.push(h + '/' + type);
    const a = (DNS[h] || []).filter((x) => (type === 'A') === (x.indexOf(':') < 0));
    return a.length ? Promise.resolve(a) : Promise.reject(notFound());
  });
  stubFetch((url) => {
    fetched.push(url);
    if (url === 'https://shop.example/hop') return new Response(null, { status: 302, headers: { location: 'https://evil.example/x' } });
    return new Response('ok', { status: 200 });
  });
  try {
    for (const u of ['http://127.0.0.1.nip.io/', 'https://localtest.me/', 'https://v6only.example/', 'https://mapped.example/']) {
      assertEquals(await probe(u), { status: 0, blocked: true }, u);
    }
    assertEquals(fetched, [], 'none of them is ever requested');
    assertEquals(await probe('https://shop.example./a'), { status: 200, blocked: false }, 'a public shop is checked (trailing dot too)');
    assertEquals(asked.slice(-2).sort(), ['shop.example/A', 'shop.example/AAAA'], 'both record types, for the name without the dot');
    assertEquals(await probe('https://shop.example/hop'), { status: 0, blocked: true }, 'a redirect to a name that resolves inside is not followed');
    assertEquals(fetched, ['https://shop.example./a', 'https://shop.example/hop'], 'evil.example never requested');
    assertEquals(await probe('https://gone.example/'), { status: 200, blocked: false }, 'no records at all (NotFound): fetch decides, as before');
    assertEquals(errs, [], 'NotFound is normal, nothing logged');
    // DNS مش متاح (صلاحية، أو DNS واقع): بالاسم لوحده زي الأول، ومرة واحدة في السجل مهما اتكرر
    setResolverForTests(() => Promise.reject(Object.assign(new Error('denied'), { name: 'PermissionDenied' })));
    fetched.length = 0;
    assertEquals(await probe('https://shop.example/a'), { status: 200, blocked: false });
    assertEquals(await probe('https://shop.example/b'), { status: 200, blocked: false });
    assertEquals(fetched, ['https://shop.example/a', 'https://shop.example/b'], 'DNS unavailable: checked by the name alone, as before');
    assertEquals(errs.length, 1, 'logged once: ' + errs.join(' | '));
    assert(errs[0].indexOf('link check: dns unavailable') === 0 && errs[0].indexOf('PermissionDenied') > -1, errs[0]);
    // وكل resolver جديد بيبدأ من غير «اتكتب قبل كده» (اختبار ورا التاني ميخبّيش السطر)
    setResolverForTests(() => Promise.reject(Object.assign(new Error('timed out'), { name: 'TimedOut' })));
    assertEquals(await probe('https://shop.example/c'), { status: 200, blocked: false });
    assertEquals(errs.length, 2, 'logged again after a new resolver: ' + errs.join(' | '));
    assert(errs[1].indexOf('TimedOut') > -1, errs[1]);
    // DNS معلّق: مهلة الفحص بتقفله هو كمان (الحقيقية ٨ ثواني — هنا ٣٠ ملّي)، من غير طلب ولا سطر في السجل
    setResolverForTests(() => new Promise<string[]>(() => {}));
    (AbortSignal as any).timeout = (_ms: number) => realTimeout.call(AbortSignal, 30);
    fetched.length = 0;
    errs.length = 0;
    let timer = 0;
    const res = await Promise.race([probe('https://slow.example/'), new Promise((r) => { timer = setTimeout(() => r('hung'), 2000); })]);
    clearTimeout(timer);
    assertEquals(res, { status: 0, blocked: false }, 'a hung DNS ends with the check timeout = no answer');
    assertEquals([fetched, errs], [[], []]);
    // والمهلة لو خلصت في نص سلسلة تحويلات: القفزة اللي بعدها مبتستناش DNS معلّق (resolver مبيحترمش الإشارة)
    setResolverForTests((h) => (h === 'late.example' ? new Promise<string[]>(() => {}) : Promise.reject(notFound())));
    stubFetch((url) => {
      fetched.push(url);
      return url === 'https://first.example/'
        ? new Promise<Response>((r) => setTimeout(() => r(new Response(null, { status: 301, headers: { location: 'https://late.example/' } })), 60))
        : new Response('ok', { status: 200 });
    });
    const res2 = await Promise.race([probe('https://first.example/'), new Promise((r) => { timer = setTimeout(() => r('hung'), 2000); })]);
    clearTimeout(timer);
    assertEquals(res2, { status: 0, blocked: false }, 'the deadline passed mid-chain = no answer, without waiting on DNS');
    assertEquals([fetched, errs], [['https://first.example/'], []]);
  } finally {
    setResolverForTests(null);
    restoreFetch();
    console.error = realError;
    (AbortSignal as any).timeout = realTimeout;
  }
});

Deno.test('الطابور — ملخص بحسابات كتير: سطر لكل حساب بحكمه، والتفاصيل للي محتاج انتباه بس، والرسالة تحت حد قصّ Gmail', async () => {
  const restoreEngine = fakeEngine();
  try {
    const tones = ['bad', 'good', 'good', 'mixed', 'good'];
    const st = { outbox: tones.map((tn, i) => qSum('snapchat', 'S' + i, 'Acct' + i, tn)), accounts: tones.map((_tn, i) => qAcct('snapchat', 'S' + i)),
      digest: { summary_pending: QKEY, summary_pending_at: new Date().toISOString(), sending_until: null } as QRow };
    const out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: st.digest.summary_pending_at })], noEngine, { stop: {}, us: {} }), { summary: 1 });
    const html = String(out.mails[0].html);
    tones.forEach((_tn, i) => assert(html.indexOf('TITLE-Acct' + i) > -1, 'every account has its line'));
    assert(html.indexOf('PERIOD-Acct0') > -1 && html.indexOf('PERIOD-Acct3') > -1, 'details for the bad and mixed accounts');
    assert(html.indexOf('PERIOD-Acct1') < 0 && html.indexOf('PERIOD-Acct2') < 0 && html.indexOf('PERIOD-Acct4') < 0, 'no details for the good ones');
    assert(new TextEncoder().encode(html).length < 102 * 1024, 'under the Gmail clipping size');
    assertEquals(out.mails[0].subject.indexOf('ملخص حساباتك'), 0);
    // النسخة النصية: سطر المواعيد وسطر الإيقاف زي HTML — كانت بتنتهي برابط من غير ما تقول إنه للإيقاف (التدقيق الشامل ١٣ نوفمبر ٢٠٢٦)
    const text = String(out.mails[0].text);
    assert(text.indexOf('يوصلك هذا الملخص') > -1, 'the plain text says when it comes');
    assert(/عشان توقف الملخص والتنبيهات: إيقاف\nhttps?:\/\//.test(text), 'and names the stop link');
    const sumStop = text.split('\n').pop() as string;
    assertEquals(sumStop.indexOf('https://adscenter.online/stop?u=' + QA + '&s='), 0);
    assertEquals(out.mails[0].headers, { 'List-Unsubscribe': '<' + sumStop + '>', 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' }, 'one-click unsubscribe (69)');
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});

Deno.test('الطابور — ملخص بحسابين: العنوان بينتهي بـ«حسابان» (خبر لوحده بعد النقطتين)', async () => {
  const restoreEngine = fakeEngine();
  try {
    const tones = ['bad', 'good'];
    const st = { outbox: tones.map((tn, i) => qSum('snapchat', 'S' + i, 'Acct' + i, tn)), accounts: tones.map((_tn, i) => qAcct('snapchat', 'S' + i)),
      digest: { summary_pending: QKEY, summary_pending_at: new Date().toISOString(), sending_until: null } as QRow };
    const out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: st.digest.summary_pending_at })], noEngine, { stop: {}, us: {} }), { summary: 1 });
    assertMatch(String(out.mails[0].subject), /^ملخص حساباتك \(.*\): حسابان$/);
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});

// الدفعة ٩ (٥ ديسمبر ٢٠٢٦): سطر الحسابات اللي ما انقرت في الملخص كان «فافتح Ads Center وسجّل الدخول إلى المنصة مرة أخرى» — غلط لحسابات
// ربط المتجر (اللي يصلّحها إن المالك يعيد الربط) وللعطل المؤقت (الحسابات المنتظرة). صاحب الحساب اللي وصولنا ليه وقف بتوصله رسالة لوحدها
// بالخطوات الصح (شخصي أو ربط المتجر)، فالسطر هنا محايد
Deno.test('الطابور — ملخص فيه حساب ما انقرأ: سطر محايد «ما قدرنا نقرأ أرقام… ونحاول مرة ثانية» من غير «سجّل الدخول»', async () => {
  const restoreEngine = fakeEngine();
  try {
    const at = new Date().toISOString();
    const st = { outbox: [qSum('snapchat', 'S0', 'Acct0', 'bad'),
      { user_id: QA, platform: 'snapchat', account_id: 'S9', kind: 'summary', period: QKEY, created_at: at, payload: { missing: true, name: 'Lost' } }],
      accounts: [qAcct('snapchat', 'S0'), qAcct('snapchat', 'S9')],
      digest: { summary_pending: QKEY, summary_pending_at: at, sending_until: null } as QRow };
    const out = fakeQueueDb(st);
    assertEquals(await assemble([qUser({ summary_pending: QKEY, summary_pending_at: at })], noEngine, { stop: {}, us: {} }), { summary: 1 });
    const html = String(out.mails[0].html);
    assert(html.indexOf('ما قدرنا نقرأ أرقام: Lost، ونحاول مرة ثانية في الملخص الجاي.') > -1, html);
    assert(html.indexOf('سجّل الدخول') < 0, 'no login advice: wrong for store-link accounts and for temporary failures');
  } finally { restoreFetch(); restoreEngine(); Deno.env.delete('RESEND_API_KEY'); }
});

Deno.test('رسائل الوصول والصلاحية: فيها رابط الإيقاف، فبتاخد ترويسات الإلغاء بنقرة زي العاجل والملخص (send في runner.ts)', () => {
  const restoreEngine = fakeEngine();
  try {
    const stop = 'https://adscenter.online/stop?u=' + QA + '&s=abcdefghijklmnopqrstuvwxyz';
    for (const en of [false, true]) {
      const mails = [connectionMail('meta', 'act_1', 'Store one', en, stop), expiryMail('snapchat', 'S1', 'Snap one', '2026-12-01T00:00:00Z', 'Asia/Kuwait', en, stop)];
      for (const m of mails) {
        assertEquals(m.stop, stop, m.subject);
        assert(String(m.text).endsWith('\n' + stop) && String(m.html).indexOf('href="' + stop + '"') > -1, m.subject);
      }
    }
  } finally { restoreEngine(); }
});
Deno.test('عدد الحسابات في عنوان البريد: «في حسابين» بعد حرف الجر، و«حسابان» خبراً لوحده (التدقيق الشامل ١٣ نوفمبر ٢٠٢٦)', () => {
  assertEquals([accountsPhrase(2, false), accountsPhrase(2, false, true), accountsPhrase(2, true), accountsPhrase(2, true, true)],
    ['حسابين', 'حسابان', '2 accounts', '2 accounts']);
});

// التدقيق الشامل ١٥ نوفمبر ٢٠٢٦ (٨٩–٩٠): تطبيق Google في الإنتاج من ٣١ أكتوبر وصاحب الأداة بطّل يضيف البريد في Test users — فالإشعار
// مبيطلبش الخطوة دي، ورسالة التفعيل متقولش «فعّلنا البريد». والملخص بالبريد لـ Snapchat كمان من ٣١ أكتوبر، فخطوة «التنبيهات على بريدك»
// بتظهر لعميل Snapchat لوحده
Deno.test('join: Google من غير Test users ولا «فعّلنا البريد»، وخطوة الملخص بالبريد لعميل Meta أو Snapchat', async () => {
  const base = { id: '0b8f6a2e-1c3d-4e5f-8a9b-0c1d2e3f4a5b', email: 'a@example.com', role: 'buyer', name: 'A', business: 'B', store_url: 'https://shop.example',
    country: 'EG', fb_profile: null, google_email: 'g@example.com', snap_email: null, whatsapp: null, status: 'new', submissions: 1, activated_at: null,
    created_at: '2026-11-15T00:00:00Z', updated_at: '2026-11-15T00:00:00Z' };
  for (const lang of ['ar', 'en']) {
    const g = activationMail({ ...base, lang, platforms: ['google'] } as any);
    assert(!/فعّلنا البريد|activated <strong>[^<]*@|g@example\.com/.test(g.html + g.text), lang + ': no "we activated your email", and the Google email is not quoted');
    assertMatch(g.html, lang === 'en' ? /the email you use to sign in to Google Ads/ : /البريد اللي تدخل به على Google Ads/);
    assert(!/Automatic summary by email|الملخص التلقائي بالبريد/.test(g.html), lang + ': Google alone has no email-summary step');
    for (const p of ['snapchat', 'meta']) {
      const s = activationMail({ ...base, lang, platforms: [p] } as any);
      assertMatch(s.html, lang === 'en' ? /Once your Meta or Snapchat account is connected/ : /بعد ما تربط حساب Meta أو Snapchat/, lang + ' ' + p + ': the email-summary step');
    }
  }
  const admin = await adminMail({ ...base, lang: 'ar', platforms: ['meta', 'google'], fb_profile: 'https://facebook.com/x' } as any, false);
  assert(!/Test users|auth\/audience/.test(admin.html + admin.text), 'the owner is not asked to add test users');
  assertMatch(admin.html, /لا يحتاج إضافة/);
  assertMatch(admin.html, /Tester/, 'Meta still needs the tester invitation');
});

// ---------- المحرك الحقيقي في المُشغّل — التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١١٦). في آخر الملف عشان بيتقيّم في النطاق العام بعد كل الاختبارات اللي
// بتستخدم محرك وهمي ----------
// المُشغّل بيحمّل ملفات المحرك من GitHub (ENGINE_COMMIT) ويقيّمها، وبيتأكد بنفسه من ٩ أسماء بس — وهو بيستخدم أكتر (last7Days وLIVE_STATUSES
// وDX.pegRate وsettingsForAccount…): اسم يختفي من المحرك كان بيوقّع المُشغّل في الإنتاج من غير ما أي اختبار يكشفه. هنا الملفات الحالية من
// المستودع، وكل g.* في runner.ts نفسه — فدالة المُشغّل محتاجها لو اتشالت، الاختبار بيقع قبل ما ENGINE_COMMIT يتنقل لها
async function repoText(path: string): Promise<string> {
  const D = (globalThis as any).Deno;
  // Deno (CI): من القرص (--allow-read=Live/js,supabase/functions/sync). المتصفح (الاختبارات المحلية، من غير Deno): من الخادم المحلي
  if (D && typeof D.readTextFile === 'function') return await D.readTextFile(new URL('../../../' + path, import.meta.url));
  return await (await realFetch(path.indexOf('Live/') === 0 ? '/' + path.slice(5) : '/__repo/' + path)).text();
}
// في المتصفح الصفحة حقيقية: meta.js بيحقن مكتبة فيسبوك أول ما يتقيّم لو مفيش عنصر «facebook-jssdk» (والمكتبة الحقيقية كانت هتبعت طلبات Graph
// حقيقية)، والتخزين تخزين صفحة الاختبارات — فبنحط العنصر وتخزين في الذاكرة. Deno مفيهوش document، والمُشغّل بيعمل بدائله هو
function browserGuards(): void {
  const W = globalThis as any;
  // DOM حقيقي بس: في Deno بعد تحميل المحرك المُشغّل نفسه معرّف document بديل (installShims) من غير appendChild — اختبار بينادي الدالة بعد
  // التحميل كان بيقع في Deno بس (CI على 7665886)، والمتصفح فيه DOM حقيقي فمكانش بيبان محلياً
  if (!W.document || typeof W.document.createElement !== 'function' || !W.document.body || typeof W.document.body.appendChild !== 'function') return;
  if (!W.document.getElementById('facebook-jssdk')) { const el = W.document.createElement('i'); el.id = 'facebook-jssdk'; W.document.body.appendChild(el); }
  for (const k of ['localStorage', 'sessionStorage']) {
    const m = new Map<string, string>();
    const store = { getItem: (x: string) => (m.has(x) ? m.get(x) : null), setItem: (x: string, v: unknown) => { m.set(x, String(v)); }, removeItem: (x: string) => { m.delete(x); }, clear: () => m.clear() };
    try { Object.defineProperty(W, k, { configurable: true, writable: true, value: store }); } catch (_) { /* المتصفح رفض: يفضل الأصلي */ }
  }
}
// تحميل المحرك وقع (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ — فرع متنفّذش قبل كده): GitHub مردّش = خطأ باسم الملف، ومحرك ناقص (إيداع مثبّت ناقصه دالة) =
// «engine incomplete» — وفي الحالتين الفشل مبيتحفظش، فالتشغيل الجاي بيحاول تاني. لازم يفضل قبل أول تحميل ناجح (المحرك بيتحفظ بعده)
Deno.test('تحميل المحرك وقع: GitHub مردّش أو المحرك ناقص = خطأ واضح، والمرة الجاية بيحاول تاني', async () => {
  let mode: 'down' | 'empty' = 'down', raw = 0;
  stubFetch((url) => {
    if (url.indexOf('https://raw.githubusercontent.com/') === 0) { raw++; return mode === 'down' ? new Response('down', { status: 503 }) : new Response('', { status: 200 }); }
    if (url.indexOf('https://adscenter.online/js/') === 0) return new Response('', { status: 200 });
    return json({ message: 'unexpected ' + url }, 500);
  });
  try {
    await assertRejects(() => loadEngine(), Error, ' 503');
    const first = raw;
    mode = 'empty';
    await assertRejects(() => loadEngine(), Error, 'engine incomplete');
    assert(raw > first, 'tried again: the failure is not kept');
  } finally { restoreFetch(); }
});
Deno.test('المحرك الحقيقي: المُشغّل بيقيّمه، وكل اسم بيستخدمه منه موجود، وبيعرف الملف اللي نسخته على الموقع أحدث (من غير فرق نهايات السطور)', async () => {
  const FILES = ['i18n.js', 'alerts.js', 'value.js', 'core.js', 'diagnosis.js', 'meta.js', 'snapchat.js', 'google.js'], texts: Record<string, string> = {}, asked: string[] = [];
  for (const f of FILES) texts[f] = await repoText('Live/js/' + f);
  const runnerSrc = await repoText('supabase/functions/sync/runner.ts');
  stubFetch((url) => {
    const f = url.split('/').pop() as string;
    if (url.indexOf('https://raw.githubusercontent.com/Wely-Elazab/Ads-Control-Center/') === 0 && texts[f]) { asked.push('raw:' + f); return new Response(texts[f], { status: 200 }); }
    if (url.indexOf('https://adscenter.online/js/') === 0 && texts[f]) {
      asked.push('site:' + f);
      return new Response(f === 'alerts.js' ? texts[f] + '\n// newer on the site' : texts[f].replace(/\r?\n/g, '\r\n'), { status: 200 });
    }
    return json({ message: 'unexpected ' + url }, 500);
  });
  browserGuards();
  try {
    assertEquals(await loadEngine(), ['alerts.js'], 'only the file that really differs — not the one with other line endings');
    assertEquals([asked.filter((a) => a.indexOf('raw:') === 0).length, asked.filter((a) => a.indexOf('site:') === 0).length], [8, 8], 'eight files from the pinned commit (google.js since stage 4ب, value.js since 6 Dec), eight compared');
    // كل g.* في runner.ts (والمستوى التاني زي g.DX.pegRate) موجود بعد التحميل — إلا اللي المُشغّل بيعرّفه بنفسه
    const G = globalThis as any;
    const own = new Set(['window', 'document', 'localStorage', 'sessionStorage', 'location', 'history', 'FB']);
    for (const m of runnerSrc.matchAll(/\bg\.(\w+)\s*=(?!=)/g)) own.add(m[1]);
    const missing: string[] = [], seen = new Set<string>();
    for (const m of runnerSrc.matchAll(/\bg\.(\w+)(?:\.(\w+))?/g)) {
      const key = m[1] + (m[2] ? '.' + m[2] : '');
      if (own.has(m[1]) || seen.has(key)) continue;
      seen.add(key);
      if (G[m[1]] === undefined || G[m[1]] === null) missing.push(m[1]);
      else if (m[2] && (G[m[1]] as any)[m[2]] === undefined) missing.push(key);
    }
    assert(seen.size > 20, 'the runner uses many engine names: ' + seen.size);
    assertEquals(missing, [], 'every engine name the runner uses exists');
  } finally { restoreFetch(); }
});
// قرار العاجل بالمحرك الحقيقي (urgentAlerts ← analyzeUrgent — بعد الاختبار اللي فوق اللي حمّل المحرك): المُشغّل بيدّي المحرك إعدادات المستخدم
// (أقصى التكلفة والعائد المستهدف) وبيبعت «عاجل» بس. القاعدة الحاكمة للبريد العاجل (قرار صاحب المنتج ٢٥ أكتوبر): عاجل بس لو المستخدم كاتب
// أقصى تكلفة والإعلان صرف ضعفها من غير نتيجة ٣ أيام؛ من غيرها «مهم» — ميتبعتش، بس بيقول إن المشكلة لسه قائمة (alive). نفس حالة اختبار المحرك
// في الأداة («صرف بدون نتائج ٣ أيام»)، بس هنا من الطريق اللي المُشغّل بيمشيه
Deno.test('قرار العاجل بالمحرك الحقيقي: «عاجل» بس بأقصى التكلفة اللي المستخدم كتبها، ومن غيرها «مهم» قائم من غير رسالة', () => {
  const G = globalThis as any;
  const keys = G.last7Days(G.todayKeyInTz('UTC')).slice(-7).map((d: any) => d.key);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  // إعلان بنفس الشكل اللي ملفات المنصات بتبنيه (زي ad() في اختبارات الأداة)
  const ad = (id: string, daily: number[], res: number[]) => {
    const spend = sum(daily), r = sum(res);
    return { id, nativeId: id, platform: 'Meta', source: 'meta:act_1', placement: 'Camp', campaignId: 'c1', campaignName: 'Camp', adsetName: 'Set', offer: 'Ad ' + id,
      headline: 'H', desc: '', caption: 'C', format: 'image', themeClass: 'pv-t1', thumbUrl: null, landing: 'https://example.com', landingKind: 'website', active: true,
      pausedLevel: null, daily, dailyResults: res, dailySales: [0, 0, 0, 0, 0, 0, 0], dailyDates: keys, spend, results: r, resultKey: 'purchase', cpr: r ? spend / r : null,
      roas: null, frequency: null, daysAgo: 30, updatedDaysAgo: 5, currency: 'SAR', reviewStatus: null, deliveryReason: null, platformStatus: 'ACTIVE', period: null,
      adsetId: null, statusPartial: false, plat: null, baseStore: false, setLearns: true };
  };
  const n = (v: number) => [v, v, v, v, v, v, v];
  const cands = [ad('good1', n(100), n(5)), ad('good2', n(100), n(5)), ad('waste', [100, 100, 100, 100, 100, 100, 20], [5, 5, 5, 0, 0, 0, 0])];
  const acct = { id: 'act_1', name: 'A', currency: 'SAR', timezone_name: 'UTC', account_status: 1, spend_cap: '0', amount_spent: '0' };
  const fam = familyOf('waste');
  // أقصى تكلفة ٢٠ للطلب، والإعلان صرف ٣٢٠ من غير طلب ٣ أيام: عاجل — وهو اللي بيروح لقرار الإرسال
  const withMax = urgentAlerts('act_1', acct, cands, null, { maxCost: { purchase: 20 } });
  assertEquals(withMax.urgent.map((a: any) => [a.adId, a.code, a.level]), [['waste', 'waste', 'critical']], 'urgent with the written max cost');
  // من غير أقصى تكلفة: «مهم» — مفيش عاجل (مفيش رسالة)، بس لسه قائم (alive) فقرار «حُلّت» ميتقفلش عليه
  const noMax = urgentAlerts('act_1', acct, cands, null, null);
  assertEquals(noMax.urgent, [], 'no written max cost: nothing urgent');
  assert(noMax.alive[fam + '|waste'], 'but still ongoing as «important»: ' + JSON.stringify(Object.keys(noMax.alive)));
  // أقصى تكلفة لنوع نتيجة تاني (العملاء المحتملين) مبتخلّيش إعلان الشراء عاجل: الحد بنوعه
  assertEquals(urgentAlerts('act_1', acct, cands, null, { maxCost: { lead: 20 } }).urgent, [], 'a max cost for another result type');
});
// موعد الملخص والشهري (summaryDue / monthlyDue) — الوعد اللي العميل اختاره: الملخص في أيامه بعد ساعته بتوقيت حسابه (مش UTC)، ومرة واحدة
// للفترة، والشهري أول أحد في الشهر للشهر اللي فات كله مرة واحدة. الساعة متثبّتة (localParts بتقرا new Date())
function fixedClock(iso: string): () => void {
  const Real = Date, at = Real.parse(iso);
  class Fixed extends Real {
    constructor(...a: any[]) { if (a.length) super(...(a as [any])); else super(at); }
    static now() { return at; }
  }
  (globalThis as any).Date = Fixed;
  return () => { (globalThis as any).Date = Real; };
}
Deno.test('موعد الملخص: في أيامه بعد ساعته بتوقيت الحساب، ومرة للفترة؛ والشهري أول أحد في الشهر للشهر اللي فات مرة واحدة', () => {
  const s = (o: Record<string, unknown>) => ({ timezone: 'Asia/Riyadh', summary_days: [0, 3], summary_hour: 9, last_summary_until: '2026-11-21', last_monthly: '2026-10', ...o }) as any;
  const at = (iso: string, fn: () => unknown) => { const undo = fixedClock(iso); try { return fn(); } finally { undo(); } };
  // الأربعاء ٢٥ نوفمبر: ٨:٥٩ الصبح بتوقيت الرياض لسه، و٩:٠٠ ميعاده — من بعد آخر ملخص (السبت ٢١) لحد أمس
  assertEquals(at('2026-11-25T05:59:00Z', () => summaryDue(s({}))), null, 'before its hour');
  assertEquals(at('2026-11-25T06:00:00Z', () => summaryDue(s({}))), { since: '2026-11-22', until: '2026-11-24' });
  assertEquals(at('2026-11-25T06:00:00Z', () => summaryDue(s({ last_summary_until: '2026-11-24' }))), null, 'once: already covered yesterday');
  assertEquals(at('2026-11-24T06:00:00Z', () => summaryDue(s({}))), null, 'Tuesday is not one of its days');
  // اليوم بتوقيت الحساب: ٢١:٣٠ الثلاثاء UTC = ٠٠:٣٠ الأربعاء في الرياض
  assertEquals(at('2026-11-24T21:30:00Z', () => summaryDue(s({ summary_hour: 0 }))), { since: '2026-11-22', until: '2026-11-24' }, 'the account\'s day, not UTC');
  assertEquals(at('2026-11-25T05:59:00Z', () => summaryDue(s({ summary_hour: null }))), null, 'no hour saved: 9 by default');
  // الشهري: الأحد ٦ ديسمبر أول أحد — للشهر اللي فات كله، مرة واحدة، وبعد الساعة
  assertEquals(at('2026-12-06T06:00:00Z', () => monthlyDue(s({}))), { since: '2026-11-01', until: '2026-11-30', month: '2026-11' });
  assertEquals(at('2026-12-06T06:00:00Z', () => monthlyDue(s({ last_monthly: '2026-11' }))), null, 'once a month');
  assertEquals(at('2026-12-06T05:00:00Z', () => monthlyDue(s({}))), null, 'before its hour');
  assertEquals(at('2026-12-13T06:00:00Z', () => monthlyDue(s({}))), null, 'not the first Sunday');
  assertEquals(at('2026-12-02T06:00:00Z', () => monthlyDue(s({}))), null, 'not a Sunday');
});
// (١١٨) عدد التنبيهات مع المعدود في البريد — بالمحرك الحقيقي (g.ar بالأرقام العربية). والقسم «التنبيهات العاجلة منذ الملخص السابق» في الملخص:
// المستمر كله بيظهر، والمحلول لحد ٨ والباقي سطر بعدده بالفعل قدّام، واسم الإعلان (من Meta — المعلن بيكتبه) مُهرَّب
Deno.test('عدد التنبيهات في البريد بالعدد والمعدود الصح، وقسم حالة التنبيهات في الملخص مُهرَّب وبالسطر الأخير صح', () => {
  assertEquals([1, 2, 3, 10, 11, 25].map(alertsCountAr), ['تنبيه آخر', 'تنبيهان آخران', '٣ تنبيهات أخرى', '١٠ تنبيهات أخرى', '١١ تنبيهاً آخر', '٢٥ تنبيهاً آخر']);
  const fam = familyOf('cpr'), at = (d: number) => new Date(Date.UTC(2026, 10, d, 9)).toISOString();
  const mark = (obj: string, resolved: number | null, first = 18) => ({ kind: fam, object_id: obj, first_at: at(first), last_sent_at: at(first), last_seen_at: at(first), times_sent: 1,
    resolved_at: resolved == null ? null : at(resolved), last_code: 'cpr' });
  const cands = [{ id: 'X', offer: '<img src=x onerror="alert(1)">إعلان', resultKey: 'purchase', campaignId: 'c1', campaignName: 'C' }];
  const html = (n: number) => {
    const marks: Record<string, any> = { [fam + '|X']: mark('X', null) };
    for (let i = 0; i < n + 7; i++) marks[fam + '|r' + i] = mark('r' + i, 20 + (i % 3));
    return alertStatusHtml(marks, cands, '2026-11-17', 'Asia/Riyadh', false) as string;
  };
  const h3 = html(3);
  assert(h3.indexOf('<img') < 0 && h3.indexOf('&lt;img src=x onerror=&quot;alert(1)&quot;&gt;إعلان') > -1, 'the ad name is escaped: ' + h3.slice(0, 300));
  assert(h3.indexOf('مستمرة') > -1 && h3.indexOf('حُلّت') > -1, 'ongoing and resolved');
  for (const [n, line] of [[1, 'وحُلّ تنبيه آخر.'], [2, 'وحُلّ تنبيهان آخران.'], [3, 'وحُلّت ٣ تنبيهات أخرى.'], [11, 'وحُلّ ١١ تنبيهاً آخر.']] as [number, string][]) {
    assert(html(n).indexOf(line) > -1, n + ' more resolved: «' + line + '»');
  }
});

// ---------- المُشغّل كله من أوله لآخره (runAll — طور الفحص، التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١١٦) ----------
// قاعدة بيانات وهمية بفلاتر PostgREST اللي المُشغّل بيستخدمها (eq/neq/is/in، وon_conflict للإدخال)، ودوال rpc، وردود Graph وهمية لحساب Meta
// واحد، والمحرك الحقيقي (اتحمّل في اختبار العقد فوق — ولو الاختبار ده اتشغّل لوحده بيتحمّل هنا من الملفات نفسها). أي طلب مش متوقع = خطأ
type Row = Record<string, any>;
// حجز القراءة اليومية الوهمي (value_claim) زي الحقيقية: أول صف في الطابور منصته من منصات الطلب (a.platform = any (p_platforms) — ترحيل
// 20261212122333_value_ledger)، وصف منصة مش في الطلب بيفضل مستني — فمنصة ناقصة من طلب المُشغّل (valueDaily) بتبان في الاختبار
function claimValue(q: Row[] | undefined, x: any): Row[] {
  const list = q || [], i = list.findIndex((r) => Array.isArray(x && x.p_platforms) && x.p_platforms.indexOf(r.platform) > -1);
  return i < 0 ? [] : list.splice(i, 1);
}
function fakeRest(tables: Record<string, Row[]>, rpcs: Record<string, (args: any) => unknown>, seen: string[]) {
  let seq = 0;
  const one = (row: Row, k: string, v: string): boolean => {
    const cell = row[k] == null ? null : String(row[k]);
    if (v.indexOf('eq.') === 0) return cell === decodeURIComponent(v.slice(3));
    if (v.indexOf('neq.') === 0) return cell !== decodeURIComponent(v.slice(4));
    if (v.indexOf('lt.') === 0) return cell != null && cell < decodeURIComponent(v.slice(3));
    if (v.indexOf('gte.') === 0) return cell != null && cell >= decodeURIComponent(v.slice(4));
    if (v.indexOf('lte.') === 0) return cell != null && cell <= decodeURIComponent(v.slice(4));
    if (v === 'is.null') return cell == null;
    if (v === 'not.is.null') return cell != null;
    if (v === 'is.true') return row[k] === true;
    if (v.indexOf('in.(') === 0) return decodeURIComponent(v.slice(4, -1)).split(',').indexOf(String(cell)) > -1;
    throw new Error('fake db: filter ' + k + '=' + v);
  };
  // or=(a.op.v,b.op.v) — القيمة ممكن تبقى بين علامتين، وفيها نقط (فترة الملخص «..») ونقطتين (الوقت)
  const any = (row: Row, v: string) => decodeURIComponent(v).replace(/^\(|\)$/g, '').split(',').some((part) => {
    const m = /^(\w+)\.(eq|neq|lt|is)\.(.*)$/.exec(part);
    if (!m) throw new Error('fake db: or ' + part);
    return one(row, m[1], m[2] + '.' + m[3].replace(/^"(.*)"$/, '$1'));
  });
  const match = (row: Row, filters: [string, string][]) => filters.every(([k, v]) => (k === 'or' ? any(row, v) : one(row, k, v)));
  return (url: string, init?: RequestInit): Response => {
    const method = (init && init.method) || 'GET', [path, query] = url.slice(url.indexOf('/rest/v1/') + 9).split('?');
    const body = init && init.body ? JSON.parse(String(init.body)) : null;
    const prefer = String((((init && init.headers) || {}) as Record<string, string>).prefer || '');
    seen.push(method + ' ' + path);
    if (path.indexOf('rpc/') === 0) {
      // حجز القراءة اليومية لـ«ما حققته» (value_claim): من غير حسابات متابَعة إلا لو الاختبار حدّدها. ووقت تسجيل الحساب (value_since): ١ يناير ٢٠٢٦
      const fn = rpcs[path.slice(4)] || (path === 'rpc/value_claim' ? () => [] : path === 'rpc/value_since' ? () => '2026-01-01T00:00:00Z' : null);
      if (!fn) throw new Error('fake db: rpc ' + path);
      return json(fn(body) ?? null);
    }
    if (!tables[path]) throw new Error('fake db: table ' + path);
    const params = (query || '').split('&').filter(Boolean).map((p) => [p.slice(0, p.indexOf('=')), p.slice(p.indexOf('=') + 1)] as [string, string]);
    const conflict = params.find(([k]) => k === 'on_conflict');
    const hit = tables[path].filter((r) => match(r, params.filter(([k]) => ['select', 'order', 'limit', 'offset', 'on_conflict'].indexOf(k) < 0)));
    if (method === 'GET') {
      // الصفحات (offset/limit) والعدد الكلي (Content-Range) زي PostgREST — «ما حققته» بيقرا صفحة صفحة (value.ts getAll)
      const off = Number((params.find(([k]) => k === 'offset') || ['', '0'])[1]), lim = params.find(([k]) => k === 'limit');
      const part = hit.slice(off, lim ? off + Number(lim[1]) : undefined);
      return new Response(JSON.stringify(part.map((r) => ({ ...r }))), { status: 200, headers: { 'content-type': 'application/json',
        'content-range': (part.length ? off + '-' + (off + part.length - 1) : '*') + '/' + hit.length } });
    }
    if (method === 'PATCH') {
      hit.forEach((r) => Object.assign(r, body));
      if (path === 'value_problems') hit.forEach((r) => { if (valueRowBad(r)) console.error('fake db: check ' + valueRowBad(r)); });
      return prefer.indexOf('return=representation') > -1 ? json(hit) : new Response(null, { status: 204 });
    }
    if (method === 'DELETE') { tables[path] = tables[path].filter((r) => hit.indexOf(r) < 0); return json(hit); }
    if (method === 'POST') {
      const keys = conflict ? decodeURIComponent(conflict[1]).split(',') : null;
      (Array.isArray(body) ? body : [body]).forEach((nr: Row) => {
        const old = keys ? tables[path].find((r) => keys.every((k) => String(r[k]) === String(nr[k]))) : null;
        // مشكلات «ما حققته»: رقم الصف من قاعدة البيانات (identity) والقيم الافتراضية زي الترحيل
        const row = path === 'value_problems' ? { id: ++seq, ...VALUE_ROW, ...nr } : { ...nr };
        if (path === 'value_problems' && valueRowBad(row)) console.error('fake db: check ' + valueRowBad(row));
        if (old) Object.assign(old, nr); else tables[path].push(row);
      });
      return new Response(null, { status: 201 });
    }
    throw new Error('fake db: ' + method + ' ' + path);
  };
}
// ملفات المحرك من المستودع (لو المحرك لسه متحمّلش في التشغيل ده)
async function engineFiles(): Promise<(url: string) => Response | null> {
  const texts: Record<string, string> = {};
  for (const f of ['i18n.js', 'alerts.js', 'value.js', 'core.js', 'diagnosis.js', 'meta.js', 'snapchat.js', 'google.js']) texts[f] = await repoText('Live/js/' + f);
  return (url: string) => {
    const f = url.split('/').pop() as string;
    return (url.indexOf('https://raw.githubusercontent.com/') === 0 || url.indexOf('https://adscenter.online/js/') === 0) && texts[f] ? new Response(texts[f], { status: 200 }) : null;
  };
}
const RUN_U = '22222222-3333-4444-5555-666666666666', RUN_TOKEN = 'EAA-runner-test-token', RUN_NOW = '2026-11-18T07:05:00.000Z';
// آخر ٧ أيام بتوقيت الرياض والساعة متثبّتة على RUN_NOW (الأربعاء ١٨ نوفمبر ١٠:٠٥) — آخرهم النهارده
const RUN_KEYS = [12, 13, 14, 15, 16, 17, 18].map((d) => '2026-11-' + d);
// نفس الحالة اللي في اختبار قرار العاجل فوق، بس من ردود Graph نفسها: إعلانين كويسين، وإعلان صرف ٣٢٠ من غير طلب ٣ أيام
function metaRunData() {
  const ad = (id: string) => ({ id, name: 'Ad ' + id, effective_status: 'ACTIVE', created_time: '2026-09-01T00:00:00+0000', adset_id: 's1', campaign_id: 'c1',
    adset: { id: 's1', name: 'Set', optimization_goal: 'OFFSITE_CONVERSIONS' }, campaign: { id: 'c1', name: 'Camp' },
    creative: { title: 'T ' + id, body: 'B', object_story_spec: { link_data: { link: 'https://shop.example/p-' + id } } } });
  const days = (id: string, spend: number[], buys: number[]) => RUN_KEYS.map((k, i) => ({ ad_id: id, date_start: k, spend: String(spend[i]),
    actions: buys[i] ? [{ action_type: 'omni_purchase', value: String(buys[i]) }] : [],
    action_values: buys[i] ? [{ action_type: 'omni_purchase', value: String(buys[i] * 60) }] : [] }));
  const n = (v: number) => [v, v, v, v, v, v, v];
  return {
    ads: [ad('good1'), ad('good2'), ad('waste')],
    daily: [...days('good1', n(100), n(5)), ...days('good2', n(100), n(5)), ...days('waste', [100, 100, 100, 100, 100, 100, 20], [5, 5, 5, 0, 0, 0, 0])],
    // أرقام فترة الملخص صف لكل إعلان (سطر «التكلفة مقابل الحد» — costLine)
    period: [{ ad_id: 'good1', spend: '700', actions: [{ action_type: 'omni_purchase', value: '35' }], action_values: [{ action_type: 'omni_purchase', value: '2100' }] },
      { ad_id: 'good2', spend: '700', actions: [{ action_type: 'omni_purchase', value: '35' }], action_values: [{ action_type: 'omni_purchase', value: '2100' }] },
      { ad_id: 'waste', spend: '320', actions: [], action_values: [] }]
  };
}
// Graph لحساب Meta واحد: الحساب، والإعلانات، وأرقامها يوم بيوم — وأي قايمة أو أرقام تانية فاضية. ctl.account = رد مختلف للحساب نفسه
// ctl.activities = سجل التعديلات، ctl.objDaily = أرقام الحملات يوم بيوم (حصة التعديل من الإنفاق)، ctl.siteFail = طلب أرقام الموقع بيفشل
// ctl.byId = إعلانات بتتجاب برقمها (طلب الدفعة POST / — graphBatch: صرفت في الأسبوع ومش في دفعة الشغّالة)
// ctl.hourly = صفوف أرقام الساعات (نصيب يوم التصرّف — runner.ts valueSharesMeta)، ومن غيرها الطلب بيفشل
function fakeMeta(data: { ads: Row[]; daily: Row[]; period?: Row[] }, seen: string[],
  ctl: { account?: () => Response; activities?: Row[]; objDaily?: Row[]; siteFail?: boolean; byId?: Row[]; extraDaily?: Row[]; adsFail?: boolean; deadToken?: string; hourly?: Row[] }) {
  return (url: string, init?: RequestInit): Response | null => {
    if (url.indexOf('https://graph.facebook.com/') !== 0) return null;
    const u = new URL(url), p = u.pathname.replace(/^\/v[\d.]+/, ''), q = u.searchParams;
    // ctl.deadToken = مفتاح Meta رفضته (١٩٠) — ربط متجر انتهى أو اتلغى عند Meta (المرحلة ٤)
    if (ctl.deadToken && q.get('access_token') === ctl.deadToken) { seen.push('graph ' + p + ' token=dead'); return json({ error: { message: 'Session has expired', code: 190 } }, 400); }
    if (p === '/' && init && init.method === 'POST') {
      const form = init.body as URLSearchParams, batch = JSON.parse(String(form.get('batch') || '[]')) as { relative_url: string }[];
      const ids = batch.map((b) => decodeURIComponent(b.relative_url.split('?')[0]));
      seen.push('graph batch ' + ids.join(',') + ' token=' + (form.get('access_token') === RUN_TOKEN));
      return json(ids.map((id) => {
        const ad = (ctl.byId || []).find((x) => x.id === id);
        return ad ? { code: 200, body: JSON.stringify(ad) } : { code: 404, body: '{"error":{"message":"no such ad"}}' };
      }));
    }
    seen.push('graph ' + p + ' token=' + (q.get('access_token') === RUN_TOKEN));
    if (p === '/act_1') {
      return ctl.account ? ctl.account() : json({ id: 'act_1', name: 'Store One', account_status: 1, timezone_name: 'Asia/Riyadh', currency: 'SAR', spend_cap: '0', amount_spent: '0' });
    }
    // ctl.adsFail = قائمة الإعلانات من Meta وقعت (عطل مؤقت عندهم)
    if (p === '/act_1/ads') return ctl.adsFail ? json({ error: { message: 'Service temporarily unavailable', code: 2 } }, 500) : json({ data: data.ads });
    if (p === '/act_1/insights' && q.get('breakdowns') === 'hourly_stats_aggregated_by_advertiser_time_zone') {
      seen.push('hourly ' + q.get('level') + ' ' + JSON.parse(q.get('time_range') || '{}').since + ' ' + JSON.parse(q.get('filtering') || '[]')[0].value.join(','));
      return ctl.hourly ? json({ data: ctl.hourly }) : json({ error: { message: 'Unsupported request', code: 100 } }, 400);
    }
    if (p === '/act_1/insights' && q.get('level') === 'ad' && !q.get('time_increment') && String(q.get('fields')).indexOf('ad_id,spend,') === 0) {
      return json({ data: data.period || [] });
    }
    if (p === '/act_1/activities') seen.push('activities ' + new Date(Number(q.get('since')) * 1000).toISOString().slice(0, 10));
    if (p === '/act_1/activities' && ctl.activities) return json({ data: ctl.activities });
    if (p === '/act_1/insights' && q.get('level') === 'campaign' && q.get('time_increment') === '1' && ctl.objDaily) {
      const tr = JSON.parse(q.get('time_range') || '{}');   // الأيام اللي اتطلبت بس — زي Graph
      return json({ data: ctl.objDaily.filter((r) => r.date_start >= tr.since && r.date_start <= tr.until) });
    }
    if (p === '/act_1/insights' && ctl.siteFail && !q.get('level') && String(q.get('fields')).indexOf('date_start,inline_link_clicks') === 0) {
      return json({ error: { message: 'Please reduce the amount of data', code: 1 } }, 500);
    }
    if (p === '/act_1/insights' && q.get('level') === 'ad' && q.get('time_increment') === '1' && String(q.get('fields')).indexOf('ad_id,date_start') === 0) {
      return json({ data: data.daily.concat(ctl.extraDaily || []) });
    }
    if (p === '/act_1/adsets' || p === '/act_1/insights' || p === '/act_1/activities') return json({ data: [] });
    return json({ error: { message: 'unexpected graph ' + p, code: 100 } }, 400);
  };
}
function runState() {
  return {
    user_digests: [{ user_id: RUN_U, email: 'owner@store.example', lang: 'ar', timezone: 'Asia/Riyadh', summary_days: [0], summary_hour: 9, last_summary_until: '2026-11-14',
      last_monthly: '2026-10', summary_pending: null, summary_pending_at: null, monthly_pending: null, monthly_pending_at: null, sending_until: null, enabled: true }] as Row[],
    user_digest_accounts: [{ user_id: RUN_U, platform: 'meta', account_id: 'act_1', name: null, checked_at: '2026-11-18T06:00:00.000Z', claimed_until: null,
      need_summary: null, need_monthly: null, edits_at: null, retry_after: null }] as Row[],
    user_settings: [{ user_id: RUN_U, settings: { acct: { 'meta:act_1': { maxCost: { purchase: 20 } } } } }] as Row[],
    user_alert_marks: [] as Row[], digest_outbox: [] as Row[], send_log: [] as Row[], ad_accounts: [{ platform: 'meta', account_id: 'act_1', name: 'Store One' }] as Row[],
    feedback: [] as Row[],
    // المتاجر وربطها (المرحلة ٤ — المُشغّل بيدوّر على متجر الحساب وربطه قبل الصلاحية الشخصية). فاضية = مفيش متجر للحساب
    stores: [] as Row[], store_members: [] as Row[], store_accounts: [] as Row[], store_connections: [] as Row[]
  };
}
// صف الحجز بالأعمدة اللي digest_claim الحقيقية بترجّعها بس (supabase/migrations/20261111120000_full_audit.sql) — من غير store_id. لحد ٢٩ نوفمبر
// ٢٠٢٦ المحاكاة كانت بترجّع الصف كله، فالاختبارات كانت شايفة متجر الصف والإنتاج لأ (المُشغّل دلوقتي بيقراه لوحده — runner.ts rowStoreOf)
function claimRow(r: Row, urgent: boolean): Row {
  return { user_id: r.user_id, platform: r.platform, account_id: r.account_id, name: r.name, checked_at: r.checked_at, need_summary: r.need_summary,
    need_monthly: r.need_monthly, urgent_due: urgent, edits_at: r.edits_at };
}
// كل اللي الاختبار محتاجه: الحالة، والطلبات اللي اتبعتت، والرسائل، وروابط الهبوط اللي اتفحصت، وأخطاء السجل. ctl = رد Meta للحساب والمفتاح
// المحفوظ (ok / none = مفيش / garbage = مبيتفكّش). claim(urgent, need) = الحجز الجاي: فحص عاجل (بالنهار) أو قسم ملخص بس
async function runWorld() {
  const st = runState(), seen: string[] = [], mails: any[] = [], probes: string[] = [], vaultErrors: string[] = [], errs: string[] = [], claims: Row[] = [];
  const ctl: { account?: () => Response; vault: 'ok' | 'none' | 'garbage'; autoClaim?: boolean; activities?: Row[]; objDaily?: Row[]; siteFail?: boolean;
    broken?: string[]; byId?: Row[]; extraDaily?: Row[]; expiresAt?: string; appUsage?: number; fail?: { table: string; method: string }; mailFails?: boolean; down?: Record<string, number[]>; adsFail?: boolean;
    deadToken?: string; valueClaims?: Row[]; hourly?: Row[]; since?: string | null } = { vault: 'ok' };
  // claimArgs = المنصات اللي اتطلب حجز منها في كل مرة (حد Meta للتطبيق كله بيشيل Meta من الباقي)
  let autoClaims = 0;
  const claimArgs: string[][] = [];
  const sealed = await seal(RUN_TOKEN, 'act_1'), eng = await engineFiles();
  const rest = fakeRest(st, {
    digest_claim: (x) => {
      claimArgs.push(x.p_platforms);
      const a = claims.shift();
      if (a) return [a];
      // ctl.autoClaim: حجز قسم الملخص زي digest_claim الحقيقية — حساب محتاج قسمه، مش محجوز، ومش مستني بعد عطل (من غير فحص عاجل)
      // حد ٨ حجزات: الساعة متثبّتة فحد التشغيل (٩٠ ثانية) مبيخلصش أبداً — حساب بيرجع يتحجز على طول (عيب) يفشّل الاختبار بدل ما يعلّقه
      if (!ctl.autoClaim || ++autoClaims > 8) return [];
      const now = new Date().toISOString(), r = st.user_digest_accounts.find((x) => (x.need_summary || x.need_monthly) &&
        (!x.claimed_until || x.claimed_until < now) && (!x.retry_after || x.retry_after < now));
      if (!r) return [];
      r.claimed_until = new Date(Date.now() + 180000).toISOString();
      return [claimRow(r, false)];
    },
    vault_user_get: (x) => {
      if (ctl.vault === 'none' || x.p_user !== RUN_U || x.p_account !== 'act_1') return [];
      return [{ ciphertext: ctl.vault === 'garbage' ? 'AAAA' : sealed.ct, iv: ctl.vault === 'garbage' ? 'BBBB' : sealed.iv,
        expires_at: ctl.expiresAt || '2027-01-15T00:00:00Z' }];
    },
    vault_user_mark_error: (x) => { vaultErrors.push(x.p_error); return null; },
    // «ما حققته»: حجز القراءة اليومية — ctl.valueClaims بالترتيب (صفوف value_accounts زي ما value_claim بترجّعها)، بمنصات الطلب بس (claimValue)
    value_claim: (x) => claimValue(ctl.valueClaims, x),
    // وقت تسجيل حساب الدخول (value_since): ctl.since، وإلا ١ يناير ٢٠٢٦
    value_since: () => (ctl.since === undefined ? '2026-01-01T00:00:00Z' : ctl.since),
    vault_user_delete: () => null,
    beat: () => null
  }, seen);
  const meta = fakeMeta(metaRunData(), seen, ctl);
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    if (url.indexOf('/rest/v1/') > -1) {
      // ctl.fail = جدول وطريقة بيفشلوا (قاعدة البيانات واقعة في النص)
      if (ctl.fail && url.indexOf('/rest/v1/' + ctl.fail.table) > -1 && ((init && init.method) || 'GET') === ctl.fail.method) return json({ message: 'boom' }, 500);
      return rest(url, init);
    }
    if (url.indexOf('https://api.resend.com/') === 0) {
      if (ctl.mailFails) return json({ name: 'internal_server_error', message: 'down' }, 503);   // ctl.mailFails = خدمة البريد واقعة
      mails.push(JSON.parse(String(init && init.body)));
      return json({ id: 'mail-' + mails.length });
    }
    if (url.indexOf('https://shop.example/') === 0) {
      probes.push(url);
      // ctl.down = ردود الصفحة بالترتيب لحد ما تخلص (٠ = مفيش رد خالص)، وبعدها ٢٠٠
      const q = ctl.down && ctl.down[url];
      if (q && q.length) { const code = q.shift() as number; if (!code) throw new TypeError('connection reset'); return new Response('down', { status: code }); }
      return (ctl.broken || []).indexOf(url) > -1 ? new Response('gone', { status: 404 }) : new Response('ok', { status: 200 });
    }
    const mr = meta(url, init);
    // ctl.appUsage = استهلاك حد Meta للتطبيق كله في ترويسة كل رد (x-app-usage)
    if (mr && ctl.appUsage != null) {
      const h = new Headers(mr.headers);
      h.set('x-app-usage', JSON.stringify({ call_count: ctl.appUsage, total_cputime: 1, total_time: 1 }));
      return new Response(mr.body, { status: mr.status, headers: h });
    }
    return mr || eng(url) || json({ message: 'unexpected ' + url }, 500);
  });
  browserGuards();
  // الحجز زي digest_claim الحقيقية: الصف نفسه بيتحجز (claimed_until ٣ دقايق)، والمُشغّل لازم يفكّه في الآخر
  const claim = (urgent = true, need: string | null = null) => {
    Object.assign(st.user_digest_accounts[0], { claimed_until: new Date(Date.now() + 180000).toISOString() }, need ? { need_summary: need } : {});
    claims.push(claimRow(st.user_digest_accounts[0], urgent));
  };
  return { st, seen, mails, probes, vaultErrors, errs, ctl, claim, claimArgs, claims };
}
// الساعة متثبّتة، والسجل بيتجمع (الأخطاء بتطلع في رسالة الفشل)، وكل حاجة بترجع زي ما كانت. at() = الساعة دلوقتي في الاختبار
async function withRunWorld(fn: (w: Awaited<ReturnType<typeof runWorld>>) => Promise<void>) {
  const undo = fixedClock(RUN_NOW), realErr = console.error;
  const w = await runWorld();
  console.error = (...a: unknown[]) => { w.errs.push(a.map(String).join(' ')); };
  try { await fn(w); } finally { console.error = realErr; restoreFetch(); undo(); }
}
Deno.test('المُشغّل كله (runAll) لحساب Meta: إعلان صرف ضعف أقصى التكلفة من غير طلبات — بيتحط في الطابور، والتشغيل الجاي بيبعته مرة واحدة، وبعدها «قائم» من غير رسالة', async () => {
  await withRunWorld(async (w) => {
    // ١) الفحص: الإعلان المهدر عاجل (أقصى تكلفة ٢٠ للطلب)، وبيتحط في الطابور — مفيش رسالة في نفس التشغيل (الإرسال من الطابور أول كل تشغيل)
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.users, r1.claimed, r1.outcomes, r1.sent], [1, 1, { 'meta:ok': 1 }, {}], 'run 1 — log: ' + w.errs.join(' | '));
    assertEquals(w.mails.length, 0, 'nothing sent in the same run');
    const q1 = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1.length, 1, 'one urgent section waiting: ' + JSON.stringify(w.st.digest_outbox).slice(0, 400));
    assertEquals(q1[0].payload.fresh.map((a: any) => [a.adId, a.code]), [['waste', 'waste']], 'the wasting ad, urgent');
    assertEquals(q1[0].marks.map((m: any) => [m.kind, m.object_id, m.times_sent]), [[familyOf('waste'), 'waste', 1]], 'its mark waits for the mail');
    assertEquals(w.st.user_alert_marks, [], 'no mark saved before the mail goes out');
    const a1 = w.st.user_digest_accounts[0];
    assertEquals([a1.claimed_until, a1.retry_after, a1.checked_at, a1.edits_at], [null, null, RUN_NOW, RUN_NOW], 'claim released, checked now, edit log read now');
    const graphCalls = w.seen.filter((x) => x.indexOf('graph ') === 0);
    assert(graphCalls.length > 4 && graphCalls.every((x) => x.endsWith('token=true')), 'every Graph call with the stored token: ' + graphCalls.join(', '));
    assertEquals(w.probes.slice().sort(), ['https://shop.example/p-good1', 'https://shop.example/p-good2', 'https://shop.example/p-waste'], 'the landing pages are checked');
    assertEquals([w.vaultErrors, w.errs], [[], []]);

    // ٢) التشغيل الجاي: الرسالة مرة واحدة للمستخدم، والبصمة بعد الإرسال بس، والطابور فاضي
    const r2 = await runAll('runner-key');
    assertEquals([r2.claimed, r2.sent], [0, { 'urgent-sent': 1 }], 'run 2 — log: ' + w.errs.join(' | '));
    assertEquals(w.mails.length, 1);
    const m = w.mails[0];
    assertEquals(m.to, ['owner@store.example']);
    assert(String(m.html).indexOf('Ad waste') > -1 && String(m.html).indexOf('Store One') > -1, 'the ad and the account in the mail: ' + String(m.text).slice(0, 300));
    assert(String(m.headers && m.headers['List-Unsubscribe']).indexOf('https://adscenter.online/stop?u=' + RUN_U + '&s=') === 1, 'one-click stop header for this user');
    assertEquals(w.st.digest_outbox, [], 'the queue is empty after sending');
    assertEquals(w.st.user_alert_marks.map((x) => [x.user_id, x.platform, x.account_id, x.kind, x.object_id, x.times_sent, x.resolved_at]),
      [[RUN_U, 'meta', 'act_1', familyOf('waste'), 'waste', 1, null]], 'the mark is saved once the mail is out');
    assertEquals(w.st.send_log.map((x) => [x.type, x.status]), [['urgent', 'sent']]);

    // ٣) فحص تاني بعدها والمشكلة لسه قائمة: مش جديد ولا وقت التذكير (يومين) — بيتسجّل إنه لسه ظاهر، وصف «قائم» من غير رسالة لوحده
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals([r3.claimed, r3.outcomes, r3.sent], [1, { 'meta:ok': 1 }, {}], 'run 3 — log: ' + w.errs.join(' | '));
    assertEquals(w.st.digest_outbox.map((r) => [r.kind, r.period, (r.payload.ongoing || []).length]), [['urgent', 'ctx', 1]], 'ongoing context only');
    const r4 = await runAll('runner-key');
    assertEquals([r4.claimed, r4.sent, w.mails.length], [0, {}, 1], 'context alone is not a message');
    assertEquals(w.errs, []);
  });
});
// «ما حققته» على الخادم (٧ ديسمبر ٢٠٢٦ — قرار صاحب المنتج: «خادم البريد يسجّل المشكلات»): الفحص العاجل بيسجّل اللي رصده (رصد خادم ببدايته
// الحقيقية وأيامه والإعدادات اللي اتحكم بيها)، والرسالة العاجلة لما تتبعت بتخلّي وقت تنبيهه وقت الإرسال. والتسجيل مش شغّال (value.ts valueOn) = مفيش أي كتابة
// (الاختبارات اللي فوق والتسجيل مش شغّال: لو المُشغّل لمس جداول «ما حققته» القاعدة الوهمية كانت هترمي، والسجل مكانش هيبقى فاضي)
Deno.test('المُشغّل كله لحساب Meta — «ما حققته»: الفحص العاجل بيسجّل المشكلة ببدايتها الحقيقية وأيامها، ووصول الرسالة بيخلّي وقت تنبيهها وقت الإرسال', async () => {
  await withRunWorld(async (w) => {
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, w.errs], [{ 'meta:ok': 1 }, []], 'run 1');
    const p = w.st.value_problems;
    assertEquals(p.map((x) => [x.store_id, x.user_id, x.platform, x.account_id, x.ad_id, x.ad_type, x.kind, x.status, x.started_on, x.alert_source, x.detected_at,
      x.alerted_at, x.tz, x.currency, x.settings]),
      [[null, RUN_U, 'meta', 'act_1', 'waste', 'sales', 'no_result', 'open', '2026-11-15', 'server', RUN_NOW, RUN_NOW, 'Asia/Riyadh', 'SAR', { maxCost: { purchase: 20 } }]],
      'detected by the email check: the real start is the first day without sales, judged with the settings the alert used');
    assertEquals(w.st.value_problem_days.map((d) => [d.day, d.spend, d.sales, d.loss]),
      [['2026-11-12', 100, 300, 0], ['2026-11-13', 100, 300, 0], ['2026-11-14', 100, 300, 0], ['2026-11-15', 100, 0, 100], ['2026-11-16', 100, 0, 100],
        ['2026-11-17', 100, 0, 100], ['2026-11-18', 20, 0, 20]], 'its days from three before the start, today so far');
    assertEquals([p[0].lost, p[0].lost_before], [320, 300]);
    // التشغيل الجاي (بعد ١٠ دقايق): الرسالة اتبعتت = وقت التنبيه وقت الإرسال ومصدره البريد، ووقت الرصد زي ما هو
    fixedClock('2026-11-18T07:15:00.000Z');
    const r2 = await runAll('runner-key');
    assertEquals([r2.sent, w.mails.length], [{ 'urgent-sent': 1 }, 1]);
    assertEquals([p[0].alert_source, p[0].alerted_at, p[0].detected_at], ['email', '2026-11-18T07:15:00.000Z', RUN_NOW]);
    assertEquals(w.errs, []);
  });
});
// التسجيل لوحده (٨ ديسمبر ٢٠٢٦): ملاحظته ظهرت له بس (من غير ضغطة) = الفحص العاجل بيسجّل. ويوم تسجيل الحساب: مشكلة قايمة قبله بتتحسب من يومه (بتوقيت
// الحساب)، ومن غير ما نعرفه مفيش مشكلة جديدة ولا خطأ
Deno.test('المُشغّل — «ما حققته» من غير ضغطة: ظهور الملاحظة كفاية لـ Meta، والبداية مبتعدّيش يوم تسجيل الحساب، ومن غير يوم التسجيل مفيش مشكلة جديدة', async () => {
  for (const [since, want] of [[undefined, ['2026-11-15', '2025-12-31']], ['2026-11-16T22:00:00Z', ['2026-11-17', '2026-11-16']], [null, null]] as
    [string | null | undefined, string[] | null][]) {
    await withRunWorld(async (w) => {
      Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[] });
      w.st.user_settings[0].settings.prefs = { valueSeen3: true };
      w.ctl.since = since;
      w.claim();
      const r1 = await runAll('runner-key');
      assertEquals([r1.outcomes, w.errs], [{ 'meta:ok': 1 }, []], String(since));
      assertEquals(w.st.value_problems.map((x) => [x.started_on, x.after_on]), want ? [want] : [], String(since));
    });
  }
});
// «ما حققته»: القراءة اليومية للحسابات المتابَعة (٧ ديسمبر ٢٠٢٦ — «الخادم يقرأ كل حساب يومياً»): حساب Meta اتفتح في Ads Center بعد الموافقة
const valueRow = (extra: Row = {}): Row => ({ user_id: RUN_U, platform: 'meta', account_id: 'act_1', store_id: null, tz: 'Asia/Riyadh', read_on: null, ...extra });
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Meta: المشكلات وأيامها، والبداية الحقيقية من أيام أقدم من الكروت، والتصرّف من سجل التعديلات، والقراءة الجاية بكرة', async () => {
  await withRunWorld(async (w) => {
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[], value_accounts: [valueRow({ status: 'ok' })] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    // إعلان صارف من غير ولا طلب من ٤ نوفمبر (مش في قائمة الشغّالة — بيتجاب برقمه)
    w.ctl.byId = [{ ...metaRunData().ads[0], id: 'dead', name: 'Ad dead', creative: { title: 'T dead', body: 'B', object_story_spec: { link_data: { link: 'https://shop.example/p-dead' } } } }];
    w.ctl.extraDaily = Array.from({ length: 15 }, (_, i) => ({ ad_id: 'dead', date_start: '2026-11-' + String(4 + i).padStart(2, '0'), spend: '100', actions: [], action_values: [] }));
    w.ctl.valueClaims = [valueRow()];
    const r1 = await runAll('runner-key');
    assertEquals([r1.value, w.errs], [{ 'meta:ok': 1 }, []], 'read 1');
    const by = (ad: string) => w.st.value_problems.filter((x) => x.ad_id === ad)[0];
    assertEquals([by('waste').started_on, by('waste').alert_source, by('dead').started_on, by('dead').kind], ['2026-11-15', 'server', '2026-11-11', 'no_result'],
      'the dead ad starts at the edge of the card window for now');
    const acc = w.st.value_accounts[0];
    assertEquals([acc.read_on, acc.next_at, acc.status, acc.claimed_until, acc.tz], ['2026-11-18', '2026-11-18T22:05:00.000Z', 'ok', null, 'Asia/Riyadh'],
      'read today; the next read at 1am tomorrow there');
    // القراءة التانية: الأيام الأقدم من الكروت بتلاقي البداية الحقيقية (٤ نوفمبر)، والإيقاف بعد التنبيه = «عولجت»
    fixedClock('2026-11-18T08:03:00.000Z');   // مش أول دقيقتين في العشرة (تذكير طلبات الانضمام)
    w.ctl.activities = [{ event_type: 'update_ad_run_status', event_time: '2026-11-18T07:30:00+0000', object_id: 'waste', object_name: 'Ad waste', object_type: 'ADGROUP',
      extra_data: JSON.stringify({ old_value: 'ACTIVE', new_value: 'PAUSED' }), actor_name: 'Sara' }];
    w.ctl.valueClaims = [valueRow()];
    const r2 = await runAll('runner-key');
    assertEquals([r2.value, w.errs], [{ 'meta:ok': 1 }, []], 'read 2');
    assertEquals([by('dead').started_on, by('dead').lost], ['2026-11-04', 1500], 'the real start from the older days');
    const deadDays = w.st.value_problem_days.filter((d) => d.problem_id === by('dead').id).map((d) => d.day).sort();
    assertEquals([deadDays[0], deadDays.length], ['2026-11-01', 18], 'its days from three before the real start');
    assertEquals([by('waste').status, by('waste').handled_at, by('waste').action_kind, by('waste').action_level], ['handled', '2026-11-18T07:30:00.000Z', 'pause', 'ad']);
  });
});
// سجل التعديلات بيتطلب من آخر مراجعة ليه (log_until)، مش من التنبيه كل يوم: مشكلة من ٤ شهور سجلها الأول مش محتاجينه، وMeta بترجّع ٣٠ يوم بالكتير هنا
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Meta: سجل التعديلات من أقدم مشكلة لسه محتاجاه (آخر مراجعة ليه أو تنبيهها)، والتصرّف بيتشاف حتى لو المشكلة أقدم من السجل', async () => {
  await withRunWorld(async (w) => {
    const P = (id: number, ad: string, at: string, x: Row = {}): Row => ({ id, store_id: null, user_id: RUN_U, platform: 'meta', account_id: 'act_1', ad_id: ad, ad_name: 'Ad ' + ad, adset_id: 's1', campaign_id: 'c1',
      campaign_name: 'Camp', ad_type: 'sales', kind: 'no_result', status: 'open', tz: 'Asia/Riyadh', currency: 'SAR', settings: {}, started_on: at, detected_at: at + 'T08:00:00.000Z', alerted_at: at + 'T08:00:00.000Z',
      alert_source: 'app', ...VALUE_ROW, seen_on: '2026-11-17', legacy: false, ...x });
    // ٢: خلصت والسجل اتراجع بعدها — مش محتاجاه. ١: من ٤ شهور، وآخر مراجعة لسجلها ١٧ نوفمبر الساعة ١٠ بالرياض
    Object.assign(w.st, { value_problem_days: [] as Row[], value_accounts: [valueRow({ status: 'ok' })], value_problems: [P(1, 'waste', '2026-07-20', { log_until: '2026-11-17T07:00:00.000Z' }),
      P(2, 'good1', '2026-11-01', { status: 'ended', ended_on: '2026-11-04', cleared_at: '2026-11-05T09:00:00.000Z', log_until: '2026-11-06T09:00:00.000Z' })] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.ctl.activities = [{ event_type: 'update_ad_run_status', event_time: '2026-11-17T20:00:00+0000', object_id: 'waste', object_name: 'Ad waste', object_type: 'ADGROUP',
      extra_data: JSON.stringify({ old_value: 'ACTIVE', new_value: 'PAUSED' }), actor_name: 'Sara' }];
    const read = async () => { w.ctl.valueClaims = [valueRow()]; const r = await runAll('runner-key'); return [r.value, w.seen.filter((x) => x.indexOf('activities ') === 0).pop()]; };
    assertEquals(await read(), [{ 'meta:ok': 1 }, 'activities 2026-11-16'], 'from its last review (Meta is asked one day earlier for the time zones)');
    const by = (id: number) => w.st.value_problems.filter((x) => x.id === id)[0];
    assertEquals([by(1).status, by(1).handled_at, by(2).handled_at], ['handled', '2026-11-17T20:00:00.000Z', null]);
    // مشكلة جديدة سجلها لسه متراجعش من تنبيهها: من يوم تنبيهها
    w.st.value_problems.push(P(3, 'good2', '2026-11-10'));
    assertEquals([await read(), w.errs], [[{ 'meta:ok': 1 }, 'activities 2026-11-09'], []]);
  });
});
// التصميم المعتمد: «يوم التصرّف يُقسم بأرقام الساعات من المنصة إن توفرت» — خفض ميزانية ١٧ نوفمبر ١٢:٣٠ بالرياض، والإعلان كمّل صرف بعده
Deno.test('المُشغّل — «ما حققته» القراءة اليومية: يوم التصرّف بيتقسم بإنفاق ساعاته من Meta مرة واحدة — اللي اتصرف بعد خفض الميزانية مش «ضاع قبله»، وطلب فشل أو إيقاف = اليوم كله', async () => {
  await withRunWorld(async (w) => {
    const P = (id: number, ad: string, kind: string, at: string): Row => ({ id, store_id: null, user_id: RUN_U, platform: 'meta', account_id: 'act_1', ad_id: ad, ad_name: 'Ad ' + ad,
      adset_id: 's1', campaign_id: 'c1', campaign_name: 'Camp', ad_type: 'results', kind: 'no_result', status: 'handled', tz: 'Asia/Riyadh', currency: 'SAR', settings: {},
      started_on: '2026-11-15', detected_at: '2026-11-16T08:00:00.000Z', alerted_at: '2026-11-16T08:00:00.000Z', alert_source: 'app', ...VALUE_ROW, handled_at: at, action_kind: kind,
      action_level: 'ad', legacy: false });
    // إيقاف، وتعديل النهارده (يومه لسه مخلصش): مبيتطلبوش. وإعلان مالوش صفوف بالساعة (gone): اليوم كله، وبيتحفظ
    Object.assign(w.st, { value_problems: [P(1, 'waste', 'budget', '2026-11-17T09:30:00.000Z'), P(2, 'good1', 'pause', '2026-11-17T09:30:00.000Z'), P(3, 'good2', 'bid', '2026-11-18T05:00:00.000Z'),
      P(4, 'gone', 'bid', '2026-11-17T09:30:00.000Z')],
      value_problem_days: [] as Row[], value_accounts: [valueRow({ status: 'ok' })] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    const by = (id: number) => w.st.value_problems.filter((x) => x.id === id)[0], asked = () => w.seen.filter((x) => x.indexOf('hourly ') === 0);
    const read = async (at: string) => { fixedClock(at); w.ctl.valueClaims = [valueRow()]; return (await runAll('runner-key')).value; };
    assertEquals([await read('2026-11-18T07:05:00.000Z'), by(1).action_share, by(1).lost, asked()], [{ 'meta:ok': 1 }, null, 300, ['hourly ad 2026-11-17 waste,gone']],
      'the hours request failed: the action day whole for now');
    const h = (from: number, spend: string, ad = 'waste') => ({ ad_id: ad, spend, hourly_stats_aggregated_by_advertiser_time_zone: String(from).padStart(2, '0') + ':00:00 - ' + String(from).padStart(2, '0') + ':59:59' });
    w.ctl.hourly = [h(10, '40'), h(12, '20'), h(15, '40'), h(9, '500', 'other')];
    assertEquals([await read('2026-11-18T08:05:00.000Z'), by(1).action_share, by(1).lost, asked().length], [{ 'meta:ok': 1 }, 0.5, 250, 2], '40 before noon + half of the 12–13 hour: half of the day');
    await read('2026-11-18T09:05:00.000Z');
    assertEquals([asked().length, by(2).action_share, by(3).action_share, by(4).action_share, w.errs], [2, null, null, 1, []], 'kept on the problem: asked once, and never for a pause or today');
  });
});
Deno.test('المُشغّل — «ما حققته» القراءة اليومية: من غير صلاحية = «الوصول ضاع» من غير طلب لـ Meta؛ حساب المتجر اتقرا النهارده من عضو تاني = مرة واحدة للسجل؛ ومن غير الموافقة = مفيش قراءة', async () => {
  await withRunWorld(async (w) => {
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[], value_accounts: [valueRow({ status: 'ok' })] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.ctl.vault = 'none';
    w.ctl.valueClaims = [valueRow()];
    const graph0 = w.seen.filter((x) => x.indexOf('graph ') === 0).length;
    const r1 = await runAll('runner-key');
    assertEquals([r1.value, w.st.value_accounts[0].status, w.st.value_accounts[0].error], [{ 'meta:lost': 1 }, 'lost', 'no stored access']);
    assertEquals(w.seen.filter((x) => x.indexOf('graph ') === 0).length, graph0, 'no Meta call');
    // المستخدم ضغط «أوقف القراءة اليومية» بعد ما الحساب اتحجز: نتيجة القراءة مبترجّعش المتابعة ولا بتغيّر حالتها
    w.st.value_accounts[0].status = 'off';
    w.ctl.valueClaims = [valueRow()];
    await runAll('runner-key');
    assertEquals(w.st.value_accounts[0].status, 'off', 'stopped while being read: stays stopped');
    w.st.value_accounts[0].status = 'ok';
    // حساب المتجر: عضو تاني قراه النهارده — نفس السجل، فمفيش قراءة تانية
    const SX = '0d0d0d0d-0000-4000-8000-000000000001', OTHER = '0d0d0d0d-0000-4000-8000-000000000002';
    w.st.stores.push({ id: SX, name: 'S', owner_id: RUN_U, created_at: '2026-11-01' });
    w.st.store_accounts.push({ store_id: SX, platform: 'meta', account_id: 'act_1' });
    w.st.value_accounts.push({ user_id: OTHER, platform: 'meta', account_id: 'act_1', store_id: SX, tz: 'Asia/Riyadh', read_on: '2026-11-18', status: 'ok' });
    w.ctl.vault = 'ok';
    w.ctl.valueClaims = [valueRow()];
    const r2 = await runAll('runner-key');
    assertEquals([r2.value, w.st.value_accounts[0].read_on, w.st.value_accounts[0].store_id, w.st.value_problems.length], [{ 'meta:shared': 1 }, '2026-11-18', SX, 0]);
    assertEquals(w.seen.filter((x) => x.indexOf('graph ') === 0).length, graph0, 'still no Meta call');
    // من غير الموافقة الجديدة: مفيش قراءة ولا تسجيل
    w.st.user_settings[0].settings.prefs = {};
    w.ctl.valueClaims = [valueRow({ store_id: SX })];
    const r3 = await runAll('runner-key');
    assertEquals([r3.value, w.st.value_problems.length], [{ 'meta:consent': 1 }, 0]);
    // ومتابعته بتتشال (وقّف التسجيل كله وخطوة وقعت في النص)، وصلاحيته لسه للملخص بالبريد — وعضو المتجر التاني زي ما هو
    assertEquals([w.st.value_accounts.map((x: Row) => x.user_id), w.seen.indexOf('POST rpc/vault_user_delete')], [[OTHER], -1]);
    // من غير الملخص: الصلاحية بتتمسح كمان
    w.st.value_accounts.push(valueRow({ status: 'ok' }));
    w.st.user_digest_accounts = [];
    w.ctl.valueClaims = [valueRow()];
    await runAll('runner-key');
    assertEquals([w.st.value_accounts.length, w.seen.indexOf('POST rpc/vault_user_delete') > -1], [1, true]);
    assertEquals(w.errs, []);
  });
});
// الوصول (lostAccess / accessMarks): رسالة «الوصول» على طول (مش من الطابور) مرة واحدة وتذكير واحد بعد يومين — وبالنهار بس. حجز الملخص ممكن
// يبقى بالليل، وكانت الرسالة بتطلع ساعتها (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢٠)
Deno.test('المُشغّل كله لحساب Meta — الوصول: عطل مؤقت = بعد ١٠ دقايق من غير رسالة؛ المفتاح اترفض = رسالة «الوصول» بالنهار بس، مرة وتذكير بعد يومين؛ ورجع = البصمة بتتقفل', async () => {
  await withRunWorld(async (w) => {
    const at = (iso: string) => { fixedClock(iso); };
    // ١) عطل مؤقت عند Meta: مفيش رسالة ولا بصمة ولا طابور، والحساب بيرجع بعد ١٠ دقايق — مش «الوصول ضاع»
    w.ctl.account = () => json({ error: { code: 2, message: 'Service temporarily unavailable' } }, 500);
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, w.mails.length, w.st.user_alert_marks.length, w.st.digest_outbox.length, w.vaultErrors], [{ 'meta:meta-retry': 1 }, 0, 0, 0, []],
      'transient — log: ' + w.errs.join(' | '));
    const a = w.st.user_digest_accounts[0];
    assertEquals([a.claimed_until, a.retry_after, a.checked_at], [null, '2026-11-18T07:15:00.000Z', RUN_NOW], 'back in ten minutes');
    // ٢) Meta رفضت المفتاح (١٩٠) في حجز ملخص بالليل (٠٠:٣٥ بالرياض — مفيش فحص عاجل، ومش دقيقة تذكير الانضمام): السبب بيتسجّل، والقسم «لم نستطع قراءة الأرقام»، ومفيش رسالة
    w.ctl.account = () => json({ error: { code: 190, message: 'Error validating access token' } }, 400);
    at('2026-11-18T21:35:00.000Z');
    w.claim(false, '2026-11-15..2026-11-17');
    const r2 = await runAll('runner-key');
    assertEquals([r2.outcomes, w.vaultErrors, w.mails.length, w.st.user_alert_marks.length], [{ 'meta:lost': 1 }, ['meta rejected stored token'], 0, 0],
      'night: no mail — log: ' + w.errs.join(' | '));
    assertEquals(w.st.digest_outbox.map((r) => [r.kind, r.period, r.payload.missing]), [['summary', '2026-11-15..2026-11-17', true]], 'the summary says the numbers could not be read');
    assertEquals([w.st.user_digest_accounts[0].need_summary, w.st.user_digest_accounts[0].retry_after], [null, null]);
    // ٣) أول فحص عاجل الصبح (١٠:٠٥): رسالة «الوصول» على طول، وبصمتها
    at('2026-11-19T07:05:00.000Z');
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals([r3.outcomes, w.mails.length], [{ 'meta:lost': 1 }, 1], 'day: the access mail — log: ' + w.errs.join(' | '));
    assert(String(w.mails[0].html).indexOf('Store One') > -1, 'the account name in the mail: ' + String(w.mails[0].subject));
    assertEquals(w.mails[0].to, ['owner@store.example']);
    assertEquals(w.st.user_alert_marks.map((m) => [m.kind, m.object_id, m.times_sent, m.resolved_at]), [['connection', '', 1, null]]);
    // ٤) لسه مرفوض بعد ساعة: مفيش رسالة تانية؛ التذكير الوحيد بعد يومين بالظبط؛ وبعده مفيش
    at('2026-11-19T08:05:00.000Z'); w.claim(); await runAll('runner-key');
    assertEquals([w.mails.length, w.st.user_alert_marks[0].last_seen_at], [1, '2026-11-19T08:05:00.000Z'], 'no second mail within two days, still seen');
    at('2026-11-21T07:05:00.000Z'); w.claim(); await runAll('runner-key');
    assertEquals([w.mails.length, w.st.user_alert_marks[0].times_sent], [2, 2], 'one reminder after two days');
    at('2026-11-23T07:05:00.000Z'); w.claim(); await runAll('runner-key');
    assertEquals(w.mails.length, 2, 'and nothing after that');
    // ٥) الوصول رجع: بصمة «الوصول» بتتقفل والفحص بيكمّل عادي
    w.ctl.account = undefined;
    at('2026-11-23T08:05:00.000Z'); w.claim();
    const r5 = await runAll('runner-key');
    assertEquals(r5.outcomes, { 'meta:ok': 1 }, 'log: ' + w.errs.join(' | '));
    assertEquals(w.st.user_alert_marks.map((m) => [m.kind, m.resolved_at]), [['connection', '2026-11-23T08:05:00.000Z']], 'the access mark is closed');
    assertEquals([w.mails.length, w.errs], [2, []]);
  });
});
Deno.test('المُشغّل كله لحساب Meta — المفتاح المحفوظ: مبيتفكّش = عطل عندنا (مفيش رسالة للعميل ولا طلب لـ Meta)؛ مفيش مفتاح خالص = رسالة «الوصول»', async () => {
  await withRunWorld(async (w) => {
    w.ctl.vault = 'garbage';
    w.claim(true, '2026-11-15..2026-11-17');
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, w.vaultErrors, w.mails.length, w.st.user_alert_marks.length], [{ 'meta:decrypt-failed': 1 }, ['decrypt failed'], 0, 0],
      'log: ' + w.errs.join(' | '));
    assertEquals([w.st.user_digest_accounts[0].retry_after, w.st.user_digest_accounts[0].need_summary], [null, null], 'not a retry, and the summary does not wait for it');
    assertEquals(w.st.digest_outbox.map((r) => [r.kind, r.payload.missing]), [['summary', true]], 'its summary section says the numbers could not be read');
    w.st.digest_outbox = [];
    w.ctl.vault = 'none';
    w.claim();
    const r2 = await runAll('runner-key');
    assertEquals([r2.outcomes, w.mails.length, w.st.user_alert_marks.map((m) => m.kind)], [{ 'meta:lost': 1 }, 1, ['connection']], 'log: ' + w.errs.join(' | '));
    assertEquals(w.seen.filter((x) => x.indexOf('graph ') === 0), [], 'Meta is never asked without a usable key');
    assertEquals(w.errs, []);
  });
});
// Snapchat من طريق الـ Worker (Live/api/digest-fetch.js): النسخة المقفولة بتروح له ويرجّع { status, data, sealed } — النسخة الجديدة بتتقفل تاني
// بنفس الربط (sealedAad) وبتتحفظ مكان القديمة (vault_sealed_rotate)، والطلبات اللي بعدها بيها. ٤٠١ AUTH أو رد Snapchat ٤٠١/٤٠٣ = الوصول ضاع
const SNAP_SEALED_1 = 'snap-sealed-v1', SNAP_SEALED_2 = 'snap-sealed-v2';
// نفس حالة Meta: إعلانين كويسين، وإعلان صرف ٣٢٠ من غير طلب ٣ أيام — بشكل رد api/snapchat-ads-fetch.js (المبالغ بالمليون)
function snapRunPayload(extra: Row = {}) {
  const M = 1000000, n = (v: number) => [v, v, v, v, v, v, v];
  const row = (id: string, spend: number[], buys: number[]) => ({ id, timeseries: RUN_KEYS.map((k, i) => ({ start_time: k + 'T00:00:00.000+03:00',
    stats: { spend: spend[i] * M, swipes: 40, conversion_purchases: buys[i], conversion_purchases_value: buys[i] * 60 * M } })) });
  const ad = (id: string) => ({ ad: { id, name: 'Snap ' + id, status: 'ACTIVE', ad_squad_id: 'sq1', creative_id: 'cr-' + id, created_at: '2026-09-01T00:00:00.000Z' } });
  return {
    ads: [ad('sgood1'), ad('sgood2'), ad('swaste')],
    creatives: { 'cr-sgood1': { url: 'https://shop.example/s-sgood1' }, 'cr-sgood2': { url: 'https://shop.example/s-sgood2' }, 'cr-swaste': { url: 'https://shop.example/s-swaste' } },
    media: null,
    squads: [{ id: 'sq1', name: 'Squad', campaign_id: 'sc1', optimization_goal: 'PIXEL_PURCHASE', status: 'ACTIVE' }],
    campaigns: [{ id: 'sc1', name: 'Snap camp', status: 'ACTIVE' }],
    stats: { timeseries_stats: [{ timeseries_stat: { breakdown_stats: { ad: [row('sgood1', n(100), n(5)), row('sgood2', n(100), n(5)),
      row('swaste', [100, 100, 100, 100, 100, 100, 20], [5, 5, 5, 0, 0, 0, 0])] } } }] },
    statsError: null, periodStats: null, storeStats: null, periodStoreStats: null, period: null,
    range: { since: '2026-11-11', until: '2026-11-18', timeZone: 'Asia/Riyadh' }, account: { timezone: 'Asia/Riyadh', currency: 'SAR' }, ...extra
  };
}
// رد الإعلانات لفترة الملخص: الإعلانين الكويسين ١٠٠ و٥ طلبات كل يوم، والمهدر ١٠٠ من غير طلبات — يوم بيوم زي الـ Worker الحقيقي
function snapPeriodPayload(since: string, until: string) {
  const M = 1000000, keys: string[] = [];
  for (let d = Date.parse(since + 'T00:00:00Z'); d <= Date.parse(until + 'T00:00:00Z'); d += 86400000) keys.push(new Date(d).toISOString().slice(0, 10));
  const row = (id: string, buys: number) => ({ id, timeseries: keys.map((k) => ({ start_time: k + 'T00:00:00.000+03:00',
    stats: { spend: 100 * M, swipes: 40, conversion_purchases: buys, conversion_purchases_value: buys * 60 * M } })) });
  return snapRunPayload({ periodStats: { timeseries_stats: [{ timeseries_stat: { breakdown_stats: { ad: [row('sgood1', 5), row('sgood2', 5), row('swaste', 0)] } } }] },
    period: { since, until, timeZone: 'Asia/Riyadh', isDefault: false } });
}
async function snapWorld() {
  const st = runState(), seen: string[] = [], mails: any[] = [], probes: string[] = [], vaultErrors: string[] = [], errs: string[] = [], claims: Row[] = [], rotations: Row[] = [];
  st.user_digest_accounts = [{ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', name: 'Snap Store', checked_at: '2026-11-18T06:00:00.000Z', claimed_until: null,
    need_summary: null, need_monthly: null, edits_at: null, retry_after: null }];
  st.user_settings = [{ user_id: RUN_U, settings: { acct: { 'snapchat:S1': { maxCost: { purchase: 20 } } } } }];
  // noPersonal = مفيش نسخة شخصية محفوظة؛ storeAuth = Snapchat رفضت ربط المتجر وقت التجديد (الـ Worker بيرجّع AUTH — المرحلة ٤)
  // storeStatus = رد Snapchat نفسها على طلب الربط (٤٠٣ = اللي ربط المتجر مبقاش شايف الحساب)
  const ctl: { worker?: (body: any) => Response; expired?: boolean; garbage?: boolean; payload: Row; periodShift?: 'since' | 'until'; noPersonal?: boolean; storeAuth?: boolean;
    storeStatus?: number; valueClaims?: Row[] } = { payload: snapRunPayload() };
  const aad = sealedAad(RUN_U, 'snapchat', 'S1'), first = await seal(SNAP_SEALED_1, aad), eng = await engineFiles();
  // النسخة المحفوظة: vault_sealed_rotate بيبدّلها زي قاعدة البيانات الحقيقية، فالفحص الجاي بياخد الجديدة
  let stored = { ct: first.ct, iv: first.iv };
  const rest = fakeRest(st, {
    digest_claim: () => { const a = claims.shift(); return a ? [a] : []; },
    // مفتاح المُشغّل عند Cloudflare (connect.ts runnerKey — ربط المتجر)
    runner_key_get: () => 'runner-key-0123456789abcdef0123456789abcdef',
    vault_sealed_get: (x) => (!ctl.noPersonal && x.p_user === RUN_U && x.p_platform === 'snapchat' && x.p_account === 'S1'
      // ctl.garbage = النسخة المحفوظة مبتتفكش (مفتاح التشفير اتغيّر أو الصف اتلخبط)
      ? [{ ciphertext: ctl.garbage ? 'AAAA' : stored.ct, iv: ctl.garbage ? 'BBBBBBBBBBBBBBBB' : stored.iv, expires_at: ctl.expired ? '2026-11-17T00:00:00Z' : '2027-01-15T00:00:00Z' }] : []),
    vault_sealed_rotate: (x) => { rotations.push(x); stored = { ct: x.p_cipher, iv: x.p_iv }; return null; },
    vault_sealed_mark_error: (x) => { vaultErrors.push(x.p_error); return null; },
    // «ما حققته»: حجز القراءة اليومية — ctl.valueClaims بالترتيب، بمنصات الطلب بس (claimValue)
    value_claim: (x) => claimValue(ctl.valueClaims, x),
    beat: () => null
  }, seen);
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    if (url.indexOf('/rest/v1/') > -1) return rest(url, init);
    if (url.indexOf('https://api.resend.com/') === 0) { mails.push(JSON.parse(String(init && init.body))); return json({ id: 'mail-' + mails.length }); }
    if (url.indexOf('https://shop.example/') === 0) { probes.push(url); return new Response('ok', { status: 200 }); }
    if (url === 'https://adscenter.online/api/digest-fetch') {
      const body = JSON.parse(String(init && init.body)), h = ((init && init.headers) || {}) as Record<string, string>;
      seen.push('worker ' + body.call.action + ' key=' + (h['x-runner-key'] === 'runner-key') + ' user=' + (body.user === RUN_U) + ' sealed=' + body.sealed);
      if (ctl.worker) return ctl.worker(body);
      // فترة الملخص (preset custom): زي api/snapchat-ads-fetch.js — أرقام الفترة يوم بيوم (timeseries_stats) ومعاها المدى (period)
      if (body.call.action === 'ads' && body.call.period && body.call.period.preset === 'custom') {
        const pp: Row = snapPeriodPayload(body.call.period.since, body.call.period.until);
        // ctl.periodShift: فترة غير اللي اتطلبت — من أولها أو من آخرها
        if (ctl.periodShift) pp.period = { ...pp.period, [ctl.periodShift]: ctl.periodShift === 'since' ? '2026-11-14' : '2026-11-22' };
        return json({ status: 200, data: pp, sealed: SNAP_SEALED_2 });
      }
      if (body.call.action === 'ads') return json({ status: 200, data: ctl.payload, sealed: SNAP_SEALED_2 });
      if (body.call.action === 'diagnosis') return json({ status: 200, data: { daily: [], dims: [], plat: null, numbers: null }, sealed: body.sealed });
      if (body.call.action === 'changes') return json({ status: 200, data: { changes: [], done: [] }, sealed: body.sealed });
      return json({ error: 'unexpected', code: 'SERVER' }, 500);
    }
    // ربط المتجر (Live/api/store-fetch.js — المرحلة ٤): نفس دالة Snapchat بنفس الباراميترات؛ بالنسخة = تجديد (نسخة جديدة + مفتاح جلسة للكاش)،
    // وبمفتاح الجلسة = الطلب بس. storeAuth = Snapchat رفضت الربط (AUTH — الربط بيتمسح)
    if (url === 'https://adscenter.online/api/store-fetch') {
      const body = JSON.parse(String(init && init.body)), p = body.params || {};
      seen.push('store ' + p.action + ' ' + (body.sealed ? 'sealed=' + body.sealed : 'access=' + body.access) + ' store=' + body.store);
      if (ctl.storeAuth && body.sealed) return json({ error: 'auth', code: 'AUTH' }, 401);
      if (ctl.storeStatus) {
        const no = { request_status: 'ERROR', debug_message: 'no access to this ad account' };
        return json(body.sealed ? { status: ctl.storeStatus, data: no, sealed: 'store-sealed-2', access: 'store-access-1', expiresIn: 3600 } : { status: ctl.storeStatus, data: no });
      }
      const data = p.action === 'ads' && p.period && p.period.preset === 'custom' ? snapPeriodPayload(p.period.since, p.period.until)
        : p.action === 'ads' ? ctl.payload : p.action === 'changes' ? { changes: [], done: [] } : { daily: [], dims: [], plat: null, numbers: null };
      return json(body.sealed ? { status: 200, data, sealed: 'store-sealed-2', access: 'store-access-1', expiresIn: 3600 } : { status: 200, data });
    }
    return eng(url) || json({ message: 'unexpected ' + url }, 500);
  });
  browserGuards();
  const claim = (urgent = true, need: string | null = null) => {
    Object.assign(st.user_digest_accounts[0], { claimed_until: new Date(Date.now() + 180000).toISOString() }, need ? { need_summary: need } : {});
    claims.push(claimRow(st.user_digest_accounts[0], urgent));
  };
  return { st, seen, mails, probes, vaultErrors, errs, rotations, aad, ctl, claim };
}
async function withSnapWorld(fn: (w: Awaited<ReturnType<typeof snapWorld>>) => Promise<void>) {
  const undo = fixedClock(RUN_NOW), realErr = console.error;
  const w = await snapWorld();
  console.error = (...a: unknown[]) => { w.errs.push(a.map(String).join(' ')); };
  try { await fn(w); } finally { console.error = realErr; restoreFetch(); undo(); }
}
// ---------- المُشغّل بربط المتجر (المرحلة ٤ — ٢٩ نوفمبر ٢٠٢٦، التصميم القسم ١٣) ----------
const RUN_STORE = '0b0b0b0b-0000-4000-8000-0000000000aa', RUN_OTHER = '77777777-6666-5555-4444-333333333333';
// صف ربط المتجر زي store_connections (ومعاه stores(owner_id) اللي connOf بيطلبه)
async function linkRow(platform: string, secret: string, owner = RUN_U, extra: Row = {}): Promise<Row> {
  const s = await seal(secret, linkAad(RUN_STORE, platform, 'sealed'));
  return { store_id: RUN_STORE, platform, sealed_ct: s.ct, sealed_iv: s.iv, access_ct: null, access_iv: null,
    access_exp: platform === 'meta' ? '2027-01-25T00:00:00.000Z' : '2026-01-01T00:00:00.000Z', login_customer_id: null, connected_by: owner,
    connected_at: '2026-11-29T00:00:00.000Z', used_at: '2026-11-01T00:00:00.000Z', refreshing_until: null, version: 1, stores: { owner_id: owner }, ...extra };
}
// المتجر وحسابه: المستخدم مالكه، أو عضو فيه (role) والمالك حد تاني
function storeOf(st: Row, platform: string, account: string, role: 'owner' | 'viewer' = 'owner') {
  st.stores = [{ id: RUN_STORE, owner_id: role === 'owner' ? RUN_U : RUN_OTHER }];
  st.store_members = role === 'owner' ? [] : [{ store_id: RUN_STORE, user_id: RUN_U, role }];
  st.store_accounts = [{ store_id: RUN_STORE, platform, account_id: account }];
}
Deno.test('المُشغّل بربط المتجر لحساب Meta: بيقرا بمفتاح الربط من غير صلاحية شخصية (ومن غير رسالة «قرب ينتهي»)، وMeta رفضت الربط = بيتشال والصلاحية الشخصية في نفس الفحص، والربط وقف = «انقطع ربط متجرك»', async () => {
  await withRunWorld(async (w) => {
    // ١) المالك بيقرا بربط المتجر بس: مفيش صلاحية شخصية خالص
    w.ctl.vault = 'none';
    storeOf(w.st, 'meta', 'act_1');
    w.st.store_connections = [await linkRow('meta', RUN_TOKEN)];
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals(r1.outcomes, { 'meta:ok': 1 }, 'read through the store link — log: ' + w.errs.join(' | '));
    assert(w.seen.indexOf('graph /act_1 token=true') > -1, 'Graph read with the store link key');
    assert(w.st.store_connections[0].used_at > '2026-11-17', 'the summary counts as using the link: ' + w.st.store_connections[0].used_at);
    assertEquals(w.st.user_alert_marks.filter((m) => m.kind === 'expiry').length, 0, 'no «access ends soon» for a link (it renews itself)');
    // ٢) Meta رفضت مفتاح الربط (١٩٠): الربط بيتشال بإصداره، والصلاحية الشخصية بتتجرّب في نفس الفحص
    w.ctl.deadToken = 'EAA-dead-store-link-token';
    w.st.store_connections = [await linkRow('meta', 'EAA-dead-store-link-token')];
    w.ctl.vault = 'ok';
    w.claim();
    const r2 = await runAll('runner-key');
    assertEquals([r2.outcomes, w.st.store_connections.length], [{ 'meta:ok': 1 }, 0], 'link dropped, personal access used — log: ' + w.errs.join(' | '));
    assert(w.seen.indexOf('graph /act_1 token=dead') > -1 && w.seen.lastIndexOf('graph /act_1 token=true') > w.seen.indexOf('graph /act_1 token=dead'), 'the link first, then the personal key');
    // ٣) الربط وقف والمستخدم بيقرا بيه بس: رسالة «انقطع ربط متجرك» للمالك — مش «سجّل الدخول بحساب Meta»
    w.ctl.vault = 'none';
    w.st.user_alert_marks = [];
    const before = w.mails.length;
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals(r3.outcomes, { 'meta:lost': 1 });
    const m = w.mails.slice(before).find((x) => /ربط متجرك بـ Meta انقطع/.test(String(x.subject)));
    assert(!!m, 'the owner gets the store-link mail: ' + w.mails.slice(before).map((x) => x.subject).join(' | '));
    assert(/«المتجر وفريقه»/.test(String(m.html)) && /ربط المتجر بـ Meta/.test(String(m.html)) && !/سجّل الدخول/.test(String(m.html)), 'reconnect the store in Settings');
    // ٤) عضو (مش المالك): «يستطيع مالك المتجر إعادة الربط»
    storeOf(w.st, 'meta', 'act_1', 'viewer');
    w.st.user_alert_marks = [];
    const b2 = w.mails.length;
    w.claim();
    await runAll('runner-key');
    const m2 = w.mails.slice(b2).find((x) => /انقطع ربط المتجر بـ Meta/.test(String(x.subject)));
    assert(!!m2 && /مالك المتجر يقدر يعيد الربط/.test(String(m2.html)), 'the member is told the owner reconnects: ' + w.mails.slice(b2).map((x) => x.subject).join(' | '));
    // ٥) عضو اتشال: مفيش ربط ليه (العضوية بتتأكد كل فحص) — والربط نفسه شغّال للفريق
    w.st.store_connections = [await linkRow('meta', RUN_TOKEN, RUN_OTHER)];
    w.st.store_members = [];
    w.st.user_alert_marks = [];
    w.claim();
    const r5 = await runAll('runner-key');
    assertEquals(r5.outcomes, { 'meta:lost': 1 }, 'not a member any more: no reading through the store link');
    // ٦) عطل في قاعدة البيانات وقت البحث عن متجر الحساب: نعيد بعدين — مش «الوصول ضاع»
    w.ctl.fail = { table: 'store_accounts', method: 'GET' };
    w.st.user_alert_marks = [];
    const b6 = w.mails.length;
    w.claim();
    const r6 = await runAll('runner-key');
    assertEquals([r6.outcomes, w.mails.length - b6], [{ 'meta:meta-retry': 1 }, 0], 'a database hiccup is a retry, not a lost-access mail');
  });
});
Deno.test('المُشغّل بربط المتجر لحساب Snapchat: بربط المتجر (نسخة المتجر وكاش الجلسة) من غير صلاحية شخصية، وSnapchat رفضت الربط = بيتمسح والنسخة الشخصية في نفس الفحص', async () => {
  await withSnapWorld(async (w) => {
    w.ctl.noPersonal = true;
    storeOf(w.st, 'snapchat', 'S1');
    w.st.store_connections = [await linkRow('snapchat', 'store-sealed-1')];
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals(r1.outcomes, { 'snapchat:ok': 1 }, 'read through the store link — log: ' + w.errs.join(' | '));
    const via = w.seen.filter((x) => x.indexOf('store ') === 0 || x.indexOf('worker ') === 0);
    assertEquals(via, ['store ads sealed=store-sealed-1 store=' + RUN_STORE, 'store changes access=store-access-1 store=' + RUN_STORE],
      'the store copy renews once, then the cached session — never the personal Worker path');
    const row = w.st.store_connections[0];
    assertEquals([row.version, await unseal(row.sealed_ct, row.sealed_iv, linkAad(RUN_STORE, 'snapchat', 'sealed')), row.refreshing_until], [2, 'store-sealed-2', null]);
    // Snapchat رفضت الربط (AUTH وقت التجديد): الربط بيتمسح، والنسخة الشخصية بتتجرّب في نفس الفحص
    w.ctl.noPersonal = false;
    w.ctl.storeAuth = true;
    w.st.store_connections = [await linkRow('snapchat', 'store-sealed-1')];
    w.claim();
    const r2 = await runAll('runner-key');
    assertEquals([r2.outcomes, w.st.store_connections.length], [{ 'snapchat:ok': 1 }, 0], 'link dropped, personal copy used — log: ' + w.errs.join(' | '));
    assert(w.seen.some((x) => x.indexOf('worker ads key=true user=true sealed=') === 0), 'then the personal Worker path');
    // Snapchat ردّت ٤٠٣ على طلب الربط (اللي ربط المتجر مبقاش شايف الحساب): النسخة الشخصية في نفس الفحص — مش «حاول بعدين» للأبد
    w.ctl.storeAuth = false;
    w.ctl.storeStatus = 403;
    w.st.store_connections = [await linkRow('snapchat', 'store-sealed-1')];
    const n403 = w.seen.length;
    w.claim();
    const r403 = await runAll('runner-key');
    assertEquals(r403.outcomes, { 'snapchat:ok': 1 }, 'a 403 through the link falls back to the personal copy — log: ' + w.errs.join(' | '));
    assert(w.seen.slice(n403).some((x) => x.indexOf('store ads') === 0) && w.seen.slice(n403).some((x) => x.indexOf('worker ads') === 0), 'the link first, then the personal copy');
    w.ctl.storeStatus = 0;
    w.st.store_connections = [];
    // مفيش ربط ولا نسخة شخصية: «انقطع ربط متجرك بـ Snapchat» للمالك
    w.ctl.noPersonal = true;
    w.st.user_alert_marks = [];
    const before = w.mails.length;
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals(r3.outcomes, { 'snapchat:lost': 1 });
    assert(w.mails.slice(before).some((x) => /ربط متجرك بـ Snapchat انقطع/.test(String(x.subject))), w.mails.slice(before).map((x) => x.subject).join(' | '));
    // كان عنده صلاحية شخصية (انتهت) ومفيش ربط: الرسالة العادية «افتح الأداة» — مش «ربط المتجر انقطع» (هو مكانش بيقرا بالربط)
    w.ctl.noPersonal = false;
    w.ctl.expired = true;
    w.st.user_alert_marks = [];
    const b4 = w.mails.length;
    w.claim();
    await runAll('runner-key');
    const subj = w.mails.slice(b4).map((x) => String(x.subject));
    assert(subj.some((x) => /توقف وصولنا لحساب/.test(x)) && !subj.some((x) => /ربط المتجر|ربط متجرك/.test(x)), 'the usual lost-access mail: ' + subj.join(' | '));
  });
});
// ---------- المُشغّل لحساب Google بربط المتجر (المرحلة ٤ب — ٢٩ نوفمبر ٢٠٢٦) ----------
// نفس حالة Meta وSnapchat: إعلانين كويسين، وإعلان صرف ٣٢٠ من غير طلب ٣ أيام — بشكل رد api/google-ads-fetch.js (التكلفة بالمليون)
const G_ACC = '1234567890', G_MCC = '9876543210';
function googleRunPayload(extra: Row = {}) {
  const M = 1000000, n = (v: number) => [v, v, v, v, v, v, v];
  const ad = (id: string) => ({ adGroup: { id: 'ag1', name: 'AG', status: 'ENABLED' }, adGroupAd: { ad: { id, name: 'G ' + id, finalUrls: ['https://shop.example/g/' + id] },
    status: 'ENABLED' }, campaign: { id: 'gc1', name: 'G camp', status: 'ENABLED' } });
  const days = (id: string, spend: number[], buys: number[]) => RUN_KEYS.map((k, i) => ({ segments: { date: k }, adGroup: { id: 'ag1' }, adGroupAd: { ad: { id } },
    metrics: { costMicros: String(spend[i] * M), conversions: buys[i], conversionsValue: buys[i] * 60, clicks: 40 } }));
  return { ads: [ad('g1'), ad('g2'), ad('gw')],
    metrics: [...days('g1', n(100), n(5)), ...days('g2', n(100), n(5)), ...days('gw', [100, 100, 100, 100, 100, 100, 20], [5, 5, 5, 0, 0, 0, 0])],
    periodMetrics: null, storeMetrics: null, storePeriodMetrics: null, periodDaily: null, storePeriodDaily: null, pmax: [], pmaxPeriod: null,
    range: { since: RUN_KEYS[0], until: RUN_KEYS[6] }, period: null, ...extra };
}
// الصلاحية الشخصية لـ Google (١٢ ديسمبر ٢٠٢٦ — زي Snapchat): النسخة المحفوظة، والجديدة اللي الـ Worker بيرجّعها بعد التجديد
const G_SEALED_1 = 'g-personal-v1', G_SEALED_2 = 'g-personal-v2';
async function googleWorld() {
  const st = runState(), seen: string[] = [], mails: any[] = [], errs: string[] = [], claims: Row[] = [], rotations: Row[] = [], vaultErrors: string[] = [];
  st.user_digest_accounts = [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, name: 'G Store', checked_at: '2026-11-18T06:00:00.000Z', claimed_until: null,
    need_summary: null, need_monthly: null, edits_at: null, retry_after: null, store_id: RUN_STORE }];
  st.user_settings = [{ user_id: RUN_U, settings: { acct: { ['google:' + G_ACC]: { maxCost: { conversion: 20, purchase: 20 } } } } }];
  storeOf(st, 'google', G_ACC);
  st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_U, { login_customer_id: G_MCC })];
  // hidden = الربط مبقاش شايف حساب المتجر في القائمة؛ diagFail = التقرير وقع؛ list = حساب المتجر مش في القائمة لأن جزء منها فشل عند Google
  // (errors) أو لأنه مقفول على Google Ads (inactive)؛ adsErr = رمز خطأ ٤٠٣ من Google للإعلانات؛ workerAuth = Google رفضت الربط وقت التجديد؛
  // broken = صفحة هبوط الإعلان g1 بترجّع ٤٠٤؛ periodOff = أرقام فترة الملخص رجعت بمدى غير اللي اتطلب؛ orders = نوع الطلب في رد الإعلانات (الملاحظة ١٣٣)
  // الصلاحية الشخصية (١٢ ديسمبر ٢٠٢٦): personal = فيه نسخة محفوظة؛ personalExpired = عدّى ٦٠ يوم من آخر فتح للأداة؛ personalSoon = فاضلها يومين؛
  // personalAuth = Google رفضت مفتاح التجديد (الـ Worker: AUTH)؛ personalDown = الـ Worker أو Google واقعة وقت التجديد (٥٠٢)
  // vaultDown = قاعدة البيانات وقعت وقت قراءة النسخة
  // «ما حققته» (١٣ ديسمبر ٢٠٢٦): valueClaims = حجز القراءة اليومية بالترتيب (صفوف value_accounts زي ما value_claim بترجّعها)، وanswer = رد دالة Google
  // لطلب بعينه قبل الردود العادية (سجل التعديلات action=changes وأيام الإعلانات action=daily) — null = الرد العادي
  const ctl: { hidden?: boolean; diagFail?: boolean; list?: 'errors' | 'inactive'; adsErr?: string; workerAuth?: boolean; broken?: boolean; periodOff?: boolean; orders?: string;
    personal?: boolean; personalExpired?: boolean; personalSoon?: boolean; personalAuth?: boolean; personalDown?: boolean; vaultDown?: boolean; valueClaims?: Row[];
    answer?: (endpoint: string, p: Row) => { status: number; data: unknown } | null; payload?: Row } = {};
  const sealedDeletes: Row[] = [];
  const eng = await engineFiles(), first = await seal(G_SEALED_1, sealedAad(RUN_U, 'google', G_ACC));
  // النسخة المحفوظة: vault_sealed_rotate بيبدّلها زي قاعدة البيانات الحقيقية، فالفحص الجاي بياخد الجديدة
  let stored = { ct: first.ct, iv: first.iv };
  const rest = fakeRest(st, {
    digest_claim: () => { const a = claims.shift(); return a ? [a] : []; },
    runner_key_get: () => 'runner-key-0123456789abcdef0123456789abcdef',
    vault_sealed_get: (x) => {
      if (ctl.vaultDown) throw new Error('fake db: vault down');
      return ctl.personal && x.p_user === RUN_U && x.p_platform === 'google' && x.p_account === G_ACC
        ? [{ ciphertext: stored.ct, iv: stored.iv, expires_at: ctl.personalExpired ? '2026-11-17T00:00:00Z' : ctl.personalSoon ? '2026-11-20T00:00:00Z' : '2027-01-15T00:00:00Z' }] : [];
    },
    vault_sealed_rotate: (x) => { rotations.push(x); stored = { ct: x.p_cipher, iv: x.p_iv }; return null; },
    vault_sealed_mark_error: (x) => { vaultErrors.push(x.p_error); return null; },
    vault_sealed_delete: (x) => { sealedDeletes.push(x); return null; },
    value_claim: (x) => claimValue(ctl.valueClaims, x),
    beat: () => null
  }, seen);
  // ردود Google Ads نفسها (دوال الأداة) — واحدة للمصدرين: ربط المتجر (store-fetch) والصلاحية الشخصية (digest-fetch). null = طلب مش متوقع
  const googleAnswer = (endpoint: string, p: Row): { status: number; data: unknown } | null => {
    const own = ctl.answer ? ctl.answer(endpoint, p) : null;
    if (own) return own;
    if (endpoint === 'google-list-accounts') {
      // توقيت الحساب على Google غير توقيت المستخدم في الملخص (الكويت = نفس فرق الرياض): الطلبات بتوقيت الحساب
      const mine = [{ id: G_ACC, name: 'G Store', currency: 'SAR', timeZone: 'Asia/Kuwait', loginCustomerId: G_MCC }];
      return { status: 200, data: { accounts: ctl.hidden || ctl.list ? [] : mine, errors: ctl.list === 'errors' ? [{ customerId: '5555555555', error: 'Internal error', code: 'INTERNAL_ERROR' }] : [],
        inactive: ctl.list === 'inactive' ? [G_ACC] : [] } };
    }
    if (endpoint === 'google-ads-fetch' && ctl.adsErr) return { status: 403, data: { error: 'Google said no', code: ctl.adsErr } };
    if (endpoint === 'google-diagnosis') return ctl.diagFail ? { status: 500, data: { error: 'down' } } : { status: 200, data: { daily: [], dims: [], plat: null, numbers: null } };
    if (endpoint === 'google-ads-fetch' && p.period && p.period.preset === 'custom') {
      // فترة الملخص: أرقامها لكل إعلان (٧٠٠ و٣٥ تحويل للكويسين، و٣٢٠ من غير تحويلات للمهدر) والمدى نفسه
      const M = 1000000, sum = (id: string, spend: number, buys: number) => ({ adGroup: { id: 'ag1' }, adGroupAd: { ad: { id } }, metrics: { costMicros: String(spend * M), conversions: buys, conversionsValue: buys * 60 } });
      return { status: 200, data: googleRunPayload({ periodMetrics: [sum('g1', 700, 35), sum('g2', 700, 35), sum('gw', 320, 0)],
        period: { since: ctl.periodOff ? RUN_KEYS[0] : p.period.since, until: p.period.until }, ...(ctl.orders ? { orders: ctl.orders } : {}) }) };
    }
    if (endpoint === 'google-ads-fetch' && !p.action) return { status: 200, data: googleRunPayload({ ...(ctl.orders ? { orders: ctl.orders } : {}), ...(ctl.payload || {}) }) };
    return null;
  };
  // الطلب بالمختصر: الدالة والحساب ورقم المدير والفترة والتوقيت (والتقرير بنطاقاته — daily نطاقات DX.spans زي js/google.js loadGoogleDiagnosis،
  // وwindows أول ٣ فترات)
  const said = (endpoint: string, p: Row) => {
    const spans = (v: unknown) => Array.isArray(v) ? v.map((x: any) => x.since + '..' + x.until).join(',') : 'not-a-list';
    return endpoint + ' customer=' + (p.customerId || '-') + ' login=' + (p.loginCustomerId || '-') + (p.period ? ' period=' + (p.period.preset || '') : '') +
      (p.action ? ' action=' + p.action : '') + (p.clientTz ? ' tz=' + p.clientTz : '') + (endpoint === 'google-diagnosis' ? ' daily=' + spans(p.daily) + ' windows=' + spans(p.windows) : '');
  };
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    if (url.indexOf('/rest/v1/') > -1) return rest(url, init);
    if (url.indexOf('https://api.resend.com/') === 0) { mails.push(JSON.parse(String(init && init.body))); return json({ id: 'mail-' + mails.length }); }
    if (url.indexOf('https://shop.example/') === 0) return new Response('ok', { status: ctl.broken && url === 'https://shop.example/g/g1' ? 404 : 200 });
    // ربط المتجر في Cloudflare (Live/api/store-fetch.js): نفس دوال Google في الأداة بنفس الباراميترات. بالنسخة = تجديد (نسخة جديدة + مفتاح
    // جلسة للكاش)، وبمفتاح الجلسة = الطلب بس
    if (url === 'https://adscenter.online/api/store-fetch') {
      const body = JSON.parse(String(init && init.body)), p = body.params || {};
      seen.push('store ' + said(body.endpoint, p));
      // التجديد بمفتاح الربط: Google رفضته (invalid_grant) — الـ Worker بيقول AUTH (Live/api/store-fetch.js)
      if (ctl.workerAuth && body.sealed) return json({ error: 'auth', code: 'AUTH' }, 401);
      const a = googleAnswer(body.endpoint, p);
      if (!a) return json({ error: 'unexpected', code: 'SERVER' }, 500);
      return json(body.sealed ? { status: a.status, data: a.data, sealed: 'g-sealed-2', access: 'g-access-1', expiresIn: 3600 } : { status: a.status, data: a.data });
    }
    // الصلاحية الشخصية (Live/api/digest-fetch.js — ١٢ ديسمبر ٢٠٢٦): النسخة المقفولة بتروح للـ Worker ويرجّع { status, data, sealed } بنسخة جديدة
    if (url === 'https://adscenter.online/api/digest-fetch') {
      const body = JSON.parse(String(init && init.body)), p = body.params || {}, h = ((init && init.headers) || {}) as Record<string, string>;
      seen.push('personal ' + said(body.endpoint, p) + ' key=' + (h['x-runner-key'] === 'runner-key') + ' user=' + (body.user === RUN_U) + ' platform=' + body.platform +
        ' sealed=' + body.sealed);
      if (ctl.personalAuth) return json({ error: 'refresh rejected', code: 'AUTH' }, 401);
      if (ctl.personalDown) return json({ error: 'refresh failed', code: 'UPSTREAM' }, 502);
      const a = googleAnswer(body.endpoint, p);
      return a ? json({ status: a.status, data: a.data, sealed: G_SEALED_2 }) : json({ error: 'unexpected', code: 'SERVER' }, 500);
    }
    return eng(url) || json({ message: 'unexpected ' + url }, 500);
  });
  browserGuards();
  const claim = (urgent = true, need: string | null = null) => {
    Object.assign(st.user_digest_accounts[0], { claimed_until: new Date(Date.now() + 180000).toISOString() }, need ? { need_summary: need } : {});
    claims.push(claimRow(st.user_digest_accounts[0], urgent));
  };
  return { st, seen, mails, errs, ctl, claim, rotations, vaultErrors, sealedDeletes };
}
async function withGoogleWorld(fn: (w: Awaited<ReturnType<typeof googleWorld>>) => Promise<void>) {
  const undo = fixedClock(RUN_NOW), realErr = console.error;
  const w = await googleWorld();
  console.error = (...a: unknown[]) => { w.errs.push(a.map(String).join(' ')); };
  try { await fn(w); } finally { console.error = realErr; restoreFetch(); undo(); }
}
Deno.test('المُشغّل لحساب Google بربط المتجر (٤ب): بنفس طلبات الأداة وبرقم المدير من الربط، والإعلان المهدر عاجل، والملخص من التقرير وسطر التكلفة؛ ومن غير ربط أو حساب مش ظاهر = «انقطع ربط متجرك بـ Google Ads»', async () => {
  await withGoogleWorld(async (w) => {
    // ١) الفحص العاجل بالربط: القائمة (الاسم والعملة والتوقيت) وبعدين الإعلانات — بحساب المتجر ورقم المدير من الربط
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes], [1, { 'google:ok': 1 }], 'log: ' + w.errs.join(' | '));
    assertEquals(w.seen.filter((x) => x.indexOf('store ') === 0), ['store google-list-accounts customer=- login=-',
      'store google-ads-fetch customer=' + G_ACC + ' login=' + G_MCC + ' period=last7 tz=Asia/Kuwait'],
      'the account list, then the ads — the store account and the manager from the link, in the account\'s own time zone');
    const q1 = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1.map((r) => [r.platform, r.account_id]), [['google', G_ACC]]);
    assertEquals(q1[0].payload.fresh.map((a: any) => a.code), ['waste'], 'the wasting Google ad is urgent: ' + JSON.stringify(q1[0].payload.fresh).slice(0, 300));
    assertEquals(q1[0].payload.name, 'G Store');
    // التنبيه بمصدر الحساب وعملته زي الأداة (الكروت بمصدرها «google:الرقم» — alerts.js analyze بيجمّعها ويقرا معلومات الحساب بيه)
    assertEquals([q1[0].payload.fresh[0].source, q1[0].payload.fresh[0].currency], ['google:' + G_ACC, 'SAR']);
    assertEquals(w.st.user_alert_marks.filter((m) => m.kind === 'expiry').length, 0, 'no «access ends soon» for a link');
    // صفحة هبوط إعلان Google (finalUrls) بترجّع ٤٠٤: تنبيه «الرابط معطّل» عاجل جنب المهدر
    w.ctl.broken = true;
    w.st.digest_outbox = [];
    w.st.user_alert_marks = [];
    w.claim();
    await runAll('runner-key');
    w.ctl.broken = false;
    const q1b = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1b.length ? q1b[0].payload.fresh.map((a: any) => a.code).sort() : [], ['link-broken', 'waste'], 'log: ' + w.errs.join(' | '));
    w.st.digest_outbox = [];
    // ٢) الملخص: التقرير (google-diagnosis) وسطر التكلفة من أرقام الفترة (١٧٢٠ ÷ ٧٠ تحويل = ٢٤٫٦ ≈ ٢٥ لكل تحويل — المهدر بصرفه من غير
    // تحويلات محسوب، زي الأداة ui.js costVsMax — والحد ٢٠)
    fixedClock('2026-11-22T07:05:00.000Z');
    w.st.user_digest_accounts[0].checked_at = '2026-11-22T06:50:00.000Z';
    const n2 = w.seen.length;
    w.claim(false, '2026-11-15..2026-11-21');
    const r2 = await runAll('runner-key');
    assertEquals(r2.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    const sec = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
    assert(sec && sec.payload.sum && sec.payload.sum.composed, 'the summary section: ' + JSON.stringify(w.st.digest_outbox).slice(0, 300));
    const asked2 = w.seen.slice(n2).filter((x) => x.indexOf('store google-') === 0);
    assertEquals(asked2.map((x) => x.split(' ')[1]), ['google-list-accounts', 'google-ads-fetch', 'google-diagnosis', 'google-ads-fetch'], 'the list, the week, the report, the period');
    // التقرير بنفس طلب الأداة: daily نطاقات (DX.spans) آخرها نهاية الفترة، وwindows الفترة نفسها الأول
    const diag = asked2.filter((x) => x.indexOf('store google-diagnosis') === 0)[0] || '';
    assert(/ daily=\d{4}-\d\d-\d\d\.\.2026-11-21( |,)/.test(diag) && / windows=2026-11-15\.\.2026-11-21,/.test(diag), 'the report request like the tool: ' + diag);
    assertEquals(sec.payload.sum.composed.costCmp, 'التكلفة مقابل الحد اللي حددته (١٥–٢١ نوفمبر): ٢٥ ر.س لكل تحويل (حدك ٢٠ ر.س).', 'the cost line from the period numbers');
    // أرقام الفترة رجعت بمدى غير اللي اتطلب: سطر التكلفة بيتشال (مش أرقام فترة تانية) والملخص بيكمّل
    w.ctl.periodOff = true;
    w.st.digest_outbox = [];
    w.claim(false, '2026-11-15..2026-11-21');
    await runAll('runner-key');
    w.ctl.periodOff = false;
    const secOff = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
    assert(secOff && secOff.payload.sum && secOff.payload.sum.composed, 'still a summary: ' + w.errs.join(' | '));
    assertEquals(secOff.payload.sum.composed.costCmp, null, 'no cost line from another range');
    // التقرير وقع: القسم بيستنى (مش رسالة ناقصة) والفحص نفسه تم
    w.ctl.diagFail = true;
    w.claim(false, '2026-11-15..2026-11-21');
    const r3 = await runAll('runner-key');
    assertEquals(r3.outcomes, { 'google:ok': 1 });
    w.ctl.diagFail = false;
    // ٣) الربط مبقاش شايف حساب المتجر: «انقطع ربط متجرك بـ Google Ads» للمالك
    fixedClock(RUN_NOW);
    w.ctl.hidden = true;
    w.st.user_alert_marks = [];
    const b4 = w.mails.length;
    w.claim();
    const r4 = await runAll('runner-key');
    assertEquals(r4.outcomes, { 'google:lost': 1 });
    const m4 = w.mails.slice(b4).find((x) => /ربط متجرك بـ Google Ads انقطع/.test(String(x.subject)));
    assert(!!m4 && /ربط المتجر بـ Google Ads/.test(String(m4.html)), 'named like the tool\'s button: ' + w.mails.slice(b4).map((x) => x.subject).join(' | '));
    // ٤) مفيش ربط خالص ومفيش صلاحية شخصية محفوظة كمان: نفس الرسالة (المستخدم كان بيقرا بالربط بس — الصلاحية الشخصية في الاختبار اللي بعده)
    w.ctl.hidden = false;
    w.st.store_connections = [];
    w.st.user_alert_marks = [];
    const b5 = w.mails.length;
    w.claim();
    const r5 = await runAll('runner-key');
    assertEquals(r5.outcomes, { 'google:lost': 1 });
    assert(w.mails.slice(b5).some((x) => /ربط متجرك بـ Google Ads انقطع/.test(String(x.subject))), w.mails.slice(b5).map((x) => x.subject).join(' | '));
    // ٥) عطل في قاعدة البيانات وقت البحث عن المتجر: نعيد بعدين
    w.st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_U, { login_customer_id: G_MCC })];
    w.st.user_alert_marks = [];
    const b6 = w.mails.length;
    w.claim();
    const realRest = w.st.store_accounts;
    (w.st as any).store_accounts = undefined;
    const r6 = await runAll('runner-key');
    (w.st as any).store_accounts = realRest;
    assertEquals([r6.outcomes, w.mails.length - b6], [{ 'google:google-retry': 1 }, 0], 'a database hiccup is a retry');
  });
});
// الملاحظة ١٣٣ (٣٠ نوفمبر ٢٠٢٦): الطلب في Google = الشراء (نوع السيرفر في رد الإعلانات — Live/api/_google.js purchaseKind). البريد بنفس دوال
// الأداة (google.js googleExtra)، وحد «التحويل» المحفوظ قبلها بيسري على الطلب (alerts.js orderCostOf) — الحساب ده كان هيفقد حده
Deno.test('المُشغّل لحساب Google (١٣٣): الكروت بالطلبات من نوع السيرفر — المهدر عاجل «من غير مشتريات»، وسطر التكلفة «لكل عملية شراء» بحد «التحويل» المحفوظ قبلها', async () => {
  await withGoogleWorld(async (w) => {
    w.ctl.orders = 'purchase-primary';
    w.st.user_settings = [{ user_id: RUN_U, settings: { acct: { ['google:' + G_ACC]: { maxCost: { conversion: 20 } } } } }];
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals(r1.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    const q1 = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1.length ? q1[0].payload.fresh.map((a: any) => a.code) : [], ['waste'], 'the wasting ad is urgent with the carried limit');
    const said = JSON.stringify(q1[0].payload.fresh);
    assert(/مشتريات|عملية شراء/.test(said) && !/تحويل/.test(said), 'purchases, not conversions: ' + said.slice(0, 400));
    w.st.digest_outbox = [];
    fixedClock('2026-11-22T07:05:00.000Z');
    w.st.user_digest_accounts[0].checked_at = '2026-11-22T06:50:00.000Z';
    w.claim(false, '2026-11-15..2026-11-21');
    const r2 = await runAll('runner-key');
    assertEquals(r2.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    const sec = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
    assert(sec && sec.payload.sum && sec.payload.sum.composed, 'the summary section: ' + JSON.stringify(w.st.digest_outbox).slice(0, 300));
    assertEquals(sec.payload.sum.composed.costCmp, 'التكلفة مقابل الحد اللي حددته (١٥–٢١ نوفمبر): ٢٥ ر.س لكل عملية شراء (حدك ٢٠ ر.س).',
      'per order, with the limit written for conversions before');
  });
});
Deno.test('المُشغّل لحساب Google (٤ب): مقفول على Google Ads = من غير «انقطع» وسطر «لم نستطع قراءة» في الملخص؛ جزء من القائمة فشل = نعيد بعدين؛ Google رفضت الوصول للحساب أو الربط = «انقطع ربط متجرك»', async () => {
  await withGoogleWorld(async (w) => {
    const acct = w.st.user_digest_accounts[0];
    const run = async (need: string | null = null) => {
      w.st.user_alert_marks = [];
      acct.retry_after = null;
      const b = w.mails.length;
      w.claim(!need, need);
      const r = await runAll('runner-key');
      return { outcomes: r.outcomes, mails: w.mails.slice(b).map((x) => String(x.subject)) };
    };
    const lostMail = (m: string[]) => m.some((x) => /ربط متجرك بـ Google Ads انقطع/.test(x));
    // ١) جزء من القائمة فشل عند Google وحساب المتجر مش فيها (ممكن يكون في الجزء ده): عطل مؤقت — نعيد بعد ١٠ دقايق ومن غير رسالة
    w.ctl.list = 'errors';
    let r = await run();
    assertEquals([r.outcomes, r.mails], [{ 'google:google-retry': 1 }, []], 'log: ' + w.errs.join(' | '));
    assert(!!acct.retry_after, 'back in 10 minutes');
    // ٢) مقفول على Google Ads (inactive): من غير رسالة ولا إعادة، وقسم الملخص بيبقى سطر «لم نستطع قراءة» (الملخص ميستناهوش)
    w.ctl.list = 'inactive';
    r = await run('2026-11-15..2026-11-21');
    assertEquals([r.outcomes, r.mails], [{ 'google:google-inactive': 1 }, []]);
    assertEquals([acct.retry_after, acct.need_summary], [null, null], 'no retry storm, and the summary does not wait for it');
    assertEquals(w.st.digest_outbox.filter((x) => x.kind === 'summary').map((x) => x.payload), [{ missing: true, name: 'G Store' }]);
    w.st.digest_outbox = [];
    w.ctl.list = undefined;
    // ٣) Google رفضت الوصول لحساب المتجر نفسه (٤٠٣ مش «مقفول»): «انقطع ربط متجرك بـ Google Ads»
    w.ctl.adsErr = 'USER_PERMISSION_DENIED';
    r = await run();
    assertEquals(r.outcomes, { 'google:lost': 1 });
    assert(lostMail(r.mails), r.mails.join(' | '));
    // ٤) الإعلانات رجعت «مقفول» (اتقفل بين القائمة والإعلانات): من غير رسالة
    w.ctl.adsErr = 'CUSTOMER_NOT_ENABLED';
    r = await run();
    assertEquals([r.outcomes, r.mails], [{ 'google:google-inactive': 1 }, []]);
    // ٥) Google رفضت مفتاح الربط وقت التجديد: الربط بيتشال و«انقطع ربط متجرك»
    w.ctl.adsErr = undefined;
    w.ctl.workerAuth = true;
    w.st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_U, { login_customer_id: G_MCC })];
    r = await run();
    assertEquals(r.outcomes, { 'google:lost': 1 });
    assertEquals(w.st.store_connections.length, 0, 'the link is removed');
    assert(lostMail(r.mails), r.mails.join(' | '));
  });
});
// Google في البريد بالصلاحية الشخصية (١٢ ديسمبر ٢٠٢٦ — قرار صاحب المنتج ٥ ديسمبر: «اضف ملخص جوجل مثل ميتا وسناب شات»، وربط المتجر بيتشال)
Deno.test('المُشغّل لحساب Google بالصلاحية الشخصية (زي Snapchat): من غير ربط بالنسخة المقفولة عن طريق الـ Worker، ورقم المدير من قائمة صاحبها، والنسخة الجديدة بتتحفظ، والمهدر عاجل، والملخص بنفس الطلبات؛ والمرفوضة أو المنتهية = «افتح Ads Center» (مش «ربط متجرك»)، والعطل = نعيد بعدين، وربط مرفوض = النسخة في نفس الفحص', async () => {
  await withGoogleWorld(async (w) => {
    w.st.store_connections = [];
    w.ctl.personal = true;
    const acct = w.st.user_digest_accounts[0];
    const again = () => { w.st.user_alert_marks = []; acct.retry_after = null; };
    // ١) العاجل: القائمة وبعدين الإعلانات — بمفتاح المُشغّل وصاحب النسخة، ورقم المدير من القائمة (زي الأداة)، وبتوقيت الحساب. الطلب التاني
    // بالنسخة الجديدة، واتحفظت مرة واحدة (التانية نفس النسخة)
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals(r1.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    assertEquals(w.seen.filter((x) => x.indexOf('personal ') === 0), [
      'personal google-list-accounts customer=- login=- key=true user=true platform=google sealed=' + G_SEALED_1,
      'personal google-ads-fetch customer=' + G_ACC + ' login=' + G_MCC + ' period=last7 tz=Asia/Kuwait key=true user=true platform=google sealed=' + G_SEALED_2]);
    assertEquals(w.seen.filter((x) => x.indexOf('store ') === 0), [], 'no link, nothing through it');
    assertEquals(w.rotations.map((x) => [x.p_user, x.p_platform, x.p_account]), [[RUN_U, 'google', G_ACC]]);
    assertEquals(await unseal(w.rotations[0].p_cipher, w.rotations[0].p_iv, sealedAad(RUN_U, 'google', G_ACC)), G_SEALED_2, 'the fresh copy, encrypted and bound again');
    const q1 = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1.length ? q1[0].payload.fresh.map((a: any) => a.code) : [], ['waste'], 'the wasting Google ad is urgent');
    assertEquals(w.st.user_alert_marks.filter((m) => m.kind === 'expiry').length, 0, 'the copy has weeks left: no «ends soon» yet');
    // ٢) الملخص بالنسخة: نفس الطلبات الأربعة زي الربط، وسطر التكلفة
    fixedClock('2026-11-22T07:05:00.000Z');
    acct.checked_at = '2026-11-22T06:50:00.000Z';
    w.st.digest_outbox = [];
    const n2 = w.seen.length;
    w.claim(false, '2026-11-15..2026-11-21');
    const r2 = await runAll('runner-key');
    assertEquals(r2.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    assertEquals(w.seen.slice(n2).filter((x) => x.indexOf('personal ') === 0).map((x) => x.split(' ')[1]),
      ['google-list-accounts', 'google-ads-fetch', 'google-diagnosis', 'google-ads-fetch'], 'the list, the week, the report, the period');
    const sec = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
    assert(sec && sec.payload.sum && sec.payload.sum.composed, 'the summary section: ' + JSON.stringify(w.st.digest_outbox).slice(0, 300));
    assertEquals(sec.payload.sum.composed.costCmp, 'التكلفة مقابل الحد اللي حددته (١٥–٢١ نوفمبر): ٢٥ ر.س لكل تحويل (حدك ٢٠ ر.س).');
    fixedClock(RUN_NOW);
    w.st.digest_outbox = [];
    // ٣) فاضل على النسخة يومين: رسالة «قرب ينتهي» زي Snapchat (افتح Ads Center على الحساب)
    w.ctl.personalSoon = true;
    again();
    w.claim();
    const r3 = await runAll('runner-key');
    w.ctl.personalSoon = false;
    assertEquals(r3.outcomes, { 'google:ok': 1 });
    assertEquals(w.st.user_alert_marks.filter((m) => m.kind === 'expiry').length, 1, 'one «ends soon» message');
    // ٤) Google رفضت مفتاح التجديد (AUTH): «توقف وصولنا … افتح Ads Center» — مش «ربط متجرك» (المستخدم مالك متجر الحساب ومفيش ربط)، والسبب
    // متسجّل على النسخة من غير أي جزء منها
    w.ctl.personalAuth = true;
    again();
    let b = w.mails.length;
    w.claim();
    const r4 = await runAll('runner-key');
    w.ctl.personalAuth = false;
    assertEquals(r4.outcomes, { 'google:lost': 1 });
    let subj = w.mails.slice(b).map((x) => String(x.subject));
    assert(subj.some((x) => /^توقف وصولنا لحساب G Store — افتح Ads Center/.test(x)) && !subj.some((x) => /ربط متجرك/.test(x)), subj.join(' | '));
    assertEquals(w.vaultErrors, ['google rejected stored access']);
    // ٥) الـ Worker أو Google واقعة وقت التجديد (٥٠٢): نعيد بعد ١٠ دقايق ومن غير رسالة
    w.ctl.personalDown = true;
    again();
    b = w.mails.length;
    w.claim();
    const r5 = await runAll('runner-key');
    w.ctl.personalDown = false;
    assertEquals([r5.outcomes, w.mails.length - b], [{ 'google:google-retry': 1 }, 0]);
    assert(!!acct.retry_after, 'back in 10 minutes');
    // ٦) النسخة عدّى عليها ٦٠ يوم من آخر فتح للأداة: «افتح Ads Center» من غير ما نطلب حاجة من Google
    w.ctl.personalExpired = true;
    again();
    b = w.mails.length;
    const n6 = w.seen.length;
    w.claim();
    const r6 = await runAll('runner-key');
    w.ctl.personalExpired = false;
    assertEquals(r6.outcomes, { 'google:lost': 1 });
    assertEquals(w.seen.slice(n6).filter((x) => x.indexOf('personal ') === 0), [], 'nothing asked with an expired copy');
    subj = w.mails.slice(b).map((x) => String(x.subject));
    assert(subj.some((x) => /افتح Ads Center/.test(x)) && !subj.some((x) => /ربط متجرك/.test(x)), subj.join(' | '));
    // ٧) ربط متجر لسه موجود وGoogle رفضته وقت التجديد: الربط بيتشال، والنسخة الشخصية بتقرا في نفس الفحص (زي Snapchat)
    w.st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_U, { login_customer_id: G_MCC })];
    w.ctl.workerAuth = true;
    again();
    b = w.mails.length;
    const n7 = w.seen.length;
    w.claim();
    const r7 = await runAll('runner-key');
    w.ctl.workerAuth = false;
    assertEquals([r7.outcomes, w.mails.length - b], [{ 'google:ok': 1 }, 0], 'log: ' + w.errs.join(' | '));
    assertEquals(w.st.store_connections.length, 0, 'the refused link is removed');
    assertEquals(w.seen.slice(n7).filter((x) => /^(store|personal) /.test(x)).map((x) => x.split(' ').slice(0, 2).join(' ')),
      ['store google-list-accounts', 'personal google-list-accounts', 'personal google-ads-fetch']);
    // ٧ب) الربط اترفض والنسخة الشخصية اترفضت كمان: «افتح Ads Center» (يجدد صلاحيته هو) — مش «ربط متجرك انقطع»
    w.st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_U, { login_customer_id: G_MCC })];
    w.ctl.workerAuth = true;
    w.ctl.personalAuth = true;
    again();
    b = w.mails.length;
    w.claim();
    const r7b = await runAll('runner-key');
    w.ctl.workerAuth = false;
    w.ctl.personalAuth = false;
    assertEquals(r7b.outcomes, { 'google:lost': 1 });
    subj = w.mails.slice(b).map((x) => String(x.subject));
    assert(subj.some((x) => /^توقف وصولنا لحساب G Store — افتح Ads Center/.test(x)) && !subj.some((x) => /ربط متجرك/.test(x)), subj.join(' | '));
    // ٨) قاعدة البيانات وقعت وقت قراءة النسخة: الفحص بيقع من غير «الوصول ضاع» (الحساب بيرجع في التشغيل الجاي)
    w.ctl.vaultDown = true;
    again();
    b = w.mails.length;
    w.claim();
    const r8 = await runAll('runner-key');
    w.ctl.vaultDown = false;
    assertEquals([r8.outcomes, w.mails.length - b], [{ 'google:error': 1 }, 0]);
  });
});
// «ما حققته» من فحص البريد لـ Google (زي Meta وSnapchat — runner.ts valueRecord): بموافقة السياسة بس (value.ts valueOn: Google محتاجة valueAck3 —
// سياسة بيانات Google)، وظهور الملاحظة لوحده (valueSeen3) مش كفاية
Deno.test('المُشغّل لحساب Google — «ما حققته»: الفحص العاجل بيسجّل مشكلة Google ببدايتها الحقيقية لو موافقة السياسة موجودة بس، وظهور الملاحظة لوحده مش كفاية', async () => {
  await withGoogleWorld(async (w) => {
    w.st.store_connections = [];
    w.ctl.personal = true;
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[] });
    w.st.user_settings[0].settings.prefs = { valueSeen3: true };
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, w.st.value_problems.length, w.errs], [{ 'google:ok': 1 }, 0, []], 'the notice alone does not record Google');
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.st.user_alert_marks = [];
    w.st.digest_outbox = [];
    w.claim();
    const r2 = await runAll('runner-key');
    assertEquals([r2.outcomes, w.errs], [{ 'google:ok': 1 }, []]);
    assertEquals(w.st.value_problems.map((x) => [x.store_id, x.user_id, x.platform, x.account_id, x.ad_id, x.kind, x.status, x.alert_source, x.started_on, x.tz, x.currency]),
      [[RUN_STORE, RUN_U, 'google', G_ACC, 'gw', 'no_result', 'open', 'server', RUN_KEYS[3], 'Asia/Kuwait', 'SAR']],
      'the first day without conversions, in the store\'s record, in the account\'s own time zone');
    assertEquals(w.st.value_problem_days.filter((d) => d.day >= RUN_KEYS[3]).map((d) => [d.day, d.spend, d.loss]),
      [[RUN_KEYS[3], 100, 100], [RUN_KEYS[4], 100, 100], [RUN_KEYS[5], 100, 100], [RUN_KEYS[6], 20, 20]]);
  });
});
// «ما حققته»: القراءة اليومية لحساب Google (١٣ ديسمبر ٢٠٢٦ — زي Snapchat): بالنسخة الشخصية عن طريق الـ Worker ورقم المدير من قائمة صاحبها، وسجل
// التعديلات من يوم أقدم مشكلة لسه محتاجاه بتوقيت الحساب، وبدايته = sinceAt (اللحظة اللي السجل بيبدأ منها فعلاً)
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Google: بالنسخة الشخصية من غير البريد، وإيقاف الإعلان من سجل التعديلات = «عولجت»، وسجل ناقص أو Worker قديم = مفيش حكم', async () => {
  await withGoogleWorld(async (w) => {
    w.st.store_connections = [];
    w.st.user_digest_accounts = [];
    w.ctl.personal = true;
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[],
      value_accounts: [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Riyadh', read_on: null, status: 'ok' }] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true, valueAck4: true };
    const row = () => ({ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Riyadh', read_on: null });
    const asks: Row[] = [];
    let log: Row | null = null;
    w.ctl.answer = (endpoint, p) => {
      if (endpoint !== 'google-ads-fetch' || p.action !== 'changes') return null;
      asks.push({ since: p.since, tz: p.timeZone, login: p.loginCustomerId });
      return log ? { status: 200, data: log } : null;
    };
    w.ctl.valueClaims = [row()];
    const r1 = await runAll('runner-key');
    assertEquals([r1.value, w.errs], [{ 'google:ok': 1 }, []], 'read 1');
    assertEquals(w.seen.filter((x) => x.indexOf('personal ') === 0), [
      'personal google-list-accounts customer=- login=- key=true user=true platform=google sealed=' + G_SEALED_1,
      'personal google-ads-fetch customer=' + G_ACC + ' login=' + G_MCC + ' period=last7 tz=Asia/Kuwait key=true user=true platform=google sealed=' + G_SEALED_2],
      'the list (the manager account), then the week — no edit log asked with no live problem');
    const p = w.st.value_problems;
    assertEquals(p.map((x) => [x.store_id, x.platform, x.ad_id, x.adset_id, x.campaign_id, x.kind, x.started_on, x.alert_source, x.tz]),
      [[RUN_STORE, 'google', 'gw', 'ag1', 'gc1', 'no_result', RUN_KEYS[3], 'server', 'Asia/Kuwait']]);
    const acct = w.st.value_accounts[0];
    assertEquals([acct.status, acct.read_on, acct.tz, acct.store_id, acct.claimed_until], ['ok', RUN_KEYS[6], 'Asia/Kuwait', RUN_STORE, null]);
    assertEquals(w.rotations.length, 1, 'the fresh copy is stored once');
    // ٢) قراءة تانية: الإعلان اتوقف بعد التنبيه (١٠:٣٠ بتوقيت الكويت)، والسجل من يوم التنبيه بتوقيت الحساب. تصرّف بنوع مش معروف بيتشال
    fixedClock('2026-11-18T08:03:00.000Z');
    log = { changes: [{ kind: 'pause', level: 'ad', id: 'gw', time: '2026-11-18T10:30:00+03:00' }, { kind: 'Pause!', level: 'ad', id: 'gw', time: '2026-11-18T10:10:00+03:00' }],
      since: RUN_KEYS[6], sinceAt: RUN_KEYS[6] + 'T00:00:00+03:00', complete: true };
    w.ctl.valueClaims = [row()];
    const r2 = await runAll('runner-key');
    assertEquals([r2.value, w.errs, asks], [{ 'google:ok': 1 }, [], [{ since: RUN_KEYS[6], tz: 'Asia/Kuwait', login: G_MCC }]], 'read 2');
    assertEquals([p[0].status, p[0].handled_at, p[0].action_kind, p[0].action_level], ['handled', '2026-11-18T07:30:00.000Z', 'pause', 'ad']);
    // ٣) السجل اتملا (complete: false) أو الـ Worker لسه قبل التحديث (من غير sinceAt) = مش معروف: مفيش حكم بتصرّف ولا بنهاية
    p.push({ ...p[0], id: 900, ad_id: 'g2', status: 'open', handled_at: null, action_kind: null, action_level: null });
    for (const [bad, why] of [[{ ...log, complete: false }, 'the log hit its limit'], [{ changes: log.changes, since: RUN_KEYS[6], complete: true }, 'an old Worker']] as [Row, string][]) {
      log = { ...bad, changes: [{ kind: 'pause', level: 'ad', id: 'g2', time: '2026-11-18T10:40:00+03:00' }] };
      w.ctl.valueClaims = [row()];
      await runAll('runner-key');
      assertEquals([p[1].status, p[1].handled_at, p[1].ended_on], ['open', null, null], why + ': no end and no action judged');
    }
    // ٤) مشكلة اتنبّه لها ١:٣٠ الفجر بتوقيت الكويت (لسه امبارح بتوقيت جرينتش): السجل بيبدأ من منتصف ليل الحساب فبيغطيها — من منتصف ليل جرينتش
    // كان هيبدأ بعدها بساعة ونص فمكانش هيبقى معروف. اترصدت واتنبّه لها في نفس اللحظة زي أي مشكلة جديدة (value.ts) — التنبيه قبل الرصد صف
    // مستحيل وقاعدة البيانات بترفضه (alerted before detected)
    const g3At = '2026-11-17T22:30:00.000Z';
    p.push({ ...p[0], id: 901, ad_id: 'g3', status: 'open', handled_at: null, action_kind: null, action_level: null, detected_at: g3At, alerted_at: g3At, log_until: null });
    log = { changes: [{ kind: 'pause', level: 'ad', id: 'g3', time: '2026-11-18T10:40:00+03:00' }], since: RUN_KEYS[6], sinceAt: RUN_KEYS[6] + 'T00:00:00+03:00', complete: true };
    asks.length = 0;
    w.ctl.valueClaims = [row()];
    await runAll('runner-key');
    assertEquals([asks.map((x) => x.since), p[2].status, p[2].handled_at, p[2].action_kind], [[RUN_KEYS[6]], 'handled', '2026-11-18T07:40:00.000Z', 'pause'],
      'an alert in the account\'s first hours of the day: the log covers it');
    assertEquals(w.errs, []);
  });
});
// أيام Google الأقدم (١٣ ديسمبر ٢٠٢٦): بتعريف كروت الحساب — «الأقرب للمتجر» (ومش أكبر من رقم المنصة) لو الكروت عليه، ورقم المنصة لو مش عليه أو المفتاح
// اللي Google مصنّفش تحويلاته في الأيام دي، ونوع الطلب من الكروت، وحملات PMax برقم الحملة
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Google: الأيام الأقدم بتعريف الكروت («الأقرب للمتجر» أو رقم المنصة)، والمفتاح اللي Google مصنّفش تحويلاته برقم المنصة، وPMax برقم الحملة، وWorker قديم أو طلب فشل = الأيام زي ما هي', async () => {
  await withGoogleWorld(async (w) => {
    w.st.store_connections = [];
    w.st.user_digest_accounts = [];
    w.ctl.personal = true;
    w.ctl.orders = 'purchase-primary';
    w.st.user_settings[0].settings.prefs = { valueAck3: true, valueAck4: true };
    const M = 1000000, n = (v: number) => RUN_KEYS.map(() => v);
    const rows = (id: string, spend: number[], buys: number[]) => RUN_KEYS.map((k, i) => ({ segments: { date: k }, adGroup: { id: 'ag1' }, adGroupAd: { ad: { id } },
      metrics: { costMicros: String(spend[i] * M), conversions: buys[i], conversionsValue: buys[i] * 60, clicks: 40 } }));
    // الإعلان المهدر من غير ولا طلب طول الأسبوع (مشكلته بدأت قبل الكروت)، وحملة PMax زيه
    const metrics = [...rows('g1', n(100), n(5)), ...rows('g2', n(100), n(5)), ...rows('gw', n(50), n(0))];
    const pmax = RUN_KEYS.map((k) => ({ campaign: { id: '777', name: 'PMax camp', status: 'ENABLED', advertisingChannelType: 'PERFORMANCE_MAX' }, segments: { date: k },
      metrics: { costMicros: String(50 * M), conversions: 0, conversionsValue: 0 } }));
    const P = (id: number, ad: string, adset: string | null, camp: string): Row => ({ id, store_id: RUN_STORE, user_id: RUN_U, platform: 'google', account_id: G_ACC, ad_id: ad,
      ad_name: 'G ' + ad, adset_id: adset, campaign_id: camp, campaign_name: 'G camp', ad_type: 'sales', kind: 'no_result', status: 'open', tz: 'Asia/Kuwait', currency: 'SAR',
      settings: {}, started_on: '2026-10-20', detected_at: '2026-11-10T08:00:00.000Z', alerted_at: '2026-11-10T08:00:00.000Z', alert_source: 'app', ...VALUE_ROW,
      seen_on: '2026-11-17', legacy: false, log_until: '2026-11-17T08:00:00.000Z' });
    const keys = (a: string, b: string) => { const out: string[] = []; for (let d = Date.parse(a + 'T00:00:00Z'); d <= Date.parse(b + 'T00:00:00Z'); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10)); return out; };
    // صرف ٥٠ كل يوم من ١٦ أكتوبر؛ Google بيقول طلبين يوم ١٦ وطلب ونص يوم ١٧، و«الأقرب للمتجر» طلب واحد يوم ١٦ بس
    const plat = (k: string) => ({ spend: k >= '2026-10-16' ? 50 : 0, results: k === '2026-10-16' ? 2 : k === '2026-10-17' ? 1.5 : 0, sales: k === '2026-10-16' ? 300 : k === '2026-10-17' ? 200 : 0 });
    const shop = (k: string) => ({ results: k === '2026-10-16' ? 1 : 0, sales: k === '2026-10-16' ? 100 : 0 });
    const asked: unknown[] = [], logFrom: unknown[] = [];
    let mode = 'ok';
    w.ctl.answer = (endpoint, p) => {
      if (endpoint !== 'google-ads-fetch' || !p.action) return null;
      if (p.action === 'changes') { logFrom.push(p.since); return { status: 200, data: { changes: [], since: p.since, sinceAt: p.since + 'T00:00:00+03:00', complete: true } }; }
      asked.push([p.since, p.until, p.adKeys, p.campaignIds, p.orders]);
      if (mode === 'fail') return { status: 502, data: { error: 'down' } };
      const all = (f: (k: string) => Row) => Object.fromEntries(keys(p.since, p.until).map((k) => [k, f(k)]));
      const daily: Row = {}, store: Row = {};
      (p.adKeys as string[]).concat(p.campaignIds as string[]).forEach((k) => { daily[k] = all(plat); store[k] = all(shop); });
      return { status: 200, data: mode === 'old' ? { daily } : { daily, store: mode === 'nostore' ? null : store, gaps: mode === 'gap' ? ['ag1-gw'] : [] } };
    };
    const day = (id: number, k: string) => w.st.value_problem_days.filter((d) => d.problem_id === id && d.day === k).map((d) => [d.spend, d.results, d.sales]);
    let first: Row = {};
    const read = async (m: string, payload: Row) => {
      mode = m; asked.length = 0;
      Object.assign(w.st, { value_problems: [{ ...P(1, 'gw', 'ag1', 'gc1'), ...first }, P(2, 'deleted', 'ag1', 'gc1'), P(3, '777', null, '777')], value_problem_days: [] as Row[],
        value_accounts: [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Kuwait', read_on: null, status: 'ok' }] });
      w.ctl.payload = { metrics, pmax, ...payload };
      w.ctl.valueClaims = [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Kuwait', read_on: null }];
      const r = await runAll('runner-key');
      // نافذة الكروت ٨ خانات (٧ أيام مكتملة والنهارده — core.js last7Days): من ١١ نوفمبر، فالأيام الأقدم لحد ١٠
      const ps = w.st.value_problems, older = (id: number) => w.st.value_problem_days.filter((d) => d.problem_id === id && d.day < '2026-11-11').length;
      return [r.value, asked.length, ps[0].started_on, ps[2].started_on, older(1), older(2), older(3)];
    };
    const ok = { 'google:ok': 1 }, shopCards = { storeMetrics: metrics, storePmax: pmax };
    assertEquals(await read('old', {}), [ok, 1, '2026-10-20', '2026-10-20', 0, 0, 0], 'the Worker is not updated yet (no store field): no older days');
    assertEquals(logFrom, ['2026-11-17'], 'the edit log from the last review of the log (log_until), not from the old alert');
    assertEquals(await read('fail', {}), [ok, 1, '2026-10-20', '2026-10-20', 0, 0, 0], 'the request failed: the days as they are');
    // الكروت على رقم المنصة (استعلام «الأقرب للمتجر» فشل في الأسبوع): الأيام برقم المنصة، والطلبات أعداد صحيحة (٢ + ١٫٥ = ٤ زي الكارت)
    assertEquals([await read('ok', {}), asked], [[ok, 1, '2026-10-18', '2026-10-18', 27, 0, 27],
      [['2026-10-10', '2026-11-10', ['ag1-gw'], ['777'], 'purchase-primary']]], 'one request for both kinds, with the cards\' order kind; a deleted ad is not guessed');
    assertEquals([day(1, '2026-10-16'), day(1, '2026-10-17'), day(3, '2026-10-17')], [[[50, 2, 300]], [[50, 2, 200]], [[50, 2, 200]]]);
    assertEquals((await read('nostore', {})).slice(2, 4), ['2026-10-18', '2026-10-18'], 'the cards do not use the store numbers: their failure does not matter');
    // الكروت على «الأقرب للمتجر»: أيامها كمان، ومش أكبر من رقم المنصة في أي يوم — فالبداية يوم ١٧
    assertEquals(await read('ok', shopCards), [ok, 1, '2026-10-17', '2026-10-17', 28, 0, 28]);
    assertEquals([day(1, '2026-10-16'), day(1, '2026-10-17')], [[[50, 1, 100]], [[50, 0, 0]]]);
    assertEquals((await read('gap', shopCards)).slice(2, 4), ['2026-10-18', '2026-10-17'], 'the key Google did not classify: its platform numbers, the others stay on the store basis');
    // الإعلانات وحملات PMax كل واحدة على أساسها: «الأقرب للمتجر» للإعلانات فشل في الأسبوع والحملات لأ — والعكس
    assertEquals((await read('ok', { storePmax: pmax })).slice(2, 4), ['2026-10-18', '2026-10-17'], 'the ads on the platform numbers, PMax on the store basis');
    assertEquals((await read('ok', { storeMetrics: metrics })).slice(2, 4), ['2026-10-17', '2026-10-18'], 'and the other way round');
    assertEquals(await read('nostore', shopCards), [ok, 1, '2026-10-20', '2026-10-20', 0, 0, 0], 'the store numbers failed while the cards use them: all or nothing');
    // مشكلة قديمة (legacy — أيامها لحد ١٢٠ يوم): الطلب على دفعتين ورا بعض (٩٠ يوم بالكتير في الطلب — حد الـ Worker ٩٣)، من غير يوم مكرر
    first = { legacy: true, started_on: '2026-07-01' };
    const long = await read('ok', {}), d1 = w.st.value_problem_days.filter((d) => d.problem_id === 1).map((d) => d.day);
    first = {};
    assertEquals([long[0], asked.map((x) => (x as unknown[]).slice(0, 2)), d1.length === new Set(d1).size], [ok, [['2026-07-21', '2026-10-18'], ['2026-10-19', '2026-11-10']], true],
      'a legacy problem: two requests back to back, no day twice — ' + JSON.stringify(long));
    assertEquals(w.errs, []);
  });
});
// الوصول والموافقة في القراءة اليومية لـ Google: من غير موافقة قراءته اليومية (valueAck4) المتابعة بتتشال، والنسخة بتفضل لو الملخص محتاجها
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Google: من غير موافقة قراءته اليومية = المتابعة بتتشال (والنسخة بتفضل للملخص)، والنسخة ناقصة أو منتهية أو مرفوضة = «الوصول ضاع»، ومقفول على Google Ads = بكرة، والعطل = بعد ساعة', async () => {
  await withGoogleWorld(async (w) => {
    w.st.store_connections = [];
    w.ctl.personal = true;
    const read = async (prefs: Row) => {
      w.st.user_settings[0].settings.prefs = prefs;
      Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[],
        value_accounts: [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Kuwait', read_on: null, status: 'ok', error: null }] });
      w.ctl.valueClaims = [{ user_id: RUN_U, platform: 'google', account_id: G_ACC, store_id: null, tz: 'Asia/Kuwait', read_on: null }];
      const r = await runAll('runner-key'), a = w.st.value_accounts[0];
      return [r.value, a ? [a.status, a.error] : null];
    };
    // ١) موافقة السجل بس (التالتة): مفيش قراءة يومية — المتابعة بتتشال، والنسخة بتفضل لأن الحساب في الملخص
    assertEquals(await read({ valueAck3: true }), [{ 'google:consent': 1 }, null]);
    assertEquals(w.sealedDeletes, [], 'still in the email summary: the copy stays');
    w.st.user_digest_accounts = [];
    assertEquals(await read({ valueAck3: true, valueSeen3: true }), [{ 'google:consent': 1 }, null], 'the notice is not an agreement for Google');
    assertEquals(w.sealedDeletes.map((x) => [x.p_user, x.p_platform, x.p_account]), [[RUN_U, 'google', G_ACC]], 'not in the summary: the copy is deleted');
    const yes = { valueAck3: true, valueAck4: true }, n0 = w.seen.length;
    // ٢) مفيش نسخة، أو عدّى عليها ٦٠ يوم: «الوصول ضاع» من غير ما نطلب حاجة من Google
    w.ctl.personal = false;
    assertEquals(await read(yes), [{ 'google:lost': 1 }, ['lost', 'no stored access']]);
    w.ctl.personal = true; w.ctl.personalExpired = true;
    assertEquals(await read(yes), [{ 'google:lost': 1 }, ['lost', 'no stored access']]);
    w.ctl.personalExpired = false;
    assertEquals(w.seen.slice(n0).filter((x) => x.indexOf('personal ') === 0), [], 'nothing asked from Google');
    // ٣) Google رفضت مفتاح التجديد، أو الحساب مبقاش ظاهر لصاحبها، أو الإعلانات رجعت ٤٠٣: «الوصول ضاع» والسبب على النسخة
    for (const flip of [() => { w.ctl.personalAuth = !w.ctl.personalAuth; }, () => { w.ctl.hidden = !w.ctl.hidden; }, () => { w.ctl.adsErr = w.ctl.adsErr ? undefined : 'PERMISSION_DENIED'; }]) {
      flip();
      assertEquals(await read(yes), [{ 'google:lost': 1 }, ['lost', 'google rejected stored access']]);
      flip();
    }
    assertEquals(w.vaultErrors, ['google rejected stored access', 'google rejected stored access', 'google rejected stored access']);
    // ٤) الحساب مقفول على Google Ads (CUSTOMER_NOT_ENABLED — في القائمة أو من الإعلانات): بكرة تاني من غير «الوصول ضاع»
    for (const flip of [() => { w.ctl.list = w.ctl.list ? undefined : 'inactive'; }, () => { w.ctl.adsErr = w.ctl.adsErr ? undefined : 'CUSTOMER_NOT_ENABLED'; }]) {
      flip();
      assertEquals(await read(yes), [{ 'google:inactive': 1 }, ['ok', 'account not enabled']]);
      assertEquals(w.st.value_accounts[0].next_at, '2026-11-18T22:05:00.000Z', 'the next read: 1 am tomorrow in the account time zone');
      flip();
    }
    // ٥) جزء من القائمة فشل عند Google، أو الـ Worker واقع: بعد ساعة
    w.ctl.list = 'errors';
    assertEquals(await read(yes), [{ 'google:retry': 1 }, ['ok', null]]);
    w.ctl.list = undefined; w.ctl.personalDown = true;
    assertEquals(await read(yes), [{ 'google:retry': 1 }, ['ok', null]]);
    assertEquals(w.st.value_accounts[0].next_at, '2026-11-18T08:05:00.000Z', 'an hour later');
    w.ctl.personalDown = false;
    assertEquals(await read(yes), [{ 'google:ok': 1 }, ['ok', null]]);
    assertEquals(w.errs, []);
  });
});
Deno.test('المُشغّل: إعدادات الحساب من متجر صفه في الملخص — digest_claim مبيرجّعش store_id فالمُشغّل بيقراه (من غيره كان بياخد إعدادات المتجر اللي بيملكه)', async () => {
  await withGoogleWorld(async (w) => {
    // المستخدم مشاهد في متجر الصف (RUN_STORE — مربوط، وإعداداته فيها الحد الأقصى للتكلفة)، وبيملك متجر تاني فيه نفس الحساب من غير ربط ولا حد
    const OWNED = '0b0b0b0b-0000-4000-8000-0000000000bb';
    storeOf(w.st, 'google', G_ACC, 'viewer');
    w.st.stores.push({ id: OWNED, owner_id: RUN_U });
    w.st.store_accounts.push({ store_id: OWNED, platform: 'google', account_id: G_ACC });
    w.st.store_connections = [await linkRow('google', 'g-sealed-1', RUN_OTHER, { login_customer_id: G_MCC })];
    (w.st as any).store_settings = [{ store_id: RUN_STORE, settings: { acct: { ['google:' + G_ACC]: { maxCost: { conversion: 20, purchase: 20 } } } } },
      { store_id: OWNED, settings: {} }];
    w.st.user_settings = [];
    w.claim();
    const r = await runAll('runner-key');
    assertEquals(r.outcomes, { 'google:ok': 1 }, 'log: ' + w.errs.join(' | '));
    const q = w.st.digest_outbox.filter((x) => x.kind === 'urgent' && x.period === '');
    assertEquals(q.length ? q[0].payload.fresh.map((a: any) => a.code) : [], ['waste'], 'the row store\'s max cost (not the owned store\'s empty settings)');
  });
});
Deno.test('المُشغّل كله لحساب Snapchat: من الـ Worker بالنسخة المقفولة، والنسخة الجديدة بتتقفل وتتحفظ وتتبعت بعدها؛ الإعلان المهدر بيتحط في الطابور ويتبعت', async () => {
  await withSnapWorld(async (w) => {
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes, r1.sent], [1, { 'snapchat:ok': 1 }, {}], 'run 1 — log: ' + w.errs.join(' | '));
    const worker = w.seen.filter((x) => x.indexOf('worker ') === 0);
    assertEquals(worker, ['worker ads key=true user=true sealed=' + SNAP_SEALED_1, 'worker changes key=true user=true sealed=' + SNAP_SEALED_2],
      'the week first with the stored copy, then the edit log with the new one');
    assertEquals(w.rotations.length, 1, 'the new copy is saved once');
    assertEquals([w.rotations[0].p_user, w.rotations[0].p_platform, w.rotations[0].p_account], [RUN_U, 'snapchat', 'S1']);
    assertEquals(await unseal(w.rotations[0].p_cipher, w.rotations[0].p_iv, w.aad), SNAP_SEALED_2, 'sealed again for this user and account only');
    const q1 = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '');
    assertEquals(q1.map((r) => [r.platform, r.account_id]), [['snapchat', 'S1']]);
    assertEquals(q1[0].payload.fresh.map((a: any) => a.code), ['waste'], 'the wasting ad, urgent: ' + JSON.stringify(q1[0].payload.fresh).slice(0, 300));
    assertEquals(w.probes.slice().sort(), ['https://shop.example/s-sgood1', 'https://shop.example/s-sgood2', 'https://shop.example/s-swaste'], 'the landing pages are checked');
    const a1 = w.st.user_digest_accounts[0];
    assertEquals([a1.claimed_until, a1.retry_after, a1.checked_at], [null, null, RUN_NOW]);
    const r2 = await runAll('runner-key');
    assertEquals(r2.sent, { 'urgent-sent': 1 }, 'run 2 — log: ' + w.errs.join(' | '));
    assert(String(w.mails[0].html).indexOf('Snap swaste') > -1 && String(w.mails[0].html).indexOf('Snap Store') > -1, 'the ad and the account in the mail');
    assertEquals(w.st.user_alert_marks.map((m) => [m.platform, m.account_id, m.kind, m.times_sent]), [['snapchat', 'S1', familyOf('waste'), 1]]);
    assertEquals([w.vaultErrors, w.errs], [[], []]);
  });
});
// «ما حققته»: القراءة اليومية لحساب Snapchat متابَع — من الـ Worker بالنسخة المقفولة، وسجل تعديلات عناصر المشكلة نفسها (حتى الإعلان اللي
// اتوقف — وسوم الكروت بتجيب الشغّالة بس)
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Snapchat: المشكلة من الـ Worker، وإيقاف الإعلان من سجل تعديلات عناصرها = «عولجت»', async () => {
  await withSnapWorld(async (w) => {
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[],
      value_accounts: [{ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', store_id: null, tz: 'Asia/Riyadh', read_on: null, status: 'ok' }] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    const row = () => ({ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', store_id: null, tz: 'Asia/Riyadh', read_on: null });
    w.ctl.valueClaims = [row()];
    const r1 = await runAll('runner-key');
    assertEquals([r1.value, w.errs], [{ 'snapchat:ok': 1 }, []], 'read 1');
    const p = w.st.value_problems;
    assertEquals(p.map((x) => [x.platform, x.ad_id, x.started_on, x.alert_source, x.adset_id, x.campaign_id]), [['snapchat', 'swaste', '2026-11-15', 'server', 'sq1', 'sc1']]);
    assertEquals(w.seen.filter((x) => x.indexOf('worker changes') === 0), [], 'no live problem yet: no edit log asked');
    // القراءة التانية: الإعلان اتوقف بعد التنبيه (سجل الإعلان ومجموعته وحملته كلهم وصلوا)
    fixedClock('2026-11-18T08:03:00.000Z');
    w.ctl.worker = (body) => body.call.action === 'changes'
      ? json({ status: 200, data: { changes: [{ level: 'ad', id: 'swaste', at: '2026-11-18T07:30:00.000Z', fields: { status: { before: 'ACTIVE', after: 'PAUSED' } } }],
        done: ['ad:swaste', 'adsquad:sq1', 'campaign:sc1'] }, sealed: body.sealed })
      : json({ status: 200, data: w.ctl.payload, sealed: SNAP_SEALED_2 });
    w.ctl.valueClaims = [row()];
    const r2 = await runAll('runner-key');
    assertEquals([r2.value, w.errs], [{ 'snapchat:ok': 1 }, []], 'read 2');
    assertEquals([p[0].status, p[0].handled_at, p[0].action_kind, p[0].action_level], ['handled', '2026-11-18T07:30:00.000Z', 'pause', 'ad']);
    // سجل عنصر موصلش = مش معروف: مفيش حكم (الحالة اللي فوق بتفضل زي ما هي، ومفيش «انتهت» غلط)
    w.ctl.worker = (body) => body.call.action === 'changes' ? json({ status: 200, data: { changes: [], done: ['ad:swaste'] }, sealed: body.sealed })
      : json({ status: 200, data: w.ctl.payload, sealed: SNAP_SEALED_2 });
    p.push({ ...p[0], id: 900, ad_id: 'sgood1', status: 'open', handled_at: null, action_kind: null, action_level: null });
    w.ctl.valueClaims = [row()];
    await runAll('runner-key');
    assertEquals([p[1].status, p[1].ended_on], ['open', null], 'an incomplete edit log: no end and no action judged');
    assertEquals(w.errs, []);
  });
});
// الأيام الأقدم من كروت Snapchat (٧ ديسمبر ٢٠٢٦ — كانت Meta بس): البداية الحقيقية ومشكلات السجل القديم بتتحسب من أرقام Snapchat نفسها
Deno.test('المُشغّل — «ما حققته» القراءة اليومية لحساب Snapchat: أيام المشكلة الأقدم من الكروت بنتيجة كارتها، وإعلانات المشكلات بترجع حتى لو متوقفة، وWorker قديم أو طلب فشل = الأيام زي ما هي', async () => {
  await withSnapWorld(async (w) => {
    const P = (id: number, ad: string, start: string): Row => ({ id, store_id: null, user_id: RUN_U, platform: 'snapchat', account_id: 'S1', ad_id: ad, ad_name: 'Snap ' + ad, adset_id: 'sq1', campaign_id: 'sc1',
      campaign_name: 'Snap camp', ad_type: 'sales', kind: 'below_target', status: 'open', tz: 'Asia/Riyadh', currency: 'SAR', settings: {}, started_on: start, detected_at: '2026-11-10T08:00:00.000Z',
      alerted_at: '2026-11-10T08:00:00.000Z', alert_source: 'app', ...VALUE_ROW, seen_on: '2026-11-17', legacy: false });
    Object.assign(w.st, { value_problems: [P(1, 'swaste', '2026-10-20'), P(2, 'deleted', '2026-11-09')], value_problem_days: [] as Row[],
      value_accounts: [{ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', store_id: null, tz: 'Asia/Riyadh', read_on: null, status: 'ok' }] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    const keys = (a: string, b: string) => { const out: string[] = []; for (let d = Date.parse(a + 'T00:00:00Z'); d <= Date.parse(b + 'T00:00:00Z'); d += 86400000) out.push(new Date(d).toISOString().slice(0, 10)); return out; };
    const asked: unknown[] = [], kept: unknown[] = [];
    let mode = 'old';
    // باع ١٦ و١٧ أكتوبر، ومن ١٨ من غير ولا طلب: البداية الحقيقية ١٨ أكتوبر (السجل كان بيقول ٢٠)
    w.ctl.worker = (body) => {
      const c = body.call, sold = (k: string) => k === '2026-10-16' || k === '2026-10-17', of = (f: (k: string) => number) => ({ swaste: Object.fromEntries(keys(c.since, c.until).map((k) => [k, f(k)])) });
      if (c.action === 'changes') return json({ status: 200, data: { changes: [], done: ['ad:swaste', 'ad:deleted', 'adsquad:sq1', 'campaign:sc1'] }, sealed: body.sealed });
      if (c.action === 'daily') {
        asked.push([c.since, c.until, c.adIds]);
        if (mode === 'half' && c.since > '2026-11-01') return json({ status: 502, data: { error: 'windows' }, sealed: body.sealed });
        return json({ status: 200, data: { spend: of((k) => (k >= '2026-10-16' ? 50 : 0)), sales: of((k) => (sold(k) ? 300 : 0)), ...(mode === 'old' ? {} : { orders: of((k) => (sold(k) ? 1 : 0)), swipes: of(() => 7) }) }, sealed: body.sealed });
      }
      kept.push(c.keepAds);
      return json({ status: 200, data: w.ctl.payload, sealed: SNAP_SEALED_2 });
    };
    const p = w.st.value_problems[0], older = () => w.st.value_problem_days.filter((d) => d.problem_id === 1 && d.day < '2026-11-11');
    const read = async (m: string) => {
      mode = m; asked.length = 0;
      w.ctl.valueClaims = [{ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', store_id: null, tz: 'Asia/Riyadh', read_on: null }];
      return [(await runAll('runner-key')).value, asked.length, p.started_on, older().length];
    };
    assertEquals(await read('old'), [{ 'snapchat:ok': 1 }, 1, '2026-10-20', 0], 'the Worker is not updated yet: no orders, so no older days');
    assertEquals(kept, [['swaste', 'deleted']], 'the problem ads are asked for by id (a stopped ad is not in the cards)');
    assertEquals(await read('half'), [{ 'snapchat:ok': 1 }, 2, '2026-10-20', 0], 'one request failed: all or nothing');
    assertEquals([await read('ok'), asked], [[{ 'snapchat:ok': 1 }, 2, '2026-10-18', 27], [['2026-10-10', '2026-11-06', ['swaste']], ['2026-11-07', '2026-11-10', ['swaste']]]],
      'the real start, 28 days a request; an ad that is gone from Snapchat is not guessed');
    assertEquals([p.lost, older().filter((d) => d.day === '2026-10-17').map((d) => [d.spend, d.results, d.sales, d.loss])], [24 * 50 + 320, [[50, 1, 300, 0]]]);
    assertEquals(w.errs, []);
  });
  // إعلان نتيجته السوايب (مش الشراء): أيامه الأقدم بعدد السوايب ومن غير مبيعات، زي كارته
  await withSnapWorld(async (w) => {
    Object.assign(w.st, { value_problem_days: [] as Row[], value_accounts: [], value_problems: [{ id: 1, store_id: null, user_id: RUN_U, platform: 'snapchat', account_id: 'S1', ad_id: 'swaste', ad_name: 'x', adset_id: 'sq1',
      campaign_id: 'sc1', campaign_name: 'x', ad_type: 'results', kind: 'no_result', status: 'open', tz: 'Asia/Riyadh', currency: 'SAR', settings: {}, started_on: '2026-11-09', detected_at: '2026-11-10T08:00:00.000Z',
      alerted_at: '2026-11-10T08:00:00.000Z', alert_source: 'app', ...VALUE_ROW, legacy: false }] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.ctl.payload = snapRunPayload({ squads: [{ id: 'sq1', name: 'Squad', campaign_id: 'sc1', optimization_goal: 'SWIPES', status: 'ACTIVE' }] });
    w.ctl.worker = (body) => json({ status: 200, data: body.call.action === 'daily' ? { spend: { swaste: { '2026-11-10': 50 } }, sales: { swaste: { '2026-11-10': 90 } }, orders: { swaste: { '2026-11-10': 1 } }, swipes: { swaste: { '2026-11-10': 7 } } }
      : body.call.action === 'changes' ? { changes: [], done: ['ad:swaste', 'adsquad:sq1', 'campaign:sc1'] } : w.ctl.payload, sealed: body.sealed });
    w.ctl.valueClaims = [{ user_id: RUN_U, platform: 'snapchat', account_id: 'S1', store_id: null, tz: 'Asia/Riyadh', read_on: null }];
    assertEquals([(await runAll('runner-key')).value, w.st.value_problem_days.filter((d) => d.day === '2026-11-10' || d.day === '2026-11-09').map((d) => [d.day, d.spend, d.results, d.sales]), w.errs],
      [{ 'snapchat:ok': 1 }, [['2026-11-09', 0, 0, 0], ['2026-11-10', 50, 7, 0]], []]);
  });
});
// تنبيهات Snapchat برقم الكارت («s-…») والسجل برقم الإعلان: الفحص العاجل بيلاقي المشكلة، ووصول الرسالة بيلاقيها (كانوا بيضيعوا الاتنين)
Deno.test('المُشغّل — «ما حققته» لـ Snapchat من البريد: التنبيه برقم الكارت بيتسجّل برقم الإعلان، والرسالة بتلاقيه', async () => {
  await withSnapWorld(async (w) => {
    Object.assign(w.st, { value_problems: [] as Row[], value_problem_days: [] as Row[] });
    w.st.user_settings[0].settings.prefs = { valueAck3: true };
    w.claim();
    await runAll('runner-key');
    const p = w.st.value_problems;
    assertEquals(p.map((x) => [x.platform, x.ad_id, x.alert_source]), [['snapchat', 'swaste', 'server']]);
    fixedClock('2026-11-18T07:15:00.000Z');
    const r2 = await runAll('runner-key');
    assertEquals([r2.sent, p[0].alert_source, p[0].alerted_at], [{ 'urgent-sent': 1 }, 'email', '2026-11-18T07:15:00.000Z']);
    assertEquals(alertAdIds([{ level: 'critical', code: 'cost-max', adId: 's-ab12', setMerged: ['gp-99', 'g-77', '120'] }, { level: 'warning', code: 'waste', adId: 's-x' }]),
      ['s-ab12', 'ab12', 'gp-99', '99', 'g-77', '77', '120'], 'card ids and the platform ids under them, whatever urgent alert carried the ad');
    assertEquals(w.errs, []);
  });
});
Deno.test('المُشغّل كله لحساب Snapchat — الوصول: الـ Worker رفض (AUTH) أو Snapchat ردت ٤٠٣ = «الوصول»؛ عطل عند Snapchat أو أرقام الأسبوع فشلت = بعد ١٠ دقايق؛ النسخة انتهت = من غير الـ Worker', async () => {
  await withSnapWorld(async (w) => {
    const retryNow = async (label: string) => {
      w.claim();
      const r = await runAll('runner-key');
      assertEquals([r.outcomes, w.mails.length, w.st.user_digest_accounts[0].retry_after], [{ 'snapchat:snap-retry': 1 }, 0, '2026-11-18T07:15:00.000Z'],
        label + ' — log: ' + w.errs.join(' | '));
      w.st.user_digest_accounts[0].retry_after = null;
    };
    w.ctl.worker = () => json({ error: 'refresh failed', code: 'UPSTREAM' }, 502);
    await retryNow('upstream');
    w.ctl.worker = undefined;
    w.ctl.payload = snapRunPayload({ statsError: 'E1003', stats: null });
    await retryNow('stats failed');
    assertEquals(w.vaultErrors, [], 'a temporary failure is not a lost access');
    // Snapchat نفسها ردت ٤٠٣ على الحساب: الوصول اتشال
    w.ctl.worker = (b) => json({ status: 403, data: { request_status: 'ERROR' }, sealed: b.sealed });
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals([r3.outcomes, w.vaultErrors, w.mails.length], [{ 'snapchat:lost': 1 }, ['snapchat rejected stored access'], 1], '403 — log: ' + w.errs.join(' | '));
    assert(String(w.mails[0].html).indexOf('Snap Store') > -1, 'the access mail names the account');
    // الـ Worker رفض النسخة (AUTH): نفس الحالة، والرسالة مبتتكررش قبل يومين
    w.ctl.worker = () => json({ error: 'refresh rejected', code: 'AUTH' }, 401);
    w.claim();
    const r4 = await runAll('runner-key');
    assertEquals([r4.outcomes, w.vaultErrors.length, w.mails.length], [{ 'snapchat:lost': 1 }, 2, 1], 'AUTH — log: ' + w.errs.join(' | '));
    // النسخة عدّى عليها ٦٠ يوم من غير ما المستخدم يفتح الحساب: «الوصول» من غير ما نسأل الـ Worker أصلاً
    const before = w.seen.filter((x) => x.indexOf('worker ') === 0).length;
    w.ctl.expired = true;
    w.claim();
    const r5 = await runAll('runner-key');
    assertEquals([r5.outcomes, w.seen.filter((x) => x.indexOf('worker ') === 0).length], [{ 'snapchat:lost': 1 }, before], 'expired copy: the Worker is not asked');
    // الـ Worker جدّد الجلسة في فحص الأرقام اللي فشلت ورجّع نسخة جديدة: بتتحفظ برضه (القديمة ممكن تكون اتلغت عند Snapchat)، والفحوص اللي بعدها بيها
    assertEquals(w.rotations.length, 1, 'the renewed copy is kept even when the numbers failed');
    assertEquals(w.seen.filter((x) => x.indexOf('worker ') === 0).slice(-2).map((x) => x.slice(x.indexOf('sealed=') + 7)), [SNAP_SEALED_2, SNAP_SEALED_2],
      'the later checks send the saved new copy');
    assertEquals(w.errs, []);
  });
});
// ملخص Snapchat (snapSummary): التقرير من الـ Worker (diagnosis)، وسطر «التكلفة مقابل الحد الذي حددته» من إعلانات الفترة — الـ Worker بيرجّعها يوم
// بيوم (timeseries_stats) ومعاها المدى، والأداة بتدّي المدى للتحويل. المُشغّل مكانش بيدّيه، فأرقام الفترة كانت بتتقرا كأنها مجاميع وتطلع أصفار،
// والسطر مبيظهرش في أي ملخص Snapchat (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢٢)
Deno.test('المُشغّل كله لحساب Snapchat — الملخص: التقرير من الـ Worker، وسطر التكلفة مقابل الحد من أرقام الفترة يوم بيوم زي الأداة (١٢٢)', async () => {
  await withSnapWorld(async (w) => {
    fixedClock('2026-11-22T07:05:00.000Z');   // الأحد ١٠:٠٥ بالرياض — ميعاد الملخص للفترة ١٥–٢١
    w.st.user_digest_accounts[0].checked_at = '2026-11-22T06:50:00.000Z';
    w.claim(false, '2026-11-15..2026-11-21');
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes], [1, { 'snapchat:ok': 1 }], 'log: ' + w.errs.join(' | '));
    const sec = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
    assert(sec && sec.payload.sum && sec.payload.sum.composed, 'the section: ' + JSON.stringify(w.st.digest_outbox).slice(0, 300));
    assertEquals(sec.payload.name, 'Snap Store');
    // ٢١٠٠ إنفاق و٧٠ طلب في الفترة = ٣٠ للطلب، والحد ٢٠
    const cost = sec.payload.sum.composed.costCmp;
    assert(typeof cost === 'string' && cost.indexOf('٣٠') > -1 && cost.indexOf('٢٠') > -1, 'cost per purchase 30 vs your limit 20: ' + JSON.stringify(cost));
    assertEquals(w.seen.filter((x) => x.indexOf('worker ') === 0).map((x) => x.split(' ')[1]), ['ads', 'diagnosis', 'ads'], 'the week, the report, the period');
    // الـ Worker رجّع فترة غير اللي اتطلبت: السطر مبيتكتبش من أرقام فترة تانية (زي الأداة «تعذّر تحميل الفترة»)، والملخص بيكمّل
    for (const shift of ['since', 'until'] as const) {
      w.ctl.periodShift = shift;
      w.claim(false, '2026-11-15..2026-11-21');
      const r2 = await runAll('runner-key');
      assertEquals(r2.outcomes, { 'snapchat:ok': 1 }, shift + ' — log: ' + w.errs.join(' | '));
      const again = w.st.digest_outbox.filter((r) => r.kind === 'summary')[0];
      assertEquals(again.payload.sum.composed.costCmp, null, 'no cost line from another period (' + shift + ')');
    }
    assertEquals(w.errs, []);
  });
});
// الملخص كله من المُشغّل (plan ← قسم كل حساب ← الإرسال من الطابور): ميعاده جه (الأحد ٩ الصبح بتوقيت المستخدم) → الفترة على المستخدم وعلى
// حساباته، والقسم بيتبني ويتحط في الطابور، والتشغيل الجاي بيبعت الرسالة مرة واحدة ويسجّل آخر يوم فيها
Deno.test('المُشغّل كله — الملخص: ميعاده جه = الفترة على المستخدم وحساباته، والقسم بيتبني ومعاه سطر التكلفة مقابل الحد، والرسالة مرة واحدة وآخر يوم بيتسجّل', async () => {
  await withRunWorld(async (w) => {
    fixedClock('2026-11-22T07:05:00.000Z');   // الأحد ١٠:٠٥ بالرياض: ميعاد الملخص، ومش أول أحد في الشهر (مفيش شهري)
    w.ctl.autoClaim = true;
    w.st.user_digest_accounts[0].checked_at = '2026-11-22T06:50:00.000Z';   // اتفحص من ربع ساعة: مفيش فحص عاجل
    const KEY = '2026-11-15..2026-11-21', u = w.st.user_digests[0];
    // قسم من فترة قديمة اتساب في الطابور (ملخص ماتبعتش): الفترة الجديدة بتغطي أيامه، فبيتمسح
    w.st.digest_outbox.push({ user_id: RUN_U, platform: 'meta', account_id: 'act_1', kind: 'summary', period: '2026-11-08..2026-11-14', payload: { name: 'old' }, marks: null,
      created_at: '2026-11-15T07:00:00.000Z' });
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes, r1.sent], [1, { 'meta:ok': 1 }, { 'summary-waiting': 1 }], 'run 1 — log: ' + w.errs.join(' | '));
    assertEquals([u.summary_pending, u.summary_pending_at], [KEY, '2026-11-22T07:05:00.000Z'], 'the period is on the user');
    assertEquals(w.st.digest_outbox.filter((r) => r.period === '2026-11-08..2026-11-14'), [], 'the old period section is dropped');
    const q = w.st.digest_outbox.filter((r) => r.kind === 'summary');
    assertEquals(q.map((r) => [r.platform, r.account_id, r.period]), [['meta', 'act_1', KEY]], 'one section for the period');
    const sec = q[0].payload;
    assertEquals(sec.name, 'Store One');
    assert(sec.sum && sec.sum.composed && typeof sec.sum.composed.title === 'string', 'the report itself: ' + JSON.stringify(sec.sum).slice(0, 300));
    assert(typeof sec.sum.composed.costCmp === 'string' && sec.sum.composed.costCmp.length > 0, 'the cost vs your limit line: ' + JSON.stringify(sec.sum.composed.costCmp));
    assertEquals([w.st.user_digest_accounts[0].need_summary, w.st.user_digest_accounts[0].retry_after], [null, null], 'the account does not wait any more');
    assertEquals(w.mails.length, 0, 'the mail goes out from the queue, next run');
    const r2 = await runAll('runner-key');
    assertEquals([r2.claimed, r2.sent], [0, { summary: 1 }], 'run 2 — log: ' + w.errs.join(' | '));
    assertEquals(w.mails.length, 1);
    assertEquals(w.mails[0].to, ['owner@store.example']);
    assert(String(w.mails[0].html).indexOf('Store One') > -1, 'the account in the summary mail: ' + String(w.mails[0].subject));
    assert(String(w.mails[0].headers && w.mails[0].headers['List-Unsubscribe']).indexOf('/stop?u=' + RUN_U + '&s=') > -1, 'one-click stop');
    assertEquals([u.summary_pending, u.summary_pending_at, u.last_summary_until, u.sending_until], [null, null, '2026-11-21', null], 'the period is closed as sent');
    assertEquals([w.st.digest_outbox, w.st.send_log.map((x) => [x.type, x.status])], [[], [['summary', 'sent']]]);
    const r3 = await runAll('runner-key');
    assertEquals([r3.claimed, r3.sent, w.mails.length], [0, {}, 1], 'once only');
    assertEquals(w.errs, []);
  });
});
// حساب بتوقيت متأخر (لوس أنجلوس): ميعاد الملخص بتوقيت المستخدم، وآخر يوم في الفترة لسه مخلصش بتوقيت الحساب — «أيام مكتملة» لازم تبقى صح
// (مراجعة ١ نوفمبر، ر٥): القسم بيستنى من غير ما الإعلانات تتحمّل (طلبات مهدرة من حد Meta)، وبيتبني أول ما اليوم يخلص هناك
Deno.test('المُشغّل كله — الملخص لحساب بتوقيت متأخر: اليوم الأخير لسه مخلصش هناك = القسم بيستنى ١٠ دقايق من غير ما الإعلانات تتحمّل، وبعد ما يخلص بيتبني', async () => {
  await withRunWorld(async (w) => {
    fixedClock('2026-11-22T07:05:00.000Z');   // الرياض ١٠:٠٥ الأحد — لوس أنجلوس ٢٣:٠٥ السبت ٢١، آخر يوم في الفترة لسه شغّال هناك
    w.ctl.autoClaim = true;
    w.st.user_digest_accounts[0].checked_at = '2026-11-22T06:50:00.000Z';
    w.ctl.account = () => json({ id: 'act_1', name: 'Store One', account_status: 1, timezone_name: 'America/Los_Angeles', currency: 'USD', spend_cap: '0', amount_spent: '0' });
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes], [1, { 'meta:ok': 1 }], 'log: ' + w.errs.join(' | '));
    const a = w.st.user_digest_accounts[0];
    assertEquals([a.need_summary, a.retry_after, a.checked_at], ['2026-11-15..2026-11-21', '2026-11-22T07:15:00.000Z', '2026-11-22T06:50:00.000Z'],
      'the section waits ten minutes for the day to end there (not an urgent check)');
    assertEquals(w.st.digest_outbox.filter((r) => r.kind === 'summary'), []);
    assertEquals(w.seen.filter((x) => x.indexOf('graph /act_1/') === 0), [], 'only the account itself was asked — the ads are not loaded');
    // اليوم خلص هناك (الأحد ٠٠:٠٥ لوس أنجلوس = ٠٨:٠٥ UTC)
    fixedClock('2026-11-22T08:05:00.000Z');
    const r2 = await runAll('runner-key');
    assertEquals([r2.claimed, r2.outcomes], [1, { 'meta:ok': 1 }], 'log: ' + w.errs.join(' | '));
    assertEquals(w.st.digest_outbox.filter((r) => r.kind === 'summary').map((r) => r.period), ['2026-11-15..2026-11-21'], 'built once the day is complete there');
    assertEquals([w.st.user_digest_accounts[0].need_summary, w.st.user_digest_accounts[0].retry_after], [null, null]);
    assertEquals(w.errs, []);
  });
});
// فحص عاجل وقسم ملخص في نفس الحجز، واليوم الأخير لسه مخلصش بتوقيت الحساب: الفحص العاجل بيتم (التنبيهات اللي اتلاقت متضيعش)، والقسم لوحده
// بيستنى (summarySections — الخروج المبكر في checkMetaAccount للحجز من غير فحص عاجل بس)
Deno.test('المُشغّل كله — فحص عاجل وقسم ملخص في نفس الحجز واليوم لسه مخلصش هناك: العاجل بيتم والقسم لوحده بيستنى', async () => {
  await withRunWorld(async (w) => {
    fixedClock('2026-11-22T07:05:00.000Z');
    w.ctl.account = () => json({ id: 'act_1', name: 'Store One', account_status: 1, timezone_name: 'America/Los_Angeles', currency: 'USD', spend_cap: '0', amount_spent: '0' });
    w.claim(true, '2026-11-15..2026-11-21');
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes], [1, { 'meta:ok': 1 }], 'log: ' + w.errs.join(' | '));
    const a = w.st.user_digest_accounts[0];
    assertEquals([a.edits_at, a.checked_at], ['2026-11-22T07:05:00.000Z', '2026-11-22T07:05:00.000Z'], 'the urgent check ran (edit log read now)');
    assertEquals([a.need_summary, a.retry_after], ['2026-11-15..2026-11-21', '2026-11-22T07:15:00.000Z'], 'the summary section alone waits');
    assertEquals(w.st.digest_outbox.filter((r) => r.kind === 'summary'), [], 'no section for an incomplete day');
    assertEquals(w.errs, []);
  });
});
// التنبيهات اللي محتاجة بيانات زيادة (extraAlerts): «إيقاف عنصر كبير» من سجل تعديلات Meta — بنصيبه من إنفاق الحساب في الـ٧ أيام المكتملة (١٢١)
// ووقته بتوقيت الحساب، والتعديل اللي اتقيّم قبل كده مبيتكررش؛ والرابط المعطّل (٤٠٤ من أول مرة)؛ ومصدر فشل (أرقام الموقع) بيتكتب في السجل
// والفحص بيكمّل بالباقي
Deno.test('المُشغّل كله لحساب Meta — بيانات زيادة: إيقاف حملة كبيرة بنصيبها في الأيام المكتملة ووقتها بتوقيت الحساب، ورابط معطّل، ومصدر فاشل والفحص بيكمّل', async () => {
  await withRunWorld(async (w) => {
    const pause = (id: string, name: string, at: string) => ({ event_type: 'update_campaign_group_run_status', event_time: at, object_id: id, object_name: name,
      object_type: 'CAMPAIGN_GROUP', extra_data: JSON.stringify({ old_value: 'ACTIVE', new_value: 'PAUSED' }), actor_name: 'Sara' });
    // الحملة اللي فيها الإعلانات التلاتة اتوقفت ٦:٣٠ UTC (٩:٣٠ بالرياض)، وحملة تانية قبل آخر قراءة لسجل التعديلات (٦:٠٠) — اتقيّمت قبل كده
    w.ctl.activities = [pause('c1', 'Camp', '2026-11-18T06:30:00+0000'), pause('c2', 'Old camp', '2026-11-18T05:00:00+0000')];
    // إنفاق الحملة يوم بيوم: ١٥٠ كل يوم (نص إنفاق الحساب)، والنهارده لحد دلوقتي ١١٠
    // وc2 (اللي اتقيّمت قبل كده) ليها نصيب كبير كمان — لو اتحسبت تاني كانت هتطلع تنبيه زيادة
    w.ctl.objDaily = RUN_KEYS.map((k, i) => ({ date_start: k, campaign_id: 'c1', spend: i === RUN_KEYS.length - 1 ? '110' : '150' }))
      .concat(RUN_KEYS.map((k) => ({ date_start: k, campaign_id: 'c2', spend: '100' })));
    w.ctl.broken = ['https://shop.example/p-good2'];
    w.ctl.siteFail = true;
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.claimed, r1.outcomes], [1, { 'meta:ok': 1 }], 'log: ' + w.errs.join(' | '));
    const sec = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '')[0];
    const fresh = sec.payload.fresh as any[];
    assertEquals(fresh.map((a) => a.code).sort(), ['big-edit', 'link-broken', 'waste'], 'the three urgent alerts: ' + JSON.stringify(fresh).slice(0, 500));
    const edit = fresh.find((a) => a.code === 'big-edit'), link = fresh.find((a) => a.code === 'link-broken');
    assertEquals(edit.objectId, 'c1@2026-11-18T06:30:00', 'the paused campaign, once per edit');
    // نصيبها من إنفاق الحساب في الـ٧ أيام المكتملة (١١–١٧): ٩٠٠ من ١٨٠٠ = ٥٠٪ — كان «٥٦٪» (من ١٢ لحد النهارده قصاد الأيام المكتملة)
    assert(String(edit.detail).indexOf('٥٠٪') > -1, 'its share of the spend in the last 7 complete days: ' + edit.detail);
    assert(String(edit.detail).indexOf('Sara') > -1 && String(edit.detail).indexOf('٠٩:٣٠') > -1, 'who and when, in the account time zone: ' + edit.detail);
    assert(/^u:[0-9a-f]{24}$/.test(String(link.objectId)), 'the broken page key: ' + link.objectId);
    assert(String(link.detail).indexOf('https://shop.example/p-good2') > -1, 'the broken page: ' + link.detail);
    assertEquals(sec.marks.map((m: any) => m.object_id).sort(), [link.objectId, 'c1@2026-11-18T06:30:00', 'waste'].sort(), 'a mark for each');
    // المصدر الفاشل اتكتب مرة، والتعديلات اتقرت (العلامة اتحركت)
    assertEquals(w.errs.filter((x) => x.indexOf('extra alerts site') === 0).length, 1, 'log: ' + w.errs.join(' | '));
    assertEquals(w.errs.filter((x) => x.indexOf('extra alerts site') !== 0), [], 'nothing else in the log');
    assertEquals(w.st.user_digest_accounts[0].edits_at, RUN_NOW, 'the edit log was read');
  });
});
// معاينة المدير (handler.ts بيتأكد إنه مدير التطبيق): نفس رسالة الملخص أو العاجل بالظبط بمفتاحه هو وإعداداته — من غير إرسال ولا أي كتابة في قاعدة
// البيانات. الفترة: يوم بصيغته، والبداية قبل النهاية، ولحد ٣١ يوم (شهر كامل)؛ غير كده الفترة الافتراضية. الشهري من غير فترة = الشهر اللي فات كله
Deno.test('معاينة المدير: نفس الرسالة من غير إرسال ولا كتابة، وحدود الفترة، والشهري = الشهر اللي فات، والمفتاح المرفوض = خطأ', async () => {
  await withRunWorld(async (w) => {
    const writes = () => w.seen.filter((x) => /^(POST|PATCH|DELETE) /.test(x));
    const s1 = await previewSummary(RUN_TOKEN, 'act_1', 'ar', '2026-11-11', '2026-11-17', false, RUN_U);
    assertEquals([s1.since, s1.until, s1.error], ['2026-11-11', '2026-11-17', undefined], 'the asked period: ' + JSON.stringify(s1).slice(0, 200));
    assert(String(s1.html).indexOf('Store One') > -1 && typeof s1.subject === 'string' && typeof s1.text === 'string', 'the same mail: ' + String(s1.subject));
    // الفترة اللي مش صالحة (بالعكس، أو ٣٢ يوم، أو مش يوم) = الافتراضية (الأحد والأربعاء من غير آخر ملخص: من آخر ميعاد لحد امبارح)
    const def = await previewSummary(RUN_TOKEN, 'act_1', 'ar', undefined, undefined, false, RUN_U);
    assertEquals([def.since, def.until], ['2026-11-15', '2026-11-17'], 'the default period');
    for (const [a, b] of [['2026-11-17', '2026-11-11'], ['2026-10-01', '2026-11-01'], ['2026-11-1', '2026-11-17'], ['x', 'y']]) {
      const r = await previewSummary(RUN_TOKEN, 'act_1', 'ar', a, b, false, RUN_U);
      assertEquals([r.since, r.until], [def.since, def.until], a + '..' + b + ' falls back to the default period');
    }
    const month = await previewSummary(RUN_TOKEN, 'act_1', 'ar', '2026-10-01', '2026-10-31', false, RUN_U);
    assertEquals([month.since, month.until], ['2026-10-01', '2026-10-31'], 'a full 31-day month is allowed');
    // الشهري من غير فترة: الشهر اللي فات كله بتوقيت الحساب (النهارده ١٨ نوفمبر)
    const m = await previewSummary(RUN_TOKEN, 'act_1', 'en', undefined, undefined, true, RUN_U);
    assertEquals([m.since, m.until], ['2026-10-01', '2026-10-31'], 'last month');
    // العاجل: الإعلان المهدر بأقصى التكلفة اللي المدير كاتبها لنفسه
    const u = await preview(RUN_TOKEN, 'act_1', 'ar', RUN_U);
    assertEquals([u.ads, (u.urgent as any[]).map((a) => [a.adId, a.code])], [3, [['waste', 'waste']]], 'the urgent preview');
    assert(typeof u.subject === 'string' && String(u.html).indexOf('Ad waste') > -1, 'the urgent mail itself');
    assertEquals([w.mails.length, writes()], [0, []], 'nothing sent, nothing written');
    // مفتاح المدير اترفض: خطأ من غير رسالة
    w.ctl.account = () => json({ error: { code: 190, message: 'Error validating access token' } }, 400);
    assertEquals(await previewSummary(RUN_TOKEN, 'act_1', 'ar', undefined, undefined, false, RUN_U), { error: 'lost' });
    assertEquals(await preview(RUN_TOKEN, 'act_1', 'ar', RUN_U), { error: 'lost' });
    assertEquals([w.mails.length, writes(), w.errs], [0, [], []]);
  });
});
// إعلان صرف في الأسبوع ووقف (مش في دفعة الشغّالة): بيتجاب برقمه بطلب دفعة (graphBatch) عشان إنفاقه يتحسب ويتحكم عليه — زي الأداة
// (meta.js fillMissing). من غيره «إعلان ناجح وقف فجأة» وإجمالي الأسبوع مكانوش هيشوفوه
Deno.test('المُشغّل — إعلان صرف في الأسبوع ووقف بيتجاب برقمه بالمفتاح المحفوظ ويتحسب، واللي Meta مرجعتهوش بيتساب', async () => {
  await withRunWorld(async (w) => {
    const ad = (id: string) => ({ id, name: 'Ad ' + id, effective_status: 'PAUSED', created_time: '2026-09-01T00:00:00+0000', adset_id: 's1', campaign_id: 'c1',
      adset: { id: 's1', name: 'Set', optimization_goal: 'OFFSITE_CONVERSIONS' }, campaign: { id: 'c1', name: 'Camp' }, creative: { title: 'T ' + id } });
    // gone1 صرف ١٢–١٦ ووقف؛ gone2 صرف كمان بس Meta مرجّعتش بياناته (اتحذف)
    w.ctl.extraDaily = ['gone1', 'gone2'].flatMap((id) => RUN_KEYS.slice(0, 5).map((k) => ({ ad_id: id, date_start: k, spend: '100',
      actions: [{ action_type: 'omni_purchase', value: '5' }], action_values: [{ action_type: 'omni_purchase', value: '300' }] })));
    w.ctl.byId = [ad('gone1')];
    const u = await preview(RUN_TOKEN, 'act_1', 'ar', RUN_U);
    assertEquals(u.ads, 4, 'the stopped ad is in, the one Meta did not return is left out');
    assertEquals(w.seen.filter((x) => x.indexOf('graph batch ') === 0), ['graph batch gone1,gone2 token=true'], 'asked by id, once, with the stored key');
    assertEquals(w.errs, []);
  });
});
// إرسال رمز الدخول (login.code — بعد كلمة المرور، التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١١٦ — codeMail مكانش متنفّذ في أي اختبار): الحجز في قاعدة البيانات
// قبل الإرسال (login_send)، والرمز اللي في الرسالة هو اللي بصمته اتحفظت وصالح ١٠ دقايق؛ والإرسال فشل = الحجز بيرجع زي ما كان؛ وحدود اليوم والمهلة
// والجلسة؛ والجلسة المتأكدة من غير رمز؛ ومن غير كلمة مرور أو من غير وصول = لأ؛ وقاعدة بيانات من غير login_send = العدّ القديم
Deno.test('رمز الدخول — الإرسال: الحجز قبل الإرسال، والرمز في الرسالة هو اللي بصمته اتحفظت، والفشل بيرجّع الحجز، والحدود', async () => {
  let sendReply: unknown = 1, sendStatus = 200, row: any = null, access = true, mailFails = false;
  const saved: any[] = [], patched: any[] = [], mails: any[] = [], sendArgs: any[] = [];
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/app_access') > -1) return json(access ? [{ role: 'pilot' }] : []);
    if (url.indexOf('/rest/v1/login_sessions') > -1) {
      const m = (init && init.method) || 'GET';
      if (m === 'POST') { saved.push(JSON.parse(String(init && init.body))); return new Response(null, { status: 201 }); }
      if (m === 'PATCH') { patched.push(JSON.parse(String(init && init.body))); return new Response(null, { status: 204 }); }
      return json(row ? [row] : []);
    }
    if (url.indexOf('/rest/v1/rpc/login_send') > -1) {
      sendArgs.push(JSON.parse(String(init && init.body)));
      return sendStatus === 200 ? json(sendReply) : json({ code: 'PGRST202' }, sendStatus);
    }
    if (url.indexOf('https://api.resend.com/') === 0) {
      if (mailFails) return json({ name: 'internal_server_error' }, 500);
      mails.push(JSON.parse(String(init && init.body)));
      return json({ id: 'm' + mails.length });
    }
    throw new Error('unexpected fetch ' + url);
  });
  const call = async (lang = 'ar', claims: Record<string, unknown> = {}) => {
    const req = new Request('https://x.test/', { method: 'POST', headers: { authorization: 'Bearer ' + (await jwt({ ...good(), ...claims })) } });
    const r = await handleLogin('login.code', { lang }, req, null);
    return { status: r.status, body: await r.json() };
  };
  try {
    const t0 = Date.now();
    assertEquals(await call(), { status: 200, body: { ok: true, sent: true } });
    assertEquals(sendArgs[0], { p_session: 'session-1', p_user: 'user-1', p_max: 5, p_gap_secs: 60, p_day_max: 15 }, 'reserved in the database first');
    const m0 = mails[0], code = /^رمز الدخول إلى Ads Center: (\d{6})$/.exec(String(m0.subject));
    assert(code, 'the code in the subject: ' + m0.subject);
    assertEquals(m0.to, ['a@b.co']);
    assert(String(m0.html).indexOf('dir="ltr"') > -1 && String(m0.html).indexOf('>' + code![1] + '</span>') > -1, 'the code in its own left-to-right box');
    assert(String(m0.text).indexOf(code![1]) > -1 && String(m0.text).indexOf('<') < 0, 'plain text without tags');
    // الرمز اللي في الرسالة هو اللي بصمته اتحفظت، وصالح ١٠ دقايق، ومحاولاته من الصفر — والعدّ في قاعدة البيانات مش في الصف ده
    assertEquals(saved[0].code_hash, await linkSig('ads-center/login-code/v1:', 'session-1:' + code![1]));
    const ttl = Date.parse(saved[0].code_expires_at) - t0;
    assert(ttl >= 600000 && ttl < 605000, 'ten minutes: ' + ttl);
    assertEquals([saved[0].attempts, 'sends' in saved[0]], [0, false]);
    await call('en');
    assert(/^Your Ads Center sign-in code: \d{6}$/.test(String(mails[1].subject)), String(mails[1].subject));
    // الإرسال فشل: الحجز بيرجع زي ما كان (عدد الإرسال ووقت آخر رمز)، والخطأ بيطلع
    row = { session_id: 'session-1', user_id: 'user-1', sends: 2, last_sent_at: '2026-01-01T00:00:00.000Z', verified_at: null };
    sendReply = 3; mailFails = true;
    await assertRejects(() => call());
    assertEquals(patched, [{ sends: 2, last_sent_at: '2026-01-01T00:00:00.000Z' }], 'the reservation is given back');
    mailFails = false;
    // الحدود: حد اليوم للمستخدم (-1)، وطلب تاني سبق (مش رقم)، والمهلة بين رمزين، وحد الجلسة — من غير أي رسالة
    const sentBefore = mails.length;
    sendReply = -1;
    assertEquals(await call(), { status: 429, body: { error: 'locked' } });
    sendReply = null;
    assertEquals(await call(), { status: 429, body: { error: 'wait', retryIn: 60 } });
    row = { ...row, last_sent_at: new Date(Date.now() - 20000).toISOString() };
    const w = await call();
    assert(w.status === 429 && w.body.error === 'wait' && w.body.retryIn >= 39 && w.body.retryIn <= 41, 'about 40 s left: ' + JSON.stringify(w));
    row = { ...row, last_sent_at: '2026-01-01T00:00:00.000Z', sends: 5 };
    assertEquals(await call(), { status: 429, body: { error: 'sends' } });
    // الجلسة اتأكدت قريب: مفيش رمز تاني
    row = { ...row, sends: 1, verified_at: new Date().toISOString() };
    assertEquals(await call(), { status: 200, body: { ok: true, verified: true } });
    // من غير كلمة مرور (دخول Google مثلاً)، أو بريد مالوش وصول
    row = null; sendReply = 1;
    assertEquals((await call('ar', { amr: [{ method: 'oauth' }] })).status, 401);
    access = false;
    assertEquals((await call()).status, 403);
    assertEquals(mails.length, sentBefore, 'no mail past any limit');
    // قاعدة بيانات من غير login_send (الترحيل ماتطبّقش): العدّ القديم في صف الجلسة نفسه
    access = true; sendStatus = 404; saved.length = 0;
    row = { session_id: 'session-1', user_id: 'user-1', sends: 1, last_sent_at: '2026-01-01T00:00:00.000Z', verified_at: null };
    const realErr = console.error;
    console.error = () => {};
    try { assertEquals(await call(), { status: 200, body: { ok: true, sent: true } }); } finally { console.error = realErr; }
    assertEquals([saved[0].sends, typeof saved[0].last_sent_at], [2, 'string'], 'the old counter');
  } finally { restoreFetch(); }
});
// صلاحية Meta المحفوظة قربت تخلص (أقل من ٥ أيام — accessMarks): رسالة واحدة تطلب فتح الأداة، في الفحص العاجل بس (بالنهار — مش في حجز الملخص)،
// ومبتتكررش طول ما هي قريبة؛ ولما الصلاحية تتجدد البصمة بتتقفل، ولو قربت تاني رسالة جديدة (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ — فرع متنفّذش قبل كده)
Deno.test('المُشغّل كله لحساب Meta — الصلاحية قربت تخلص: رسالة واحدة في الفحص العاجل بس، ومبتتكررش، وبتتقفل لما تتجدد، وترجع لو قربت تاني', async () => {
  await withRunWorld(async (w) => {
    w.st.user_settings = [];   // من غير أقصى تكلفة: مفيش عاجل، والرسائل هنا رسائل الصلاحية بس
    const expiry = () => w.st.send_log.filter((x) => x.type === 'expiry').length;
    const mark = () => w.st.user_alert_marks.filter((m) => m.kind === 'expiry').map((m) => [m.times_sent, m.resolved_at]);
    const at = (iso: string) => { fixedClock(iso); };
    w.ctl.expiresAt = '2026-11-21T07:05:00.000Z';   // بعد ٣ أيام
    // حجز من غير فحص عاجل (الملخص): مفيش رسالة
    w.claim(false);
    await runAll('runner-key');
    assertEquals([expiry(), mark()], [0, []], 'not from a summary claim');
    // أول فحص عاجل: الرسالة على طول (مش من الطابور)، وبصمتها
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, expiry(), mark()], [{ 'meta:ok': 1 }, 1, [[1, null]]], 'log: ' + w.errs.join(' | '));
    const m = w.mails[w.mails.length - 1];
    assert(String(m.html).indexOf('Store One') > -1 && m.to[0] === 'owner@store.example', 'the expiry mail names the account: ' + m.subject);
    // فحص عاجل تاني وهي لسه قريبة: مفيش رسالة تانية
    at('2026-11-19T07:05:00.000Z');
    w.claim();
    await runAll('runner-key');
    assertEquals([expiry(), mark()], [1, [[1, null]]], 'once while it stays close');
    // اتجددت (العميل فتح الأداة): البصمة بتتقفل
    w.ctl.expiresAt = '2027-01-15T00:00:00Z';
    at('2026-11-20T07:05:00.000Z');
    w.claim();
    await runAll('runner-key');
    assertEquals(mark(), [[1, '2026-11-20T07:05:00.000Z']], 'closed once renewed');
    // قربت تخلص تاني بعد شهرين: رسالة جديدة
    w.ctl.expiresAt = '2027-01-17T00:00:00.000Z';
    at('2027-01-13T07:05:00.000Z');
    w.claim();
    await runAll('runner-key');
    assertEquals(expiry(), 2, 'a new mail the next time it gets close');
    assertEquals(w.errs, []);
  });
});
// رسالة الملخص بالتقرير كامل (summaryParts / blockHtml — فروع متنفّذتش قبل كده: كل الاختبارات كان تقريرها فاضي): جدول المؤشرات بعمود رقم المنصة،
// والبطاقة بكل أجزائها، والتعديلات، والملاحظات — وكل نص فيها ممكن يكون فيه اسم إعلان أو حملة كتبه المعلن، فلازم يتهرّب (التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦)
Deno.test('رسالة الملخص — التقرير كامل في البريد: جدول المؤشرات برقم المنصة، والبطاقة بكل أجزائها، والتعديلات والملاحظات، وكل نص مُهرَّب', async () => {
  await withRunWorld(async (w) => {
    const evil = '<img src=x onerror="alert(1)">', KEY = '2026-11-10..2026-11-16';
    Object.assign(w.st.user_digests[0], { summary_pending: KEY, summary_pending_at: '2026-11-18T07:00:00.000Z' });
    const composed = {
      period: 'PERIOD ' + evil, title: 'TITLE ' + evil, tone: 'mixed', basis: 'BASIS ' + evil, cmpLabel: 'CMP',
      kpis: [{ label: 'Spend ' + evil, value: '1,000', prev: '900', plat: '1,111' }, { label: 'Orders', value: '10', prev: '8', plat: null }],
      kpiNote: 'KPINOTE ' + evil, platCmp: 'PLATCMP ' + evil, costCmp: 'COSTCMP ' + evil,
      blocks: [
        { kind: 'why', title: 'WHY ' + evil, lines: ['LINE ' + evil], bullets: ['BULLET ' + evil],
          items: [{ tone: 'bad', title: 'ITEM ' + evil, meta: 'META ' + evil, lines: ['ITEMLINE ' + evil] }],
          after: ['AFTER ' + evil], causes: ['CAUSE ' + evil, 'OTHER'], check: 'CHECK ' + evil, next: 'NEXT ' + evil },
        // بطاقة «مستقر» عنوانها نفس العنوان الرئيسي: العنوان مبيتكررش
        { kind: 'note', title: 'TITLE ' + evil, lines: ['NOTE-SAME-TITLE'] }
      ],
      notes: ['FOOT ' + evil]
    };
    w.st.digest_outbox.push({ user_id: RUN_U, platform: 'meta', account_id: 'act_1', kind: 'summary', period: KEY, created_at: '2026-11-18T07:01:00.000Z', marks: null,
      payload: { platform: 'meta', account: 'act_1', name: 'Store ' + evil,
        sum: { composed, actions: { kind: 'actions', title: 'ACTIONS ' + evil, lines: [], after: ['ACTAFTER ' + evil] } }, alerts: '<p>ALERTS-HTML</p>' } });
    const r = await runAll('runner-key');
    assertEquals(r.sent, { summary: 1 }, 'log: ' + w.errs.join(' | '));
    const html = String(w.mails[0].html);
    assertEquals(html.indexOf('<img'), -1, 'no raw tag from the report or the account name');
    const safe = ' &lt;img src=x onerror=&quot;alert(1)&quot;&gt;';
    for (const k of ['Store', 'PERIOD', 'TITLE', 'BASIS', 'Spend', 'KPINOTE', 'PLATCMP', 'COSTCMP', 'WHY', 'LINE', 'BULLET', 'ITEM', 'META', 'ITEMLINE',
      'AFTER', 'CAUSE', 'CHECK', 'NEXT', 'ACTIONS', 'ACTAFTER', 'FOOT']) {
      assert(html.indexOf(k + safe) > -1, k + ' shown, escaped');
    }
    // جدول المؤشرات: عمود رقم المنصة للمؤشر اللي ليه رقم بس
    const rows = html.split('<tr>').slice(1).map((x) => x.split('</tr>')[0]);
    assertEquals(rows.map((x) => x.split('<td').length - 1), [4, 3], 'the platform column only where there is a platform figure');
    assert(rows[0].indexOf('1,111') > -1, 'the platform figure');
    assert(html.indexOf('<li style="line-height:1.8">BULLET' + safe + '</li>') > -1, 'bullets as a list');
    // بطاقة «مستقر» بنفس العنوان: سطرها بيظهر من غير ما العنوان يتكرر جوه البطاقة
    const note = html.lastIndexOf('<div style="border-inline-start:4px solid', html.indexOf('NOTE-SAME-TITLE'));
    assert(note > -1 && html.slice(note, html.indexOf('NOTE-SAME-TITLE')).indexOf('TITLE' + safe) < 0, 'no repeated title in the note card');
    assert(html.indexOf('<p>ALERTS-HTML</p>') > -1, 'the alerts section as built');
    assertEquals(w.errs, []);
  });
});
// التوجيه بعد البوابات (handler.ts — فروع متنفّذتش قبل كده، قياس الفروع ٢٥ نوفمبر ٢٠٢٦): المُشغّل بمفتاحه الصحيح (والرد ٢٠٢ مع EdgeRuntime
// والتشغيل في الخلفية)، والإيقاف والانضمام لمعالجهم من غير دخول، و«login.status»، وبعد الدخول: «seen» بيحفظ بيانات الحساب من رد Meta نفسها
// منضّفة، و«list» إجابات المستخدم ده بس، وبوابة معاينة المدير (سر التطبيق مش صالح ٥٠٣، مش مدير ٤٠٣، حساب بشكل غلط ٤٠٠، والمدير = المعاينة)
Deno.test('نقطة الدخول — التوجيه: المُشغّل بمفتاحه، والإيقاف والانضمام، وseen من رد Meta منضّف، وlist للمستخدم ده بس، وبوابة معاينة المدير', async () => {
  const SITE_O = 'https://adscenter.online', TOK = 'EAAB' + 'x'.repeat(40), ADMIN = 'EAAB' + 'a'.repeat(40);
  const RLM = String.fromCharCode(0x200f);   // علامة اتجاه مخفية في اسم الحساب اللي Meta بترجّعه (بتتبني وقت التشغيل — مش مكتوبة في الملف)
  const asked: string[] = [], touched: any[] = [], jobs: Promise<unknown>[] = [];
  let roles: unknown = { data: [{ user: '777', role: 'administrators' }] };
  const eng = await engineFiles();
  stubFetch((url, init) => {
    asked.push(url);
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return json(true);
    if (url.indexOf('/rest/v1/rpc/runner_key_check') > -1) return json(true);
    if (url.indexOf('/rest/v1/rpc/touch_account') > -1) { touched.push(JSON.parse(String(init && init.body))); return new Response('', { status: 200 }); }
    if (url.indexOf('/rest/v1/app_access') > -1) return json([{ role: 'pilot' }]);
    if (url.indexOf('/rest/v1/feedback') > -1) {
      return json([{ block: 'b1', since: '2026-11-01', until: '2026-11-07', verdict: 'yes', reasons: null, note: null, answered_at: '2026-11-08T00:00:00Z' }]);
    }
    // المُشغّل من غير مستخدمين: تشغيل فاضي
    if (url.indexOf('/rest/v1/user_digests') > -1 || url.indexOf('/rest/v1/digest_outbox') > -1 || url.indexOf('/rest/v1/rpc/digest_claim') > -1) return json([]);
    if (url.indexOf('/rest/v1/rpc/beat') > -1) return new Response('', { status: 200 });
    if (url.indexOf('/roles?') > -1) return roles ? json(roles) : json({ error: { message: 'bad secret' } }, 400);
    if (url.indexOf('/me?') > -1) return json({ id: url.indexOf(encodeURIComponent(ADMIN)) > -1 ? '777' : '555' });
    if (url.indexOf('/act_1?fields=id,name,currency,timezone_name&') > -1) {
      return json({ id: 'act_1', name: 'Store' + RLM + ' One ' + 'x'.repeat(300), currency: 'SAR', timezone_name: 'Asia/Riyadh' });
    }
    if (url.indexOf('graph.facebook.com') > -1) return json({ error: { code: 190, message: 'invalid' } }, 400);
    return eng(url) || json({ message: 'unexpected ' + url }, 500);
  });
  const fake = (headers: Record<string, string>, raw: string) => ({ method: 'POST', headers: new Headers(headers), text: () => Promise.resolve(raw) }) as unknown as Request;
  const post = async (body: unknown, headers: Record<string, string> = {}) => {
    const r = await handle(fake({ origin: SITE_O, ...headers }, JSON.stringify(body)));
    return { status: r.status, body: await r.json().catch(() => null) };
  };
  const realLog = console.log;
  console.log = () => {};
  try {
    // المُشغّل بمفتاحه: يستنى التشغيل (من غير EdgeRuntime) — ومع EdgeRuntime يرد ٢٠٢ على طول والتشغيل في الخلفية
    assertEquals(await post({ action: 'run' }, { 'x-runner-key': 'right-key' }), { status: 200, body: { ok: true } });
    (globalThis as any).EdgeRuntime = { waitUntil: (p: Promise<unknown>) => { jobs.push(p); } };
    try {
      assertEquals(await post({ action: 'run' }, { 'x-runner-key': 'right-key' }), { status: 202, body: { accepted: true } });
      assertEquals(jobs.length, 1, 'the run goes on in the background');
      await jobs[0];
    } finally { delete (globalThis as any).EdgeRuntime; }
    // من غير دخول: الإيقاف بتوقيعه والانضمام بتوقيعه — كل واحد لمعالجه
    assertEquals(await post({ action: 'stop' }), { status: 400, body: { error: 'link' } });
    assertEquals(await post({ action: 'join.peek' }), { status: 403, body: { error: 'link' } });
    const auth = { authorization: 'Bearer ' + (await jwt(good())) };
    assertEquals(await post({ action: 'login.status' }, auth), { status: 200, body: { ok: true, verified: true, access: true, email: 'a@b.co', role: 'pilot' } });
    // seen: بيانات الحساب من رد Meta نفسها منضّفة (المحارف المخفية بتتشال والاسم ٢٠٠ حرف بالكتير)
    assertEquals(await post({ action: 'seen', token: TOK, accountId: 'act_1' }, auth), { status: 200, body: { ok: true } });
    assertEquals(touched.map((t) => [t.p_platform, t.p_account_id, t.p_name.length, t.p_name.indexOf(RLM), t.p_currency, t.p_timezone]),
      [['meta', 'act_1', 200, -1, 'SAR', 'Asia/Riyadh']]);
    // list: إجابات المستخدم ده بس (من الدخول، مش من الطلب)
    asked.length = 0;
    const list = await post({ action: 'list', token: TOK, viewKey: 'meta:act_1', user: 'someone-else' }, auth);
    assertEquals(list, { status: 200, body: { entries: [{ block: 'b1', since: '2026-11-01', until: '2026-11-07', verdict: 'yes', reasons: [], note: '', at: '2026-11-08T00:00:00Z' }] } });
    const q = asked.filter((u) => u.indexOf('/rest/v1/feedback') > -1);
    assert(q.length === 1 && q[0].indexOf('user_id=eq.user-1&') > -1 && q[0].indexOf('someone-else') < 0, 'only this user: ' + q[0]);
    // بوابة معاينة المدير
    roles = null;
    assertEquals((await post({ action: 'digest.preview', token: ADMIN, accountId: 'act_1' }, auth)).status, 503, 'the app secret check failed');
    roles = { data: [{ user: '777', role: 'administrators' }] };
    assertEquals(await post({ action: 'digest.preview', token: TOK, accountId: 'act_1' }, auth), { status: 403, body: { error: 'admins only' } });
    assertEquals(await post({ action: 'digest.previewSummary', token: ADMIN, accountId: 'act_x' }, auth), { status: 400, body: { error: 'account' } });
    assertEquals(await post({ action: 'digest.preview', token: ADMIN, accountId: 'act_1' }, auth), { status: 200, body: { error: 'lost' } }, 'the preview itself');
    assertEquals(await post({ action: 'digest.previewSummary', token: ADMIN, accountId: 'act_1' }, auth), { status: 200, body: { error: 'lost' } });
  } finally { console.log = realLog; restoreFetch(); }
});
// وسم «عُدّل…» على إعلانات Snapchat (snapEdits — فرع متنفّذش قبل كده، قياس الفروع ٢٥ نوفمبر ٢٠٢٦): سجل التغييرات للشغّالة بس في دفعات ٢٠،
// وكل تغيير لإعلانه أو مجموعته أو حملته، والأقدم من ٨ أيام بيتشال، والدفعة اللي فشلت عناصرها من غير وسم منها (زي الأداة js/snapchat.js)
Deno.test('Snapchat — وسم «عُدّل»: الشغّالة بس في دفعات ٢٠، وكل تغيير لإعلانه أو مجموعته أو حملته، والأقدم من ٨ أيام بيتشال، والدفعة الفاشلة من غير وسم', async () => {
  const undo = fixedClock(RUN_NOW);
  const calls: any[] = [];
  stubFetch((url, init) => {
    if (url !== 'https://adscenter.online/api/digest-fetch') return json({ message: 'unexpected ' + url }, 500);
    const body = JSON.parse(String(init && init.body)), ids = body.call.ids;
    calls.push(ids);
    if (calls.length === 2) return json({ error: 'refresh failed', code: 'UPSTREAM' }, 502);
    const keys = ['campaign', 'adsquad', 'ad'].flatMap((l) => (ids[l] || []).map((id: string) => l + ':' + id));
    return json({ status: 200, sealed: body.sealed, data: { done: keys, changes: [
      { level: 'ad', id: 'a1', at: '2026-11-17T09:00:00.000Z', fields: { creative_id: { before: 'cr1', after: 'cr2' } } },
      { level: 'campaign', id: 'c1', at: '2026-11-16T09:00:00.000Z', fields: { daily_budget_micro: { before: 100000000, after: 200000000 } } },
      // من ١٣ يوم: أقدم من ٨ أيام
      { level: 'adsquad', id: 'sq1', at: '2026-11-05T09:00:00.000Z', fields: { targeting: { before: 'x', after: 'y' } } }
    ] } });
  });
  try {
    const ad = (id: string, sq: string, c: string, active = true) => ({ nativeId: id, adsetId: sq, campaignId: c, active }) as any;
    const cands = [...Array.from({ length: 21 }, (_, i) => ad('a' + (i + 1), 'sq1', 'c1')), ad('b1', 'sq2', 'c2'), ad('z', 'sq1', 'c1', false)];
    await snapEdits({ user: RUN_U, account: 'S1', sealed: 'sealed-x' }, cands, 'Asia/Riyadh');
    // الشغّالة بس: حملتين ومجموعتين و٢٢ إعلان = ٢٦، في دفعتين (٢٠ و٦) — والإعلان المتوقف مش منهم
    assertEquals(calls.map((x) => [x.campaign.length, x.adsquad.length, x.ad.length]), [[2, 2, 16], [0, 0, 6]]);
    assert(calls.every((x) => x.ad.indexOf('z') < 0), 'the stopped ad is not asked');
    const kinds = (id: string) => {
      const c = cands.find((x) => x.nativeId === id);
      return c.edits ? c.edits.map((e: any) => e.kind + '@' + e.level) : null;
    };
    assertEquals(kinds('a1'), ['budget@campaign', 'creative@ad'], 'its campaign and its own edit, by time');
    assertEquals(kinds('a2'), ['budget@campaign'], 'its campaign edit; the 13-day-old ad-set edit is dropped');
    assertEquals(kinds('a21'), ['budget@campaign'], 'its own batch failed: only what came from the batch that worked');
    assertEquals(kinds('b1'), null, 'nothing changed in its campaign or ad set, and its own batch failed');
    assertEquals(kinds('z'), ['budget@campaign'], 'a stopped ad still shows its campaign edit');
  } finally { restoreFetch(); undo(); }
});
// رسائل الملخص التلاتة بالإنجليزي (التفعيل، وتغيير البريد للعنوان القديم الأول، والإيقاف — فروع متنفّذتش قبل كده، قياس الفروع ٢٥ نوفمبر ٢٠٢٦)،
// وفشل إرسالها بيتسجّل في send_log بسببه والعملية نفسها بتنجح (الملخص اتفعّل أو اتغيّر أو وقف حتى لو خدمة البريد واقعة)
Deno.test('الملخص — رسائل التفعيل وتغيير البريد والإيقاف بالإنجليزي، وفشل إرسالها بيتسجّل والعملية بتكمّل', async () => {
  const A = '11111111-2222-3333-4444-555555555555', T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const store = fakeDigestDb();
  const call = async (action: string, body: Record<string, unknown>) => {
    const r = await handleDigest(action, body, null, A);
    return { status: r.status, body: await r.json() };
  };
  try {
    assertEquals((await call('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', days: [0, 3], hour: 9, lang: 'en', consent: true })).status, 200);
    const on = store.mails[store.mails.length - 1];
    assertEquals([on.subject, on.to], ['Automatic summary turned on', ['a@store.com']]);
    assert(String(on.html).indexOf('lang="en"') > -1 && String(on.html).indexOf('dir="ltr"') > -1, 'an English, left-to-right mail');
    assert(String(on.html).indexOf('Store one') > -1 && String(on.html).indexOf('/stop?u=' + A + '&') > -1, 'names the account, stop link for this user');
    // تغيير البريد: إشعار للعنوان القديم الأول، وبعده التأكيد للجديد
    const before = store.mails.length;
    assertEquals((await call('digest.update', { email: 'new@store.com', lang: 'en' })).status, 200);
    const [moved, again] = store.mails.slice(before);
    assertEquals([moved.subject, moved.to, again.subject, again.to],
      ['Your summary email address was changed', ['a@store.com'], 'Automatic summary turned on', ['new@store.com']]);
    assert(String(moved.html).indexOf('lang="en"') > -1, 'English too');
    assertEquals((await call('digest.disable', {})).status, 200);
    const off = store.mails[store.mails.length - 1];
    assertEquals([off.subject, off.to], ['Automatic summary turned off', ['new@store.com']]);
    // خدمة البريد واقعة: كل رسالة فشلها بيتسجّل بسببه، والعملية نفسها بتنجح
    store.mailFails = true;
    store.logs.length = 0;
    assertEquals((await call('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', lang: 'en', consent: true })).status, 200);
    assertEquals((await call('digest.update', { email: 'b@store.com' })).status, 200);
    assertEquals((await call('digest.disable', {})).status, 200);
    assertEquals(store.logs.map((l) => [l.type, l.status]), [['enabled', 'failed'], ['moved', 'failed'], ['enabled', 'failed'], ['disabled', 'failed']]);
    assert(store.logs.every((l) => typeof l.error === 'string' && l.error.indexOf('resend 500') === 0), 'with the reason: ' + JSON.stringify(store.logs.map((l) => l.error)));
  } finally { restoreDigestEnv(); }
});
// صمود المُشغّل (فروع متنفّذتش قبل كده، قياس الفروع ٢٥ نوفمبر ٢٠٢٦): حد Meta للتطبيق كله قرّب (٧٥٪ — مشترك بين كل المستخدمين والأداة نفسها) =
// مفيش حسابات Meta تانية في التشغيل ده؛ حجز لمستخدم مبقاش مفعّل بيتفك من غير فحص؛ فحص الحساب وقع = «خطأ» ويرجع بعد ١٠ دقايق؛ تحديث الحساب في
// الآخر وقع = الحجز بيخلص لوحده؛ تذكير الانضمام وقع = التشغيل بيكمّل — وكل فشل سطر في السجل من غير أي بيانات حساب
Deno.test('صمود المُشغّل: حد Meta للتطبيق بيوقف حسابات Meta في التشغيل، وحجز من غير مستخدم بيتفك، والفشل في أي خطوة بيتسجّل والتشغيل بيكمّل', async () => {
  await withRunWorld(async (w) => {
    // ١) حد التطبيق: الحساب الأول رجّع استهلاك ٨٠٪ ← الحجز الجاي من Snapchat بس
    w.ctl.appUsage = 80;
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals([r1.outcomes, (r1.meta as any).appPct], [{ 'meta:ok': 1 }, 80], 'log: ' + w.errs.join(' | '));
    assertEquals(w.claimArgs, [['meta', 'snapchat', 'google'], ['snapchat', 'google']], 'no more Meta accounts in this run (Google since stage 4ب)');
    w.ctl.appUsage = undefined;
    // ٢) حجز لمستخدم مبقاش مفعّل (وقف ملخصه بعد ما الحساب اتحجز): الحجز بيتفك من غير فحص
    const OTHER = '33333333-4444-5555-6666-777777777777';
    w.st.user_digest_accounts.push({ user_id: OTHER, platform: 'meta', account_id: 'act_9', name: null, checked_at: null, claimed_until: '2026-11-18T07:08:00.000Z',
      need_summary: null, need_monthly: null, edits_at: null, retry_after: null });
    w.claims.push(claimRow(w.st.user_digest_accounts[1], true));
    const r2 = await runAll('runner-key');
    assertEquals([r2.claimed, r2.outcomes, w.st.user_digest_accounts[1].claimed_until], [1, {}, null], 'released without a check');
    // ٣) فحص الحساب وقع (قاعدة البيانات رفضت قراءة البصمات): «خطأ»، والحساب بيرجع بعد ١٠ دقايق، والحجز اتفك
    w.ctl.fail = { table: 'user_alert_marks', method: 'GET' };
    w.claim();
    const r3 = await runAll('runner-key');
    const a = w.st.user_digest_accounts[0];
    assertEquals([r3.outcomes, a.claimed_until, a.retry_after], [{ 'meta:error': 1 }, null, '2026-11-18T07:15:00.000Z']);
    assert(w.errs.some((x) => x.indexOf('runner account failed') === 0), 'logged: ' + w.errs.join(' | '));
    // ٤) تحديث الحساب في الآخر وقع: «خطأ» من التشغيل، والحجز بيفضل لحد ما يخلص لوحده (٣ دقايق)
    w.ctl.fail = { table: 'user_digest_accounts', method: 'PATCH' };
    w.claim();
    const r4 = await runAll('runner-key');
    assertEquals(r4.outcomes, { 'meta:error': 1 });
    assert(w.errs.some((x) => x.indexOf('runner job failed') === 0), 'logged: ' + w.errs.join(' | '));
    assert(w.st.user_digest_accounts[0].claimed_until > RUN_NOW, 'the claim runs out on its own');
    w.ctl.fail = undefined;
    // ٥) دقيقة تذكير الانضمام (كل ١٠ دقايق) والتذكير وقع: التشغيل بيكمّل
    fixedClock('2026-11-18T07:10:00.000Z');
    const r5 = await runAll('runner-key');
    assertEquals(r5.joinReminded, 0);
    assert(w.errs.some((x) => x.indexOf('join reminders failed') === 0), 'logged: ' + w.errs.join(' | '));
    // ولا سطر من دول فيه بيانات حساب
    assert(w.errs.every((x) => x.indexOf('act_') < 0 && x.indexOf(RUN_U) < 0 && x.indexOf(OTHER) < 0 && x.indexOf('@') < 0), 'no account data in the log: ' + w.errs.join(' | '));
  });
});
// حواف صغيرة متنفّذتش قبل كده (قياس الفروع ٢٥ نوفمبر ٢٠٢٦): مفتاح قاعدة البيانات بصيغتيه (الجديدة sb_secret_ من غير Authorization، والقديمة JWT
// كمان Bearer، وJSON بايظ في SUPABASE_SECRET_KEYS = القديمة)، وإرسال البريد من غير مفتاحه = خطأ واضح مش طلب بمفتاح فاضي، وربط Meta اللي فاضل
// في صلاحيته أقل من دقيقة = اربط من جديد (مش مفتاح هيخلص في الطريق)، وعملية ربط مش معروفة = ٤٠٠
Deno.test('حواف: مفتاح قاعدة البيانات بصيغتيه، والبريد من غير مفتاحه، وربط Meta فاضل فيه أقل من دقيقة، وعملية ربط مش معروفة', async () => {
  const seen: { apikey: string; auth: string }[] = [];
  let life = 120;
  const keep = ['SUPABASE_SECRET_KEYS', 'SUPABASE_SERVICE_ROLE_KEY', 'RESEND_API_KEY'].map((k) => [k, Deno.env.get(k)] as [string, string | undefined]);
  const put = (k: string, v: string | undefined) => { if (v === undefined) Deno.env.delete(k); else Deno.env.set(k, v); };
  stubFetch((url, init) => {
    if (url.indexOf('/rest/v1/') > -1 || url.indexOf('/auth/v1/') > -1) {
      const h = new Headers((init && init.headers) as HeadersInit);
      seen.push({ apikey: h.get('apikey') || '', auth: h.get('authorization') || '' });
      return json([]);
    }
    if (url.indexOf('/oauth/access_token') > -1) return json({ access_token: 'LONGTOKEN_abcdefghijklmnopqrstuvwxyz', expires_in: life });
    if (url.indexOf('/me?') > -1) return json({ id: '42' });
    throw new Error('unexpected fetch ' + url);
  });
  const OLD = 'eyJhbGciOiJIUzI1NiJ9.legacy.sig';
  try {
    put('SUPABASE_SECRET_KEYS', JSON.stringify({ default: 'sb_secret_abc' }));
    put('SUPABASE_SERVICE_ROLE_KEY', OLD);
    await db('x?select=1', { method: 'GET' });
    await authAdmin('users', { method: 'GET' });
    put('SUPABASE_SECRET_KEYS', '{bad json');
    await db('x?select=1', { method: 'GET' });
    put('SUPABASE_SECRET_KEYS', undefined);
    await authAdmin('users', { method: 'GET' });
    assertEquals(seen, [{ apikey: 'sb_secret_abc', auth: '' }, { apikey: 'sb_secret_abc', auth: '' }, { apikey: OLD, auth: 'Bearer ' + OLD }, { apikey: OLD, auth: 'Bearer ' + OLD }],
      'the new key alone; the old JWT key also as Bearer; broken JSON falls back to the old key');
    put('RESEND_API_KEY', undefined);
    await assertRejects(() => sendEmail('a@b.co', 's', '<p>h</p>', 't'), Error, 'resend key missing');
    // ربط Meta: مفتاح فاضل فيه دقيقتين بيتجدد عادي، وفاضل فيه ٣٠ ثانية = التجديد بيطلب ربط من جديد
    const renewIn = async (secs: number) => {
      life = secs;
      const r = await handleMetaLink('meta.seal', { token: 'SHORTTOKEN_abcdefghijklmnop' }, 'user-a', null);
      assertEquals(r.status, 200);
      return (await handleMetaLink('meta.renew', { sealed: (await r.json()).sealed }, 'user-a', null)).status;
    };
    assertEquals([await renewIn(120), await renewIn(30)], [200, 410], 'less than a minute left = link again');
    assertEquals((await handleMetaLink('meta.nonsense', {}, 'user-a', null)).status, 400);
  } finally {
    keep.forEach(([k, v]) => put(k, v));
    restoreFetch();
  }
});
// التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦ (١٢٣ — RFC 9110 §15.5.2 و§15.6.3، ومبدأ OWASP «fail securely»: الرفض عند العطل، بس بسببه الصح): التأكد
// من الدخول اتعطّل (مفاتيح التوقيع ماجتش من Supabase، أو قاعدة البيانات مردّتش) كان بيبان ٤٠١ «دخولك خلص» — والأداة بتودّي العميل لصفحة
// الدخول، وهناك جلسته على الجهاز بتتمسح أو بيتبعت له رمز جديد على البريد. دلوقتي العطل بيرمي والدالة بترد ٥٠٢ (مفيش دخول من غير تأكد)،
// والمفتاح البايظ لسه null؛ ولما المفاتيح ترجع الدخول بيشتغل على طول (الفشل مبيتحفظش ساعة)؛ والقائمة بتاخد EC P-256 برقمه بس.
// الساعة بتتقدّم ساعتين عشان القائمة المحفوظة تتجاب تاني — والحفظ بيفضل على الساعة المتقدّمة، فده آخر اختبار بيلمس مفاتيح التوقيع
Deno.test('الدخول — عطل مؤقت: مفاتيح التوقيع أو قاعدة البيانات مردّتش = ٥٠٢ مش ٤٠١، ولما ترجع الدخول بيشتغل على طول، والمفاتيح EC P-256 بس', async () => {
  let jwksDown = true, sessionDown = false, sendDown = false, tryDown = false;
  const XY = { x: publicJwk.x, y: publicJwk.y };
  stubFetch((url) => {
    if (url === ISSUER + '/.well-known/jwks.json') {
      if (jwksDown) throw new TypeError('network down');
      return json({ keys: [{ kty: 'RSA', crv: 'P-256', kid: 'r1', ...XY }, { kty: 'EC', crv: 'P-384', kid: 'p384', ...XY }, { kty: 'EC', crv: 'P-256', ...XY },
        { ...publicJwk, kid: 'k1' }] });
    }
    if (url.indexOf('/rest/v1/app_access') > -1) return json([{ role: 'pilot' }]);
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return sessionDown ? json({ message: 'down' }, 503) : json(true);
    if (url.indexOf('/rest/v1/login_sessions') > -1) {
      return json([{ session_id: 'session-1', user_id: 'user-1', code_hash: 'h', code_expires_at: new Date(Date.now() + 60000).toISOString(), attempts: 0, sends: 0, verified_at: null }]);
    }
    if (url.indexOf('/rest/v1/rpc/login_send') > -1) return sendDown ? json({ message: 'down' }, 500) : json(1);
    if (url.indexOf('/rest/v1/rpc/login_try') > -1) return tryDown ? json({ message: 'down' }, 500) : json(1);
    throw new Error('unexpected fetch ' + url);
  });
  const undo = fixedClock(new Date(Date.now() + 2 * 3600000).toISOString());
  const realErr = console.error, logged: string[] = [];
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  try {
    const tok = await jwt(good());
    const req = () => new Request('https://x.test/', { method: 'POST', headers: { authorization: 'Bearer ' + tok } });
    // ١) المفاتيح ماجتش: مش null (يعني مش «المفتاح غلط») — بيرمي، والدالة بترد ٥٠٢ من غير تفاصيل
    await assertRejects(() => verifyJwt(tok));
    await assertRejects(() => requireLogin(req()));
    await assertRejects(() => handleLogin('login.status', {}, req(), null));
    const viaHandle = await handle(({ method: 'POST', headers: new Headers({ origin: 'https://adscenter.online', authorization: 'Bearer ' + tok }),
      text: () => Promise.resolve(JSON.stringify({ action: 'usettings.get' })) }) as unknown as Request);
    assertEquals([viaHandle.status, await viaHandle.json()], [502, { error: 'upstream' }], 'not 401 LOGIN');
    // ٢) رجعت: الدخول بيشتغل على طول (الفشل مااتحفظش لحد ساعة)، والقائمة: EC P-256 برقمه بس
    jwksDown = false;
    assertEquals(((await verifyJwt(tok)) || {}).sub, 'user-1', 'works right after the keys are back');
    for (const kid of ['r1', 'p384', 'undefined']) assertEquals(await verifyJwt(await jwt(good(), { alg: 'ES256', kid })), null, 'skipped key ' + kid);
    // مفتاح بايظ لسه null (مش عطل): توقيع مش base64، ومحتوى مش كائن حتى لو موقّع
    assertEquals(await verifyJwt(tok.split('.').slice(0, 2).join('.') + '.@@@'), null, 'signature not base64');
    assertEquals(await verifyJwt(await jwt(null as unknown as Record<string, unknown>)), null, 'signed null payload');
    // ٣) قاعدة البيانات مردّتش على «الجلسة مأكَّدة؟»: عطل، مش «مش مأكَّدة» — صفحة الدخول كانت بتبعت رمز جديد على البريد
    sessionDown = true;
    await assertRejects(() => requireLogin(req()));
    await assertRejects(() => handleLogin('login.status', {}, req(), null));
    sessionDown = false;
    assertEquals(await requireLogin(req()), { id: 'user-1', email: 'a@b.co' });
    // ٤) حجز إرسال الرمز أو خصم المحاولة وقع بخطأ غير «الدالة مش موجودة»: عطل يطلع زي ما هو، مش العدّ القديم
    sendDown = true;
    await assertRejects(() => handleLogin('login.code', {}, req(), null), Error, 'db 500');
    tryDown = true;
    await assertRejects(() => handleLogin('login.verify', { code: '123456' }, req(), null), Error, 'db 500');
    // ٥) عملية دخول مش معروفة
    assertEquals((await handleLogin('login.nonsense', {}, req(), null)).status, 400);
    assert(logged.some((x) => x.indexOf('sync failed usettings.get') === 0) && logged.every((x) => x.indexOf(tok) < 0), 'logged without the token: ' + logged.join(' | '));
  } finally {
    console.error = realErr;
    undo();
    restoreFetch();
  }
});
// حواف الانضمام (فروع متنفّذتش قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦): حقل مش نص أو فاضي بعد التنظيف بيترفض باسمه؛ سقف إشعارات اليوم = رسالة
// واحدة لصاحب الأداة إن الإشعارات وقفت (من غير بيانات الطلب، وفشلها بيتسجّل والطلب محفوظ)؛ عدّاد السقف نفسه وقع = الإشعار بيتبعت زي الأول؛
// الإشعار فشل = الطلب محفوظ والعميل بياخد «تم»؛ رسالة التفعيل فيها سطر TikTok لو طلبه؛ التذكير قبل الموعد بساعة = «ساعة واحدة»؛ والأرقام في
// إشعارات صاحب الأداة عربية (١٢٤)
Deno.test('حواف الانضمام: الحقول الفاضية، ورسالة سقف اليوم مرة واحدة، والعدّاد الواقع، والإشعار الفاشل، وTikTok في التفعيل، و«ساعة واحدة»، وأرقام عربية', async () => {
  // طلب جديد بصفة صاحب متجر (من ٢٩ نوفمبر ٢٠٢٦)، والطلب القديم المحفوظ (req) لسه بصفة «وكالة» — بيتعرض عادي
  const good = { role: 'owner_managed', name: 'سارة', business: 'متجر', store: 'shop.example', country: 'السعودية', platforms: ['meta'], fb: '@sara.k',
    email: 'sara@x.example', consent: true, ms: 9000 };
  const send = async (b: Record<string, unknown>) => { const r = await handleJoin('join', b, null); return [r.status, await r.json()]; };
  const req = (o: Record<string, unknown>) => ({ id: JOIN_ID, email: 'sara@x.example', role: 'agency', name: 'سارة', business: 'B', store_url: 'https://shop.example/',
    country: 'C', platforms: ['meta'], fb_profile: 'https://www.facebook.com/sara.k', google_email: null, snap_email: null, whatsapp: null, lang: 'ar', status: 'new',
    submissions: 1, activated_at: null, created_at: '2026-11-20T09:00:00Z', updated_at: '2026-11-20T09:00:00Z', consent_at: '2026-11-20T09:00:00Z', ...o });
  const realErr = console.error, logged: string[] = [];
  console.error = (...a: unknown[]) => { logged.push(a.map(String).join(' ')); };
  // عدّاد السقف بإجابة لكل نوع (fakeJoinDb بيرد نفس الإجابة للكل). 'down' = قاعدة البيانات وقعت
  const budgetBy = (answer: Record<string, unknown>) => {
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.indexOf('/rest/v1/rpc/mail_budget_take') > -1) {
        const a = answer[JSON.parse(String(init && init.body)).p_kind];
        return Promise.resolve(a === 'down' ? json({ message: 'down' }, 500) : json(a));
      }
      return inner(input, init);
    }) as typeof fetch;
  };
  try {
    // ١) حقل مش نص، أو فاضي بعد التنظيف
    let s = fakeJoinDb();
    const bad: [Record<string, unknown>, string][] = [[{ name: 5 }, 'name'], [{ store: '   ' }, 'store'], [{ fb: '' }, 'fb'], [{ whatsapp: '   ' }, 'whatsapp']];
    for (const [patch, field] of bad) assertEquals(await send({ ...good, ...patch }), [400, { error: 'field', field }], JSON.stringify(patch));
    assertEquals(s.reqs.length, 0);
    restoreDigestEnv();
    // ٢) سقف اليوم خلص: الطلب محفوظ، ورسالة واحدة لصاحب الأداة إن الإشعارات وقفت — بأرقام عربية ومن غير بيانات الطلب
    s = fakeJoinDb();
    budgetBy({ 'join': false, 'join-capped': true });
    assertEquals(await send(good), [200, { ok: true }]);
    assertEquals([s.reqs.length, s.mails.length, s.mails[0].to, s.mails[0].subject], [1, 1, ['support@adscenter.online'], 'طلبات الانضمام: توقفت رسائل اليوم عند ٤٠']);
    assert(String(s.mails[0].text).indexOf('إلى ٤٠،') > -1, 'Arabic digits in the body too');
    assert(String(s.mails[0].html).indexOf('sara') < 0 && String(s.mails[0].text).indexOf('سارة') < 0, 'no request data in the cap notice');
    restoreDigestEnv();
    // ... ورسالة السقف فشلت: بتتسجّل، والطلب محفوظ، والعميل «تم»
    s = fakeJoinDb({ mailFails: true });
    budgetBy({ 'join': false, 'join-capped': true });
    assertEquals([await send(good), s.reqs.length], [[200, { ok: true }], 1]);
    assert(logged.some((x) => x.indexOf('join cap notice failed') === 0), logged.join(' | '));
    restoreDigestEnv();
    // ٣) عدّاد السقف نفسه وقع: الإشعار بيتبعت زي الأول (منخسرش طلب حقيقي بسبب عطل عندنا)
    s = fakeJoinDb();
    budgetBy({ 'join': 'down' });
    assertEquals([await send(good), s.mails.length, s.mails[0] && s.mails[0].to], [[200, { ok: true }], 1, ['support@adscenter.online']]);
    restoreDigestEnv();
    // ٤) الإشعار نفسه فشل: الطلب محفوظ، والعميل «تم»، والسبب في السجل من غير بيانات الطلب
    s = fakeJoinDb({ mailFails: true });
    assertEquals([await send(good), s.reqs.length], [[200, { ok: true }], 1]);
    assert(logged.some((x) => x.indexOf('join notify failed') === 0) && logged.every((x) => x.indexOf('sara') < 0), logged.join(' | '));
    restoreDigestEnv();
    // ٥) رسالة التفعيل لطلب فيه TikTok: سطر «غير متاح بعد»
    s = fakeJoinDb();
    s.reqs.push(req({ platforms: ['meta', 'tiktok'] }));
    const sig = await linkSig('ads-center/join-invited/v1:', 'join:' + JOIN_ID);
    assertEquals((await handleJoin('join.activate', { id: JOIN_ID, sig }, null)).status, 200);
    assert(String(s.mails[0].text).indexOf('ربط TikTok ما هو متاح بعد') > -1, 'the TikTok line');
    restoreDigestEnv();
    // ٦) التذكير قبل الموعد بساعة: «ساعة واحدة»
    s = fakeJoinDb();
    const h23 = new Date(Date.now() - 23 * 3600000).toISOString();
    s.reqs.push(req({ id: 'h23', email: 'h@x.example', name: 'Nh', created_at: h23, updated_at: h23, reminded_at: null }));
    assertEquals(await joinReminders(), 1);
    assertEquals(s.mails[0].subject.split(' — ')[0], 'تذكير: باقٍ ساعة واحدة على موعد تفعيل Nh');
    restoreDigestEnv();
    // ٧) (١٢٤) إشعار صاحب الأداة: عدد مرات الإرسال وتاريخ التفعيل بالأرقام العربية
    const m = await adminMail(req({ submissions: 3, activated_at: '2026-11-21T09:00:00Z' }) as any, true);
    assert(m.html.indexOf('>٣</td>') > -1, 'submissions in Arabic digits');
    assert(m.html.indexOf('(٢٠٢٦-١١-٢١)') > -1, 'the activation date in Arabic digits');
  } finally {
    console.error = realErr;
    restoreDigestEnv();
  }
});
// حواف سجل المشكلات (فروع متنفّذتش قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦): بداية مش تاريخ = القرار مرفوض؛ جهاز تاني سجّل نفس المشكلة في نفس
// اللحظة (الفهرس الفريد رفض الدفعة) = بنسجّل واحدة واحدة ونسيب المكررة من غير ما الطلب يفشل؛ التصرّف المتأخر بيتسجّل (٢٦ نوفمبر ٢٠٢٦) وبعد
// ما المشكلة تخلص لأ؛ وعملية مش معروفة = ٤٠٠
Deno.test('حواف سجل المشكلات: بداية مش تاريخ، وتسجيل جهازين في نفس اللحظة، وتصرّف متأخر وبعد انتهاء المشكلة، وعملية مش معروفة', async () => {
  assert(!decisionOk('not a date', { handledAt: null }, Date.now()), 'no start date: never accepted');
  const calls: { method: string; url: string; body: any }[] = [];
  const first = new Date(Date.now() - 30 * 3600000).toISOString();
  const w: StoreWorld = { owner: '11111111-2222-3333-4444-555555555555', accounts: { meta: 'act_123' } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('graph.facebook.com') > -1) return json({ id: 'act_123', name: 'X' });
    if (url.indexOf('/rest/v1/alert_episodes') > -1) {
      const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null;
      calls.push({ method, url, body });
      if (method === 'GET' && url.indexOf('ended_at=is.null') > -1) return json([]);
      if (method === 'GET' && url.indexOf('select=id,first_at,ended_at,decided_at,handled_at') > -1) {
        // ٧ لسه من غير تصرّف (واتقال عليها «لسه» قبل كده)، و٨ خلصت من ٢٠ ساعة، و٩ اتعالجت خلاص
        return json([{ id: 7, first_at: first, ended_at: null, decided_at: first, handled_at: null },
          { id: 8, first_at: first, ended_at: new Date(Date.parse(first) + 10 * 3600000).toISOString(), decided_at: null, handled_at: null },
          { id: 9, first_at: first, ended_at: null, decided_at: first, handled_at: first }]);
      }
      if (method === 'GET') return json([]);
      // الفهرس الفريد: الدفعة اللي فيها مشكلة سجّلها جهاز تاني بتترفض كلها، والصف المكرر لوحده بيترفض
      if (method === 'POST') return (Array.isArray(body) ? body : [body]).some((r: any) => r.ad_id === '22') ? json({ code: '23505' }, 409) : new Response(null, { status: 201 });
      return new Response(null, { status: 204 });
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const who = { platform: 'meta', accountId: 'act_123', platformToken: 'TOKEN_abcdefghijklmnopqrstuvwxyz' }, U = '11111111-2222-3333-4444-555555555555';
    const res = await handleEpisodes('episodes.sync', { ...who, open: [{ ad: '11', kind: 'waste' }, { ad: '22', kind: 'waste' }] }, U, null);
    assertEquals(res.status, 200, 'the request does not fail');
    assertEquals(calls.filter((c) => c.method === 'POST').map((c) => (Array.isArray(c.body) ? c.body.map((r: any) => r.ad_id) : c.body.ad_id)), [['11', '22'], '11', '22'],
      'the batch, then one by one (the duplicate is left)');
    calls.length = 0;
    // تصرّف بعد ٢٦ ساعة (قرارات صاحب المنتج ٢٦ نوفمبر ٢٠٢٦): بيتسجّل حتى لو اتقال قبل كده «لسه مفيش تصرّف»؛ وتصرّف بعد ما المشكلة خلصت
    // مبقاش ردّ عليها، واللي اتسجّل له تصرّف مبيتغيّرش
    const late = new Date(Date.parse(first) + 26 * 3600000).toISOString();
    const dec = await handleEpisodes('episodes.decide', { ...who, decisions: [{ id: 7, handledAt: late, action: 'budget' }, { id: 8, handledAt: late, action: 'pause' },
      { id: 9, handledAt: late, action: 'pause' }] }, U, null);
    const patched = calls.filter((c) => c.method === 'PATCH');
    assertEquals([(await dec.json()).saved, patched.length], [1, 1], 'only the late action on the open problem');
    assert(/id=eq\.7&handled_at=is\.null/.test(patched[0].url) && patched[0].body.handled_at === late, 'upgraded from «not yet»');
    assertEquals((await handleEpisodes('episodes.other', { ...who }, U, null)).status, 400);
  } finally { restoreFetch(); }
});
// مبالغ المشكلة على الخادم (قرار صاحب المنتج ٢٦ نوفمبر ٢٠٢٦: «على خادمنا بعد اكتمالها»): مرة واحدة، وبعد ما أيامها تكمل بس، وبعملتها
// وقت التنبيه؛ والخسارة اليومية مبقتش بتتحفظ (٢٧ نوفمبر ٢٠٢٦) — اللي بيبعتها جهاز قديم بيتجاهل
Deno.test('سجل المشكلات: المبالغ بتتحفظ مرة واحدة للمشكلة اللي أيامها كملت، بعملتها، ومن غير الخسارة اليومية', async () => {
  const calls: { method: string; url: string; body: any }[] = [];
  const day = 86400000, old = new Date(Date.now() - 9 * day).toISOString(), recent = new Date(Date.now() - 2 * day).toISOString();
  const w: StoreWorld = { owner: '11111111-2222-3333-4444-555555555555', accounts: { meta: 'act_123' } };
  stubFetch((url, init) => {
    const s = storeRest(url, init, w);
    if (s) return s;
    if (url.indexOf('graph.facebook.com') > -1) return json({ id: 'act_123', name: 'X' });
    if (url.indexOf('/rest/v1/alert_episodes') > -1) {
      const method = (init && init.method) || 'GET';
      calls.push({ method, url, body: init && init.body ? JSON.parse(String(init.body)) : null });
      if (method === 'GET') {
        return json([{ id: 1, handled_at: old, ended_at: null, amount_currency: null },        // اتعالجت من ٩ أيام: كملت
          { id: 2, handled_at: recent, ended_at: null, amount_currency: 'SAR' },                  // من يومين: لسه
          { id: 3, handled_at: null, ended_at: old, amount_currency: 'USD' },                    // خلصت بس بعملة تانية
          { id: 4, handled_at: null, ended_at: old, amount_currency: 'SAR' }]);                  // خلصت من غير تصرّف
      }
      return new Response(null, { status: 204 });
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const who = { platform: 'meta', accountId: 'act_123', platformToken: 'TOKEN_abcdefghijklmnopqrstuvwxyz' }, U = '11111111-2222-3333-4444-555555555555';
    const amounts = [{ id: 1, saved: 204, lost: 30, cur: 'SAR', daily: 30 }, { id: 2, saved: 40, lost: 0, cur: 'SAR' }, { id: 3, saved: 0, lost: 10, cur: 'SAR' },
      { id: 4, saved: 0, lost: 45, cur: 'SAR', daily: 99 }];
    const res = await handleEpisodes('episodes.amounts', { ...who, amounts }, U, null);
    assertEquals([res.status, (await res.json()).saved], [200, 2]);
    const get = calls.find((c) => c.method === 'GET');
    assert(!!get && get.url.indexOf('amounts_at=is.null') > -1 && get.url.indexOf('store_id=eq.' + STORE) > -1, 'only rows without amounts, of this store');
    assert(get!.url.indexOf('baseline_daily') < 0, 'the daily loss is not even read');
    const p = calls.filter((c) => c.method === 'PATCH');
    assertEquals(p.map((c) => [/id=eq\.(\d+)&amounts_at=is\.null/.exec(c.url)?.[1], c.body.saved_amount, c.body.lost_amount, c.body.amount_currency, 'baseline_daily' in c.body]),
      [['1', 204, 30, 'SAR', false], ['4', 0, 45, 'SAR', false]], 'complete only; the daily loss an old device sent is not stored');
    assert(p.every((c) => typeof c.body.amounts_at === 'string'), 'when they were stored');
    calls.length = 0;
    assertEquals((await handleEpisodes('episodes.amounts', { ...who, amounts: [{ id: 1, saved: -5, lost: 0, cur: 'SAR' }] }, U, null)).status, 400);
    assertEquals(calls.length, 0, 'a bad amount: nothing read or written');
  } finally { restoreFetch(); }
});
// Google في سجل المشكلات (٢٦ نوفمبر ٢٠٢٦): الرمز لازم يكون لتطبيقنا وبصلاحية Google Ads، والحساب مفتوح لصاحبه (ومعاه رقم المدير لو الحساب
// تحت حساب مدير)، وأي حاجة تانية = ٤٠٠ أو ٤٠٣ من غير قراءة ولا كتابة
Deno.test('التحقق من حساب Google: الرمز لتطبيقنا وبصلاحية Google Ads، والحساب مفتوح لصاحبه برقم المدير', async () => {
  const CID = '755601072390-jvljtdc8799o59fjffvtq43p70765jqn.apps.googleusercontent.com';
  let info: any = { azp: CID, scope: 'https://www.googleapis.com/auth/adwords' }, accountOk = true, seenHeaders: Record<string, string> = {}, asked = 0;
  let answer = '1234567890';
  stubFetch((url, init) => {
    if (url.indexOf('oauth2.googleapis.com/tokeninfo') > -1) return info ? json(info) : json({ error: 'invalid_token' }, 400);
    if (url.indexOf('googleads.googleapis.com/v24/customers/1234567890/googleAds:search') > -1) {
      asked++;
      seenHeaders = Object.fromEntries(new Headers((init && init.headers) as HeadersInit).entries());
      return accountOk ? json({ results: [{ customer: { id: answer } }] }) : json({ error: { code: 403 } }, 403);
    }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const T = 'ya29.TOKEN_abcdefghijklmnopqrstuvwxyz';
    assertEquals(await googleAccount(T, '1234567890', '9999999999'), true);
    assertEquals([seenHeaders['login-customer-id'], seenHeaders['authorization']], ['9999999999', 'Bearer ' + T], 'the manager account and the token');
    assertEquals(await googleAccount(T, '1234567890', null), true);
    assertEquals(seenHeaders['login-customer-id'], undefined, 'no manager: no header');
    accountOk = false;
    assertEquals(await googleAccount(T, '1234567890', null), false, 'the account is not open to this token');
    // الرد لحساب غير المطلوب (طفرة ٢٦ نوفمبر ٢٠٢٦ عاشت: «فيه صف» كان كفاية) = مفيش إثبات، وكذلك رد من غير صفوف
    accountOk = true; answer = '1111111111';
    assertEquals(await googleAccount(T, '1234567890', null), false, 'a row for another account is no proof');
    answer = '';
    assertEquals(await googleAccount(T, '1234567890', null), false, 'a row with no account id is no proof');
    answer = '1234567890';
    accountOk = true; asked = 0;
    info = { azp: 'someone-else.apps.googleusercontent.com', scope: 'https://www.googleapis.com/auth/adwords' };
    assertEquals([await googleAccount(T, '1234567890', null), asked], [false, 0], 'another app\'s token: Google Ads is not even asked');
    info = { aud: CID, scope: 'email' };
    assertEquals(await googleAccount(T, '1234567890', null), false, 'no Google Ads scope');
    info = null;
    assertEquals(await googleAccount(T, '1234567890', null), false, 'an expired token');
    info = { azp: CID, scope: 'https://www.googleapis.com/auth/adwords' };
    const ok = await verifyAccount({ platform: 'google', accountId: '1234567890', platformToken: T, loginCustomerId: '9999999999' }, null);
    assertEquals(ok, { platform: 'google', id: '1234567890' });
    for (const bad of [{ accountId: '123-456-7890' }, { accountId: '12345' }, { loginCustomerId: 'x' }, { loginCustomerId: 9999999999 }]) {
      const r = await verifyAccount({ platform: 'google', accountId: '1234567890', platformToken: T, ...bad }, null);
      assert(r instanceof Response && r.status === 400, JSON.stringify(bad));
    }
    accountOk = false;
    const no = await verifyAccount({ platform: 'google', accountId: '1234567890', platformToken: T }, null);
    assert(no instanceof Response && no.status === 403, 'not open to this token');
  } finally { restoreFetch(); }
});
// تفضيلات المستخدم (من ٣١ أكتوبر — عملة الأرقام المجمّعة، وموافقة ملاحظة لوحة «ما حققته مع الأداة») مكانش ليها أي اختبار (قياس الفروع ٢٥ نوفمبر
// ٢٠٢٦): العملة كود من ٣ حروف كبيرة أو null (من غير تفضيل)، والموافقة true بس، وأي حاجة تانية بتتشال؛ وتفضيلات غلط في الحفظ = رفض الطلب كله؛
// وسجل حساب إعلاني في الأساس بيتعدّ في حد المفاتيح؛ وطلب مش كائن، وأهداف مش كائن = رفض؛ ورد Snapchat مش JSON = مفيش إثبات وصول
Deno.test('تفضيلات المستخدم: العملة كود أو null، والموافقة true بس، والغلط بيرفض الطلب كله؛ ورد Snapchat مش JSON = مفيش وصول', async () => {
  assertEquals(cleanPrefs({ currency: 'SAR', valueAck: true, evil: 1 }), { currency: 'SAR', valueAck: true });
  assertEquals(cleanPrefs({ currency: null }), { currency: null }, 'null = no preference');
  assertEquals(cleanPrefs({ currency: 'sar', valueAck: 'yes' }), null, 'nothing valid = nothing');
  assertEquals(cleanPrefs([1]), null);
  assertEquals(cleanUserSettings({ all: { roasTarget: 4 }, prefs: { currency: 'USD', valueAck: false } }), { all: { roasTarget: 4 }, prefs: { currency: 'USD' } });
  assertEquals(cleanUserWrite({ changes: { prefs: { valueAck: true } } }), { base: null, changes: { prefs: { valueAck: true } }, goals: null, asked: false });
  // الموافقة على النسخة التانية من الملاحظة (٢٦ نوفمبر ٢٠٢٦ — التسجيل اتوسّع): true بس، وبتتحفظ جنب الأولى
  assertEquals(cleanPrefs({ valueAck: true, valueAck2: true }), { valueAck: true, valueAck2: true });
  assertEquals(cleanPrefs({ valueAck2: 1 }), null, 'consent is true only');
  // والتالتة (٧ ديسمبر ٢٠٢٦ — «ما حققته» على خادمنا): true بس
  assertEquals(cleanPrefs({ valueAck2: true, valueAck3: true }), { valueAck2: true, valueAck3: true });
  assertEquals(cleanPrefs({ valueAck3: 'yes' }), null);
  assertEquals([cleanPrefs({ valueSeen3: true, valueAck3: true }), cleanPrefs({ valueSeen3: 1 }), cleanPrefs({ valueSeen3: false })], [{ valueAck3: true, valueSeen3: true }, null, null],
    'the notice was shown: true only');
  // التسجيل الواقف بيرجع من هنا بس — إيقافه من value.stop (بيمسح الصلاحيات معاه)
  assertEquals([cleanPrefs({ valueOff: true }), cleanPrefs({ valueAck3: true, valueOff: false })], [null, { valueAck3: true, valueOff: false }]);
  // والرابعة (١٣ ديسمبر ٢٠٢٦ — القراءة اليومية لـ Google، «شغّله من جديد» بيبعتها): true بس
  assertEquals([cleanPrefs({ valueAck3: true, valueAck4: true, valueOff: false }), cleanPrefs({ valueAck4: 'yes' }), cleanPrefs({ valueAck4: false })],
    [{ valueAck3: true, valueAck4: true, valueOff: false }, null, null]);
  assertEquals(cleanUserWrite({ changes: { prefs: { valueAck2: true } } }), { base: null, changes: { prefs: { valueAck2: true } }, goals: null, asked: false });
  assertEquals(cleanUserWrite({ changes: { prefs: { currency: 'XX' } } }), null, 'bad prefs refuse the whole request');
  assertEquals(cleanUserWrite({ base: { all: { roasTarget: 5 }, acct: { 'meta:act_1': { roasTarget: 3 } } } }),
    { base: { all: { roasTarget: 5 }, acct: { 'meta:act_1': { roasTarget: 3 } } }, changes: {}, goals: null, asked: false }, 'an account record in the base');
  assertEquals([cleanUserWrite('x'), cleanUserWrite(null)], [null, null], 'not an object: refused, not thrown');
  assertEquals(cleanUserWrite({ goals: [5] }), null);
  // رد Snapchat ٢٠٠ بس مش JSON: مفيش إثبات وصول للحساب (٤٠٣)، ومفيش قراءة للسجل
  let reads = 0;
  stubFetch((url) => {
    if (url.indexOf('adsapi.snapchat.com') > -1) return new Response('<html>oops</html>', { status: 200 });
    if (url.indexOf('/rest/v1/account_settings') > -1) { reads++; return json([]); }
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const r = await handleSettings('settings.get', { platform: 'snapchat', accountId: 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0', platformToken: 'TOKEN_abcdefghijklmnopqrstuvwxyz' }, null);
    assertEquals([r.status, reads], [403, 0]);
  } finally { restoreFetch(); }
});
// حواف الملخص (فروع متنفّذتش قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦): مفتاح التشفير بطول غلط = خطأ واضح، والفشل مبيتحفظش (المفتاح بيتشتق تاني لما
// السر يتصلّح)؛ المفتاح الطويل من Meta: من غير سر التطبيق، أو الشبكة وقعت، أو Meta رفضت، أو رد من غير مفتاح أو مش JSON = null، ومن غير مدة = ٦٠
// يوم؛ المفتاح الطويل مش شايف الحساب = ٥٠٢ ومفيش حاجة اتحفظت؛ أيام مش قائمة = ٤٠٠؛ توقيت Snapchat مش نص أو مش معروف = الرياض؛ تفعيل حساب تاني
// = رسالة التأكيد فيها اسم الأول كمان؛ والصلاحية المحفوظة: مبتتفكش = «decrypt failed»، وMeta رفضتها = «meta rejected stored token» — «مش شغالة»
Deno.test('حواف الملخص: مفتاح التشفير الغلط، والمفتاح الطويل من Meta، وحساب مش ظاهر للمفتاح الطويل، والأيام، وتوقيت Snapchat، والصلاحية المحفوظة', async () => {
  const U = '11111111-2222-3333-4444-555555555555', T = 'TOKEN_abcdefghijklmnopqrstuvwxyz';
  const keepKey = Deno.env.get('TOKEN_ENC_KEY') as string, keepSecret = Deno.env.get('META_APP_SECRET');
  // ١) مفتاح التشفير بطول غلط: خطأ واضح، والفشل مبيتحفظش لنفس الغرض
  try {
    Deno.env.set('TOKEN_ENC_KEY', btoa('sixteen-byte-key'));
    await assertRejects(() => linkSig('ads-center/edge-test/v1:', 'x'), Error, 'token key invalid');
    Deno.env.set('TOKEN_ENC_KEY', keepKey);
    const sig = await linkSig('ads-center/edge-test/v1:', 'x');
    assert(typeof sig === 'string' && sig.length >= 20, 'derived again once the secret is right');
  } finally { Deno.env.set('TOKEN_ENC_KEY', keepKey); }
  // ٢) المفتاح الطويل من Meta
  let answer: () => Response | Promise<Response> = () => json({});
  stubFetch((url) => { if (url.indexOf('/oauth/access_token') > -1) return answer(); throw new Error('unexpected fetch ' + url); });
  try {
    answer = () => json({ access_token: 'LONG' });
    Deno.env.delete('META_APP_SECRET');
    assertEquals(await longLived(T), null, 'no app secret (even if Meta would answer)');
    Deno.env.set('META_APP_SECRET', 'sec');
    answer = () => json({ access_token: 'LONG' }, 500);
    assertEquals(await longLived(T), null, 'a failed answer is never trusted');
    answer = () => { throw new TypeError('network down'); };
    assertEquals(await longLived(T), null, 'network down');
    answer = () => json({ error: { code: 190 } }, 400);
    assertEquals(await longLived(T), null, 'Meta refused');
    answer = () => json({ token_type: 'bearer' });
    assertEquals(await longLived(T), null, 'no token in the answer');
    answer = () => new Response('oops', { status: 200 });
    assertEquals(await longLived(T), null, 'not JSON');
    answer = () => json({ access_token: 'LONG' });
    const t0 = Date.now(), ll = await longLived(T);
    const days = ll ? (Date.parse(ll.expiresAt) - t0) / 86400000 : 0;
    assert(ll && ll.token === 'LONG' && days > 59.9 && days < 60.1, 'no expiry from Meta = 60 days: ' + days);
  } finally {
    restoreFetch();
    if (keepSecret === undefined) Deno.env.delete('META_APP_SECRET'); else Deno.env.set('META_APP_SECRET', keepSecret);
  }
  // ٣) عمليات الملخص
  const store = fakeDigestDb();
  const marks: string[] = [];
  let vaultRow: Record<string, string> | null = null, rejectStored = false;
  const inner = globalThis.fetch;
  globalThis.fetch = ((input: string | URL | Request, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    // الحساب act_404 ظاهر للمفتاح القصير بس (المفتاح الطويل مش شايفه)
    if (url.indexOf('/act_404?') > -1 && url.indexOf('LONG_lived') > -1) return Promise.resolve(json({ error: { code: 100 } }, 400));
    if (rejectStored && url.indexOf('/act_1?') > -1 && url.indexOf('STORED_tok') > -1) return Promise.resolve(json({ error: { code: 190 } }, 400));
    if (url.indexOf('/rest/v1/rpc/vault_user_get') > -1) return Promise.resolve(json(vaultRow ? [vaultRow] : []));
    if (url.indexOf('/rest/v1/rpc/vault_user_mark_error') > -1) { marks.push(JSON.parse(String(init && init.body)).p_error); return Promise.resolve(new Response('', { status: 200 })); }
    return inner(input, init);
  }) as typeof fetch;
  const call = async (action: string, body: Record<string, unknown>) => { const r = await handleDigest(action, body, null, U); return { status: r.status, body: await r.json() }; };
  try {
    // المفتاح الطويل مش شايف الحساب: ٥٠٢ ومفيش صلاحية ولا ملخص اتحفظوا
    assertEquals(await call('digest.enable', { token: T, accountId: 'act_404', email: 'a@store.com', consent: true }), { status: 502, body: { error: 'meta exchange' } });
    assertEquals([store.tokens.length, store.digests.length], [0, 0]);
    // أيام مش قائمة
    assertEquals(await call('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', consent: true, days: 'mon' }), { status: 400, body: { error: 'days' } });
    // التفعيل بحسابين ورا بعض: رسالة التأكيد التانية فيها اسم الأول كمان
    assertEquals((await call('digest.enable', { token: T, accountId: 'act_1', email: 'a@store.com', consent: true })).status, 200);
    assertEquals((await call('digest.enable', { token: T, accountId: 'act_2', email: 'a@store.com', consent: true })).status, 200);
    const last = store.mails[store.mails.length - 1];
    assert(String(last.html).indexOf('Store one') > -1 && String(last.html).indexOf('Store two') > -1, 'both accounts named');
    // توقيت Snapchat مش نص، أو مش معروف = الرياض
    const snap = (timezone: unknown) => call('digest.enable', { platform: 'snapchat', accountId: 'a1b2c3d4-e5f6-4a7b-8c9d-0123456789a0',
      sealed: 'v2.' + 'A'.repeat(16) + '.' + 'B'.repeat(40), name: 'Snap store', timezone, email: 'a@store.com', consent: true });
    for (const tz of [5, 'Mars/Phobos']) {
      assertEquals((await snap(tz)).status, 200);
      assertEquals(store.digests[0].timezone, 'Asia/Riyadh', 'timezone ' + JSON.stringify(tz));
    }
    // الصلاحية المحفوظة مبتتفكش: «decrypt failed» ومش شغالة
    vaultRow = { ciphertext: 'AAAA', iv: 'BBBBBBBBBBBBBBBB' };
    assertEquals((await call('digest.get', { accountId: 'act_1' })).body.current.tokenWorks, false);
    // Meta رفضت الصلاحية المحفوظة: «meta rejected stored token» ومش شغالة
    const s = await seal('STORED_tok_abcdefghijklmnop', 'act_1');
    vaultRow = { ciphertext: s.ct, iv: s.iv }; rejectStored = true;
    assertEquals((await call('digest.get', { accountId: 'act_1' })).body.current.tokenWorks, false);
    assertEquals(marks, ['decrypt failed', 'meta rejected stored token']);
    rejectStored = false;
    assertEquals((await call('digest.get', { accountId: 'act_1' })).body.current.tokenWorks, true, 'works when Meta accepts it');
  } finally { restoreDigestEnv(); }
});
// نقطة الدخول — التوجيه بعد الدخول (فروع متنفّذتش قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦): كل عملية بدخول مكتمل بتوصل لمعالجها هو — ربط Meta المحفوظ،
// وإعدادات المستخدم، وسجل الحساب القديم، وسجل المشكلات، والملخص. توجيه مكسور كان هيوقع العملية على فحص مفتاح Meta (٤٠٠ token) من غير ما أي اختبار يلاحظ
Deno.test('نقطة الدخول — بعد الدخول كل عملية بتوصل لمعالجها: ربط Meta، وإعدادات المستخدم، والسجل القديم، وسجل المشكلات، والملخص', async () => {
  stubFetch((url, init) => {
    if (url === ISSUER + '/.well-known/jwks.json') return json({ keys: [{ ...publicJwk, kid: 'k1' }] });
    if (url.indexOf('/rest/v1/rpc/session_ok') > -1) return json(true);
    if (url.indexOf('/oauth/access_token') > -1) return json({ access_token: 'LONGTOKEN_abcdefghijklmnopqrstuvwxyz', expires_in: 5184000 });
    if (url.indexOf('/me?') > -1) return json({ id: '42' });
    if (url.indexOf('graph.facebook.com') > -1 && url.indexOf('/act_1?') > -1) return json({ id: 'act_1', name: 'X', currency: 'SAR', timezone_name: 'Asia/Riyadh' });
    // موافقة طلب الانضمام لبريد الدخول اللي في الرمز (a@b.co) بس — التوجيه لازم يوصّل البريد لإعدادات المستخدم (٢٦ نوفمبر ٢٠٢٦)
    if (url.indexOf('/rest/v1/pilot_requests') > -1) return json(url.indexOf('email=eq.a%40b.co&') > -1 ? [{ consent_version: '2026-11-26' }] : []);
    if (url.indexOf('/rest/v1/rpc/user_settings_apply') > -1) return json({ all: {}, prefs: { valueAck2: true } });
    // المستخدم مالك المتجر STORE (المتجر وفريقه — ٢٧ نوفمبر ٢٠٢٦)
    const s = storeRest(url, init, { owner: '11111111-2222-3333-4444-555555555555', accounts: { meta: 'act_1' } });
    if (s) return s;
    if (url.indexOf('/rest/v1/rpc/store_people') > -1) return json([{ user_id: '11111111-2222-3333-4444-555555555555', email: 'a@b.co', role: 'owner', since: '2026-11-27T00:00:00Z' }]);
    if (url.indexOf('/rest/v1/') > -1) return ((init && init.method) || 'GET') === 'GET' || url.indexOf('/rpc/') > -1 ? json([]) : new Response(null, { status: 204 });
    throw new Error('unexpected fetch ' + url);
  });
  try {
    const tok = await jwt({ ...good(), sub: '11111111-2222-3333-4444-555555555555' });   // معالجات المستخدم بتقبل رقم UUID بس
    const post = async (body: Record<string, unknown>) => {
      const r = await handle(({ method: 'POST', headers: new Headers({ origin: 'https://adscenter.online', authorization: 'Bearer ' + tok }),
        text: () => Promise.resolve(JSON.stringify(body)) }) as unknown as Request);
      return { status: r.status, body: await r.json() };
    };
    const who = { platform: 'meta', accountId: 'act_1', platformToken: 'TOKEN_abcdefghijklmnopqrstuvwxyz' };
    const seal = await post({ action: 'meta.seal', token: 'SHORTTOKEN_abcdefghijklmnop' });
    assert(seal.status === 200 && /^m1\./.test(seal.body.sealed), 'meta.seal: ' + JSON.stringify(seal));
    const us = await post({ action: 'usettings.get' });
    assert(us.status === 200 && 'settings' in us.body, 'usettings.get: ' + JSON.stringify(us));
    assertEquals(us.body.settings, { all: {}, prefs: { valueAck2: true } }, 'the sign-in email reaches the join-consent check');
    const old = await post({ action: 'settings.get', ...who });
    assert(old.status === 200 && 'settings' in old.body, 'settings.get: ' + JSON.stringify(old));
    const ep = await post({ action: 'episodes.sync', ...who, open: null });
    assert(ep.status === 200 && Array.isArray(ep.body.episodes), 'episodes.sync: ' + JSON.stringify(ep));
    const dg = await post({ action: 'digest.get' });
    assert(dg.status === 200 && Array.isArray(dg.body.accounts) && 'current' in dg.body, 'digest.get: ' + JSON.stringify(dg));
    // «ما حققته» (value.ts — ٧ ديسمبر ٢٠٢٦): كل عمليات «value.» بتوصل لمعالجها
    assertEquals([await post({ action: 'value.stop' }), await post({ action: 'value.nope' })], [{ status: 200, body: { ok: true } }, { status: 400, body: { error: 'action' } }]);
    // المتجر وفريقه (stores.ts — ٢٧ نوفمبر ٢٠٢٦): عمليات «store.» بعد الدخول بتوصل لمعالجها
    const st = await post({ action: 'store.team', store: STORE });
    assert(st.status === 200 && st.body.role === 'owner' && Array.isArray(st.body.people), 'store.team: ' + JSON.stringify(st));
    // ودعوة المتجر من غير دخول: رمز مش موجود = «gone» (مش ٤٠١)
    const r = await handle(({ method: 'POST', headers: new Headers({ origin: 'https://adscenter.online' }),
      text: () => Promise.resolve(JSON.stringify({ action: 'invite.peek', t: 'x'.repeat(43) })) }) as unknown as Request);
    assertEquals([r.status, await r.json()], [200, { state: 'gone' }], 'invite.peek without sign-in');
  } finally { restoreFetch(); }
});
// البريد وقع وقت إرسال العاجل (Resend): الوعد في تعليق sendUrgent — «لو الإرسال فشل البصمات المستنية متتحفظش، فالفحص الجاي بيلاقي التنبيه ويبعته
// تاني» — مكانش ليه اختبار (فرع متنفّذش قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦): «فشل» في السجل بسببه، ومفيش بصمة، والفحص الجاي بيرجّع التنبيه
// للطابور والإرسال بينجح — التنبيه العاجل مبيضيعش لما خدمة البريد تقع
Deno.test('المُشغّل — البريد وقع وقت إرسال العاجل: «فشل» في السجل، ومفيش بصمة، والفحص الجاي بيرجّعه والإرسال بينجح', async () => {
  await withRunWorld(async (w) => {
    w.claim();
    await runAll('runner-key');                              // الفحص: العاجل في الطابور
    w.ctl.mailFails = true;
    const r2 = await runAll('runner-key');                   // الإرسال: البريد وقع
    assertEquals(r2.sent, { 'urgent-failed': 1 }, 'log: ' + w.errs.join(' | '));
    assertEquals(w.st.send_log.map((x) => [x.type, x.status, String(x.error).slice(0, 10)]), [['urgent', 'failed', 'resend 503']]);
    assertEquals([w.mails.length, w.st.user_alert_marks, w.st.digest_outbox], [0, [], []], 'no mark kept; the queue was read');
    w.ctl.mailFails = false;
    fixedClock('2026-11-18T08:05:00.000Z');
    w.claim();
    await runAll('runner-key');                              // الفحص الجاي: التنبيه لسه قايم ومفيش بصمة = في الطابور تاني
    const r4 = await runAll('runner-key');                   // الإرسال
    assertEquals([r4.sent, w.mails.length], [{ 'urgent-sent': 1 }, 1], 'log: ' + w.errs.join(' | '));
    assertEquals(w.st.user_alert_marks.map((x) => [x.object_id, x.times_sent]), [['waste', 1]], 'the mark is saved once the mail is out');
  });
});
// صفحة الإعلان وقعت مؤقتاً (٥xx أو مفيش رد خالص): بنستنى ثانيتين ونص ونجرّب تاني — رجعت = مفيش تنبيه، لسه واقعة = «الرابط معطّل» (فرع متنفّذش
// قبل كده — قياس الفروع ٢٥ نوفمبر ٢٠٢٦). من غير المحاولة التانية كان أي عطل لحظي في متجر العميل هيبعت له تنبيه عاجل. (٤٠٤ = معطّل من أول مرة)
Deno.test('المُشغّل — صفحة وقعت مؤقتاً: محاولة تانية بعد ثانيتين ونص — رجعت = مفيش تنبيه، لسه واقعة = «الرابط معطّل»', async () => {
  await withRunWorld(async (w) => {
    w.ctl.down = { 'https://shop.example/p-good1': [503], 'https://shop.example/p-good2': [0, 502] };
    w.claim();
    const r1 = await runAll('runner-key');
    assertEquals(r1.outcomes, { 'meta:ok': 1 }, 'log: ' + w.errs.join(' | '));
    const fresh = w.st.digest_outbox.filter((r) => r.kind === 'urgent' && r.period === '')[0].payload.fresh as any[];
    const links = fresh.filter((a) => a.code === 'link-broken');
    assertEquals(links.length, 1, 'only the page that is still down: ' + JSON.stringify(links).slice(0, 300));
    assert(String(links[0].detail).indexOf('https://shop.example/p-good2') > -1, 'the page still down: ' + links[0].detail);
    const count = (u: string) => w.probes.filter((p) => p === u).length;
    assertEquals([count('https://shop.example/p-good1'), count('https://shop.example/p-good2'), count('https://shop.example/p-waste')], [2, 2, 1],
      'tried again only when it failed');
    // رسالة العاجل بالتنبيهين لمستخدم بالإنجليزي: «Urgent: 2 things need action» (فرع متنفّذش قبل كده — المثنى العربي مختبر في الطابور)
    w.st.user_digests[0].lang = 'en';
    const r2 = await runAll('runner-key');
    assertEquals(r2.sent, { 'urgent-sent': 1 }, 'log: ' + w.errs.join(' | '));
    assert(String(w.mails[0].subject).indexOf('Urgent: 2 things need action — ') === 0, 'the English count in the subject: ' + w.mails[0].subject);
  });
});
// نسخة Snapchat المقفولة مبتتفكش عندنا (مفتاح التشفير اتغيّر أو الصف اتلخبط — فرع متنفّذش قبل كده، قياس الفروع ٢٦ نوفمبر ٢٠٢٦): «decrypt failed»
// على النسخة، ونتيجة الحساب «decrypt-failed»، ومن غير أي طلب للـ Worker ولا رسالة للعميل — زي نظيرتها في Meta (العطل عندنا مش عنده)
Deno.test('المُشغّل — نسخة Snapchat المقفولة مبتتفكش: «decrypt failed» من غير طلب للـ Worker ولا رسالة', async () => {
  await withSnapWorld(async (w) => {
    w.ctl.garbage = true;
    w.claim();
    const r = await runAll('runner-key');
    assertEquals(r.outcomes, { 'snapchat:decrypt-failed': 1 }, 'log: ' + w.errs.join(' | '));
    assertEquals(w.vaultErrors, ['decrypt failed']);
    assertEquals([w.seen.filter((x) => x.indexOf('worker ') === 0), w.mails.length, w.st.digest_outbox], [[], 0, []], 'nothing asked from the Worker, nothing sent');
  });
});
// عملية ملخص مش معروفة بعد إثبات الوصول للحساب = ٤٠٠ (فرع متنفّذش قبل كده)
Deno.test('الملخص: عملية مش معروفة بعد إثبات الوصول = ٤٠٠', async () => {
  const store = fakeDigestDb();
  try {
    const r = await handleDigest('digest.nonsense', { token: 'TOKEN_abcdefghijklmnopqrstuvwxyz', accountId: 'act_1' }, null, '11111111-2222-3333-4444-555555555555');
    assertEquals([r.status, await r.json(), store.tokens.length, store.digests.length], [400, { error: 'action' }, 0, 0]);
  } finally { restoreDigestEnv(); }
});
// قائمة الإعلانات من Meta وقعت وقت الفحص (عطل مؤقت عندهم — فرع متنفّذش قبل كده، قياس الفروع ٢٦ نوفمبر ٢٠٢٦): الحساب «meta-retry» ويرجع بعد ١٠ دقايق،
// والتنبيه القائم بيفضل قائم — مبيتقفلش «حُلّ» من غير ما نشوف الأرقام (لو اتقفل، أول فحص سليم بعده كان هيبعته تاني كأنه جديد)، ومفيش رسالة
Deno.test('المُشغّل — قائمة الإعلانات من Meta وقعت وقت الفحص: «meta-retry» وبعد ١٠ دقايق، والتنبيه القائم بيفضل قائم ومفيش رسالة', async () => {
  await withRunWorld(async (w) => {
    w.claim();
    await runAll('runner-key');                              // الفحص
    await runAll('runner-key');                              // الإرسال: البصمة اتحفظت
    assertEquals(w.st.user_alert_marks.map((m) => [m.object_id, m.resolved_at]), [['waste', null]]);
    fixedClock('2026-11-19T08:05:00.000Z');   // أكتر من ٢٤ ساعة: التنبيه الغايب عن الأرقام كان هيتقفل «حُلّ» لو الفحص كمّل من غير أرقام
    w.ctl.adsFail = true;
    w.claim();
    const r3 = await runAll('runner-key');
    assertEquals(r3.outcomes, { 'meta:meta-retry': 1 }, 'log: ' + w.errs.join(' | '));
    const a = w.st.user_digest_accounts[0];
    assertEquals([a.claimed_until, a.retry_after, a.checked_at], [null, '2026-11-19T08:15:00.000Z', '2026-11-19T08:05:00.000Z'], 'back in 10 minutes');
    assertEquals(w.st.user_alert_marks.map((m) => [m.object_id, m.resolved_at]), [['waste', null]], 'still open: never «resolved» without the numbers');
    assertEquals([w.mails.length, w.st.digest_outbox.length], [1, 0], 'nothing new queued or sent');
  });
});
// تنبيه واحد لكل مجموعة إعلانية (alerts.js mergeBySet — ISA-18.2): الإعلانات اللي اتدمجت في تنبيه المضيف لازم تفضل «قائمة» في البصمات — من غيرها
// كانت هتتقفل «حُلّت» بعد ٢٤ ساعة وهي لسه بتهدر، وترجع كأنها جديدة (فرع متنفّذش قبل كده — قياس الفروع ٢٦ نوفمبر ٢٠٢٦). بالمحرك الحقيقي
Deno.test('قرار العاجل — إعلانين بيهدروا في نفس المجموعة: تنبيه واحد، والتاني «قائم» في البصمات مش «حُلّ»', () => {
  const G = globalThis as any;
  const keys = G.last7Days(G.todayKeyInTz('UTC')).slice(-7).map((d: any) => d.key);
  const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
  const ad = (id: string, daily: number[], res: number[], adsetId: string | null) => {
    const spend = sum(daily), r = sum(res);
    return { id, nativeId: id, platform: 'Meta', source: 'meta:act_1', placement: 'Camp', campaignId: 'c1', campaignName: 'Camp', adsetName: 'Set', offer: 'Ad ' + id,
      headline: 'H', desc: '', caption: 'C', format: 'image', themeClass: 'pv-t1', thumbUrl: null, landing: 'https://example.com', landingKind: 'website', active: true,
      pausedLevel: null, daily, dailyResults: res, dailySales: [0, 0, 0, 0, 0, 0, 0], dailyDates: keys, spend, results: r, resultKey: 'purchase', cpr: r ? spend / r : null,
      roas: null, frequency: null, daysAgo: 30, updatedDaysAgo: 5, currency: 'SAR', reviewStatus: null, deliveryReason: null, platformStatus: 'ACTIVE', period: null,
      adsetId, statusPartial: false, plat: null, baseStore: false, setLearns: true };
  };
  const n = (v: number) => [v, v, v, v, v, v, v];
  const W = [100, 100, 100, 100, 100, 100, 20], R = [5, 5, 5, 0, 0, 0, 0];
  const cands = [ad('good1', n(100), n(5), 's0'), ad('good2', n(100), n(5), 's0'), ad('waste', W, R, 's1'), ad('waste2', W, R, 's1')];
  const acct = { id: 'act_1', name: 'A', currency: 'SAR', timezone_name: 'UTC', account_status: 1, spend_cap: '0', amount_spent: '0' };
  const fam = familyOf('waste');
  const u = urgentAlerts('act_1', acct, cands, null, { maxCost: { purchase: 20 } });
  const wasteAlerts = u.urgent.filter((a: any) => a.code === 'waste');
  assertEquals(wasteAlerts.length, 1, 'one alert for the set: ' + JSON.stringify(u.urgent.map((a: any) => [a.code, a.adId])));
  const host = wasteAlerts[0], other = host.adId === 'waste' ? 'waste2' : 'waste';
  assertEquals(host.setMerged, [other], 'the other ad is merged into it');
  assertEquals(u.problems, [{ ad: 'waste', code: 'waste' }, { ad: 'waste2', code: 'waste' }], 'the value record counts each losing ad, by its own verdict');
  assert(u.alive[fam + '|' + other], 'the merged ad stays open in the marks: ' + JSON.stringify(Object.keys(u.alive)));
});

// ---------- المتجر وفريقه (stores.ts — المرحلة ١، قرارات صاحب المنتج ٢٦–٢٧ نوفمبر ٢٠٢٦) ----------
// قاعدة بيانات في الذاكرة بتفهم طلبات stores.ts بس (الفلاتر eq/is.null/gt/gte/or وselect المتداخل stores(...))، وحسابات الدخول، وResend
type TeamDb = {
  users: Record<string, string>; access: Record<string, string>; stores: any[]; members: any[]; invites: any[]; audit: any[]; settings: any[];
  userSettings: Record<string, any>; requests: Record<string, any>; mails: any[]; created: string[]; failMail?: boolean; links?: any[];
  // تنظيف الملخص بالبريد (المرحلة ٤ — digest.ts dropStoreDigests): «المستخدم|المتجر» لكل طلب حسابات ملخص بمتجر
  digestAsked?: string[];
};
function fakeTeam(seed: Partial<TeamDb>): TeamDb {
  // الدعوات مقفولة في النشر لحد قائمة «حسابات المتجر»: اختبارات الفريق بتشتغل وهي مفتوحة، واختبار «مقفولة» بيقفلها بنفسه
  TEAM.invitesOpen = true;
  const t: TeamDb = { users: {}, access: {}, stores: [], members: [], invites: [], audit: [], settings: [], userSettings: {}, requests: {}, mails: [], created: [], ...seed };
  let n = 0;
  const uuid = () => (++n).toString(16).padStart(8, '0') + '-aaaa-4bbb-8ccc-' + (n * 7).toString(16).padStart(12, '0');
  const emailOf = (id: string) => t.users[id];
  Deno.env.set('RESEND_API_KEY', 'test-resend-key');
  stubFetch((url, init) => {
    const method = (init && init.method) || 'GET', body = init && init.body ? JSON.parse(String(init.body)) : null;
    if (url.indexOf('api.resend.com/emails') > -1) {
      if (t.failMail) return json({ message: 'down' }, 500);
      t.mails.push(body);
      return json({ id: 'mail' + t.mails.length });
    }
    const u = new URL(url.replace(/^undefined/, 'http://db'));
    const eq = (k: string) => { const v = u.searchParams.get(k); return v && v.indexOf('eq.') === 0 ? v.slice(3) : null; };
    const isNull = (k: string) => u.searchParams.get(k) === 'is.null';
    const path = u.pathname;
    if (path === '/auth/v1/admin/users') { const id = uuid(); t.users[id] = body.email; t.created.push(body.email); return json({ id }); }
    if (path === '/auth/v1/admin/generate_link') return json({ properties: { hashed_token: 'reset_' + body.email.replace(/[^a-z0-9]/g, '_') } });
    if (path === '/rest/v1/rpc/auth_user_id') return json(Object.keys(t.users).find((id) => t.users[id] === body.p_email) || null);
    if (path === '/rest/v1/rpc/store_people') {
      const s = t.stores.find((x) => x.id === body.p_store);
      if (!s) return json([]);
      return json([{ user_id: s.owner_id, email: emailOf(s.owner_id), role: 'owner', since: s.created_at }]
        .concat(t.members.filter((m) => m.store_id === s.id).map((m) => ({ user_id: m.user_id, email: emailOf(m.user_id), role: m.role, since: m.created_at }))));
    }
    if (path === '/rest/v1/rpc/store_audit_view') {
      return json(t.audit.filter((a) => a.store_id === body.p_store).slice().reverse().slice(0, body.p_limit)
        .map((a) => ({ action: a.action, actor_email: a.actor ? emailOf(a.actor) : null, target: a.target, at: a.at })));
    }
    if (path === '/rest/v1/rpc/store_transfer') {
      const s = t.stores.find((x) => x.id === body.p_store && x.owner_id === body.p_from);
      const i = t.members.findIndex((m) => m.store_id === body.p_store && m.user_id === body.p_to);
      if (!s || i < 0 || body.p_from === body.p_to) return json(false);
      t.members.splice(i, 1);
      s.owner_id = body.p_to;
      t.members.push({ store_id: s.id, user_id: body.p_from, role: 'manager', created_at: new Date().toISOString() });
      return json(true);
    }
    if (path === '/rest/v1/stores') {
      if (method === 'POST') { const s = { id: uuid(), owner_id: body.owner_id, name: body.name, created_at: new Date().toISOString() }; t.stores.push(s); return json([s]); }
      const id = eq('id'), owner = eq('owner_id');
      const hit = t.stores.filter((s) => (!id || s.id === id) && (!owner || s.owner_id === owner));
      if (method === 'PATCH') { hit.forEach((s) => Object.assign(s, body)); return new Response(null, { status: 204 }); }
      if (method === 'DELETE') {
        hit.forEach((s) => {
          t.stores.splice(t.stores.indexOf(s), 1);
          t.members = t.members.filter((m) => m.store_id !== s.id); t.invites = t.invites.filter((x) => x.store_id !== s.id); t.audit = t.audit.filter((a) => a.store_id !== s.id);
        });
        return new Response(null, { status: 204 });
      }
      return json(hit);
    }
    if (path === '/rest/v1/store_members') {
      const sid = eq('store_id'), uid = eq('user_id');
      const hit = t.members.filter((m) => (!sid || m.store_id === sid) && (!uid || m.user_id === uid));
      if (method === 'POST') {
        if (!t.members.some((m) => m.store_id === body.store_id && m.user_id === body.user_id)) t.members.push({ ...body, created_at: new Date().toISOString() });
        return new Response(null, { status: 201 });
      }
      if (method === 'PATCH') { hit.forEach((m) => Object.assign(m, body)); return new Response(null, { status: 204 }); }
      if (method === 'DELETE') { t.members = t.members.filter((m) => hit.indexOf(m) < 0); return new Response(null, { status: 204 }); }
      if ((u.searchParams.get('select') || '').indexOf('stores(') > -1) {
        return json(hit.map((m) => { const s = t.stores.find((x) => x.id === m.store_id); return { role: m.role, stores: s ? { id: s.id, name: s.name } : null }; }));
      }
      return json(hit.map((m) => ({ role: m.role })));
    }
    if (path === '/rest/v1/store_settings') { t.settings.push(body); return new Response(null, { status: 201 }); }
    // حسابات المتجر (store.list بيرجّعها لكل متجر): متاجر الفريق هنا ملهاش حسابات لسه
    if (path === '/rest/v1/store_accounts') return json([]);
    // ربط المتجر بالمنصات (connect.ts): store.list بيقول المربوط بربط المالك دلوقتي بس، ونقل الملكية بيمسح ربط المالك القديم
    if (path === '/rest/v1/store_connections') {
      const ids = (/^in\.\((.*)\)$/.exec(u.searchParams.get('store_id') || '') || [])[1], sid = eq('store_id');
      const notBy = (u.searchParams.get('connected_by') || '').replace(/^neq\./, '');
      const hit = (t.links || []).filter((x) => (!sid || x.store_id === sid) && (!ids || ids.split(',').indexOf(x.store_id) > -1) && (!notBy || x.connected_by !== notBy));
      if (method === 'DELETE') { t.links = (t.links || []).filter((x) => hit.indexOf(x) < 0); return json(hit.map((x) => ({ platform: x.platform }))); }
      return json(hit.map((x) => { const s = t.stores.find((y) => y.id === x.store_id); return { ...x, stores: s ? { owner_id: s.owner_id } : null }; }));
    }
    if (path === '/rest/v1/store_audit') { t.audit.push({ ...body, at: new Date().toISOString() }); return new Response(null, { status: 201 }); }
    // حسابات الملخص بالبريد بمتجر (dropStoreDigests): بنسجّل مين اتسأل عنه — منطق التنظيف نفسه مختبَر في اختبار الملخص بربط المتجر
    if (path === '/rest/v1/user_digest_accounts' && method === 'GET') { (t.digestAsked = t.digestAsked || []).push(eq('user_id') + '|' + eq('store_id')); return json([]); }
    if (path === '/rest/v1/user_settings') { const uid = eq('user_id'); return json(uid && t.userSettings[uid] ? [{ settings: t.userSettings[uid] }] : []); }
    if (path === '/rest/v1/pilot_requests') { const e = eq('email'); return json(e && t.requests[e] ? [t.requests[e]] : []); }
    if (path === '/rest/v1/app_access') {
      const e = eq('email');
      if (method === 'POST') { if (!t.access[body.email]) t.access[body.email] = body.role; return new Response(null, { status: 201 }); }
      return json(e && t.access[e] ? [{ role: t.access[e] }] : []);
    }
    if (path === '/rest/v1/store_invites') {
      const now = Date.now();
      if (method === 'POST') { const inv = { id: uuid(), created_at: new Date().toISOString(), accepted_at: null, revoked_at: null, accepted_by: null, ...body }; t.invites.push(inv); return json([inv]); }
      const id = eq('id'), sid = eq('store_id'), em = eq('email'), th = eq('token_hash'), by = eq('invited_by');
      const gte = (u.searchParams.get('created_at') || '').replace(/^gte\./, ''), gt = (u.searchParams.get('expires_at') || '').replace(/^gt\./, '');
      let hit = t.invites.filter((x) => (!id || x.id === id) && (!sid || x.store_id === sid) && (!em || x.email === em) && (!th || x.token_hash === th) &&
        (!by || x.invited_by === by) &&
        (!isNull('accepted_at') || !x.accepted_at) && (!isNull('revoked_at') || !x.revoked_at) && (!gte || Date.parse(x.created_at) >= Date.parse(gte)) &&
        (!gt || Date.parse(x.expires_at) > Date.parse(gt)));
      const or = u.searchParams.get('or');
      if (or) {
        const cut = Date.parse((/lt\.([^,)]+)/.exec(or) || [])[1] || '');
        hit = hit.filter((x) => [x.accepted_at, x.revoked_at, x.expires_at].some((v) => v && Date.parse(v) < cut));
      }
      if (method === 'PATCH') { hit.forEach((x) => Object.assign(x, body)); return new Response(null, { status: 204 }); }
      if (method === 'DELETE') { t.invites = t.invites.filter((x) => hit.indexOf(x) < 0); return new Response(null, { status: 204 }); }
      void now;
      return json(hit.map((x) => { const s = t.stores.find((y) => y.id === x.store_id); return { ...x, stores: s ? { name: s.name } : null }; }));
    }
    throw new Error('unexpected fetch ' + url);
  });
  return t;
}
const OWNER = '0a0a0a0a-0000-4000-8000-000000000001', MANAGER = '0a0a0a0a-0000-4000-8000-000000000002', VIEWER = '0a0a0a0a-0000-4000-8000-000000000003',
  OUTSIDER = '0a0a0a0a-0000-4000-8000-000000000004', TEAM_STORE = '0b0b0b0b-0000-4000-8000-000000000001';
function teamWorld(extra: Partial<TeamDb> = {}): TeamDb {
  return fakeTeam({
    users: { [OWNER]: 'owner@x.example', [MANAGER]: 'manager@x.example', [VIEWER]: 'viewer@x.example', [OUTSIDER]: 'out@x.example' },
    access: { 'owner@x.example': 'pilot', 'manager@x.example': 'member', 'viewer@x.example': 'member', 'out@x.example': 'pilot' },
    stores: [{ id: TEAM_STORE, owner_id: OWNER, name: 'متجر سارة', created_at: '2026-11-27T00:00:00Z' }],
    members: [{ store_id: TEAM_STORE, user_id: MANAGER, role: 'manager', created_at: '2026-11-27T01:00:00Z' },
      { store_id: TEAM_STORE, user_id: VIEWER, role: 'viewer', created_at: '2026-11-27T02:00:00Z' }],
    ...extra
  });
}
const as = (id: string, t: TeamDb) => ({ id, email: t.users[id] });
async function storeCall(t: TeamDb, who: string, action: string, body: Record<string, unknown> = {}): Promise<[number, any]> {
  const r = await handleStores(action, { store: TEAM_STORE, ...body }, as(who, t), null);
  return [r.status, await r.json()];
}
const tokenOf = (mail: any) => (/\/invite\?t=([A-Za-z0-9_-]{43})/.exec(mail.text) || [])[1];

Deno.test('المتجر وفريقه: القائمة والإنشاء — المفعّل في التجربة بيتعمله متجر باسم نشاطه وبقيم الأداة، والداخل بدعوة لأ', async () => {
  const NEW = '0a0a0a0a-0000-4000-8000-000000000009';
  const t = fakeTeam({ users: { [NEW]: 'new@x.example', [VIEWER]: 'viewer@x.example' }, access: { 'new@x.example': 'pilot', 'viewer@x.example': 'member' },
    requests: { 'new@x.example': { business: '  متجر   الورد  ', lang: 'ar' } },
    userSettings: { [NEW]: { all: { roasTarget: 4 }, acct: { 'meta:act_1': { roasTarget: 3 } }, prefs: { currency: 'SAR' }, asked: true } } });
  try {
    const r = await handleStores('store.list', {}, as(NEW, t), null);
    const out = await r.json();
    assertEquals([out.stores.map((s: any) => [s.name, s.role, s.accounts]), out.canCreate], [[['متجر الورد', 'owner', {}]], true], 'his first store, named from his join request, no accounts yet');
    // نقل الإعدادات القديمة حصل مرة واحدة في الترحيل: نسخة سجله القديمة مبترجعش لمتجر جديد (ولا بعد ما يحذف متجره)
    assertEquals(t.settings, [{ store_id: out.stores[0].id, settings: { all: {} } }], 'a new store starts from the tool defaults, not the old user record');
    assertEquals(t.audit.map((a) => a.action), ['create']);
    await handleStores('store.list', {}, as(NEW, t), null);
    assertEquals(t.stores.length, 1, 'only once');
    // داخل بدعوة متجر بس (member) ومالوش متجر: مفيش متجر بيتعمله، ومينفعش يعمل
    const v = await (await handleStores('store.list', {}, as(VIEWER, t), null)).json();
    assertEquals([v.stores, v.canCreate, t.stores.length], [[], false, 1]);
    assertEquals((await handleStores('store.create', { name: 'متجري' }, as(VIEWER, t), null)).status, 403);
    // المفعّل يعمل متجر تاني باسم صالح بس
    assertEquals((await handleStores('store.create', { name: '   ' }, as(NEW, t), null)).status, 400);
    const c = await (await handleStores('store.create', { name: 'فرع جدة' }, as(NEW, t), null)).json();
    assertEquals([c.store.name, c.store.role, c.store.accounts, t.stores.length], ['فرع جدة', 'owner', {}, 2], 'a new store has no accounts yet');
    assertEquals(t.settings[1], { store_id: c.store.id, settings: { all: {} } }, 'an extra store starts from the tool defaults too');
    assertEquals((await handleStores('store.list', {}, { id: 'not-a-user', email: 'x' }, null)).status, 401);
  } finally { restoreDigestEnv(); }
  assertEquals([storeName('  متجر' + String.fromCharCode(0x200f) + '   الورد '), storeName(''), storeName('x'.repeat(81)), storeName(5)], ['متجر الورد', null, null, null], 'one clean line, 1–80');
});

Deno.test('المتجر وفريقه: الصلاحيات — المالك والمدير بيديروا، والمشاهد بيشوف بس، واللي برّه المتجر «مش موجود»', async () => {
  const t = teamWorld();
  try {
    // الفريق: الكل يشوف الأعضاء، والدعوات والسجل للمالك والمدير
    const [s1, own] = await storeCall(t, OWNER, 'store.team');
    assertEquals([s1, own.role, own.people.map((p: any) => p.role), Array.isArray(own.invites), Array.isArray(own.audit)], [200, 'owner', ['owner', 'manager', 'viewer'], true, true]);
    const [, view] = await storeCall(t, VIEWER, 'store.team');
    assertEquals([view.role, view.people.length, 'invites' in view, 'audit' in view], ['viewer', 3, false, false], 'a viewer sees the team only');
    assertEquals(await storeCall(t, OUTSIDER, 'store.team'), [404, { error: 'store' }], 'not in the store = not found');
    assertEquals((await handleStores('store.team', { store: 'not-an-id' }, as(OWNER, t), null)).status, 404);
    // الاسم: المالك والمدير
    assertEquals((await storeCall(t, MANAGER, 'store.rename', { name: 'متجر سارة الجديد' }))[0], 200);
    assertEquals([t.stores[0].name, t.audit.slice(-1)[0].action], ['متجر سارة الجديد', 'rename']);
    assertEquals(await storeCall(t, VIEWER, 'store.rename', { name: 'x' }), [403, { error: 'role' }]);
    assertEquals(await storeCall(t, OUTSIDER, 'store.rename', { name: 'x' }), [404, { error: 'store' }]);
    assertEquals((await storeCall(t, OWNER, 'store.rename', { name: '' }))[0], 400);
    // الأدوار: المدير بيغيّر دور المشاهد ويرجّعه، ومحدش يلمس المالك
    assertEquals((await storeCall(t, MANAGER, 'store.role', { user: VIEWER, role: 'manager' }))[0], 200);
    assertEquals(t.members.find((m) => m.user_id === VIEWER).role, 'manager');
    assertEquals((await storeCall(t, OWNER, 'store.role', { user: VIEWER, role: 'viewer' }))[0], 200);
    assertEquals(await storeCall(t, MANAGER, 'store.role', { user: OWNER, role: 'viewer' }), [409, { error: 'owner' }], 'nobody changes the owner');
    assertEquals(await storeCall(t, MANAGER, 'store.role', { user: VIEWER, role: 'owner' }), [400, { error: 'role' }], 'nobody is made owner this way');
    assertEquals(await storeCall(t, VIEWER, 'store.role', { user: MANAGER, role: 'viewer' }), [403, { error: 'role' }]);
    assertEquals(await storeCall(t, OWNER, 'store.role', { user: OUTSIDER, role: 'viewer' }), [404, { error: 'user' }], 'not a member');
    // نقل الملكية: المالك بس، لعضو موجود، والمالك القديم بيبقى مدير
    assertEquals(await storeCall(t, MANAGER, 'store.transfer', { user: VIEWER }), [403, { error: 'role' }]);
    assertEquals(await storeCall(t, OWNER, 'store.transfer', { user: OUTSIDER }), [409, { error: 'member' }]);
    assertEquals((await storeCall(t, OWNER, 'store.transfer', { user: MANAGER }))[0], 200);
    assertEquals([t.stores[0].owner_id, t.members.find((m) => m.user_id === OWNER).role], [MANAGER, 'manager']);
    assertEquals(t.audit.slice(-1)[0], { ...t.audit.slice(-1)[0], action: 'transfer', target: 'manager@x.example' });
    // المغادرة: العضو يمشي، والمالك لأ (ينقل الملكية الأول)
    assertEquals(await storeCall(t, MANAGER, 'store.leave'), [409, { error: 'owner' }]);
    t.digestAsked = [];
    assertEquals((await storeCall(t, VIEWER, 'store.leave'))[0], 200);
    assertEquals(t.members.some((m) => m.user_id === VIEWER), false);
    // ملخصه بالبريد: حسابات المتجر ده بتتشال (المرحلة ٤ — digest.ts dropStoreDigests)
    assertEquals(t.digestAsked, [VIEWER + '|' + TEAM_STORE], 'leaving cleans the store accounts out of their email summary');
    // الإزالة: المدير (المالك القديم) بيشيل… والمالك ميتشالش
    t.members.push({ store_id: TEAM_STORE, user_id: VIEWER, role: 'viewer', created_at: new Date().toISOString() });
    t.digestAsked = [];
    assertEquals((await storeCall(t, OWNER, 'store.remove', { user: VIEWER }))[0], 200, 'the old owner (now a manager) removes a viewer');
    assertEquals(t.digestAsked, [VIEWER + '|' + TEAM_STORE], 'removal cleans the removed member\'s summary — not the remover\'s');
    assertEquals(await storeCall(t, OWNER, 'store.remove', { user: MANAGER }), [409, { error: 'owner' }]);
    assertEquals(await storeCall(t, OWNER, 'store.remove', { user: 'bad' }), [400, { error: 'user' }]);
    // الحذف: المالك بس، وبتأكيد اسم المتجر
    assertEquals(await storeCall(t, OWNER, 'store.delete', { name: 'متجر سارة الجديد' }), [403, { error: 'role' }], 'a manager cannot delete');
    assertEquals(await storeCall(t, MANAGER, 'store.delete', { name: 'اسم تاني' }), [400, { error: 'name' }]);
    t.digestAsked = [];
    assertEquals((await storeCall(t, MANAGER, 'store.delete', { name: 'متجر سارة الجديد' }))[0], 200);
    assertEquals([t.stores.length, t.members.length], [0, 0], 'the store and its team are gone');
    assertEquals(t.digestAsked.slice().sort(), [MANAGER + '|' + TEAM_STORE, OWNER + '|' + TEAM_STORE].sort(), 'deleting the store cleans everyone\'s summary first');
    assertEquals(await storeCall(t, OWNER, 'store.other'), [404, { error: 'store' }]);
  } finally { restoreDigestEnv(); }
});

// الموافقة على المنصة شخصية (٢٨ نوفمبر ٢٠٢٦): مفتاح المالك القديم مبيفضلش شغّال للمتجر بعد ما ينقل الملكية — حتى لو فضل مدير فيه
Deno.test('ربط المتجر ونقل الملكية: النقل بيمسح ربط المالك القديم ويسجّله، والقائمة بتقول المربوط بربط المالك دلوقتي بس', async () => {
  const t = teamWorld({ links: [{ store_id: TEAM_STORE, platform: 'google', connected_by: OWNER, connected_at: '2026-11-28T10:00:00Z' },
    { store_id: TEAM_STORE, platform: 'snapchat', connected_by: OWNER, connected_at: '2026-11-28T11:00:00Z' }] });
  try {
    const before = await (await handleStores('store.list', {}, as(MANAGER, t), null)).json();
    assertEquals(before.stores[0].links, { google: { at: '2026-11-28T10:00:00Z' }, snapchat: { at: '2026-11-28T11:00:00Z' } });
    assertEquals((await storeCall(t, OWNER, 'store.transfer', { user: MANAGER }))[0], 200);
    assertEquals(t.links, [], 'the old owner\'s key is not used any more');
    assertEquals(t.audit.slice(-3).map((a) => [a.action, a.target]), [['transfer', 'manager@x.example'], ['disconnect', 'google'], ['disconnect', 'snapchat']]);
    const after = await (await handleStores('store.list', {}, as(MANAGER, t), null)).json();
    assertEquals(after.stores[0].links, {});
    // ربط فضل من مالك قديم (المسح اتأخر): القائمة مبتقولش «مربوط»
    t.links = [{ store_id: TEAM_STORE, platform: 'google', connected_by: OWNER, connected_at: '2026-11-28T12:00:00Z' },
      { store_id: TEAM_STORE, platform: 'snapchat', connected_by: MANAGER, connected_at: '2026-11-28T13:00:00Z' }];
    const odd = await (await handleStores('store.list', {}, as(MANAGER, t), null)).json();
    assertEquals(odd.stores[0].links, { snapchat: { at: '2026-11-28T13:00:00Z' } });
    // نقل تاني: ربط المالك الجديد نفسه (لو كان موجود) مبيتمسحش
    assertEquals((await storeCall(t, MANAGER, 'store.transfer', { user: OWNER }))[0], 200);
    assertEquals(t.links!.map((x) => x.platform), ['google'], 'the new owner\'s own link stays');
  } finally { restoreDigestEnv(); }
});

Deno.test('المتجر وفريقه: الدعوات مقفولة (الأساس قبل قائمة حسابات المتجر) — مفيش دعوة ولا رسالة، والفريق بيقول للواجهة', async () => {
  const t = teamWorld();
  TEAM.invitesOpen = false;
  try {
    assertEquals(await storeCall(t, OWNER, 'store.invite', { email: 'new@x.example', role: 'viewer' }), [403, { error: 'invites' }], 'the owner cannot invite yet');
    assertEquals(await storeCall(t, MANAGER, 'store.invite', { email: 'new@x.example', role: 'manager' }), [403, { error: 'invites' }], 'nor a manager');
    assertEquals(await storeCall(t, VIEWER, 'store.invite', { email: 'new@x.example', role: 'viewer' }), [403, { error: 'role' }], 'a viewer is refused by role first');
    assertEquals([t.mails.length, t.invites.length, t.audit.length], [0, 0, 0], 'no email, no invitation, no log line');
    const [, own] = await storeCall(t, OWNER, 'store.team');
    assertEquals([own.invitesOpen, own.people.length, Array.isArray(own.audit)], [false, 3, true], 'the interface hides the invite form; the team and the log stay');
    // الباقي شغال زي ما هو: الاسم
    assertEquals((await storeCall(t, OWNER, 'store.rename', { name: 'متجر سارة ٢' }))[0], 200);
  } finally { TEAM.invitesOpen = true; restoreDigestEnv(); }
});

Deno.test('المتجر وفريقه: الدعوة — رسالة برابط صالح ٧ أيام والرمز نفسه مبيتحفظش، والإعادة بتلغي القديمة، وحد الساعة، وفشل الرسالة يلغيها', async () => {
  const t = teamWorld();
  try {
    assertEquals(await storeCall(t, VIEWER, 'store.invite', { email: 'new@x.example', role: 'viewer' }), [403, { error: 'role' }]);
    assertEquals(await storeCall(t, MANAGER, 'store.invite', { email: 'not an email', role: 'viewer' }), [400, { error: 'email' }]);
    assertEquals(await storeCall(t, MANAGER, 'store.invite', { email: 'new@x.example', role: 'owner' }), [400, { error: 'role' }], 'nobody is invited as owner');
    assertEquals(await storeCall(t, MANAGER, 'store.invite', { email: 'Viewer@X.example', role: 'manager' }), [409, { error: 'member' }], 'already in the team');
    assertEquals(t.mails.length, 0);
    const before = Date.now();
    const [st, out] = await storeCall(t, MANAGER, 'store.invite', { email: ' New@X.example ', role: 'viewer', lang: 'en' });
    assertEquals([st, out.invite.email, out.invite.role], [200, 'new@x.example', 'viewer']);
    const mail = t.mails[0], tok = tokenOf(mail);
    assertEquals(mail.to, ['new@x.example']);
    assert(!!tok && mail.text.indexOf('https://adscenter.online/invite?t=' + tok + '&lang=en') > -1, 'the English link');
    assert(mail.text.indexOf('manager@x.example') > -1 && mail.subject.indexOf('متجر سارة') > -1, 'who invited, to which store');
    const inv = t.invites[0];
    assertEquals([inv.token_hash, inv.role, 'token' in inv], [await tokenHash(tok), 'viewer', false], 'only the fingerprint is stored');
    const days = (Date.parse(inv.expires_at) - before) / 86400000;
    assert(days > 6.99 && days < 7.01, 'valid 7 days: ' + days);
    assertEquals(t.audit.slice(-1)[0].target, 'new@x.example (viewer)');
    // الإرسال تاني لنفس البريد: رابط جديد والقديم بيتلغي — دعوة مفتوحة واحدة
    await storeCall(t, OWNER, 'store.invite', { email: 'new@x.example', role: 'manager' });
    assertEquals(t.invites.map((x) => [x.role, !!x.revoked_at]), [['viewer', true], ['manager', false]]);
    const [, team] = await storeCall(t, OWNER, 'store.team');
    assertEquals(team.invites.map((x: any) => [x.email, x.role]), [['new@x.example', 'manager']], 'the open one only');
    // الإلغاء: المالك والمدير، والدعوة اللي مش موجودة ٤٠٤
    assertEquals((await storeCall(t, MANAGER, 'store.invite.revoke', { id: t.invites[1].id }))[0], 200);
    assertEquals(await storeCall(t, MANAGER, 'store.invite.revoke', { id: t.invites[1].id }), [404, { error: 'invite' }], 'already revoked');
    assertEquals(await storeCall(t, MANAGER, 'store.invite.revoke', { id: 'x' }), [400, { error: 'id' }]);
    // الرسالة موصلتش: ٥٠٢ والدعوة بتتلغي (متفضلش مفتوحة من غير رابط)
    t.failMail = true;
    assertEquals(await storeCall(t, OWNER, 'store.invite', { email: 'other@x.example', role: 'viewer' }), [502, { error: 'mail' }]);
    assert(!!t.invites.slice(-1)[0].revoked_at, 'revoked after the failed mail');
    t.failMail = false;
    // ٢٠ دعوة في الساعة لكل اللي بيدعي (مش لكل متجر — اللي عنده كذا متجر كان بياخد ٢٠ لكل واحد): المالك وصل الحد، والمدير في نفس المتجر لأ
    const ownerSent = t.invites.filter((x) => x.invited_by === OWNER).length;
    for (let i = ownerSent; i < 20; i++) t.invites.push({ id: 'x' + i, store_id: 'another-store-of-the-owner', email: 'n' + i + '@x.example', role: 'viewer',
      invited_by: OWNER, created_at: new Date().toISOString(), expires_at: new Date(Date.now() + 86400000).toISOString(), revoked_at: new Date().toISOString() });
    assertEquals(await storeCall(t, OWNER, 'store.invite', { email: 'late@x.example', role: 'viewer' }), [429, { error: 'busy' }], 'his 20 counted across his stores');
    assertEquals((await storeCall(t, MANAGER, 'store.invite', { email: 'late@x.example', role: 'viewer' }))[0], 200, 'another inviter in the same store is not blocked');
    // دعوات مقفولة من أكتر من ٣٠ يوم بتتمسح مع الدعوة الجاية (فيها بريد)
    t.invites = [{ id: 'old', store_id: TEAM_STORE, email: 'gone@x.example', role: 'viewer', created_at: '2026-09-01T00:00:00Z', expires_at: '2026-09-08T00:00:00Z',
      accepted_at: null, revoked_at: null }];
    await storeCall(t, OWNER, 'store.invite', { email: 'fresh@x.example', role: 'viewer' });
    assertEquals(t.invites.map((x) => x.email), ['fresh@x.example']);
  } finally { restoreDigestEnv(); }
});

Deno.test('دعوة المتجر: الرابط هو الإثبات — حساب جديد بدور member ورابط كلمة المرور، واللي دخل قبل كده بكلمة مروره، ومرة واحدة، وأي رابط تاني «gone»', async () => {
  const t = teamWorld();
  try {
    await storeCall(t, OWNER, 'store.invite', { email: 'new@x.example', role: 'manager' });
    const tok = tokenOf(t.mails[0]);
    const peek = async (x: unknown) => { const r = await handleInvite('invite.peek', { t: x }, null); return await r.json(); };
    assertEquals(await peek(tok), { state: 'open', store: 'متجر سارة', role: 'manager', email: 'new@x.example' });
    for (const bad of ['', 'x', 'y'.repeat(43), 42, null]) assertEquals(await peek(bad), { state: 'gone' }, JSON.stringify(bad));
    // القبول: الحساب بيتعمل، ودخول «member»، والعضوية بدورها، والدعوة مقفولة، ورابط إنشاء كلمة المرور
    const acc = await (await handleInvite('invite.accept', { t: tok }, null)).json();
    const uid = Object.keys(t.users).find((id) => t.users[id] === 'new@x.example')!;
    assertEquals([acc.ok, acc.reset, t.created, t.access['new@x.example']], [true, 'reset_new_x_example', ['new@x.example'], 'member']);
    assertEquals(t.members.find((m) => m.user_id === uid), { ...t.members.find((m) => m.user_id === uid), store_id: TEAM_STORE, role: 'manager', added_by: OWNER });
    assertEquals([!!t.invites[0].accepted_at, t.invites[0].accepted_by, t.audit.slice(-1)[0].action], [true, uid, 'accept']);
    // مرة واحدة
    assertEquals(await peek(tok), { state: 'used', store: 'متجر سارة', role: 'manager', email: 'new@x.example' });
    const again = await handleInvite('invite.accept', { t: tok }, null);
    assertEquals([again.status, await again.json()], [409, { error: 'used' }]);
    // اللي دخل قبل كده (عنده دخول): العضوية من غير رابط كلمة مرور — بيدخل بكلمة مروره
    await storeCall(t, OWNER, 'store.invite', { email: 'out@x.example', role: 'viewer' });
    const r2 = await (await handleInvite('invite.accept', { t: tokenOf(t.mails[1]) }, null)).json();
    assertEquals([r2, t.access['out@x.example'], t.members.some((m) => m.user_id === OUTSIDER && m.role === 'viewer')], [{ ok: true }, 'pilot', true], 'his access is not changed');
    // منتهية: الرابط بيقول كده ومبيقبلش؛ وملغية = «gone»
    await storeCall(t, OWNER, 'store.invite', { email: 'late@x.example', role: 'viewer' });
    const late = t.invites.slice(-1)[0], lateTok = tokenOf(t.mails.slice(-1)[0]);
    late.expires_at = new Date(Date.now() - 1000).toISOString();
    assertEquals((await peek(lateTok)).state, 'expired');
    assertEquals((await handleInvite('invite.accept', { t: lateTok }, null)).status, 409);
    late.revoked_at = new Date().toISOString();
    assertEquals(await peek(lateTok), { state: 'gone' });
    assertEquals((await handleInvite('invite.other', { t: tok }, null)).status, 400);
  } finally { restoreDigestEnv(); }
});

Deno.test('رسالة الدعوة ورمزها: اسم المتجر والبريد مترمّزين، والدور باللغتين، والرمز ٤٣ حرف عشوائي وبصمته SHA-256', async () => {
  const ar = inviteMail('<b>متجر</b>', 'viewer', 'a&b@x.example', 'https://adscenter.online/invite?t=T', false);
  assert(ar.html.indexOf('<b>متجر</b>') < 0 && ar.html.indexOf('&lt;b&gt;متجر&lt;/b&gt;') > -1, 'the store name is escaped');
  // باللهجة البيضاء من ٣٠ نوفمبر ٢٠٢٦ (المرحلة ٥ الدفعة ٢). ومن ٥ ديسمبر ٢٠٢٦ (ربط المتجر اتشال): الأرقام بصلاحية العضو نفسه على المنصة، وحسابات
  // المتجر أول قايمته
  assert(ar.html.indexOf('a&amp;b@x.example') > -1 && /بدور مشاهد/.test(ar.html) && /بدون ما تغيّر شيء/.test(ar.text), ar.text);
  assert(/وتشوف أرقام إعلاناته بصلاحيتك أنت على المنصة: اربط في Ads Center حسابات المنصات اللي عندك صلاحية عليها، وحسابات المتجر تظهر لك أول القائمة/.test(ar.text) &&
    ar.text.indexOf('المربوط فيها') < 0 && ar.text.indexOf('اربط في الأداة حسابات المنصات التي لديك') < 0, 'figures through the member\x27s own access: ' + ar.text);
  const en = inviteMail('Rose', 'manager', 'a@x.example', 'https://adscenter.online/invite?t=T&lang=en', true);
  assert(/as a manager/.test(en.text) && /manage its team/.test(en.text) && en.text.indexOf('https://adscenter.online/invite?t=T&lang=en') > -1, en.text);
  assert(/through your own access on the platform: connect in Ads Center the platform accounts you have access to, and the store's accounts show first in your list/.test(en.text) &&
    en.text.indexOf('connected to') < 0, en.text);
  const a = newInviteToken(), b = newInviteToken();
  assert(/^[A-Za-z0-9_-]{43}$/.test(a) && a !== b, a);
  assertMatch(await tokenHash(a), /^[0-9a-f]{64}$/);
  assertEquals(await tokenHash('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256');
});
