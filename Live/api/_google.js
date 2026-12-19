// أدوات Google Ads مشتركة بين google-list-accounts و google-ads-fetch
// الاسم بيبدأ بـ "_" فمش endpoint

import { shiftDateKey } from './_dates.js';

export const GOOGLE_ADS_API = 'https://googleads.googleapis.com/v24';

// «الأقرب للمتجر» (قرار ٦ أكتوبر ٢٠٢٦): التحويلات اللي Google بينسبها لإعلان وحصلت خلال ٧ أيام منه — ومن ١٨ ديسمبر ٢٠٢٦ محسوبة في يوم
// الطلب نفسه زي المتجر (orderDayRows تحت). التقسيم بالمدة بس (segments.conversion_lag_bucket): Google بيرفض «نوع النسبة»
// (segments.conversion_attribution_event_type) مع أعمدة يوم الطلب — فحص حي ١٨ ديسمبر ٢٠٢٦: PROHIBITED_SEGMENT_IN_SELECT_OR_WHERE_CLAUSE على
// CUSTOMER وAD_GROUP_AD، مع إن الوثائق بتقول متاح — والمدة لوحدها اتقبلت على كل مستوى بنستعلم منه (فحص حي ١٩ ديسمبر: الحساب والحملة والإعلان
// ومجموعة PMax، وكل التحويلات رجعت بمدتها). الطلبات اللي Google بينسبها لمشاهدة فيديو أو ظهور (مش نقرة) بتتشاف لوحدها في يوم الدخول لكل
// حملة (viewsQuery وviewHeavy تحت). المدة بتتطلب مع مقاييس التحويلات بس (مش الصرف والنقرات)، ومش متاحة مع الجهاز (segments.device) ولا الدولة
// (user_location_view). «آخر نقرة» مش ممكنة من الاستعلام: نموذج الإسناد متحدد على إجراء التحويل نفسه. Google بيقول إن الأيام محسوبة
// «من الظهور» (وثائق ConversionLagBucket)
export const STORE_LAGS = ['LESS_THAN_ONE_DAY', 'ONE_TO_TWO_DAYS', 'TWO_TO_THREE_DAYS', 'THREE_TO_FOUR_DAYS', 'FOUR_TO_FIVE_DAYS', 'FIVE_TO_SIX_DAYS', 'SIX_TO_SEVEN_DAYS'];
export const STORE_SEGMENTS = 'segments.conversion_lag_bucket';
// الصف يتحسب في «الأقرب للمتجر» بس لو مدته ٧ أيام أو أقل. الفلترة هنا في الكود مش في WHERE (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦، الملاحظة ١٢٨،
// حسابين حقيقيين): الفلتر في WHERE كان بيرجّع «صفر» لحملات Performance Max (حملة Google بيقول عنها ٨ تحويلات وحملة تانية ١٬٢٣٧) وحملات
// البحث والتطبيقات مطابقة؛ ومن غير الفلتر Google صنّف تحويلات الحملتين وظهرت المقارنة عليهم. فالصفوف بتيجي كلها، وstoreGaps شبكة أمان للمفتاح
// اللي Google مقالش مدة تحويلاته
export function storeRow(row) {
  const s = (row && row.segments) || {};
  return STORE_LAGS.indexOf(s.conversionLagBucket) > -1;
}
// صف «مصنّف»: Google قال مدته — سواء اتحسب في «الأقرب للمتجر» أو لأ. UNKNOWN وUNSPECIFIED = مش مصنّف
export function storeKnown(row) {
  const lag = row && row.segments && row.segments.conversionLagBucket;
  return !!lag && lag !== 'UNKNOWN' && lag !== 'UNSPECIFIED';
}
function convOf(row) { const n = Number(row && row.metrics && row.metrics.conversions); return isFinite(n) && n > 0 ? n : 0; }
function round2(n) { return Math.round(n * 100) / 100; }
// المفاتيح اللي Google مصنّفش أغلب تحويلاتها: رقم المنصة (platRows) ناقص المصنّف من نفس المفتاح والمدى (segRows) أكبر من ١٠٪ (ونص تحويل
// على الأقل — كسور Google). المفتاح ده الأداة بتعرض رقم المنصة بتاعه من غير مقارنة، بدل «صفر» غلط. c = المصنّف، a = كل صفوفه المقسّمة
// (a = صفر يعني Google مرجّعش صفوف مقسّمة خالص للمفتاح ده، وa أكبر من c يعني رجّعها من غير مدة)
export function storeGaps(platRows, segRows, keyOf) {
  const plat = {}, known = {}, all = {};
  const add = function (map, k, v) { map[k] = (map[k] || 0) + v; };
  (platRows || []).forEach(function (r) { const k = keyOf(r); if (k) add(plat, String(k), convOf(r)); });
  (segRows || []).forEach(function (r) {
    const k = keyOf(r);
    if (!k) return;
    add(all, String(k), convOf(r));
    if (storeKnown(r)) add(known, String(k), convOf(r));
  });
  return Object.keys(plat).filter(function (k) {
    const p = plat[k], c = known[k] || 0;
    return p > 0 && p - c > Math.max(0.5, 0.1 * p);
  }).map(function (k) { return { k: k, p: round2(plat[k]), c: round2(known[k] || 0), a: round2(all[k] || 0) }; });
}

// ---------- الطلبات من غير نقرة (١٩ ديسمبر ٢٠٢٦) ----------
// Google بيحسب في «التحويلات» طلبات بينسبها لمشاهدة فيديو YouTube (ENGAGED_VIEW) أو لظهور (IMPRESSION) — فحص حي ١٩ ديسمبر: ٢ من ٢٤٫٥ طلب
// لحملة PMax في أسبوعين، وصفر للبحث. أعمدة يوم الطلب مبتتقسمش بالنوع (فوق)، فالنوع بيتشاف في يوم الدخول لكل حملة، من ٧ أيام قبل الفترة لآخرها
// (أي طلب في الفترة جه خلال ٧ أيام من إعلانه = إعلانه في المدى ده). الحملة اللي طلباتها من غير نقرة أكتر من ١٠٪ من طلباتها (ونص طلب على الأقل —
// كسور Google، نفس حد storeGaps) رقمها بيتعرض من غير مقارنة بدل «الأقرب للمتجر» فيه طلبات مش من نقرة؛ والأقل من كده بيفضل جواه (مفيش طريقة
// نفصله في يوم الطلب). UNKNOWN مش محسوب منها: Google بيرجّع النقرات UNKNOWN لما المدة مش متطلبة معاه (نفس الفحص) — النوعين دول بس
// اللي بيتسمّوا صريح (وثائق ConversionAttributionEventType v24)
export const VIEW_TYPES = ['IMPRESSION', 'ENGAGED_VIEW'];
export function viewsQuery(since, until, where) {
  return 'SELECT campaign.id, segments.conversion_attribution_event_type, segments.conversion_action_category, metrics.conversions, metrics.all_conversions ' +
    "FROM campaign WHERE segments.date BETWEEN '" + shiftDateKey(since, -7) + "' AND '" + until + "'" + (where || '');
}
// الحملات (keyOf تاني: الحساب كله مثلاً) اللي طلباتها من غير نقرة فوق الحد، بطلبات نوع الحساب (kind — الشراء أو «التحويل»).
// ← [{ k, v: من غير نقرة, n: كل طلباتها }] — صفوف مش متاحة = null (الفحص فشل: مفيش مقارنة خالص، مش متأكدين)
export function viewHeavy(rows, kind, keyOf) {
  if (!Array.isArray(rows)) return null;
  const list = kind && kind !== 'conversion' ? buyRows(rows, kind) : rows;
  const all = {}, views = {}, key = keyOf || campKey;
  list.forEach(function (r) {
    const k = key(r), v = convOf(r);
    if (!k || !v) return;
    all[k] = (all[k] || 0) + v;
    if (VIEW_TYPES.indexOf(r.segments && r.segments.conversionAttributionEventType) > -1) views[k] = (views[k] || 0) + v;
  });
  return Object.keys(views).filter(function (k) { return views[k] > Math.max(0.5, 0.1 * all[k]); })
    .map(function (k) { return { k: String(k), v: round2(views[k]), n: round2(all[k]) }; });
}

