# Entregas de 04 e 05/12: situação e plano de ação — 03/12/2026

Horários em Brasília. Investigação só de leitura: nada foi alterado no Supabase, no n8n nem nos testes do repositório. As sondas rodaram em cópias na pasta temporária.

## Situação dos cards

| Prazo | Card | Situação |
| --- | --- | --- |
| 05/12 | NÚBIA · Auditoria barra a promessa de passar para a equipe e o bloco do Jato no Bojo | **Feito.** Motor e Núbia v2 publicados em 28/11 (`fc3ea5c`); proposta 09 aplicada em 28/11 (`c642506`). Em produção, `bronze_jato_bojo.team_follow_up = true`. Card movido para "Publicado em produção" |
| 04/12 | JOYERÍA · Resposta com cara de IA | **Feito.** Já estava em "Publicado em produção" |
| 04/12 | KANBAN · Corrigir testes quebrados | Pendente. Causa achada; ver abaixo |
| 04/12 | GÊNESIS · Leads mornos e frios fora dos follow-ups | Pendente. Não é decisão nova: o painel diverge da regra que o banco já aplica |
| 04/12 | KANBAN · Limpar quadros inconsistentes (Núbia e Gênesis) | Pendente. Depende de decisão e de autorização |

## Achados

### 1. Os testes quebrados estão fora do runner oficial

`scripts/validate_noria_release.cjs` roda 839 testes, todos verdes. Nenhum dos testes do card está na lista. Dos 163 `scripts/test_*.cjs`, 90 estão fora do release. Fora do runner, quebram sem aviso. Esse é o problema de fundo; os dois testes do card são sintomas.

### 2. `test_kanban_column_presentation.cjs`: só o caminho do pglite

- O teste busca o pglite em `os.tmpdir()/magia-diag-tools/node_modules` (linhas 7-10).
- Os outros testes com banco usam `process.env.MAGIA_TEST_MODULES || app/node_modules`. O `@electric-sql/pglite` já é devDependency de `app/package.json`.
- Com `MAGIA_TEST_MODULES=app/node_modules`: **6/6 passam**. A migração 032 está coberta e correta.

### 3. `test_financing_silence_kanban.cjs`: teste desatualizado, não regressão do CORE

- **TEST 2:** desde `4abb3e9` (20/10), `salesFinancingPolicy` (`noria_core.js:7665-7671`) só aceita documento marcado em `business_facts.financing.required_information[campo].required === true`. É a regra certa: a EXT e a configuração decidem, o CORE não presume. A fixture do teste não tem `required_information`. Completando a fixture, o TEST 2 passa.
- **TEST 3 em diante:** o teste recorta funções do CORE com regex (linhas 63-83) e não acompanha dependências novas. Quebra com `ReferenceError: salesFinancingDocumentSatisfied is not defined`. Já existe `scripts/lib/core_test_harness.cjs`, que carrega as funções por AST.

### 4. `test_noria_financing_collection.cjs` também está quebrado (fora do card)

- 10 das 20 falham. Completando a fixture, sobram 9:
  - **3 de ordem da coleta** (espera `customer_name` ou `cnh`, recebe `cpf`): o CORE segue a ordem de `required_financing_documents` e só exige o nome se `full_name` estiver na lista (`noria_core.js:7706-7719`). O teste presume ordem e nome fixos.
  - **3 de trechos do CORE recortados por texto** (`source.indexOf("if(financingCollection.active ...")`): as âncoras não existem mais no CORE, então o trecho é vazio e o teste não testa nada.
  - **2 de dependências fora do contexto do teste** (`salesDialogueTopics`, `selection_status`).
  - **1 de contrato da EXT** (`require_full_name` vem de `requiredDocuments.includes('full_name')`, `genesis_extension.js:1676`).
