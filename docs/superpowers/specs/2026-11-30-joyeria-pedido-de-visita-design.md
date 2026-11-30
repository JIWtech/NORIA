# Joyería: pedido de visita ao showroom com a joia de interesse

Data: 30/11/2026. Tenant: `joyeria` (id `1dc637b1-2f4f-4bd0-a88b-5ccd516dcf74`), atendimento de varejo
(`noria_turn_pipeline` com capability `retail_v1`, EXT `n8n/sources/joyeria_extension.js`).

## Intenção

Quando um cliente da Joyería quiser ir ao showroom (Av. Pelinca, 257, Campos dos Goytacazes/RJ), a IA
registra um **pedido de visita** com a **joia de interesse** e o **dia e horário** que o cliente informou.
A equipe confirma o pedido pelo **Kanban**. O objetivo é que a equipe saiba, antes da visita, o que o
cliente quer ver e quando vem.

Hoje a Joyería não tem agendamento: o retail só apresenta produtos, envia fotos e link, aciona a
especialista e faz handoff. O prompt menciona "horário marcado" no showroom, mas nada registra o horário.
Nunca houve agendamento da Joyería no banco.

## Comportamento esperado (decidido com o dono)

1. A visita é **opcional**. A IA só segue para o pedido quando o **cliente** demonstra que quer ir ao
   showroom. A IA nunca oferece nem empurra a visita por conta própria.
2. A IA **confirma o interesse** antes de registrar: fecha a joia de interesse, o dia e o horário,
   perguntando só o que faltar, uma coisa por vez.
