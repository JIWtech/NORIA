-- RHARO: ATIVAÇÃO. Só rodar com tudo pronto:
--   1. variáveis *_RHARO no n8n e no n8n-runner (ambos reiniciados);
--   2. noria-ingress-rharo no ar (GET /healthz = {"status":"listening"});
--   3. instância "testes" conectada na Evolution (state = open) com groupsIgnore: true;
--   4. roteador do CORE publicado com o ramo RHARO e workflow dH6kDxJtiAIKjK0r ativo.
-- Para DESLIGAR: rode 02_desligar.sql.

update public.tenant_settings
set settings = settings || jsonb_build_object(
      'ai_enabled', true,
      'whatsapp_processing_mode', 'conversation_core_v1',
      'onboarding_status', 'completed')
where tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';

update public.conversation_turn_ingress_sources
set enabled = true
where id = 'f46a15ba-1c01-4ac1-a125-cf016799395d' and tenant_id = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
