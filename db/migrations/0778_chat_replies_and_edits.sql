-- Staff chat replies and message editing (expand-only, backward-compatible with older clients):
--   * reply_to_id: references another message in the same org & conversation.
--   * edited_at: set when the author edits a message's text.
-- Also updates app.purge_chat_messages to clear reply_to_id references before deleting expired
-- rows so retention purges never violate the foreign key.
set local lock_timeout = '5s';

alter table aarogyam.chat_messages
  add column reply_to_id uuid,
  add column edited_at timestamptz,
  add constraint chat_messages_reply_not_self check (reply_to_id is null or reply_to_id <> id),
  add constraint chat_messages_reply_fk
    foreign key (org_id, conversation_id, reply_to_id)
    references aarogyam.chat_messages (org_id, conversation_id, id);

create index chat_messages_reply_to
  on aarogyam.chat_messages (org_id, conversation_id, reply_to_id)
  where reply_to_id is not null;

grant update (edited_at) on aarogyam.chat_messages to app_user;

create or replace function app.purge_chat_messages(p_cutoff timestamptz)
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

    -- Clear reply links from surviving messages to messages being purged.
    update aarogyam.chat_messages child set reply_to_id = null
    from aarogyam.chat_messages parent
    where child.org_id = parent.org_id
      and child.conversation_id = parent.conversation_id
      and child.reply_to_id = parent.id
      and parent.created_at < p_cutoff
      and not parent.has_attachment;

    with gone as (
      delete from aarogyam.chat_messages m
      where m.created_at < p_cutoff and not m.has_attachment
      returning 1
    )
    select count(*)::int into v_deleted from gone;
    return v_deleted;
  end
  $$;