// ---------- يوم الطلب (١٨ ديسمبر ٢٠٢٦ — بموافقة صاحب المنتج) ----------
// أعمدة Google العادية (metrics.conversions وأخواتها) بتسجّل الطلب في يوم دخول العميل من الإعلان، والمتجر بيسجّله في يومه: عميل دخل ٥ ديسمبر
// واشترى ١٠ = طلب يوم ٥ عند Google ويوم ١٠ في المتجر، وطلبات آخر أيام الفترة كانت بتيجي من دخول جواها بس فشرط الـ ٧ أيام مكانش بيستبعد حاجة.
// فـ«الأقرب للمتجر» من أعمدة «يوم التحويل» (وثائق metrics v24: «When this column is selected with date, the values in date column means the
// conversion date») بالمدة والفئة (النوع مش متاح معاها — فوق). رقم المنصة بيفضل من الأعمدة العادية = عمود Conversions في Google Ads بالظبط، فالأساسين
// مختلفين و«الأقرب» ممكن يزيد عن رقم المنصة في يوم أو لإعلان (عميل دخل قبل الفترة واشترى فيها) — زي Snapchat
export const OD_METRICS = 'metrics.conversions_by_conversion_date, metrics.conversions_value_by_conversion_date';
export const OD_ALL_METRICS = 'metrics.conversions_by_conversion_date, metrics.all_conversions_by_conversion_date, metrics.conversions_value_by_conversion_date, ' +
  'metrics.all_conversions_value_by_conversion_date';
export const OD_BUY_METRICS = 'segments.conversion_action_category, ' + OD_ALL_METRICS;
// صفوف يوم الطلب بأسماء المقاييس العادية (conversions وconversionsValue وallConversions وallConversionsValue) — فstoreRow وbuyRows وstoreGaps
// والأداة بيقروها زي ما هي. Google مبيرجّعش المقياس اللي قيمته صفر في الرد، فالناقص = صفر
export function orderDayRows(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map(function (r) {
    const m = (r && r.metrics) || {};
    return Object.assign({}, r, { metrics: { conversions: num(m.conversionsByConversionDate), conversionsValue: num(m.conversionsValueByConversionDate),
      allConversions: num(m.allConversionsByConversionDate), allConversionsValue: num(m.allConversionsValueByConversionDate) } });
  });
}
// إجمالي يوم الطلب لكل مفتاح (من غير المدة): الأساس اللي storeGaps بيقارن بيه المصنّف — صفوف الشراء لو الطلب شراء (kind)، وإلا صفوف
// التكلفة. الاتنين فيهم أعمدة يوم الطلب جنب أرقام المنصة (buyQuery واستعلامات التكلفة)
export function orderDayRef(costRows, buys, kind) {
  return kind && kind !== 'conversion' ? buyRows(orderDayRows(buys), kind) : orderDayRows(costRows);
}
// صفوف المنصة من غير أعمدة يوم الطلب بعد ما orderDayRef أخد منها أساس المقارنة: الرد للأداة بنفس شكله قبلها
const OD_FIELDS = ['conversionsByConversionDate', 'conversionsValueByConversionDate', 'allConversionsByConversionDate', 'allConversionsValueByConversionDate'];
export function dropOrderDay(rows) {
  if (!Array.isArray(rows)) return rows;
  return rows.map(function (r) {
    const m = r && r.metrics;
    if (!m || !OD_FIELDS.some(function (f) { return f in m; })) return r;
    const out = {};
    Object.keys(m).forEach(function (f) { if (OD_FIELDS.indexOf(f) < 0) out[f] = m[f]; });
    return Object.assign({}, r, { metrics: out });
  });
}
// استعلام أرقام المنصة ومعاه أعمدة يوم الطلب: لو Google رفضه كاستعلام (٤٠٠) ونفس الاستعلام من غيرها نجح، بنكمّل بيه وstate.off بيقول إن
// «الأقرب للمتجر» مالوش أساس في الطلب ده — الأداة بتعرض رقم المنصة من غير مقارنة، زي فشل استعلامه. الأعمدة الجديدة مبتوقفش تحميل الإعلانات أبداً
const OD_IN_QUERY = /_by_conversion_date/, OD_STRIP = /,\s*metrics\.[a-z_]+_by_conversion_date/g;
export function gaqlOd(opts, query, state) {
  return gaql(opts, query).catch(function (err) {
    if (!err || err.status !== 400 || !OD_IN_QUERY.test(query)) throw err;
    return gaql(opts, query.replace(OD_STRIP, '')).then(function (rows) {
      if (state) { state.off = true; if (!state.why) state.why = errText(err); }
      return rows;
    });
  });
}
// رمز خطأ Google ورسالته باختصار — للرد بس (storeError: ليه «الأقرب للمتجر» مجاش، فحص حي ١٨ ديسمبر ٢٠٢٦: الرفض كان صامت). رسائل Google
// عن الاستعلام نفسه، من غير أي بيانات دخول
export function errText(err) {
  if (!err) return null;
  return ((err.code ? err.code + ': ' : '') + String(err.message || err)).slice(0, 300);
}