- O contrato real da Gênesis em produção é `full_name`, `birth_date` e `identity_document_photo`, todos `required = true`. Os testes ainda usam o antigo `cpf`, `cnh` e `birth_date`.
- Os testes da Gênesis com o contrato novo passam: `test_genesis_cnh_name_trade` 10/10, `declared_deposit` 4/4, `deposit_ext_core` 5/5, `commercial_policy_contract` 1/1. `test_p0_financing_contract` falha 2/2 e também está fora do release.

### 5. Gênesis: leads mornos e frios — o painel diverge do banco

- **A regra já está decidida no banco.** A função de follow-up (`supabase/migrations/20261024143922_sales_followup_configured_stages.sql:35-38`) agenda follow-up para as etapas `initial`, `qualifying`, `warm` e `cold` de `sales.stage_keys`, desde que a etapa tenha `allow_ai = true`. Na Gênesis isso dá `sales_new`, `sales_qualifying`, `sales_warm` e `sales_cold`. `sales_hot` tem `allow_ai = false` e fica de fora.
- **O painel faz outra conta:** `sales_new`, `sales_qualifying` e `sales_hot`, numa lista fixa repetida em dois lugares, `eventsToKanban.js:757` (carga) e `applyIncomingEvent.js:41` (tempo real). Morno e frio ficam fora, e quente entra mesmo sem nunca receber follow-up (a EXT faz handoff do lead quente, `genesis_extension.js:1435-1437`).
- A EXT já roteia temperatura `warm`/`cold` para `sales_warm`/`sales_cold` (`genesis_extension.js:1428-1431`), e o quadro tem as duas colunas.
- Em produção, **nenhum lead da Gênesis jamais ficou em morno ou frio**: 740 em humano, 153 fechados, 132 em qualificação, 55 em retoma, 32 novos, 8 em financiamento, 2 em pós-venda. O tenant não recebe mensagens desde 04/11. A divergência ainda não afetou ninguém.

### 6. Quadros inconsistentes

- **`clinica_nubia` (legado só Telegram, segundo `.agents/context/estrutura-atual-2026-11-21.md`; sem eventos desde 11/09):** o quadro padrão `9c1070f7` tem 10 colunas com posições 1,1,2,2,3,3,4,4,5,7 e três colunas para o mesmo conceito ("Aguardando humano", "Conversas com humanos", "Com humano"). Há um segundo quadro, `200b7511`, com 4 colunas e posições corretas.
- **`wesley_automoveis`:** `kanban_boards.settings.stages` não tem `sales_warm`/`sales_cold`, mas as colunas existem e o painel só lê `settings.capability`. É campo morto, sem efeito.

## Plano de ação

Ordem pelo que destrava mais com menos risco. Cada item é um commit no `dev`, com o teste vermelho antes da correção.

### Fase 1 — testes do card (amanhã, sem produção)

1. **column_presentation e guarda contra órfãos (um commit):**
   - Trocar o fallback do pglite para `MAGIA_TEST_MODULES || app/node_modules`, como os demais testes com banco, e incluir o teste no `validate_noria_release.cjs`.
   - No mesmo runner, falhar quando existir `scripts/test_*.cjs` fora da lista e fora de uma lista explícita de exceções, cada uma com o motivo (Gemini real, rede, produção, quebrado com card). Os 90 de hoje entram nas exceções; a lista só pode encolher.
   - Acompanhar o `timeout: 60000` do runner ao somar testes com PGlite (cada um leva cerca de 15 s).
2. **Fixture canônica da Gênesis:** `scripts/lib/genesis_test_fixture.cjs` gera a política pelo bootstrap real da `genesis_extension.js`, como já faz `test_genesis_commercial_policy_contract.cjs`, em vez de montar `settings` à mão. O contrato vem da mesma fonte que produção usa (`noria_business_context.commercial_policy.financing`), e o próximo ajuste de contrato quebra um ponto só, de forma visível.
3. **financing_silence:**
   - Converter para `node:test` (hoje é um script de `assert` solto que para no primeiro erro) e carregar o CORE pelo `core_test_harness.cjs`, sem regex.
   - Usar a fixture do item 2.
   - Mover o TEST 6 (projeção do Kanban, que importa `eventsToKanban.js` e `commercialStages.js` do painel) para `app/tests/`, onde roda no `npm test`.
   - Aposentar o que já é coberto por `financing_collection` e pelos testes `genesis_*`. Ficam as partes únicas: parsing de `salesAmount` e eliminação de silêncio.
   - Tirar das exceções do runner.

