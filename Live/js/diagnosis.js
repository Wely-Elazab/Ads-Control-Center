// =====================================================================
// Ads Center — تشخيص المتجر: إيه اللي اتغيّر في نتايج الإعلانات، وفين، وليه على الأرجح
// =====================================================================
// الملف ده حسابات بحتة (من غير أي طلب للمنصات): بياخد أرقام الحساب يوم بيوم + تقسيماته
// (الحملات، الدول، الأعمار، المواضع...) ويطلّع تقرير منظّم (DX.analyze). النصوص كلها في i18n.js
// (مفاتيح dx.*) وبتتركّب في DX.compose — عشان المنطق يتختبر لوحده من غير ما يتأثر بالصياغة.
//
// دي أكتر حتة حساسة في الأداة: تشخيص غلط واحد بيخلّي العميل يشك في كل حاجة. القواعد اللي أي تعديل لازم يحافظ عليها:
//  ١) الأرقام حقائق وبتظهر دايماً. «التفسير» (ليه) مش بيظهر إلا لو التغيّر أكبر من عشوائية العدّ.
//  ٢) «غير معتاد» = أكبر من تذبذب الحساب نفسه في الفترات اللي فاتت، مش أكبر من الفترة اللي قبلها وبس.
//     (حساب حقيقي: تكلفة الطلب الأسبوعية فيه اتنقلت بين ٢٨ و١٥٥ ريال في ٤ شهور — أغلبها تذبذب عادي)
//  ٣) السبب الحقيقي اللي برّه البيانات (عرض، منافس، مخزون...) مش بنقوله أبداً كحقيقة: بنحدد مكان الخلل
//     بالأرقام، ونعرض الأسباب المعتادة للنوع ده من جدول ثابت (PLAYBOOK)، ونقول «تحقّق أولاً من...».
//  ٤) التقسيمات فيها عشرات المقارنات في كل تقرير — فعتبتها أعلى بكتير من عتبة الحساب كله،
//     عشان «الاكتشاف» ميطلعش صدفة. المحاكاة في الاختبارات بتقيس نسبة الإنذار الكاذب فعلاً.
//  ٥) أي تقسيم أرقامه مش مطابقة لإجمالي الحساب بيتشال من التحليل
//     (Meta مثلاً مبترجّعش المشتريات حسب المنطقة ولا حسب المنتج — اتقاس على حساب حقيقي).
//
// الملفات بتتحمّل بالترتيب: i18n → alerts → core → diagnosis → meta → ... (بيستخدم shiftKey و keyDiffDays من core)