// ---------- «الطلب» = الشراء (الملاحظة ١٣٣ — ٣٠ نوفمبر ٢٠٢٦) ----------
// «التحويلات» في Google (metrics.conversions) = كل الإجراءات الأساسية بأي فئة: تسجيل، اتصال، إضافة للسلة لو اتعملت أساسية (وثائق metrics v24:
// «This only includes conversion actions which include_in_conversions_metric attribute is set to true»). ملخص المتجر بيعدّ فئة الشراء بس
// (google-diagnosis.js)، فالكروت كانت بتقول رقم والملخص رقم تاني في نفس الصفحة، وسطر «نتائج غير المبيعات» كان بيعدّ نفس التحويلات مرة تانية.
// دلوقتي نفس تعريف الملخص: الشراء من «التحويلات» لو الحساب بيعدّه أساسي، وإلا من «كل التحويلات» (all_conversions: «regardless of the value of
// include_in_conversions_metric» — الشراء إجراء ثانوي). الحساب اللي مفيهوش شراء خالص (مش متجر) بيفضل على «التحويل» بكل فئاته زي الأول.
// التكلفة مبتتطلبش مع فئة التحويل، فلكل استعلام تكلفة استعلام شراء أخ بنفس المفاتيح يوم بيوم (withPurchases)
export const ORDER_KINDS = ['purchase-primary', 'purchase-all', 'conversion'];
export function orderKindOf(v) { return ORDER_KINDS.indexOf(v) > -1 ? v : null; }
export const BUY_METRICS = 'segments.conversion_action_category, metrics.conversions, metrics.all_conversions, metrics.conversions_value, metrics.all_conversions_value';
export const PURCHASE_ONLY = " AND segments.conversion_action_category = 'PURCHASE'";
// فيه إجراء شراء مفعّل في الحساب؟ (وثائق conversion_action v24: الحالة ENABLED أو HIDDEN أو REMOVED). من غيره حساب عنده إجراء شراء ومباعش في
// الأيام دي كان هيرجع لـ«التحويل» (إضافة للسلة مثلاً) بدل «صفر طلبات» — والصرف من غير طلبات هو أهم تنبيه في الأداة
export const PURCHASE_ACTION_QUERY = "SELECT conversion_action.id FROM conversion_action WHERE conversion_action.category = 'PURCHASE' AND conversion_action.status = 'ENABLED' LIMIT 1";
// استعلام شراء يوم بيوم لنفس مفاتيح استعلام التكلفة (select) — المجاميع بتتحسب من أيامه. ومعاه أعمدة يوم الطلب: أساس مقارنة «الأقرب للمتجر»
// بالشراء (orderDayRef) — بيتطلب بـ gaqlOd
export function buyQuery(from, select, since, until, where) {
  return 'SELECT ' + select + ', segments.date, ' + BUY_METRICS + ', ' + OD_ALL_METRICS + ' FROM ' + from + " WHERE segments.date BETWEEN '" + since + "' AND '" + until + "'" +
    PURCHASE_ONLY + (where || '');
}
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }
function isPurchase(row) { return !!(row && row.segments && row.segments.conversionActionCategory === 'PURCHASE'); }
// عدد الطلبات وقيمتها من صف شراء حسب نوع الحساب
export function buyNumbers(row, kind) {
  const m = (row && row.metrics) || {}, all = kind === 'purchase-all';
  return { conversions: num(all ? m.allConversions : m.conversions), conversionsValue: num(all ? m.allConversionsValue : m.conversionsValue) };
}
// نوع الطلب في الحساب: فيه إجراء شراء مفعّل (action = true) أو مشتريات في صفوف الشراء = شراء — من الأساسي لو فيه أي شراء أساسي (زي الملخص:
// google-diagnosis.js usePrimary)، ومن «كل التحويلات» لو الشراء كله ثانوي، والأساسي لو مفيش ولا عملية (الإعداد العادي). مفيش ده ولا ده = «التحويل»
export function purchaseKind(action, lists) {
  let primary = 0, all = 0;
  (lists || []).forEach(function (rows) {
    if (!Array.isArray(rows)) return;
    rows.forEach(function (r) {
      if (!isPurchase(r)) return;
      primary += num(r.metrics && r.metrics.conversions);
      all += num(r.metrics && r.metrics.allConversions);
    });
  });
  if (action !== true && !(primary > 0) && !(all > 0)) return 'conversion';
  return primary > 0 || !(all > 0) ? 'purchase-primary' : 'purchase-all';
}
// مفاتيح الدمج: الإعلان («المجموعة-الإعلان» — adKey تحت) أو الحملة، باليوم أو من غيره
export function adDayKey(row) { const k = adKey(row), d = row && row.segments && row.segments.date; return k && d ? k + '|' + d : null; }
export function campKey(row) { return row && row.campaign && row.campaign.id ? String(row.campaign.id) : null; }
export function campDayKey(row) { const k = campKey(row), d = row && row.segments && row.segments.date; return k && d ? k + '|' + d : null; }
// صفوف التكلفة بأرقام الشراء بدل «التحويلات» لنفس المفتاح (keyOf: باليوم، أو من غيره للمجاميع). أول صف للمفتاح بياخد الرقم والمكرر صفر (المجموع
// ميتضاعفش)، وشراء من غير صف تكلفة لنفس المفتاح بيرجع صف بصرف صفر عشان الطلب ميضيعش. daily = الصفوف يوم بيوم (تاريخ الصف الجديد بيتنقل)
export function withPurchases(costRows, buys, keyOf, kind, daily) {
  if (!Array.isArray(costRows)) return costRows;
  const sums = {}, order = [], used = {};
  (Array.isArray(buys) ? buys : []).forEach(function (r) {
    const k = isPurchase(r) ? keyOf(r) : null;
    if (!k) return;
    const n = buyNumbers(r, kind);
    if (!sums[k]) { sums[k] = { conversions: 0, conversionsValue: 0, row: r }; order.push(k); }
    sums[k].conversions += n.conversions;
    sums[k].conversionsValue += n.conversionsValue;
  });
  const out = costRows.map(function (row) {
    const k = keyOf(row), s = k && !used[k] ? sums[k] : null;
    if (k) used[k] = true;
    return Object.assign({}, row, { metrics: Object.assign({}, row && row.metrics, { conversions: s ? s.conversions : 0, conversionsValue: s ? s.conversionsValue : 0 }) });
  });
  order.forEach(function (k) {
    if (used[k]) return;
    const r = sums[k].row, extra = {};
    ['adGroup', 'adGroupAd', 'campaign'].forEach(function (f) { if (r[f]) extra[f] = r[f]; });
    if (daily && r.segments && r.segments.date) extra.segments = { date: r.segments.date };
    out.push(Object.assign(extra, { metrics: { costMicros: '0', conversions: sums[k].conversions, conversionsValue: sums[k].conversionsValue } }));
  });
  return out;
}
// صفوف «الأقرب للمتجر» بالشراء بس، بأرقام الطلب حسب نوع الحساب — storeRow وstoreGaps بيقروا conversions زي الأول
export function buyRows(rows, kind) {
  if (!Array.isArray(rows)) return rows;
  return rows.filter(isPurchase).map(function (r) { return Object.assign({}, r, { metrics: buyNumbers(r, kind) }); });
}

// نص إعلان مش بحث (عرض، تطبيقات، فيديو، Demand Gen) — أول عنوان فيه. الحقول من وثائق ad_group_ad v24 (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦):
// من غيره كارت الإعلان كان بيتسمّى «Google #رقم». إعلانات الاتصال (CALL_AD) نصها مش متاح في v24 أصلاً
export const AD_TEXT_FIELDS = [
  'ad_group_ad.ad.responsive_display_ad.headlines', 'ad_group_ad.ad.responsive_display_ad.long_headline',
  'ad_group_ad.ad.app_ad.headlines', 'ad_group_ad.ad.video_responsive_ad.headlines',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.headlines', 'ad_group_ad.ad.demand_gen_video_responsive_ad.headlines',
  'ad_group_ad.ad.demand_gen_carousel_ad.headline', 'ad_group_ad.ad.demand_gen_product_ad.headline'
];
export function adText(ad) {
  const a = ad || {};
  const first = function (list) { return Array.isArray(list) && list[0] && list[0].text ? String(list[0].text) : ''; };
  const one = function (asset) { return asset && asset.text ? String(asset.text) : ''; };
  const of = function (k) { return a[k] || {}; };
  return first(of('responsiveDisplayAd').headlines) || one(of('responsiveDisplayAd').longHeadline) || first(of('appAd').headlines) ||
    first(of('videoResponsiveAd').headlines) || first(of('demandGenMultiAssetAd').headlines) || first(of('demandGenVideoResponsiveAd').headlines) ||
    one(of('demandGenCarouselAd').headline) || one(of('demandGenProductAd').headline);
}

