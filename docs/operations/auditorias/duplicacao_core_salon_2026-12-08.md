# Duplicação entre o CORE e o motor de salão (08/12/2026)

> **Atualização de 24/12/2026.** Restam 13 funções divergentes e 1 idêntica fora de região (`salesRedactPersonalData`).
> `groundingIsFullName` e `bookingServiceNamesRule` foram para o módulo `appointment_request`; `turnAdContext`, para
> `conversation_history`. `renderAppointmentRequest` virou o módulo `appointment_template`, que o roteador também usa.
> `paymentSignalConfirmationMessage` saiu dos motores: ninguém lia o valor gravado, e só o roteador envia esse texto.
> As tabelas abaixo registram o estado de 08/12.

Este relatório cobre a duplicação entre `n8n/sources/noria_core.js` (CORE) e `n8n/sources/salon/salon_engine.js` (salão). O motor de salão nasceu como cópia do CORE, em decisão de 12/11/2026. Desde então, cada correção precisava ser feita duas vezes, e várias ficaram só de um lado.

O trabalho foi feito no branch `claude/gallant-thompson-5eab03`, a partir de `dev` em `289e98f`. Ficou só local: nada foi publicado, o Supabase não foi tocado e o Gemini real não foi chamado.

## Resultado

| | `dev` (289e98f) | Depois |
| --- | --- | --- |
| Funções de topo no salão | 162 | 164 |
| Funções com o mesmo nome no CORE | 141 | 143 |
| Funções idênticas nos dois | 124 | 126 |
| Idênticas em região compartilhada | 1 | 123 |
| Idênticas fora de região | 123 | 3 |
| Funções divergentes | 17 | 17 |
| Módulos em `n8n/sources/shared/` usados pelos dois motores | 1 | 23 |
| Linhas do salão dentro de regiões compartilhadas | 7 | 2.072 (de 3.991) |

Como os números foram contados:

- Só entram declarações `function` de topo, lidas pela AST do TypeScript. Funções aninhadas não entram.
- A comparação é feita depois de normalizar CRLF para LF.
- A regra [sem duplicação](../../../.agents/rules/sem-duplicacao.md) citava 142 de 163, contadas de outro modo. A diferença não muda a conclusão.

De `dev` para depois, o total sobe por dois motivos:

- **Seção text_variants.** `sharedCompactText`, `sharedGenesisText` e `sharedRetailText` faltavam nas fontes. O build já as projetava. Entraram nas duas fontes no primeiro commit.
- **todayKey.** Foi removida dos dois motores, porque era declarada e nunca chamada.

## Como funciona agora

Cada módulo de `n8n/sources/shared/<nome>.js` é a fonte de um trecho que os dois motores usam. Nos dois motores, o trecho aparece entre `// >>> shared_<nome>` e `// <<< shared_<nome>`. O mesmo vale para `n8n/code/whatsapp_conversation_core.generated.js`.

- **Lista de módulos.** Os módulos projetados nos dois motores estão em `ENGINE_SHARED_MODULES`, em [scripts/lib/shared_regions.cjs](../../../scripts/lib/shared_regions.cjs).
- **Build.** O [build](../../../scripts/build_noria_workflows.cjs) reescreve cada região a partir do módulo, com `projectSharedRegion`, antes de montar os workflows.
- **Por que a cópia fica na fonte.** Assim a fonte continua autocontida para leitura e para os testes que carregam a fonte crua.
- **Teste de deriva.** [scripts/test_shared_regions.cjs](../../../scripts/test_shared_regions.cjs) falha quando:
  - uma região difere do módulo;
  - os dois motores não projetam o mesmo conjunto de módulos.

  Sem esse teste, uma correção feita só na cópia de um motor sumiria no n8n sem aviso.

Cada módulo começa com um cabeçalho que diz o que ele faz e de quais símbolos depende. Exemplos: `turn`, `chatId`, `settingsFor`, outros módulos. Os módulos são declarações de função, e uma declaração de função vale para o arquivo inteiro. Por isso a posição da região no motor não muda o comportamento.

### Para mudar código compartilhado

1. Edite o módulo em `n8n/sources/shared/<nome>.js`.
2. Copie o mesmo texto para a região `shared_<nome>` em `noria_core.js`, `salon/salon_engine.js` e `n8n/code/whatsapp_conversation_core.generated.js`.
3. Rode o build e `node --test scripts/test_shared_regions.cjs`.
4. Rode os testes de regressão do assunto.

