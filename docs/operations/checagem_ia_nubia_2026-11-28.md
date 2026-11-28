# Checagem da IA e revisão da EXT da Núbia (28/11/2026)

Período conferido: de 27/11 11:04 a 28/11 04:55 (Brasília), só leitura no Supabase de produção. Nada foi publicado no n8n nem aplicado no banco.

## Panorama

- Núbia: 195 mensagens recebidas, 32 respostas normais da IA, nenhuma falha de entrega ou de catálogo.
- JOYERÍA e noria: um envio cada, sem erro.
- Fila de turnos: nenhuma conversa nova em revisão desde a última checagem.
- Núbia: 5 respostas reprovadas pela auditoria, todas trocadas pela contingência com encaminhamento à equipe. Nenhuma informação errada chegou à cliente.

## Reprovações

| Horário (Brasília) | Mensagem | Falha | Avaliação |
| --- | --- | --- | --- |
| 27/11 12:45 | "Quando posso agendar meu bronze ??" | `AUDIT_UNSUPPORTED_ASSERTION:handoff` | Indevida (corrigida) |
| 27/11 13:48 | Robô de outra empresa pedindo CPF | `UNSUPPORTED_ASSERTION:service/handoff` | Contato automático não reconhecido (limitação mantida) |
| 27/11 14:06 | "Esse de $99 ainda tem?" (post do Instagram) | `AUDIT_AMOUNT_NOT_AUTHORIZED` | Correta: não há dado da promoção |
| 27/11 20:34 | "esse jato no bojo é como?" | `AUDIT_UNSUPPORTED_ASSERTION:handoff` | Correta, mas a causa está no dado (corrigida na EXT, depende de configuração) |
| 28/11 00:43 | "Também moro na avenida itagui nova Angra" | `AUDIT_ASSERTION_NOT_GROUNDED:service` | Correta: "fica pertinho" não tem fonte |

## Causas e correções no `dev`

1. **Promessa de atendimento com handoff executado (CORE).** O auditor rotulou "nossa equipe vai verificar os horários" como `support: fact` (`schedulable_by`), e a categoria `handoff` só aceita `handoff_execution`. Agora, quando o handoff foi executado no turno, a afirmação `handoff` (não negativa) é tratada como sustentada pela execução. Valores e horários do texto continuam conferidos. Sem handoff executado, a reprovação continua.
2. **Agendamento de serviço da equipe citado só com interesse (EXT).** A EXT só encaminhava com serviço `selected` ou `booking_target`. Com intenção de agendar e interesse (`interested`) apenas em serviços agendados pela equipe (Bronze a Jato, Bronze de Sol, Jato no Bojo, combos), ela pedia "qual serviço?", e a redação acabava prometendo a equipe sem encaminhar. Agora encaminha com o motivo da política do serviço (`BOOKING_MODE_HUMAN` ou `NO_SCHEDULE_RESOURCE`). Com um serviço agendável pela IA no meio, continua pedindo a escolha.
3. **Bloco que promete a equipe (EXT + dado).** O bloco aprovado `bronze_jato_bojo` diz "Nossa equipe te explica todos os detalhes desse cuidado e organiza o agendamento", mas apresentá-lo não encaminhava a conversa. A EXT agora aceita `approved_messages.blocks.<chave>.team_follow_up = true`: se o bloco marcado for autorizado no turno, a conversa vai para a equipe (`APPROVED_BLOCK_TEAM_FOLLOW_UP`). O texto do bloco nunca é interpretado. A marcação do bloco do Jato no Bojo está em `clients/clinica_nubia_oficial/09_proposta_bojo_team_follow_up.sql`, **não aplicada**.

Testes: `scripts/test_noria_services_pipeline.cjs` e `scripts/test_nubia_extension_v2.cjs` (3 casos novos, falhando antes da correção). Suíte de release `node scripts/validate_noria_release.cjs` com 822/822 e auditoria anti-hardcode aprovada. Não houve validação com o Gemini real.

## Robô do CPF (sem correção)

