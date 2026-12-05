-- RHARO: desliga o atendimento (volta ao estado de 01_onboarding.sql). Não apaga dados.

update public.tenant_settings
set settings = settings || jsonb_build_object('ai_enabled', false, 'whatsapp_processing_mode', 'disabled')
where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';

update public.conversation_turn_ingress_sources
set enabled = false
where id = 'f46a15ba-1c01-4ac1-a125-cf016799395d' and tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