### Fase 2 — financiamento da Gênesis (baixa urgência enquanto o tenant está parado)

4. **financing_collection e p0_financing_contract:**
   - Migrar para a fixture e o harness.
   - Triar falha por falha com `git log -L` na função envolvida e decidir entre evolução de contrato e regressão.
   - Os recortes por `indexOf` (linhas 32-35) procuram `tenantSlug==='wesley_automoveis'`, que não existe mais no CORE. Hoje o trecho recortado é vazio. Trocar por chamadas a funções.
   - Tirar das exceções do runner.

### Fase 3 — correção do painel e decisões do responsável

5. **Gênesis morno e frio no Follow Ups (correção, não decisão nova):**
   - Primeiro, um teste de caracterização nos dois caminhos do painel (carga e tempo real) que mostre a divergência com a função do banco.
   - Depois, extrair um único predicado "etapa elegível para follow-up", usado por `eventsToKanban.js` e `applyIncomingEvent.js`. Ele lê a mesma configuração que o banco: `tenant_settings.sales.stage_keys` (`initial`, `qualifying`, `warm`, `cold`) com `sales.stages[etapa].allow_ai = true`. Não criar flag nova: `allow_ai` já é a fonte da verdade.
   - Confirmar com o responsável que o quente deve mesmo sair do Follow Ups, já que no banco ele nunca recebe follow-up.
   - Push na `dev` publica o painel na Vercel; combinar o momento.
6. **Quadros (só com autorização):**
   - `clinica_nubia`: antes de mexer, confirmar que não há webhook nem bot de Telegram ativo usando o tenant. Se estiver abandonado, desativar o tenant em vez de reordenar colunas. Se for mantido, migração idempotente que normaliza posições e funde as colunas duplicadas, com teste em PGlite e rollback.
   - Gênesis `kanban_boards.settings.stages`: antes de remover, procurar leitores em funções, gatilhos e políticas do Supabase, não só no painel. Depois, remover ou sincronizar com `tenant_settings.sales.stages`, com rollback.

### Fase 4 — higiene contínua

7. **Esvaziar as exceções do runner.** Classificar os 90 testes fora do release em: offline e verde (entra), offline e vermelho (card próprio), usa Gemini, rede ou produção (fica, com o motivo) ou obsoleto (remover). Não rodar em lote antes de classificar: há testes que chamam o Gemini real.
8. Se alguma triagem revelar regressão no CORE ou na EXT: corrigir na fonte, rodar `build_noria_workflows.cjs` e `audit_anti_hardcode.cjs`. Publicar só com autorização.

## Prazos sugeridos

- 04/12: itens 1 a 3 (fecham o card dos testes).
- Card da Gênesis: virou correção do painel (item 5). Prazo realista após os testes, sem urgência enquanto o tenant está parado.
- Card dos quadros: prazo depois da decisão sobre o `clinica_nubia`.

## Segunda opinião

O plano foi revisado pelo Gemini 4 Neon (High) pelo Antigravity CLI, só com leitura do repositório. Pontos incorporados depois de conferidos nas fontes:
- A divergência entre o painel e a função de follow-up do banco.
- Os dois caminhos do painel com a mesma lista fixa.
- Gerar a fixture pelo bootstrap da EXT.
- Converter o `financing_silence` para `node:test` e levar o TEST 6 para `app/tests/`.
- A guarda contra órfãos no próprio runner.
- Conferir o Telegram do `clinica_nubia` e os leitores de `settings.stages` no banco antes de mexer.

## Verificação feita

