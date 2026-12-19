// المسار: https://adscenter.online/api/google-diagnosis (بيشتغل جوه cloudflare/worker.js)
// أرقام ملخص المتجر من Google Ads (قراءة بس): الحساب يوم بيوم + تقسيماته (الحملة، الدولة، الجهاز، الشبكة)
// بالشكل اللي محرك التشخيص (js/diagnosis.js) بيستناه. ١٠ استعلامات GAQL بالتوازي — أي تقسيم استعلامه
// فشل بيتشال لوحده (والمحرك بيشتغل بالباقي)، لكن الأرقام اليومية للحساب لازم تنجح وإلا الطلب كله بيفشل.
//
// مراحل الشراء في Google = «فئات التحويل»: PURCHASE (الشراء)، ADD_TO_CART (الإضافة للسلة)، BEGIN_CHECKOUT (بدء الدفع).
// الشراء من «التحويلات» الأساسية (نفس عمود Conversions في Google Ads) — ولو الحساب حاطط الشراء كإجراء ثانوي
// (أساسي = صفر وكل التحويلات > صفر) بنرجع لـ «كل التحويلات». السلة وبدء الدفع من «كل التحويلات» دايماً،
// لأنهم غالباً إجراءات ثانوية مش بيتحسّن عليها. اتقارن بحساب Google حقيقي (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦: تحويلات PMax تحت)،
// لكن حساب الشراء فيه إجراء ثانوي لم يُختبر على حساب حقيقي بعد.
//
// التحويلات على «الأقرب للمتجر» زي الإعلانات (_google.js): الحساب يوم بيوم والحملات والشبكة. الجهاز والدولة Google
// مبيسمحش فيهم بالمدة، فبيفضلوا بكل تحويلاتهم من غير شرط الـ ٧ أيام — والمحرك بيوقف تحليل الطلبات عليهم لوحده لو مطلعوش مطابقين للإجمالي.
// لو استعلام الحساب اليومي رفض المدة (أو أعمدة يوم الطلب)، الملخص كله بيرجع لأرقام المنصة (قرار واحد عشان المصادر متتلخبطش).
// التحويلات اللي Google مبيقولش مدتها (Performance Max — التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦، حساب حقيقي) بتدخل بأرقام Google
// نفسها (conv تحت) — زي كارت الحملة بالظبط.
// من ١٨ ديسمبر ٢٠٢٦ تحويلات «الأقرب للمتجر» في يوم الطلب زي الكروت (_google.js orderDayRows): الحساب يوم بيوم والحملات والشبكة، والجهاز والدولة
// كمان (من غير المدة) عشان مجموعهم يفضل على نفس أيام الإجمالي. رقم Google نفسه للفترة (plat) والملخص بأرقام المنصة في يوم الدخول زي لوحته.
// ومن ١٩ ديسمبر: Google مبيقسمش يوم الطلب بنوع النسبة، فالطلبات من غير نقرة (مشاهدة فيديو أو ظهور) بتتشاف للحساب كله في يوم الدخول
// (_google.js viewsQuery وviewHeavy): فوق ١٠٪ من طلباته = الملخص كله بأرقام المنصة، زي رفض الاستعلام (القرار الواحد فوق)

import { gaql, STORE_SEGMENTS, storeRow, storeKnown, OD_ALL_METRICS, orderDayRows, errText, viewsQuery, viewHeavy, purchaseKind } from './_google.js';
import { guardRequest } from './_cors.js';
import { verifyGoogleToken, sendVerifyFailure } from './_verify.js';
import { text, shaped, TOKEN_MAX, badRequest } from './_input.js';
import { dxRanges, windowsSpans, dxSegments, dxDaily, wholeCounts } from './_dx.js';