O robô mandou um modelo (`[placeholder]`), a IA cumprimentou, e em seguida veio o pedido de CPF, sem o nome da empresa. O CORE só silencia um contato automático quando o nome da outra empresa aparece no texto. É a salvaguarda contra calar uma cliente real, por isso não foi afrouxada. O custo foi uma resposta ao robô e um encaminhamento indevido; a mensagem seguinte (`[list]`) já caiu na trava humana. Mudar isso é decisão do responsável.

## Outros pontos da EXT e dos dados de bronze

| Ponto | Efeito | Tipo |
| --- | --- | --- |
| Jato no Bojo e os combos Potência não têm grupo em `service_guidance` | Sem duração e sem bloco de preparo; "como é o preparo do jato no bojo?" cai em `NO_GUIDANCE_BLOCK_FOR_SERVICES` | Dado |
| Grupo `solar` tem `before`, mas não tem `before_message` | Preparo do Bronze de Sol sem bloco; só "o que levar" (`solar_itens`) responde | Dado |
| `solar_itens` diverge de `solar.bring` (canga, toalha escura, óculos e fone na orientação; toalhas, água e biquíni no bloco) | A cliente recebe o bloco; a orientação interna diverge | Dado |
| `machine.stay_minutes` não tem `bronze_comfort` | Sem tempo de permanência para o Comfort (o bloco também não informa) | Dado |
| `bronze_jato_bojo` sem recurso de agenda nem grupo | Agendamento sempre pela equipe (`NO_SCHEDULE_RESOURCE`), coerente com o bloco | Esperado |

Esses pontos são de configuração do tenant e ficam para o responsável decidir.

## Publicação e rollback

Publicado em 28/11 às 08:14 UTC (05:14 em Brasília), com autorização do responsável, por `scripts/publish_exports_by_id.cjs apply --only=... --expect=...`, a partir do `dev` em `6f566d9c`. Cada workflow foi conferido depois da ativação.

| Workflow | Versão anterior | Versão publicada |
| --- | --- | --- |
| Motor `mlKNPv862H2g3Gap` | `3ed7e10e` | `c452ad23` |
| Núbia v2 `6jSiEH2ugboYSack` | `7f410df9` | `878bba13` |

Backups e recibos em `.local/deploy_backups/2026-11-28T08-14-09-780Z/`.

Revisão depois da publicação, com dois ajustes no CORE, publicados às 08:21 UTC (Motor `c452ad23` → `4f464f16`, backups em `.local/deploy_backups/2026-11-28T08-21-42-650Z/`), commits `44fa375e` e `6fb3ed98`, release 822/822:

- A promoção da promessa de equipe vale só para os rótulos `fact`, `block` e `none`. Com rótulo de agenda, recibo, pagamento ou dado da cliente, a frase pode trazer outro conteúdo ("a equipe confirma sua vaga às 10:00") e segue reprovada.
- A promessa promovida mantém os horários e valores do fato ou bloco citado. Fora do expediente, "a equipe continua amanhã a partir das 08:00", citando o horário de funcionamento, era reprovada por horário sem autoridade.

**Proposta 09 aplicada** em 28/11, depois da publicação, com autorização do responsável. Antes: uma linha, sem a chave, md5 das configurações `c9a8d16f4020a4c5892b4e5586d5d7cd`. Depois: `team_follow_up = true` no bloco `bronze_jato_bojo`. Sem a chave, o md5 volta ao original, ou seja, nada mais mudou (revisão dos textos continua `nb-texts-v2`). Rollback: `09_proposta_bojo_team_follow_up_rollback.sql`.

Efeito esperado da proposta 09: depois de receber o bloco do Jato no Bojo, a conversa fica com a equipe, e as próximas mensagens da cliente caem na trava humana até a equipe devolver a conversa à IA. Para reverter, reenvie o JSON de cada workflow por `PUT /workflows/<id>` e ative. Até o registro não houve tráfego: os primeiros turnos reais precisam ser conferidos.

- A EXT nova é compatível com a configuração atual: sem `team_follow_up`, nada muda nos blocos.
- Depois da publicação, a proposta 09 pode ser aplicada para o Jato no Bojo. A ordem importa pouco: com a EXT antiga, a chave é ignorada.
- Rollback do código: reverter os commits deste incremento e republicar. Rollback do dado: `09_proposta_bojo_team_follow_up_rollback.sql`.