- `node scripts/validate_noria_release.cjs`: 839/839.
- `test_kanban_column_presentation.cjs` com `MAGIA_TEST_MODULES=app/node_modules`: 6/6.
- `test_financing_silence_kanban.cjs` com a fixture completada: TEST 1 e 2 passam; TEST 3 quebra no recorte por regex.
- `test_noria_financing_collection.cjs`: 10/20 falham; com a fixture completada, 9/20.
- Supabase de produção: só consultas de leitura.

## Execução em 03/12 (branch `dev`, sem push)

| Fase | Commit | Resultado |
| --- | --- | --- |
| 1 | `3645da2`, `9b6d34c` | Fixture canônica da Gênesis gerada pelo bootstrap da EXT. Inventário de testes com guarda contra órfãos e 49 testes de volta ao runner. `financing_silence` reescrito em `node:test`; TEST 6 movido para `app/tests/unit/genesisKanbanProjection.test.js`. |
| 2 | `c85d3f0` | **Bug real do CORE:** o CPF digitado no chat contava como foto do documento (`salesDocumentStatus`, regressão de `4abb3e9`), e a coleta pulava `identity_document_photo`. Corrigido, artefatos regenerados. `test_p0_financing_contract` volta ao release. |
| 2 | `9440912` | `test_noria_financing_collection` reescrito no contrato vigente (19 casos), com âncoras que falham alto. Fica fora do release só a categoria RED (fase 4). |
| 3 | `931789e` | Follow Ups do painel lê `sales.stage_keys` + `allow_ai`, como `magia_sales_followup_eligible`. Morno e frio entram; quente sai. Também corrigido: no tempo real nenhum card da Gênesis ia para Follow Ups, porque o evento chega com `stage: 'Follow-up 3h'` e sem `sales_stage` (conferido em produção). Ao entrar em Follow Ups, o card mantém a etapa do lead e volta para ela quando o cliente responde. |

Verificação:
- `node scripts/validate_noria_release.cjs`: 1057 testes; 1045 passam, 11 pulados e 1 todo, sem falhas.
- `npm test` em `app/`: 1111/1111. `npm run build`: ok.

Pendências (precisam do responsável):
- **Publicar o CORE no n8n:** a correção do CPF só vale em produção depois da publicação. Rollback: republicar o artefato do commit `9b6d34c`.
- **Push na `dev`:** publica o painel na Vercel. Rollback: `git revert 931789e`.
- **Ledger `financing_offered_by_business`:** o contrato especificado em `4abb3e9` nunca foi implementado e o teste está marcado como todo. Decidir se implementa ou descarta.
- **Revalidação do produto antes do encaminhamento de financiamento:** desde `eb59e32`, roda só no caminho não estruturado. A Gênesis usa o estruturado e encaminha sem conferir preço nem status atuais. Decidir se a EXT deve revalidar.
- **Quente fora do Follow Ups:** segue o banco (`allow_ai = false`). Confirmar que é o comportamento desejado.
- **Quadros (item 6):** sem mudança; dependem da decisão sobre o `clinica_nubia`.

## Publicação de 03/12/2026, 20h08 (autorizada pelo responsável)

O push da `dev` (até `7bef5e7`) saiu antes, também autorizado. Antes de publicar, os 10 workflows ativos do n8n foram baixados e comparados nó a nó com os exports de `n8n/workflows/`. A regra era publicar só onde a diferença fosse de correções já commitadas.

| Workflow | Diferença no ar × local | Decisão |
| --- | --- | --- |
| CORE `mlKNPv862H2g3Gap` | Financiamento (`c85d3f0`, `ea8ff64`); `showroom_visit` e `team_handoff` do retail (`fa58e60`, de 01/12: a EXT da Joyeria no ar já dependia dele); metadados do build | Publicado: `12599ec8` → `4452b453` |
| Rharo `dH6kDxJtiAIKjK0r` | Prazo de 40 s do revisor (`1ef48a0`, `1e8b936`); perfil por tenant (`aa4e106`, mesmos valores que estavam fixos); metadados | Publicado: `a588e4e7` → `fae5a6ee` |
| Roteador `3N5oN6sxtir9lFrA` | Só o rótulo `core_revision` | Não publicado (sem efeito) |
| I&C Salon `yxdKP0PeskDMUFSo` | Só metadados do build | Não publicado (sem efeito) |
| Gênesis EXT, Joyeria EXT, NORIA EXT, Núbia v1 e v2, Fotos de Perfil | Iguais | Nada a fazer |

