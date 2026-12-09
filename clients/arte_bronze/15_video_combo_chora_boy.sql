-- NÃO APLICADA. ARTE BRONZE: v2.7 -> v2.8 (pedido do João, 09/12/2026): pergunta sobre o Combo Chora Boy leva o vídeo do combo.
--   - O link pedido foi https://www.instagram.com/reels/DX9hJyTB5aY/. Aqui vai a forma direta do mesmo vídeo, /reel/: sem login, a
--     forma /reels/ abriu vídeos de outros perfis (conferido em 09/12); a direta só pede login. Logado, o vídeo abre (João, 09/12).
--   - "O que vem no combo" continua indo para a equipe, agora junto do vídeo: a IA segue sem descrever o que ele inclui.
--   - A frase do combo e o exemplo de tom ficaram mais curtos para o prompt continuar abaixo de 10 mil caracteres depois da 04.
--   - tabela_precos: a orientação diz que, no combo, o link vai no texto e a tabela vai junto (Gemini real, 09/12: com o link, a IA
--     deixou de mandar a tabela e a pergunta da legenda).
-- Só muda o prompt e essa orientação. Aplicar depois da 14 e antes da 04. Rollback: 15_video_combo_chora_boy_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_flyers jsonb;
  v_old_hint constant text := 'o valor dele; termine aí, sem nenhuma pergunta.';
  v_new_hint constant text := 'o valor dele (no Combo Chora Boy, também o link do vídeo); termine aí, sem nenhuma pergunta, sempre com a tag desta imagem.';
  v_edits text[][] := array[
    array[
      '- O Combo Chora Boy é um serviço próprio, diferente da sessão simples: o Combo Chora Boy 360 é feito na Máquina 360 e o Combo Chora Boy Express, na Máquina Express. Não descreva o que vem nele.',
      E'- O Combo Chora Boy é um serviço próprio, diferente da sessão simples, feito na Máquina 360 ou na Máquina Express. Não descreva o que vem nele. Na primeira pergunta sobre ele, seja qual for (preço, sinal, tempo, o que vem), a resposta leva o vídeo, em uma linha só com o link: https://www.instagram.com/reel/DX9hJyTB5aY/'],
    -- Exemplo de tom mais curto e a linha em branco que faltou entre as seções na 14.
    array[
      E' Quer que eu te explique a diferença entre as máquinas?"\nO ESPAÇO\n',
      E'"\n\nO ESPAÇO\n']
  ];
  i int;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_7_promocao_com_flyer'
     or v_settings ? 'arte_bronze_v28_rollback' then
    raise exception 'ARTE_BRONZE_V28_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_prompt := coalesce(v_settings->>'system_prompt', '');
  for i in 1 .. array_length(v_edits, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_edits[i][1], ''))) / length(v_edits[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V28_PROMPT_DRIFT: %', left(v_edits[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_edits[i][1], v_edits[i][2]);
  end loop;

  v_flyers := v_settings->'flyers';
  if v_flyers is null or jsonb_typeof(v_flyers) <> 'array'
     or (select count(*) from jsonb_array_elements(v_flyers) as item(flyer)
         where flyer->>'id' = 'tabela_precos' and position(v_old_hint in flyer->>'trigger_hint') > 0) <> 1 then
    raise exception 'ARTE_BRONZE_V28_FLYERS_PRECONDITION';
  end if;
  select jsonb_agg(case when flyer->>'id' = 'tabela_precos'
      then flyer || jsonb_build_object('trigger_hint', replace(flyer->>'trigger_hint', v_old_hint, v_new_hint))
      else flyer end order by ordem)
  into v_flyers
  from jsonb_array_elements(v_flyers) with ordinality as item(flyer, ordem);

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_8_video_combo',
        'flyers', v_flyers,
        'arte_bronze_v28_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'flyers', v_settings->'flyers')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
