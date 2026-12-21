-- ARTE BRONZE: o pedido de agendamento nunca vai só com a tag, e nome sem sobrenome é dado que falta (21/12/2026).
-- Sintoma: na mensagem "Isabela, quero fazer a 360 na terça às 10h" o modelo respondeu só com a tag de pedido, sem nenhuma frase
--   para a cliente (simulador com Gemini real, SIM_TRACE=1, 21/12). Sem texto, o motor refaz o rascunho: cada volta custa 3 chamadas
--   (rascunho, revisão e checagem), 18 ou mais por turno. Em produção a mesma mensagem acabou em APPOINTMENT_FULL_NAME_REQUIRED.
-- Causa: a AGENDAMENTO manda coletar o nome completo, mas não diz que a resposta precisa ter a mensagem à cliente nem que um nome
--   só com o primeiro nome ainda é dado que falta. O modelo tratou "Isabela" como completo e emitiu a tag sem escrever nada.
-- Mudança (1 trecho, prompt atual da produção): um item no fim de AGENDAMENTO.
--   - Toda resposta de agendamento tem texto para a cliente; a tag nunca vai sozinha.
--   - Nome só com o primeiro nome ainda falta dado: pedir o sobrenome, sem emitir o pedido antes.
-- Não muda o que a IA coleta nem os casos que passam para a equipe.
-- Os pares abaixo ficam em linha única e sem apóstrofo: o simulador (--prompt este arquivo) lê os mesmos pares.
-- Rollback: 24_agendamento_sempre_com_texto_rollback.sql.
-- Só aplicar com autorização explícita; antes, validar com 1 mensagem do Gemini real no simulador.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_pairs text[][] := array[
    ['e ainda faltar dado, explique que o pedido ainda não foi registrado e peça só o que falta.',
     'e ainda faltar dado, explique que o pedido ainda não foi registrado e peça só o que falta.
- Toda resposta de agendamento tem de ter a mensagem para a cliente: nunca responda só com a tag do pedido. Nome só com o primeiro nome (sem sobrenome) ainda é dado que falta: peça o sobrenome dela, em uma frase, antes de registrar o pedido.']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_9_1_vaga_sem_transferir'
     or v_settings ? 'arte_bronze_texto_rollback' then
    raise exception 'ARTE_BRONZE_TEXTO_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_TEXTO_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_9_2_agendamento_com_texto',
        'arte_bronze_texto_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
