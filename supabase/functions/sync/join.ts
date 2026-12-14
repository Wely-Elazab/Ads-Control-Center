// طلبات الانضمام للتجربة المغلقة (نموذج /join) — بدل رسالة البريد الجاهزة (mailto) اللي كانت بتضيع لو مفيش برنامج بريد
//   join          ← { lang, role, name, business, store, country, platforms, fb?, email, whatsapp?, consent: true, hp, ms }
//                    role = «من يدير إعلانات متجرك؟» (من ٢٩ نوفمبر ٢٠٢٦): owner_self / owner_managed بس (OPEN_ROLES) — الأداة لصاحب
//                    المتجر، والوكالة بتدخل بدعوة منه. media_buyer / agency من ٥ أكتوبر لحد ٢٨ نوفمبر (بتتعرض في الطلبات القديمة بس).
//                    بريد Google Ads وبريد Snapchat اتشالوا ٢٩ نوفمبر (تقليل البيانات — مبيستخدموش في التفعيل): الطلب الجديد بيحفظهم null
//                    عام (من غير دخول): بيتحفظ في pilot_requests، ويوصلنا إشعار على support@ فيه البيانات وزرار «أرسلت الدعوة»
//   join.peek     ← { id, sig }  صفحة /invited (الرابط الموقّع اللي في إشعارنا): بيانات الطلب عشان نراجعها قبل الإرسال
//   join.activate ← { id, sig }  بيضيف البريد لقائمة الدخول (app_access)، ويبعت للعميل رسالة التفعيل (كلمة مرور الدخول،
//                    وقبول دعوة فيسبوك من الموبايل أو الكمبيوتر + الربط) ويعلّم الطلب
//   joinReminders ← المُشغّل كل ١٠ دقايق (runner.ts): طلب لسه new عدّى عليه ١٨ ساعة = تذكير واحد على support@،
//                    لأننا واعدين العميل بالتفعيل خلال ٢٤ ساعة (أي يوم)
//
// مفيش رسالة للعميل وقت الطلب نفسه: اللي يكتب بريد حد تاني ميقدرش يستخدمنا نبعت رسائل لأي حد —
// أول رسالة بتطلع بعد ما إحنا نراجع الطلب ونضيفه على المنصات ونضغط الزرار.
// الحماية من الإغراق: حقل مخفي (hp) ووقت ملء النموذج (ms) وحد أقصى للطلبات في الساعة.
// فيسبوك مبيبعتش إشعار بدعوة المختبِر (ومفيش طريقة نخليه يبعت)، والرابط بيفتح صفحة الدعوات على الكمبيوتر بس —
// على الموبايل بيفتح إعدادات عامة، فرسالة التفعيل فيها خطوات الموبايل من جوه تطبيق فيسبوك (اتجرّب ١ أكتوبر ٢٠٢٦)

import { META_APP_ID, SITE, MAIL_REPLY_TO, db, rpc, reply, esc, sendEmail, mailHtml, stripHidden } from './lib.ts';
import { linkSig, sameString, cleanEmail } from './digest.ts';

