-- ARTE BRONZE: ATIVAÇÃO. Só rodar com tudo pronto:
--   1. variáveis *_ARTE_BRONZE no n8n e no n8n-runner (ambos reiniciados);
--   2. noria-ingress-artebronze no ar (GET /healthz = {"status":"listening"});
--   3. instância "testes_arte_bronze" conectada na Evolution (state = open), com o webhook apontando para o ingress;
--   4. roteador do CORE com o ramo arte_bronze e workflow s8PSiFqzw3mMfrjG ativo (publicados em 04/12/2026).
-- O follow-up automático continua desligado (follow_up_policies.enabled=false).
-- Para DESLIGAR: rode 02_desligar.sql.

update public.tenant_settings
set settings = settings || jsonb_build_object(
      'ai_enabled', true,
      'whatsapp_processing_mode', 'conversation_core_v1',
      'onboarding_status', 'completed')
where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';

update public.conversation_turn_ingress_sources
set enabled = true
where id = 'b5433045-84bc-4682-aaa8-282aa4a1c94c' and tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
