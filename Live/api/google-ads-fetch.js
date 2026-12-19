// المسار: https://adscenter.online/api/google-ads-fetch (بيشتغل جوه cloudflare/worker.js)
// GOOGLE_ADS_DEVELOPER_TOKEN اختياري: من ٩ سبتمبر ٢٠٢٦ Google بتحدد الصلاحية من مشروع Google Cloud
// اللي طلع منه مفتاح الدخول، والـ developer token لو اتبعت بيتجاهل (بنسيبه لو موجود للتوافق)

import { gaql, adKey, missingSpendKeys, STORE_SEGMENTS, storeRow, storeGaps, AD_TEXT_FIELDS, adText, changeActions, CHANGE_LIMIT,
  OD_METRICS, OD_BUY_METRICS, orderDayRows, orderDayRef, dropOrderDay, gaqlOd, errText, viewsQuery, viewHeavy,
  PURCHASE_ONLY, PURCHASE_ACTION_QUERY, orderKindOf, buyQuery, purchaseKind, withPurchases, buyRows, adDayKey, campKey, campDayKey,
  AD_MEDIA_FIELDS, ASSETS_QUERY, ASSET_BATCH, adAssetRefs, assetMedia, cardImageIds, adThumb, PMAX_GROUPS_QUERY, PMAX_MEDIA_QUERY, pmaxCampMedia,
  shopTopQuery, shopImagesQuery, topProducts, adCopy, adDetailQuery, adMediaList, groupsQuery, groupAssetsQuery, groupCostQuery, groupStoreQuery,
  assetGroupsDetail, productsQuery, productBuysQuery, productsDetail } from './_google.js';
import { last7DaysRange, resolvePeriod, isDateKey, daysBetweenKeys, todayKeyInTz, shiftDateKey, tzOffsetString } from './_dates.js';
import { guardRequest } from './_cors.js';
import { verifyGoogleToken, sendVerifyFailure } from './_verify.js';
import { text, shaped, periodOf, TOKEN_MAX, badRequest } from './_input.js';

// أرقام حسابات Google: أرقام بس (وممكن بشرطات 123-456-7890)
const CUSTOMER_ID = /^[\d-]{1,32}$/;