// نسخة الشروط وسياسة الخصوصية اللي وافق عليها مقدّم الطلب — ٢٥ أكتوبر ٢٠٢٦: سجل التنبيهات العاجلة (episodes.ts)، و٢٦ أكتوبر: بريد Snapchat،
// و٢٦ نوفمبر: سجل لوحة «ما حققته مع الأداة» بمبالغه وطول عمر الحساب. والموافقة على السجل ده بقت في نموذج الانضمام نفسه (قرار صاحب المنتج
// ٢٦ نوفمبر: «من ضمن شروط التسجيل بحيث يقبلها قبل التفعيل»): اللي وافق على VALUE_CONSENT_FROM أو أحدث، اللوحة بتبدأ له لوحدها من غير
// ملاحظتها (settings.ts usettings.get). أي نسخة جاية لازم تفضل >= VALUE_CONSENT_FROM طالما السجل ده جوه الشروط.
// ٢٩ نوفمبر ٢٠٢٦: سياسة الخصوصية اتغيّرت (المتجر وفريقه وربطه، وطلب الانضمام من غير بريد Google وSnapchat)
// ١٢ ديسمبر ٢٠٢٦: «ما حققته» على خادمنا (تصميم ٦ ديسمبر — value.ts): أرقام أيام إعلانات المشكلات وأسماؤها وسجل التعديلات وصلاحية القراءة
// اليومية لكل حساب بيتفتح — اللي وافق على VALUE3_CONSENT_FROM أو أحدث، التسجيل الجديد بيبدأ له لوحده (prefs.valueAck3). نص الموافقة في
// نموذج الانضمام لازم يتغيّر مع النسخة دي (من غيره الموافقة متقولش اللي بيتحفظ)
// ١٣ ديسمبر ٢٠٢٦: القراءة اليومية لحسابات Google كمان (نسخة مفتاح Google على خادمنا لكل حساب بيتفتح — value.ts valueOn بـ daily) — اللي وافق على
// VALUE4_CONSENT_FROM أو أحدث (prefs.valueAck4). نص الموافقة في النموذج من ١٢ ديسمبر بيقول «صلاحية قراءة كل حساب أفتحه فيه ليقرأه مرة كل يوم»
// (من غير منصة) فمتغيّرش — اللي اتغيّر سياسة الخصوصية (كانت بتقول «لا نقرأ حسابات Google يومياً»)
const CONSENT_VERSION = '2026-12-13';
export const VALUE_CONSENT_FROM = '2026-11-26';
export const VALUE3_CONSENT_FROM = '2026-12-12';
export const VALUE4_CONSENT_FROM = '2026-12-13';
const SIG_LABEL = 'ads-center/join-invited/v1:';
const PLATFORMS = ['meta', 'google', 'snapchat', 'tiktok'];
// الصفة — لازم تطابق قيد الجدول (pilot_requests.role). الأسماء دي اللي بتظهر في إشعارنا وصفحة /invited (القديمة للطلبات اللي قبل كده)
const ROLES: Record<string, string> = {
  media_buyer: 'مسؤول إعلانات', agency: 'وكالة تسويق',
  owner_self: 'صاحب متجر يدير إعلاناته بنفسه', owner_managed: 'صاحب متجر يدير إعلاناته مسؤول إعلانات أو وكالة'
};
// اللي بيتقبل في طلب جديد — لازم تطابق join.html (من ٢٩ نوفمبر ٢٠٢٦: الأداة لصاحب المتجر بس، والوكالة بدعوة منه)
const OPEN_ROLES = ['owner_self', 'owner_managed'];
const HOURLY_MAX = 30;                 // أكتر من كده في الساعة = حد بيغرقنا — بنرفض لحد ما الساعة تعدّي
// سقف يومي لرسائل الإدارة اللي النموذج العام بيطلّعها — إشعارات الطلبات والتذكيرات معاً (التدقيق الشامل ١١ نوفمبر ٢٠٢٦): النموذج من غير
// دخول، و٣٠ طلب في الساعة = مئات الرسائل في اليوم، تكفي لاستنزاف حصة خدمة البريد فتقف رموز الدخول والتنبيهات العاجلة عند كل المستخدمين
const JOIN_MAIL_DAILY = 40;
const MIN_FILL_MS = 2500;              // أسرع من كده = برنامج مش إنسان: بنرد «تم» من غير ما نحفظ
const REPEAT_QUIET_MS = 10 * 60000;    // نفس البريد بعت تاني خلال ١٠ دقايق: بنحدّث الطلب من غير إشعار جديد
const PROMISE_MS = 24 * 3600000;       // الوعد في صفحة الطلب: التفعيل خلال ٢٤ ساعة من إرساله
const REMIND_AFTER_MS = 18 * 3600000;  // التذكير قبل الموعد بـ ٦ ساعات تقريباً
const REMIND_WITHIN_MS = 7 * 86400000; // طلب أقدم من أسبوع من غير تفعيل = متساب عن قصد غالباً — مفيش تذكير
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FB_REQUESTS = 'https://www.facebook.com/settings/?tab=applications';

type Req = {
  id: string; email: string; role: string | null; name: string; business: string; store_url: string; country: string; platforms: string[];
  fb_profile: string | null; google_email: string | null; snap_email: string | null; whatsapp: string | null; lang: string; status: string;
  submissions: number; activated_at: string | null; created_at: string; updated_at: string;
};
const COLUMNS = 'id,email,role,name,business,store_url,country,platforms,fb_profile,google_email,snap_email,whatsapp,lang,status,submissions,activated_at,created_at,updated_at';

// ---------- تنظيف المدخلات ----------
// سطر واحد: من غير رموز تحكم ولا علامات اتجاه (بتلخبط العرض في الإشعار)، والمسافات الزيادة بتتشال.
// قائمة المحارف المخفية في lib.ts — واحدة لكل الملفات
function line(v: unknown, max: number, min = 1): string | null {
  if (typeof v !== 'string') return null;
  const s = stripHidden(v).replace(/\s+/g, ' ').trim();
  return s.length >= min && s.length <= max ? s : null;
}
// رابط المتجر: نطاق فيه نقطة، ولو من غير https:// بنضيفها
function cleanStore(v: unknown): string | null {
  let s = line(v, 300, 4);
  if (!s) return null;
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  try {
    const u = new URL(s);
    return /^[^.\s]+(\.[^.\s]+)+$/.test(u.hostname) ? u.href.slice(0, 300) : null;
  } catch (_) { return null; }
}
// حساب فيسبوك: facebook.com/الاسم، أو profile.php?id=رقم، أو رابط «مشاركة الملف الشخصي» من الموبايل (facebook.com/share/…)،
// أو اسم المستخدم لوحده. أي نطاق تاني مرفوض (الرابط ده بنفتحه من الإشعار)
function cleanFb(v: unknown): string | null {
  let s = line(v, 300, 3);
  if (!s) return null;
  if (/^@?[A-Za-z0-9.]{3,80}$/.test(s) && !/\.(com|net|org)$/i.test(s)) return 'https://www.facebook.com/' + s.replace(/^@/, '');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u: URL;
  try { u = new URL(s); } catch (_) { return null; }
  if (!/(^|\.)(facebook\.com|fb\.com)$/i.test(u.hostname) || u.pathname.length < 3) return null;
  if (/^\/profile\.php$/i.test(u.pathname)) {
    const id = u.searchParams.get('id');
    return id && /^\d{5,25}$/.test(id) ? 'https://www.facebook.com/profile.php?id=' + id : null;
  }
  return /^[\w.\-\/%]{3,200}$/.test(u.pathname) ? 'https://www.facebook.com' + u.pathname : null;
}
// واتساب: أرقام (عربي أو إنجليزي) و+ ومسافات وشرط — من ٦ لـ ١٦ رقم
function cleanPhone(v: unknown): string | null {
  const raw = line(v, 30);
  if (!raw) return null;
  const s = raw.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660)).replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06F0));
  const digits = s.replace(/\D/g, '').length;
  return /^\+?[\d\s\-()]+$/.test(s) && digits >= 6 && digits <= 16 ? s : null;
}

