# Contrato CORE × EXT para a coluna do Kanban (`noria_kanban_placement_v1`)

Proposta de 27/11/2026. Ainda não aprovada nem implementada. Card no Trello: "Kanban: coluna do card decidida pela EXT de cada tenant".
Escopo: noria, joyeria, ic_salon, clinica_nubia_oficial e wesley_automoveis. Royal 4x4 e Universo Prata ficam de fora.

## Revisão de 27/11 (vale sobre o restante do documento)

Conferido no código e no Supabase:

1. **Nenhum tenant do escopo, fora a Genesis, tem coluna comercial hoje.** NORIA, Joyeria, Salon e Núbia só têm colunas operacionais (IA, humano, sinal, agendamento, follow-up, finalizadas, abandonadas). A camada comercial da EXT não teria quem a usasse agora. Fica adiada até um tenant criar uma coluna comercial; nada muda nas EXT nem no n8n nesta fase.
2. **A Genesis fica fora da mudança.** Ela já funciona pelo caminho próprio (`sales_leads.stage_key`, `magia_sales_save/move`). Mexer nela só traz risco.
3. **O mapa de papéis vai em `kanban_boards.settings.kanban_roles`**, não em `tenant_settings`. O painel já carrega o quadro padrão com `settings` (`loadKanbanConfig`), sem consulta nova, e o mapa fica preso ao quadro e ao tenant.
4. **Há dois caminhos de cálculo no painel**, e os dois precisam mudar juntos: a carga completa (`eventsToKanban` → `resolveTenantKanbanStage` → `conversationKanbanCandidates`) e o tempo real (`applyIncomingEvent.js` → `resolveEventTargetColumn`, com `live: true`). Se mudar só um, o card pula de coluna ao recarregar.
5. **Os papéis saem dos campos técnicos que os eventos já têm** (`service`, `handoff`, `sender_type`, `ai_provider`, `close_reason`, `payment_signal`). Ler esses campos é parsing técnico, não regra de negócio. Não é preciso mudar o CORE para emitir o papel nesta fase.
6. **Sem mapa no quadro, o resultado tem de ser idêntico ao de hoje.** O mapa padrão reproduz as listas de candidatos atuais, e um teste de caracterização trava isso antes de qualquer refatoração.
7. **"Está com humano" pelo `owner_role` da coluna:** adiado (ver Andamento). O `owner_role` hoje só valida o mapa do quadro.
8. **Achado na etapa 1:** o evento "Conversas IA" (a etiqueta mais comum) não cai no papel `ai_active`. Ele vira "etapa com nome de coluna" e vai direto para `conversas_ia`. Os papéis `ai_active` e `first_contact` só aparecem com etapa vazia ou "Qualificacao". Na etapa 3, mapear `ai_active` para outra coluna não teria efeito nos eventos comuns da IA; antes disso é preciso decidir se as etiquetas operacionais do CORE ("Conversas IA", "Pipeline", "Buffering") viram papel.
9. **Abandonadas:** o problema do `to_column` gravado, que impede o card de virar abandonado, só aparece quando o CORE gravar coluna. Fica para a etapa do CORE.

## Plano (local, sem commit, sem publicar e sem tocar produção)

| Etapa | O que | Onde | Risco |
| --- | --- | --- | --- |
| 0 | Teste de caracterização: colunas reais de NORIA, Joyeria, Salon e Núbia oficial × eventos típicos do CORE, nos dois caminhos (carga e tempo real). Grava o comportamento atual. | `app/tests/features/` | Nenhum: só teste |
| 1 | Módulo puro `kanbanRoles.js`: detecta o papel do evento e resolve papel → coluna pelo mapa do quadro, com mapa padrão igual às listas atuais. Testes primeiro. | `app/src/services/kanban/` | Baixo: ainda sem uso |
| 2 | `conversationKanbanCandidates` passa a usar o módulo. A caracterização precisa continuar verde, sem nenhuma mudança. | `cardRouting.js` | Médio: os dois caminhos usam essa função |
| 3 | Ler `board.settings.kanban_roles` e `owner_role` quando existirem. Testes com quadro com e sem mapa. | `eventsToKanban.js`, `applyIncomingEvent.js` | Médio |
| 4 | Tirar as regras com `ic_salon` do código, trocando por opção do quadro com o mesmo efeito. | `eventsToKanban.js` | Médio: o Salon depende disso |
| 5 | Só com autorização: gravar o mapa de um tenant em produção (`kanban_boards.settings`) e conferir no painel. Rollback: apagar a chave. | Supabase | Alterar produção |
| 6 | Depois, e só se houver coluna comercial: bloco `kanban` na EXT e validação no CORE, como descrito abaixo. | n8n | Publicar workflow |

