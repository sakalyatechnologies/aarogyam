-- Staff chat files past retention (365 days, class chat_attachments) leave storage and the table, so
-- the message that carried one can be purged by app.purge_chat_messages too. Expand only: two new
-- functions. The job lists expired files, deletes their bytes, then tells the database which went.
set local lock_timeout = '5s';

create function app.expired_chat_attachments(p_cutoff timestamptz, p_limit int)
  returns table (org_id uuid, id uuid)
  language sql stable security definer set search_path = ''
  as $$
    select a.org_id, a.id from aarogyam.chat_attachments a
    where a.created_at < p_cutoff
    order by a.created_at, a.id
    limit greatest(p_limit, 0)
  $$;

create function app.forget_chat_attachments(p_org uuid[], p_ids uuid[])
  returns int
  language plpgsql volatile security definer set search_path = ''
  as $$
  declare
    v_forgotten int;
  begin
    -- The message stays only as an emptied, deleted one: it has no text, and the file is gone, so
    -- the next purge_chat_messages run removes it (it is past the cutoff too).
    with gone as (
      delete from aarogyam.chat_attachments a
      using unnest(p_org, p_ids) as k (org_id, id)
      where a.org_id = k.org_id and a.id = k.id
        -- Never a file inside its retention, whatever the caller passes (class chat_attachments).
        and a.created_at < now() - interval '365 days'
      returning a.org_id, a.message_id
    ), emptied as (
      update aarogyam.chat_messages m
      set has_attachment = false, body = null, deleted_at = coalesce(m.deleted_at, now())
      from gone g
      where m.org_id = g.org_id and m.id = g.message_id
      returning 1
    )
    select count(*)::int into v_forgotten from gone;
    return v_forgotten;
  end
  $$;

revoke execute on function app.expired_chat_attachments(timestamptz, int) from public;
revoke execute on function app.forget_chat_attachments(uuid[], uuid[]) from public;
grant execute on function app.expired_chat_attachments(timestamptz, int) to aarogyam_api;
grant execute on function app.forget_chat_attachments(uuid[], uuid[]) to aarogyam_api;
