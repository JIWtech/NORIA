# Plano de correções — Outros tenants (03/12/2026)

## Ponto A — Aba Conversas presa em "Follow-up" (todos os tenants)

### Problema
Quando a IA envia um follow-up e, em seguida, um operador assume a conversa (atribuição, resposta manual ou handoff) sem que o cliente volte a responder, a conversa continua marcada com `waitingForFollowUp = true`. Com isso, ela desaparece da aba **Ativas** e permanece presa na aba **Follow-up** em Conversas, divergindo do Kanban (que já tira o card de Follow Ups quando há controle humano).

### Causa confirmada no código
1. **`app/src/services/timeline/conversationFilters.js:5-26`** — `isConversationWaitingForFollowUp(conv = {})` verifica apenas `status === 'finalizado' || stage === 'finalizado'` e `latestFollowUpAt > latestCustomerInboundAt`. Não verifica controle humano (`status === 'atendimento_humano'`, `ownerKind === 'agent'`, `handoff === true`, `salesAiLocked === true`, estágio humano ou `owner` humano explícito), nem delega o encerramento a `isConversationClosed(conv)`.
2. **`app/src/services/conversations/eventsToConversations.js:335-336`** (carga) e **`app/src/services/conversations/applyIncomingEvent.js:303-304`** (tempo real) — atribuem `waitingForFollowUp = isConversationWaitingForFollowUp(conversation)` diretamente.
3. **`app/src/services/timeline/conversationFilters.js:101-111, 154-158`** — `matchesConversationTab` e `getConversationTabCounts` enviam toda conversa aberta com `waitingForFollowUp === true` para a aba `'follow_up'` e a removem da aba `'ativas'`. O mesmo campo orienta a abertura inicial em **`app/src/features/conversations/components/Conversations.jsx:798-799`**.
4. **Lacuna secundária na projeção de eventos de atribuição/handoff**:
   - **`app/src/services/conversations/conversationLifecycle.js:63-75`**: `applyConversationLifecycle` marca `status = 'atendimento_humano'` para `event.handoff`, estágio `'Atendimento humano'`/`'sales_human'`, `service === 'manual_reply'`, `sender_type === 'agent'`, `ai_provider === 'human_operator'` e `whatsapp_fromMe`, mas **não** inclui `event.service === 'conversation_assigned'`, `event.service === 'handoff_requested'` nem `event.sender_type === 'human'`. Se o evento chegar sem `handoff: true` e sem `stage: 'Atendimento humano'` (ex.: mantendo `stage: 'Follow-up 3h'` ou vazio) e sem nome de agente atribuível, a conversa pode manter `status = 'ia_ativa'`.
   - **`app/src/services/conversations/applyIncomingEvent.js:270-286`**: em tempo real, quando chega `manual_reply` / `sender_type: 'agent' | 'human'` / `ai_provider: 'human_operator'` sem `assignee` explícito (ex.: resposta pelo celular), o bloco `isHumanHandoff` não reavalia o dono quando `updated.ownerKind === 'ai'`, podendo deixar `owner = 'Assistente IA'` temporariamente.
5. **Comparação com o Kanban (já trata humano)**:
   - **`app/src/services/kanban/applyIncomingEvent.js:196-203`**: calcula `willBeHuman` e exige `!willBeHuman && !willBeClosed` além de passar `status: willBeHuman ? 'atendimento_humano' : 'ia_ativa'` para `isConversationWaitingForFollowUp`.
   - **`app/src/services/kanban/eventsToKanban.js:229-234, 253, 259-263, 753-767`** e **`app/src/services/kanban/cardRouting.js:42-62`**: `humanKanbanStage(event)` / `conversationState?.status === 'atendimento_humano'` / `salesLead?.ai_locked` têm precedência sobre `follow_ups`.

