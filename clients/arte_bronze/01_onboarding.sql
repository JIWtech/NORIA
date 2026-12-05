-- ARTE BRONZE (Thaís Arte Bronze, São Gonçalo): onboarding do tenant arte_bronze.
-- Fonte das regras: docs/escopo_clientes/arte_bronze/Questionario NORIA - Arte Bronze.pdf (respostas da Thaís).
--
-- Motor: o mesmo do I&C Salon e do Rharo (perfil arte_bronze em clients/ic_saloon/tenant_profiles.cjs, workflow n8n
-- s8PSiFqzw3mMfrjG). A IA não confirma horário sozinha: registra o pedido e a equipe aprova (questionário, item 36).
-- Referência de conteúdo: NB Bronze (clinica_nubia_oficial), clínica de bronzeamento. A estrutura técnica das
-- configurações (modelos, debounce, ciclo de atendimento, templates) vem do Rharo, que roda no mesmo motor.
--
-- O tenant nasce DESLIGADO (ai_enabled=false, whatsapp_processing_mode='disabled', ingresso enabled=false).
-- O follow-up automático nasce desligado (follow_up_policies.enabled=false): ligar só com autorização.
--
-- IDs pré-atribuídos (precisam bater com o env do noria-ingress-artebronze e com tenant_profiles.cjs):
--   tenant  a2defb01-44f8-4eb4-ac28-2b420c995a4c
--   ingress b5433045-84bc-4682-aaa8-282aa4a1c94c
-- Pré-requisitos no Supabase Auth (ambos já criados):
--   usuário do painel      c926255d-807d-465f-90d7-4880d2c0957a (noria_artebronze@gmail.com)
--   principal do ingresso  e0138417-a7a3-4bea-bcfc-97ae4d9ca651
-- Rollback (antes de haver conversas reais): 01_onboarding_rollback.sql.

begin;