// ---------- قاعدة البيانات ----------
async function one(query: string): Promise<Req | null> {
  const rows = await (await db('pilot_requests?select=' + COLUMNS + '&' + query + '&limit=1', { method: 'GET' })).json();
  return Array.isArray(rows) && rows[0] ? rows[0] : null;
}
const sigOf = (id: string) => linkSig(SIG_LABEL, 'join:' + id);
function publicView(r: Req) {
  return {
    role: r.role ? ROLES[r.role] || r.role : null, name: r.name, business: r.business, email: r.email, store: r.store_url, country: r.country, platforms: r.platforms,
    fb: r.fb_profile, googleEmail: r.google_email, snapEmail: r.snap_email, whatsapp: r.whatsapp, lang: r.lang, status: r.status,
    submissions: r.submissions, activatedAt: r.activated_at, createdAt: r.created_at
  };
}

// ---------- الرسائل ----------
const NAMES: Record<string, string> = { meta: 'Meta', google: 'Google Ads', snapchat: 'Snapchat', tiktok: 'TikTok' };
const BTN = 'display:inline-block;background:#0E7A63;color:#ffffff;font-weight:700;padding:11px 20px;border-radius:8px;text-decoration:none';
const BOX = 'border:1px solid #e3e5df;border-radius:10px;padding:10px 14px;margin:0 0 12px;line-height:1.8';
const MUTED = 'color:#6b7280;font-size:14px';
function text(subject: string, lines: string[]): string {
  return subject + '\n\n' + lines.map((l) => l.replace(/<br>/g, '\n').replace(/<\/(p|tr|li|div)>/g, '\n').replace(/<[^>]+>/g, ' ')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&')
    .replace(/[ \t]+/g, ' ').trim()).join('\n\n');
}
function link(url: string, label?: string): string {
  return '<a href="' + esc(url) + '">' + esc(label || url) + '</a>';
}

// «٦ ساعات» / «ساعتان» / «١٢ ساعة» (تمييز العدد بالعربي). وكل رقم في نص عربي بالأرقام العربية زي باقي رسائلنا — حتى في إشعارات صاحب الأداة
// (عدد مرات الإرسال، وتاريخ التفعيل، وسقف اليوم كانوا بأرقام لاتينية — التدقيق الشامل ٢٥ نوفمبر ٢٠٢٦، ١٢٤)
function arNum(n: number | string): string { return String(n).replace(/\d/g, (d) => '٠١٢٣٤٥٦٧٨٩'[Number(d)]); }
function hoursAr(n: number): string {
  if (n < 1) return 'أقل من ساعة';
  if (n === 1) return 'ساعة واحدة';
  if (n === 2) return 'ساعتان';
  return arNum(n) + (n <= 10 ? ' ساعات' : ' ساعة');
}

