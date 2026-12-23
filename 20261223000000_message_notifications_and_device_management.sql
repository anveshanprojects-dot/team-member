begin;

alter table public.notification_preferences
  add column if not exists message_notifications_enabled boolean not null default true;

alter table public.push_subscriptions
  add column if not exists device_name text not null default 'Browser device';

create index if not exists notifications_user_unread_idx
  on public.notifications (user_id, created_at desc)
  where read_at is null;

alter table public.notifications replica identity full;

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
  and not (
    target_conversation is not null
    and not is_group_notification
    and not coalesce(p.message_notifications_enabled, true)
  )
  from (select 1) as singleton
  left join public.notification_preferences p on p.user_id = target_user
$$;

commit;