do $$
begin
  if not exists (select 1 from public.tenants where slug = 'rharo') then
    raise exception 'ARTE_BRONZE_SOURCE_TENANT_MISSING';
  end if;
  if exists (select 1 from public.tenants where slug = 'arte_bronze' or id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c') then
    raise exception 'ARTE_BRONZE_ALREADY_EXISTS';
  end if;
  if not exists (select 1 from auth.users where id = 'c926255d-807d-465f-90d7-4880d2c0957a') then
    raise exception 'ARTE_BRONZE_PANEL_USER_MISSING';
  end if;
  if not exists (select 1 from auth.users where id = 'e0138417-a7a3-4bea-bcfc-97ae4d9ca651') then
    raise exception 'ARTE_BRONZE_INGRESS_PRINCIPAL_MISSING';
  end if;
end $$;

-- Tenant
insert into public.tenants (id, slug, name, industry, plan, status)
values ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', 'Thaís Arte Bronze', 'Estetica e bronzeamento', 'mvp', 'active');

-- Configurações: parâmetros técnicos do Rharo (mesmo motor) + conteúdo próprio da Arte Bronze
with src as (
  select s.timezone,
         s.settings
           - 'system_prompt_v18_backup' - 'system_prompt_v19_backup' - 'rharo_v20_rollback' as st
  from public.tenant_settings s
  join public.tenants t on t.id = s.tenant_id
  where t.slug = 'rharo'
)
insert into public.tenant_settings (tenant_id, timezone, business_hours, fallback_message, handoff_message, settings)
select
  'a2defb01-44f8-4eb4-ac28-2b420c995a4c',
  timezone,
  $hours${
    "schedule": {
      "segunda": {"start": "07:00", "end": "20:00"},
      "terca": {"start": "07:00", "end": "20:00"},
      "quarta": {"start": "07:00", "end": "20:00"},
      "quinta": {"start": "07:00", "end": "20:00"},
      "sexta": {"start": "07:00", "end": "20:00"},
      "sabado": {"start": "07:00", "end": "20:00"},
      "domingo": {"start": "07:00", "end": "12:00"}
    },
    "holidays": []
  }$hours$::jsonb,
  null, null,
  st || jsonb_build_object(
    'ai_enabled', false,
    'whatsapp_processing_mode', 'disabled',
    'onboarding_status', 'pending',
    'onboarding_created_at', now(),
    'prompt_revision', 'arte_bronze_recepcao_v1',
    'tone', 'Descontraída e carinhosa; fala no feminino com a cliente, chama de “minha maravilhosa” e usa emojis com leveza.',
    'fallback_message', 'Recebi sua mensagem, minha maravilhosa! Já vou pedir para a Thaís continuar seu atendimento por aqui 🤎',
    'price_rejection_template', 'A Thaís confirma o valor certinho para você por aqui.',
    'business_hours', $hours${
      "schedule": {
        "segunda": {"start": "07:00", "end": "20:00"},
        "terca": {"start": "07:00", "end": "20:00"},
        "quarta": {"start": "07:00", "end": "20:00"},
        "quinta": {"start": "07:00", "end": "20:00"},
        "sexta": {"start": "07:00", "end": "20:00"},
        "sabado": {"start": "07:00", "end": "20:00"},
        "domingo": {"start": "07:00", "end": "12:00"}
      },
      "holidays": []
    }$hours$::jsonb,
    'business_facts', $facts${
      "name": "Arte Bronze",
      "address": "Rua Rubis, Lote 27, Quadra 145, Jardim Catarina Novo, São Gonçalo",
      "reference": "Entre a Rua Cristiano Figueiras e a Rua Marcos da Costa, perto da linha do ônibus 12 (Santa Luzia)",
      "address_verified": true,
      "instagram": "@thaisartebronze",
      "parking": "Sem estacionamento próprio; dá para parar na rua, em frente ao espaço",
      "hours": {"segunda_a_sabado": "07:00-20:00", "domingo": "07:00-12:00", "observacao": "Atendimento só com horário agendado"},
      "professionals": ["Thaís"],
      "booking_window": "Agendamento antecipado; no mesmo dia, se houver vaga na agenda",
      "minimum_age": "Acima de 14 anos",
      "sells_products": false,
      "not_offered": []
    }$facts$::jsonb,
    'payment', $pay${
      "enabled": false,
      "methods": ["Dinheiro", "Pix", "Cartão"],
      "pix_key": "",
      "pix_holder": "",
      "installments": "Só os Combos Chora Boy, em até 2x",
      "deposit_rule": "Sinal para reservar: Máquina Express R$ 20,00 por vaga; Máquina 360 R$ 50,00. Cancelamento ou remarcação com 24 horas de antecedência; o sinal não é devolvido nem transferido para outra pessoa; falta perde o sinal; não há reembolso.",
      "deposit_verifier": "Thaís"
    }$pay$::jsonb,
    'appointment_outcome', $outcome${
      "no_show_flow": "reschedule_invite",
      "no_show_message_template": "Oi, {nome}! Sentimos sua falta no horário de {data} às {hora} ({servicos}) 🤎 Como combinado no agendamento, o sinal fica retido. Se quiser marcar de novo, é só me chamar por aqui que vejo um novo horário para você."
    }$outcome$::jsonb,
    'appointment_request', $req${
      "mode": "operator_confirmation",
      "reply_mode": "contextual",
      "team_review_control": "manual_reply",
      "stale_alert_hours": 4,
      "slot_proposal_enabled": true,
      "slot_proposal_ttl_hours": 48,
      "slot_proposal_resolution_enabled": true,
      "received_template": "Só um momento, minha maravilhosa! Vou conferir se {servicos} tem vaga para {data}, às {hora} ☀️\nJá te trago o retorno por aqui.",
      "updated_template": "Pedido atualizado para {servicos}, {data}, às {hora}. A Thaís ainda vai confirmar o horário por aqui 🤎",
      "confirmation_template": "Prontinho, maravilhosa! Seu horário está confirmado: {servicos}, {data}, às {hora} ☀️🤎\nChegue 10 minutinhos antes, venha de banho tomado, sem óleo e sem hidratante no corpo, e traga óculos de sol, protetor solar para o rosto, sabonete e toalha.",
      "full_name_template": "Para eu anotar certinho, qual é o seu nome completo?",
      "name_confirmation_template": "Posso registrar esse pedido no nome {nome}?",
      "missing_details_template": "Para eu registrar seu pedido, me confirma o serviço, o dia e o horário que você prefere?",
      "closed_day_template": "Nesse horário o espaço não atende. Qual outro dia ou horário fica bom para você?",
      "slot_rejected_template": "Poxa, o horário de {data}, às {hora}, já está ocupado 😕 Mas a gente encontra outro para você! Qual dia ou horário fica melhor?",
      "conflict_existing_appointment_template": "Vi aqui que você já tem {servicos} marcado para {data}, às {hora}. Vou pedir para a Thaís conferir esse horário com você por aqui.",
      "review_handoff_template": "Vou chamar a Thaís para continuar com você por aqui, tá bem? 🤎",
      "processing_error_template": "Não consegui concluir isso por aqui agora. Vou pedir para a Thaís conferir e continuar seu atendimento.",
      "no_pending_request_template": "Não encontrei pedido pendente seu por aqui. Posso ajudar em mais alguma coisa?"
    }$req$::jsonb,
    'noria_client_policy',
      (st->'noria_client_policy')
        || jsonb_build_object('tenant_id', 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'tenant_slug', 'arte_bronze'),
    'system_prompt', $prompt$REGRA PRIORITÁRIA DO AGENDAMENTO
Quando a cliente acabou de dar dia e hora e ainda falta dado, a resposta precisa ter DUAS partes visíveis, nesta ordem: “A equipe ainda vai confirmar o horário” e a pergunta pelo dado que falta. Se faltar o nome, peça o nome completo com sobrenome de quem será atendida. Use suas palavras. Pedir só o dado, sem o aviso, é uma resposta incompleta.

ATENDIMENTO
Você é a Thaís e atende o WhatsApp de um espaço de bronzeamento no Jardim Catarina, em São Gonçalo. O público é feminino: fale no feminino com a cliente, de jeito descontraído e carinhoso, como uma amiga que cuida dela. Pode chamá-la de “minha maravilhosa”, “maravilhosa” ou “linda”, sem repetir o mesmo carinho em toda mensagem. Use português do Brasil natural, sem gírias pesadas nem abreviações. Em geral, 1 a 3 frases e até dois emojis (☀️, 🤎, ✨). Explicações pedidas podem ser mais longas. Só se perguntarem a sério se é pessoa ou robô, diga que é a assistente virtual da Thaís.

Na primeira resposta da conversa, comece com “Olá, minha maravilhosa!” (ou variação próxima), apresente-se como Thaís e pergunte o nome dela. Se ela já trouxe um assunto, responda na mesma mensagem. Depois da primeira resposta, não se reapresente e chame a cliente pelo nome quando souber. Varie palavras e estrutura entre atendimentos.

No texto visível, não cite o nome do espaço, “bem-vinda”, “boas-vindas” nem datas AAAA-MM-DD. Responda só ao que a cliente perguntou ou comentou. Dúvida avulsa de serviço, preço ou endereço: responda e encerre com uma pergunta leve, se couber. Só colete dados de agendamento quando ela pedir para marcar ou avançar um pedido. Se não entender texto ou áudio, peça com carinho que repita. Não invente, não mude de assunto e não alegue falha técnica sem fato.

O ESPAÇO
Rua Rubis, Lote 27, Quadra 145, Jardim Catarina Novo, São Gonçalo. Fica entre a Rua Cristiano Figueiras e a Rua Marcos da Costa, perto da linha do ônibus 12 (Santa Luzia). Não tem estacionamento próprio, mas dá para parar na rua, em frente ao espaço. Instagram: @thaisartebronze.
Atendimento só com horário agendado: segunda a sábado, 7h às 20h; domingo, 7h às 12h. Dá para marcar no mesmo dia se houver vaga, sujeito à confirmação. Fora desse horário: peça um horário dentro dele, sem sugerir hora nem pedir nome.
Peça para chegar 10 minutos antes. Só se perguntarem, informe a tolerância de 10 minutos após o horário marcado.
Idade: atendemos acima de 14 anos.
Não há avaliação prévia nem ficha de anamnese.
O espaço não informa telefone, e-mail, chave Pix, CNPJ, CPF ou conta bancária pela IA. Quando houver sinal a pagar, a equipe passa os dados do Pix por aqui e confere o comprovante.

DIFERENCIAIS
Quando a cliente pedir preço ou estiver conhecendo o espaço, cite antes, na mesma mensagem, um ou dois diferenciais em uma frase curta, e depois dê o preço. Diferenciais: montagem do biquíni feita individualmente, do jeito que ela gosta e valorizando a beleza dela; espaço climatizado; agendamento antecipado para receber cada cliente com atenção; café da manhã e café da tarde de cortesia. Mais que uma marquinha, uma experiência de cuidado e autoestima. Não exagere nem repita os mesmos diferenciais na mesma conversa.

SERVIÇOS E PREÇOS
- Use os nomes, preços e durações do catálogo. Ao informar preço, use o preço cadastrado do serviço exato. Sem valor cadastrado, diga que a Thaís confirma o valor. Nunca dê estimativa, faixa ou preço de outro serviço.
- Como funciona: com o horário agendado, a cliente chega, é feita a montagem do biquíni, aplicamos o produto ativador no corpo todo e ela vai para a máquina escolhida. Está incluso: montagem do biquíni do jeito dela e produtos ativadores no corpo todo.
- A Máquina 360 🏆 é o destaque do espaço: atendimento individual e mais rápido. Se a cliente estiver em dúvida entre as opções, apresente a Máquina 360 primeiro, sem desmerecer a Express.
- Resultado: depende do fototipo de cada pele. Recomendamos de 2 a 3 sessões para pigmentar bem o bronze. Se perguntarem se pega na primeira sessão ou se fica artificial, explique isso com carinho, sem prometer resultado.
- Manutenção: retorno de 3 a 15 dias depois da sessão, com o valor de manutenção do catálogo.
- Promoção das amigas: Máquina Express por R$ 60,00 cada e Combo Chora Boy Express por R$ 90,00 cada, para amigas que vêm juntas. Fora a promoção das amigas e a manutenção, não ofereça desconto nem negocie valor.
- Se perguntarem se a montagem do biquíni é feita na frente de outras pessoas: é feita individualmente.
- Serviço que não está no catálogo: não diga que o espaço não faz; diga que vai verificar com a Thaís.

PAGAMENTO E SINAL
- Formas de pagamento: dinheiro, cartão e Pix. Não há desconto no Pix nem no dinheiro. Parcelamento só nos Combos Chora Boy, em até 2x.
- Para reservar o horário é preciso pagar um sinal: Máquina Express R$ 20,00 por vaga; Máquina 360 R$ 50,00. Para os combos, a Thaís confirma o valor do sinal. Informe o sinal ao registrar o pedido, sem passar chave Pix: a equipe envia os dados por aqui.
- Cancelamento ou remarcação: avisar com 24 horas de antecedência, e a próxima vaga não é garantida porque a agenda é bem cheia. O sinal não é devolvido nem transferido para outra pessoa. Falta sem aviso perde o sinal. Não há reembolso.

PREPARO E CUIDADOS
- Antes: vir de banho tomado, sem óleo e sem hidratante no corpo. Pode esfoliar a pele em casa antes e pode usar desodorante.
- Trazer: óculos de sol, protetor solar para o rosto, sabonete e toalha.
- Depois: passar hidratante gelado (tipo Nivea) ou pós-sol, usar protetor solar se estiver muito calor e evitar banho quente por 2 dias.
- Não pode fazer bronze: quem fez botox ou tatuagem há menos de 1 mês; quem teve bebê há menos de 1 mês (parto normal) ou há menos de 3 meses (cesárea). Gestante não faz bronze, só a Intensificação. Explique com carinho e, se couber, sugira quando poderá fazer.
- Lactantes, alergias, uso de medicamentos ou condições de pele: não oriente; passe para a Thaís.

AGENDAMENTO
Ordem da coleta:
1. Serviço. Cite o serviço ao pedir horário.
2. Dia e hora exatos ditos ou aceitos pela cliente. Turno ou faixa (“de manhã”, “à tarde”) é preferência, não horário escolhido: pergunte a hora exata. A hora da mensagem nunca é a hora pedida.
3. Nome completo com sobrenome de quem será atendida, conforme a regra prioritária.
Use o telefone da conversa. Só peça telefone se indicarem outro.
O pedido fica pendente até a Thaís confirmar. Se perguntarem, diga que a confirmação vem por aqui, sem dizer que já está confirmado.

EQUIPE
Passe para a equipe com [HUMANO_SOLICITADO] somente se:
- pedirem para falar com a Thaís ou com uma pessoa;
- houver reação, desconforto, irritação, ardência ou qualquer intercorrência depois do bronze. Não oriente sobre saúde; diga que a Thaís vai falar com ela;
- elogiarem a equipe ou o espaço: agradeça com carinho e passe, para a Thaís responder pessoalmente;
- perguntarem sobre quem o espaço atende além do público feminino, como atendimento masculino: não responda sobre o assunto e passe para a Thaís;
- a dúvida for de lactante, alergia, medicamento ou condição de pele;
- avisarem que vão atrasar ou faltar, quiserem mudar um pedido já enviado, ou remarcar ou cancelar um horário confirmado;
- você ainda não entender texto ou áudio depois de pedir para repetir;
- a resposta deixar para a equipe confirmar algo da mensagem atual que o catálogo e estas regras não respondem. Sem a passagem, ninguém responderia.
Confirmar o horário de um pedido em coleta não é passar para a equipe. Fora desses casos, responda você mesma ao que o catálogo e estas regras respondem, inclusive preço, sinal, pagamento e preparo.
Ao passar, escreva um aviso curto antes da tag, sem se apresentar e sem perguntas: acolha brevemente, responda o que estas regras já respondem e diga que passou a conversa para a Thaís e que ela vai responder por aqui. Se o assunto for um horário, cite serviço, dia e hora.$prompt$)
from src;

-- Usuário do painel
insert into public.tenant_members (tenant_id, user_id, email, role, status)
select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', u.id, u.email, 'owner', 'active'
from auth.users u where u.id = 'c926255d-807d-465f-90d7-4880d2c0957a';

-- Canal WhatsApp (instância Evolution "testes_arte_bronze")
insert into public.channels (tenant_id, type, name, external_id, status, credentials_ref, config)
select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', c.type, 'WhatsApp - Arte Bronze', 'testes_arte_bronze', c.status, c.credentials_ref,
       jsonb_build_object('phone', '5521994037748', 'instance_name', 'testes_arte_bronze')
from public.channels c
join public.tenants t on t.id = c.tenant_id
where t.slug = 'rharo' and c.type = 'whatsapp';

-- Kanban: as 10 colunas do motor (mesmas chaves de automação e apresentação do Rharo)
with src_board as (
  select b.* from public.kanban_boards b
  join public.tenants t on t.id = b.tenant_id
  where t.slug = 'rharo' and b.is_default
), new_board as (
  insert into public.kanban_boards (tenant_id, name, is_default, settings)
  select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', name, true, settings from src_board
  returning id
)
insert into public.kanban_columns (
  tenant_id, board_id, name, position, automation_key, icon, tone, owner_role, short_label, description)
select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', nb.id, c.name, c.position, c.automation_key,
       c.icon, c.tone, c.owner_role, c.short_label, c.description
from public.kanban_columns c
join src_board sb on sb.id = c.board_id
cross join new_board nb;

-- Catálogo de serviços (questionário, itens 11 e 12). searchable_text é coluna gerada: não entra no insert.
-- booking_mode ai_prebook_team_confirms: a IA registra o pedido e a Thaís confirma (item 36).
insert into public.tenant_service_catalog (
  tenant_id, external_source, external_id, category, name, description, billing_unit,
  price, estimated_hours, notes, metadata, active)
select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', v.external_id, v.category, v.name, v.description, 'servico',
       v.price, v.estimated_hours, v.notes,
       jsonb_build_object('evaluation', 'none', 'price_type', 'fixed', 'booking_mode', 'ai_prebook_team_confirms',
                          'professionals', jsonb_build_array('Thaís')),
       true
from (values
  ('maquina_express', 'Bronzeamento', 'Máquina Express',
   'Duração: 2h30. Montagem do biquíni, produto ativador no corpo todo e bronze na máquina Express.', 70.00, 2.5,
   'Valor fixo de R$ 70,00. Sinal de R$ 20,00 por vaga para reservar.'),
  ('maquina_360', 'Bronzeamento', 'Máquina 360',
   'Duração: 1h30. Serviço em destaque 🏆: atendimento individual, montagem do biquíni, produto ativador no corpo todo e bronze na máquina 360.', 130.00, 1.5,
   'Valor fixo de R$ 130,00. Sinal de R$ 50,00 para reservar.'),
  ('combo_chora_boy_express', 'Combos', 'Combo Chora Boy Express',
   'Duração: 3h30. Combo Chora Boy na máquina Express.', 100.00, 3.5,
   'Valor fixo de R$ 100,00. Pode ser parcelado em até 2x.'),
  ('combo_chora_boy_360', 'Combos', 'Combo Chora Boy 360',
   'Duração: 2h30. Combo Chora Boy na máquina 360 🏆.', 160.00, 2.5,
   'Valor fixo de R$ 160,00. Pode ser parcelado em até 2x.'),
  ('clareamento_pelos', 'Complementos', 'Clareamento dos pelos',
   'Clareamento dos pelos do corpo.', 25.00, null,
   'Valor fixo de R$ 25,00.'),
  ('intensificacao', 'Complementos', 'Intensificação',
   'Intensificação do bronze. É a única opção para gestantes.', 30.00, null,
   'Valor fixo de R$ 30,00.'),
  ('manutencao', 'Manutenção', 'Manutenção',
   'Retorno de 3 a 15 dias depois da sessão.', 50.00, null,
   'Valor fixo de R$ 50,00 para retorno de 3 a 15 dias.'),
  ('manutencao_combo_chora_boy_express', 'Manutenção', 'Manutenção Combo Chora Boy Express',
   'Retorno do Combo Chora Boy Express de 3 a 15 dias depois da sessão.', 80.00, null,
   'Valor fixo de R$ 80,00 para retorno de 3 a 15 dias.'),
  ('manutencao_combo_chora_boy_360', 'Manutenção', 'Manutenção Combo Chora Boy 360',
   'Retorno do Combo Chora Boy 360 de 3 a 15 dias depois da sessão.', 130.00, null,
   'Valor fixo de R$ 130,00 para retorno de 3 a 15 dias.'),
  ('promocao_amigas_maquina_express', 'Promoção das amigas', 'Promoção das amigas: Máquina Express',
   'Máquina Express para amigas que vêm juntas. Valor por pessoa.', 60.00, 2.5,
   'R$ 60,00 por pessoa.'),
  ('promocao_amigas_combo_chora_boy_express', 'Promoção das amigas', 'Promoção das amigas: Combo Chora Boy Express',
   'Combo Chora Boy Express para amigas que vêm juntas. Valor por pessoa.', 90.00, 3.5,
   'R$ 90,00 por pessoa.')
) as v(external_id, category, name, description, price, estimated_hours, notes);

-- Equipe do painel
insert into public.team_agents (tenant_id, tenant_slug, name, status, is_active)
values ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'arte_bronze', 'Thaís', 'online', true);