// إشعارنا بالطلب (لصاحب الأداة، عربي): البيانات + خطوات الإضافة على كل منصة + زرار «أرسلت الدعوة».
// remind = تذكير الطلب المتأخر (joinReminders): نفس الإشعار بعنوان وتنبيه في أوله
export async function adminMail(r: Req, repeat: boolean, remind?: { elapsed: number; left: number }) {
  const has = (p: string) => r.platforms.indexOf(p) > -1;
  const role = r.role ? ROLES[r.role] || r.role : '';
  const subject = remind
    ? (remind.left > 0 ? 'تذكير: باقٍ ' + hoursAr(remind.left) + ' على موعد تفعيل ' : 'تذكير: تجاوز موعد الـ٢٤ ساعة لتفعيل ') + r.name + ' — ' + r.business
    : (repeat ? 'تحديث طلب انضمام: ' : 'طلب انضمام جديد: ') + r.name + ' — ' + r.business + (role ? ' (' + role + ')' : '');
  const td = 'padding:6px 0;border-bottom:1px solid #e5e7eb;vertical-align:top';
  const row = (k: string, v: string) => '<tr><td style="' + td + ';' + MUTED + ';white-space:nowrap;padding-inline-end:14px">' + k + '</td><td style="' + td + '">' + v + '</td></tr>';
  const rows = [
    role ? row('الصفة', esc(role)) : '',
    row('الاسم', esc(r.name)), row('النشاط', esc(r.business)), row('المتجر', link(r.store_url)), row('البلد', esc(r.country)),
    row('المنصات', esc(r.platforms.map((p) => NAMES[p] || p).join('، '))),
    r.fb_profile ? row('فيسبوك', link(r.fb_profile)) : '',
    r.google_email ? row('بريد Google Ads', esc(r.google_email)) : '',
    r.snap_email ? row('بريد Snapchat', esc(r.snap_email)) : '',
    row('البريد', esc(r.email)),
    r.whatsapp ? row('واتساب', '<span dir="ltr">' + link('https://wa.me/' + r.whatsapp.replace(/\D/g, ''), r.whatsapp) + '</span>') : '',
    row('لغة الرسائل', r.lang === 'en' ? 'الإنجليزية' : 'العربية'),
    r.submissions > 1 ? row('عدد مرات الإرسال', arNum(r.submissions)) : '',
    r.activated_at ? row('الحالة', 'أُرسلت إليه رسالة التفعيل من قبل (' + esc(arNum(r.activated_at.slice(0, 10))) + ')') : ''
  ].join('');
  const steps: string[] = [];
  if (has('meta')) steps.push('<strong>Meta:</strong> افتح ' + link('https://developers.facebook.com/apps/' + META_APP_ID + '/roles/roles/', 'أدوار التطبيق') +
    ' ← Add People ← Tester، والصق رابط حسابه على فيسبوك من الجدول أعلاه.');
  // Google: مفيش خطوة — تطبيق Google في الإنتاج من ٣١ أكتوبر ٢٠٢٦، وقائمة Test users مبتتحكمش في الدخول فيه. صاحب الأداة بطّل يضيف
  // البريد (إجابته ١٥ نوفمبر ٢٠٢٦ — التدقيق الشامل، ٩٠)، والعميل بيربط مباشرة
  if (has('google')) steps.push('<strong>Google:</strong> لا يحتاج إضافة — يربط العميل حساب Google Ads مباشرة.');
  steps.push('بعد الإضافة اضغط الزر أدناه لإرسال رسالة التفعيل إليه. لن يصله أي شيء قبل ذلك. وعدناه في صفحة الطلب بالتفعيل <strong>خلال ٢٤ ساعة</strong> من إرساله.');
  const url = SITE + '/invited?r=' + r.id + '&s=' + (await sigOf(r.id));
  const lines = [
    remind ? '<div style="border-inline-start:4px solid #c2410c;padding:2px 12px;margin:0 0 18px;line-height:1.8">مرّ على هذا الطلب ' + hoursAr(remind.elapsed) +
      ' ولم يُفعَّل بعد. وعدنا العميل بالتفعيل خلال ٢٤ ساعة من إرساله، ' +
      (remind.left > 0 ? 'أي يتبقى نحو ' + hoursAr(remind.left) + '.' : 'وقد تجاوزنا الموعد، فيُستحسن أن تعتذر له عند التفعيل.') + '</div>' : '',
    '<div style="margin:0 0 18px"><table role="presentation" style="border-collapse:collapse;width:100%">' + rows + '</table></div>',
    '<strong>خطوات التفعيل:</strong>',
    '<div><ol style="margin:0 0 16px;padding-inline-start:22px;line-height:1.9">' + steps.map((s) => '<li>' + s + '</li>').join('') + '</ol></div>',
    '<div style="margin:0 0 16px"><a href="' + esc(url) + '" style="' + BTN + '">أرسلت الدعوة — أرسل رسالة التفعيل</a></div>',
    '<span style="' + MUTED + '">للرد على العميل مباشرة، رُدّ على هذه الرسالة.</span>'
  ].filter(Boolean);
  return { subject, html: mailHtml(esc(subject), lines, 'ar'), text: text(subject, lines) + '\n\n' + url };
}