var DX = (function () {
  // ---------- العتبات — أي تغيير فيها لازم يعدّي اختبار المحاكاة (نسبة الإنذار الكاذب) ----------
  var PHI_SAMPLING = 1.5;    // أقل «تشتت» بنفترضه: الأرقام الحقيقية بتتذبذب أكتر من العدّ العشوائي البحت
  var PHI_DEFAULT_HIST = 3;  // تذبذب الحساب لو تاريخه أقصر من إنه يتقاس (تقدير متحفّظ)
  var PHI_MAX = 12;
  var Z_REAL = 2.5;          // الحساب كله: التغيّر حقيقي (احتمال الصدفة ≈ ١٪ أو أقل)
  var Z_WHERE = 2;           // بعد ما اتأكدنا إن فيه تغيّر: المرحلة اللي بتفسّره لازم تغيّرها يبقى حقيقي هي كمان
  var Z_UNUSUAL = 2;         // أكبر من تذبذب الحساب المعتاد
  var Z_SEG = 3.5;           // التقسيمات (مقارنات كتير في نفس التقرير) — احتمال الصدفة ≈ ٠٫٠٢٪
  var Z_SEG_STRONG = 4.5;
  var MIN_PCT = 0.10;        // أقل من ١٠٪ مش بنسميه تغيّر حتى لو حقيقي
  var MIN_ORDERS = 12;       // أقل من كده في الفترتين مع بعض = مفيش حكم
  var SPEND_MOVE = 0.15;     // تغيّر الإنفاق اللي بنعتبره «قرار ميزانية»
  var SHARE_DRIVER = 0.3;    // مرحلة بتفسّر ٣٠٪ على الأقل من التغيّر عشان تتذكر كسبب
  var ZERO_RUN_P = 0.001;    // يوم (أو أيام) من غير مبيعات: احتمال الصدفة لازم يبقى أقل من كده

  // ---------- إحصاء ----------
  function sign(x) { return x > 0 ? 1 : (x < 0 ? -1 : 0); }
  function median(arr) {
    var a = arr.slice().sort(function (x, y) { return x - y; }), n = a.length;
    if (!n) return null;
    return n % 2 ? a[(n - 1) / 2] : (a[n / 2 - 1] + a[n / 2]) / 2;
  }
  // log-gamma (Lanczos) — للدالة البيتا
  function gammaln(x) {
    var c = [76.18009172947146, -86.50532032941677, 24.01409824083091, -1.231739572450155, 0.1208650973866179e-2, -0.5395239384953e-5];
    var y = x, tmp = x + 5.5;
    tmp -= (x + 0.5) * Math.log(tmp);
    var ser = 1.000000000190015;
    for (var j = 0; j < 6; j++) ser += c[j] / ++y;
    return -tmp + Math.log(2.5066282746310005 * ser / x);
  }
  function betacf(a, b, x) {
    var FPMIN = 1e-300, qab = a + b, qap = a + 1, qam = a - 1, c = 1, d = 1 - qab * x / qap;
    if (Math.abs(d) < FPMIN) d = FPMIN;
    d = 1 / d;
    var h = d;
    for (var m = 1; m <= 300; m++) {
      var m2 = 2 * m, aa = m * (b - m) * x / ((qam + m2) * (a + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d; h *= d * c;
      aa = -(a + m) * (qab + m) * x / ((a + m2) * (qap + m2));
      d = 1 + aa * d; if (Math.abs(d) < FPMIN) d = FPMIN;
      c = 1 + aa / c; if (Math.abs(c) < FPMIN) c = FPMIN;
      d = 1 / d;
      var del = d * c;
      h *= del;
      if (Math.abs(del - 1) < 3e-14) break;
    }
    return h;
  }
  // الدالة البيتا غير الكاملة المنتظمة I_x(a, b) — منها بنحسب ذيل توزيع ذي الحدين (حتى مع أعداد مش صحيحة)
  function betai(a, b, x) {
    if (x <= 0) return 0;
    if (x >= 1) return 1;
    var bt = Math.exp(gammaln(a + b) - gammaln(a) - gammaln(b) + a * Math.log(x) + b * Math.log(1 - x));
    return x < (a + 1) / (a + b + 2) ? bt * betacf(a, b, x) / a : 1 - bt * betacf(b, a, 1 - x) / b;
  }
  // مقلوب التوزيع الطبيعي (Acklam) — بيحوّل الاحتمال لـ z عشان كل العتبات تبقى بنفس المقياس
  function normInv(p) {
    var a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02, 1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
    var b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02, 6.680131188771972e+01, -1.328068155288572e+01];
    var c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00, -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
    var d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
    var q, r;
    if (p < 0.02425) {
      q = Math.sqrt(-2 * Math.log(p));
      return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    if (p > 1 - 0.02425) {
      q = Math.sqrt(-2 * Math.log(1 - p));
      return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
    }
    q = p - 0.5; r = q * q;
    return (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  }
  // احتمال (من ذيل واحد) → z. أي حاجة أقوى من ٨ بتتقفل عند ٨ (كلها «مؤكد» بنفس الدرجة)
  function zFromP(p) {
    if (!(p > 1e-15)) return 8;
    if (p >= 0.5) return 0;
    var z = -normInv(p);
    return z > 8 ? 8 : z;
  }

  // مقارنة معدّلين: k1 من e1 (قبل) و k2 من e2 (بعد) — طلبات لكل ريال، إضافات للسلة لكل نقرة...
  // الاختبار «الشرطي»: لو المعدّل ما اتغيّرش، k2 من إجمالي (k1+k2) بيتوزع ذي الحدين بنسبة e2/(e1+e2).
  // ده دقيق حتى مع أعداد صغيرة جداً (طلب واحد مقابل ٢٥ متوقع) — عكس التقريب الطبيعي اللي بيضعف هناك.
  // phi = التشتت: بنقسم الأعداد عليه (كأن العيّنة أصغر) — كل ما يكبر الاختبار يبقى أحوط.
  // الناتج: ratio = المعدّل الجديد ÷ القديم، و z بإشارة (موجب = المعدّل زاد)
  function rateTest(k1, e1, k2, e2, phi) {
    phi = Math.max(1, phi || 1);
    k1 = k1 > 0 ? k1 : 0; k2 = k2 > 0 ? k2 : 0;
    if (!(e1 > 0) || !(e2 > 0)) return { ratio: null, z: 0 };
    var ratio = k1 > 0 ? (k2 / e2) / (k1 / e1) : null;
    var K = k1 + k2;
    if (K <= 0) return { ratio: ratio, z: 0 };
    var pi0 = e2 / (e1 + e2), Ks = K / phi, ks = k2 / phi, up = k2 / K >= pi0, p;
    if (up) p = ks <= 0 ? 1 : betai(ks, Ks - ks + 1, pi0);                // P(X ≥ k2)
    else p = (Ks - ks) <= 1e-9 ? 1 : betai(Ks - ks, ks + 1, 1 - pi0);     // P(X ≤ k2)
    return { ratio: ratio, z: (up ? 1 : -1) * zFromP(p) };
  }
  // تذبذب الحساب نفسه: كل فترة في التاريخ بتتقارن بالفترة اللي قبلها (من غير الفترة الحالية).
  // لو المعدّل بيتنقل بين الفترات أكتر من المتوقع من العدّ العشوائي، phi بيكبر.
  // الوسيط مش المتوسط: فترة واحدة شاذة في التاريخ متخليش الحساب كله «متذبذب».
  // وسيط z² لتوزيع كاي-تربيع بدرجة حرية واحدة = ٠٫٤٥٥ — فلو الحساب هادي تماماً phi بيطلع ≈ ١
  function historyPhi(chrono, kKey, eKey) {
    var z2 = [];
    for (var i = 1; i < chrono.length; i++) {
      var a = chrono[i - 1], b = chrono[i];
      if (!(a[eKey] > 0) || !(b[eKey] > 0) || (a[kKey] + b[kKey]) < 10) continue;
      var r = rateTest(a[kKey], a[eKey], b[kKey], b[eKey], 1);
      z2.push(r.z * r.z);
    }
    if (z2.length < 4) return null;
    return Math.min(PHI_MAX, Math.max(1, median(z2) / 0.455));
  }

  // ---------- الفترات ----------
  // الفترة الحالية، وفترة المقارنة، وفترات قبلها لقياس تذبذب الحساب. المرجع: منتقي التاريخ في Meta نفسه (قياس حي ٧ نوفمبر ٢٠٢٦):
  //   - افتراضياً «الفترة السابقة»: نفس عدد الأيام قبلها مباشرةً (اليوم ↔ أمس كاملاً، أمس ↔ اللي قبله، آخر ٧ ↔ الـ٧ اللي قبلها)
  //   - unit 'month' (الشهر الماضي): الشهر اللي قبله كامل حتى لو أيامه مختلفة (أكتوبر ٣١ ↔ سبتمبر ٣٠) — «الشهر السابق» في Meta
  //   - unit 'mtd' (هذا الشهر): نفس الأيام من الشهر اللي قبله (١–٧ نوفمبر ↔ ١–٧ أكتوبر)، ولو أقصر بنقف عند آخره
  //   - cmp: أي فترة تانية (الأسبوع والسنة السابقة ومخصصة — core.js dxPeriodFor) بالظبط زي ما هي، والفترات اللي قبلها بطولها هي
  // فرق يوم الأسبوع (الجمعة غير الخميس) بقى جزء من تذبذب المقارنة، فاختبار «حقيقي ولا صدفة» بيحسبه ومبيصرّخش عليه.
  // المعامل التالت القديم (true/false = consecutive) لسه مقبول عشان المُشغّل المثبّت على إيداع قديم — المعنيين بقوا واحد
  function windowCount(len) {
    return Math.max(5, Math.min(9, Math.floor(210 / Math.max(1, len)) + 1));
  }
  function dayCount(since, until) { return keyDiffDays(since, until) + 1; }
  function validRange(r) {
    return !!r && /^\d{4}-\d{2}-\d{2}$/.test(r.since || '') && /^\d{4}-\d{2}-\d{2}$/.test(r.until || '') && r.since <= r.until;
  }
  // الفترة اللي قبل w بنفس الوحدة
  function prevWindow(w, unit, dayN) {
    if (unit === 'month' || unit === 'mtd') {
      var end = shiftKey(w.since, -1), first = end.slice(0, 8) + '01';
      var last = unit === 'mtd' ? Math.min(dayN, Number(end.slice(8, 10))) : Number(end.slice(8, 10));
      var until = first.slice(0, 8) + (last < 10 ? '0' : '') + last;
      return { since: first, until: until, days: dayCount(first, until) };
    }
    return { since: shiftKey(w.since, -w.days), until: shiftKey(w.since, -1), days: w.days };
  }
  function windowsFor(since, until, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var len = dayCount(since, until), out = [{ since: since, until: until, days: len }];
    var unit = o.unit === 'month' || o.unit === 'mtd' ? o.unit : null, dayN = Number(until.slice(8, 10));
    // أي فترة يختارها المستخدم، حتى لو متداخلة مع الفترة أو بعدها (طلب صاحب المنتج: «تخصيص اي فترة»، وMeta بتسمح بالتداخل)
    var cmp = validRange(o.cmp) ? { since: o.cmp.since, until: o.cmp.until, days: dayCount(o.cmp.since, o.cmp.until) } : null;
    // عدد الفترات بطول أطولهم: ٩ فترات بطول مقارنة ٩٣ يوم كانت هتعدّي حد الطلب اليومي عند السيرفر (٥٠٠ يوم)
    var n = windowCount(Math.max(len, cmp ? cmp.days : 0));
    out.push(cmp || prevWindow(out[0], unit, dayN));
    while (out.length < n) out.push(prevWindow(out[out.length - 1], cmp ? null : unit, dayN));
    return out;
  }
  // الأرقام اليومية بتتجاب على مدى واحد لو الفترات قريبة من بعض، وعلى أكتر من مدى لو فترة المقارنة بعيدة (السنة السابقة مثلاً):
  // الأيام اللي بينهم مالهاش لازمة وكانت هتعدّي حد الطلب (٥٠٠ يوم). أقل من شهر فجوة = مدى واحد زي الأول
  var SPAN_GAP = 31;
  function spansOf(ws) {
    var out = [];
    ws.slice().sort(function (a, b) { return a.since < b.since ? -1 : 1; }).forEach(function (w) {
      var last = out[out.length - 1];
      if (last && keyDiffDays(last.until, w.since) <= SPAN_GAP) { if (w.until > last.until) last.until = w.until; }
      else out.push({ since: w.since, until: w.until });
    });
    return out;
  }
  // الفترات ورا بعض من غير فجوة؟ جمل زي «منذ {تاريخ}» و«في آخر ٩ أسابيع» و«ظهر ذلك في الفترة السابقة أيضاً» صح بس لو كده:
  // «هذا الشهر» (نفس أيام الشهر اللي قبله) والمقارنة المخصصة والسنة السابقة مش فترات متتالية
  function chained(W, n) {
    for (var i = 0; i + 1 < Math.min(n, W.length); i++) if (W[i + 1].until !== shiftKey(W[i].since, -1)) return false;
    return true;
  }
  // الفترتين مش زي بعض؟ diff = عدد أيام مختلف (الشهر بالشهر كمان)، open = الفترة فيها النهارده ولسه مخلصش، uneven = فرق كبير أو يوم
  // ناقص، فمجاميع الفترتين (الإنفاق والطلبات والمبيعات) بتتعرض زي ما هي ومبيتحكمش عليها (طلب صاحب المنتج ٧ نوفمبر ٢٠٢٦: «الرقم الفعلي
  // لكل فترة»، والحكم بيوضّح). الشهر بالشهر (٣١ قصاد ٢٨ أقصى فرق) مش uneven
  var LEN_GAP = 0.1;
  function lensOf(cur, prev, today) {
    var open = !!today && cur.until >= today, prevOpen = !!today && prev.until >= today;
    return { cur: cur.len, prev: prev.len, diff: cur.len !== prev.len, open: open, prevOpen: prevOpen,
      uneven: open || prevOpen || Math.abs(cur.len - prev.len) > LEN_GAP * Math.max(cur.len, prev.len) };
  }
  // فترة المقارنة لوحدها (المنتقي في الواجهة بيعرضها جنب الفترة)
  function compareWindow(since, until, opts) { var w = windowsFor(since, until, opts)[1]; return { since: w.since, until: w.until }; }

  // ---------- الأرقام ----------
  var FIELDS = ['spend', 'imp', 'clicks', 'atc', 'ic', 'pur', 'rev'];
  function bundle(src) {
    var b = {};
    FIELDS.forEach(function (f) { var v = src ? Number(src[f]) : 0; b[f] = isFinite(v) && v > 0 ? v : 0; });
    return b;
  }
  function addTo(t, r) { FIELDS.forEach(function (f) { t[f] += (r && r[f]) || 0; }); return t; }
  function minus(a, b) { var o = bundle(); FIELDS.forEach(function (f) { o[f] = Math.max(0, (a[f] || 0) - (b[f] || 0)); }); return o; }
  function sumDays(daily, w) {
    var t = bundle();
    daily.forEach(function (d) { if (d.date >= w.since && d.date <= w.until) addTo(t, d); });
    t.since = w.since; t.until = w.until; t.len = w.days;
    return t;
  }
  function cpaOf(b) { return b && b.pur > 0 ? b.spend / b.pur : null; }

  // أنهي مراحل الرحلة متسجلة فعلاً في الحساب (على كل التاريخ اللي اتسحب):
  // «إضافة للسلة» طبيعي تبقى أكتر من الشراء — لو أقل، الحدث غالباً مش متركّب صح فبنتجاهله
  function trackingOf(total) {
    return {
      pur: total.pur >= 5,
      atc: total.atc >= Math.max(5, total.pur),
      ic: total.ic >= Math.max(5, 0.8 * total.pur),
      imp: total.imp > 0,
      clicks: total.clicks > 0
    };
  }
  // تكلفة الطلب = الإنفاق ÷ الطلبات = حاصل ضرب مقلوبات معدّلات المراحل:
  //   (الإنفاق/الظهور) × (الظهور/النقرات) × (النقرات/السلة) × (السلة/الدفع) × (الدفع/الشراء)
  // فأي تغيّر في تكلفة الطلب بيتوزع *بالظبط* على المراحل (بالـ log) — مفيش جزء «مش متفسّر» في الحسبة.
  // مرحلة مش متسجلة بتتدمج في اللي بعدها (مثلاً «الشراء من الزوار» بدل «الشراء بعد بدء الدفع»)
  function stagesFor(tr) {
    var s = [];
    if (tr.imp && tr.clicks) {
      s.push({ id: 'reach', k: 'imp', e: 'spend', group: 'before' });
      s.push({ id: 'ctr', k: 'clicks', e: 'imp', group: 'before' });
    } else if (tr.clicks) s.push({ id: 'cpc', k: 'clicks', e: 'spend', group: 'before' });
    var prev = tr.clicks ? 'clicks' : 'spend';
    if (tr.atc) { s.push({ id: 'cart', k: 'atc', e: prev, group: 'after' }); prev = 'atc'; }
    if (tr.ic) { s.push({ id: 'checkout', k: 'ic', e: prev, group: 'after' }); prev = 'ic'; }
    s.push({ id: 'pay', k: 'pur', e: prev, base: prev, group: prev === 'spend' ? 'before' : 'after' });
    return s;
  }
  function stageGroupOf(id) { return (id === 'reach' || id === 'ctr' || id === 'cpc') ? 'before' : 'after'; }
  // معدّل المجموعة كلها: قبل النقرة = نقرات لكل ريال، بعدها = طلبات لكل نقرة
  function groupRateKeys(g, tr) { return g === 'before' ? { k: 'clicks', e: 'spend' } : { k: 'pur', e: tr.clicks ? 'clicks' : 'spend' }; }

  // تذبذب الحساب من يوم ليوم (من غير الفترة الحالية): بنقسّم الأيام اللي فاتت لأسابيع، وجوه كل أسبوع
  // بنقيس بُعد كل يوم عن المتوقع بمعدّل الأسبوع نفسه. ده بيفصل «الطلب بيختلف من يوم ليوم» (عادي)
  // عن «المعدّل نفسه اتغيّر بين أسبوع وأسبوع» (اللي بنحاول نكشفه). محاكاة حسابات ثابتة أثبتت إنه لازم:
  // من غيره كان المحرك بيفسّر تذبذب عادي في الحسابات الكبيرة على إنه تغيّر في ٩٪ من المرات
  function dailyPhi(daily, before, kKey, eKey) {
    var days = daily.filter(function (d) { return d.date < before && d[eKey] > 0; }).sort(function (x, y) { return x.date < y.date ? -1 : 1; });
    var wd = function (d) { var p = d.date.split('-').map(Number); return new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay(); };
    // فرق أيام الأسبوع الثابت (الجمعة أعلى كل أسبوع مثلاً) بيتلغي لما نقارن أسبوع بأسبوع، فمش المفروض يتحسب
    // «تذبذب». معامل لكل يوم من التاريخ كله، مقرّب لـ ١ (كأنه ٢٠ طلب إضافي بمعدل الحساب) عشان ميتبعش الصدفة
    var TK = 0, TE = 0, fk = [0, 0, 0, 0, 0, 0, 0], fe = [0, 0, 0, 0, 0, 0, 0];
    days.forEach(function (d) { TK += d[kKey]; TE += d[eKey]; fk[wd(d)] += d[kKey]; fe[wd(d)] += d[eKey]; });
    var r0 = TE > 0 ? TK / TE : 0;
    var f = fk.map(function (k, i) { return r0 > 0 ? (k + 20) / (r0 * fe[i] + 20) : 1; });
    var num = 0, df = 0;
    for (var i = days.length; i - 7 >= 0; i -= 7) {
      var block = days.slice(i - 7, i), K = 0, Wt = 0;
      block.forEach(function (d) { K += d[kKey]; Wt += d[eKey] * f[wd(d)]; });
      if (K < 5) continue;
      block.forEach(function (d) { var ex = K * d[eKey] * f[wd(d)] / Wt; if (ex > 0) num += (d[kKey] - ex) * (d[kKey] - ex) / ex; });
      df += block.length - 1;
    }
    if (df < 12) return null;
    return Math.min(8, Math.max(1, num / df));
  }

  // تغيّر الطلبات جه معظمه (نصه على الأقل) من تغيّر الإنفاق؟ ln(الطلبات) = ln(الإنفاق) − ln(تكلفة الطلب)
  function spendExplains(a, b) {
    if (!(a.pur > 0 && b.pur > 0 && a.spend > 0 && b.spend > 0) || a.pur === b.pur) return false;
    return Math.log(b.spend / a.spend) / Math.log(b.pur / a.pur) >= 0.5;
  }

  // ---------- العنوان: إيه اللي حصل للطلبات وتكلفتها ----------
  // phiD = تذبذب الحساب اليومي (الاختبار الأساسي «التغيّر حقيقي؟»)، phiH = تذبذبه بين الفترات («غير معتاد؟»)
  // uneven = الفترتين مش زي بعض (lensOf): مجاميعهم مبيتحكمش عليها، والحكم على النسب بس (تكلفة الطلب والعائد ومتوسط القيمة) لأنها
  // مبتتأثرش بعدد الأيام. مفيش أي رقم بيتحوّل لمتوسط أو يتوقّع (قرار صاحب المنتج ٧ نوفمبر ٢٠٢٦)
  function headline(a, b, len, phiD, phiH, W, uneven) {
    // كل فترة بطولها هي: الشهر الماضي ٣١ يوم والشهر اللي قبله ٣٠ (المقارنة بالشهر من ٣ نوفمبر ٢٠٢٦)
    var orders = rateTest(a.pur, a.len || len, b.pur, b.len || len, phiD);
    var eff = rateTest(a.pur, a.spend, b.pur, b.spend, phiD);   // موجب = طلبات أكتر لكل ريال
    // الفترة السابقة لوحدها فيها عشوائية زي الحالية بالظبط، فالمقارنة بيها ضعيفة في الحسابات الصغيرة.
    // متوسط آخر ٤ فترات أثبت بكتير: لو التغيّر حقيقي مقارنةً بيه وفي نفس اتجاه الفرق عن الفترة السابقة،
    // بنعتبره حقيقي (والكلام نفسه بيفضل مقارنةً بالفترة السابقة — الأرقام اللي العميل شايفها)
    var base = bundle(), baseDays = 0;
    W.slice(1, 5).forEach(function (w) { addTo(base, w); baseDays += w.len; });
    var effBase = rateTest(base.pur, base.spend, b.pur, b.spend, phiD);
    var ordBase = rateTest(base.pur, baseDays, b.pur, b.len || len, phiD);
    if (Math.abs(effBase.z) >= Z_REAL && sign(effBase.z) === sign(eff.z) && Math.abs(effBase.z) > Math.abs(eff.z)) eff = { ratio: eff.ratio, z: sign(eff.z) * Z_REAL, viaBase: true };
    if (Math.abs(ordBase.z) >= Z_REAL && sign(ordBase.z) === sign(orders.z) && Math.abs(ordBase.z) > Math.abs(orders.z)) orders = { ratio: orders.ratio, z: sign(orders.z) * Z_REAL, viaBase: true };
    var spendPct = a.spend > 0 ? b.spend / a.spend - 1 : null;
    var ordPct = a.pur > 0 ? b.pur / a.pur - 1 : null;
    var cpaA = cpaOf(a), cpaB = cpaOf(b);
    var cpaPct = (cpaA && cpaB) ? cpaB / cpaA - 1 : null;
    var dOrd = (!uneven && Math.abs(orders.z) >= Z_REAL && ordPct != null && Math.abs(ordPct) >= MIN_PCT) ? sign(orders.z) : 0;
    var dEff = (Math.abs(eff.z) >= Z_REAL && cpaPct != null && Math.abs(cpaPct) >= MIN_PCT) ? sign(eff.z) : 0;
    var dSpend = !uneven && spendPct != null && Math.abs(spendPct) >= SPEND_MOVE ? sign(spendPct) : 0;
    // «ثابتة» = الفرق نفسه صغير، مش «مش متأكدين». تكلفة اتغيّرت ٥٠٪ بس في حدود التذبذب مش «ثابتة» —
    // دي «غير مؤكدة»، والكلام عنها بيقول الرقم وإنه في حدود التذبذب، من غير ما يدّعي سبب
    var flatEff = cpaPct != null && Math.abs(cpaPct) < MIN_PCT;
    var effUncertain = dEff === 0 && cpaPct != null && !flatEff;
    var type;
    if (dEff > 0) type = dOrd > 0 ? 'betterMore' : (dOrd < 0 ? 'lessButEfficient' : (dSpend < 0 ? 'sameForLess' : 'better'));
    else if (dEff < 0) type = dOrd > 0 ? 'moreCostly' : ((dOrd === 0 && dSpend > 0) ? 'spendUpFlat' : 'worse');
    // الإنفاق اتغيّر وتكلفة الطلب ثابتة فعلاً: الطلبات اتحركت معاه بالتناسب — دي حقيقة حسابية مش محتاجة
    // اختبار عدد الطلبات (من غيرها ميزانية اتقصّت للنص كانت بتطلع «مستقر»)
    else if (dSpend !== 0 && ordPct != null && Math.abs(ordPct) >= MIN_PCT && sign(ordPct) === dSpend && spendExplains(a, b)) type = dSpend > 0 ? 'scaled' : 'budgetDown';
    else if (dOrd > 0) type = 'moreOrders';
    else if (dOrd < 0) type = 'fewer';
    // «مستقر» بس لو الفروق نفسها صغيرة؛ فروق كبيرة في حدود التذبذب ليها عنوان صادق تاني
    else type = (Math.abs((!uneven && ordPct) || 0) < 0.2 && Math.abs(cpaPct || 0) < 0.2) ? 'stable' : 'withinNoise';
    var tone = { betterMore: 'good', sameForLess: 'good', better: 'good', scaled: 'good', moreOrders: 'good', worse: 'bad', stable: 'neutral', withinNoise: 'neutral' }[type] || 'mixed';

    // مقارنة بتذبذب الحساب نفسه — بتحدد نبرة الكلام: «غير معتاد» ولا «في حدود تذبذبك»
    var effHist = rateTest(a.pur, a.spend, b.pur, b.spend, phiH);
    // ترتيب تكلفة الطلب الحالية بين كل الفترات اللي فيها طلبات كفاية
    var ranked = W.filter(function (w) { return w.pur >= 3; });
    var rank = null;
    if (ranked.length >= 5 && cpaB && chained(W, W.length)) {
      var better = ranked.filter(function (w) { return cpaOf(w) < cpaB; }).length;
      var worse = ranked.filter(function (w) { return cpaOf(w) > cpaB; }).length;
      if (better === 0) rank = { kind: 'best', n: ranked.length };
      else if (worse === 0) rank = { kind: 'worst', n: ranked.length };
    }
    // التكلفة الحدّية: لو الإنفاق زاد والطلبات زادت أقل منه — كل طلب «إضافي» كلّف كام
    var marginal = null;
    if (dSpend > 0 && b.pur > a.pur && cpaA && dEff < 0) {
      var m = (b.spend - a.spend) / (b.pur - a.pur);
      if (m >= 1.5 * cpaA) marginal = { cpa: m, avg: cpaA };
    }
    // متوسط قيمة الطلب: مفيش قيمة كل طلب لوحده، فبنفترض تفاوت معتاد بين الطلبات (معامل اختلاف ٠٫٨)
    var aov = null;
    if (a.pur >= 10 && b.pur >= 10 && a.rev > 0 && b.rev > 0) {
      var aovA = a.rev / a.pur, aovB = b.rev / b.pur, lnR = Math.log(aovB / aovA);
      var z = lnR / Math.sqrt(PHI_SAMPLING * 0.64 * (1 / a.pur + 1 / b.pur));
      // «مؤكد» بنفس عتبة باقي أرقام الحساب (Z_REAL) — كانت Z_WHERE (٢)، فخلفية «مؤكد» في نفس الشريط كانت بمعيارين (ر٧٢).
      // Z_WHERE لمرحلة بتفسّر تغيّر اتأكد قبلها، ومتوسط قيمة الطلب حكم لوحده على الحساب
      aov = { from: aovA, to: aovB, pct: aovB / aovA - 1, z: z, real: Math.abs(z) >= Z_REAL && Math.abs(aovB / aovA - 1) >= MIN_PCT };
    }
    // المبيعات نفسها (نفس طول الفترتين): نفس اختبار العائد من غير الإنفاق — لون «المبيعات» كان بيتاخد من اختبار تاني (الطلبات أو
    // متوسط القيمة أو العائد)، فطلبات زادت ٥٠٪ ومتوسط قيمة نزل التلت = مبيعات +٢٪ بخلفية «تحسّن مؤكد» (مراجعة المرحلة ٤ ر٧١)
    var rev = null;
    if (a.pur >= 5 && b.pur >= 5 && a.rev > 0 && b.rev > 0) {
      var zV = Math.log(b.rev / a.rev) / Math.sqrt(phiD * 1.64 * (1 / a.pur + 1 / b.pur));
      rev = { pct: b.rev / a.rev - 1, z: zV, dir: !uneven && Math.abs(zV) >= Z_REAL && Math.abs(b.rev / a.rev - 1) >= MIN_PCT ? sign(zV) : 0 };
    }
    // العائد على الإنفاق (قيمة المبيعات ÷ الإنفاق) — الربح أولاً (قرار صاحب المنتج ٧ أكتوبر ٢٠٢٦): العنوان كان بيحكم
    // بعدد الطلبات وتكلفتها بس، فإنفاق اتضاعف ومبيعات نزلت ٢٠٪ طلع «طلبات أكثر» بلون أخضر. المبيعات = عدد الطلبات ×
    // قيمتها، فتذبذبها = تذبذب العدّ (phiD) × (١ + تفاوت قيمة الطلب²) — نفس افتراض متوسط قيمة الطلب فوق (معامل اختلاف ٠٫٨)
    var roas = null;
    if (a.pur >= 5 && b.pur >= 5 && a.rev > 0 && b.rev > 0 && a.spend > 0 && b.spend > 0) {
      var roA = a.rev / a.spend, roB = b.rev / b.spend, zR = Math.log(roB / roA) / Math.sqrt(phiD * 1.64 * (1 / a.pur + 1 / b.pur));
      roas = { from: roA, to: roB, pct: roB / roA - 1, z: zR, dir: Math.abs(zR) >= Z_REAL && Math.abs(roB / roA - 1) >= MIN_PCT ? sign(zR) : 0 };
    }
    // تقسيم تغيّر الطلبات بين «الإنفاق اتغيّر» و«تكلفة الطلب اتغيّرت»: ln(الطلبات) = ln(الإنفاق) − ln(تكلفة الطلب)
    var split = null;
    if (a.pur > 0 && b.pur > 0 && a.spend > 0 && b.spend > 0 && b.pur !== a.pur && (dOrd !== 0 || type === 'scaled' || type === 'budgetDown')) {
      var lo = Math.log(b.pur / a.pur), ls = Math.log(b.spend / a.spend), le = -Math.log(cpaB / cpaA);
      split = { spend: ls / lo, eff: le / lo };
    }
    return {
      type: type, tone: tone, uneven: !!uneven, dOrd: dOrd, dEff: dEff, dSpend: dSpend, flatEff: flatEff, effUncertain: effUncertain, phiDaily: phiD,
      ordersZ: orders.z, effZ: eff.z, spendPct: spendPct, ordPct: ordPct, cpaPct: cpaPct,
      unusual: Math.abs(effHist.z) >= Z_UNUSUAL, histZ: effHist.z, phiHist: phiH,
      rank: rank, marginal: marginal, aov: aov, split: split, roas: roas, rev: rev
    };
  }

  // ---------- لماذا: توزيع تغيّر تكلفة الطلب على مراحل الرحلة ----------
  function decompose(stages, a, b) {
    var parts = [], total = 0;
    for (var i = 0; i < stages.length; i++) {
      var s = stages[i];
      if (!(a[s.k] > 0 && a[s.e] > 0 && b[s.k] > 0 && b[s.e] > 0)) return null;
      var ra = a[s.k] / a[s.e], rb = b[s.k] / b[s.e], c = -Math.log(rb / ra);
      parts.push({ id: s.id, base: s.base || s.e, group: s.group, from: ra, to: rb, pct: rb / ra - 1, contrib: c,
        z: rateTest(a[s.k], a[s.e], b[s.k], b[s.e], PHI_SAMPLING).z });
      total += c;
    }
    return { parts: parts, total: total };
  }
  function explainEfficiency(stages, tr, a, b) {
    var d = decompose(stages, a, b);
    if (!d || Math.abs(d.total) < 1e-9) return null;
    var sgn = sign(d.total);   // موجب = تكلفة الطلب زادت (أسوأ)
    var groups = ['before', 'after'].map(function (g) {
      var parts = d.parts.filter(function (p) { return p.group === g; });
      if (!parts.length) return null;
      var keys = groupRateKeys(g, tr);
      var contrib = parts.reduce(function (s, p) { return s + p.contrib; }, 0);
      return { id: g, contrib: contrib, share: contrib / d.total, parts: parts,
        from: a[keys.k] / a[keys.e], to: b[keys.k] / b[keys.e],
        z: rateTest(a[keys.k], a[keys.e], b[keys.k], b[keys.e], PHI_SAMPLING).z };
    }).filter(Boolean);
    // المجموعة «بتفسّر» التغيّر لو: نفس اتجاهه، ٣٠٪ منه على الأقل، وتغيّرها نفسه حقيقي
    var pickStages = function (g, dir) {
      return g.parts.filter(function (p) {
        return sign(p.contrib) === dir && Math.abs(p.contrib) >= 0.4 * Math.abs(g.contrib) && Math.abs(p.z) >= Z_WHERE;
      }).sort(function (x, y) { return Math.abs(y.contrib) - Math.abs(x.contrib); }).slice(0, 2);
    };
    var drivers = groups.filter(function (g) { return sign(g.contrib) === sgn && Math.abs(g.share) >= SHARE_DRIVER && Math.abs(g.z) >= Z_WHERE; });
    drivers.forEach(function (g) { g.stages = pickStages(g, sgn); });
    // عامل «عكسي» ظاهر: اتحرك عكس النتيجة وقلّل أثرها (مثلاً: الوصول غلي، بس الزوار اشتروا أكتر)
    var counters = groups.filter(function (g) { return sign(g.contrib) === -sgn && Math.abs(g.contrib) >= 0.2 * Math.abs(d.total) && Math.abs(g.z) >= Z_WHERE; });
    counters.forEach(function (g) { g.stages = pickStages(g, -sgn); });
    return {
      dir: sgn > 0 ? 'worse' : 'better', pct: Math.exp(d.total) - 1, parts: d.parts, groups: groups,
      drivers: drivers, counters: counters,
      kind: drivers.length === 1 ? drivers[0].id : (drivers.length === 2 ? 'both' : 'spread')
    };
  }

  // ---------- التقسيمات: هل التغيّر عام ولا محصور؟ ----------
  // نوع كل تقسيم بيحدد مين المسؤول والأسباب المعتادة (جدول PLAYBOOK)
  // platform = المنصة نفسها (Meta / Google / Snapchat) في عرض «كل المنصات»؛ gDevice وnetwork من Google
  var DIM_KIND = { platform: 'ads', campaign: 'ads', adset: 'ads', ad: 'ads', placement: 'ads', publisher: 'ads', network: 'ads',
    country: 'market', region: 'market', age: 'audience', gender: 'audience', device: 'device', impDevice: 'device', gDevice: 'device' };
  // لو أكتر من تقسيم بيقول نفس الحاجة (دولة الكويت = حملات الكويت) بنفضّل الأوضح لصاحب المتجر.
  // «المنصة» الأول: «النزول في Snapchat بس» أوضح إجابة ممكنة لصاحب المتجر
  var DIM_ORDER = ['platform', 'country', 'campaign', 'placement', 'publisher', 'network', 'impDevice', 'device', 'gDevice', 'age', 'gender', 'region', 'adset', 'ad'];
  var SKIP_KEYS = { unknown: 1, '': 1 };

  // ---------- هدف الحملة: مش كل حملة غرضها الطلبات ----------
  // حملة وعي أو تفاعل أو رسائل بتجيب طلبات قليلة بطبيعتها — الحكم عليها بعدد الطلبات غلط، وكمان بتشوّه مقارنة
  // الأجزاء. اتقاس على حساب حقيقي: حملة وعي كلها على إنستغرام نزّلت معدل النقر فيه لـ ٠٫٥٦٪ بدل ١٫٤٣٪،
  // فطلع «إنستغرام أضعف من فيسبوك» وهو في الحقيقة أقوى.
  // الأهداف (seg.goal في تقسيمات الحملات): sales وtraffic بيتحكم عليهم بالطلبات؛ awareness وengagement
  // وmessages وleads وapp لأ. جزء من غير هدف = sales (زي الأول بالظبط).
  // تقسيم scope: 'judged' = المنصة شالت منه حملات الأهداف التانية قبل ما ترجّعه (Meta بتعمل كده) —
  // بيتقارن بإجمالي الحساب من غيرها (Wj)، مش بالإجمالي كله
  var JUDGED_GOALS = { sales: 1, traffic: 1 };
  var OTHER_MIX = 0.03;   // لو حملات الأهداف التانية ≥ ٣٪ من الإنفاق: التقسيم اللي أرقامه مخلوطة بيها مبيتحكمش عليه
  var OTHER_NOTE = 0.05;  // ملاحظة لصاحب المتجر لو ≥ ٥٪ من إنفاق الفترة الحالية
  function judged(goal) { return !goal || !!JUDGED_GOALS[goal]; }
  // أرقام حملات الأهداف التانية في كل فترة، من أدق تقسيم فيه أهداف (المجموعات الإعلانية ← الحملات ← الإعلانات)
  // + إنفاق كل هدف في الفترة الحالية. null = مفيش معلومات أهداف خالص
  function otherOf(dims) {
    var src = null;
    ['adset', 'campaign', 'ad'].some(function (id) { src = dims.filter(function (d) { return d.id === id && d.goals; })[0]; return !!src; });
    if (!src) return null;
    var n = src.segs.length ? src.segs[0].w.length : 0, w = [], goals = {};
    for (var i = 0; i < n; i++) w.push(bundle());
    src.segs.forEach(function (s) {
      if (judged(s.goal)) return;
      s.w.forEach(function (b, i) { if (b && i < n) addTo(w[i], b); });
      if (s.w[0] && s.w[0].spend > 0) goals[s.goal] = (goals[s.goal] || 0) + s.w[0].spend;
    });
    return { w: w, goals: goals };
  }
  // التقسيم بالحملات (أو المجموعات أو الإعلانات) من غير حملات الأهداف التانية — ده اللي بيتحكم عليه
  function judgedView(dim, Wj) {
    return coverDim({ id: dim.id, kind: dim.kind, scope: 'judged', goals: true, segs: dim.segs.filter(function (s) { return judged(s.goal); }) }, Wj);
  }

  // التقسيم ينفع للحقل ده؟ مجموع التقسيمات لازم يطابق إجمالي الحساب (±١٠٪) في كل فترة فيها أرقام كفاية
  function dimCovers(dim, W, field) {
    // الأجزاء المجهولة («unknown») مش بتتحلل بس بتدخل في المطابقة — هي جزء من الإجمالي فعلاً
    var segs = dim.coverSegs || dim.segs;
    var n = Math.min(segs.length ? segs[0].w.length : 0, W.length), any = false;
    for (var i = 0; i < n; i++) {
      var tot = W[i][field];
      if (!(tot >= 5)) continue;
      any = true;
      var s = 0;
      segs.forEach(function (sg) { s += (sg.w[i] && sg.w[i][field]) || 0; });
      if (s < 0.9 * tot || s > 1.1 * tot) return false;
    }
    return any;
  }
  // تقسيم فيه جزء واحد بياخد ٩٥٪ من الإنفاق (كل الإعلانات على iPhone مثلاً) مفيهوش حاجة تتقارن
  function dimInformative(dim) {
    var tot = 0, top = 0;
    dim.segs.forEach(function (sg) {
      var s = ((sg.w[0] && sg.w[0].spend) || 0) + ((sg.w[1] && sg.w[1].spend) || 0);
      tot += s; if (s > top) top = s;
    });
    return tot > 0 && top / tot < 0.95 && dim.segs.length >= 2;
  }
  // الأجزاء بس (المطابقة بعدين بـ coverDim — لأن التقسيم «judged» محتاج إجمالي الحساب من غير الأهداف التانية الأول)
  function prepareDims(dims) {
    return (dims || []).filter(function (d) { return d && d.segs && d.segs.length; }).map(function (d) {
      var all = d.segs.map(function (s) { return { key: s.key, name: s.name, goal: s.goal || null, w: (s.w || []).map(bundle) }; });
      var segs = all.filter(function (s) { return !SKIP_KEYS[String(s.key).toLowerCase()]; });
      return { id: d.id, kind: DIM_KIND[d.id] || 'ads', segs: segs, coverSegs: all, scope: d.scope === 'judged' ? 'judged' : 'all',
        goals: segs.some(function (s) { return !!s.goal; }) };
    });
  }
  function coverDim(dim, W) {
    dim.cover = { pur: dimCovers(dim, W, 'pur'), atc: dimCovers(dim, W, 'atc'), ic: dimCovers(dim, W, 'ic'), clicks: dimCovers(dim, W, 'clicks'), imp: dimCovers(dim, W, 'imp'), spend: dimCovers(dim, W, 'spend') };
    dim.informative = dimInformative(dim);
    return dim;
  }
  function dimRank(id) { var i = DIM_ORDER.indexOf(id); return i < 0 ? 99 : i; }

  // التغيّر في معدّل (k لكل e) بين الفترة السابقة (w[1]) والحالية (w[0]) — اتوزّع إزاي على أجزاء التقسيم؟
  //  - «مزيج»: الأجزاء نفسها ما اتغيّرتش، بس الميزانية راحت لجزء أضعف/أقوى
  //  - «محصور»: جزء واحد بيفسّر ٧٠٪ من التغيّر والباقي ثابت
  //  - «عام»: أجزاء بتمثّل ٦٠٪ من الحجم اتحركت كلها في نفس الاتجاه
  function localize(dim, k, e) {
    if (!dim.informative || !dim.cover[k] || !dim.cover[e]) return null;
    var rows = dim.segs.map(function (s) { return { s: s, A: s.w[1] || bundle(), B: s.w[0] || bundle() }; });
    var EA = 0, EB = 0, KA = 0, KB = 0;
    rows.forEach(function (x) { EA += x.A[e]; EB += x.B[e]; KA += x.A[k]; KB += x.B[k]; });
    if (!(EA > 0 && EB > 0 && KA > 0 && KB > 0)) return null;
    var RA = KA / EA, RB = KB / EB, total = Math.log(RB / RA);
    if (Math.abs(total) < 1e-9) return null;
    var dir = sign(total);
    // الأجزاء الصغيرة معدّلها القديم متذبذب — بنقرّبه لمتوسط الحساب (انكماش) عشان ميطلعش «مزيج» وهمي
    var m = EA * 0.05;
    rows.forEach(function (x) {
      x.ra = (x.A[k] + RA * m) / (x.A[e] + m);
      x.rb = x.B[e] > 0 ? x.B[k] / x.B[e] : x.ra;
      x.shareA = x.A[e] / EA; x.shareB = x.B[e] / EB;
      x.z = rateTest(x.A[k], x.A[e], x.B[k], x.B[e], PHI_SAMPLING).z;
      x.num = x.B[e] * (x.rb - x.ra);
    });
    var Rmix = rows.reduce(function (s, x) { return s + x.B[e] * x.ra; }, 0) / EB;
    var mix = Math.log(Rmix / RA), within = Math.log(RB / Rmix);
    var numTot = rows.reduce(function (s, x) { return s + x.num; }, 0);
    rows.forEach(function (x) { x.w = numTot !== 0 ? x.num / numTot : 0; });
    var material = rows.filter(function (x) { return x.shareA >= 0.05 || x.shareB >= 0.05; });
    var seg = function (x) { return { key: x.s.key, name: x.s.name, goal: x.s.goal || null, share: x.w, z: x.z, from: x.A[e] > 0 ? x.A[k] / x.A[e] : null, to: x.B[e] > 0 ? x.B[k] / x.B[e] : null, expShare: x.shareB }; };

    // مزيج: نص التغيّر أو أكتر جه من انتقال الميزانية (مش من أداء الأجزاء نفسها)
    if (Math.abs(mix) >= 0.5 * Math.abs(total) && Math.abs(mix) >= Math.log(1.1)) {
      var mover = material.slice().sort(function (x, y) {
        return dir * ((y.shareB - y.shareA) * (y.ra - RA)) - dir * ((x.shareB - x.shareA) * (x.ra - RA));
      })[0];
      if (mover && (mover.shareB - mover.shareA) * (mover.ra - RA) * dir > 0) {
        return { type: 'mix', dim: dim.id, kind: dim.kind, seg: seg(mover), toward: mover.shareB > mover.shareA, segBetter: mover.ra > RA, mixShare: mix / total };
      }
    }
    // محصور: جزء واحد بيفسّر ٧٠٪ على الأقل، تغيّره نفسه حقيقي، ومش هو الحساب كله تقريباً، والباقي ثابت
    var top = material.slice().sort(function (x, y) { return y.w - x.w; })[0];
    if (top && top.w >= 0.7 && sign(top.z) === dir && Math.abs(top.z) >= Z_WHERE && top.shareB <= 0.6) {
      var restA = bundle(), restB = bundle();
      rows.forEach(function (x) { if (x !== top) { addTo(restA, x.A); addTo(restB, x.B); } });
      var zRest = rateTest(restA[k], restA[e], restB[k], restB[e], PHI_SAMPLING).z;
      if (Math.abs(zRest) < Z_WHERE) return { type: 'local', dim: dim.id, kind: dim.kind, seg: seg(top), score: top.w * Math.abs(top.z) };
    }
    // عام: أجزاء بتمثّل ٦٠٪ من الحجم الحالي اتحركت في نفس الاتجاه بنص قوة الحساب على الأقل
    var movers = material.filter(function (x) {
      return sign(x.z) === dir && Math.abs(x.z) >= 1 && x.A[e] > 0 && x.B[e] > 0 && x.rb > 0 && Math.log(x.rb / x.ra) * dir >= 0.5 * Math.abs(total);
    });
    var cover = movers.reduce(function (s, x) { return s + x.shareB; }, 0);
    if (movers.length >= 2 && cover >= 0.6) {
      // جزء جديد (من غير فترة سابقة) مينفعش نقول «التغيّر مظهرش فيه» — مفيش حاجة يتقارن بيها
      var exceptions = material.filter(function (x) { return movers.indexOf(x) < 0 && x.shareB >= 0.1 && x.A[e] > 0; });
      return { type: 'general', dim: dim.id, kind: dim.kind, cover: cover,
        movers: movers.sort(function (x, y) { return y.shareB - x.shareB; }).map(seg), exceptions: exceptions.map(seg) };
    }
    return null;
  }
  // كل التقسيمات: أوضح «محصور» يكسب، وإلا «مزيج»، وإلا «عام» (من الحملات لو ممكن — أسماؤها مفهومة للعميل)
  function locateChange(dims, k, e) {
    var res = dims.map(function (d) { return localize(d, k, e); }).filter(Boolean);
    // الميزانية راحت لحملة وعي (أو جت منها) = ده التفسير، حتى لو تقسيم تاني شايف حاجة «محصورة»:
    // التقسيمات التانية ممكن تكون متفلترة من غير حملات الأهداف التانية، فمش شايفة الانتقال ده أصلاً
    var otherMix = res.filter(function (r) { return r.type === 'mix' && r.seg && !judged(r.seg.goal); })[0];
    if (otherMix) return otherMix;
    var local = res.filter(function (r) { return r.type === 'local'; }).sort(function (x, y) { return (y.score - x.score) || (dimRank(x.dim) - dimRank(y.dim)); });
    if (local.length) return local[0];
    var mix = res.filter(function (r) { return r.type === 'mix'; }).sort(function (x, y) { return dimRank(x.dim) - dimRank(y.dim); });
    if (mix.length) return mix[0];
    var gen = res.filter(function (r) { return r.type === 'general'; }).sort(function (x, y) {
      return (x.dim === 'campaign' ? -1 : 0) - (y.dim === 'campaign' ? -1 : 0) || dimRank(x.dim) - dimRank(y.dim);
    });
    return gen.length ? gen[0] : null;
  }

  // أكبر ٣ مساهمين في فرق المبيعات بين الفترتين (Optmyzr PPC Investigator: «أكبر المساهمين» بعد ما نعرف أي مقياس اتحرك) — الحملات
  // الأول (أسماؤها مفهومة وبتتفتح إعلاناتها)، وإلا المنصات، وإلا الدول. التقسيم لازم مجموعه يطابق إجمالي الحساب (±١٠٪) في الفترتين،
  // والمساهم نصيبه ٥٪ من الفرق على الأقل وفي نفس اتجاهه. f = 'rev' أو 'pur'
  var MOVER_DIMS = ['campaign', 'platform', 'country'], MOVER_MIN = 0.05;
  function salesMovers(dims, W, f) {
    var diff = (W[0][f] || 0) - (W[1][f] || 0);
    if (!diff) return null;
    for (var n = 0; n < MOVER_DIMS.length; n++) {
      var dim = dims.filter(function (d) { return d.id === MOVER_DIMS[n]; })[0];
      if (!dim || dim.segs.length < 2) continue;
      var covers = [0, 1].every(function (i) {
        var tot = W[i][f] || 0, s = 0;
        (dim.coverSegs || dim.segs).forEach(function (sg) { s += (sg.w[i] && sg.w[i][f]) || 0; });
        return tot > 0 && s >= 0.9 * tot && s <= 1.1 * tot;
      });
      if (!covers) continue;
      var list = dim.segs.map(function (s) { return { key: s.key, name: s.name, v: ((s.w[0] && s.w[0][f]) || 0) - ((s.w[1] && s.w[1][f]) || 0) }; })
        .filter(function (x) { return sign(x.v) === sign(diff) && Math.abs(x.v) >= MOVER_MIN * Math.abs(diff); })
        .sort(function (x, y) { return Math.abs(y.v) - Math.abs(x.v); }).slice(0, 3);
      if (list.length) return { dim: dim.id, field: f, list: list };
    }
    return null;
  }

  // ---------- أجزاء أداؤها مختلف بوضوح عن باقي الحساب (مشكلة مستمرة أو فرصة) ----------
  // بنجمع آخر ٣ فترات (الإشارة بتقوى)، وبنقيس كل فترة لوحدها عشان نعرف إذا كانت المشكلة مستمرة.
  function sumWins(s, idx) { var t = bundle(); idx.forEach(function (i) { addTo(t, s.w[i]); }); return t; }
  // جزء بياخد أكتر من ٧٠٪ من الإنفاق مش بيتقارن بـ«باقي الحساب» كمتأخر: الباقي أقلية صغيرة مختلفة بطبيعتها،
  // و«قلّل الإنفاق عليه» معناها توقّف الحساب تقريباً (حساب حقيقي: إنستغرام ٩٣٪ من الإنفاق مقابل فيسبوك ٦٪)
  var UNDER_MAX_SHARE = 0.7;
  // التقسيمات اللي المنصة بتوزّع عليها الإعلانات لوحدها (المواضع، الأجهزة، الشبكات): «أرخص» فيها مش فرصة
  // تتنقل لها ميزانية — المنصة بتديها الحجم اللي يناسب تكلفتها الحدّية. المتأخر فيها بس اللي بيتقال
  // (زي Audience Network اللي بيجيب نقرات من غير سلة)
  var NO_OVER_DIMS = { publisher: 1, placement: 1, device: 1, impDevice: 1, gDevice: 1, network: 1 };
  function segmentGaps(dims, W, stages, idx) {
    var T = bundle(); idx.forEach(function (i) { addTo(T, W[i]); });
    var out = [];
    dims.forEach(function (dim) {
      if (!dim.informative || !dim.cover.pur || !dim.cover.spend) return;
      dim.segs.forEach(function (s) {
        if (s.w.length <= Math.max.apply(null, idx)) return;
        var S = sumWins(s, idx), R = minus(T, S);
        if (!(S.spend > 0 && R.spend > 0 && R.pur >= 10)) return;
        var restCpa = R.spend / R.pur, expected = S.spend / restCpa;
        var share = S.spend / T.spend, curShare = (s.w[idx[0]].spend || 0) / (W[idx[0]].spend || 1);
        // صغير جداً = مفيش فلوس كتير على المحك، ومفيش طلبات متوقعة كفاية للحكم
        if (share < 0.05 || expected < 5 || curShare < 0.03) return;
        var test = rateTest(R.pur, R.spend, S.pur, S.spend, PHI_SAMPLING);
        var ratio = (S.pur / S.spend) / (R.pur / R.spend);
        // المتأخر: الطلبات نفسها لازم تبيّن فرق كبير (نص المعدل أو أقل) ومش صدفة (z ≤ −٢)،
        // والدليل القاطع ممكن ييجي من الطلبات أو من مرحلة واحدة أعدادها أكبر (الإضافة للسلة مثلاً) —
        // جزء فيه ٦ طلبات بدل ٢٣ متوقعة، و٢٦ إضافة للسلة بدل ١٣٠، واضح بالمرحلة أكتر من الطلبات
        var kind = null;
        if (test.z <= -2 && ratio <= 0.5 && Math.max(share, curShare) <= UNDER_MAX_SHARE) kind = 'under';
        else if (test.z >= Z_SEG && ratio >= 2 && curShare <= 0.6 && !NO_OVER_DIMS[dim.id]) kind = 'over';
        if (!kind) return;
        // الربح أولاً (قرار صاحب المنتج ٧ أكتوبر ٢٠٢٦): الطلب الأرخص مش فرصة لو كل ريال فيه بيرجّع أقل من باقي الحساب، والطلب
        // الأغلى مش مشكلة لو بيرجّع أكتر (طلبات أقل بقيمة أعلى). مراجعة المرحلة ٤ (١٧ أكتوبر ٢٠٢٦، محاكاة): حملة طلبها ٢٥ مقابل ٦٦
        // وعائدها ×٤٫١ مقابل ×٦٫٦ كان بيتقال عنها «امنحها حصة أكبر من الميزانية». من غير قيمة مبيعات في الجانبين: بالطلبات زي الأول
        if (S.rev > 0 && R.rev > 0) {
          var roasS = S.rev / S.spend, roasR = R.rev / R.spend;
          if ((kind === 'over' && roasS < roasR) || (kind === 'under' && roasS >= roasR)) return;
        }
        var dirSign = kind === 'under' ? -1 : 1;
        // كل فترة لوحدها: الحالية لازم تأكد (وإلا المشكلة «كانت» مش «موجودة»)، واللي قبلها بتحدد الاستمرار
        var per = idx.map(function (i) {
          var Si = s.w[i], Ri = minus(W[i], Si);
          return (Si.spend > 0 && Ri.spend > 0 && Ri.pur > 0) ? rateTest(Ri.pur, Ri.spend, Si.pur, Si.spend, PHI_SAMPLING) : null;
        });
        if (!(per[0] && per[0].z * dirSign >= 1.5)) return;
        var persistent = per.slice(1).some(function (p) { return p && p.z * dirSign >= 1.5; });
        // الفرصة لازم تكون مستمرة — مش هنقترح نحوّل ميزانية بسبب فترة واحدة حلوة
        if (kind === 'over' && !persistent) return;
        // أنهي مرحلة بيتعطل فيها (للمتأخر): أكبر فرق عن باقي الحساب — ولازم يكون قوي هو كمان
        var stage = null;
        if (kind === 'under') {
          stages.forEach(function (st) {
            if (!dim.cover[st.k] || !dim.cover[st.e]) return;
            if (!(S[st.e] > 0 && R[st.e] > 0 && R[st.k] > 0)) return;
            var tt = rateTest(R[st.k], R[st.e], S[st.k], S[st.e], PHI_SAMPLING);
            var gap = Math.log(((S[st.k] + 0.5) / S[st.e]) / (R[st.k] / R[st.e]));
            if (tt.z <= -3 && gap < 0 && (!stage || gap < stage.gap)) {
              stage = { id: st.id, base: st.base || st.e, gap: gap, z: tt.z, seg: S[st.k] / S[st.e], rest: R[st.k] / R[st.e] };
            }
          });
        }
        // قوة الدليل: الأقوى بين الطلبات والمرحلة (المرحلة بعتبة أعلى نص درجة لأننا بندوّر في كذا مرحلة)
        var strength = Math.max(-test.z, stage ? -stage.z - 0.5 : 0);
        if (kind === 'under' && strength < Z_SEG) return;
        var S0 = s.w[idx[0]], R0 = minus(W[idx[0]], S0);
        out.push({
          kind: kind, dim: dim.id, dimKind: dim.kind, key: s.key, name: s.name, goal: s.goal || null, z: kind === 'under' ? -strength : test.z,
          conf: (kind === 'under' ? strength : test.z) >= Z_SEG_STRONG ? 'high' : 'medium', ratio: ratio,
          spend: S.spend, pur: S.pur, expected: expected, restCpa: restCpa, cpa: cpaOf(S),
          since: W[idx[idx.length - 1]].since, persistent: idx.length > 1 ? persistent : null, stage: stage,
          curSpend: S0.spend, curPur: S0.pur,
          curExcess: R0.pur > 0 ? Math.max(0, S0.spend - S0.pur * (R0.spend / R0.pur)) : null,
          _S: S
        });
      });
    });
    // ثبات المقارنة: الجزء لازم يفضل «أحسن/أسوأ بكتير» حتى لو شلنا من «باقي الحساب» الأجزاء اللي في الاتجاه
    // العكسي في نفس التقسيم. حملة بصفر طلبات بتخلّي أي حملة عادية تبان «أرخص بكتير من الباقي»
    // (حساب حقيقي: ٥٫٥ مقابل ١١ بالمنشور المروَّج، و٥٫٥ مقابل ٨٫٩ من غيره). الأرقام المعروضة بتفضل زي ما هي
    out = out.filter(function (f) {
      var opp = out.filter(function (g) { return g.dim === f.dim && g.kind !== f.kind; });
      if (!opp.length) return true;
      var R = minus(T, f._S);
      opp.forEach(function (g) { R = minus(R, g._S); });
      if (!(R.spend > 0 && R.pur >= 10)) return false;
      var tt = rateTest(R.pur, R.spend, f._S.pur, f._S.spend, PHI_SAMPLING), ratio = (f._S.pur / f._S.spend) / (R.pur / R.spend);
      return f.kind === 'under' ? (tt.z <= -2 && ratio <= 0.5) : (tt.z >= Z_SEG && ratio >= 2);
    });
    out.forEach(function (f) { delete f._S; });
    // نفس المشكلة من تقسيمين (دولة الكويت = حملات الكويت): إنفاق وطلبات متقاربين → واحدة بس، بالتقسيم الأوضح
    out.sort(function (x, y) { return (dimRank(x.dim) - dimRank(y.dim)) || (Math.abs(y.z) - Math.abs(x.z)); });
    var kept = [];
    out.forEach(function (f) {
      var dup = kept.filter(function (k) {
        return k.kind === f.kind && Math.abs(k.spend - f.spend) <= 0.2 * Math.max(k.spend, f.spend) && Math.abs(k.pur - f.pur) <= Math.max(2, 0.2 * Math.max(k.pur, f.pur));
      })[0];
      if (dup) { (dup.alsoAs = dup.alsoAs || []).push({ dim: f.dim, key: f.key, name: f.name }); return; }
      kept.push(f);
    });
    // الأهم الأول: الفلوس اللي على المحك
    kept.sort(function (x, y) {
      var mx = x.kind === 'under' ? x.spend - x.pur * x.restCpa : 0, my = y.kind === 'under' ? y.spend - y.pur * y.restCpa : 0;
      return (x.kind === y.kind ? 0 : (x.kind === 'under' ? -1 : 1)) || (my - mx);
    });
    return kept;
  }

  // ---------- تغيّر حاد في حملة (أو دولة) كبيرة — حتى لو إجمالي الحساب ما اتغيّرش ----------
  // حملة كبيرة ساءت وحملة تانية اتحسنت بنفس القدر = الحساب يبان «مستقر» والمشكلة موجودة.
  // بنفحص الأجزاء الكبيرة بس (١٥٪ من الإنفاق على الأقل)، بعتبة التقسيمات العالية، وبتذبذب الحساب اليومي
  // الأجزاء اللي بتتفحص هنا قليلة (الكبيرة بس: ٢–٥ في العادة)، فعتبتها أقل من فحص كل التقسيمات (٣٫٥)
  var Z_CHANGE = 3;
  var CHANGE_DIMS = { campaign: 1, country: 1 };
  // lenK = أيام فترة المقارنة ÷ أيام الفترة: «الميزانية اتقصت» بتتقاس بالنسبة لعدد الأيام، مش إن الفترة نفسها أقصر
  function segmentChanges(dims, stages, tr, phiD, lenK) {
    var out = [];
    dims.forEach(function (dim) {
      if (!CHANGE_DIMS[dim.id] || !dim.informative || !dim.cover.pur || !dim.cover.spend) return;
      var totA = 0, totB = 0;
      dim.segs.forEach(function (s) { totA += (s.w[1] && s.w[1].spend) || 0; totB += (s.w[0] && s.w[0].spend) || 0; });
      if (!(totA > 0 && totB > 0)) return;
      dim.segs.forEach(function (s) {
        var A = s.w[1], B = s.w[0];
        if (!A || !B || !(A.spend > 0 && B.spend > 0) || A.pur < 10) return;
        if (Math.max(A.spend / totA, B.spend / totB) < 0.15) return;
        // الإنفاق نفسه اتقص للنص أو أكتر = قرار ميزانية مش تغيّر أداء، ومتوقع أقل من ١٠ طلبات = مفيش حكم
        if (B.spend * (lenK || 1) < 0.5 * A.spend || A.pur / A.spend * B.spend < 10) return;
        var test = rateTest(A.pur, A.spend, B.pur, B.spend, Math.max(PHI_SAMPLING, phiD));
        var cpaA = cpaOf(A), cpaB = cpaOf(B);
        if (!(test.z <= -Z_CHANGE && (cpaB == null || cpaB / cpaA >= 1.4))) return;
        // الربح أولاً: تكلفة الطلب علت بس كل ريال لسه بيرجّع زي الأول أو أكتر (طلبات أقل بقيمة أعلى) = مش تراجع بالفلوس
        if (A.rev > 0 && B.rev > 0 && B.rev / B.spend >= A.rev / A.spend) return;
        out.push({ dim: dim.id, dimKind: dim.kind, key: s.key, name: s.name, goal: s.goal || null, share: B.spend / totB, z: test.z,
          cpaFrom: cpaA, cpaTo: cpaB, purFrom: A.pur, purTo: B.pur, spendTo: B.spend, conf: -test.z >= Z_SEG_STRONG ? 'high' : 'medium',
          why: B.pur > 0 ? explainEfficiency(stages, tr, A, B) : null });
      });
    });
    return out.sort(function (a, b) { return a.z - b.z; });
  }

  // ---------- أيام من غير أي مبيعات مسجلة رغم إن الزيارات مستمرة (عطل دفع أو تتبّع) ----------
  // المتوقع من معدّلات الفترات اللي قبلها. الاحتمال إن يوم كامل (أو أيام) يعدّوا صفر بالصدفة = e^(−المتوقع)
  function baseRates(W, from) {
    var t = bundle();
    for (var i = from; i < W.length; i++) addTo(t, W[i]);
    if (!(t.spend > 0) || !(t.pur >= 10)) return null;
    return { pur: t.pur / t.spend, atc: t.atc / t.spend, ic: t.ic / t.spend, clicks: t.clicks / t.spend };
  }
  function zeroRuns(daily, w, base, tr, phi) {
    if (!base) return [];
    // تذبذب الحساب اليومي نفسه: حساب أيامه متقلبة بطبيعتها محتاج «متوقع» أكبر قبل ما يوم صفر يبقى مريب
    phi = Math.max(PHI_SAMPLING, phi || PHI_SAMPLING);
    var days = daily.filter(function (d) { return d.date >= w.since && d.date <= w.until; })
      .sort(function (x, y) { return x.date < y.date ? -1 : 1; });
    var runs = [], cur = null;
    days.forEach(function (d) {
      var zero = !(d.pur > 0) && d.spend > 0;
      if (zero && cur && shiftKey(cur.end, 1) === d.date) { cur.end = d.date; cur.rows.push(d); }
      else if (zero) { cur = { start: d.date, end: d.date, rows: [d] }; runs.push(cur); }
      else cur = null;
    });
    return runs.map(function (r) {
      var s = bundle(); r.rows.forEach(function (d) { addTo(s, d); });
      var expected = s.spend * base.pur;
      if (Math.exp(-expected / phi) > ZERO_RUN_P) return null;
      // الزيارات نفسها وقفت؟ يبقى ده توقف ظهور مش عطل مبيعات — مش مكانه هنا
      if (tr.clicks && s.clicks < 0.5 * s.spend * base.clicks) return null;
      var atcOk = !tr.atc || s.atc >= 0.3 * s.spend * base.atc;
      return { start: r.start, end: r.end, days: r.rows.length, spend: s.spend, clicks: s.clicks, atc: s.atc, ic: s.ic,
        expected: expected, kind: atcOk ? 'cart' : 'site', now: r.end === w.until };
    }).filter(Boolean);
  }

  // ---------- فرصة: تكلفة الطلب أحسن بوضوح من المعتاد، والإنفاق مش أعلى من المعتاد ----------
  function scaleOpportunity(W, phiH) {
    var cur = W[0], hist = W.slice(1).filter(function (w) { return w.pur >= 3; });
    if (hist.length < 3 || cur.pur < 30) return null;
    var pooled = bundle(); hist.forEach(function (w) { addTo(pooled, w); });
    // الإنفاق المعتاد بأيام الفترة: فترة مقارنة مختارة ممكن تكون أطول، فمجموعها مبيتقارنش بمجموع الفترة
    var medCpa = median(hist.map(cpaOf)), medSpend = median(hist.map(function (w) { return w.spend / w.len; })) * cur.len, cpa = cpaOf(cur);
    // المقارنة بتذبذب الحساب نفسه (phiH): الفرصة لازم تكون أكبر من التذبذب المعتاد، مش أسبوع حلو بالصدفة
    var t = rateTest(pooled.pur, pooled.spend, cur.pur, cur.spend, phiH);
    // والفترة اللي قبلها كانت أحسن من المعتاد هي كمان — فرصة ميزانية مبتتبنيش على فترة واحدة
    var prevCpa = cpaOf(W[1]);
    // الربح أولاً: طلب أرخص بقيمة أقل لدرجة إن كل ريال بيرجّع أقل من المعتاد مش فرصة زيادة ميزانية
    var roasOk = !(cur.rev > 0 && pooled.rev > 0) || cur.rev / cur.spend >= pooled.rev / pooled.spend;
    if (roasOk && cpa <= 0.8 * medCpa && t.z >= Z_REAL && cur.spend <= 1.05 * medSpend && prevCpa && prevCpa <= 0.9 * medCpa) {
      return { cpa: cpa, medCpa: medCpa, spend: cur.spend, medSpend: medSpend, z: t.z };
    }
    return null;
  }

  // ---------- المواسم والمناسبات (سياق بس — عمرها ما بتتقال كسبب) ----------
  // c = دولة واحدة، أو قايمة دول، أو '*' للكل. المواسم الطويلة (المدارس، الصيف) بتظهر بس لما فترة تبقى جوه الموسم
  // والتانية برّه — يعني عند بدايته ونهايته، وده بالظبط الوقت اللي بيفسّر فيه فرق
  var GULF = ['SA', 'KW', 'AE', 'QA', 'BH', 'OM'];
  var FIXED_EVENTS = [
    { id: 'saNational', md: '09-23', days: 1, c: 'SA' }, { id: 'saFounding', md: '02-22', days: 1, c: 'SA' },
    { id: 'kwNational', md: '02-25', days: 2, c: 'KW' }, { id: 'aeNational', md: '12-02', days: 2, c: 'AE' },
    { id: 'qaNational', md: '12-18', days: 1, c: 'QA' }, { id: 'bhNational', md: '12-16', days: 2, c: 'BH' },
    // عُمان: ٢٠ و٢١ نوفمبر من ٢٠٢٥ (المرسوم السلطاني ١٥/٢٠٢٥ — قبلها كان ١٨ نوفمبر)
    { id: 'omNational', md: '11-20', days: 2, c: 'OM' },
    { id: 'singles', md: '11-11', days: 1, c: '*' },
    // عيد الأم ٢١ مارس: الشراء بيحصل في الأسبوع اللي قبله (هدايا)، مش في اليوم نفسه
    { id: 'mothersDay', md: '03-15', days: 7, c: '*' },
    // السفر الصيفي في الخليج (منتصف يونيو لآخر أغسطس تقريباً): مبيعات متاجر كتير بتقل
    { id: 'summerTravel', md: '06-20', days: 62, c: GULF },
    // العودة للمدارس: الخليج أواخر أغسطس (الكويت منتصف سبتمبر)، ومصر أواخر سبتمبر — مواعيد تقريبية بتتغير كل سنة
    { id: 'backToSchool', md: '08-10', days: 32, c: GULF }, { id: 'backToSchool', md: '09-01', days: 30, c: 'EG' }
  ];
  var TZ_COUNTRY = { 'Asia/Riyadh': 'SA', 'Asia/Kuwait': 'KW', 'Asia/Dubai': 'AE', 'Asia/Qatar': 'QA', 'Asia/Bahrain': 'BH', 'Asia/Muscat': 'OM', 'Africa/Cairo': 'EG' };
  // التقويم الهجري (أم القرى) من المتصفح نفسه — لو مش مدعوم بنتجاهل رمضان والأعياد بدل ما نخمّن
  var HIJRI = (function () {
    try {
      var f = new Intl.DateTimeFormat('en-u-ca-islamic-umalqura-nu-latn', { timeZone: 'UTC', day: 'numeric', month: 'numeric' });
      return f.resolvedOptions().calendar === 'islamic-umalqura' ? f : null;
    } catch (e) { return null; }
  })();
  function hijriOf(key) {
    if (!HIJRI) return null;
    var p = key.split('-').map(Number);
    var parts = HIJRI.formatToParts(new Date(Date.UTC(p[0], p[1] - 1, p[2], 12)));
    var get = function (t) { var x = parts.filter(function (q) { return q.type === t; })[0]; return x ? parseInt(x.value, 10) : NaN; };
    return { m: get('month'), d: get('day') };
  }
  // الجمعة البيضاء: الجمعة اللي بعد رابع خميس في نوفمبر، لحد الاثنين اللي بعدها
  function isWhiteFridayWeekend(key) {
    var p = key.split('-').map(Number);
    if (p[1] !== 11 && !(p[1] === 12 && p[2] <= 3)) return false;
    var first = new Date(Date.UTC(p[0], 10, 1)).getUTCDay();          // ٠ = الأحد
    var firstThu = 1 + ((4 - first + 7) % 7), fri = firstThu + 21 + 1;  // رابع خميس + ١
    var start = p[0] + '-11-' + (fri < 10 ? '0' : '') + fri;
    return key >= start && key <= shiftKey(start, 3);
  }
  function eventsOn(key, countries) {
    var md = key.slice(5), ids = [];
    FIXED_EVENTS.forEach(function (ev) {
      if (ev.c !== '*' && ![].concat(ev.c).some(function (c) { return countries.indexOf(c) > -1; })) return;
      var start = key.slice(0, 5) + ev.md;
      if (key >= start && key <= shiftKey(start, ev.days - 1) && ids.indexOf(ev.id) < 0) ids.push(ev.id);
    });
    if (isWhiteFridayWeekend(key)) ids.push('whiteFriday');
    if (+key.slice(8) >= 25) ids.push('monthEnd');
    var h = hijriOf(key);
    if (h && h.m === 9) ids.push(h.d >= 20 ? 'ramadanLast' : 'ramadan');
    if (h && h.m === 10 && h.d <= 3) ids.push('eidFitr');
    if (h && h.m === 12 && h.d >= 9 && h.d <= 13) ids.push('eidAdha');
    return ids;
  }
  function eventsIn(w, countries) {
    var count = {};
    for (var k = w.since; k <= w.until; k = shiftKey(k, 1)) eventsOn(k, countries).forEach(function (id) { count[id] = (count[id] || 0) + 1; });
    return count;
  }
  // المناسبات اللي موجودة في فترة ومش موجودة في التانية — «نهاية الشهر» بس لو ٣ أيام منها على الأقل
  function contextOf(W, countries) {
    var a = eventsIn(W[1], countries), b = eventsIn(W[0], countries);
    var enough = function (m, id) { return id === 'monthEnd' ? (m[id] || 0) >= Math.min(3, W[0].len) : !!m[id]; };
    var ids = Object.keys(a).concat(Object.keys(b)).filter(function (id, i, arr) { return arr.indexOf(id) === i; });
    var inCur = ids.filter(function (id) { return enough(b, id) && !a[id]; });
    var inPrev = ids.filter(function (id) { return enough(a, id) && !b[id]; });
    return { inCur: inCur, inPrev: inPrev, cur: Object.keys(b) };
  }
  function countriesOf(dims, tz) {
    var c = dims.filter(function (d) { return d.id === 'country'; })[0], out = [];
    if (c) {
      var tot = 0; c.segs.forEach(function (s) { tot += s.w[0] ? s.w[0].spend : 0; });
      c.segs.forEach(function (s) { if (tot > 0 && s.w[0] && s.w[0].spend / tot >= 0.1) out.push(String(s.key).toUpperCase()); });
    }
    if (!out.length && TZ_COUNTRY[tz]) out.push(TZ_COUNTRY[tz]);
    return out;
  }

  // ---------- ملاحظات صاحب المتجر على تشخيصات سابقة (زر «كان التشخيص صحيحاً؟») ----------
  // كل ملاحظة: { since, until, verdict: 'yes'|'no', reasons: [...], note }. بنستخدمها في حاجتين بس:
  //  ١) سياق: «حسب ملاحظتك، الفترة السابقة كان فيها عرض» — معلومة من صاحب المتجر نفسه، مش استنتاج
  //  ٢) ترتيب الأسباب: السبب اللي حصل قبل كده في المتجر ده بيطلع الأول ومتعلّم عليه
  // النص الحر نفسه مش بيدخل الحسابات (مش بنحاول نفهمه آلياً) — بيتحفظ عشان صاحب المتجر يرجعله
  var REASON_CAUSES = {
    offer: ['offerLess', 'offerNew'], stock: ['stock'], price: ['price'], site: ['siteSlow', 'payFail', 'cartChange'],
    shipping: ['shippingCost', 'marketShipping'], ads: ['targeting', 'weakerCreative', 'fatigue', 'creativeBetter'],
    season: ['season', 'seasonUp'], tracking: ['trackingPur']
  };
  function ownerContext(feedback, W) {
    var inCur = {}, inPrev = {}, seen = {};
    var overlaps = function (f, w) { return f.since <= w.until && f.until >= w.since; };
    (feedback || []).forEach(function (f) {
      if (!f || !/^\d{4}-\d{2}-\d{2}$/.test(f.since || '') || !/^\d{4}-\d{2}-\d{2}$/.test(f.until || '')) return;
      (f.reasons || []).forEach(function (rs) {
        if (!REASON_CAUSES[rs]) return;
        REASON_CAUSES[rs].forEach(function (c) { seen[c] = (seen[c] || 0) + 1; });
        if (overlaps(f, W[0])) inCur[rs] = 1;
        else if (overlaps(f, W[1])) inPrev[rs] = 1;
      });
    });
    return { inCur: Object.keys(inCur), inPrev: Object.keys(inPrev), seen: seen };
  }

  // ---------- المتابعة: اللي اتقال في الفترة اللي فاتت، اتحل؟ (من غير تخزين: بنعيد الحساب على الفترة السابقة) ----------
  // W = الحساب كله (أيام بلا مبيعات)، Wj = من غير حملات الأهداف التانية (مشاكل الأجزاء، زي segmentGaps بالظبط)
  function followUps(daily, W, Wj, dims, stages, tr, phi) {
    var out = [];
    if (W.length >= 3) {
      zeroRuns(daily, W[1], baseRates(W, 2), tr, phi).forEach(function (r) {
        out.push({ type: 'zeroRun', start: r.start, end: r.end, days: r.days, resolved: true });
      });
    }
    if (dims.length && dims[0].segs.length && dims[0].segs[0].w.length >= 3) {
      // مشاكل الأجزاء في الفترة السابقة (بنفس القواعد، على الفترتين اللي قبل الحالية)
      var prevGaps = segmentGapsOn(dims, Wj, stages, [1, 2]);
      prevGaps.filter(function (g) { return g.kind === 'under'; }).forEach(function (g) {
        var s = findSeg(dims, g.dim, g.key), now = s && s.w[0], rest = now && minus(Wj[0], now);
        if (!now) return;
        var status;
        if (now.spend * W[1].len / W[0].len < 0.2 * (s.w[1].spend || 0)) status = 'stopped';
        else if (rest.pur > 0 && now.spend > 0 && (now.pur / now.spend) >= 0.8 * (rest.pur / rest.spend)) status = 'improved';
        else status = 'ongoing';
        out.push({ type: 'segment', dim: g.dim, key: g.key, name: g.name, status: status });
      });
    }
    // «يوم بلا مبيعات» اتحل فعلاً لو الفترة الحالية مفيهاش أيام زيه
    var nowRuns = zeroRuns(daily, W[0], baseRates(W, 1), tr, phi);
    out.forEach(function (f) { if (f.type === 'zeroRun') f.resolved = !nowRuns.length; });
    return out;
  }
  // نسخة من segmentGaps بفترات مختلفة ومن غير شرط الاستمرار (عشان نعرف اللي كان ظاهر في الفترة السابقة)
  function segmentGapsOn(dims, W, stages, idx) { return segmentGaps(dims, W, stages, idx); }
  function findSeg(dims, dimId, key) {
    var d = dims.filter(function (x) { return x.id === dimId; })[0];
    return d ? d.segs.filter(function (s) { return s.key === key; })[0] : null;
  }

  // ---------- «كل المنصات»: دمج أكتر من منصة في مدخل واحد ----------
  // sources: [{ platform: 'meta'|'google'|'snapchat', input }] — بنفس العملة والفترة (الواجهة بتتأكد قبل الدمج).
  //  - الأرقام اليومية بتتجمع بالتاريخ
  //  - تقسيم «المنصة» بيتضاف (أرقام كل منصة في كل فترة) — ده اللي بيكشف «المشكلة في Snapchat بس»
  //  - الحملات بتتحط جنب بعض بمفتاح فيه المنصة («google:123»)، والدول بتتجمع بالرمز —
  //    بس لو كل المنصات رجّعت التقسيم ده (وإلا مجموعه مش هيطابق الإجمالي، والمحرك كان هيشيله أصلاً)
  // أسعار الربط الرسمية بالدولار (وحدات العملة لكل ١ دولار) — قرار صاحب المنتج ٢٥ أكتوبر: جمع المنصات بعملات مختلفة بسعر الربط
  // الرسمي. البنوك المركزية: مؤسسة النقد السعودي ٣٫٧٥، المصرف المركزي الإماراتي ٣٫٦٧٢٥، مصرف قطر المركزي ٣٫٦٤ (مرسوم ٣٤ لسنة
  // ٢٠٠١)، مصرف البحرين المركزي ٠٫٣٧٦، البنك المركزي العُماني ٠٫٣٨٤٥، البنك المركزي الأردني ٠٫٧٠٩. الدينار الكويتي مربوط بسلة
  // عملات والجنيه المصري معوّم — برّه الجدول (مبالغهم بتتعرض جنب بعض من غير جمع)
  var USD_PEG = { USD: 1, SAR: 3.75, AED: 3.6725, QAR: 3.64, BHD: 0.376, OMR: 0.3845, JOD: 0.709 };
  // كام وحدة من «to» في الوحدة الواحدة من «from» — null لو واحدة منهم مش مربوطة
  function pegRate(from, to) {
    from = String(from || '').toUpperCase(); to = String(to || '').toUpperCase();
    if (from === to && from) return 1;
    return USD_PEG[from] && USD_PEG[to] ? USD_PEG[to] / USD_PEG[from] : null;
  }
  // نسخة من مدخل منصة بمبالغ محوّلة (الإنفاق والمبيعات ورقم مبيعات المنصة) — قبل combine لما العملات مختلفة
  function convertInput(input, rate, currency) {
    var money = function (b) { if (!b) return b; var o = Object.assign({}, b); ['spend', 'rev', 'prev'].forEach(function (f) { if (o[f] != null) o[f] = Number(o[f]) * rate; }); return o; };
    return Object.assign({}, input, {
      currency: currency,
      daily: (input.daily || []).map(money),
      dims: (input.dims || []).map(function (d) {
        return d && Object.assign({}, d, { segs: (d.segs || []).map(function (sg) { return Object.assign({}, sg, { w: (sg.w || []).map(money) }); }) });
      })
    });
  }
  function combine(sources) {
    var first = sources[0].input, ws = windowsFor(first.since, first.until, { unit: first.unit, cmp: first.cmp }).slice(0, 3);
    var norm = function (list) { return (list || []).filter(function (d) { return d && d.date; }).map(function (d) { var b = bundle(d); b.date = d.date; return b; }); };
    var byDate = {};
    sources.forEach(function (s) {
      norm(s.input.daily).forEach(function (d) {
        var tt = byDate[d.date] = byDate[d.date] || (function () { var b = bundle(); b.date = d.date; return b; })();
        addTo(tt, d);
      });
    });
    // حملات الأهداف التانية (وعي، تفاعل...) في كل منصة: بتتشال من أرقام «المنصة» عشان مقارنة المنصات
    // تبقى على حملات الطلبات بس، ومجموعها بيروح للمحرك (other) عشان يقارن بإجمالي من غيرها
    var others = sources.map(function (s) { return otherOf(prepareDims(s.input.dims)); });
    var otherW = null, otherGoals = {};
    others.forEach(function (o) {
      if (!o) return;
      otherW = otherW || ws.map(function () { return bundle(); });
      o.w.forEach(function (b, i) { if (i < otherW.length) addTo(otherW[i], b); });
      Object.keys(o.goals).forEach(function (g) { otherGoals[g] = (otherGoals[g] || 0) + o.goals[g]; });
    });
    var dims = [{ id: 'platform', scope: otherW ? 'judged' : 'all', segs: sources.map(function (s, si) {
      var days = norm(s.input.daily), o = others[si];
      return { key: s.platform, name: null, w: ws.map(function (w, i) { var b = sumDays(days, w); return o && o.w[i] ? minus(b, o.w[i]) : b; }) };
    }) }];
    var dimOf = function (input, id) { return (input.dims || []).filter(function (d) { return d && d.id === id; })[0]; };
    if (sources.every(function (s) { return dimOf(s.input, 'campaign'); })) {
      var camps = [];
      sources.forEach(function (s) {
        dimOf(s.input, 'campaign').segs.forEach(function (sg) { camps.push({ key: s.platform + ':' + sg.key, name: sg.name || null, goal: sg.goal || null, w: sg.w }); });
      });
      dims.push({ id: 'campaign', segs: camps });
    }
    if (sources.every(function (s) { return dimOf(s.input, 'country'); })) {
      var byKey = {};
      sources.forEach(function (s) {
        dimOf(s.input, 'country').segs.forEach(function (sg) {
          var key = String(sg.key).toUpperCase();
          var c = byKey[key] = byKey[key] || { key: key, name: null, w: [null, null, null] };
          (sg.w || []).forEach(function (b, i) { if (b && i < 3) c.w[i] = addTo(c.w[i] || bundle(), b); });
        });
      });
      // الدول المدموجة «من غير الأهداف التانية» بس لو كل منصة فيها حملات أهداف تانية رجّعت دولها متفلترة
      var clean = sources.every(function (s, si) {
        var o = others[si];
        return dimOf(s.input, 'country').scope === 'judged' || !o || !o.w.some(function (b) { return b.spend > 0; });
      });
      dims.push({ id: 'country', scope: otherW && clean ? 'judged' : 'all', segs: Object.keys(byKey).map(function (k) { return byKey[k]; }) });
    }
    var out = { since: first.since, until: first.until, currency: first.currency, timezone: first.timezone, unit: first.unit || null, cmp: first.cmp || null, today: first.today || null,
      daily: Object.keys(byDate).sort().map(function (k) { return byDate[k]; }), dims: dims };
    if (otherW) out.other = { w: otherW, goals: otherGoals };
    return out;
  }
  // اللي خاص بمنصة واحدة وبيضيع في الدمج: توقف تسجيل مشتريات منصة (المنصات التانية بتبيع عادي فالإجمالي
  // مش صفر)، ومشاكل تقسيماتها اللي مش في الدمج (المواضع، الأعمار، الأجهزة، الشبكات). بيتضافوا للتقرير المدموج
  // بعلامة المنصة — والأيام اللي الدمج نفسه اكتشفها مش بتتكرر
  function attachPlatforms(rep, list) {
    // «اليوم» لوحده (open) مفيش فيه غير عطل الإنفاق من غير طلبات — ده بالظبط اللي بيضيع لو منصة تانية بتبيع عادي
    if (!rep || (rep.status !== 'ok' && rep.status !== 'open')) return rep;
    var covered = function (z) { return rep.zeroRuns.some(function (c) { return !c.platform && z.start <= c.end && z.end >= c.start; }); };
    list.forEach(function (p) {
      var r = p.report;
      if (!r || (r.status !== 'ok' && r.status !== 'open')) return;
      r.zeroRuns.forEach(function (z) { if (!covered(z)) rep.zeroRuns.push(Object.assign({ platform: p.platform }, z)); });
      if (rep.status === 'ok' && r.status === 'ok') r.segments.filter(function (g) { return g.dim !== 'campaign' && g.dim !== 'country'; })
        .forEach(function (g) { rep.segments.push(Object.assign({ platform: p.platform }, g)); });
    });
    return rep;
  }

  // ---------- التحليل كله ----------
  // input: { since, until، today (تاريخ النهارده بتوقيت الحساب: فترة فيها النهارده لسه مكملتش — البريد مبيبعتوش)، currency، timezone،
  //          daily: [{ date, spend, imp, clicks, atc, ic, pur, rev }] بتغطي كل الفترات (DX.windows)،
  //          dims: [{ id, segs: [{ key, name, w: [الحالية، السابقة، اللي قبلها] }] }] }
  function analyze(input) {
    var ws = windowsFor(input.since, input.until, { unit: input.unit, cmp: input.cmp });
    var daily = (input.daily || []).filter(function (d) { return d && /^\d{4}-\d{2}-\d{2}$/.test(d.date); })
      .map(function (d) { var b = bundle(d); b.date = d.date; return b; });
    var W = ws.map(function (w) { return sumDays(daily, w); });
    // كل فترة بمجموع أيامها الفعلي زي المنصات، حتى لو أطوالها مختلفة. جولة ٧ نوفمبر الأولى كانت بتحوّل فترة المقارنة لمتوسطها اليومي،
    // وصاحب المنتج رفض: «الرقم الفعلي لكل فترة… ليس افتراض متوسط أرقام»، والفرق بيتوضّح في الحكم (lensOf وfinalHead)
    var cur = W[0], prev = W[1];
    var total = W.reduce(function (t, w) { return addTo(t, w); }, bundle());
    var tr = trackingOf(total), lens = lensOf(cur, prev, /^\d{4}-\d{2}-\d{2}$/.test(input.today || '') ? input.today : null);
    var report = {
      since: cur.since, until: cur.until, prevSince: prev.since, prevUntil: prev.until, len: cur.len, lens: lens,
      currency: input.currency || null, cur: cur, prev: prev, windows: W, tracked: tr
    };
    // «لا تُسجَّل مشتريات» بس لو مفيش ولا طلب: فحص حي ٧ نوفمبر ٢٠٢٦ — حساب فيه ٤ طلبات في ٩ أيام طلع عنه «لا تصل إليها أي عمليات
    // شراء» في فترة «اليوم» (نوافذها قصيرة). الطلبات القليلة نتيجتها «البيانات لا تكفي» تحت
    if (!(total.pur > 0)) { report.status = 'noPurchases'; return report; }
    // تذبذب الحساب في التاريخ (من الأقدم للأحدث، من غير الفترة الحالية)
    var phiH = historyPhi(W.slice(1).reverse(), 'pur', 'spend') || PHI_DEFAULT_HIST;
    var phiD = Math.max(PHI_SAMPLING, dailyPhi(daily, cur.since, 'pur', 'spend') || PHI_DEFAULT_HIST);
    // «اليوم» لوحده لسه مخلصش: أرقامه حقائق بتتعرض قصاد أمس كامل زي المنصات، ومفيش حكم قبل ما يكتمل — حتى تكلفة الطلب: الطلب بييجي بعد
    // النقرة بساعات، فأول اليوم بيبان أغلى من غير ما يبقى كده. الاستثناء إنفاق من غير أي طلب: محسوب من الإنفاق نفسه
    if (lens.open && cur.len === 1) {
      report.status = 'open';
      report.zeroRuns = zeroRuns(daily, cur, baseRates(W, 1), tr, phiD);
      return report;
    }
    if (cur.pur + prev.pur < MIN_ORDERS) { report.status = 'insufficient'; report.orders = cur.pur + prev.pur; return report; }
    report.status = 'ok';
    var stages = stagesFor(tr);
    // التذبذب بين الفترات عمره ما يبقى أقل من اليومي (الفترة مجموع أيام متذبذبة)
    phiH = Math.max(phiH, phiD);
    report.phiHist = phiH; report.phiDaily = phiD;
    report.head = headline(prev, cur, cur.len, phiD, phiH, W, lens.uneven);
    var dims = prepareDims(input.dims);
    // حملات الأهداف التانية (وعي، تفاعل، رسائل...): أرقامها في كل فترة، و Wj = إجمالي الحساب من غيرها.
    // العنوان والأرقام الإجمالية و«لماذا» على الحساب كله (زي ما صاحب المتجر شايفه في المنصة)،
    // لكن الحكم على الأجزاء («يحتاج قرارك» والفرص والتغيّرات الحادة) على حملات الطلبات بس
    var oth = input.other && Array.isArray(input.other.w) ? { w: input.other.w.map(bundle), goals: input.other.goals || {} } : otherOf(dims);
    var Wj = W.map(function (w, i) {
      var o = oth && oth.w[i];
      if (!o || !(o.spend > 0)) return w;
      var j = minus(w, o); j.since = w.since; j.until = w.until; j.len = w.len;
      return j;
    });
    dims.forEach(function (d) { coverDim(d, d.scope === 'judged' ? Wj : W); });
    report.dims = dims.map(function (d) { return { id: d.id, scope: d.scope, informative: d.informative, cover: d.cover }; });
    var idx = dims.length && dims[0].segs.length && dims[0].segs[0].w.length >= 3 ? [0, 1, 2] : [0, 1];
    // فترات مش متتالية: «أنفق كذا منذ {تاريخ}» كانت هتقول مبلغ الفترات بس كأنه كل الأيام من التاريخ ده — فالفترة الحالية لوحدها
    if (!chained(W, idx.length)) idx = [0];
    var oSpend = 0, tSpend = 0;
    idx.forEach(function (i) { oSpend += (oth && oth.w[i] && oth.w[i].spend) || 0; tSpend += W[i].spend || 0; });
    var otherShare = tSpend > 0 ? oSpend / tSpend : 0;
    // اللي بيتحكم عليه: الحملات من غير الأهداف التانية، والتقسيمات المتفلترة منها، والتقسيمات المخلوطة
    // بس لو الأهداف التانية أقل من ٣٪ (تأثيرها مهمَل)
    var gapDims = [];
    dims.forEach(function (d) {
      if (d.goals) gapDims.push(judgedView(d, Wj));
      else if (d.scope === 'judged' || otherShare < OTHER_MIX) gapDims.push(d);
    });
    var o0 = (oth && oth.w[0] && oth.w[0].spend) || 0, o1 = (oth && oth.w[1] && oth.w[1].spend) || 0;
    if (o0 > 0 || o1 > 0) {
      var campDim = dims.filter(function (d) { return d.id === 'campaign' && d.goals; })[0];
      report.other = { spend: o0, pur: oth.w[0] ? oth.w[0].pur : 0, share: cur.spend > 0 ? o0 / cur.spend : 0, shareAll: otherShare, goals: oth.goals,
        campaigns: campDim ? campDim.segs.filter(function (s) { return !judged(s.goal) && s.w[0] && s.w[0].spend > 0; })
          .sort(function (x, y) { return y.w[0].spend - x.w[0].spend; })
          .map(function (s) { return { key: s.key, name: s.name, goal: s.goal, spend: s.w[0].spend, pur: s.w[0].pur }; }) : [] };
      // الإنفاق اتغيّر كتير، ونصّ التغيير أو أكتر كان في حملات الأهداف التانية (زاد عليها أو اتقص منها) —
      // ده بيفسّر ليه الطلبات ما اتحركتش بنفس نسبة الإنفاق
      var dO = o0 - o1, dT = cur.spend - prev.spend;
      if (!lens.uneven && Math.abs(dT) >= SPEND_MOVE * prev.spend && sign(dO) === sign(dT) && Math.abs(dO) >= 0.5 * Math.abs(dT)) {
        report.other.spendShift = { dir: sign(dT), share: Math.min(1, dO / dT) };
      }
    }

    // لماذا — بس لو تكلفة الطلب اتغيّرت فعلاً
    if (report.head.dEff !== 0) {
      var why = explainEfficiency(stages, tr, prev, cur);
      if (why) {
        // مكان التغيّر: بنفس معدّل المرحلة/المجموعة اللي فسّرته
        var target = why.drivers.length === 1 ? why.drivers[0] : null;
        var keys = null;
        if (target && target.stages && target.stages.length === 1) {
          var st = stages.filter(function (s) { return s.id === target.stages[0].id; })[0];
          keys = { k: st.k, e: st.e };
        } else if (target) keys = groupRateKeys(target.id, tr);
        else keys = { k: 'pur', e: 'spend' };
        why.scope = locateChange(dims, keys.k, keys.e);
      }
      report.why = why;
    }
    report.segments = gapDims.length ? segmentGaps(gapDims, Wj, stages, idx) : [];
    // تغيّرات حادة في حملة/دولة كبيرة — من غير تكرار اللي اتقال في «لماذا» أو «يحتاج قرارك»
    var said = function (dimId, key) {
      var sc = report.why && report.why.scope;
      if (sc && sc.seg && sc.dim === dimId && sc.seg.key === key) return true;
      return report.segments.some(function (s) {
        return (s.dim === dimId && s.key === key) || (s.alsoAs || []).some(function (x) { return x.dim === dimId && x.key === key; });
      });
    };
    report.changes = segmentChanges(gapDims, stages, tr, phiD, prev.len / cur.len).filter(function (c) { return !said(c.dim, c.key); }).slice(0, 2);
    report.zeroRuns = zeroRuns(daily, W[0], baseRates(W, 1), tr, phiD);
    // المشكلة اللي لسه قايمة وظاهرة أصلاً في «يحتاج قرارك» مش بتتكرر في المتابعة
    var shown = function (f) {
      return report.segments.some(function (s) {
        return (s.dim === f.dim && s.key === f.key) || (s.alsoAs || []).some(function (x) { return x.dim === f.dim && x.key === f.key; });
      });
    };
    // «متابعة الفترة السابقة» معناها فترات متتالية بس
    report.followUps = chained(W, 3) ? followUps(daily, W, Wj, gapDims, stages, tr, phiD).filter(function (f) { return !(f.type === 'segment' && f.status === 'ongoing' && shown(f)); }) : [];
    // أكبر المساهمين في فرق المبيعات (أو الطلبات لو مفيش قيمة مبيعات) — «لماذا تغيّرت مبيعاتك؟» (reshapeVerdict)
    report.movers = salesMovers(dims, W, cur.rev > 0 && prev.rev > 0 ? 'rev' : 'pur');
    report.opportunity = prev.until < cur.since ? scaleOpportunity(W, phiH) : null;
    report.context = contextOf(W, countriesOf(dims, input.timezone));
    report.owner = ownerContext(input.feedback, W);
    return report;
  }

  // ---------- التعديلات على الإعلانات ونتيجتها (الملخص التلقائي بالبريد) ----------
  // من سجل تعديلات Meta (/act_x/activities): كل قرار مهم (ميزانية، إيقاف، تشغيل، إطلاق، استهداف، تصميم)
  // بيتحكم عليه بمقارنة العنصر نفسه قبل التعديل وبعده، بعد استبعاد اللي حصل لباقي الحساب في نفس الأيام
  // (لو الحساب كله اتحسّن ٢٠٪ في الأيام دي، التعديل مش هو السبب في الـ٢٠٪ دول) — فرق الفروق.
  // أحداث المراجعة والمعالجة («قيد المراجعة»، «بدأ الظهور»، «جارٍ المعالجة») مش قرارات. كل الأحداث متسجّلة
  // باسم شخص حتى أحداث النظام (اتقاس على حساب حقيقي)، فبنفرّق بنوع الحدث وتفاصيله مش باسم اللي عمله.
  // مفيش حالة محفوظة: كل تعديل بيتحكم عليه في الملخص اللي فيه يومه التالت الكامل بعد التعديل (ولو الطلبات
  // كانت قليلة، تاني مرة في الملخص اللي فيه يومه السابع) — فبيظهر مرة واحدة من غير ما نحفظ أي ملخص.
  var ACT_LEVEL = { CAMPAIGN_GROUP: 'campaign', CAMPAIGN: 'adset', ADGROUP: 'ad' };   // تسمية Meta القديمة
  var ACT_MIN_BUDGET = 0.2;   // تغيير الميزانية أقل من ٢٠٪ مش قرار يستاهل تقييم
  var ACT_MERGE_DAYS = 3;     // تعديلات على نفس العنصر خلال ٣ أيام = حزمة واحدة (مستحيل نفصل أثر كل واحد)
  var ACT_MIN_DAYS = 3;       // أقل عدد أيام كاملة بعد التعديل عشان نحكم
  var ACT_MAX_DAYS = 7;
  var ACT_MIN_ORDERS = 6;     // طلبات العنصر قبل وبعد مع بعض — أقل من كده «البيانات قليلة»
  var ACT_Z = 2;
  var ACT_BIG = Math.log(1.25);   // فرق ٢٥٪ أو أكتر في الكفاءة = «الأرقام اتغيّرت» حتى لو مش حاسم إحصائياً
  var ACT_MIN_SHARE = 0.03;       // تعديل على عنصر أقل من ٣٪ من إنفاق الحساب في نفس الأيام = «أقل أثراً»
  var ACT_SHOW = 6;
  function keyInTz(when, tz) {
    var d = new Date(String(when).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (isNaN(d.getTime())) return null;
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
    catch (e) { return d.toISOString().slice(0, 10); }
  }
  function parseExtra(s) { try { return typeof s === 'string' ? JSON.parse(s) : (s || {}); } catch (e) { return {}; } }
  // حدث واحد من السجل ← قرار (أو null لو مش قرار)
  function actionOf(ev, tz) {
    var level = ev && ACT_LEVEL[ev.object_type], type = String((ev && ev.event_type) || ''), x = parseExtra(ev && ev.extra_data);
    if (!level || !ev.object_id || !ev.event_time) return null;
    var date = keyInTz(ev.event_time, tz);
    if (!date) return null;
    var parent = x.campaign_id && typeof x.campaign_id === 'object' ? (x.campaign_id.new || x.campaign_id.mutation_input) : x.campaign_id;
    var a = { level: level, id: String(ev.object_id), name: ev.object_name || null, actor: ev.actor_name || null, date: date,
      time: String(ev.event_time), parent: level === 'ad' && parent != null ? String(parent) : null };
    if (/_budget$/.test(type)) {
      var o = x.old_value && typeof x.old_value === 'object' ? Number(x.old_value.old_value) : NaN;
      var n = x.new_value && typeof x.new_value === 'object' ? Number(x.new_value.new_value) : NaN;
      if (!(o > 0) || !(n > 0) || Math.abs(n / o - 1) < ACT_MIN_BUDGET) return null;
      a.kind = 'budget'; a.from = o; a.to = n;
      a.lifetime = !/day/i.test(String((x.new_value && x.new_value.additional_value) || ''));
      return a;
    }
    if (/_run_status$/.test(type)) {
      var from = String(x.old_value || ''), to = String(x.new_value || ''), on = /^active$/i, off = /^(inactive|paused)$/i;
      if (on.test(from) && off.test(to)) { a.kind = 'pause'; return a; }
      if (off.test(from) && on.test(to)) { a.kind = 'resume'; return a; }
      return null;
    }
    if (type === 'create_ad' || type === 'create_ad_set' || type === 'create_campaign_group') { a.kind = 'launch'; return a; }
    // استهداف المجموعة بس: Meta بتسجّل نفس التعديل تاني على كل إعلان فيها (update_ad_targets_spec) — حساب حقيقي
    if (type === 'update_ad_set_target_spec' && x.old_value) { a.kind = 'targeting'; return a; }
    if (type === 'update_ad_creative' && x.old_value) { a.kind = 'creative'; return a; }
    return null;
  }
  // التعديلات ← مجموعات: نفس العنصر خلال ٣ أيام = حزمة، والإعلانات الجديدة في نفس المجموعة خلال ٣ أيام = إطلاق واحد.
  // بيرجّع المجموعات اللي ليها مكان في ملخص الفترة [since, until] بس، ومعاها أرقام العناصر اللي محتاجينها
  function actionGroups(events, tz, since, until) {
    var list = (events || []).map(function (e) { return actionOf(e, tz); }).filter(Boolean)
      .sort(function (a, b) { return a.time < b.time ? -1 : (a.time > b.time ? 1 : 0); });
    var open = {}, groups = [];
    list.forEach(function (a) {
      var key = a.kind === 'launch' && a.level === 'ad' && a.parent ? 'ads|' + a.parent : a.level + '|' + a.id;
      var g = open[key];
      if (!g || keyDiffDays(g.first, a.date) > ACT_MERGE_DAYS) {
        g = open[key] = { key: key, level: a.level, ids: [], names: [], kinds: [], events: [], first: a.date, last: a.date, actors: [] };
        groups.push(g);
      }
      if (g.ids.indexOf(a.id) < 0) { g.ids.push(a.id); if (a.name) g.names.push(a.name); }
      if (g.kinds.indexOf(a.kind) < 0) g.kinds.push(a.kind);
      if (a.actor && g.actors.indexOf(a.actor) < 0) g.actors.push(a.actor);
      g.events.push(a);
      g.last = a.date;
    });
    // إطلاق مجموعة إعلانية بيشمل إعلاناتها — منقيّمش إعلاناتها لوحدها تاني
    var launchedSets = {};
    groups.forEach(function (g) { if (g.level === 'adset' && g.kinds.indexOf('launch') > -1) g.ids.forEach(function (id) { launchedSets[id] = g.first; }); });
    groups = groups.filter(function (g) { return !(g.key.indexOf('ads|') === 0 && launchedSets[g.key.slice(4)]); });
    var out = [];
    groups.forEach(function (g) {
      var evs = g.events, lastEv = evs[evs.length - 1];
      if (g.kinds.indexOf('launch') > -1) g.kind = 'launch';
      else if (lastEv.kind === 'pause') g.kind = 'pause';
      else if (g.kinds.length === 1) g.kind = g.kinds[0];
      else g.kind = 'package';
      // الميزانية (لوحدها أو جوه حزمة): من أول قيمة لآخر قيمة — الحزمة اللي فيها زيادة ميزانية بتتقيّم كزيادة
      var budgets = evs.filter(function (e) { return e.kind === 'budget'; });
      if (budgets.length) {
        g.from = budgets[0].from; g.to = budgets[budgets.length - 1].to; g.lifetime = budgets[budgets.length - 1].lifetime;
        if (Math.abs(g.to / g.from - 1) < ACT_MIN_BUDGET) {
          if (g.kind === 'budget') return;   // رفع ورجوع = مفيش قرار صافي
          g.from = g.to = null;
        }
      }
      if (g.kind === 'resume' && evs[0].kind !== 'resume') g.kind = 'package';
      var after = keyDiffDays(g.last, until);   // أيام كاملة بعد آخر تعديل لحد آخر الفترة
      var c3 = shiftKey(g.last, ACT_MIN_DAYS), c7 = shiftKey(g.last, ACT_MAX_DAYS);
      if (g.kind === 'pause') { if (g.last >= since && g.last <= until) { g.stage = 'judge'; out.push(g); } return; }
      if (after < ACT_MIN_DAYS) { if (g.last >= since) { g.stage = 'early'; g.after = after; out.push(g); } return; }
      if (c3 >= since && c3 <= until) { g.stage = 'judge'; out.push(g); return; }
      if (c7 >= since && c7 <= until) { g.stage = 'second'; out.push(g); }
    });
    return out;
  }
  // أقدم يوم محتاجين أرقامه عشان نحكم على المجموعات دي
  function actionsFrom(groups) {
    var min = null;
    groups.forEach(function (g) { var d = shiftKey(g.first, -ACT_MAX_DAYS); if (!min || d < min) min = d; });
    return min;
  }
  function daySum(rows, since, until) {
    var t = { spend: 0, pur: 0, rev: 0, days: keyDiffDays(since, until) + 1 };
    (rows || []).forEach(function (r) { if (r && r.date >= since && r.date <= until) { t.spend += +r.spend || 0; t.pur += +r.pur || 0; t.rev += +r.rev || 0; } });
    return t;
  }
  function restOf(acc, obj) {
    return { spend: Math.max(0, acc.spend - obj.spend), pur: Math.max(0, acc.pur - obj.pur), rev: Math.max(0, acc.rev - obj.rev), days: acc.days };
  }
  // الحكم على مجموعة واحدة بعدد أيام L بعد آخر تعديل (وL قبل أول تعديل)
  function judgeGroup(g, rows, accDaily, L) {
    var B = { since: shiftKey(g.first, -L), until: shiftKey(g.first, -1) }, A = { since: shiftKey(g.last, 1), until: shiftKey(g.last, L) };
    var oB = daySum(rows, B.since, B.until), oA = daySum(rows, A.since, A.until);
    var rB = restOf(daySum(accDaily, B.since, B.until), oB), rA = restOf(daySum(accDaily, A.since, A.until), oA);
    var r = { L: L, B: B, A: A, objB: oB, objA: oA, restB: rB, restA: rA };
    var PHI = PHI_SAMPLING, t;
    if (g.kind === 'pause') {
      // القرار نفسه: العنصر كان أحسن ولا أسوأ من باقي الحساب في الأيام اللي قبل الإيقاف؟
      var expB = rB.pur > 0 && rB.spend > 0 ? oB.spend * rB.pur / rB.spend : 0;
      if (!(oB.spend > 0)) { r.verdict = 'idle'; return r; }
      t = rateTest(rB.pur, rB.spend, oB.pur, oB.spend, PHI);
      r.thin = expB < 3 && oB.pur < 3;
    } else if (g.kind === 'launch' || g.kind === 'resume' || !(oB.spend > 0)) {
      // جديد (أو مكانش بيصرف قبلها): أداؤه بعدها مقارنةً بباقي الحساب في نفس الأيام
      var expA = rA.pur > 0 && rA.spend > 0 ? oA.spend * rA.pur / rA.spend : 0;
      if (!(oA.spend > 0)) { r.verdict = 'noSpend'; return r; }
      r.vsRest = true;
      t = rateTest(rA.pur, rA.spend, oA.pur, oA.spend, PHI);
      r.thin = expA < 3 && oA.pur < 3;
    } else {
      // تعديل على عنصر شغّال: قبل وبعد، بعد استبعاد تغيّر باقي الحساب
      var rf = rB.pur > 0 && rA.pur > 0 && rB.pur + rA.pur >= 10 && rB.spend > 0 && rA.spend > 0 ? (rA.pur / rA.spend) / (rB.pur / rB.spend) : 1;
      r.restFactor = rf;
      if (!(oA.spend > 0)) { r.verdict = 'noSpend'; return r; }
      t = rateTest(oB.pur, oB.spend, oA.pur, oA.spend * rf, PHI);
      r.thin = oB.pur + oA.pur < ACT_MIN_ORDERS;
    }
    r.z = t.z; r.ratio = t.ratio;
    // مش حاسم إحصائياً بس الأرقام اتغيّرت كتير (١٠ طلبات ← ٢ مثلاً): «لا فرق» هنا بتناقض اللي العميل شايفه،
    // فبنقول «اتغيّرت بس لسه منقدرش ننسبها للتعديل» — حساب حقيقي
    var big = t.ratio != null ? Math.abs(Math.log(t.ratio)) > ACT_BIG : (t.z !== 0);
    r.verdict = r.thin ? 'thin' : (t.z >= ACT_Z ? 'better' : (t.z <= -ACT_Z ? 'worse' : (big ? 'unclear' : 'same')));
    return r;
  }
  // objDaily: { رقم العنصر: [{ date, spend, pur, rev }] }، accDaily: أرقام الحساب كله يوم بيوم (نفس daily بتاع analyze)
  function evalActions(groups, objDaily, accDaily, until) {
    var acc = (accDaily || []).map(function (d) { return { date: d.date, spend: +d.spend || 0, pur: +d.pur || 0, rev: +d.rev || 0 }; });
    var out = [];
    (groups || []).forEach(function (g) {
      var rows = [];
      g.ids.forEach(function (id) { (objDaily && objDaily[id] || []).forEach(function (r) { rows.push(r); }); });
      var item = { kind: g.kind, kinds: g.kinds, level: g.level, count: g.ids.length, names: g.names, actors: g.actors,
        first: g.first, last: g.last, from: g.from, to: g.to, lifetime: g.lifetime };
      if (g.stage === 'early') {
        // حجمه: إنفاقه في الأسبوع اللي قبل التعديل وبعده لحد دلوقتي، من إنفاق الحساب في نفس الأيام
        var pre = daySum(rows, shiftKey(g.first, -ACT_MAX_DAYS), shiftKey(g.first, -1)), post = daySum(rows, shiftKey(g.last, 1), until);
        var accE = daySum(acc, shiftKey(g.first, -ACT_MAX_DAYS), until).spend;
        item.verdict = 'early'; item.after = g.after; item.weight = pre.spend + post.spend;
        item.share = accE > 0 ? item.weight / accE : 0; item.minor = item.share < ACT_MIN_SHARE;
        out.push(item);
        return;
      }
      var after = keyDiffDays(g.last, until);
      var r;
      if (g.kind === 'pause') r = judgeGroup(g, rows, acc, ACT_MAX_DAYS);
      else if (g.stage === 'second') {
        // تاني فرصة بس لو أول حكم (بعد ٣ أيام) كان «البيانات قليلة» — غير كده اتقال قبل كده
        if (judgeGroup(g, rows, acc, ACT_MIN_DAYS).verdict !== 'thin') return;
        r = judgeGroup(g, rows, acc, ACT_MAX_DAYS);
      } else {
        r = judgeGroup(g, rows, acc, Math.min(ACT_MAX_DAYS, after));
        if (r.verdict === 'thin' && after < ACT_MAX_DAYS) r.verdict = 'wait';
      }
      if (r.verdict === 'idle') return;   // إيقاف عنصر مكانش بيصرف أصلاً — مالوش أثر
      for (var k in r) item[k] = r[k];
      item.weight = r.objB.spend + r.objA.spend;
      var accS = daySum(acc, r.B.since, g.kind === 'pause' ? r.B.until : r.A.until).spend;
      item.share = accS > 0 ? item.weight / accS : 0;
      item.minor = item.share < ACT_MIN_SHARE;
      out.push(item);
    });
    var rank = { worse: 0, better: 1, unclear: 2, same: 3, wait: 4, thin: 5, noSpend: 6, early: 7 };
    return out.sort(function (a, b) { return (rank[a.verdict] - rank[b.verdict]) || (b.weight - a.weight); });
  }

  // ---------- جدول الأسباب المعتادة ----------
  // المفتاح: المرحلة|نوع النطاق|الاتجاه. المرحلة ممكن تبقى مجموعة (before / after) لما مرحلة واحدة متبانش.
  // نوع النطاق: general (الحساب كله) أو نوع التقسيم (ads / market / audience / device).
  // دي «القائمة الثابتة» — أي سبب مش هنا مش بيتقال للعميل أبداً.
  var PLAYBOOK = {
    'reach|general|worse': { causes: ['competition', 'season', 'targeting'], check: 'season', owner: 'ads' },
    'reach|ads|worse': { causes: ['audienceUsed', 'targeting'], check: 'adsChanges', owner: 'ads' },
    'reach|market|worse': { causes: ['marketCompetition'], check: 'adsChanges', owner: 'ads' },
    'reach|audience|worse': { causes: ['audienceUsed', 'competition'], check: 'audience', owner: 'ads' },
    'reach|device|worse': { causes: ['competition', 'targeting'], check: 'adsChanges', owner: 'ads' },
    'ctr|general|worse': { causes: ['fatigue', 'offerLess', 'weakerCreative'], check: 'newCreatives', owner: 'ads' },
    'ctr|ads|worse': { causes: ['fatigue', 'weakerCreative'], check: 'adsChanges', owner: 'ads' },
    'ctr|market|worse': { causes: ['fatigue', 'audienceFit'], check: 'adsChanges', owner: 'ads' },
    'ctr|audience|worse': { causes: ['fatigue', 'audienceFit'], check: 'audience', owner: 'ads' },
    'ctr|device|worse': { causes: ['fatigue', 'weakerCreative'], check: 'adsChanges', owner: 'ads' },
    'cpc|general|worse': { causes: ['competition', 'fatigue', 'weakerCreative'], check: 'newCreatives', owner: 'ads' },
    'before|general|worse': { causes: ['competition', 'fatigue', 'weakerCreative'], check: 'newCreatives', owner: 'ads' },
    'before|ads|worse': { causes: ['fatigue', 'audienceUsed', 'targeting'], check: 'adsChanges', owner: 'ads' },
    'before|market|worse': { causes: ['marketCompetition', 'fatigue'], check: 'adsChanges', owner: 'ads' },
    'before|audience|worse': { causes: ['fatigue', 'audienceFit'], check: 'audience', owner: 'ads' },
    'before|device|worse': { causes: ['fatigue', 'targeting'], check: 'adsChanges', owner: 'ads' },
    'cart|general|worse': { causes: ['offerLess', 'price', 'stock', 'siteSlow'], check: 'storeAsCustomer', owner: 'store' },
    'cart|ads|worse': { causes: ['mismatch', 'lowIntent'], check: 'adLanding', owner: 'ads' },
    'cart|market|worse': { causes: ['marketCurrency', 'marketShipping', 'marketAvail'], check: 'market', owner: 'ops' },
    'cart|audience|worse': { causes: ['audienceFit', 'lowIntent'], check: 'audience', owner: 'ads' },
    'cart|device|worse': { causes: ['deviceSite'], check: 'device', owner: 'store' },
    'checkout|general|worse': { causes: ['shippingCost', 'cartChange', 'siteSlow'], check: 'cartFlow', owner: 'store' },
    'checkout|ads|worse': { causes: ['lowIntent', 'mismatch'], check: 'adLanding', owner: 'ads' },
    'checkout|market|worse': { causes: ['marketShipping', 'marketCurrency'], check: 'market', owner: 'ops' },
    'checkout|audience|worse': { causes: ['audienceFit', 'shippingCost'], check: 'audience', owner: 'ads' },
    'checkout|device|worse': { causes: ['deviceSite'], check: 'device', owner: 'store' },
    'pay|general|worse': { causes: ['payFail', 'payMethod', 'verifyStep', 'trackingPur'], check: 'orders', owner: 'store' },
    'pay|ads|worse': { causes: ['lowIntent', 'trackingPur'], check: 'orders', owner: 'ads' },
    'pay|market|worse': { causes: ['marketPay', 'marketShipping'], check: 'market', owner: 'ops' },
    'pay|audience|worse': { causes: ['audienceFit', 'payMethod'], check: 'audience', owner: 'ads' },
    'pay|device|worse': { causes: ['devicePay'], check: 'device', owner: 'store' },
    'after|general|worse': { causes: ['offerLess', 'price', 'stock', 'siteSlow', 'payFail'], check: 'storeAsCustomer', owner: 'store' },
    'after|ads|worse': { causes: ['mismatch', 'lowIntent'], check: 'adLanding', owner: 'ads' },
    'after|market|worse': { causes: ['marketCurrency', 'marketShipping', 'marketPay'], check: 'market', owner: 'ops' },
    'after|audience|worse': { causes: ['audienceFit', 'lowIntent'], check: 'audience', owner: 'ads' },
    'after|device|worse': { causes: ['deviceSite', 'devicePay'], check: 'device', owner: 'store' },
    'any|general|worse': { causes: ['offerLess', 'competition', 'fatigue', 'siteSlow'], check: 'storeAsCustomer', owner: 'store' },
    'any|local|worse': { causes: ['segWorse'], check: 'adsChanges', owner: 'ads' },
    'after|general|better': { causes: ['offerNew', 'seasonUp', 'siteBetter'], check: 'whatChanged', owner: 'store' },
    'before|general|better': { causes: ['creativeBetter', 'competitionLess'], check: 'winningAds', owner: 'ads' },
    'any|general|better': { causes: ['offerNew', 'creativeBetter', 'seasonUp'], check: 'whatChanged', owner: 'store' },
    'any|local|better': { causes: ['segBetter'], check: 'segWin', owner: 'ads' }
  };
  // البحث بالترتيب: المرحلة بالظبط ← المجموعة بتاعتها ← نفس المرحلة على الحساب كله ← أي مرحلة
  function playbook(stage, kind, dir) {
    var group = (stage === 'before' || stage === 'after') ? stage : stageGroupOf(stage);
    var local = kind && kind !== 'general' ? 'local' : 'general';
    // تغيّر محصور في جزء واحد: السبب العام للحساب كله (زي «منافسة في السوق») مش مناسب له —
    // فالصف العام للأجزاء («تغيير خاص في ...») قبل صفوف الحساب كله
    var tries = [stage + '|' + kind + '|' + dir, group + '|' + kind + '|' + dir];
    if (local === 'local') tries.push('any|local|' + dir);
    tries.push(stage + '|general|' + dir, group + '|general|' + dir, 'any|general|' + dir);
    for (var i = 0; i < tries.length; i++) if (PLAYBOOK[tries[i]]) return PLAYBOOK[tries[i]];
    return null;
  }

  // =====================================================================
  // الصياغة: من التقرير لكلام (المفاتيح dx.* في i18n.js)
  // =====================================================================
  // كل رقم بيتكتب بدوال core.js (money / fmtNum / fmtRange) عشان يطابق باقي الأداة في اللغتين.
  // الأسماء (حملات، مناطق) بتتعزل اتجاهياً (FSI…PDI) عشان اسم إنجليزي جوه جملة عربية ميلخبطش ترتيبها —
  // وده بيشتغل كمان في النص المنسوخ للواتساب.
  var FSI = '⁨', PDI = '⁩';
  function iso(s) { return FSI + s + PDI; }
  function tOr(key, vars, fallback) { var s = t(key, vars); return s === key ? fallback : s; }
  function pctSign() { return isAr() ? '٪' : '%'; }
  function pctText(x) { return ar(Math.round(Math.abs(x) * 100)) + pctSign(); }
  // معدّل كنسبة مئوية (٠٫٠٨٧ ← «٨٫٧»): خانة عشرية واحدة تحت ١٠
  function rateText(r) {
    var v = r * 100, s = v >= 10 ? String(Math.round(v)) : String(Math.round(v * 10) / 10);
    return ar(s.replace('.', decSep()));
  }
  function pctOf(k, n) { return n > 0 ? rateText(k / n) + pctSign() : '—'; }
  // «طلب واحد» / «طلبين» / «٥ طلبات» / «٢٢ طلباً»
  function ordersText(n) {
    n = Math.round(n || 0);
    if (isAr() && n === 1) return t('dx.ord.1');
    if (isAr() && n === 2) return t('dx.ord.2');
    return fmtNum(n) + ' ' + noun(n, 'n.order');
  }
  // بالعربي كل عنصر بعد الأول بياخد «و»: «أ، وب، وج» — وبالإنجليزي «a, b and c»
  function listText(arr) {
    if (arr.length <= 1) return arr.join('');
    var last = arr[arr.length - 1], head = arr.slice(0, -1);
    if (isAr()) return head.join('، و') + (arr.length > 2 ? '، و' : t('join.and')) + last;
    return head.join(', ') + t('join.and') + last;
  }
  function periodsText(n, len) {
    if (len === 7) return fmtNum(n) + ' ' + noun(n, 'n.week');
    return t('dx.periodsSimilar', { n: fmtNum(n), periods: noun(n, 'n.period') });
  }
  function countryName(code) {
    try { return new Intl.DisplayNames([isAr() ? 'ar' : 'en'], { type: 'region' }).of(String(code).toUpperCase()) || code; }
    catch (e) { return code; }
  }
  // اسم الجزء بلغة صاحب المتجر: «حملة «...»» / «الكويت» / «الفئة العمرية ٢٥–٣٤ سنة» / «ريلز إنستغرام»
  function segName(dim, key, name) {
    var k = String(key), m;
    if (dim === 'platform') return tOr('dx.plat.' + k, null, k);
    // حملة في عرض «كل المنصات»: مفتاحها فيه المنصة («google:123») — بنقول «حملة «...» على Google Ads»
    if (dim === 'campaign' && (m = k.match(/^(meta|google|snapchat):/))) return t('dx.seg.campaignOn', { name: iso(name || k.slice(m[0].length)), plat: t('dx.plat.' + m[1]) });
    if (dim === 'campaign' || dim === 'adset' || dim === 'ad') return t('dx.seg.' + dim, { name: iso(name || k) });
    if (dim === 'gDevice') return tOr('dx.gdev.' + k, null, k);
    if (dim === 'network') return tOr('dx.net.' + k, null, k);
    if (dim === 'country') return countryName(k);
    if (dim === 'age') {
      if ((m = k.match(/^(\d+)-(\d+)$/))) return t('dx.seg.age', { a: ar(m[1]), b: ar(m[2]) });
      if ((m = k.match(/^(\d+)\+$/))) return t('dx.seg.agePlus', { a: ar(m[1]) });
      return k;
    }
    if (dim === 'gender') return tOr('dx.seg.gender.' + k, null, k);
    if (dim === 'publisher') return tOr('dx.pub.' + k, null, k);
    if (dim === 'placement') {
      var p = k.split('|'), pub = tOr('dx.pub.' + p[0], null, p[0] || '');
      return tOr('dx.pos.' + p[1], { pub: pub }, t('dx.pos.other', { pub: pub, pos: p[1] || '' }));
    }
    if (dim === 'device') return tOr('dx.dev.' + k, null, k);
    if (dim === 'impDevice') return tOr('dx.idev.' + k, null, k);
    return iso(name || k);
  }
  // سياق الجملة: اسم الجزء، ولو دولة: وسائل الدفع المعتادة فيها
  function ctxOf(dim, key, name) {
    if (!dim) return { seg: '', country: null };
    return { seg: segName(dim, key, name), country: dim === 'country' ? String(key).toUpperCase() : null };
  }
  function methodsOf(ctx) { return ctx.country ? tOr('dx.pay.' + ctx.country, null, '') : ''; }
  function causeText(id, ctx) {
    var mth = methodsOf(ctx);
    return t('dx.cause.' + id, { seg: ctx.seg || '', methods: mth ? ' (' + mth + ')' : '' });
  }
  // وسائل الدفع بتتذكر في «تحقّق أولاً» بس لو الخلل عند الدفع — مش لو الزوار مبيوصلوش للسلة أصلاً
  var PAY_STAGES = { checkout: 1, pay: 1, after: 1, any: 1 };
  function checkText(id, ctx) {
    if (!ctx.seg && (id === 'adsChanges' || id === 'adLanding')) return t('dx.chk.' + id + 'All');
    var mth = ctx.stage && !PAY_STAGES[ctx.stage] ? '' : methodsOf(ctx);
    return t('dx.chk.' + id, { seg: ctx.seg || '', payHint: mth ? t('dx.payHint', { methods: mth }) : '' });
  }
  // الأسباب اللي صاحب المتجر نفسه قال إنها حصلت قبل كده (زر «كان التشخيص صحيحاً؟») بتطلع الأول ومتعلّم عليها.
  // SEEN بيتملي في بداية compose من التقرير — الترتيب بس اللي بيتغيّر، القائمة نفسها ثابتة من الجدول
  var SEEN = {};
  function applyPlaybook(b, stage, kind, dir, ctx) {
    var pb = playbook(stage, kind, dir);
    if (!pb) return;
    var list = pb.causes.map(function (c, i) { return { id: c, i: i, n: SEEN[c] || 0 }; })
      .sort(function (x, y) { return (y.n - x.n) || (x.i - y.i); });
    b.causes = list.map(function (c) { return causeText(c.id, ctx) + (c.n ? t('dx.cause.seen') : ''); });
    b.check = checkText(pb.check, ctx);
    b.owner = pb.owner;
  }
  // سياق من صاحب المتجر نفسه («حسب ملاحظتك عن الفترة السابقة: عرض أو خصم»)
  function ownerLines(r) {
    var o = r.owner || { inCur: [], inPrev: [] }, out = [];
    var names = function (ids) { return listText(ids.map(function (id) { return t('dx.fb.r.' + id); })); };
    if (o.inPrev.length) out.push(t('dx.ctx.ownerPrev', { list: names(o.inPrev) }));
    if (o.inCur.length) out.push(t('dx.ctx.ownerCur', { list: names(o.inCur) }));
    return out;
  }

  // جملة مرحلة واحدة. p.pct > 0 = المعدّل زاد (أحسن)
  function stageSentence(p) {
    var d = p.pct > 0 ? 'better' : 'worse';
    if (p.id === 'reach' || p.id === 'cpc') return t('dx.st.' + p.id + '.' + d, { pct: pctText(1 / (1 + p.pct) - 1) });
    var vars = { from: rateText(p.from), to: rateText(p.to) };
    if (p.id === 'checkout' || p.id === 'pay') return tOr('dx.st.' + p.id + '.' + p.base + '.' + d, vars, t('dx.st.' + p.id + '.clicks.' + d, vars));
    return t('dx.st.' + p.id + '.' + d, vars);
  }
  // جملة المجموعة كلها: قبل النقرة = تكلفة الزائر، بعدها = «من كل ١٠٠ زائر اشترى...»
  function groupSentence(g) {
    var d = g.to > g.from ? 'better' : 'worse';
    if (g.id === 'before') return t('dx.grp.before.' + d, { pct: pctText(g.from / g.to - 1) });
    // أعداد صحيحة من الناس («٩ من كل ١٠٠» مش «٩٫١»): بنكبّر الأساس لحد ما الرقمين يبقوا ٣ أو أكتر ومختلفين
    var base = 100;
    while (base < 100000 && (Math.min(g.from, g.to) * base < 3 || Math.round(g.from * base) === Math.round(g.to * base))) base *= 10;
    var f = function (r) { return fmtNum(Math.round(r * base)); };
    return t('dx.grp.after.' + d, { base: fmtNum(base), from: f(g.from), to: f(g.to) });
  }
  function groupBullets(g) {
    var out = [];
    if (g.id === 'after') out.push(groupSentence(g));
    (g.stages || []).forEach(function (p) { out.push(stageSentence(p)); });
    if (g.id === 'before' && !(g.stages || []).length) out.push(groupSentence(g));
    return out;
  }

  function kpiList(r, M) {
    var a = r.prev, b = r.cur, h = r.head || {};
    var ch = function (x, y) { return x > 0 ? y / x - 1 : null; };
    var cpaA = cpaOf(a), cpaB = cpaOf(b);
    var aovA = a.pur > 0 && a.rev > 0 ? a.rev / a.pur : null, aovB = b.pur > 0 && b.rev > 0 ? b.rev / b.pur : null;
    var roasA = a.spend > 0 && a.rev > 0 ? a.rev / a.spend : null, roasB = b.spend > 0 && b.rev > 0 ? b.rev / b.spend : null;
    // sig = اتجاه التغيّر لو حقيقي بس (١ / −١)، وإلا صفر — الألوان (أخضر/أحمر) مبتظهرش على تذبذب عادي.
    // soft = اتجاهه لو «مرجّح» (احتمال الصدفة أقل من ٥٪) ومش مؤكد — لون من غير خلفية (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦)
    var lik = function (z, pct) { return pct != null && Math.abs(pct) >= MIN_PCT && chanceTier(pFromZ(z)) === 'likely' ? sign(pct) : 0; };
    var ordPct = ch(a.pur, b.pur), roasPct = roasA && roasB ? roasB / roasA - 1 : null, cpaPct = cpaA && cpaB ? cpaB / cpaA - 1 : null, aovPct = aovA && aovB ? aovB / aovA - 1 : null;
    // الحساب فيه حملات أهداف تانية (وعي، رسائل…) في الفترة دي: العائد وتكلفة الطلب هنا على إنفاق الحساب كله، ومقارنة كل إعلان
    // (alerts.js — «متوسط إعلانات المبيعات في حسابك») على إعلانات المبيعات بس — اسم واضح لكل رقم بدل رقمين مختلفين بنفس الاسم
    // (مراجعة المرحلة ٤، ١٧ أكتوبر ٢٠٢٦: الملخص ×٢ أقل من المستهدف، وكل إعلان «متوسط إعلانات حسابك ×٣»)
    var whole = function (key) { var l = t(key); return r.other && r.other.spend > 0 ? t('dx.kpi.whole', { label: l }) : l; };
    // مجاميع فترتين مش زي بعض (أو يوم لسه مخلصش) من غير لون: الفرق فيها فرق أيام قبل أي حاجة، والنسب هي اللي بتتلوّن.
    // «اليوم» لوحده من غير ألوان خالص: مفيش حكم قبل ما يكتمل
    var uneven = !!(r.lens && r.lens.uneven), openDay = r.status === 'open', totUp = uneven ? null : true, ratioUp = openDay ? null : true, ratioDown = openDay ? null : false;
    // الترتيب بلغة الفلوس (قرار ٧ أكتوبر ٢٠٢٦): صرفت كام ← جالك كام طلب ← بمبيعات كام ← متوسط قيمة الطلب ← العائد ← تكلفة الطلب
    return [
      { id: 'spend', label: t('dx.kpi.spend'), value: M(b.spend), prev: M(a.spend), pct: ch(a.spend, b.spend), sig: 0, goodUp: null },
      { id: 'orders', label: t('dx.kpi.orders'), value: fmtNum(b.pur), prev: fmtNum(a.pur), pct: ordPct, sig: h.dOrd || 0, soft: h.dOrd ? 0 : lik(h.ordersZ, ordPct), goodUp: totUp },
      { id: 'revenue', label: t('dx.kpi.revenue'), value: money(b.rev, r.currency), prev: money(a.rev, r.currency), pct: ch(a.rev, b.rev),
        // لونه من اختبار المبيعات نفسها (headline rev — ر٧١)، و«مرجّح» لو احتمال الصدفة أقل من ٥٪ زي الباقي
        sig: (h.rev && h.rev.dir) || 0, soft: h.rev && !h.rev.dir ? lik(h.rev.z, ch(a.rev, b.rev)) : 0, goodUp: totUp },
      // متوسط قيمة الطلب = المبيعات ÷ الطلبات (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦) — لونه من اختبار متوسط القيمة نفسه
      { id: 'aov', label: t('dx.kpi.aov'), value: aovB ? M(aovB) : '—', prev: aovA ? M(aovA) : '—', pct: aovA && aovB ? aovB / aovA - 1 : null,
        sig: h.aov && h.aov.real ? sign(h.aov.pct) : 0, soft: h.aov && !h.aov.real ? lik(h.aov.z, aovPct) : 0, goodUp: ratioUp },
      // لون العائد من اختبار العائد نفسه (مش من تكلفة الطلب): عائد نزل ٦٠٪ كان بيفضل رمادي لأن تكلفة الطلب في حدود التذبذب
      // الرقمين جنب بعض: لو التقريب لخانة واحدة بيخلّيهم زي بعض وهما مختلفين بيتكتبوا بخانتين (roasVs — نفس قاعدة العائد جنب المستهدف، ر٧٥).
      // فحص حي ١٢ نوفمبر ٢٠٢٦: «×٣٫٦ ↓ ٢٪» وتحته «الشهر السابق: ×٣٫٦» (٣٫٥٩ و٣٫٦٥)
      { id: 'roas', label: whole('dx.kpi.roas'), value: roasB ? roasVs(roasB, roasA) : '—', prev: roasA ? roasVs(roasA, roasB) : '—', pct: roasPct, sig: (h.roas && h.roas.dir) || 0, soft: h.roas && !h.roas.dir ? lik(h.roas.z, roasPct) : 0, goodUp: ratioUp },
      { id: 'cpa', label: whole('dx.kpi.cpa'), value: cpaB ? M(cpaB) : '—', prev: cpaA ? M(cpaA) : '—', pct: cpaPct, sig: h.dEff ? -h.dEff : 0, soft: h.dEff ? 0 : lik(h.effZ, cpaPct), goodUp: ratioDown }
    ];
  }
  // جدول الأدلة (للمسوّق): الفترتين جنب بعض، مرحلة مرحلة
  function evidence(a, b, tr, M) {
    var rows = [], row = function (label, x, y) { rows.push([label, x, y]); };
    row(t('dx.m.spend'), M(a.spend), M(b.spend));
    row(t('dx.m.orders'), fmtNum(a.pur), fmtNum(b.pur));
    row(t('dx.m.cpa'), cpaOf(a) ? M(cpaOf(a)) : '—', cpaOf(b) ? M(cpaOf(b)) : '—');
    if (a.pur > 0 && b.pur > 0 && a.rev > 0 && b.rev > 0) row(t('dx.m.aov'), M(a.rev / a.pur), M(b.rev / b.pur));
    if (tr.imp && a.imp > 0 && b.imp > 0) {
      row(t('dx.m.reach'), M(a.spend / a.imp * 1000), M(b.spend / b.imp * 1000));
      row(t('dx.m.ctr'), pctOf(a.clicks, a.imp), pctOf(b.clicks, b.imp));
    }
    if (a.clicks > 0 && b.clicks > 0) row(t('dx.m.cpc'), M(a.spend / a.clicks), M(b.spend / b.clicks));
    var base = 'clicks';
    if (tr.atc) { row(t('dx.m.cart'), pctOf(a.atc, a.clicks), pctOf(b.atc, b.clicks)); base = 'atc'; }
    if (tr.ic) { row(t('dx.m.checkout'), pctOf(a.ic, a[base]), pctOf(b.ic, b[base])); base = 'ic'; }
    row(t('dx.m.pay'), pctOf(a.pur, a[base]), pctOf(b.pur, b[base]));
    return { head: [t('dx.m.metric'), t('dx.m.prev'), t('dx.m.cur')], rows: rows };
  }

  // «لماذا؟» — التفسير كله في بلوك واحد
  function whyBlock(r, M) {
    var h = r.head, w = r.why, lines = [], bullets = [], after = [];
    // «لماذا؟» بس لو فيه تفسير فعلاً — لو الفرق في حدود التذبذب العنوان «ما الذي تغيّر؟»
    var blk = { kind: 'why', title: t(w ? 'dx.why.title' : 'dx.what.title'), lines: lines, bullets: bullets, after: after, evidence: evidence(r.prev, r.cur, r.tracked, M) };
    // ١) الطلبات: اتغيّرت بسبب الإنفاق ولا بسبب تكلفة الطلب؟
    var up = (h.ordPct || 0) > 0, byBudget = h.type === 'scaled' || h.type === 'budgetDown';
    var spendFact = function () { lines.push(t(h.spendPct > 0 ? 'dx.vol.spend.up' : 'dx.vol.spend.down', { pct: pctText(h.spendPct) })); };
    if (h.split && h.dSpend !== 0) {
      var sp = h.split.spend, ef = h.split.eff;
      if (h.dEff !== 0 && sp < 0) lines.push(t(up ? 'dx.vol.despiteUp' : 'dx.vol.despiteDown', { pct: pctText(h.spendPct) }));
      else if (byBudget || (h.dEff !== 0 && ef < 0.2)) {
        // الإنفاق فسّر معظم تغيّر الطلبات. «وبقيت تكلفة الطلب قريبة من مستواها» بس لو الفرق فعلاً صغير،
        // وإلا «تغيّرها ضمن التذبذب» — عمرنا ما بنقول «ثابتة» على تكلفة اتغيّرت ٣٠٪
        var key = h.flatEff ? (up ? 'dx.vol.spendUp' : 'dx.vol.spendDown') : (h.dEff === 0 ? (up ? 'dx.vol.spendUpMost' : 'dx.vol.spendDownMost') : null);
        if (key) lines.push(t(key, { pct: pctText(h.spendPct) })); else spendFact();
        if (!up) lines.push(t('dx.vol.askBudget'));
      } else if (h.dEff !== 0 && sp >= 0.2) lines.push(t(up ? 'dx.vol.splitUp' : 'dx.vol.splitDown', { sp: pctText(Math.min(1, sp)), ef: pctText(Math.min(1, ef)) }));
      else spendFact();
    } else if (h.dSpend !== 0 && (h.type === 'fewer' || h.type === 'moreOrders')) spendFact();
    if (h.type === 'spendUpFlat') lines.push(t('dx.vol.spendUpFlat', { pct: pctText(h.spendPct) }));
    var shift = r.other && r.other.spendShift;
    if (shift && h.dSpend !== 0) lines.push(t(shift.dir > 0 ? 'dx.vol.otherUp' : 'dx.vol.otherDown', { pct: pctText(shift.share) }));
    // تكلفة الطلب اتحركت كتير بس في حدود تذبذب الحساب: نقول الرقم، ومن غير سبب
    if (!w && h.effUncertain && !byBudget) {
      lines.push(cpaNoiseLine(r, M) || t('dx.eff.uncertain', { from: M(cpaOf(r.prev)), to: M(cpaOf(r.cur)) }));
      // الترتيب بين الفترات حقيقة مش استنتاج — بيتقال حتى لو الفرق نفسه في حدود التذبذب
      if (h.rank) lines.push(t('dx.rank.' + h.rank.kind, { n: periodsText(h.rank.n, r.len) }));
    }
    if (h.marginal) lines.push(t('dx.marginal', { m: M(h.marginal.cpa), avg: M(h.marginal.avg) }));
    // ٢) تكلفة الطلب: إيه اللي اتغيّر، وفين
    if (w) {
      lines.push(t('dx.why.eff.' + w.dir, { pct: pctText(w.pct), from: M(cpaOf(r.prev)), to: M(cpaOf(r.cur)) }));
      // ترتيبها بين الفترات جنب رقمها على طول («وهي أفضل تكلفة طلب في آخر ٩ أسابيع»)
      if (h.rank) lines.push(t('dx.rank.' + h.rank.kind, { n: periodsText(h.rank.n, r.len) }));
      var shareTxt = function (s) { return s >= 0.3 && s <= 0.95 ? t('dx.why.share', { share: pctText(s) }) : ''; };
      if (w.kind === 'after' || w.kind === 'before') {
        lines.push(t('dx.why.' + w.kind, { share: shareTxt(w.drivers[0].share) }));
        groupBullets(w.drivers[0]).forEach(function (s) { bullets.push(s); });
      } else if (w.kind === 'both') {
        lines.push(t('dx.why.both'));
        w.drivers.forEach(function (g) { groupBullets(g).forEach(function (s) { bullets.push(s); }); });
      } else lines.push(t('dx.why.spread'));
      w.counters.forEach(function (g) { after.push(t('dx.why.counter', { text: groupBullets(g).join(' ') })); });
      // عام ولا محصور
      var sc = w.scope, ctx = { seg: '', country: null }, kind = 'general';
      if (sc && sc.type === 'general') {
        var names = sc.movers.slice(0, 3).map(function (s) { return segName(sc.dim, s.key, s.name); });
        var list = sc.movers.length > 3 ? tOr('dx.scope.most.' + sc.dim, null, t('dx.scope.most.any')) : listText(names);
        after.push(t('dx.scope.general', { list: list }));
        if (sc.exceptions.length && sc.movers.length <= 3) after.push(t('dx.scope.except', { list: listText(sc.exceptions.slice(0, 2).map(function (s) { return segName(sc.dim, s.key, s.name); })) }));
      } else if (sc && sc.type === 'local') {
        ctx = ctxOf(sc.dim, sc.seg.key, sc.seg.name); kind = sc.kind;
        after.push(t('dx.scope.local', { share: pctText(Math.min(1, sc.seg.share)), seg: ctx.seg }));
      } else if (sc && sc.type === 'mix') {
        ctx = ctxOf(sc.dim, sc.seg.key, sc.seg.name); kind = sc.kind;
        if (!judged(sc.seg.goal)) after.push(t('dx.scope.mix.other.' + (sc.toward ? 'to' : 'away'), { seg: ctx.seg, goal: t('dx.goal.' + sc.seg.goal) }));
        else after.push(t('dx.scope.mix.' + (sc.toward ? 'to' : 'away') + (sc.segBetter ? 'Good' : 'Bad'), { seg: ctx.seg }));
      }
      // الأسباب المعتادة: أدق مرحلة اتحددت، وإلا المجموعة، وإلا أي مرحلة
      var d0 = w.drivers.length === 1 ? w.drivers[0] : null;
      var stage = d0 ? ((d0.stages && d0.stages.length === 1) ? d0.stages[0].id : d0.id) : 'any';
      ctx.stage = stage;
      // الميزانية راحت لحملة وعي (أو جت منها): ده قرار ميزانية مش مشكلة أداء — مفيش «أسباب معتادة» (تعب الجمهور...)
      if (sc && sc.type === 'mix' && !judged(sc.seg.goal)) { blk.check = t('dx.chk.otherMix', { seg: ctx.seg }); blk.owner = 'ads'; }
      else applyPlaybook(blk, stage, kind, w.dir, ctx);
      // هل ده غير معتاد؟ وترتيبه بين الفترات
      after.push(t(h.unusual ? 'dx.hist.unusual' : 'dx.hist.normal'));
      blk.conf = Math.abs(h.effZ) >= 3 && h.unusual ? 'high' : 'medium';
    }
    if (h.aov && h.aov.real) after.push(t(h.aov.pct > 0 ? 'dx.aov.up' : 'dx.aov.down', { pct: pctText(h.aov.pct), from: M(h.aov.from), to: M(h.aov.to) }));
    // المناسبات: سياق بس
    var c = r.context || { inCur: [], inPrev: [] };
    var evNames = function (ids) { return listText(ids.map(function (id) { return t('dx.event.' + id); })); };
    if (c.inCur.length) after.push(t('dx.ctx.cur', { events: evNames(c.inCur) }));
    if (c.inPrev.length) after.push(t('dx.ctx.prev', { events: evNames(c.inPrev) }));
    ownerLines(r).forEach(function (l) { after.push(l); });
    if (!lines.length && !bullets.length) return null;
    blk.fbKey = 'why';
    if (h.dOrd < 0 && h.dEff === 0 && !blk.check) blk.owner = 'ads';
    return blk;
  }

  // ---------- «لماذا تغيّرت مبيعاتك؟» — البلوك الأساسي للحكم (قرار صاحب المنتج ٢٥ أكتوبر ٢٠٢٦) ----------
  // «سبب الحكم» كان بيكرر أرقام الخانات (العائد وتكلفة الطلب) بجمل وتحفظات، ومبيقولش ليه ولا فين: شرح «ليه» كان بيظهر بس لو تغيّر
  // تكلفة الطلب اتأكد (نادر في حساب بـ ١٠٠–٢٠٠ طلب). المراجع: Google Ads «Explanations» (الأسباب ومعاها توصية)، وOptmyzr PPC
  // Investigator (المقياس اللي اتحرك ← أكبر المساهمين)، وتحليل الفروقات في المحاسبة (الإيراد = كمية × سعر). دلوقتي:
  // (١) التفكيك بالفلوس: المبيعات = الإنفاق ÷ تكلفة الطلب × متوسط قيمة الطلب — حساب دقيق مش اختبار، بطريقة LMDI (نصيب كل عامل =
  // المتوسط اللوغاريتمي للمبيعات × لوغاريتم تغيّر العامل، والأنصبة مجموعها الفرق بالظبط حتى لو العوامل عكس بعض)، (٢) أكبر المساهمين
  // (report.movers)، (٣) شرح المراحل لو تغيّر تكلفة الطلب اتأكد، (٤) السياق (مناسبات، ترتيب الفترة، ملاحظات صاحب المتجر)، (٥) «تحقّق أولاً»
  // بأكبر سبب. من غير قيمة مبيعات: الطلبات = الإنفاق ÷ تكلفة الطلب
  var DRV_MIN = 0.1, DRV_FLAT = 0.03;
  function salesDrivers(r) {
    var a = r.prev, b = r.cur;
    if (!(a && b && a.spend > 0 && b.spend > 0 && a.pur > 0 && b.pur > 0)) return null;
    var rev = a.rev > 0 && b.rev > 0, A = rev ? a.rev : a.pur, B = rev ? b.rev : b.pur;
    var L = Math.abs(B - A) < 1e-9 ? A : (B - A) / Math.log(B / A);
    var parts = [{ id: 'spend', l: Math.log(b.spend / a.spend), from: a.spend, to: b.spend },
      { id: 'cpa', l: -Math.log(cpaOf(b) / cpaOf(a)), from: cpaOf(a), to: cpaOf(b) }];
    if (rev) parts.push({ id: 'aov', l: Math.log((b.rev / b.pur) / (a.rev / a.pur)), from: a.rev / a.pur, to: b.rev / b.pur });
    parts.forEach(function (p) { p.v = L * p.l; });
    return { metric: rev ? 'rev' : 'pur', from: A, to: B, diff: B - A, pct: B / A - 1, flat: Math.abs(B / A - 1) < DRV_FLAT, parts: parts,
      uneven: !!(r.lens && r.lens.uneven), lenNote: lenClause(r) };
  }
  function drvAmount(d, v, M) { return d.metric === 'rev' ? M(Math.abs(v)) : ordersText(Math.abs(v)); }
  // فترتين مش زي بعض: الإنفاق مجموع أيام، فعدد الأيام بيتقال جنب رقمه — حقيقة جنب حقيقة من غير توزيع افتراضي للفرق على الأيام
  function drvPhrase(d, p, M) {
    return t('dx.drv.' + p.id + '.' + (p.to > p.from ? 'up' : 'down'), { v: drvAmount(d, p.v, M), from: M(p.from), to: M(p.to) }) + (p.id === 'spend' ? d.lenNote : '');
  }
  // العوامل اللي بتتقال: ١٠٪ من الفرق على الأقل (ولو الفرق قريب من صفر: ٥٪ من مبيعات الفترة السابقة)، وأكبر عامل في اتجاه الفرق دايماً.
  // العامل العكسي من نص الحد (٥٪): فحص حي ٢٦ أكتوبر (سناب شات) — «نحو ٣٬١٧٥ $… ونحو ٢٬٢٤٨ $…» مجموعهم ٥٬٤٢٣ $ والزيادة ٤٬٩٧٩ $،
  // والفرق (٤٤٤ $ من تكلفة طلب أعلى، ٩٪) كان بيتشال فالأرقام مبتتجمعش لمن يحسبها
  function drvParts(d) {
    var bar = d.flat ? 0.05 * d.from : DRV_MIN * Math.abs(d.diff);
    var big = d.parts.filter(function (p) { return p.v !== 0; }).sort(function (x, y) { return Math.abs(y.v) - Math.abs(x.v); });
    var same = big.filter(function (p) { return sign(p.v) === sign(d.diff) && Math.abs(p.v) >= bar; });
    var counter = big.filter(function (p) { return sign(p.v) !== sign(d.diff) && Math.abs(p.v) >= bar / 2; });
    if (!same.length && !d.flat) {
      var top = d.parts.filter(function (p) { return sign(p.v) === sign(d.diff); }).sort(function (x, y) { return Math.abs(y.v) - Math.abs(x.v); })[0];
      if (top) same = [top];
    }
    return { same: same, counter: counter };
  }
  function driversLine(d, M) {
    var ps = drvParts(d), phr = function (list) { return listText(list.map(function (p) { return drvPhrase(d, p, M); })); };
    var vals = { diff: drvAmount(d, d.diff, M), pct: pctText(d.pct), from: d.metric === 'rev' ? M(d.from) : ordersText(d.from), to: d.metric === 'rev' ? M(d.to) : ordersText(d.to) };
    if (d.flat) {
      // المبيعات زي ما هي ومفيش عامل يتقال: السطر هيكرر خانة المبيعات بس — مفيش سطر
      var all = ps.same.concat(ps.counter).sort(function (x, y) { return Math.abs(y.v) - Math.abs(x.v); });
      return all.length ? t('dx.drv.flat.' + d.metric, vals) + t('dx.drv.flatParts', { parts: phr(all) }) + '.' : null;
    }
    var dir = d.diff < 0 ? 'down' : 'up';
    return t('dx.drv.lead.' + d.metric + '.' + dir, vals) + phr(ps.same) + '.' +
      (ps.counter.length ? ' ' + t('dx.drv.counter.' + dir, { parts: phr(ps.counter) }) : '');
  }
  function moversLine(mv, d, M) {
    var list = mv.list.map(function (x) { return t('dx.drv.mover', { seg: segName(mv.dim, x.key, x.name), v: drvAmount(d, x.v, M) }); });
    return t('dx.drv.movers.' + (d.diff < 0 ? 'down' : 'up'), { list: listText(list) });
  }
  // «تحقّق أولاً» بأكبر عامل — ولتكلفة الطلب: فحص المرحلة اللي اتحددت لو تغيّرها اتأكد (whyBlock)، وإلا الحملات اللي فوق
  function drvCheck(d, top, b, hasMovers) {
    if (!top || d.flat) return null;
    // الإنفاق اختلف مع اختلاف الأيام: «هل خُفّضت ميزانية؟» سؤال مالوش أساس هنا
    if (d.uneven && top.id === 'spend') return null;
    var bad = d.diff < 0;
    if (top.id === 'cpa' && bad && b.check) return { check: b.check, owner: b.owner || 'ads' };
    var key = top.id + (bad ? '' : 'Good') + (top.id === 'cpa' && !hasMovers ? 'All' : '');
    return { check: t('dx.drv.chk.' + key), owner: top.id === 'aov' ? 'store' : 'ads' };
  }
  function reshapeVerdict(b, r, M) {
    var d = salesDrivers(r);
    if (!d) return;
    var h = r.head || {}, w = r.why, mv = d.flat ? null : r.movers, dl = driversLine(d, M), lines = dl ? [dl] : [], bullets = [], after = [];
    if (mv && mv.field === d.metric) lines.push(moversLine(mv, d, M)); else mv = null;
    // الميزانية راحت لحملة وعي أو تفاعل (أو جت منها): ده التفسير الحقيقي — سؤال ميزانية مش مشكلة أداء (whyBlock: dx.chk.otherMix)
    var sc = w && w.scope, otherMix = !!(sc && sc.type === 'mix' && sc.seg && !judged(sc.seg.goal));
    if (otherMix) after.push(t('dx.scope.mix.other.' + (sc.toward ? 'to' : 'away'), { seg: ctxOf(sc.dim, sc.seg.key, sc.seg.name).seg, goal: t('dx.goal.' + sc.seg.goal) }));
    var shift = r.other && r.other.spendShift;
    if (shift && h.dSpend !== 0) after.push(t(shift.dir > 0 ? 'dx.vol.otherUp' : 'dx.vol.otherDown', { pct: pctText(shift.share) }));
    // تكلفة الطلب من أكبر العوامل وتغيّرها اتأكد: من أي مرحلة جه (نفس شرح whyBlock)
    var ps = drvParts(d), top = ps.same[0] || null, cpaMain = ps.same.concat(ps.counter).some(function (p) { return p.id === 'cpa'; });
    if (w && cpaMain && !otherMix) {
      if (w.kind === 'after' || w.kind === 'before') {
        var sh = w.drivers[0].share;
        lines.push(t('dx.drv.stage.' + w.kind, { share: sh >= 0.3 && sh <= 0.95 ? t('dx.why.share', { share: pctText(sh) }) : '' }));
        groupBullets(w.drivers[0]).forEach(function (s) { bullets.push(s); });
      } else if (w.kind === 'both') {
        lines.push(t('dx.drv.stage.both'));
        w.drivers.forEach(function (g) { groupBullets(g).forEach(function (s) { bullets.push(s); }); });
      } else lines.push(t('dx.drv.stage.spread'));
    }
    // السياق: ترتيب تكلفة الطلب بين الفترات، والمناسبات، وملاحظات صاحب المتجر
    if (h.rank) after.push(t('dx.rank.' + h.rank.kind, { n: periodsText(h.rank.n, r.len) }));
    var c = r.context || { inCur: [], inPrev: [] };
    var evNames = function (ids) { return listText(ids.map(function (id) { return t('dx.event.' + id); })); };
    if (c.inCur.length) after.push(t('dx.ctx.cur', { events: evNames(c.inCur) }));
    if (c.inPrev.length) after.push(t('dx.ctx.prev', { events: evNames(c.inPrev) }));
    ownerLines(r).forEach(function (l) { after.push(l); });
    var chk = otherMix ? { check: b.check, owner: 'ads' } : drvCheck(d, top, b, !!mv);
    b.lines = lines; b.bullets = bullets; b.after = after;
    b.check = chk ? chk.check : null;
    if (chk) b.owner = chk.owner;
    // الأسباب المعتادة (اللي بتتعلّم من «هل كان التشخيص صحيحاً؟») ودرجة الثقة: بس مع شرح المراحل
    if (!(w && cpaMain) || otherMix) { b.causes = null; b.conf = null; }
    b.movers = mv;
    b.title = b.verdictTitle = t('dx.drv.title.' + d.metric);
  }

  function segBlock(s, M) {
    var ctx = ctxOf(s.dim, s.key, s.name), name = ctx.seg;
    var title = s.pur === 0 ? t('dx.seg.zero', { seg: name, spend: M(s.spend), since: fmtKey(s.since) })
      : (s.ratio <= 0.34 ? t('dx.seg.few', { seg: name, spend: M(s.spend), since: fmtKey(s.since), orders: ordersText(s.pur) })
        : t('dx.seg.costly', { seg: name, times: I18N.timesPhrase(1 / s.ratio, numAr) }));
    var lines = [t('dx.seg.expected', { orders: ordersText(Math.round(s.expected)) })];
    if (s.stage) {
      var st = s.stage, vars = { seg: name, a: rateText(st.seg), b: rateText(st.rest) };
      if (st.id === 'reach') vars = { seg: name, a: M(1000 / st.seg), b: M(1000 / st.rest) };
      if (st.id === 'cpc') vars = { seg: name, a: M(1 / st.seg), b: M(1 / st.rest) };
      var key = (st.id === 'checkout' || st.id === 'pay') ? 'dx.seg.stage.' + st.id + '.' + st.base : 'dx.seg.stage.' + st.id;
      lines.push(tOr(key, vars, t('dx.seg.stageNone')));
    } else lines.push(t('dx.seg.stageNone'));
    if (s.persistent != null) lines.push(t(s.persistent ? 'dx.seg.persist' : 'dx.seg.new'));
    if (s.alsoAs && s.alsoAs.length) lines.push(t('dx.seg.alsoAs', { list: listText(s.alsoAs.map(function (x) { return segName(x.dim, x.key, x.name); })) }));
    var blk = { kind: 'decision', title: onPlat(s.platform, title), lines: lines, after: [t('dx.seg.decide', { seg: name })], conf: s.conf,
      fbKey: (s.platform ? s.platform + ':' : '') + 'seg:' + s.dim + ':' + s.key, seg: { dim: s.dim, key: s.key, platform: s.platform || null } };
    // الأثر بالفلوس: من غير طلبات = الإنفاق كله، وطلبات أقل من المتوقع = اللي اتصرف زيادة عن تكلفة الطلب في باقي الحساب
    var extra = s.pur === 0 ? s.spend : s.spend - s.pur * s.restCpa;
    if (extra > 0) blk.money = { kind: s.pur === 0 ? 'waste' : 'extra', text: M(extra) };
    ctx.stage = s.stage ? s.stage.id : 'any';
    applyPlaybook(blk, ctx.stage, s.dimKind, 'worse', ctx);
    // حملة هدفها «الزيارات»: المنصة بتدوّر على اللي بيضغط مش اللي بيشتري — ده أول سبب يتقال
    if (s.goal === 'traffic') {
      blk.causes = [causeText('goalTraffic', ctx)].concat(blk.causes || []).slice(0, 3);
      blk.check = checkText('goalTraffic', ctx);
      blk.owner = 'ads';
    }
    return blk;
  }
  // تغيّر حاد في حملة/دولة كبيرة: الرقم، وحجمها من الإنفاق، ومكان التغيّر جوّاها (لو اتحدد)، والأسباب المعتادة
  function changeBlock(c, r, M) {
    var ctx = ctxOf(c.dim, c.key, c.name), lines = [], bullets = [];
    var title = c.cpaTo == null ? t('dx.chg.titleZero', { seg: ctx.seg, orders: ordersText(c.purFrom) })
      : t('dx.chg.title', { seg: ctx.seg, pct: pctText(c.cpaTo / c.cpaFrom - 1) });
    lines.push(c.cpaTo == null ? t('dx.chg.bodyZero', { share: pctText(c.share) })
      : t('dx.chg.body', { from: M(c.cpaFrom), to: M(c.cpaTo), share: pctText(c.share) }));
    var w = c.why, stage = 'any';
    if (w && (w.kind === 'after' || w.kind === 'before')) {
      lines.push(t('dx.why.' + w.kind, { share: '' }));
      groupBullets(w.drivers[0]).forEach(function (s) { bullets.push(s); });
      stage = w.drivers[0].stages && w.drivers[0].stages.length === 1 ? w.drivers[0].stages[0].id : w.kind;
    }
    var after = [];
    if (r.head && (r.head.type === 'stable' || r.head.type === 'withinNoise')) after.push(t('dx.chg.hidden'));
    var blk = { kind: 'watch', title: capFirst(title), lines: lines, bullets: bullets, after: after, conf: c.conf, fbKey: 'chg:' + c.dim + ':' + c.key,
      seg: { dim: c.dim, key: c.key, platform: null } };
    // الأثر بالفلوس: اللي اتصرف زيادة عن تكلفة الطلب بتاعته في الفترة السابقة (من غير طلبات = الإنفاق كله)
    var extra = c.spendTo - (c.purTo || 0) * c.cpaFrom;
    if (extra > 0) blk.money = { kind: c.purTo ? 'extra' : 'waste', text: M(extra) };
    ctx.stage = stage;
    applyPlaybook(blk, stage, c.dimKind, 'worse', ctx);
    return blk;
  }
  // عطل أو مشكلة خاصة بمنصة واحدة في عرض «كل المنصات»: اسم المنصة قبل العنوان («Snapchat: ...»).
  // بالإنجليزي العنوان اللي بيبدأ باسم جزء («campaign “X”: ...») بيبدأ بحرف كبير
  function onPlat(platform, title) { return platform ? t('dx.onPlat', { plat: t('dx.plat.' + platform), text: title }) : capFirst(title); }
  function capFirst(s) { return isAr() || !s ? s : s.charAt(0).toUpperCase() + s.slice(1); }
  function zeroBlock(z, M) {
    var days = z.days === 1 ? fmtKey(z.start) : fmtRange(z.start, z.end);
    // money = الأثر بالفلوس على البند من برّه في «يحتاج انتباهك الآن» (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦)
    return {
      money: z.spend > 0 ? { kind: 'unrecorded', text: M(z.spend) } : null,
      kind: z.now ? 'urgent' : 'watch', conf: 'high', owner: 'tracking', fbKey: (z.platform ? z.platform + ':' : '') + 'zero:' + z.start,
      title: onPlat(z.platform, z.now ? t('dx.zero.titleNow', { since: fmtKey(z.start) }) : t('dx.zero.titlePast', { days: days })),
      lines: [t('dx.zero.body.' + z.kind, { expected: ordersText(Math.round(z.expected)) })],
      check: t('dx.zero.check.' + z.kind, { days: days })
    };
  }
  function oppBlock(r, M) {
    var o = r.opportunity;
    if (!o) return null;
    var lines = [t('dx.opp.scale', { cpa: M(o.cpa), med: M(o.medCpa) })];
    // نهاية الشهر بتتكرر كل شهر، والسفر الصيفي بيقلّل المبيعات — الاتنين مش تفسير لتحسّن
    var ev = (r.context && r.context.cur || []).filter(function (id) { return id !== 'monthEnd' && id !== 'summerTravel'; });
    if (ev.length) lines.push(t('dx.opp.season', { events: listText(ev.map(function (id) { return t('dx.event.' + id); })) }));
    return { kind: 'opportunity', title: t('dx.opp.title'), lines: lines, next: t('dx.opp.check'), owner: 'ads', conf: 'medium', fbKey: 'opp' };
  }
  function overBlock(s, M) {
    var name = segName(s.dim, s.key, s.name);
    return { kind: 'opportunity', title: t('dx.over.title', { seg: name }), conf: s.conf, owner: 'ads', fbKey: 'over:' + s.dim + ':' + s.key,
      lines: [t('dx.over.body', { seg: name, cpa: M(s.cpa), rest: M(s.restCpa) })], next: t('dx.over.check', { seg: name }) };
  }
  // حملات مش هدفها الطلبات (وعي، تفاعل، رسائل...): بنقول إنها موجودة وإننا مش بنحكم عليها بالطلبات —
  // عشان صاحب المتجر يفهم ليه مش ظاهرة في «يحتاج قرارك» رغم إن طلباتها قليلة
  function otherBlock(r, M) {
    var o = r.other;
    if (!o || !(o.share >= OTHER_NOTE)) return null;
    var goals = Object.keys(o.goals || {}).sort(function (x, y) { return o.goals[y] - o.goals[x]; });
    var gl = listText(goals.map(function (g) { return t('dx.goal.' + g); }));
    var names = o.campaigns.slice(0, 3).map(function (c) { return segName('campaign', c.key, c.name); });
    var list = o.campaigns.length > 3 ? t('dx.other.more', { list: listText(names) }) : listText(names);
    var vars = { list: list, goals: gl, spend: money(o.spend, r.currency), share: pctText(o.share) };
    // «فما نحكم على هذه الحملات بعدد الطلبات…» و«طلبات حملات الرسائل في المحادثة…» اتنقلوا للدليل (help.html#summary — مراجعة
    // النصوص الشارحة، الدفعة ٢، ١٣ ديسمبر ٢٠٢٦: العميل ليه الميزة مش الشرح)
    return { kind: 'note', title: t('dx.other.title'), lines: [t(names.length ? 'dx.other.body' : 'dx.other.bodyNoNames', vars)] };
  }
  function followBlock(r) {
    var lines = [];
    (r.followUps || []).forEach(function (f) {
      if (f.type === 'zeroRun' && f.resolved) lines.push(t('dx.follow.zeroResolved', { days: f.days === 1 ? fmtKey(f.start) : fmtRange(f.start, f.end) }));
      if (f.type === 'segment') lines.push(t('dx.follow.seg.' + f.status, { seg: segName(f.dim, f.key, f.name) }));
    });
    return lines.length ? { kind: 'follow', title: t('dx.follow.title'), lines: lines } : null;
  }

  // تغيّر المبيعات ٢٥٪ أو أكتر والطلبات وتكلفتها مش متغيّرة تغيّر مؤكد: سطر صريح بالفلوس، عشان الشرح ميتجاهلش إن المبيعات
  // نزلت (حساب حقيقي: ٢٧٬٥٣٧ ← ١٣٬٢٤٨). seen = حصل تغيّر بالحجم ده قبل كده بين فترتين متتاليتين — مبقاش بيتقال للعميل
  // (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦: «تكررت في حسابك من قبل» بتقلّل من فرق مقلق محتاج انتباه)
  function revShift(r) {
    var a = r.prev, b = r.cur;
    if (!a || !b || !(a.rev > 0) || (r.head && r.head.uneven)) return null;
    var pct = b.rev / a.rev - 1;
    if (Math.abs(pct) < 0.25) return null;
    var size = Math.abs(Math.log(Math.max(b.rev, 1) / a.rev)), seen = false, W = r.windows || [];
    for (var i = 1; i + 1 < W.length; i++) {
      if (W[i + 1].rev > 0 && Math.abs(Math.log(Math.max(W[i].rev, 1) / W[i + 1].rev)) >= size) seen = true;
    }
    return { pct: pct, seen: seen };
  }
  function revenueLine(r, M) {
    var rv = revShift(r);
    if (!rv) return null;
    var a = r.prev, b = r.cur, down = rv.pct < 0, h = r.head;
    var aov = h && h.aov && sign(h.aov.pct) === sign(rv.pct) && Math.abs(h.aov.pct) >= 0.15 ? h.aov : null;
    return t('dx.rev.' + (down ? 'down' : 'up'), { from: M(a.rev), to: M(b.rev), pct: pctText(rv.pct), diff: M(Math.abs(b.rev - a.rev)),
      aov: aov ? t('dx.noise.aov' + (down ? 'Down' : 'Up'), { from: M(aov.from), to: M(aov.to) }) : '' }) + (down ? t('dx.cert.review') : '');
  }

  // z → احتمال من ذيل واحد (عكس zFromP) — تقريب Abramowitz–Stegun ٧٫١٫٢٦ (خطأ أقل من ١٠⁻⁷)
  function pFromZ(z) {
    var x = Math.abs(z || 0) / Math.SQRT2, k = 1 / (1 + 0.3275911 * x);
    return k * (0.254829592 + k * (-0.284496736 + k * (1.421413741 + k * (-1.453152027 + k * 1.061405429)))) * Math.exp(-x * x) / 2;
  }
  // درجة التأكد من نفس اختبار المحرك (z): أقل من ٥٪ = الاتجاه واضح ولم يتأكد، ٥–٢٠٪ = إشارة أولية، ٢٠٪ أو أكتر = رقم
  // بيتقلّب بالقدر ده عادةً بعدد الطلبات ده. «مؤكد» (Z_REAL) بيتقال في العنوان والألوان مش هنا
  function chanceTier(p) { var n = Math.round(p * 100); return n >= 20 ? 'normal' : (n >= 5 ? 'notable' : 'likely'); }
  // الثقة بكلام تجاري (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦: كلمة «الصدفة» ونِسَبها مش مناسبة للعميل) — من غير أرقام احتمالات
  // pct = حجم الفرق: فرق ٢٠٪ أو أكتر ومش مؤكد مبيتقالش عنه «بيتغيّر عادةً بالقدر ده» (مراجعة ١١ أكتوبر ٢٠٢٦ على حساب حقيقي: تكلفة
  // الطلب +٣٢٪ واتقال إنه تغيّر معتاد — نفس شكوى صاحب المنتج) — بيتقال إنه لسه متأكدش
  function certText(z, na, nb, pct) {
    var tier = chanceTier(pFromZ(z));
    if (tier === 'normal' && Math.abs(pct || 0) >= BIG_MOVE) tier = 'normalBig';
    return t('dx.cert.' + tier, { na: fmtNum(na), nb: fmtNum(nb) });
  }
  // نفس جملة التأكد بتتقال مرة واحدة في الشرح، و«يستحق المراجعة» مرة واحدة — ومتتقالش خالص في السطور لو الخلاصة بتقولها
  // (حساب حقيقي ١٠ أكتوبر ٢٠٢٦: «ولأن الفرق كبير…» اتكررت ٣ مرات و«هذه إشارة أولية…» مرتين في نفس الصندوق)
  function onceOnly(lines, r) {
    var v = { na: fmtNum(r.prev ? r.prev.pur : 0), nb: fmtNum(r.cur ? r.cur.pur : 0) };
    var certs = ['likely', 'notable', 'normal', 'normalBig'].map(function (k) { return t('dx.cert.' + k, v); });
    var review = t('dx.cert.review'), inVerdict = lines.indexOf(t('dx.verdict.review')) > -1, seen = {};
    return lines.map(function (l) {
      if (typeof l !== 'string') return l;
      certs.forEach(function (p) {
        if (l.indexOf(p) < 0) return;
        if (seen[p]) l = l.replace(' ' + p, '').replace(p, '');
        seen[p] = true;
      });
      if (l.indexOf(review) > -1) { if (inVerdict || seen.review) l = l.replace(review, ''); seen.review = true; }
      return l;
    });
  }
  // ٢٠٪ أو أكتر = فرق كبير بمقياس البيزنس: لو للأسوأ بنقول إنه يستحق المراجعة الآن حتى لو لسه متأكدش (ملاحظة ١٠ أكتوبر:
  // «الفرق كبير ومع ذلك يقول ضمن التذبذب» — حجم الفرق هو اللي بيحدد الانتباه، والتأكد بيحدد صياغة الثقة بس)
  var BIG_MOVE = 0.2;
  function reviewText(pct, bad) { return bad && Math.abs(pct) >= BIG_MOVE ? t('dx.cert.review') : ''; }
  // سطر تكلفة الطلب: الفرق بالفلوس، ودرجة التأكد — للأحكام الهادية وللتكلفة «غير المؤكدة» في «لماذا؟»
  function cpaNoiseLine(r, M) {
    var a = r.prev, b = r.cur, h = r.head, cpaA = cpaOf(a), cpaB = cpaOf(b);
    if (!cpaA || !cpaB || h.cpaPct == null || h.dEff !== 0) return null;
    var v = { from: M(cpaA), to: M(cpaB), pct: pctText(h.cpaPct) };
    if (Math.abs(h.cpaPct) < MIN_PCT) return t('dx.noise.cpaSmall', v);
    var up = h.cpaPct > 0;
    return t('dx.fact.cpa.' + (up ? 'up' : 'down'), v) + ' ' + certText(h.effZ, a.pur, b.pur, h.cpaPct) + reviewText(h.cpaPct, up);
  }
  function ordersNoiseLine(r) {
    var a = r.prev, b = r.cur, h = r.head;
    if (h.uneven || h.ordPct == null || Math.abs(h.ordPct) < MIN_PCT || h.dOrd !== 0 || h.dSpend !== 0) return null;
    var up = h.ordPct > 0;
    return t('dx.fact.orders.' + (up ? 'up' : 'down'), { from: fmtNum(a.pur), to: fmtNum(b.pur), pct: pctText(h.ordPct) }) + ' ' +
      certText(h.ordersZ, a.pur, b.pur, h.ordPct) + reviewText(h.ordPct, !up);
  }
  // تراجع «واضح الاتجاه» (احتمال الصدفة أقل من ٥٪) بس مش مؤكد ولسه أقل من ٢٠٪: العنوان بيقول «يستحق المتابعة».
  // الربح أولاً: العائد قبل تكلفة الطلب وعدد الطلبات
  function likelyBad(h) {
    var ro = h.roas;
    if (ro && ro.dir === 0 && ro.pct <= -MIN_PCT && ro.z < 0 && chanceTier(pFromZ(ro.z)) === 'likely') return 'likelyRoas';
    if (h.dEff === 0 && h.cpaPct != null && h.cpaPct >= MIN_PCT && h.effZ < 0 && chanceTier(pFromZ(h.effZ)) === 'likely') return 'likelyWorse';
    if (!h.uneven && h.dOrd === 0 && h.dSpend === 0 && h.ordPct != null && h.ordPct <= -MIN_PCT && h.ordersZ < 0 && chanceTier(pFromZ(h.ordersZ)) === 'likely') return 'likelyFewer';
    return null;
  }
  function likelyGood(h) {
    var ro = h.roas, L = function (z) { return chanceTier(pFromZ(z)) === 'likely'; };
    return !!((ro && ro.dir === 0 && ro.pct >= MIN_PCT && ro.z > 0 && L(ro.z)) ||
      (h.dEff === 0 && h.cpaPct != null && h.cpaPct <= -MIN_PCT && h.effZ > 0 && L(h.effZ)) ||
      (!h.uneven && h.dOrd === 0 && h.dSpend === 0 && h.ordPct != null && h.ordPct >= MIN_PCT && h.ordersZ > 0 && L(h.ordersZ)));
  }
  // الفروق الكبيرة (٢٠٪ أو أكتر) اللي لسه متأكدتش، للعنوان — بترتيب الربح: المبيعات، العائد، تكلفة الطلب، الطلبات
  function bigMoves(r, h) {
    var a = r.prev, b = r.cur, bad = [], good = [];
    var add = function (key, pct, goodUp) {
      if (pct == null || !isFinite(pct) || Math.abs(pct) < BIG_MOVE) return;
      ((pct > 0) === goodUp ? good : bad).push(t('dx.move.' + key + (pct > 0 ? '.up' : '.down'), { pct: pctText(pct) }));
    };
    if (a.rev > 0 && b.rev >= 0 && !h.uneven) add('sales', b.rev / a.rev - 1, true);
    if (h.roas) { if (!h.roas.dir) add('roas', h.roas.pct, true); }
    else if (a.rev > 0 && b.rev > 0 && a.spend > 0 && b.spend > 0) add('roas', (b.rev / b.spend) / (a.rev / a.spend) - 1, true);
    if (!h.dEff) add('cpa', h.cpaPct, false);
    if (!h.dOrd && !h.dSpend && !h.uneven) add('orders', h.ordPct, true);
    return { bad: bad, good: good };
  }
  // بلغة الفلوس: كل ١٠٠ اتصرفت على الإعلانات رجّعت مبيعات قد إيه، مقابل الفترة السابقة — ولو العائد اتحرك ١٠٪ أو أكتر
  // ومش مؤكد: درجة التأكد جنبه
  function moneyLine(r, M) {
    var a = r.prev, b = r.cur, ro = r.head && r.head.roas;
    if (!(a.spend > 0 && b.spend > 0 && a.rev > 0 && b.rev > 0)) return null;
    var v = { base: M(100), to: M(100 * b.rev / b.spend), from: M(100 * a.rev / a.spend) };
    if (!ro || ro.dir !== 0 || Math.abs(ro.pct) < MIN_PCT) return t('dx.money.back', v);
    var up = ro.pct > 0;
    v.pct = pctText(ro.pct);
    return t('dx.fact.money.' + (up ? 'up' : 'down'), v) + ' ' + certText(ro.z, a.pur, b.pur, ro.pct) + reviewText(ro.pct, !up);
  }

  // الحكم النهائي (العنوان واللون) — الربح أولاً: العائد على الإنفاق والمبيعات قبل عدد الطلبات وتكلفتها.
  // actionable = تحت فيه حاجة محتاجة قرار (عاجل، يحتاج قرارك، تغيّر حاد) — فالعنوان ميقولش «لا شيء يستدعي تدخّلك»
  // (محاكاة: ٢١ من ٣٠ حساب فيهم دولة ضعيفة كان عنوانهم «لا تغيّر يستدعي تدخّلك» وتحته «يحتاج قرارك»)
  function finalHead(r, h, actionable) {
    var dir = h.roas ? h.roas.dir : 0, calm = h.type === 'stable' || h.type === 'withinNoise';
    if (dir < 0 && h.type !== 'worse') return r.cur.rev < r.prev.rev ? { key: 'roasDown', tone: 'bad' } : { key: 'roasDownSalesUp', tone: 'mixed' };
    if (dir < 0) return { key: h.type, tone: 'bad' };
    if (dir > 0 && (calm || h.tone === 'bad' || h.tone === 'mixed')) {
      return { key: h.type === 'worse' || h.type === 'moreCostly' ? 'roasUpCostlier' : 'roasUp', tone: 'good' };
    }
    if (calm) {
      var mv = bigMoves(r, h), act = actionable ? 'Act' : '';
      // فرق كبير للأسوأ (المبيعات أو العائد أو تكلفة الطلب أو الطلبات ٢٠٪ أو أكتر): «يستحق المراجعة» بالكهرماني حتى لو لسه
      // متأكدش (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦). أقصى فرقين في العنوان
      if (mv.bad.length) return { key: 'review' + act, tone: 'mixed', vars: { moves: listText(mv.bad.slice(0, 2)) } };
      var lk = likelyBad(h);
      if (lk) return { key: lk + act, tone: 'mixed' };
      if (likelyGood(h)) return actionable ? { key: 'likelyBetterAct', tone: 'mixed' } : { key: 'likelyBetter', tone: 'neutral' };
      if (mv.good.length) return { key: 'notable' + act, tone: actionable ? 'mixed' : 'neutral', vars: { moves: listText(mv.good.slice(0, 2)) } };
      if (h.uneven) { var lh = lenHead(r); return { key: 'len' + act, tone: actionable ? 'mixed' : lh.tone, vars: lh.vars }; }
      if (actionable) return { key: h.type + 'Act', tone: 'mixed' };
    }
    return { key: h.type, tone: h.tone };
  }
  // جملة الفترتين جنب رقم الإنفاق: «(الفترة ١٤ يوماً مقابل ١٠ أيام)» أو «(والفترة لم تكتمل)» — فاضية لو الفترتين زي بعض
  function lenClause(r) {
    var L = r.lens;
    if (!L || !L.uneven) return '';
    if (L.open || L.prevOpen) return ' ' + t('dx.len.clauseOpen');
    return ' ' + t('dx.len.clause', { cur: daysPhrase(L.cur), prev: daysPhrase(L.prev) });
  }
  // العنوان لما الفترتين مش زي بعض ومفيش تغيّر مؤكد في النسب: الطلبات زي ما هي جنب حقيقة الأيام، من غير رقم محسوب بافتراض.
  // «رغم أن» لما الطلبات عكس اتجاه الأيام: طلبات أقل في فترة أطول حقيقة بتستحق الانتباه من غير أي حساب
  function lenHead(r) {
    var L = r.lens, a = r.prev, b = r.cur, pct = a.pur > 0 ? b.pur / a.pur - 1 : (b.pur > 0 ? 1 : 0);
    var dir = Math.abs(pct) < MIN_PCT ? 0 : sign(pct), ord = t('dx.len.' + (dir > 0 ? 'more' : (dir < 0 ? 'fewer' : 'same'))), why, despite = false;
    if (L.open) { ord += t('dx.len.sofar'); why = t(L.cur === 1 ? 'dx.len.today' : 'dx.len.open'); }
    else if (L.prevOpen) why = t('dx.len.prevOpen');
    else {
      var shorter = L.cur < L.prev;
      despite = dir !== 0 && (dir > 0) === shorter;
      why = t('dx.len.' + (shorter ? 'short' : 'long') + (despite ? 'Despite' : ''), { cur: daysPhrase(L.cur), prev: daysPhrase(L.prev) });
    }
    return { vars: { ord: ord, why: why }, tone: despite && dir < 0 ? 'mixed' : 'neutral' };
  }
  // السطر تحت الأرقام: الفترة فيها يوم لسه مخلصش و/أو أطوال مختلفة. الأرقام نفسها فعلية، ودي بتقول إزاي تتقري
  function lenNote(r) {
    var L = r.lens, parts = [];
    if (!L) return null;
    if (L.open && L.cur === 1) parts.push(t('dx.lenNote.today', { prev: fmtRange(r.prevSince, r.prevUntil) }));
    else if (L.open) parts.push(t('dx.lenNote.open'));
    else if (L.prevOpen) parts.push(t('dx.lenNote.prevOpen'));
    if (L.diff) parts.push(t('dx.lenNote.days', { cur: daysPhrase(L.cur), prev: daysPhrase(L.prev) }));
    return parts.length ? parts.join(' ') : null;
  }
  // العائد مقارنةً بالمستهدف (إعدادات التنبيهات — opts.target؛ حد الخسارة اتشال ٨ نوفمبر ٢٠٢٦). الملخص بالبريد بيعرفه من ٧ أكتوبر ٢٠٢٦
  // (digest_settings — runner.ts targetOf) لو العميل بعتهم من الأداة، وإلا مبيتبعتش فيه السطر ده
  // عائد الفترة نفسها مقارنةً بالحد = وصف لللي حصل (مش توقّع لأداء جاي زي حكم الإعلان)، فمن ٥ طلبات بيتقال زي ما هو. تحت ٥ طلبات
  // بيتقال بس لو الفرق صعب يكون صدفة — نفس اختبار العائد بتاع تنبيهات الإعلان (alerts.js roasP — بواسون مركّب مع جاما، المرحلة ٥ ق١).
  // قبل كده كان بيختفي تحت ٥ طلبات دايماً: ملخص حقيقي ١٢–١٨ أكتوبر ٢٠٢٦ بعائد ×٠٫٨ بـ٤ طلبات والحد ×٥ (المتوقع على الحد نحو ٢٤
  // طلب، واحتمال الصدفة أقل من واحد في المليون) طلع من غير «أقل من حد الخسارة» وبعنوان برتقالي (المرحلة ٥ ه١١)
  function targetLine(r, target) {
    var b = r.cur;
    if (!target || !(target.roas > 0) || !(b.spend > 0) || !(b.rev > 0) || !(b.pur > 0)) return null;
    // العائد بخانتين لو التقريب بيخلّيه زي الحد اللي بيتقارن بيه (ر٧٥)، و«إنفاق الحساب كله» لو فيه حملات أهداف تانية — نفس اسم
    // الرقم في شريط الأرقام فوقه («العائد على الإنفاق (الحساب كله)» — ر٧٣)
    var ro = b.rev / b.spend;
    var roTxt = typeof roasVs === 'function' ? roasVs(ro, target.roas) : roasStr(ro);
    var v = { roas: roTxt, target: roasStr(target.roas) }, W = r.other && r.other.spend > 0 ? 'W' : '';
    // قيمة الطلب المرجعية: الفترات اللي قبلها مع بعض (تاريخ الحساب نفسه)
    var hist = { rev: 0, pur: 0 };
    (r.windows || []).slice(1).forEach(function (w) { hist.rev += w.rev || 0; hist.pur += w.pur || 0; });
    var aovRef = hist.pur > 0 && hist.rev > 0 ? hist.rev / hist.pur : null;
    var P = typeof PauseProofAlerts !== 'undefined' && PauseProofAlerts.roasP;
    var sure = function (bar, dir) { return !!P && P(b.rev, b.spend, bar, b.pur, aovRef, r.len, dir) < 0.05; };
    if (b.pur < 5 && !sure(target.roas, ro < target.roas ? -1 : 1)) return null;
    if (ro < target.roas) return { level: 'below', text: t('dx.target.below' + W, v) };
    return { level: 'above', text: t('dx.target.above' + W, v) };
  }

  // التقرير كله جاهز للعرض — بالترتيب: العاجل، ثم «لماذا»، ثم اللي يحتاج قرار، ثم المتابعة والفرص
  // opts.mail: الملخص التلقائي بالبريد (العميل مش بيختار الفترة فيه)
  function compose(r, opts) {
    var M = function (v) { return money(v, r.currency); };
    SEEN = (r.owner && r.owner.seen) || {};
    var o = { status: r.status, blocks: [], kpis: [], notes: [],
      period: t(r.lens && r.lens.open ? 'dx.compareOpen' : 'dx.compare', { cur: fmtCompared(r.since, r.until, { since: r.prevSince, until: r.prevUntil }),
        prev: fmtCompared(r.prevSince, r.prevUntil, r) }) };
    // تحت الأرقام مش في آخر الصفحة: الأرقام فعلية، وده السطر اللي بيقول إزاي تتقري لما الفترتين مش زي بعض
    o.kpiNote = lenNote(r);
    // اسم فترة المقارنة جنب أرقامها («الفترة السابقة: …» — ٨ نوفمبر ٢٠٢٦، كانت «المقارنة: …»): من الأداة (اختيار «قارن مع»)، ومن غير
    // كده (البريد) «الفترة السابقة» لو اللي قبلها على طول، وإلا تواريخها
    o.cmpLabel = (opts && opts.cmpLabel) || (r.prevUntil && r.prevUntil === shiftKey(r.since, -1) ? t('period.cmpPrev')
      : (r.prevSince ? fmtCompared(r.prevSince, r.prevUntil, { since: r.since, until: r.until }) : t('period.cmpPrev')));
    // رقم المنصة للفترة (platTotals) — من غير مشتريات عندنا والمنصة بتنسب طلبات: البيكسل شغّال، فجملة «لا تصل إلى المنصة أي عمليات
    // شراء» كانت هتبقى غلط
    var pl = opts && opts.plat;
    if (r.status === 'noPurchases') {
      var platOnly = !!pl && Math.round(pl.pur) > 0;
      o.tone = 'neutral'; o.title = t(platOnly ? 'dx.head.noProven' : 'dx.head.noPurchases');
      o.blocks.push({ kind: 'note', title: o.title, lines: [platOnly ? t('dx.noPurchases.plat', { orders: ordersText(Math.round(pl.pur)) }) : t('dx.noPurchases')] });
      return o;
    }
    o.kpis = kpiList(r, M);
    if (pl) platKpis(o, r, pl);
    // «اليوم» لوحده: الأرقام والسطر اللي تحتها والعطل بس (analyze) — مفيش حكم قبل ما يكتمل
    if (r.status === 'open') {
      var oh = lenHead(r);
      o.tone = 'neutral'; o.title = capFirst(t('dx.head.len', oh.vars)); o.main = -1;
      r.zeroRuns.forEach(function (z) { o.blocks.push(zeroBlock(z, M)); });
      return o;
    }
    if (r.status === 'insufficient') {
      o.tone = 'neutral'; o.title = t('dx.head.insufficient');
      o.blocks.push({ kind: 'note', title: t('dx.head.insufficient'), lines: [t(opts && opts.mail ? 'dx.insufficient.mail' : 'dx.insufficient', { orders: ordersText(r.orders) })] });
      return o;
    }
    var h = r.head;
    o.tone = h.tone; o.title = t('dx.head.' + h.type);
    r.zeroRuns.filter(function (z) { return z.now; }).forEach(function (z) { o.blocks.push(zeroBlock(z, M)); });
    var calm = h.type === 'stable' || h.type === 'withinNoise';
    var why = calm ? null : whyBlock(r, M), calmBlock = null;
    if (why) o.blocks.push(why);
    else if (calm) {
      var rev = revenueLine(r, M);
      // الفروق بالأرقام والحد اللي كان لازم تعدّيه (ملاحظة ١٠ أكتوبر) — والجملة العامة بس لو مفيش أرقام نقولها
      var noise = [cpaNoiseLine(r, M), ordersNoiseLine(r)].filter(Boolean);
      var first = !noise.length ? (h.uneven ? [] : [h.dSpend !== 0 ? t('dx.stable.spend', { pct: pctText(h.spendPct) }) : t('dx.stable')])
        : (h.dSpend !== 0 ? [t(h.spendPct > 0 ? 'dx.vol.spend.up' : 'dx.vol.spend.down', { pct: pctText(h.spendPct) })] : []).concat(noise);
      // المبيعات قبل الإنفاق وتكلفة الطلب (الربح أولاً) — وسطر «كل ١٠٠ رجّعت كام» بيتحط قبلهم تحت
      calmBlock = { kind: 'note', title: t('dx.head.' + h.type),
        lines: (rev ? [rev] : []).concat(first)
          .concat(h.dSpend !== 0 && r.other && r.other.spendShift ? [t(r.other.spendShift.dir > 0 ? 'dx.vol.otherUp' : 'dx.vol.otherDown', { pct: pctText(r.other.spendShift.share) })] : [])
          .concat(ownerLines(r)) };
      o.blocks.push(calmBlock);
    }
    // العائد على الإنفاق اتغيّر فعلاً: أول سطر في الشرح (الربح أولاً)
    var mainBlock = why || calmBlock;
    if (mainBlock && h.roas && h.roas.dir) {
      mainBlock.lines.unshift(t(h.roas.dir > 0 ? 'dx.roas.up' : 'dx.roas.down', { from: roasStr(h.roas.from), to: roasStr(h.roas.to), pct: pctText(h.roas.pct) }));
    }
    // كل ١٠٠ اتصرفت رجّعت كام مبيعات — الشرح التجاري (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦): أول سطر، أو بعد سطر العائد لو اتغيّر فعلاً
    var ml = mainBlock && moneyLine(r, M);
    if (ml) mainBlock.lines.splice(h.roas && h.roas.dir ? 1 : 0, 0, ml);
    var oth = otherBlock(r, M);
    if (oth) o.blocks.push(oth);
    r.segments.filter(function (s) { return s.kind === 'under'; }).slice(0, 3).forEach(function (s) { o.blocks.push(segBlock(s, M)); });
    (r.changes || []).forEach(function (c) { o.blocks.push(changeBlock(c, r, M)); });
    r.zeroRuns.filter(function (z) { return !z.now; }).forEach(function (z) { o.blocks.push(zeroBlock(z, M)); });
    var opp = oppBlock(r, M);
    if (opp) o.blocks.push(opp);
    r.segments.filter(function (s) { return s.kind === 'over'; }).slice(0, 2).forEach(function (s) { o.blocks.push(overBlock(s, M)); });
    var fu = followBlock(r);
    if (fu) o.blocks.push(fu);
    // العنوان واللون النهائيين بعد ما البلوكات اتبنت (عشان نعرف لو تحت فيه حاجة محتاجة قرار)
    var act = o.blocks.some(function (b) { return b.kind === 'urgent' || b.kind === 'decision' || b.kind === 'watch'; });
    var fh = finalHead(r, h, act);
    o.title = capFirst(t('dx.head.' + fh.key, fh.vars)); o.tone = fh.tone;
    var tl = targetLine(r, opts && opts.target);
    if (tl) {
      o.basis = tl.text;
      // تحت المستهدف = الخط الأحمر (٨ نوفمبر ٢٠٢٦ — مكان حد الخسارة): العنوان بيقوله لو كان «جيد» أو «مستقر»، واللون أحمر
      if (tl.level === 'below') {
        if (fh.key === 'stable') o.title = t('dx.head.stableBelow');
        else if (o.tone === 'good' || o.tone === 'neutral') o.title = t('dx.head.belowTarget');
        o.tone = 'bad';
      }
    }
    if (calmBlock) {
      calmBlock.title = o.title;
      // الخلاصة: «في مستواه المعتاد» بس لو مفيش حاجة تناقضها (تحت المستهدف، أو المبيعات نزلت). خلاصة
      // «مرجّح» و«ملحوظ» مبتدّعيش إن الحساب في مستواه، فبتظهر حتى لو العائد تحت المستهدف
      var calmOk = !tl || tl.level === 'above';
      if (/^len/.test(fh.key)) { if (calmOk && cpaOf(r.cur) && cpaOf(r.prev)) calmBlock.lines.push(t('dx.verdict.lenCalm')); }
      else if (calmOk && fh.key === h.type) calmBlock.lines.push(t('dx.verdict.calm'));
      else if (calmOk && fh.key === h.type + 'Act') calmBlock.lines.push(t('dx.verdict.calmAct'));
      else if (/^review/.test(fh.key)) calmBlock.lines.push(t('dx.verdict.review'));
      else if (/^notable/.test(fh.key)) { if (calmOk) calmBlock.lines.push(t('dx.verdict.notableGood')); }
      else if (/^likelyBetter/.test(fh.key)) { if (calmOk) calmBlock.lines.push(t('dx.verdict.likelyBetter')); }
      else if (/^likely/.test(fh.key)) calmBlock.lines.push(t('dx.verdict.watch' + ({ Worse: 'Cpa', Fewer: 'Orders', Roas: 'Roas' })[fh.key.replace(/^likely|Act$/g, '')]));
    }
    if (mainBlock) mainBlock.lines = onceOnly(mainBlock.lines, r);
    // «لماذا تغيّرت مبيعاتك؟» بدل تكرار الأرقام (٢٥ أكتوبر) — لو مفيش إنفاق أو طلبات في فترة من الاتنين بيفضل الشرح القديم
    if (mainBlock) reshapeVerdict(mainBlock, r, M);
    // مفيش حاجة تتقال غير أرقام الخانات: البلوك بيتشال (الأداة والبريد والنص المنسوخ)
    if (mainBlock && !mainBlock.lines.length && !(mainBlock.bullets || []).length && !(mainBlock.after || []).length && !mainBlock.check) {
      o.blocks.splice(o.blocks.indexOf(mainBlock), 1);
      mainBlock = null;
    }
    // الشرح الأساسي للحكم بيتعرض ظاهر تحت الأرقام مش مطوي (ملاحظة ١٠ أكتوبر) — رقمه في البلوكات
    o.main = mainBlock ? o.blocks.indexOf(mainBlock) : -1;
    // جملة «الطلبات والمبيعات هنا كما سجّلتها المنصة…» اتشالت (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦: مالهاش أهمية هنا) — الشرح في /help#compare
    return o;
  }

  // ---------- «يحتاج انتباهك الآن»: الملخص وتنبيهات الإعلانات في قائمة واحدة (قرار صاحب المنتج ٧ أكتوبر ٢٠٢٦) ----------
  // بلوكات الملخص اللي محتاجة إجراء (عاجل، يحتاج قرارك، للمراقبة) + تنبيهات الإعلانات (عاجل ومهم) في ترتيب واحد.
  // التنبيه على إعلان جوه حملة (أو على نفس الإعلان) عليها بلوك من الملخص بيتحسب على البلوك بدل ما يتكرر
  // («ويرتبط بها تنبيهان على إعلاناتها»)، والبلوك بياخد أعلى أولوية فيهم — فالعاجل ميتدفنش تحت «للمراقبة».
  // الترتيب: مشاكل الحساب العاجلة، عاجل الملخص، عاجل الإعلانات، يحتاج قرارك، مهم، للمراقبة. ads = الإعلانات (حملة كل إعلان ومنصته)
  var ATTN_RANK = { urgent: 1, decision: 3, watch: 5 };
  function alertRank(a) { return a.level === 'critical' ? (a.adId ? 2 : 0) : 4; }
  // الإعلان جوه الجزء ده؟ (حملة أو إعلان — المجموعات مالهاش رقم على الإعلان). في «كل المنصات» المفتاح فيه المنصة («meta:123»)
  function segHas(seg, c) {
    var m = String(seg.key).match(/^(meta|google|snapchat):(.*)$/), key = m ? m[2] : String(seg.key);
    var plat = (m && m[1]) || seg.platform;
    if (plat && String(c.source || '').indexOf(plat + ':') !== 0) return false;
    if (seg.dim === 'campaign') return c.campaignId != null && String(c.campaignId) === key;
    if (seg.dim === 'ad') return String(c.nativeId || c.id) === key;
    return false;
  }
  function attention(blocks, alerts, ads) {
    var byId = {}, items = [], owners = [];
    (ads || []).forEach(function (c) { byId[c.id] = c; });
    (blocks || []).forEach(function (b, i) {
      if (!ATTN_RANK[b.kind]) return;
      var it = { type: 'block', block: b, index: i, rank: ATTN_RANK[b.kind], related: [] };
      if (b.seg && (b.seg.dim === 'campaign' || b.seg.dim === 'ad')) owners.push(it);
      items.push(it);
    });
    (alerts || []).forEach(function (a) {
      if (a.level !== 'critical' && a.level !== 'warning') return;
      var c = a.adId ? byId[a.adId] : null;
      var owner = c ? owners.filter(function (o) { return segHas(o.block.seg, c); })[0] : null;
      if (owner) { owner.related.push(a); owner.rank = Math.min(owner.rank, alertRank(a)); return; }
      items.push({ type: 'alert', alert: a, rank: alertRank(a) });
    });
    items.forEach(function (x, k) { x.order = k; });
    return items.sort(function (x, y) { return (x.rank - y.rank) || (x.order - y.order); });
  }

  // نسخة نصية (للواتساب): *نص* = عريض في واتساب
  var TONE_ICON = { good: '🟢', bad: '🔴', mixed: '🟠', neutral: '⚪' };
  var KIND_ICON = { urgent: '🚨', why: '💡', decision: '🔴', watch: '🟠', opportunity: '🟢', follow: '✅', note: 'ℹ️' };
  function blockText(b) {
    var L = [(KIND_ICON[b.kind] || '•') + ' *' + b.title + '*'];
    (b.lines || []).forEach(function (l) { L.push(l); });
    (b.bullets || []).forEach(function (x) { L.push('• ' + x); });
    (b.after || []).forEach(function (l) { L.push(l); });
    if (b.causes && b.causes.length) L.push(t('dx.causes') + ' ' + listText(b.causes) + '.');
    if (b.check) L.push('🔍 ' + t('dx.check') + ' ' + b.check);
    if (b.next) L.push('👉 ' + t('dx.next') + ' ' + b.next);
    return L.join('\n');
  }
  // ---------- صياغة التعديلات ونتيجتها (الملخص التلقائي بالبريد) ----------
  // الميزانيات في سجل Meta بأصغر وحدة للعملة (سنت): ١٠٠٠ = ١٠ دولار. العملات دي مالهاش كسور عند Meta
  var CUR_UNIT1 = { JPY: 1, KRW: 1, CLP: 1, VND: 1, ISK: 1, HUF: 1, TWD: 1, PYG: 1, IDR: 1, COP: 1, CRC: 1 };
  function budgetMoney(v, cur) { return money(v / (CUR_UNIT1[cur] ? 1 : 100), cur); }
  // «يوم واحد» / «يومين» / «٣ أيام» — بعد حرف جر («في يومين»، «سوى يومين»)
  function daysPhrase(n) {
    if (n === 1) return t('dx.act.d1');
    if (n === 2) return t('dx.act.d2');
    return fmtNum(n) + ' ' + noun(n, 'n.day');
  }
  function actionObj(a) {
    var name = a.names && a.names[0];
    return t('dx.act.lv.' + a.level) + (name ? ' ' + iso(t('dx.act.q', { name: name })) : '');
  }
  var ACT_TONE = { better: 'good', worse: 'bad', same: 'neutral' };
  function actionItem(a, M, cur) {
    var obj = actionObj(a), title;
    if (a.kind === 'budget') {
      title = t('dx.act.' + (a.to > a.from ? 'budgetUp' : 'budgetDown') + (a.lifetime ? 'Life' : ''),
        { obj: obj, from: iso(budgetMoney(a.from, cur)), to: iso(budgetMoney(a.to, cur)) });
    } else if (a.kind === 'launch' && a.level === 'ad' && a.count > 1) title = t('dx.act.launchAds', { n: fmtNum(a.count), obj: obj });
    else if (a.kind === 'package') title = t('dx.act.package', { obj: obj, list: listText(a.kinds.map(function (k) { return t('dx.act.k.' + k); })) });
    else title = t('dx.act.' + a.kind, { obj: obj });
    var date = a.first === a.last ? fmtKey(a.first) : fmtRange(a.first, a.last);
    var who = a.actors && a.actors.length ? t('dx.act.who', { date: date, actor: listText(a.actors.map(iso)) }) : date;
    var lines = [], tone = 'neutral';
    var cpa = function (b) { return b.pur > 0 ? M(b.spend / b.pur) : null; };
    var restCpa = function (b) { return cpa(b) || '—'; };
    if (a.verdict !== 'noSpend' && a.objB) {
      if (a.kind === 'pause') {
        lines.push(a.objB.pur > 0
          ? t('dx.act.factsPause', { n: daysPhrase(a.L), spend: M(a.objB.spend), orders: ordersText(a.objB.pur), cpa: cpa(a.objB), restCpa: restCpa(a.restB) })
          : t('dx.act.factsPause0', { n: daysPhrase(a.L), spend: M(a.objB.spend), restCpa: restCpa(a.restB) }));
      } else if (a.vsRest) {
        lines.push(a.objA.pur > 0
          ? t('dx.act.factsNew', { n: daysPhrase(a.L), spend: M(a.objA.spend), orders: ordersText(a.objA.pur), cpa: cpa(a.objA), restCpa: restCpa(a.restA) })
          : t('dx.act.factsNew0', { n: daysPhrase(a.L), spend: M(a.objA.spend), restCpa: restCpa(a.restA) }));
      } else {
        var both = cpa(a.objB) && cpa(a.objA);
        lines.push(t('dx.act.facts', { n: daysPhrase(a.L), spendB: M(a.objB.spend), spendA: M(a.objA.spend),
          ordersB: fmtNum(Math.round(a.objB.pur)), ordersA: fmtNum(Math.round(a.objA.pur)),
          cpa: both ? t('dx.act.factsCpa', { cpaB: cpa(a.objB), cpaA: cpa(a.objA) }) : '' }));
      }
    }
    var budgetDir = a.from > 0 && a.to > 0 && (a.kind === 'budget' || a.kind === 'package') ? (a.to > a.from ? 'up' : 'down') : null;
    var group = a.kind === 'pause' ? 'pause' : (a.vsRest ? 'new' : (budgetDir || 'edit'));
    lines.push(t('dx.act.v.' + group + '.' + a.verdict));
    // الإيقاف بالعكس: العنصر كان «أسوأ» = القرار صح
    tone = group === 'pause' ? ({ worse: 'good', better: 'bad', same: 'neutral' })[a.verdict] : ACT_TONE[a.verdict];
    return { title: title, meta: who, lines: lines, tone: tone };
  }
  // اسم مختصر للسطر المجمّع («لم تُحسم بعد: …»)
  function actionShort(a) {
    var name = (a.names && a.names[0]) || '';
    if (name.length > 45) name = name.slice(0, 44) + '…';
    return name ? iso(t('dx.act.q', { name: name })) : t('dx.act.lv.' + a.level);
  }
  function shortList(arr) {
    var names = arr.slice(0, 4).map(actionShort);
    return listText(names) + (arr.length > 4 ? t('dx.act.andOthers') : '');
  }
  // بالتفصيل: الأحكام المحسومة بس (أفضل، أسوأ، حافظ على كفاءته، إيقاف في محله…). غير المحسوم والحديث في سطر لكل واحد —
  // على حساب حقيقي كان أغلب التعديلات «غير محسوم» (مجموعات صغيرة) وتفصيلها كلها كان بيطوّل الرسالة من غير فايدة
  function composeActions(list, currency) {
    var M = function (v) { return iso(money(v, currency)); };
    // من غير سطر «من سجل تعديلات Meta: نقارن كل عنصر…» (الدفعة ٢، ١٣ ديسمبر ٢٠٢٦): العنوان بيقول المصدر، وطريقة المقارنة في الدليل
    var b = { kind: 'actions', title: t('dx.act.title'), lines: [], items: [], after: [] };
    var major = (list || []).filter(function (a) { return !a.minor; });
    var full = major.filter(function (a) { return ACT_TONE[a.verdict]; }).slice(0, ACT_SHOW);
    var pending = major.filter(function (a) { return /^(unclear|wait|thin|noSpend)$/.test(a.verdict); });
    var later = major.filter(function (a) { return a.verdict === 'early'; });
    if (!major.length) { b.lines = [t(list && list.length ? 'dx.act.onlyMinor' : 'dx.act.none', { n: fmtNum((list || []).length) })]; b.after = []; return b; }
    full.forEach(function (a) { b.items.push(actionItem(a, M, currency)); });
    if (pending.length) b.after.push(t('dx.act.pending', { n: fmtNum(pending.length), list: shortList(pending) }));
    if (later.length) b.after.push(t('dx.act.later', { n: fmtNum(later.length), list: shortList(later) }));
    var rest = list.length - full.length - pending.length - later.length;
    if (rest > 0) b.after.push(t('dx.act.more', { n: fmtNum(rest) }));
    return b;
  }

  // رقم المنصة نفسها لفترة الملخص { pur, rev } — طلب صاحب المنتج ٧ نوفمبر ٢٠٢٦: «٣ ارقام في كل الاداة»: الأقرب للمتجر في الفترة،
  // والأقرب للمتجر في فترة المقارنة، وأرقام المنصة في الفترة. Meta: من صفوف الملخص نفسها (ppur/prev لكل يوم — meta.js dxBundle؛ مجموع
  // الإعلانات بيزيد لأن Meta بتشيل التكرار بين الإعلانات)، واليوم اللي رجع من غير نوافذ رقمه هو رقم المنصة أصلاً. Snapchat وGoogle: مجموع
  // الحساب كله من السيرفر (input.plat — action=diagnosis وapi/google-diagnosis.js)، ولو الملخص نفسه بأرقام المنصة (numbers: 'platform' =
  // المنصة رفضت نوافذ المتجر) الرقمين واحد. قبل كده غير Meta كان مجموع إعلانات الشراء بس، وإعلانات الزيارات ليها طلبات كمان.
  // null = مفيش رقم (رد من سيرفر قديم)
  function platTotals(input, platform) {
    if (!input) return null;
    var inWin = function (r) { return r && r.date >= input.since && r.date <= input.until; };
    if (platform === 'meta' || input.numbers === 'platform') {
      var pur = 0, rev = 0;
      (input.daily || []).forEach(function (r) {
        if (!inWin(r)) return;
        var own = platform === 'meta' && r.ppur != null;
        pur += (own ? r.ppur : r.pur) || 0; rev += (own ? r.prev : r.rev) || 0;
      });
      return { pur: pur, rev: rev };
    }
    var pl = input.plat, n = pl ? Number(pl.pur) : NaN, v = pl ? Number(pl.rev) : NaN;
    return isFinite(n) && isFinite(v) ? { pur: n, rev: v } : null;
  }
  // سطر تحت أرقام الملخص لو المنصة بتنسب طلبات أكتر — الأرقام نفسها بقت جوه كل خانة (platKpis). قبل ٧ نوفمبر ٢٠٢٦
  // السطر كان هو مكان رقم المنصة الوحيد في الملخص («للمقارنة: تنسب Meta لهذه الفترة…» — مراجعة المرحلة ٤، ١٨ أكتوبر ٢٠٢٦: البريد
  // كان بيقول «٥ طلبات» ومدير الإعلانات ١٦). من غير «نقر» ولا «مشاهدة» (قاعدة صياغة المقارنة ٦ أكتوبر). تعريف واحد للأداة والنص المنسوخ
  // ورسالة البريد (runner.ts). من ١٣ ديسمبر ٢٠٢٦ (مراجعة النصوص الشارحة، الدفعة ٢) جملة قيمة بالأرقام بدل شرح «ليه رقمها أعلى»
  function platCompare(input, platform) {
    var pl = platTotals(input, platform), store = { pur: 0, rev: 0 };
    if (!pl) return null;
    (input.daily || []).forEach(function (r) {
      if (r && r.date >= input.since && r.date <= input.until) { store.pur += r.pur || 0; store.rev += r.rev || 0; }
    });
    return platWhyText(store, pl, input.currency, platform);
  }
  // نفس جملة الكارت المعتمدة (ui.js compareNote / cmp.note) بأرقام الفترة: اللي ثابت إنه جه من الإعلانات، واللي استبعدناه من اللي
  // بتنسبه المنصة. store وpl = { pur, rev } بنفس العملة، وplat = المنصة أو فاضي (مجموع المنصات في ui.js: «المنصات»). null لو المنصة مش
  // بتنسب أكتر، أو مفيش ولا طلب ثابت (سطر «المنصة تنسب لإعلاناتك … بس ما فيه دليل» بيقولها بالأرقام — dx.noPurchases.plat). الطلبات
  // أعداد صحيحة (Google بيرجّع كسور)، والقيمة بس لو بتفرق (Snapchat: قيمة يوم العرض ممكن تبقى أقل من قيمة يوم الطلب)
  function platWhyText(store, pl, currency, plat) {
    var kept = Math.round(store.pur || 0), gone = Math.round(pl.pur || 0) - kept;
    if (!(kept > 0) || !(gone > 0)) return null;
    var val = function (m) { return Math.round(m) > 0 ? t('cmp.noteValue', { m: money(m, currency) }) : ''; };
    // {kept} مرفوع (خبر): «طلب واحد» و«طلبان»، و{gone} منصوب (مفعول): «طلباً واحداً» و«طلبين» — زي الكارت بالظبط
    var nom = isAr() && kept <= 2 ? t('resN' + kept + '.order') : I18N.countPhrase(kept, 'order', fmtNum);
    return t(plat ? 'dx.platWhy' : 'dx.platWhyAll', { plat: plat ? t('dx.plat.' + plat) : '', kept: nom, kv: val(store.rev || 0),
      gone: I18N.countPhrase(gone, 'order', fmtNum), other: gone >= 3 ? t('cmp.other') : '', gv: val(shownAmount(pl.rev || 0) - shownAmount(store.rev || 0)) });
  }
  // المبلغ زي ما بيظهر (core.js fmtNum(n, true) — money): ١٠ وطالع رقم صحيح، وتحتها بخانة عشرية أو أكتر. الفرق بين مبلغين ظاهرين
  // جنب بعض لازم يطلع من الأرقام الظاهرة نفسها — فحص حي ١٣ ديسمبر ٢٠٢٦: خانة المبيعات «١٣٬٢٣٤» للمنصة و«٨٬١٦٦» للأقرب، والجملة قالت
  // «استبعدنا … بقيمة ٥٬٠٦٧» (الفرق قبل التقريب). نفس الحساب في جملة الكارت (ui.js compareNote)
  function shownAmount(n) {
    var v = Number(n) || 0, a = Math.abs(v);
    if (a >= 10 || Math.round(v) === v) return Math.round(v);
    var f = Math.pow(10, a < 0.1 ? 3 : (a < 1 ? 2 : 1));
    return Math.round(v * f) / f;
  }
  // رقم المنصة جنب كل رقم في الملخص (k.plat) — pl = { pur, rev } بعملة التقرير (platTotals، ومجموع المنصات بعد التحويل في ui.js).
  // نفس الإنفاق: العائد وتكلفة الطلب على إنفاق الفترة كله زي أرقامنا بالظبط. الطلبات أعداد صحيحة
  function platKpis(o, r, pl) {
    if (!o || !o.kpis || !o.kpis.length || !pl || !r || !r.cur) return o;
    var b = r.cur, M = function (v) { return money(v, r.currency); }, n = Math.round(pl.pur || 0), rev = pl.rev || 0;
    var v = { spend: M(b.spend), orders: fmtNum(n), revenue: M(rev), aov: n > 0 && rev > 0 ? M(rev / n) : '—',
      roas: b.spend > 0 && rev > 0 ? roasStr(rev / b.spend) : '—', cpa: n > 0 && b.spend > 0 ? M(b.spend / n) : '—' };
    o.kpis.forEach(function (k) { if (v[k.id] != null) k.plat = v[k.id]; });
    return o;
  }
  // سطر «التكلفة مقابل الحد الذي حددته» تحت أرقام الملخص — تعريف واحد للأداة (ui.js costVsMax) ورسالة البريد (runner.ts costLine)
  // (قرار صاحب المنتج ٢٥ أكتوبر: «ضيفه في البريد ايضاً» — كان في الأداة بس). ads = إعلانات حساب واحد بأرقام الفترة
  // ({resultKey, campaignId, currency, spend, results})، وsettings بعد mergeSettings. أرقام بس من غير حكم (تنبيه «التكلفة أعلى من
  // المقبول» هو اللي بيحكم)، والحملات اللي ليها حد خاص برّه الرقم (بتتقاس بحدها هي). null = مفيش حد له نتائج في الفترة
  function costVsMax(ads, settings, p) {
    var max = (settings && settings.maxCost) || {}, camp = (settings && settings.campaignMaxCost) || {}, parts = [], skipped = false, cur = null;
    Object.keys(max).forEach(function (key) {
      var spend = 0, results = 0;
      (ads || []).forEach(function (c) {
        if (!c || c.resultKey !== key) return;
        if (c.campaignId && camp[c.campaignId]) { skipped = true; return; }
        spend += c.spend || 0; results += c.results || 0; cur = cur || c.currency || null;
      });
      if (results > 0 && spend > 0) parts.push(t('dx.costMax.part', { cpr: money(spend / results, cur), one: t('res1.' + key), max: money(max[key], cur) }));
    });
    return parts.length ? t('dx.costMax', { p: p, list: listText(parts) }) + (skipped ? ' ' + t('dx.costMax.campNote') : '') : null;
  }
  function toText(o, accountName) {
    var L = ['📊 ' + t('dx.title') + (accountName ? ' — ' + accountName : ''), o.period, '', (TONE_ICON[o.tone] || '') + ' *' + o.title + '*'];
    if (o.basis) L.push(o.basis);
    (o.kpis || []).forEach(function (k) {
      L.push('• ' + k.label + ': ' + k.value + ' (' + t('dx.kpi.prev', { label: o.cmpLabel || t('period.cmpPrev'), v: k.prev }) + (k.plat != null ? t('dx.kpi.sep') + t('dx.kpi.plat', { v: k.plat }) : '') + ')');
    });
    if (o.kpiNote && o.kpis && o.kpis.length) L.push('ℹ️ ' + o.kpiNote);
    if (o.platCmp) L.push('ℹ️ ' + o.platCmp);
    if (o.costCmp) L.push('ℹ️ ' + o.costCmp);
    (o.blocks || []).forEach(function (b) { L.push(''); L.push(blockText(b)); });
    (o.notes || []).forEach(function (n) { L.push(''); L.push('ℹ️ ' + n); });
    return L.join('\n');
  }

  return {
    analyze: analyze,
    combine: combine,
    pegRate: pegRate,
    convertInput: convertInput,
    PEGGED: Object.keys(USD_PEG),
    attachPlatforms: attachPlatforms,
    compose: compose,
    attention: attention,
    segHas: segHas,
    ordersText: ordersText,
    platCompare: platCompare,
    platWhyText: platWhyText,
    shownAmount: shownAmount,
    platTotals: platTotals,
    platKpis: platKpis,
    costVsMax: costVsMax,
    toText: toText,
    blockText: blockText,
    segName: segName,
    listText: listText,
    // اختيارات «ما الذي حدث فعلاً؟» في زر التقييم (بنفس ترتيب ظهورها)
    REASONS: Object.keys(REASON_CAUSES).concat(['other']),
    windows: windowsFor,
    spans: spansOf,
    compareWindow: compareWindow,
    // التعديلات على الإعلانات ونتيجتها (الملخص التلقائي بالبريد — supabase/functions/sync/runner.ts)
    actionGroups: actionGroups,
    actionsFrom: actionsFrom,
    evalActions: evalActions,
    composeActions: composeActions,
    playbook: playbook,
    PLAYBOOK: PLAYBOOK,
    // للاختبارات
    _: { rateTest: rateTest, historyPhi: historyPhi, betai: betai, normInv: normInv, decompose: decompose, stagesFor: stagesFor,
      trackingOf: trackingOf, eventsOn: eventsOn, hijriOf: hijriOf, isWhiteFridayWeekend: isWhiteFridayWeekend, localize: localize,
      actionOf: actionOf, keyInTz: keyInTz, certText: certText, salesDrivers: salesDrivers, driversLine: driversLine, salesMovers: salesMovers,
      prepareDims: prepareDims, windowCount: windowCount, hijriSupported: !!HIJRI,
      T: { Z_REAL: Z_REAL, Z_SEG: Z_SEG, PHI_SAMPLING: PHI_SAMPLING } }
  };
})();
