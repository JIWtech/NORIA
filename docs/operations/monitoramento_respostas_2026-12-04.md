# Monitoramento de respostas — 04/12/2026

Verificação a cada 30 minutos dos erros posteriores à última publicação de workflows, em ic_salon, rharo, clinica_nubia_oficial e noria. Fluxo: analisar a causa, escrever um teste que falha antes, corrigir na fonte, testar com uma mensagem do Gemini real e só então publicar o workflow afetado.

## 12:05 UTC — NB Bronze: `SERVICES_AUDIT_REJECTED:AUDIT_CLAIM_STATUS_INVALID`

**Sintoma.** A cliente pediu preços e reclamou de um bronze feito em outro lugar. A EXT decidiu passar o atendimento para a equipe (`PREVIOUS_SERVICE_CUSTOMER`), e a passagem foi executada. As duas respostas compostas pela IA foram barradas, e a cliente recebeu a mensagem de contingência.

**Causa.** O caso foi reproduzido no simulador com o Gemini real (`gemini-3.5-flash-lite`). O compositor devolveu `{ "kind": "handoff", "value": "announced", "status": "executed" }`:

- pôs `announced` no campo errado;
- copiou `executed` de `execution.handoff.executed`.

Isso aconteceu porque, no esquema do compositor, `status` era texto livre, e a instrução não dizia qual campo recebe `announced` nem quais status valem nos casos negativos (`not_completed`, `not_declared`). A auditoria determinística (`servicesAudit`) estava correta em barrar a resposta.

As ocorrências anteriores (13/11 e duas em 30/11) aconteceram no mesmo contexto: passagem para a equipe executada, com reserva e pagamento em `not_attempted`.

**Correção** (`n8n/sources/noria_core.js`):

- `SERVICES_CLAIM_STATUSES` define os status que a auditoria aceita em cada tipo de claim, e `SERVICES_NO_CLAIM_STATUS = 'none'` vale para `fact`, `slot` e `preparation`. O Gemini não aceita enum vazio.
- O `status` das claims virou enum com esses valores.
- A instrução do compositor diz onde vai cada status e proíbe copiar valores de `execution`.
- A auditoria não mudou e continua estrita.

**Testes.**

- `scripts/test_noria_services_pipeline.cjs`: novo teste exige o enum, exclui `executed`, `confirmed` e vazio, e confere que cada valor do enum passa na auditoria no seu tipo. Ele falhava antes da correção. Resultado: 71/71.
- `validate_noria_release`: 1127 testes, 0 falhas.
- `audit_anti_hardcode`: OK.
- No Gemini real, mesmo turno, as duas composições (a original e a revisão por preço não coberto) saíram com `status: "announced"` e `value` vazio. A resposta foi aprovada e entregue pelo pipeline, sem contingência.

**Simulador.** O adaptador de serviços passou a mostrar as chamadas do Gemini:

- `SIM_DETALHE=1` mostra o início de cada chamada;
- `SIM_DETALHE=completo` mostra o texto inteiro, incluindo as claims.

**Publicação.**

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE, Motor Conversacional Compartilhado | `317f3bba-6f33-46fb-8185-e897d64ba94b` | `62e8983b-95ce-4b68-9ae4-d856a633f9ad` |

- Backups: `C:\Users\Admin\Desktop\backup_n8n_core_2026-12-04_0950` e `.local/deploy_backups/2026-12-04T12-24-11-665Z`.
- O `check` confirmou que só muda o `jsCode` do nó "CORE | Motor conversacional". O diff com o que estava no ar contém só a correção e os metadados do build.

**Escopo.** O CORE compartilhado atende os tenants do pipeline de serviços. A mudança só restringe o esquema e a instrução do compositor de serviços. Salon, Rharo e varejo têm motores próprios.

**Rollback.** Reativar a versão `317f3bba-6f33-46fb-8185-e897d64ba94b` do workflow `mlKNPv862H2g3Gap` no n8n, ou republicar o JSON do backup da Área de Trabalho. Em seguida, reverter o commit no `dev`.

**Limitação.** O enum impede status fora do contrato, mas não impede o modelo de escolher um status válido e errado para o tipo, como `announced` sem passagem executada. Esse caso continua sendo barrado pela auditoria.

## 13:53 UTC — NB Bronze: pergunta de saúde sem fonte caiu na contingência

