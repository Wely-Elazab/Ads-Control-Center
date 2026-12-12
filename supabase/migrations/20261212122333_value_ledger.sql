-- «ما حققته» على الخادم (تصميم ٦ ديسمبر ٢٠٢٦ اللي اعتمده صاحب المنتج — Live/audit/2026-12-06-value-panel-redesign.md، والمواصفات
-- Live/audit/2026-12-06-value-panel-build-spec.md): المشكلة بيومها الحقيقي ووقت تنبيهها ووقت التصرّف، وأرقام أيامها، والحسابات اللي
-- الخادم بيقراها كل يوم. جداول جديدة، ونسخة من السجل القديم فيها (٥ تحت — alert_episodes نفسه مبيتلمسش لحد ما النقل يتأكد).
-- الوصول من دالة sync بس (الدور service_role)، والحسابات بتتمسح مع أصحابها والمتجر بمشكلاته. تجربة جافة ٨ ديسمبر على قاعدة البيانات
-- الحقيقية (انتهت بـ raise exception فمتحفظش منها حاجة): «ضاع» المنقول مطابق للي اللوحة القديمة بتعرضه، ومفيش يوم مشترك بين مشكلتين على نفس الإعلان.
-- وتانية ١٢ ديسمبر بعد يوم تسجيل الحساب (٤ب تحت)

-- ١) الحسابات المتابَعة: كل حساب اتفتح في Ads Center والتسجيل شغّال له (value.ts valueOn). صلاحية القراءة نفسها في جداول البريد بنفس المفتاح (المستخدم والحساب).
-- status: ok = بيتقري كل يوم، lost = الوصول ضاع، error = عطل عندنا، off = المستخدم وقّف القراءة اليومية (مبترجعش إلا بطلبه)
create table public.value_accounts (
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('meta', 'snapchat', 'google')),
  account_id text not null check (char_length(account_id) between 1 and 64),
  store_id uuid references public.stores (id) on delete set null,
  opened_at timestamptz not null default now(),
  tz text check (tz is null or char_length(tz) between 1 and 64),
  read_on date,
  next_at timestamptz not null default now(),
  claimed_until timestamptz,
  status text not null default 'ok' check (status in ('ok', 'lost', 'error', 'off')),
  error text check (error is null or char_length(error) <= 300),
  primary key (user_id, platform, account_id)
);
create index value_accounts_due on public.value_accounts (next_at) where status = 'ok';

-- حجز حساب واحد عليه الدور للدورة اليومية (زي digest_claim: تشغيلين في نفس اللحظة مبياخدوش نفس الحساب). Snapchat حساب واحد للمستخدم في نفس
-- الوقت (حدود Snapchat لكل مفتاح)
create function public.value_claim(p_secs integer, p_platforms text[])
returns table (user_id uuid, platform text, account_id text, store_id uuid, tz text, read_on date)
language sql security definer set search_path = '' as $$
  with c as (
    select a.user_id, a.platform, a.account_id
      from public.value_accounts a
     where a.status = 'ok' and a.platform = any (p_platforms) and a.next_at <= now()
       and (a.claimed_until is null or a.claimed_until < now())
       and not (a.platform = 'snapchat' and exists (
         select 1 from public.value_accounts b where b.user_id = a.user_id and b.platform = 'snapchat' and b.claimed_until > now()))
     order by a.next_at asc
     limit 1
     for update of a skip locked
  )
  update public.value_accounts u set claimed_until = now() + make_interval(secs => p_secs)
    from c where u.user_id = c.user_id and u.platform = c.platform and u.account_id = c.account_id
  returning u.user_id, u.platform, u.account_id, u.store_id, u.tz, u.read_on;
$$;
revoke execute on function public.value_claim(integer, text[]) from public, anon, authenticated;
grant execute on function public.value_claim(integer, text[]) to service_role;

