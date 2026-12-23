alter table public.conversations
  add column if not exists is_public boolean not null default false;

create or replace function public.is_platform_admin()
returns boolean
language sql
stable
security definer
set search_path = public, auth, pg_temp
as $$
  select coalesce(auth.jwt() -> 'app_metadata' ->> 'platform_role' = 'admin', false)
$$;

drop policy if exists "Members view conversations" on public.conversations;
create policy "Members view conversations" on public.conversations
for select to authenticated using (
  public.is_conversation_member(id)
  or created_by = auth.uid()
  or (is_group and is_public)
  or public.is_platform_admin()
);

grant select on public.conversations to authenticated;
grant insert (name, description, is_group, created_by, is_public) on public.conversations to authenticated;
grant update (is_public) on public.conversations to authenticated;

create or replace function public.join_public_group(group_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if auth.uid() is null then
    raise exception 'Authentication is required.';
  end if;
  if not exists (
    select 1 from public.conversations
    where id = group_id and is_group and is_public
  ) then
    raise exception 'This public group is no longer available.';
  end if;
  insert into public.conversation_members (conversation_id, user_id, role)
  values (group_id, auth.uid(), 'member')
  on conflict (conversation_id, user_id) do nothing;
end;
$$;

create table if not exists public.message_reports (
  id uuid primary key default gen_random_uuid(),
  message_id uuid references public.messages(id) on delete set null,
  reporter_id uuid not null references public.profiles(id) on delete cascade default auth.uid(),
  message_sender_id uuid references public.profiles(id) on delete set null,
  conversation_id uuid references public.conversations(id) on delete set null,
  message_content text not null,
  reason text not null check (char_length(trim(reason)) between 1 and 500),
  status text not null default 'open' check (status in ('open', 'dismissed', 'removed')),
  created_at timestamptz not null default now(),
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  unique (message_id, reporter_id)
);

create index if not exists message_reports_status_created_idx
  on public.message_reports (status, created_at desc);

alter table public.message_reports enable row level security;

create or replace function public.populate_message_report_snapshot()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare target public.messages%rowtype;
begin
  if auth.uid() is null or new.reporter_id is distinct from auth.uid() then
    raise exception 'You can only report a message for your own account.';
  end if;
  select * into target from public.messages where id = new.message_id;
  if not found or not public.is_conversation_member(target.conversation_id) then
    raise exception 'This message is no longer available.';
  end if;
  if target.sender_id = auth.uid() then
    raise exception 'You cannot report your own message.';
  end if;
  new.message_sender_id := target.sender_id;
  new.conversation_id := target.conversation_id;
  new.message_content := target.content;
  return new;
end;
$$;

drop trigger if exists message_reports_snapshot_before_insert on public.message_reports;
create trigger message_reports_snapshot_before_insert
before insert on public.message_reports
for each row execute function public.populate_message_report_snapshot();

create policy "Reporters and platform admins view reports" on public.message_reports
for select to authenticated
using (reporter_id = auth.uid() or public.is_platform_admin());
create policy "Users report other members messages" on public.message_reports
for insert to authenticated
with check (reporter_id = auth.uid());
grant select on public.message_reports to authenticated;
grant insert (message_id, reason) on public.message_reports to authenticated;

create or replace function public.admin_get_stats()
returns table (total_users bigint, total_groups bigint, total_messages bigint, open_reports bigint)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  return query
  select
    (select count(*) from auth.users),
    (select count(*) from public.conversations where is_group),
    (select count(*) from public.messages),
    (select count(*) from public.message_reports where status = 'open');
end;
$$;

create or replace function public.admin_get_users(search_query text default null, result_limit integer default 100)
returns table (
  id uuid,
  email text,
  username text,
  full_name text,
  user_id text,
  avatar_url text,
  created_at timestamptz,
  is_banned boolean
)
language plpgsql
stable
security definer
set search_path = public, auth, pg_temp
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  return query
  select p.id, u.email::text, p.username, p.full_name, p.user_id, p.avatar_url,
    p.created_at, coalesce(u.banned_until > now(), false)
  from public.profiles p
  join auth.users u on u.id = p.id
  where search_query is null
    or p.username ilike '%' || search_query || '%'
    or p.full_name ilike '%' || search_query || '%'
    or u.email ilike '%' || search_query || '%'
  order by p.created_at desc
  limit greatest(1, least(result_limit, 200));
end;
$$;

create or replace function public.admin_get_groups()
returns table (
  conversation_id uuid,
  name text,
  description text,
  is_public boolean,
  member_count bigint,
  created_at timestamptz
)
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  return query
  select c.id, c.name, c.description, c.is_public, count(m.user_id), c.created_at
  from public.conversations c
  left join public.conversation_members m on m.conversation_id = c.id
  where c.is_group
  group by c.id
  order by c.created_at desc
  limit 200;
end;
$$;

create or replace function public.admin_set_group_visibility(group_id uuid, make_public boolean)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  update public.conversations
  set is_public = make_public
  where id = group_id and is_group;
  if not found then
    raise exception 'Group not found.';
  end if;
end;
$$;

create or replace function public.admin_delete_group(group_id uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  delete from public.conversations where id = group_id and is_group;
  if not found then
    raise exception 'Group not found.';
  end if;
end;
$$;

create or replace function public.admin_review_message_report(report_id uuid, action text)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare target public.message_reports%rowtype;
begin
  if not public.is_platform_admin() then
    raise exception 'Platform administrator permission is required.';
  end if;
  if action not in ('dismiss', 'remove') then
    raise exception 'Unsupported report action.';
  end if;
  select * into target from public.message_reports where id = report_id for update;
  if not found or target.status <> 'open' then
    raise exception 'This report is no longer open.';
  end if;
  if action = 'remove' and target.message_id is not null then
    update public.messages
    set deleted_at = coalesce(deleted_at, now()),
        content = 'This message was removed by an administrator.',
        type = 'text',
        attachment_url = null,
        reply_to = null,
        forwarded_from = null
    where id = target.message_id;
  end if;
  update public.message_reports
  set status = case when action = 'remove' then 'removed' else 'dismissed' end,
      reviewed_by = auth.uid(),
      reviewed_at = now()
  where id = report_id;
end;
$$;

revoke all on function public.is_platform_admin() from public, anon;
revoke all on function public.join_public_group(uuid) from public, anon;
revoke all on function public.populate_message_report_snapshot() from public, anon, authenticated;
revoke all on function public.admin_get_stats() from public, anon;
revoke all on function public.admin_get_users(text, integer) from public, anon;
revoke all on function public.admin_get_groups() from public, anon;
revoke all on function public.admin_set_group_visibility(uuid, boolean) from public, anon;
revoke all on function public.admin_delete_group(uuid) from public, anon;
revoke all on function public.admin_review_message_report(uuid, text) from public, anon;

grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.join_public_group(uuid) to authenticated;
grant execute on function public.admin_get_stats() to authenticated;
grant execute on function public.admin_get_users(text, integer) to authenticated;
grant execute on function public.admin_get_groups() to authenticated;
grant execute on function public.admin_set_group_visibility(uuid, boolean) to authenticated;
grant execute on function public.admin_delete_group(uuid) to authenticated;
grant execute on function public.admin_review_message_report(uuid, text) to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.message_reports;
exception when duplicate_object or undefined_object then null;
end;
$$;
