-- Rollback for 0012_whatsapp_campaigns.sql. NOT a migration: run by hand only if asked.
--
-- Before running: roll the app back in Vercel to the deployment before the campaigns PR.
-- What is lost: the campaign list, the link from messages to campaigns, and who opted out of
-- marketing (keep a copy first if needed:
--   create table marketing_opt_outs_backup as select id, phone, wa_marketing_opt_out_at from leads where wa_marketing_opt_out_at is not null;).
-- The messages themselves (wa_messages) stay.

begin;
alter table wa_messages drop column if exists campaign_id;
alter table wa_messages drop column if exists context_wamid;
alter table leads drop column if exists wa_marketing_opt_out_at;
drop table if exists campaigns;
commit;
