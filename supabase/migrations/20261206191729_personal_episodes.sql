-- «كل حساب بمتجره» (قرار صاحب المنتج ٥ ديسمبر ٢٠٢٦): منتقي الحسابات بقى بيعرض كل الحسابات، والحساب اللي مش تبع أي متجر من متاجر المستخدم
-- سجل «ما حققته» بتاعه شخصي: store_id فاضي، وuser_id = صاحبه (supabase/functions/sync/episodes.ts personal). مفيش أي بيانات بتتمسح هنا
-- (وقت كتابته: ١٠٩ صف كلهم بمتجر، ولا صف من غير متجر، ولا مشكلة مفتوحة مكررة).

-- ١) المشغّل اللي كان بيربط أي صف من غير متجر بأقدم متجر يملكه اللي سجّله (أمان لكود قبل المتاجر — ٢٧ نوفمبر): مع السجل الشخصي بقى غلط
drop trigger if exists alert_episodes_store_default on public.alert_episodes;
drop function if exists public.alert_episodes_store_default();

-- ٢) الفهرس الفريد القديم للمشكلة المفتوحة لكل مستخدم (٢٦ أكتوبر) بيصطدم: نفس المستخدم في متجرين اختاروا نفس الحساب، أو حساب اتنقل بين
-- الشخصي والمتجر وعليه مشكلة مفتوحة — والصف التاني كان بيترفض في صمت. بقى للشخصي بس (المتجر له alert_episodes_store_open من ٢٧ نوفمبر)
drop index if exists public.alert_episodes_open;
create unique index alert_episodes_personal_open on public.alert_episodes (user_id, platform, account_id, ad_id, kind)
  where ended_at is null and store_id is null;

-- ٣) الصف الشخصي بيتمسح مع صاحبه: المفتاح الأجنبي لـ user_id «set null» من ٢٧ نوفمبر (سجل المتجر بيفضل بعد حذف اللي سجّله)، فالصف
-- الشخصي كان هيفضل من غير صاحب ولا متجر للأبد
create or replace function public.alert_episodes_drop_orphan()
returns trigger
language plpgsql
set search_path to ''
as $$
begin
  delete from public.alert_episodes where id = new.id;
  return null;
end;
$$;
revoke execute on function public.alert_episodes_drop_orphan() from public, anon, authenticated;
create trigger alert_episodes_drop_orphan after update of user_id on public.alert_episodes
  for each row when (new.user_id is null and new.store_id is null) execute function public.alert_episodes_drop_orphan();
