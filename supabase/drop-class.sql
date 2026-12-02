-- 学生目標管理システム: the クラス column is no longer used anywhere — remove it.
alter table public.students drop column if exists class_name;
