# Publicação pendente: correções de erros da IA (21/12/2026)

Estado: **preparada, não executada**. Publicar workflows e redeployar o ingresso exigem autorização explícita do responsável.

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
