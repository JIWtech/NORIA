-- ARTE BRONZE: v3.2 -> v3.3 (12/12/2026). Pergunta sobre a Intensificação de máquina vai para a equipe.
-- Gemini real com a configuração de produção, logo depois da 17 (que tirou o item do catálogo, como no flyer novo):
-- “Quanto é a intensificação de máquina?” recebeu “A Intensificação é R$ 30,00”, o preço de outro serviço. Foi esse erro que
-- fez a 04 cadastrar o item. Sem o item, a pergunta passa para a equipe, sem preço nem descrição da Intensificação no lugar.
-- Só entra uma linha na lista de EQUIPE. Só roda sobre a v3.2 em produção (md5 conferido).
-- Rollback: 19_intensificacao_maquina_equipe_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_base_md5 constant text := '874587433ce0f0694ee6c8e550260b55';
  v_prompt text;
  v_ancora constant text := '- perguntarem por outro tipo de bronze (não confirme nem negue), o que vem no Combo Chora Boy (mande o vídeo) ou o que muda nele além de duração e preço;';
  v_linha constant text := '- perguntarem pela Intensificação de máquina, que saiu da tabela (não é a Intensificação: não dê o valor nem a descrição desta no lugar);';
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_2_sem_maravilhosa'
     or v_settings ? 'arte_bronze_v33_rollback' then
    raise exception 'ARTE_BRONZE_V33_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if md5(v_prompt) <> v_base_md5
     or (length(v_prompt) - length(replace(v_prompt, v_ancora, ''))) / length(v_ancora) <> 1 then
    raise exception 'ARTE_BRONZE_V33_PROMPT_DRIFT: %', md5(v_prompt);
  end if;

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', replace(v_prompt, v_ancora, v_ancora || E'\n' || v_linha),
        'prompt_revision', 'arte_bronze_recepcao_v3_3_intensificacao_maquina',
        'arte_bronze_v33_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
