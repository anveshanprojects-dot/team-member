begin;

alter table public.conversation_members
  add column if not exists archived_at timestamptz;

create or replace function public.get_my_archived_conversations()
returns table (conversation_id uuid, archived_at timestamptz)
language sql stable security definer set search_path = public, pg_temp
as $$
  select cm.conversation_id, cm.archived_at
  from public.conversation_members cm
  where auth.uid() is not null and cm.user_id = auth.uid() and cm.archived_at is not null
$$;

create or replace function public.prevent_archiving_other_members()
returns trigger language plpgsql set search_path = public, pg_temp
as $$
begin
  if new.archived_at is distinct from old.archived_at and auth.uid() is distinct from new.user_id then
    raise exception 'You can only archive your own conversations.';
  end if;
  return new;
end;
$$;

drop trigger if exists conversation_members_archive_owner on public.conversation_members;
create trigger conversation_members_archive_owner
before update of archived_at on public.conversation_members
for each row execute function public.prevent_archiving_other_members();

grant update (archived_at) on public.conversation_members to authenticated;
revoke select on public.conversation_members from public, anon, authenticated;
grant select (conversation_id, user_id, role, joined_at, last_read_at)
on public.conversation_members to authenticated;
revoke all on function public.get_my_archived_conversations() from public, anon;
grant execute on function public.get_my_archived_conversations() to authenticated;
revoke all on function public.prevent_archiving_other_members() from public, anon, authenticated;

commit;
