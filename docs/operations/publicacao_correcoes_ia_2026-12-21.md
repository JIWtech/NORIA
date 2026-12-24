# Publicação pendente: correções de erros da IA (21/12/2026)

Estado (24/12/2026): **workflows do salão publicados em 21/12 às 10h49**; o redeploy do ingresso (seção 2) não foi conferido. Publicar workflows e redeployar o ingresso exigem autorização explícita do responsável.

## Pendente desde 24/12: chave do Gemini por cliente nos salões

A chave por cliente (`GEMINI_API_KEY_<CLIENTE>`, senão a `GEMINI_API_KEY` geral) foi ao ar em 18/12 às 22h03 sem passar pelo git. A publicação de 21/12, feita das fontes, a apagou dos três salões; o motor compartilhado e o roteador continuaram com ela. Em 24/12 ela entrou nas fontes, junto com outras duas mudanças que só existiam no ar: tratamento feminino no Rharo e `handoff_closed_hours_notice` na Arte Bronze. O teste `scripts/test_gemini_key_per_tenant.cjs` prende a regra.

- **Falta publicar:** só o nó `CORE | Motor conversacional` de Arte Bronze, I&C Salon e Rharo. O motor compartilhado e o roteador gerados pelo `dev` já são iguais aos do ar.
- **I&C Salon e Rharo** recebem também o código do `handoff_closed_hours_notice`, que sem o `false` na configuração não muda nada.
- **Variáveis:** a chave de cada cliente precisa existir no ambiente do serviço `n8n` (Easypanel, com Deploy), por exemplo `GEMINI_API_KEY_ARTE_BRONZE`, `GEMINI_API_KEY_IC_SALON` e `GEMINI_API_KEY_RHARO`. Sem ela, o cliente segue na geral, sem aviso. Conferido em 24/12 às 9h37, só pelos nomes: o contêiner do n8n, no ar desde 18/12 às 22h12, tem apenas a `GEMINI_API_KEY`, sem nenhuma chave por cliente.
- **Conferência (só leitura, feita em 24/12):**

```powershell
node scripts/publish_exports_by_id.cjs check --only=s8PSiFqzw3mMfrjG,yxdKP0PeskDMUFSo,dH6kDxJtiAIKjK0r --nodes="CORE | Motor conversacional" --expect=s8PSiFqzw3mMfrjG:d6c7d4f9-0602-41f8-bd8c-6185bf1891dc,yxdKP0PeskDMUFSo:223c8753-81d3-49e0-a7ec-0bba1b1bba6e,dH6kDxJtiAIKjK0r:f4154ed8-d632-4025-a6f4-60d23a8d2288
```

- **Publicação (só com autorização):** o mesmo comando com `apply`. **Rollback:** as versões do `--expect` acima, pelo histórico do n8n ou pelo backup que o `apply` grava em `.local/deploy_backups`.

O restante deste documento é o registro da publicação de 21/12.

## O que entra (commits locais no `dev`, nenhum publicado)

| Commit | O que muda | Onde vai ao ar |
|---|---|---|
| `b46dbf9` | Flyer enviado junto de uma transferência não carrega o handoff (erro A, `TURN_CONTROL_ORIGIN_REQUIRED`) | Motor do salão |
| `c5308cf` | Pedido de mudança de dia ou hora do pedido aberto é anotado no card (`notes`) e a equipe assume (B); a reescrita que pede o sobrenome só vale se pedir o sobrenome (C); ingresso trata `INGRESS_REPLAY_MISMATCH` como recusa definitiva e repete a atestação em falha passageira (D, E) | Motor do salão e serviço de ingresso |
| `11fd9ee` | Nome de uma palavra só pede o sobrenome no adaptador, sem laço de 9 a 18 chamadas (C) | Motor do salão |
| `63f3fd9` | `SIM_TRACE=1` no simulador | Só desenvolvimento |

Desde a última publicação (19/12 01:03 UTC) não há outros commits em `n8n/sources` nem no ingresso: só estes entram.

