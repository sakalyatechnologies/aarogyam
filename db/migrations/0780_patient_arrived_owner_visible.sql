-- Include clinic owners / clinical.write members who do not have their own practitioner rota row
-- in unassigned patient_arrived notifications (QR self check-in & unassigned walk-ins), so a
-- clinic owner using the staff app always receives check-in alerts even when other practitioners
-- have working hours configured.
-- Expand only: replaces app.visit_notification_visible.
set local lock_timeout = '5s';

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
                p_doctor and (
                  coalesce((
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
                  or (n.kind = 'patient_arrived'
                      and not exists (
                        select 1 from aarogyam.practitioners pr
                        where pr.org_id = q.org_id and pr.membership_id = p_member
                          and pr.active and pr.deleted_at is null))
                )
            end)
      else false
    end
  $$;
