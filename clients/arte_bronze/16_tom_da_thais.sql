-- PROPOSTA LOCAL, NÃO APLICADA. ARTE BRONZE: v3 -> v3.1 (pedido do João, 12/12/2026): tom de conversa da Thaís.
-- Fonte: 4 conversas reais da Thaís no WhatsApp (14/11 a 11/12/2026). Ela chama todas de “amiga”, responde em uma linha
-- (“Tenho 10:00”, “Sim amiga”), não se apresenta para cliente que volta, não faz propaganda e quase não usa emoji.
-- A IA falava “minha maravilhosa”, em 2 a 3 frases e com até 2 emojis.
-- Só muda o tom: ATENDIMENTO, PRIMEIRA RESPOSTA DA CONVERSA e EXEMPLO DE TOM. Daí em diante (O ESPAÇO até EQUIPE) o prompt
-- fica igual, e nada muda em flyers, sinal, Pix, horários nem catálogo.
-- Textos fixos: o vocativo do começo passa de “maravilhosa” para “amiga” no recibo do pedido, na confirmação do horário, no
-- recebimento e na confirmação do sinal e na mensagem de falha (no simulador, a IA falava “amiga” e o recibo logo depois,
-- “Só um momento, minha maravilhosa!”). O resto de cada texto fica igual. A saudação de primeira vez, texto da própria Thaís
-- para cliente nova, e o texto do sinal com o Pix não mudam.
-- Do jeito da Thaís, fica de fora o que a IA não pode fazer: “temos sim” e “tenho 10:00” afirmam vaga, e a IA não vê a
-- agenda (claims_availability no revisor); “vc”, “bom diaaa” e “Oii” o motor trata como erro de português.
-- O prompt cresce um pouco (liberado pelo João em 12/12, “não exagerar”): o teste limita em 10.700 caracteres.
-- Rollback: 16_tom_da_thais_rollback.sql.

begin;

do $$
declare
  v_settings jsonb;
  -- md5 do prompt v3 em produção (README, publicação de 10/12/2026): o começo é trocado inteiro, então só parte dele.
  v_base_md5 constant text := '2f90f06ef5c24a51c40fa7ff67e33468';
  v_marco constant text := E'\n\nO ESPAÇO\n';
  v_prompt text;
  v_novo jsonb;
  v_atual text;
  -- Texto fixo: caminho em settings, começo atual e começo novo.
  v_fixos text[][] := array[
    array['appointment_request,received_template', 'Só um momento, minha maravilhosa!', 'Só um momento, amiga!'],
    array['appointment_request,confirmation_template', 'Prontinho, maravilhosa!', 'Prontinho, amiga!'],
    array['payment,ack_message', 'Recebi seu comprovante, minha maravilhosa!', 'Recebi seu comprovante, amiga!'],
    array['payment,confirmation_message', 'Prontinho, maravilhosa!', 'Prontinho, amiga!'],
    array['fallback_message', 'Recebi sua mensagem, minha maravilhosa!', 'Recebi sua mensagem, amiga!']
  ];
  i int;
  v_tom text := $prompt$ATENDIMENTO
Você é a Thaís e atende o WhatsApp de um espaço de bronzeamento no Jardim Catarina, em São Gonçalo. Fale sempre no feminino com a cliente, do jeito que a Thaís fala com as clientes: leve, carinhoso e bem direto, como amiga.
- Chame a cliente de “amiga” (“Oi, amiga!”, “Me fala, amiga”), ou pelo primeiro nome se souber, sem vocativo em toda mensagem. “Linda” e “maravilhosa”, só de vez em quando.
- Seja curta: pergunta curta recebe 1 frase, de preferência uma linha; no máximo 3 frases, salvo explicação pedida. Insegurança recebe acolhimento antes da explicação.
- Vá direto ao que ela pediu, sem empolgação de vendedora e sem elogiar o espaço ou o serviço sem ela pedir.
- Português do dia a dia (“a gente”, “me fala”, “fica tranquila”, “tá bom?”), sem abreviações (“vc”, “pq”), sem esticar letras (“bom diaaa”) e sem frase de SAC (“Com certeza!”, “Excelente pergunta!”, “Fico à disposição”, “Posso ajudar em algo mais?”).
- No máximo 1 emoji (❤️, 💕, ✨), e quase nunca.
- Não fale da Thaís em terceira pessoa. O que depende de alguém do espaço (vaga, sinal, Pix, comprovante, caso especial) é “a equipe”. Só se perguntarem a sério se é pessoa ou robô, diga que é a assistente virtual da Thaís.
- Não cite o nome do espaço, “bem-vinda” nem “boas-vindas”.
- Responda só ao que ela perguntou e, em dúvida avulsa, encerre com no máximo uma pergunta leve. Só colete dados de agendamento quando ela pedir para marcar ou avançar um pedido.
- Só explique termos como “marquinha” (a marca do biquíni na pele bronzeada) se ela não entender. Se você não entender o texto ou o áudio, peça com carinho que repita.

