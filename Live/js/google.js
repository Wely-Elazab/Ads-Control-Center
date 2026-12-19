// =====================================================================
// Ads Center — Google Ads
// =====================================================================
// تسجيل الدخول (Google Identity Services)، الحسابات (بما فيها MCC)، تحميل الإعلانات وحالة التشغيل.
// الملفات بتتحمّل بالترتيب ده وبتتشارك نفس النطاق العام (من غير bundler):
//   i18n → alerts → core → meta → google → snapchat → tiktok → ui → route → main
// أي كود بيتنفّذ وقت التحميل مسموحله يستخدم اللي في الملفات اللي قبله بس — الباقي جوه دوال.

  // ---------- Google Identity Services SDK ----------
  // بتتحمّل بس لو الدخول بالنافذة القديمة هو اللي هيشتغل (الخادم مش جاهز للدخول بمفتاح تجديد — probeGoogleCodeFlow تحت). التدقيق الشامل
  // ٢٦ نوفمبر ٢٠٢٦: كانت بتتحمّل من accounts.google.com مع كل فتح للأداة، وطريقة الدخول الشغّالة (إعادة التوجيه) مبتستعملهاش خالص —
  // طلب لطرف تالت (عنوان الجهاز ونوع المتصفح) ووزن زيادة من غير لازمة
  function loadGoogleSdk() {
    var d = document, id = 'google-identity-sdk';
    if (d.getElementById(id)) return;
    var js = d.createElement('script'), fjs = d.getElementsByTagName('script')[0];
    js.id = id; js.async = true; js.defer = true;
    js.src = 'https://accounts.google.com/gsi/client';
    // المكتبة ممكن تتمنع (إضافة حجب، إعدادات خصوصية) — بنقول كده بدل «قيد التحميل» على طول
    js.onerror = function () { googleSdkFailed = true; };
    if (fjs && fjs.parentNode) fjs.parentNode.insertBefore(js, fjs); else d.head.appendChild(js);
  }
  var googleSdkFailed = false;

  // ---------- Google Identity Services (خطوة تسجيل الدخول فقط دلوقتي) ----------
  // !!! هام: عدّل بالـ Client ID بتاعك من Google Cloud Console !!!
  var GOOGLE_CLIENT_ID = "755601072390-jvljtdc8799o59fjffvtq43p70765jqn.apps.googleusercontent.com"
  var googleTokenClient = null;
  // صلاحية Google Ads بس — كان فيه طلب للإيميل كمان ومش مستخدم في أي حتة، فاتشال (أقل بيانات = أسهل في التوثيق).
  // Google مبتوفّرش صلاحية «قراءة فقط» لـ Google Ads، فدي الوحيدة المتاحة — والأداة بتستخدمها للقراءة بس
  var GOOGLE_ADS_SCOPE = 'https://www.googleapis.com/auth/adwords';

  // ---------- الدخول بمفتاح تجديد (api/google-token.js) ----------
  // لو الخادم جاهز (سر عميل Google متضاف في Cloudflare): الدخول بإعادة توجيه الصفحة لـ Google (زي Snapchat) بـ
  // access_type=offline وprompt=consent — Google بترجّع مفتاح تجديد بس لما شاشة الموافقة تظهر، فـ prompt=consent بيضمنه
  // كل مرة. المفتاح بيتقفل ويتحفظ على الجهاز (renewSession في core.js)، والجلسة بتتجدد من غير دخول.
  // لو الخادم مش جاهز: النافذة القديمة (جلسة ساعة) زي ما هي. بنسأل الخادم وقت فتح الأداة مش وقت الضغط —
  // نافذة الدخول القديمة لازم تتفتح في نفس لحظة الضغط وإلا المتصفح يمنعها
  var googleCodeFlow = false;
  function probeGoogleCodeFlow() {
    preparePkce(); // زوج PKCE جاهز قبل أول ضغطة (loginWithGoogleRedirect تحت)
    // الخادم مش جاهز (أو مردّش): النافذة القديمة هي اللي هتشتغل، فمكتبتها بتتحمّل من دلوقتي — لازم تبقى جاهزة لحظة الضغط
    apiPost('/api/google-token', { probe: true }).then(function (res) {
      googleCodeFlow = !!(res.ok && res.data && res.data.codeFlow === true);
      if (!googleCodeFlow) loadGoogleSdk();
    });
  }
  // ---------- PKCE (RFC 7636) — التدقيق الشامل ١٣ نوفمبر ٢٠٢٦، النتيجة ١١ ----------
  // RFC 9700 §2.1.1 بيوصي بـ PKCE حتى للعميل السري: مفتاح عشوائي بيفضل في التاب (sessionStorage) ومبيطلعش إلا مع تبادل الكود
  // على خادمنا، فكود اتسرق أو اتحقن (رابط رجوع من حد تاني) ميتبادلش من غيره. Google بيعلن S256 في وثيقة الاكتشاف
  // (code_challenge_methods_supported). لو التشفير أو التخزين مش متاحين: الدخول زي الأول بـ state لوحده — Google مبيطلبوش للعميل السري.
  // البصمة بتتحسب بـ crypto.subtle (غير متزامن)، والانتقال لـ Google لازم يبدأ في نفس لحظة الضغط: الضغط بيقفل نافذة المنصات، والرابط
  // (route.js) بيرجّع خطوة في السجل لو الصفحة لسه مبدأتش تسيبنا — والرجوع بيلغي النقل (عطل ١١–١٢ أكتوبر، واتمسك تاني في CI ١٣ نوفمبر
  // لما الانتظار على البصمة كان بعد الضغط). فالزوج (مفتاح، بصمة) بيتجهّز في الذاكرة وقت فتح الأداة، ووقت الضغط المفتاح بيتحفظ والرابط
  // بيتبني والصفحة بتسيبنا في نفس اللحظة. الزوج مش جاهز (أول جزء من الثانية، أو من غير تشفير) = الدخول من غير PKCE
  var OAUTH_PKCE_KEY = 'pauseproof.oauthPkce';
  var pkceReady = null, pkceGen = 0;
  function b64url(bytes) {
    var s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  // البصمة = BASE64URL(SHA-256(المفتاح)) — RFC 7636 §4.2
  function pkceChallenge(verifier) {
    return crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)).then(function (h) { return b64url(new Uint8Array(h)); });
  }
  // ٣٢ بايت عشوائية = ٤٣ حرف (RFC 7636 §4.1 والملحق B). آخر تجهيز بس هو اللي بيتسجّل (pkceGen)
  function preparePkce() {
    var gen = ++pkceGen;
    pkceReady = null;
    try {
      if (!window.crypto || !crypto.subtle || !crypto.getRandomValues || typeof TextEncoder === 'undefined') return Promise.resolve(null);
      var raw = new Uint8Array(32);
      crypto.getRandomValues(raw);
      var verifier = b64url(raw);
      return pkceChallenge(verifier).then(function (challenge) {
        if (gen !== pkceGen) return null;
        pkceReady = { verifier: verifier, challenge: challenge };
        return pkceReady;
      }, function () { return null; });
    } catch (e) { return Promise.resolve(null); }
  }
  // الزوج الجاهز بيتاخد مرة واحدة ومفتاحه بيتحفظ في التاب (متزامن). مفيش زوج = مفيش مفتاح قديم يفضل ويتبعت مع كود من غير بصمة
  function usePkce() {
    var p = pkceReady;
    pkceReady = null;
    try {
      if (p) { sessionStorage.setItem(OAUTH_PKCE_KEY, p.verifier); return p; }
      sessionStorage.removeItem(OAUTH_PKCE_KEY);
    } catch (e) {
      try { sessionStorage.removeItem(OAUTH_PKCE_KEY); } catch (x) { /* مقفول */ }
    }
    return null;
  }
  // بيتقري ويتمسح مرة واحدة وقت الرجوع، زي state — ولو شكله مش مفتاح PKCE مبيتبعتش
  function takePkce() {
    var v = null;
    try { v = sessionStorage.getItem(OAUTH_PKCE_KEY); sessionStorage.removeItem(OAUTH_PKCE_KEY); } catch (e) { /* مقفول */ }
    return v && /^[A-Za-z0-9\-._~]{43,128}$/.test(v) ? v : null;
  }
  function loginWithGoogleRedirect() {
    platformOverlay.classList.add('hidden');
    var pkce = usePkce();
    var authUrl = 'https://accounts.google.com/o/oauth2/v2/auth' +
      '?client_id=' + encodeURIComponent(GOOGLE_CLIENT_ID) +
      '&redirect_uri=' + encodeURIComponent(oauthReturnUrl()) +
      '&response_type=code&access_type=offline&prompt=consent' +
      '&scope=' + encodeURIComponent(GOOGLE_ADS_SCOPE) +
      '&state=' + encodeURIComponent(newOauthState('google')) +
      (pkce ? '&code_challenge=' + pkce.challenge + '&code_challenge_method=S256' : '');
    saveSession(); // احتياطي قبل ما الصفحة تتقفل — المنصات المحمّلة هترجع بعد الرجوع من Google
    PageExit.leave(authUrl); // route.js: بيوقف الرابط والسجل عشان ميلغوش النقل لـ Google
    preparePkce(); // لو رجع للصفحة بزرار الرجوع من غير ما يكمّل (pageshow)، المحاولة الجاية ليها زوج جديد
  }
  // لو رجعنا من Google بـ ?code=... في الرابط، كمّل تسجيل الدخول تلقائياً (نفس فكرة checkSnapchatRedirect)
  function checkGoogleRedirect() {
    var params = new URLSearchParams(window.location.search);
    var code = params.get('code');
    var state = params.get('state') || '';
    if (state.indexOf('google') !== 0) return false;
    window.history.replaceState({}, document.title, window.location.pathname);
    var verifier = takePkce();   // بيتمسح في كل الأحوال، حتى لو الرجوع اترفض تحت
    var oauthError = oauthErrorFromUrl(params);
    if (oauthError) { setStatus(msg('s.oauthRejected', { platform: 'Google', msg: oauthError }), { help: 'google' }); return false; }
    if (!code) return false;
    if (!consumeOauthState('google', state)) {
      setStatus(msg('s.oauthMismatch', { platform: 'Google' }));
      return false;
    }
    exchangeGoogleCode(code, verifier);
    return true;
  }
  function exchangeGoogleCode(code, verifier) {
    setStatus(msg('s.finishingLogin', { platform: 'Google Ads' }));
    var body = { code: code, redirectUri: oauthReturnUrl() };
    if (verifier) body.codeVerifier = verifier;
    apiPost('/api/google-token', body).then(function (res) {
      var data = res.data || {};
      if (res.ok && data.access_token) {
        if (data.sealed) keepSealed('google', data.sealed);
        googleAccessToken = data.access_token;
        rememberToken('google', googleAccessToken, data.expires_in);
        setStatus(msg('s.googleLoggedIn'));
        loadGoogleAccounts();
      } else if (data.code === 'NO_SCOPE') {
        setStatus(msg('s.googleScopeMissing'), { help: 'google' });
      } else {
        setStatus(msg('s.loginFailed', { platform: 'Google Ads', msg: data.error || data.code ? apiErrorText(res) : msg('s.unknownError') }), { help: 'google' });
      }
    });
  }

  function loginWithGoogle() {
    if (googleCodeFlow) { loginWithGoogleRedirect(); return; }
    if (typeof google === 'undefined' || !google.accounts || !google.accounts.oauth2) {
      loadGoogleSdk();   // لو رد الفحص لسه موصلش — المحاولة الجاية بتلاقيها
      setStatus(msg(googleSdkFailed ? 's.googleSdkBlocked' : 's.googleSdkLoading'));
      return;
    }
    if (!googleTokenClient) {
      googleTokenClient = google.accounts.oauth2.initTokenClient({
        client_id: GOOGLE_CLIENT_ID,
        scope: GOOGLE_ADS_SCOPE,
        callback: function (tokenResponse) {
          if (tokenResponse && tokenResponse.access_token) {
            // لو العميل شال العلامة من على صلاحية Google Ads في شاشة الموافقة، التوكن بيرجع من غيرها
            // وكل الطلبات بعد كده بتفشل برسالة مش مفهومة — فبنقوله السبب على طول
            var oauth2 = google.accounts.oauth2;
            if (oauth2.hasGrantedAllScopes && !oauth2.hasGrantedAllScopes(tokenResponse, GOOGLE_ADS_SCOPE)) {
              setStatus(msg('s.googleScopeMissing'), { help: 'google' });
              return;
            }
            googleAccessToken = tokenResponse.access_token;
            rememberToken('google', googleAccessToken, tokenResponse.expires_in);
            setStatus(msg('s.googleLoggedIn'));
            loadGoogleAccounts();
          } else {
            setStatus(msg('s.googleLoginFailed'), { help: 'google' });
          }
        },
        // النافذة اتقفلت من غير دخول (في التجربة المغلقة غالباً بعد «Access blocked» لإيميل مش مضاف)،
        // أو المتصفح منعها. من غير الدالة دي Google مكانتش بتبلّغنا بحاجة، والأداة كانت بتفضل ساكتة.
        // تحذير: لو هيدر Cross-Origin-Opener-Policy بقى same-origin، الـ popup_closed ده هيوصل غلط
        // أول ما النافذة تفتح — لازم يفضل same-origin-allow-popups (زي ما هو في cloudflare/worker.js)
        error_callback: function (err) {
          if (err && err.type === 'popup_failed_to_open') setStatus(msg('s.popupBlocked', { platform: 'Google' }));
          else setStatus(msg('s.googleCancelled'), { help: 'google' });
        }
      });
    }
    googleTokenClient.requestAccessToken();
  }

  var googleAccessToken = null;

  function loadGoogleAccounts() {
    platformPost('google', '/api/google-list-accounts', { accessToken: googleAccessToken }).then(function (res) {
      if (isAuthFailure(res)) { markExpired('google'); return; }
      var data = res.data;
      if (!res.ok || data.error || !data.accounts) {
        var failMsg = msg('s.googleAccountsFailed', { msg: data.error || data.code ? apiErrorText(res) : msg('s.unexpected') });
        setPlatformState('google', { kind: 'error', msg: failMsg });
        setStatus(failMsg);
        render();
        return;
      }
      // السيرفر بيرجّع حسابات العملاء بس (من غير حسابات Manager) ومع كل واحد الـ loginCustomerId بتاعه.
      // inactive = حسابات مقفولة أو إعدادها ما خلصش على Google Ads — مش عطل في الأداة، فبنقول رقمها بالظبط
      var accounts = data.accounts;
      var inactive = (data.inactive || []).map(formatGoogleId);
      var inactiveList = function () { return inactive.slice(0, 5).join(isAr() ? '، ' : ', ') + (inactive.length > 5 ? ' …' : ''); };
      if (!accounts.length) {
        var none = inactive.length ? msg('s.googleInactiveOnly', { ids: inactiveList }) : msg('s.googleNoAccounts');
        setPlatformState('google', { kind: 'noAccounts', msg: none });
        setStatus(none);
        render();
        return;
      }
      accounts.forEach(function (a) { accountInfo['google:' + a.id] = a; });
      setPlatformOptions('google', accounts.map(function (a) {
        return { value: a.id, label: 'Google Ads — ' + a.name + (a.name !== a.id ? ' (' + a.id + ')' : '') };
      }));
      // حساب واحد = بيتفتح لوحده، فمفيش «اختر من القائمة» (التدقيق الشامل ١٤ نوفمبر ٢٠٢٦، ٧٤)
      var found = msg(accounts.length === 1 ? 's.accountFound1' : 's.accountsFound', { accounts: function () { return countNoun(accounts.length, 'n.account'); }, platform: 'Google Ads' });
      var skipped = inactive.length ? msg('s.googleSkippedInactive', { ids: inactiveList }) : null;
      setStatus(skipped ? function () { return found() + ' ' + skipped(); } : found);
      // آخر حساب اختاره العميل (لو لسه موجود) — مهم كمان بعد «ربط تاني»: بيرجع على نفس الحساب
      var target = pickAccount('google', accounts);
      loadGoogleAdsForAccount(target);
      accountSelect.value = target;
    }).catch(function (err) {
      var failMsg = msg('s.backendFailed', { msg: err.message });
      setPlatformState('google', { kind: 'error', msg: failMsg });
      setStatus(failMsg);
      render();
    });
  }

  function loadGoogleAdsForAccount(customerId) {
    var info = accountInfo['google:' + customerId] || {};
    selectSource('google', customerId);
    // الربط مع Google بيخلص بعد حوالي ساعة — بنقول كده بوضوح بدل ما نبعت طلب هيفشل برسالة تقنية
    if (!platformReady('google')) { markExpired('google'); return; }
    var token = beginLoad('google');
    var fail = function (m) {
      setPlatformState('google', { kind: 'error', msg: m });
      setLoading('google', false, m);
      render();
    };
    showCachedWhileLoading('google:' + customerId);
    setLoading('google', true, msg('s.loadingAds', { platform: 'Google Ads' }));
    platformPost('google', '/api/google-ads-fetch', {
      accessToken: googleAccessToken, customerId: customerId,
      loginCustomerId: info.loginCustomerId, timeZone: info.timeZone, clientTz: BROWSER_TZ, period: period
    }).then(function (res) {
      if (!isCurrentLoad('google', token)) return; // المستخدم بدّل لحساب تاني قبل ما الرد ده يوصل
      if (isAuthFailure(res)) { markExpired('google'); return; }
      var payload = res.data;
      if (!res.ok || payload.error) {
        fail(msg('s.adsFailed', { platform: 'Google Ads', msg: apiErrorText(res) }));
        return;
      }
      var days = daysFromRange(payload.range), extra = googleExtra(payload);
      googleOrders[customerId] = extra.orders;
      numbersBad['google:' + customerId] = !!payload.pmaxError;
      // حملات Performance Max بتتعرض ككارت لكل حملة جنب الإعلانات (Google مبترجّعش إعلاناتها منفصلة)
      var pmaxCandidates = transformGooglePmax(payload.pmax, payload.pmaxPeriod, days, info.currency, payload.storePmax, payload.storePmaxPeriod,
        payload.pmaxPeriodDaily, payload.storePmaxPeriodDaily, payload.period, extra);
      if ((!payload.ads || !payload.ads.length) && !pmaxCandidates.length) {
        setPlatformState('google', { kind: 'empty' });
        setLoading('google', false, msg('s.noAdsGoogle'));
        render();
        return;
      }
      var googleCandidates = googleWholeOrders(transformGoogleRows(payload.ads || [], payload.metrics || [], days, info.currency, payload.periodMetrics,
        payload.storeMetrics, payload.storePeriodMetrics, payload.periodDaily, payload.storePeriodDaily, payload.period, extra).concat(pmaxCandidates));
      // صور الكروت المحفوظة للحساب (loadGoogleMedia) بتتحط من الأول — الكروت بتتبني من جديد مع كل تحميل
      if (googleMedia[customerId]) applyGoogleMedia(googleCandidates, googleMedia[customerId].data);
      mergeCandidates(googleCandidates, 'google:' + customerId);
      cacheSource('google:' + customerId, googleCandidates, info.timeZone || BROWSER_TZ);
      setPlatformState('google', null);
      // طلب الفترة المختارة فشل (periodMetrics = null): الكروت بأرقام آخر ٧ أيام — بنقول ده زي Meta (مراجعة المرحلة ٤، ١٧ أكتوبر ٢٠٢٦)
      var gNotes = payload.pmaxError ? [msg('note.pmaxFailed', { msg: payload.pmaxError })] : [];
      if (!Array.isArray(payload.periodMetrics)) gNotes.push(msg('note.periodFailed'));
      // المجموع وصل وأيامه لأ (للإعلانات أو لحملات PMax): الكروت بأرقام الفترة والتقييم على آخر ٧ أيام (ui.js judgedOnPeriod)
      else if (!Array.isArray(payload.periodDaily) || (Array.isArray(payload.pmaxPeriod) && !Array.isArray(payload.pmaxPeriodDaily))) gNotes.push(msg('note.periodDaily'));
      setLoading('google', false, connectedText(gNotes));
      render();
      // الحساب في ملخص المستخدم بالبريد؟ نسخته المحفوظة على الخادم بتتجدد (٦٠ يوم من النهارده) — ui.js digestAutoRefresh (زي Snapchat)
      if (typeof digestAutoRefresh === 'function') digestAutoRefresh(customerId, 'google');
      loadGoogleDiagnosis(customerId, info, token);
      loadGoogleMedia(customerId, info, token);
      loadGoogleValueActions(customerId, info, token);
      dxReloaders.google = function () { if (isCurrentLoad('google', token)) loadGoogleDiagnosis(customerId, info, token); };
      loadGoogleCompare(customerId, info, token);
      cmpLoaders.google = function () { if (isCurrentLoad('google', token)) loadGoogleCompare(customerId, info, token); };
    }).catch(function (err) {
      if (!isCurrentLoad('google', token)) return;
      fail(msg('s.adsFailed', { platform: 'Google Ads', msg: err.message }));
    });
  }

  // أرقام فترة المقارنة لكل إعلان (core.js cmpOf — «٣ أرقام في كل الأداة»، ٧ نوفمبر ٢٠٢٦): نفس طلب الإعلانات بالظبط على مدى المقارنة
  // ونفس التحويل، فرقم المقارنة هو اللي الكارت كان هيقوله لو المدى ده هو الفترة. السيرفر بيقص أي فترة لـ ٩٣ يوم: مدى رجع غير اللي
  // طلبناه = مفيش مقارنة، مش أرقام مدى تاني
  // حملات Performance Max من غير أرقام فترة (pmaxPeriod فشل) = مفيش مقارنة ليها بس.
  // نوع الطلب نفسه بتاع الكروت (googleOrders — الملاحظة ١٣٣): رد بنوع تاني = مفيش مقارنة (طلبات قصاد تحويلات مش مقارنة)
  function loadGoogleCompare(customerId, info, token) {
    var source = 'google:' + customerId, w = cmpBegin(source, info.timeZone || BROWSER_TZ);
    if (!w) return;
    var gone = function () { if (isCurrentLoad('google', token) && cmpFail(source, w)) render(); };
    var orders = googleOrders[customerId] || 'conversion';
    platformPost('google', '/api/google-ads-fetch', {
      accessToken: googleAccessToken, customerId: customerId, loginCustomerId: info.loginCustomerId, timeZone: info.timeZone, clientTz: BROWSER_TZ,
      period: { preset: 'custom', since: w.since, until: w.until }, orders: orders
    }).then(function (res) {
      if (!isCurrentLoad('google', token)) return;
      var d = res.data;
      if (!res.ok || !d || d.error || !Array.isArray(d.periodMetrics) || !d.period || d.period.since !== w.since || d.period.until !== w.until || googleExtra(d).orders !== orders) { gone(); return; }
      var days = daysFromRange(d.range), extra = googleExtra(d);
      var pmax = transformGooglePmax(d.pmax, d.pmaxPeriod, days, info.currency, d.storePmax, d.storePmaxPeriod, d.pmaxPeriodDaily, d.storePmaxPeriodDaily, d.period, extra);
      var list = googleWholeOrders(transformGoogleRows(d.ads || [], d.metrics || [], days, info.currency, d.periodMetrics,
        d.storeMetrics, d.storePeriodMetrics, d.periodDaily, d.storePeriodDaily, d.period, extra).concat(pmax));
      var byId = {};
      list.forEach(function (c) { byId[c.id] = c.period || null; });
      // أرقام PMax للمدى فشلت: كل حملات PMax اللي في الكروت من غير مقارنة — حملة مش في الرد كانت هتبان «صفر» (مصرفتش) وهي مش معروفة
      if (!Array.isArray(d.pmaxPeriod)) candidates.forEach(function (c) { if (c.source === source && c.campaignLevel) byId[c.id] = false; });
      if (cmpDone(source, w, byId, null, cmpAllOf(list))) render();
    }).catch(gone);
  }

  // ---------- لوحة «ما حققته مع الأداة» (Google دخلها ٢٦ نوفمبر ٢٠٢٦ — كانت بتحسب Meta وSnapchat بس) ----------
  // سجل التعديلات (api/google-ads-fetch.js action=changes — آخر ٣٠ يوم، حد Google نفسها): كل تعديل بنفس شكل Meta وSnapchat (ui.js
  // valueActions) — تصرّف العميل بعد التنبيه. فشله = اللوحة بتستنى التحميل الجاي
  function loadGoogleValueActions(customerId, info, token) {
    var source = 'google:' + customerId;
    platformPost('google', '/api/google-ads-fetch', { accessToken: googleAccessToken, customerId: customerId, loginCustomerId: info.loginCustomerId,
      timeZone: info.timeZone, clientTz: BROWSER_TZ, action: 'changes' }).then(function (res) {
      var d = res && res.ok && res.data;
      if (!isCurrentLoad('google', token) || !d || !Array.isArray(d.changes) || typeof d.since !== 'string') return;
      // بداية السجل = اللحظة اللي بيبدأ منها فعلاً بتوقيت الحساب (sinceAt — ١٢ ديسمبر ٢٠٢٦). كانت منتصف ليل UTC: في الحسابات اللي غرب جرينتش بتدّعي
      // ساعات قبل بداية السجل (تنبيه فيها كان هيتقال عليه «لم يتصرّف» وتعديله برّه السجل). من غيرها = مش معروف (valueActionsFor)
      valueActions[source] = { since: typeof d.sinceAt === 'string' ? Date.parse(d.sinceAt) : NaN, complete: d.complete !== false, list: d.changes };
      valueActionsArrived(source);
    }, function () { /* التحميل الجاي */ });
  }
  // أرقام إعلانات Google وحملات PMax محددة يوم بيوم (action=daily — أيام مشكلة برّه أرقام الكارت):
  // { المفتاح («المجموعة-الإعلان» أو رقم الحملة): { 'YYYY-MM-DD': { spend, results, sales } } } أو null — بنوع الطلب بتاع الكروت (googleOrders)
  function googleDailyMoney(customerId, adKeys, campaignIds, since, until) {
    var info = accountInfo['google:' + customerId] || {};
    return platformPost('google', '/api/google-ads-fetch', { accessToken: googleAccessToken, customerId: customerId, loginCustomerId: info.loginCustomerId,
      timeZone: info.timeZone, clientTz: BROWSER_TZ, action: 'daily', adKeys: adKeys, campaignIds: campaignIds, since: since, until: until,
      orders: googleOrders[customerId] || 'conversion' })
      .then(function (res) { return res && res.ok && res.data && res.data.daily && typeof res.data.daily === 'object' ? res.data.daily : null; }, function () { return null; });
  }

  // ملخص المتجر (Google Ads): بيبدأ بعد ما الإعلانات تظهر، بنفس فترة التشخيص (أيام مكتملة بتوقيت الحساب).
  // السيرفر (api/google-diagnosis.js) بيرجّع الأرقام بشكل محرك التشخيص على طول. لم يُختبر على حساب حقيقي بعد
  function loadGoogleDiagnosis(customerId, info, token) {
    if (!DX_ON || !window.DX) return;
    var tz = info.timeZone || BROWSER_TZ, p = dxPeriodFor(tz), ws = DX.windows(p.since, p.until, { unit: p.unit, cmp: p.cmp });
    var key = customerId + '|' + p.since + '|' + p.until + '|' + dxCompareKey(p);
    if (!dxBegin('google', key, info.name || customerId, 'google:' + customerId)) return;
    platformPost('google', '/api/google-diagnosis', {
      accessToken: googleAccessToken, customerId: customerId, loginCustomerId: info.loginCustomerId,
      daily: DX.spans(ws),
      windows: ws.slice(0, 3).map(function (w) { return { since: w.since, until: w.until }; })
    }).then(function (res) {
      if (!isCurrentLoad('google', token)) return;
      if (isAuthFailure(res)) { markExpired('google'); dxFail('google', key, null); return; }
      if (!res.ok || !res.data || res.data.error) { dxFail('google', key, res.data); return; }
      // plat = رقم Google نفسه للفترة (الحساب كله)، وnumbers = 'platform' لو الملخص نفسه بأرقام المنصة — diagnosis.js platTotals
      dxDone('google', key, { since: p.since, until: p.until, unit: p.unit, cmp: p.cmp, today: p.today, currency: info.currency || null, timezone: tz,
        daily: res.data.daily || [], dims: res.data.dims || [], plat: res.data.plat || null, numbers: res.data.numbers || null });
    }).catch(function (err) { dxFail('google', key, err); });
  }

  // ---------- صور الكروت والتفاصيل (١٣ ديسمبر ٢٠٢٦) ----------
  // طلب صاحب المنتج ٥ ديسمبر: كروت Google من غير صورة، وحملات Performance Max وإعلانات التسوّق من غير محتوى ولا منتجات ولا رابط. الصور في طلب
  // لوحده بعد ما الكروت تظهر (api/google-ads-fetch.js action=media) ومتحفظة للحساب نص ساعة — تغيير الفترة بيبني الكروت من جديد ومبيطلبهاش تاني
  var googleMedia = {}, GOOGLE_MEDIA_TTL = 30 * 60 * 1000;
  var YT_ID_RE = /^[A-Za-z0-9_-]{6,20}$/;
  // صورة فيديو YouTube (١٦:٩ من غير شرايط) ورابطه — من رقمه بس بعد التحقق منه
  function ytThumb(id) { return YT_ID_RE.test(String(id || '')) ? 'https://i.ytimg.com/vi/' + id + '/mqdefault.jpg' : null; }
  function ytWatch(id) { return YT_ID_RE.test(String(id || '')) ? 'https://www.youtube.com/watch?v=' + id : null; }
  // الصورة على الكارت: الإعلان بمواد عرضه، وحملة PMax بمجموعتها ورابطها (وإلا أعلى منتج فيها)، وإعلان التسوّق بأعلى منتج في مجموعته.
  // بترجع true لو كارت اتغيّر
  function applyGoogleMedia(list, m) {
    if (!m) return false;
    var changed = false;
    var set = function (c, k, v) { if (v != null && c[k] !== v) { c[k] = v; changed = true; } };
    list.forEach(function (c) {
      if (c.platform !== 'Google Ads') return;
      var e;
      if (c.campaignLevel) {
        var cm = (m.camps || {})[c.campaignId] || {}, prod = (m.campProducts || {})[c.campaignId];
        if (safeUrl(cm.url)) { set(c, 'landing', safeUrl(cm.url)); set(c, 'landingKind', 'website'); }
        e = cm.img || cm.yt ? cm : (prod ? { img: prod.img } : null);
      } else if (c.gType === 'SHOPPING_PRODUCT_AD') {
        var gp = (m.groups || {})[c.adGroupId];
        e = gp ? { img: gp.img } : null;
      } else e = (m.ads || {})[String(c.id).replace(/^g-/, '')];
      if (!e) return;
      var yt = YT_ID_RE.test(String(e.yt || '')) ? e.yt : null, img = safeUrl(e.img);
      if (yt) { set(c, 'ytId', yt); set(c, 'thumbUrl', ytThumb(yt)); if (!c.campaignLevel) set(c, 'format', 'video'); }
      else if (img && /^https:/.test(img)) { set(c, 'thumbUrl', img); if (!c.campaignLevel && c.format === 'text') set(c, 'format', 'image'); }
    });
    return changed;
  }
  function loadGoogleMedia(customerId, info, token) {
    var source = 'google:' + customerId, have = googleMedia[customerId];
    var done = function (m) {
      if (!isCurrentLoad('google', token)) return;
      if (applyGoogleMedia(candidates.filter(function (c) { return c.source === source; }), m)) render();
    };
    if (have && Date.now() - have.at < GOOGLE_MEDIA_TTL) { done(have.data); return; }
    platformPost('google', '/api/google-ads-fetch', { accessToken: googleAccessToken, customerId: customerId, loginCustomerId: info.loginCustomerId,
      timeZone: info.timeZone, clientTz: BROWSER_TZ, action: 'media' }).then(function (res) {
      var d = res && res.ok && res.data;
      if (!d || typeof d !== 'object' || d.error) return;
      googleMedia[customerId] = { at: Date.now(), data: d };
      done(d);
    }, function () { /* من غير صور — زي الأول */ });
  }
  // تفاصيل الكارت لما يتفتح (action=details): محتوى الإعلان كله، أو منتجات مجموعة التسوّق، أو مجموعات حملة PMax ومنتجاتها — للفترة المختارة
  // بتوقيت الحساب (نفس فترة أرقام الكارت). متحفظة بالكارت والفترة ونوع الطلب، والفشل مبيتحفظش (الفتح الجاي بيطلب تاني)
  var googleDetailCache = {};
  function googleDetailKind(c) { return c.campaignLevel ? 'pmax' : (c.gType === 'SHOPPING_PRODUCT_AD' ? 'shopping' : 'ad'); }
  function loadGoogleDetails(c) {
    var src = c.source || '', customerId = src.slice(src.indexOf(':') + 1), info = accountInfo[src] || {};
    var r = resolvePeriodFor(info.timeZone || BROWSER_TZ), kind = googleDetailKind(c), orders = googleOrders[customerId] || null;
    var key = [c.id, r.since, r.until, orders].join('|');
    if (!googleDetailCache[key]) {
      googleDetailCache[key] = platformPost('google', '/api/google-ads-fetch', { accessToken: googleAccessToken, customerId: customerId,
        loginCustomerId: info.loginCustomerId, timeZone: info.timeZone, clientTz: BROWSER_TZ, action: 'details', kind: kind,
        campaignId: c.campaignId ? String(c.campaignId) : '', adGroupId: c.adGroupId ? String(c.adGroupId) : undefined,
        adId: kind === 'ad' && c.nativeId ? String(c.nativeId) : undefined, since: r.since, until: r.until, orders: orders || undefined }).then(function (res) {
        var d = res && res.ok && res.data;
        if (d && d.kind === kind) return d;
        delete googleDetailCache[key];
        return null;
      }, function () { delete googleDetailCache[key]; return null; });
    }
    return googleDetailCache[key];
  }

  function ggPick(obj, path) {
    return path.split('.').reduce(function (o, k) { return (o && o[k] != null) ? o[k] : undefined; }, obj);
  }

  // حالة التشغيل الفعلية لإعلان Google: الحالة (status) بتقول بس هل حد وقفه يدوياً،
  // لكن primary_status بيقول هل هو شغّال فعلاً — الحملة ممكن تكون ENABLED ومدتها خلصت أو غير مؤهلة
  // Google بترجّع primary_status = حالة التشغيل الفعلية، و primary_status_reasons = السبب بالظبط
  // (الحملة متوقفة، المجموعة متوقفة، مدة الحملة خلصت، الإعلان مرفوض...). بنترجم كلامها هي،
  // ومنستنتجش من الحالة اليدوية (status) غير لما الحقول دي متكونش موجودة
  // أسماء الأسباب من وثائق AdGroupAdPrimaryStatusReason v24 (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦): أسباب الإعلان نفسه اسمها AD_GROUP_AD_…
  // — الأسماء القديمة هنا (AD_PAUSED وAD_DISAPPROVED…) مكانتش موجودة عند Google أصلاً، فالإعلان المرفوض كان بيطلع «غير مؤهل» مش «مرفوض».
  // أسباب «الظهور المحدود» (LIMITED) مش هنا: الإعلان شغّال. والطعن (UNDER_APPEAL) Google بيقول إنه مبيأثرش على الحالة
  var GOOGLE_REASON_LEVEL = {
    CAMPAIGN_REMOVED: 'campaign', CAMPAIGN_PAUSED: 'campaign', CAMPAIGN_PENDING: 'scheduled', CAMPAIGN_ENDED: 'ended',
    AD_GROUP_PAUSED: 'adset', AD_GROUP_REMOVED: 'adset',
    AD_GROUP_AD_REMOVED: 'ad', AD_GROUP_AD_PAUSED: 'ad',
    AD_GROUP_AD_DISAPPROVED: 'rejected', AD_GROUP_AD_UNDER_REVIEW: 'pending', AD_GROUP_AD_NO_ADS: 'pending'
  };
  // وقوف بقرار المعلن (إيقاف، حذف، انتهاء المدة، مجدول) أولى من أي سبب من المنصة: إعلان مرفوض جوه حملة المعلن وقّفها مش «توقف فجأة»
  var GOOGLE_INTENDED = { campaign: 1, adset: 1, ad: 1, ended: 1, scheduled: 1 };
  // أسباب ملهاش معنى للمستخدم (قيمة جديدة الإصدار ده مبيعرفش اسمها) — مبتتعرضش
  var GOOGLE_NO_REASON = { UNKNOWN: 1, UNSPECIFIED: 1 };
  function googleReasonLevel(reasons, map) {
    var found = null;
    for (var i = 0; i < reasons.length; i++) {
      var lv = map[reasons[i]];
      if (lv && GOOGLE_INTENDED[lv]) return lv;
      if (lv && !found) found = lv;
    }
    return found;
  }
  function googleReasonText(reasons) {
    return reasons.filter(function (r) { return r && !GOOGLE_NO_REASON[r]; }).join(', ');
  }
  var GOOGLE_PRIMARY_LEVEL = {
    ELIGIBLE: null, LIMITED: null,               // شغّال (مع ملاحظة في حالة LIMITED)
    PAUSED: 'ad', REMOVED: 'ad', ENDED: 'ended', PENDING: 'pending', NOT_ELIGIBLE: 'not-eligible'
  };
  function googleDelivery(row, adStatus, agStatus, campStatus, approval) {
    var off = function (level, reason) { return { active: false, level: level, reason: reason || null }; };
    var primary = ggPick(row, 'adGroupAd.primaryStatus');
    var reasons = ggPick(row, 'adGroupAd.primaryStatusReasons') || [];

    if (primary) {
      var level = GOOGLE_PRIMARY_LEVEL[primary];
      if (level === null) return { active: true, level: null, reason: null }; // ELIGIBLE / LIMITED
      // السبب اللي نعرفه بيحدد المستوى بدقة أكتر من الحالة العامة (قرار المعلن الأول — googleReasonLevel)
      return off(googleReasonLevel(reasons, GOOGLE_REASON_LEVEL) || level || 'ad', googleReasonText(reasons) || primary);
    }

    // احتياطي: الحقول الجديدة مش موجودة، فبنرجع للحالة اليدوية بس
    if (campStatus && campStatus !== 'ENABLED') return off('campaign');
    if (agStatus && agStatus !== 'ENABLED') return off('adset');
    if (approval === 'DISAPPROVED') return off('rejected');
    if (adStatus !== 'ENABLED') return off('ad');
    return { active: true, level: null, reason: null };
  }

  // ---------- حملات Performance Max ----------
  // مفيهاش إعلانات منفصلة في الـ API، فكل حملة بتبقى كارت واحد (campaignLevel) بأرقام الحملة كلها.
  // حالتها من campaign.primary_status بنفس فكرة الإعلانات: ELIGIBLE / LIMITED / LEARNING = شغّالة
  var GOOGLE_CAMPAIGN_PRIMARY_LEVEL = {
    ELIGIBLE: null, LIMITED: null, LEARNING: null,
    PAUSED: 'campaign', REMOVED: 'campaign', ENDED: 'ended', PENDING: 'scheduled',
    MISCONFIGURED: 'not-eligible', NOT_ELIGIBLE: 'not-eligible'
  };
  // أسباب وقوف الحملة (وثائق CampaignPrimaryStatusReason v24 — التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦، حساب حقيقي): حملة PMax المعلن وقّف كل
  // مجموعات مواد العرض فيها حالتها NOT_ELIGIBLE بسبب ASSET_GROUPS_PAUSED، وكانت بتطلع تنبيه «عاجل: إعلان نشط توقف فجأة». قرار المعلن
  // (إيقاف، مسودة، انتهاء) = وقوف مقصود من غير تنبيه، وأسباب المنصة (رفض، مراجعة) بمستواها. أسباب زي «التعلّم» و«الميزانية» مش سبب وقوف
  var GOOGLE_CAMPAIGN_REASON_LEVEL = {
    CAMPAIGN_PAUSED: 'campaign', CAMPAIGN_REMOVED: 'campaign', CAMPAIGN_GROUP_PAUSED: 'campaign',
    ASSET_GROUPS_PAUSED: 'adset', AD_GROUPS_PAUSED: 'adset', KEYWORDS_PAUSED: 'adset', AD_GROUP_ADS_PAUSED: 'ad',
    CAMPAIGN_ENDED: 'ended', CAMPAIGN_GROUP_ALL_GROUP_BUDGETS_ENDED: 'ended',
    CAMPAIGN_PENDING: 'scheduled', CAMPAIGN_DRAFT: 'scheduled',
    HAS_ASSET_GROUPS_DISAPPROVED: 'rejected', HAS_ADS_DISAPPROVED: 'rejected',
    MOST_ASSET_GROUPS_UNDER_REVIEW: 'pending', MOST_ADS_UNDER_REVIEW: 'pending'
  };
  function googleCampaignDelivery(camp) {
    var primary = camp.primaryStatus, reasons = camp.primaryStatusReasons || [];
    if (primary) {
      var level = GOOGLE_CAMPAIGN_PRIMARY_LEVEL[primary];
      if (level === null) return { active: true, level: null, reason: null };
      return { active: false, level: googleReasonLevel(reasons, GOOGLE_CAMPAIGN_REASON_LEVEL) || level || 'campaign', reason: googleReasonText(reasons) || primary };
    }
    // احتياطي لو حقول primary_status اترفضت: الحالة اليدوية بس
    if (camp.status && camp.status !== 'ENABLED') return { active: false, level: 'campaign', reason: null };
    return { active: true, level: null, reason: null };
  }
  // ---------- «الأقرب للمتجر» (api/_google.js) ----------
  // إضافات الرد (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦): gaps = مفاتيح من غير «الأقرب للمتجر» (Google مصنّفش تحويلاتها، أو حملة طلباتها من غير نقرة
  // فوق الحد) — رقم المنصة من غير مقارنة بدل «صفر» غلط، وtexts = نص الإعلانات اللي مش بحث (بدل «Google #رقم»).
  // كل مفتاح بالمدى بتاعه (on — ١٩ ديسمبر ٢٠٢٦): gaps = آخر ٧ أيام (الأيام والتنبيهات)، وgapsP = الفترة المختارة. رد من غير مدى معروف = الاتنين
  // orders = نوع «الطلب» في الحساب (api/_google.js purchaseKind — الملاحظة ١٣٣، ٣٠ نوفمبر ٢٠٢٦): الشراء زي ملخص المتجر وMeta وSnapchat، و«التحويل»
  // بكل فئاته للحساب اللي مفيهوش شراء أصلاً (أو رد قديم من غير النوع) — resultKey بتاع الكروت منه
  var GOOGLE_ORDER_KINDS = { 'purchase-primary': 1, 'purchase-all': 1, conversion: 1 };
  function googleExtra(payload) {
    var gaps = {}, gapsP = {}, texts = {};
    (payload && Array.isArray(payload.storeUncovered) ? payload.storeUncovered : []).forEach(function (g) {
      if (!g || g.k == null) return;
      var on = Array.isArray(g.on) ? g.on : [], k = String(g.k);
      var week = on.indexOf('week') > -1, period = on.indexOf('period') > -1;
      if (!week && !period) week = period = true; // من غير مدى معروف = الاتنين (الجانب الآمن)
      if (week) gaps[k] = true;
      if (period) gapsP[k] = true;
    });
    var raw = payload && payload.adTexts;
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) Object.keys(raw).forEach(function (k) { if (typeof raw[k] === 'string' && raw[k]) texts[k] = raw[k]; });
    var orders = payload && typeof payload.orders === 'string' && Object.prototype.hasOwnProperty.call(GOOGLE_ORDER_KINDS, payload.orders) ? payload.orders : 'conversion';
    return { gaps: gaps, gapsP: gapsP, texts: texts, orders: orders, resultKey: orders === 'conversion' ? 'conversion' : 'purchase' };
  }
  // نوع الطلب لكل حساب من آخر تحميل لإعلاناته: بيتبعت مع مقارنة الفترة وأرقام الأيام، فالتعريف واحد في الكارت ومقارنته ولوحة «ما حققته»
  var googleOrders = {};
  // صفوف تحويلات بس (النقرة خلال ٧ أيام، في يوم الطلب — api/_google.js orderDayRows) — بنجمعها لكل مفتاح، ولكل يوم لو daily. null = مفيش مقارنة
  function googleStoreSums(rows, keyOf, daily) {
    if (!Array.isArray(rows)) return null;
    var out = {};
    rows.forEach(function (row) {
      var k = keyOf(row), date = ggPick(row, 'segments.date');
      if (!k || (daily && !date)) return;
      var m = row.metrics || {};
      var acc;
      if (daily) { var byDay = out[k] = out[k] || {}; acc = byDay[date] = byDay[date] || { results: 0, sales: 0 }; }
      else acc = out[k] = out[k] || { results: 0, sales: 0 };
      acc.results += parseFloat(m.conversions || 0);
      acc.sales += parseFloat(m.conversionsValue || 0);
    });
    return out;
  }
  // ---------- عدد الطلبات صحيح دايماً ----------
  // Google بيوزّع الطلب الواحد على أكتر من إعلان ويوم (٠٫٤ طلب مثلاً) — وده مش منطقي لصاحب المتجر (قرار ٦ أكتوبر ٢٠٢٦).
  // التقريب لكل إعلان لوحده كان بيضيّع طلبات: ٣٠ إعلان كل واحد ٠٫٤ = صفر طلبات في الأداة و١٢ في Google.
  // فبنقسم إجمالي مقرّب على الأجزاء بطريقة «الباقي الأكبر»: كل جزء ياخد الجزء الصحيح من رقمه، والباقي بيتوزّع
  // واحد واحد على أكبر الكسور، فالمجموع بيفضل مساوي للإجمالي بالظبط. caps (اختياري) = حد أقصى لكل جزء
  // (googleWholeOrders: التقريب ميطلّعش «الأقرب للمتجر» أكبر من رقم المنصة لإعلان رقمه عندنا أصلاً مش أكبر)
  function wholeShares(raw, total, caps) {
    var whole = function (v) { return Math.floor(Math.max(0, v || 0) + 1e-9); };
    var out = raw.map(function (v, i) { var w = whole(v); return caps ? Math.min(w, caps[i]) : w; });
    var left = total - out.reduce(function (a, b) { return a + b; }, 0);
    var frac = function (i) { return Math.max(0, raw[i] || 0) - whole(raw[i]); };
    raw.map(function (_v, i) { return i; })
      .sort(function (a, b) { return frac(b) - frac(a) || (raw[b] || 0) - (raw[a] || 0) || a - b; })
      .forEach(function (i) { if (left > 0 && (!caps || out[i] < caps[i])) { out[i]++; left--; } });
    return out;
  }
  var sumOf = function (a) { return a.reduce(function (x, y) { return x + (y || 0); }, 0); };
  // الحساب كله (الإعلانات وحملات PMax مع بعض): الإجمالي المقرّب بيتقسم على الإعلانات، ونصيب كل إعلان على أيامه.
  // رقم المنصة الأول، و«الأقرب للمتجر» بعده. نفس الكلام للفترة المختارة.
  // «الأقرب للمتجر» في يوم الطلب ورقم المنصة في يوم دخول العميل (١٨ ديسمبر ٢٠٢٦): أساسين مختلفين، فرقمنا ممكن يزيد عن رقم المنصة فعلاً
  // (عميل دخل قبل الفترة واشترى فيها — زي Snapchat). الحد بيفضل بس للإعلان اللي رقمه عندنا بكسوره مش أكبر من رقم المنصة: من غيره التقريب لوحده
  // كان ممكن يطلّع ٢٫٦ قصاد ٢٫٨ = ٣ قصاد ٢، وملاحظة «أكتر من رقم المنصة» تظهر من غير سبب حقيقي
  function googleWholeOrders(list) {
    var rows = list.filter(function (c) { return c._raw; });
    var split = function (pick, caps) {
      var idx = [], raw = [];
      rows.forEach(function (c, i) { var v = pick(c); if (v != null) { idx.push(i); raw.push(v); } });
      var ints = wholeShares(raw, Math.round(sumOf(raw)), caps ? idx.map(function (i) { return caps[i]; }) : null);
      var out = rows.map(function () { return null; });
      idx.forEach(function (i, j) { out[i] = ints[j]; });
      return out;
    };
    var capsOf = function (ints, ours, theirs) {
      return rows.map(function (c, i) { var o = ours(c), p = theirs(c); return ints[i] != null && o != null && p != null && o <= p + 1e-9 ? ints[i] : Infinity; });
    };
    var total = function (c) { return c._raw.total; }, platOf = function (c) { return c._raw.plat; };
    var period = function (c) { return c._raw.period; }, pPlatOf = function (c) { return c._raw.periodPlat; };
    var plat = split(platOf);
    var res = split(total, capsOf(plat, total, platOf));
    var pPlat = split(pPlatOf);
    var pRes = split(period, capsOf(pPlat, period, pPlatOf));
    rows.forEach(function (c, i) {
      c.results = res[i];
      c.dailyResults = googleDayShares(c._raw.days, res[i]);
      c.cpr = (c.results && c.spend > 0) ? c.spend / c.results : null;
      if (c.plat && plat[i] != null) c.plat.results = plat[i];
      if (c.period && pRes[i] != null) {
        var keep = c.period.plat;
        c.period = buildPeriod(c.period.spend, pRes[i], c.period.sales);
        if (keep) { keep.results = pPlat[i] != null ? pPlat[i] : keep.results; c.period.plat = keep; }
      }
      // أيام الفترة بنفس الأعداد الصحيحة: مجموعها = طلبات الفترة على الكارت (تقييم الفترة في ui.js بيجمع الأيام)
      if (c.pd && c._raw.pDays && pRes[i] != null) c.pd.results = wholeShares(c._raw.pDays, pRes[i]);
      delete c._raw;
    });
    return list;
  }

  // يوم بيوم: الصرف، والنتائج والمبيعات = «الأقرب للمتجر» لو موجود، وإلا رقم المنصة.
  // من غير حد أعلى برقم المنصة في اليوم (١٨ ديسمبر ٢٠٢٦): «الأقرب» في يوم الطلب ورقم المنصة في يوم دخول العميل، فطلب يوم ١٠ من دخول يوم ٥
  // مالوش مقابل في رقم المنصة ليوم ١٠ — الحد كان بيمسحه من اليوم ده ومن الإعلان كله (زي ما اتشال من Snapchat في المرحلة ٤).
  // الأيام بالأرقام الأصلية (rawDays)، والأعداد الصحيحة بتتوزّع منها (wholeShares) — مجموع الأيام المكتملة = إجمالي الإعلان.
  // الإجماليات (raw وplatRaw وplatSales) للأيام المكتملة بس، والنهارده (آخر خانة) لوحده — زي meta.js
  function googleDays(days, perDay, storeDay) {
    var o = { daily: [], dailyResults: [], dailySales: [], rawDays: [], raw: 0, platRaw: 0, platSales: 0 };
    var lastIdx = days.length - 1;
    days.forEach(function (day, di) {
      var r = perDay[day.key], res = r ? r.results : 0, sales = r ? r.sales : 0;
      if (di < lastIdx) { o.platRaw += res; o.platSales += sales; }
      if (storeDay) {
        var s = storeDay[day.key];
        res = s ? s.results : 0;
        sales = s ? s.sales : 0;
      }
      o.daily.push(r ? r.spend : 0);
      if (di < lastIdx) o.raw += res;
      o.rawDays.push(res);
      o.dailySales.push(sales);
    });
    o.dailyResults = googleDayShares(o.rawDays, Math.round(o.raw));
    return o;
  }
  // الإجمالي الصحيح بيتقسم على الأيام المكتملة، والنهارده رقمه لوحده (مقرّب)
  function googleDayShares(rawDays, total) {
    var n = rawDays.length - 1;
    return n < 0 ? [] : wholeShares(rawDays.slice(0, n), total).concat([Math.round(rawDays[n] || 0)]);
  }
  // الأرقام الأصلية (بالكسور) اللي googleWholeOrders بتقسم منها على مستوى الحساب — بتتشال بعدها
  // pg = نتيجة googleDays على أيام الفترة (لو وصلت): طلبات الفترة بتتقسم منها، ومنها لأيامها (pDays)
  function googleRaw(g, compared, pRow, ps, pg, pCompared) {
    if (pg) return { days: g.rawDays, total: g.raw, plat: compared ? g.platRaw : null, period: pg.raw, periodPlat: pCompared ? pg.platRaw : null, pDays: pg.rawDays.slice(0, -1) };
    return {
      days: g.rawDays, total: g.raw, plat: compared ? g.platRaw : null,
      period: pRow ? (ps ? ps.results : pRow.results) : null,
      periodPlat: pRow && ps ? pRow.results : null
    };
  }
  // الفترة المختارة: «الأقرب للمتجر» ورقم المنصة جنبه (core.js platOf)، ولو طلبه فشل رقم المنصة من غير مقارنة
  function googlePeriod(pRow, ps) {
    if (!pRow) return null;
    if (!ps) return buildPeriod(pRow.spend, Math.round(pRow.results), pRow.sales);
    var p = buildPeriod(pRow.spend, Math.round(ps.results), ps.sales);
    p.plat = { results: Math.round(pRow.results), sales: pRow.sales };
    return p;
  }

  // أيام الفترة (٣ نوفمبر ٢٠٢٦ — تقييم الإعلان على الفترة نفسها): أيامها وبعدها خانة فاضية، لأن googleDays بتعتبر آخر خانة
  // «النهارده» ومبتجمعهاش
  function googlePeriodDays(pRange) {
    var out = [];
    for (var k = pRange.since; k <= pRange.until; k = shiftKey(k, 1)) out.push({ key: k });
    out.push({ key: shiftKey(pRange.until, 1) });
    return out;
  }
  // أيام الفترة لكل إعلان أو حملة (pd — ui.js runAnalysis) من googleDays على أيام الفترة
  function googlePd(pg, pDays) {
    return { dates: pDays.slice(0, -1).map(function (d) { return d.key; }), spend: pg.daily.slice(0, -1), results: pg.dailyResults.slice(0, -1), sales: pg.dailySales.slice(0, -1) };
  }
  // الفترة من أيامها: نفس حساب الأسبوع، فالمجموع = مجموع الأيام زي Meta وSnapchat — الكارت ميقولش رقم وأيامه تحته رقم تاني
  function googlePeriodFromDays(pg, pd, compared) {
    var p = buildPeriod(sumOf(pd.spend), Math.round(pg.raw), sumOf(pd.sales));
    if (compared) p.plat = { results: Math.round(pg.platRaw), sales: pg.platSales };
    return p;
  }

  // dailyRows: صف لكل حملة × يوم فيه صرف (آخر ٧ أيام) — periodRows: صف لكل حملة في الفترة المختارة
  // storeDaily/storePeriod: «الأقرب للمتجر» لنفس الحملات (null = مفيش مقارنة)
  // pDaily/storePDaily = الفترة يوم بيوم لكل حملة، وpRange = مداها (٣ نوفمبر ٢٠٢٦ — زي الإعلانات في transformGoogleRows)
  // extra = googleExtra: الحملة اللي من غير «الأقرب للمتجر» بتاخد رقم المنصة من غير مقارنة — gaps لآخر ٧ أيام وgapsP للفترة (من غيره = gaps)
  function transformGooglePmax(dailyRows, periodRows, days, currency, storeDaily, storePeriod, pDaily, storePDaily, pRange, extra) {
    var gaps = (extra && extra.gaps) || {}, gapsP = (extra && extra.gapsP) || gaps;
    var campOf = function (row) { return ggPick(row, 'campaign.id'); };
    var storeByDate = googleStoreSums(storeDaily, campOf, true);
    var storeTotals = Array.isArray(periodRows) ? googleStoreSums(storePeriod, campOf, false) : null;
    var byCamp = {}, order = [];
    var entry = function (camp) {
      if (!byCamp[camp.id]) { byCamp[camp.id] = { camp: camp, perDay: {}, period: null }; order.push(camp.id); }
      return byCamp[camp.id];
    };
    // التكلفة بالمايكرو (÷ 1,000,000) والقيمة بدقتها الكاملة — التقريب وقت العرض بس (money). المرحلة ٤: التقريب لأقرب سنت
    // لكل يوم قبل الجمع كان بيتراكم ويبعد الإجمالي سنتات عن رقم المنصة (نفس الخلل اتقاس في Snapchat: ٥١٠٫٠٠ قصاد ٥٠٩٫٩٨)
    (dailyRows || []).forEach(function (row) {
      var camp = row.campaign || {}, date = ggPick(row, 'segments.date');
      if (!camp.id || !date) return;
      var m = row.metrics || {};
      entry(camp).perDay[date] = {
        spend: parseInt(m.costMicros || 0, 10) / 1000000,
        results: parseFloat(m.conversions || 0),
        sales: parseFloat(m.conversionsValue || 0)
      };
    });
    // حملة صرفت في الفترة المختارة بس (مش في آخر ٧ أيام) لازم تظهر برضه — وإلا إجمالي الفترة يقل
    if (Array.isArray(periodRows)) {
      periodRows.forEach(function (row) {
        var camp = row.campaign || {};
        if (!camp.id) return;
        var m = row.metrics || {}, e = entry(camp);
        var acc = e.period || (e.period = { spend: 0, results: 0, sales: 0 });
        acc.spend += parseInt(m.costMicros || 0, 10) / 1000000;
        acc.results += parseFloat(m.conversions || 0);
        acc.sales += parseFloat(m.conversionsValue || 0);
      });
    }
    var pDays = Array.isArray(pDaily) && pRange && pRange.since ? googlePeriodDays(pRange) : null;
    var pStoreByDate = pDays ? googleStoreSums(storePDaily, campOf, true) : null;
    if (pDays) {
      pDaily.forEach(function (row) {
        var camp = row.campaign || {}, date = ggPick(row, 'segments.date');
        if (!camp.id || !date) return;
        var m = row.metrics || {}, e = entry(camp);
        (e.pPerDay = e.pPerDay || {})[date] = { spend: parseInt(m.costMicros || 0, 10) / 1000000, results: parseFloat(m.conversions || 0), sales: parseFloat(m.conversionsValue || 0) };
      });
    }
    return order.map(function (campId) {
      var e = byCamp[campId], camp = e.camp;
      // الحملة من غير «الأقرب للمتجر» في المدى ده (api/google-ads-fetch.js storeUncovered): رقم المنصة هو رقم الكارت فيه —
      // آخر ٧ أيام (الأيام والتنبيهات) لوحدها والفترة لوحدها
      var gap = !!gaps[String(campId)], gapP = !!gapsP[String(campId)];
      var sDay = gap ? null : storeByDate, sTot = gapP ? null : storeTotals, sPDay = gapP ? null : pStoreByDate;
      var pg = pDays ? googleDays(pDays, e.pPerDay || {}, sPDay && (sPDay[campId] || {})) : null;
      var pd = pg ? googlePd(pg, pDays) : null;
      var id = 'gp-' + campId;
      var delivery = googleCampaignDelivery(camp);
      var g = googleDays(days, e.perDay, sDay && (sDay[campId] || {}));
      var daily = g.daily, dailyResults = g.dailyResults, dailySales = g.dailySales;
      var spend = daily.slice(0, daily.length - 1).reduce(function (a, b) { return a + b; }, 0);
      var totalResults = Math.round(g.raw);
      var totalSales = dailySales.slice(0, dailySales.length - 1).reduce(function (a, b) { return a + b; }, 0);
      var pRow = Array.isArray(periodRows) ? (e.period || { spend: 0, results: 0, sales: 0 }) : null;
      var name = camp.name || ('Performance Max #' + campId);
      return {
        id: id, platform: 'Google Ads', currency: currency || null,
        campaignLevel: true,
        reviewStatus: null, frequency: null,
        placement: 'Performance Max',
        // Performance Max مفيهاش مجموعات إعلانية — كارت واحد على مستوى الحملة (عرض المجموعات بيوضّحه كذلك)
        campaignId: String(campId), campaignName: camp.name || null, adsetName: null, adGroupId: null, adsetId: null,
        nativeId: String(campId),
        format: 'pmax', thumbUrl: null,
        headline: name, desc: '', offer: name, caption: '',
        landing: '—', landingKind: null,
        daysAgo: null, updatedDaysAgo: null,
        daily: daily, dailyResults: dailyResults, dailySales: dailySales, dailyDates: days.map(function (d) { return d.key; }),
        pd: pd,
        spend: spend,
        results: totalResults > 0 ? totalResults : 0,
        resultKey: (extra && extra.resultKey) || 'conversion',
        cpr: (totalResults && spend > 0) ? (spend / totalResults) : null,
        roas: (totalSales > 0 && spend > 0) ? (totalSales / spend) : null, sales: totalSales,
        themeClass: 'pv-t' + (hashCode(id) % 4),
        active: delivery.active,
        pausedLevel: delivery.level,
        deliveryReason: delivery.reason || null,
        platformStatus: camp.primaryStatus || camp.status || null,
        period: pg ? googlePeriodFromDays(pg, pd, !!sPDay) : googlePeriod(pRow, sTot && (sTot[campId] || { results: 0, sales: 0 })),
        plat: sDay ? { results: Math.round(g.platRaw), sales: g.platSales } : null,
        _raw: googleRaw(g, !!sDay, pRow, sTot && (sTot[campId] || { results: 0, sales: 0 }), pg, !!sPDay),
        fail: false
      };
    });
  }

  // adRows: كل الإعلانات بحالتها (من غير تاريخ) — metricRows: صف لكل إعلان × يوم فيه نشاط
  // المفتاح adGroupId-adId لأن نفس الإعلان ممكن يتكرر في أكتر من مجموعة إعلانية
  // storeRows/storePeriodRows: «الأقرب للمتجر» لنفس الإعلانات (null = مفيش مقارنة)
  // pDaily/storePDaily = صفوف الفترة يوم بيوم، وpRange = مداها (٣ نوفمبر ٢٠٢٦ — تقييم الفترة في ui.js من أيامها pd)
  // extra = googleExtra: مفاتيح من غير «الأقرب للمتجر» (gaps لآخر ٧ أيام وgapsP للفترة — من غيره = gaps) ونص الإعلانات اللي مش بحث
  function transformGoogleRows(adRows, metricRows, days, currency, periodRows, storeRows, storePeriodRows, pDaily, storePDaily, pRange, extra) {
    var gaps = (extra && extra.gaps) || {}, gapsP = (extra && extra.gapsP) || gaps, texts = (extra && extra.texts) || {};
    var adKeyOf = function (row) { var g = ggPick(row, 'adGroup.id'), a = ggPick(row, 'adGroupAd.ad.id'); return g && a ? g + '-' + a : null; };
    var storeByDate = googleStoreSums(storeRows, adKeyOf, true);
    var storeTotals = Array.isArray(periodRows) ? googleStoreSums(storePeriodRows, adKeyOf, false) : null;
    var byDate = {};
    metricRows.forEach(function (row) {
      var key = ggPick(row, 'adGroup.id') + '-' + ggPick(row, 'adGroupAd.ad.id');
      var date = ggPick(row, 'segments.date');
      if (!date) return;
      var m = row.metrics || {};
      if (!byDate[key]) byDate[key] = {};
      byDate[key][date] = {
        spend: parseInt(m.costMicros || 0, 10) / 1000000,
        results: parseFloat(m.conversions || 0),
        sales: parseFloat(m.conversionsValue || 0)
      };
    });
    // مجاميع الفترة المختارة (لو مش آخر ٧ أيام) — صف واحد لكل إعلان، ممكن يتكرر لو فيه أكتر من صفحة
    var periodByKey = null;
    if (Array.isArray(periodRows)) {
      periodByKey = {};
      periodRows.forEach(function (row) {
        var k = ggPick(row, 'adGroup.id') + '-' + ggPick(row, 'adGroupAd.ad.id');
        var m = row.metrics || {};
        var acc = periodByKey[k] || (periodByKey[k] = { spend: 0, results: 0, sales: 0 });
        acc.spend += parseInt(m.costMicros || 0, 10) / 1000000;
        acc.results += parseFloat(m.conversions || 0);
        acc.sales += parseFloat(m.conversionsValue || 0);
      });
    }
    // أيام الفترة: نفس googleDays بتاعة الأسبوع على أيام الفترة + خانة فاضية في الآخر (googleDays بتعتبر آخر خانة النهارده)
    var pByDate = null, pStoreByDate = null, pDays = null;
    if (Array.isArray(pDaily) && pRange && pRange.since) {
      pByDate = {};
      pDaily.forEach(function (row) {
        var k = ggPick(row, 'adGroup.id') + '-' + ggPick(row, 'adGroupAd.ad.id'), date = ggPick(row, 'segments.date'), m = row.metrics || {};
        if (!date) return;
        var byDay = pByDate[k] = pByDate[k] || {}, d = byDay[date] = byDay[date] || { spend: 0, results: 0, sales: 0 };
        d.spend += parseInt(m.costMicros || 0, 10) / 1000000; d.results += parseFloat(m.conversions || 0); d.sales += parseFloat(m.conversionsValue || 0);
      });
      pStoreByDate = googleStoreSums(storePDaily, adKeyOf, true);
      pDays = googlePeriodDays(pRange);
    }
    return adRows.map(function (row) {
      var ad = ggPick(row, 'adGroupAd.ad') || {};
      var key = ggPick(row, 'adGroup.id') + '-' + ad.id;
      // الإعلان من غير «الأقرب للمتجر» في المدى ده (api/google-ads-fetch.js storeUncovered): رقم المنصة من غير مقارنة — كل مدى لوحده
      var gap = !!gaps[key], gapP = !!gapsP[key];
      var sDay = gap ? null : storeByDate, sTot = gapP ? null : storeTotals, sPDay = gapP ? null : pStoreByDate;
      var pg = pByDate ? googleDays(pDays, pByDate[key] || {}, sPDay && (sPDay[key] || {})) : null;
      var pd = pg ? googlePd(pg, pDays) : null;
      var id = 'g-' + key;
      var pRow = periodByKey && (periodByKey[key] || { spend: 0, results: 0, sales: 0 });
      // العنوان: البحث، ثم نص الإعلانات التانية (texts)، ثم اسم الإعلان، ثم اسم مجموعته (إعلانات الاتصال نصها مش متاح في v24) —
      // «Google #رقم» آخر حاجة بس (التدقيق الشامل ٢٦ نوفمبر ٢٠٢٦: كروت التطبيقات والاتصال كانت كلها بالأرقام)
      var headline = (ggPick(ad, 'responsiveSearchAd.headlines.0.text')) ||
        (ggPick(ad, 'expandedTextAd.headlinePart1')) || texts[key] || ad.name || ggPick(row, 'adGroup.name') || ('Google #' + ad.id);
      var desc = (ggPick(ad, 'responsiveSearchAd.descriptions.0.text')) ||
        (ggPick(ad, 'expandedTextAd.description')) || '';
      var adStatus = ggPick(row, 'adGroupAd.status'), agStatus = ggPick(row, 'adGroup.status'), campStatus = ggPick(row, 'campaign.status');
      var approval = ggPick(row, 'adGroupAd.policySummary.approvalStatus');
      var delivery = googleDelivery(row, adStatus, agStatus, campStatus, approval);
      var g = googleDays(days, byDate[key] || {}, sDay && (sDay[key] || {}));
      var daily = g.daily, dailyResults = g.dailyResults, dailySales = g.dailySales;
      var spend = daily.slice(0, daily.length - 1).reduce(function (a, b) { return a + b; }, 0);
      var totalResults = Math.round(g.raw);
      var totalSales = dailySales.slice(0, dailySales.length - 1).reduce(function (a, b) { return a + b; }, 0);
      return {
        id: id, platform: 'Google Ads', currency: currency || null,
        reviewStatus: approval === 'DISAPPROVED' ? 'disapproved' : ((approval === 'APPROVED_LIMITED' || approval === 'AREA_OF_INTEREST_ONLY') ? 'limited' : null),
        frequency: null,
        placement: ggPick(row, 'campaign.name') || ggPick(row, 'adGroup.name') || '—',
        campaignId: ggPick(row, 'campaign.id') || null,
        campaignName: ggPick(row, 'campaign.name') || null,
        adsetName: ggPick(row, 'adGroup.name') || null,
        // Google بيسمّيها adGroup — بتتوحّد على adsetId زي باقي المنصات (التجميع بالمجموعات، ودمج تنبيهات المجموعة
        // في المحرّك). adGroupId بيفضل زي ما هو: رابط Google Ads نفسه بيستعمله
        adGroupId: ggPick(row, 'adGroup.id') || null,
        adsetId: ggPick(row, 'adGroup.id') || null,
        nativeId: ad.id || null,
        // نوع الإعلان عند Google (إعلان التسوّق صورته أعلى منتج في مجموعته ومنتجاته في التفاصيل — loadGoogleMedia وloadGoogleDetails)
        gType: ad.type || null,
        format: (ad.type && /VIDEO/i.test(ad.type)) ? 'video' : ((ad.type && /IMAGE/i.test(ad.type)) ? 'image' : 'text'),
        thumbUrl: ggPick(ad, 'imageAd.imageUrl') || null,
        headline: headline, desc: desc, offer: headline, caption: desc || headline,
        landing: (ad.finalUrls && ad.finalUrls[0]) || '—', landingKind: 'website',
        // Google Ads API مش بيرجّع تاريخ إنشاء الإعلان — null أصدق من صفر
        daysAgo: null, updatedDaysAgo: null,
        daily: daily, dailyResults: dailyResults, dailySales: dailySales, dailyDates: days.map(function (d) { return d.key; }),
        pd: pd,
        spend: spend,
        results: totalResults > 0 ? totalResults : 0,
        resultKey: (extra && extra.resultKey) || 'conversion',
        cpr: (totalResults && spend > 0) ? (spend / totalResults) : null,
        roas: (totalSales > 0 && spend > 0) ? (totalSales / spend) : null, sales: totalSales,
        themeClass: 'pv-t' + (hashCode(id) % 4),
        active: delivery.active,
        pausedLevel: delivery.level,
        deliveryReason: delivery.reason || null,
        platformStatus: ggPick(row, 'adGroupAd.primaryStatus') || adStatus || null,
        period: pg ? googlePeriodFromDays(pg, pd, !!sPDay) : googlePeriod(pRow, sTot && (sTot[key] || { results: 0, sales: 0 })),
        plat: sDay ? { results: Math.round(g.platRaw), sales: g.platSales } : null,
        _raw: googleRaw(g, !!sDay, pRow, sTot && (sTot[key] || { results: 0, sales: 0 }), pg, !!sPDay),
        _resourceName: row.adGroupAd && row.adGroupAd.resourceName,
        fail: false
      };
    });
  }