// رسالة التفعيل للعميل (فصحى، بلغته): خطوات كل منصة طلبها. أهمها قبول دعوة فيسبوك — من الموبايل من جوه
// التطبيق (الرابط هناك مبيوصلش لصفحة الدعوات)، ومن الكمبيوتر بالرابط
export function activationMail(r: Req) {
  const en = r.lang === 'en', has = (p: string) => r.platforms.indexOf(p) > -1;
  const app = link(SITE + '/app', 'adscenter.online/app');
  const subject = en ? 'Your Ads Center pilot access is ready — one last step' : 'فعّلنا حسابك في تجربة Ads Center — باقي خطوة أخيرة';
  const h = (s: string) => '<div style="margin:22px 0 8px;font-weight:700;font-size:16px">' + s + '</div>';
  const box = (s: string) => '<div style="' + BOX + '">' + s + '</div>';
  const lines: string[] = [
    en ? 'Hello ' + esc(r.name) + ',' : 'مرحباً ' + esc(r.name) + '،',
    en ? 'We\'ve activated your access to the Ads Center pilot for <strong>' + esc(r.business) + '</strong>. Here\'s how to sign in and connect your ad accounts:'
      : 'فعّلنا وصولك إلى تجربة Ads Center لنشاط <strong>' + esc(r.business) + '</strong>. هذه خطوات الدخول وربط حساباتك الإعلانية:'
  ];
  // الأول: كلمة مرور الدخول للأداة (auth.ts login.forgot) — البريد ده نفسه بقى في app_access مع التفعيل
  const login = link(SITE + '/login?first=1', 'adscenter.online/login');
  lines.push(h(en ? 'First: set your password' : 'أولاً: أنشئ كلمة مرور الدخول'));
  lines.push(en
    ? 'Open ' + login + ', press <strong>"First time? Set your password"</strong>, and enter this same email (<span dir="ltr">' + esc(r.email) + '</span>). You\'ll get a link to choose your password. From then on, each sign-in asks for your password and then a code we email you.'
    : 'افتح ' + login + '، واضغط <strong>«أول دخول؟ أنشئ كلمة المرور»</strong>، واكتب نفس بريدك هذا (<span dir="ltr">' + esc(r.email) + '</span>). يوصلك رابط عشان تختار كلمة المرور، وبعدها كل دخول جديد يطلب منك كلمة المرور وبعدها رمز نرسله على بريدك.');
  if (has('meta')) {
    lines.push(h(en ? 'Meta (Facebook &amp; Instagram)' : 'Meta (فيسبوك وإنستغرام)'));
    lines.push(en ? 'We\'ve added your Facebook account as a "Tester" of the Ads Center app. Facebook doesn\'t send a notification for this — the invitation waits for you in your settings, so accept it first:'
      : 'أضفنا حسابك على فيسبوك بصفة «مختبِر» (Tester) لتطبيق Ads Center. فيسبوك ما يرسل لك إشعار بهذا، والدعوة تنتظرك في الإعدادات، فاقبلها أولاً:');
    lines.push(box(en
      ? '<strong>On your phone (Facebook app):</strong> menu ☰ → Settings &amp; privacy → Settings → type "Apps" in the search box → Apps and websites → Requests → <strong>Accept</strong>.'
      : '<strong>من الجوال (تطبيق فيسبوك):</strong> القائمة ☰ ← «الإعدادات والخصوصية» (Settings &amp; privacy) ← «الإعدادات» (Settings) ← اكتب في خانة البحث «التطبيقات» (Apps) ← «التطبيقات ومواقع الويب» (Apps and websites) ← قسم «الطلبات» (Requests) ← <strong>«قبول» (Accept)</strong>.'));
    lines.push(box(en
      ? '<strong>On a computer:</strong> open ' + link(FB_REQUESTS, 'facebook.com/settings/?tab=applications') + ' — the invitation is under "Requests" — then press <strong>Accept</strong>.'
      : '<strong>من الكمبيوتر:</strong> افتح ' + link(FB_REQUESTS, 'facebook.com/settings/?tab=applications') + '، وتلقى الدعوة في قسم «الطلبات» (Requests)، وبعدها اضغط <strong>«قبول» (Accept)</strong>.'));
    lines.push('<div style="margin:0 0 12px"><table role="presentation" dir="ltr" style="border:1px dashed #c9cdd3;border-radius:8px;border-collapse:separate;width:100%;max-width:440px"><tr>' +
      '<td style="padding:10px 12px;font-family:Arial,sans-serif;font-size:14px;color:#1c1e21"><strong>Ads Center</strong><br><span style="color:#65676b;font-size:12px">Requests</span></td>' +
      '<td style="padding:10px 12px;text-align:right;white-space:nowrap;font-family:Arial,sans-serif;font-size:13px"><span style="display:inline-block;background:#e7f3ff;color:#1b6ac9;font-weight:700;padding:6px 14px;border-radius:6px">Accept</span> ' +
      '<span style="display:inline-block;background:#eceef1;color:#1c1e21;font-weight:700;padding:6px 14px;border-radius:6px">Decline</span></td></tr></table>' +
      '<div style="' + MUTED + ';margin-top:4px">' + (en ? 'Illustration: this is how the invitation looks.' : 'صورة توضيحية لشكل الدعوة.') + '</div></div>');
    lines.push('<span style="' + MUTED + '">' + (en
      ? 'When you accept, Facebook shows a sentence saying you work for the app owner or have an agreement with them to test it: that\'s the pilot agreement you accepted when you signed up (the ' + link(SITE + '/terms#pilot-en', '"Pilot program"') + ' section). Accepting gives Ads Center no access to your account; access is requested later when you connect, and it\'s read-only.'
      : 'لما تقبل، فيسبوك يعرض جملة معناها إنك تشتغل عند صاحب التطبيق أو بينكم اتفاق لاختباره، وهذا هو اتفاق التجربة اللي وافقت عليه عند التسجيل (بند ' + link(SITE + '/terms#pilot', '«برنامج التجربة»') + '). والقبول ما يعطي Ads Center أي صلاحية على حسابك؛ الصلاحية نطلبها منك لاحقاً لما تربط، وهي للقراءة بس.') + '</span>');
    lines.push(en ? 'Then open ' + app + ' → "Connect your ad account" → <strong>Meta</strong>, and log in with <strong>the same Facebook account</strong> you sent us.'
      : 'بعد ما تقبل: افتح ' + app + ' ← «اربط حسابك الإعلاني» ← <strong>Meta</strong>، وسجّل الدخول <strong>بنفس حساب فيسبوك</strong> اللي أرسلته لنا.');
  }
  if (has('google')) {
    lines.push(h('Google Ads'));
    lines.push(en
      ? 'Open ' + app + ' → "Connect your ad account" → <strong>Google Ads</strong> and choose the email you use to sign in to Google Ads. You\'ll see "Google hasn\'t verified this app" — that\'s expected during the pilot: press "Continue", or "Advanced" then "Go to …" if there\'s no such button.'
      : 'افتح ' + app + ' ← «اربط حسابك الإعلاني» ← <strong>Google Ads</strong>، واختر البريد اللي تدخل به على Google Ads. تظهر رسالة «Google hasn\'t verified this app»، وهي طبيعية خلال التجربة: اضغط «Continue» (متابعة)، وإذا ما ظهر اضغط «Advanced» وبعدها «Go to …».');
  }
  if (has('snapchat')) {
    lines.push(h('Snapchat'));
    lines.push(en ? 'Open ' + app + ' → "Connect your ad account" → <strong>Snapchat</strong>, and log in with your Snapchat account.'
      : 'افتح ' + app + ' ← «اربط حسابك الإعلاني» ← <strong>Snapchat</strong>، وسجّل الدخول بحسابك على Snapchat.');
  }
  if (has('tiktok')) {
    lines.push(h('TikTok'));
    lines.push(en ? 'TikTok isn\'t available yet. We\'ll let you know as soon as it is.' : 'ربط TikTok ما هو متاح بعد، ونبلغك أول ما يتوفر.');
  }
  // آخر خطوة: الملخص والتنبيهات على البريد (لحسابات Meta وSnapchat — digest.ts؛ Snapchat من ٣١ أكتوبر ٢٠٢٦). من غيرها العميل ميعرفش
  // اللي بيحصل غير لما يفتح الأداة
  // تصحيح ١٤ ديسمبر ٢٠٢٦: الملخص بالبريد بيقبل Google Ads من ١٢ ديسمبر (digest.ts MAX_PER_PLATFORM)، وعميل Google لوحده كان مبيوصلوش الخطوة دي
  if (has('meta') || has('snapchat') || has('google')) {
    lines.push(h(en ? 'Last step: get alerts by email' : 'الخطوة الأخيرة: التنبيهات على بريدك'));
    lines.push(en
      ? 'Once your Meta, Snapchat or Google Ads account is connected, open "Settings" and the <strong>"Automatic summary by email"</strong> card, choose the days and time, then press "Turn on the automatic summary". From then on you\'ll get an immediate email if what brings you sales stops or an ad spends without orders, plus a summary of what you spent and what came back on the days you choose — without opening Ads Center.'
      : 'بعد ما تربط حساب Meta أو Snapchat أو Google Ads، افتح «الإعدادات» وبعدها بطاقة <strong>«الملخص التلقائي بالبريد»</strong>، واختر الأيام والساعة، وبعدها اضغط «تفعيل الملخص التلقائي». بعدها يوصلك بريد فوري إذا توقف اللي يجيب لك المبيعات أو صرف إعلان بدون طلبات، وملخص للي صرفته واللي رجع لك في الأيام اللي تختارها، بدون ما تفتح Ads Center.');
  }
  lines.push('<div style="margin:22px 0 14px;line-height:1.8">' + (en
    ? 'Every step is explained in the ' + link(SITE + '/help', 'getting-started guide') + '. Your password and sign-in code are typed only on the sign-in page at adscenter.online/login — we will never ask you for them by email or by phone.'
    : 'الخطوات مشروحة بالتفصيل في ' + link(SITE + '/help', 'دليل البدء') + '. وكلمة المرور ورمز الدخول تكتبهم في صفحة الدخول على adscenter.online/login بس؛ وما نطلبهم منك أبداً، لا بالبريد ولا بالجوال.') + '</div>');
  lines.push(en ? 'If you get stuck at any step, just reply to this email and we\'ll help.' : 'إذا وقفت عند أي خطوة، رُدّ على هذه الرسالة ونساعدك.');
  return { subject, html: mailHtml(esc(subject), lines, en ? 'en' : 'ar'), text: text(subject, lines) };
}

