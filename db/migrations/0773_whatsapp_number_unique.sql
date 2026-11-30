-- A clinic's WhatsApp number (Meta's phone number id) routes inbound patient messages to the
-- clinic (0770), so two clinics must never share one, and only Sakalya staff set it (console).
-- Expand only: a unique index replaces the plain one, and one platform function writes it.
set local lock_timeout = '5s';

create unique index org_settings_whatsapp_number_unique
  on aarogyam.org_settings (whatsapp_phone_number_id)
  where whatsapp_phone_number_id is not null;
drop index aarogyam.org_settings_whatsapp_number;

-- Sets (or, with null, clears) a clinic's WhatsApp number. Outcome `ok`, `no_clinic` or `in_use`
-- (another clinic has the number). The settings row is made if the clinic has none yet.
create function app.set_clinic_whatsapp_number(p_org uuid, p_number text, p_by uuid)
  returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
  begin
    if not exists (select 1 from aarogyam.organizations o where o.id = p_org) then
      return 'no_clinic';
    end if;
    insert into aarogyam.org_settings (org_id, whatsapp_phone_number_id, created_by, updated_by)
    values (p_org, p_number, p_by, p_by)
    on conflict (org_id) do update
      set whatsapp_phone_number_id = excluded.whatsapp_phone_number_id,
          updated_at = now(), updated_by = p_by;
    return 'ok';
  exception when unique_violation then
    return 'in_use';
  end
  $$;
revoke all on function app.set_clinic_whatsapp_number(uuid, text, uuid) from public;
grant execute on function app.set_clinic_whatsapp_number(uuid, text, uuid) to aarogyam_api;

drop function app.console_clinic(uuid);
create function app.console_clinic(p_org_id uuid)
  returns table (id uuid, slug text, name text, specialty text, status text, timezone text,
                 created_at timestamptz, hosts text[], address_status text, address_error text,
                 active_members bigint, patients bigint, pending_invitations bigint,
                 whatsapp_phone_number_id text)
  language sql stable security definer set search_path = ''
  as $$
    select o.id, o.slug, o.name, o.specialty, o.status, o.timezone, o.created_at,
           array(select h.hostname from aarogyam.org_domains h where h.org_id = o.id
                 order by h.is_primary desc, h.hostname),
           d.edge_status, d.edge_error,
           (select count(*) from aarogyam.memberships m where m.org_id = o.id and m.status = 'active'),
           (select count(*) from aarogyam.patients p where p.org_id = o.id and p.deleted_at is null),
           (select count(*) from aarogyam.invitations i
             where i.org_id = o.id and i.accepted_at is null and i.expires_at > now()),
           (select s.whatsapp_phone_number_id from aarogyam.org_settings s where s.org_id = o.id)
    from aarogyam.organizations o
    left join aarogyam.org_domains d on d.org_id = o.id and d.kind = 'portal' and d.is_primary
    where o.id = p_org_id
  $$;
grant execute on function app.console_clinic(uuid) to aarogyam_api;
