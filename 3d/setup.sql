-- 3D 도면 보기용 Supabase 설정. SQL Editor 에 통째로 붙여넣고 Run (여러 번 실행해도 안전).
-- 나라장터(nara) 가입 승인과는 별개입니다. 아래 목록에 넣은 계정만 3D 파일을 받을 수 있습니다.

create table if not exists public.model_viewers (
  user_id uuid primary key references auth.users on delete cascade,
  note text default '',
  created_at timestamptz not null default now()
);
-- 정책이 없으므로 브라우저에서는 이 목록을 읽거나 바꿀 수 없음 (대시보드에서만 관리)
alter table public.model_viewers enable row level security;

create or replace function public.is_model_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from model_viewers where user_id = auth.uid())
$$;

-- 3D 파일 비공개 저장공간
insert into storage.buckets (id, name, public) values ('models', 'models', false)
  on conflict (id) do update set public = false;

drop policy if exists "models viewer read" on storage.objects;
create policy "models viewer read" on storage.objects for select to authenticated
  using (bucket_id = 'models' and public.is_model_viewer());

-- 볼 사람 추가: Authentication > Users > Add user 로 계정을 만든 뒤, 이메일을 바꿔 실행
-- insert into public.model_viewers (user_id, note)
--   select id, email from auth.users where email = 'name@victex.co.kr' on conflict do nothing;

-- 볼 사람 빼기
-- delete from public.model_viewers where user_id in (select id from auth.users where email = 'name@victex.co.kr');
