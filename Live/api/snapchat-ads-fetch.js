// المسار: https://adscenter.online/api/snapchat-ads-fetch (بيشتغل جوه cloudflare/worker.js)
// بيستقبل action='accounts' لجلب قائمة الحسابات، أو action='ads' لجلب إعلانات حساب معيّن

import { last7DaysRange, shiftDateKey, tzOffsetString, resolvePeriod, daysBetweenKeys } from './_dates.js';
import { guardRequest } from './_cors.js';
import { text, shaped, periodOf, TOKEN_MAX, badRequest } from './_input.js';
import { dxRanges, dxSegments, dxDaily } from './_dx.js';

const SNAP_API = 'https://adsapi.snapchat.com/v1';
const MAX_PAGES = 20; // حد أمان للتصفّح (1000 إعلان في الصفحة)

// «الأقرب للمتجر» (قرار ٦ أكتوبر ٢٠٢٦): المشتريات اللي حصلت خلال ٧ أيام من سوايب على الإعلان، من غير المشاهدة،
// ومحسوبة بيوم الشراء نفسه (زي تواريخ طلبات المتجر). طلب منفصل جنب طلب المنصة — إعداد واحد لكل طلب.
// Snapchat بيرجّع النوافذ اللي استخدمها جوه كل timeseries_stat/total_stat، فلو مش اللي طلبناها بنتجاهل الرد.
// اتطابق مع الـ API على حساب حقيقي (المرحلة ٤، ١٧ أكتوبر ٢٠٢٦)
const STORE_WINDOWS = '&swipe_up_attribution_window=7_DAY&view_attribution_window=none&action_report_time=conversion';
// رقم المنصة = عمود Ads Manager الافتراضي بالظبط (المرحلة ٤، ١٧ أكتوبر ٢٠٢٦): ٢٨ يوم سوايب + يوم مشاهدة، **بيوم ظهور الإعلان**
// (إعداد الأعمدة في Ads Manager: "28d click, 1d view, by Impression time"). افتراضي الـ API نفس النوافذ بس بيوم الشراء
// (action_report_time=conversion — توثيق Snapchat Marketing API للقياس)، فالأداة كانت بتقول ٢٨ طلب والشاشة ٢٦ لنفس الحساب
// والأسبوع (منهم حملة إنفاقها صفر في الفترة وليها ٣ طلبات بيوم الشراء). لو الإعداد اترفض بنرجع للافتراضي
const PLATFORM_WINDOWS = '&swipe_up_attribution_window=28_DAY&view_attribution_window=1_DAY&action_report_time=impression';
const STORE_FIELDS = 'conversion_purchases,conversion_purchases_value';
export function storeWindowsOk(data) {
  const list = (data && (data.timeseries_stats || data.total_stats)) || [];
  return list.every(function (e) {
    const ts = (e && (e.timeseries_stat || e.total_stat)) || e || {};
    const swipe = ts.swipe_up_attribution_window, view = ts.view_attribution_window;
    return (swipe == null || String(swipe).toUpperCase() === '7_DAY') && (view == null || String(view).toLowerCase() === 'none');
  });
}

// روابط الصفحة الجاية بنتبعها بس لو على نفس API بتاع Snapchat — التوكن بيتبعت معاها
function nextLink(u) { return typeof u === 'string' && u.indexOf(SNAP_API + '/') === 0 ? u : null; }

function snapError(data, status) {
  return (data && (data.debug_message || data.display_message || data.error_description || data.error)) || ('HTTP ' + status);
}

// هدف الحملة لملخص المتجر (js/diagnosis.js بيحكم بالطلبات على sales وtraffic بس). Snapchat عنده نظامين:
// objective_v2_properties الجديد، وobjective القديم. أي قيمة مش معروفة = مبيعات (زي الأول). لم يُختبر على حساب حقيقي
const SNAP_GOAL_V2 = { SALES: 'sales', TRAFFIC: 'traffic', AWARENESS_AND_ENGAGEMENT: 'awareness', LEADS: 'leads', APP_PROMOTION: 'app' };
const SNAP_GOAL = {
  BRAND_AWARENESS: 'awareness', VIDEO_VIEW: 'awareness', VIDEO_VIEWS: 'awareness', PROMOTE_STORIES: 'awareness', PROMOTE_PLACES: 'awareness',
  ENGAGEMENT: 'engagement', LEAD_GENERATION: 'leads', APP_INSTALL: 'app', APP_INSTALLS: 'app', APP_CONVERSION: 'app', APP_REENGAGEMENT: 'app',
  WEB_VIEW: 'traffic', WEB_CONVERSION: 'sales', CATALOG_SALES: 'sales'
};
export function snapGoal(c) {
  const v2 = c && c.objective_v2_properties && c.objective_v2_properties.objective_v2_type;
  return SNAP_GOAL_V2[v2] || SNAP_GOAL[c && c.objective] || 'sales';
}