Uma correção que vale só para um motor não pode ficar dentro de uma região. Antes de mudar, tire a função do módulo e devolva uma cópia a cada motor, com o motivo no commit.

### Para mover mais uma função idêntica

1. Crie o módulo com o cabeçalho padrão, ou acrescente a função a um módulo do mesmo assunto.
2. Ponha os marcadores nos três arquivos, em volta de um trecho contíguo e idêntico. Se precisar aproximar funções, mova só declarações de função. Nunca mova `let`/`const` em relação a outros comandos.
3. Acrescente o nome a `ENGINE_SHARED_MODULES` e o arquivo à lista esperada em [scripts/test_build_noria_workflows.cjs](../../../scripts/test_build_noria_workflows.cjs).
4. Procure testes que recortam a fonte por texto, como `indexOf('async function <nome>(')`. Confira se o recorte continua pegando o mesmo trecho.

   Aconteceu neste trabalho: dois testes do salão terminavam o recorte na função seguinte, que tinha mudado de lugar.
   - Um passou a falhar.
   - O outro continuou passando, mas conferindo o arquivo inteiro.

   Ver 2f0a17e.
5. Rode o build e atualize `n8n/build_manifest.json` e o cabeçalho de `whatsapp_conversation_core.generated.js`: `built_at` e `core_sha256`.

## Grupos movidos

Cada commit seguiu o mesmo procedimento:

1. Teste de deriva verde.
2. Build novo num diretório temporário (`NORIA_BUILD_OUT_DIR`).
3. Comparação com o build do commit anterior: o `jsCode` mudou só em quatro nós, e os quatro são equivalentes pela AST. A AST é comparada sem comentários e com as declarações de função ordenadas. Os nós são o CORE | Motor conversacional do motor compartilhado, IC Salon, Rharo e Arte Bronze.
4. Projeção `n8n/code/whatsapp_sales.js` idêntica.
5. Artefatos versionados iguais ao build.
6. Testes de regressão do assunto verdes.

| Commit | Módulo | Funções |
| --- | --- | --- |
| 3106dd3 | `text_utils` (já existia) | Regiões com teste de deriva; text_variants nas duas fontes |
| 73fd51d | `tenant_contract` | salesUsesStructuredDialogue, salesCommercialContract, salesSupportedContractVersion, salesGroundedMaxOutputTokens, salesDialogueCopy, hasRevisionedServiceTextsContract, `SUPPORTED_COMMERCIAL_CONTRACTS` |
| 798baee | `turn_runtime` | timingStart, timingStop, timingSnapshot, env, setCurrentText |
| f3a93c1 | `turn_failure` | salesSafeFailureDiagnostics, turnStaleMessages, turnFailureIsTransient, supabaseRaisedToken |
| ae03b0e | `payment_signal` | compactCommandText, paymentSignalSettingsFor, paymentSignalTriggerFor, isPaymentSignalPaidText, paymentSignalConfirmationMessage, paymentSignalAckMessage, paymentSignalStageFor |
| 006ebfc | `tenant_settings` | asArray, settingsFor, tenantTimeZone, activePromptFor |
| f9b71ca | `business_hours` | resolveTenantDayHours, appointmentOutsideBusinessHours |
| 36778bf | `emoji_policy` | containsEmoji, stripEmojis, previousAssistantUsedEmoji, enforceEmojiPolicy |
| 5f4d77a | (remoção) | todayKey, sem uso nos dois motores |
| 51622c2 | `http_diagnostics` | httpHeaderValue, httpErrorHeaders, httpProviderBody, httpDurationMs, httpRetryAfterMs, httpSafeDiagnostic |
| e8b48d1 | `gemini_rate_limit` | getSharedRuntimeState, geminiRateConfig, estimateGeminiTokens, geminiRateRpc, geminiControlError, checkGeminiCircuitBreaker, recordGeminiCircuitFailure, recordGeminiSuccess, acquireGeminiConcurrencySlot, releaseGeminiConcurrencySlot |
| e578f39 | `http_client` | httpGeminiMetadata, turnDeliveryRejectedByProvider, httpFailureDescriptor, httpJson, mediaError, tenantEnvSuffix |
| e993d6f | `media_notice` | composeMediaNotice, `MEDIA_NOTICE_INSTRUCTIONS` |
| 1b831f9 | `supabase_rest` | supabaseHeaders, supabaseUrl, supabaseGet, supabasePost, supabasePatch, encodeFilter, supabaseErrorText |
| c1d8182 | `conversation_history` | alreadyProcessedExternalMessage, eventTime, isHumanOutbound, isConversationClosedEvent, historyAfterControlBoundary, conversationControl |
| 37e4256 | `appointment_state` | loadAppointments, appointmentState, appointmentTagDetails |
| 199f08d | `appointment_request` | appointmentRequestConfig, keepsAiOnTeamReview, repeatsPendingAppointmentRequest, appointmentRequestSnapshotPath, writeContextualAppointmentRequest, cancelContextualAppointmentRequest |
| d62661d | `appointment_booking` | parseAppointmentCreationTag, isoDateInTenantTimezone, parseAppointmentStartAt, createAppointmentFromTag, markLatestAppointmentPaymentReported, appointmentDateLabel |
| 3a25c17 | `catalog` | formatCatalogPrice, validateFullCatalogRows, catalogTokens, levenshteinDistance, fuzzyTokenSimilarity, scoreCatalogItemForQuery, rankCatalogRowsLocally, catalogRowsToContext, loadCatalogContext |
| 30a8fa3 | `gemini_usage` | tenantGeminiDailyLimit, usageGate, markUsage, markGeminiPhysicalUsage |
| d5de360 | `channel_events` | saveEvent, loadContact, isCommercialContact, shouldIgnoreBecauseOwnerSavedContact, refreshTurnSuppressionEvidence, mergeChannelEventRaw, patchSalesMedia, textReplyAuditPayload, contactExclusionStatus, recordContactExclusion, cancelPendingFollowUps |
| 812baa8 | `session_recall` | sessionRecall, sessionUsageDiagnostic |
| bca6ce4 | `turn_audio` | audioHistoryText, downloadWhatsAppAudio, reuseIngressAudio, patchAudioProcessing, salesAudioBatchLimit, transcribeTurnAudio |
| be66714 | `turn_queue` | queueRpc, complete, turnQueueState, commit |