**Sintoma.** A cliente perguntou se gestante pode fazer bronze. Como o pedido não tem fonte autorizada (`NO_AUTHORIZED_SOURCE_FOR_TOPIC`), a EXT decidiu passar para a equipe. A resposta caiu na contingência (`services_contingency`).

A mensagem de contingência não chegou a ser enviada, porque a atendente respondeu antes, 13 segundos depois, e o envio da IA foi cancelado, como deve ser quando a equipe assume.

Como o motivo da contingência só fica gravado na mensagem de saída, ele se perdeu nesse turno.

**Causa.** O caso foi reproduzido no simulador com o Gemini real. Havia um conflito entre duas instruções do CORE:

- A instrução do compositor manda dizer, nesses casos, "que não tem essa informação confirmada e que a equipe pode confirmar".
- O compositor fez isso.
- O auditor semântico classificou "não tenho essa informação confirmada" como `service` com `support none` e reprovou as duas tentativas (`AUDIT_UNSUPPORTED_ASSERTION:service`).

Com isso, toda pergunta de saúde ou segurança sem fonte ia para a contingência.

**Correção** (`n8n/sources/noria_core.js`). A instrução do auditor semântico agora diz que declarar falta de informação, ou que a equipe vai confirmar, sem afirmar nem negar nada do serviço, é `conversational`. Negar ou restringir o serviço ("não fazemos", "não é indicado para gestantes") continua exigindo autoridade. A verificação determinística não mudou.

**Testes.**

- Novo teste em `scripts/test_noria_services_pipeline.cjs`: falhava antes da correção. A suíte passa com 72/72.
- `validate_noria_release`: 1128 testes, 0 falhas.
- `audit_anti_hardcode`: OK.
- No Gemini real, mesmo turno: a resposta foi aprovada na primeira composição e entregue pelo pipeline, com passagem para a equipe e sem afirmar nada sobre gestantes.

**Publicação.**

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE, Motor Conversacional Compartilhado | `62e8983b-95ce-4b68-9ae4-d856a633f9ad` | `07763b67-f75a-4932-adc3-a13fd9240966` |

- Backups: `C:\Users\Admin\Desktop\backup_n8n_core_2026-12-04_1115` e `.local/deploy_backups/2026-12-04T14-11-10-302Z`.
- O diff com o que estava no ar contém só a nova linha e os metadados do build.

**Rollback.** Reativar a versão `62e8983b-95ce-4b68-9ae4-d856a633f9ad` no n8n, ou republicar o JSON do backup da Área de Trabalho. Em seguida, reverter o commit no `dev`.

**Limitação.** Quando o envio era cancelado (a equipe assumiu, a conversa foi fechada ou houve supressão), `composition_error` e `rejected_candidates` não ficavam gravados em lugar nenhum, porque só eram salvos na mensagem de saída. Corrigido na seção seguinte.

## 14:27 UTC — Diagnóstico do envio cancelado (pedido pelo responsável)

**Mudança** (`n8n/sources/noria_core.js`). Quando o envio de serviços é cancelado, `runServicesTurnFinalize` grava em `channel_events` um registro interno com estes campos:

- `direction` outbound, `sender_type` system, `delivery_status` internal;
- `message_text` vazio, `handoff` false;
- `service` e `ai_provider` = `services_delivery_cancelled`;
- `ai_error`, quando o turno falhou;
- `raw_payload.delivery_cancel` com `reason` e `reply` (resposta que seria enviada, com dados pessoais mascarados);
- `raw_payload.services_pipeline` com o diagnóstico completo.

Comportamento:

- A chave `services_delivery_cancelled_<request_id>` usa o índice único existente, então um retry não duplica o registro.
- Uma falha ao gravar é ignorada, porque é só diagnóstico.
- `sendChannelMessage` passou a informar o motivo nos três cancelamentos que não tinham: `conversation_boundary_changed`, `human_activity` e `sales_control_changed`. Nenhum chamador lia `reason`.

**Conferências.**

- Os filtros de histórico (`servicesHasRecentBusiness`, `conversationForModel`) ignoram registros system sem texto, então a redação e a abertura não mudam.
- Os gatilhos de `channel_events` não reagem ao registro: não cancela follow-up, não captura controle humano, não move lead.
- Não há restrição `CHECK` na tabela.

**Testes.**

