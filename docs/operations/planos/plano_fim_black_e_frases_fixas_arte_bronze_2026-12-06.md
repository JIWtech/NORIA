# Arte Bronze: fim da Black em 10/12 e frases fixas escritas pelo Gemini (plano, 06/12/2026)

> **Para agentes:** use superpowers:executing-plans ou superpowers:subagent-driven-development, tarefa por tarefa. Os passos usam checkbox (`- [ ]`).

**Objetivo:**
1. Nenhuma informação da Black continua no ar depois de 10/12, como propõe o `04_fim_black.sql`.
2. As frases fixas da coleta e da confirmação passam a ser escritas pelo Gemini, com a frase fixa só de reserva.

**Arquitetura:**
- **Parte A (Black):** só dados e prompt do tenant, em SQL versionado com rollback. Termina com o `04` rodando na madrugada de 11/12.
- **Parte B (frases fixas):** muda o motor do salão (`clients/ic_saloon/`) e o roteador de comandos. Liga por uma chave em `tenant_settings.settings.appointment_request`, só na Arte Bronze. O I&C Salon e o Rharo continuam iguais.

**Base:** os achados de [`clients/arte_bronze/simulador/avaliacao_gemini_real_2026-12-05.md`](../../../clients/arte_bronze/simulador/avaliacao_gemini_real_2026-12-05.md) e as decisões do João e do Ian de 05 e 06/12.

**Stack:** SQL do Supabase, Node (`node:test`), código n8n gerado por `scripts/build_noria_workflows.cjs`, simulador em `scripts/simulador/`.

## Estado em 06/12, 04h20

- O v2.3 (`07_prompt_revisado.sql`) foi aplicado em produção com autorização do João. O hash do prompt bate com o do repositório.
- O prompt cita a Black 4 vezes, todas nas duas linhas que o `04` remove. Cada linha aparece uma vez, como o `04` exige.
- O catálogo tem 6 itens com preço da Black e nota “válido até 10/12”. O `04` volta os preços regulares e as notas.
- A **Manutenção Máquina 360** (R$ 90,00) tem a nota “Valor fixo de R$ 90,00 para retorno de 3 a 15 dias”, sem dizer que vale só na Black. O `04` desativa esse item em 11/12.
- `business_hours.date_hours` tem os horários de 05 a 10/12. Depois de 10/12 essas datas ficam no passado e o motor ignora.
- O banco não tem `pg_cron`. O `04` não pode ser agendado no banco e precisa ser rodado por alguém.

## Restrições globais

- A Black termina em **10/12**. O `04_fim_black.sql` roda em **11/12, entre 00h e 06h59**, antes de o espaço abrir às 7h. Rodar exige autorização do João.
- Toda mudança em produção (SQL, publicação de workflow) exige autorização do João a cada vez. Nada de push sem pedido.
- Frases que **continuam fixas**, porque entram quando o Gemini falha ou quando a auditoria reprova: `fallback_message`, `processing_error_template`, `review_handoff_template`, `price_rejection_template` e `price_check_retry_template`.
- O Gemini real custa dinheiro: no máximo 4 cenários por rodada, com teto baixo no simulador (`SIM_MAX_CHAMADAS=12`).
- Isolamento: a chave nova vale por tenant, e o padrão é o comportamento atual.

## Pontos de atenção na revisão

1. Uma cliente que, até 10/12, marca para depois de 10/12 recebe o preço da Black. O João decidiu deixar assim (D1), então esse caso não tem tarefa.
2. Se o `04` atrasar e rodar depois das 7h de 11/12, a IA passa a manhã dando preço da Black. A tarefa A4 marca horário e responsável.
3. O Gemini escreve a resposta do pedido com dia ou hora diferentes dos que foram gravados. A tarefa B1 tem teste em que o rascunho troca a hora e a frase fixa entra.
4. O Gemini diz “confirmado” num pedido que ainda está pendente. O revisor do motor já confere isso; a tarefa B4 tem um cenário no simulador para esse caso.
5. O pós-atendimento convida para a manutenção da 360 depois de 11/12, quando o item está desativado. A tarefa A5 cobre esse caso.

---