-- ٢) المشكلات: للمتجر (store_id) أو شخصية (store_id فاضي، وuser_id = صاحبها). status: open = لسه محتاجة تدخل، handled = اتعالجت بعد
-- التنبيه، ended = خلصت من غير تصرّف. settings = الإعدادات اللي اتحكم بيها (تغييرها بعدين مبيعيدش كتابة الماضي)
create table public.value_problems (
  id bigint generated always as identity primary key,
  store_id uuid references public.stores (id) on delete cascade,
  user_id uuid references auth.users (id) on delete set null,
  platform text not null check (platform in ('meta', 'snapchat', 'google')),
  account_id text not null check (char_length(account_id) between 1 and 64),
  ad_id text not null check (char_length(ad_id) between 1 and 64),
  ad_name text check (ad_name is null or char_length(ad_name) <= 300),
  adset_id text check (adset_id is null or char_length(adset_id) <= 64),
  campaign_id text check (campaign_id is null or char_length(campaign_id) <= 64),
  campaign_name text check (campaign_name is null or char_length(campaign_name) <= 300),
  ad_type text not null check (ad_type in ('sales', 'results')),
  kind text not null check (kind in ('no_result', 'below_target')),
  status text not null default 'open' check (status in ('open', 'handled', 'ended')),
  tz text not null check (char_length(tz) between 1 and 64),
  currency text check (currency ~ '^[A-Z]{3}$'),
  settings jsonb not null default '{}'::jsonb,
  started_on date not null,
  -- آخر يوم محسوب في مشكلة قبلها على نفس الإعلان: بداية دي مبتعدّيهوش لورا (يوم واحد مبيتحسبش في مشكلتين)
  after_on date,
  -- وقت الرصد (أول ما خادمنا أو Ads Center المفتوح حكم عليها بعاجل — مبيتغيّرش)، ووقت التنبيه (أول ما وصلت للمستخدم: Ads Center عرضها أو
  -- رسالة عاجلة فيها). 'server' = رصدها خادمنا ولسه موصلتش — وقت تنبيهها بيتحدّث مرة واحدة لما توصل وهي مفتوحة ومن غير تصرّف
  detected_at timestamptz not null,
  alerted_at timestamptz not null,
  alert_source text not null check (alert_source in ('email', 'app', 'server')),
  handled_at timestamptz,
  action_kind text check (action_kind in ('pause', 'budget', 'targeting', 'creative', 'bid')),
  action_level text check (action_level in ('ad', 'adset', 'campaign')),
  -- نصيب يوم التصرّف قبل التصرّف من أرقام الساعات (٠–١). فاضي = يوم التصرّف كله «ضاع» (من غير أرقام الساعات)
  action_share numeric(5, 4) check (action_share is null or action_share between 0 and 1),
  -- المشكلة قايمة طول ما إعلانها عليه التنبيه: آخر يوم شفناه فيه، وأول مرة شفنا الإعلان من غيره (بيفضى لو رجع قبل ما تخلص)، وآخر مراجعة لسجل
  -- التعديلات مفيهاش تصرّف. ended_on = آخر يوم سيئ قبل ما يختفي (value.ts updateOf)
  seen_on date,
  cleared_at timestamptz,
  log_until timestamptz,
  ended_on date,
  -- المجاميع من أيامها (بتتحدّث مع كل حساب — القائمة بتقراها من غير ما تقرا الأيام): ضاع كله، وقبل يوم التنبيه منه، والتوفير التقديري
  -- (فاضي = مفيش تصرّف أو الأساس مش معروف)، والأيام الناقصة (انقطاع القراءة — بتتعرض صراحةً)
  lost numeric(14, 2) not null default 0 check (lost >= 0),
  lost_before numeric(14, 2) not null default 0 check (lost_before >= 0),
  saving numeric(14, 2) check (saving is null or saving >= 0),
  missing_days integer not null default 0 check (missing_days >= 0),
  final_at timestamptz,
  -- منقولة من السجل القديم (alert_episodes — ٥ تحت) بمبالغها القديمة لحد ما تتحسب تاني من أرقام المنصة
  legacy boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((handled_at is null) = (action_kind is null)),
  check (handled_at is null or handled_at >= alerted_at),
  check (alerted_at >= detected_at),
  check (after_on is null or after_on < started_on),
  check (ended_on is null or (ended_on >= started_on and cleared_at is not null)),
  check (case status when 'handled' then handled_at is not null
                     when 'ended' then handled_at is null and ended_on is not null
                     else handled_at is null and ended_on is null end)
);
-- مشكلة مفتوحة واحدة لكل إعلان في كل سجل (جهازين أو البريد والأداة في نفس اللحظة = واحد بيترفض)
create unique index value_problems_store_open on public.value_problems (store_id, platform, account_id, ad_id) where status = 'open' and store_id is not null;
create unique index value_problems_personal_open on public.value_problems (user_id, platform, account_id, ad_id) where status = 'open' and store_id is null;
create index value_problems_store on public.value_problems (store_id, platform, account_id, started_on desc) where store_id is not null;
create index value_problems_personal on public.value_problems (user_id, platform, account_id, started_on desc) where store_id is null;
-- اللي لسه بتتحسب (final_at = أيامها ونسبها خلصوا — الدورة اليومية بتسيبها)
create index value_problems_live on public.value_problems (platform, account_id) where final_at is null;