- Novo teste em `scripts/test_noria_services_pipeline.cjs`: cobre o envio cancelado, o envio normal sem registro extra e a falha ao gravar sem derrubar o turno. Falhava antes da mudança. A suíte passa com 73/73.
- `validate_noria_release`: 1129 testes, 0 falhas.
- `app`: 1124/1124.
- `audit_anti_hardcode`: OK.
- No Gemini real, turno da gestante: aprovado e entregue pelo pipeline. O simulador não cancela envios, então o teste confirma só o fluxo normal; o cancelamento está coberto pelo teste unitário.

**Publicação.**

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE, Motor Conversacional Compartilhado | `07763b67-f75a-4932-adc3-a13fd9240966` | `fb2f8e79-707b-49f0-b908-3d40ccb22b81` |

- Backups: `C:\Users\Admin\Desktop\backup_n8n_core_2026-12-04_1130` e `.local/deploy_backups/2026-12-04T14-26-37-007Z`.

**Rollback.** Reativar a versão `07763b67-f75a-4932-adc3-a13fd9240966` no n8n, ou republicar o JSON do backup da Área de Trabalho. Em seguida, reverter o commit no `dev`. Os registros internos já gravados podem ficar, porque não afetam a conversa.

## 15:18 UTC — NB Bronze: pedido de agenda sem serviço caiu na contingência

**Sintoma.** A cliente pediu a agenda do bronze com atendimento individual, sem dizer qual bronze nem o dia. As duas respostas foram barradas, e a cliente recebeu a mensagem de contingência, com passagem para a equipe.

- Primeira tentativa: o menu, sem falar da agenda (`AUDIT_REQUEST_NOT_COVERED`).
- Segunda tentativa: o menu e uma condição inventada sobre o atendimento individual (`AUDIT_UNSUPPORTED_ASSERTION:conditions`).

**Causa.** O caso foi reproduzido no simulador com o Gemini real. A EXT devolveu `check_availability` com `reason: MISSING_DATA` e `missing: [service, date]`, mas o CORE não usava essa informação:

- nenhuma instrução do compositor mandava pedir esses dados para consultar a agenda;
- o auditor semântico não sabia que a agenda depende deles e, mesmo quando a IA pedia o dia, marcava o pedido de agenda como não atendido.

**Correção** (`n8n/sources/noria_core.js`):

- **Compositor:** com `MISSING_DATA`, a IA diz que precisa dos dados de `check_availability.missing` para consultar os horários e pede esses dados, sem afirmar disponibilidade nem condição.
- **Auditor semântico:** `decision_context.availability_missing` traz esses dados. Uma nova regra diz que pedi-los trata o pedido de agenda. As afirmações continuam exigindo autoridade.

**Testes.**

- Novo teste em `scripts/test_noria_services_pipeline.cjs`, para o compositor e o auditor. Ele falhava antes da correção.
- O teste que confere o formato exato de `decision_context` foi atualizado com o campo novo.
- Serviços: 74/74. `validate_noria_release`: 1128 aprovados, 0 falhas (1 pulado e 1 todo, como antes). `audit_anti_hardcode`: OK.
- No Gemini real, mesmo turno, a resposta foi aprovada na primeira composição, sem revisão nem contingência: "Para eu consultar os horários certinho pra você, me conta qual dia você gostaria de agendar?".
- Na tentativa intermediária, só com a instrução do compositor, a resposta já pedia os dados, mas o auditor ainda a reprovava. Ela só passava por tolerância. Por isso o auditor também mudou.

**Publicação.**

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE, Motor Conversacional Compartilhado | `fb2f8e79-707b-49f0-b908-3d40ccb22b81` | `d7d53f5b-9b64-4c3c-a766-658c8a80bbba` |

- Publicado às 15:49 UTC.
- Backups: `C:\Users\Admin\Desktop\backup_n8n_core_2026-12-04_1250` e `.local/deploy_backups/2026-12-04T15-49-36-502Z`.
- O diff com o que estava no ar contém só a correção e os metadados do build.

**Rollback.** Reativar a versão `fb2f8e79-707b-49f0-b908-3d40ccb22b81` no n8n, ou republicar o JSON do backup da Área de Trabalho. Em seguida, reverter o commit no `dev`.

**Limitação.** No teste, a IA pediu só o dia, embora a EXT também listasse o serviço. A consulta só acontece quando os dois dados existem, então o serviço será pedido na mensagem seguinte.