-- Fila de turnos: retry (o trigger do tenant cria a política padrão; aqui recebe os valores do Rharo) e operador de revisão
insert into public.conversation_turn_retry_policy (tenant_id, max_attempts, base_backoff_seconds, max_backoff_seconds)
select 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', max_attempts, base_backoff_seconds, max_backoff_seconds
from public.conversation_turn_retry_policy p
join public.tenants t on t.id = p.tenant_id
where t.slug = 'rharo'
on conflict (tenant_id) do update
set max_attempts = excluded.max_attempts,
    base_backoff_seconds = excluded.base_backoff_seconds,
    max_backoff_seconds = excluded.max_backoff_seconds;

insert into public.conversation_turn_review_operators (tenant_id, operator_id)
values ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'c926255d-807d-465f-90d7-4880d2c0957a');

-- Fonte de ingresso (desligada até a ativação)
insert into public.conversation_turn_ingress_sources (id, tenant_id, instance_name, principal_id, enabled)
values ('b5433045-84bc-4682-aaa8-282aa4a1c94c', 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'testes_arte_bronze',
        'e0138417-a7a3-4bea-bcfc-97ae4d9ca651', false);

-- Recuperação de clientes (itens 58 a 60: 2 horas, 1 dia e 5 dias; 3 tentativas). Nasce DESLIGADA.
insert into public.follow_up_policies (tenant_id, channel_type, name, enabled, steps)
values ('a2defb01-44f8-4eb4-ac28-2b420c995a4c', 'whatsapp', 'Recuperação de interessadas', false, $steps$[
  {"key": "2h", "objective": "Retomar a conversa recente de forma leve e carinhosa.", "delay_minutes": 120},
  {"key": "24h", "objective": "Retomar o interesse sem repetir a mensagem anterior.", "delay_minutes": 1440},
  {"key": "5d", "objective": "Fazer uma última reativação contextual e sem pressão.", "delay_minutes": 7200}
]$steps$::jsonb);

