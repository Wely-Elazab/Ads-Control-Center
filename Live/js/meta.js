// =====================================================================
// Ads Center — Meta (فيسبوك وإنستغرام)
// =====================================================================
// تسجيل الدخول، الحسابات الإعلانية، تحميل الإعلانات والأرقام، الصور بجودتها الأصلية، وحالة التشغيل.
// الملفات بتتحمّل بالترتيب ده وبتتشارك نفس النطاق العام (من غير bundler):
//   i18n → alerts → core → meta → google → snapchat → tiktok → ui → route → main
// أي كود بيتنفّذ وقت التحميل مسموحله يستخدم اللي في الملفات اللي قبله بس — الباقي جوه دوال.

  // !!! هام: ده الـ App ID بتاع تطبيقك في Meta for Developers — لو غيّرت التطبيق عدّله هنا !!!
  var META_APP_ID = "2950488078638871";
  // إصدار Marketing API: Meta بتقفل كل إصدار بعد حوالي سنة (مش سنتين زي Graph API العادي).
  // الإصدار المقفول بيتحوّل لوحده لأقدم إصدار شغّال — ولو الطلب اتغيّر فيه بيفشل فجأة.
  // v21 كان انتهى وكانت الطلبات شغّالة بالتحويل ده. v26 صدر ٢٩ يوليو ٢٠٢٦ — راجع التاريخ ده كل ٦ شهور:
  // https://developers.facebook.com/documentation/ads-commerce/marketing-api/marketing-api-changelog
  var GRAPH_VERSION = 'v26.0';

  // ---------- Facebook SDK ----------
  // أي كود محتاج FB قبل ما الـ SDK يخلص تحميل (زي استرجاع الجلسة) بيستنى هنا. onGone (اختياري) = المكتبة اتمنعت (والطلب مستني، أو من
  // قبل كده): من غيره اللي مستني كان بيتشال من الطابور من غير ما حد يقوله — «جارٍ تجديد الجلسة» كانت بتفضل تلف للأبد لو الربط المحفوظ
  // اترفض والمكتبة وقعت بعده، وأي طلب من غير مفتاح كان بيفضل معلّق (التدقيق الشامل ١٢ نوفمبر ٢٠٢٦)
  var fbReadyQueue = [], fbGoneQueue = [];
  function whenFbReady(cb, onGone) {
    if (fbSdkFailed) { if (onGone) onGone(); return; }
    if (!fbReadyQueue) { cb(); return; }
    fbReadyQueue.push(cb);
    if (onGone) fbGoneQueue.push(onGone);
  }
  // مكتبة فيسبوك ممكن تتمنع (إضافة حجب إعلانات، متصفح Brave، حماية التتبّع) — من غير ده العميل كان بيشوف
  // «ما زالت المكتبة قيد التحميل» على طول، والجلسة المحفوظة كانت بتفضل معلّقة من غير أي رسالة
  var fbSdkFailed = false;
  function onFbSdkFailed() {
    fbSdkFailed = true;
    fbReadyQueue = [];
    // معانا مفتاح شغّال (أو الربط المحفوظ بيتجدد دلوقتي) = الأرقام بتيجي من Graph على طول ومالهاش دعوة بالمكتبة (metaApi): مفيش كارت خطأ
    // فوق حساب شغّال. قبل كده أي حساب معروض كان بياخد «تعذّر تحميل Meta — المكتبة محجوبة» لو المكتبة وقعت على شبكة بطيئة بعد ما أرقامه ظهرت.
    // بيتحسب قبل اللي مستنيين: واحد منهم ممكن يشيل الحساب (جلسة مش راجعة) والكارت لسه لازم يقول السبب
    var blocked = !!activeSources.meta && !validToken(sessionTokens.meta) && !(typeof renewing !== 'undefined' && renewing.meta);
    var gone = fbGoneQueue; fbGoneQueue = [];
    gone.forEach(function (f) { f(); });
    if (blocked) {
      setPlatformState('meta', { kind: 'error', msg: msg('s.metaSdkBlocked') });
      setStatus(msg('s.metaSdkBlocked'));
      if (typeof render === 'function') render();
    }
  }
  window.fbAsyncInit = function () {
    FB.init({ appId: META_APP_ID, cookie: true, xfbml: false, version: GRAPH_VERSION });
    var queue = fbReadyQueue; fbReadyQueue = null;
    queue.forEach(function (cb) { cb(); });
  };
  (function (d, s, id) {
    var js, fjs = d.getElementsByTagName(s)[0];
    if (d.getElementById(id)) return;
    js = d.createElement(s); js.id = id;
    js.src = 'https://connect.facebook.net/en_US/sdk.js';
    js.onerror = onFbSdkFailed;
    fjs.parentNode.insertBefore(js, fjs);
  }(document, 'script', 'facebook-jssdk'));

  function loginWithMeta() {
    if (typeof FB === 'undefined') {
      setStatus(msg(fbSdkFailed ? 's.metaSdkBlocked' : 's.metaSdkLoading'));
      return;
    }
    setStatus(msg('s.metaOpening'));
    // ads_read بس: الأداة للقراءة فقط. business_management اتشالت لأنها فيها صلاحية كتابة على أصول البزنس
    // ومش مستخدمة في أي طلب. لو حساب إعلاني تابع لـ Business Manager مظهرش بعد الشيل، ده السبب
    FB.login(function (response) {
      // الربط بيتحفظ على الجهاز (core.js keepMetaLink) — المرة الجاية على الهاتف مش هيحتاج يربط تاني
      // (المفتاح المحفوظ القديم بيتشال الأول — ممكن يكون لحساب فيسبوك تاني — والطلبات بجلسة المكتبة لحد ما الجديد يوصل)
      if (response.authResponse) { delete sessionTokens.meta; keepMetaLink(response.authResponse.accessToken); loadAdAccounts(); }
      // من غير authResponse = النافذة اتقفلت من غير دخول. في التجربة المغلقة ده غالباً بعد رسالة «App not active»
      // (الحساب مش Tester لسه)، فبنقول السبب وبنظهر رابط الخطوات وطلب الانضمام
      else { setStatus(msg('s.metaCancelled'), { help: 'meta' }); }
    }, { scope: 'ads_read' });
  }

  // ربط المتجر بـ Meta (المالك — ui.js، المرحلة ٣): Facebook Login for Business بإعداد «Ads Center store connection» في لوحة التطبيق
  // (اتعمل ٢٩ نوفمبر ٢٠٢٦ بموافقة صاحب المنتج): مفتاح «مستخدم نظام» للحسابات الإعلانية اللي المالك بيختارها في شاشة Meta بس، قراءة بس
  // (ads_read ومهمة ANALYZE)، ٦٠ يوم بتتجدد. الكود بيروح لخادمنا يبدّله ويحفظه (ui.js finishStoreLink)
  // بإعادة توجيه الصفحة لشاشة Meta (وثيقة Meta «Manually Build a Login Flow» + config_id بدل scope)، زي Google وSnapchat — مش نافذة FB.login:
  // النافذة المنبثقة لو المتصفح منعها مكتبة فيسبوك مبتردّش خالص، فالزرار كان «مبيعملش حاجة» من غير ولا رسالة (بلاغ صاحب المنتج ٢٩ نوفمبر).
  // رابط الرجوع /app مسجّل في إعدادات Login for Business (Strict Mode)، والخادم بيبدّل الكود بنفس الرابط (لازم يطابق — نفس الوثيقة)
  var META_STORE_CONFIG = '1497929718860056';
  function connectStoreMeta(store) {
    markStoreLink(store, 'meta');
    var authUrl = 'https://www.facebook.com/' + GRAPH_VERSION + '/dialog/oauth' +
      '?client_id=' + encodeURIComponent(META_APP_ID) +
      '&redirect_uri=' + encodeURIComponent(oauthReturnUrl()) +
      '&config_id=' + encodeURIComponent(META_STORE_CONFIG) +
      '&response_type=code' +
      '&state=' + encodeURIComponent(newOauthState('meta'));
    saveSession(); // احتياطي قبل ما الصفحة تتقفل — المنصات المحمّلة هترجع بعد الرجوع من Meta
    PageExit.leave(authUrl); // route.js: بيوقف الرابط والسجل عشان ميلغوش النقل لـ Meta
  }
  // الرجوع من شاشة Meta بـ ?code=...&state=meta.… (نفس فكرة checkSnapchatRedirect). Meta مفيهاش ربط شخصي بإعادة توجيه (الربط الشخصي
  // نافذة FB.login)، فالكود ده لربط المتجر بس: من غير علامة «ربط المتجر» (محاولة أقدم من نص ساعة) بنقول ابدأ تاني
  function checkMetaRedirect() {
    var params = new URLSearchParams(window.location.search);
    var code = params.get('code');
    var state = params.get('state') || '';
    if (state.indexOf('meta.') !== 0) return false;
    window.history.replaceState({}, document.title, window.location.pathname);   // وبيشيل #_=_ اللي Meta بتزوّده
    var linkStore = takeStoreLink('meta');   // بتتمسح في كل الأحوال
    // محاولة «ربط متجر»: النتيجة في بطاقة «المتجر وفريقه» كمان (ui.js storeLinkSay — سطر الحالة لوحده بيتكتب فوقه)
    var say = function (m) { if (linkStore) storeLinkSay('meta', m, true); else setStatus(m); };
    var oauthError = oauthErrorFromUrl(params);
    if (oauthError) { say(msg('s.oauthRejected', { platform: 'Meta', msg: oauthError })); return false; }
    if (!code) return false;
    if (!consumeOauthState('meta', state) || !linkStore) {
      say(msg('s.oauthMismatch', { platform: 'Meta' }));
      return false;
    }
    finishStoreLink(linkStore, 'meta', code, null);
    return true;
  }

  var META_ACCOUNT_FIELDS = 'id,name,account_status,timezone_name,currency,spend_cap,amount_spent';

  // خطأ 190 (أو 102) = جلسة فيسبوك انتهت أو اتلغت — العميل محتاج يربط تاني بس، مش عطل
  function isMetaAuthError(err) { return !!err && (Number(err.code) === 190 || Number(err.code) === 102); }
  // أكواد Meta المعروفة بتترجم لرسالة مفهومة بلغة الواجهة (بدل "(#17) User request limit reached" بالإنجليزي)
  var META_RATE_CODES = { 4: 1, 17: 1, 32: 1, 613: 1, 80000: 1, 80001: 1, 80002: 1, 80003: 1, 80004: 1, 80005: 1, 80006: 1, 80008: 1, 80009: 1, 80014: 1 };
  function isMetaRateLimit(err) { return !!err && !!META_RATE_CODES[Number(err.code)]; }
  function metaErrorText(err) {
    var code = err ? Number(err.code) : null;
    return function () {
      if (err && err.sdk) return t('s.metaSdkBlocked');   // مكتبة فيسبوك اتمنعت والطلب مالوش مفتاح (metaApi)
      if (META_RATE_CODES[code]) return t('err.rateLimit');
      if (code === 10 || (code >= 200 && code <= 299)) return t('err.permission');
      return (err && err.message) || t('s.unexpected');
    };
  }

  // بيحمّل *كل* الحسابات الإعلانية مش أول صفحة بس (Meta بترجّع ٢٥ حساب في الصفحة افتراضياً)
  function loadAdAccounts(onlyRefreshId) {
    setStatus(msg('s.metaAccountsLoading'));
    fetchAllPages('/me/adaccounts', { fields: META_ACCOUNT_FIELDS, limit: 100 }, FULL_SCAN_CAP, function (err, data) {
      if (err) {
        if (isMetaAuthError(err)) { markExpired('meta'); return; }
        var failMsg = isMetaRateLimit(err) || err.sdk ? metaErrorText(err) : msg('s.metaAccountsFailed');
        setPlatformState('meta', { kind: 'error', msg: failMsg });
        setStatus(failMsg);
        render();
        return;
      }
      if (!data || !data.length) {
        setPlatformState('meta', { kind: 'noAccounts', msg: msg('s.metaNoAccounts') });
        setStatus(msg('s.metaNoAccounts'));
        render();
        return;
      }
      data.forEach(function (a) {
        accountInfo['meta:' + a.id] = {
          name: a.name || null, timeZone: a.timezone_name || null, currency: a.currency || null,
          accountStatus: a.account_status, spendCap: a.spend_cap || null, amountSpent: a.amount_spent || null
        };
      });
      setPlatformOptions('meta', data.map(function (a) { return { value: a.id, label: 'Meta — ' + (a.name || a.id) }; }));
      document.getElementById('tConnectTitle').textContent = t('title.metaConnected');
      // بعد استرجاع الجلسة بنحدّث بيانات الحساب (حالته وحد الصرف) الأول، وبعدين نحمّل نفس الحساب المحفوظ.
      // غير كده: آخر حساب اختاره العميل ← أول حساب شغّال (account_status = 1) — مش أول حساب في القايمة
      // (كان ممكن يبقى حساب مقفول من سنين، فالعميل يلاقي الأداة فاضية)
      var target = (onlyRefreshId && accountInfo['meta:' + onlyRefreshId]) ? onlyRefreshId
        : pickAccount('meta', data, function (a) { return Number(a.account_status) === 1; });
      accountSelect.value = target;
      loadAdsForAccount(target);
    });
  }

  // الإعلانات بتتسحب على دفعتين بالتوازي: الشغّالة (أو اللي عليها ملاحظة) من غير حد عملي، والمتوقفة لحد معيّن.
  // وبعد ما أرقام الصرف توصل، أي إعلان صرف في الفترة ومكانش في الدفعتين بيتسحب بالـ ID —
  // فمهما كان الحساب كبير، مفيش إعلان شغّال أو صرف بيضيع (قبل كده كان فيه حد ٨٠٠ إعلان لكل الحساب)
  var LIVE_STATUSES = ['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO'];
  var STOPPED_STATUSES = ['PAUSED', 'CAMPAIGN_PAUSED', 'ADSET_PAUSED'];
  var LIVE_ADS_CAP = 5000;      // حد أمان بس — حساب فيه أكتر من كده إعلان شغّال في نفس الوقت نادر جداً
  var PAGE_SAFETY_CAP = 800;    // الإعلانات المتوقفة: كفاية لكل الحسابات العادية
  var FULL_SCAN_CAP = 20000;    // حد أمان أعلى بكتير للبيانات المساعدة (المجموعات والإنفاق اليومي)
                                // اللي لو اتقطعت بتطلع أرقام وحالات غلط من غير ما حد يلاحظ

  // كل طلبات Meta من هنا: لو معانا مفتاح الربط المحفوظ على الجهاز (sessionTokens.meta — core.js renewMeta) بيتبعت
  // صريح مع الطلب، لأن على الهاتف مكتبة فيسبوك مبتعرفش إن العميل رابط. غير كده المكتبة بتستخدم جلستها زي الأول.
  // نفس شكل FB.api: (path, params, cb) أو (path, method, params, cb)
  function metaApi(path, a, b, c) {
    // ربط المتجر (المرحلة ٣ — ٢٩ نوفمبر ٢٠٢٦): جوّه متجر مربوط بـ Meta الطلب بيروح لخادمنا (ui.js metaStoreCall ← store.fetch) بنفس
    // المسار والباراميترات، والرد بنفس شكل Graph — مفتاح المتجر عمره ما بيوصل هنا ولا محتاج دخول فيسبوك على الجهاز
    if (typeof storeLinked === 'function' && storeLinked('meta')) { metaViaStore(path, a, b, c); return; }
    // معانا مفتاح: Graph API على طول من غير مكتبة فيسبوك (نفس طريقة المُشغّل على الخادم — runner.ts graph). المكتبة على الشبكة
    // البطيئة بتتأخر أو جزء منها مبيتحمّلش (حساب حقيقي ١٠ و١١ أكتوبر ٢٠٢٦: «تعذّر تحميل الحسابات» وهي بتتحمّل)، وحاجب الإعلانات
    // بيمنعها كلها — والأرقام مالهاش دعوة بيها. المكتبة بتفضل للدخول نفسه (FB.login)، وللطلب من غير مفتاح (جلسة المكتبة)
    var entry = sessionTokens.meta, tok = validToken(entry);
    if (tok) { graphCall(path, a, b, c, tok); return; }
    var back = function (error) { var done = [a, b, c].filter(function (f) { return typeof f === 'function'; })[0]; if (done) done({ error: error }); };
    // مفتاح الربط المحفوظ انتهى والتاب لسه مفتوح (آخر يوم من الـ٦٠ تقريباً): ده «الجلسة انتهت» (١٩٠) — الأداة تجدد أو تطلب ربط من جديد
    // (markExpired). من غيره الطلب كان بيروح للمكتبة من غير مفتاح، وMeta بترد «(#200) Provide valid app ID» (اتقاس ١٢ نوفمبر ٢٠٢٦) فالعميل
    // يشوف «ليس لديك صلاحية» وزرار «حاول تاني» اللي مبيحلّش حاجة. بعد إعادة التحميل المفتاح المنتهي مبيرجعش أصلاً (main.js restoreSession)
    if (entry && entry.token) { back({ code: 190, message: 'saved Meta link expired' }); return; }
    // من غير مفتاح والمكتبة لسه متحمّلتش: الطلب بيستنى جاهزيتها بدل خطأ «FB is not defined». لو المكتبة اتمنعت (قبل كده، أو والطلب
    // مستني) بيرجع بخطأ sdk — رسالته «المكتبة محجوبة» (metaErrorText) بدل طلب معلّق للأبد. المُشغّل على الخادم معرّف FB بديل
    // (runner.ts) فمبيستناش
    if (typeof FB === 'undefined') {
      var gone = function () { back({ message: 'Facebook SDK unavailable', sdk: true }); };
      if (fbReadyQueue && !fbSdkFailed) whenFbReady(function () { metaApi(path, a, b, c); }, gone);
      else gone();
      return;
    }
    return FB.api(path, a, b, c);
  }
  // نفس شكل FB.api: (path, params, cb) أو (path, method, params, cb) — عن طريق ربط المتجر (ui.js metaStoreCall)
  function metaViaStore(path, a, b, c) {
    var method = 'GET', params = {}, cb = function () {};
    if (typeof a === 'string') { method = a.toUpperCase(); if (typeof b === 'function') cb = b; else { params = b || {}; cb = c || cb; } }
    else if (typeof a === 'function') cb = a;
    else { params = a || {}; cb = b || cb; }
    metaStoreCall(path, method, params).then(cb);
  }
  // نفس شكل FB.api: (path, params, cb) أو (path, method, params, cb). القيم اللي مش نص بتتبعت JSON (زي المكتبة)، والخطأ بيرجع
  // { error } زي ما Graph بيرجّعه (حتى مع ٤٠٠/٤٠٣)، وفشل الشبكة نفسه { error: { message } }
  var GRAPH_BASE = 'https://graph.facebook.com/' + GRAPH_VERSION;
  function graphCall(path, a, b, c, tok) {
    var method = 'GET', params = {}, cb = function () {};
    if (typeof a === 'string') { method = a.toUpperCase(); if (typeof b === 'function') cb = b; else { params = b || {}; cb = c || cb; } }
    else if (typeof a === 'function') cb = a;
    else { params = a || {}; cb = b || cb; }
    var pairs = [];
    Object.keys(params).forEach(function (k) {
      var v = params[k];
      if (v == null) return;
      pairs.push(encodeURIComponent(k) + '=' + encodeURIComponent(typeof v === 'string' ? v : (typeof v === 'object' ? JSON.stringify(v) : String(v))));
    });
    pairs.push('access_token=' + encodeURIComponent(tok));
    var url = GRAPH_BASE + (path.charAt(0) === '/' ? path : '/' + path);
    var req = method === 'GET' ? fetch(url + '?' + pairs.join('&'))
      : fetch(url, { method: method, headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: pairs.join('&') });
    req.then(function (r) { return r.json().catch(function () { return { error: { message: 'http ' + r.status } }; }); })
      .then(cb, function (e) { cb({ error: { message: String((e && e.message) || e) } }); });
  }

  function fetchAllPages(path, params, cap, onDone, acc) {
    acc = acc || [];
    metaApi(path, params, function (response) {
      if (!response || response.error) { onDone(response ? response.error : { message: 'no response' }, acc); return; }
      acc = acc.concat(response.data || []);
      var cursor = response.paging && response.paging.cursors && response.paging.cursors.after;
      var hasNext = !!(response.paging && response.paging.next);
      if (cursor && hasNext && response.data && response.data.length && acc.length < cap) {
        var nextParams = {};
        for (var k in params) nextParams[k] = params[k];
        nextParams.after = cursor;
        fetchAllPages(path, nextParams, cap, onDone, acc);
      } else {
        onDone(null, acc, !!(cursor && hasNext));
      }
    });
  }

  var adsetsGood = {};
  function loadAdsetStatusMap(accountId, onDone) {
    // استعلام مستقل ومباشر لحالة المجموعات الإعلانية وحملاتها — أوثق من محاولة سحبها
    // متداخلة جوه استعلام الإعلانات نفسه على 3 مستويات دفعة واحدة
    // بنجيب كمان مواعيد البداية والنهاية: المجموعة أو الحملة ممكن تكون "نشطة" في الحالة لكن مدتها خلصت
    // (أو لسه مبدأتش)، فالإعلان مش بيظهر للناس مع إن حالته نشط
    var build = function (data) {
      var map = {};
      (data || []).forEach(function (as) {
        var camp = as.campaign || {};
        map[as.id] = {
          adsetStatus: as.effective_status || null,
          adsetStart: as.start_time || null,
          adsetEnd: as.end_time || null,
          adsetLifetime: as.lifetime_budget || null,
          adsetRemaining: as.budget_remaining != null ? as.budget_remaining : null,
          campaignStatus: camp.effective_status || null,
          campaignStart: camp.start_time || null,
          campaignStop: camp.stop_time || null
        };
      });
      return map;
    };
    // الشغّالة بس: الخريطة بتتقرا لإعلان حالته شغّال، والموقوف حالته عند Meta بتكفي (metaDelivery). كل مجموعات الحساب من أول ما اتعمل
    // كانوا ٥ صفحات لحساب فيه ١٠٠٠ مجموعة، وتحميل واحد كان بيوصّل الحساب لحد Meta للطلبات (فحص حقيقي ٧ نوفمبر ٢٠٢٦)
    var live = JSON.stringify(['ACTIVE', 'IN_PROCESS', 'WITH_ISSUES']);
    fetchAllPages('/' + accountId + '/adsets', {
      fields: 'id,effective_status,start_time,end_time,lifetime_budget,budget_remaining,campaign{effective_status,start_time,stop_time}',
      effective_status: live, limit: 200
    }, FULL_SCAN_CAP, function (err, data) {
      if (!err) { adsetsGood[accountId] = build(data); onDone(adsetsGood[accountId]); return; }
      fetchAllPages('/' + accountId + '/adsets', { fields: 'id,effective_status,campaign{effective_status}', effective_status: live, limit: 200 }, FULL_SCAN_CAP, function (err2, data2) {
        // الطلبين فشلوا (حد Meta للطلبات مثلاً): آخر حالة نجحت أصدق من خريطة فاضية بتخلّي كل الإعلانات «حالتها غير مقروءة»
        onDone(err2 && adsetsGood[accountId] ? adsetsGood[accountId] : build(data2));
      });
    });
  }

  // ---------- تحميل إعلانات Meta ----------
  // الطلبات الأربعة (الإعلانات، حالة المجموعات، الإنفاق اليومي، تكرار الظهور) مالهمش علاقة ببعض،
  // فبتتبعت كلها مرة واحدة بالتوازي بدل ما تستنى بعضها بالدور — ده أكبر سبب في بطء التحميل.
  // وأول ما الإعلانات وحالتها يوصلوا بنعرض الكروت على طول، وأرقام الإنفاق بتتملي لما توصل.
  // «الأقرب للمتجر» (قرار صاحب المنتج ٦ أكتوبر ٢٠٢٦): أي طلب أرقام فيه actions بيطلب كمان رقم «نقرة خلال ٧ أيام»
  // جنب رقم المنصة (value = إعداد المجموعة الإعلانية، زي Ads Manager). ده المكان الوحيد اللي بيعدّي عليه كل طلب
  // أرقام لـ Meta (الأداة والملخص والمُشغّل بتاع البريد). 1d_view و1d_ev بنطلبهم عشان لو الإعلان كل نتايجه
  // من المشاهدة، المفتاح بتاعهم يظهر ونعرف إن «نقرة ٧ أيام» = صفر (Meta بتشيل النوافذ اللي قيمتها صفر).
  // لو Meta رفضت الطلب بالنوافذ، بنعيده من غيرها والأرقام بتفضل زي الأول (من غير مقارنة)
  var ATTR_WINDOWS = JSON.stringify(['7d_click', '1d_view', '1d_ev']);
  // تعديلات الإعلان أو مجموعته أو حملته في آخر ٨ أيام (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦: «لا يتم اعتبار إجراءات التحسين»):
  // الميزانية والاستهداف والتصميم وإعادة التشغيل، من سجل الحساب (activities) في الخلفية بعد ما الأرقام تظهر. التقييم
  // (alerts.js) بيستنى ٣ أيام كاملة بعد التعديل، وبعدها بيحكم على الأيام اللي بعده بس. فشل الطلب = التقييم زي ما كان
  var adEditsById = {};
  var EDIT_KINDS = { budget: 1, targeting: 1, creative: 1, resume: 1 };
  function loadAdEdits(accountId, source, tz, live, base) {
    if (!window.DX || !DX._ || typeof DX._.actionOf !== 'function') return Promise.resolve();
    var sinceKey = shiftKey(todayKeyInTz(tz), -8);
    // السجل نفسه مرة واحدة لكل نسخة (metaBaseFor)، والربط بالكروت كل تحميل: كروت الفترة التانية غير كروت الأولى
    var logP = base ? (base.activitiesP = base.activitiesP || metaActivities(accountId, sinceKey)) : metaActivities(accountId, sinceKey);
    return logP.then(function (res) {
      if (base && (!res || res.err)) base.activitiesP = null;
      if (!live() || !res || res.err) return;
      var byObj = {}, all = [];
      res.data.forEach(function (ev) {
        var a = DX._.actionOf(ev, tz);
        if (a) all.push(a);
        if (a && EDIT_KINDS[a.kind]) (byObj[a.id] = byObj[a.id] || []).push({ kind: a.kind, level: a.level, date: a.date, time: a.time, from: a.from || null, to: a.to || null });
      });
      // كل التعديلات والإيقاف كمان للوحة «قيمة الأداة» (ui.js valueActions — اتعالجت المشكلة بعد التنبيه؟). السجل كله للحساب من sinceKey،
      // ولو اتقطع (حساب ضخم) منقولش «متعالجتش» على حاجة
      if (typeof valueActions !== 'undefined') {
        valueActions[source] = { since: Date.parse(sinceKey + 'T00:00:00Z'), complete: !res.truncated, list: all };
        valueActionsArrived(source);
      }
      var changed = false;
      candidates.forEach(function (c) {
        if (c.source !== source) return;
        var list = [].concat(byObj[String(c.nativeId || c.id)] || [], (c.adsetId && byObj[String(c.adsetId)]) || [], (c.campaignId && byObj[String(c.campaignId)]) || [])
          .sort(function (x, y) { return x.time < y.time ? -1 : (x.time > y.time ? 1 : 0); });
        adEditsById[c.id] = list.length ? list : null;
        if (JSON.stringify(c.edits || null) !== JSON.stringify(adEditsById[c.id])) { c.edits = adEditsById[c.id]; changed = true; }
      });
      if (changed) render();
    }).catch(function () { /* التقييم بيفضل زي ما كان */ });
  }
  // تكرار الظهور منذ إطلاق الإعلان (ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦: التفاصيل كانت بتقول آخر ٧ أيام بس). طلب منفصل في
  // الخلفية بعد ما الأرقام تظهر، للإعلانات الشغّالة بس (date_preset=maximum)، ٥٠ إعلان في الطلب ولحد ٥٠٠ — فشله مش بيأثر على
  // حاجة. قاعدة «زهق الجمهور» زي ما هي على آخر ٧ أيام: التكرار من شهور مش بيقول حاجة عن الجمهور النهارده.
  // ومعاه آخر ٣٠ يوماً (last_30d — أيام مكتملة من غير النهارده): ملاحظة صاحب المنتج ١٠ أكتوبر ٢٠٢٦ «آخر ٧ أيام مش مفيد —
  // ٣٠ يوم + من بداية الإعلان». ده اللي بيظهر في التفاصيل، و٧ أيام في نص تنبيه التشبّع بس (بيقول فترته)
  var lifeFreq = {}, freq30 = {};
  var FREQ_PRESETS = [{ preset: 'maximum', map: lifeFreq, field: 'frequencyLife' }, { preset: 'last_30d', map: freq30, field: 'frequency30' }];
  function loadLifeFrequency(accountId, source, live) {
    var ids = candidates.filter(function (c) { return c.source === source && c.active && (lifeFreq[c.nativeId || c.id] == null || freq30[c.nativeId || c.id] == null); })
      .map(function (c) { return String(c.nativeId || c.id); }).slice(0, 500);
    var jobs = [];
    for (var i = 0; i < ids.length; i += 50) {
      FREQ_PRESETS.forEach(function (fp) { jobs.push({ fp: fp, batch: ids.slice(i, i + 50) }); });
    }
    return jobs.reduce(function (p, job) {
      return p.then(function () {
        if (!live()) return null;
        return fbPagesPromise('/' + accountId + '/insights', {
          level: 'ad', date_preset: job.fp.preset, fields: 'ad_id,frequency', limit: 500,
          filtering: JSON.stringify([{ field: 'ad.id', operator: 'IN', value: job.batch }])
        }, 20).then(function (res) {
          (res && !res.err ? res.data : []).forEach(function (row) { var f = parseFloat(row.frequency); if (isFinite(f)) job.fp.map[row.ad_id] = f; });
        });
      });
    }, Promise.resolve()).then(function () {
      if (!live()) return;
      var changed = false;
      candidates.forEach(function (c) {
        if (c.source !== source) return;
        FREQ_PRESETS.forEach(function (fp) {
          var f = fp.map[c.nativeId || c.id];
          if (f != null && c[fp.field] !== f) { c[fp.field] = f; changed = true; }
        });
      });
      if (changed) render();
    }).catch(function () { /* مش ضروري — التفاصيل بتفضل بآخر ٧ أيام */ });
  }
  function fbPagesPromise(path, params, cap) {
    var auto = /\/insights$/.test(path) && /(^|,)actions(,|$)/.test(params.fields || '') && !params.action_attribution_windows;
    var once = function (q) {
      return new Promise(function (resolve) {
        fetchAllPages(path, q, cap, function (err, data, truncated) { resolve({ err: err, data: data || [], truncated: truncated }); });
      });
    };
    if (!auto) return once(params);
    var withWindows = {};
    for (var k in params) withWindows[k] = params[k];
    withWindows.action_attribution_windows = ATTR_WINDOWS;
    // فشل بالنوافذ = نعيده مرة بعد ثانية ونص قبل ما نرجع لرقم المنصة — حساب حقيقي (١٠ أكتوبر ٢٠٢٦): فشل عابر خلّى الأداة
    // كلها تعرض رقم المنصة (١٦ طلب بدل ٨، ومتوسط تكلفة الطلب ٦٥ بدل ١٥٤) من غير أي إشارة. noWindows = رجعنا لرقم المنصة
    var retry = function () { return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return once(withWindows); }); };
    return once(withWindows).then(function (res) { return res.err && !isMetaAuthError(res.err) ? retry() : res; }).then(function (res) {
      if (!res.err) return res;
      return once(params).then(function (plain) { if (!plain.err) plain.noWindows = true; return plain; });
    });
  }
  // أرقام الإعلانات مع "results" = رقم Meta نفسها لعمود Results في Ads Manager (بنفس إعدادات الإحالة).
  // لو الحقل ده اترفض لأي سبب، بنعيد الطلب من غيره ونرجع لطريقتنا (نوع النتيجة من هدف المجموعة)
  function insightsPromise(accountId, params) {
    var withResults = {};
    for (var k in params) withResults[k] = params[k];
    withResults.fields = params.fields + ',results';
    return fbPagesPromise('/' + accountId + '/insights', withResults, FULL_SCAN_CAP).then(function (res) {
      return res.err ? fbPagesPromise('/' + accountId + '/insights', params, FULL_SCAN_CAP) : res;
    });
  }
  // اللي مالوش علاقة بالفترة: قائمة الإعلانات، وحالة المجموعات، وأرقام الأسبوع، والتكرار، وسجل التعديلات، والصور. تبديل الفترة كان بيعيد
  // ده كله: فحص حقيقي ٧ نوفمبر — الحساب وصل لحد Meta للطلبات في الساعة (كود ١٧ / ٢٤٤٦٠٧٩ «Ad Account Has Too Many API Calls») وطلب
  // المجموعات بدأ يفشل. فبيتحفظ ١٠ دقايق لكل حساب، وتبديل الفترة بيجيب مجموعها وأيامها بس. زرار التحديث بيمسحه (ui.js refreshAll)،
  // واليوم الجديد نسخة جديدة، وأي طلب أساسي فشل مبيتحفظش
  var META_BASE_MS = 10 * 60 * 1000, metaBases = {};
  function metaBaseFor(accountId, today) {
    var b = metaBases[accountId];
    if (b && b.today === today && Date.now() - b.at < META_BASE_MS) return b;
    return (metaBases[accountId] = { at: Date.now(), today: today, known: {} });
  }
  function clearMetaBase() { metaBases = {}; }
  // الحملات اللي ليها أرقام في المدى ده، وتصفية طلبات مستوى الإعلان بيها (٧ نوفمبر ٢٠٢٦ — أكبر سبب في بطء التحميل). طلب مستوى الإعلان
  // غير المصفّى بيمسح كل حملات الحساب حتى اللي مالهاش أرقام: حساب حقيقي ٩٤ صف كانوا ١١٫٦ ثانية، وبتصفية الـ٨ حملات اللي اشتغلت فعلاً
  // من ٣٧ بقوا ٢٫٢ ثانية بنفس الصفوف والأرقام (اتقارنوا صف بصف على حسابين و٨ نوافذ؛ الفرق صفوف فاضية بس). والقائمة نفسها ١٫٦ ثانية حتى
  // لـ٩٣ يوم. actions في طلبها عشان حملة نتايجها جت متأخرة من غير إنفاق في المدى متتشالش. فشلها أو حملات كتير = null = زي الأول من غير
  // تصفية، وقائمة فاضية = الحساب مفيهوش أرقام في المدى فمفيش طلبات (noCampaigns): حساب واقف كان بياخد ١١ ثانية عشان يرجع صفر.
  // الحالات لازم تتكتب: أي طلب فيه filtering بيرجّع الإعلانات غير المؤرشفة بس من غير ما يقول (Meta، Insights: Deleted and Archived
  // Objects) — فحص حقيقي: إعلان مؤرشف صرف ٦٦٫٧٥ جوه حملة نشطة كان بيختفي من النتيجة، وبالحالات رجع بنفس السرعة
  var SCOPE_MAX_CAMPAIGNS = 100;
  var AD_ALL_STATUSES = ['ACTIVE', 'PAUSED', 'DELETED', 'PENDING_REVIEW', 'DISAPPROVED', 'PREAPPROVED', 'PENDING_BILLING_INFO', 'CAMPAIGN_PAUSED', 'ARCHIVED', 'ADSET_PAUSED', 'IN_PROCESS', 'WITH_ISSUES'];
  function metaCampaignIds(accountId, since, until) {
    return fbPagesPromise('/' + accountId + '/insights', { level: 'campaign', time_range: JSON.stringify({ since: since, until: until }), fields: 'campaign_id,spend,actions', limit: 500 }, FULL_SCAN_CAP)
      .then(function (res) {
        if (res.err || res.truncated) return null;
        var ids = res.data.map(function (r) { return r.campaign_id; }).filter(Boolean);
        return ids.length <= SCOPE_MAX_CAMPAIGNS ? ids : null;
      }, function () { return null; });
  }
  function noCampaigns(ids) { return !!ids && !ids.length; }
  function scopeToCampaigns(params, ids) {
    if (!ids) return params;
    var out = {};
    for (var k in params) out[k] = params[k];
    out.filtering = JSON.stringify((params.filtering ? JSON.parse(params.filtering) : []).concat([{ field: 'campaign.id', operator: 'IN', value: ids }, { field: 'ad.effective_status', operator: 'IN', value: AD_ALL_STATUSES }]));
    return out;
  }
  // أيام الفترة المختارة لكل إعلان (تقييم الإعلان على الفترة — ٣ نوفمبر ٢٠٢٦). Meta بترجّع HTTP 400 لطلب اليوم بيوم الكبير (حساب حقيقي ٧ نوفمبر:
  // ٣٠ يوم من غير تصفية فشل ٦ مرات × ٣٠ ثانية، و٩٣ يوم فشل حتى مع التصفية بعد دقيقة). فدفعات ٧ أيام، ٤ مع بعض (التوازي مبيبطّأش: ٤ دفعات
  // في زمن دفعة واحدة). أيام نافذة الأسبوع مبتتطلبش: طلب الأسبوع جابها أصلاً
  var PERIOD_CHUNK_DAYS = 7, PERIOD_CHUNK_PARALLEL = 4;
  function metaPeriodChunks(accountId, pr, days, campsP) {
    var first = days[0].key, until = pr.until < first ? pr.until : shiftKey(first, -1), parts = [], rows = [];
    for (var s = pr.since; s <= until; s = shiftKey(s, PERIOD_CHUNK_DAYS)) {
      var e = shiftKey(s, PERIOD_CHUNK_DAYS - 1);
      parts.push({ since: s, until: e < until ? e : until });
    }
    var one = function (w, ids, again) {
      return new Promise(function (resolve) {
        fetchAllPages('/' + accountId + '/insights', scopeToCampaigns({ level: 'ad', time_increment: 1, time_range: JSON.stringify(w), action_attribution_windows: ATTR_WINDOWS,
          fields: 'ad_id,date_start,spend,actions,action_values,results', limit: 500 }, ids), FULL_SCAN_CAP, function (err, data, truncated) { resolve({ err: err, data: data || [], truncated: truncated }); });
      }).then(function (res) {
        if (!res.err || again || isMetaAuthError(res.err)) return res;
        // المحاولة التانية من غير تصفية: لو Meta رفضت الفلتر نفسه الأرقام متضيعش بسببه
        return new Promise(function (r) { setTimeout(r, 1500); }).then(function () { return one(w, null, true); });
      });
    };
    var round = function (i, ids) {
      if (i >= parts.length || noCampaigns(ids)) return Promise.resolve({ data: rows });
      return Promise.all(parts.slice(i, i + PERIOD_CHUNK_PARALLEL).map(function (w) { return one(w, ids); })).then(function (list) {
        var bad = list.filter(function (x) { return x.err || x.truncated; })[0];
        if (bad) return { err: bad.err || { message: 'truncated' } };
        list.forEach(function (x) { rows = rows.concat(x.data); });
        return round(i + PERIOD_CHUNK_PARALLEL, ids);
      });
    };
    return campsP.then(function (ids) { return round(0, ids); });
  }
  // طلبات مجمّعة (Batch): لحد ٥٠ عنصر برقمه في طلب واحد. Meta لغت ?ids= من v26.0
  // («The ids query parameter is deprecated») — فالطريقة القديمة كانت بتفشل في صمت.
  // fields = الحقول — بيرجّع قائمة العناصر اللي رجعت (الفاشل بيتشال). جوّه متجر مربوط بـ Meta (المرحلة ٣) بنبعت الأرقام والحقول بس،
  // وخادمنا بيبني الدفعة بنفسه (sync metastore.ts metaBatch)
  function graphBatch(ids, fields, onDone) {
    var out = [], chunks = [], query = 'fields=' + encodeURIComponent(fields);
    for (var i = 0; i < ids.length; i += 50) chunks.push(ids.slice(i, i + 50));
    (function next(i) {
      if (i >= chunks.length) { onDone(out); return; }
      var batch = chunks[i].map(function (id) { return { method: 'GET', relative_url: encodeURIComponent(id) + '?' + query }; });
      var linked = typeof storeLinked === 'function' && storeLinked('meta');
      metaApi('/', 'POST', linked ? { ids: chunks[i], fields: fields } : { batch: JSON.stringify(batch), include_headers: false }, function (resp) {
        if (Array.isArray(resp)) {
          resp.forEach(function (r) {
            if (!r || r.code !== 200) return;
            try { var item = JSON.parse(r.body); if (item && item.id) out.push(item); } catch (e) { /* رد مش JSON — بنتجاهله */ }
          });
        }
        next(i + 1);
      });
    })(0);
  }
  // تكملة: إعلانات صرفت في الفترة ومكانتش في الدفعات اللي اتسحبت (اتحذفت أو اتأرشفت بعد ما صرفت،
  // أو في حساب أكبر من الحد) — بنجيبها برقمها عشان صرفها يتحسب في الإجمالي
  function fetchMetaAdsByIds(ids, fields, onDone) {
    graphBatch(ids, fields, onDone);
  }

  function loadAdsForAccount(accountId) {
    var info = accountInfo['meta:' + accountId] || {};
    var token = beginLoad('meta');
    var source = 'meta:' + accountId;
    // آخر 7 أيام *شاملة النهارده* بتوقيت الحساب — last_7d بتاع Meta بينتهي امبارح،
    // فكان يوم النهارده دايماً صفر وأقدم يوم بيضيع من الجدول
    var days = last7Days(todayKeyInTz(info.timeZone || BROWSER_TZ));
    var timeRange = JSON.stringify({ since: days[0].key, until: days[days.length - 1].key });
    var live = function () { return isCurrentLoad('meta', token); };
    // لو حساب مختلف: إعلانات الحساب القديم بتتشال فوراً (مش بتفضل ظاهرة لو الجديد فاضي أو فشل)
    selectSource('meta', accountId);
    var fail = function (m) {
      setPlatformState('meta', { kind: 'error', msg: m });
      setLoading('meta', false, m);
      render();
    };

    // لو الحساب اتفتح قبل كده: النسخة المحفوظة بتفضل ظاهرة لحد ما الأرقام الجديدة توصل
    // (قبل كده كانت بتتبدّل بكروت أرقامها صفر لحد ما الأرقام توصل)
    var cachedShown = showCachedWhileLoading(source, 'Meta');
    setLoading('meta', true, msg('s.loadingAds', { platform: 'Meta' }));
    var base = metaBaseFor(accountId, days[days.length - 1].key);
    var dropBase = function () { if (metaBases[accountId] === base) delete metaBases[accountId]; };

    // الإعلانات على دفعتين مستقلتين: الشغّالة (أو اللي عليها ملاحظة) بتظهر أول ما توصل، والمتوقفة في الخلفية.
    // قياس على حساب حقيقي (٢٥ شغّال و٦١٨ متوقف): الشغّالة ~٢ ثانية والأرقام ~٨، والمتوقفة ~٦٦ ثانية
    // (بيانات التصميم عند Meta تقيلة) — قبل كده الشاشة كلها كانت بتستنى المتوقفة دقيقة كاملة.
    // الإعلانات المتوقفة اللي صرفت في الفترة مش بتستنى الدفعة دي: fillMissing بتجيبها بالرقم مع الأرقام.
    // ودفعة المتوقفة نفسها مبتبدأش غير لما العميل يطلبها (requestStoppedAds) أو لو الحساب مفيهوش ولا إعلان شغّال
    var liveAdsP = base.liveAdsP = base.liveAdsP || adsPromise(accountId, { effective_status: JSON.stringify(LIVE_STATUSES) }, LIVE_ADS_CAP);
    var stoppedP = function () {
      if (!base.stoppedP) {
        base.stoppedP = adsPromise(accountId, { effective_status: JSON.stringify(STOPPED_STATUSES) }, PAGE_SAFETY_CAP)
          .catch(function (e) { return { err: e || { message: 'failed' }, data: [] }; });
      }
      return base.stoppedP;
    };
    stoppedLoaders.meta = null;
    // لو Meta رفضت فلتر الحالة: طلب واحد لكل الإعلانات (زي الأول)، والمتوقفة جوّاه
    var adsP = base.adsP = base.adsP || liveAdsP.then(function (res) {
      if (!res.err) return res;
      return adsPromise(accountId, {}, PAGE_SAFETY_CAP).then(function (all) { all.all = true; return all; });
    });
    // طلب الإعلانات نفسه فيه حالة المجموعة ومواعيدها وميزانيتها، فالخريطة احتياط بس لو الحقول دي مرجعتش (META_AD_FIELDS_BASIC)
    var adsetsP = base.adsetsP = base.adsetsP || adsP.then(function (res) {
      var nested = res.data.every(function (ad) { return ad.adset && ad.adset.effective_status; });
      return nested ? {} : new Promise(function (resolve) { loadAdsetStatusMap(accountId, resolve); });
    });
    var pr = resolvePeriodFor(info.timeZone || BROWSER_TZ);
    // حملات الأسبوع والفترة في طلب واحد خفيف، وكل طلبات مستوى الإعلان متصفّية بيها (metaCampaignIds)
    var scopeSince = pr.since < days[0].key ? pr.since : days[0].key;
    // ومدى المقارنة لو قريب (أقل من شهر فجوة — زي DX.spans) — أرقام فترة المقارنة لكل إعلان (loadCompare تحت): نفس القائمة بتغطيه، فمفيش
    // طلب قائمة زيادة. البعيد (السنة السابقة) ليه قائمته لوحده: قائمة سنة كاملة ممكن تعدّي حد الحملات (SCOPE_MAX_CAMPAIGNS) فكل طلبات
    // الفترة تتلغي تصفيتها
    var cmpW = cardCompareRange(info.timeZone || BROWSER_TZ);
    if (cmpW && cmpW.since < scopeSince && keyDiffDays(cmpW.until, scopeSince) <= 31) scopeSince = cmpW.since;
    // قائمة مدى أوسع بتنفع لأي مدى جوّاها (التصفية للسرعة بس: حملات زيادة مبتغيّرش رقم). وفشلها مبيتحفظش
    if (!base.campsP || scopeSince < base.campsSince) { base.campsSince = scopeSince; base.campsP = metaCampaignIds(accountId, scopeSince, days[days.length - 1].key); }
    var campsP = base.campsP;
    campsP.then(function (ids) { if (!ids && base.campsP === campsP) base.campsP = null; });
    var scopedInsights = function (params) {
      return campsP.then(function (ids) {
        if (noCampaigns(ids)) return { data: [] };
        return insightsPromise(accountId, scopeToCampaigns(params, ids)).then(function (res) {
          return res.err && ids && !isMetaAuthError(res.err) ? insightsPromise(accountId, params) : res;   // Meta رفضت الفلتر = زي الأول
        });
      });
    };
    // فترة فيها النهارده: أرقامه لازم تكون آخر ما وصل، فالأسبوع بيتجاب تاني (ثانيتين بعد التصفية)
    if (pr.until === days[days.length - 1].key) base.dailyP = null;
    var dailyP = base.dailyP = base.dailyP || scopedInsights({
      level: 'ad', time_increment: 1, time_range: timeRange,
      fields: 'ad_id,date_start,spend,actions,action_values', limit: 500
    });
    // تكرار الظهور لازم يتحسب على الأسبوع كله مرة واحدة — مينفعش نجمعه من أرقام يومية،
    // لأن نفس الشخص ممكن يتكرر في أكتر من يوم. فشل الطلب ده مش بيوقف التحميل.
    // الأيام المكتملة بس (آخر ٧ أيام زي اسمه في التفاصيل ونص التنبيه): كان شامل النهارده = ٨ أيام (مراجعة المرحلة ٤)
    var reachP = base.reachP = base.reachP || fbPagesPromise('/' + accountId + '/insights', {
      level: 'ad', time_range: JSON.stringify({ since: days[0].key, until: days[days.length - 2].key }), fields: 'ad_id,frequency,reach,impressions', limit: 500
    }, FULL_SCAN_CAP);
    // أرقام الفترة المختارة: المجموع (صف لكل إعلان، ثانية أو اتنين) هو اللي الكروت بتستناه. أيام الفترة للحكم عليها (metaPeriodChunks)
    // بتتحمّل بالتوازي من غير ما توقف حاجة، وأول ما توصل الكروت بتتحدّث (useDays تحت). فشلها = الأرقام للفترة والتقييم على آخر ٧ أيام
    // والحالة بتقول كده (note.periodDaily). و«آخر ٧ أيام» حكمها على النافذة اليومية أصلاً، فمالهاش طلب أيام
    var periodP = pr.isDefault ? Promise.resolve(null) : scopedInsights({
      level: 'ad', time_range: JSON.stringify({ since: pr.since, until: pr.until }),
      fields: 'ad_id,spend,actions,action_values', limit: 500
    });
    var daysP = pr.preset === 'last7' ? null : metaPeriodChunks(accountId, pr, days, campsP);
    var daysPending = !!daysP, daysPart = null, onDays = null, fillPending = false;
    if (daysP) {
      var daysDone = function (part) { daysPart = part; if (onDays) onDays(); };
      daysP.then(daysDone, function (e) { daysDone({ err: e || { message: 'failed' } }); });
    }

    var order = [], adsById = {}, adsTruncated = false, adFields = null;
    var allInOne = false, stoppedUsed = false, stoppedFailed = false;
    var add = function (ad) { if (ad && ad.id && !adsById[ad.id]) { adsById[ad.id] = ad; order.push(ad.id); return true; } return false; };
    var applyImages = function () {
      if (!live()) return;
      var changed = false;
      candidates.forEach(function (c) {
        var ad = c.platform === 'Meta' && adsById[c.id];
        if (ad && ad._fullImage && c.thumbUrl !== ad._fullImage) { c.thumbUrl = ad._fullImage; changed = true; }
      });
      if (changed) render();
    };
    var build = function (insightsByAd, reachByAd, adsetStatusMap, periodByAd) {
      return order.map(function (id) {
        return transformRealAd(adsById[id], (insightsByAd && insightsByAd[id]) || [], adsetStatusMap, days,
          reachByAd && reachByAd[id], info.currency || null, accountInfo[source], periodByAd ? (periodByAd[id] || (maps && maps.days ? [] : {})) : null, pr);
      });
    };
    var byAdId = function (rows, multi) {
      var map = {};
      (rows || []).forEach(function (row) {
        if (!multi) { map[row.ad_id] = row; return; }
        (map[row.ad_id] = map[row.ad_id] || []).push(row);
      });
      return map;
    };

    // المرحلة الأولى: الإعلانات + حالتها → الكروت تظهر بسرعة (من غير أرقام لسه)
    var stage1 = Promise.all([adsP, adsetsP]).then(function (r) {
      if (!live()) return null;
      var ads = r[0], adsetStatusMap = r[1];
      if (ads.err) {
        dropBase();
        if (isMetaAuthError(ads.err)) markExpired('meta');
        else fail(msg('s.adsFailed', { platform: 'Meta', msg: metaErrorText(ads.err) }));
        return null;
      }
      adsTruncated = ads.truncated;
      adFields = ads.fields;
      allInOne = !!ads.all;
      ads.data.forEach(add);
      var showFirst = function (list) {
        if (!order.length) {
          setPlatformState('meta', { kind: 'empty' });
          setLoading('meta', false, msg('s.noAdsMeta'));
          render();
          return null;
        }
        // لو فيه نسخة محفوظة ظاهرة بأرقامها منبدّلهاش بكروت من غير أرقام
        if (!cachedShown) { mergeCandidates(build(null, null, adsetStatusMap), source); render(); }
        setLoading('meta', true, msg('s.metaShown', { ads: function () { return countNoun(order.length, 'n.ad'); } }));
        // الصور الأصلية بتتحمّل بالتوازي، وأول ما توصل بنحدّث الكروت
        resolveMetaImages(accountId, list, applyImages);
        return adsetStatusMap;
      };
      // مفيش ولا إعلان شغّال: نستنى المتوقفة قبل ما نقول «الحساب مفيهوش إعلانات»
      if (!order.length && !allInOne) {
        return stoppedP().then(function (s) {
          if (!live()) return null;
          stoppedUsed = true;
          if (s.err) stoppedFailed = true; else { s.data.forEach(add); if (s.truncated) adsTruncated = true; }
          return showFirst(s.err ? [] : s.data);
        });
      }
      return showFirst(ads.data);
    });

    // تكملة الإعلانات اللي صرفت ومكانتش في الدفعات (بتحصل بس في الحسابات الكبيرة جداً)
    var fillMissing = function (daily, periodRes) {
      var spent = {};
      [daily, periodRes].forEach(function (res) {
        if (!res || res.err) return;
        // ومبيعات من غير إنفاق في الفترة كمان (طلب متأخر لإعلان اتوقف): من غيره مجموع الكروت أقل من الملخص — فحص حقيقي ٧١٣ ر.س في شهر
        res.data.forEach(function (row) { if (num(row.spend) > 0 || (row.action_values && row.action_values.length)) spent[row.ad_id] = true; });
      });
      // اللي اتجاب في فترة قبلها مبيتطلبش تاني (metaBaseFor)
      var missing = Object.keys(spent).filter(function (id) { return !adsById[id] && !(base.known[id] && add(base.known[id])); });
      if (!missing.length || !adFields) return Promise.resolve();
      return new Promise(function (resolve) {
        fetchMetaAdsByIds(missing, adFields, function (extra) {
          extra.forEach(function (ad) { if (ad && ad.id) base.known[ad.id] = ad; add(ad); });
          resolveMetaImages(accountId, extra, resolve);
        });
      });
    };

    // النشر: الكروت بأرقامها. done = خلاص (مفيش إعلانات متوقفة لسه جاية في الخلفية)
    var maps = null;
    var needStopped = function () { return !allInOne && !stoppedUsed; };
    var publish = function (done) {
      var fresh = build(maps.insights, maps.reach, maps.adsets, maps.period);
      // الأيام لسه جاية: أيام النسخة المحفوظة لنفس الفترة بتفضل لحد ما توصل، بدل ما الحكم يقلب على «آخر ٧ أيام» ويرجع
      if (daysPending) {
        fresh.forEach(function (c) {
          var o = findCandidate(c.id);
          if (o && o.pd && o.pd.dates[0] === pr.since && o.pd.dates[o.pd.dates.length - 1] === pr.until) c.pd = o.pd;
        });
      }
      // لسه المتوقفة جاية: الكروت المتوقفة من النسخة المحفوظة بتفضل ظاهرة لحد ما الجديدة توصل (مفيش فيها أرقام بتتغيّر)
      if (!done && cachedShown) {
        var ids = {};
        fresh.forEach(function (c) { ids[c.id] = true; });
        (sourceCache[source + '|' + periodKey()] || []).forEach(function (c) { if (!ids[c.id] && !c.active) fresh.push(c); });
      }
      mergeCandidates(fresh, source);
      // الصور الأصلية للإعلانات اللي اتكمّلت بالـ ID
      candidates.forEach(function (c) {
        var ad = c.platform === 'Meta' && adsById[c.id];
        if (ad && ad._fullImage) c.thumbUrl = ad._fullImage;
      });
      if (done || !cachedShown) cacheSource(source, candidates.filter(function (c) { return c.source === source; }));
      var notes = [];
      if (maps.periodRes && maps.periodRes.err) notes.push(msg('note.periodFailed'));
      // الأيام فشلت والمجموع وصل: الكروت بأرقام الفترة، والتقييم على آخر ٧ أيام (ui.js judgedOnPeriod)
      else if (maps.daysFailed) notes.push(msg('note.periodDaily'));
      if (maps.daily.noWindows) notes.push(msg('note.noWindows'));
      if (adsTruncated) notes.push(msg('note.adsCapped', { n: PAGE_SAFETY_CAP, ads: function () { return noun(PAGE_SAFETY_CAP, 'n.ad'); } }));
      if (maps.daily.err) notes.push(msg('note.dailyFailed', { msg: metaErrorText(maps.daily.err) }));
      else if (maps.daily.truncated) notes.push(msg('note.dailyTruncated', { n: FULL_SCAN_CAP }));
      if (stoppedFailed) notes.push(msg('note.stoppedFailed'));
      setPlatformState('meta', null);
      var text = connectedText(notes);
      var waiting = !done ? 's.metaStoppedLoading' : (daysPending || fillPending ? 's.metaDaysLoading' : null);
      if (waiting) setLoading('meta', true, function () { return text() + ' ' + t(waiting); }, { bg: true });
      else setLoading('meta', false, text);
      render();
    };

    // المرحلة التانية: أرقام الإنفاق والنتائج والتكرار (من غير ما تستنى الإعلانات المتوقفة)
    Promise.all([stage1, dailyP, reachP, periodP]).then(function (r) {
      var adsetStatusMap = r[0], daily = r[1], reach = r[2], periodRes = r[3];
      if (daily.err || daily.truncated || daily.noWindows) base.dailyP = null;
      if (reach.err) base.reachP = null;
      if (!live() || !adsetStatusMap) return null;
      maps = {
        insights: byAdId(daily.data, true), reach: byAdId(reach.data), adsets: adsetStatusMap,
        period: (periodRes && !periodRes.err) ? byAdId(periodRes.data) : null, daily: daily, periodRes: periodRes
      };
      // أيام الفترة = الدفعات + أيام الفترة اللي جوه نافذة الأسبوع. طلب الأسبوع لو فشل أو رجع من غير نوافذ النسب أرقامه مش بنفس الأساس
      var stoppedBusy = false;
      var useDays = function () {
        daysPending = false;
        if (daysPart.err || daily.err || daily.truncated || daily.noWindows) { maps.daysFailed = true; return; }
        var rows = daysPart.data.concat(daily.data.filter(function (row) { return row.date_start >= pr.since && row.date_start <= pr.until; }));
        maps.period = byAdId(rows, true); maps.periodRes = { data: rows }; maps.days = true;
      };
      if (daysPart) useDays();
      else if (daysP) onDays = function () { if (!live()) return; useDays(); publish(!stoppedBusy); };
      // المرحلة التالتة: الإعلانات المتوقفة (في الخلفية) — بتنضاف بنفس الأرقام اللي اتحمّلت.
      // مبتبدأش لوحدها: الزرار في آخر القايمة أو فلتر «متوقف» بينادوها (stoppedLoaders.meta)
      var stage3Started = false;
      var stage3 = function () {
        if (stage3Started || !live() || !needStopped()) return;
        stage3Started = true;
        if (stoppedLoaders.meta === stage3) stoppedLoaders.meta = null;
        stoppedBusy = true;
        publish(false);   // الحالة: «جارٍ تحميل الإعلانات المتوقفة في الخلفية…»
        stoppedP().then(function (s) {
          if (!live()) return null;
          if (s.err) { stoppedFailed = true; return null; }
          if (s.truncated) adsTruncated = true;
          var added = s.data.filter(add);
          return new Promise(function (resolve) { resolveMetaImages(accountId, added, resolve); });
        }).then(function () { stoppedBusy = false; if (live()) publish(true); });
      };
      stoppedLoaders.meta = needStopped() ? stage3 : null;
      // الإعلانات اللي صرفت ومش في الدفعة (متوقفة أو محذوفة) بتتكمّل بعد ما الأرقام تظهر: الكروت كانت بتستناها ٣–٤ ثواني زيادة في كل تحميل
      fillPending = true;
      publish(true);
      // سجل التعديلات بعد التكملة: بيتربط بالكروت الموجودة ساعتها، فالإعلانات اللي لسه هتتكمّل كانت هتفضل من غيره
      var filled = function () {
        fillPending = false;
        if (!live()) return;
        publish(!stoppedBusy);
        loadAdEdits(accountId, source, info.timeZone || BROWSER_TZ, live, base);
      };
      fillMissing(daily, periodRes).then(filled, filled);
      // سجل عملاء التجربة (js/ui.js → Supabase): الحساب ده فتح الأداة — مرة في الجلسة، ولو فشل مفيش أي أثر
      if (typeof syncSeen === 'function') syncSeen(accountId);
      // لو الملخص التلقائي مفعّل للحساب ده: تجديد المفتاح المحفوظ على السيرفر (مرة في الجلسة)
      if (typeof digestAutoRefresh === 'function') digestAutoRefresh(accountId);
      // ملخص المتجر بيبدأ بعد ما الأرقام تظهر (مش قبلها) — عشان طلباته متأخرش الكروت
      loadMetaDiagnosis(accountId, info, live);
      dxReloaders.meta = function () { if (live()) loadMetaDiagnosis(accountId, info, live); };
      // أرقام فترة المقارنة لكل إعلان (core.js cmpOf — «٣ أرقام في كل الأداة»، ٧ نوفمبر ٢٠٢٦): صف لكل إعلان للمدى كله (طلب واحد مهما
      // طال — زي مجموع الفترة قبل ما أيامها توصل) وmetaRowPeriod بأساس الكارت. مش يوم بيوم زي أيام الفترة: ده كان هيضاعف طلبات مستوى الإعلان
      // (دفعة لكل ٧ أيام)، وحد Meta للطلبات اتوصله قبل كده من التبديل بس. الفرق بين الطريقتين: الحد على رقم المنصة يوم بيوم أو على المجموع —
      // واحد لما المجموعة بتحسب النقر ٧ أيام والمشاهدة، أو النقر بس. قائمة الحملات نفسها لو بتغطي المدى (scopeSince فوق)، وإلا قائمة لمداه
      // (تغيير المقارنة لوحدها لمدى أقدم)
      var loadCompare = function () {
        var w = cmpBegin(source, info.timeZone || BROWSER_TZ);
        if (!w) return;
        var gone = function () { if (live() && cmpFail(source, w)) render(); };
        // مدى جوه نافذة الأسبوع («اليوم» قصاد «أمس»…): من أيام طلب الأسبوع نفسها يوم بيوم زي أيام الفترة — من غير أي طلب
        if (w.since >= days[0].key) {
          if (daily.err || daily.truncated || daily.noWindows) { gone(); return; }
          var inWeek = byAdId(daily.data.filter(function (row) { return row.date_start >= w.since && row.date_start <= w.until; }), true);
          if (cmpDone(source, w, null, function (c) { return metaCmpPeriod(inWeek[c.id] || [], c, w); })) render();
          return;
        }
        var camps = base.campsP && base.campsSince <= w.since ? base.campsP : metaCampaignIds(accountId, w.since, w.until);
        var params = { level: 'ad', time_range: JSON.stringify({ since: w.since, until: w.until }), fields: 'ad_id,campaign_id,adset_id,spend,actions,action_values', limit: 500 };
        camps.then(function (ids) {
          if (noCampaigns(ids)) return { data: [] };
          return insightsPromise(accountId, scopeToCampaigns(params, ids)).then(function (res) {
            return res.err && ids && !isMetaAuthError(res.err) ? insightsPromise(accountId, params) : res;   // Meta رفضت الفلتر = من غير تصفية
          });
        }).then(function (res) {
          if (!live()) return;
          // noWindows = Meta رفضت النوافذ ورجعنا لرقمها هي (fbPagesPromise): أساس تاني غير أرقام الكارت، فمش مقارنة
          if (!res || res.err || res.truncated || res.noWindows) { gone(); return; }
          var byAd = byAdId(res.data);
          if (cmpDone(source, w, null, function (c) { return metaCmpPeriod(byAd[c.id], c, w); }, metaCmpAll(res.data))) render();
        }, gone);
      };
      cmpLoaders.meta = function () { if (live()) loadCompare(); };
      loadCompare();
      loadLifeFrequency(accountId, source, live);
      if (showStopped) stage3();
    }).catch(function (err) {
      // أي خطأ مش متوقع (بيانات بشكل غريب من Meta مثلاً) — قبل كده مؤشر التحميل كان بيفضل يلف على طول
      if (!live()) return;
      fail(msg('s.adsFailed', { platform: 'Meta', msg: (err && err.message) || String(err) }));
    });
  }

  // خريطة هدف المجموعة الإعلانية (optimization_goal) إلى نوع الحدث اللي المفروض
  // Meta نفسها تعرضه كـ"النتائج" لهذا الإعلان بالذات — نفس منطق عمود Results في Ads Manager تقريباً
  var GOAL_TO_ACTION = {
    'OFFSITE_CONVERSIONS': [{ type: 'omni_purchase', key: 'purchase' }, { type: 'purchase', key: 'purchase' }],
    'ONSITE_CONVERSIONS': [{ type: 'omni_purchase', key: 'purchase' }, { type: 'purchase', key: 'purchase' }],
    'OFFSITE_CONVERSIONS_LEAD': [{ type: 'onsite_conversion.lead_grouped', key: 'lead' }, { type: 'lead', key: 'lead' }],
    'LEAD_GENERATION': [{ type: 'onsite_conversion.lead_grouped', key: 'lead' }, { type: 'lead', key: 'lead' }],
    'QUALITY_LEAD': [{ type: 'onsite_conversion.lead_grouped', key: 'lead' }, { type: 'lead', key: 'lead' }],
    'CONVERSATIONS': [{ type: 'onsite_conversion.messaging_conversation_started_7d', key: 'message' }],
    'LINK_CLICKS': [{ type: 'link_click', key: 'click' }],
    'LANDING_PAGE_VIEWS': [{ type: 'landing_page_view', key: 'lpv' }],
    'APP_INSTALLS': [{ type: 'mobile_app_install', key: 'install' }],
    'POST_ENGAGEMENT': [{ type: 'post_engagement', key: 'engagement' }],
    'THRUPLAY': [{ type: 'video_view', key: 'video' }],
    'REPLIES': [{ type: 'onsite_conversion.messaging_first_reply', key: 'reply' }]
  };
  // احتياطي عام فقط لو هدف المجموعة الإعلانية غير معروف أو غير موجود في الخريطة أعلاه
  var FALLBACK_ACTION_TYPES = [
    { type: 'omni_purchase', key: 'purchase' }, { type: 'purchase', key: 'purchase' },
    { type: 'onsite_conversion.messaging_conversation_started_7d', key: 'message' },
    { type: 'onsite_conversion.lead_grouped', key: 'lead' }, { type: 'lead', key: 'lead' },
    { type: 'link_click', key: 'click' }
  ];

  // بيرجع دايماً قيمة (حتى لو صفر) للحدث المرتبط فعلياً بهدف الإعلان — مش بيقفز لمقياس تاني
  // لو القيمة صفر، عشان كده منقدرش نفرّق "صفر نتائج فعلي" عن "الحدث ده مش موجود خالص"
  // value = «الأقرب للمتجر»، وplatform = رقم المنصة لنفس الحدث (للمقارنة)
  function resultForGoal(actionsArr, goal) {
    var candidates = GOAL_TO_ACTION[goal];
    if (candidates) {
      var c = candidates[0];
      var found = valueForType(actionsArr, c.type);
      return { value: found || 0, platform: valueForType(actionsArr, c.type, true) || 0, key: c.key, type: c.type, matchedGoal: true };
    }
    for (var i = 0; i < FALLBACK_ACTION_TYPES.length; i++) {
      var p = valueForType(actionsArr, FALLBACK_ACTION_TYPES[i].type, true);
      // الاختيار بيتم برقم المنصة (زي الأول) عشان نوع النتيجة ميتغيّرش لو «الأقرب للمتجر» صفر
      if (p) return { value: valueForType(actionsArr, FALLBACK_ACTION_TYPES[i].type) || 0, platform: p, key: FALLBACK_ACTION_TYPES[i].key, type: FALLBACK_ACTION_TYPES[i].type, matchedGoal: false };
    }
    return null;
  }
  // رقم "النتائج" بتاع Meta نفسها (حقل results في الأرقام) — نفس عمود Results في Ads Manager بالظبط،
  // وبيغطي حالات طريقتنا مبتفهمهاش (زي مجموعة Conversions بتحسّن على Lead مش Purchase).
  // شكله: [{ indicator: "actions:offsite_conversion.fb_pixel_purchase", values: [{ value: "12" }] }]
  // بنقراه بحذر: لو الشكل مختلف أو القيمة مش رقم بنرجّع null ونكمّل بطريقتنا
  // الرقم هنا = رقم المنصة (platform). «الأقرب للمتجر» (value) لنفس الحدث بنجيبه من actions، ولو الحدث مش فيها
  // بيفضل رقم المنصة. لو Meta رجّعت أكتر من قيمة (واحدة لكل نافذة)، رقم المنصة = اللي من غير نافذة (الافتراضي)
  function resultsValue(values) {
    var plain = values.filter(function (v) { return v && (!v.attribution_windows || v.attribution_windows.indexOf('default') > -1); })[0];
    if (plain) return plain.value;
    // كله بنوافذ ومفيش «default» = الافتراضي صفر وMeta شالته (بتشيل الصفر). قبل كده كنا بناخد أول نافذة — مشاهدة من غير نقرة
    // (حساب حقيقي ١٨ أكتوبر: إعلانين مجموعتهم مبتحسبش المشاهدة، ورقم المنصة طلع ٢ و١ من «1d_view» بدل صفر)
    if (values.some(function (v) { return v && v.attribution_windows; })) return '0';
    if (values.length <= 1) return values[0] && values[0].value;
    return values.reduce(function (m, v) { var n = parseFloat(v && v.value); return isFinite(n) && n > m ? n : m; }, -Infinity);
  }
  function metaResults(row) {
    var list = row && row.results;
    if (!Array.isArray(list) || !list.length || !list[0]) return null;
    var r = list[0];
    var raw = Array.isArray(r.values) ? resultsValue(r.values) : (r.value != null ? r.value : r.values);
    var platform = parseFloat(raw);
    if (!isFinite(platform)) return null;
    var indicator = String(r.indicator || '');
    var type = indicator.slice(indicator.lastIndexOf(':') + 1) || null;
    var store = valueForType(row.actions, type);
    return { value: store != null ? Math.min(store, platform) : platform, platform: platform, key: resultKeyForType(type), type: type, matchedGoal: true };
  }
  // نوع الحدث من Meta → اسم النتيجة بتاعنا (مشتريات، عملاء محتملون...)
  function resultKeyForType(type) {
    var s = String(type || '');
    if (/purchase/.test(s)) return 'purchase';
    if (/lead/.test(s)) return 'lead';
    if (/first_reply/.test(s)) return 'reply';
    if (/messaging|conversation/.test(s)) return 'message';
    if (/complete_registration/.test(s)) return 'registration';
    if (/add_to_cart/.test(s)) return 'cart';
    if (/initiate(d)?_checkout/.test(s)) return 'checkout';
    if (/landing_page_view/.test(s)) return 'lpv';
    if (/link_click/.test(s)) return 'click';
    if (/app_install/.test(s)) return 'install';
    if (/post_engagement/.test(s)) return 'engagement';
    if (/video_view|thruplay/.test(s)) return 'video';
    if (/subscribe/.test(s)) return 'subscribe';
    if (/contact/.test(s)) return 'contact';
    if (/^reach$/.test(s)) return 'reach';
    return 'generic';
  }
  // الرقم الأساسي في الأداة كلها = «الأقرب للمتجر»: النتائج اللي جات بعد نقرة على الإعلان خلال ٧ أيام بس
  // (من غير اللي شاف الإعلان ومنقرش). ومش أكتر من رقم المنصة نفسها — لو المجموعة إعدادها أضيق (نقرة يوم)
  // رقمها هو الأقرب. platform = رقم المنصة زي ما هو (للمقارنة بس). صف من غير أي مفتاح نافذة = Meta مرجّعتش
  // نوافذ (طلب قديم أو اتعاد من غيرها، أو نوع حدث مالوش نوافذ زي النقرات) → رقم المنصة نفسه
  var STORE_WINDOW = '7d_click';
  var WINDOW_KEYS = ['7d_click', '1d_view', '1d_ev', '1d_click', '28d_click'];
  function hasWindows(a) {
    for (var i = 0; i < WINDOW_KEYS.length; i++) if (a && a[WINDOW_KEYS[i]] != null) return true;
    return false;
  }
  function actNum(a, platform) {
    var v = parseFloat(a.value);
    // فيه نوافذ ومفيش value = الرقم الافتراضي صفر وMeta شالته — مش «مش معروف». قبل كده كان بيرجع null فالكارت ياخد رقم المنصة
    // من عمود Results (مشاهدة من غير نقرة) على إنه «الأقرب للمتجر» — مجموع الكروت ١٠٢ والملخص ٩٩ في ٣٠ يوم (حساب حقيقي ١٨ أكتوبر)
    if (!isFinite(v) && a.value == null && hasWindows(a)) v = 0;
    if (!isFinite(v)) return null;
    if (platform || !hasWindows(a)) return v;
    var c = parseFloat(a[STORE_WINDOW]);
    return Math.min(isFinite(c) ? c : 0, v);
  }
  function valueForType(actionsArr, type, platform) {
    if (!actionsArr || !type) return null;
    for (var i = 0; i < actionsArr.length; i++) {
      if (actionsArr[i].action_type === type) return actNum(actionsArr[i], platform);
    }
    return null;
  }
  // الصف ده فيه أرقام بالنوافذ؟ (يعني المقارنة بين المنصة و«الأقرب للمتجر» متاحة)
  function rowHasWindows(row) {
    return !!(row && ((row.actions || []).some(hasWindows) || (row.action_values || []).some(hasWindows)));
  }

  // نصوص الإعلان من كل مكان Meta بتحطهم فيه (حساب حقيقي ٢ نوفمبر ٢٠٢٦):
  //   - الإعلان العادي: creative.body وcreative.title (Meta بتملاهم من object_story_spec)
  //   - الإعلان بأكتر من نسخة (Advantage+ / الإبداع الديناميكي) والمبني على منشور موجود: asset_feed_spec.bodies/titles
  //   - وقت ما Meta مترجّعش المختصر: object_story_spec نفسه (link_data.message، video_data.message…)
  // بنرجّع { text, headline, desc } وأي حاجة مش موجودة = null (مش اسم الإعلان — اللي بيقرر ده مكان العرض)
  function firstText(list) {
    for (var i = 0; list && i < list.length; i++) {
      var s = list[i] && typeof list[i].text === 'string' ? list[i].text.trim() : '';
      if (s) return s;
    }
    return null;
  }
  function nz(v) { return typeof v === 'string' && v.trim() ? v.trim() : null; }
  function creativeText(creative) {
    creative = creative || {};
    var spec = creative.object_story_spec || {}, feed = creative.asset_feed_spec || {};
    var L = spec.link_data || {}, V = spec.video_data || {}, T = spec.template_data || {};
    return {
      text: nz(creative.body) || nz(L.message) || nz(V.message) || nz(T.message) || firstText(feed.bodies),
      headline: nz(creative.title) || nz(L.name) || nz(V.title) || nz(T.name) || firstText(feed.titles),
      desc: nz(L.description) || nz(V.link_description) || nz(T.description) || firstText(feed.descriptions)
    };
  }

  function destinationInfo(creative) {
    try {
      var spec = creative.object_story_spec || {}, feed = creative.asset_feed_spec || {};
      var link = null, ctaType = null;
      if (spec.link_data) {
        link = spec.link_data.link || (spec.link_data.call_to_action && spec.link_data.call_to_action.value && spec.link_data.call_to_action.value.link);
        ctaType = spec.link_data.call_to_action && spec.link_data.call_to_action.type;
      }
      // إعلانات الفيديو بتحط وجهتها جوه video_data مش link_data — نفس المعلومة، مكان مختلف
      if (!link && spec.video_data && spec.video_data.call_to_action) {
        link = spec.video_data.call_to_action.value && spec.video_data.call_to_action.value.link;
        ctaType = spec.video_data.call_to_action.type;
      }
      // إعلان الكتالوج (template_data)، والإعلان بأكتر من نسخة لكل مكان ظهور (asset_feed_spec — Advantage+) — حساب حقيقي
      // ١٠ أكتوبر ٢٠٢٦: إعلانات الفيديو والكتالوج كانت «الوجهة —» لأن رابطها في المكانين دول بس
      if (!link && spec.template_data) {
        link = spec.template_data.link || null;
        ctaType = spec.template_data.call_to_action && spec.template_data.call_to_action.type;
      }
      if (!link && feed.link_urls && feed.link_urls[0]) {
        link = feed.link_urls[0].website_url || null;
        ctaType = ctaType || (feed.call_to_action_types && feed.call_to_action_types[0]) || null;
      }
      if (!link) return { url: '—', kind: null };
      if (/whatsapp/i.test(link) || (ctaType && /WHATSAPP/i.test(ctaType))) return { url: link, kind: 'whatsapp' };
      if (ctaType && /MESSAGE|MESSENGER/i.test(ctaType)) return { url: link, kind: 'messenger' };
      return { url: link, kind: 'website' };
    } catch (e) { return { url: '—', kind: null }; }
  }

  // حالات Meta اللي معناها إن المنصة نفسها عندها ملاحظة على الإعلان
  var META_REVIEW_STATUS = { DISAPPROVED: 'disapproved', WITH_ISSUES: 'limited' };

  // ---------- صور إعلانات Meta بجودتها الأصلية ----------
  // thumbnail_url الافتراضي صورة مصغّرة ٦٤×٦٤ بتبان مشوشة لما تتكبّر. بدل ما نعتمد عليها بنسحب ملف الصورة نفسه
  // (زي ما بنعمل مع الفيديو)، بالترتيب ده:
  //   1) image_hash → مكتبة صور الحساب (/act_x/adimages) — الملف الأصلي اللي اترفع بالظبط، وكفاية صلاحية ads_read
  //   2) إعلان مبني على بوست موجود → full_picture بتاع البوست (محتاج صلاحية على الصفحة، ولو فشل بنكمّل)
  //   3) احتياطي: image_url / صورة الرابط / غلاف الفيديو / صورة مصغّرة بحجم ١٠٨٠
  // الحقول دي بنطلبها على مراحل: لو Meta رفضت حقل منها، بنرجع لطلب أبسط بدل ما الإعلانات كلها متحمّلش
  // المجموعة والحملة بحالتهم ومواعيدهم متسحبين مع كل إعلان — أدق من الخريطة المنفصلة لوحدها،
  // والخريطة بتفضل احتياطي لو الحقول دي اترفضت
  // issues_info = سبب عدم الظهور بكلام Meta نفسها (ميزانية خلصت، مشكلة دفع، تحت المراجعة...)
  var META_ISSUES = 'issues_info{error_code,error_summary,error_message,level}';
  var META_AD_FIELDS = 'id,name,effective_status,created_time,updated_time,' + META_ISSUES + ',' +
    'adset{id,name,optimization_goal,effective_status,start_time,end_time,lifetime_budget,budget_remaining,' + META_ISSUES + '},' +
    // daily_budget / lifetime_budget على الحملة = ميزانية على مستوى الحملة (Advantage+ campaign budget): Meta مبتسمحش بإشعار مبني
    // على التكلفة لإعلان أو مجموعة جوّاها (مركز المساعدة ٥١١١٠٧٢٣٣٤٢٠٥٢٨ — المرحلة ٥ ق٢)، فحكم التكلفة هناك مبيبقاش «عاجل»
    'campaign{id,name,effective_status,start_time,stop_time,daily_budget,lifetime_budget,' + META_ISSUES + '},';
  var META_AD_FIELDS_BASIC = 'id,name,effective_status,created_time,updated_time,adset{id,name,optimization_goal},campaign{id,name},';
  // bodies/titles/descriptions في asset_feed_spec (حساب حقيقي ٢ نوفمبر ٢٠٢٦): الإعلان المبني على منشور موجود
  // (object_type = SHARE) بيرجّع body وtitle فاضيين، والنص الحقيقي جوه asset_feed_spec. مكناش بنطلبهم خالص، فالكابشن كان
  // بيقع على اسم الإعلان في ٢٥ إعلان من ١٠١ — ٢٢ منهم نصهم موجود هنا
  var META_CREATIVE_FULL = '{title,body,image_url,image_hash,thumbnail_url,video_id,effective_object_story_id,effective_instagram_media_id,product_set_id,' +
    'asset_feed_spec{images{hash,url},videos{video_id,thumbnail_url},link_urls{website_url},call_to_action_types,bodies{text},titles{text},descriptions{text}},' +
    'object_story_spec{instagram_user_id,link_data{message,name,description,link,picture,image_hash,call_to_action,child_attachments{image_hash,picture}},video_data{message,title,link_description,video_id,call_to_action,image_url,image_hash},template_data{message,name,description,link,call_to_action}}}';
  var META_CREATIVE_BASIC = '{title,body,image_url,thumbnail_url,video_id,' +
    'object_story_spec{link_data{link,picture,call_to_action},video_data{video_id,call_to_action,image_url}}}';
  var META_AD_FIELD_ATTEMPTS = [
    META_AD_FIELDS + 'creative.thumbnail_width(1080).thumbnail_height(1080)' + META_CREATIVE_FULL,
    META_AD_FIELDS + 'creative' + META_CREATIVE_FULL,
    META_AD_FIELDS_BASIC + 'creative' + META_CREATIVE_BASIC
  ];
  // طلب الإعلانات بالحقول الكاملة، ولو اترفض بنرجع لحقول أبسط. extra = باراميترات زيادة (زي فلتر الحالة)
  function fetchAdsWithFields(accountId, extra, cap, onDone) {
    (function tryNext(i) {
      var params = { fields: META_AD_FIELD_ATTEMPTS[i], limit: 100 };
      for (var k in extra) params[k] = extra[k];
      fetchAllPages('/' + accountId + '/ads', params, cap, function (err, adsData, truncated) {
        if (err && i < META_AD_FIELD_ATTEMPTS.length - 1) { tryNext(i + 1); return; }
        onDone(err, adsData, truncated, META_AD_FIELD_ATTEMPTS[i]);
      });
    })(0);
  }
  // نفس الطلب بس كـ Promise: { err, data, truncated, fields }
  function adsPromise(accountId, extra, cap) {
    return new Promise(function (resolve) {
      fetchAdsWithFields(accountId, extra, cap, function (err, data, truncated, fields) {
        resolve({ err: err, data: data || [], truncated: !!truncated, fields: fields });
      });
    });
  }

  // رقم الفيديو: في الإعلان العادي creative.video_id، وفي الإعلانات الديناميكية وAdvantage+ جوه
  // asset_feed_spec.videos أو video_data — قبل كده الإعلانات دي كانت بتتحسب «صورة» ومعاينتها متظهرش
  function metaVideoId(creative) {
    creative = creative || {};
    var spec = creative.object_story_spec || {};
    var feedVideo = creative.asset_feed_spec && creative.asset_feed_spec.videos && creative.asset_feed_spec.videos[0];
    return creative.video_id || (spec.video_data && spec.video_data.video_id) || (feedVideo && feedVideo.video_id) || null;
  }

  // الـ hash بتاع الصورة الرئيسية للإعلان (أو أول كارت في الإعلان الدوّار)
  function metaImageHash(creative) {
    var spec = creative.object_story_spec || {};
    var link = spec.link_data || {};
    var firstChild = link.child_attachments && link.child_attachments[0];
    var feedImage = creative.asset_feed_spec && creative.asset_feed_spec.images && creative.asset_feed_spec.images[0];
    return creative.image_hash || link.image_hash || (firstChild && firstChild.image_hash) ||
      (spec.video_data && spec.video_data.image_hash) || (feedImage && feedImage.hash) || null;
  }

  // بتجيب روابط الصور الأصلية لكل الإعلانات دفعة واحدة، وبتحطها في ad._fullImage.
  // أي فشل هنا مش بيوقف التحميل — الإعلان بيرجع للصورة الاحتياطية
  function resolveMetaImages(accountId, ads, onDone) {
    // نفس الإعلان في تحميل تاني (تبديل الفترة): صورته اتطلبت خلاص
    ads = ads.filter(function (ad) { var seen = ad._imgAsked; ad._imgAsked = true; return !seen; });
    var byHash = {}, byStory = {};
    ads.forEach(function (ad) {
      var creative = ad.creative || {};
      if (metaVideoId(creative)) return; // الفيديو ليه غلاف ومعاينة خاصة بيه
      var hash = metaImageHash(creative);
      if (hash) { (byHash[hash] = byHash[hash] || []).push(ad); return; }
      if (creative.effective_object_story_id) (byStory[creative.effective_object_story_id] = byStory[creative.effective_object_story_id] || []).push(ad);
    });
    var chunks = function (arr, n) { var out = []; for (var i = 0; i < arr.length; i += n) out.push(arr.slice(i, i + n)); return out; };
    var jobs = [];
    chunks(Object.keys(byHash), 50).forEach(function (hashes) {
      jobs.push(function (next) {
        metaApi('/' + accountId + '/adimages', { hashes: JSON.stringify(hashes), fields: 'hash,url,width,height', limit: 50 }, function (resp) {
          ((resp && resp.data) || []).forEach(function (img) {
            if (img && img.url && byHash[img.hash]) byHash[img.hash].forEach(function (ad) { ad._fullImage = img.url; });
          });
          next();
        });
      });
    });
    // صور المنشورات الأصلية (إعلان مبني على منشور موجود) — بطلب مجمّع (?ids= اتلغى من v26.0)
    var storyIds = Object.keys(byStory);
    if (storyIds.length) {
      jobs.push(function (next) {
        graphBatch(storyIds, 'full_picture', function (posts) {
          posts.forEach(function (post) {
            if (post.full_picture && byStory[post.id]) byStory[post.id].forEach(function (ad) { ad._fullImage = post.full_picture; });
          });
          next();
        });
      });
    }
    (function run(i) { if (i >= jobs.length) { onDone(); return; } jobs[i](function () { run(i + 1); }); })(0);
  }

  // أوضح صورة متاحة: الملف الأصلي ← الصورة الأصلية ← صورة الرابط ← غلاف الفيديو ← الصورة المصغّرة (١٠٨٠ لو اتطلبت).
  // الصور المصغّرة الصغيرة (أقل من ٤٠٠ — مقاسها في stp: «s160x160» أو «p64x64») بتتأجل لآخر حاجة: حساب حقيقي ١٠ أكتوبر ٢٠٢٦،
  // ١١ إعلان فيديو كان غلافه ١٦٠×١٦٠ مشوّش من asset_feed_spec ونسخة ١٠٨٠ متاحة في thumbnail_url
  function smallThumb(u) {
    var stp = /[?&]stp=([^&]+)/.exec(u || ''), size = stp ? stp[1] : '';
    // قيمة مش متشفّرة صح («%» لوحدها) كانت بترمي خطأ يوقّع تحميل الحساب كله بسبب رابط صورة واحد — بتتقرا زي ما هي
    try { size = decodeURIComponent(size); } catch (e) { /* زي ما هي */ }
    var m = /[ps](\d{2,4})x(\d{2,4})/.exec(size);
    return !!m && Math.max(+m[1], +m[2]) < 400;
  }
  function metaImageUrl(ad) {
    var creative = ad.creative || {};
    var spec = creative.object_story_spec || {};
    var link = spec.link_data || {};
    var firstChild = link.child_attachments && link.child_attachments[0];
    var feedImage = creative.asset_feed_spec && creative.asset_feed_spec.images && creative.asset_feed_spec.images[0];
    var feedVideo = creative.asset_feed_spec && creative.asset_feed_spec.videos && creative.asset_feed_spec.videos[0];
    var list = [ad._fullImage, creative.image_url, link.picture, firstChild && firstChild.picture, feedImage && feedImage.url,
      spec.video_data && spec.video_data.image_url, feedVideo && feedVideo.thumbnail_url, creative.thumbnail_url].filter(Boolean);
    return list.filter(function (u) { return !smallThumb(u); })[0] || list[0] || null;
  }

  // periodRow = صفوف الفترة يوم بيوم (قائمة) أو صف مجموعها (لو صفوف الأيام اتقطعت)، وpr = مدى الفترة
  function transformRealAd(ad, insightRows, adsetStatusMap, days, reachRow, currency, acct, periodRow, pr) {
    var delivery = metaDelivery(ad, adsetStatusMap, acct);
    var creative = ad.creative || {};
    var imageUrl = metaImageUrl(ad);
    var videoId = metaVideoId(creative);
    var format = videoId ? 'video' : (imageUrl ? 'image' : 'text');
    var goal = (ad.adset && ad.adset.optimization_goal) || null;
    var byDate = {};
    (insightRows || []).forEach(function (r) { byDate[r.date_start] = r; });

    var daily = [], dailySales = [], dailyResultsArr = [];
    // لو هدف الإعلان معروف، نوع النتيجة معروف حتى لو الإعلان مصرفش ولا يوم
    var goalAction = GOAL_TO_ACTION[goal] && GOAL_TO_ACTION[goal][0];
    var totalResultsVal = 0, resultKey = goalAction ? goalAction.key : null, resultType = goalAction ? goalAction.type : null, matchedGoal = !!goalAction;
    // لو Meta رجّعت رقم النتائج بتاعها لأي يوم، بنعتمده في كل الأيام (اليوم اللي مفيهوش = صفر) —
    // من غير ما نخلط بينه وبين طريقتنا، عشان نوع النتيجة ميتغيّرش من يوم ليوم
    var firstMeta = null;
    (insightRows || []).some(function (r) { firstMeta = metaResults(r); return !!firstMeta; });
    if (firstMeta) { resultKey = firstMeta.key; resultType = firstMeta.type; matchedGoal = true; }
    var resultOfRow = function (row) {
      if (!firstMeta) return resultForGoal(row.actions, goal);
      var m = metaResults(row);
      return m || { value: 0, platform: 0, key: firstMeta.key, type: firstMeta.type, matchedGoal: true };
    };
    // رقم المنصة للأسبوع (للمقارنة في التفاصيل والتنبيهات بس — كل الحسابات على «الأقرب للمتجر»)
    var platResults = 0, platSales = 0, compared = false;
    // الإجماليات (الإنفاق والنتائج والمبيعات ورقم المنصة) = الأيام المكتملة بس، والنهارده (آخر خانة) في الجدول لوحده.
    // قبل كده كانت شاملة النهارده وهي مكتوب عليها «آخر ٧ أيام»: حساب حقيقي ١١ أكتوبر — «١٬٠١٨ ر.س خلال آخر ٧ أيام»
    // في التنبيه و«إجمالي ٧ أيام ١٬٠٠٢» في الجدول تحته لنفس الإعلان، وتلات أرقام عائد مختلفة في نفس الشاشة
    var lastIdx = days.length - 1;
    days.forEach(function (day, di) {
      var full = di < lastIdx;
      var row = byDate[day.key];
      var spendVal = row ? r2(num(row.spend)) : 0;
      daily.push(spendVal);
      if (row) {
        if (rowHasWindows(row)) compared = true;
        var found = resultOfRow(row);
        if (found) {
          if (full) { totalResultsVal += found.value; platResults += found.platform || 0; }
          resultKey = found.key; resultType = found.type; matchedGoal = found.matchedGoal;
          dailyResultsArr.push(Math.round(found.value));
        } else { dailyResultsArr.push(0); }
        var salesVal = resultType ? valueForType(row.action_values, resultType) : null;
        dailySales.push(salesVal != null ? r2(salesVal) : 0);
        if (full) platSales += (resultType ? valueForType(row.action_values, resultType, true) : 0) || 0;
      } else {
        dailyResultsArr.push(0); dailySales.push(0);
      }
    });
    var dailyDates = days.map(function (d) { return d.key; });
    var spend = r2(daily.slice(0, lastIdx).reduce(function (a, b) { return a + b; }, 0));
    // تحقق أخير: لو الإعلان صرف النهارده فهو بيظهر فعلاً، مهما كانت الملاحظة اللي رجعت من المنصة —
    // الصرف دليل عملي أقوى من أي وصف. الملاحظة بتفضل ظاهرة في التفاصيل
    var ISSUE_LEVELS = { issue: 1, 'ad-issue': 1, 'adset-issue': 1, 'campaign-issue': 1, budget: 1 };
    if (!delivery.active && ISSUE_LEVELS[delivery.level] && daily[daily.length - 1] > 0) {
      delivery = { active: true, level: null, reason: delivery.reason, partial: delivery.partial };
    }
    // مصدر واحد بس لقيمة المبيعات: مجموع نفس الأرقام اليومية الظاهرة في الجدول تحت —
    // عشان أي رقم إجمالي معروض يطابق دايماً تفصيله اليومي، من غير أي مصدر ثانٍ يختلف معاه
    var totalSales = dailySales.slice(0, lastIdx).reduce(function (a, b) { return a + b; }, 0);
    var results = (goal || firstMeta) ? Math.round(totalResultsVal) : (totalResultsVal > 0 ? Math.round(totalResultsVal) : null);
    var cpr = (results && spend > 0) ? (spend / results) : null;
    var roas = (totalSales > 0 && spend > 0) ? (totalSales / spend) : null;

    // أرقام الفترة المختارة يوم بيوم (pd) — نفس منطق النتيجة (حسب هدف الإعلان) على كل يوم، والمجموع منها
    var periodData = null, pd = null;
    if (Array.isArray(periodRow) && pr) {
      var dp = metaDaysPeriod(periodRow, pr, { first: firstMeta, goal: goal, key: resultKey, type: resultType });
      periodData = dp.period; pd = dp.pd; resultKey = dp.key; resultType = dp.type;
    } else if (periodRow) {
      var rp = metaRowPeriod(periodRow, { first: firstMeta, goal: goal, key: resultKey, type: resultType });
      periodData = rp.period; resultKey = rp.key; resultType = rp.type;
    }

    var dest = destinationInfo(creative);
    var txt = creativeText(creative);
    // الإعلان المبني على منشور موجود ومالوش نص ولا وجهة عندنا: نصه ورابطه جوه المنشور نفسه، وقراءة المنشور
    // محتاجة صلاحية على الصفحة (ads_read لوحدها بترجّع «Missing permissions» — حساب حقيقي ٢ نوفمبر ٢٠٢٦).
    // بنعلّمه عشان الواجهة تقول السبب بدل ما تسيب الخانة فاضية من غير كلام
    var fromPost = !!creative.effective_object_story_id && !creative.object_story_spec;

    return {
      id: ad.id,
      platform: 'Meta',
      currency: currency || null,
      reviewStatus: META_REVIEW_STATUS[ad.effective_status] || null,
      frequency: reachRow && isFinite(parseFloat(reachRow.frequency)) ? parseFloat(reachRow.frequency) : null,
      frequencyLife: lifeFreq[ad.id] != null ? lifeFreq[ad.id] : null,
      frequency30: freq30[ad.id] != null ? freq30[ad.id] : null,
      reach: reachRow && isFinite(parseInt(reachRow.reach, 10)) ? parseInt(reachRow.reach, 10) : null,
      placement: (ad.campaign && ad.campaign.name) || (ad.adset && ad.adset.name) || '—',
      campaignId: (ad.campaign && ad.campaign.id) || null,
      adsetId: (ad.adset && ad.adset.id) || null,
      // Meta بتوثّق إن إضافة إعلان للمجموعة «تعديل جوهري» بيرجّعها لمرحلة التعلّم (مركز المساعدة: significant edits) —
      // alerts.js بيكتب السبب بالنص ده. سناب شات ملهاش مقالة رسمية قرأناها، فسببها «تقاسم الميزانية» بس (ق٦)
      setLearns: true,
      edits: adEditsById[ad.id] || null,
      campaignName: (ad.campaign && ad.campaign.name) || null,
      // ميزانية على مستوى الحملة (META_AD_FIELDS) — alerts.js: حكم التكلفة جوّاها مبيوصلش «عاجل»
      campaignBudget: !!(ad.campaign && (Number(ad.campaign.daily_budget) > 0 || Number(ad.campaign.lifetime_budget) > 0)),
      adsetName: (ad.adset && ad.adset.name) || null,
      nativeId: ad.id,
      format: format,
      duration: format === 'video' ? '' : undefined,
      videoId: videoId,
      // المعاينة (ui.js showMedia): الإعلان ليه حساب إنستغرام = معاينة إنستغرام الأول (معاينة فيسبوك بتقول «No permission to
      // access this profile» لو صفحة فيسبوك مقيّدة — حساب حقيقي ١٠ أكتوبر ٢٠٢٦)، وإعلان الكتالوج بيتعرض بمعاينة Meta
      // (المنتجات نفسها) بدل صورة واحدة
      igPreview: !!((creative.object_story_spec && creative.object_story_spec.instagram_user_id) || creative.effective_instagram_media_id),
      catalog: !!(creative.product_set_id || (creative.object_story_spec && creative.object_story_spec.template_data)),
      productSetId: creative.product_set_id || null,
      thumbUrl: imageUrl,
      headline: txt.headline || ad.name,
      desc: txt.text || txt.desc || '',
      offer: ad.name,
      // الكابشن = نص الإعلان نفسه. مبقاش بيقع على اسم الإعلان لما ميلاقيش: null معناها «مفيش نص وصلنا»،
      // والواجهة بتفرّق بين ده وبين إعلان نصه جوه منشور مش ليه صلاحية عندنا (fromPost)
      caption: txt.text || txt.headline || null,
      textFromPost: fromPost,
      landing: dest.url,
      landingKind: dest.kind,
      daysAgo: daysBetween(ad.created_time),
      updatedDaysAgo: daysBetween(ad.updated_time),
      daily: daily,
      dailySales: dailySales,
      dailyResults: dailyResultsArr,
      dailyDates: dailyDates,
      spend: spend,
      results: results,
      resultKey: resultKey,
      resultMatchedGoal: matchedGoal,
      cpr: cpr,
      roas: roas, sales: r2(totalSales),
      themeClass: 'pv-t' + (hashCode(ad.id) % 4),
      active: delivery.active,
      pausedLevel: delivery.level,
      deliveryReason: delivery.reason || null,
      // حالة المجموعة الإعلانية مش مقروءة من المنصة (المرحلة ٥ ق٧) — alerts.js بيزوّد جملة في تنبيهات التوصيل
      statusPartial: !!delivery.partial,
      platformStatus: ad.effective_status || null,
      period: periodData,
      // أيام الفترة المختارة لكل إعلان (dates/spend/results/sales) — تقييم الفترة في ui.js runAnalysis، و null = مفيش (المجموع بس)
      pd: pd,
      // رقم المنصة للأسبوع، جنب «الأقرب للمتجر» (results وdailySales). null = Meta مرجّعتش نوافذ، فمفيش مقارنة
      plat: compared ? { results: results == null ? null : Math.round(platResults), sales: r2(platSales) } : null,
      // أساس حساب النتيجة (رقم Meta في الأسبوع، وهدف المجموعة، ونوع النتيجة) — فترة المقارنة بتتحسب بيه (metaCmpPeriod)
      metaCtx: { first: firstMeta, goal: goal, key: resultKey, type: resultType },
      fail: false
    };
  }
  // أرقام فترة لإعلان من صف واحد للفترة كلها — نفس القاعدة: رقم Meta لو موجود في الفترة أو في الأسبوع، وإلا طريقتنا. ctx = { first (رقم Meta
  // في الأسبوع)، goal، key، type } بتاعة الإعلان. بيرجّع { period, key, type } — النوع ممكن يتحدد من الفترة نفسها لو الأسبوع مفيهوش رقم Meta.
  // نفس الدالة لمجموع الفترة (قبل ما أيامها توصل) ولفترة المقارنة (metaCmpPeriod)
  function metaRowPeriod(row, ctx) {
    var firstMeta = ctx.first, goal = ctx.goal, resultKey = ctx.key, resultType = ctx.type;
    var pMeta = metaResults(row);
    var pFound = pMeta || (firstMeta ? { value: 0, platform: 0, key: firstMeta.key, type: firstMeta.type } : resultForGoal(row.actions, goal));
    var pType = (pFound && pFound.type) || resultType;
    var pResults = pFound ? Math.round(pFound.value) : (goal ? 0 : null);
    if (pMeta && !firstMeta) { resultKey = pMeta.key; resultType = pMeta.type; }
    var pSales = pType ? valueForType(row.action_values, pType) : null;
    var period = buildPeriod(num(row.spend), pResults, pSales || 0);
    if (rowHasWindows(row)) {
      period.plat = { results: pFound ? Math.round(pFound.platform || 0) : pResults, sales: r2((pType ? valueForType(row.action_values, pType, true) : 0) || 0) };
    }
    return { period: period, key: resultKey, type: resultType };
  }
  // أرقام فترة لإعلان من صفوفه اليومية (صف لكل يوم) — نفس منطق النتيجة (حسب هدف الإعلان) على كل يوم، والمجموع منها. ctx زي metaRowPeriod،
  // وبيرجّع كمان أيام الفترة (pd). نفس الدالة لأيام الفترة ولفترة مقارنة جوه نافذة الأسبوع (metaCmpPeriod)
  function metaDaysPeriod(rows, pr, ctx) {
    var firstMeta = ctx.first, goal = ctx.goal, resultKey = ctx.key, resultType = ctx.type;
    var pByDate = {}, pFirst = null;
    rows.forEach(function (r) { pByDate[r.date_start] = r; });
    rows.some(function (r) { pFirst = metaResults(r); return !!pFirst; });
    if (pFirst && !firstMeta) { resultKey = pFirst.key; resultType = pFirst.type; }
    var pKey = firstMeta || pFirst;
    var pResOf = function (row) {
      if (!pKey) return resultForGoal(row.actions, goal);
      return metaResults(row) || { value: 0, platform: 0, key: pKey.key, type: pKey.type };
    };
    var pd = { dates: [], spend: [], results: [], sales: [] };
    var pRes = 0, pSpend = 0, pSalesSum = 0, pPlatR = 0, pPlatS = 0, pWin = false, anyRes = false;
    for (var k = pr.since; k <= pr.until; k = shiftKey(k, 1)) {
      var row = pByDate[k], sp = row ? r2(num(row.spend)) : 0, found = row ? pResOf(row) : null;
      var type = (found && found.type) || resultType, sv = row && type ? valueForType(row.action_values, type) : null;
      if (found) { anyRes = true; pRes += found.value; pPlatR += found.platform || 0; }
      if (row && rowHasWindows(row)) { pWin = true; pPlatS += (type ? valueForType(row.action_values, type, true) : 0) || 0; }
      pd.dates.push(k); pd.spend.push(sp); pd.results.push(found ? Math.round(found.value) : 0); pd.sales.push(sv != null ? r2(sv) : 0);
      pSpend += sp; pSalesSum += sv || 0;
    }
    var period = buildPeriod(r2(pSpend), anyRes || goal || firstMeta ? Math.round(pRes) : null, r2(pSalesSum));
    if (pWin) period.plat = { results: Math.round(pPlatR), sales: r2(pPlatS) };
    return { period: period, pd: pd, key: resultKey, type: resultType };
  }
  // فترة المقارنة لإعلان (core.js cmpOf) بأساس الكارت نفسه: من أيامه لو المدى جوه نافذة الأسبوع (rows = قائمة)، وإلا من صفه للمدى كله.
  // مفيش صفوف = مصرفش فيه (صفر). نوع نتيجة تاني في فترة المقارنة (هدف المجموعة اتغيّر بينهم) = العدد مش قابل للمقارنة، فالإنفاق بس
  function metaCmpPeriod(rows, c, w) {
    if (!c.metaCtx) return false;
    var rp = Array.isArray(rows) ? metaDaysPeriod(rows, w, c.metaCtx) : metaRowPeriod(rows || {}, c.metaCtx);
    if (rp.key !== c.resultKey) return { spend: rp.period.spend, results: null, sales: 0, cpr: null, roas: null, otherType: true };
    return rp.period;
  }
  // صفوف فترة المقارنة كلها بحملة ومجموعة كل إعلان (core.js cmpDone all): اللي صرف وقتها ومش كارت دلوقتي بيدخل في مجموع حملته (ui.js
  // groupCmp). نوع النتيجة من رقم Meta نفسه في الصف (عمود Results)، ومن غيره الإنفاق والمبيعات بس
  function metaCmpAll(rows) {
    return (rows || []).filter(function (row) { return row && row.ad_id; }).map(function (row) {
      var first = metaResults(row), rp = metaRowPeriod(row, { first: first, goal: null, key: first ? first.key : null, type: first ? first.type : null });
      return { id: String(row.ad_id), campaignId: row.campaign_id ? String(row.campaign_id) : null, campaignName: null,
        adsetId: row.adset_id ? String(row.adset_id) : null, adsetName: null, resultKey: rp.key, p: rp.period };
    });
  }

  // ---------- حالة التشغيل الفعلية لإعلان Meta ----------
  // القاعدة: منستنتجش الحالة بنفسنا. Meta نفسها بتحسب effective_status للإعلان وهي شايفة حالة
  // المجموعة والحملة، وبترجّع في issues_info السبب اللي مانع الظهور (ميزانية خلصت، مشكلة دفع،
  // جدول انتهى، مراجعة...). إحنا بنترجم كلامها بس، وبنسيب سبب المنصة كما هو عشان تقدر تراجعه.
  var META_STATUS_LEVEL = {
    ACTIVE: null, WITH_ISSUES: null, PREAPPROVED: null,          // دي حالات بتظهر فيها الإعلانات
    PAUSED: 'ad', ARCHIVED: 'ad', DELETED: 'ad',
    ADSET_PAUSED: 'adset', CAMPAIGN_PAUSED: 'campaign',
    DISAPPROVED: 'rejected', PENDING_REVIEW: 'pending', IN_PROCESS: 'pending',
    PENDING_BILLING_INFO: 'account'
  };
  // بيانات المستوى اللي جات منه المشكلة في issues_info
  var META_ISSUE_LEVEL = { AD: 'ad-issue', ADSET: 'adset-issue', CAMPAIGN: 'campaign-issue', ACCOUNT: 'account' };
  function firstIssue(entity) {
    var list = entity && entity.issues_info;
    return (list && list.length) ? list[0] : null;
  }
  function issueText(issue) {
    return (issue && (issue.error_summary || issue.error_message)) || '';
  }
  // الحالات اللي معناها إن الحساب نفسه واقف تماماً (مش مجرد ملاحظة)
  var META_ACCOUNT_BLOCKING = { 2: true, 100: true, 101: true };

  function metaDelivery(ad, adsetStatusMap, acct) {
    var adset = ad.adset || {}, campaign = ad.campaign || {};
    var st = (adset.id && adsetStatusMap && adsetStatusMap[adset.id]) || {};
    var now = Date.now();
    var time = function (s) { var t = s ? Date.parse(s) : NaN; return isNaN(t) ? null : t; };
    var off = function (level, reason) { return { active: false, level: level, reason: reason || null }; };
    var status = ad.effective_status;

    // 1) حالة Meta للإعلان — دي بتشمل أصلاً إيقاف الحملة أو المجموعة
    var mapped = META_STATUS_LEVEL[status];
    if (mapped) return off(mapped);

    // 2) الإعلان حالته "شغّال" عند Meta — نشوف هل هي نفسها بتقول فيه حاجة مانعة الظهور
    var issue = firstIssue(ad) || firstIssue(adset) || firstIssue(campaign);
    if (issue) {
      var level = META_ISSUE_LEVEL[issue.level] || 'issue';
      return off(level, issueText(issue));
    }

    // 3) إيقاف يدوي واضح على المجموعة أو الحملة (احتياطي لو حالة الإعلان جات ناقصة)
    var hardPaused = { PAUSED: true, ARCHIVED: true, DELETED: true };
    if (hardPaused[campaign.effective_status || st.campaignStatus]) return off('campaign');
    if (hardPaused[adset.effective_status || st.adsetStatus]) return off('adset');

    // 4) الجدول الزمني — Meta بتسيب الحالة "نشطة" حتى بعد ما المدة تخلص
    var campStop = time(campaign.stop_time || st.campaignStop), adsetEnd = time(adset.end_time || st.adsetEnd);
    if ((campStop && campStop < now) || (adsetEnd && adsetEnd < now)) return off('ended');
    var campStart = time(campaign.start_time || st.campaignStart), adsetStart = time(adset.start_time || st.adsetStart);
    if ((campStart && campStart > now) || (adsetStart && adsetStart > now)) return off('scheduled');

    // 5) ميزانية المجموعة مدى الحياة خلصت
    var lifetime = Number(adset.lifetime_budget || st.adsetLifetime || 0);
    var remaining = adset.budget_remaining != null ? Number(adset.budget_remaining) : (st.adsetRemaining != null ? Number(st.adsetRemaining) : null);
    if (lifetime > 0 && remaining === 0) return off('budget');

    // 6) الحساب نفسه واقف تماماً (مشاكل الدفع الأخف بتظهر كتنبيه على مستوى الحساب، مش كإيقاف لكل إعلان)
    if (acct && acct.accountStatus != null && META_ACCOUNT_BLOCKING[Number(acct.accountStatus)]) return off('account');

    // المرحلة ٥ ق٧: مصدرا حالة المجموعة الإعلانية — الحقول المتداخلة جوه طلب الإعلانات، والاستعلام المستقل للمجموعات.
    // لو الاتنين رجعوا فاضيين، إيقاف المجموعة نفسه مش بيفوتنا (Meta بتحسبه جوه حالة الإعلان: ADSET_PAUSED)، إنما
    // «انتهت مدتها» و«خلصت ميزانيتها» وملاحظات المنصة (issues_info) بتبقى مش مقروءة — فتنبيهات التوصيل بتقول كده بدل
    // ما تخلّي الحكم كأن المشكلة في الإعلان نفسه
    return { active: true, level: null, reason: null, partial: !(adset.effective_status || st.adsetStatus) };
  }

  // ---------- ملخص المتجر: أرقام الحساب يوم بيوم + تقسيماته (قراءة بس) ----------
  // طلب يومي واحد (كل الفترات اللي المحرك محتاجها) + ١١ تقسيم × ٣ فترات، ٦ طلبات في نفس الوقت —
  // اتقاس على حساب حقيقي: ~٩ ثواني. أي تقسيم طلبه فشل أو اتقطع بيتشال كله (أحسن من نص صورة)،
  // والمحرك بيشتغل بالباقي. المنطق نفسه كله في js/diagnosis.js
  // هدف كل حملة (js/diagnosis.js بيحكم بالطلبات على sales وtraffic بس): الهدف من objective الحملة،
  // و optimization_goal بتاع المجموعة الإعلانية بيغلبه لو واضح إنه مش طلبات من الموقع
  // (حملة «مبيعات» بتتحسّن على المحادثات = الطلب بيتم في الواتساب ومش بيتسجل هنا)
  var META_GOAL_BY_OBJECTIVE = {
    OUTCOME_AWARENESS: 'awareness', BRAND_AWARENESS: 'awareness', REACH: 'awareness', VIDEO_VIEWS: 'awareness', LOCAL_AWARENESS: 'awareness', STORE_VISITS: 'awareness',
    OUTCOME_ENGAGEMENT: 'engagement', POST_ENGAGEMENT: 'engagement', PAGE_LIKES: 'engagement', EVENT_RESPONSES: 'engagement', OFFER_CLAIMS: 'engagement',
    MESSAGES: 'messages', OUTCOME_LEADS: 'leads', LEAD_GENERATION: 'leads',
    OUTCOME_APP_PROMOTION: 'app', APP_INSTALLS: 'app', MOBILE_APP_INSTALLS: 'app', MOBILE_APP_ENGAGEMENT: 'app', CANVAS_APP_INSTALLS: 'app', CANVAS_APP_ENGAGEMENT: 'app',
    OUTCOME_TRAFFIC: 'traffic', LINK_CLICKS: 'traffic'
  };
  var META_GOAL_BY_OPT = {
    CONVERSATIONS: 'messages', REACH: 'awareness', IMPRESSIONS: 'awareness', AD_RECALL_LIFT: 'awareness', THRUPLAY: 'awareness', TWO_SECOND_CONTINUOUS_VIDEO_VIEWS: 'awareness',
    POST_ENGAGEMENT: 'engagement', PAGE_LIKES: 'engagement', EVENT_RESPONSES: 'engagement', LEAD_GENERATION: 'leads', QUALITY_LEAD: 'leads', QUALITY_CALL: 'leads', APP_INSTALLS: 'app'
  };
  function metaGoal(objective, optGoal) {
    return META_GOAL_BY_OPT[optGoal] || META_GOAL_BY_OBJECTIVE[objective] || 'sales';
  }
  // نفس التصنيف بالظبط كفلتر على التقسيمات (الدول، المواضع، الأعمار...): Meta بتشيل حملات الأهداف التانية
  // قبل ما ترجّع الأرقام — اتجرّب على حساب حقيقي، والقيم اللي مش موجودة في الحساب مش بتعمل خطأ
  var DX_JUDGED_FILTER = JSON.stringify([
    { field: 'campaign.objective', operator: 'NOT_IN', value: Object.keys(META_GOAL_BY_OBJECTIVE).filter(function (k) { return META_GOAL_BY_OBJECTIVE[k] !== 'traffic'; }) },
    { field: 'adset.optimization_goal', operator: 'NOT_IN', value: Object.keys(META_GOAL_BY_OPT) }
  ]);
  var DX_DIMS = [
    { id: 'campaign', p: { level: 'campaign' }, key: 'campaign_id', name: 'campaign_name', goal: true },
    { id: 'adset', p: { level: 'adset' }, key: 'adset_id', name: 'adset_name', goal: true },
    { id: 'ad', p: { level: 'ad' }, key: 'ad_id', name: 'ad_name', goal: true },
    { id: 'country', p: { breakdowns: 'country' }, key: 'country' },
    { id: 'region', p: { breakdowns: 'region' }, key: 'region' },
    { id: 'age', p: { breakdowns: 'age' }, key: 'age' },
    { id: 'gender', p: { breakdowns: 'gender' }, key: 'gender' },
    { id: 'publisher', p: { breakdowns: 'publisher_platform' }, key: 'publisher_platform' },
    { id: 'placement', p: { breakdowns: 'publisher_platform,platform_position' }, key: ['publisher_platform', 'platform_position'] },
    { id: 'device', p: { breakdowns: 'device_platform' }, key: 'device_platform' },
    { id: 'impDevice', p: { breakdowns: 'impression_device' }, key: 'impression_device' }
  ];
  var DX_FIELDS = 'spend,impressions,inline_link_clicks,actions,action_values';
  // الشراء بأنواعه: omni = كل القنوات (الموقع والتطبيق) وهو اللي بيعرضه Ads Manager؛ لو مش موجود بنرجع للبيكسل
  var DX_PUR = ['omni_purchase', 'purchase', 'offsite_conversion.fb_pixel_purchase'];
  var DX_ATC = ['omni_add_to_cart', 'add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart'];
  var DX_IC = ['omni_initiated_checkout', 'initiate_checkout', 'offsite_conversion.fb_pixel_initiate_checkout'];
  function dxFirst(arr, types) {
    for (var i = 0; i < types.length; i++) { var v = valueForType(arr, types[i]); if (v != null) return v; }
    return 0;
  }
  function dxBundle(row) {
    return { spend: num(row.spend), imp: num(row.impressions), clicks: num(row.inline_link_clicks),
      atc: dxFirst(row.actions, DX_ATC), ic: dxFirst(row.actions, DX_IC), pur: dxFirst(row.actions, DX_PUR), rev: dxFirst(row.action_values, DX_PUR),
      // رقم Meta نفسه (بالمشاهدة كمان) جنب «الأقرب للمتجر» — لسطر المقارنة تحت أرقام الملخص (ui.js platCompare). null = مفيش نوافذ
      ppur: rowHasWindows(row) ? dxFirstP(row.actions, DX_PUR) : null, prev: rowHasWindows(row) ? dxFirstP(row.action_values, DX_PUR) : null };
  }
  function dxFirstP(arr, types) {
    for (var i = 0; i < types.length; i++) { var v = valueForType(arr, types[i], true); if (v != null) return v; }
    return 0;
  }
  // opts = { unit, cmp } (وحدة المقارنة وفترة المقارنة المختارة — diagnosis.js windowsFor). المُشغّل القديم بيبعت true
  // (= الفترة السابقة مباشرةً) وده بقى نفس المعنى الافتراضي من ٣ نوفمبر ٢٠٢٦
  function metaDiagnosisInput(accountId, since, until, opts) {
    var o = opts && typeof opts === 'object' ? opts : {};
    var ws = DX.windows(since, until, { unit: o.unit, cmp: o.cmp }), spans = DX.spans(ws);
    var range = function (w) { return JSON.stringify({ since: w.since, until: w.until }); };
    // مستوى الإعلان متصفّي بحملات المدى زي الكروت (metaCampaignIds): كان ١٠ ثواني لكل نافذة والملخص مستنيه (٣ بعد التصفية). مستوى
    // المجموعة مكسبه بسيط (١٫٨ لـ١٫٤) فبيفضل زي ما هو
    var campsP = metaCampaignIds(accountId, spans[0].since, spans[spans.length - 1].until);
    var dailyP = Promise.all(spans.map(function (s) {
      return fbPagesPromise('/' + accountId + '/insights', { time_range: JSON.stringify(s), time_increment: 1, fields: 'date_start,' + DX_FIELDS, limit: 500 }, FULL_SCAN_CAP);
    })).then(function (list) {
      return list.filter(function (res) { return res.err; })[0] || { data: [].concat.apply([], list.map(function (res) { return res.data; })) };
    });
    var jobs = [];
    DX_DIMS.forEach(function (d) { [0, 1, 2].forEach(function (i) { jobs.push({ d: d, i: i }); }); });
    var results = {}, next = 0;
    var worker = function () {
      if (next >= jobs.length) return Promise.resolve();
      var job = jobs[next++], params = { time_range: range(ws[job.i]), fields: DX_FIELDS + (job.d.p.level ? ',' + job.d.key + ',' + job.d.name : '') + (job.d.goal ? ',objective,optimization_goal' : ''), limit: 500 };
      for (var k in job.d.p) params[k] = job.d.p[k];
      if (!job.d.goal) params.filtering = DX_JUDGED_FILTER;
      return (job.d.id === 'ad' ? campsP : Promise.resolve(null)).then(function (ids) {
        if (noCampaigns(ids)) return { data: [] };
        return fbPagesPromise('/' + accountId + '/insights', scopeToCampaigns(params, ids), FULL_SCAN_CAP).then(function (res) {
          return res.err && ids ? fbPagesPromise('/' + accountId + '/insights', params, FULL_SCAN_CAP) : res;
        });
      }).then(function (res) { results[job.d.id + ':' + job.i] = res; }).then(worker);
    };
    // ٣٣ طلب: ٦ مع بعض كانوا بياخدوا ١٦ ثانية والملخص هو أول صفحة. قياس حقيقي ٧ نوفمبر: ١٢ طلب مع بعض خلصوا في ٥ ثواني من غير أي خطأ
    var pool = [];
    for (var n = 0; n < 12; n++) pool.push(worker());
    return Promise.all([dailyP, Promise.all(pool)]).then(function (r) {
      var daily = r[0];
      if (daily.err) throw daily.err;
      var dims = [];
      DX_DIMS.forEach(function (d) {
        var segs = {}, broken = false;
        [0, 1, 2].forEach(function (i) {
          var res = results[d.id + ':' + i];
          if (!res || res.err || res.truncated) { broken = true; return; }
          res.data.forEach(function (row) {
            var key = Array.isArray(d.key) ? d.key.map(function (k) { return row[k]; }).join('|') : row[d.key];
            if (key == null) return;
            var s = segs[key] = segs[key] || { key: String(key), name: d.name ? (row[d.name] || null) : null, w: [null, null, null] };
            if (d.goal && !s.goal) s.goal = metaGoal(row.objective, row.optimization_goal);
            s.w[i] = dxBundle(row);
          });
        });
        // التقسيمات (غير الحملات والمجموعات والإعلانات) رجعت من غير حملات الأهداف التانية (DX_JUDGED_FILTER)
        if (!broken) dims.push({ id: d.id, scope: d.goal ? undefined : 'judged', segs: Object.keys(segs).map(function (k) { return segs[k]; }) });
      });
      return {
        since: since, until: until, unit: o.unit || null, cmp: o.cmp || null, today: o.today || null,
        daily: daily.data.map(function (row) { var b = dxBundle(row); b.date = row.date_start; return b; }),
        dims: dims
      };
    });
  }
  // ---------- سجل التعديلات وأرقام العناصر المعدَّلة (الملخص التلقائي بالبريد: DX.actionGroups / DX.evalActions) ----------
  // ads_read بتكفي. الصفحات بنفس شكل باقي الطلبات (cursors.after) — اتجرّب على حساب حقيقي: ٦٧٨ حدث في ٢١ يوم
  var META_ACTIVITY_FIELDS = 'event_type,event_time,object_id,object_name,object_type,extra_data,actor_name';
  function metaActivities(accountId, sinceKey) {
    // يوم زيادة قبل البداية عشان فرق التوقيت (الأوقات في السجل UTC) — التصنيف بيتم بتوقيت الحساب بعدها
    var since = Math.floor(Date.parse(sinceKey + 'T00:00:00Z') / 1000) - 86400;
    return fbPagesPromise('/' + accountId + '/activities', { fields: META_ACTIVITY_FIELDS, since: since, limit: 500 }, FULL_SCAN_CAP);
  }
  var META_LEVEL_KEY = { campaign: 'campaign_id', adset: 'adset_id', ad: 'ad_id' };
  // أرقام العناصر اللي في المجموعات بس (فلتر بالرقم) يوم بيوم: { رقم العنصر: [{ date, spend, pur, rev, ... }] }
  function metaObjectDaily(accountId, groups, since, until) {
    var ids = { campaign: {}, adset: {}, ad: {} };
    (groups || []).forEach(function (g) { g.ids.forEach(function (id) { if (ids[g.level]) ids[g.level][id] = true; }); });
    var jobs = Object.keys(ids).filter(function (l) { return Object.keys(ids[l]).length; }).map(function (level) {
      return fbPagesPromise('/' + accountId + '/insights', {
        level: level, time_increment: 1, time_range: JSON.stringify({ since: since, until: until }),
        fields: 'date_start,' + META_LEVEL_KEY[level] + ',' + DX_FIELDS,
        filtering: JSON.stringify([{ field: level + '.id', operator: 'IN', value: Object.keys(ids[level]) }]), limit: 500
      }, FULL_SCAN_CAP).then(function (res) { return { key: META_LEVEL_KEY[level], res: res }; });
    });
    return Promise.all(jobs).then(function (all) {
      var out = {};
      all.forEach(function (j) {
        if (j.res.err) throw j.res.err;
        j.res.data.forEach(function (row) {
          var b = dxBundle(row), id = String(row[j.key]);
          b.date = row.date_start;
          (out[id] = out[id] || []).push(b);
        });
      });
      return out;
    });
  }
  // أرقام الموقع والتتبّع يوم بيوم لآخر ٨ أيام (آخرهم النهارده) — لحملات الطلبات بس (DX_JUDGED_FILTER): نقرات الواتساب
  // والوعي مش بتروح للموقع أصلاً، ولو اتحسبت كانت أي حملة واتساب جديدة هتطلع «نقرات لا تصل للموقع». PauseProofAlerts.siteAlerts
  var DX_LPV = ['omni_landing_page_view', 'landing_page_view'];
  function metaSiteDays(accountId, tz) {
    var today = todayKeyInTz(tz), since = shiftKey(today, -7);
    return fbPagesPromise('/' + accountId + '/insights', {
      time_range: JSON.stringify({ since: since, until: today }), time_increment: 1,
      fields: 'date_start,inline_link_clicks,actions', filtering: DX_JUDGED_FILTER, limit: 100
    }, FULL_SCAN_CAP).then(function (res) {
      if (res.err) throw res.err;
      var byDate = {};
      res.data.forEach(function (row) {
        byDate[row.date_start] = { date: row.date_start, clicks: num(row.inline_link_clicks), lpv: dxFirst(row.actions, DX_LPV),
          atc: dxFirst(row.actions, DX_ATC), ic: dxFirst(row.actions, DX_IC), pur: dxFirst(row.actions, DX_PUR) };
      });
      // الأيام اللي مفيهاش صف (مفيش إنفاق) = أصفار — عشان الترتيب يفضل ٨ أيام بالظبط
      var out = [];
      for (var k = since; k <= today; k = shiftKey(k, 1)) out.push(byDate[k] || { date: k, clicks: 0, lpv: 0, atc: 0, ic: 0, pur: 0 });
      return out;
    });
  }
  // بيتنادى بعد ما أرقام الإعلانات تظهر. نفس الحساب ونفس الفترة = مفيش تحميل تاني
  function loadMetaDiagnosis(accountId, info, live) {
    if (!DX_ON || !window.DX) return;
    var tz = info.timeZone || BROWSER_TZ, p = dxPeriodFor(tz);
    // المفتاح فيه فترة المقارنة كمان: تغييرها بيجيب الملخص من جديد
    var key = accountId + '|' + p.since + '|' + p.until + '|' + dxCompareKey(p);
    if (!dxBegin('meta', key, info.name || null, 'meta:' + accountId)) return;
    metaDiagnosisInput(accountId, p.since, p.until, p).then(function (input) {
      if (!live()) return;
      input.currency = info.currency || null;
      input.timezone = tz;
      dxDone('meta', key, input);
    }).catch(function (err) {
      if (isMetaAuthError(err)) markExpired('meta');
      dxFail('meta', key, err);
    });
  }