### Correção
1. **Extrair predicado compartilhado sem ciclo de importação**: criar `isConversationHumanControlled(conversation = {})` em `app/src/services/conversations/conversationLifecycle.js` (re-exportado por `conversationFilters.js` e `dataService.js`), retornando `false` para conversas encerradas (`isConversationClosed`) e `true` quando qualquer critério de controle humano estiver presente (`status === 'atendimento_humano'`, `ownerKind === 'agent' | 'human'`, `handoff === true`, `salesAiLocked === true`, estágio humano como `'Atendimento humano'` / `'Com humano'` / `'Aguardando humano'` / `'sales_human'`, ou `owner` humano explícito fora dos rótulos técnicos/IA/`'Sem responsável'`).
2. **Alinhar `applyConversationLifecycle` e `eventsToConversations`/`applyIncomingEvent`**:
   - Incluir `event.service === 'conversation_assigned'`, `event.service === 'handoff_requested'` e `event.sender_type === 'human'` no reconhecimento de `atendimento_humano` em `conversationLifecycle.js` e `eventsToConversations.js` (sem incluir `service === 'atendimento_humano'` com `handoff: false`, preservando a revisão da equipe sem pausa da IA).
   - Em `applyIncomingEvent.js`, quando `updated.status === 'atendimento_humano'` (ou `isHumanHandoff`) e o dono ainda estiver como IA/vazio, resolver o dono via `resolveConversationOwnerDetails(..., isHumanControlled: true)` para manter paridade com a carga.
   - Reutilizar `isConversationHumanControlled` em `eventsToConversations.js` (linhas 275 e 318) e `matchesResponsibleFilter` (`conversationFilters.js:56-58`), eliminando duplicações.
3. **Corrigir `isConversationWaitingForFollowUp` e filtros de aba**:
   - Em `app/src/services/timeline/conversationFilters.js`: retornar `false` em `isConversationWaitingForFollowUp` quando `isConversationClosed(conv) || isConversationHumanControlled(conv)`.
   - Em `matchesConversationTab` e `getConversationTabCounts`: aplicar também `!isConversationHumanControlled(conversation)` como defesa em profundidade sobre `waitingForFollowUp`.
   - Em `app/src/services/kanban/applyIncomingEvent.js:198-203`: passar os campos alinhados (`status`, `stage`, `handoff`, `ownerKind`) para `isConversationWaitingForFollowUp`, reutilizando a regra única sem alterar o comportamento do Kanban (inclusive Gênesis).

### Testes (TDD)
- Estender **`app/tests/unit/conversationFilters.test.js`** com casos unitários de `isConversationHumanControlled`, `isConversationWaitingForFollowUp`, `matchesConversationTab` e `getConversationTabCounts` (status `atendimento_humano`, `ownerKind: 'agent'`, `handoff: true`, estágio humano, follow-up sem humano, cliente respondeu, finalizada).
- Criar **`app/tests/features/followUpConversationsTab.test.js`** (`node:test`) cobrindo **carga** (`eventsToConversations`) e **tempo real** (`applyIncomingEventToConversations`):
  1. Follow-up da IA seguido de operador assumindo (`conversation_assigned`, `manual_reply`, `handoff_requested`/handoff, inclusive sem `assignee` explícito) sem resposta do cliente → `waitingForFollowUp = false`, aba `'ativas'`, fora de `'follow_up'`.
  2. Follow-up da IA sem controle humano → `waitingForFollowUp = true`, aba `'follow_up'`, fora de `'ativas'`.
  3. Follow-up seguido de resposta do cliente → `waitingForFollowUp = false`, aba `'ativas'`.
  4. Follow-up seguido de conversa finalizada → `waitingForFollowUp = false`, fora de `'ativas'` e `'follow_up'` (em `'encerradas'`).
  5. Isolamento multi-tenant: evento humano de outro tenant não altera conversa do tenant atual.
- Preservar intactos os testes existentes (`app/tests/features/followUpKanban.test.js`, `app/tests/features/genesisFollowUpEligibility.test.js`, etc.).

### Riscos e rollback
- **Riscos**: algum teste ou consumidor esperar que uma conversa com `owner: 'Sem responsável'` seja considerada humana em `matchesResponsibleFilter` (na verdade era falso positivo anterior; `status: 'atendimento_humano'` continua retornando `true`), ou regressão no filtro de `resume_ai` com `stage` antigo (tratado explicitamente em `kanban/applyIncomingEvent.js` e `conversationLifecycle.js`).
- **Rollback**: reverter o commit dos arquivos em `app/src/services/` e testes correspondentes (`git revert`), sem efeito no banco nem em workflows n8n.

---

## Ponto B — 5 HTTP 500 por tempo-limite em `public.magia_turn_suppression_status` (NB Bronze, 03/12)

### Problema
Em 03/12/2026, o tenant NB Bronze registrou 5 respostas HTTP 500 por `statement_timeout` do banco ao chamar a RPC `public.magia_turn_suppression_status` a partir do CORE (`n8n/sources/noria_core.js:3535`).