export default async function handler(req, res) {
  if (!guardRequest(req, res)) return;

  const developerToken = process.env.GOOGLE_ADS_DEVELOPER_TOKEN || null;

  const body = req.body || {};
  const accessToken = text(body.accessToken, TOKEN_MAX);
  const customerId = shaped(body.customerId, CUSTOMER_ID);
  if (!accessToken || !customerId) { badRequest(res, 'الحقلان accessToken وcustomerId مطلوبان في جسم الطلب.'); return; }
  const loginCustomerId = shaped(body.loginCustomerId, CUSTOMER_ID);
  const timeZone = text(body.timeZone, 64), clientTz = text(body.clientTz, 64);
  const period = periodOf(body.period);

  // التوكن لازم يكون صادر لتطبيقنا — من غير كده أي حد يستهلك حصة تطبيقنا
  const verified = await verifyGoogleToken(accessToken);
  if (!verified.ok) { sendVerifyFailure(res, verified); return; }

  const range = last7DaysRange(timeZone || clientTz);
  // الفترة اللي المستخدم اختارها للأرقام (الصرف والنتائج) — التنبيهات بتفضل على آخر ٧ أيام دايماً
  const periodRange = resolvePeriod(period, timeZone || clientTz);
  const opts = { developerToken, accessToken, customerId, loginCustomerId };

  // لوحة «ما حققته مع الأداة» (Google دخلها ٢٦ نوفمبر ٢٠٢٦): سجل التعديلات وأرقام إعلانات محددة يوم بيوم — طلب صغير لكل واحد من غير
  // استعلامات الإعلانات الكبيرة تحت
  if (body.action === 'changes') { await sendChanges(res, opts, timeZone || clientTz, body.since); return; }
  if (body.action === 'daily') { await sendDaily(res, opts, body); return; }
  // صور الكروت (بعد ما الكروت تظهر — زي صور Snapchat) والتفاصيل لما كارت يتفتح (١٣ ديسمبر ٢٠٢٦)
  if (body.action === 'media') { await sendMedia(res, opts, timeZone || clientTz); return; }
  if (body.action === 'details') { await sendDetails(res, opts, body); return; }

  // استعلامين منفصلين عن قصد:
  // 1) كل الإعلانات (غير المحذوفة) بحالتها — من غير segments.date، لأن أي استعلام فيه تاريخ
  //    بيرجّع بس الإعلانات اللي ليها نشاط، فالإعلان المتوقف اللي مصرفش حاجة كان بيختفي خالص
  // 2) المقاييس اليومية لآخر 7 أيام شاملة النهارده بتوقيت الحساب
  // ملاحظة: metrics.cost_micros بالمايكرو — لازم تُقسم على 1,000,000 عشان توصل للقيمة الفعلية بالعملة
  // primary_status: حالة التشغيل الفعلية زي عمود Status في Google Ads — بتكشف إعلان/حملة
  // حالتها ENABLED بس مش شغّالة فعلاً (مدة الحملة خلصت، لسه مبدأتش، أو غير مؤهلة بسبب الدفع/السياسات)
  const statusFields = `
      ad_group_ad.primary_status,
      ad_group_ad.primary_status_reasons,
      ad_group.primary_status,
      campaign.primary_status,`;
  const ACTIVE_ONLY = `ad_group_ad.status != 'REMOVED'
      AND ad_group.status != 'REMOVED'
      AND campaign.status != 'REMOVED'`;
  const adsQuery = (withPrimaryStatus, where) => `
    SELECT${withPrimaryStatus ? statusFields : ''}
      ad_group_ad.ad.id,
      ad_group_ad.ad.name,
      ad_group_ad.ad.type,
      ad_group_ad.ad.final_urls,
      ad_group_ad.status,
      ad_group_ad.policy_summary.approval_status,
      ad_group_ad.ad.responsive_search_ad.headlines,
      ad_group_ad.ad.responsive_search_ad.descriptions,
      ad_group_ad.ad.expanded_text_ad.headline_part1,
      ad_group_ad.ad.expanded_text_ad.description,
      ad_group_ad.ad.image_ad.image_url,
      ad_group.id,
      ad_group.name,
      ad_group.status,
      campaign.id,
      campaign.name,
      campaign.status
    FROM ad_group_ad
    WHERE ${where}
  `;
  // لو الحساب/الإصدار رفض حقول primary_status، بنرجع للاستعلام العادي بدل ما الإعلانات متحمّلش
  const adsWhere = (where) => gaql(opts, adsQuery(true, where)).catch(function () { return gaql(opts, adsQuery(false, where)); });
  // أرقام المنصة ومعاها تحويلات يوم الطلب (OD_METRICS): أساس مقارنة «الأقرب للمتجر» لنفس المفاتيح (_google.js orderDayRef). بتتشال من الرد
  // (dropOrderDay). الاستعلامات اللي فيها أعمدة يوم الطلب بتتطلب بـ gaqlOd: لو Google رفضها، أرقام المنصة بتيجي ومفيش مقارنة (od.off)
  const od = { off: false };
  const metricsQuery = `
    SELECT
      ad_group.id,
      ad_group_ad.ad.id,
      segments.date,
      metrics.cost_micros,
      metrics.clicks,
      metrics.conversions,
      metrics.conversions_value,
      ${OD_METRICS}
    FROM ad_group_ad
    WHERE segments.date BETWEEN '${range.since}' AND '${range.until}'
  `;

  // حملات Performance Max مفيهاش مجموعات إعلانية ولا إعلانات (ad_group_ad) — Google بتوزّع ميزانيتها
  // على كل أماكن الظهور ومبترجّعش أرقام كل إعلان لوحده. من غير الاستعلام ده صرفها كان بيختفي خالص
  // من الأداة، فالإجمالي بيطلع أقل من لوحة Google. بنجيبها على مستوى الحملة (صف لكل حملة × يوم)،
  // ومعاها اسمها وحالتها — فحملة PMax بتظهر لو صرفت في آخر ٧ أيام أو في الفترة المختارة (أو جالها طلب فيها في يومه — withOd).
  // withOd = معاها تحويلات يوم الطلب (أساس مقارنة الأسبوع ومجموع الفترة — أيام الفترة بتقارن بمفاتيح مجموعها)
  const pmaxQuery = (withPrimaryStatus, since, until, daily, withOd) => `
    SELECT
      campaign.id,
      campaign.name,
      campaign.status,${withPrimaryStatus ? `
      campaign.primary_status,
      campaign.primary_status_reasons,` : ''}${daily ? `
      segments.date,` : ''}
      metrics.cost_micros,
      metrics.conversions,
      metrics.conversions_value${withOd ? `,
      ${OD_METRICS}` : ''}
    FROM campaign
    WHERE campaign.advertising_channel_type = 'PERFORMANCE_MAX'
      AND segments.date BETWEEN '${since}' AND '${until}'
  `;
  const pmaxRows = (since, until, daily, withOd) => gaqlOd(opts, pmaxQuery(true, since, until, daily, withOd), od)
    .catch(function () { return gaqlOd(opts, pmaxQuery(false, since, until, daily, withOd), od); });

  // «الأقرب للمتجر» جنب أرقام المنصة (_google.js): استعلامات تحويلات بس، للإعلانات ولحملات PMax، لآخر ٧ أيام
  // وللفترة المختارة. فشلها = null، والأداة بتعرض رقم المنصة زي الأول من غير مقارنة.
  // من غير فلتر المدة في WHERE (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦): الصفوف كلها بتيجي، وstoreRow بيفلترها هنا (onlyStore)،
  // وstoreGaps بيقارنها بإجمالي يوم الطلب لنفس المفتاح (orderDayRef) — المفتاح اللي Google مصنّفش تحويلاته بيرجع في storeUncovered،
  // وكمان إعلانات وحملات الحملة اللي طلباتها من غير نقرة فوق الحد (viewsOf تحت — _google.js viewHeavy)، كل واحد بالمدى بتاعه (on).
  // buy = الطلب شراء (الملاحظة ١٣٣): فئة الشراء بس، بمقاييس الأساسي و«كل التحويلات» (buyRows بيختار منهم حسب نوع الحساب).
  // المقاييس في يوم الطلب (١٨ ديسمبر ٢٠٢٦ — _google.js orderDayRows بيرجّعها بأسماء المقاييس العادية)
  const storeQuery = (from, select, since, until, daily, where, buy) => `
    SELECT ${select},${daily ? ' segments.date,' : ''} ${STORE_SEGMENTS}, ${buy ? OD_BUY_METRICS : OD_METRICS}
    FROM ${from}
    WHERE segments.date BETWEEN '${since}' AND '${until}'${buy ? PURCHASE_ONLY : ''}${where || ''}
  `;
  // أول خطأ من استعلامات «الأقرب للمتجر» (storeError في الرد — _google.js errText)
  const storeWhy = { msg: null };
  const segRows = (query) => gaql(opts, query).then(orderDayRows).catch(function (err) { if (!storeWhy.msg) storeWhy.msg = errText(err); return null; });
  // الطلبات من غير نقرة لكل حملة في يوم الدخول (_google.js viewsQuery): فشله = من غير «الأقرب للمتجر» خالص (مش متأكدين إن الرقم من نقرات)
  const viewsOf = (since, until) => gaql(opts, viewsQuery(since, until)).catch(function (err) { if (!storeWhy.views) storeWhy.views = errText(err); return null; });
  const onlyStore = (rows) => Array.isArray(rows) ? rows.filter(storeRow) : null;
  const PMAX_ONLY = " AND campaign.advertising_channel_type = 'PERFORMANCE_MAX'";
  const campOf = (row) => row && row.campaign && row.campaign.id;
  // نص الإعلانات اللي مش بحث (_google.js adText): استعلام لوحده عشان أي حقل يترفض ميوقفش الإعلانات — فشله = الاسم الاحتياطي زي الأول
  const textsQuery = 'SELECT ad_group.id, ad_group_ad.ad.id, ' + AD_TEXT_FIELDS.join(', ') + ' FROM ad_group_ad WHERE ' + ACTIVE_ONLY;
  const ADS_KEY = 'ad_group.id, ad_group_ad.ad.id';
  // الطلب = الشراء زي ملخص المتجر (الملاحظة ١٣٣ — _google.js purchaseKind). orders من الأداة (مقارنة الفترة) = نفس تعريف كروتها، ومن غيره
  // السيرفر بيحدد. استعلام شراء فشل بيرجع خطأه بدل ما يوقف الباقي — اللي لازم منهم بيوقف الطلب تحت
  const asked = orderKindOf(body.orders), wantBuy = asked !== 'conversion';
  const buyRowsOf = (query) => gaqlOd(opts, query, od).catch(function (err) { return { failed: err }; });

  try {
    const custom = !periodRange.isDefault;
    // مجاميع الفترة المختارة: صف واحد لكل إعلان (من غير تقسيم بالأيام). آخر ٧ أيام مش محتاجة طلب إضافي
    const periodQuery = `
      SELECT ad_group.id, ad_group_ad.ad.id, metrics.cost_micros, metrics.conversions, metrics.conversions_value, ${OD_METRICS}
      FROM ad_group_ad
      WHERE segments.date BETWEEN '${periodRange.since}' AND '${periodRange.until}'
    `;
    const periodRows = custom ? gaqlOd(opts, periodQuery, od).catch(function () { return null; }) : Promise.resolve(null);
    // الفترة يوم بيوم لكل إعلان (٣ نوفمبر ٢٠٢٦ — تقييم الإعلان على الفترة نفسها، js/google.js pd)، و«الأقرب للمتجر» بنفس الأيام.
    // المجموع فوق بيفضل زي ما هو للكروت (Google بيرجّع كسور طلبات، وتقسيمها على الأيام والإعلانات بيتعمل في الأداة)
    const periodDailyQuery = `
      SELECT ad_group.id, ad_group_ad.ad.id, segments.date, metrics.cost_micros, metrics.conversions, metrics.conversions_value
      FROM ad_group_ad
      WHERE segments.date BETWEEN '${periodRange.since}' AND '${periodRange.until}'
    `;
    const periodDaily = custom ? gaql(opts, periodDailyQuery).catch(function () { return null; }) : Promise.resolve(null);
    // فشل استعلامات PMax مش بيوقف تحميل الإعلانات — بيرجع كملاحظة في الواجهة
    const pmaxDaily = pmaxRows(range.since, range.until, true, true).catch(function (err) { return { error: String(err && err.message ? err.message : err) }; });
    const pmaxPeriod = custom ? pmaxRows(periodRange.since, periodRange.until, false, true).catch(function () { return null; }) : Promise.resolve(null);
    // PMax يوم بيوم للفترة كمان (٣ نوفمبر ٢٠٢٦ — نفس سبب الإعلانات فوق: حكم الحملة على أيام الفترة نفسها)
    const pmaxPeriodDaily = custom ? pmaxRows(periodRange.since, periodRange.until, true, false).catch(function () { return null; }) : Promise.resolve(null);

    // «الأقرب للمتجر» (st): الإعلانات وPMax للأسبوع، والفترة مجموع ويوم بيوم. لو الطلب شراء أو لسه مش معروف بتتطلب بالشراء (أغلب حسابات
    // المتاجر) جنب الباقي، والحساب اللي يطلع مفيهوش شراء بتتطلبله تاني زي الأول تحت
    const storeAll = (buy) => Promise.all([
      segRows(storeQuery('ad_group_ad', ADS_KEY, range.since, range.until, true, '', buy)),
      custom ? segRows(storeQuery('ad_group_ad', ADS_KEY, periodRange.since, periodRange.until, false, '', buy)) : null,
      segRows(storeQuery('campaign', 'campaign.id', range.since, range.until, true, PMAX_ONLY, buy)),
      custom ? segRows(storeQuery('campaign', 'campaign.id', periodRange.since, periodRange.until, false, PMAX_ONLY, buy)) : null,
      custom ? segRows(storeQuery('campaign', 'campaign.id', periodRange.since, periodRange.until, true, PMAX_ONLY, buy)) : null,
      custom ? segRows(storeQuery('ad_group_ad', ADS_KEY, periodRange.since, periodRange.until, true, '', buy)) : null
    ]);
    // الشراء يوم بيوم لنفس مفاتيح التكلفة: الإعلانات وPMax للأسبوع وللفترة (مجاميع الفترة من أيامها)
    const buys = wantBuy ? Promise.all([
      buyRowsOf(buyQuery('ad_group_ad', ADS_KEY, range.since, range.until)),
      custom ? buyRowsOf(buyQuery('ad_group_ad', ADS_KEY, periodRange.since, periodRange.until)) : null,
      buyRowsOf(buyQuery('campaign', 'campaign.id', range.since, range.until, PMAX_ONLY)),
      custom ? buyRowsOf(buyQuery('campaign', 'campaign.id', periodRange.since, periodRange.until, PMAX_ONLY)) : null
    ]) : Promise.resolve(null);
    // فيه إجراء شراء مفعّل؟ فشله = null (النوع من صفوف الشراء)
    const action = asked ? Promise.resolve(null) : gaql(opts, PURCHASE_ACTION_QUERY).then(function (rows) { return rows.length > 0; }, function () { return null; });
    const texts = gaql(opts, textsQuery).catch(function () { return null; });
    const views = Promise.all([viewsOf(range.since, range.until), custom ? viewsOf(periodRange.since, periodRange.until) : null]);

    const results = await Promise.all([adsWhere(ACTIVE_ONLY), gaqlOd(opts, metricsQuery, od), periodRows, pmaxDaily, pmaxPeriod, storeAll(wantBuy), periodDaily, action, pmaxPeriodDaily, texts, buys,
      views]);
    let ads = results[0], metrics = results[1], periodTotals = results[2], pmax = results[3], pmaxTotals = results[4], st = results[5];
    let pDaily = results[6], pmaxPDaily = results[8];
    const b = results[10];

    // نوع الطلب: من الأداة، وإلا من إجراء الشراء وصفوفه. شراء الأسبوع للإعلانات فشل = منقدرش نعدّ الطلبات، فالطلب كله بيفشل زي التكلفة (أوضح
    // من «تحويلات» في مكان «طلبات» من غير ما حد يعرف) — إلا لو ثابت إن مفيش إجراء شراء أصلاً: الحساب على «التحويل» زي الأول
    let kind = asked;
    if (wantBuy && !Array.isArray(b[0])) {
      if (asked || results[7] !== false) throw b[0].failed;
      kind = 'conversion';
    }
    if (!kind) kind = purchaseKind(results[7], b);
    if (kind !== 'conversion') {
      metrics = withPurchases(metrics, b[0], adDayKey, kind, true);
      // شراء الفترة فشل: الفترة كلها كأنها فشلت (ملاحظة «تعذّر تحميل الفترة» زي الأول) — مش «تحويلات» جوه كروت بالطلبات
      if (custom && Array.isArray(b[1])) { pDaily = withPurchases(pDaily, b[1], adDayKey, kind, true); periodTotals = withPurchases(periodTotals, b[1], adKey, kind, false); }
      else if (custom) { pDaily = null; periodTotals = null; }
      if (Array.isArray(b[2])) pmax = withPurchases(pmax, b[2], campDayKey, kind, true);
      else if (Array.isArray(pmax)) pmax = { error: String(b[2].failed && b[2].failed.message ? b[2].failed.message : b[2].failed) };
      if (custom && Array.isArray(b[3])) { pmaxPDaily = withPurchases(pmaxPDaily, b[3], campDayKey, kind, true); pmaxTotals = withPurchases(pmaxTotals, b[3], campKey, kind, false); }
      else if (custom) { pmaxPDaily = null; pmaxTotals = null; }
      st = st.map(function (rows) { return buyRows(rows, kind); });
    } else if (wantBuy) st = await storeAll(false);
    // Google رفض أعمدة يوم الطلب في استعلام من أرقام المنصة (gaqlOd): مفيش أساس نقارن بيه — أرقام المنصة من غير «الأقرب للمتجر»، زي فشل استعلامه.
    // ونفس الكلام لو فحص الطلبات من غير نقرة فشل في الأسبوع أو في الفترة
    const vw = results[11];
    const viewsOk = Array.isArray(vw[0]) && (!custom || Array.isArray(vw[1]));
    if (od.off || !viewsOk) st = st.map(function () { return null; });

    // إعلانات اتحذفت بعد ما صرفت في الفترة (أو جالها طلب فيها في يومه): بنجيبها برقمها (حتى لو محذوفة) عشان صرفها وطلبها يتحسبوا.
    // دفعات ٥٠٠ رقم في الاستعلام. فشلها مش بيوقف التحميل
    const missing = missingSpendKeys(ads, [metrics, periodTotals], [st[0], Array.isArray(periodTotals) ? st[1] : null]);
    if (missing.adIds.length) {
      const wanted = new Set(missing.keys);
      for (let i = 0; i < missing.adIds.length; i += 500) {
        const chunk = missing.adIds.slice(i, i + 500);
        const extra = await adsWhere('ad_group_ad.ad.id IN (' + chunk.join(', ') + ')').catch(function () { return []; });
        ads = ads.concat(extra.filter(function (row) { return wanted.has(adKey(row)); }));
      }
    }

    // المفاتيح اللي Google مصنّفش أغلب تحويلاتها (_google.js storeGaps) — كل مدى لوحده: الأسبوع (آخر ٧ أيام: الأيام والتنبيهات) والفترة
    // المختارة. الإعلانات بمفتاح المجموعة-الإعلان، وحملات PMax برقم الحملة (مفيش تداخل: مفتاح الإعلان فيه شرطة). بالطلبات لو الطلب شراء (الجهتين).
    // المصنّف بيتقارن بإجمالي يوم الطلب لنفس المفتاح (orderDayRef: صفوف الشراء لو الطلب شراء، وإلا صفوف التكلفة) — مش برقم المنصة: الفرق بين
    // يوم الدخول ويوم الطلب كان هيبان كأنه تحويلات مش مصنّفة
    const b4 = Array.isArray(b) ? b : [];
    const week = [].concat(
      st[0] ? storeGaps(orderDayRef(metrics, b4[0], kind), st[0], adKey) : [],
      st[2] && Array.isArray(pmax) ? storeGaps(orderDayRef(pmax, b4[2], kind), st[2], campOf) : []
    );
    const inPeriod = [].concat(
      st[1] && Array.isArray(periodTotals) ? storeGaps(orderDayRef(periodTotals, b4[1], kind), st[1], adKey) : [],
      st[3] && Array.isArray(pmaxTotals) ? storeGaps(orderDayRef(pmaxTotals, b4[3], kind), st[3], campOf) : []
    );
    // الحملة اللي طلباتها من غير نقرة (مشاهدة فيديو أو ظهور) فوق الحد في مدى فحصها (_google.js viewHeavy): الحملة نفسها (PMax) وكل إعلاناتها
    // بأرقام المنصة من غير مقارنة في المدى ده بس — views = طلباتها من غير نقرة، of = كل طلباتها في مدى الفحص.
    // قبل كده الفحصين كانوا بيتجمعوا: حملة فترتها فوق الحد كانت بتشيل «الأقرب للمتجر» من آخر ٧ أيام كمان، فتنبيه «آخر ٧ أيام» كان رقمه
    // بيتغيّر مع الفترة المعروضة (PMax حقيقية ١٩ ديسمبر ٢٠٢٦: ٨١ ر.س على «آخر ٧ أيام» و٨٥ ر.س لما الفترة ٥–١١ ديسمبر)
    if (st.some(Array.isArray)) {
      const addHeavy = function (rows, out) {
        const heavy = {};
        (viewHeavy(rows, kind) || []).forEach(function (h) { heavy[h.k] = h; });
        Object.keys(heavy).forEach(function (id) { out.push({ k: id, views: heavy[id].v, of: heavy[id].n }); });
        ads.forEach(function (row) {
          const h = heavy[String(campOf(row))], k = adKey(row);
          if (h && k) out.push({ k: k, views: h.v, of: h.n });
        });
      };
      addHeavy(vw[0], week);
      if (custom) addHeavy(vw[1], inPeriod);
    }
    // كل مفتاح مرة واحدة (أول سبب ليه)، ومعاه on = المدى اللي اتشال منه «الأقرب للمتجر»: week و/أو period (js/google.js googleExtra).
    // الأداة القبلها بتشيل المفتاح من الاتنين — الجانب الآمن لو صفحة قديمة قابلت الخادم ده
    const byKey = {}, storeUncovered = [];
    [[week, 'week'], [inPeriod, 'period']].forEach(function (pair) {
      pair[0].forEach(function (g) {
        let e = byKey[g.k];
        if (!e) { e = byKey[g.k] = Object.assign({}, g, { on: [] }); storeUncovered.push(e); }
        if (e.on.indexOf(pair[1]) < 0) e.on.push(pair[1]);
      });
    });
    const adTexts = {};
    (results[9] || []).forEach(function (row) {
      const k = adKey(row), txt = adText(row.adGroupAd && row.adGroupAd.ad);
      if (k && txt) adTexts[k] = txt.slice(0, 300);
    });
    res.status(200).json({
      // ليه «الأقرب للمتجر» مجاش (od: Google رفض أعمدة يوم الطلب في أرقام المنصة، store: استعلامه نفسه فشل، views: فحص الطلبات من غير نقرة فشل)
      // — أول مفتاح عشان يبان في أي قراءة مختصرة
      storeError: [od.off ? 'od: ' + od.why : '', storeWhy.msg ? 'store: ' + storeWhy.msg : '', storeWhy.views ? 'views: ' + storeWhy.views : '']
        .filter(Boolean).join(' | ') || null,
      ads: ads, metrics: dropOrderDay(metrics), periodMetrics: dropOrderDay(periodTotals),
      pmax: Array.isArray(pmax) ? dropOrderDay(pmax) : null,
      pmaxPeriod: Array.isArray(pmaxTotals) ? dropOrderDay(pmaxTotals) : null,
      pmaxError: pmax && !Array.isArray(pmax) ? pmax.error : null,
      // «الأقرب للمتجر»: الفترة بتيجي بس لو أرقام المنصة للفترة نفسها رجعت (عشان المقارنة تبقى على نفس الأيام)
      storeMetrics: onlyStore(st[0]), storePeriodMetrics: periodTotals ? onlyStore(st[1]) : null,
      storePmax: Array.isArray(pmax) ? onlyStore(st[2]) : null, storePmaxPeriod: Array.isArray(pmaxTotals) ? onlyStore(st[3]) : null,
      periodDaily: Array.isArray(pDaily) ? pDaily : null, storePeriodDaily: Array.isArray(pDaily) ? onlyStore(st[5]) : null,
      pmaxPeriodDaily: Array.isArray(pmaxPDaily) ? pmaxPDaily : null, storePmaxPeriodDaily: Array.isArray(pmaxPDaily) ? onlyStore(st[4]) : null,
      storeUncovered: storeUncovered, adTexts: adTexts,
      // نوع «الطلب» (الملاحظة ١٣٣): الأداة بتسمّي الكروت بيه، وبتبعته تاني مع مقارنة الفترة وأرقام الأيام عشان التعريف ميتغيّرش بينهم
      orders: kind,
      range: range, period: periodRange
    });
  } catch (err) {
    sendError(res, err);
  }
}