-- ٣) أيام المشكلة: أرقام الإعلان في كل يوم (من قبل البداية بـ٣ أيام لحد بعد التصرّف بـ٣)، وخسارته وتوفيره التقديري. settled = النسب خلص
create table public.value_problem_days (
  problem_id bigint not null references public.value_problems (id) on delete cascade,
  day date not null,
  spend numeric(14, 2) not null default 0 check (spend >= 0),
  results numeric(14, 2) not null default 0 check (results >= 0),
  sales numeric(14, 2) not null default 0 check (sales >= 0),
  loss numeric(14, 2) not null default 0 check (loss >= 0),
  saving_est numeric(14, 2) check (saving_est is null or saving_est >= 0),
  settled boolean not null default false,
  updated_at timestamptz not null default now(),
  primary key (problem_id, day)
);

-- ٤) المشكلة الشخصية بتتمسح مع صاحبها (المفتاح الأجنبي «set null» عشان مشكلات المتجر تفضل بعد حذف اللي سجّلها) — زي alert_episodes_drop_orphan.
-- مفيش قيد «المتجر أو صاحبها»: كان بيمنع «set null» نفسه فحذف الحساب كان بيفشل (اتمسك في التجربة الجافة ٦ ديسمبر)، والمُشغّل ده بيمسح الصف بعدها
create or replace function public.value_problems_drop_orphan()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  delete from public.value_problems where id = new.id;
  return null;
end;
$$;
revoke execute on function public.value_problems_drop_orphan() from public, anon, authenticated;
create trigger value_problems_drop_orphan after update of user_id on public.value_problems
  for each row when (new.user_id is null and new.store_id is null) execute function public.value_problems_drop_orphan();

-- ٤ب) أول يوم في السجل (قرار صاحب المنتج ٨ ديسمبر ٢٠٢٦: «يبدأ التسجيل تلقائياً منذ وقت تسجيل حسابهم في Ads Center»): وقت إنشاء حساب الدخول —
-- لمالك المتجر لو السجل للمتجر، وإلا لصاحب السجل نفسه. مفيش يوم قبله بيتحسب في أي مشكلة (value.ts joinedAt — after_on)
create function public.value_since(p_store uuid, p_user uuid)
returns timestamptz
language sql
stable
security definer
set search_path to ''
as $$
  select u.created_at from auth.users u
   where u.id = coalesce((select s.owner_id from public.stores s where s.id = p_store), p_user)
$$;
revoke execute on function public.value_since(uuid, uuid) from public, anon, authenticated;
grant execute on function public.value_since(uuid, uuid) to service_role;

-- ٥) السجل القديم (alert_episodes — المشكلات لحد ٦ ديسمبر ٢٠٢٦) بيتنقل للسجل الجديد. التصميم المعتمد: «يُعاد حسابه بالتعريفات الجديدة من أرقام
-- المنصة… إن تعذّر، يبقى بنسخته القديمة موسوماً»: كل مشكلة بحالتها وتصرّفها ومبالغها القديمة (ضاع ووفّرت — من غير تقسيم قبل التنبيه وبعده)،
-- موسومة legacy. اللي من آخر ١٢٠ يوم بتفضل «لسه بتتحسب» (final_at فاضي): القراءة اليومية بتجيب أيامها من المنصة وبتحسبها بالتعريفات الجديدة،
-- والوسم بيتشال لما أيامها تكمل (value.ts updateOf — المبالغ القديمة مبتتكتبش فوقها بأرقام ناقصة). الأقدم بيفضل بنسخته القديمة. التوقيت من
-- الحساب (ad_accounts — Meta) ولو مش معروف لقاعدة البيانات = الرياض (أول قراءة من الخادم بتصحّحه).
-- المشكلة بالتعريف الجديد: لو رجعت على نفس الإعلان قبل يومين من ما اختفت (أو نوعين قدام في نفس الوقت، أو تصرّف واحد اتسجّل على الاتنين) = مشكلة
-- واحدة — وقتها من أولها وتصرّفها أول تصرّف وآخرها من آخرها. ضاع = مجموعها (اللي بنفس التصرّف أيامهم مشتركة: الأكبر)، ووفّرت = الأكبر. وكل
-- مشكلة بعدها على نفس الإعلان بتبدأ بعد آخر يوم محسوب قبلها (after_on — value.ts coveredOf)، وأول مشكلة على الإعلان مبتبدأش قبل يوم تسجيل الحساب
-- (value_since فوق — after_on = اليوم اللي قبله، أو قبل بدايتها المسجّلة لو أقدم منه).
-- alert_episodes نفسه بيفضل زي ما هو للقراءة لحد ما النقل يتأكد (ترحيل لاحق بيمسحه)
insert into public.value_problems (store_id, user_id, platform, account_id, ad_id, ad_type, kind, status, tz, currency, settings, started_on, after_on,
  detected_at, alerted_at, alert_source, handled_at, action_kind, seen_on, cleared_at, log_until, ended_on, lost, lost_before, saving, final_at, legacy, created_at, updated_at)