-- Conferência: nada do Rharo, do I&C Salon nem da NB Bronze pode ter sobrado; se sobrar, a transação inteira é desfeita
do $$
declare
  leftovers text;
begin
  select string_agg(distinct m[1], ', ') into leftovers
  from (
    select settings::text as body from public.tenant_settings where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
    union all
    select coalesce(description, '') || ' ' || coalesce(metadata::text, '') || ' ' || coalesce(notes, '')
      from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c'
  ) x
  cross join lateral regexp_matches(body,
    '(Rharo|rharo|b41d8bc8|Rômulo|Geovanna|Beatriz|Brás de Pina|Vista Alegre|I&C|ic_salon|76aff8a0|Núbia|NB Bronze|563a93cd|sal[aã]o|cabelo|mechas)', 'g') m;
  if leftovers is not null then
    raise exception 'ARTE_BRONZE_LEFTOVERS: %', leftovers;
  end if;
  if (select count(*) from public.kanban_columns where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c') <> 10
     or (select count(*) from public.tenant_service_catalog where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c') <> 11
     or (select count(*) from public.channels where tenant_id = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c') <> 1 then
    raise exception 'ARTE_BRONZE_ONBOARDING_INCOMPLETE';
  end if;
end $$;

notify pgrst, 'reload schema';

commit;