Mudanças de posição feitas para deixar os trechos contíguos (só declarações de função):

- **business_hours.** `appointmentOutsideBusinessHours` foi para junto de `resolveTenantDayHours`. Ela continua usando o `tenantBusinessHoursStatus` de cada motor, que diverge.
- **gemini_rate_limit.** No salão, `releaseGeminiConcurrencySlot` subiu. O bloco próprio do salão (`geminiExtraReservations` e `reserveGeminiExtraCall`) ficou logo depois da região.
- **conversation_history.** No salão, `conversationHasReply` (só do salão) ficou logo depois da região.
- **appointment_request.** As três funções de pedido contextual subiram nos dois motores. No CORE, `recordTeamReviewWithoutTransfer` ficou logo depois da região.
- **catalog.** `formatCatalogPrice` e `validateFullCatalogRows` desceram para antes de `catalogTokens`. No CORE, `divaCatalogIntro` subiu para o lugar delas.

## Idênticas que ficaram fora de região

| Função | Motivo |
| --- | --- |
| `salesRedactPersonalData` | Pertence ao assunto de `media_notice` (é usada por `composeMediaNotice`). No CORE, porém, ela fica no bloco de funções `sales*`. Movê-la reordena `n8n/code/whatsapp_sales.js`, que o build monta com as funções `sales*` na ordem da fonte. Isso mudaria um artefato fora das regiões compartilhadas. |
| `groundingIsFullName` | Função isolada no bloco de grounding do CORE, sem vizinhas idênticas. Uma região só para ela custaria módulo, marcadores e entrada no manifesto. |
| `turnAdContext` | Mesmo caso: função isolada, sem vizinhas idênticas. |

## Funções divergentes

Nenhuma divergência foi unificada. Em quase todas, a diferença muda o texto enviado ao Gemini ou o comportamento de um tenant. Unificar exige teste com o Gemini real e autorização.

