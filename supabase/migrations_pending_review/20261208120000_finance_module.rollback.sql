-- Desfaz supabase/migrations/20261208120000_finance_module.sql. Apaga as premissas e os preços que os clientes
-- cadastraram no Financeiro e a lista de módulos ligados; nenhum outro dado é tocado.
begin;

drop function if exists public.finance_report(uuid, timestamptz, timestamptz);
drop table if exists public.tenant_finance_service_prices;
drop table if exists public.tenant_finance_settings;
drop function if exists public.finance_touch_row();
drop function if exists public.finance_is_open(jsonb, timestamp);
drop function if exists public.finance_chat_key(text);
drop function if exists public.finance_service_key(text);
drop function if exists public.finance_can_access(uuid);
drop table if exists public.tenant_modules;

notify pgrst, 'reload schema';

commit;
