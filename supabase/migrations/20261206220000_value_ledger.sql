-- «ما حققته» على الخادم (تصميم ٦ ديسمبر ٢٠٢٦ اللي اعتمده صاحب المنتج — Live/audit/2026-12-06-value-panel-redesign.md، والمواصفات
-- Live/audit/2026-12-06-value-panel-build-spec.md): المشكلة بيومها الحقيقي ووقت تنبيهها ووقت التصرّف، وأرقام أيامها، والحسابات اللي
-- الخادم بيقراها كل يوم. جداول جديدة بس — مفيش بيانات قديمة بتتلمس (alert_episodes بيفضل زي ما هو لحد ما السجل الجديد ياخد مكانه).
-- الوصول من دالة sync بس (الدور service_role)، والحسابات بتتمسح مع أصحابها والمتجر بمشكلاته

-- ١) الحسابات المتابَعة: كل حساب اتفتح في Ads Center بعد الموافقة الجديدة. صلاحية القراءة نفسها في جداول البريد بنفس المفتاح (المستخدم والحساب)
create table public.value_accounts (
  user_id uuid not null references auth.users (id) on delete cascade,
  platform text not null check (platform in ('meta', 'snapchat', 'google')),
  account_id text not null check (char_length(account_id) between 1 and 64),
  store_id uuid references public.stores (id) on delete set null,
  opened_at timestamptz not null default now(),
  read_on date,
  next_at timestamptz not null default now(),
  claimed_until timestamptz,
  status text not null default 'ok' check (status in ('ok', 'lost', 'error')),
  error text check (error is null or char_length(error) <= 300),
  primary key (user_id, platform, account_id)
);
create index value_accounts_due on public.value_accounts (next_at) where status = 'ok';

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
  alerted_at timestamptz not null,
  alert_source text not null check (alert_source in ('email', 'app', 'daily')),
  handled_at timestamptz,
  action_kind text check (action_kind in ('pause', 'budget', 'targeting', 'creative', 'bid')),
  action_level text check (action_level in ('ad', 'adset', 'campaign')),
  ended_on date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check ((handled_at is null) = (action_kind is null)),
  check (handled_at is null or handled_at >= alerted_at),
  check (ended_on is null or ended_on >= started_on),
  check (case status when 'handled' then handled_at is not null
                     when 'ended' then handled_at is null and ended_on is not null
                     else handled_at is null and ended_on is null end)
);
-- مشكلة مفتوحة واحدة لكل إعلان في كل سجل (جهازين أو البريد والأداة في نفس اللحظة = واحد بيترفض)
create unique index value_problems_store_open on public.value_problems (store_id, platform, account_id, ad_id) where status = 'open' and store_id is not null;
create unique index value_problems_personal_open on public.value_problems (user_id, platform, account_id, ad_id) where status = 'open' and store_id is null;
create index value_problems_store on public.value_problems (store_id, platform, account_id, started_on desc) where store_id is not null;
create index value_problems_personal on public.value_problems (user_id, platform, account_id, started_on desc) where store_id is null;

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

alter table public.value_accounts enable row level security;
alter table public.value_problems enable row level security;
alter table public.value_problem_days enable row level security;
revoke all on public.value_accounts, public.value_problems, public.value_problem_days from anon, authenticated;
comment on table public.value_accounts is 'Ad accounts opened in Ads Center that the server reads daily for the value record (read access kept in the digest token tables) — 2026-12-06';
comment on table public.value_problems is 'Value record: one row per problem on an ad (real start day, alert time and source, action time and kind, end) per store or per user — 2026-12-06';
comment on table public.value_problem_days is 'Value record: the problem ad''s numbers per day (spend, results, sales) with the day''s loss and estimated saving — 2026-12-06';