// خطأ من Google نفسها (gaql بيحط حالته ورمزه) بيرجع بنصه عشان الأداة تشرحه؛ أي خطأ تاني غير متوقع من غير نصه الداخلي في الرد —
// زي باقي ملفات الخادم (OWASP ASVS 7.4.1، التدقيق الشامل ١١ نوفمبر ٢٠٢٦)
function sendError(res, err) {
  if (err && err.status) res.status(err.status).json({ error: String(err.message || err), code: err.code || null });
  else res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.', code: 'SERVER' });
}

// سجل التعديلات (change_event — _google.js changeActions): من since لحد بكرة بتوقيت الحساب، ومش أقدم من آخر ٣٠ يوم (حد Google نفسها).
// من غير بريد اللي عمل التعديل (change_event.user_email) — اللوحة محتاجة نوع التعديل ووقته بس. complete = false لو الحد اتملا (تعديلات أكتر
// من اللي رجع) — ساعتها الأداة متقولش «لم يتصرّف» على حاجة. sinceAt = اللحظة اللي السجل بيبدأ منها فعلاً (أول since بتوقيت الحساب — Google
// بتقارن change_date_time بتوقيت الحساب): «منتصف ليل UTC» كان بيدّعي ساعات قبل بداية السجل في الحسابات اللي غرب جرينتش (١٢ ديسمبر ٢٠٢٦)
async function sendChanges(res, opts, tz, sinceWanted) {
  const today = todayKeyInTz(tz), floor = shiftDateKey(today, -29);
  const since = isDateKey(sinceWanted) && sinceWanted > floor ? sinceWanted : floor, until = shiftDateKey(today, 1);
  const query = 'SELECT change_event.change_date_time, change_event.change_resource_type, change_event.change_resource_name, ' +
    'change_event.resource_change_operation, change_event.changed_fields, change_event.old_resource, change_event.new_resource, ' +
    'change_event.campaign, change_event.ad_group FROM change_event ' +
    "WHERE change_event.change_date_time >= '" + since + "' AND change_event.change_date_time <= '" + until + "' " +
    'ORDER BY change_event.change_date_time DESC LIMIT ' + CHANGE_LIMIT;
  try {
    const rows = await gaql(opts, query);
    const offsets = {};
    const offsetOf = function (d) { return offsets[d] || (offsets[d] = tzOffsetString(d, tz)); };
    const changes = [].concat.apply([], rows.map(function (row) { return changeActions(row, offsetOf); }));
    res.status(200).json({ changes: changes, since: since, sinceAt: since + 'T00:00:00' + tzOffsetString(since, tz), complete: rows.length < CHANGE_LIMIT });
  } catch (err) { sendError(res, err); }
}