## Parte A — a Black termina em 10/12 (fazer até 10/12)

### Tarefa A1: nota da Manutenção Máquina 360 com a validade da Black

**Arquivos:**
- Criar: `clients/arte_bronze/09_manutencao_360_black.sql` e `09_manutencao_360_black_rollback.sql`.
- Teste: `scripts/test_arte_bronze_fim_black_sql.cjs` (PGlite, no mesmo modelo de `scripts/test_appointment_messages_sql.cjs`).

- [x] Escrever o teste `09 marca a manutenção 360 como Black até 10/12`. Partindo de uma linha com a nota atual, a nota passa a ser exatamente “Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.” O `price` continua 90.00. Rodar o `09` de novo falha com `ARTE_BRONZE_09_PRECONDITION`.
- [x] Rodar `node scripts/test_arte_bronze_fim_black_sql.cjs` e ver que falha porque o arquivo não existe.
- [x] Escrever o `09`: `update ... where external_id = 'manutencao_maquina_360' and notes = 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.'`, com `raise` quando nenhuma linha muda. O rollback volta a nota antiga.
- [x] Rodar o teste e ver que passa. Commitar.
- [x] Com autorização, aplicar em produção e conferir com `select notes from tenant_service_catalog where external_id = 'manutencao_maquina_360'`.
  - Aplicado em 06/12/2026, às 04h45 (07h45 UTC), com autorização do João.
  - Conferido: a nota nova, o preço 90.00, o item ativo e as outras 11 linhas iguais às de antes.
  - As pré-condições do `04` seguem valendo.

### Tarefa A2: preço da Black para atendimento depois de 10/12 (cancelada: D1 = fica como está)

**Arquivos:**
- Modificar: o `09` da A1 (uma linha nova no prompt) e `clients/arte_bronze/04_fim_black.sql`, cuja lista `v_lines` passa a ter três linhas.
- Teste: `scripts/test_arte_bronze_fim_black_sql.cjs`.

- [ ] Se D1 for “vale pela data do atendimento”, o `09` acrescenta, logo depois da linha da Black, exatamente: `\n- O preço da Black vale para atendimento até 10/12. Para atendimento depois de 10/12, diga que a equipe confirma o valor.`
- [ ] Teste `04 remove as três linhas da Black e o prompt fica sem "Black"`: depois do `09` e do `04`, `system_prompt` não contém `Black` nem `10/12`, e a `prompt_revision` é `arte_bronze_recepcao_v3_pos_black`.
- [ ] Teste `04 aborta com ARTE_BRONZE_FIM_BLACK_DRIFT se alguma linha não estiver no prompt`.
- [ ] Ajustar o `04` e rodar o teste até passar. Commitar.
- [ ] Rodar no simulador um cenário novo, `preco_black_depois_do_dia_10`: “Quero marcar a 360 dia 12, quanto fica?”, com o `--prompt` do `09`. A resposta não pode trazer R$ 110,00.

### Tarefa A3: rollback do `04`

**Arquivos:**
- Criar: `clients/arte_bronze/04_fim_black_rollback.sql`.
- Teste: `scripts/test_arte_bronze_fim_black_sql.cjs`.

- [ ] Teste `rollback do 04 volta preços, notas, linhas do prompt e manutenção 360 ativa`, comparando com o estado depois do `07` (e do `09`).
- [ ] O `04` passa a guardar `arte_bronze_v3_rollback` em `settings`, com o `system_prompt` anterior. O rollback usa essa cópia e os preços e notas da Black escritos no próprio arquivo.
- [ ] Rodar o teste até passar. Commitar.

### Tarefa A4: rodar o `04` na madrugada de 11/12

- [ ] Em 10/12, conferir com a mesma consulta de 06/12 que as linhas do `04` aparecem uma vez cada e que `prompt_revision` é a esperada.
- [ ] Em 11/12, entre 00h e 06h59, rodar o `04` com autorização do João. Combinar com ele antes quem roda e a que hora.
- [ ] Conferir:
  - nenhuma nota do catálogo contém `Black` nem `10/12`;
  - o prompt não contém `Black`;
  - os preços são 70, 130, 100, 160, 60 e 90;
  - `manutencao_maquina_360` está com `active = false`.