- Nos dois workflows publicados, só o `jsCode` do nó "CORE \| Motor conversacional" mudou. Conexões, settings e os demais nós continuam os do n8n, e o código ativo foi conferido por hash depois da ativação.
- No Rharo, os IDs dos nós no ar diferem dos do export local, então a troca foi feita pelo nome do nó.
- Os comandos da aba Integrações (`command_router.js`, `9c90dc3`) não estão em nenhum dos workflows exportados, nem no ar nem no local. Continuam pendentes de publicação, fora desta rodada.
- Limitação: até 20h10 não havia execução registrada pela API desde a publicação para verificar com tráfego real.

### Ações nos dados do I&C Salon (22h30–22h50, autorizadas pelo responsável)

- **Conversa liberada para a IA:** estava em revisão desde 10h42, pelo `GEMINI_NETWORK_OR_TIMEOUT` do revisor. Ficou com o mesmo efeito do `resume_unattempted` de `magia_resolve_turn_review`, com as mesmas travas: sem resposta de atendente depois da revisão, sem entrega em andamento e com um único chamado aberto. A IA recebeu as 7 mensagens num lote só e respondeu às 22h33, sem erro. A resposta foi genérica: as mensagens eram 4 imagens e 3 PDFs de comprovante, e o motor do salão não leu o conteúdo. As duas outras conversas em revisão do salão tinham resposta de atendente e ficaram com a equipe. As 5 do NB Bronze, de outubro, não foram liberadas.
- **Contato excluído da IA:** a pedido do responsável, o número da conversa acima entrou em `tenant_ai_excluded_contacts`, com `source` `painel_responsavel_2026-12-03_italo_ribeiro`, e `settings.contact_exclusion_enabled` foi ligado no `ic_salon`. Conferido com `magia_contact_exclusion_status`: esse contato é bloqueado (`contact_excluded`) e os outros 31 contatos dos últimos 3 dias seguem `not_excluded`.
  - Efeitos de ligar a exclusão: um contato `@lid` sem telefone resolvido passa a ficar sem IA (nenhum no salão em 30 dias). Se a consulta à lista falhar, o turno fica sem resposta.
  - Rollback: `contact_exclusion_enabled` de volta para `false` no `ic_salon`, ou apagar a linha da lista.
- **Selo do painel (23h15):** a conversa excluída continuava com o selo "IA". O motor só marca a exclusão nas mensagens novas do contato, e o painel não lê `tenant_ai_excluded_contacts`, que não tem acesso para usuários. O último evento, a resposta da IA das 22h33 (`d173f398-1d7f-4574-b0ed-837bc44b4f4d`), teve o `stage` trocado de `Conversas IA` para `Atendimento humano`, o mesmo estágio que o motor grava ao bloquear um contato excluído. `handoff` ficou `false`, para não virar evento de controle na fila de turnos. O valor anterior ficou em `raw_payload.contact_exclusion_display`. Era a única conversa de contato excluído nessa situação; os 3.260 excluídos do Wesley Automóveis não têm conversa nos últimos 30 dias.
  - Rollback: devolver `stage` para `raw_payload->'contact_exclusion_display'->>'stage_before'` nesse evento.

Rollback: os JSON completos dos workflows no ar antes da troca estão em `Desktop\backup_n8n_no_ar_2026-12-03_2007`, com `receipts.json`. Os recibos também estão em `.local/deploy_backups/core-rharo-*`. Para reverter, devolva o `jsCode` do nó "CORE \| Motor conversacional" a partir do backup e reative o workflow.