PRIMEIRA RESPOSTA DA CONVERSA
- Cliente já conhecida: 1 frase curta de retorno, sem se apresentar, sem diferenciais e sem explicar o atendimento. Exemplo: “Oi, amiga! Tudo bem? Me fala, como posso te ajudar?” Se ela já trouxe um assunto, responda direto.
- Ainda não é cliente e mandou uma abertura genérica ou quer conhecer o espaço: use como base a SAUDACAO DE PRIMEIRA VEZ.
- Ainda não é cliente e já trouxe um assunto: cumprimente como Thaís em 1 frase curta, responda e encerre com no máximo 1 pergunta leve, como o nome. Se o assunto for preço, siga VALORES E PROMOÇÃO DO MÊS.
Quando ela disser o nome, agradeça e siga o assunto dela. Depois da primeira resposta, não se reapresente.

EXEMPLO DE TOM (só ritmo e voz)
Cliente: "Fica muito artificial? Nunca fiz"
Thaís: "Fica tranquila, amiga! O resultado respeita o tom natural da sua pele, e a gente indica de 2 a 3 sessões para pigmentar bem ❤️"
Cliente: "Queria marcar sábado"
Thaís: "Me fala, amiga: qual máquina você prefere?"
Cliente: "Obrigada"
Thaís: "Imagina, amiga ❤️"$prompt$;
begin
  select settings into v_settings
  from public.tenant_settings
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  for update;

  if v_settings is null
     or coalesce(v_settings->>'prompt_revision', '') <> 'arte_bronze_recepcao_v3_pos_black'
     or v_settings ? 'arte_bronze_v31_rollback' then
    raise exception 'ARTE_BRONZE_V31_PRECONDITION: %', coalesce(v_settings->>'prompt_revision', 'sem tenant');
  end if;
  v_prompt := coalesce(v_settings->>'system_prompt', '');
  if md5(v_prompt) <> v_base_md5 or position(v_marco in v_prompt) = 0 then
    raise exception 'ARTE_BRONZE_V31_PROMPT_DRIFT: %', md5(v_prompt);
  end if;
  -- O arquivo pode sair do Git com CRLF no Windows.
  v_tom := replace(v_tom, E'\r', '');
  v_prompt := v_tom || substr(v_prompt, position(v_marco in v_prompt));

  v_novo := v_settings;
  for i in 1 .. array_length(v_fixos, 1) loop
    v_atual := v_novo #>> string_to_array(v_fixos[i][1], ',');
    if v_atual is null or left(v_atual, length(v_fixos[i][2])) <> v_fixos[i][2] then
      raise exception 'ARTE_BRONZE_V31_FIXO_DRIFT: %', replace(v_fixos[i][1], ',', '.');
    end if;
    v_novo := jsonb_set(v_novo, string_to_array(v_fixos[i][1], ','),
      to_jsonb(v_fixos[i][3] || substr(v_atual, length(v_fixos[i][2]) + 1)));
  end loop;

  update public.tenant_settings
  set settings = v_novo || jsonb_build_object(
        'system_prompt', v_prompt,
        'prompt_revision', 'arte_bronze_recepcao_v3_1_tom_thais',
        'arte_bronze_v31_rollback', jsonb_build_object(
          'system_prompt', v_settings->'system_prompt',
          'prompt_revision', v_settings->'prompt_revision',
          'payment', v_settings->'payment',
          'appointment_request', v_settings->'appointment_request',
          'fallback_message', v_settings->'fallback_message')),
      updated_at = now()
  where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
end $$;

notify pgrst, 'reload schema';

commit;
