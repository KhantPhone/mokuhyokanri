-- 学生目標管理システム: each student's team and work, from the 学生基本情報 Excel.
-- Stored on the student's own row (teams are grouped in the page code).
alter table public.students
  add column if not exists team_name  text,     -- チーム名
  add column if not exists work_title text;     -- 制作物のタイトル

-- マイページ: a student may read only their own row, so this lists just the names / numbers of the
-- members of their own team (same 学年). It returns nothing else.
create or replace function public.my_team_members()
  returns table (student_no text, name text)
  language sql stable security definer set search_path = public
  as $$
    select s.student_no, s.name
    from public.students s
    join public.students me on me.user_id = auth.uid()
    where me.team_name is not null
      and s.team_name = me.team_name
      and s.gakunen is not distinct from me.gakunen
    order by s.student_no
  $$;
revoke all on function public.my_team_members() from public;
grant execute on function public.my_team_members() to authenticated;