// أرقام الإعلانات اللي رجعت في الإحصائيات (الأسبوع والفترة) — breakdown=ad بيرجّع بس الإعلانات اللي ليها أرقام
export function keptAdIds() {
  const out = {};
  Array.prototype.forEach.call(arguments, function (data) {
    ((data && (data.timeseries_stats || data.total_stats)) || []).forEach(function (e) {
      const ts = (e && (e.timeseries_stat || e.total_stat)) || e || {};
      ((ts.breakdown_stats && ts.breakdown_stats.ad) || []).forEach(function (b) { if (b && b.id) out[b.id] = 1; });
    });
  });
  return out;
}
// الإعلانات اللي ليها طلبات في «الأقرب للمتجر» (أي يوم أو مجموع الفترة). Snapchat بيرجّع جوه الطلب ده إعلانات أرقامها كلها صفر
// كمان (حساب حقيقي ١٧ أكتوبر: ٧ إعلانات متوقفة)، ودي مش بتتضاف — زي Meta: اللي صرف أو اللي شغّال أو اللي جاب طلب
export function storeOrderAdIds() {
  const out = {};
  const has = function (st) { return !!st && Number(st.conversion_purchases) > 0; };
  Array.prototype.forEach.call(arguments, function (data) {
    ((data && (data.timeseries_stats || data.total_stats)) || []).forEach(function (e) {
      const ts = (e && (e.timeseries_stat || e.total_stat)) || e || {};
      ((ts.breakdown_stats && ts.breakdown_stats.ad) || []).forEach(function (b) {
        if (b && b.id && (has(b.stats) || (b.timeseries || []).some(function (p) { return has(p && p.stats); }))) out[b.id] = 1;
      });
    });
  });
  return out;
}
// إنفاق كل إعلان يوم بيوم من رد stats (granularity=DAY، breakdown=ad) — للإعلانات المطلوبة بس: { رقم الإعلان: { 'YYYY-MM-DD': إنفاق } }
// (لوحة «قيمة الأداة» — action=daily تحت). المبالغ بالمايكرو في Snapchat
// field = spend (الافتراضي) أو conversion_purchases_value (مبيعات «الأقرب للمتجر» — مشكلات «المبيعات أقل من الإنفاق»، ٢٦ نوفمبر ٢٠٢٦)،
// أو عدد زي ما هو (المشتريات والسوايب — plain)
export function snapDailySpend(data, ids, field, plain) {
  const want = {}, out = {}, key = field || 'spend';
  (ids || []).forEach(function (id) { want[id] = 1; });
  ((data && data.timeseries_stats) || []).forEach(function (e) {
    const ts = (e && e.timeseries_stat) || e || {};
    ((ts.breakdown_stats && ts.breakdown_stats.ad) || []).forEach(function (b) {
      if (!b || !want[b.id]) return;
      const days = out[b.id] = out[b.id] || {};
      (b.timeseries || []).forEach(function (p) {
        const day = String((p && p.start_time) || '').slice(0, 10);
        if (/^\d{4}-\d{2}-\d{2}$/.test(day)) days[day] = Number((p.stats && p.stats[key]) || 0) / (plain ? 1 : 1000000);
      });
    });
  });
  return out;
}
// شغّال فعلاً: ACTIVE مش كفاية — Snapchat بيرجّع delivery_status (حساب حقيقي: ٣٢٦ ACTIVE منهم ١٨ بس VALID). المرفوض
// والمستني مراجعة بيفضلوا (زي Meta)، ولو الحقل مش موجود منخبّيش إعلان ممكن يكون شغّال
export function snapAdLive(a) {
  if (!a || a.status !== 'ACTIVE') return false;
  if (/REJECT/i.test(a.review_status || '')) return true;
  const ds = a.delivery_status;
  if (!Array.isArray(ds) || !ds.length) return true;
  return ds.some(function (s) { return s === 'VALID' || /PENDING_REVIEW/.test(String(s)); });
}
// المحتوى الإبداعي بالحقول اللي الأداة بتعرضها بس. الرابط من web_view (أو جوه collection/deep link)
export function snapCreative(c) {
  const web = c.web_view_properties || {}, col = c.collection_properties || {}, deep = c.deep_link_properties || {};
  const colWeb = col.web_view_properties || {};
  // الكتالوج (توثيق Snap «Dynamic Collections»): render_type = DYNAMIC والمنتجات من dynamic_render_properties.product_set_id
  // (أو showcase_properties). معاينة Snapchat نفسها بتقول «Preview Not Supported» للإعلان ده (اتجرّب ٢٥ أكتوبر) — صور المنتجات بدالها
  const dyn = c.dynamic_render_properties || {}, show = col.showcase_properties || {};
  return {
    type: c.type || null, headline: c.headline || null, brand: c.brand_name || null, cta: c.call_to_action || null,
    mediaId: c.top_snap_media_id || null,
    url: web.url || colWeb.url || deep.web_view_fallback_url || deep.deep_link_uri || null,
    dynamic: c.render_type === 'DYNAMIC', productSetId: dyn.product_set_id || show.product_set_id || null
  };
}
// منتجات الكتالوج بالشكل اللي الواجهة بتعرضه (توثيق Snap «Dynamic Product Ads — Product Search»: product.title وimage_link وprice
// {value, currency} وlink) — الصور والروابط https بس
export function snapProducts(data, max) {
  const out = [];
  ((data && data.products) || []).forEach(function (item) {
    const p = item && (item.product || item);
    if (!p || out.length >= max) return;
    const https = function (u) { try { const x = new URL(String(u)); return x.protocol === 'https:' ? x.href : null; } catch (e) { return null; } };
    const price = p.sale_price || p.price || null;
    out.push({ name: p.title || null, image: https(p.image_link), url: https(p.link),
      price: price && price.value != null ? { value: Number(price.value), currency: price.currency || null } : null });
  });
  return out;
}
// الوسيط: صورة أو فيديو ورابط تنزيله (رابط موقّع مؤقت من Snapchat)
export function snapMedia(m) {
  const img = m.image_metadata || {}, vid = m.video_metadata || {};
  return {
    type: m.type || null, url: m.download_link || null,
    w: img.width_px || vid.width_px || null, h: img.height_px || vid.height_px || null,
    duration: m.duration_in_seconds || vid.duration_in_seconds || null
  };
}