### Divergência documental identificada
- `supabase/migrations/033_stale_turn_terminal_evidence.sql` **não define** `public.magia_turn_suppression_status`; ela apenas a **chama** dentro de `public.magia_turn_terminal_evidence` (linha 82) e também chama `public.magia_turn_control_evidence` (linha 76).
- A definição mais recente no repositório (aplicada em produção em 21/10/2026 conforme `docs/archive/2026-10/estado_producao_core_2026-10-21.md:36`) está em **`supabase/migrations_pending_review/turn_control_fromme_manual_reply_v1.sql`**:
  - `public.magia_turn_control_evidence(uuid, text, uuid, text)` — linhas 54–131
  - `public.magia_turn_suppression_status(uuid, text, uuid)` — linhas 133–201

### Causas confirmadas no código SQL
A leitura das definições SQL e das migrações de tabelas/índices (`001`, `003`, `013`, `017`, `025`, `026`, `turn_queue_lifecycle_v1.sql`, `turn_control_fromme_manual_reply_v1.sql`) revelou **4 gargalos concretos**:

1. **CRÍTICO — Sequential Scan global em `public.channel_events` (todos os tenants, todo o histórico) em TODA chamada**:
   - `magia_turn_suppression_status` chama `public.magia_turn_control_evidence(p_tenant, p_chat, p_token, 'done')` em toda execução (`turn_control_fromme_manual_reply_v1.sql:170`).
   - Dentro de `magia_turn_control_evidence` (**linhas 68–69**):
     ```sql
     perform c.id from public.channel_events c
     join jsonb_array_elements(q.claimed) m on c.id::text = m->>'event_id'
     order by c.id for share of c;
     ```
     O cast `c.id::text` inutiliza a chave primária `uuid` (`channel_events_pkey`) **e não existe nenhum filtro por `tenant_id` ou `external_conversation_id`**. O PostgreSQL é obrigado a varrer a tabela `channel_events` inteira (com `raw_payload` JSONB) a cada chamada (2× por turno normal no CORE, mais 1× ao encerrar sem entrega).
   - O mesmo anti-padrão `id::text = ...` repete-se em:
     - **linha 64** (`c.id::text = m->>'event_id'` — cai para índice da conversa inteira em vez da PK);
     - **linhas 81–82** (`join public.channel_events i on i.id::text = m->>'event_id' where i.created_at > c.created_at` — **segundo Seq Scan global em `channel_events`** sempre que há um `conversation_closed` candidato);
     - **linha 126** (`ap.id::text = e.raw_payload->>'appointment_id'` — impede Index Scan pela PK de `appointments`).

2. **CRÍTICO — Ausência de índice por `(tenant_id, chat_id, ...)` em `public.conversation_turn_ingress_facts` + subconsulta `exists(jsonb_array_elements)`**:
   - `conversation_turn_ingress_facts` (`turn_queue_lifecycle_v1.sql:72-77`) possui apenas `primary key (source_id, external_message_id)`.
   - `magia_turn_suppression_status` (**linhas 151–155**) filtra por `x.tenant_id = p_tenant and x.chat_id = p_chat and x.instance_name = q.instance_name` com `exists(select 1 from jsonb_array_elements(q.claimed) m where m->>'id' = x.external_message_id)`. O `exists` com conjunto JSONB impede busca direta por chave composta, obrigando a varrer todos os fatos da fonte/instância do tenant.

3. **ALTO — Ausência de índice em `public.conversation_turn_delivery_attempts` para lookup por `(tenant_id, chat_id, outbound_event_id)`**:
   - `conversation_turn_delivery_attempts` (`turn_queue_lifecycle_v1.sql:10-22`) possui apenas `primary key (id)` e `unique (turn_token)`.
   - É consultada por `(tenant_id, chat_id, [session_id,] status = 'confirmed', outbound_event_id = ..., provider_message_id = ...)` em **4 subconsultas** (`turn_control_fromme_manual_reply_v1.sql:93-95, 96-98, 119-121, 189-192`). Sem índice em `(tenant_id, chat_id, outbound_event_id)`, cada evento outbound candidato com `handoff = true`, `conversation_reset` ou controle sem origem dispara Seq Scan em `conversation_turn_delivery_attempts`.