## 16:40 UTC — NB Bronze: serviço de interesse com dia dito não consultava a agenda (corrigido, publicado às 22:54 UTC)

**Sintoma.** Depois da publicação da regra de grupo, o teste de "Teria duas vagas pra hoje? | Bronze premium" com a configuração de produção deu uma resposta aprovada e uma contingência. Na contingência, a IA citou um horário que não veio de consulta nenhuma (`AUDIT_TIME_NOT_AUTHORIZED`).

**Causa.** A interpretação marca "Bronze premium" com papel `interested`. A EXT só consultava a agenda com escolha formal (`selected`/`booking_target`). Assim, faltava `service`, nenhuma consulta rodava e a IA ficava sem horários reais.

**Correção** (`n8n/sources/nubia_extension.js`, commit `e8e3d40`):

- Sem escolha formal, um único serviço `interested` citado **na mensagem atual** e agendado pela IA libera `check_availability`.
- A reserva continua exigindo a escolha formal: `create_reservation.missing` recebe `service`.
- Não mudam: interesse em dois serviços, interesse só em mensagem antiga e serviço sem agenda da IA.

**Testes.**

- Três testes novos em `scripts/test_nubia_extension_v2.cjs`. Os dois do comportamento novo falhavam antes da correção.
- O teste antigo de interesse sem data agora espera só `date` em `missing`, porque o serviço de interesse basta para a consulta.
- EXT v2: 39/39. Serviços: 76/76. `validate_noria_release`: 1136 aprovados, 0 falhas (1 pulado e 1 todo). `audit_anti_hardcode`: OK. Simulador: 46/46.
- **Simulador** (commit `14f59f3`): o cenário pode declarar `"disponibilidade": ["HH:mm", ...]`, com horários fictícios. Com esse campo, o turno segue o caminho de produção:
  1. fase `availability` do motor real, com a RPC simulada;
  2. nova decisão da EXT;
  3. redação.

  Sem o campo, o simulador mandava `availability: null` ao redator. A IA então respondeu "estamos fechadas sem horário configurado", resultado que não representa produção.
- **Gemini real, um turno**, com a cópia de produção e a agenda fictícia 15:30/17:00. A resposta foi aprovada na primeira redação: "Meu bem, para agendamentos em grupo nós fazemos uma pessoa por vez, tá? Temos vagas para o Bronze Premium hoje às 15:30 ou 17:00 para a primeira de vocês 💖".

**Publicado em 04/12, às 22:54 UTC, com autorização do responsável.** O primeiro `apply` foi bloqueado pela permissão da sessão.
- Antes de publicar, o `check` confirmou que muda só o nó "EXT | Serviços Núbia v2". O diff contra o que estava no ar contém só a correção.
- Depois do `apply`, o `check` mostra a versão nova no ar, sem mudança pendente.
- A partir daqui, a referência do monitoramento é 22:54 UTC.

| Workflow | Antes | Depois | Backup |
| --- | --- | --- | --- |
| `6jSiEH2ugboYSack` NORIA EXT Núbia, Catálogo de Serviços V2 | `cfc707c5-f907-4b89-a95a-9921d452e493` | `67207739-1e84-43c1-88ce-4d7d282c415b` | `C:\Users\Admin\Desktop\backup_n8n_2026-12-04_ext_interesse_agenda` e `.local/deploy_backups/2026-12-04T22-53-52-504Z` |

**Rollback.** Reativar `cfc707c5-f907-4b89-a95a-9921d452e493` no n8n, ou republicar o JSON do backup. Em seguida, reverter `e8e3d40` no `dev`.

## 21:55 UTC — NB Bronze: pergunta sobre a agenda de um período caiu na contingência (corrigido, publicado às 22:48 UTC)

**Caso.** A cliente perguntou se a agenda de dezembro para o Natal já está aberta. A resposta caiu na contingência com `AUDIT_UNSUPPORTED_ASSERTION:schedule`.

**Causa, em três camadas** (reproduzidas no simulador com o Gemini real):
1. **Interpretação.** A pergunta sobre um período, sem serviço nem dia exato, não era tratada como pedido de disponibilidade.
2. **Revisão.** A segunda tentativa recebia só os códigos de falha, sem a frase reprovada.
   - Primeira rodada: a resposta repetiu "a agenda de dezembro já está aberta sim".
   - Segunda rodada: inventou "a agenda ainda está sendo ajustada pela equipe, logo teremos novidades".
