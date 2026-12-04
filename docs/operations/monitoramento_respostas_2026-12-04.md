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

**Limitação pendente, não corrigida.** Quando o envio é cancelado (a equipe assumiu, a conversa foi fechada ou houve supressão), `composition_error` e `rejected_candidates` não ficam gravados em nenhum lugar, porque só são salvos na mensagem de saída. Isso não afeta o cliente, mas impede o diagnóstico pelo banco.
