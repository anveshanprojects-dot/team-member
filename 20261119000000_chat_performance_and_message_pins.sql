begin;

alter table public.messages
  add column if not exists is_pinned boolean not null default false,
  add column if not exists pinned_by uuid references public.profiles(id) on delete set null,
  add column if not exists pinned_at timestamptz;

create or replace function public.get_conversation_summaries()
returns table (
  conversation_id uuid,
  last_message_id uuid,
  last_message_content text,
  last_message_created_at timestamptz,
  last_message_sender_id uuid,
  unread_count bigint
)
language sql stable security definer set search_path = public, pg_temp
as $$
  select c.id, latest.id, latest.content, latest.created_at, latest.sender_id,
    (
      select count(*) from public.messages unread
      where unread.conversation_id = c.id
        and unread.deleted_at is null
        and unread.sender_id <> auth.uid()
        and (cm.last_read_at is null or unread.created_at > cm.last_read_at)
    )::bigint
  from public.conversation_members cm
  join public.conversations c on c.id = cm.conversation_id
  left join lateral (
    select m.id, m.content, m.created_at, m.sender_id
    from public.messages m
    where m.conversation_id = c.id and m.deleted_at is null
    order by m.created_at desc, m.id desc
    limit 1
  ) latest on true
  where auth.uid() is not null and cm.user_id = auth.uid()
$$;

create or replace function public.toggle_message_pin(target_message uuid)
returns boolean language plpgsql security definer set search_path = public, pg_temp
as $$
declare target public.messages%rowtype;
begin
  if auth.uid() is null then raise exception 'Authentication required'; end if;
  select * into target from public.messages m
  where m.id = target_message
    and m.deleted_at is null
    and public.is_conversation_member(m.conversation_id)
  for update;
  if not found then raise exception 'Message not found'; end if;

  if target.is_pinned then
    update public.messages set is_pinned = false, pinned_by = null, pinned_at = null where id = target.id;
    return false;
  end if;

  update public.messages
  set is_pinned = true, pinned_by = auth.uid(), pinned_at = now()
  where id = target.id;
  return true;
end;
$$;

revoke all on function public.toggle_message_pin(uuid) from public, anon;
grant execute on function public.toggle_message_pin(uuid) to authenticated;
revoke all on function public.get_conversation_summaries() from public, anon;
grant execute on function public.get_conversation_summaries() to authenticated;

do $$
begin
  alter publication supabase_realtime add table public.messages;
exception when duplicate_object or undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.message_reactions;
exception when duplicate_object or undefined_object then null;
end;
$$;

do $$
begin
  alter publication supabase_realtime add table public.message_receipts;
exception when duplicate_object or undefined_object then null;
end;
$$;

commit;