3. **Auditor.** Classificou as duas como `conversational`, porque a regra de ausência de informação citava "a equipe vai confirmar". Também considerou atendido o pedido de agenda, sem que a resposta pedisse o serviço e o dia que a EXT exige (`availability_missing`).

**Correção no CORE** (`aaf902e`, no `dev`):
- **Interpretação.** Pergunta sobre agenda aberta ou vagas de um período vira `availability_request`. A EXT devolve `MISSING_DATA` com `service` e `date`.
- **Revisão.** Recebe `failed_assertions`, com instrução de não repetir as frases nem reformulá-las.
- **Salvaguarda por comparação de texto.** Uma revisão que ainda contém a frase reprovada sem fonte é rejeitada com `AUDIT_REPEATED_UNSUPPORTED_ASSERTION`, mesmo que a segunda auditoria a aprove. A comparação ignora acentos e pontuação.
- **Auditor:**
  - O estado da agenda (aberta, fechada, em ajuste) é afirmação de `schedule`/`availability`.
  - Prometer novidade ou retorno sem encaminhamento executado é afirmação de `handoff`.
  - Sem pedir os dados de `availability_missing` e sem encaminhamento, o pedido de agenda fica descoberto.

**Testes:**
- Três testes novos; serviços com 79/79.
- `validate_noria_release` com 1139 aprovados e 0 falhas.
- EXT, contato automático e simulador com 122/122; anti-hardcode OK.

**Gemini real:**
- Primeira rodada, sem as regras do auditor: **não aprovada**.
- Segunda rodada: **aprovada**. A primeira resposta voltou a afirmar "a agenda de dezembro já está aberta sim", a auditoria barrou e a revisão pediu o serviço e o dia para consultar os horários. A rodada usou 5 chamadas, dentro do teto.

**Publicado em 04/12, às 22:48 UTC, com autorização do responsável.** O primeiro `apply` foi negado pelo classificador de permissões do modo automático; publiquei depois que o responsável liberou a permissão.
- `check` e diff do nó `CORE | Motor conversacional` contra o que estava no ar: só esta mudança e os metadados do build.
- Backup do que estava no ar: `C:\Users\Admin\Desktop\backup_n8n_core_agenda_periodo_20261204_1917` e `.local/deploy_backups/2026-12-04T22-48-26-566Z`.
- Conferência depois do `apply`: o `check` indica a versão nova no ar, sem mudança pendente.
- A EXT da Núbia (`6jSiEH2ugboYSack`, correção `e8e3d40`) foi publicada em seguida, às 22:54 UTC.

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE | `d775edd3-79df-4e57-b270-4631a91baa32` | `e87f58a0-a0df-41a2-8732-3b2349a31b80` |

**Rollback.** Reativar `d775edd3-79df-4e57-b270-4631a91baa32` no n8n, ou republicar o JSON do backup. Em seguida, reverter `aaf902e` no `dev`.

**Limitação.** Uma resposta com a frase reprovada reformulada com outras palavras não é pega pela comparação de texto. Para esse caso vale só a instrução da revisão e a segunda auditoria.

**22:25 UTC, mesma falha na revisão.** Na pergunta "Qual é o preço do bronzeamento?", a resposta caiu na contingência com `AUDIT_UNSUPPORTED_ASSERTION:service`.
- **Primeira resposta.** O catálogo estava anexado, e a frase "Temos várias opções lindas de bronzeamento…" foi reprovada como `service` sem fonte.
- **Revisão.** Repetiu a resposta **idêntica**, porque recebia só o código da falha, e não a frase. É a falha que `aaf902e` corrige.
- **Simulador com o Gemini real, código do `dev`:**
  - Aprovado de primeira: catálogo anexado, sem contingência.
  - Desta vez o auditor classificou a mesma frase como `conversational`. O caminho da revisão não foi exercitado nesta rodada; ele foi validado no teste do caso das 21:55.
- **Desfecho.** O caso fica coberto pela mesma publicação pendente do CORE.
- **Limitação.** O auditor varia ao classificar frases genéricas que resumem o catálogo anexado. Não mexi nisso.

## 23:31 UTC — NB Bronze: passagem fora do expediente sem aviso de quando a equipe continua (corrigido, publicado às 23:54 UTC)

