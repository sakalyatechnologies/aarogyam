-- patient_arrived: a patient joined the queue (QR self check-in, walk-in or appointment check-in);
-- the doctor is told. Expand only.
--   * Written by the queue_token_insert_notify trigger beside patient_waiting, so all three ways in
--     get it from one place. About the token (queue_token_id, href /queue); the token number comes
--     from the token when the feed is read. IDs only, no names.
--   * Same audience as patient_waiting: the token's doctor, or the doctors on duty, or every
--     clinical.write holder (app.visit_notification_visible).
--   * patient_arrived never counts towards the unread badge or the unread list: the token's
--     patient_waiting row already does, so one patient is one unread. It is the push and banner
--     row, and it shows in the feed.
--   * A new token pushes patient_arrived only (patient_waiting is born pushed), so the doctor gets
--     one push, not two. A Remind still pushes patient_waiting again.
--   * When the doctor themselves creates the token, the row is written already handled and
--     already pushed: muted history, not unread, no push (as send_in does in 0709).
set local lock_timeout = '5s';

alter table aarogyam.staff_notifications
  drop constraint staff_notifications_kind_check,
  drop constraint staff_notifications_queue_subject,
  add constraint staff_notifications_kind_check check (kind in
    ('booking_requested', 'booking_confirmed_auto', 'booking_cancelled_by_patient', 'lab_overdue',
     'arrival', 'payment_due', 'recall_due', 'patient_waiting', 'send_in', 'collect_payment',
     'task_due', 'task_reminder', 'task_escalated', 'time_off_requested', 'time_off_decided',
     'stock_alert', 'booking_conflict', 'plan_response', 'payment_collected',
     'patient_arrived')) not valid,
  add constraint staff_notifications_queue_subject
    check ((kind in ('patient_waiting', 'send_in', 'patient_arrived')) = (queue_token_id is not null)) not valid;
alter table aarogyam.staff_notifications validate constraint staff_notifications_kind_check;
alter table aarogyam.staff_notifications validate constraint staff_notifications_queue_subject;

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
      select new.org_id, 'patient_arrived', new.id, '/queue', 'doctor',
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

create or replace function app.visit_notification_visible(
  n aarogyam.staff_notifications, p_member uuid, p_doctor boolean, p_collect boolean)
  returns boolean
  language sql stable set search_path = ''
  as $$
    select case
      when n.kind = 'collect_payment' then p_collect
      when n.kind in ('patient_waiting', 'send_in', 'patient_arrived') then
        exists (
          select 1 from aarogyam.queue_tokens q
          where q.org_id = n.org_id and q.id = n.queue_token_id
            and case
              when q.practitioner_id is not null then
                exists (select 1 from aarogyam.practitioners a
                        where a.org_id = q.org_id and a.id = q.practitioner_id
                          and a.membership_id = p_member)
                or (p_doctor and not exists (
                      select 1 from aarogyam.practitioners a
                      where a.org_id = q.org_id and a.id = q.practitioner_id
                        and a.membership_id is not null))
              else
                p_doctor and coalesce((
                  select bool_or(pr.membership_id = p_member)
                  from aarogyam.practitioners pr
                  where pr.org_id = q.org_id and pr.membership_id is not null
                    and pr.active and pr.deleted_at is null
                    and exists (select 1 from aarogyam.working_hours w
                                where w.org_id = pr.org_id and w.practitioner_id = pr.id
                                  and w.branch_id = q.branch_id
                                  and w.weekday = extract(isodow from q.day)::int)
                    and not exists (select 1 from aarogyam.leave_blocks l
                                    where l.org_id = pr.org_id and l.practitioner_id = pr.id
                                      and l.starts_at <= now() and l.ends_at > now())
                    and not exists (select 1 from aarogyam.time_off_requests t
                                    where t.org_id = pr.org_id and t.membership_id = pr.membership_id
                                      and t.status = 'approved'
                                      and t.starts_at <= now() and t.ends_at > now())), true)
            end)
      else false
    end
  $$;

create or replace function app.notification_counts_unread(n aarogyam.staff_notifications)
  returns boolean
  language sql immutable set search_path = ''
  as $$
    select n.kind <> 'patient_arrived'
       and (n.handled_at is null
            or n.kind not in ('patient_waiting', 'send_in', 'collect_payment', 'arrival', 'payment_due'))
  $$;
grant execute on function app.notification_counts_unread(aarogyam.staff_notifications) to app_user;

-- A patient_arrived row is handled when the token moves on, like patient_waiting.
create or replace function app.queue_token_notify() returns trigger
  language plpgsql set search_path = ''
  as $$
  begin
    if new.status = 'called' or (old.status = 'waiting' and new.status = 'in_chair') then
      insert into aarogyam.staff_notifications
        (org_id, kind, queue_token_id, href, audience, handled_at, handled_by)
      select new.org_id, 'send_in', new.id, '/queue', 'doctor',
             case when own.is_own then now() end,
             case when own.is_own then app.chat_member_id() end
      from (select exists (
              select 1 from aarogyam.practitioners p
              where p.org_id = new.org_id and p.id = new.practitioner_id
                and p.membership_id is not distinct from app.chat_member_id()
                and p.membership_id is not null) as is_own) own
      on conflict (org_id, queue_token_id, kind) where queue_token_id is not null do nothing;
    end if;
    if new.status = 'waiting' then
      update aarogyam.staff_notifications n
        set handled_at = null, handled_by = null
      where n.org_id = new.org_id and n.queue_token_id = new.id and n.kind in ('patient_waiting', 'patient_arrived')
        and n.handled_at is not null;
    end if;
    if new.status = 'ready_to_bill' then
      perform app.write_collect_payment(e.org_id, e.id)
        from aarogyam.encounters e
        where e.org_id = new.org_id and e.queue_token_id = new.id;
    end if;
    if new.status in ('done', 'left') or (old.status = 'waiting' and new.status <> 'waiting') then
      update aarogyam.staff_notifications n
        set handled_at = now(), handled_by = app.chat_member_id()
      where n.org_id = new.org_id and n.queue_token_id = new.id and n.handled_at is null
        and (n.kind in ('patient_waiting', 'patient_arrived') or new.status in ('done', 'left'));
    end if;
    if new.status in ('done', 'left') then
      update aarogyam.staff_notifications n
        set handled_at = now(), handled_by = app.chat_member_id()
      from aarogyam.encounters e, aarogyam.invoices i
      where e.org_id = new.org_id and e.queue_token_id = new.id
        and i.org_id = e.org_id and i.encounter_id = e.id
        and n.org_id = i.org_id and n.invoice_id = i.id
        and n.kind in ('collect_payment', 'payment_due') and n.handled_at is null;
    end if;
    return null;
  end
  $$;