const CUSTOMER_ID = /^[\d-]{1,32}$/;
// الدولة في Google رقم «معيار جغرافي» = ٢٠٠٠ + الرقم الدولي للدولة (ISO 3166). بنحوّل الشائع منها لرمز الدولة،
// والباقي بيفضل برقمه (بيتعرض كرقم — أحسن من اسم غلط)
const COUNTRY_BY_CRITERION = {
  2682: 'SA', 2414: 'KW', 2784: 'AE', 2634: 'QA', 2048: 'BH', 2512: 'OM', 2818: 'EG', 2400: 'JO', 2422: 'LB', 2368: 'IQ',
  2504: 'MA', 2012: 'DZ', 2788: 'TN', 2434: 'LY', 2887: 'YE', 2760: 'SY', 2275: 'PS', 2840: 'US', 2826: 'GB', 2276: 'DE',
  2250: 'FR', 2792: 'TR', 2356: 'IN', 2586: 'PK'
};
const CATEGORY_FIELD = { PURCHASE: 'pur', ADD_TO_CART: 'atc', BEGIN_CHECKOUT: 'ic' };

// فحص مؤقت (١٩ ديسمبر ٢٠٢٦ — هيتشال في الكوميت اللي بعده): مراجعة حد الطلبات من غير نقرة (١٠٪) على أكتر من حساب ونوع حملة قبل موافقة صاحب
// المنتج. لكل حملة (ترتيبها ونوعها بس، من غير اسم ولا رقم) ولكل أسبوع من آخر ٤ أسابيع لحد آخر يوم في الفترة:
// [رقم المنصة، يوم الطلب كله، يوم الطلب خلال ٧ أيام، يوم الدخول من ٧ أيام قبل الأسبوع لآخره: كل الطلبات، واللي من غير نقرة] — بنفس تعريف
// الطلب (purchaseKind). أرقام مجمّعة أو نص خطأ Google بس، بمفتاح المطوّر الحقيقي بس، ومبيأثرش على الملخص
function viewProbe(opts, until) {
  const shift = function (key, n) { const d = new Date(key + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const weeks = [0, 1, 2, 3].map(function (i) { return { since: shift(until, -7 * i - 6), until: shift(until, -7 * i) }; });
  const from = weeks[3].since;
  const between = function (since) { return " WHERE segments.date BETWEEN '" + since + "' AND '" + until + "'"; };
  const r2 = function (n) { return Math.round(n * 100) / 100; };
  const ask = function (q) { return gaql(opts, q).then(function (rows) { return { rows: rows }; }, function (e) { return { err: errText(e) }; }); };
  return Promise.all([
    ask('SELECT campaign.id, campaign.advertising_channel_type, segments.date, segments.conversion_action_category, metrics.conversions, ' +
      'metrics.all_conversions FROM campaign' + between(from)),
    ask('SELECT campaign.id, segments.date, segments.conversion_action_category, segments.conversion_lag_bucket, ' + OD_ALL_METRICS + ' FROM campaign' +
      between(from)),
    ask('SELECT campaign.id, segments.date, segments.conversion_attribution_event_type, segments.conversion_action_category, metrics.conversions, ' +
      'metrics.all_conversions FROM campaign' + between(shift(from, -7)))
  ]).then(function (q) {
    const errs = q.map(function (x) { return x.err || null; });
    if (errs.some(Boolean)) return { errs: errs };
    const plat = q[0].rows, od = orderDayRows(q[1].rows), types = q[2].rows;
    const kind = purchaseKind(null, [plat]);
    const val = function (r) {
      const m = r.metrics || {};
      if (kind === 'conversion') return num(m.conversions);
      if (!(r.segments && r.segments.conversionActionCategory === 'PURCHASE')) return 0;
      return num(kind === 'purchase-all' ? m.allConversions : m.conversions);
    };
    const camps = {}, typeOf = {};
    const cell = function (id) { if (!camps[id]) camps[id] = weeks.map(function () { return [0, 0, 0, 0, 0]; }); return camps[id]; };
    const inWeek = function (d, w, pad) { return !!d && d >= shift(w.since, -(pad || 0)) && d <= w.until; };
    plat.forEach(function (r) {
      const id = r.campaign && r.campaign.id, d = r.segments && r.segments.date, v = val(r);
      if (!id) return;
      typeOf[id] = r.campaign.advertisingChannelType || '-';
      if (v) weeks.forEach(function (w, i) { if (inWeek(d, w)) cell(id)[i][0] += v; });
    });
    od.forEach(function (r) {
      const id = r.campaign && r.campaign.id, d = r.segments && r.segments.date, v = val(r);
      if (id && v) weeks.forEach(function (w, i) { if (inWeek(d, w)) { cell(id)[i][1] += v; if (storeRow(r)) cell(id)[i][2] += v; } });
    });
    types.forEach(function (r) {
      const id = r.campaign && r.campaign.id, d = r.segments && r.segments.date, v = val(r);
      const view = ['IMPRESSION', 'ENGAGED_VIEW'].indexOf(r.segments && r.segments.conversionAttributionEventType) > -1;
      if (id && v) weeks.forEach(function (w, i) { if (inWeek(d, w, 7)) { cell(id)[i][3] += v; if (view) cell(id)[i][4] += v; } });
    });
    const size = function (id) { return camps[id].reduce(function (t, w) { return t + w[0] + w[3]; }, 0); };
    return { kind: kind, weeks: weeks.map(function (w) { return w.since + '..' + w.until; }),
      camps: Object.keys(camps).sort(function (a, b) { return size(b) - size(a); })
        .map(function (id) { return { t: typeOf[id] || '?', w: camps[id].map(function (x) { return x.map(r2); }) }; }) };
  });
}

function micros(v) { const n = Number(v); return isFinite(n) ? n / 1e6 : 0; }
function num(v) { const n = Number(v); return isFinite(n) ? n : 0; }

// هدف الحملة (js/diagnosis.js بيحكم بالطلبات على sales وtraffic بس): الدفع مقابل الظهور أو المشاهدة = وعي
// (فيديو يوتيوب أو شبكة إعلانية)، حملات التطبيقات = تطبيق، و«أقصى عدد نقرات» = زيارات.
// أي حاجة تانية (تحسين للتحويلات، Performance Max، تسوّق، CPC يدوي) = مبيعات زي الأول
const AWARENESS_BIDDING = { TARGET_CPM: 1, MANUAL_CPM: 1, FIXED_CPM: 1, TARGET_CPV: 1, MANUAL_CPV: 1, FIXED_SHARE_OF_VOICE: 1 };
export function googleGoal(c) {
  const ch = c && c.advertisingChannelType, bid = c && c.biddingStrategyType;
  if (ch === 'MULTI_CHANNEL') return 'app';
  if (AWARENESS_BIDDING[bid]) return 'awareness';
  if (bid === 'TARGET_SPEND') return 'traffic';
  return 'sales';
}

// التقسيمات: from = الجدول، key/name/goal = إزاي نطلّع مفتاح الجزء واسمه وهدفه من الصف
const DIMS = [
  { id: 'campaign', from: 'campaign', store: true, select: 'campaign.id, campaign.name, campaign.advertising_channel_type, campaign.bidding_strategy_type',
    key: function (r) { return r.campaign && r.campaign.id; }, name: function (r) { return r.campaign && r.campaign.name; },
    goal: function (r) { return googleGoal(r.campaign); } },
  { id: 'gDevice', from: 'customer', select: 'segments.device',
    key: function (r) { return r.segments && r.segments.device; } },
  { id: 'network', from: 'customer', store: true, select: 'segments.ad_network_type',
    key: function (r) { return r.segments && r.segments.adNetworkType; } },
  { id: 'country', from: 'user_location_view', select: 'user_location_view.country_criterion_id',
    key: function (r) {
      const id = r.userLocationView && r.userLocationView.countryCriterionId;
      return id ? (COUNTRY_BY_CRITERION[Number(id)] || String(id)) : null;
    } }
];

export default async function handler(req, res) {
  if (!guardRequest(req, res)) return;
  const body = req.body || {};
  const accessToken = text(body.accessToken, TOKEN_MAX);
  const customerId = shaped(body.customerId, CUSTOMER_ID);
  const ranges = dxRanges(body);
  if (!accessToken || !customerId || !ranges) { badRequest(res, 'الحقول accessToken وcustomerId وdaily وwindows مطلوبة وبتواريخ صحيحة.'); return; }
  const verified = await verifyGoogleToken(accessToken);
  if (!verified.ok) { sendVerifyFailure(res, verified); return; }

  const opts = { developerToken: process.env.GOOGLE_ADS_DEVELOPER_TOKEN || null, accessToken: accessToken, customerId: customerId,
    loginCustomerId: shaped(body.loginCustomerId, CUSTOMER_ID) };
  const between = function (r) { return "segments.date BETWEEN '" + r.since + "' AND '" + r.until + "'"; };
  const spans = windowsSpans(ranges.windows);
  // فحص مؤقت (١٩ ديسمبر ٢٠٢٦ — هيتشال في الكوميت اللي بعده): بمفتاح المطوّر الحقيقي بس (مش في الاختبارات)، ومبيأثرش على الملخص
  const probe = opts.developerToken ? viewProbe(opts, ranges.windows[0].until).catch(function (e) { return { failed: errText(e) }; }) : Promise.resolve(null);
  const costQuery = function (select, from, r) {
    return 'SELECT segments.date, ' + (select ? select + ', ' : '') + 'metrics.cost_micros, metrics.impressions, metrics.clicks FROM ' + from + ' WHERE ' + between(r);
  };
  // od = المقاييس في يوم الطلب (orderDayRows بيرجّعها بأسماء المقاييس العادية)
  const convQuery = function (select, from, r, store, od) {
    return 'SELECT segments.date, ' + (select ? select + ', ' : '') + 'segments.conversion_action_category, ' + (store ? STORE_SEGMENTS + ', ' : '') +
      (od ? OD_ALL_METRICS : 'metrics.conversions, metrics.all_conversions, metrics.conversions_value, metrics.all_conversions_value') + ' FROM ' + from +
      ' WHERE ' + between(r) + " AND segments.conversion_action_category IN ('PURCHASE', 'ADD_TO_CART', 'BEGIN_CHECKOUT')";
  };
  const odRows = function (query) { return gaql(opts, query).then(orderDayRows); };
  // «الأقرب للمتجر» (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦، حساب حقيقي): الفلتر لوحده كان بيشيل تحويلات Performance Max من الملخص كله (Google
  // مكانش بيصنّفها) — حساب كل إنفاقه PMax ملخصه قال «٠ تحويلات» وGoogle قال ٨. دلوقتي لكل يوم ونوع تحويل وجزء (keyOf: الحملة أو
  // الشبكة): اللي خلال ٧ أيام (storeRow) + اللي Google مقالش مدته بأرقامه هو (الإجمالي ناقص اللي ليه مدة — storeKnown)، والاتنين
  // في يوم الطلب. الحساب اللي Google بيقول مدة كل تحويلاته = اللي خلال ٧ أيام بالظبط.
  // mode: 'store' = كده، 'od' = إجمالي يوم الطلب من غير المدة (الجهاز والدولة — Google مبيسمحش فيهم بيها؛ لو رفض أعمدة يوم الطلب
  // هنا بنرجع لأرقام المنصة للتقسيم ده بس زي الأول بدل ما يختفي)، 'platform' = أرقام المنصة في يوم الدخول
  const MET = ['conversions', 'allConversions', 'conversionsValue', 'allConversionsValue'];
  const conv = function (select, from, r, mode, keyOf) {
    if (mode === 'platform') return gaql(opts, convQuery(select, from, r, false, false));
    if (mode === 'od') {
      return odRows(convQuery(select, from, r, false, true)).catch(function (err) {
        if (err && err.status === 400) return gaql(opts, convQuery(select, from, r, false, false));
        throw err;
      });
    }
    return Promise.all([odRows(convQuery(select, from, r, true, true)), odRows(convQuery(select, from, r, false, true))]).then(function (both) {
      const groups = {}, order = [];
      const groupOf = function (row) {
        const s = row.segments || {}, id = s.date + '|' + s.conversionActionCategory + '|' + (keyOf ? keyOf(row) : '');
        if (!groups[id]) { groups[id] = { row: row, plat: {}, store: {}, known: {} }; order.push(id); }
        return groups[id];
      };
      const add = function (acc, m) { MET.forEach(function (f) { acc[f] = (acc[f] || 0) + num(m && m[f]); }); };
      both[1].forEach(function (row) { add(groupOf(row).plat, row.metrics); });
      both[0].forEach(function (row) {
        const g = groupOf(row);
        if (storeRow(row)) add(g.store, row.metrics);
        if (storeKnown(row)) add(g.known, row.metrics);
      });
      return order.map(function (id) {
        const g = groups[id], m = {};
        MET.forEach(function (f) { m[f] = (g.store[f] || 0) + Math.max(0, (g.plat[f] || 0) - (g.known[f] || 0)); });
        return Object.assign({}, g.row, { metrics: m });
      });
    });
  };

  // كل طلب على كل مدى، والصفوف بتتجمع: فترة مقارنة بعيدة بتتطلب لوحدها من غير الأيام اللي بينها وبين الفترة
  const overRanges = function (list, ask) { return Promise.all(list.map(ask)).then(function (parts) { return [].concat.apply([], parts); }); };
  try {
    const costDaily = overRanges(ranges.daily, function (r) { return gaql(opts, costQuery('', 'customer', r)); });
    costDaily.catch(function () {});   // الخطأ بيتعامل معاه تحت (await) — ده بس عشان ميتسجّلش «رفض من غير معالجة» وإحنا مستنيين التحويلات
    const runDims = function (store) {
      return DIMS.map(function (d) {
        const mode = store ? (d.store ? 'store' : 'od') : 'platform';
        return Promise.all([overRanges(spans, function (r) { return gaql(opts, costQuery(d.select, d.from, r)); }), overRanges(spans, function (r) { return conv(d.select, d.from, r, mode, d.key); })])
          .catch(function (e) { return { error: String(e && e.message ? e.message : e) }; });
      });
    };
    let store = true, dimPs = runDims(true);
    const convAll = function (flag) { return overRanges(ranges.daily, function (r) { return conv('', 'customer', r, flag ? 'store' : 'platform'); }); };
    // الطلبات من غير نقرة للحساب كله على نفس الأيام (من ٧ أيام قبل كل مدى — _google.js viewsQuery) بنفس تعريف الطلب (الشراء الأساسي، وإلا كل
    // التحويلات — purchaseKind زي usePrimary تحت)
    const views = overRanges(ranges.daily, function (r) { return gaql(opts, viewsQuery(r.since, r.until)); });
    views.catch(function () {});
    // storeError = ليه الملخص رجع لأرقام المنصة: خطأ Google، أو «views: من غير نقرة من كل الطلبات» (أول مفتاح في الرد عشان يبان في أي قراءة مختصرة)
    let storeError = null;
    let convDaily = await convAll(true).catch(function (e) { store = false; storeError = errText(e); return null; });
    if (store) {
      const vrows = await views.catch(function (e) { store = false; storeError = 'views: ' + errText(e); return null; });
      const heavy = vrows ? viewHeavy(vrows, purchaseKind(null, [vrows]), function () { return 'all'; }) : null;
      if (heavy && heavy.length) { store = false; storeError = 'views: ' + heavy[0].v + ' of ' + heavy[0].n; }
    }
    if (!store) { dimPs = runDims(false); convDaily = await convAll(false); }
    const dailyRes = [await costDaily, convDaily];
    const dimRes = await Promise.all(dimPs);

    // الشراء أساسي ولا ثانوي في الحساب ده؟ (من الأرقام اليومية كلها)
    let primary = 0, all = 0;
    dailyRes[1].forEach(function (r) {
      if (r.segments && r.segments.conversionActionCategory === 'PURCHASE') { primary += num(r.metrics && r.metrics.conversions); all += num(r.metrics && r.metrics.allConversions); }
    });
    const usePrimary = primary > 0;
    const toRows = function (cost, conv, keyFn, nameFn, goalFn) {
      const out = [];
      cost.forEach(function (r) {
        const m = r.metrics || {};
        out.push({ date: r.segments && r.segments.date, key: keyFn ? keyFn(r) : 'all', name: nameFn ? nameFn(r) : null, goal: goalFn ? goalFn(r) : null,
          spend: micros(m.costMicros), imp: num(m.impressions), clicks: num(m.clicks) });
      });
      conv.forEach(function (r) {
        const m = r.metrics || {}, cat = r.segments && r.segments.conversionActionCategory, f = CATEGORY_FIELD[cat];
        if (!f) return;
        const row = { date: r.segments && r.segments.date, key: keyFn ? keyFn(r) : 'all', name: nameFn ? nameFn(r) : null, goal: goalFn ? goalFn(r) : null };
        if (f === 'pur') {
          row.pur = usePrimary ? num(m.conversions) : num(m.allConversions);
          row.rev = usePrimary ? num(m.conversionsValue) : num(m.allConversionsValue);
        } else row[f] = num(m.allConversions);
        out.push(row);
      });
      return out;
    };
    const dims = [];
    DIMS.forEach(function (d, i) {
      const r = dimRes[i];
      if (!Array.isArray(r)) return;
      dims.push({ id: d.id, segs: dxSegments(toRows(r[0], r[1], d.key, d.name, d.goal), ranges.windows) });
    });
    // الطلبات والسلة وبدء الدفع أعداد صحيحة — Google بيرجّعها كسور (_dx.js wholeCounts)
    const daily = dxDaily(toRows(dailyRes[0], dailyRes[1]));
    wholeCounts(daily, dims, ['pur', 'atc', 'ic']);
    // رقم Google نفسه للفترة (الحساب كله) جنب «الأقرب للمتجر» في كل خانة من الملخص (js/diagnosis.js platTotals — «٣ أرقام في كل
    // الأداة»، ٧ نوفمبر ٢٠٢٦): نفس تعريف الطلبات فوق (الشراء الأساسي، وإلا كل التحويلات) من غير شرط المتجر، في يوم الدخول زي عمود
    // Conversions في لوحة Google. الملخص نفسه بأرقام المنصة (numbers: 'platform') = الرقمين واحد. فشله = null والملخص بيكمّل من غيره
    let plat = null;
    if (store) {
      try {
        const rows = await conv('', 'customer', ranges.windows[0], 'platform');
        let pur = 0, rev = 0;
        rows.forEach(function (r) {
          if (!r.segments || r.segments.conversionActionCategory !== 'PURCHASE') return;
          const m = r.metrics || {};
          pur += usePrimary ? num(m.conversions) : num(m.allConversions);
          rev += usePrimary ? num(m.conversionsValue) : num(m.allConversionsValue);
        });
        plat = { pur: Math.round(pur), rev: rev };
      } catch (e) { plat = null; }
    }
    const probeOut = await probe;
    res.status(200).json({
      storeError: storeError,
      viewProbe: probeOut,
      daily: daily,
      dims: dims,
      plat: plat,
      purchases: usePrimary ? 'primary' : (all > 0 ? 'all' : 'none'),
      numbers: store ? 'store' : 'platform',
      dimErrors: DIMS.map(function (d, i) { return Array.isArray(dimRes[i]) ? null : { id: d.id, error: dimRes[i].error }; }).filter(Boolean)
    });
  } catch (err) {
    // خطأ من Google نفسها (gaql بيحط حالته ورمزه) بيرجع بنصه عشان الأداة تشرحه؛ أي خطأ تاني غير متوقع من غير نصه الداخلي في الرد —
    // زي باقي ملفات الخادم (OWASP ASVS 7.4.1، التدقيق الشامل ١١ نوفمبر ٢٠٢٦)
    if (err && err.status) res.status(err.status).json({ error: String(err.message || err), code: err.code || null });
    else res.status(500).json({ error: 'حدث خطأ غير متوقع في الخادم.', code: 'SERVER' });
  }
}