**Caso.** A cliente mandou várias mensagens no mesmo turno: perguntou com quem falava, pediu para falar com a dona, reclamou do atendimento automático e perguntou se a sala é individual.
- A interpretação e a EXT acertaram: pedido de humano (`HUMAN_REQUESTED`), passagem executada e auditoria aprovada.
- A resposta só disse que a equipe ia ajudar "por lá", sem avisar que a equipe só continua no próximo horário. O negócio estava fechado, e a equipe voltaria às 08:00.

**Causa.** A regra do compositor pedia esse aviso quando há passagem executada fora do expediente. O modelo não seguiu, e o auditor não confere política.

**Correção no CORE** (`8a765e6`, no `dev`):
- `servicesClosedHoursNotice` monta o aviso a partir do horário configurado. É o mesmo texto da contingência, e `sessionHandoffMessage` passa a usá-lo.
- `runServicesTurnFinalize` anexa o aviso à resposta composta sempre que a passagem foi executada e o negócio está fechado. A resposta configurada para o comando de pagamento não muda.
- O compositor deixa de falar de horário nesse caso, porque o sistema anexa o aviso.

**Simulador** (`d0bbc72`): o adaptador de serviços montava `context.settings` só com a coluna `settings`. Sem `business_hours` e `timezone`, o horário contava como não cadastrado, e a primeira rodada não mostrou o aviso. O contexto passa a ser a linha inteira de `tenant_settings`, como em `loadTenantContext`.

**Testes:**
- Teste novo no pipeline: o aviso entra só com a passagem executada e o negócio fechado.
- Serviços, horário e varejo com 108/108.
- `validate_noria_release` com 1130 aprovados, 0 falhas e 11 pulados: 10 testes de banco precisam de Docker, indisponível nesta máquina, e não têm relação com a mudança.
- EXT, contato automático e simulador com 124/124; anti-hardcode OK.

**Gemini real** (com o simulador corrigido): **aprovado**. A resposta final anuncia a passagem e traz "Estamos fora do expediente agora; a equipe continuará por aqui amanhã às 08:00.".

**Publicado em 04/12, às 23:54 UTC, com autorização do responsável.** O primeiro `apply` foi negado pelo classificador de permissões do modo automático; publiquei depois que o responsável liberou a permissão.
- `check` e diff do nó `CORE | Motor conversacional` contra o que estava no ar: só esta mudança e os metadados do build.
- Backup: `C:\Users\Admin\Desktop\backup_n8n_core_aviso_expediente_20261204_2052` e `.local/deploy_backups/2026-12-04T23-54-02-619Z`.
- Conferência depois do `apply`: o `check` mostra a versão nova no ar, sem mudança pendente.
- A partir daqui, a referência do monitoramento é 23:54 UTC.

| Workflow | Antes | Depois |
| --- | --- | --- |
| `mlKNPv862H2g3Gap` NORIA CORE | `e87f58a0-a0df-41a2-8732-3b2349a31b80` | `b8209ed0-d3ad-4e59-8ade-5fb442e944df` |

**Rollback.** Reativar `e87f58a0-a0df-41a2-8732-3b2349a31b80` no n8n, ou republicar o JSON do backup. Em seguida, reverter `8a765e6` no `dev`.

**Limitação.** A resposta ainda não respondeu "com quem falo" nem a pergunta sobre a sala. Com a passagem executada, o auditor tolerou a falta de cobertura e a equipe responde no próximo horário.

## Pendentes de decisão do responsável (04/12)

- **Fotos ou trabalho, 14:45 UTC.** "Onde posso ver seu trabalho?" e "Pode mandar foto?" receberam "você pode conferir por aqui", sem nada anexo. O tenant não tem Instagram, portfólio nem fotos cadastrados, e a EXT não tem tópico para isso. A interpretação usa `presentation`. Falta decidir entre:
  - criar o tópico `portfolio`, sem fonte, com passagem para a equipe;
  - responder só que não há fotos por aqui.