- [ ] Rodar no simulador um cenário só, `primeiro_contato_preco`: a 360 deve sair por R$ 130,00.
- [ ] Registrar no README a hora em que rodou e o resultado.

### Tarefa A5: pós-atendimento só convida para manutenção que existe no catálogo

Feita em 06/12 direto na `dev`, depois da integração da branch `claude/quirky-cerf-b454bb`, antes de aplicar o `08`.

**Arquivos:**
- Modificar: `n8n/code/whatsapp_appointment_messages_dispatch.js`, na montagem dos fatos do pós-atendimento, e `clients/arte_bronze/08_mensagens_agendamento.sql`.
- Teste: `scripts/test_appointment_messages_dispatch.cjs` e `scripts/test_arte_bronze_appointment_messages.cjs`.

- [x] Teste `pós-atendimento não convida para manutenção desativada`: com `manutencao_maquina_360` em `active = false`, os fatos enviados ao Gemini de uma cliente da Máquina 360 não falam de manutenção. Com o item ativo, falam.
- [x] O despachante consulta `tenant_service_catalog` do tenant e decide pelo catálogo, não pelo texto fixo do `08`. No `08`, a frase “para quem fez máquina (Máquina 360 ou Máquina Express) ou combo” sai dos fatos.
- [x] Rodar o teste até passar. Commitar.

Como ficou:
- Um fato pode ser `{ text, if_active_for_service: { serviço feito: item que precisa estar ativo } }`, com os `external_id` do catálogo.
- O despachante lê o catálogo do tenant (`external_id`, `name`, `active`) só quando há um fato assim. Ele acha o serviço feito pelo nome gravado no agendamento, sem diferenciar caixa nem acento, e só entrega o texto ao Gemini se o item correspondente estiver ativo.
- Um fato condicionado malformado falha como `config_invalid:facts`, antes de qualquer chamada de rede.
- No `08`, o fato da manutenção virou um só, com o jeito de marcar. Ele vale para máquina, combo e promoção das amigas.
- O objetivo agora diz: sem o fato, não falar de manutenção nem de retorno.
- Se o Gemini inventar o prazo sem ter recebido o fato, a auditoria reprova pelo número (`audit:unknown_number`).

---

## Parte B — o Gemini escreve as frases da coleta e da confirmação (depois de 11/12)

Antes de começar: integrar a branch `claude/quirky-cerf-b454bb` na `dev` (decisão D2). As duas mexem em `scripts/build_noria_workflows.cjs`.

### Tarefa B1: resposta ao registrar e ao atualizar o pedido

**Arquivos:**
- Modificar: `clients/ic_saloon/salon_engine.js`, no trecho em que `received_template` e `updated_template` substituem a resposta (`responseText = received; preserveLiteralReply = true;`).
- Criar teste: `scripts/test_salon_reply_composition.cjs`.

**Interfaces:**
- Chave nova: `appointment_request.reply_composition`, com `'template'` (padrão) ou `'gemini'`.
- Função nova: `appointmentReplyKeepsFacts(text: string, request: AppointmentRow, context): boolean`. Confere, como parsing técnico, que o texto traz cada nome de serviço do pedido, a data e a hora no mesmo formato de `renderAppointmentRequest`. O que for semântico, como não dizer “confirmado” e não dar sinal em reais, continua com o revisor Gemini que já existe.

Passos:
- [ ] Testes:
  - `com reply_composition gemini e rascunho com serviço, data e hora certos, a resposta enviada é o rascunho`;
  - `rascunho com hora diferente da gravada cai na frase fixa`;
  - `sem a chave, o I&C Salon continua mandando a frase fixa` (regressão).
- [ ] Rodar e ver que falham.
- [ ] Implementar. Com `'gemini'`, o rascunho do turno é mantido quando `appointmentReplyKeepsFacts` passa; senão, entra o `renderAppointmentRequest(template, ...)` atual. A frase fixa continua obrigatória na configuração, como reserva.
- [ ] Rodar o novo teste mais `scripts/test_salon_calendario_e_revisor.cjs`, `scripts/test_rharo_equivalencia.cjs`, `clients/ic_saloon/conversation_adapter.test.cjs` e `scripts/test_audit_anti_hardcode.cjs`. Todos devem passar. Commitar.