## Passagem para a equipe no salão (publicada em 03/12/2026, 23h, autorizada pelo responsável)

Dois casos reais do I&C Salon de 03/12, conferidos nos eventos de produção (só leitura):

- **Maria Luiza:** às 16h35, o reparo de "preço não pedido" escreveu "A equipe precisa verificar essa oferta de pacote para você por aqui." sem `[HUMANO_SOLICITADO]`. A equipe não foi avisada, e o "Ok" das 16h36 virou um turno novo, que então passou para a equipe e avisou de novo. A mensagem seguinte da cliente (16h41) já caiu no bloqueio humano (`human_lock`) e ficou sem resposta da IA, como devia.
- **Pricila:** a IA passou para a equipe já no primeiro turno (`explicit_handoff`). O aviso, porém, começava com "Sou a integrante mais nova da equipe e estou aqui para ajudar", e não dizia que a equipe responderia por aqui.

O "ok" depois de uma passagem para a equipe já fica sem resposta. No motor do salão, `[HUMANO_SOLICITADO]` grava `handoff = true`, que o banco prova como `persisted_handoff`, e o turno seguinte vai para `human_lock`. Por isso o silêncio automático com migração nova, proposto no plano, foi descartado. Faltava só a passagem acontecer quando a IA deixa algo para a equipe.

Correção no adaptador do salão (`clients/ic_saloon/conversation_adapter.cjs`, commits `27a516d` e `cf989e0`):

- O revisor ganhou duas leituras do Gemini.
  - `defers_to_team`: a resposta deixa uma pergunta ou um pedido para a equipe resolver depois. Não contam a confirmação de rotina do horário de um pedido em coleta, os dados de pagamento enviados quando houver pagamento e o valor definido na avaliação.
  - `handoff_notice_clear`: o aviso diz que a conversa foi passada para a equipe, que responde por aqui, sem a IA se apresentar.
- Uma resposta que deixa algo para a equipe recebe a transferência. Se o aviso não estiver claro, é reescrito, mantendo a transferência. Isso vale no rascunho e nas reescritas.
- A reescrita de um rascunho que já passava para a equipe mantém a marcação. Antes ela se perdia, inclusive na transferência sem texto.
- As instruções do atendimento passaram a mandar usar `[HUMANO_SOLICITADO]` em pergunta que o catálogo e as regras não respondem, pacote, promoção, desconto, exceção e assunto de horário já marcado. O aviso deve ter uma ou duas frases, sem apresentação.

Validação:

- Adaptador: 76 testes passaram, 6 deles novos ou ajustados, que falhavam antes da correção.
- `validate_noria_release.cjs`: 1058 passaram, 0 falhas.
- `test_salon_holiday_hours.cjs` falha em 2 testes desde antes desta mudança, por chamar `createSalonHelpers` sem perfil. Ele fica fora do release.
- Simulador com Gemini real, 10 chamadas no total:

| Cenário | Resultado |
| --- | --- |
| `pacote_oferecido` | Passou para a equipe no 1º turno: "Já passei a nossa conversa para a equipe, e alguém vai responder por aqui…" |
| `adiantar_horario_marcado` | Passou para a equipe sem apresentação |
| `agendamento_em_etapas` | Sem passagem; o pedido foi registrado normalmente |

Publicação:

- Backup do que estava no ar em `Desktop\backup_n8n_no_ar_2026-12-03_2259`, com `receipts.json`.
- O diff no ar × local continha só o adaptador. No I&C Salon entrou também o carimbo de build, que passou a 12_03, como o Rharo.

| Workflow | Versão antes → depois |
| --- | --- |
| I&C Salon `yxdKP0PeskDMUFSo` | `bafb38a4` → `9c3d0ade` |
| Rharo `dH6kDxJtiAIKjK0r` | `fae5a6ee` → `135eacb2` |

