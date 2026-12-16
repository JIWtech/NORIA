-- ARTE BRONZE: flyers que saem juntos na confirmação do sinal (pedido da Thaís, áudio de 14/12/2026, 17:38: "na finalização
-- do atendimento, tem mais informações para enviar depois desse flyzinho que vocês enviaram (...) é para ir tudo junto").
-- Até aqui, depois do texto da confirmação, só saía o aviso importante. Agora:
--   1) payment.confirmation_flyer_id vira uma lista e leva os quatro, nesta ordem: aviso importante, endereço, informativo de
--      fim de ano e o que trazer;
--   2) endereço e aviso passam a usar as imagens novas que ela mandou (mesmo conteúdo, resolução maior). Os nomes são novos:
--      as antigas continuam no Storage para o rollback;
--   3) entram o informativo de fim de ano (vence em 31/12/2026, como a Tabela de Dezembro) e o "o que trazer".
-- O prompt não muda. A lista de flyers da IA ganha os dois novos: o "o que trazer" ela pode mandar a quem perguntar o que
-- levar; o informativo, não, porque só sai na confirmação.
-- Ordem: 1) enviar as 4 imagens para product-catalog/arte_bronze/flyers/ (sem elas este arquivo recusa rodar); 2) publicar o
-- roteador com a lista em confirmation_flyer_id (o anterior só lê um id e, com a lista, não enviaria flyer nenhum); 3) este
-- arquivo. Rollback: 22_flyers_da_confirmacao_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_flyers jsonb;
  v_faltando text;
  v_pasta constant text := 'arte_bronze/flyers/';
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_5_saudacao_inteira'
     or v_settings ? 'arte_bronze_v36_rollback'
     or v_settings#>'{payment,confirmation_flyer_id}' is distinct from '"aviso_sem_remarcacao"'::jsonb
     or (select count(*) from jsonb_array_elements(v_settings->'flyers') as item(flyer)
         where (flyer->>'id', flyer->>'storage_path') in (
           ('endereco', v_pasta || 'endereco.jpg'), ('aviso_sem_remarcacao', v_pasta || 'aviso_sem_remarcacao.jpg'))) <> 2
     or exists (select 1 from jsonb_array_elements(v_settings->'flyers') as item(flyer)
                where flyer->>'id' in ('informativo_fim_de_ano', 'o_que_trazer')) then
    raise exception 'ARTE_BRONZE_V36_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  select string_agg(v_pasta || arquivo, ', ') into v_faltando
  from unnest(array['endereco_v2.jpg', 'aviso_sem_remarcacao_v2.jpg', 'informativo_fim_de_ano.jpg', 'o_que_trazer.jpg']) as arquivo
  where not exists (select 1 from storage.objects where bucket_id = 'product-catalog' and name = v_pasta || arquivo);
  if v_faltando is not null then
    raise exception 'ARTE_BRONZE_V36_IMAGEM_AUSENTE: %', v_faltando;
  end if;

  select jsonb_agg(case flyer->>'id'
      when 'endereco' then flyer || jsonb_build_object('storage_path', v_pasta || 'endereco_v2.jpg')
      when 'aviso_sem_remarcacao' then flyer || jsonb_build_object('storage_path', v_pasta || 'aviso_sem_remarcacao_v2.jpg')
      else flyer end order by ordem)
  into v_flyers
  from jsonb_array_elements(v_settings->'flyers') with ordinality as item(flyer, ordem);

  v_flyers := v_flyers || jsonb_build_array(
    jsonb_build_object(
      'id', 'informativo_fim_de_ano',
      'title', 'Informativo de fim de ano: fazer as sessões antes das festas',
      'active', true,
      'storage_bucket', 'product-catalog',
      'storage_path', v_pasta || 'informativo_fim_de_ano.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'informativo_arte_bronze.jpg',
      'caption', '',
      'valid_until', '2026-12-31T23:59:59-03:00',
      'trigger_hint', 'não envie nem prometa: o sistema manda esta imagem sozinho junto com a confirmação do horário'),
    jsonb_build_object(
      'id', 'o_que_trazer',
      'title', 'O que você precisa trazer para o bronze',
      'active', true,
      'storage_bucket', 'product-catalog',
      'storage_path', v_pasta || 'o_que_trazer.jpg',
      'mime_type', 'image/jpeg',
      'file_name', 'o_que_trazer_arte_bronze.jpg',
      'caption', '',
      'trigger_hint', 'somente quando a cliente perguntar o que precisa levar ou trazer, ou como se preparar para a sessão'));

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'flyers', v_flyers,
        'payment', (v_settings->'payment') || jsonb_build_object('confirmation_flyer_id',
          jsonb_build_array('aviso_sem_remarcacao', 'endereco', 'informativo_fim_de_ano', 'o_que_trazer')),
        'arte_bronze_v36_rollback', jsonb_build_object('flyers', v_settings->'flyers', 'payment', v_settings->'payment')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