// ---------- صور الإعلانات ومحتواها (١٣ ديسمبر ٢٠٢٦) ----------
// طلب صاحب المنتج ٥ ديسمبر: «جوجل لا تظهر اي تفاصيل الاعلان او ال Assets في حملة ال performance Max او عرض اعلانات ال Shopping مثل الكاتالوج
// او الصفحة اللي يفتحها الإعلان ... ولا يوجد لها Thumbnail Preview لكارت الاعلان». كل الحقول من وثائق v24 نفسها (ad_group_ad وasset
// وasset_group وasset_group_asset وshopping_product وshopping_performance_view): الإعلان بيشاور على «مواد عرض» (asset) بأرقامها، والصورة
// (رابطها) أو فيديو YouTube (رقمه) في مورد asset نفسه — فاستعلام للإعلانات بمواد عرضها، وبعده مواد العرض برقمها (ASSETS_QUERY)
export const AD_MEDIA_FIELDS = [
  'ad_group_ad.ad.responsive_display_ad.marketing_images', 'ad_group_ad.ad.responsive_display_ad.square_marketing_images',
  'ad_group_ad.ad.responsive_display_ad.youtube_videos',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.marketing_images', 'ad_group_ad.ad.demand_gen_multi_asset_ad.square_marketing_images',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.portrait_marketing_images',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.videos', 'ad_group_ad.ad.demand_gen_carousel_ad.carousel_cards',
  'ad_group_ad.ad.video_ad.video.asset', 'ad_group_ad.ad.video_responsive_ad.videos',
  'ad_group_ad.ad.app_ad.images', 'ad_group_ad.ad.app_ad.youtube_videos'
];
// نصوص الإعلان كلها للتفاصيل (العناوين والأوصاف — نصوص مباشرة مش مواد عرض بأرقام)
export const AD_COPY_FIELDS = [
  'ad_group_ad.ad.responsive_search_ad.headlines', 'ad_group_ad.ad.responsive_search_ad.descriptions',
  'ad_group_ad.ad.responsive_display_ad.headlines', 'ad_group_ad.ad.responsive_display_ad.long_headline', 'ad_group_ad.ad.responsive_display_ad.descriptions',
  'ad_group_ad.ad.demand_gen_multi_asset_ad.headlines', 'ad_group_ad.ad.demand_gen_multi_asset_ad.descriptions',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.headlines', 'ad_group_ad.ad.demand_gen_video_responsive_ad.long_headlines',
  'ad_group_ad.ad.demand_gen_video_responsive_ad.descriptions',
  'ad_group_ad.ad.demand_gen_carousel_ad.headline', 'ad_group_ad.ad.demand_gen_carousel_ad.description',
  'ad_group_ad.ad.video_responsive_ad.headlines', 'ad_group_ad.ad.video_responsive_ad.long_headlines', 'ad_group_ad.ad.video_responsive_ad.descriptions',
  'ad_group_ad.ad.app_ad.headlines', 'ad_group_ad.ad.app_ad.descriptions'
];
// مواد عرض برقمها: الصورة (رابطها الكامل) أو فيديو YouTube (رقمه واسمه) أو كارت كاروسيل (صورته مادة عرض تانية)
export const ASSETS_QUERY = 'SELECT asset.id, asset.type, asset.image_asset.full_size.url, asset.youtube_video_asset.youtube_video_id, ' +
  'asset.youtube_video_asset.youtube_video_title, asset.demand_gen_carousel_card_asset.marketing_image_asset, ' +
  'asset.demand_gen_carousel_card_asset.square_marketing_image_asset, asset.demand_gen_carousel_card_asset.portrait_marketing_image_asset FROM asset WHERE asset.id IN ';