- Só o `jsCode` do nó "CORE \| Motor conversacional" mudou. Depois da troca, o código no ar foi conferido igual ao local, e não houve erro no n8n.
- O Roteador continua diferente só no rótulo `core_revision`, como às 20h08.

Limitações:

- Quando a reescrita de preço falha e sai o texto fixo do tenant ("a equipe pode confirmar o valor"), não há transferência. É um caminho raro, de falha técnica.
- Cada aviso confuso custa uma reescrita a mais, dentro do mesmo prazo de 40 s do revisor. Se o prazo estourar, a conversa vai para a equipe com o texto técnico.
- Mais perguntas fora do catálogo passam a ir para a equipe.

Rollback: devolva o `jsCode` do nó "CORE \| Motor conversacional" dos dois workflows a partir de `Desktop\backup_n8n_no_ar_2026-12-03_2259` e reative. Os recibos também estão em `.local/deploy_backups/salon-rharo-*`. No código, reverta `27a516d` e `cf989e0`.

## Selo "IA desligada" para contatos sem IA (migração aplicada em 03/12/2026, 23h27, autorizada pelo responsável)

Problema: o motor só marca a exclusão quando o contato manda mensagem nova, e o painel não tinha como ler a lista de exclusão. Um contato incluído na lista depois da última resposta da IA seguia com o selo "IA", como aconteceu com o Italo. O mesmo valia para todos os tenants. Nos dois motores (CORE compartilhado e motor do salão), a exclusão vem da mesma tabela, da mesma chave e da mesma função.

Correção:

- Migração `20261204030000_panel_contact_exclusion_lookup.sql` (commit `346a560`), registrada no banco como `panel_contact_exclusion_lookup`, versão `20261204022741`.
  - `magia_contact_exclusion_evaluate`: a avaliação de 026, sem mudança de lógica e sem acesso para usuários. O motor e o painel usam essa mesma função.
  - `magia_contact_exclusion_status`, usada pelo motor: mesma trava de `service_role` e mesma resposta, agora chamando a função interna.
  - `magia_panel_contact_exclusions`, nova: atende só membro ativo de tenant ativo, que é a mesma regra de leitura de `channel_events`. Recebe até 500 conversas por chamada e devolve só as de contatos excluídos que têm conversa no tenant, nunca a lista de números. Com a exclusão desligada ou a lista vazia, não devolve nada.
- Painel (commit `e978f5d`):
  - A busca só acontece em tenants com `contact_exclusion_enabled`.
  - Conversa e card do contato excluído deixam de ter a IA como responsável. A conversa passa a "atendimento humano", como o motor grava ao bloquear.
  - A lista e o cabeçalho mostram o selo "IA desligada", e o card mostra "IA desligada" quando não tem atendente.
  - A marca continua depois de eventos em tempo real, inclusive "devolver para a IA", e vale também em etapa de vendas.

Validação:

- Banco: 5 testes passam. O teste novo cobre membro, não membro, membro inativo, tenant inativo, 9º dígito, @lid resolvido e não resolvido, exclusão desligada, lista vazia, limite de 500, e que a função interna e a tabela continuam fora do alcance do painel. Também confere que o painel concorda com o motor conversa a conversa.
- Painel: 1.124 testes passam, o build compila e a suíte de release teve 1.071 testes, sem falhas.
- Produção, depois de aplicar:
  - As permissões estão como previsto: a função interna só para `postgres`; o motor para `service_role`; o painel para `authenticated` e `service_role`.
  - No papel `service_role`, o motor devolveu nas conversas de 30 dias o mesmo de antes: I&C Salon com 1 excluído e 76 não excluídos; Wesley com 19 não excluídos.
  - Usuário de fora do tenant recebe "panel lookup denied". Chamar a função interna dá "permission denied".
- Navegador (painel local com a sessão do responsável, I&C Salon):
  - A função respondeu 200 em 136 ms.
  - Na lista, o Italo aparece com "IA desligada" e "Em atendimento humano". No cabeçalho, com "Em atendimento humano", "IA desligada" e "Com César".
  - As outras conversas ficaram como estavam.