// أرقام إعلانات وحملات PMax محددة يوم بيوم (لمشكلات أيامها برّه أرقام الكارت): adKeys = «المجموعة-الإعلان»، وcampaignIds = حملات PMax.
// ← { daily: { المفتاح: { 'YYYY-MM-DD': { spend, results, sales } } } } — المدى ٩٣ يوم بالكتير، و٥٠٠ مفتاح من كل نوع. orders = نوع الطلب من الكروت.
// ومعاها «الأقرب للمتجر» لنفس المفاتيح والأيام (١٢ ديسمبر ٢٠٢٦ — القراءة اليومية لـ«ما حققته»، runner.ts valueOlderGoogle): store = { المفتاح:
// { اليوم: { results, sales } } } من صفوف التحويلات المقسّمة بالمدة (storeRow — زي استعلامات الكروت فوق)، وgaps = المفاتيح اللي Google مصنّفش
// أغلب تحويلاتها في الأيام دي (storeGaps)، وإعلانات وحملات الحملة اللي طلباتها من غير نقرة فوق الحد (viewHeavy) — رقم المنصة بتاعها من غير
// مقارنة، زي الكارت. فشل الاستعلام أو الفحص = store: null — وأيام الكارت بتفضل على
// أساسها: من غيرها أيام المشكلة الأقدم كانت هتتحسب برقم المنصة وأيامها اللي في الكارت بـ«الأقرب للمتجر»
const AD_KEY = /^\d{1,20}-\d{1,20}$/, CAMP_ID = /^\d{1,20}$/;
async function sendDaily(res, opts, body) {
  const since = body.since, until = body.until;
  const pick = function (list, re) { return Array.isArray(list) ? list.filter(function (x) { return typeof x === 'string' && re.test(x); }).slice(0, 500) : []; };
  const adKeys = pick(body.adKeys, AD_KEY), campIds = pick(body.campaignIds, CAMP_ID);
  if (!isDateKey(since) || !isDateKey(until) || since > until || daysBetweenKeys(since, until) > 92 || (!adKeys.length && !campIds.length)) {
    badRequest(res, 'الفترة أو أرقام الإعلانات غير صالحة.');
    return;
  }
  const between = "segments.date BETWEEN '" + since + "' AND '" + until + "'";
  const adIds = adKeys.map(function (k) { return k.split('-')[1]; }).filter(function (id, i, a) { return a.indexOf(id) === i; });
  const adsIn = ' AND ad_group_ad.ad.id IN (' + adIds.join(', ') + ')', campsIn = ' AND campaign.id IN (' + campIds.join(', ') + ')';
  // الطلب = الشراء لو كروت الحساب كده (orders من الأداة — الملاحظة ١٣٣): الأيام بنفس تعريف الكروت
  const kind = orderKindOf(body.orders), buy = !!kind && kind !== 'conversion';
  // «الأقرب للمتجر» بنفس شكل storeQuery في الكروت (الشراء بس لو الطلب شراء، وفي يوم الطلب — orderDayRows)
  const storeOf = (from, select, where) => gaql(opts, 'SELECT ' + select + ', segments.date, ' + STORE_SEGMENTS + ', ' +
    (buy ? OD_BUY_METRICS : OD_METRICS) + ' FROM ' + from + ' WHERE ' + between + (buy ? PURCHASE_ONLY : '') + where)
    .then(orderDayRows).catch(function () { return null; });
  // أرقام المنصة ومعاها تحويلات يوم الطلب = أساس مقارنة المصنّف (زي الكروت — gaqlOd: رفضها = من غير «الأقرب للمتجر»)
  const od = { off: false };
  try {
    // صفوف الإعلانات معاها رقم حملتها: الإعلان اللي حملته طلباتها من غير نقرة فوق الحد بيبقى فجوة (viewHeavy تحت)
    const AD_SELECT = 'campaign.id, ad_group.id, ad_group_ad.ad.id';
    const parts = await Promise.all([
      adIds.length ? gaqlOd(opts, 'SELECT ' + AD_SELECT + ', segments.date, metrics.cost_micros, metrics.conversions, metrics.conversions_value, ' +
        OD_METRICS + ' FROM ad_group_ad WHERE ' + between + adsIn, od) : [],
      campIds.length ? gaqlOd(opts, 'SELECT campaign.id, segments.date, metrics.cost_micros, metrics.conversions, metrics.conversions_value, ' +
        OD_METRICS + ' FROM campaign WHERE ' + between + campsIn, od) : [],
      buy && adIds.length ? gaqlOd(opts, buyQuery('ad_group_ad', AD_SELECT, since, until, adsIn), od) : [],
      buy && campIds.length ? gaqlOd(opts, buyQuery('campaign', 'campaign.id', since, until, campsIn), od) : [],
      adIds.length ? storeOf('ad_group_ad', AD_SELECT, adsIn) : [],
      campIds.length ? storeOf('campaign', 'campaign.id', campsIn) : [],
      gaql(opts, viewsQuery(since, until)).catch(function () { return null; })
    ]);
    // حملات الإعلانات (من كل صفوفها قبل ما الشراء يتدمج) — قبل withPurchases عشان صف الشراء من غير تكلفة بياخد رقم حملته من صفه هو
    const campOfAd = {};
    [parts[0], parts[2], parts[4]].forEach(function (list) {
      (Array.isArray(list) ? list : []).forEach(function (row) { const k = adKey(row), c = campKey(row); if (k && c) campOfAd[k] = c; });
    });
    const refAds = orderDayRef(parts[0], parts[2], kind), refCamps = orderDayRef(parts[1], parts[3], kind);
    if (buy) { parts[0] = withPurchases(parts[0], parts[2], adDayKey, kind, true); parts[1] = withPurchases(parts[1], parts[3], campDayKey, kind, true); }
    const stAds = buy ? buyRows(parts[4], kind) : parts[4], stCamps = buy ? buyRows(parts[5], kind) : parts[5];
    const heavy = viewHeavy(parts[6], kind);
    const storeOk = !od.off && Array.isArray(stAds) && Array.isArray(stCamps) && Array.isArray(heavy);
    const daily = {}, wantAds = {};
    adKeys.forEach(function (k) { wantAds[k] = true; });
    const add = function (key, row) {
      const date = row.segments && row.segments.date, m = row.metrics || {};
      if (!key || !isDateKey(date)) return;
      const byDay = daily[key] = daily[key] || {};
      const d = byDay[date] = byDay[date] || { spend: 0, results: 0, sales: 0 };
      d.spend += Number(m.costMicros || 0) / 1e6; d.results += Number(m.conversions || 0); d.sales += Number(m.conversionsValue || 0);
    };
    parts[0].forEach(function (row) { const k = adKey(row); if (k && wantAds[k]) add(k, row); });
    parts[1].forEach(function (row) { add(row.campaign && row.campaign.id ? String(row.campaign.id) : null, row); });
    // «الأقرب للمتجر» لنفس المفاتيح: الصفوف اللي خلال ٧ أيام بس (storeRow — بالمدة؛ الطلبات من غير نقرة بتتشاف لكل حملة تحت)، في يوم الطلب. والمفاتيح اللي Google مصنّفش أغلب تحويلاتها (المصنّف
    // قصاد إجمالي يوم الطلب لنفس المفتاح — refAds وrefCamps) بأرقام المنصة نفسها
    let store = null, gaps = [];
    if (storeOk) {
      store = {};
      const keep = function (key, row) {
        const date = row.segments && row.segments.date, m = row.metrics || {};
        if (!key || !isDateKey(date) || !storeRow(row)) return;
        const byDay = store[key] = store[key] || {};
        const d = byDay[date] = byDay[date] || { results: 0, sales: 0 };
        d.results += Number(m.conversions || 0); d.sales += Number(m.conversionsValue || 0);
      };
      stAds.forEach(function (row) { const k = adKey(row); if (k && wantAds[k]) keep(k, row); });
      stCamps.forEach(function (row) { keep(campKey(row), row); });
      gaps = storeGaps(refAds.filter(function (row) { return wantAds[adKey(row)]; }), stAds, adKey).concat(storeGaps(refCamps, stCamps, campKey))
        .map(function (g) { return g.k; });
      // الحملة اللي طلباتها من غير نقرة فوق الحد: هي (لو مطلوبة) وإعلاناتها المطلوبة
      const heavyIds = {};
      heavy.forEach(function (h) { heavyIds[h.k] = true; });
      campIds.forEach(function (id) { if (heavyIds[id] && gaps.indexOf(id) < 0) gaps.push(id); });
      adKeys.forEach(function (k) { if (heavyIds[campOfAd[k]] && gaps.indexOf(k) < 0) gaps.push(k); });
    }
    res.status(200).json({ daily: daily, store: store, gaps: gaps });
  } catch (err) { sendError(res, err); }
}