with e as (
  select x.*, z.tz, coalesce(x.store_id::text, 'u:' || x.user_id::text) as own
    from public.alert_episodes x
    cross join lateral (
      select coalesce((select a.timezone from public.ad_accounts a
                        where a.platform = x.platform and a.account_id = x.account_id
                          and exists (select 1 from pg_timezone_names n where n.name = a.timezone)
                        limit 1), 'Asia/Riyadh') as tz
    ) z
   where x.store_id is not null or x.user_id is not null
), f as (
  select e.*, coalesce(e.first_at >= max(coalesce(e.ended_at, 'infinity')) over w + interval '2 days', true)
         and not coalesce(e.handled_at = lag(e.handled_at) over w, false) as fresh
    from e
  window w as (partition by e.own, e.platform, e.account_id, e.ad_id order by e.first_at, e.id rows between unbounded preceding and 1 preceding)
), g as (
  select f.*, count(*) filter (where f.fresh) over (partition by f.own, f.platform, f.account_id, f.ad_id order by f.first_at, f.id) as grp from f
), m as (
  select g.own, g.store_id, g.platform, g.account_id, g.ad_id, g.grp, g.tz, (array_agg(g.user_id order by g.first_at, g.id))[1] as user_id,
         bool_or(g.kind = 'loss') as sells, min(g.first_at) as first_at, max(g.last_seen_at) as seen_at, min(g.handled_at) as handled_at,
         (array_agg(g.action order by g.handled_at) filter (where g.handled_at is not null))[1] as action,
         case when bool_and(g.ended_at is not null) then max(g.ended_at) end as ended_at, max(g.amount_currency) as currency, max(g.saved_amount) as saved,
         (select sum(s.v) from (select max(coalesce(h.lost_amount, 0)) as v from g h
                                 where h.own = g.own and h.platform = g.platform and h.account_id = g.account_id and h.ad_id = g.ad_id and h.grp = g.grp
                                 group by coalesce(h.handled_at::text, h.id::text)) s) as lost
    from g group by g.own, g.store_id, g.platform, g.account_id, g.ad_id, g.grp, g.tz
), n as (
  select m.*, (m.first_at at time zone m.tz)::date as start_on, (m.seen_at at time zone m.tz)::date as seen_day, (m.handled_at at time zone m.tz)::date as act_on,
         case when m.ended_at is not null then greatest((m.seen_at at time zone m.tz)::date, (m.first_at at time zone m.tz)::date) end as end_on
    from m
)
select n.store_id, n.user_id, n.platform, n.account_id, n.ad_id,
       case when n.sells then 'sales' else 'results' end, case when n.sells then 'below_target' else 'no_result' end,
       case when n.handled_at is not null then 'handled' when n.ended_at is not null then 'ended' else 'open' end,
       n.tz, n.currency, '{}'::jsonb, n.start_on,
       coalesce(least(max(greatest(n.end_on, n.act_on)) over w, case when count(*) over w > 0 then n.start_on - 1 end),
                least(n.start_on, (public.value_since(n.store_id, n.user_id) at time zone n.tz)::date) - 1),
       n.first_at, n.first_at, 'app', n.handled_at, n.action, n.seen_day, n.ended_at, case when n.handled_at is null then n.seen_at end, n.end_on,
       n.lost, 0, n.saved, case when n.first_at < now() - interval '120 days' then now() end, true, n.first_at, now()
  from n
window w as (partition by n.own, n.platform, n.account_id, n.ad_id order by n.grp rows between unbounded preceding and 1 preceding)
 order by n.first_at desc
on conflict do nothing;

alter table public.value_accounts enable row level security;
alter table public.value_problems enable row level security;
alter table public.value_problem_days enable row level security;
revoke all on public.value_accounts, public.value_problems, public.value_problem_days from anon, authenticated;
comment on table public.value_accounts is 'Ad accounts opened in Ads Center that the server reads daily for the value record (read access kept in the digest token tables) — 2026-12-06';
comment on table public.value_problems is 'Value record: one row per problem on an ad (real start day, alert time and source, action time and kind, end) per store or per user — 2026-12-06';
comment on table public.value_problem_days is 'Value record: the problem ad''s numbers per day (spend, results, sales) with the day''s loss and estimated saving — 2026-12-06';