4. **MÉDIO — Ausência de índice parcial para busca do último evento outbound de controle em `public.channel_events`**:
   - Tanto `magia_turn_control_evidence` (**linhas 71–83 e 87–99**) quanto `magia_turn_suppression_status` (**linhas 175–181**) buscam o evento de controle `outbound` mais recente da conversa (`order by c.created_at desc, c.id desc limit 1 for share`).
   - O índice existente `channel_events_tenant_channel_conversation_idx (tenant_id, channel_type, external_conversation_id, created_at desc)` (`013_security_schema_alignment.sql:21-22`) inclui todas as mensagens normais (`inbound`, respostas da IA, buffers), forçando a leitura e filtragem do histórico da conversa até achar um evento de controle (ou percorrer toda a conversa quando nunca houve controle).

### Correção proposta
Criar nova migração idempotente **`supabase/migrations/20261203190000_turn_suppression_status_performance.sql`** (NÃO aplicada automaticamente) contendo:

1. **3 índices aditivos (`create index if not exists`)**:
   - `conversation_turn_ingress_facts_tenant_chat_msg_idx` em `public.conversation_turn_ingress_facts (tenant_id, chat_id, external_message_id, received_at desc)`.
   - `conversation_turn_delivery_attempts_tenant_chat_outbound_idx` em `public.conversation_turn_delivery_attempts (tenant_id, chat_id, outbound_event_id) where outbound_event_id is not null`.
   - `channel_events_turn_control_outbound_idx` (parcial) em `public.channel_events (tenant_id, channel_type, external_conversation_id, created_at desc, id desc)` para `direction = 'outbound'` e eventos de controle (`sender_type = 'human'`, `service in ('conversation_assigned','conversation_closed','resume_ai','appointment_payment_confirmed','handoff_requested','manual_reply','conversation_reset')`, `ai_provider = 'conversation_reset'` ou `handoff is true`).
2. **Otimização das consultas em `public.magia_turn_control_evidence` e `public.magia_turn_suppression_status` (`create or replace function`) sem alterar contrato, retorno, regras de segurança ou `REVOKE`/`GRANT`**:
   - Validar formato UUID canônico (`^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$`) nos `event_id` de `q.claimed` (retornando `null` se algum não for válido — idêntico ao comportamento atual) e usar `c.id = (m->>'event_id')::uuid` e `c.id = any(claimed_uuids)` com `c.tenant_id = p_tenant and c.channel_type = 'whatsapp' and c.external_conversation_id = p_chat` nas linhas 64, 68–69 e 81–82 (substituindo Seq Scan global por Index Scan na PK + isolamento explícito por tenant).
   - Validar formato UUID canônico antes de `ap.id = (e.raw_payload->>'appointment_id')::uuid` em `appointments` (linha 126).
   - Repetir o predicado explícito do índice parcial de controle outbound no `WHERE` da consulta da linha 87 de `magia_turn_control_evidence` (logicamente redundante ao `OR` das 3 ramas) para garantir que o planejador do PostgreSQL prove a elegibilidade do índice parcial `channel_events_turn_control_outbound_idx`.
   - Em `magia_turn_suppression_status` (linha 154): extrair `claimed_msg_ids text[]` de `q.claimed` e trocar `exists(select 1 from jsonb_array_elements(q.claimed) ...)` por `x.external_message_id = any(claimed_msg_ids)`, habilitando Index Scan no novo índice de `conversation_turn_ingress_facts` (ou na PK).
   - Preservar integralmente a regra de 7 dias para controle legado, `manual_reply` como `human_control`, `SECURITY DEFINER`, `set search_path = public, pg_temp`, o literal `'noria_turn_lifecycle_v1'` (verificado por `magia_turn_lifecycle_status()`), `REVOKE`/`GRANT` e `notify pgrst, 'reload schema'`.

