-- 学生目標管理システム: lets the login page tell "this email isn't registered" apart from "wrong password".
-- Answers only yes / no for one email; it never returns any data.
create or replace function public.login_email_exists(p_email text) returns boolean
  language sql stable security definer set search_path = public, auth
  as $$ select exists (select 1 from auth.users where lower(email) = lower(trim(p_email))) $$;

revoke all on function public.login_email_exists(text) from public;
grant execute on function public.login_email_exists(text) to anon, authenticated;