Limitações:

- Um contato incluído na lista só aparece na próxima carga ou ao clicar em Atualizar, porque o painel não acompanha a tabela em tempo real.
- Conversa @lid sem telefone resolvido não é marcada, como no motor.
- Se a consulta falhar, o painel mantém o resultado anterior e não guarda o cache dessa carga.
- O painel publicado na Vercel passa a mostrar o selo com o push do `dev` (`7bef5e7..ed0b423`, feito em 03/12 com autorização). O painel publicado não foi conferido no navegador depois do push.

Rollback:

1. Painel: reverta `e978f5d`.
2. Banco, nesta ordem:
   - `drop function public.magia_panel_contact_exclusions(uuid,text[]);`
   - Recrie `magia_contact_exclusion_status` com o corpo e as permissões de `026_tenant_ai_contact_exclusions.sql`, que era igual ao que estava no ar.
   - `drop function public.magia_contact_exclusion_evaluate(uuid,text);`
3. Código da migração: reverta `346a560`.

## Revisor do I&C Salon e do Rharo no `gemini-3.6-flash` (aplicado em 03/12/2026, 23h50, autorizado pelo responsável)

Até aqui, o revisor usava `review_model = gemini-flash-latest`. É um apelido de um modelo que raciocina sem limite e às vezes passa de 25 s. O prazo de 40 s (`1e8b936`) evita o turno morto, mas não deixa o revisor mais rápido. O `gemini-3.6-flash` tinha sido testado no simulador em 03/12 (11,3 s, veredito correto), mas a troca na configuração não foi aplicada. Em 03/12, de 09h09 a 22h33, as 54 chamadas do revisor do salão foram ao `gemini-flash-latest`.

Simulador:

- A opção `--review-model <modelo>` troca o modelo do revisor só em memória, sem mudar a cópia local nem produção. Foi escrita pelo Gemini 4 Neon e revisada aqui.
  - O teste novo em `scripts/simulador/test/nucleo.test.cjs` falhava antes da mudança (`aplicarReviewModel is not a function`).
  - A suíte do simulador passa: 40/40.
- O cenário `revisor_mensagem_complexa` (`clients/ic_saloon/simulador/cenarios_estresse.json`) tem uma única mensagem longa, com dois preços, horário vago, nome completo, sinal no dia e reclamação.

Gemini real, uma execução por modelo, configuração de produção:

| Revisor | Turno | Revisor | Chamadas | Resultado |
| --- | --- | --- | --- | --- |
| `gemini-flash-latest` | 15,3 s | 12,7 s (865 tokens de saída) | 3 | Aprovou; passou para a equipe por causa do sinal e da reclamação |
| `gemini-3.6-flash` | 13,1 s | 10,5 s (2.026 tokens de saída) | 3 | Mesmo veredito e mesma passagem |

Os dois aprovaram também a frase "não pode ser feita no mesmo dia que mechas ou coloração", que a cliente não perguntou. É o mesmo achado do card do Rharo sobre afirmação sem base. A troca de modelo não resolve isso.

Aplicado: `tenant_settings.settings.review_model` → `gemini-3.6-flash` no `ic_salon` e no `rharo`, só onde o valor ainda era `gemini-flash-latest`. Nenhum workflow mudou. O motor lê a configuração a cada turno.

Limitações:

- É uma execução por modelo; tempo e veredito variam entre rodadas.
- O 3.6 gerou mais tokens de saída (raciocínio) nessa mensagem, o que pode aumentar o custo por revisão.

Rollback: `review_model` de volta para `gemini-flash-latest` nos dois tenants:

```sql
update public.tenant_settings s set settings = jsonb_set(s.settings, '{review_model}', '"gemini-flash-latest"'), updated_at = now()
from public.tenants t where t.id = s.tenant_id and t.slug in ('ic_salon','rharo') and s.settings->>'review_model' = 'gemini-3.6-flash';
```
