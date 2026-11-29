-- ربط المتجر بـ Meta (المرحلة ٣ — ٢٩ نوفمبر ٢٠٢٦): Facebook Login for Business بإعداد «Ads Center store connection» في لوحة التطبيق
-- (مفتاح «مستخدم نظام» للحسابات الإعلانية اللي المالك بيختارها في شاشة Meta بس — قراءة بس، ٦٠ يوم بتتجدد). نفس جدول الربط
-- (20261128203245_store_connections.sql): المفتاح نفسه مشفّر في sealed_ct/sealed_iv، ومدته في access_exp، ومفيش كاش (access_ct فاضي) ولا
-- رقم مدير. التصميم: Live/audit/2026-11-27-team-design.md (القسم ١٢)
alter table public.store_connections drop constraint store_connections_platform_check;
alter table public.store_connections add constraint store_connections_platform_check
  check (platform in ('google', 'snapchat', 'meta'));