// ---------- العمليات ----------
// لسه فيه مكان في سقف اليوم؟ (mail_budget_take — عدّاد ذرّي في قاعدة البيانات). الطلب نفسه بيتحفظ دايماً؛ لما السقف يتوصل بتتبعت رسالة
// واحدة تقول كده (الطلبات في الجدول). فشل العدّاد نفسه = نبعت زي الأول (منخسرش إشعار طلب حقيقي بسبب عطل عندنا)
async function joinMailAllowed(): Promise<boolean> {
  let ok: unknown;
  try { ok = await rpc('mail_budget_take', { p_kind: 'join', p_max: JOIN_MAIL_DAILY }); } catch (_) { return true; }
  if (ok !== false) return true;
  try {
    if ((await rpc('mail_budget_take', { p_kind: 'join-capped', p_max: 1 })) === true) {
      const subject = 'طلبات الانضمام: توقفت رسائل اليوم عند ' + arNum(JOIN_MAIL_DAILY);
      const line = 'وصل عدد إشعارات طلبات الانضمام وتذكيراتها اليوم إلى ' + arNum(JOIN_MAIL_DAILY) + '، فتوقفت حتى الغد حتى لا تُستنزف حصة البريد ' +
        '(رموز الدخول والتنبيهات العاجلة). الطلبات الجديدة محفوظة في جدول pilot_requests، فراجعها من هناك.';
      await sendEmail(MAIL_REPLY_TO, subject, mailHtml(esc(subject), [esc(line)]), subject + '\n\n' + line);
    }
  } catch (e) {
    console.error('join cap notice failed', String((e as Error).message || e).slice(0, 160));
  }
  return false;
}