### Tarefa B2: demais frases da coleta

**Arquivos:**
- Modificar: `clients/ic_saloon/salon_engine.js` (`full_name_template`, `missing_details_template`, `no_pending_request_template`, `closed_day_template`) e `clients/ic_saloon/conversation_adapter.cjs` (`conflict_existing_appointment_template`, `name_confirmation_template`, `closed_day_template`).
- Teste: `scripts/test_salon_reply_composition.cjs`.

**Interfaces:**
- Consome: `reply_composition` da B1.
- Função nova: `composeOperationalReply(context, history, catalog, appointments, { key: string, facts: object }): Promise<string|null>`. Reaproveita a chamada `callGemini(..., 'CORREÇÃO OPERACIONAL: ...')` que o motor já usa no cancelamento sem pedido. Os fatos vêm do código (dia fechado, horário de funcionamento do dia, nome do pedido anterior), e o texto vem do Gemini. Devolve `null` quando o Gemini falha ou quando a resposta perde um fato, e então entra a frase fixa.

Passos:
- [ ] Testes, um por chave: `<chave> com reply_composition gemini usa o texto do Gemini quando ele traz os fatos` e `<chave> volta para a frase fixa quando o Gemini falha`.
- [ ] Implementar, rodar a mesma suíte da B1 e commitar.

### Tarefa B3: confirmação e recusa quando a Thaís responde pelo painel

**Arquivos:**
- Modificar: `n8n/code/command_router.js`, perto da linha 827, onde está `renderAppointmentRequest(isConfirm ? config.confirmation_template : config.slot_rejected_template, ...)`.
- Teste: `scripts/test_command_router_confirmation_composition.cjs`.

**Interfaces:**
- Consome: `reply_composition` da B1.
- Função nova: `composeAppointmentDecisionMessage(tenant, row, { confirmed: boolean }): Promise<string|null>`. Usa o mesmo cliente Gemini que o nó já usa no Kanban (`GEMINI_API_KEY`, modelo do tenant). Os fatos são serviço, data, hora e preparo, quando confirmado.

Passos:
- [ ] Testes:
  - `confirmação com reply_composition gemini manda o texto do Gemini com serviço, data e hora`;
  - `Gemini fora do ar manda a confirmation_template`;
  - `tenant sem a chave manda a confirmation_template`.
- [ ] Implementar, rodar o teste e `scripts/test_whatsapp_connection_commands.cjs` e `scripts/test_kanban_flow_commands.cjs`, e commitar.

### Tarefa B4: validar e ligar na Arte Bronze

- [ ] Rodar `node scripts/build_noria_workflows.cjs`, `npm test` em `app/` e as regressões das tarefas B1 a B3.
- [ ] Rodar no simulador, com o Gemini real e teto baixo, 4 cenários: `agendamento_em_etapas`, `horario_fora_da_black` (com outra data depois de 11/12), um conflito com pedido anterior e o nome incompleto. Conferir que dia, hora e serviço saem certos e que não aparece “confirmado” antes da Thaís.
- [ ] Criar `clients/arte_bronze/10_frases_pelo_gemini.sql`, com `reply_composition = 'gemini'`, e o rollback correspondente.
- [ ] Com autorização: publicar só o workflow da Arte Bronze (`s8PSiFqzw3mMfrjG`) e o roteador, se a B3 entrar, com backup e conferência do diff. Depois, aplicar o `10`.

---

## Decisões pendentes

Respostas do João em 06/12:

- **D1, preço da Black depois de 10/12:** fica como está. **A tarefa A2 sai do plano.** O `04` continua com as duas linhas da Black.
- **D2, branch das mensagens:** integrada na `dev` no merge `b9d1d6b`, com a suíte verde.
- **D3, início da manutenção:** 3º dia. Fica de 3 a 15.
- **D4, “Você confirma a presença?” no lembrete:** fica como está.

## Ordem

1. A1, A3 e A5 já.
2. A4 na madrugada de 11/12.
3. Parte B depois de 11/12, para não mexer no motor na semana da Black.
