// =====================================================================
// Ads Center — حساب «ما حققته مع Ads Center» (مشترك بين الواجهة ومُشغّل البريد)
// =====================================================================
// تصميم ٦ ديسمبر ٢٠٢٦ اللي اعتمده صاحب المنتج (Live/audit/2026-12-06-value-panel-redesign.md): السجل على خادمنا، والمشكلة بيومها
// الحقيقي ووقت تنبيهها ووقت التصرّف. الملف ده دوال نقية بس (من غير شبكة ولا واجهة)، فالواجهة والمُشغّل بيحسبوا بنفس الكلام بالظبط.
//
// يوم الإعلان = { day: 'YYYY-MM-DD' بتوقيت الحساب، spend، results، sales }. الأيام المطلوبة لازم تبقى كاملة: اليوم اللي مصرفش بيتبعت
// بإنفاق صفر (المنصات مبترجّعش صف لليوم ده) — يوم ناقص = «مش معروف» ومبيتحسبش لا خسارة ولا توفير (missing).
// kind = 'sales' (إعلان مبيعات بقيمة مبيعات) أو 'results' (عملاء محتملين، محادثات، وغيرها).
(function (global) {
  'use strict';

  var SAVE_DAYS = 3;       // التوفير التقديري: ٣ أيام بعد يوم التصرّف (قرار ٦ ديسمبر — كانت ٧)
  var BASE_DAYS = 3;       // الأساس: متوسط خسارة ٣ أيام قبل يوم التصرّف
  var END_DAYS = 2;        // المشكلة بتخلص لما تنبيه إعلانها العاجل يختفي يومين (isOver تحت — يوم واحد من غير تنبيه مبيقسمهاش)
  var SETTLE_DAYS = 7;     // رقم اليوم بيبقى نهائي بعد ٧ أيام: المبيعات بتتنسب متأخر (نافذة «نقرة خلال ٧ أيام» — الأقرب للمتجر)
  var LOOK_BACK = 400;     // حد البحث للخلف عن بداية السلسلة (أيام)
  var LOG_DAYS = 30;       // سجل تعديلات المنصات آخر ٣٠ يوم: مشكلة خلصت قبلهم من غير تصرّف معروف = انتهت دون تصرّف (مش هنعرف أكتر)

  function shiftKey(key, d) {
    var p = String(key).split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + d)).toISOString().slice(0, 10);
  }
  // اليوم بتوقيت الحساب من وقت (ISO) — null لو الوقت مش مفهوم
  function keyInTz(when, tz) {
    var d = new Date(String(when).replace(/([+-]\d{2})(\d{2})$/, '$1:$2'));
    if (isNaN(d.getTime())) return null;
    try { return new Intl.DateTimeFormat('en-CA', { timeZone: tz || 'UTC', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d); }
    catch (e) { return d.toISOString().slice(0, 10); }
  }
  function num(v) { var n = Number(v); return isFinite(n) && n > 0 ? n : 0; }
  function byKey(days) {
    var m = {};
    (days || []).forEach(function (d) { if (d && typeof d.day === 'string') m[d.day] = d; });
    return m;
  }

  // اليوم السيئ: إعلان المبيعات عائده تحت الهدف أو صرف من غير مبيعات (من غير هدف: من غير مبيعات بس)، وغيره صرف من غير ولا نتيجة.
  // يوم من غير إنفاق مش سيئ
  function badDay(d, kind, target) {
    if (!d || !(num(d.spend) > 0)) return false;
    if (kind === 'sales') {
      if (!(num(d.sales) > 0)) return true;
      return num(target) > 0 ? num(d.sales) / num(d.spend) < num(target) : false;
    }
    return !(num(d.results) > 0);
  }
  // خسارة اليوم — زي ما هي (قرار صاحب المنتج ٦ ديسمبر: «اترك نقطة ما ضاع كما هي بدون اضافة نقطة التعادل»): إعلان المبيعات الإنفاق ناقص
  // المبيعات ومش أقل من صفر (فالإعلان اللي تحت الهدف وبيبيع أكتر من إنفاقه خسارته صفر)، وغيره إنفاقه في اليوم اللي مفيهوش ولا نتيجة
  function dayLoss(d, kind) {
    if (!d || !(num(d.spend) > 0)) return 0;
    if (kind === 'sales') return Math.max(0, num(d.spend) - num(d.sales));
    return num(d.results) > 0 ? 0 : num(d.spend);
  }

  // البداية الحقيقية: من from لورا (آخر يوم مكتمل قبل التنبيه — المحرك بيحكم بالأيام المكتملة، فيوم التنبيه نفسه لسه ناقص ومبيبدأش منه البحث):
  // آخر يوم سيئ لحده (التنبيه على نافذة أيام، فآخرها ممكن ميبقاش سيئ)، وبعدين لورا طول ما الأيام سيئة. edge = اليوم اللي قبل البداية مش معروف
  // (برّه الأيام اللي وصلت): المُشغّل بيجيب أيام أقدم ويعيد. bad = لقينا يوم سيئ. after = آخر يوم محسوب في مشكلة قبلها على نفس الإعلان
  // (value.ts coveredOf): مبنعدّيهوش لورا — يوم واحد مبيتحسبش في مشكلتين
  function streakStart(days, from, kind, target, after) {
    var m = byKey(days), k = from, i = 0, free = function (d) { return !after || d > after; };
    while (i < 14 && free(k) && m[k] && !badDay(m[k], kind, target)) { k = shiftKey(k, -1); i++; }
    if (!free(k) || !m[k] || !badDay(m[k], kind, target)) return { start: from, edge: free(k) && !m[k], bad: false };
    var start = k;
    for (var g = 0; g < LOOK_BACK; g++) {
      var prev = shiftKey(start, -1);
      if (!free(prev)) break;
      if (!m[prev]) return { start: start, edge: true, bad: true };
      if (!badDay(m[prev], kind, target)) break;
      start = prev;
    }
    return { start: start, edge: false, bad: true };
  }

  // الإعلانات اللي عليها مشكلة دلوقتي ← [{ ad: رقم الإعلان في المنصة، code }]، من حكم المحرك على كل إعلان (analyze().byAd): تنبيهه العاجل صرف من غير
  // ولا نتيجة أو عائد تحت الهدف، أو واحد منهم مدموج جوّه تنبيه الإعلان العاجل (alerts.js also — «التكلفة فوق الحد» بتبلعه). من قائمة التنبيهات كان غلط:
  // التنبيه المدموج للمجموعة (setMerged) فيه إعلانات «مهم» بس اتسجّلت عاجلة، وإعلان بيخسر جوّه «التكلفة فوق الحد» مكانش بيتسجّل. وSnapchat وGoogle
  // كروتهم بأرقام تانية (s-… وg-…) فالرقم من nativeId
  var PROBLEM_CODES = ['waste-week', 'waste', 'waste-early', 'waste-new', 'loss'];
  function problemsOf(byAd, cards) {
    var out = [];
    (cards || []).forEach(function (c) {
      var code = null;
      ((byAd && byAd[c.id] && byAd[c.id].issues) || []).forEach(function (i) {
        if (code || i.level !== 'critical' || i.minor) return;
        code = [i.code].concat(i.also || []).filter(function (x) { return PROBLEM_CODES.indexOf(x) > -1; })[0] || null;
      });
      if (code) out.push({ ad: String(c.nativeId || c.id), code: code });
    });
    return out;
  }

  // إعلان اتسجّل «من غير ولا نتيجة» (مكانش باع في أيامه وقتها) وبعدها باع: إعلان مبيعات — خسارة اليوم الإنفاق ناقص المبيعات. بس لو كل يوم فيه نتيجة
  // فيه مبيعات (النتيجة = الطلب نفسه): إعلان محادثات اتنسب له طلب مبيتحوّلش (أيام محادثاته من غير مبيعات كانت هتبقى خسارة كاملة)
  function typeOf(kind, days) {
    if (kind !== 'results') return kind;
    var sold = false, other = false;
    (days || []).forEach(function (d) { if (d && num(d.sales) > 0) sold = true; else if (d && num(d.results) > 0) other = true; });
    return sold && !other ? 'sales' : kind;
  }

  // ---------- نهاية المشكلة ----------
  // المشكلة قايمة طول ما إعلانها عليه تنبيه عاجل (نفس اللي ظاهر في الصفحة والبريد)، وبتخلص لما يختفي. القاعدة القديمة (يومين ورا بعض مش سيئين)
  // كانت غلط في الاتجاهين: إعلان بيبيع طلب كل يومين أو تلاتة مبيجمّعش يومين كويسين، فمشكلته كانت بتفضل «تحتاج تدخّلك» و«ضاع» بيكبر وعائد أسبوعه
  // فوق الهدف؛ وإعلان آخر يومين له كويسين وأسبوعه لسه تحت الهدف كانت مشكلته بتخلص وتتسجّل من جديد مع كل تحديث.
  // clearDay = أول يوم شفناه فيه من غير التنبيه (cleared_at). التنبيه بيتحكم بالأيام المكتملة، فاختفاؤه يومها يعني لحد اليوم اللي قبله
  //  - isOver: خلصت خلاص؟ عدّى END_DAYS من غير ما يرجع، أو آخر يومين مكتملين معروفين ومش سيئين (تعافى واضح). قبلها ممكن يرجع بكرة (إعلان
  //    بيتذبذب حوالين الخط) — مشكلة واحدة مش اتنين
  function isOver(days, clearDay, today, kind, target) {
    if (shiftKey(clearDay, END_DAYS) <= today) return true;
    var m = byKey(days);
    for (var i = 1; i <= END_DAYS; i++) { var d = m[shiftKey(today, -i)]; if (!d || badDay(d, kind, target)) return false; }
    return true;
  }
  //  - lastDayOf: آخر يوم ممكن يبقى منها — اللي قبل clearDay، أو clearDay نفسه لو الإعلان وقف فيه (اليوم اللي بعده كمل ومن غير إنفاق): صرفه يومها
  //    قبل ما يقف منها كمان
  function lastDayOf(days, clearDay, today) {
    var next = shiftKey(clearDay, 1), d = byKey(days)[next];
    return next < today && d && !(num(d.spend) > 0) ? clearDay : shiftKey(clearDay, -1);
  }
  //  - lastBad: آخر يوم سيئ في [start، to]. يوم مش معروف ممكن يكون هو الآخر، فبيبقى آخرها (وباين إنه ناقص) — إلا لو ليها نهاية متسجّلة (had): أيام
  //    ناقصة مبتحرّكش نهاية مشكلة. مفيش ولا يوم سيئ (المبيعات اتنسبت متأخر) = النهاية المتسجّلة أو to
  function lastBad(days, start, to, kind, target, had) {
    var m = byKey(days);
    for (var k = to, g = 0; k >= start && g < LOOK_BACK; k = shiftKey(k, -1), g++) {
      if (!m[k]) return had || k;
      if (badDay(m[k], kind, target)) return k;
    }
    return had || to;
  }

  // المبالغ. p = { start: يوم، alertAt: وقت (ISO)، handledAt: وقت أو null، end: آخر يوم بيتحسب أو null (لحد النهارده)، kind، credit }
  // credit = false: التصرّف كان قبل ما تنبيهنا يوصل (رصد خادم بس) — الخسارة لحد التصرّف زي ما هي، ومفيش توفير بيتنسب لـ Ads Center
  // opts = { tz، today: اليوم بتوقيت الحساب، actionShare: نصيب يوم التصرّف قبل التصرّف من أرقام الساعات (٠–١) — من غيرها اليوم كله (زي قبل)،
  //          settleDays، gone: يوم ناقص قبله مش هيوصل خلاص (value.ts goneBefore) — مبيمنعش «نهائي»،
  //          cap: آخر يوم خسارة يتحسب هنا (مشكلة أحدث على نفس الإعلان بتبدأ بعده — يوم واحد مبيتحسبش في مشكلتين) }
  //  - ضاع: خسارة كل يوم من البداية لحد التصرّف (يومه بنصيبه)، أو النهاية، أو النهارده «حتى الآن». lostBefore = قبل يوم التنبيه، وlostAfter
  //    = من يوم التنبيه (التنبيه وصل في يومه، والتصرّف كان ممكن فيه)
  //  - توفير تقديري: الأساس = متوسط خسارة أيام المشكلة قبل يوم التصرّف (٣ بالكتير — من البداية بس: أيام قبلها مش من المشكلة). التصرّف
  //    في يوم البداية = خسارة يومه هو الأساس. وبعدين عن كل يوم مكتمل من الـ ٣ اللي بعد يوم التصرّف: الأساس ناقص خسارته الفعلية، ومش أقل
  //    من صفر. اليوم اللي لسه مخلصش مبيدخلش (من غير توقّع)، وباقي يوم التصرّف بعده مش خسارة ولا توفير
  //  - byDay: خسارة وتوفير كل يوم — الفترة بتجمع أيامها هي (قرار ٦ ديسمبر)
  //  - final: الأيام كلها خلصت ونسبها خلص: التوفير خلص من settleDays، أو المشكلة خلصت من غير تصرّف من settleDays
  function amounts(p, days, opts) {
    opts = opts || {};
    var m = byKey(days), tz = opts.tz || 'UTC', today = opts.today, settle = opts.settleDays != null ? opts.settleDays : SETTLE_DAYS;
    var lastComplete = shiftKey(today, -1);
    var alertDay = (p.alertAt && keyInTz(p.alertAt, tz)) || p.start;
    var actDay = p.handledAt ? keyInTz(p.handledAt, tz) : null;
    var share = actDay && opts.actionShare != null && opts.actionShare >= 0 && opts.actionShare <= 1 ? opts.actionShare : 1;
    var credit = !!actDay && p.credit !== false;
    var out = { lost: 0, lostBefore: 0, lostAfter: 0, saving: null, base: null, byDay: {}, missing: [], final: false };
    var add = function (k, field, v) { var o = out.byDay[k] = out.byDay[k] || { lost: 0, saving: 0 }; o[field] += v; };
    // اتعالجت: لحد يوم التصرّف، حتى لو آخر يوم سيئ قبله. وإلا لحد آخرها
    var lostEnd = [actDay || p.end || today, today].concat(opts.cap ? [opts.cap] : []).sort()[0];
    for (var k = p.start, g = 0; k <= lostEnd && g < LOOK_BACK; k = shiftKey(k, 1), g++) {
      var d = m[k];
      if (!d) { out.missing.push(k); continue; }
      var v = dayLoss(d, p.kind) * (k === actDay ? share : 1);
      out.lost += v;
      if (k < alertDay) out.lostBefore += v; else out.lostAfter += v;
      add(k, 'lost', v);
    }
    if (credit) {
      var baseDays = [];
      for (var b = BASE_DAYS; b >= 1; b--) { var bk = shiftKey(actDay, -b); if (bk >= p.start) baseDays.push(bk); }
      if (!baseDays.length) baseDays.push(actDay);
      var sum = 0, miss = false;
      baseDays.forEach(function (bk) { if (!m[bk]) { miss = true; out.missing.push(bk); } else sum += dayLoss(m[bk], p.kind); });
      if (!miss) {
        out.base = sum / baseDays.length;
        out.saving = 0;
        for (var s = 1; s <= SAVE_DAYS; s++) {
          var sk = shiftKey(actDay, s);
          if (sk > lastComplete) break;
          if (!m[sk]) { out.missing.push(sk); continue; }
          var sv = Math.max(0, out.base - dayLoss(m[sk], p.kind));
          out.saving += sv;
          add(sk, 'saving', sv);
        }
      }
    }
    // أيام الأساس الناقصة (التوفير مش معروف) في missing كمان
    var lastDay = actDay ? shiftKey(actDay, SAVE_DAYS) : p.end;
    out.final = !!lastDay && !out.missing.some(function (x) { return !opts.gone || x >= opts.gone; }) && shiftKey(lastDay, settle) <= today;
    return out;
  }

  // مجموع أيام فترة [since, until] من byDay
  function inPeriod(byDay, since, until) {
    var r = { lost: 0, saving: 0 };
    Object.keys(byDay || {}).forEach(function (k) { if (k >= since && k <= until) { r.lost += byDay[k].lost || 0; r.saving += byDay[k].saving || 0; } });
    return r;
  }

  global.PauseProofValue = {
    SAVE_DAYS: SAVE_DAYS, BASE_DAYS: BASE_DAYS, END_DAYS: END_DAYS, SETTLE_DAYS: SETTLE_DAYS, LOG_DAYS: LOG_DAYS,
    badDay: badDay, dayLoss: dayLoss, streakStart: streakStart, problemsOf: problemsOf, typeOf: typeOf, isOver: isOver, lastDayOf: lastDayOf, lastBad: lastBad,
    amounts: amounts, inPeriod: inPeriod,
    _: { shiftKey: shiftKey, keyInTz: keyInTz }
  };
})(window);
