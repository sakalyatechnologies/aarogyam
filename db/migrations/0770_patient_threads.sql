-- Two-way patient conversations on WhatsApp (BK-8, docs/decisions.md "Two-way patient threads").
-- A thread is one phone at one clinic: what the patient wrote to the clinic's number (Meta's
-- webhook) and what staff replied. The thread names the patient when exactly one patient of the
-- clinic has the phone; otherwise it is unmatched and the desk sees the number only. Replies are
-- queued as `messages` rows (kind `conversation.reply`, free text on WhatsApp, allowed only in
-- Meta's 24-hour customer-service window) and sent by the outbox worker like any other message.
-- Expand only: new tables, a new settings column, and a relaxed check on `messages`.
set local lock_timeout = '5s';

-- The clinic's own WhatsApp number (Meta's phone number id), once it has one (Embedded Signup).
-- Inbound messages to it belong to the clinic; without it, the shared Sakalya number is used.
alter table aarogyam.org_settings
  add column whatsapp_phone_number_id text check (whatsapp_phone_number_id ~ '^[0-9]{1,30}$');
-- The webhook finds the clinic by it (one number per clinic is set by hand for now).
create index org_settings_whatsapp_number on aarogyam.org_settings (whatsapp_phone_number_id)
  where whatsapp_phone_number_id is not null;

create table aarogyam.patient_threads (
  org_id uuid not null default app.tenant_id() references aarogyam.organizations (id),
  id uuid not null default app.uuid_v7(),
  -- The patient's WhatsApp number, E.164.
  phone_e164 text not null check (phone_e164 ~ '^\+[1-9][0-9]{7,14}$'),
  -- Null: no single patient of the clinic has the phone (unmatched).
  patient_id uuid,
  -- The WhatsApp profile name Meta sends, shown for unmatched threads.
  contact_name text check (char_length(contact_name) between 1 and 120),
  -- The patient's last message: free-form replies are allowed for 24 hours after it.
  last_inbound_at timestamptz,
  last_message_at timestamptz not null default now(),
  -- Inbound messages since the desk last read the thread.
  unread_count int not null default 0 check (unread_count >= 0),
  last_read_at timestamptz,
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (org_id, id),
  unique (org_id, phone_e164),
  foreign key (org_id, patient_id) references aarogyam.patients (org_id, id)
);
-- The inbox: unread first, then the latest.
create index patient_threads_inbox on aarogyam.patient_threads (org_id, last_message_at desc);
create index patient_threads_patient on aarogyam.patient_threads (org_id, patient_id)
  where patient_id is not null;
-- The webhook finds a recent thread by phone across clinics (shared number).
create index patient_threads_phone on aarogyam.patient_threads (phone_e164, last_message_at desc);
comment on table aarogyam.patient_threads is 'sensitivity=personal offline=server_only lifecycle=mutable';
select app.protect_clinic_table('aarogyam.patient_threads', 'mutable');
revoke update on aarogyam.patient_threads from app_user;
grant update (unread_count, last_read_at, last_message_at) on aarogyam.patient_threads to app_user;

create table aarogyam.patient_thread_messages (
  org_id uuid not null default app.tenant_id() references aarogyam.organizations (id),
  id uuid not null default app.uuid_v7(),
  thread_id uuid not null,
  direction text not null check (direction in ('inbound', 'outbound')),
  content_kind text not null default 'text' check (content_kind in (
    'text', 'image', 'audio', 'video', 'document', 'sticker', 'location', 'contacts', 'button',
    'interactive', 'reaction', 'other')),
  -- The text, or a media caption; null for media without one.
  body text check (char_length(btrim(body)) between 1 and 4096),
  -- Meta's id of an inbound message (repeats of a delivery are stored once).
  provider_message_id text check (char_length(provider_message_id) between 1 and 200),
  -- An outbound reply: the queued message that carries it, and who wrote it.
  message_id uuid,
  sent_by uuid,
  sent_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  created_by uuid,
  updated_at timestamptz not null default now(),
  updated_by uuid,
  primary key (org_id, id),
  foreign key (org_id, thread_id) references aarogyam.patient_threads (org_id, id),
  foreign key (org_id, message_id) references aarogyam.messages (org_id, id),
  foreign key (org_id, sent_by) references aarogyam.memberships (org_id, id),
  check ((direction = 'outbound') = (message_id is not null)),
  check (direction = 'inbound' or (body is not null and sent_by is not null and content_kind = 'text')),
  check (direction = 'outbound' or (provider_message_id is not null and sent_by is null))
);
create index patient_thread_messages_thread on aarogyam.patient_thread_messages (org_id, thread_id, sent_at);
create unique index patient_thread_messages_provider on aarogyam.patient_thread_messages (org_id, provider_message_id)
  where provider_message_id is not null;
create index patient_thread_messages_message on aarogyam.patient_thread_messages (org_id, message_id)
  where message_id is not null;
create index patient_thread_messages_sent_by on aarogyam.patient_thread_messages (org_id, sent_by)
  where sent_by is not null;
comment on table aarogyam.patient_thread_messages is 'sensitivity=health offline=server_only lifecycle=append_only';
select app.protect_clinic_table('aarogyam.patient_thread_messages', 'append_only');

