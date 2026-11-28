-- Staff chat leftovers (docs/backlog.md, "Staff chat"): push for new messages and the retention
-- purge of old ones. Renaming and archiving a group need no schema change (0391 grants both).
--   - chat_messages.pushed_at: set by the push job when it claims a message. Only messages from
--     the last 30 minutes are claimed, so the null pointers on older rows are never touched and a
--     newly enabled sender never blasts a backlog. Excluded from the change history.
--   - app.claim_chat_push: claims new messages and returns, per conversation, the users to push:
--     its active members other than the author, not muted, the group not archived, with an active
--     membership and user, chat.use in their role, in an open clinic. IDs only, never text.
--   - app.purge_chat_messages: deletes messages posted before the cutoff in every clinic (the
--     retention class chat_messages, 365 days). A message carrying a file is kept until the file
--     purge removes its bytes from storage. A read pointer at a purged message moves back to the
--     newest message kept before it, so the unread count is unchanged.
-- Both are definers for the worker's connection; app_user (and so a support grant) gains nothing.
-- Expand only: a nullable column, an index and two functions.
set local lock_timeout = '5s';

alter table aarogyam.chat_messages add column pushed_at timestamptz;
-- The push job's queue: recent messages not claimed yet.
create index chat_messages_unpushed on aarogyam.chat_messages (created_at)
  where pushed_at is null;
-- The purge walks messages by age.
create index chat_messages_created on aarogyam.chat_messages (created_at);
-- Marking a message pushed is not a change worth a history row.
update audit.audit_config set exclude = array_append(exclude, 'pushed_at')
  where table_name = 'aarogyam.chat_messages';

create function app.claim_chat_push(p_now timestamptz, p_limit int)
  returns table (org_id uuid, conversation_id uuid, user_ids uuid[])
  language sql volatile security definer set search_path = ''
  as $$
    with due as (
      select m.org_id, m.id from aarogyam.chat_messages m
      where m.pushed_at is null and m.created_at > p_now - interval '30 minutes'
      order by m.created_at
      limit least(greatest(coalesce(p_limit, 200), 1), 500)
      for update skip locked
    ),
    marked as (
      update aarogyam.chat_messages m set pushed_at = p_now
      from due where m.org_id = due.org_id and m.id = due.id
      returning m.org_id, m.conversation_id, m.author_membership_id, m.deleted_at
    )
    select k.org_id, k.conversation_id, array_agg(distinct u.id order by u.id)
    from marked k
    join aarogyam.conversations c on c.org_id = k.org_id and c.id = k.conversation_id
    join aarogyam.organizations o on o.id = k.org_id
    join aarogyam.conversation_members cm
      on cm.org_id = k.org_id and cm.conversation_id = k.conversation_id
    join aarogyam.memberships ms on ms.org_id = cm.org_id and ms.id = cm.membership_id
    join aarogyam.users u on u.id = ms.user_id
    where k.deleted_at is null and c.archived_at is null and o.status in ('trial', 'active')
      and cm.left_at is null and not cm.muted and cm.membership_id <> k.author_membership_id
      and ms.status = 'active' and u.status = 'active'
      and exists (select 1 from aarogyam.role_permissions rp
                  where rp.org_id = ms.org_id and rp.role_id = ms.role_id
                    and rp.permission = 'chat.use')
    group by k.org_id, k.conversation_id
  $$;

create function app.purge_chat_messages(p_cutoff timestamptz)
  returns int
  language plpgsql volatile security definer set search_path = ''
  as $$
  declare
    v_deleted int;
  begin
    -- A pointer at a purged message moves back to the newest message kept before it (one with a
    -- file), or to none: either way the same messages stay unread.
    update aarogyam.conversation_members cm set last_read_message_id = (
      select k.id from aarogyam.chat_messages k
      where k.org_id = cm.org_id and k.conversation_id = cm.conversation_id
        and k.id < cm.last_read_message_id and (k.created_at >= p_cutoff or k.has_attachment)
      order by k.id desc limit 1)
    from aarogyam.chat_messages m
    where m.org_id = cm.org_id and m.conversation_id = cm.conversation_id
      and m.id = cm.last_read_message_id and m.created_at < p_cutoff
      and not m.has_attachment;
    with gone as (
      delete from aarogyam.chat_messages m
      where m.created_at < p_cutoff and not m.has_attachment
      returning 1
    )
    select count(*)::int into v_deleted from gone;
    return v_deleted;
  end
  $$;

revoke execute on function app.claim_chat_push(timestamptz, int) from public;
revoke execute on function app.purge_chat_messages(timestamptz) from public;
grant execute on function app.claim_chat_push(timestamptz, int) to aarogyam_api;
grant execute on function app.purge_chat_messages(timestamptz) to aarogyam_api;
