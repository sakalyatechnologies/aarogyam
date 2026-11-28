-- Admin chair time (backlog BK-4): an `admin` appointment kind for chair or doctor time spent on
-- paperwork, case planning or lab prescriptions for a patient, so Analytics can count it in
-- `chair_time.admin`. Appointments keep their patient (patient-less blocks would change every
-- appointment read and the phone apps' decoding); an admin booking never sends the patient a
-- reminder. Expand only: one more allowed value, and the reminder queue skips the new kind.
set local lock_timeout = '5s';

alter table aarogyam.appointments drop constraint appointments_kind_check;
alter table aarogyam.appointments add constraint appointments_kind_check
  check (kind in ('new', 'follow_up', 'procedure', 'emergency', 'admin')) not valid;
alter table aarogyam.appointments validate constraint appointments_kind_check;

-- 0616's function, unchanged except that admin time is never a reminder.
create or replace function app.queue_appointment_reminders(p_now timestamptz, p_limit int)
  returns int
  language sql volatile security definer set search_path = ''
  as $$
    with due as (
      select a.org_id, a.id, a.patient_id, a.starts_at, l.hours
      from aarogyam.appointments a
      join aarogyam.organizations o on o.id = a.org_id
      join aarogyam.patients p on p.org_id = a.org_id and p.id = a.patient_id
      left join aarogyam.org_settings s on s.org_id = a.org_id
      cross join lateral (values (24), (2)) as l(hours)
      where a.status in ('booked', 'confirmed') and a.deleted_at is null
        and a.kind <> 'admin'
        and o.status in ('trial', 'active')
        and p.email is not null and p.deleted_at is null and p.status in ('active', 'inactive')
        and (
          (l.hours = 24
            and a.starts_at > p_now + interval '1 hour'
            and a.starts_at <= p_now + interval '26 hours'
            and app.notification_switch(coalesce(s.notifications, '{}'), 'reminder_24h', true)
            and not (app.notification_switch(coalesce(s.notifications, '{}'), 'reminder_2h', false)
                     and a.starts_at <= p_now + interval '150 minutes'))
          or
          (l.hours = 2
            and a.starts_at > p_now + interval '10 minutes'
            and a.starts_at <= p_now + interval '150 minutes'
            and app.notification_switch(coalesce(s.notifications, '{}'), 'reminder_2h', false))
        )
        and not exists (select 1 from aarogyam.messages m
                        where m.org_id = a.org_id
                          and m.dedupe_key = 'reminder:appt:' || a.id::text || ':' || l.hours || 'h')
        and app.may_contact(a.org_id, a.patient_id, 'reminders')
      order by a.starts_at, l.hours
      limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    ),
    queued as (
      insert into aarogyam.messages (org_id, patient_id, channel, kind, purpose, template_key,
                                     variables, appointment_id, dedupe_key, scheduled_for)
      select d.org_id, d.patient_id, 'email', 'appointment.reminder', 'reminders',
             'appointment.reminder',
             case when d.hours = 2 then '{"lead_hours": 2}'::jsonb else '{}'::jsonb end,
             d.id, 'reminder:appt:' || d.id::text || ':' || d.hours || 'h',
             greatest(p_now, d.starts_at - make_interval(hours => d.hours))
      from due d
      on conflict (org_id, dedupe_key) do nothing
      returning 1
    )
    select count(*)::int from queued
  $$;