### Andamento

Commits no `dev` em 28/11, ainda sem push: `7c7961a4` (papéis, mapa do quadro e agendamento independente), `da78bc98` (falta, sinal e finalizar pela opção do tenant) e `ccb1bca5` (aba Comerciais), mais o commit deste documento e do SQL do Salon. O painel publica a cada push no `dev`; o `dev` local também leva commits de outra sessão (motor e Núbia).


- **Etapas 0 a 2:** feitas. Caracterização em `app/tests/features/kanbanPlacementCharacterization.test.js`, módulo `app/src/services/kanban/kanbanRoles.js` e `conversationKanbanCandidates` usando o módulo.
- **Etapa 3:** feita para a coluna. O quadro lê `settings.kanban_roles`, valida cada entrada contra as colunas e o `owner_role` (papel humano não vai para coluna da IA, papel da IA não vai para coluna humana, encerramento só para coluna neutra) e anexa o mapa às colunas (`kanbanRoles`). Como o tempo real recebe as mesmas colunas, os dois caminhos usam o mesmo mapa. "Conversas IA" e etiquetas técnicas sem coluna ("Pipeline", "Buffering") passaram a ser o papel da IA. Sem mapa, nada muda. Testes: `app/tests/features/kanbanBoardRoles.test.js`.
- **Adiado da etapa 3:** usar `owner_role` para decidir o dono do card. Hoje o dono vem do evento (transferência, atribuição) e do grupo de colunas do mapa (ver a revisão por etapas abaixo). Ainda com chave fixa: `kanbanMoveBlockReason` (colunas especiais, que o mapa não deixa reaproveitar) e `humanKanbanStage`, que só reconhece a coluna humana padrão num movimento manual; o movimento manual já grava pedido ou atribuição pelo papel da coluna.

- **Etapa 4:** feita no cálculo do Kanban. As 4 regras com `ic_salon` em `eventsToKanban.js` (reserva concluída sai do quadro, reserva vinculada por ID, pedido separado da conversa encerrada, data do pedido) passaram a seguir `settings.appointment_outcome_tracking`, por decisão do responsável em 27/11. Hoje só o Salon tem a opção ligada, então nada muda em produção. O carregamento (`clientDataTransforms.kanbanOptions`) repassa a opção em `kanbanConfig.appointmentOutcomeTracking`; os testes do Salon passaram a declarar a opção, como em produção. Teste novo: `app/tests/features/kanbanAppointmentOutcomeOption.test.js`.
- **Slugs nas telas e ações de agendamento (27/11):**
  - Botão "Finalizar atendimento" no card de agendamento separado da conversa: segue `appointment_outcome_tracking` (`canFinishConversationFromCard`, em `kanbanCardReason.js`).
  - Sinal por destinatário (`magia_deposit_required_recipients` e o nome de quem seria atendido, em `appointmentOutcome.js`, `Kanban.jsx` e `Appointments.jsx`): segue o comparecimento, por decisão do responsável. O índice só é carregado com `appointment_outcome_tracking` ligado, então nada muda em produção; a consulta `magia_deposit_required_contacts` deixa de ser usada pelo painel.
  - Proposta de horário (`appointmentRequest.js`): **slug mantido de propósito**, por decisão do responsável. Só o motor próprio do Salon trata a resposta. Sai quando houver um marcador de capacidade na configuração.
  - Fluxo da falta: segue `settings.appointment_outcome.no_show_flow` (`reschedule_invite` ou `pix_message`; sem a opção, `pix_message`), por decisão do responsável. Função `noShowFlow` em `noShowMessage.js`, usada em `Kanban.jsx` (mensagem de falta e convite) e `Appointments.jsx`. Testes: `app/tests/unit/noShowFlow.test.js` e `app/tests/features/kanbanRescheduleInviteRender.test.js`.
  - **Decisão (28/11):** o fluxo da falta do Salon é o convite para remarcar (`reschedule_invite`). O modelo de mensagem com Pix do Salon fica gravado, sem uso.
  - **Aplicado em 28/11 às 17:22 UTC**, com autorização do responsável: `26_proposta_no_show_flow.sql` no Salon. Conferido depois: `no_show_flow = reschedule_invite`, modelo de mensagem mantido, comparecimento ligado. O painel publicado ignora a chave; o efeito começa quando o painel novo for publicado. Rollback: `26_proposta_no_show_flow_rollback.sql`, junto com o rollback do painel.
  - **Ordem obrigatória para publicar:** aplicar `clients/ic_saloon/26_proposta_no_show_flow.sql` (grava `reschedule_invite` no Salon; conferido em leitura que atinge 1 linha) **antes** do push no `dev`, porque o painel publica a cada push. Sem a chave, o Salon passaria a abrir a mensagem com Pix no lugar do convite. O painel atual ignora a chave, então aplicar antes não muda nada. Rollback: `26_proposta_no_show_flow_rollback.sql`, junto com o rollback do painel.
  - Único `ic_salon` que resta no painel: a proposta de horário, mantida de propósito. Continuam outros slugs fixos, fora deste trabalho: a Genesis (`isGenesisSalesTenant`, caminho comercial próprio, de propósito), a lista de follow-ups só para `clinica_nubia_oficial` e Genesis (`tenantDataReads.loadFollowUpJobs`) e o nome do robô do `clinica_nubia` antigo (`clientDataTransforms.js`).
