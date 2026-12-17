-- "Send at" for WhatsApp campaigns. Additive only: one nullable column, existing rows untouched.
-- When set, the hourly job (/api/cron/hourly) sends the campaign by itself from that time on,
-- owner copy first, and only while Meta shows the template as approved.
alter table campaigns add column scheduled_at timestamptz;
create index campaigns_scheduled_idx on campaigns (scheduled_at) where scheduled_at is not null;
