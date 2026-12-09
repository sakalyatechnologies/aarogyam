-- Link patient_arrived notifications directly to the checked-in patient's profile (/patients/<id>,
-- UUID only, never PHI/names), so tapping a closed-app push or foreground banner opens that
-- patient's profile immediately.
-- Expand only: replaces the queue_token_insert_notify trigger function.
set local lock_timeout = '5s';

create or replace function app.queue_token_insert_notify() returns trigger
  language plpgsql set search_path = ''
  as $$
  begin
    if new.status = 'waiting' then
      -- The arrival is the push for a new token: the waiting row starts as pushed, and only a
      -- Remind (which clears pushed_at) or the safety-net job pushes patient_waiting.
      insert into aarogyam.staff_notifications (org_id, kind, queue_token_id, href, audience, pushed_at)
      values (new.org_id, 'patient_waiting', new.id, '/queue', 'doctor', now())
      on conflict (org_id, queue_token_id, kind) where queue_token_id is not null do nothing;
      insert into aarogyam.staff_notifications
        (org_id, kind, queue_token_id, href, audience, handled_at, handled_by, pushed_at)
      select new.org_id, 'patient_arrived', new.id, '/patients/' || new.patient_id::text, 'doctor',
             case when own.is_own then now() end,
             case when own.is_own then app.chat_member_id() end,
             case when own.is_own then now() end
      from (select exists (
              select 1 from aarogyam.practitioners p
              where p.org_id = new.org_id and p.id = new.practitioner_id
                and p.membership_id is not distinct from app.chat_member_id()
                and p.membership_id is not null) as is_own) own
      on conflict (org_id, queue_token_id, kind) where queue_token_id is not null do nothing;
    end if;
    return null;
  end
  $$;
