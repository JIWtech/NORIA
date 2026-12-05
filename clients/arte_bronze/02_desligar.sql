-- ARTE BRONZE: desliga o atendimento da IA e a origem de ingresso. Não apaga dados.
-- Para religar, rode 02_ativar.sql.

update public.tenant_settings
set settings = settings || jsonb_build_object('ai_enabled', false, 'whatsapp_processing_mode', 'disabled')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';

update public.conversation_turn_ingress_sources
set enabled = false
where id = 'b5433045-84bc-4682-aaa8-282aa4a1c94c' and tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
