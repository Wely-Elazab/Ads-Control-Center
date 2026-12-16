// =====================================================================
// Ads Center — الأساس المشترك
// =====================================================================
// اللغة والتنسيق (أرقام، عملة، تواريخ)، الحماية من XSS، فترة البيانات، الجلسة، رسائل الحالة،
// وحالة الأداة المشتركة (الإعلانات المحمّلة والفلاتر) — كل الملفات التانية بتعتمد عليه.
// الملفات بتتحمّل بالترتيب ده وبتتشارك نفس النطاق العام (من غير bundler):
//   i18n → alerts → core → meta → google → snapchat → tiktok → ui → route → main
// أي كود بيتنفّذ وقت التحميل مسموحله يستخدم اللي في الملفات اللي قبله بس — الباقي جوه دوال.

  // ---------- اللغة ----------
  // كل النصوص في i18n.js — t('مفتاح', { متغيرات }). الأرقام العربية (٠١٢) بتظهر في الواجهة العربية بس
  function t(key, vars) { return window.I18N ? I18N.t(key, vars) : key; }
  function isAr() { return !window.I18N || I18N.lang === 'ar'; }
  // اسم مع عدد بالصيغة الصح في كل لغة ("٥ إعلانات" / "١٥ إعلان" / "1 ad")
  function noun(n, base) { return I18N.noun(n, base); }
  // العدد والمعدود عبارة واحدة: «حساب واحد» / «حسابين» / «٣ حسابات» (i18n.js countNoun — kase: 'gen' افتراضياً، 'nom'، 'acc')
  function countNoun(n, base, kase) { return I18N.countNoun(n, base, ar, kase); }
  // كائن بيرجّع النص المترجم وقت القراءة — عشان تغيير اللغة يبان من غير ما نبني الكائنات من الأول
  function i18nMap(keys) {
    var o = {};
    Object.keys(keys).forEach(function (k) {
      Object.defineProperty(o, k, { enumerable: true, get: function () { return t(keys[k]); } });
    });
    return o;
  }
  var ARABIC_DIGITS = ['٠','١','٢','٣','٤','٥','٦','٧','٨','٩'];
  function ar(n) { return isAr() ? String(n).replace(/[0-9]/g, function (d) { return ARABIC_DIGITS[d]; }) : String(n); }
  function decSep() { return isAr() ? '٫' : '.'; }
  // العملة بتيجي من الحساب الإعلاني نفسه. لو المنصة مرجّعتهاش بنسيبها فاضية —
  // قبل كده كانت "ر.س" افتراضياً، فحساب بالجنيه كان ممكن يظهر بالريال
  var CURRENCY_LABELS = { SAR: 'ر.س', AED: 'د.إ', EGP: 'ج.م', KWD: 'د.ك', QAR: 'ر.ق', BHD: 'د.ب', OMR: 'ر.ع', JOD: 'د.أ', USD: '$', EUR: '€', GBP: '£' };
  var CURRENCY_SYMBOLS_EN = { USD: '$', EUR: '€', GBP: '£' };
  // رمز العملة بييجي من المنصة وبيتكتب مع المبلغ جوه HTML من غير esc في أماكن كتير (money): أي قيمة مش رمز عملة (٢–٥ حروف لاتينية)
  // بتتشال بدل ما تتعرض زي ما هي — دفاع في العمق (التدقيق الشامل ١١ نوفمبر ٢٠٢٦؛ فحص كل مواضع بناء HTML في ui.js ملقاش غيرها)
  function currencyLabel(cur) {
    if (!cur) return '';
    var code = /^[A-Za-z]{2,5}$/.test(String(cur)) ? String(cur) : '';
    if (!isAr()) return CURRENCY_SYMBOLS_EN[cur] || code;
    return CURRENCY_LABELS[cur] || code;
  }
  // رقم بفاصل الآلاف (٢٬٤٠٠ / 2,400). keepSmallDecimal: الأرقام الأقل من ١٠ بخانة عشرية لو فيها كسور
  // (٠٫٤ مش ٠) — عشان صرف صغير زي "صرف ١ بس" ميتقريش صفر. وأقل من ١ بخانتين، وأقل من ٠٫١ بتلاتة (التدقيق العميق ٢٤ أكتوبر،
  // حساب حقيقي: «تكلفة التمريرة ٠٫١ $، أقل بـ٢٩٪ من المتوسط (٠٫١ $)» والحقيقي ٠٫٠٧ و٠٫١٠)
  function fmtNum(n, keepSmallDecimal) {
    var v = Number(n) || 0, a = Math.abs(v), d = a < 0.1 ? 3 : (a < 1 ? 2 : 1), f = Math.pow(10, d);
    var s = (keepSmallDecimal && v !== 0 && a < 10 && Math.round(v) !== v)
      ? String(Math.round(v * f) / f).replace('.', decSep())
      : Math.round(v).toLocaleString('en-US').replace(/,/g, isAr() ? '٬' : ',');
    return ar(s);
  }
  function money(n, cur) {
    var label = currencyLabel(cur);
    return fmtNum(n, true) + (label ? ' ' + label : '');
  }
  // عملة الإعلانات المعروفة (لمبلغ صفر مالوش عملة زي "معرّض للهدر: ٠") — null لو مفيش
  function defaultCurrency() {
    for (var i = 0; i < candidates.length; i++) if (candidates[i].currency) return candidates[i].currency;
    return null;
  }
  // رقم بخانة عشرية واحدة بالأرقام العربية (مثال: ٢٫٥)
  // الأرقام اليومية بتتخزن بخانتين عشريتين — التقريب لأقرب رقم صحيح بيحصل وقت العرض بس،
  // عشان صرف صغير زي ٠٫٤ ميتحسبش صفر ويبوّظ تنبيهات زي "مصرفش أمس"
  function r2(n) { return Math.round((n || 0) * 100) / 100; }
  // رقم من نص جاي من منصة — أي قيمة مش رقم بتبقى صفر، عشان «NaN» متظهرش في الأرقام ولا تبوّظ المجاميع
  function num(v) { var n = parseFloat(v); return isFinite(n) ? n : 0; }
  function numAr(n) { var r = Math.round((n || 0) * 10) / 10; return ar(String(r).replace('.', decSep())); }
  // بخانتين — لما رقم بيتقارن بحد في نفس الجملة والتقريب لخانة واحدة بيخلّيهم زي بعض (alerts.js rx، diagnosis.js targetLine)
  function numAr2(n) { var r = Math.round((n || 0) * 100) / 100; return ar(String(r).replace('.', decSep())); }
  function roasStr(r) { if (!r) return '—'; return '×' + numAr(r); }
  // العائد جنب حد (العائد المستهدف): «×٤٫٩٦، أقل من المستهدف (×٥)» مش «×٥، أقل من المستهدف (×٥)» (مراجعة المرحلة ٤ ر٧٥)
  function roasVs(r, ref) { return r && ref && numAr(r) === numAr(ref) && Math.abs(r - ref) > 1e-9 ? '×' + numAr2(r) : roasStr(r); }
  function sinceLabel(n) {
    if (n == null) return '';
    if (n === 0) return t('since.today');
    if (n === 1) return t('since.1');
    if (n === 2) return t('since.2');
    // «منذ ٥ أيام» / «منذ ١٥ يوماً» / «منذ ١٠٠ يوم»
    return t(I18N.countKey(n, 'since.n.one', 'since.n.many', 'since.n.acc'), { n: ar(n) });
  }
  // بيرجّع null لو التاريخ مش موجود أو غلط — "٠ يوم" كانت بتتقري غلط إنه اتطلق النهارده
  function daysBetween(dateStr) {
    if (!dateStr) return null;
    var then = new Date(dateStr).getTime();
    if (isNaN(then)) return null;
    return Math.max(0, Math.round((Date.now() - then) / 86400000));
  }
  function hashCode(str) {
    var h = 0;
    for (var i = 0; i < str.length; i++) { h = ((h << 5) - h + str.charCodeAt(i)) | 0; }
    return Math.abs(h);
  }

  // ---------- حماية من XSS ----------
  // أي نص جاي من المنصات (اسم إعلان، عنوان، نص، رابط) كتبه المعلن — ممكن يحتوي HTML أو سكربت.
  // كل حاجة بتدخل innerHTML لازم تعدّي على esc()، وكل رابط على safeUrl()
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, function (ch) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch];
    });
  }
  // بيرجّع الرابط بس لو http/https وكامل — أي حاجة تانية (javascript: أو data: أو رابط ناقص
  // كان هيتحوّل لرابط على موقعنا إحنا) بترجع null
  function safeUrl(u) {
    if (!u || u === '—') return null;
    try {
      var parsed = new URL(String(u));
      return (parsed.protocol === 'https:' || parsed.protocol === 'http:') ? parsed.href : null;
    } catch (e) { return null; }
  }
  // HTML المعاينة اللي بيرجع من Meta: بناخد منه الـ iframe بس، وبنتأكد إن مصدره facebook.com
  // بدل ما نحط HTML خام من API جوه الصفحة.
  // المقاس: Meta بتحدد عرض وارتفاع الإطار حسب شكل الإعلان — لازم نحافظ عليهم (كأرقام بس)،
  // وإلا الإعلان بيتقص أو بيصغر. مشغّل الفيديو (plugins/video.php) بيتمدد بعرض النافذة بنفس النسبة،
  // وصفحة المعاينة (preview_iframe) بتتعرض بمقاسها الأصلي لأن محتواها مش بيتمدد
  // size = مقاس ثابت بدل مقاس Meta (معاينة الصيغ في ui.js showMedia: Meta بترجّع ٢٧٤×٢١٣ لريلز فيديو طولي و٣٢٠×٥٢٥ لإنستغرام
  // والمحتوى أكبر منهم — حساب حقيقي ١٠ أكتوبر ٢٠٢٦)
  function metaIframeHtml(html, size) {
    try {
      var doc = new DOMParser().parseFromString(String(html || ''), 'text/html');
      var frame = doc.querySelector('iframe');
      var src = frame && safeUrl(frame.getAttribute('src'));
      if (!src || !/(^|\.)facebook\.com$/i.test(new URL(src).hostname)) return null;
      var dim = function (name, fallback) {
        var n = parseInt(frame.getAttribute(name), 10);
        return (n >= 150 && n <= 2000) ? n : fallback;
      };
      var w = size ? size.w : dim('width', 540), h = size ? size.h : dim('height', 690);
      var style = /\/plugins\/video\.php/.test(src)
        ? 'width:100%;aspect-ratio:' + w + ' / ' + h + ';'
        : 'width:' + w + 'px;height:' + h + 'px;';
      return '<iframe src="' + esc(src) + '" style="' + style + '" allowfullscreen="true" allow="autoplay; clipboard-write; encrypted-media; picture-in-picture; web-share"></iframe>';
    } catch (e) { return null; }
  }
  function monthsShort() { return window.I18N ? I18N.months() : ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12']; }

  // ---------- تواريخ بتوقيت الحساب الإعلاني ----------
  // كل منصة بترجّع التواريخ بتوقيت الحساب نفسه، فلازم مفاتيح الأيام عندنا تتحسب بنفس التوقيت —
  // مش بـ toISOString() (UTC) اللي كان بيزحلق اليوم في أول ساعات الصبح بتوقيت السعودية مثلاً
  var BROWSER_TZ = (function () { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ''; } catch (e) { return ''; } })();
  function todayKeyInTz(tz) {
    var base = { year: 'numeric', month: '2-digit', day: '2-digit' };
    function fmt(opts) {
      var parts = new Intl.DateTimeFormat('en-US', opts).formatToParts(new Date());
      var get = function (t) { return parts.filter(function (x) { return x.type === t; })[0].value; };
      return get('year') + '-' + get('month') + '-' + get('day');
    }
    if (tz) { try { return fmt(Object.assign({ timeZone: tz }, base)); } catch (e) { /* توقيت غير معروف */ } }
    return fmt(base);
  }
  // نافذة تقييم الإعلانات: ٧ أيام مكتملة + يوم untilKey (النهارده) = ٨ أيام من الأقدم للأحدث — حساب تقويمي بحت.
  // قبل ١٠ أكتوبر ٢٠٢٦ كانت ٧ أيام شاملة النهارده، فـ«الأسبوع» في الحكم كان ٦ أيام مكتملة بس (قرار صاحب المنتج).
  // الاسم فضل زي ما هو عشان المُشغّل (runner.ts) والمنصات بيستخدموه
  var WEEK_SLOTS = 8;
  function last7Days(untilKey) {
    var p = untilKey.split('-').map(Number);
    var out = [];
    for (var i = WEEK_SLOTS - 1; i >= 0; i--) {
      var d = new Date(Date.UTC(p[0], p[1] - 1, p[2] - i));
      out.push({ key: d.toISOString().slice(0, 10) });
    }
    return out;
  }
  function daysFromRange(range) { return last7Days((range && range.until) || todayKeyInTz(BROWSER_TZ)); }

  var candidates = [];
  // الترتيب الافتراضي "الأولوية": الإعلانات اللي محتاجة انتباه تظهر الأول
  // فلتر الحالة واحد: يحتاج مراجعة / يحتاج تحسين / جيد / متوقف (كان فلترين متداخلين: الحالة + تقييم الأداء)
  var filters = { platform: 'all', format: 'all', health: 'all', text: '', sort: 'priority' };

  // ---------- الإعلانات المتوقفة: بتظهر وبتتحمّل عند الطلب بس (اقتراح صاحب المنتج) ----------
  // الافتراضي: الشغّالة (+ المتوقفة اللي عليها تنبيه عاجل زي «إعلان ناجح وقف فجأة»). الباقي بيظهر بزرار في آخر
  // القايمة، أو بفلتر «متوقف»، أو لو العميل بيدوّر بالاسم. المتوقفة اللي صرفت في الفترة بتيجي مع الأرقام أصلاً،
  // فالمجاميع والتنبيهات مش بتتأثر — اللي بيتأجل هو المتوقفة القديمة بس (على حساب حقيقي: ٦١٨ إعلان و~٦٠ ثانية)
  var showStopped = false;
  var stoppedLoaders = {};   // دالة لكل منصة بتحمّل متوقفاتها لو لسه متحمّلتش (Meta حالياً)
  // تحميل بس (البحث بالاسم وفلتر «متوقف» محتاجين المتوقفة كلها، من غير ما تفضل ظاهرة بعدها)
  function loadStoppedAds() {
    Object.keys(stoppedLoaders).forEach(function (p) { if (typeof stoppedLoaders[p] === 'function') stoppedLoaders[p](); });
  }
  // الزرار: تحميل + إظهار
  function requestStoppedAds() {
    showStopped = true;
    loadStoppedAds();
    if (typeof render === 'function') render();
  }

  // ---------- حفظ الجلسة ----------
  // Snapchat وTikTok بيعملوا إعادة توجيه للصفحة كلها، فكل اللي في الذاكرة كان بيضيع
  // (إعلانات Meta/Google المحمّلة قبلها). عشان كده بنحفظ في sessionStorage:
  //   - التوكنز (مع وقت انتهائها) — Meta مش محتاجة، الـ SDK بتاعها بيحتفظ بالجلسة لوحده
  //   - الحساب المحمّل حالياً من كل منصة، وقائمة الحسابات، وبيانات الحسابات (توقيت...)
  // مش بنحفظ الإعلانات نفسها: بنعيد تحميلها من المنصات، فالأرقام دايماً حديثة ومفيش خطر امتلاء التخزين.
  // sessionStorage خاص بالتاب ده بس وبيتمسح لما التاب يتقفل.
  var SESSION_KEY = 'pauseproof.session.v1';
  var sessionTokens = {};    // { google: { token, expiresAt }, snapchat: ..., tiktok: ... }
  var activeSources = {};    // { meta: 'act_1', google: '123', ... }
  var platformOptions = {};  // { google: [{ value, label }], ... }
  // بيانات إضافية لكل حساب (توقيت، login-customer-id لـ Google...) — المفتاح "platform:id"
  var accountInfo = {};

  function saveSession() {
    try {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({
        tokens: sessionTokens, active: activeSources, options: platformOptions, accountInfo: accountInfo
      }));
    } catch (e) { /* تخزين مقفول (وضع خاص مثلاً) — الأداة تكمل عادي من غير حفظ */ }
  }
  function readSession() {
    try { var v = JSON.parse(sessionStorage.getItem(SESSION_KEY) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch (e) { return null; }
  }
  // بنقرا الجلسة المحفوظة دلوقتي، قبل أي حفظ جديد ممكن يكتب فوقها
  var savedSession = readSession();

  var PLATFORMS = ['meta', 'google', 'snapchat', 'tiktok'];
  var PLATFORM_NAMES = { meta: 'Meta', google: 'Google Ads', snapchat: 'Snapchat', tiktok: 'TikTok' };
  function platformOfSource(source) { return String(source || '').split(':')[0]; }

  // ---------- حالة كل منصة (للشاشة لما مفيش إعلانات أو فيه مشكلة) ----------
  // { kind: 'error' | 'expired' | 'empty' | 'noAccounts', msg } — مفيش حالة = المنصة اتحمّلت تمام (أو مش متصلة).
  // قبل كده لو الحساب فاضي أو التحميل فشل، شاشة «اربط حسابك» كانت بترجع كأن العميل مش مربوط
  var platformState = {};
  function setPlatformState(platform, state) {
    if (state) platformState[platform] = state; else delete platformState[platform];
  }
  function isConnected(platform) {
    return !!(activeSources[platform] || (platformOptions[platform] && platformOptions[platform].length) || platformState[platform]);
  }

  // ---------- آخر حساب اختاره العميل في كل منصة ----------
  // بيتحفظ على الجهاز (رقم الحساب بس) — عشان المرة الجاية يفتح على نفس الحساب بدل أول واحد في القايمة
  var LAST_ACCOUNT_KEY = 'acc.lastAccount.v1';
  var lastAccounts = (function () {
    // لازم يبقى object — قيمة زي «5» كانت بتوقف زرار «فصل» بخطأ
    try { var v = JSON.parse(localStorage.getItem(LAST_ACCOUNT_KEY) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; }
  })();
  function saveLastAccounts() { try { localStorage.setItem(LAST_ACCOUNT_KEY, JSON.stringify(lastAccounts)); } catch (e) { /* مش مهم */ } }
  function rememberAccount(platform, id) { if (id && lastAccounts[platform] !== id) { lastAccounts[platform] = id; saveLastAccounts(); } }
  function forgetAccount(platform) { if (platform in lastAccounts) { delete lastAccounts[platform]; saveLastAccounts(); } }
  // الحساب اللي يتفتح: المحفوظ لو لسه موجود (آخر اختيار، أو الرابط المفتوح) ← حساب المتجر المفتوح لو ظاهر (ui.js storeAccountOf — جهاز جديد بيفتح
  // على متجرك؛ ٥ ديسمبر ٢٠٢٦، بعد ما المنتقي بقى حر) ← أول حساب شغّال (isActive) ← أول حساب
  function pickAccount(platform, accounts, isActive) {
    var ids = accounts.map(function (a) { return a.id; });
    if (lastAccounts[platform] && ids.indexOf(lastAccounts[platform]) !== -1) return lastAccounts[platform];
    var store = typeof storeAccountOf === 'function' ? storeAccountOf(platform) : null;
    if (store && ids.indexOf(store) !== -1) return store;
    var active = isActive ? accounts.filter(isActive)[0] : null;
    return (active || accounts[0]).id;
  }

  // بداية تحميل حساب: لو حساب مختلف عن المعروض، إعلانات الحساب القديم لنفس المنصة بتتشال فوراً.
  // قبل كده لو الحساب الجديد فاضي أو فشل، إعلانات القديم كانت بتفضل ظاهرة تحت اسم الجديد
  function selectSource(platform, id) {
    if (activeSources[platform] !== id) {
      candidates = candidates.filter(function (c) { return platformOfSource(c.source) !== platform; });
    }
    activeSources[platform] = id;
    rememberAccount(platform, id);
    saveSession();
  }

  // ---------- طلبات سيرفر الأداة (/api/...) ----------
  // بيرجّع { status, ok, data } دايماً — حتى لو الرد مش JSON (صفحة خطأ مثلاً)، أو النت قطع، أو الطلب طوّل.
  // قبل كده انقطاع النت كان بيطلع خطأ تقني زي "Failed to fetch"، وطلب معلّق كان بيسيب مؤشر التحميل
  // يلف على طول — دلوقتي بعد دقيقة بيتلغي برسالة واضحة والعميل يقدر يضغط «حاول مرة أخرى»
  var API_TIMEOUT_MS = 60000;
  // هيدر دخول الأداة (js/auth.js) — من غيره /api بيرد ٤٠١ code: LOGIN (api/_login.js). null = تجديد مفتاح الدخول وقع بسبب عطل (النت أو
  // Supabase): الطلب مبيتبعتش من غير مفتاح — كان بيرجع ٤٠١ والأداة تودّي العميل لصفحة الدخول، وهناك جلسته كانت بتتمسح (التدقيق الشامل
  // ٢٥ نوفمبر ٢٠٢٦، ١٢٣)
  function loginHeaders() {
    return typeof window !== 'undefined' && window.AuthLogin ? window.AuthLogin.headers().catch(function () { return null; }) : Promise.resolve({});
  }
  function apiPost(path, body) {
    return loginHeaders().then(function (auth) {
      if (auth === null) return { status: 0, ok: false, data: { error: t('s.network'), code: 'NETWORK' } };
      return apiSend(path, body, auth);
    }).then(function (res) {
      // الدخول للأداة خلص أو مكتملش — صفحة الدخول، مش «ربط المنصة خلص»
      if (window.AuthLogin && AuthLogin.isLoginFailure(res)) AuthLogin.toLogin();
      return res;
    });
  }
  function apiSend(path, body, auth) {
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, API_TIMEOUT_MS) : null;
    var headers = { 'Content-Type': 'application/json' };
    Object.keys(auth || {}).forEach(function (k) { headers[k] = auth[k]; });
    return fetch(path, { method: 'POST', headers: headers, body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) {
        return r.text().then(function (txt) {
          var data = null;
          try { data = txt ? JSON.parse(txt) : null; } catch (e) { data = null; }
          if (!data || typeof data !== 'object') data = { error: r.ok ? t('s.badResponse') : t('s.serverError', { code: ar(r.status) }) };
          return { status: r.status, ok: r.ok, data: data };
        });
      })
      // .catch مش تاني باراميتر في then — عشان يلقط كمان المهلة لو خلصت والرد لسه بيتقري
      .catch(function (err) {
        var timedOut = !!(err && err.name === 'AbortError');
        return { status: 0, ok: false, data: { error: t(timedOut ? 's.timeout' : 's.network'), code: timedOut ? 'TIMEOUT' : 'NETWORK' } };
      })
      .then(function (res) { clearTimeout(timer); return res; });
  }
  function platformPost(platform, path, body) {
    return apiPost(path, body);
  }
  function platformReady(platform) {
    return !!validToken(sessionTokens[platform]);
  }
  // الربط انتهى أو اتلغى (توكن منتهي) — ده مش عطل، العميل محتاج يربط تاني بس
  function isAuthFailure(res) {
    if (!res || (res.data && res.data.code === 'LOGIN')) return false;   // دخول الأداة نفسها (apiPost بيحوّل لصفحة الدخول)
    return res.status === 401 || !!(res.data && res.data.code === 'AUTH');
  }
  // سبب الخطأ بلغة الواجهة: الأخطاء المعروفة (حد الطلبات، الصلاحيات، إعداد السيرفر...) بتتترجم، والباقي بنص
  // المنصة نفسه. بترجع دالة — عشان لو العميل غيّر اللغة، نفس الرسالة تتكتب باللغة الجديدة.
  // قبل كده رسايل السيرفر كانت بالعربي بس، فالعميل اللي مختار إنجليزي كان بيشوفها بالعربي
  var SERVER_ERROR_KEYS = {
    ORIGIN: 'err.origin', WRONG_APP: 'err.wrongApp', NO_SCOPE: 'err.noScope', BAD_REQUEST: 'err.badRequest', CONFIG: 'err.config',
    TIMEOUT: 's.timeout', NETWORK: 's.network', TOO_LARGE: 'err.badRequest', SERVER: 's.unexpected',
    RESOURCE_EXHAUSTED: 'err.rateLimit', RATE_EXCEEDED: 'err.rateLimit', USER_PERMISSION_DENIED: 'err.permission', PERMISSION_DENIED: 'err.permission'
  };
  function apiErrorText(res) {
    var data = (res && res.data) || {};
    var key = SERVER_ERROR_KEYS[data.code] || (res && res.status === 429 ? 'err.rateLimit' : null) ||
      (res && res.status === 403 && !data.code ? 'err.permission' : null);
    var raw = data.error && (data.error.message || data.error);
    return function () { return key ? t(key) : String(raw || t('s.unexpected')); };
  }

  function rememberToken(platform, token, expiresInSec) {
    // بنطرح دقيقة احتياطي عشان منبعتش توكن هينتهي في نص الطلب
    sessionTokens[platform] = { token: token, expiresAt: expiresInSec ? Date.now() + (Number(expiresInSec) - 60) * 1000 : null };
    saveSession();
  }
  function validToken(entry) { return entry && entry.token && (!entry.expiresAt || entry.expiresAt > Date.now()) ? entry.token : null; }

  // ---------- الربط المحفوظ على الجهاز (Google وSnapchat وMeta) ----------
  // النسخة المقفولة من مفتاح التجديد (api/_seal.js) — في localStorage عشان تعيش بعد قفل التاب: العميل ميسجّلش
  // دخول Google كل ساعة ولا Snapchat كل نص ساعة، ولا كل ما يفتح الأداة من جديد (أو من اختصار على الهاتف).
  // مفيش أي نسخة منها عندنا (إلا نسخة حساب Snapchat اللي العميل ضافه لملخصه بالبريد — ui.js digestProof)، ومتتفتحش من غير خادمنا.
  // «فصل» بيمسحها (وGoogle بتلغي الصلاحية عندها كمان).
  // Meta من ٧ أكتوبر ٢٠٢٦: مفتاحها الطويل (نحو ٦٠ يوم) مقفول ومربوط بحساب الدخول للأداة، وبيتفتح عن طريق دالة sync
  // (supabase/functions/sync/metalink.ts) — على الهاتف مكتبة فيسبوك مبتعرفش إن العميل لسه رابط، فكانت بتفصله كل مرة
  var RENEW_KEY = 'acc.renew.v1';
  var RENEW_ENDPOINT = { google: '/api/google-token', snapchat: '/api/snapchat-token', meta: 'sync:meta.renew' };
  function renewStore() {
    try { var v = JSON.parse(localStorage.getItem(RENEW_KEY) || 'null'); return v && typeof v === 'object' && !Array.isArray(v) ? v : {}; } catch (e) { return {}; }
  }
  function sealedFor(platform) { var s = renewStore()[platform]; return RENEW_ENDPOINT[platform] && typeof s === 'string' && s ? s : null; }
  function keepSealed(platform, sealed) {
    var all = renewStore();
    if (sealed) all[platform] = sealed; else delete all[platform];
    try { localStorage.setItem(RENEW_KEY, JSON.stringify(all)); } catch (e) { /* التخزين مقفول — الدخول بيكمل بالجلسة العادية */ }
  }
  function setAccessToken(platform, token) {
    if (platform === 'google') googleAccessToken = token;
    else if (platform === 'snapchat') snapchatAccessToken = token;
  }
  // تجديد الجلسة من غير دخول — Promise<boolean>: true = جلسة جديدة اتحفظت.
  // لو الخادم قال إن الربط المحفوظ مبقاش صالح (AUTH) بيتمسح؛ عطل مؤقت (شبكة) بيسيبه للمرة الجاية.
  // طلبين في نفس الوقت لنفس المنصة بيستنوا نفس التجديد
  var renewing = {};
  function renewSession(platform) {
    var sealed = sealedFor(platform);
    if (!sealed) return Promise.resolve(false);
    if (renewing[platform]) return renewing[platform];
    renewing[platform] = (platform === 'meta' ? renewMeta(sealed) : apiPost(RENEW_ENDPOINT[platform], { sealed: sealed }).then(function (res) {
      var data = res.data || {};
      if (res.ok && data.access_token) {
        if (data.sealed) keepSealed(platform, data.sealed);
        setAccessToken(platform, data.access_token);
        rememberToken(platform, data.access_token, data.expires_in);
        return true;
      }
      if (isAuthFailure(res)) keepSealed(platform, null);
      return false;
    })).then(function (ok) { delete renewing[platform]; return ok; });
    return renewing[platform];
  }
  // Meta: الفتح عن طريق sync (محتاج دخول الأداة). ٤١٠ = النسخة مبقتش تنفع (انتهت، اتلغت عند فيسبوك، أو لحساب دخول تاني)
  // فبتتمسح؛ أي فشل تاني (شبكة، Meta واقعة) بيسيبها للمرة الجاية
  function renewMeta(sealed) {
    return syncCall({ action: 'meta.renew', sealed: sealed }).then(function (data) {
      if (!data || !data.access_token) return false;
      rememberToken('meta', data.access_token, data.expires_in);
      return true;
    }, function (e) {
      if (e && e.status === 410) keepSealed('meta', null);
      return false;
    });
  }
  // بعد دخول فيسبوك (FB.login أو جلسة المكتبة على اللابتوب): نسخة مقفولة على الجهاز + المفتاح الطويل للتاب ده.
  // في الخلفية — لو فشلت، الأداة بتكمل بجلسة المكتبة زي الأول
  function keepMetaLink(shortToken) {
    if (!shortToken || typeof syncCall !== 'function') return;
    syncCall({ action: 'meta.seal', token: shortToken }).then(function (data) {
      if (!data || !data.sealed || !data.access_token) return;
      keepSealed('meta', data.sealed);
      rememberToken('meta', data.access_token, data.expires_in);
    }, function () { /* المرة الجاية */ });
  }

  // لو المستخدم بدّل الحساب بسرعة، رد الحساب القديم ممكن يوصل بعد الجديد ويكتب فوقه.
  // كل عملية تحميل لمنصة بتاخد رقم، والرد بيتجاهل نفسه لو بقى قديم
  var loadSeq = {};
  // وسجل تعديلات حسابات المنصة (ui.js valueActions) بيتمسح مع كل تحميل: سجل أقدم من الأرقام كان هيقول «انتهت بدون تصرّف» على إعلان العميل لسه موقّفه،
  // لحد ما السجل الجديد يوصل
  function beginLoad(platform) {
    loadSeq[platform] = (loadSeq[platform] || 0) + 1;
    if (typeof valueActions !== 'undefined') Object.keys(valueActions).forEach(function (k) { if (k.indexOf(platform + ':') === 0) delete valueActions[k]; });
    return loadSeq[platform];
  }
  function isCurrentLoad(platform, token) { return loadSeq[platform] === token; }

  // ---------- فترة البيانات ----------
  // زي اختيار التاريخ في المنصات: الفترة بتحدد أرقام الصرف والنتائج والعائد اللي بتظهر لكل إعلان.
  // التنبيهات مش بتتأثر — بتفضل دايماً على آخر ٧ أيام لأنها عن الوضع الحالي.
  // الفترة بتتحسب بتوقيت كل حساب، بنفس منطق السيرفر (api/_dates.js → resolvePeriod)
  var PERIOD_KEY = 'acc.period.v1';
  var PERIOD_LABELS = i18nMap({
    today: 'period.today', yesterday: 'period.yesterday', todayYesterday: 'period.todayYesterday', last7: 'period.last7', last14: 'period.last14',
    last28: 'period.last28', last30: 'period.last30', thisWeek: 'period.thisWeek', lastWeek: 'period.lastWeek',
    thisMonth: 'period.thisMonth', lastMonth: 'period.lastMonth', custom: 'period.custom'
  });
  var PERIOD_MAX_DAYS = 93;
  var period = (function () {
    try {
      var p = JSON.parse(localStorage.getItem(PERIOD_KEY) || 'null');
      if (p && Object.prototype.hasOwnProperty.call(PERIOD_LABELS, p.preset)) return p;
    } catch (e) { /* تخزين مقفول */ }
    return { preset: 'last7' };
  })();
  function savePeriod() { try { localStorage.setItem(PERIOD_KEY, JSON.stringify(period)); } catch (e) { /* مش مهم */ } }
  // فترة المقارنة — نفس خيارات Meta (قياس حي ٧ نوفمبر ٢٠٢٦: الفترة السابقة، الشهر السابق، السنة السابقة، مخصصة) + الأسبوع السابق.
  // mode 'prev' = الافتراضي حسب الفترة (cmpModeFor)؛ 'period' / 'week' / 'month' / 'year' اختيار صريح؛ 'custom' معاها since وuntil.
  // ملخص المتجر بيقارن بيها (dxPeriodFor ← diagnosis.js windowsFor)
  var COMPARE_KEY = 'acc.compare.v1';
  var CMP_MODES = { period: 1, week: 1, month: 1, year: 1 };
  var compare = (function () {
    try {
      var c = JSON.parse(localStorage.getItem(COMPARE_KEY) || 'null');
      if (c && c.mode === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(c.since || '') && /^\d{4}-\d{2}-\d{2}$/.test(c.until || '') && c.since <= c.until) return c;
      if (c && CMP_MODES[c.mode] === 1) return { mode: c.mode };
    } catch (e) { /* تخزين مقفول */ }
    return { mode: 'prev' };
  })();
  function saveCompare() { try { localStorage.setItem(COMPARE_KEY, JSON.stringify(compare)); } catch (e) { /* مش مهم */ } }
  function shiftKey(key, d) {
    var p = key.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + d)).toISOString().slice(0, 10);
  }
  function keyDiffDays(a, b) {
    var pa = a.split('-').map(Number), pb = b.split('-').map(Number);
    return Math.round((Date.UTC(pb[0], pb[1] - 1, pb[2]) - Date.UTC(pa[0], pa[1] - 1, pa[2])) / 86400000);
  }
  function weekStartKey(key) {
    var p = key.split('-').map(Number);
    return shiftKey(key, -new Date(Date.UTC(p[0], p[1] - 1, p[2])).getUTCDay());
  }
  // نفس اليوم بعد عدد شهور — ولو الشهر أقصر آخر يوم فيه: ٣١ أكتوبر ← ٣٠ سبتمبر (زي «الشهر السابق» في Meta)
  function shiftMonths(key, n) {
    var p = key.split('-').map(Number), last = new Date(Date.UTC(p[0], p[1] + n, 0)).getUTCDate();
    return new Date(Date.UTC(p[0], p[1] - 1 + n, Math.min(p[2], last))).toISOString().slice(0, 10);
  }
  // pp = فترة غير المطبّقة (المنتقي بيعرض مدى أي اختيار قبل «تطبيق») — من غيرها الفترة الحالية
  function resolvePeriodFor(tz, pp) {
    var per = pp || period;
    // زي المنصات بالظبط (قياس حي في Meta ٧ نوفمبر ٢٠٢٦، وتوثيق Google Ads): «آخر N يوم» بتخلص أمس، و«اليوم» و«اليوم وأمس» و«هذا الأسبوع»
    // و«هذا الشهر» فيهم النهارده لحد آخر تحديث. النهارده بيظهر لوحده بس لو الفترة مش فيها (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦).
    // الأسبوع بيبدأ الأحد زي Meta (this_week_sun_today). isDefault دايماً false: أرقام الفترة بتتجاب لوحدها من المنصة
    var today = todayKeyInTz(tz), yesterday = shiftKey(today, -1), since = shiftKey(today, -7), until = yesterday, preset = per.preset;
    if (preset === 'today') since = until = today;
    else if (preset === 'yesterday') since = until = yesterday;
    else if (preset === 'todayYesterday') { since = yesterday; until = today; }
    else if (preset === 'last14') since = shiftKey(today, -14);
    else if (preset === 'last28') since = shiftKey(today, -28);
    else if (preset === 'last30') since = shiftKey(today, -30);
    else if (preset === 'thisWeek') { since = weekStartKey(today); until = today; }
    else if (preset === 'lastWeek') { since = shiftKey(weekStartKey(today), -7); until = shiftKey(since, 6); }
    else if (preset === 'thisMonth') { since = today.slice(0, 8) + '01'; until = today; }
    else if (preset === 'lastMonth') { until = shiftKey(today.slice(0, 8) + '01', -1); since = until.slice(0, 8) + '01'; }
    else if (preset === 'custom' && /^\d{4}-\d{2}-\d{2}$/.test(per.since || '') && /^\d{4}-\d{2}-\d{2}$/.test(per.until || '')) {
      since = per.since; until = per.until;
      if (since > until) { var tmp = since; since = until; until = tmp; }
      if (until > today) until = today;
      if (since > until) since = until;
    } else preset = 'last7';
    if (keyDiffDays(since, until) > PERIOD_MAX_DAYS - 1) since = shiftKey(until, -(PERIOD_MAX_DAYS - 1));
    return { preset: preset, since: since, until: until, isDefault: false };
  }
  function periodKey() { return period.preset === 'custom' ? 'custom:' + period.since + ':' + period.until : period.preset; }
  // تاريخ بشكل مقروء: "٣ سبتمبر"
  function fmtKey(key) {
    if (!key) return '';
    var p = key.split('-').map(Number);
    return ar(p[2]) + ' ' + monthsShort()[p[1] - 1];
  }
  // فترة: "١٣–١٩ سبتمبر" لو نفس الشهر، و"٢٨ أغسطس – ٣ سبتمبر" لو شهرين — من غير تكرار الشهر ولا شرطتين ورا بعض
  // مع "الإنفاق — ..."
  function fmtRange(since, until) {
    if (!since || !until || since === until) return fmtKey(since || until);
    var a = since.split('-').map(Number), b = until.split('-').map(Number);
    if (a[0] === b[0] && a[1] === b[1]) return ar(a[2]) + '–' + ar(b[2]) + ' ' + monthsShort()[a[1] - 1];
    return fmtKey(since) + ' – ' + fmtKey(until);
  }
  // فترة جنب فترة تانية: لو في سنتين مختلفتين السنة لازم تبان. فحص حي ٧ نوفمبر ٢٠٢٦ على «السنة السابقة»: الملخص قال
  // «٨ أكتوبر – ٦ نوفمبر مقارنةً بـ ٨ أكتوبر – ٦ نوفمبر» كأنها نفس الفترة
  function fmtCompared(since, until, other) {
    var y = until.slice(0, 4) !== other.until.slice(0, 4) || since.slice(0, 4) !== other.since.slice(0, 4);
    return fmtRange(since, until) + (y ? ' ' + ar(until.slice(0, 4)) : '');
  }
  function periodLabel() {
    if (period.preset !== 'custom') return PERIOD_LABELS[period.preset];
    return fmtRange(period.since, period.until);
  }
  // أرقام الإعلان في الفترة المختارة — لو الفترة هي آخر ٧ أيام بتتحسب من البيانات الأسبوعية نفسها
  function periodOf(c) {
    if (c.period) return c.period;
    // c.sales من ملفات المنصات = الأيام المكتملة بس (زي c.spend) — والجمع احتياطي لبيانات قديمة.
    // مفيش c.period = طلب الفترة فشل: الأرقام دي للأسبوع، ورسالة الحالة بتقول ده (note.periodFailed — meta.js وsnapchat.js وgoogle.js)
    var sales = c.sales != null ? c.sales : (c.dailySales || []).reduce(function (a, b) { return a + b; }, 0);
    return { spend: c.spend || 0, results: c.results, sales: sales, cpr: c.cpr, roas: c.roas };
  }
  // بدقتها الكاملة لحد العرض (money): التقريب لأقرب سنت لكل إعلان قبل الجمع كان بيبعد مجموع الفترة سنت عن المنصة —
  // حساب Snapchat حقيقي (مراجعة المرحلة ٤، ١٧ أكتوبر ٢٠٢٦): ٥٠٩٫٩٧ و١٬١٦٧٫٦٤ قصاد ٥٠٩٫٩٨ و١٬١٦٧٫٦٥ (نفس خلل الأيام — ebc0eef)
  function buildPeriod(spend, results, sales) {
    spend = spend || 0; sales = sales || 0;
    return {
      spend: spend, results: results, sales: sales,
      cpr: (results && spend > 0) ? spend / results : null,
      roas: (sales > 0 && spend > 0) ? sales / spend : null
    };
  }
  // رقم المنصة للفترة المختارة (نفس الإنفاق) — جنب «الأقرب للمتجر» اللي في periodOf. Meta وSnapchat وGoogle دلوقتي (c.plat
  // من meta.js وsnapchat.js وgoogle.js)؛ null = مفيش مقارنة للإعلان ده (منصة تانية، أو المنصة مرجّعتش النوافذ)
  function platOf(c) {
    var pl = c.period ? c.period.plat : c.plat;
    if (!pl) return null;
    return buildPeriod(periodOf(c).spend, pl.results, pl.sales);
  }
  // رقم المنصة نفسها للفترة دايماً: platOf لو المنصة رجّعت الرقمين، وإلا الرقم نفسه — في كل المنصات «مفيش رقم منصة» معناه إن الأقرب
  // للمتجر هو رقم المنصة أصلاً (TikTok، وMeta من غير نوافذ، وSnapchat وGoogle لو طلب المتجر فشل أو الإعلان مش مبيعات)
  function platNumOf(c) { return platOf(c) || periodOf(c); }

  // ---------- فترة المقارنة لكل إعلان ----------
  // طلب صاحب المنتج ٧ نوفمبر ٢٠٢٦: «٣ ارقام في كل الاداة» — الأقرب للمتجر في الفترة (periodOf)، والأقرب للمتجر في فترة المقارنة
  // (cmpOf)، ورقم المنصة في الفترة (platNumOf). فترة المقارنة نفسها بتاعة الملخص (dxPeriodFor ← DX.compareWindow) بتوقيت الحساب.
  // كل منصة بتجيب أرقامها بنفس طريقة أرقام الفترة بالظبط (كأن المستخدم اختار المدى ده فترةً)، وبتتحفظ هنا بمفتاح المدى مش جوه
  // الكروت: الكروت بتتبني من جديد مع كل تحديث (mergeCandidates)، والمتوقفة بتنضاف بعدين
  var cmpLoaders = {};   // منصة ← دالة بتجيب أرقام المقارنة تاني (تغيير المقارنة لوحدها — ui.js applyCompare)
  var cmpStore = {};     // مصدر ← { key, tz, status: 'loading' | 'ok' | 'failed', byId, calc, all }
  function cardCompareRange(tz) {
    if (!window.DX || !DX.compareWindow) return null;
    var d = dxPeriodFor(tz);
    return DX.compareWindow(d.since, d.until, { unit: d.unit, cmp: d.cmp });
  }
  function cmpKeyOf(w) { return w ? w.since + ':' + w.until : ''; }
  // اختيار المستخدم اللي اتجابت عليه أرقام المقارنة: الفترة ونوع المقارنة (زي periodKey). الدفعة ٨ — فحص حي ١٥ ديسمبر ٢٠٢٦ الساعة
  // ١٢:٠٧ بالرياض: cmpOf وcmpExtra كانوا بيتأكدوا بإعادة حساب المدى من الساعة، فبعد نص الليل بتوقيت الحساب «آخر ٧ أيام» بقت مدى تاني
  // والأرقام المحمّلة اتعاملت كأنها لسه بتتحمّل — كل سطور «الفترة السابقة» (٧٦ خانة) بقت «…» ومفيش تحميل جديد بيبدأ. نص الليل مبيغيّرش
  // الاختيار (الكروت نفسها لسه أرقام التحميل ده — وزرار «تحديث» بيظهر: ui.js isStale)، وتغيير الفترة أو المقارنة بيغيّره فيفضل «…» لحد
  // ما الأرقام الجديدة توصل زي الأول
  function cmpSelKey() { return periodKey() + '|' + compare.mode + (compare.mode === 'custom' ? ':' + compare.since + ':' + compare.until : ''); }
  // بداية التحميل بتوقيت الحساب — بيرجّع المدى، وnull لو مفيش محرك (فمفيش مقارنة)
  function cmpBegin(source, tz) {
    var w = cardCompareRange(tz);
    if (!w) return null;
    cmpStore[source] = { key: cmpKeyOf(w), sel: cmpSelKey(), tz: tz, status: 'loading', byId: {}, calc: null, all: null };
    return w;
  }
  // النهاية بتتحسب بس لو لسه نفس المدى (المستخدم مغيّرش الفترة أو المقارنة في النص). byId = أرقام كل إعلان، أو calc(c) بيحسبها؛
  // false لإعلان = أرقامه مش متاحة (طلب فترته فشل)، ومش موجود = مصرفش في المدى ده (المنصات بترجّع اللي ليه أرقام بس)
  // all = إعلانات رد فترة المقارنة كلها بحملتها ومجموعتها ونوع نتيجتها وأرقامها ({ id, campaignId, campaignName, adsetId, adsetName,
  // resultKey, p }): اللي مش كارت دلوقتي (صرف في فترة المقارنة واتوقف قبل الفترة) بيدخل في مجموع حملته ومجموعته (ui.js groupCmp)
  function cmpDone(source, w, byId, calc, all) {
    var e = cmpStore[source];
    if (!e || e.key !== cmpKeyOf(w) || e.status !== 'loading') return false;
    e.status = 'ok'; e.byId = byId || {}; e.calc = calc || null; e.all = Array.isArray(all) ? all : [];
    return true;
  }
  // «all» من قائمة كروت مبنية بنفس تحويل المنصة على مدى المقارنة (Snapchat وGoogle وTikTok)
  function cmpAllOf(list) {
    return (list || []).filter(function (c) { return c && c.id && c.period; }).map(function (c) {
      return { id: c.id, campaignId: c.campaignId || null, campaignName: c.campaignName || null, adsetId: c.adsetId || null, adsetName: c.adsetName || null,
        resultKey: c.resultKey || null, p: c.period };
    });
  }
  // «all» للمصدر لو أرقام المقارنة جاهزة ولسه لنفس المدى، وإلا ولا حاجة
  function cmpExtra(source) {
    var e = cmpStore[source];
    return e && e.status === 'ok' && Array.isArray(e.all) && e.sel === cmpSelKey() ? e.all : [];
  }
  function cmpFail(source, w) {
    var e = cmpStore[source];
    if (!e || e.key !== cmpKeyOf(w) || e.status !== 'loading') return false;
    e.status = 'failed';
    return true;
  }
  // { state: 'loading' | 'failed' | 'ok', p } لإعلان. لسه مبدأش = loading (المنصة بتبدأه بعد ما الكروت تظهر). المدى اتغيّر من غير تحميل
  // جديد لسه = loading كمان (التحميل الجديد في الطريق — applyPeriod/applyCompare)
  function cmpOf(c) {
    if (!window.DX || !DX.compareWindow) return { state: null, p: null };
    // طلب الفترة نفسها فشل (الكارت بأرقام الأسبوع — note.periodFailed): مفيش فترة نقارنها
    if (!c.period) return { state: 'failed', p: null };
    var e = cmpStore[c.source];
    if (!e || e.sel !== cmpSelKey()) return { state: 'loading', p: null };
    if (e.status !== 'ok') return { state: e.status, p: null };
    var p = e.calc ? e.calc(c) : e.byId[c.id];
    if (p === false) return { state: 'failed', p: null };
    if (!p) return { state: 'ok', p: buildPeriod(0, periodOf(c).results != null ? 0 : null, 0) };
    // أساس مختلف: الفترة بالأقرب للمتجر والمقارنة برقم المنصة (طلب المتجر فشل في واحدة بس — Snapchat وGoogle) — مش نفس الرقم،
    // فمنقارنش. Meta (calc) الأساس واحد في الطلبين، وصف من غير نوافذ هناك = يوم من غير تحويلات أصلاً
    if (!e.calc && (p.spend > 0 || p.results > 0) && !c.period.plat !== !p.plat) return { state: 'failed', p: null };
    if (p.results == null && !p.otherType && periodOf(c).results != null) p = buildPeriod(p.spend, 0, p.sales);
    return { state: 'ok', p: p };
  }

  // ---------- ملخص المتجر (js/diagnosis.js) ----------
  // ظاهر للكل من ٢٩ سبتمبر ٢٠٢٦ (بقى الميزة الأساسية في الصفحة الرئيسية). ?dx=0 بيخفيه على الجهاز ده
  // (للمراجعة أو لو فيه مشكلة)، و?dx=1 بيرجّعه
  var DX_ON = (function () {
    try {
      var q = new URLSearchParams(location.search).get('dx');
      if (q === '0') localStorage.setItem('acc.dx', '0');
      if (q === '1') localStorage.removeItem('acc.dx');
      return localStorage.getItem('acc.dx') !== '0';
    } catch (e) { return true; }
  })();
  // ---------- الملخص التلقائي بالبريد (supabase/functions/sync/digest.ts) ----------
  // ظاهر لكل عملاء التجربة من ٣ أكتوبر ٢٠٢٦ (قبلها كان مخفي ويظهر بـ ?digest=1 بس). ?digest=0 بيخفيه على الجهاز ده
  // (للمراجعة أو لو فيه مشكلة)، و?digest=1 بيرجّعه — زي ملخص المتجر بالظبط
  var DIGEST_ON = (function () {
    try {
      var q = new URLSearchParams(location.search).get('digest');
      if (q === '0') localStorage.setItem('acc.digest', '0');
      if (q === '1') localStorage.removeItem('acc.digest');
      return localStorage.getItem('acc.digest') !== '0';
    } catch (e) { return true; }
  })();
  // sources = حالة كل منصة لوحدها { status: loading/ready/error, key (الحساب + الفترة)، input، report }،
  // views = العروض الجاهزة (كل منصة + «كل المنصات» لو ينفع)، و report/account/accountId = العرض الظاهر دلوقتي
  function dxFresh() { return { status: 'idle', sources: {}, views: [], view: 'all', report: null, account: null, accountId: null }; }
  var dxState = dxFresh();
  // من غير منصة = كله من الأول («تحديث البيانات»)، ومع منصة = المنصة دي بس (فصلها)
  function dxReset(platform) {
    if (!platform) { dxState = dxFresh(); return; }
    if (dxState.sources && dxState.sources[platform]) {
      delete dxState.sources[platform];
      if (typeof dxRecompute === 'function') dxRecompute();
    }
  }
  // فترة الملخص = الفترة المختارة نفسها زي المنصات، حتى لو فيها النهارده (today بيقول للمحرك إن فترة فيها النهارده لسه مكملتش).
  // طلب صاحب المنتج ٧ نوفمبر ٢٠٢٦: «اليوم حتى الآن» بيتقارن بأمس كامل، مش بنفس عدد الساعات. قبلها كان الملخص بيقف عند أمس،
  // و«اليوم» بيتقص بالساعة في اليومين
  // المقارنة الافتراضية بوحدة الفترة: الشهر بالشهر، والأسبوع بالأسبوع، وأي فترة تانية بالفترة اللي قبلها مباشرةً (طلب صاحب المنتج ٣ نوفمبر)
  function cmpModeFor(preset, cm) {
    if (cm && cm.mode && cm.mode !== 'prev') return cm.mode;
    return preset === 'thisMonth' || preset === 'lastMonth' ? 'month' : (preset === 'thisWeek' || preset === 'lastWeek' ? 'week' : 'period');
  }
  function dxPeriodFor(tz, pp, cc) {
    var p = resolvePeriodFor(tz, pp), since = p.since, until = p.until, cm = cc || compare, mode = cmpModeFor(p.preset, cm), unit = null, cmp = null;
    if (mode === 'month' && p.preset === 'lastMonth') unit = 'month';
    else if (mode === 'month' && p.preset === 'thisMonth') unit = 'mtd';
    else if (mode === 'month') cmp = { since: shiftMonths(since, -1), until: shiftMonths(until, -1) };
    else if (mode === 'week') cmp = { since: shiftKey(since, -7), until: shiftKey(until, -7) };
    else if (mode === 'year') cmp = { since: shiftMonths(since, -12), until: shiftMonths(until, -12) };
    else if (mode === 'custom') cmp = { since: cm.since, until: cm.until };
    return { since: since, until: until, unit: unit, cmp: cmp, today: todayKeyInTz(tz) };
  }
  // اسم فترة المقارنة جنب أرقامها (طلب صاحب المنتج ٨ نوفمبر ٢٠٢٦: «كلمة المقارنة غير واضحة، الأفضل تكون مقارنتها بالفترة الماضية او
  // صياغة اوضح»): نفس أسماء «قارن مع» في منتقي الفترة — الاختيار الفعلي (cmpModeFor: الافتراضي حسب الفترة)، والمخصصة بتواريخها (cmpLabel)
  var CMP_NAME_KEYS = { period: 'period.cmpPrev', week: 'period.cmpWeek', month: 'period.cmpMonth', year: 'period.cmpYear' };
  function cmpName(tz) {
    var k = CMP_NAME_KEYS[cmpModeFor(resolvePeriodFor(tz || BROWSER_TZ).preset, compare)];
    return k ? t(k) : null;
  }
  function cmpLabel(tz) {
    var n = cmpName(tz);
    if (n) return n;
    return compare.mode === 'custom' ? fmtCompared(compare.since, compare.until, resolvePeriodFor(tz || BROWSER_TZ)) : t('period.cmpCustom');
  }
  // تغيير المقارنة لوحدها بيعيد ملخص المتجر بس (مش أرقام الإعلانات): كل منصة بتسجّل هنا طريقة إعادة ملخصها وقت ما بتتحمّل
  var dxReloaders = {};
  // جزء مفتاح الملخص اللي بيتغيّر مع المقارنة (تغييرها = تحميل جديد)
  function dxCompareKey(p) { return p && p.cmp ? p.cmp.since + ':' + p.cmp.until : (p && p.unit) || 'prev'; }

  // ---------- التحميل: نسخة محفوظة + حالة واضحة ----------
  // آخر تحميل لكل حساب بيتحفظ في الذاكرة، فلما ترجع لحساب فتحته قبل كده بيظهر فوراً
  // وبيتحدّث في الخلفية بدل ما تقعد مستني قدام شاشة فاضية.
  // المفتاح فيه الفترة كمان — عشان نسخة "آخر ٣٠ يوم" متظهرش مكان "أمس"
  var sourceCache = {};
  // بيتنادى بس بعد تحميل ناجح لأي منصة — فهو كمان وقت "آخر تحديث" اللي بيظهر جنب الفترة
  var lastUpdatedAt = null;
  // يوم الحساب (بتوقيته) وقت آخر تحميل لكل مصدر — الدفعة ٨ (١٤ ديسمبر ٢٠٢٦، موافقة صاحب المنتج): بعد نص الليل بتوقيت الحساب «آخر ٧ أيام»
  // بقت فترة تانية، فالأرقام المعروضة قديمة حتى لو عدّى على تحميلها دقيقة (ui.js isStale: زرار «تحديث» والتحديث لما ترجع للتاب)
  var loadDays = {};
  function cacheSource(source, ads, tz) {
    sourceCache[source + '|' + periodKey()] = ads.slice();
    lastUpdatedAt = Date.now();
    loadDays[source] = { tz: tz || BROWSER_TZ, day: todayKeyInTz(tz || BROWSER_TZ) };
  }
  // بدأ يوم جديد في حساب من الحسابات المعروضة دلوقتي بعد تحميل أرقامه
  function sourceDayChanged() {
    return Object.keys(activeSources).some(function (p) {
      var d = loadDays[p + ':' + activeSources[p]];
      return !!d && todayKeyInTz(d.tz) !== d.day;
    });
  }
  function showCachedWhileLoading(source) {
    // أول كل تحميل في المنصات الأربعة (التحديث، والرجوع للتاب، وتبديل الحساب، والربط): شريط الفترة بأيام التحميل ده. لقيناها في فحص نص الليل
    // الحي (١٧ ديسمبر ٢٠٢٦، ١٢:٠١ ص بالرياض): الشريط كان بيتحسب بس مع فتح الصفحة وتغيير الفترة أو المقارنة أو اللغة، فبعد يوم جديد
    // «تحديث» بيجيب أرقام الأيام الجديدة والشريط فاضل على أيام امبارح. نفس اليوم = نفس النص
    if (typeof syncPeriodUi === 'function') syncPeriodUi();
    var cached = sourceCache[source + '|' + periodKey()];
    if (!cached || !cached.length) return false;
    mergeCandidates(cached, source);
    render();
    return true;
  }

  var loadingPlatforms = {};
  function anyLoading() { return Object.keys(loadingPlatforms).some(function (p) { return loadingPlatforms[p]; }); }
  // numbersPending = أرقام المنصة دي لسه مجاتش (الكروت ممكن تكون ظاهرة من غير أرقام) — قفل الصفحة (renderPageLock في ui.js)
  // بيستناها. opts.bg = الأرقام وصلت وفاضل تحميل في الخلفية بس (الإعلانات المتوقفة) — مفيش قفل
  var numbersPending = {};
  // numbersBad = أرقام الحساب ده طلبها فشل أو وصلت ناقصة (الكروت ظاهرة بأصفار أو من غير حملات PMax، والحالة بتقول كده): سجل «ما حققته» بيتقري بس ومبيتسجّلش
  // فيه (ui.js valueSync) — أصفار فوق أرقام حقيقية، ومشكلات قايمة كانت هتبان إنها خلصت
  var numbersBad = {};
  function setLoading(platform, on, text, opts) {
    loadingPlatforms[platform] = !!on;
    numbersPending[platform] = !!on && !(opts && opts.bg);
    if (typeof renderPageLock === 'function') setTimeout(renderPageLock, 0);   // بعد setStatus تحت (نصها بيظهر جوه القفل)
    // «حسابات المتجر» في الإعدادات (ui.js) بتقول «نحمّل…» والمنصة بتتحمّل: لما التحميل يبدأ أو يخلص (نجح أو فشل) بتترسم تاني لو اتغيّرت
    if (typeof refreshStoreAccounts === 'function') setTimeout(refreshStoreAccounts, 0);
    document.body.classList.toggle('is-loading', anyLoading());
    cardGrid.setAttribute('aria-busy', anyLoading() ? 'true' : 'false');
    if (text) setStatus(text, opts);
    // شاشة الانتظار بتظهر بس لما مفيش أي إعلانات معروضة — لو فيه بيانات قديمة بتفضل ظاهرة وهي بتتحدّث
    if (on && !candidates.length) showSkeletons();
  }
  function showSkeletons() {
    var one = '<div class="skeleton-card"><div class="sk sk-img"></div><div class="sk sk-line"></div><div class="sk sk-line short"></div><div class="sk sk-chips"></div></div>';
    var html = '';
    for (var i = 0; i < 6; i++) html += one;
    cardGrid.innerHTML = html;
    galleryCount.textContent = t('gallery.loading');
  }
  // ---------- رسالة الحالة ----------
  // الرسالة بتتحفظ كدالة مش كنص — عشان لو المستخدم غيّر اللغة، نفس الرسالة تتكتب باللغة الجديدة
  var lastStatus = null;
  function msg(key, vars) {
    return function () {
      var v = {};
      Object.keys(vars || {}).forEach(function (k) {
        var x = vars[k];
        v[k] = typeof x === 'number' ? ar(x) : (typeof x === 'function' ? x() : x);
        // السبب ({msg}) بيتحط جوه قوسين («تعذّر تحميل إعلانات Meta ({msg}).») أو آخر ملاحظة بتتعرض جوه قوسين: نقطته في آخره كانت
        // بتطلع «… مرة أخرى.).» (التدقيق الشامل ١٤ نوفمبر ٢٠٢٦، ٧٤) — فبتتشال، والقالب هو اللي بيقفل الجملة
        if (k === 'msg' && typeof v[k] === 'string') v[k] = v[k].replace(/\s*\.+\s*$/, '');
      });
      return t(key, v);
    };
  }
  // opts.help = اسم المنصة ('meta' / 'google'): بيظهر جنب الرسالة رابط خطوات الربط بتاعتها وطلب الانضمام —
  // لرسايل فشل الدخول في التجربة المغلقة.
  // opts.reconnect = اسم المنصة: زرار «ربط تاني» جنب رسالة انتهاء الجلسة. أي رسالة تانية بتخفيهم
  function setStatus(m, opts) {
    lastStatus = typeof m === 'function' ? m : function () { return String(m); };
    connectStatus.textContent = lastStatus();
    var help = opts && opts.help;
    if (statusHelp) {
      statusHelp.hidden = !help;
      if (help) statusHelpLink.setAttribute('href', '/help#' + help);
    }
    var reconnect = opts && opts.reconnect;
    if (statusReconnect) {
      statusReconnect.hidden = !reconnect;
      statusReconnect.setAttribute('data-reconnect', reconnect || '');
    }
  }
  function connectedText(notes) {
    return function () {
      var n = (notes || []).map(function (x) { return typeof x === 'function' ? x() : x; });
      return t('s.connected', { ads: countNoun(candidates.length, 'n.ad') }) + (n.length ? ' (' + n.join(t('join.sep')) + ')' : '');
    };
  }

  // بيسمح بتحميل أكتر من منصة في نفس الوقت من غير ما نمسح اللي محمّل قبل كده —
  // لو اخترت حساب تاني من *نفس* المنصة بيستبدل بتاعها بس، ولو من منصة تانية بيتضاف جنبها
  function mergeCandidates(newOnes, sourceKey) {
    var sep = sourceKey.indexOf(':');
    var platform = sourceKey.slice(0, sep);
    candidates = candidates.filter(function (c) { return c.source.slice(0, c.source.indexOf(':')) !== platform; });
    newOnes.forEach(function (c) { c.source = sourceKey; });
    candidates = candidates.concat(newOnes);
    activeSources[platform] = sourceKey.slice(sep + 1);
    saveSession();
  }

  // بيبدّل خيارات منصة واحدة في قائمة الحسابات من غير ما يلمس المنصات التانية.
  // بيستخدم textContent عشان أسماء الحسابات متتفسرش كـ HTML
  function setPlatformOptions(platform, items) {
    var sel = document.getElementById('accountSelect');
    Array.prototype.slice.call(sel.options).forEach(function (o) { if (o.dataset.platform === platform) o.remove(); });
    items.forEach(function (it) {
      var o = document.createElement('option');
      o.value = it.value; o.textContent = it.label; o.dataset.platform = platform;
      sel.appendChild(o);
    });
    sel.classList.toggle('hidden', !sel.options.length);
    platformOptions[platform] = items;
    saveSession();
    // الزرار الظاهر في الشريط العلوي (ui.js) بيتبني من الخيارات دي
    if (typeof renderAccountPicker === 'function') renderAccountPicker();
  }

  var themeToggle = document.getElementById('themeToggle');
  var langToggle = document.getElementById('langToggle');
  var loginMenuBtn = document.getElementById('loginMenuBtn');
  var platformOverlay = document.getElementById('platformOverlay');
  var platformClose = document.getElementById('platformClose');
  var platformMeta = document.getElementById('platformMeta');
  var platformGoogle = document.getElementById('platformGoogle');
  var platformSnapchat = document.getElementById('platformSnapchat');
  var platformTikTok = document.getElementById('platformTikTok');
  var accountSelect = document.getElementById('accountSelect');
  var connectStatus = document.getElementById('connectStatus');
  var statusHelp = document.getElementById('statusHelp');
  var statusHelpLink = document.getElementById('statusHelpLink');
  var statusReconnect = document.getElementById('statusReconnect');
  var filterToggle = document.getElementById('filterToggle');
  var filterBar = document.getElementById('filterBar');
  var textFilter = document.getElementById('textFilter');
  var dateFrom = document.getElementById('dateFrom');
  var dateTo = document.getElementById('dateTo');
  var sortSelect = document.getElementById('sortSelect');
  var galleryCount = document.getElementById('galleryCount');
  var cardGrid = document.getElementById('cardGrid');
  var resetAllBtn = document.getElementById('resetAllBtn');
  var expandOverlay = document.getElementById('expandOverlay');
  var expandClose = document.getElementById('expandClose');

  function loadSource(platform, id) {
    if (platform === 'google') loadGoogleAdsForAccount(id);
    else if (platform === 'snapchat') loadSnapchatAdsForAccount(id);
    else if (platform === 'tiktok') loadTikTokAdsForAdvertiser(id);
    else if (platform === 'meta') loadAdsForAccount(id);
  }

  // ---------- رابط الرجوع من تسجيل الدخول (Snapchat / TikTok) ----------
  // دايماً /app — نفس الرابط المسجّل عند المنصات. قبل كده كان بيتاخد من رابط الصفحة الحالية، فلو العميل
  // فتح الأداة من /pauseproof-live.html، Snapchat كان بيرفض الدخول لأن الرابط مش مطابق
  var OAUTH_RETURN_PATH = '/app';
  function oauthReturnUrl() { return window.location.origin + OAUTH_RETURN_PATH; }

  // ---------- حماية تدفّق تسجيل الدخول (state) ----------
  // قيمة state كانت ثابتة ("snapchat_auth")، يعني أي حد يقدر يبعتلك رابط رجوع بكود بتاعه
  // ومتصفحك يكمّل تسجيل الدخول بيه من غير ما تحس (CSRF على OAuth). دلوقتي القيمة عشوائية
  // لكل محاولة، متخزّنة في نفس التاب، وبتتأكد وقت الرجوع ومتستخدمش تاني
  var OAUTH_STATE_KEY = 'pauseproof.oauthState';
  function randomHex(bytes) {
    try {
      var a = new Uint8Array(bytes);
      window.crypto.getRandomValues(a);
      return Array.prototype.map.call(a, function (b) { return ('0' + b.toString(16)).slice(-2); }).join('');
    } catch (e) { return String(Date.now()) + String(Math.random()).slice(2); }
  }
  function newOauthState(platform) {
    var state = platform + '.' + randomHex(16);
    try { sessionStorage.setItem(OAUTH_STATE_KEY, state); }
    catch (e) { return platform + '.nostore'; } // التخزين مقفول — بنكتفي بالتأكد من اسم المنصة
    return state;
  }
  function sessionStorageWorks() {
    try { sessionStorage.setItem('acc.probe', '1'); sessionStorage.removeItem('acc.probe'); return true; } catch (e) { return false; }
  }
  function consumeOauthState(platform, received) {
    if (!received || received.indexOf(platform + '.') !== 0) return false;
    // «.nostore» معناها إن التخزين كان مقفول وقت ما الدخول بدأ — بتتقبل بس لو التخزين لسه مقفول فعلاً.
    // قبل كده كانت بتتقبل دايماً: أي حد كان يقدر يبعت رابط رجوع فيه state=snapchat.nostore وكود دخول بتاعه،
    // فمتصفح الضحية يربط حساب المهاجم من غير ما يحس (ثغرة CSRF على تسجيل الدخول)
    if (received === platform + '.nostore') return !sessionStorageWorks();
    var saved = null;
    try { saved = sessionStorage.getItem(OAUTH_STATE_KEY); sessionStorage.removeItem(OAUTH_STATE_KEY); } catch (e) { /* مقفول */ }
    return !!saved && received === saved;
  }
  // خطأ راجع من المنصة نفسها في الرابط (مثلاً المستخدم رفض الصلاحيات). بنعرض رسالة من عندنا بس،
  // مش النص اللي في الرابط (error_description) — أي حد كان يقدر يبعت رابط فيه أي جملة، زي
  // "حسابك اتوقف كلّمنا على الرقم ده"، وتظهر للعميل كأنها رسالة من الأداة
  function oauthErrorFromUrl(params) {
    var err = params.get('error') || params.get('error_code');
    if (!err) return null;
    // أكواد OAuth المعروفة بس بتظهر (بتساعد في الدعم الفني) — أي حاجة تانية بتبقى رسالة عامة
    var code = OAUTH_ERROR_CODES.indexOf(err) !== -1 ? err : 'unknown';
    return function () { return code === 'access_denied' ? t('err.oauthDenied') : t('err.oauthOther', { code: code }); };
  }
  var OAUTH_ERROR_CODES = ['access_denied', 'invalid_request', 'unauthorized_client', 'unsupported_response_type',
    'invalid_scope', 'server_error', 'temporarily_unavailable', 'invalid_grant', 'invalid_client'];
