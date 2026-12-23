begin;

create table if not exists public.notification_preferences (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  in_app_enabled boolean not null default true,
  browser_push_enabled boolean not null default false,
  sound_enabled boolean not null default false,
  group_notifications_enabled boolean not null default true,
  show_preview boolean not null default true,
  dnd_enabled boolean not null default false,
  dnd_until timestamptz,
  muted_conversation_ids uuid[] not null default '{}'::uuid[],
  updated_at timestamptz not null default now()
);

create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  token text not null unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.notifications
  add column if not exists push_attempts integer not null default 0,
  add column if not exists push_lease_until timestamptz,
  add column if not exists push_sent_at timestamptz;

create index if not exists push_subscriptions_user_idx
  on public.push_subscriptions (user_id);
create unique index if not exists notifications_message_recipient_unique
  on public.notifications (user_id, ((data ->> 'message_id')))
  where data ? 'message_id';
create unique index if not exists notifications_event_recipient_unique
  on public.notifications (user_id, ((data ->> 'event_id')))
  where data ? 'event_id';

alter table public.notification_preferences enable row level security;
alter table public.push_subscriptions enable row level security;

drop policy if exists "Users read own notification preferences" on public.notification_preferences;
drop policy if exists "Users create own notification preferences" on public.notification_preferences;
drop policy if exists "Users update own notification preferences" on public.notification_preferences;

create policy "Users read own notification preferences" on public.notification_preferences
  for select to authenticated using (user_id = auth.uid());
create policy "Users create own notification preferences" on public.notification_preferences
  for insert to authenticated with check (user_id = auth.uid());
create policy "Users update own notification preferences" on public.notification_preferences
  for update to authenticated using (user_id = auth.uid()) with check (user_id = auth.uid());
revoke all on public.push_subscriptions from public, anon, authenticated;
grant all on public.push_subscriptions to service_role;
grant select, insert, update on public.notification_preferences to authenticated;
revoke all on public.notification_preferences from anon;
revoke insert on public.notifications from public, anon, authenticated;
grant all on public.notifications to service_role;
grant all on public.notification_preferences to service_role;

insert into public.notification_preferences (user_id)
select id from public.profiles
on conflict (user_id) do nothing;

create or replace function public.create_notification_preferences()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  insert into public.notification_preferences (user_id)
  values (new.id)
  on conflict (user_id) do nothing;
  return new;
end;
$$;

drop trigger if exists profile_notification_preferences on public.profiles;
create trigger profile_notification_preferences
after insert on public.profiles
for each row execute function public.create_notification_preferences();

create or replace function public.can_receive_notification(
  target_user uuid,
  target_conversation uuid default null,
  is_group_notification boolean default false
)
returns boolean language sql stable security definer set search_path = public, pg_temp
as $$
  select not (
    coalesce(p.dnd_enabled, false)
    and (p.dnd_until is null or p.dnd_until > now())
  )
  and not (
    target_conversation is not null
    and target_conversation = any(coalesce(p.muted_conversation_ids, '{}'::uuid[]))
  )
  and not (
    is_group_notification
    and not coalesce(p.group_notifications_enabled, true)
  )
  from (select 1) as singleton
  left join public.notification_preferences p on p.user_id = target_user
$$;

create or replace function public.notify_friend_request()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if new.status = 'pending'
    and public.can_receive_notification(new.receiver_id) then
    insert into public.notifications (user_id, actor_id, type, title, body, data)
    values (
      new.receiver_id,
      new.sender_id,
      'friend_request',
      'New friend request',
      (select coalesce(full_name, 'Someone') || ' sent you a friend request.' from public.profiles where id = new.sender_id),
      jsonb_build_object('request_id', new.id)
    )
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.notify_friend_request_accepted()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
begin
  if old.status = 'pending' and new.status = 'accepted'
    and public.can_receive_notification(new.sender_id) then
    insert into public.notifications (user_id, actor_id, type, title, body, data)
    values (
      new.sender_id,
      new.receiver_id,
      'friend_acceptance',
      'Friend request accepted',
      (select coalesce(full_name, 'Someone') || ' accepted your friend request.' from public.profiles where id = new.receiver_id),
      jsonb_build_object('request_id', new.id)
    )
    on conflict do nothing;
  end if;
  return new;
