-- Rollback de 20261127145455_channel_instance_isolation.
-- Reabre a falha C1. Se o roteador novo já foi publicado, republique antes o anterior (o novo depende da RPC removida aqui).
begin;
drop trigger if exists channels_guard_instance on public.channels;
drop function if exists public.magia_guard_channel_instance();
drop function if exists public.magia_resolve_whatsapp_channel(text);
drop function if exists public.magia_channel_instance_keys(text, jsonb);
grant insert, update, truncate, references, trigger on public.channels to anon, authenticated;
grant execute on function public.magia_create_tenant_onboarding(text,text,text,text,text,text,text) to authenticated;
notify pgrst, 'reload schema';
commit;
