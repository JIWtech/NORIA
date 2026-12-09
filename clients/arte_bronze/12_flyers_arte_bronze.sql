-- APLICADA em produção em 09/12/2026, fora do repositório (pacote arte_bronze_workflows_publicados_2026-12-08, recibos em
-- deploy_receipts_2026-12-09.json). Registrada aqui como foi aplicada; o atributo shows_prices vem na 13.
-- ARTE BRONZE: v2.5 -> v2.6 (09/12/2026).
-- Configura envio declarativo de flyers sob demanda (settings.flyers) e na confirmacao do agendamento (payment.confirmation_flyer_id):
--   - endereco (ativo imediato)
--   - comparativo_maquinas (ativo imediato)
--   - tabela_precos (valid_from: 2026-12-11T00:00:00-03:00 — Tabela de Dezembro)
--   - aviso_sem_remarcacao (ativo imediato: sob demanda em pedido de alteracao de data e apos confirmacao do sinal)
-- Preserva intactas as 2 linhas da Black e a regra de 24h do sinal.
-- Rollback: 12_flyers_arte_bronze_rollback.sql

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_old_reschedule text := '- avisarem que vão atrasar ou faltar, quiserem mudar um pedido já enviado, ou remarcar ou cancelar um horário confirmado;';
  v_new_reschedule text := '- avisarem que vão atrasar ou faltar, quiserem mudar um pedido já enviado, ou remarcar ou cancelar um horário confirmado (se a cliente já tiver horário agendado e pedir alteração de data, envie também [ENVIAR_FLYER:aviso_sem_remarcacao] junto com [HUMANO_SOLICITADO]);';
  v_flyers jsonb;
  v_new_payment jsonb;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_5_saudacao_sinal'
     or v_settings ? 'arte_bronze_v26_rollback' then
    raise exception 'ARTE_BRONZE_V26_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if (length(v_prompt) - length(replace(v_prompt, v_old_reschedule, ''))) / length(v_old_reschedule) <> 1 then
    raise exception 'ARTE_BRONZE_V26_PROMPT_DRIFT';
  end if;
  v_prompt := replace(v_prompt, v_old_reschedule, v_new_reschedule);

  v_flyers := jsonb_build_array(
    jsonb_build_object(
      'id', 'endereco',
      'title', 'Endereço e como chegar',
      'active', true,
      'storage_bucket', 'product-catalog',
      'storage_path', 'arte_bronze/flyers/endereco.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'endereco_arte_bronze.jpg',
      'caption', '',
      'trigger_hint', 'somente quando a cliente perguntar endereço, localização, referência ou linhas de ônibus'
    ),
    jsonb_build_object(
      'id', 'comparativo_maquinas',
      'title', 'Comparativo Máquina 360 x Máquina Express',
      'active', true,
      'storage_bucket', 'product-catalog',
      'storage_path', 'arte_bronze/flyers/comparativo_maquinas.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'maquina_360_vs_express.jpg',
      'caption', '',
      'trigger_hint', 'somente quando a cliente perguntar a diferença entre a Máquina 360 e a Máquina Express ou estiver em dúvida sobre qual máquina escolher'
    ),
    jsonb_build_object(
      'id', 'tabela_precos',
      'title', 'Tabela de Dezembro',
      'active', true,
      'valid_from', '2026-12-11T00:00:00-03:00',
      'storage_bucket', 'product-catalog',
      'storage_path', 'arte_bronze/flyers/tabela_dezembro.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'tabela_dezembro_arte_bronze.jpg',
      'caption', '',
      'trigger_hint', 'somente quando a cliente pedir a tabela de valores, tabela de preços ou lista completa de valores'
    ),
    jsonb_build_object(
      'id', 'aviso_sem_remarcacao',
      'title', 'Aviso importante sobre alteração de data',
      'active', true,
      'storage_bucket', 'product-catalog',
      'storage_path', 'arte_bronze/flyers/aviso_sem_remarcacao.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'aviso_importante_agenda.jpg',
      'caption', '',
      'trigger_hint', 'somente quando uma cliente que já tem horário agendado pedir alteração de data ou remarcação'
    )
  );

  v_new_payment := coalesce(v_settings->'payment', '{}'::jsonb) || jsonb_build_object(
    'confirmation_flyer_id', 'aviso_sem_remarcacao'
  );

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_6_flyers',
        'flyers', v_flyers,
        'payment', v_new_payment,
        'arte_bronze_v26_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'payment', v_settings->'payment',
          'had_flyers', v_settings ? 'flyers',
          'flyers', v_settings->'flyers'
        )
      ),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