// صور الكروت للحساب كله (١٣ ديسمبر ٢٠٢٦ — طلب لوحده بعد ما الكروت تظهر، زي صور Snapchat، فمبيأخرهاش): مواد عرض الإعلانات (عرض وDemand Gen
// وفيديو وتطبيقات)، ومجموعات حملات PMax (صورتها أو الفيديو ورابطها)، وأعلى منتج ظهوراً في آخر ٣٠ يوم لكل مجموعة تسوّق ولكل حملة PMax (للحملة
// اللي مجموعاتها من غير صور). كل جزء فشله = من غير صوره بس ← { ads: { «المجموعة-الإعلان»: { img } | { yt } }, camps: { الحملة: { url?, img? | yt? } },
// groups: { مجموعة التسوّق: { img, title } }, campProducts: { الحملة: { img, title } } }
async function sendMedia(res, opts, tz) {
  const until = todayKeyInTz(tz), since = shiftDateKey(until, -29);
  const soft = function (p) { return p.catch(function () { return null; }); };
  const ACTIVE = "ad_group_ad.status != 'REMOVED' AND ad_group.status != 'REMOVED' AND campaign.status != 'REMOVED'";
  try {
    const parts = await Promise.all([
      soft(gaql(opts, 'SELECT ad_group.id, ad_group_ad.ad.id, ' + AD_MEDIA_FIELDS.join(', ') + ' FROM ad_group_ad WHERE ' + ACTIVE)),
      soft(gaql(opts, PMAX_GROUPS_QUERY)), soft(gaql(opts, PMAX_MEDIA_QUERY)),
      soft(gaql(opts, shopTopQuery(since, until, true))), soft(gaql(opts, shopTopQuery(since, until, false))), soft(gaql(opts, shopImagesQuery(since, until)))
    ]);
    // أول فيديو وأول صورة وأول كارت لكل إعلان بس — صورة واحدة للكارت
    const refs = {}, ids = [];
    (parts[0] || []).forEach(function (row) {
      const k = adKey(row), r = adAssetRefs(row.adGroupAd && row.adGroupAd.ad);
      if (!k || !(r.videos.length || r.images.length || r.cards.length)) return;
      refs[k] = r;
      [r.videos[0], r.images[0], r.cards[0]].forEach(function (id) { if (id && ids.indexOf(id) < 0) ids.push(id); });
    });
    const media = await assetsById(opts, ids);
    const more = cardImageIds(media);
    if (more.length) Object.assign(media, await assetsById(opts, more));
    const ads = {};
    Object.keys(refs).forEach(function (k) { const th = adThumb(refs[k], media); if (th) ads[k] = th; });
    const groupOf = function (r) { return r.adGroup && r.adGroup.id ? String(r.adGroup.id) : null; };
    res.status(200).json({
      ads: ads,
      camps: Array.isArray(parts[1]) ? pmaxCampMedia(parts[1], parts[2]) : {},
      groups: topProducts(parts[3], parts[5], groupOf),
      campProducts: topProducts(parts[4], parts[5], campKey)
    });
  } catch (err) { sendError(res, err); }
}
// مواد عرض برقمها (أرقام بس — assetIdOf) على دفعات. فشل دفعة = من غير صورها
async function assetsById(opts, ids) {
  const out = {};
  for (let i = 0; i < ids.length; i += ASSET_BATCH) {
    const rows = await gaql(opts, ASSETS_QUERY + '(' + ids.slice(i, i + ASSET_BATCH).join(', ') + ')').catch(function () { return []; });
    Object.assign(out, assetMedia(rows));
  }
  return out;
}

