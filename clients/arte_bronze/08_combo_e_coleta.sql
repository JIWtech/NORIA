-- ARTE BRONZE: v2.3 → v2.4 (06/12/2026). Ajustes do teste de 05/12, 01h21 (Maggie), que a v2.3 ainda não cobria:
-- 1. Combo Chora Boy: o prompt não dizia o que é. A IA inventou ("junta o melhor dos mundos... marquinha duradoura") e a
--    cliente não entendeu se o combo era outra coisa ou a própria Máquina 360. Agora o prompt diz que o combo é um serviço
--    próprio, em duas versões (360 e Express), e que a IA não descreve o que vem nele: quem pergunta isso vai para a equipe.
--    A composição ainda está fora do cadastro (README, "Decisões e pontos em aberto").
-- 2. "Ok no aguardo" com dado faltando: a IA repetia a pergunta. Agora explica que o pedido ainda não foi registrado e pede
--    só o que falta; dias ou turno em aberto ("segunda, quarta ou sexta de manhã") viram um pedido de dia e hora exatos.
-- 3. A IA copiava "as durações incluem a montagem..." em respostas sobre outra coisa: só se perguntarem do tempo.
-- Mantém as duas linhas da Black que o 04_fim_black.sql remove em 11/12.
-- Rollback: 08_combo_e_coleta_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_pairs text[][] := array[
    ['com 1h30 de máquina. As durações do catálogo incluem a montagem do biquíni e o preparo.',
     E'com 1h30 de máquina. As durações do catálogo já incluem a montagem do biquíni e o preparo; só fale disso se perguntarem sobre o tempo.\n- Combo Chora Boy: é um serviço próprio do espaço, diferente da sessão simples na máquina, e tem duas versões: Combo Chora Boy 360 (feito na Máquina 360) e Combo Chora Boy Express (feito na Máquina Express). Quando falar do combo, diga em qual máquina ele é feito e use o nome, a duração e o preço do catálogo. Não descreva o que vem no combo nem invente benefícios. Se perguntarem o que o combo inclui ou o que muda em relação à sessão simples, além de duração e preço, passe para a equipe.'],
    ['O pedido fica pendente até a equipe confirmar. Se perguntarem, diga que a confirmação vem por aqui, sem dizer que já está confirmado.',
     E'O pedido fica pendente até a equipe confirmar. Se perguntarem, diga que a confirmação vem por aqui, sem dizer que já está confirmado.\nSe a cliente der vários dias ou só um turno (“segunda, quarta ou sexta de manhã”), peça para ela escolher um dia e uma hora exata. Se ela achar que já marcou (“ok”, “no aguardo”) mas ainda falta serviço, dia, hora ou nome, explique com carinho que o pedido ainda não foi registrado e peça só o que falta, sem repetir a mensagem anterior.'],
    ['- perguntarem por outro tipo de bronze que o catálogo não traz;',
     E'- perguntarem por outro tipo de bronze que o catálogo não traz;\n- perguntarem o que vem no Combo Chora Boy;']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v2_3_revisado'
     or v_settings ? 'arte_bronze_v24_rollback' then
    raise exception 'ARTE_BRONZE_V24_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V23_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v2_4_combo',
        'arte_bronze_v24_rollback', jsonb_build_object('system_prompt', v_settings->'system_prompt'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