- **Revisão do diff (28/11):** a validação passou a impedir que um papel de conversa aberta vá para "Finalizadas", porque coluna de encerramento só aceita papel de encerramento. O arrasto manual passou a seguir o mapa também para a coluna da IA e para a do atendente. Dois testes foram fortalecidos: o de "Sem responsável" agora tem atendente ativo e falha com a regra antiga, e o de equivalência ganhou listas fixas tiradas do código antigo. O slug de `loadFollowUpJobs` ficou como estava: a lista só vai para `eventsToKanban`, que não usa esse parâmetro.
- **Revisão por etapas (27/11):** com um mapa apontando para coluna própria do tenant, regras secundárias ainda usavam listas fixas e a carga completa e o tempo real divergiam. Eram a coluna da IA de reserva, a reabertura em tempo real, o agendamento confirmado que puxa o card, o pedido aberto que não puxa card da equipe, o "Sem responsável" (no painel e nos movimentos pendentes) e o movimento manual para a coluna de espera. Corrigido com os grupos `aiColumnKeys`, `aiFallbackCandidates`, `humanColumnKeys` e `unassignedColumnKeys` em `kanbanRoles.js`. Os papéis da IA sem coluna própria herdam a de "IA ativa", e a validação guarda a chave real da coluna. Sem mapa, as listas são as de antes. Sem efeito em produção hoje, porque nenhum quadro tem mapa. Testes em `kanbanBoardRoles.test.js` e `kanbanRoles.test.js`.

Cada etapa só começa com a anterior verde (`npm test` em `app/` mais a caracterização). Lembrete: o painel publica a cada push no `dev`, por isso nada é enviado sem teste e autorização.

## Problema

- Na Genesis, a EXT escolhe a etapa (`stage_key`) pelos papéis de `tenant_settings.sales.stage_keys`, o banco valida e grava em `sales_leads.stage_key`. Funciona.
- Nos demais tenants, ninguém do lado do negócio escolhe a coluna. O CORE grava uma etiqueta fixa em `channel_events.stage` e o painel adivinha a coluna com regras próprias (`app/src/services/kanban/cardRouting.js`, aliases em `kanbanHelpers.js`, regras com `ic_salon` no código). Colunas comerciais criadas pelo tenant nunca recebem card, e etiquetas sem coluna caem em "Conversas IA".

## Princípio

| Quem | Faz | Não faz |
| --- | --- | --- |
| CORE | Observa fatos operacionais, aplica o mapa do tenant, valida e grava a coluna, aplica o dono (IA ou humano) | Escolher coluna por nome ou por regra de negócio |
| EXT do tenant | Escolhe a coluna comercial do turno e mantém o mapa de papéis do tenant | Gravar no banco ou ignorar a validação do CORE |
| Supabase | Guarda o quadro, as colunas e o mapa de papéis por tenant | — |
| Painel | Desenha a coluna gravada | Deduzir coluna de etiqueta |

## Duas camadas de decisão

A EXT só roda durante um turno da IA. Vários movimentos acontecem fora do turno: atendente responde, operador encerra, job de follow-up envia, agendamento muda de status. Por isso a decisão tem duas camadas, e as duas pertencem ao tenant.

