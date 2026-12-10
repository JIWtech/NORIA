-- APLICADA em 10/12/2026 (00:47 UTC). ARTE BRONZE: v2.7 -> v2.8 (pedido do João, 09/12/2026): pergunta sobre o Combo Chora Boy leva o vídeo do combo.
--   - O link pedido foi https://www.instagram.com/reels/DX9hJyTB5aY/. Aqui vai a forma direta do mesmo vídeo, /reel/: sem login, a
--     forma /reels/ abriu vídeos de outros perfis (conferido em 09/12); a direta só pede login. Logado, o vídeo abre (João, 09/12).
--   - "O que vem no combo" continua indo para a equipe, agora junto do vídeo: a IA segue sem descrever o que ele inclui.
--   - A frase do combo e o exemplo de tom ficaram mais curtos para o prompt continuar abaixo de 10 mil caracteres depois da 04.
--   - tabela_precos: a orientação diz que, no combo, o link vai no texto e a tabela vai junto (Gemini real, 09/12: com o link, a IA
--     deixou de mandar a tabela e a pergunta da legenda).
--   - promocao_black (até 10/12): a orientação falava só de máquina, e o preço do combo saía sem a imagem.
--   - Revisão do prompt (09/12): parcelamento só do serviço (não do sinal) e regra de outro tipo de bronze em um lugar só.
-- Só muda o prompt e essas duas orientações. Aplicar depois da 14 e antes da 04. Rollback: 15_video_combo_chora_boy_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_flyers jsonb;
  -- Orientações dos flyers: id, trecho atual, trecho novo.
  v_hints text[][] := array[
    array['tabela_precos', 'o valor dele; termine aí, sem nenhuma pergunta.',
      'o valor dele (no Combo Chora Boy, os dois valores e o link do vídeo, se ainda não mandou); termine aí, sem nenhuma pergunta, sempre com a tag desta imagem.'],
    array['promocao_black', 'em geral ou de uma máquina.', 'em geral, de uma máquina ou de um combo.'],
    array['promocao_black', 'do serviço que ela perguntou (sem dizer qual, da', 'do serviço em conversa (no Combo Chora Boy, os dois valores dele; sem nenhum serviço, da']
  ];
  v_edits text[][] := array[
    array[
      '- O Combo Chora Boy é um serviço próprio, diferente da sessão simples: o Combo Chora Boy 360 é feito na Máquina 360 e o Combo Chora Boy Express, na Máquina Express. Não descreva o que vem nele.',
      '- O Combo Chora Boy não é a sessão simples; é feito na Máquina 360 ou na Express. Não descreva o que vem nele nem o resultado. Na primeira pergunta sobre ele, mande o vídeo, uma só vez na conversa, entre a resposta e a pergunta final, em uma linha só com o link: https://www.instagram.com/reel/DX9hJyTB5aY/ Para “como é” ou “como funciona”, basta o vídeo; para “o que vem”, o vídeo e a equipe.'],
    -- "Quanto é?" logo depois de falar do combo trazia o preço das máquinas.
    array[
      '3. Se não houver nenhum, diga o nome e o valor do serviço que ela perguntou (sem dizer qual, da',
      '3. Se não houver nenhum, diga o nome e o valor do serviço em conversa (sem nenhum, da'],
    array[
      'se ela perguntar ou mostrar que não entendeu.',
      'se ela não entender.'],
    -- O parcelamento é do serviço; a IA dizia que o sinal parcela.
    array[
      'Parcelamento só nos Combos Chora Boy, em até 2x.',
      'Se perguntarem, só o valor dos Combos Chora Boy parcela, em até 2x, não o sinal.'],
    array[
      '30% do valor nos Combos Chora Boy; nas máquinas',
      '30% do valor nos Combos Chora Boy (mande o vídeo); nas máquinas'],
    -- A mesma regra estava em O QUE O ESPAÇO FAZ e em EQUIPE: fica só em EQUIPE.
    array[
      E'\nOutro tipo de bronze (a jato, autobronzeador, natural com fita): não confirme nem negue; passe para a equipe.',
      ''],
    array[
      '- perguntarem por outro tipo de bronze, o que vem no Combo Chora Boy ou',
      '- perguntarem por outro tipo de bronze (não confirme nem negue), o que vem no Combo Chora Boy (mande o vídeo) ou'],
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
  if v_flyers is null or jsonb_typeof(v_flyers) <> 'array' then
    raise exception 'ARTE_BRONZE_V28_FLYERS_PRECONDITION: sem lista';
  end if;
  for i in 1 .. array_length(v_hints, 1) loop
    if (select count(*) from jsonb_array_elements(v_flyers) as item(flyer)
        where flyer->>'id' = v_hints[i][1] and position(v_hints[i][2] in flyer->>'trigger_hint') > 0) <> 1 then
      raise exception 'ARTE_BRONZE_V28_FLYERS_PRECONDITION: %', v_hints[i][1];
    end if;
    select jsonb_agg(case when flyer->>'id' = v_hints[i][1]
        then flyer || jsonb_build_object('trigger_hint', replace(flyer->>'trigger_hint', v_hints[i][2], v_hints[i][3]))
        else flyer end order by ordem)
    into v_flyers
    from jsonb_array_elements(v_flyers) with ordinality as item(flyer, ordem);
  end loop;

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
