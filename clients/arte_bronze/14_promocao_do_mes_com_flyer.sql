-- NÃO APLICADA. ARTE BRONZE: v2.6 -> v2.7 (pedido da Thaís, 09/12/2026, 16:33 a 16:37).
-- Pergunta de preço passa a ser: "Boa tarde, amiga! Vou te passar a nossa promoção do mês ❤️" + flyers + pergunta da
-- máquina, do dia e do horário, no lugar dos diferenciais.
--   - prompt: seção VALORES E PROMOÇÃO DO MÊS, sem citar flyer nenhum. O que muda com a imagem fica no trigger_hint do
--     flyer, que o motor só mostra à IA enquanto ele é válido (Gemini real, 09/12: com a condição no prompt, a IA pedia a
--     tabela fora da validade e a cliente ficava sem valor nenhum).
--   - até 10/12 (Black, R$ 60 e R$ 110): valores em texto + flyer promocao_black (a imagem do comparativo), que expira sozinho.
--   - a partir de 11/12: tabela_precos (R$ 65 e R$ 130) em qualquer pergunta de preço, depois do comparativo (send_before)
--     e com a pergunta na legenda. O valid_from dela NÃO muda.
-- Ordem: publicar antes o motor de salão com send_before; sem ele o comparativo não acompanha a tabela. Aplicar antes da 04.
-- Rollback: 14_promocao_do_mes_com_flyer_rollback.sql (antes da 04; depois dela, rode primeiro 04_fim_black_rollback.sql).

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_flyers jsonb;
  v_black jsonb;
  v_edits text[][] := array[
    array[
      '(se pedir preço, resuma 1 ou 2 diferenciais em 1 frase curta com suas palavras antes do preço, sem colar o parágrafo completo da saudação inicial)',
      '(se pedir preço, siga VALORES E PROMOÇÃO DO MÊS)'],
    array[
      'Dúvida avulsa de serviço, preço ou endereço: responda e encerre',
      'Preço: siga VALORES E PROMOÇÃO DO MÊS. Dúvida avulsa de serviço ou endereço: responda e encerre'],
    array[
      'Quando a cliente pedir preço ou estiver conhecendo o espaço, cite antes, na mesma mensagem, um ou dois diferenciais resumidos em uma frase curta e natural com suas palavras (sem colar o parágrafo da saudação inicial), e depois dê o preço.',
      'Quando a cliente estiver conhecendo o espaço, cite um ou dois diferenciais resumidos em uma frase curta e natural com suas palavras (sem colar o parágrafo da saudação inicial). Em pergunta de preço, não cite diferenciais.'],
    array[
      E'\n\nSERVIÇOS E PREÇOS\n',
      E'\n\nVALORES E PROMOÇÃO DO MÊS\nQuando a cliente perguntar valor, preço ou promoção, responda nesta ordem, na mesma mensagem:\n'
      || E'1. Cumprimento da hora (se ainda não cumprimentou hoje) e o primeiro nome dela; sem saber o nome, use “amiga” (nesta resposta, não “linda” nem “maravilhosa”). Diga que vai passar a promoção do mês, com ❤️. Exemplo: “Boa tarde, amiga! Vou te passar a nossa promoção do mês ❤️”\n'
      || E'2. Se houver um flyer ativo para pergunta de preço, siga exatamente a orientação dele sobre valores e pergunta e termine com a tag dele.\n'
      || E'3. Se não houver nenhum, diga o valor do catálogo do serviço que ela perguntou (sem dizer qual, o da Máquina Express e o da Máquina 360) e pergunte qual máquina ela prefere e qual dia e horário ficam bons.\n'
      || E'Nunca mande só a abertura: ela vem com os valores no texto ou com o flyer que os mostra. Os valores do catálogo já estão confirmados: escreva o número, nunca que a equipe vai confirmar ou passar. Se ela já estiver marcando um horário, responda só o preço e siga o pedido.'
      || E'\n\nSERVIÇOS E PREÇOS\n']
  ];
  i int;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v2_6_flyers'
     or v_settings ? 'arte_bronze_v27_rollback' then
    raise exception 'ARTE_BRONZE_V27_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_prompt := coalesce(v_settings->>'system_prompt', '');
  for i in 1 .. array_length(v_edits, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_edits[i][1], ''))) / length(v_edits[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V27_PROMPT_DRIFT: %', left(v_edits[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_edits[i][1], v_edits[i][2]);
  end loop;

  v_flyers := v_settings->'flyers';
  if v_flyers is null or jsonb_typeof(v_flyers) <> 'array'
     or (select count(*) from jsonb_array_elements(v_flyers) as item(flyer)
         where flyer->>'id' in ('tabela_precos', 'comparativo_maquinas', 'promocao_black')) <> 2 then
    raise exception 'ARTE_BRONZE_V27_FLYERS_PRECONDITION';
  end if;

  -- Mesma imagem do comparativo, para pergunta de preço enquanto a Black vale.
  select flyer || jsonb_build_object(
      'id', 'promocao_black',
      'title', 'Comparativo Máquina 360 x Máquina Express (sem valores)',
      'valid_until', '2026-12-10T23:59:59-03:00',
      'trigger_hint', 'quando a cliente perguntar valor, preço ou promoção, em geral ou de uma máquina. Orientação: a imagem não mostra valores, então diga no texto o valor do serviço que ela perguntou (sem dizer qual, o da Máquina Express e o da Máquina 360) e pergunte qual máquina ela prefere e qual dia e horário ficam bons')
  into v_black
  from jsonb_array_elements(v_flyers) as item(flyer)
  where flyer->>'id' = 'comparativo_maquinas';

  select jsonb_agg(case when flyer->>'id' = 'tabela_precos' then flyer || jsonb_build_object(
        'trigger_hint', 'quando a cliente perguntar valor, preço ou promoção, em geral ou de um serviço, ou pedir a tabela. Orientação: no texto vai só a abertura e, se ela citou um serviço, o valor dele; termine aí, sem nenhuma pergunta. A imagem mostra todos os valores e a legenda dela já pergunta a máquina, o dia e o horário',
        'caption', 'Me conta: qual máquina você prefere, e qual dia e horário ficam bons para você? 🤎',
        'send_before', jsonb_build_array('comparativo_maquinas'))
      else flyer end order by position) || jsonb_build_array(v_black)
  into v_flyers
  from jsonb_array_elements(v_flyers) with ordinality as item(flyer, position);

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_7_promocao_com_flyer',
        'flyers', v_flyers,
        'arte_bronze_v27_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'flyers', v_settings->'flyers')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