1. **Coluna comercial (no turno):** a EXT devolve `kanban.column_key`. Exemplos: "Produtos apresentados" na Joyeria, "Leads quentes" na Genesis.
2. **Coluna operacional (dentro ou fora do turno):** o CORE traduz um fato num **papel** e procura o papel no mapa do tenant, guardado em `tenant_settings.kanban.roles`. O mapa é configuração do tenant; o CORE só o aplica. É o mesmo padrão do `sales.stage_keys` da Genesis, estendido a todos.

### Papéis operacionais (lista fechada, mantida pelo CORE)

| Papel | Fato que o dispara | Exemplo de coluna |
| --- | --- | --- |
| `ai_active` | IA respondeu e segue no atendimento | `conversas_ia` |
| `first_contact` | Primeira mensagem da sessão | `conversas_ia` ou `novas_conversas` |
| `human_waiting` | Transferência pedida (cliente, EXT ou trava) sem atendente | `aguardando_humano` |
| `human_assigned` | Atendente assumiu ou respondeu | `com_humano` |
| `technical_review` | Erro técnico (`technical_error`, `core_error`) | `aguardando_humano` |
| `payment_review` | Sinal informado, aguardando conferência | `verificar_sinal` |
| `appointment_request` | Pedido de agendamento pendente | `confirmar_agendamento` |
| `appointment_confirmed` | Agendamento confirmado | `agendamentos` |
| `no_show` | Falta registrada | `nao_compareceu` |
| `follow_up_waiting` | Follow-up enviado, sem resposta | `follow_ups` |
| `closed` | Conversa encerrada ou reiniciada | `finalizadas` |

Um papel sem coluna no mapa usa o `fallback` do papel, também configurado (ex.: `payment_review` → `aguardando_humano` em tenant sem "Verificar Sinal"). Sem fallback, a coluna fica como está e o card ganha `needsReview`.

### Configuração por tenant (exemplo da Núbia)

```json
"kanban": {
  "placement_source": "ext",
  "roles": {
    "ai_active": "conversas_ia",
    "first_contact": "conversas_ia",
    "human_waiting": "aguardando_humano",
    "human_assigned": "com_humano",
    "technical_review": "aguardando_humano",
    "payment_review": "verificar_sinal",
    "appointment_confirmed": "agendamentos",
    "follow_up_waiting": "follow_ups",
    "closed": "finalizadas"
  },
  "fallbacks": { "appointment_request": "agendamentos", "no_show": "agendamentos" },
  "abandoned_after_hours": 24
}
```

`placement_source`: `legacy` (regra atual do painel), `shadow` (calcula e registra, mas o painel segue a regra atual) ou `ext` (o painel usa a coluna gravada).

## Entrada do CORE para a EXT (fase `commercial_decision`)

O CORE acrescenta o bloco `kanban` à entrada que já envia:

```json
"kanban": {
  "contract": "noria_kanban_placement_v1",
  "board_id": "<uuid do quadro padrão do tenant>",
  "current_column_key": "conversas_ia",
  "columns": [
    { "key": "conversas_ia", "owner_role": "ai", "position": 0 },
    { "key": "produtos_apresentados", "owner_role": "neutral", "position": 1 }
  ],
  "facts": ["inbound_customer_message"]
}
```

- `columns` vem de `kanban_columns` do quadro padrão, sempre filtrado por `tenant_id`. A EXT não consulta outro quadro.
- `facts` lista o que o CORE já sabe neste turno, sem interpretação comercial.

## Saída da EXT para o CORE

Bloco `kanban` dentro da decisão que cada EXT já devolve (`commercial_decision` na Joyeria, `decisionData` na Genesis):

```json
"kanban": {
  "contract": "noria_kanban_placement_v1",
  "column_key": "produtos_apresentados",
  "reason_code": "PRODUCTS_PRESENTED",
  "evidence_ids": ["MSG_3"]
}
```

- `column_key: null` significa "sem opinião comercial": o CORE aplica o papel operacional.
- A Genesis continua com `stage_key` e `sales_leads`; o bloco `kanban` repete a mesma chave para o contrato ficar uniforme.

## Validação no CORE (fail closed)

A coluna é recusada quando:

1. `column_key` não existe no quadro padrão do tenant (inclui chave de outro tenant);
2. `handoff.required = true` e a coluna não é `owner_role = human`;
3. a IA segue no atendimento e a coluna é `owner_role = human`;
4. o contrato ou a versão não confere.