| Função | Tipo | Versão certa e por quê | Ação sugerida |
| --- | --- | --- | --- |
| `runTurn` | Intencional, com uma lacuna | O CORE tem sales_v1, pipeline em fases (services_v1/retail_v1) e grounding canonical_v2. O salão tem proposta de horário, catálogo do banco, vários pedidos e modelos de texto do tenant. **Lacuna:** o salão não tem a trava de laço nem a checagem de contato automático de outra empresa que o CORE ganhou em 26/11 (4da1f34, b035555). A trava (`pipelineLoopGuardTrip`) vem ligada por padrão: 30 respostas em 30 min, ou 10 quando há repetição. A checagem é `defaultPathAutomatedContact`. Nesse ponto, o certo é o CORE. | Prioridade alta: levar as duas proteções ao salão, com teste. |
| `loadTenantContext` | Intencional, com uma lacuna | O salão recusa modos que não executa (`SALON_ENGINE_MODE_UNSUPPORTED`), não carrega `team_agents` e registra `reserveGeminiExtraCall`. **Lacuna:** o salão procura o canal por `external_id` exatamente igual à instância. O CORE aceita aliases e ignora maiúsculas (`channelMatchesInstance`, 78792af, IA-24). Nesse ponto, o certo é o CORE. | Levar `channelMatchesInstance` ao salão. |
| `tenantBusinessHoursStatus` | Detalhe; salão é superconjunto | O salão acrescenta `business_hours.date_hours` (horário especial por data) e `business_hours.holidays` (MM-DD, fechado todo ano). Sem essas chaves, o resultado é igual ao do CORE. O certo é o salão. | Pôr a versão do salão no módulo `business_hours`, com `test_business_hours_p3` e `test_salon_holiday_hours`. |
| `buildDateContext` | Detalhe; salão à frente | O salão entrega um calendário de 14 dias, o mapa "dia da semana → próxima data" e a saudação local. Isso corrige o modelo, que errava o dia da semana. Também recebe `now` por parâmetro. O certo é o salão. | O CORE pode adotar junto com o prompt que usa esses campos, com teste real. |
| `buildFullCatalogReplyFromRows` | Intencional, com hardcode no CORE | No CORE, a abertura vem de `divaCatalogIntro`, que procura "miga", "amiga" e "diva" no texto do cliente. Isso é regra conversacional no código, contra a [regra CORE × EXT](../../../.agents/rules/anti-hardcode-core-ext.md). O CORE também sempre mostra preço. O salão usa a prosa do Gemini, deixa o preço opcional e põe a categoria em negrito. O certo é o salão. | Migrar o CORE com teste real nos tenants do CORE. |
| `callGemini` | Intencional, com pontos a migrar | O salão foi reorganizado em 04/12: o `system_prompt` traz persona e política, o motor traz só o protocolo. Também usa catálogo por tag, raciocínio configurável por tenant e uma nova tentativa quando o Gemini volta vazio. O CORE mantém sinais por regex (`isBotFrustrationText`, `audienceSignals`, `explicitAgeFromText`), instruções de agendamento no motor e um comentário com número de cliente ("Clínica da Núbia… 16"). O salão segue melhor as regras CORE × EXT. | Não unificar sem teste real por tenant. |
| `saveAppointmentRequest` | Detalhe; salão à frente | O salão trata vários pedidos por conversa, um por pessoa: se o mesmo turno se repete, devolve o pedido já gravado; nome completado vira alteração; há avaliação e sinal. No CORE, no modo contextual, criar com pedido aberto lança `APPOINTMENT_REQUEST_CHANGED`. Hipótese a verificar: uma repetição do mesmo turno no CORE também cairia nesse erro. O certo é o salão para o fluxo do salão. | Testar a repetição no CORE antes de decidir. |
| `parseAppointmentRequestAction` | Detalhe; salão à frente | O salão usa `pending_confirmation` quando a IA omite o status na criação, normaliza `primeira_vez` e lê `sinal_exigido` e `avaliacao`. O certo é o salão. O status padrão pode valer também para o CORE. | Verificar com teste do CORE. |
| `renderAppointmentRequest` | Intencional | O recibo do salão mostra "Avaliação de …" na avaliação presencial, um recurso do salão. | Nenhuma. |
| `bookingServiceNamesRule` | Detalhe de texto | O CORE escreve "a cliente" e "ela"; o salão, "a pessoa" e "o desejado". O certo é o salão (neutro). É texto de prompt e muda o modelo. | Ajustar o CORE com teste real. |
| `sessionHandoffMessage` | Só forma | O texto final é o mesmo: o CORE monta com `servicesClosedHoursNotice`, o salão escreve direto. | Unificável trazendo `servicesClosedHoursNotice`; ganho pequeno. |
| `detectActions`, `cleanReplyText` | Intencional | As tags `[CATALOGO_COMPLETO]` e `[CATALOGO_COMPLETO_COM_PRECOS]` só existem no salão. | Unificar só se o CORE adotar o catálogo por tag. |
| `validateTenantPolicyContract` | Intencional | O CORE valida também o perfil `retail_consultative_v1`, que o salão não atende. | Nenhuma. |
| `loadRecentHistory` | Intencional | O salão podou o canonical_v2 (limite fixo de 50 mensagens). | Nenhuma. |
| `scheduleFollowUps`, `sendChannelMessage` | Intencional | O salão podou os ramos sales_v1 (Poda Fase 4.1), que nunca são usados no salão. | Nenhuma. |