// سجل التعديلات (طلب صاحب المنتج ٢٥ أكتوبر: وسم «عُدّل…» على كروت سناب شات زي Meta — الحملات والمجموعات والإعلانات): توثيق Snap
// Marketing API «Audit Logs» — سجل لكل عنصر لوحده (/{campaigns|adsquads|ads}/{id}/external_changelogs، آخر ٥٠ تغيير)، مش سجل
// للحساب كله زي Meta. طلب لكل عنصر، والخطة المجانية في Cloudflare = ٥٠ طلب خارجي في الاستدعاء الواحد (وتحميل الإعلانات نفسه
// بياخد نحو ٢٠)، فده استدعاء لوحده والواجهة بتبعت العناصر دفعات (CHANGE_IDS_MAX). بنرجّع الحقول اللي بتهمّ الوسم بس (الحالة
// والميزانية والاستهداف والمزايدة والتصميم) — الاستهداف «اتغيّر» من غير قيمه. فشل عنصر (صلاحية E3002 مثلاً) بيتعد ومبيوقفش الباقي.
// الصفحة الأولى بس (آخر ٥٠ تغيير للعنصر) — الوسم محتاج آخر ٨ أيام. لم يُختبر على حساب حقيقي قبل النشر
export const CHANGE_IDS_MAX = 20;
// السرعة (توثيق Snap «Rate Limits»: ١٠ طلبات في الثانية لكل مفتاح، و٢٠ للتطبيق كله — بيتقسموا على كل عملاء الأداة): ٥ طلبات وبعدهم
// ثانية، ولو اترفض بـ429 بنعيد مرة واحدة بعد شوية. فحص حي ٢٥ أكتوبر: ٢٠ طلب مع بعض ودفعتين في نفس الوقت = ٣٦ من ٨٠ عنصر فشلوا.
// الاختبارات بتصفّر الأوقات (CHANGE_TIMING)
export const CHANGE_TIMING = { group: 5, gap: 1100, retry: 1500 };
const pause = function (ms) { return ms > 0 ? new Promise(function (r) { setTimeout(r, ms); }) : Promise.resolve(); };
// طلب لكل عنصر بحد السرعة ده (سجل التعديلات وصور الفيديوهات): النتايج بنفس الترتيب (null = فشل)، وسبب الفشل لكل حالة (codes)
async function pacedJson(list, urlOf, headers) {
  const results = [], codes = {};
  let failed = 0;
  const one = async function (x, again) {
    try {
      const r = await fetch(urlOf(x), { headers: headers });
      if (r.status === 429 && !again) { await pause(CHANGE_TIMING.retry); return one(x, true); }
      const d = await r.json().catch(function () { return null; });
      if (!r.ok || !d || d.request_status === 'ERROR') { failed++; codes[r.status] = (codes[r.status] || 0) + 1; return null; }
      return d;
    } catch (e) { failed++; codes.net = (codes.net || 0) + 1; return null; }
  };
  for (let i = 0; i < list.length; i += CHANGE_TIMING.group) {
    if (i) await pause(CHANGE_TIMING.gap);
    results.push.apply(results, await Promise.all(list.slice(i, i + CHANGE_TIMING.group).map(function (x) { return one(x, false); })));
  }
  return { results: results, failed: failed, codes: codes };
}
// رابط موقّع من Snapchat (صورة الفيديو، معاينة الوسيط، معاينة الإعلان) — https على نطاق Snapchat بس، عشان ميتحطش أي رابط في الصفحة
export function snapLink(u) {
  try {
    const p = new URL(String(u));
    return p.protocol === 'https:' && /(^|\.)(snapchat\.com|sc-cdn\.net|snap-dev\.net)$/i.test(p.hostname) ? p.href : null;
  } catch (e) { return null; }
}
// رابط معاينة الإعلان على ad-preview.snapchat.com من creative_preview_link (توثيق Snap «Creatives — Creative Preview»: بنطلّع
// creative_id وexpires_at وsignature منه، والصفحة من غير دخول ومتاحة ٩٠ يوم). الصفحة مبتتضمّنش في صفحة تانية (X-Frame-Options:
// SAMEORIGIN — اتجرّب ٢٥ أكتوبر)، فبتتفتح في تبويب جديد
export function snapPreviewPage(link) {
  try {
    const q = new URL(String(link)).searchParams;
    const id = q.get('creative_id'), exp = q.get('expires_at'), sig = q.get('signature');
    if (!id || !exp || !sig || !/^[A-Za-z0-9-]{1,64}$/.test(id) || !/^[0-9]{1,16}$/.test(exp)) return null;
    return 'https://ad-preview.snapchat.com/?creative_id=' + encodeURIComponent(id) + '&expires_at=' + encodeURIComponent(exp) + '&signature=' + encodeURIComponent(sig);
  } catch (e) { return null; }
}
const CHANGE_PATH = { campaign: 'campaigns', adsquad: 'adsquads', ad: 'ads' };
const CHANGE_FIELD = /^(status|creative_id|targeting.*|bid_micro|bid_strategy|auto_bid|target_bid|[a-z_]*budget_micro|[a-z_]*spend_cap_micro)$/;
// الاستهداف «اتغيّر» بس لو قيمته قبل وبعد مختلفة فعلاً (بعد ترتيب المفاتيح): حساب حقيقي ٢٥ أكتوبر — كل خفض ميزانية في كل مجموعة
// كان معاه «تعديل استهداف» في نفس الدقيقة، والأرجح إن Snapchat بيسجّل الحقل مع أي حفظ للمجموعة
function canon(v) {
  if (Array.isArray(v)) return '[' + v.map(canon).join(',') + ']';
  if (v && typeof v === 'object') return '{' + Object.keys(v).sort().map(function (k) { return JSON.stringify(k) + ':' + canon(v[k]); }).join(',') + '}';
  return JSON.stringify(v === undefined ? null : v);
}
export function snapChanges(level, id, data) {
  const out = [];
  ((data && data.changelogs) || []).forEach(function (item) {
    const ch = item && (item.changelog || item);
    const at = ch && (ch.event_at || ch.created_at);
    if (!at) return;
    const recs = (ch.update_value_records && typeof ch.update_value_records === 'object') ? ch.update_value_records : {};
    const fields = {};
    Object.keys(recs).forEach(function (f) {
      if (!CHANGE_FIELD.test(f)) return;
      const r = recs[f] || {};
      const val = function (v) { return v == null || typeof v === 'object' ? null : v; };
      // وأي حقل قيمته زي ما هي = مش تعديل (المزايدة والحالة كمان)
      if (canon(r.before_value) === canon(r.after_value)) return;
      fields[f] = /^targeting/.test(f) ? { changed: true } : { before: val(r.before_value), after: val(r.after_value) };
    });
    if (Object.keys(fields).length) out.push({ level: level, id: String(id), at: String(at), fields: fields });
  });
  return out;
}