3. A IA repete o resumo e pede confirmação ("Então anoto sua visita para quinta, às 15h, para ver a
   aliança Abaulada 4 mm. Confirma?").
4. Com a confirmação do cliente, o pedido entra no painel como `pending_confirmation`, com a joia (dados
   do catálogo), o dia e o horário. A IA responde que a equipe vai confirmar.
5. A equipe confirma ou sugere outro horário **pelo Kanban** (fluxo já existente), e o cliente recebe a
   mensagem do modelo da empresa.
6. A confirmação é **sempre da equipe**. A Joyce prefere atendimento humano e quase toda conversa passa
   por um humano em algum momento; o papel da IA é deixar o pedido pronto (joia, dia, horário) para a
   equipe, nunca confirmar. Conversa já em atendimento humano: a IA não responde e a equipe agenda pelo
   painel, como hoje.

## Objetivos

- Pedido de visita registrado em `appointments` com status `pending_confirmation`, a joia de interesse
  e o dia/horário pedidos.
- A joia sempre vem do catálogo do tenant (`product_catalog_items`), relida pelo CORE por `id` e
  `tenant_id`. Nunca texto livre do modelo.
- A equipe vê a joia e o horário no card do Kanban e confirma ou sugere outro horário por lá.
- O mecanismo de "pedido de visita" fica genérico no CORE e reaproveitável por outros tenants de varejo;
  a política da Joyería fica na EXT e nas configurações.

## Não objetivos

- A IA não confirma a visita sozinha, não reserva capacidade, não controla agenda nem
  quantidade de visitas por horário.
- Atendimento em casa continua como hoje (handoff `HOME_VISIT_REQUEST`).
- Não muda o fluxo de venda (pagamento, reserva, medidas do casal).

## Anti-objetivos (falhou mesmo que funcione)

- A IA oferecer visita sem o cliente pedir, ou insistir nela.
- Pedido registrado com joia errada, inventada ou de outro tenant.
- Pedido registrado sem o cliente ter confirmado o resumo.
- Promessa de visita confirmada ao cliente antes da equipe confirmar.
- Regra comercial da Joyería escrita dentro do CORE, ou regex interpretando intenção do cliente.

## Restrições

- Regras do projeto (`AGENTS.md`, `.agents/rules/anti-hardcode-core-ext.md`): a EXT decide a política
  comercial, o CORE executa o contrato e permanece genérico; Gemini interpreta a linguagem; regex só
  para parsing técnico (data e hora).
- Isolamento por tenant em toda leitura e escrita (produto, agendamento, conversa).
- Editar as fontes canônicas em `n8n/sources/` e regenerar com `scripts/build_noria_workflows.cjs`.
- Os exports de workflow não ficam no git (`n8n/workflows/*.json` é ignorado): baixar a versão publicada
  pela API do n8n antes do build. O build preserva partes dos nós publicados; conferir o diff do nó.
- Publicar workflow, alterar configuração de produção e enviar WhatsApp real só com autorização
  explícita do dono.

## Abordagens consideradas

1. **Dentro do pipeline de varejo (escolhida).** O contrato semântico do retail passa a reconhecer o
   pedido de visita e o dia/horário. A EXT da Joyería decide quando registrar. O CORE ganha uma ação
   genérica que grava o pedido. Segue CORE × EXT, garante a joia vinda do catálogo e fica reaproveitável.
   É a de maior esforço.
2. **Liberar o `appointment_request` legado para a Joyería.** A IA emitiria `[ACAO: CRIAR_AGENDAMENTO|...]`
   com a joia no texto. Mais rápida, mas mistura dois pipelines, a joia vira texto livre sem conferência
   e contraria o desenho do retail. Descartada.
3. **Só notificar a especialista pelo WhatsApp.** Simples, mas não cria o agendamento no painel nem a
   confirmação pelo Kanban. Descartada.

## Desenho

### 1. Contrato semântico do retail (Gemini interpreta)

Estender `noria_retail_semantic_intent_v1` (nova versão do contrato) com um bloco de visita, por exemplo:

- intenção `showroom_visit_request` no vocabulário de intents;
- `visit`: `{ wants_visit, date_text, time_text, confirmation }`, onde `confirmation` indica se o
  cliente **confirmou o resumo proposto no turno anterior** (`confirmed`, `declined`, `changed`, `none`).

O Gemini só interpreta. Data e hora são normalizadas no CORE com o parser técnico já existente
(`parseAppointmentStartAt`: `AAAA-MM-DD`, `DD/MM`, hoje, amanhã, `HH:mm`, `NNh`) no fuso do tenant.

### 2. Estado entre turnos: proposta de visita

O retail não persiste estado. O resumo proposto (itens, data, hora) precisa sobreviver até o "sim" do
cliente. O CORE grava a proposta no evento de saída do turno em que ela foi feita
(`raw_payload.retail_pipeline.visit_proposal`: `item_ids`, `date`, `time`, `proposed_at`) e, no turno
seguinte, entrega a última proposta aberta da conversa à EXT como contexto. A proposta deixa de valer
quando é registrada, recusada, substituída por outra ou passa a janela de validade (proposta: 24 h).

### 3. Política na EXT da Joyería (`joyeria_extension.js`)

A EXT decide, com base no contrato semântico e na proposta aberta:

- **sem pedido de visita do cliente**: nada muda. A IA pode continuar informando que a medida é tirada no
  showroom com horário marcado (fato da marca), mas não pergunta "quer agendar?"; o fluxo só começa
  quando o cliente diz que quer ir. Visita para tirar a medida conta como pedido de visita, com a aliança
  escolhida como joia;
- **pedido de visita sem joia, dia ou horário**: apresentar informação pedindo só o que falta. Joia:
  produto com role `interested`/`selected` no turno ou na conversa (até 3 itens); se nada estiver
  identificado, perguntar uma vez qual peça interessou. Se o cliente não souber, seguir com as peças
  apresentadas na conversa. Se não houver item do catálogo (ex.: ouro maciço, sem item cadastrado, ou
  "quero conhecer o showroom"), registrar com o **interesse descrito** pelo cliente (material/categoria do
  vocabulário semântico), marcado como "não é item do catálogo" — nunca inventar item;
- **tudo identificado, horário válido, sem confirmação**: propor o resumo (vira `visit_proposal`);
- **cliente confirmou a proposta**: decidir a ação `request_showroom_visit` com os `item_ids`, data e hora
  da proposta;
- **cliente mudou algo**: nova proposta; **recusou**: descartar a proposta.

Horário válido: no futuro e dentro da janela da visita configurada (ver configuração). Fora disso, a EXT
pede outro horário.

**Visita × especialista.** O aviso à especialista continua como hoje (a IA segue atendendo). No turno em
que o pedido de visita é registrado, a resposta diz só que a equipe vai confirmar a visita, sem a frase
"Uma especialista irá entrar em contato", e o aviso enviado à especialista passa a incluir o pedido de
visita (joia, dia, horário). Handoff explícito (`HUMAN_REQUESTED`, troca, reclamação) prevalece sobre a
visita.

**Depois de registrado:**

- cliente muda dia, hora ou joia com o pedido pendente: nova proposta, confirmação e atualização do
  mesmo pedido (o RPC sobe `request_version`; o Kanban pede para atualizar o quadro);
- cliente quer cancelar: handoff para a equipe (sem ação de cancelar no retail);
- cliente pergunta se a visita está confirmada: a redação recebe o status real do agendamento como fato
  e nunca diz "confirmada" antes de `status = confirmed`;
- depois de a equipe pedir outro horário, um novo horário do cliente passa de novo por proposta e
  confirmação.

### 4. Ação genérica no CORE

Nova ação autorizada no retail (`retailAuthorized` e `runRetailTurnFinalize`), por exemplo
`register_visit_request`:

- relê os itens por `id` + `tenant_id` em `product_catalog_items` (via `retailLoadItems` ou equivalente);
  item inexistente ou de outro tenant cancela a ação e vira handoff;
- grava pelo RPC `magia_upsert_appointment_request` (idempotente por `request_key` da conversa,
  `status = pending_confirmation`) com `p_details`:
  - `services`: um rótulo legível com a joia (ex.: `"Visita ao showroom: Aliança Abaulada 4 mm"`), para
    o painel, o Kanban e o modelo de mensagem `{servicos}` já mostrarem a joia sem mudança de tela;
  - `products`: dados estruturados do catálogo (`item_id`, `item_code`, `name`, `model`, `width_mm`,
    `price` quando houver);
  - `requested_date`, `requested_time`, `source: "retail_visit_request"`, `conversation_session_id`;
- responde ao cliente com o modelo `received_template` da empresa (a equipe vai confirmar);
- falha no registro vira handoff com motivo técnico, nunca resposta de sucesso.

O nome do cliente vem do contato do WhatsApp; **não** exigir nome completo, ao contrário do fluxo legado.

### 5. Configuração da Joyería (Supabase, com autorização)

- `appointment_request`: `mode = operator_confirmation`, `received_template`, `confirmation_template`,
  `slot_rejected_template`. É o que o roteador exige para os botões do Kanban (`confirm_appointment_request`
  e `reject_appointment_slot`). Textos propostos pela equipe da Joyería.
- Janela da visita **própria do fluxo**, em `retail_policy.showroom_visit` (ex.: `enabled: true`,
  `window: { start: "09:00", end: "17:00" }`), e **não** o `business_hours` geral do tenant: o expediente
  geral mudaria outras mensagens da Joyería (aviso de fora do expediente, redação do retail) e o
  resolvedor atual trata domingo como fechado. Os dias de funcionamento não estão definidos (o prompt
  proíbe afirmar dias da semana): a IA valida só o horário, registra qualquer dia e a equipe confere o dia
  ao confirmar.
- Prompt: alinhar o trecho "agendar medição" e "horário marcado" ao novo fluxo (a IA registra o pedido e a
  equipe confirma; não promete visita).
- Kanban: pedidos `pending_confirmation` vão para a coluna `confirmar_agendamento` se existir, senão para
  `agendamentos` (já existe na Joyería). Avaliar criar a coluna "Confirmar visita".

### 6. Painel

O fluxo de confirmação pelo Kanban já existe (`AppointmentRequestActions`, colunas e roteador). Com a
joia no rótulo de `services`, ela aparece no card e na tela de Agendamentos sem mudança. Opcional:
mostrar detalhes de `metadata.products` (largura, preço) no card.

## Testes e validação

- EXT: decisões para cada caso do item 3 (sem visita, falta dado, proposta, confirmação, mudança,
  recusa, horário inválido).
- CORE: ação grava com joia relida do catálogo; item de outro tenant ou inexistente vira handoff;
  idempotência; resposta com o modelo; proposta persistida e expirada.
- Roteador: confirmar e sugerir outro horário com a configuração da Joyería.
- Painel: card do pedido mostra a joia e o horário.
- Validação ponta a ponta local, como no teste de anexos de 30/11 (painel local, roteador local, número
  de teste do dono), antes de publicar.

## Decisões registradas

Do dono (30/11): visita opcional, só quando o cliente quer; a IA confirma o interesse (joia, dia,
horário) antes de registrar; a equipe confirma pelo Kanban; a confirmação é sempre da equipe; caminho
"dentro do pipeline de varejo".

Do Claude (para o dono conferir): pedido sem item do catálogo registra o interesse descrito; visita
registrada substitui a frase da especialista naquele turno e o aviso à especialista leva a visita;
mudança refaz proposta e atualiza o pedido; cancelamento vira handoff; status real da visita como fato
para a redação; janela da visita própria (9h–17h, sem validar dia); a IA pode citar que a medida é no
showroom, mas não oferece a visita.

## Deixado para quem construir

- Nomes exatos de campos, versão do contrato e onde ficam as funções puras (`noria_retail.js`).
- Detalhes da janela de validade da proposta e do `request_key`.
- Se o card mostra os detalhes de `metadata.products` além do rótulo.