// تفاصيل كارت لما يتفتح (١٣ ديسمبر ٢٠٢٦) — kind:
// - ad: نصوص الإعلان كلها (العناوين والأوصاف) وصوره وفيديوهاته
// - shopping: منتجات مجموعة التسوّق في الفترة (الأعلى صرفاً) بصورها وأسعارها وأرقامها
// - pmax: مجموعات مواد العرض في الحملة (محتواها ورابطها وقوتها وأرقامها في الفترة — «الأقرب للمتجر» بنفس تعريف الكارت) ومنتجات الحملة
// الأرقام كلها متحقق منها قبل ما تدخل الاستعلام، والفترة ٩٣ يوم بالكتير. orders = نوع الطلب من الكروت (الملاحظة ١٣٣)
const NUM_ID = /^\d{1,20}$/;
async function sendDetails(res, opts, body) {
  const idOf = function (v) { return typeof v === 'string' && NUM_ID.test(v) ? v : null; };
  const camp = idOf(body.campaignId), group = idOf(body.adGroupId), ad = idOf(body.adId);
  const kind = ['ad', 'shopping', 'pmax'].indexOf(body.kind) > -1 ? body.kind : null;
  const since = body.since, until = body.until;
  if (!kind || !camp || (kind !== 'pmax' && !group) || (kind === 'ad' && !ad) ||
      !isDateKey(since) || !isDateKey(until) || since > until || daysBetweenKeys(since, until) > 92) {
    badRequest(res, 'الإعلان أو الفترة غير صالحة.');
    return;
  }
  const orders = orderKindOf(body.orders), buy = !!orders && orders !== 'conversion';
  const soft = function (p) { return p.catch(function () { return null; }); };
  try {
    if (kind === 'ad') {
      const rows = await gaql(opts, adDetailQuery(group, ad));
      const a = rows[0] && rows[0].adGroupAd && rows[0].adGroupAd.ad;
      const refs = adAssetRefs(a), media = await assetsById(opts, refs.videos.concat(refs.images, refs.cards).slice(0, 60));
      const more = cardImageIds(media);
      if (more.length) Object.assign(media, await assetsById(opts, more));
      res.status(200).json(Object.assign({ kind: 'ad' }, adCopy(a), adMediaList(refs, media)));
      return;
    }
    // المنتجات: مجموعة التسوّق نفسها، أو الحملة كلها في PMax (مفيهاش مجموعات إعلانية). فشلها = null (من غير قسم المنتجات)
    const prodGroup = kind === 'shopping' ? group : null;
    const prods = Promise.all([soft(gaql(opts, productsQuery(camp, prodGroup, since, until))), buy ? soft(gaql(opts, productBuysQuery(camp, prodGroup, since, until))) : null])
      .then(function (p) { return Array.isArray(p[0]) && (!buy || Array.isArray(p[1])) ? productsDetail(p[0], p[1], orders) : null; });
    if (kind === 'shopping') { res.status(200).json({ kind: 'shopping', products: await prods }); return; }
    // الصرف والشراء ومعاهم تحويلات يوم الطلب (أساس مقارنة المجموعات — gaqlOd: رفضها = أرقام المنصة للمجموعات)، و«الأقرب للمتجر» في يوم الطلب،
    // والطلبات من غير نقرة في الحملة (_google.js viewHeavy — فوق الحد أو فشل الفحص = أرقام المنصة للمجموعات، زي كارت الحملة)
    const od = { off: false };
    const parts = await Promise.all([gaql(opts, groupsQuery(camp)), soft(gaql(opts, groupAssetsQuery(camp))), soft(gaqlOd(opts, groupCostQuery(camp, since, until), od)),
      buy ? soft(gaqlOd(opts, buyQuery('asset_group', 'asset_group.id', since, until, ' AND campaign.id = ' + camp), od)) : null,
      soft(gaql(opts, groupStoreQuery(camp, since, until, buy)).then(orderDayRows)), prods,
      soft(gaql(opts, viewsQuery(since, until, ' AND campaign.id = ' + camp)))]);
    // أرقام المجموعات بتظهر بس لو الصرف (والشراء لو الطلب شراء) رجعوا — «الأقرب للمتجر» فشله = أرقام المنصة للمجموعات
    const numbers = Array.isArray(parts[2]) && (!buy || Array.isArray(parts[3]));
    const heavy = viewHeavy(parts[6], orders);
    const storeOk = numbers && !od.off && Array.isArray(heavy) && !heavy.some(function (h) { return h.k === camp; });
    res.status(200).json({
      kind: 'pmax', numbers: numbers,
      groups: assetGroupsDetail(parts[0], parts[1], numbers ? parts[2] : [], buy ? (numbers ? parts[3] : []) : null, storeOk ? parts[4] : null, orders),
      products: parts[5]
    });
  } catch (err) { sendError(res, err); }
}
