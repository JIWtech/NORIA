# I&C Salon: revisor, aba de agendamentos e varredura de todos os tenants — 03/12/2026

Horários em Brasília. As consultas de produção (Supabase, logs e n8n) foram só de leitura. Nenhuma mensagem foi reenviada, nenhuma fila foi liberada e nenhuma configuração ou função do banco foi alterada. A única escrita em produção foi a publicação do workflow do I&C Salon, autorizada pelo responsável (ver [Publicação do I&C Salon](#publicação-do-ic-salon-14h48)).

## O que foi feito

| Commit | Mudança | Situação |
| --- | --- | --- |
| `1e8b936` | `clients/ic_saloon/conversation_adapter.cjs`: as revisões do turno somam no máximo 40 s, contados do início do nó | Em `dev` (origin). **I&C Salon (`yxdKP0PeskDMUFSo`) publicado às 14h48.** Rharo (`dH6kDxJtiAIKjK0r`) ainda não publicado |
| `37f0647` | Aba Agendamentos: tenant sem agenda configurada volta a ter o formulário manual (título, início e fim) | **No ar desde 14h31.** O projeto `noria` da Vercel publica em produção a partir da `dev`; o push gerou o deploy `dpl_EaTKFFcerEHB5tQZK5JRWkA3A9eX` |

### Revisor do I&C Salon e do Rharo

- **Sintoma:** 30 mensagens de "A IA não conseguiu continuar" no I&C Salon em 48 h (a última às 13h43) e 2 no Rharo. Todas com `GEMINI_NETWORK_OR_TIMEOUT`.
- **Causa comprovada:** o revisor usa `review_model = gemini-flash-latest`, só configurado em `ic_salon` e `rharo`. Esse modelo raciocina sem limite e, de dia, leva de 15 a 25 s ou mais; no simulador noturno levava de 6 a 12 s. As falhas caem exatamente 25 s depois da primeira reserva `ic_salon_extra:*` em `gemini_tenant_budget_reservations`. A NORIA, sem revisor, responde em cerca de 1 s.
- **Por que a correção anterior não bastava:** o commit `1ef48a0` deu 55 s por revisão e 120 s por turno. O nó de código do n8n é encerrado aos 60 s: execução `701346` às 12h13, "Task execution timed out after 60 seconds". Encerrado assim, o turno não grava evento de erro e só é retomado quando a concessão de 180 s vence.
- **Correção (`1e8b936`):** um prazo único de 40 s para todas as revisões do turno, medido do início do nó. Sobra margem para auditoria de preço, envio e gravação antes dos 60 s. Coberto pelos testes do adaptador para os dois perfis, I&C Salon e Rharo.
- **Limitação:** a correção evita o turno morto e o erro técnico, mas não deixa o revisor mais rápido. A causa da lentidão é o raciocínio ilimitado do `gemini-flash-latest`. A decisão de limitar o `thinkingLevel` ou fixar uma versão do modelo cabe ao responsável pelo salão.

### Aba Agendamentos

- **Sintoma:** o I&C Salon via "Agenda não configurada. Configure a agenda antes de criar uma reserva." e não conseguia criar agendamentos.
- **Causa:** a regressão veio do commit `890af06`. O formulário passou a exigir `tenant_settings.settings.appointment_scheduling.enabled`, e só o NB Bronze (`clinica_nubia_oficial`) tem a agenda ativa.
- **Correção (`37f0647`):** o formulário manual (título, início e fim) voltou, gravando direto em `appointments`. O banco já permitia isso: `magia_appointment_capacity_guard` não bloqueia tenant sem agenda ativa. O NB Bronze continua com o fluxo de unidade, serviço e horários livres.

## Varredura de todos os tenants (últimas 48 h)

Ativos nos últimos 7 dias: `clinica_nubia_oficial`, `ic_salon`, `joyeria`, `noria` e `rharo`. Sem movimento recente: `wesley_automoveis` (desde 04/11), `royal_4x4`, `universo_prata` e `clinica_nubia`.

| Tenant | Erros técnicos enviados | Causa | Situação |
| --- | --- | --- | --- |
| `ic_salon` | 30 | Revisor acima do tempo | Corrigido em `dev`, falta publicar |
| `rharo` | 2 | Mesmo revisor | Corrigido em `dev`, falta publicar |
| `clinica_nubia_oficial` | 5 | HTTP 500 em `magia_turn_suppression_status` (tempo-limite do banco) | Todos refeitos e respondidos em até 10 min. Ver achado abaixo |
| `noria` | 0 | — | — |
| `joyeria` | 0 | — | — |

As 22 transferências "atendimento_humano" do NB Bronze são decisão de negócio da IA, não erro. As 17 `SERVICES_AUDIT_REJECTED` e a `SERVICES_DECISION_REFUSED` tiveram mensagem enviada ao cliente.

### Execuções com erro no n8n (48 h, todos os workflows)

| Execução | Horário | Workflow | Erro | Leitura |
| --- | --- | --- | --- | --- |
| `701346` / `701343` | 03/12 12h13 | I&C Salon / roteador | Nó encerrado aos 60 s | Revisor; corrigido em `1e8b936` |
| `702327` | 03/12 14h29 | Roteador, "Ler Fila WhatsApp" | `timeout of 10000ms exceeded` | Leitura isolada da fila. Nenhuma fila ficou parada; a varredura seguinte processa |
| `695641` / `695639` | 02/12 15h37 | EXT NB Bronze / roteador | `Task request timed out` | O n8n não liberou executor para o nó. Infraestrutura, sem relação com as mudanças |

### Achado novo: consulta de supressão percorre os eventos de todos os tenants

- `magia_turn_suppression_status` roda em todo turno de todos os tenants, com média de 648 ms e máximo de 7,4 s em 14.392 chamadas. O banco cancelou 3 chamadas por tempo-limite (02/12 às 18h, 03/12 às 08h53 duas vezes); são os 500 do NB Bronze.
- **Causa confirmada pelo plano de execução:** a função chama `magia_turn_control_evidence`, que trava os eventos do turno com `join ... on c.id::text = m->>'event_id'`, sem filtro de tenant. A conversão `id::text` impede o índice, e o plano percorre os 52.705 eventos de **todos** os tenants (custo estimado 4.814). Com o filtro `tenant_id`, `channel_type` e `external_conversation_id`, o mesmo plano usa `channel_events_tenant_channel_conversation_idx` (custo 4,4). A subconsulta `not exists (... i.id::text = m->>'event_id' ...)` tem o mesmo padrão.
- **Hipótese não comprovada:** os picos de 7 a 8 s podem somar a varredura e a espera de bloqueio. A função faz `for update` na linha da fila e `for share` em eventos e configurações. O `EXPLAIN ANALYZE` não foi rodado em produção porque tomaria esses bloqueios.
- **Risco:** o custo cresce com o total de eventos de todos os tenants, não só do tenant que conversa. Um cliente com muito volume deixa os demais mais lentos.
- **Proposta (não aplicada):** migração que acrescenta o filtro de tenant e conversa nas duas comparações por `id::text`. As linhas já são validadas antes por tenant e conversa, então o resultado não muda. Mudar função de produção exige autorização.

### Clientes que precisam da equipe (I&C Salon)

- **Italo:** sem resposta desde 10h38. Recebeu só o aviso técnico; o turno está em revisão.
- **Rayana:** escreveu às 13h57, depois da resposta manual das 13h55. São 4 mensagens pendentes.
- **Anassara:** a equipe respondeu às 13h51, mas restam 2 mensagens pendentes na fila em revisão.

Os registros em revisão do NB Bronze (6) e do Gênesis (102) são de outubro e novembro, anteriores a este incidente.

## Testes

- `node --test clients/ic_saloon/*.test.cjs`: 91 passam. `price_relay_queue.test.cjs` falha por ambiente: carrega `@electric-sql/pglite` de uma pasta temporária fixa que não existe nesta máquina.
- `npm test` em `app/`: 1094 passam, 0 falham.
- `test_build_noria_workflows.cjs`, `test_noria_engine_subworkflow.cjs` e `test_export_fixes_salon_nubia.cjs` dependem dos exports locais, que estão no `.gitignore` e ausentes nesta máquina. Com os exports baixados do n8n, o primeiro acusa uma divergência anterior: `binaryMode: 'separate'` existe no workflow do salão e não no do Rharo. A comparação do build com a versão ativa do salão mostra só o perfil do tenant, o prazo de 40 s e metadados.
- A tela de agendamentos não foi conferida visualmente: o preview exige login.

## Publicação do I&C Salon (14h48)

Autorizada pelo responsável só para o I&C Salon. Rharo e a migração do banco ficaram de fora.

- **Build:** `scripts/build_noria_workflows.cjs` a partir de `677842b`, com `NORIA_BUILD_OUT_DIR` numa pasta de trabalho que recebeu os exports baixados do n8n. Os exports do repositório estão ausentes nesta máquina.
- **Conferência antes de publicar:**
  - Conexões, settings e os 2 nós iguais à versão no ar; só muda o jsCode de "CORE | Motor conversacional".
  - O código novo compila.
  - A versão no ar era a mesma do backup, sem rascunho pendente.
- **O que entrou além do prazo de 40 s:** a refatoração por perfil de tenant (`aa4e106`), que ainda não rodava em produção, nem no Rharo. Ela troca os valores fixos (tenant, slug, `ic_saloon`, rótulo "I&C SALON", prefixo `ic_salon_extra:`) pelos mesmos valores lidos de `SALON_TENANT_PROFILE`. Também mudaram os metadados do build (`core_revision` de 01/12), que só vão para a auditoria. O restante do código é idêntico.
- **Versões:** `2f94ee7f-ab06-4333-8fc0-52a9430b26f9` → `bafb38a4-d724-4b5d-a3ce-63582ab7b1d7`. Depois do PUT, a versão foi ativada e o código ativo conferido por hash (`eb8b7796cd0f` → `6eb46cf5201c`). Esta é a versão esperada para a próxima publicação (`--expect=yxdKP0PeskDMUFSo:bafb38a4`).
- **Rollback:** reativar `2f94ee7f-ab06-4333-8fc0-52a9430b26f9` no histórico do n8n.

## Próximas publicações e rollback

- **Rharo (exige autorização):** gerar com `scripts/build_noria_workflows.cjs` e publicar `dH6kDxJtiAIKjK0r`. Depois, conferir em `gemini_tenant_budget_reservations` e em `channel_events` se o `technical_error` parou.
- **Rollback dos workflows:** reativar no histórico do n8n a versão ativa anterior à publicação.
- **Rollback do código:** `git revert 1e8b936` (revisor) e `git revert 37f0647` (agenda). Nenhum dos dois toca schema ou dados. Atenção: um push na `dev` publica o painel em produção na Vercel. Para a agenda, o rollback mais rápido é promover de novo, na Vercel, o deploy anterior a `37f0647`.