export async function handleJoin(action: string, body: any, origin: string | null): Promise<Response> {
  if (action === 'join') return await submit(body, origin);

  const id = typeof body.id === 'string' && ID.test(body.id) ? body.id : null;
  if (!id || typeof body.sig !== 'string' || body.sig.length > 100 || !sameString(body.sig, await sigOf(id))) return reply(403, { error: 'link' }, origin);
  const r = await one('id=eq.' + id);
  if (!r) return reply(404, { error: 'gone' }, origin);
  if (action === 'join.peek') return reply(200, { request: publicView(r) }, origin);
  if (action === 'join.activate') {
    // التفعيل = البريد بقى مسموح له يدخل الأداة (auth.ts) — قبل الرسالة، عشان أول ما توصله يقدر يدخل
    await db('app_access?on_conflict=email', { method: 'POST', headers: { 'prefer': 'resolution=ignore-duplicates,return=minimal' },
      body: JSON.stringify({ email: r.email.toLowerCase(), role: 'pilot' }) });
    // كان داخل بدعوة متجر بس (member — ٢٧ نوفمبر ٢٠٢٦): التفعيل بيخلّيه مفعّل في التجربة (يعمل متجر لنفسه). المدير (admin) مبيتلمسش
    await db('app_access?email=eq.' + encodeURIComponent(r.email.toLowerCase()) + '&role=eq.member', { method: 'PATCH',
      headers: { 'prefer': 'return=minimal' }, body: JSON.stringify({ role: 'pilot' }) });
    const mail = activationMail(r);
    try { await sendEmail(r.email, mail.subject, mail.html, mail.text); } catch (e) {
      console.error('join activation mail failed', String((e as Error).message || e).slice(0, 160));
      return reply(502, { error: 'mail' }, origin);
    }
    const now = new Date().toISOString();
    await db('pilot_requests?id=eq.' + id, { method: 'PATCH', headers: { 'prefer': 'return=minimal' },
      body: JSON.stringify({ status: 'activated', activated_at: now, updated_at: now }) });
    return reply(200, { ok: true, request: publicView({ ...r, status: 'activated', activated_at: now }) }, origin);
  }
  return reply(400, { error: 'action' }, origin);
}

