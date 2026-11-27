create table if not exists public.tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 120),
  description text not null default '' check (char_length(btrim(description)) <= 300),
  completed boolean not null default false,
  created_at bigint not null default ((extract(epoch from now()) * 1000)::bigint)
);

alter table public.tasks enable row level security;

grant usage on schema public to anon;
grant select, insert, update, delete on public.tasks to anon;

drop policy if exists public_tasks_all on public.tasks;
create policy public_tasks_all
  on public.tasks
  for all
  to anon
  using (true)
  with check (true);
