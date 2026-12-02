-- 学生目標管理システム: who can read what.
-- staff (admin / team) read everything; a student reads only their own row; nobody without a login reads anything.
-- Writes come only from the secret key (the student import script); the student form will add its own rule later.

-- ---------- staff: logins that count as admin or team ----------
create table if not exists public.staff (
  user_id    uuid primary key references auth.users(id) on delete cascade,
  role       text not null default 'team' check (role in ('admin', 'team')),
  created_at timestamptz not null default now()
);
alter table public.staff enable row level security;
drop policy if exists "staff can read own role" on public.staff;
create policy "staff can read own role" on public.staff
  for select to authenticated using (user_id = auth.uid());
revoke all on public.staff from anon;

create or replace function public.is_staff() returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.staff where user_id = auth.uid()) $$;

-- ---------- students: the existing table gets its columns ----------
alter table public.students
  add column if not exists user_id    uuid unique references auth.users(id) on delete set null,
  add column if not exists student_no text unique,
  add column if not exists name       text,
  add column if not exists email      text unique,
  add column if not exists gakunen    smallint check (gakunen in (1, 2)),
  add column if not exists entered_at timestamptz;   -- null = 未入力
alter table public.students enable row level security;
drop policy if exists "own row or staff" on public.students;
create policy "own row or staff" on public.students
  for select to authenticated using (user_id = auth.uid() or public.is_staff());
revoke all on public.students from anon;

-- ---------- visitors: staff only (students and strangers read nothing) ----------
alter table public.visitors enable row level security;
drop policy if exists "team can read visitors" on public.visitors;
drop policy if exists "team members can read visitors" on public.visitors;
drop policy if exists "staff can read visitors" on public.visitors;
create policy "staff can read visitors" on public.visitors
  for select to authenticated using (public.is_staff());
revoke select on public.visitors from anon;

-- ---------- the shared admin login ----------
insert into public.staff (user_id, role)
  select id, 'admin' from auth.users where email = 'dmin3@admin.mokuhyo-kanri.app'
  on conflict (user_id) do update set role = 'admin';