async function submit(b: any, origin: string | null): Promise<Response> {
  const bad = (field: string) => reply(400, { error: 'field', field }, origin);
  // الحقل المخفي اتملا، أو النموذج اتملا في أقل من ثانيتين ونص: برنامج — بنرد عادي من غير ما نحفظ حاجة
  if ((typeof b.hp === 'string' && b.hp) || !(Number(b.ms) >= MIN_FILL_MS)) return reply(200, { ok: true }, origin);
  const lang = b.lang === 'en' ? 'en' : 'ar';
  const role = typeof b.role === 'string' && OPEN_ROLES.indexOf(b.role) > -1 ? b.role : null;
  if (!role) return bad('role');
  const name = line(b.name, 100); if (!name) return bad('name');
  const business = line(b.business, 120); if (!business) return bad('business');
  const store = cleanStore(b.store); if (!store) return bad('store');
  const country = line(b.country, 60, 2); if (!country) return bad('country');
  const platforms = Array.isArray(b.platforms) ? PLATFORMS.filter((p) => b.platforms.indexOf(p) > -1) : [];
  if (!platforms.length) return bad('platforms');
  let fb: string | null = null;
  if (platforms.indexOf('meta') > -1) { fb = cleanFb(b.fb); if (!fb) return bad('fb'); }
  const email = cleanEmail(b.email); if (!email) return bad('email');
  let whatsapp: string | null = null;
  if (b.whatsapp) { whatsapp = cleanPhone(b.whatsapp); if (!whatsapp) return bad('whatsapp'); }
  if (b.consent !== true) return bad('consent');

  const since = new Date(Date.now() - 3600000).toISOString();
  const recent = await (await db('pilot_requests?select=id&updated_at=gte.' + encodeURIComponent(since) + '&limit=' + (HOURLY_MAX + 1), { method: 'GET' })).json();
  if (Array.isArray(recent) && recent.length > HOURLY_MAX) return reply(429, { error: 'busy' }, origin);

  const now = new Date().toISOString();
  // بريد Google وSnapchat: null حتى في الطلب المتكرر (بيمسح اللي اتحفظ قبل ٢٩ نوفمبر لنفس البريد — تقليل البيانات)
  const fields = { role, name, business, store_url: store, country, platforms, fb_profile: fb, google_email: null, snap_email: null, whatsapp, lang,
    consent_at: now, consent_version: CONSENT_VERSION, updated_at: now };
  const prev = await one('email=eq.' + encodeURIComponent(email));
  let row: Req;
  if (prev) {
    await db('pilot_requests?id=eq.' + prev.id, { method: 'PATCH', headers: { 'prefer': 'return=minimal' }, body: JSON.stringify({ ...fields, submissions: prev.submissions + 1 }) });
    row = { ...prev, ...fields, submissions: prev.submissions + 1 };
  } else {
    const r = await db('pilot_requests', { method: 'POST', headers: { 'prefer': 'return=representation' }, body: JSON.stringify({ email, ...fields }) });
    row = (await r.json())[0];
  }
  // الطلب اتحفظ: لو الإشعار فشل منقولش للعميل إن طلبه فشل (هنلاقيه في الجدول — supabase/README.md)، بنسجّل السبب بس
  if ((!prev || Date.now() - Date.parse(prev.updated_at) >= REPEAT_QUIET_MS) && (await joinMailAllowed())) {
    try {
      const mail = await adminMail(row, !!prev);
      await sendEmail(MAIL_REPLY_TO, mail.subject, mail.html, mail.text, email);
    } catch (e) {
      console.error('join notify failed', String((e as Error).message || e).slice(0, 160));
    }
  }
  return reply(200, { ok: true }, origin);
}

// ---------- تذكير الطلبات المتأخرة (المُشغّل كل ١٠ دقايق — runner.ts) ----------
// طلب لسه new عدّى عليه ١٨ ساعة ومتبعتلوش تذكير: بنحجزه الأول (reminded_at) عشان تشغيلين ورا بعض ميبعتوش مرتين،
// ولو الإرسال فشل بنفك الحجز فالتشغيل الجاي يحاول تاني. بيرجّع عدد التذكيرات اللي اتبعتت
export async function joinReminders(): Promise<number> {
  const now = Date.now();
  const due = new Date(now - REMIND_AFTER_MS).toISOString(), oldest = new Date(now - REMIND_WITHIN_MS).toISOString();
  const rows = await (await db('pilot_requests?select=' + COLUMNS + '&status=eq.new&reminded_at=is.null&created_at=lte.' + encodeURIComponent(due) +
    '&created_at=gte.' + encodeURIComponent(oldest) + '&order=created_at.asc&limit=20', { method: 'GET' })).json();
  let sent = 0;
  for (const r of (Array.isArray(rows) ? rows : []) as Req[]) {
    // سقف اليوم اتوصل: الباقي في تشغيل بكرة (الطلبات لسه من غير تذكير، فهتتاخد تاني)
    if (!(await joinMailAllowed())) break;
    const claim = await (await db('pilot_requests?id=eq.' + r.id + '&reminded_at=is.null', { method: 'PATCH',
      headers: { 'prefer': 'return=representation' }, body: JSON.stringify({ reminded_at: new Date().toISOString() }) })).json();
    if (!Array.isArray(claim) || !claim.length) continue;
    const created = Date.parse(r.created_at), leftMs = created + PROMISE_MS - now;
    const remind = { elapsed: Math.round((now - created) / 3600000), left: leftMs <= 0 ? 0 : Math.max(1, Math.round(leftMs / 3600000)) };
    try {
      const mail = await adminMail(r, false, remind);
      await sendEmail(MAIL_REPLY_TO, mail.subject, mail.html, mail.text, r.email);
      sent++;
    } catch (e) {
      console.error('join reminder failed', String((e as Error).message || e).slice(0, 160));
      await db('pilot_requests?id=eq.' + r.id, { method: 'PATCH', headers: { 'prefer': 'return=minimal' }, body: JSON.stringify({ reminded_at: null }) }).catch(() => {});
    }
  }
  return sent;
}
