-- Lab updates to the patient (backlog BK-2): when a lab order comes back (`received`), the
-- patient may be told their dental work is ready and to call to book the fitting (`lab.update`).
-- The switch `lab_updates` (default off) lives in `org_settings.notifications` beside 0703's and
-- is read in code, so no column is added. It needs reminders consent and waits out quiet hours.
-- This migration adds the templates in English, Hindi and Marathi, for email (approved) and
-- WhatsApp (drafts until Meta approves the name). The only variable is the clinic's name; never
-- the patient's name, the work, the tooth or the lab.
set local lock_timeout = '5s';

alter function app.message_template_defaults() rename to message_template_defaults_v760;
create function app.message_template_defaults()
  returns table (key text, channel text, language text, body text, category text,
                 provider_template_ref text, status text)
  language sql immutable set search_path = ''
  as $$
    select * from app.message_template_defaults_v760()
    union all
    select * from (values
      ('lab.update', 'email', 'en-IN',
       'Your dental work from {{clinic_name}} is ready. Please call to book your fitting.',
       'utility', null, 'approved'),
      ('lab.update', 'email', 'hi-IN',
       '{{clinic_name}} से आपका डेंटल काम तैयार है। कृपया फिटिंग का समय तय करने के लिए कॉल करें।',
       'utility', null, 'approved'),
      ('lab.update', 'email', 'mr-IN',
       '{{clinic_name}} कडून तुमचे डेंटल काम तयार आहे. कृपया फिटिंगची वेळ ठरवण्यासाठी कॉल करा.',
       'utility', null, 'approved'),
      ('lab.update', 'whatsapp', 'en-IN',
       'Your dental work from {{clinic_name}} is ready. Please call to book your fitting.',
       'utility', 'aro_lab_update_v1', 'draft'),
      ('lab.update', 'whatsapp', 'hi-IN',
       '{{clinic_name}} से आपका डेंटल काम तैयार है। कृपया फिटिंग का समय तय करने के लिए कॉल करें।',
       'utility', 'aro_lab_update_v1', 'draft'),
      ('lab.update', 'whatsapp', 'mr-IN',
       '{{clinic_name}} कडून तुमचे डेंटल काम तयार आहे. कृपया फिटिंगची वेळ ठरवण्यासाठी कॉल करा.',
       'utility', 'aro_lab_update_v1', 'draft')
    ) as v765 (key, channel, language, body, category, provider_template_ref, status)
  $$;
revoke execute on function app.message_template_defaults() from public;
revoke execute on function app.message_template_defaults_v760() from public;

-- Existing clinics get the new rows; their edits to older ones stay.
select app.seed_message_templates(o.id) from aarogyam.organizations o;