### Avaliação do tratamento de HTTP 500 no CORE (`n8n/sources/noria_core.js`)
**Resultado: seguro — nenhuma mudança no CORE necessária.**
- `refreshTurnSuppressionEvidence()` (`noria_core.js:3532-3550`) propaga HTTP 500 sem mascará-lo.
- `httpSafeDiagnostic` (`noria_core.js:901-964`) classifica HTTP 500 como `category: 'upstream_server'` e `retryable: true`.
- Em todos os pontos de chamada no CORE — entrada de `runTurn` (`16596`, `16643`) e pré-envio em `sendChannelMessage` (`3728`, `3733`) — `sendAttempted` ainda é `false` e `magia_begin_turn_delivery` (`3742`) ainda **não** foi chamado.
- O `catch` global (`17069-17153`) chama `magia_fail_turn(..., p_retryable: true)`, que agenda retry exponencial na fila (`phase = 'ready'`) sem duplicar envio WhatsApp (e, após esgotar `retry_max_attempts`, encaminha para `review`).
- No caminho `services_v1` (NB Bronze, `runServicesTurnFinalize:6647-6754`), efeitos anteriores a `sendChannelMessage` (reserva em `schedulingReserve` e marcação de sinal em `servicesMarkPaymentReported`) possuem recuperação idempotente por `batchKeys`/`idempotency_key` (`servicesFindReceipt:6662`), evitando duplicação no retry.
- Esse comportamento de recuperação automática já foi observado em produção em 26/11 (`docs/operations/auditorias/analise_conversas_2026-11-26.md:87`).

### Testes (PGlite)
- Criar **`scripts/test_turn_suppression_status_performance.cjs`** (no padrão de `scripts/test_stale_turn_terminal_evidence.cjs` e `scripts/test_turn_fail_provider_rejected.cjs`, registrado em `scripts/lib/release_tests.cjs`) provando:
  1. Aplicação idempotente (executar a migração 2× sem erro) e presença dos 3 índices novos em `pg_indexes`.
  2. Equivalência exata de resultado (baseline `turn_control_fromme_manual_reply_v1.sql` vs pós-migração) nos cenários: turno limpo IA, `ai_disabled`, `lead_locked`, `owner_saved_contact` e `commercial_contact`, `contact_excluded` (incluindo `@lid`), `conversation_turn_suppression_authorizations`, `human_control` (atribuição autenticada e eco `fromMe`), `persisted_handoff` (outbound com `handoff=true` + delivery confirmado e `appointment_payment_confirmed`), `conversation_closed` cobrindo todas as mensagens `claimed`, `TURN_CONTROL_ORIGIN_REQUIRED` (≤ 7 dias) e liberação (> 7 dias).
  3. Casos-limite de cast seguro: `event_id` malformado/não-UUID ou em maiúsculas e `appointment_id` malformado retornam exatamente o mesmo resultado do baseline sem lançar erro de tipo `uuid`.
  4. Isolamento multi-tenant (fatos, tentativas de entrega, controles e eventos de Tenant B não vazam nem interferem em Tenant A).
  5. Permissões preservadas (`service_role` executa `magia_turn_suppression_status`; `anon`/`authenticated` não executam nenhuma das duas funções; `service_role` não executa diretamente `magia_turn_control_evidence`).

### Riscos, conferências obrigatórias antes de aplicar e rollback
- **Risco de drift em produção**: antes de aplicar o `create or replace function` em produção, conferir via `pg_get_functiondef` no Supabase de produção se `magia_turn_suppression_status` e `magia_turn_control_evidence` correspondem à versão de `turn_control_fromme_manual_reply_v1.sql` (21/10/2026), para não sobrescrever eventual hotfix aplicado diretamente no banco.
- **Lock de criação de índice em tabela grande**: `create index if not exists` dentro de bloco `begin ... commit` obtém `SHARE` lock (bloqueia escritas em `channel_events` durante a construção do índice). Como o índice em `channel_events` é parcial e pequeno, tende a ser rápido; ainda assim, em horário de pico recomenda-se avaliar criar os índices fora de transação com `CREATE INDEX CONCURRENTLY IF NOT EXISTS` ou em janela de baixo tráfego.
- **Limitação de medição**: sem acesso ao banco de produção nem execução de `EXPLAIN (ANALYZE, BUFFERS)`, não está descartada outra causa concorrente de timeout (ex.: contenção de lock em `conversation_turn_queue FOR UPDATE` ou `tenant_settings FOR SHARE`). Medir `EXPLAIN (ANALYZE, BUFFERS)` antes e depois da aplicação em produção/homologação.
- **Rollback**: documentado em comentário na própria migração (`DROP INDEX IF EXISTS` para os 3 índices + restauração das definições anteriores de `magia_turn_control_evidence` e `magia_turn_suppression_status` obtidas via backup de `pg_get_functiondef` / `turn_control_fromme_manual_reply_v1.sql` + `notify pgrst, 'reload schema'`).