end;
$$;

drop trigger if exists friend_request_accepted_notification on public.friend_requests;
create trigger friend_request_accepted_notification
after update of status on public.friend_requests
for each row execute function public.notify_friend_request_accepted();

create or replace function public.notify_group_member_added()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare group_row public.conversations%rowtype;
begin
  select * into group_row from public.conversations where id = new.conversation_id;
  if group_row.is_group
    and new.user_id <> group_row.created_by
    and public.can_receive_notification(new.user_id, new.conversation_id, true) then
    insert into public.notifications (user_id, actor_id, type, title, body, data)
    values (
      new.user_id,
      auth.uid(),
      'group_invitation',
      'Added to a group',
      'You were added to ' || coalesce(group_row.name, 'a group') || '.',
      jsonb_build_object('conversation_id', new.conversation_id)
    )
    on conflict do nothing;
  end if;
  return new;
end;
$$;

create or replace function public.notify_new_message()
returns trigger language plpgsql security definer set search_path = public, pg_temp
as $$
declare
  conversation_row public.conversations%rowtype;
  sender_name text;
  message_preview text;
  recipient record;
  notification_title text;
  notification_body text;
  notification_type text;
begin
  update public.conversations set updated_at = new.created_at where id = new.conversation_id;
  select * into conversation_row from public.conversations where id = new.conversation_id;
  select coalesce(full_name, 'Someone') into sender_name
    from public.profiles where id = new.sender_id;
  message_preview := case
    when new.type = 'text' then left(new.content, 120)
    when new.type = 'image' then 'Sent a photo'
    when new.type = 'audio' then 'Sent a voice message'
    when new.type = 'video' then 'Sent a video'
    else 'Sent a file'
  end;
  notification_type := case when conversation_row.is_group then 'group_message' else 'message' end;

  for recipient in
    select cm.user_id, coalesce(np.show_preview, true) as show_preview
    from public.conversation_members cm
    left join public.notification_preferences np on np.user_id = cm.user_id
    where cm.conversation_id = new.conversation_id
      and cm.user_id <> new.sender_id
      and public.can_receive_notification(cm.user_id, new.conversation_id, conversation_row.is_group)
  loop
    if conversation_row.is_group then
      notification_title := 'New message in ' || coalesce(conversation_row.name, 'group');
      notification_body := case
        when recipient.show_preview then sender_name || ': ' || message_preview
        else 'New group message'
      end;
    else
      notification_title := sender_name;
      notification_body := case
        when recipient.show_preview then message_preview
        else 'You have a new message'
      end;
    end if;

    insert into public.notifications (user_id, actor_id, type, title, body, data)
    values (
      recipient.user_id,
      new.sender_id,
      notification_type,
      notification_title,
      notification_body,
      jsonb_build_object(
        'conversation_id', new.conversation_id,
        'message_id', new.id,
        'group', conversation_row.is_group
      )
    )
    on conflict do nothing;
  end loop;
  return new;
end;
$$;

create or replace function public.claim_notification_push(target_notification uuid)
returns setof public.notifications
language sql security definer set search_path = public, pg_temp
as $$
  update public.notifications
  set push_attempts = push_attempts + 1,
      push_lease_until = now() + interval '2 minutes'
  where id = target_notification
    and push_sent_at is null
    and push_attempts < 5
    and (push_lease_until is null or push_lease_until < now())
  returning *;
$$;

revoke all on function public.create_notification_preferences() from public, anon, authenticated;
revoke all on function public.can_receive_notification(uuid, uuid, boolean) from public, anon, authenticated;
revoke all on function public.notify_friend_request_accepted() from public, anon, authenticated;
revoke all on function public.claim_notification_push(uuid) from public, anon, authenticated;
grant execute on function public.claim_notification_push(uuid) to service_role;

do $$
begin
  alter publication supabase_realtime add table public.notification_preferences;
exception when duplicate_object or undefined_object then null;
end;
$$;

commit;