Coluna recusada: a resposta ao cliente segue normalmente, a coluna fica como estava, o evento registra `kanban_error` com o motivo e o card ganha `needsReview`. A Genesis mantém a regra mais rígida que já tem (`COMMERCIAL_DECISION_STAGE_INVALID` interrompe o turno).

## Precedência

Da mais forte para a mais fraca:

1. `closed` / `no_show`
2. Controle humano (`human_assigned`, depois `human_waiting`). Enquanto a conversa está com humano, a EXT não roda.
3. `technical_review`
4. `payment_review`, `appointment_request`, `appointment_confirmed` (cards de agendamento seguem o status do agendamento)
5. Coluna comercial da EXT
6. `follow_up_waiting`
7. `ai_active` / `first_contact`

Movimento manual do operador grava a mesma estrutura com `decided_by: "operator"` e vale até o próximo fato de precedência maior.

## Gravação

**Fase 1, sem mudar schema.** O CORE grava no evento de saída:

```json
"raw_payload": {
  "kanban_transition": {
    "contract": "noria_kanban_placement_v1",
    "from_column": "conversas_ia",
    "to_column": "produtos_apresentados",
    "decided_by": "ext",
    "role": null,
    "reason_code": "PRODUCTS_PRESENTED",
    "moved_at": "2026-11-27T15:00:00Z"
  }
}
```

O painel já respeita `kanban_transition.to_column` nos tenants que não são Genesis (`resolveTenantKanbanStage`). `decided_by` aceita `ext`, `core_role` ou `operator`.

**Fase 2, com mudança de schema (precisa de aprovação).** Tabela com a coluna atual por conversa, nos moldes de `sales_leads`: `tenant_id`, `channel_type`, `chat_id`, `session_id`, `column_key`, `revision` e RLS por tenant. Assim o painel lê o estado sem reprocessar todo o histórico.

## O que muda no painel

- Com `placement_source = ext`, usar `kanban_transition` gravado e parar de deduzir a coluna da etiqueta.
- Decidir "está com humano" pelo `owner_role` da coluna, não pela lista fixa `HUMAN_KANBAN_COLUMNS`.
- Tirar as regras com `ic_salon` do código.
- "Conversas abandonadas" segue como visão calculada pelo tempo (`abandoned_after_hours` vem da configuração). Atenção: hoje `resolveTenantKanbanStage` devolve `kanban_transition.to_column` antes de checar o tempo parado, então um card com coluna gravada nunca vira abandonado. Isso precisa mudar junto.

## Por EXT

| Tenant | EXT | O que falta |
| --- | --- | --- |
| Genesis | `genesis_extension.js` | Só repetir `stage_key` no bloco `kanban`; já está correto |
| Joyeria | `joyeria_extension.js` (`noria_retail_decision_v1`) | Devolver `kanban.column_key` a partir das ações (produtos apresentados, especialista, handoff) |
| Núbia | `nubia_extension.js` (v2 inativa) | Incluir o bloco no `noria_services_decision_v2` ou usar só o mapa de papéis até a v2 entrar |
| I&C Salon (e Rharo, Arte Bronze) | Motor de salão (`n8n/sources/salon/salon_engine.js` + adaptador) | O adaptador emite o mesmo contrato; os papéis de agendamento já cobrem quase tudo |
| NORIA | `noria_extension.js` (só entrega a política) | Usar só o mapa de papéis; fase de decisão apenas se surgir coluna comercial |

## Implantação por tenant

1. Gravar `kanban.roles` e `placement_source = shadow` (alteração de produção, com autorização).
2. CORE calcula e grava `kanban_transition` com `decided_by`; o painel continua na regra atual.
3. Comparar, por alguns dias, a coluna atual com a calculada; registrar as divergências.
4. Trocar para `placement_source = ext` no tenant. Rollback: voltar para `legacy`.

## Testes

- CORE: validação (chave inexistente, chave de outro tenant, handoff em coluna da IA, contrato errado) e precedência.
- Cada EXT: casos que geram cada coluna comercial e `column_key: null`.
- Painel: com `placement_source = ext`, o card cai na coluna gravada; com `legacy`, nada muda.
- Isolamento: a lista de colunas e a validação usam só o `tenant_id` do turno.

## Decisões pendentes

1. Aprovar o princípio e a lista de papéis.
2. Aprovar a fase 2 (nova tabela).
3. Leads mornos e frios da Genesis no Follow Ups (card próprio no Trello).
