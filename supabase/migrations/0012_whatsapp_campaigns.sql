-- WhatsApp campaigns. Additive only: no existing row is edited or deleted, and no switch changes.
--
-- 1. campaigns: one row per marketing send (a Meta picture template to a chosen group of leads).
--    The recipient list is fixed when the campaign is created (lead_ids), so pressing "Send" again
--    after an interruption reaches exactly the same people, never new ones.
-- 2. wa_messages.campaign_id: which campaign an outgoing message (or a button tap on it) belongs to.
--    Delivery ticks per customer come from the existing wa_messages.status (sent/delivered/read/failed).
-- 3. wa_messages.context_wamid: for a buyer's reply or button tap, the message it answered.
-- 4. leads.wa_marketing_opt_out_at: set when the buyer says STOP or taps "Stop promotions".
--    Campaigns never include an opted-out lead. Existing leads get null (not opted out).

create table campaigns (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  template_name text not null,
  template_language text not null default 'en',
  -- 'named' ({{name}}) or 'positional' ({{1}}), as Meta stores the template.
  parameter_format text not null default 'named' check (parameter_format in ('named', 'positional')),
  -- Body variables in the order they appear, e.g. {name, area}.
  param_names text[] not null default '{}',
  body text not null,
  buttons text[] not null default '{}',
  -- The picture in the message header: a public https link Meta downloads when sending.
  header_image_url text,
  -- How the recipients were chosen (stages, temperatures, sources, area, brand), for the record.
  audience jsonb not null default '{}'::jsonb,
  lead_ids uuid[] not null default '{}',
  -- draft: created, nothing sent. owner_copy: the copy to the owner's number went out.
  -- sending: customers being sent. sent: finished. cancelled: dropped before sending.
  status text not null default 'draft' check (status in ('draft', 'owner_copy', 'sending', 'sent', 'cancelled')),
  owner_phone text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);
create index campaigns_created_idx on campaigns (created_at desc);

alter table wa_messages add column campaign_id uuid references campaigns (id) on delete set null;
alter table wa_messages add column context_wamid text;
create index wa_messages_campaign_idx on wa_messages (campaign_id) where campaign_id is not null;

alter table leads add column wa_marketing_opt_out_at timestamptz;

-- Same as the other tables: only the CRM server (service role) reads or writes.
alter table campaigns enable row level security;
revoke all on table campaigns from anon, authenticated;
