-- ربط المتجر لـ Google وSnapchat (المرحلة ٢ — قرارات صاحب المنتج ٢٧–٢٨ نوفمبر ٢٠٢٦): المالك بس بيربط المتجر مرة لكل منصة بمفتاح تجديد
-- خاص بالمتجر (شاشة موافقة المنصة)، والفريق كله بيقرا أرقام حساب المتجر عن طريق خادمنا — مفتاح المنصة عمره ما بيوصل لمتصفح عضو.
-- النسخة المقفولة من مفتاح التجديد (Cloudflare — Live/api/_seal.js، مربوطة بالمتجر ومقفولة بسر التطبيق اللي في Cloudflare بس) بتتشفّر تاني
-- هنا بمفتاح الخادم (TOKEN_ENC_KEY — مربوطة بالمتجر والمنصة)، ومفتاح الجلسة (ساعة) كاش مشفّر بنفس الطريقة. الوصول من الخادم (sync) بس.
-- التصميم: Live/audit/2026-11-27-team-design.md (القسم ١١)
create table public.store_connections (
  store_id uuid not null references public.stores (id) on delete cascade,
  platform text not null check (platform in ('google', 'snapchat')),
  sealed_ct text not null check (char_length(sealed_ct) between 1 and 8192),
  sealed_iv text not null check (char_length(sealed_iv) between 1 and 64),
  access_ct text check (char_length(access_ct) <= 8192),
  access_iv text check (char_length(access_iv) <= 64),
  access_exp timestamptz,
  -- Google: رقم حساب المدير (MCC) اللي ربط المتجر بيوصل منه لحساب المتجر (login-customer-id)
  login_customer_id text check (login_customer_id ~ '^\d{10}$'),
  -- اللي ربط المتجر (المالك وقتها). الموافقة على المنصة شخصية: الربط شغّال طول ما هو مالك المتجر (connect.ts connOf)، ونقل الملكية
  -- بيمسحه (stores.ts)، وحذف حسابه بيمسحه هنا
  connected_by uuid not null references auth.users (id) on delete cascade,
  connected_at timestamptz not null default now(),
  used_at timestamptz not null default now(),
  -- قفل التجديد: Snapchat ممكن تبدّل مفتاح التجديد مع كل تجديد، فتجديدين مع بعض = واحد منهم بيبوّظ التاني. واللي بيجدد بيمسك القفل
  -- (refreshing_until) ويرفع الإصدار (version) لما يحفظ النسخة الجديدة — واللي بعده بيقرا الكاش الجديد
  refreshing_until timestamptz,
  version bigint not null default 1,
  primary key (store_id, platform)
);
create index store_connections_by on public.store_connections (connected_by);
alter table public.store_connections enable row level security;
revoke all on public.store_connections from anon, authenticated;

-- سجل التغييرات: «ربط المتجر بـ Google» و«ألغى ربط المتجر بـ Snapchat» (المنصة بس)
alter table public.store_audit drop constraint store_audit_action_check;
alter table public.store_audit add constraint store_audit_action_check
  check (action in ('create', 'rename', 'invite', 'revoke', 'accept', 'remove', 'role', 'leave', 'transfer', 'settings', 'account', 'connect', 'disconnect'));

-- مفتاح المُشغّل لخادمنا: طلبات الفريق بربط المتجر بتروح لـ Cloudflare (Live/api/store-fetch.js) بنفس الإثبات اللي الملخص بالبريد
-- بيستخدمه (x-runner-key) — مش من pg_cron بس. للخادم بس (service_role)
create or replace function public.runner_key_get()
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select decrypted_secret from vault.decrypted_secrets where name = 'runner_key' limit 1
$$;
revoke execute on function public.runner_key_get() from public, anon, authenticated;
grant execute on function public.runner_key_get() to service_role;

-- الاحتفاظ (سياسة الخصوصية، البند ٧): ربط المتجر اللي محدش فتحه ٦٠ يوم بيتمسح — النسخة المقفولة نفسها بتبطل بعد ٦٠ يوم من غير تجديد
-- (_seal.js)، فمفيش لزوم نفضل شايلينها. وربط اللي مبقاش مالك المتجر (لو مسحه وقت نقل الملكية اتأخر) بيتمسح كمان. باقي الدالة زي ما
-- هي (20261128103849_stores_team.sql)
create or replace function public.purge_store_data()
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.store_invites
   where accepted_at < now() - interval '30 days' or revoked_at < now() - interval '30 days' or expires_at < now() - interval '30 days';
  delete from public.store_audit where at < now() - interval '12 months';
  delete from public.store_connections where used_at < now() - interval '60 days';
  delete from public.store_connections c using public.stores s where s.id = c.store_id and c.connected_by <> s.owner_id;
$$;
revoke execute on function public.purge_store_data() from public, anon, authenticated;