## Pendências encontradas

**Situação em 25/12/2026**, conferida no código local: a trava de laço (item 1) está nos dois motores; os itens 3, 5, 6, 7 e 8 e o `divaCatalogIntro` do item 4 foram resolvidos. O item 2 continua aberto. A lista abaixo é o registro de 08/12.

Por prioridade:

1. **Proteções contra laço no salão.** O salão não tem a trava de laço nem a checagem de contato automático de outra empresa. IC Salon, Rharo e Arte Bronze podem responder sem limite a um robô. Ver `runTurn` acima.
2. **Instância no salão.** O salão não aceita aliases nem diferença de maiúsculas na instância (IA-24). Ver `loadTenantContext` acima.
3. **Horários especiais e feriados anuais no CORE.** Levar ao CORE os horários por data e os feriados anuais do salão, pelo módulo `business_hours`.
4. **Hardcode conversacional no CORE.** Tirar do CORE `divaCatalogIntro` e os sinais por regex de `callGemini`, seguindo o salão, com teste real.
5. **Chamadas inertes.** `markUsage` e `markGeminiPhysicalUsage` estão vazias, mas continuam chamadas:
   - `markUsage()`: 8 vezes no CORE e 3 no salão. Em cada motor, uma das chamadas está no módulo `media_notice`.
   - `markGeminiPhysicalUsage()`: 1 vez em cada motor, no módulo `http_client`.

   Apagar as chamadas e as duas funções.
6. **todayKey no Preparar Contexto JIW.** Existe outra cópia de `todayKey` em `n8n/code/whatsapp_prepare_context.js`, o nó Preparar Contexto JIW. Ela é declarada e nunca chamada nesse arquivo. Ficou fora deste trabalho porque muda outro nó.
7. **Comentário fora do lugar.** O comentário acima de `turnDeliveryRejectedByProvider`, no módulo `http_client`, descreve `httpFailureDescriptor`. Foi mantido para a mudança ser só de lugar.
8. **Texto corrompido em parseAppointmentCreationTag.** No módulo `appointment_booking`, o padrão traz o texto corrompido `A??O`. Funciona porque a linha anterior normaliza a tag para `[ACAO:`. Pode ser limpo.

## Validação

### Release

`node scripts/validate_noria_release.cjs` foi rodado com `NORIA_TEST_BUILD_DIR` apontando para um build novo num diretório temporário.

| | Testes | Passam | Falham | Pulados |
| --- | --- | --- | --- | --- |
| `dev` (289e98f) | 1.283 | 1.267 | 4 | 11 |
| Branch (2f0a17e) | 1.285 | 1.269 | 4 | 11 |

Os dois testes a mais são os de `scripts/test_shared_regions.cjs`, que entraram no release.

As 4 falhas são as mesmas nos dois lados e vêm de `test_nb_bronze_prompt_v12_proposal` e `test_prompt_contract_patch`. Esses testes comparam arquivos com finais de linha diferentes neste checkout Windows (CRLF). Não têm relação com este trabalho.

Na primeira rodada completa, um teste do salão falhou: o recorte de texto citado no procedimento. Ele foi corrigido em 2f0a17e.

### Falhas encontradas fora do release

Todas falham igual em `dev`:

- **test_whatsapp_core.** Passam 2 de 52. O teste lê o `whatsapp_conversation_core.generated.js` versionado.
- **test_confirm_payment_core.**
- **test_out_of_hours_and_silence.** Já estava vermelho e fora do release.
- **test_stale_turn_terminal_evidence.** Falta o pacote `@electric-sql/pglite` no ambiente local.

## Rollback

Esta mudança não tem efeito operacional. Nada foi publicado, e os workflows do n8n só mudam numa próxima publicação. Nessa publicação, o `jsCode` dos quatro nós muda só na disposição: a AST é equivalente.

Para desfazer, reverta os commits do branch na ordem inversa:

```powershell
git revert --no-edit 289e98f..be66714
```

Ou reverta só o grupo que causar problema: cada commit é um módulo. Depois, rode o build e `node --test scripts/test_shared_regions.cjs`.
