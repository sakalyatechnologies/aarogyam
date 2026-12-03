-- Dedicated clinic WhatsApp numbers (0770, 0773): outbound sends and patient-thread replies
-- go out from the clinic's own phone_number_id when set (falling back to the shared platform
-- number), and a STOP reply sent to a clinic's dedicated number opts the patient out of that
-- clinic only instead of guessing from other clinics' recent sends.
set local lock_timeout = '5s';

drop function app.message_dispatch(uuid, uuid);
create function app.message_dispatch(p_org_id uuid, p_message_id uuid)
  returns table (status text, channel text, kind text, purpose text, template_key text,
                 variables jsonb, body text, secret text, address text, may_contact boolean,
                 opted_out boolean, patient_state text, quiet_until timestamptz,
                 clinic_name text, timezone text, portal_host text, appointment_status text,
                 appointment_starts_at timestamptz, doctor_name text, whatsapp_opted_in boolean,
                 template_status text, template_ref text, template_language text,
                 template_category text, template_body text, whatsapp_phone_number_id text)
  language sql stable security definer set search_path = ''
  as $$
    select m.status, m.channel, m.kind, m.purpose, m.template_key, m.variables, m.body, m.secret,
           case m.channel when 'email' then p.email else p.phone_e164 end,
           app.may_contact(m.org_id, m.patient_id, m.purpose),
           exists (select 1 from aarogyam.contact_preferences c
                   where c.org_id = m.org_id and c.patient_id = m.patient_id
                     and c.channel = m.channel and c.category in ('all', m.purpose) and c.opted_out),
           case when p.status = 'erased' then 'erased'
                when p.status = 'merged' then 'merged'
                when p.deleted_at is not null then 'deleted'
                when p.status = 'deceased' then 'deceased'
                else 'active' end,
           app.message_quiet_until(now(), o.timezone, coalesce(s.notifications, '{}')),
           o.name, o.timezone,
           (select d.hostname from aarogyam.org_domains d
            where d.org_id = m.org_id and d.kind = 'portal' and d.is_primary
              and d.verified_at is not null limit 1),
           a.status, a.starts_at, pr.display_name,
           exists (select 1 from aarogyam.contact_preferences c
                   where c.org_id = m.org_id and c.patient_id = m.patient_id
                     and c.channel = 'whatsapp' and c.whatsapp_opt_in_at is not null),
           t.status, t.provider_template_ref, t.language, t.category, t.body,
           s.whatsapp_phone_number_id
    from aarogyam.messages m
    join aarogyam.patients p on p.org_id = m.org_id and p.id = m.patient_id
    join aarogyam.organizations o on o.id = m.org_id
    left join aarogyam.org_settings s on s.org_id = m.org_id
    left join aarogyam.appointments a on a.org_id = m.org_id and a.id = m.appointment_id
    left join aarogyam.practitioners pr on pr.org_id = a.org_id and pr.id = a.practitioner_id
    left join lateral (
      select t.status, t.provider_template_ref, t.language, t.category, t.body
      from aarogyam.message_templates t
      where t.org_id = m.org_id and t.key = m.template_key and t.channel = m.channel
      order by (t.language = p.preferred_language) desc, (t.language = 'en-IN') desc, t.language
      limit 1
    ) t on true
    where m.org_id = p_org_id and m.id = p_message_id
  $$;
revoke execute on function app.message_dispatch(uuid, uuid) from public;
grant execute on function app.message_dispatch(uuid, uuid) to aarogyam_api;

-- A STOP reply from p_phone (E.164). When Meta delivered it to a clinic's own dedicated
-- whatsapp_phone_number_id (p_phone_number_id), that clinic is unambiguous and only that clinic
-- opts the phone out. Otherwise (shared Sakalya number) fall back to: the quoted message
-- (p_context_wamid); else the last clinic to send this phone a WhatsApp message in 30 days;
-- else every clinic that ever queued a WhatsApp message to it.
drop function app.whatsapp_stop(text, text);
create function app.whatsapp_stop(
    p_phone text,
    p_context_wamid text,
    p_phone_number_id text default null
  )
  returns int
  language plpgsql volatile security definer set search_path = ''
  as $$
  declare
    v_orgs uuid[];
    v_patient record;
  begin
    if p_phone_number_id is not null then
      select array[s.org_id] into v_orgs
      from aarogyam.org_settings s
      where s.whatsapp_phone_number_id = p_phone_number_id
      limit 1;
    end if;
    if v_orgs is null then
      select array[m.org_id] into v_orgs
      from aarogyam.messages m
      join aarogyam.patients p on p.org_id = m.org_id and p.id = m.patient_id
      where p_context_wamid is not null and m.provider = 'meta'
        and m.provider_message_id = p_context_wamid and p.phone_e164 = p_phone
      limit 1;
    end if;
    if v_orgs is null then
      select array[m.org_id] into v_orgs
      from aarogyam.patients p
      join aarogyam.messages m on m.org_id = p.org_id and m.patient_id = p.id
      where p.phone_e164 = p_phone and m.channel = 'whatsapp' and m.status = 'sent'
        and m.sent_at > now() - interval '30 days'
      order by m.sent_at desc
      limit 1;
    end if;
    if v_orgs is null then
      select array_agg(distinct m.org_id) into v_orgs
      from aarogyam.patients p
      join aarogyam.messages m on m.org_id = p.org_id and m.patient_id = p.id
      where p.phone_e164 = p_phone and m.channel = 'whatsapp';
    end if;
    for v_patient in
      select p.org_id, p.id from aarogyam.patients p
      where p.phone_e164 = p_phone and p.org_id = any (coalesce(v_orgs, '{}'))
    loop
      perform app.contact_opt_out(v_patient.org_id, v_patient.id, 'whatsapp', 'all',
                                  'stop_keyword');
    end loop;
    return coalesce(cardinality(v_orgs), 0);
  end
  $$;
revoke execute on function app.whatsapp_stop(text, text, text) from public;
grant execute on function app.whatsapp_stop(text, text, text) to aarogyam_api;