- **Duas vagas, 15:30 UTC.** "Teria duas vagas pra hoje? Bronze premium" caiu na contingência (`AUDIT_HANDOFF_NOT_EXECUTED`). O contrato não tem quantidade de pessoas, e o Premium atende uma pessoa por horário. A IA anunciou a passagem sem a EXT decidir por ela.

  A regra está no questionário (4.2.7) e na proposta v12, que não foi aplicada: cada pessoa tem seu agendamento e seu sinal. Em produção não há fato sobre isso. Implementado no `dev`, **sem publicação**:

  - **CORE:** o campo semântico opcional `group_booking` (`declared` e evidência da mensagem atual) e a regra de interpretação. Agendar só para outra pessoa não conta como grupo. O compositor também ganhou instrução para `GROUP_BOOKING_REQUESTED`:
    - sem passagem executada, agenda uma pessoa por vez usando o fato da regra;
    - com passagem executada, diz só que a equipe organiza, sem afirmar regra.
  - **EXT da Núbia:** lê `business_facts.group_booking` (`mode` igual a `one_at_a_time` ou `human`, mais `policy`).
    - Com `one_at_a_time` e texto da regra, emite `policy.group_booking` e segue a agenda normal para a primeira pessoa.
    - Sem configuração válida, passa para a equipe (`GROUP_BOOKING_REQUIRES_TEAM`) sem consultar a agenda.
    - `one_at_a_time` sem texto gera o aviso de configuração `GROUP_BOOKING_POLICY_MISSING`.
  - **Testes:**
    - EXT: 3 testes novos, suíte com 36/36. Serviços: 76/76. Release: 1133 aprovados, 0 falhas.
    - Gemini real, com a regra aplicada só na cópia local do simulador: aprovado de primeira, uma pessoa por vez, pedindo os dados da primeira.
    - Sem a regra, que é o estado atual de produção: aprovado de primeira, passagem executada, sem contingência.
  - **Publicado em 04/12, às 16:22 UTC, com autorização do responsável.** A EXT v2 que atende a Núbia é a `6jSiEH2ugboYSack`; a `vCDXJLqIBCZJRTVv` é a V1 antiga e não mudou.

    | Workflow | Antes | Depois |
    | --- | --- | --- |
    | `mlKNPv862H2g3Gap` NORIA CORE | `d7d53f5b-9b64-4c3c-a766-658c8a80bbba` | `d775edd3-79df-4e57-b270-4631a91baa32` |
    | `6jSiEH2ugboYSack` EXT Núbia, Catálogo de Serviços V2 | `be7bbb31-5cee-4680-9212-eb3714290c7e` | `cfc707c5-f907-4b89-a95a-9921d452e493` |

    - Os diffs com o que estava no ar contêm só esta mudança e os metadados do build.
    - Backups: `Desktop\backup_n8n_core_ext_nubia_2026-12-04_1325` (CORE) e `Desktop\backup_n8n_ext_nubia_v2_2026-12-04_1327` (EXT v2).
    - **Settings de produção:** `clients/clinica_nubia_oficial/10_group_booking.sql` aplicado, com 1 linha atualizada; `business_facts` passou de 8 para 9 chaves. Rollback: `10_group_booking_rollback.sql`.
    - **Conferência no simulador, com a cópia atualizada de produção:** duas rodadas com o mesmo pedido.
      - Uma saiu pelo pipeline: explica a regra e pede o horário da primeira pessoa.
      - A outra caiu na contingência (`AUDIT_TIME_NOT_AUTHORIZED`), porque a IA citou um horário que não tinha. A auditoria barrou como deve.
    - **Limitação anterior:** nesse pedido, a interpretação marca o serviço como `interested`, e não como `booking_target`. Com isso a EXT não autoriza a consulta de agenda, e a IA fica sem horários reais para oferecer.
    - **Rollback completo:**
      1. Rodar `10_group_booking_rollback.sql`. A EXT volta a mandar o pedido para a equipe.
      2. Reativar `be7bbb31` na EXT v2 e `d7d53f5b` no CORE.
      3. Reverter os commits no `dev`.