export const ASSET_BATCH = 500;
const ASSET_REF = /^customers\/\d{1,20}\/assets\/(\d{1,20})$/;
// رقم مادة العرض من اسم موردها (customers/{customer_id}/assets/{asset_id} — وثائق asset v24)
export function assetIdOf(ref) { const m = ASSET_REF.exec(String(ref || '')); return m ? m[1] : null; }
// YouTube: الرقم بس (الصورة المصغّرة والرابط بيتبنوا في الأداة من الرقم ده بعد التحقق منه تاني)
export const YT_ID = /^[A-Za-z0-9_-]{6,20}$/;
// روابط الصور اللي بتتعرض: https بس (صفحة الأداة بتسمح بأي صورة https — cloudflare/worker.js img-src)
export function httpsUrl(u) { return typeof u === 'string' && u.length < 2048 && /^https:\/\/[^\s"'<>]+$/i.test(u) ? u : null; }
function uniq(list) { return list.filter(function (x, i) { return x && list.indexOf(x) === i; }); }
function refsOf(list) { return Array.isArray(list) ? list.map(function (x) { return assetIdOf(x && x.asset); }).filter(Boolean) : []; }
// مواد عرض الإعلان بالترتيب: الفيديوهات (الإعلان الفيديو فيديو أساساً)، والصور (الأفقية ثم المربعة ثم الطولية)، وكروت الكاروسيل
export function adAssetRefs(ad) {
  const a = ad || {}, of = function (k) { return a[k] || {}; };
  const main = of('videoAd').video, mainId = main ? assetIdOf(main.asset) : null;
  const videoAd = refsOf(of('videoResponsiveAd').videos).concat(refsOf(of('demandGenVideoResponsiveAd').videos));
  return {
    videos: uniq([mainId].concat(videoAd, refsOf(of('responsiveDisplayAd').youtubeVideos), refsOf(of('appAd').youtubeVideos))),
    images: uniq(refsOf(of('responsiveDisplayAd').marketingImages).concat(refsOf(of('responsiveDisplayAd').squareMarketingImages),
      refsOf(of('demandGenMultiAssetAd').marketingImages), refsOf(of('demandGenMultiAssetAd').squareMarketingImages),
      refsOf(of('demandGenMultiAssetAd').portraitMarketingImages), refsOf(of('appAd').images))),
    cards: uniq(refsOf(of('demandGenCarouselAd').carouselCards)),
    // إعلان فيديو (فيديو يوتيوب، فيديو متجاوب، Demand Gen فيديو): صورته = الفيديو. غير كده الصورة أولى من فيديو جانبي
    videoFirst: !!mainId || videoAd.length > 0
  };
}
// صفوف asset → { رقمها: { img } أو { yt, title } أو { cardImg: رقم صورة الكارت } }
export function assetMedia(rows) {
  const out = {};
  (rows || []).forEach(function (r) {
    const a = r && r.asset;
    if (!a || !a.id) return;
    const m = {}, img = httpsUrl(a.imageAsset && a.imageAsset.fullSize && a.imageAsset.fullSize.url), yt = a.youtubeVideoAsset || {}, card = a.demandGenCarouselCardAsset;
    if (img) m.img = img;
    if (YT_ID.test(String(yt.youtubeVideoId || ''))) { m.yt = yt.youtubeVideoId; if (yt.youtubeVideoTitle) m.title = String(yt.youtubeVideoTitle).slice(0, 200); }
    if (card) { const ref = assetIdOf(card.marketingImageAsset) || assetIdOf(card.squareMarketingImageAsset) || assetIdOf(card.portraitMarketingImageAsset); if (ref) m.cardImg = ref; }
    out[String(a.id)] = m;
  });
  return out;
}
// صور كروت الكاروسيل مواد عرض تانية: أرقامها اللي لسه مش في الخريطة (طلب تاني بيها)
export function cardImageIds(media) {
  return uniq(Object.keys(media || {}).map(function (k) { return media[k].cardImg; }).filter(function (id) { return id && !media[id]; }));
}
// صورة الكارت من مواد عرض الإعلان: { img } أو { yt } أو null
export function adThumb(refs, media) {
  const at = function (id) { return (media && media[id]) || {}; };
  const video = refs.videos.filter(function (id) { return at(id).yt; })[0];
  const image = refs.images.filter(function (id) { return at(id).img; })[0];
  const card = refs.cards.map(function (id) { return at(at(id).cardImg).img; }).filter(Boolean)[0];
  if (refs.videoFirst && video) return { yt: at(video).yt };
  if (image) return { img: at(image).img };
  if (card) return { img: card };
  if (video) return { yt: at(video).yt };
  return null;
}

// Performance Max: مجموعات مواد العرض (وثائق asset_group وasset_group_asset v24) — رابطها النهائي، وأول صورة أو فيديو فيها للكارت
export const PMAX_GROUPS_QUERY = 'SELECT campaign.id, asset_group.id, asset_group.status, asset_group.final_urls FROM asset_group ' +
  "WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND campaign.status != 'REMOVED' AND asset_group.status != 'REMOVED'";
const PMAX_MEDIA_TYPES = ['MARKETING_IMAGE', 'SQUARE_MARKETING_IMAGE', 'PORTRAIT_MARKETING_IMAGE', 'YOUTUBE_VIDEO'];
export const PMAX_MEDIA_QUERY = 'SELECT campaign.id, asset_group.id, asset_group_asset.field_type, asset.id, asset.image_asset.full_size.url, ' +
  'asset.youtube_video_asset.youtube_video_id FROM asset_group_asset ' +
  "WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX' AND campaign.status != 'REMOVED' AND asset_group.status != 'REMOVED' " +
  "AND asset_group_asset.status != 'REMOVED' AND asset_group_asset.field_type IN ('" + PMAX_MEDIA_TYPES.join("', '") + "')";
function groupOrder(a, b) { return (a.on === b.on ? 0 : (a.on ? -1 : 1)) || (Number(a.id) - Number(b.id)); }
// لكل حملة: المجموعة الشغّالة الأقدم (رقمها أصغر)، وإلا أي مجموعة → { رقم الحملة: { url, img | yt } }. الحملة اللي مجموعاتها كلها من غير
// صور (حملة منتجات بس) بتاخد رابطها، وصورتها من أعلى منتج (topProducts)
export function pmaxCampMedia(groupRows, mediaRows) {
  const groups = {}, byCamp = {};
  (groupRows || []).forEach(function (r) {
    const c = r.campaign && r.campaign.id, g = r.assetGroup || {};
    if (!c || !g.id) return;
    const e = groups[g.id] = { id: String(g.id), camp: String(c), on: g.status === 'ENABLED', url: httpsUrl(Array.isArray(g.finalUrls) ? g.finalUrls[0] : null), media: [] };
    (byCamp[e.camp] = byCamp[e.camp] || []).push(e);
  });
  (mediaRows || []).forEach(function (r) {
    const g = groups[r.assetGroup && r.assetGroup.id], a = r.asset || {}, type = r.assetGroupAsset && r.assetGroupAsset.fieldType;
    if (!g) return;
    const img = httpsUrl(a.imageAsset && a.imageAsset.fullSize && a.imageAsset.fullSize.url), yt = a.youtubeVideoAsset && a.youtubeVideoAsset.youtubeVideoId;
    if (type !== 'YOUTUBE_VIDEO' && img) g.media.push({ o: PMAX_MEDIA_TYPES.indexOf(type), img: img });
    else if (type === 'YOUTUBE_VIDEO' && YT_ID.test(String(yt || ''))) g.media.push({ o: 3, yt: yt });
  });
  const out = {};
  Object.keys(byCamp).forEach(function (c) {
    const list = byCamp[c].sort(groupOrder), withMedia = list.filter(function (g) { return g.media.length; })[0], first = list[0];
    const e = {}, url = (withMedia && withMedia.url) || first.url;
    if (url) e.url = url;
    if (withMedia) {
      const m = withMedia.media.sort(function (a, b) { return a.o - b.o; })[0];
      if (m.img) e.img = m.img; else e.yt = m.yt;
    }
    out[c] = e;
  });
  return out;
}

// منتجات التسوّق (Shopping وPerformance Max): أعلى منتج ظهوراً لكل حملة أو مجموعة تسوّق بصورته — للكارت. وثائق shopping_performance_view v24:
// أرقام المنتجات اللي ظهرت في الإعلانات (Shopping وPMax)، وshopping_product: المنتج نفسه من Merchant Center (الاسم والصورة والسعر)، ومفيش فيه
// رابط صفحة المنتج. byGroup = حملات التسوّق العادية بمجموعاتها (PMax مفيهاش مجموعات)
export function shopTopQuery(since, until, byGroup) {
  return 'SELECT campaign.id, ' + (byGroup ? 'ad_group.id, ' : '') + 'segments.product_item_id, segments.product_title, metrics.impressions ' +
    "FROM shopping_performance_view WHERE segments.date BETWEEN '" + since + "' AND '" + until + "' AND metrics.impressions > 0" +
    (byGroup ? " AND campaign.advertising_channel_type = 'SHOPPING'" : '') + ' ORDER BY metrics.impressions DESC LIMIT 2000';
}
export function shopImagesQuery(since, until) {
  return 'SELECT shopping_product.item_id, shopping_product.title, shopping_product.product_image_uri, metrics.impressions FROM shopping_product ' +
    "WHERE segments.date BETWEEN '" + since + "' AND '" + until + "' AND metrics.impressions > 0 ORDER BY metrics.impressions DESC LIMIT 500";
}
// رقم المنتج من غير حالة الحروف — تقارير Google بترجّعه بحروف صغيرة أحياناً، وshopping_product بيرجّعه زي ما التاجر كتبه
function itemKey(v) { return String(v == null ? '' : v).trim().toLowerCase(); }
// topRows مترتبة بالظهور (الأعلى الأول) → { المفتاح: { img, title } } لأول منتج ليه صورة في كل مفتاح
export function topProducts(topRows, imageRows, keyOf) {
  const img = {};
  (imageRows || []).forEach(function (r) {
    const p = r.shoppingProduct || {}, k = itemKey(p.itemId), u = httpsUrl(p.productImageUri);
    if (k && u && !img[k]) img[k] = { img: u, title: String(p.title || '').slice(0, 200) };
  });
  const out = {};
  (topRows || []).forEach(function (r) {
    const k = keyOf(r), s = r.segments || {}, m = img[itemKey(s.productItemId)];
    if (!k || out[k] || !m) return;
    out[k] = { img: m.img, title: m.title || String(s.productTitle || '').slice(0, 200) };
  });
  return out;
}

// ---------- التفاصيل لما الكارت يتفتح (google-ads-fetch.js action=details) ----------
function texts(list, max) {
  return uniq((Array.isArray(list) ? list : [list]).map(function (x) { return x && x.text ? String(x.text).trim().slice(0, 300) : ''; })).slice(0, max);
}
// نصوص الإعلان كلها: العناوين (والطويلة) والأوصاف — من AD_COPY_FIELDS
export function adCopy(ad) {
  const a = ad || {}, of = function (k) { return a[k] || {}; };
  return {
    headlines: texts([].concat(of('responsiveSearchAd').headlines || [], of('responsiveDisplayAd').headlines || [], of('responsiveDisplayAd').longHeadline || [],
      of('demandGenMultiAssetAd').headlines || [], of('demandGenVideoResponsiveAd').headlines || [], of('demandGenVideoResponsiveAd').longHeadlines || [],
      of('demandGenCarouselAd').headline || [], of('videoResponsiveAd').headlines || [], of('videoResponsiveAd').longHeadlines || [], of('appAd').headlines || []), 20),
    descriptions: texts([].concat(of('responsiveSearchAd').descriptions || [], of('responsiveDisplayAd').descriptions || [], of('demandGenMultiAssetAd').descriptions || [],
      of('demandGenVideoResponsiveAd').descriptions || [], of('demandGenCarouselAd').description || [], of('videoResponsiveAd').descriptions || [],
      of('appAd').descriptions || []), 10)
  };
}
// إعلان واحد بمواد عرضه ونصوصه (الأرقام متحقق منها قبلها)
export function adDetailQuery(adGroupId, adId) {
  return 'SELECT ad_group.id, ad_group_ad.ad.id, ad_group_ad.ad.type, ' + AD_MEDIA_FIELDS.concat(AD_COPY_FIELDS).join(', ') +
    ' FROM ad_group_ad WHERE ad_group.id = ' + adGroupId + ' AND ad_group_ad.ad.id = ' + adId;
}
// صور الإعلان وفيديوهاته بالترتيب (صور كروت الكاروسيل جوه الصور) → { images: [رابط], videos: [{ yt, title }] }
export function adMediaList(refs, media) {
  const at = function (id) { return (media && media[id]) || {}; };
  const images = refs.images.map(function (id) { return at(id).img; }).concat(refs.cards.map(function (id) { return at(at(id).cardImg).img; }));
  return {
    images: uniq(images.filter(Boolean)).slice(0, 20),
    videos: refs.videos.filter(function (id) { return at(id).yt; }).slice(0, 10).map(function (id) { const m = at(id); return m.title ? { yt: m.yt, title: m.title } : { yt: m.yt }; })
  };
}

// مجموعات مواد العرض في حملة Performance Max: اسمها وحالتها وقوة الإعلان ورابطها ومحتواها وأرقامها في الفترة
export function groupsQuery(campId) {
  return 'SELECT asset_group.id, asset_group.name, asset_group.status, asset_group.primary_status, asset_group.ad_strength, asset_group.final_urls ' +
    'FROM asset_group WHERE campaign.id = ' + campId + " AND asset_group.status != 'REMOVED'";
}
const GROUP_FIELDS = ['HEADLINE', 'LONG_HEADLINE', 'DESCRIPTION', 'MARKETING_IMAGE', 'SQUARE_MARKETING_IMAGE', 'PORTRAIT_MARKETING_IMAGE', 'LOGO', 'LANDSCAPE_LOGO', 'YOUTUBE_VIDEO'];
export function groupAssetsQuery(campId) {
  return 'SELECT asset_group.id, asset_group_asset.field_type, asset.id, asset.text_asset.text, asset.image_asset.full_size.url, ' +
    'asset.youtube_video_asset.youtube_video_id, asset.youtube_video_asset.youtube_video_title FROM asset_group_asset WHERE campaign.id = ' + campId +
    " AND asset_group.status != 'REMOVED' AND asset_group_asset.status != 'REMOVED' AND asset_group_asset.field_type IN ('" + GROUP_FIELDS.join("', '") + "')";
}
// صرف كل مجموعة (ومعاه التحويلات للحساب اللي الطلب فيه مش شراء)، وتحويلات يوم الطلب = أساس مقارنة «الأقرب للمتجر» (orderDayRef) — بـ gaqlOd
export function groupCostQuery(campId, since, until) {
  return 'SELECT asset_group.id, metrics.cost_micros, metrics.conversions, metrics.conversions_value, ' + OD_METRICS + ' FROM asset_group WHERE campaign.id = ' + campId +
    " AND segments.date BETWEEN '" + since + "' AND '" + until + "'";
}
// «الأقرب للمتجر» لكل مجموعة بنفس تعريف الكارت (المدة بلا فلتر — storeRow، في يوم الطلب — orderDayRows)، بالشراء لو الطلب شراء
export function groupStoreQuery(campId, since, until, buy) {
  return 'SELECT asset_group.id, ' + STORE_SEGMENTS + ', ' + (buy ? OD_BUY_METRICS : OD_METRICS) + ' FROM asset_group WHERE campaign.id = ' + campId +
    " AND segments.date BETWEEN '" + since + "' AND '" + until + "'" + (buy ? PURCHASE_ONLY : '');
}
export function groupKey(row) { return row && row.assetGroup && row.assetGroup.id ? String(row.assetGroup.id) : null; }
function sumBy(rows, keyOf, pick) {
  const out = {};
  (rows || []).forEach(function (r) {
    const k = keyOf(r);
    if (!k) return;
    const v = pick(r), e = out[k] = out[k] || { spend: 0, results: 0, sales: 0 };
    e.spend += v.spend || 0; e.results += v.results || 0; e.sales += v.sales || 0;
  });
  return out;
}
// أعداد صحيحة مجموعها = تقريب المجموع (الباقي الأكبر — زي js/google.js wholeShares). caps (اختياري) = حد أقصى لكل جزء: الجزء اللي وصل حده
// مبياخدش من الباقي
export function wholeSplit(values, caps) {
  const total = Math.round(values.reduce(function (a, b) { return a + (b > 0 ? b : 0); }, 0));
  const base = values.map(function (v, i) { const w = v > 0 ? Math.floor(v) : 0; return caps ? Math.min(w, caps[i]) : w; });
  let left = total - base.reduce(function (a, b) { return a + b; }, 0);
  values.map(function (v, i) { return { i: i, r: v > 0 ? v - Math.floor(v) : 0 }; }).sort(function (a, b) { return b.r - a.r || a.i - b.i; })
    .forEach(function (x) { if (left > 0 && x.r > 0 && (!caps || base[x.i] < caps[x.i])) { base[x.i] += 1; left -= 1; } });
  return base;
}
// المجموعات بمحتواها وأرقامها. costRows = الصرف، buys = صفوف الشراء يوم بيوم (null لو الطلب مش شراء — التحويلات من costRows)، segRows = صفوف
// «الأقرب للمتجر» في يوم الطلب بأسماء المقاييس العادية (orderDayRows — null = طلبها فشل: أرقام المنصة). المجموعة اللي Google مصنّفش تحويلاتها
// (storeGaps على إجمالي يوم الطلب من نفس الصفوف — orderDayRef) بأرقام المنصة زي كارت الحملة
export function assetGroupsDetail(groupRows, assetRows, costRows, buys, segRows, kind) {
  const buy = Array.isArray(buys);
  const plat = sumBy(costRows, groupKey, function (r) { const m = r.metrics || {}; return { spend: num(m.costMicros) / 1e6, results: buy ? 0 : num(m.conversions), sales: buy ? 0 : num(m.conversionsValue) }; });
  if (buy) {
    const b = sumBy(buys.filter(isPurchase), groupKey, function (r) { const n = buyNumbers(r, kind); return { results: n.conversions, sales: n.conversionsValue }; });
    Object.keys(b).forEach(function (k) { const e = plat[k] = plat[k] || { spend: 0, results: 0, sales: 0 }; e.results = b[k].results; e.sales = b[k].sales; });
  }
  const seg = Array.isArray(segRows) ? (buy ? buyRows(segRows, kind) : segRows) : null;
  const gaps = {};
  if (seg) storeGaps(orderDayRef(costRows, buys, buy ? kind : 'conversion'), seg, groupKey).forEach(function (g) { gaps[g.k] = true; });
  const store = seg ? sumBy(seg.filter(storeRow), groupKey, function (r) { const m = r.metrics || {}; return { results: num(m.conversions), sales: num(m.conversionsValue) }; }) : null;
  const content = {};
  (assetRows || []).forEach(function (r) {
    const k = groupKey(r), a = r.asset || {}, type = r.assetGroupAsset && r.assetGroupAsset.fieldType;
    if (!k) return;
    const c = content[k] = content[k] || { headlines: [], descriptions: [], images: [], logos: [], videos: [] };
    const txt = a.textAsset && a.textAsset.text ? String(a.textAsset.text).trim().slice(0, 300) : '';
    const img = httpsUrl(a.imageAsset && a.imageAsset.fullSize && a.imageAsset.fullSize.url), yt = a.youtubeVideoAsset || {};
    if ((type === 'HEADLINE' || type === 'LONG_HEADLINE') && txt && c.headlines.indexOf(txt) < 0) c.headlines.push(txt);
    else if (type === 'DESCRIPTION' && txt && c.descriptions.indexOf(txt) < 0) c.descriptions.push(txt);
    else if ((type === 'LOGO' || type === 'LANDSCAPE_LOGO') && img && c.logos.indexOf(img) < 0) c.logos.push(img);
    else if (/MARKETING_IMAGE$/.test(String(type)) && img && c.images.indexOf(img) < 0) c.images.push(img);
    else if (type === 'YOUTUBE_VIDEO' && YT_ID.test(String(yt.youtubeVideoId || '')) && !c.videos.some(function (v) { return v.yt === yt.youtubeVideoId; })) {
      c.videos.push(yt.youtubeVideoTitle ? { yt: yt.youtubeVideoId, title: String(yt.youtubeVideoTitle).slice(0, 200) } : { yt: yt.youtubeVideoId });
    }
  });
  const list = [];
  (groupRows || []).forEach(function (r) {
    const k = groupKey(r), g = r.assetGroup || {};
    if (!k || list.some(function (x) { return x.id === k; })) return;
    const p = plat[k] || { spend: 0, results: 0, sales: 0 }, s = store && !gaps[k] ? (store[k] || { results: 0, sales: 0 }) : null;
    const c = content[k] || { headlines: [], descriptions: [], images: [], logos: [], videos: [] };
    list.push({
      id: k, name: String(g.name || '').slice(0, 200), status: g.status || null, primaryStatus: g.primaryStatus || null, strength: g.adStrength || null,
      url: httpsUrl(Array.isArray(g.finalUrls) ? g.finalUrls[0] : null),
      spend: p.spend,
      // «الأقرب للمتجر» في يوم الطلب، ورقم المنصة في يوم دخول العميل — أساسين مختلفين فمن غير حد أعلى (١٨ ديسمبر ٢٠٢٦، زي الكارت).
      // المجموعة من غيره = رقم المنصة
      raw: s ? s.results : p.results, sales: s ? s.sales : p.sales, platRaw: p.results, platSales: p.sales, compared: !!s,
      headlines: c.headlines.slice(0, 15), descriptions: c.descriptions.slice(0, 5), images: c.images.slice(0, 20), logos: c.logos.slice(0, 5), videos: c.videos.slice(0, 5)
    });
  });
  // الأعداد الصحيحة على مستوى الحملة (كسور Google)، والمجموعات الأعلى صرفاً الأول. المجموعة اللي رقمها عندنا مش أكبر من رقم المنصة بكسوره
  // ميطلعلهاش بالتقريب أكبر منه (من غير الحد كان ممكن ٢٫٦ قصاد ٢٫٨ يطلعوا ٣ قصاد ٢)
  const wholePlat = wholeSplit(list.map(function (g) { return g.platRaw; }));
  const whole = wholeSplit(list.map(function (g) { return g.raw; }), list.map(function (g, i) { return g.raw <= g.platRaw + 1e-9 ? wholePlat[i] : Infinity; }));
  list.forEach(function (g, i) { g.results = whole[i]; g.platResults = wholePlat[i]; delete g.raw; delete g.platRaw; });
  return list.sort(function (a, b) { return b.spend - a.spend || (a.status === 'ENABLED' ? -1 : 0) - (b.status === 'ENABLED' ? -1 : 0); });
}

// منتجات الحملة (أو مجموعة التسوّق) في الفترة: الأعلى صرفاً، بصورته واسمه وسعره وصرفه وطلباته ومبيعاته. أرقام المنتج بتعريف Google نفسه (وثائق
// shopping_performance_view v24: مفيهوش مدة التحويل، فـ«الأقرب للمتجر» مش ممكن على مستوى المنتج)
export const PRODUCTS_MAX = 12;
export function productsQuery(campId, adGroupId, since, until) {
  return 'SELECT shopping_product.item_id, shopping_product.title, shopping_product.product_image_uri, shopping_product.price_micros, shopping_product.currency_code, ' +
    'metrics.cost_micros, metrics.clicks, metrics.impressions, metrics.conversions, metrics.conversions_value FROM shopping_product WHERE campaign.id = ' + campId +
    (adGroupId ? ' AND ad_group.id = ' + adGroupId : '') + " AND segments.date BETWEEN '" + since + "' AND '" + until + "' AND metrics.impressions > 0" +
    ' ORDER BY metrics.cost_micros DESC LIMIT ' + PRODUCTS_MAX;
}
export function productBuysQuery(campId, adGroupId, since, until) {
  return 'SELECT segments.product_item_id, ' + BUY_METRICS + ' FROM shopping_performance_view WHERE campaign.id = ' + campId +
    (adGroupId ? ' AND ad_group.id = ' + adGroupId : '') + " AND segments.date BETWEEN '" + since + "' AND '" + until + "'" + PURCHASE_ONLY;
}
export function productsDetail(rows, buys, kind) {
  const buy = Array.isArray(buys), bought = {};
  if (buy) buys.filter(isPurchase).forEach(function (r) {
    const k = itemKey(r.segments && r.segments.productItemId), n = buyNumbers(r, kind);
    if (!k) return;
    const e = bought[k] = bought[k] || { results: 0, sales: 0 };
    e.results += n.conversions; e.sales += n.conversionsValue;
  });
  const seen = {};
  return (rows || []).map(function (r) {
    const p = r.shoppingProduct || {}, m = r.metrics || {}, k = itemKey(p.itemId);
    if (!k || seen[k]) return null;
    seen[k] = true;
    const b = buy ? (bought[k] || { results: 0, sales: 0 }) : { results: num(m.conversions), sales: num(m.conversionsValue) };
    const price = num(p.priceMicros) / 1e6, cur = /^[A-Z]{3}$/.test(String(p.currencyCode || '')) ? p.currencyCode : null;
    return {
      id: String(p.itemId).slice(0, 100), title: String(p.title || '').slice(0, 200), img: httpsUrl(p.productImageUri),
      price: price > 0 ? price : null, currency: cur, spend: num(m.costMicros) / 1e6, clicks: num(m.clicks), results: Math.round(b.results), sales: b.sales
    };
  }).filter(Boolean);
}

// ---------- سجل التعديلات (change_event) للوحة «ما حققته مع الأداة» — Google دخل اللوحة ٢٦ نوفمبر ٢٠٢٦ ----------
// وثائق v24: آخر ٣٠ يوم بس، وLIMIT لحد ١٠٬٠٠٠، والتعديل ممكن يتأخر ٣ دقايق؛ ومفيش فيه مجموعات مواد عرض Performance Max (ASSET_GROUP
// مش من أنواعه) — فحملة PMax بيتشاف عليها تعديل الحملة نفسها وميزانيتها بس. كل تعديل بيتحوّل لنفس شكل Meta وSnapchat (ui.js valueActions):
// { kind: pause|budget|targeting|creative|bid, level: ad|adset|campaign, id, time (ISO بفرق التوقيت), from?, to? }
export const CHANGE_LIMIT = 10000;
const STOPPED = { PAUSED: 1, REMOVED: 1 };
const BID_PATH = /bidding|targetroas|targetcpa|maximize|manualcpc|manualcpm|manualcpv|targetspend|targetimpressionshare|percentcpc|commission|cpcbid|cpmbid|cpvbid|bidmicros/i;
const TARGET_PATH = /geotargettypesetting|networksettings|targetingsetting|audiencesetting/i;
// رقم من مسار المورد: customers/1/adGroupAds/22~33 → المجموعة ٢٢ والإعلان ٣٣
function idsOf(name) {
  const m = /\/(campaigns|adGroups|ads|adGroupAds|campaignBudgets|adGroupCriteria|campaignCriteria|adGroupBidModifiers|campaignAssets|adGroupAssets)\/(\d+)(?:~(\d+))?/.exec(String(name || ''));
  return m ? { type: m[1], a: m[2], b: m[3] || null } : null;
}
function lastId(name) { const m = /\/(\d+)$/.exec(String(name || '')); return m ? m[1] : null; }
// المسارات اللي اتغيّرت (FieldMask في JSON = نص مفصول بفاصلة، أو { paths: [...] })
function pathsOf(mask) {
  const list = typeof mask === 'string' ? mask.split(',') : (mask && Array.isArray(mask.paths) ? mask.paths : []);
  return list.map(function (p) { return String(p).replace(/_/g, '').toLowerCase(); });
}
// وقت التعديل بتوقيت الحساب («2026-11-25 14:32:11.123456») → ISO بفرق توقيت الحساب في اليوم ده
function changeTime(s, offsetOf) {
  const m = /^(\d{4}-\d{2}-\d{2})[ T](\d{2}:\d{2}:\d{2})/.exec(String(s || ''));
  return m ? m[1] + 'T' + m[2] + offsetOf(m[1]) : null;
}
// صف change_event واحد → تعديلات (ممكن صفر). offsetOf(date) = فرق توقيت الحساب («+03:00»)
export function changeActions(row, offsetOf) {
  const ev = (row && row.changeEvent) || {};
  const time = changeTime(ev.changeDateTime, offsetOf);
  if (!time) return [];
  const type = ev.changeResourceType, op = ev.resourceChangeOperation, paths = pathsOf(ev.changedFields);
  const oldR = ev.oldResource || {}, newR = ev.newResource || {}, own = idsOf(ev.changeResourceName);
  const camp = lastId(ev.campaign), group = lastId(ev.adGroup);
  const has = function (re) { return paths.some(function (p) { return re.test(p); }); };
  const stopped = function (res) { return op === 'REMOVE' || (paths.indexOf('status') > -1 && !!STOPPED[res && res.status]); };
  const out = [];
  const add = function (kind, level, id, extra) { if (id) out.push(Object.assign({ kind: kind, level: level, id: String(id), time: time }, extra || {})); };
  if (type === 'CAMPAIGN') {
    const id = (own && own.a) || camp;
    if (stopped(newR.campaign)) add('pause', 'campaign', id);
    else if (op === 'UPDATE') {
      if (has(BID_PATH)) add('bid', 'campaign', id);
      if (has(TARGET_PATH)) add('targeting', 'campaign', id);
    }
  } else if (type === 'CAMPAIGN_BUDGET') {
    // خفض الميزانية ٢٠٪ أو أكتر بس (زي Meta وSnapchat). الميزانية المشتركة من غير حملة منسوبة مبنعرفش تخص مين
    const from = Number(oldR.campaignBudget && oldR.campaignBudget.amountMicros) / 1e6, to = Number(newR.campaignBudget && newR.campaignBudget.amountMicros) / 1e6;
    if (op === 'UPDATE' && camp && from > 0 && to > 0 && to <= from * 0.8) add('budget', 'campaign', camp, { from: from, to: to });
  } else if (type === 'AD_GROUP') {
    const id = (own && own.a) || group;
    if (stopped(newR.adGroup)) add('pause', 'adset', id);
    else if (op === 'UPDATE' && has(BID_PATH)) add('bid', 'adset', id);
  } else if (type === 'AD_GROUP_AD') {
    if (stopped(newR.adGroupAd)) add('pause', 'ad', own && own.b);
    else if (op === 'CREATE') add('creative', 'adset', (own && own.a) || group);
  } else if (type === 'AD') {
    if (op === 'UPDATE') add('creative', 'ad', own && own.a);
  } else if (type === 'AD_GROUP_CRITERION') add('targeting', 'adset', (own && own.a) || group);
  else if (type === 'CAMPAIGN_CRITERION') add('targeting', 'campaign', (own && own.a) || camp);
  else if (type === 'AD_GROUP_BID_MODIFIER') add('bid', 'adset', (own && own.a) || group);
  else if (type === 'AD_GROUP_ASSET') add('creative', 'adset', (own && own.a) || group);
  else if (type === 'CAMPAIGN_ASSET') add('creative', 'campaign', (own && own.a) || camp);
  return out;
}

// رسالة الخطأ الحقيقية من Google بدل ما تتخبّى ورا "مفيش بيانات"
function firstDetail(data) {
  const e = Array.isArray(data) ? (data[0] && data[0].error) : (data && data.error);
  const detail = e && e.details && e.details[0] && e.details[0].errors && e.details[0].errors[0];
  return { e: e, detail: detail };
}
export function googleErrorMessage(data, status) {
  const f = firstDetail(data);
  if (!f.e) return 'HTTP ' + status;
  if (f.detail && f.detail.message) return f.detail.message;
  return f.e.message || ('HTTP ' + status);
}
// كود الخطأ نفسه (زي CUSTOMER_NOT_ENABLED) — عشان نفرّق "حساب مقفول" عن عطل حقيقي
// errorCode بيجي كده: { "authorizationError": "CUSTOMER_NOT_ENABLED" }
export function googleErrorCode(data) {
  const f = firstDetail(data);
  const code = f.detail && f.detail.errorCode;
  if (!code || typeof code !== 'object') return null;
  const key = Object.keys(code)[0];
  return key ? String(code[key]) : null;
}

// أرقام حسابات Google أرقام بس — بننضّفها من أي حاجة تانية عشان محدش يقدر يحقن مسار في الرابط
// أو سطر جديد في الهيدر عن طريق قيمة ملغومة
export function cleanCustomerId(id) {
  const clean = String(id == null ? '' : id).replace(/\D/g, '');
  return clean || null;
}

export function googleHeaders(developerToken, accessToken, loginCustomerId) {
  const headers = {
    'Content-Type': 'application/json',
    'Authorization': 'Bearer ' + accessToken
  };
  // اختياري من سبتمبر ٢٠٢٦ (Google بقت بتتجاهله) — بيتبعت بس لو متضبط
  if (developerToken) headers['developer-token'] = developerToken;
  const login = cleanCustomerId(loginCustomerId);
  if (login) headers['login-customer-id'] = login;
  return headers;
}

// مفتاح الإعلان عندنا: رقم المجموعة الإعلانية + رقم الإعلان (نفس الإعلان ممكن يتكرر في أكتر من مجموعة)
export function adKey(row) {
  const g = row && row.adGroup && row.adGroup.id;
  const a = row && row.adGroupAd && row.adGroupAd.ad && row.adGroupAd.ad.id;
  return g && a ? String(g) + '-' + String(a) : null;
}
// إعلانات صرفت في الفترة ومش موجودة في قائمة الإعلانات — غالباً اتحذفت (REMOVED) بعد ما صرفت.
// من غيرها صرفها كان بيختفي من الأرقام، فالإجمالي يطلع أقل من لوحة Google. storeLists = صفوف «الأقرب للمتجر» (بعد buyRows لو الطلب شراء):
// الإعلان المحذوف اللي ليه طلب في الفترة من غير صرف فيها (عميل دخل منه قبلها واشترى جواها — يوم الطلب، ١٨ ديسمبر ٢٠٢٦) بيتجاب برضه،
// وإلا طلبه كان هيختفي من مجموع الحساب
export function missingSpendKeys(adRows, metricLists, storeLists) {
  const have = new Set((adRows || []).map(adKey));
  const keys = new Set(), adIds = new Set();
  const add = function (row) {
    const k = adKey(row);
    if (!k || have.has(k)) return;
    keys.add(k);
    adIds.add(String(row.adGroupAd.ad.id).replace(/\D/g, ''));
  };
  (metricLists || []).forEach(function (rows) {
    (rows || []).forEach(function (row) { if (Number((row.metrics && row.metrics.costMicros) || 0) > 0) add(row); });
  });
  (storeLists || []).forEach(function (rows) {
    (rows || []).forEach(function (row) { if (storeRow(row) && convOf(row) > 0) add(row); });
  });
  return { keys: Array.from(keys), adIds: Array.from(adIds).filter(Boolean) };
}

// بيشغّل استعلام GAQL عن طريق searchStream وبيرجّع كل الصفوف في مصفوفة واحدة
export async function gaql(opts, query) {
  const customerId = cleanCustomerId(opts.customerId);
  if (!customerId) {
    const bad = new Error('رقم حساب Google Ads غير صالح.');
    bad.status = 400;
    throw bad;
  }
  const response = await fetch(GOOGLE_ADS_API + '/customers/' + customerId + '/googleAds:searchStream', {
    method: 'POST',
    headers: googleHeaders(opts.developerToken, opts.accessToken, opts.loginCustomerId),
    body: JSON.stringify({ query: query })
  });
  const data = await response.json().catch(function () { return null; });
  if (!response.ok) {
    const err = new Error(googleErrorMessage(data, response.status));
    err.status = response.status;
    err.code = googleErrorCode(data);
    throw err;
  }
  // رد ناجح بس مش مقروء، أو فيه خطأ في نص البث (searchStream بيبعت أجزاء — الجزء اللي فيه error معناه إن الباقي مجاش): الصفوف ناقصة،
  // وأرقام ناقصة من غير ما حد يعرف أسوأ من خطأ واضح (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦، ١٣٤). الاستعلامات الاختيارية بتمسك الخطأ لوحدها
  const chunks = Array.isArray(data) ? data : [data];
  const broken = data === null ? { error: { message: 'HTTP ' + response.status } } : chunks.filter(function (c) { return c && c.error; })[0];
  if (broken) {
    const err = new Error(googleErrorMessage([broken], 502));
    err.status = 502;
    // من غير رمز من Google = رسالة الأداة العامة («خطأ غير متوقع» — core.js SERVER_ERROR_KEYS) بدل «HTTP 200»
    err.code = googleErrorCode([broken]) || 'SERVER';
    throw err;
  }
  let rows = [];
  chunks.forEach(function (chunk) {
    if (chunk && chunk.results) rows = rows.concat(chunk.results);
  });
  return rows;
}