export default async function handler(req, res) {
  if (!guardRequest(req, res)) return;

  const body = req.body || {};
  const accessToken = text(body.accessToken, TOKEN_MAX), action = text(body.action, 16);
  if (!accessToken || !action) { badRequest(res, 'الحقلان accessToken وaction مطلوبان في جسم الطلب.'); return; }
  const clientTz = text(body.clientTz, 64), period = periodOf(body.period);

  const headers = { 'Authorization': 'Bearer ' + accessToken };

  try {
    if (action === 'accounts') {
      const r = await fetch(SNAP_API + '/me/organizations?with_ad_accounts=true', { headers: headers });
      const data = await r.json().catch(function () { return null; });
      // الخطأ بيرجع كـ { error } بحالة Snapchat نفسها (401 = الجلسة انتهت) — قبل كده كان بيوصل للواجهة كأنه «مفيش حسابات»
      if (!r.ok || !data || data.request_status === 'ERROR') {
        res.status(r.ok ? 502 : r.status).json({ error: snapError(data, r.status) });
        return;
      }
      res.status(200).json(data);
      return;
    }

    if (action === 'ads') {
      // أرقام حسابات Snapchat على شكل UUID (حروف وأرقام وشرطات)
      const adAccountId = shaped(body.adAccountId, /^[A-Za-z0-9-]{1,64}$/);
      if (!adAccountId) { badRequest(res, 'الحقل adAccountId مطلوب لجلب الإعلانات.'); return; }
      const accountPath = SNAP_API + '/adaccounts/' + encodeURIComponent(adAccountId);

      // كل الإعلانات مع التصفّح (الافتراضي كان صفحة واحدة بس)
      // لو Snapchat رفض limit=1000 بنعيد المحاولة بالحجم الافتراضي بدل ما نرجع بمفيش إعلانات خالص
      const fetchAds = async function (firstUrl) {
        const out = [];
        let url = firstUrl;
        for (let page = 0; url && page < MAX_PAGES; page++) {
          const r = await fetch(url, { headers: headers });
          const data = await r.json().catch(function () { return null; });
          if (!r.ok || !data || data.request_status === 'ERROR') return { error: snapError(data, r.status), status: r.ok ? 502 : r.status };
          (data.ads || []).forEach(function (item) { if (item && item.ad) out.push(item.ad); });
          url = nextLink(data.paging && data.paging.next_link);
        }
        return { ads: out };
      };
      const fetchAdsSafe = async function () {
        const first = await fetchAds(accountPath + '/ads?limit=1000');
        return first.error ? fetchAds(accountPath + '/ads') : first;
      };

      // حالة المجموعات الإعلانية (Ad Squads) والحملات: الإعلان ممكن يكون ACTIVE وهو فعلياً مش شغّال
      // لأن المجموعة أو الحملة متوقفة أو مدتها خلصت. فشل الطلبين دول مش بيوقف التحميل
      const fetchList = async function (path, key, itemKey, firstUrl, maxPages) {
        const out = [];
        let u = firstUrl || (accountPath + path + '?limit=1000');
        for (let page = 0; u && page < (maxPages || MAX_PAGES); page++) {
          const r = await fetch(u, { headers: headers });
          const d = await r.json().catch(function () { return null; });
          if (!r.ok || !d || d.request_status === 'ERROR') return null;
          (d[key] || []).forEach(function (item) { if (item && item[itemKey]) out.push(item[itemKey]); });
          u = nextLink(d.paging && d.paging.next_link);
        }
        return out;
      };
      // نفس فكرة الإعلانات: لو الحجم الكبير اترفض بنعيد بالحجم الافتراضي
      const fetchListSafe = async function (path, key, itemKey, maxPages) {
        const first = await fetchList(path, key, itemKey, null, maxPages);
        return first || (await fetchList(path, key, itemKey, accountPath + path, maxPages));
      };

      // السرعة: الطلبات دي كانت بتتبعت ورا بعض (الحساب ← الإعلانات ← المجموعات والحملات ← الأرقام ← الفترة)،
      // فالحسابات الكبيرة كانت بتاخد وقت طويل وممكن توصل لحد وقت الطلب على الخادم.
      // دلوقتي: الإعلانات والمجموعات والحملات بتبدأ مع طلب الحساب نفسه، والأرقام أول ما توقيت الحساب يوصل —
      // كلها بالتوازي. الترتيب الوحيد اللي لازم: الأرقام محتاجة توقيت الحساب (Snapchat بيرفض أي وقت مش على بداية يوم بتوقيته)
      const accountP = fetch(accountPath, { headers: headers })
        .then(function (r) { return r.json().catch(function () { return null; }); })
        .then(function (d) { return d && d.adaccounts && d.adaccounts[0] && d.adaccounts[0].adaccount; })
        .catch(function () { return null; });
      // كل طلب بيرجّع خطأه كقيمة بدل ما يرفض — لأننا بنستنى طلب الحساب الأول، ورفض مش متعالج في الوقت ده
      // ممكن يوقف الدالة كلها (unhandled rejection)
      const errOf = function (e) { return String(e && e.message ? e.message : e); };
      const adsP = fetchAdsSafe().catch(function (e) { return { error: errOf(e), status: 502 }; });
      const squadsP = fetchListSafe('/adsquads', 'adsquads', 'adsquad').catch(function () { return null; });
      const campaignsP = fetchListSafe('/campaigns', 'campaigns', 'campaign').catch(function () { return null; });
      // المحتوى الإبداعي (العنوان، الرابط، نوع الإعلان) والوسائط (صورة أو فيديو): من غيرهم كل إعلان كان «صورة ثابتة» من غير
      // صورة ولا وجهة، حتى إعلانات الفيديو (حساب حقيقي ١١ أكتوبر). قوائم الحساب بالصفحات مش طلب لكل إعلان — حد الطلبات
      // الفرعية في Cloudflare. فشلهم مش بيوقف التحميل: الإعلانات بتظهر زي الأول من غير صور
      // numbersOnly = أرقام فترة المقارنة لكروت ظاهرة أصلاً (js/snapchat.js loadSnapchatCompare): المحتوى والوسائط مالهمش لازمة
      const numbersOnly = body.numbersOnly === true;
      const creativesP = numbersOnly ? Promise.resolve(null) : fetchListSafe('/creatives', 'creatives', 'creative', 5).catch(function () { return null; });
      const mediaP = numbersOnly ? Promise.resolve(null) : fetchListSafe('/media', 'media', 'media', 5).catch(function () { return null; });

      const acc = await accountP;
      const tz = (acc && acc.timezone) || clientTz;

      // نهاية النطاق حصرية: بداية اليوم اللي بعد النهارده
      const range = last7DaysRange(tz);
      const endKey = shiftDateKey(range.until, 1);
      const startTime = range.since + 'T00:00:00.000' + tzOffsetString(range.since, tz);
      const endTime = endKey + 'T00:00:00.000' + tzOffsetString(endKey, tz);
      const fetchStats = async function (fields, granularity, from, to, extra) {
        const statsUrl = accountPath + '/stats' +
          '?granularity=' + granularity + '&breakdown=ad&fields=' + fields +
          '&start_time=' + encodeURIComponent(from) + '&end_time=' + encodeURIComponent(to) + (extra || '');
        const r = await fetch(statsUrl, { headers: headers });
        const data = await r.json().catch(function () { return null; });
        const error = (!r.ok || (data && data.request_status === 'ERROR')) ? snapError(data, r.status) : null;
        return { data: data, error: error };
      };
      // بنطلب المشتريات وقيمتها (من Snap Pixel) عشان تنبيهات العائد والصرف بدون طلبات.
      // لو الحساب مش بيدعمها ورفض الطلب، بنرجع للإنفاق والسوايب بس بدل ما نخسر الإنفاق كله
      const FIELDS_FULL = 'spend,swipes,impressions,conversion_purchases,conversion_purchases_value';
      const FIELDS_BASIC = 'spend,swipes,impressions';
      // رقم المنصة بإعداد Ads Manager (PLATFORM_WINDOWS)؛ لو اترفض فبافتراضي الـ API زي الأول، ولو الحساب مش بيدعم المشتريات فالإنفاق والسوايب
      const statsSafe = async function (granularity, from, to) {
        const first = await fetchStats(FIELDS_FULL, granularity, from, to, PLATFORM_WINDOWS);
        if (!first.error) return first;
        const plain = await fetchStats(FIELDS_FULL, granularity, from, to);
        return plain.error ? fetchStats(FIELDS_BASIC, granularity, from, to) : plain;
      };
      const statsP = statsSafe('DAY', startTime, endTime).catch(function (e) { return { data: null, error: errOf(e) }; });
      // «الأقرب للمتجر»: فشله أو نوافذ غير اللي طلبناها = null، والأداة بتعرض رقم المنصة زي الأول من غير مقارنة
      const storeOf = function (granularity, from, to) {
        return fetchStats(STORE_FIELDS, granularity, from, to, STORE_WINDOWS)
          .then(function (p) { return !p.error && p.data && storeWindowsOk(p.data) ? p.data : null; })
          .catch(function () { return null; });
      };
      const storeP = storeOf('DAY', startTime, endTime);

      // أرقام الفترة المختارة يوم بيوم لكل إعلان (٣ نوفمبر ٢٠٢٦ — تقييم الإعلان بقى على الفترة نفسها): الأداة بتجمعها للمجموع
      // وبتحكم على أيامها (js/snapchat.js pd). Snapchat بيحدد مدى طلب اليوم الواحد، فدفعات ٢٨ يوم ورا بعض (حد الطلبات في الثانية)،
      // وكل الدفعات بتتجمع في رد واحد بنفس شكل timeseries_stats. أي دفعة تفشل = الفترة كلها null (الأداة بتقول «تعذّر تحميل الفترة»)
      const periodRange = resolvePeriod(period, tz);
      let periodP = Promise.resolve(null), periodStoreP = Promise.resolve(null);
      if (!periodRange.isDefault) {
        const batches = [];
        for (let s = periodRange.since; s <= periodRange.until; s = shiftDateKey(s, 28)) {
          const u = shiftDateKey(s, 27) < periodRange.until ? shiftDateKey(s, 27) : periodRange.until, e = shiftDateKey(u, 1);
          batches.push({ from: s + 'T00:00:00.000' + tzOffsetString(s, tz), to: e + 'T00:00:00.000' + tzOffsetString(e, tz) });
        }
        const merge = function (parts) {
          const byAd = {};
          parts.forEach(function (d) {
            ((d && d.timeseries_stats) || []).forEach(function (entry) {
              const ts = entry.timeseries_stat || entry;
              ((ts.breakdown_stats && ts.breakdown_stats.ad) || []).forEach(function (b) {
                if (b && b.id) Array.prototype.push.apply(byAd[b.id] = byAd[b.id] || [], b.timeseries || []);
              });
            });
          });
          // نوافذ «الأقرب للمتجر» من أول دفعة (الأداة بتتأكد منها زي الأسبوع)
          const first = parts[0] && parts[0].timeseries_stats && parts[0].timeseries_stats[0];
          const fts = first ? (first.timeseries_stat || first) : {};
          return { timeseries_stats: [{ timeseries_stat: { swipe_up_attribution_window: fts.swipe_up_attribution_window, view_attribution_window: fts.view_attribution_window,
            breakdown_stats: { ad: Object.keys(byAd).map(function (id) { return { id: id, timeseries: byAd[id] }; }) } } }] };
        };
        const inTurn = function (one) {
          return batches.reduce(function (acc, b) { return acc.then(function (list) { return list && one(b).then(function (d) { return d ? list.concat([d]) : null; }); }); }, Promise.resolve([]));
        };
        periodP = inTurn(function (b) { return statsSafe('DAY', b.from, b.to).then(function (p) { return p.error ? null : p.data; }); })
          .then(function (parts) { return parts ? merge(parts) : null; }).catch(function () { return null; });
        periodStoreP = inTurn(function (b) { return storeOf('DAY', b.from, b.to); })
          .then(function (parts) { return parts ? merge(parts) : null; }).catch(function () { return null; });
      }
      const results = await Promise.all([adsP, squadsP, campaignsP, statsP, periodP, storeP, periodStoreP, creativesP, mediaP]);
      const adsResult = results[0], squadList = results[1], campaignList = results[2], stats = results[3];
      if (adsResult.error) {
        res.status(adsResult.status || 502).json({ error: adsResult.error });
        return;
      }
      // الإعلانات اللي ليها أرقام في الأسبوع أو الفترة، أو شغّالة فعلاً — زي Meta. قبل كده كل إعلانات الحساب من أول ما اتعمل:
      // حساب حقيقي ١١ أكتوبر ١٢٣٦ إعلان (٨٥٠ ك.ب و٥ ثواني) منهم ٤٠ صرفوا و١٨ شغّالين، و«تم تحميل ١٢٧٧ إعلاناً»
      // + اللي ليها طلبات في «الأقرب للمتجر» بس (المرحلة ٤، ١٧ أكتوبر ٢٠٢٦): رقم المنصة بقى بيوم الظهور، فإعلان اتعرض قبل الفترة
      // واتشرى منه جواها مبيرجعش في أرقام المنصة — والأداة كانت بتشيله وتشيل طلبه (حساب حقيقي: ١٤ طلب بقوا ١٣)
      const keep = Object.assign(keptAdIds(stats.error ? null : stats.data, results[4]), storeOrderAdIds(results[5], results[6]));
      // keepAds = إعلانات مشكلات «ما حققته» في القراءة اليومية (supabase/functions/sync/runner.ts valueReadSnap): بترجع حتى لو متوقفة ومن غير أرقام
      (Array.isArray(body.keepAds) ? body.keepAds : []).slice(0, 500).forEach(function (v) { const id = shaped(v, /^[A-Za-z0-9-]{1,64}$/); if (id) keep[id] = 1; });
      const ads = adsResult.ads.filter(function (a) { return keep[a.id] || snapAdLive(a); });
      const usedSquads = {}, usedCreatives = {};
      ads.forEach(function (a) { usedSquads[a.ad_squad_id] = 1; if (a.creative_id) usedCreatives[a.creative_id] = 1; });
      const squads = (squadList || []).filter(function (s) { return usedSquads[s.id]; }).map(function (s) {
        // optimization_goal: نوع نتيجة كل إعلان من هدف مجموعته (js/snapchat.js) زي Meta — مراجعة المرحلة ٤ ر٧٧
        return { id: s.id, name: s.name || null, status: s.status, campaign_id: s.campaign_id, start_time: s.start_time || null, end_time: s.end_time || null,
          optimization_goal: s.optimization_goal || null };
      });
      const usedCampaigns = {};
      squads.forEach(function (s) { usedCampaigns[s.campaign_id] = 1; });
      const campaigns = (campaignList || []).filter(function (c) { return !squadList || usedCampaigns[c.id]; }).map(function (c) {
        return { id: c.id, name: c.name || null, status: c.status, start_time: c.start_time || null, end_time: c.end_time || null };
      });
      const creatives = {}, usedMedia = {}, allCreatives = {};
      (results[7] || []).forEach(function (c) { if (c && c.id) allCreatives[c.id] = c; });
      (results[7] || []).forEach(function (c) {
        if (!c || !usedCreatives[c.id]) return;
        creatives[c.id] = snapCreative(c);
        // قصة من كذا لقطة (COMPOSITE) ملهاش وسيط لوحدها: وسيط أول لقطة فيها للكارت (طلب صاحب المنتج ٢٥ أكتوبر: «لا توجد صورة Preview»)
        const kids = c.composite_properties && c.composite_properties.creative_ids;
        if (!creatives[c.id].mediaId && Array.isArray(kids) && kids.length && allCreatives[kids[0]]) creatives[c.id].mediaId = allCreatives[kids[0]].top_snap_media_id || null;
        if (creatives[c.id].mediaId) usedMedia[creatives[c.id].mediaId] = 1;
      });
      const media = {};
      (results[8] || []).forEach(function (m) { if (m && usedMedia[m.id]) media[m.id] = snapMedia(m); });

      res.status(200).json({
        ads: ads,
        creatives: results[7] ? creatives : null,
        media: results[8] ? media : null,
        squads: squadList ? squads : null,
        campaigns: campaignList ? campaigns : null,
        stats: stats.error ? null : stats.data,
        statsError: stats.error,
        periodStats: results[4],
        storeStats: stats.error ? null : results[5],
        periodStoreStats: results[4] ? results[6] : null,
        period: periodRange,
        range: range,
        account: acc ? { timezone: acc.timezone || null, currency: acc.currency || null } : null
      });
      return;
    }

    // سجل تعديلات العناصر (snapChanges فوق) — ids = { campaign: [...], adsquad: [...], ad: [...] }، لحد CHANGE_IDS_MAX في الطلب
    if (action === 'changes') {
      const ids = body.ids && typeof body.ids === 'object' ? body.ids : {};
      const list = [];
      Object.keys(CHANGE_PATH).forEach(function (level) {
        (Array.isArray(ids[level]) ? ids[level] : []).forEach(function (v) {
          const id = shaped(v, /^[A-Za-z0-9-]{1,64}$/);
          if (id && list.length < CHANGE_IDS_MAX) list.push({ level: level, id: id });
        });
      });
      if (!list.length) { badRequest(res, 'الحقل ids مطلوب لجلب سجل التعديلات.'); return; }
      const got = await pacedJson(list, function (x) { return SNAP_API + '/' + CHANGE_PATH[x.level] + '/' + encodeURIComponent(x.id) + '/external_changelogs?limit=50'; }, headers);
      const parts = got.results.map(function (d, i) { return d ? snapChanges(list[i].level, list[i].id, d) : []; });
      // codes = سبب الفشل لكل حالة (429 = حد السرعة، 403 = صلاحية) — للمتابعة بس. done = العناصر اللي سجلها وصل (لوحة «قيمة الأداة»
      // مبتقولش «متعالجتش» على عنصر سجله فشل)
      res.status(200).json({ changes: [].concat.apply([], parts), asked: list.length, failed: got.failed, codes: got.codes,
        done: list.filter(function (x, i) { return !!got.results[i]; }).map(function (x) { return x.level + ':' + x.id; }) });
      return;
    }

    // إنفاق إعلانات محددة يوم بيوم (لوحة «قيمة الأداة» — قرار صاحب المنتج ٢٥ أكتوبر ٢٠٢٦: ما كان الإعلان بيصرفه في اليوم قبل التنبيه،
    // لما الأيام دي أقدم من أسبوع الكروت). طلب واحد للحساب (breakdown=ad)، النطاق بتوقيت الحساب ولحد ٣١ يوم، والإعلانات لحد ٢٠٠
    if (action === 'daily') {
      const adAccountId = shaped(body.adAccountId, /^[A-Za-z0-9-]{1,64}$/);
      const since = shaped(body.since, /^\d{4}-\d{2}-\d{2}$/), until = shaped(body.until, /^\d{4}-\d{2}-\d{2}$/);
      const ids = (Array.isArray(body.adIds) ? body.adIds : []).map(function (v) { return shaped(v, /^[A-Za-z0-9-]{1,64}$/); }).filter(Boolean).slice(0, 200);
      const span = since && until ? (Date.parse(until + 'T00:00:00Z') - Date.parse(since + 'T00:00:00Z')) / 86400000 : -1;
      if (!adAccountId || !ids.length || !(span >= 0 && span <= 30)) { badRequest(res, 'الحقول adAccountId وadIds وsince وuntil مطلوبة (لحد ٣١ يوم).'); return; }
      const accountPath = SNAP_API + '/adaccounts/' + encodeURIComponent(adAccountId);
      const ar = await fetch(accountPath, { headers: headers });
      const ad = await ar.json().catch(function () { return null; });
      const acc = ad && ad.adaccounts && ad.adaccounts[0] && ad.adaccounts[0].adaccount;
      if (!ar.ok || !acc) { res.status(ar.ok ? 502 : ar.status).json({ error: snapError(ad, ar.status) }); return; }
      const tz = acc.timezone || clientTz, endKey = shiftDateKey(until, 1);
      // والمبيعات كمان (لوحة «ما حققته» بثلاثة أرقام — ٢٦ نوفمبر ٢٠٢٦: خسارة مشكلات «المبيعات أقل من الإنفاق» = الإنفاق ناقص المبيعات)
      // بنفس نافذة «الأقرب للمتجر» اللي الكروت بتستخدمها (STORE_WINDOWS — ونوافذ غيرها = خطأ زي الكروت، مش أرقام بأساس تاني). وعدد المشتريات
      // (orders) والسوايب: نتيجة الإعلان في أيامه الأقدم من الكروت (runner.ts valueOlderSnap)
      const r = await fetch(accountPath + '/stats?granularity=DAY&breakdown=ad&fields=spend,swipes,' + STORE_FIELDS + STORE_WINDOWS +
        '&start_time=' + encodeURIComponent(since + 'T00:00:00.000' + tzOffsetString(since, tz)) +
        '&end_time=' + encodeURIComponent(endKey + 'T00:00:00.000' + tzOffsetString(endKey, tz)), { headers: headers });
      const data = await r.json().catch(function () { return null; });
      if (!r.ok || !data || data.request_status === 'ERROR') { res.status(r.ok ? 502 : r.status).json({ error: snapError(data, r.status) }); return; }
      if (!storeWindowsOk(data)) { res.status(502).json({ error: 'windows' }); return; }
      res.status(200).json({ spend: snapDailySpend(data, ids), sales: snapDailySpend(data, ids, 'conversion_purchases_value'),
        orders: snapDailySpend(data, ids, 'conversion_purchases', true), swipes: snapDailySpend(data, ids, 'swipes', true) });
      return;
    }

    // صور الفيديوهات للكروت (طلب صاحب المنتج ٢٥ أكتوبر: «لا توجد صورة Preview لإعلانات سناب شات»): توثيق Snap «Media — Get Media
    // Thumbnail» — للوسيط من نوع VIDEO بس، ورابط موقّع بيخلص. لحد CHANGE_IDS_MAX في الطلب وبحد السرعة (pacedJson)
    if (action === 'thumbs') {
      const ids = (Array.isArray(body.media) ? body.media : []).map(function (v) { return shaped(v, /^[A-Za-z0-9-]{1,64}$/); }).filter(Boolean).slice(0, CHANGE_IDS_MAX);
      if (!ids.length) { badRequest(res, 'الحقل media مطلوب لجلب صور الفيديوهات.'); return; }
      const got = await pacedJson(ids, function (id) { return SNAP_API + '/media/' + encodeURIComponent(id) + '/thumbnail'; }, headers);
      const thumbs = {};
      got.results.forEach(function (d, i) { const u = d && snapLink(d.link); if (u) thumbs[ids[i]] = u; });
      res.status(200).json({ thumbs: thumbs, asked: ids.length, failed: got.failed, codes: got.codes });
      return;
    }

    // منتجات إعلان الكتالوج (طلبين): المجموعة ← الكتالوج بتاعها (GET /product_sets/{id} — catalog_id)، وبعدين أول المنتجات في المجموعة
    // (POST /catalogs/{catalog_id}/products/search بفلتر PRODUCT_SET_ID — أقل حد للصفحة ٥٠ في التوثيق). صورة أول منتج للكارت
    // والباقي جوه الإعلان (ui.js snapCatalog). فشل = من غير منتجات
    if (action === 'products') {
      const setId = shaped(body.productSetId, /^[A-Za-z0-9-]{1,64}$/);
      if (!setId) { badRequest(res, 'الحقل productSetId مطلوب.'); return; }
      const sr = await fetch(SNAP_API + '/product_sets/' + encodeURIComponent(setId), { headers: headers });
      const sd = await sr.json().catch(function () { return null; });
      const set = sd && sd.product_sets && sd.product_sets[0] && (sd.product_sets[0].product_set || sd.product_sets[0]);
      const catalogId = set && shaped(set.catalog_id, /^[A-Za-z0-9-]{1,64}$/);
      // الحالة بترجع عشان نعرف الفرق بين «المجموعة مش موجودة» (٤٠٤) و«مفيش صلاحية» (٤٠٣) و«الرد شكله غير متوقع»
      // (٢٠٠ من غير catalog_id). الواجهة مبتعرضهاش للعميل — للتشخيص بس (حساب حقيقي ٢ نوفمبر ٢٠٢٦: مجموعة بتفشل
      // ومجموعة تانية في نفس الحساب بتنجح)
      if (!sr.ok || !catalogId) { res.status(200).json({ products: [], error: 'set', setStatus: sr.status }); return; }
      const pr = await fetch(SNAP_API + '/catalogs/' + encodeURIComponent(catalogId) + '/products/search', {
        method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, headers),
        body: JSON.stringify({ limit: 50, filter: { PRODUCT_SET_ID: { EQ: setId } } })
      });
      const pd = await pr.json().catch(function () { return null; });
      res.status(200).json({ products: pr.ok ? snapProducts(pd, 8) : [], error: pr.ok ? null : 'search' });
      return;
    }

    // عند فتح الإعلان (طلبين بالكتير): معاينة الوسيط (توثيق Snap «Get Media Preview» — VIDEO/IMAGE، رابط موقّع: بديل لو ملف الفيديو
    // الأصلي مشتغلش، زي HEVC من الآيفون) ومعاينة الإعلان كاملاً (snapPreviewPage)
    if (action === 'preview') {
      const mediaId = shaped(body.mediaId, /^[A-Za-z0-9-]{1,64}$/), creativeId = shaped(body.creativeId, /^[A-Za-z0-9-]{1,64}$/);
      if (!mediaId && !creativeId) { badRequest(res, 'الحقل mediaId أو creativeId مطلوب.'); return; }
      const get = function (url) {
        return fetch(url, { headers: headers }).then(function (r) { return r.ok ? r.json().catch(function () { return null; }) : null; }).catch(function () { return null; });
      };
      const both = await Promise.all([
        mediaId ? get(SNAP_API + '/media/' + encodeURIComponent(mediaId) + '/preview') : null,
        creativeId ? get(SNAP_API + '/creatives/' + encodeURIComponent(creativeId) + '/creative_preview') : null
      ]);
      res.status(200).json({ video: (both[0] && snapLink(both[0].link)) || null, page: (both[1] && snapPreviewPage(both[1].creative_preview_link)) || null });
      return;
    }

    // ملخص المتجر: الحساب يوم بيوم + الحملات والدول لكل فترة من الـ ٣ (بشكل js/diagnosis.js). قراءة بس.
    // لم يُختبر على حساب Snapchat حقيقي بعد — التقسيم بالدولة بالذات (report_dimension) مش مضمون الشكل،
    // فلو ماتفهمش بيتشال، ومحرك التشخيص كمان بيشيل أي تقسيم أرقامه مش مطابقة لإجمالي الحساب
    if (action === 'diagnosis') {
      const adAccountId = shaped(body.adAccountId, /^[A-Za-z0-9-]{1,64}$/);
      const ranges = dxRanges(body);
      if (!adAccountId || !ranges) { badRequest(res, 'الحقول adAccountId وdaily وwindows مطلوبة وبتواريخ صحيحة.'); return; }
      const accountPath = SNAP_API + '/adaccounts/' + encodeURIComponent(adAccountId);
      const accR = await fetch(accountPath, { headers: headers });
      const accD = await accR.json().catch(function () { return null; });
      if (!accR.ok || !accD || accD.request_status === 'ERROR') { res.status(accR.ok ? 502 : accR.status).json({ error: snapError(accD, accR.status) }); return; }
      const acc = accD.adaccounts && accD.adaccounts[0] && accD.adaccounts[0].adaccount;
      const tz = (acc && acc.timezone) || clientTz;
      const at = function (key) { return encodeURIComponent(key + 'T00:00:00.000' + tzOffsetString(key, tz)); };
      const span = function (r) { return '&start_time=' + at(r.since) + '&end_time=' + at(shiftDateKey(r.until, 1)); };
      const FULL = 'spend,impressions,swipes,conversion_purchases,conversion_purchases_value,conversion_add_cart,conversion_start_checkout';
      const BASIC = 'spend,impressions,swipes';
      const get = async function (query) {
        const r = await fetch(accountPath + '/stats?' + query, { headers: headers });
        const d = await r.json().catch(function () { return null; });
        if (!r.ok || !d || d.request_status === 'ERROR') { const e = new Error(snapError(d, r.status)); e.status = r.ok ? 502 : r.status; throw e; }
        return d;
      };
      // الملخص على «الأقرب للمتجر» زي الإعلانات (STORE_WINDOWS). لو Snapchat رفض النوافذ أو رجّع غيرها بنكمّل الملخص كله
      // بأرقام المنصة زي كروت الإعلانات (PLATFORM_WINDOWS، ولو اترفض كمان فبافتراضي الـ API) — قرار واحد لكل الطلبات عشان
      // الأيام والتقسيمات تفضل من نفس المصدر. القرار من أول طلب (أول دفعة أيام) وبعده مبيتغيّرش: قبل كده أي طلب يفشل بنوافذ المتجر
      // بعد كده (طلب الدول) كان بيقلب الأساس للطلبات اللي بعده — فحص حي ٨ نوفمبر ٢٠٢٦: حملات الفترة بالأقرب للمتجر (٣٤ طلب = الأيام)
      // وحملات فترة المقارنة بأرقام المنصة (٣١٩ قصاد ١٠٤ في الأيام)، فـ«لماذا تغيّرت مبيعاتك؟» كان بيقارن أساسين، وnumbers قال 'platform'
      // فرقم المنصة في الملخص طلع رقم المتجر
      let windows = STORE_WINDOWS, decided = false, basic = false, retried = false;
      const getWindowed = function (query) {
        if (decided) {
          return get(query + windows).then(function (d) {
            if (windows === STORE_WINDOWS && !storeWindowsOk(d)) throw new Error('windows');
            return d;
          });
        }
        if (windows === STORE_WINDOWS) {
          return get(query + windows).then(function (d) {
            if (storeWindowsOk(d)) { decided = true; return d; }
            throw new Error('windows');
          }).catch(function (e) {
            // عطل عابر (شبكة، حد السرعة 429، خطأ خادم) مش رفض للنوافذ: محاولة تانية واحدة قبل ما الملخص كله يتقلب لأرقام المنصة
            // (التدقيق الشامل ١١ نوفمبر ٢٠٢٦ — كان أي فشل في أول طلب بيقلب الأساس). رفض الطلب نفسه (400) أو نوافذ غير المطلوبة = زي الأول
            const transient = !!e && e.message !== 'windows' && (!e.status || e.status === 429 || e.status >= 500);
            if (transient && !retried) { retried = true; return pause(CHANGE_TIMING.retry).then(function () { return getWindowed(query); }); }
            windows = PLATFORM_WINDOWS;
            return getWindowed(query);
          });
        }
        if (windows) return get(query + windows).then(function (d) { decided = true; return d; }, function () { windows = ''; decided = true; return get(query); });
        decided = true;
        return get(query);
      };
      // الأيام: حساب مش بيدعم التحويلات بيرفض الطلب كله — بنرجع للإنفاق والظهور والسوايب (والمحرك هيقول «لا تُسجَّل مشتريات»)
      const getStats = function (query) { return getWindowed(query + '&fields=' + FULL).catch(function () { basic = true; return get(query + '&fields=' + BASIC); }); };
      // التقسيمات (الحملات والدول) بأساس الأيام بالظبط أو مفيش: طلب فشل = التقسيم ده مش موجود — مش أرقام بأساس تاني ولا من غير طلبات
      const getDim = function (query) { return basic ? get(query + '&fields=' + BASIC) : getWindowed(query + '&fields=' + FULL); };
      const row = function (st, extra) {
        st = st || {};
        return Object.assign({
          spend: Number(st.spend || 0) / 1e6, imp: Number(st.impressions || 0), clicks: Number(st.swipes || 0),
          pur: Number(st.conversion_purchases || 0), rev: Number(st.conversion_purchases_value || 0) / 1e6,
          atc: Number(st.conversion_add_cart || 0), ic: Number(st.conversion_start_checkout || 0)
        }, extra);
      };
      // الأرقام اليومية: Snapchat بيحدد مدى طلب اليوم الواحد — بنقسّمه على دفعات ٢٨ يوم
      const dailyRows = [];
      // الحساب نفسه بيرفض أي حقل غير spend («Only field 'spend' should be used when querying AdAccount stats») — فملخص المتجر
      // لـ Snapchat كان بيفشل دايماً ومن غير ما يقول (حساب حقيقي ١١ أكتوبر). دلوقتي: الحملات يوم بيوم، ونجمعها لكل يوم
      const FIELDS_SUM = ['spend', 'imp', 'clicks', 'pur', 'rev', 'atc', 'ic'];
      const dailyChunks = [];
      ranges.daily.forEach(function (r) {
        for (let s = r.since; s <= r.until; s = shiftDateKey(s, 28)) dailyChunks.push({ since: s, until: shiftDateKey(s, 27) < r.until ? shiftDateKey(s, 27) : r.until });
      });
      for (const chunk of dailyChunks) {
        const d = await getStats('granularity=DAY&breakdown=campaign' + span(chunk));
        const byDay = {};
        const addPoint = function (p) {
          if (!p || !p.start_time) return;
          const k = String(p.start_time).slice(0, 10), r = row(p.stats);
          const a = byDay[k] || (byDay[k] = row({}, { date: k }));
          FIELDS_SUM.forEach(function (f) { a[f] += r[f]; });
        };
        (d.timeseries_stats || []).forEach(function (e) {
          const ts = e.timeseries_stat || e;
          ((ts.breakdown_stats && ts.breakdown_stats.campaign) || []).forEach(function (b) { (b.timeseries || []).forEach(addPoint); });
          (ts.timeseries || []).forEach(addPoint);   // لو رجع بشكل الحساب (من غير تقسيم)
        });
        Object.keys(byDay).forEach(function (k) { dailyRows.push(byDay[k]); });   // الأيام اللي ليها أرقام بس — زي Meta
      }
      // أسماء الحملات وأهدافها (فشلها = الحملات بتظهر بأرقامها، وكلها بتتعامل كحملات مبيعات زي الأول)
      const names = {}, goals = {};
      try {
        const lr = await fetch(accountPath + '/campaigns?limit=1000', { headers: headers });
        const ld = await lr.json().catch(function () { return null; });
        ((ld && ld.campaigns) || []).forEach(function (c) {
          if (c && c.campaign) { names[c.campaign.id] = c.campaign.name || null; goals[c.campaign.id] = snapGoal(c.campaign); }
        });
      } catch (e) { /* مش ضروري */ }
      const dims = [];
      const campaignRows = [], countryRows = [];
      let campaignsOk = true, countriesOk = true;
      for (let i = 0; i < 3; i++) {
        const w = ranges.windows[i];
        try {
          const d = await getDim('granularity=TOTAL&breakdown=campaign' + span(w));
          (d.total_stats || []).forEach(function (e) {
            const ts = e.total_stat || e;
            ((ts.breakdown_stats && ts.breakdown_stats.campaign) || []).forEach(function (b) {
              if (b && b.id) campaignRows.push(row(b.stats, { w: i, key: b.id, name: names[b.id] || null, goal: goals[b.id] || null }));
            });
          });
        } catch (e) { campaignsOk = false; }
        try {
          const d = await getDim('granularity=TOTAL&report_dimension=country' + span(w));
          (d.total_stats || []).forEach(function (e) {
            const ts = e.total_stat || e;
            (ts.dimension_stats || []).forEach(function (x) {
              const code = x && (x.country || (x.dimension && x.dimension.country));
              if (code) countryRows.push(row(x.stats || x, { w: i, key: String(code).toUpperCase() }));
            });
          });
        } catch (e) { countriesOk = false; }
      }
      if (campaignsOk && campaignRows.length) dims.push({ id: 'campaign', segs: dxSegments(campaignRows, ranges.windows) });
      if (countriesOk && countryRows.length) dims.push({ id: 'country', segs: dxSegments(countryRows, ranges.windows) });
      // رقم Snapchat نفسه للفترة (الحساب كله، بإعداد Ads Manager — PLATFORM_WINDOWS) جنب «الأقرب للمتجر» في كل خانة من الملخص
      // (js/diagnosis.js platTotals — «٣ أرقام في كل الأداة»، ٧ نوفمبر ٢٠٢٦). الملخص نفسه بأرقام المنصة (النوافذ اترفضت) = الرقمين واحد.
      // فشله = null والملخص بيكمّل من غيره
      const numbers = !basic && windows === STORE_WINDOWS ? 'store' : 'platform';
      let plat = null;
      if (numbers === 'store') {
        try {
          const d = await get('granularity=TOTAL&breakdown=campaign' + span(ranges.windows[0]) + '&fields=' + STORE_FIELDS + PLATFORM_WINDOWS);
          let pur = 0, rev = 0;
          (d.total_stats || []).forEach(function (e) {
            const ts = e.total_stat || e;
            ((ts.breakdown_stats && ts.breakdown_stats.campaign) || []).forEach(function (b) {
              const st = (b && b.stats) || {};
              pur += Number(st.conversion_purchases || 0); rev += Number(st.conversion_purchases_value || 0) / 1e6;
            });
          });
          plat = { pur: pur, rev: rev };
        } catch (e) { plat = null; }
      }
      res.status(200).json({ daily: dxDaily(dailyRows), dims: dims, plat: plat, numbers: numbers, account: acc ? { timezone: acc.timezone || null, currency: acc.currency || null } : null });
      return;
    }

    res.status(400).json({ error: 'قيمة action غير معروفة — استخدم accounts أو ads أو changes أو thumbs أو products أو preview أو diagnosis.', code: 'BAD_REQUEST' });
  } catch (err) {
    // من غير نص الخطأ الداخلي في الرد (المرحلة ٣، أ٦ — OWASP ASVS: معالجة الأخطاء) — زي حارس الـ Worker
    res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.', code: 'SERVER' });
  }
}
