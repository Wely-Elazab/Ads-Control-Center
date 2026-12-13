-- حذف ربط المتجر (المرحلة ب — ١٣ ديسمبر ٢٠٢٦، بموافقة صاحب المنتج): الكود اتشال في d57df8a (أفعال store.connect وstore.disconnect
-- وstore.link.accounts وstore.fetch، وCloudflare Live/api/store-fetch.js، وconnect.ts وmetastore.ts)، فنسخ الربط المقفولة مبقاش ليها أي
-- استخدام. من غير طلب إلغاء عند Google أو Snapchat: إلغاء Google بيشيل كل صلاحيات Ads Center عند نفس الشخص (ربطه الشخصي كمان)،
-- وSnapchat مالهاش طريقة إلغاء — ومسح نسختنا كفاية: مفتاح فكّها عند Cloudflare بس، ومن غير الصف مفيش حد معاه الصلاحية.
-- الترتيب مهم: purge_store_data دالة SQL، وPostgres مش بيسجّل إنها بتستخدم الجدول — لو الجدول اتشال الأول، مهمة التنظيف اليومية
-- (purge-store-data-daily ٠٣:٤١) كانت هتقع كل يوم. فالدالة بتتغيّر الأول (زي 20261128103849_stores_team.sql بالظبط)، وبعدين الجدول.
create or replace function public.purge_store_data()
returns void
language sql
security definer
set search_path to ''
as $$
  delete from public.store_invites
   where accepted_at < now() - interval '30 days' or revoked_at < now() - interval '30 days' or expires_at < now() - interval '30 days';
  delete from public.store_audit where at < now() - interval '12 months';
$$;
revoke execute on function public.purge_store_data() from public, anon, authenticated;

drop table public.store_connections;

-- مفتاح المُشغّل من قاعدة البيانات كان لطلبات الفريق بربط المتجر بس (Live/api/store-fetch.js). الملخص بالبريد بياخد المفتاح من هيدر
-- pg_cron زي الأول، والسر نفسه (runner_key في الـ Vault) فاضل له
drop function public.runner_key_get();

-- سجل الفريق: 'connect' و'disconnect' فاضلين مسموحين في store_audit_action_check — فيه ٦ سطور قديمة من الربط (٢٨ نوفمبر – ٢ ديسمبر
-- ٢٠٢٦) بتتمسح لوحدها بعد ١٢ شهر، والأداة بتعرضها بمفاتيح team.log.connect/disconnect