-- The change history never keeps a phone, a name or a message's text.
insert into audit.audit_config (table_name, mask) values
  ('aarogyam.patient_threads', '{phone_e164,contact_name}'),
  ('aarogyam.patient_thread_messages', '{body}');

-- Erasure (0345): the patient's threads go with their messages; thread messages first, as
-- replies point at `messages` (step 37) and the thread (35).
insert into audit.erasure_steps (table_name, step_order, action, set_clause, filter, note) values
  ('aarogyam.patient_thread_messages', 34, 'delete', null,
   'thread_id in (select t.id from aarogyam.patient_threads t where t.org_id = $1 and t.patient_id = $2)',
   'WhatsApp conversation messages'),
  ('aarogyam.patient_threads', 35, 'delete', null, 'patient_id = $2', 'WhatsApp conversations');

-- A reply in a thread is free text on WhatsApp; every other WhatsApp message stays template-only.
do $$
declare
  v_name text;
begin
  select c.conname into strict v_name from pg_catalog.pg_constraint c
  where c.conrelid = 'aarogyam.messages'::regclass and c.contype = 'c'
    and pg_catalog.pg_get_constraintdef(c.oid) like '%body IS NULL%channel = ''email''%';
  execute format('alter table aarogyam.messages drop constraint %I', v_name);
end
$$;
alter table aarogyam.messages add constraint messages_body_channel_check
  check (body is null or channel = 'email' or (channel = 'whatsapp' and kind = 'conversation.reply'));

-- An inbound WhatsApp message (no clinic and no sign-in: the API checked Meta's signature). The
-- clinic is the one whose own number received it; on the shared number, the clinic whose
-- message it quotes, else the one that last sent this phone a WhatsApp message in 30 days, else
-- the one with a thread with this phone active in 30 days. With none, nothing is stored. The
-- thread names the patient when exactly one patient of the clinic has the phone. Returns
-- `stored`, `repeat` (Meta delivered it before) or `no_clinic`.
create function app.whatsapp_inbound(p_number_id text, p_phone text, p_wamid text,
                                     p_context_wamid text, p_kind text, p_body text,
                                     p_contact_name text, p_at timestamptz)
  returns text
  language plpgsql volatile security definer set search_path = ''
  as $$
  declare
    v_org uuid;
    v_patients uuid[];
    v_thread uuid;
    v_inserted int;
  begin
    if p_number_id is not null then
      select s.org_id into v_org from aarogyam.org_settings s
      where s.whatsapp_phone_number_id = p_number_id
      limit 1;
    end if;
    if v_org is null and p_context_wamid is not null then
      select m.org_id into v_org from aarogyam.messages m
      where m.provider = 'meta' and m.provider_message_id = p_context_wamid
      limit 1;
    end if;
    if v_org is null then
      select m.org_id into v_org
      from aarogyam.patients p
      join aarogyam.messages m on m.org_id = p.org_id and m.patient_id = p.id
      where p.phone_e164 = p_phone and m.channel = 'whatsapp' and m.status = 'sent'
        and m.sent_at > now() - interval '30 days'
      order by m.sent_at desc
      limit 1;
    end if;
    if v_org is null then
      select t.org_id into v_org from aarogyam.patient_threads t
      where t.phone_e164 = p_phone and t.last_message_at > now() - interval '30 days'
      order by t.last_message_at desc
      limit 1;
    end if;
    if v_org is null then
      return 'no_clinic';
    end if;

    select array_agg(p.id) into v_patients from aarogyam.patients p
    where p.org_id = v_org and p.phone_e164 = p_phone and p.deleted_at is null
      and p.status in ('active', 'inactive');
    insert into aarogyam.patient_threads as t (org_id, phone_e164, patient_id, contact_name,
                                               last_message_at)
    values (v_org, p_phone,
            case when cardinality(v_patients) = 1 then v_patients[1] end,
            nullif(left(btrim(p_contact_name), 120), ''), p_at)
    on conflict (org_id, phone_e164) do update
      set patient_id = coalesce(t.patient_id, excluded.patient_id),
          contact_name = coalesce(excluded.contact_name, t.contact_name)
    returning t.id into v_thread;

    insert into aarogyam.patient_thread_messages (org_id, thread_id, direction, content_kind,
                                                  body, provider_message_id, sent_at)
    values (v_org, v_thread, 'inbound', p_kind, nullif(left(btrim(p_body), 4096), ''),
            left(p_wamid, 200), p_at)
    on conflict (org_id, provider_message_id) where provider_message_id is not null do nothing;
    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      return 'repeat';
    end if;
    update aarogyam.patient_threads
      set last_inbound_at = greatest(last_inbound_at, p_at),
          last_message_at = greatest(last_message_at, p_at),
          unread_count = unread_count + 1
      where org_id = v_org and id = v_thread;
    return 'stored';
  end
  $$;
revoke execute on function app.whatsapp_inbound(text, text, text, text, text, text, text, timestamptz)
  from public;
grant execute on function app.whatsapp_inbound(text, text, text, text, text, text, text, timestamptz)
  to aarogyam_api;
