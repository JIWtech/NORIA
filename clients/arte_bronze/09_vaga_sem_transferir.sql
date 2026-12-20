-- ARTE BRONZE: pergunta de vaga ou horário não vira transferência (20/12/2026).
-- Sintoma: em 7 dias, 21 de 131 perguntas do tipo "tem vaga amanhã?", "tem horário essa semana?" e "tem encaixe hoje?"
--   (16%) terminaram com [HUMANO_SOLICITADO] e a IA parou de responder; a cliente ficou sem a pergunta de dia e hora.
-- Causa: a IA não vê a agenda. A coleta de AGENDAMENTO só começava "depois que ela pedir para marcar", e a última regra de EQUIPE
--   ("a resposta depender de algo que o catálogo e estas regras não respondem") alcança a disponibilidade. O aviso ao passar é
--   "sem perguntas", então a transferência nunca coleta serviço, dia e hora.
-- Mudança (3 trechos, prompt atual da produção):
--   1. AGENDAMENTO começa também quando a cliente pergunta por vaga, horário ou encaixe.
--   2. Mesma linha da hora exata: pergunta de vaga não é motivo de transferência; a IA não diz se há vaga e pede o que falta.
--   3. A última regra de EQUIPE exclui a disponibilidade de vaga ou horário.
-- Não muda os casos que já passam para a equipe de propósito (levar alguém, só montar o biquíni, remarcar, cancelar).
-- Os pares abaixo ficam em linha única e sem apóstrofo: o simulador (--prompt este arquivo) lê os mesmos pares.
-- Rollback: 09_vaga_sem_transferir_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_prompt text;
  v_pairs text[][] := array[
    ['Só depois que ela pedir para marcar, colete',
     'Quando ela pedir para marcar ou perguntar se tem vaga, horário ou encaixe, colete'],
    ['A hora da mensagem nunca é a hora pedida.',
     'A hora da mensagem nunca é a hora pedida. Pergunta de vaga, horário ou encaixe (“tem vaga amanhã?”, “tem horário essa semana?”) não é motivo de passar para a equipe: você não vê a agenda, então não diga se tem ou não vaga, nem escreva [HUMANO_SOLICITADO] por isso. Sua resposta tem de terminar com a pergunta do que falta (serviço, dia e hora exata), por exemplo: “Qual serviço você quer fazer e qual dia e horário ficam bons para você?”. Se ela já deu dia e hora, pergunte só o serviço e o nome completo. Nunca responda só que a equipe vai ver a disponibilidade ou o encaixe, sem a pergunta. A equipe confirma a vaga depois que o pedido estiver completo.'],
    ['Nos demais casos, responda você mesma,',
     'Pergunta de vaga, horário ou encaixe (inclusive para hoje) nunca passa para a equipe: siga AGENDAMENTO. Nos demais casos, responda você mesma,'],
    ['- a resposta depender de algo que o catálogo e estas regras não respondem.',
     '- a resposta depender de algo que o catálogo e estas regras não respondem (disponibilidade de vaga ou horário não entra aqui: veja AGENDAMENTO).']
  ];
  i int;
begin
  select settings into v_settings from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c' for update;
  if v_settings is null or v_settings->>'prompt_revision' is distinct from 'arte_bronze_recepcao_v3_9_montagem_biquini'
     or v_settings ? 'arte_bronze_vaga_rollback' then
    raise exception 'ARTE_BRONZE_VAGA_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := v_settings->>'system_prompt';
  for i in 1 .. array_length(v_pairs, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_pairs[i][1], ''))) / length(v_pairs[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_VAGA_DRIFT: %', left(v_pairs[i][1], 60);
    end if;
    v_prompt := replace(v_prompt, v_pairs[i][1], v_pairs[i][2]);
  end loop;

  update public.tenant_settings
  set settings = settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_9_1_vaga_sem_transferir',
        'arte_bronze_vaga_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision'))
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
