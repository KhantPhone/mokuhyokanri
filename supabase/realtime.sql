-- 学生目標管理システム: let the admin dashboard update by itself (no reload) when students send a page.
-- (Realtime still follows the access rules: only staff receive other students' changes.)
alter publication supabase_realtime add table public.site_profiles, public.reflections;
