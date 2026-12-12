-- ARTE BRONZE: v3.3 -> v3.4 (pedido do João, 12/12/2026). Menos cara de IA e nada de dois-pontos.
-- Gemini real com a produção, para “Oi, boa tarde”: “Oi, amiga! Boa tarde! ❤️ Me chamo Thaís. Como você está conhecendo o espaço
-- agora, me fala: qual é o seu nome?”. O João: “tá muito com cara de IA ainda e tá usando dois pontos”.
-- Os dois-pontos vinham do exemplo de tom do prompt, da saudação de primeira vez e da legenda da tabela. A saudação era só
-- “base”, e o Gemini a reescrevia. Agora:
--   - prompt: regra contra dois-pontos e duas exclamações; a saudação vai como está, só com o cumprimento da hora; o exemplo
--     “Me fala, amiga: qual máquina…” vira “Qual máquina você prefere, amiga?”. As regras a partir de O ESPAÇO não mudam;
--   - saudação de primeira vez: mesmos pontos (climatizado, café, montagem individual, como funciona), em fala de WhatsApp;
--   - legenda da tabela e as duas confirmações de horário, sem dois-pontos. A legenda pergunta só o dia e o horário (a máquina,
--     a cliente muitas vezes já disse), e a orientação do flyer diz isso;
--   - abertura da promoção do mês e tabela: o redator (flash-lite) às vezes respondia só o valor, sem a abertura e sem a
--     tabela, também na v3.3 (Gemini real, 12/12/2026). A orientação do flyer da tabela dizia só “a abertura”; agora traz a
--     frase exata. Com ela, abertura e tabela saíram em todas as rodadas;
--   - exemplo de preço no prompt, sem a tag: o redator copia os exemplos. Sem exemplo, omitia o valor pedido e voltava a
--     escrever “Máquina 360: R$ 130,00”; com a tag no exemplo, reenviava a tabela na segunda pergunta de preço. O exemplo
--     segue com essa segunda pergunta, só em texto. Os valores são os do catálogo: mudou o preço, mude o exemplo.
-- O modelo do pedido de sinal é o texto da Thaís e fica igual. Só roda sobre a v3.3 em produção (md5 e textos conferidos).
-- Rollback: 20_whatsapp_sem_dois_pontos_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  v_base_md5 constant text := '8bb4e5de047ca12bceabb3154ac5629a';
  v_prompt text;
  v_trocas constant text[][] := array[
    array['- No máximo 1 emoji (❤️, 💕, ✨), e quase nunca.',
          '- No máximo 1 emoji (❤️, 💕, ✨), e quase nunca.' || E'\n'
          || '- Nada de dois-pontos nem de duas exclamações na mesma mensagem.'],
    array['quer conhecer o espaço: use como base a SAUDACAO DE PRIMEIRA VEZ.',
          'quer conhecer o espaço: mande a SAUDACAO DE PRIMEIRA VEZ como está, só com o cumprimento da hora junto do “Oi, amiga” (“Oi, amiga, boa tarde!”).'],
    array['Thaís: "Me fala, amiga: qual máquina você prefere?"',
          'Thaís: "Qual máquina você prefere, amiga?"'],
    array['EXEMPLO DE TOM (só ritmo e voz)',
          'EXEMPLOS DE CONVERSA'],
    array['Thaís: "Imagina, amiga ❤️"',
          'Thaís: "Imagina, amiga ❤️"' || E'\n'
          || 'Cliente: "Quanto tá a 360?"' || E'\n'
          || 'Thaís: "Vou te passar a nossa promoção do mês ❤️ A Máquina 360 está R$ 130,00" e a tabela' || E'\n'
          || 'Cliente: "E a express?"' || E'\n'
          || 'Thaís: "A Máquina Express está R$ 65,00" (a tabela já foi)']];
  v_old_orientacao constant text := 'a legenda dela já pergunta a máquina, o dia e o horário';
  v_new_orientacao constant text := 'a legenda dela já pergunta o dia e o horário';
  v_old_abertura constant text := 'no texto vai só a abertura e, se ela citou um serviço, o valor dele';
  v_new_abertura constant text := 'o texto traz a abertura “Vou te passar a nossa promoção do mês ❤️” e, se ela citou um serviço, segue com o valor dele numa frase';
  v_old_saudacao constant text := 'Oi, amiga! Eu me chamo Thaís e estou aqui para cuidar de você e te deixar com aquela marquinha linda! 🤎' || E'\n\n'
    || 'Aqui no espaço, além de contar com um ambiente climatizado e um café de cortesia especial, a montagem do biquíni é feita individualmente, do jeitinho que você gosta e valorizando a sua beleza.' || E'\n\n'
    || 'Como funciona o nosso atendimento? Nós fazemos a montagem do biquíni, aplicamos o produto ativador no corpo todo e você vai direto para a máquina escolhida para relaxar e conquistar seu bronze dos sonhos.' || E'\n\n'
    || 'Como você está conhecendo o espaço agora, me conta: qual é o seu nome, minha linda?';
  v_new_saudacao constant text := 'Oi, amiga! Aqui é a Thaís, e eu vou cuidar de você para te deixar com aquela marquinha linda 🤎' || E'\n\n'
    || 'O espaço é climatizado, tem café de cortesia e a montagem do biquíni é feita individualmente, do jeitinho que você gosta.' || E'\n\n'
    || 'A gente monta o biquíni, aplica o ativador no corpo todo e você vai direto para a máquina que escolher, é só relaxar e pegar o bronze.' || E'\n\n'
    || 'Como é a sua primeira vez aqui, qual é o seu nome?';
  v_old_legenda constant text := 'Me conta: qual máquina você prefere, e qual dia e horário ficam bons para você? 🤎';
  v_new_legenda constant text := 'Qual dia e horário ficam bons para você? 🤎';
  v_old_confirmacao constant text := 'Seu horário está confirmado: {servicos}, {data}, às {hora}';
  v_new_confirmacao constant text := 'Seu horário de {servicos} está confirmado para {data}, às {hora}';
  v_old_sinal constant text := 'Sinal confirmado e seu horário está garantido: {servicos}, {data}, às {hora}';
  v_new_sinal constant text := 'Sinal confirmado e seu horário de {servicos} está garantido para {data}, às {hora}';
  v_confirmacao text;
  v_sinal text;
  v_flyers jsonb;
  i int;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_3_intensificacao_maquina'
     or v_settings ? 'arte_bronze_v34_rollback' then
    raise exception 'ARTE_BRONZE_V34_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;

  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if md5(v_prompt) <> v_base_md5 then
    raise exception 'ARTE_BRONZE_V34_PROMPT_DRIFT: %', md5(v_prompt);
  end if;
  for i in 1..array_length(v_trocas, 1) loop
    if (length(v_prompt) - length(replace(v_prompt, v_trocas[i][1], ''))) / length(v_trocas[i][1]) <> 1 then
      raise exception 'ARTE_BRONZE_V34_PROMPT_DRIFT: %', v_trocas[i][1];
    end if;
    v_prompt := replace(v_prompt, v_trocas[i][1], v_trocas[i][2]);
  end loop;

  v_confirmacao := coalesce(v_settings#>>'{appointment_request,confirmation_template}', '');
  v_sinal := coalesce(v_settings#>>'{payment,confirmation_message}', '');
  if coalesce(v_settings->>'first_contact_greeting', '') <> v_old_saudacao
     or (select count(*) from jsonb_array_elements(coalesce(v_settings->'flyers', '[]')) f
         where f->>'id' = 'tabela_precos' and f->>'caption' = v_old_legenda
           and (length(f->>'trigger_hint') - length(replace(f->>'trigger_hint', v_old_orientacao, ''))) / length(v_old_orientacao) = 1
           and (length(f->>'trigger_hint') - length(replace(f->>'trigger_hint', v_old_abertura, ''))) / length(v_old_abertura) = 1) <> 1
     or (length(v_confirmacao) - length(replace(v_confirmacao, v_old_confirmacao, ''))) / length(v_old_confirmacao) <> 1
     or (length(v_sinal) - length(replace(v_sinal, v_old_sinal, ''))) / length(v_old_sinal) <> 1 then
    raise exception 'ARTE_BRONZE_V34_TEXTO_DRIFT';
  end if;

  select jsonb_agg(case when f->>'id' = 'tabela_precos'
                     then f || jsonb_build_object('caption', v_new_legenda,
                       'trigger_hint', replace(replace(f->>'trigger_hint', v_old_orientacao, v_new_orientacao),
                         v_old_abertura, v_new_abertura))
                     else f end
                   order by ord)
  into v_flyers
  from jsonb_array_elements(v_settings->'flyers') with ordinality as t(f, ord);

  update public.tenant_settings
  set settings = v_settings || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_4_sem_dois_pontos',
        'first_contact_greeting', v_new_saudacao,
        'flyers', v_flyers,
        'appointment_request', jsonb_set(v_settings->'appointment_request', '{confirmation_template}',
          to_jsonb(replace(v_confirmacao, v_old_confirmacao, v_new_confirmacao))),
        'payment', jsonb_set(v_settings->'payment', '{confirmation_message}',
          to_jsonb(replace(v_sinal, v_old_sinal, v_new_sinal))),
        'arte_bronze_v34_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'first_contact_greeting', v_settings->'first_contact_greeting',
          'flyers', v_settings->'flyers',
          'appointment_request', v_settings->'appointment_request',
          'payment', v_settings->'payment')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