## 1. Workflows do salão (n8n)

Três workflows embutem o motor do salão. Só o nó `CORE | Motor conversacional` muda em cada um (conferido por `check`, sem escrita):

| Workflow | ID | Versão ativa hoje |
|---|---|---|
| Arte Bronze | `s8PSiFqzw3mMfrjG` | `f59b4be1-e3f9-49da-b64f-e33bc0ec8304` |
| I&C Salon | `yxdKP0PeskDMUFSo` | `b985de25-de7d-425d-8d61-69afe0d81e35` |
| Rharo | `dH6kDxJtiAIKjK0r` | `5140e240-0910-4a88-b123-8f90d40f1015` |

Atenção: I&C Salon e Rharo recebem as mesmas mudanças. Para eles, nome de uma palavra só passa a pedir o sobrenome em vez de seguir ao motor (que já recusava), e o pedido de mudança de horário passa a ser anotado no card.

Conferência (só leitura):

```powershell
node scripts/publish_exports_by_id.cjs check --only=s8PSiFqzw3mMfrjG,yxdKP0PeskDMUFSo,dH6kDxJtiAIKjK0r --nodes="CORE | Motor conversacional" --expect=s8PSiFqzw3mMfrjG:f59b4be1-e3f9-49da-b64f-e33bc0ec8304,yxdKP0PeskDMUFSo:b985de25-de7d-425d-8d61-69afe0d81e35,dH6kDxJtiAIKjK0r:5140e240-0910-4a88-b123-8f90d40f1015
```

Publicação (só com autorização): o mesmo comando com `apply` no lugar de `check`. O script faz backup de cada workflow em `.local/deploy_backups`, escreve só o `jsCode`, ativa e confere byte a byte.

## 2. Serviço de ingresso (Easypanel)

`scripts/turn_queue_operational_bridge.cjs` mudou (sha256 `c507f9c7d4a245340a9fb10b2c8e01d71f4467e4b2eee131b407278ebb04d464`). Cada serviço `noria-ingress-<tenant>` precisa ser redeployado com o arquivo novo. Não há migração de banco nesta entrega.

Depois do deploy, o log passa a mostrar `INGRESS_REJECTED code=INGRESS_REPLAY_MISMATCH instance=<x> event=<tipo> type=<tipo> from_me=<bool>` (sem conteúdo nem telefone), que diz qual corpo mudou.

## Validação feita

- Suíte completa de release: 1437 passam, 0 falham, 11 pulados.
- Gemini real (simulador, Arte Bronze, uma rodada por erro): A ok, B ok, C ok (3 chamadas, pede o sobrenome). D e E sem Gemini, cobertos por testes (7 novos).

## Verificação depois de publicar

1. Erros de IA: `select ai_error, count(*) from channel_events where created_at > now() - interval '1 hour' and ai_error is not null group by 1` (esperado: sem `TURN_CONTROL_ORIGIN_REQUIRED`, `APPOINTMENT_FULL_NAME_REQUIRED` nem `INGRESS_REPLAY_MISMATCH` repetido 10 vezes).
2. Uma conversa de teste com "Isabela, quero fazer a 360 na terça às 10h" deve responder pedindo o sobrenome.

## Rollback

- Workflows: `git revert 11fd9ee c5308cf b46dbf9`, `node scripts/build_noria_workflows.cjs`, e `apply` do `publish_exports_by_id.cjs` com `--expect` para as versões novas (os backups de cada workflow ficam em `.local/deploy_backups`).
- Ingresso: redeploy do arquivo anterior (`git show b46dbf9~1:scripts/turn_queue_operational_bridge.cjs`).

## Limitações

- A causa do corpo diferente no `INGRESS_REPLAY_MISMATCH` (D) e dos timeouts do banco (E) não está provada; o diagnóstico novo no log deve mostrar.
- Cards de Mariana e Carla (22/12) seguem com o horário antigo; a mudança que elas pediram não foi anotada, porque o ajuste não existia na hora.
