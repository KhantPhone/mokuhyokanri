-- 学生目標管理システム: the 入力 form (ワークショップ 1–3).
--   site_profiles … pages 1 + 2 (学生について / 作品について), one row per student — for the official site
--   reflections   … page 3 (制作について), dated rows (one per student for now; several later)
--   storage bucket "kv" … each student's KV image (JPG, full quality) at kv/<学籍番号>/kv.jpg
-- A student can read / write only their own rows and their own KV; staff (admin / team) can read everything.

-- ---------- pages 1 + 2 ----------
create table if not exists public.site_profiles (
  id            bigint generated always as identity primary key,
  student_id    bigint not null unique references public.students(id) on delete cascade,
  -- page 1: 学生について
  job           text,   -- 目指している職種
  job_vision    text,   -- その職種を通して、どんな人になりたいか
  mind          text,   -- 大切にしているマインド
  mind_detail   text,   -- マインドについて詳しく
  reason        text,   -- Webデザイン科で頑張ろうと思ったきっかけ
  experience    text,   -- 入学してからの経験
  future_self   text,   -- 展示会を終えた後、どんな自分になりたいか
  -- page 2: 作品について
  kv_path       text,   -- storage path of the KV (bucket "kv")
  kv_filename   text,   -- the file name the student gave it (入学年度+学籍番号下二桁_名前_kv.jpg)
  concept       text,   -- 作品のコンセプト
  highlight     text,   -- 作品の工夫点
  page1_sent_at timestamptz,
  page2_sent_at timestamptz,
  updated_at    timestamptz not null default now()
);

-- ---------- page 3 ----------
create table if not exists public.reflections (
  id          bigint generated always as identity primary key,
  student_id  bigint not null references public.students(id) on delete cascade,
  progress    text,   -- 今どこまで制作が進んでいるか
  worries     text,   -- うまくいかないこと・迷い・不安
  next_steps  text,   -- 今後進めたい作業・試したいこと・目標
  created_at  timestamptz not null default now()
);
create index if not exists reflections_student_idx on public.reflections (student_id, created_at desc);

-- is this student row the logged-in student's own?
create or replace function public.is_my_student(p_student_id bigint) returns boolean
  language sql stable security definer set search_path = public
  as $$ select exists (select 1 from public.students where id = p_student_id and user_id = auth.uid()) $$;

-- ---------- who can do what ----------
alter table public.site_profiles enable row level security;
drop policy if exists "read own or staff" on public.site_profiles;
drop policy if exists "insert own" on public.site_profiles;
drop policy if exists "update own" on public.site_profiles;
create policy "read own or staff" on public.site_profiles for select to authenticated using (public.is_my_student(student_id) or public.is_staff());
create policy "insert own" on public.site_profiles for insert to authenticated with check (public.is_my_student(student_id));
create policy "update own" on public.site_profiles for update to authenticated using (public.is_my_student(student_id)) with check (public.is_my_student(student_id));
revoke all on public.site_profiles from anon;

alter table public.reflections enable row level security;
drop policy if exists "read own or staff" on public.reflections;
drop policy if exists "insert own" on public.reflections;
create policy "read own or staff" on public.reflections for select to authenticated using (public.is_my_student(student_id) or public.is_staff());
create policy "insert own" on public.reflections for insert to authenticated with check (public.is_my_student(student_id));
revoke all on public.reflections from anon;

-- page 3 sent → the student counts as 入力済み (students.entered_at)
create or replace function public.mark_entered() returns trigger
  language plpgsql security definer set search_path = public
  as $$ begin
    update public.students set entered_at = coalesce(entered_at, now()) where id = new.student_id;
    return new;
  end $$;
drop trigger if exists reflections_mark_entered on public.reflections;
create trigger reflections_mark_entered after insert on public.reflections
  for each row execute function public.mark_entered();

-- ---------- KV images: private bucket, JPG only, up to 50 MB ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('kv', 'kv', false, 52428800, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = 52428800, allowed_mime_types = array['image/jpeg'];

-- the folder a student may use = their own 学籍番号
create or replace function public.my_student_no() returns text
  language sql stable security definer set search_path = public
  as $$ select student_no from public.students where user_id = auth.uid() $$;

drop policy if exists "kv read own or staff" on storage.objects;
drop policy if exists "kv upload own" on storage.objects;
drop policy if exists "kv replace own" on storage.objects;
drop policy if exists "kv delete own" on storage.objects;
create policy "kv read own or staff" on storage.objects for select to authenticated
  using (bucket_id = 'kv' and ((storage.foldername(name))[1] = public.my_student_no() or public.is_staff()));
create policy "kv upload own" on storage.objects for insert to authenticated
  with check (bucket_id = 'kv' and (storage.foldername(name))[1] = public.my_student_no());
create policy "kv replace own" on storage.objects for update to authenticated
  using (bucket_id = 'kv' and (storage.foldername(name))[1] = public.my_student_no())
  with check (bucket_id = 'kv' and (storage.foldername(name))[1] = public.my_student_no());
create policy "kv delete own" on storage.objects for delete to authenticated
  using (bucket_id = 'kv' and (storage.foldername(name))[1] = public.my_student_no());

-- ---------- for teammates' apps: 基本情報 + answers in one "table" ----------
-- (security_invoker: whoever reads it still only sees what they are allowed to see)
create or replace view public.students_full with (security_invoker = on) as
  select s.id, s.student_no, s.name, s.email, s.gakunen, s.team_name, s.work_title, s.entered_at,
         p.job, p.job_vision, p.mind, p.mind_detail, p.reason, p.experience, p.future_self,
         p.kv_path, p.kv_filename, p.concept, p.highlight, p.page1_sent_at, p.page2_sent_at,
         r.progress, r.worries, r.next_steps, r.created_at as reflection_at
  from public.students s
  left join public.site_profiles p on p.student_id = s.id
  left join lateral (
    select progress, worries, next_steps, created_at from public.reflections
    where student_id = s.id order by created_at desc limit 1
  ) r on true;
revoke all on public.students_full from anon;
grant select on public.students_full to authenticated;