- **Falha transitória, 15:15 UTC.** A RPC `magia_turn_suppression_status` falhou uma vez (HTTP 500). A fila reagendou o turno, e a resposta saiu na nova tentativa. Não exige correção.
- **"Valores das fitas de bronze", 17:00 UTC.** A resposta caiu na contingência (`AUDIT_UNSUPPORTED_ASSERTION:service`) e passou a conversa para a equipe. O caso foi reproduzido igual no simulador com o Gemini real:
  1. A interpretação entende um pedido de preço/catálogo sem serviço, e a EXT autoriza o bloco `catalogo`.
  2. A primeira resposta anexa o catálogo, mas o auditor a recusa (`AUDIT_REQUEST_NOT_COVERED`) porque "fitas" não aparece nele.
  3. A segunda resposta inventa que os bronzes na máquina usam "biquíni de fita", e é barrada.

  **Causa.** Falta vocabulário do negócio:
  - nenhum serviço, bloco ou fato diz o que é "fita" para a NB Bronze (só o bloco `informacoes_gerais` cita "se a fita descolar");
  - o catálogo não tem campo de sinônimos, e a EXT não usa sinônimos.

  Afrouxar o auditor para aceitar qualquer catálogo anexado deixaria passar respostas que não atendem a perguntas específicas. Por isso não corrigi.

  **Falta decidir:** se "fita/bronze de fita" designa os bronzes (e quais serviços), cadastrar esse vocabulário no tenant. Para isso, a EXT precisa de suporte a sinônimos por serviço e o Supabase de produção precisa ser alterado; as duas coisas exigem autorização.

  **Atualização, 17:13–17:16 UTC.** Outras clientes, já atendidas pela equipe, pediram "valores das fitas" e o contato "pra fitas de bronze", e uma disse "achei que vendia". Isso indica que "fitas" pode ser **produto** (a fita adesiva da marquinha) e não os serviços de bronze. Na mesma janela, "Qual valor do morango" recebeu só o menu, outro termo fora do catálogo. A decisão continua com o responsável.

  **17:44 UTC, mesmo padrão.** A pergunta "A aplicação da enzima saiu por quanto?" é sobre um serviço que não está no catálogo. As duas tentativas da IA disseram "não realizamos esse procedimento" sem fato que sustente isso, e a auditoria barrou as duas. A resposta caiu na contingência e a conversa passou para a equipe, que é o desfecho seguro. Falta definir o comportamento para termo ou serviço fora do catálogo: passar direto para a equipe ou perguntar, em vez de a resposta cair na contingência.
- **Oferta de fornecedor, 19:06 UTC.** Uma pessoa ofereceu à NB Bronze uma máquina de bronze à venda, com fotos. A IA recusou em nome do negócio ("por aqui nós já contamos com todos os equipamentos necessários"), e nenhum fato sustenta essa afirmação. A auditoria aprovou a resposta, com uma afirmação, provavelmente classificada como conversacional, e não houve passagem para a equipe. Decidir o que fazer com uma oferta comercial dirigida ao negócio é política do tenant. **Falta decidir:** passar para a equipe, responder de forma neutra sem decidir, ou não responder. Depois disso, a EXT aplica a política e a auditoria passa a exigir fato para afirmação sobre recursos e decisões do negócio.
- **Erro de digitação, 18:45 UTC.** A IA escreveu "Prereparei" na abertura do menu. É um erro pontual do modelo, que a auditoria não confere; não há correção determinística proporcional.
- **"Bronze na máquina reservada", 17:06 UTC.** A cliente perguntou "qual o valor do bronze na máquina reservada?" e recebeu o Bronze **Clássico**, que é de sala compartilhada. Ela respondeu "eu gostaria em sala individual" e recebeu só o Comfort, sem o Premium, que também é em sala individual. A cliente seguiu e reservou o Comfort.

  **Causa.** A interpretação (`services_semantic_intent`) recebe de cada serviço só o id e o nome, mas a característica pedida está na descrição do catálogo ("Sala compartilhada" no Clássico, "sala individual" no Premium e no Comfort). Reproduzido no simulador: sem a descrição, a interpretação marca os três bronzes na máquina.

  **Tentativa de correção, não aprovada e não publicada.**
  - `servicesSemanticCatalog` passa à interpretação a descrição resumida de cada serviço (até 300 caracteres).
  - Uma regra nova manda marcar todos os serviços cuja descrição tem a característica pedida, e nunca os que a contradizem.
  - Teste novo; serviços 77/77; contato automático 37/37; `validate_noria_release` com 1137 aprovados e 0 falhas; anti-hardcode OK.
  - Gemini real, três rodadas: (1) com só a descrição, ainda marcou o Clássico; (2) e (3), com a regra explícita, excluíram o Clássico mas marcaram **só o Comfort**, deixando o Premium de fora.
  - A resposta segue incompleta, então nada foi publicado. O trabalho está no stash `wip(core): descrição do catálogo na interpretação de serviços` (`git stash list`), fora do `dev`.

  **Falta decidir:** como responder quando a cliente pede por característica:
  - a EXT agrupa os serviços pela característica, a partir de dado cadastrado no tenant;
  - ou a IA pergunta qual serviço, listando as opções.
