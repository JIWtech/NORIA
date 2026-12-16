# Motor e Roteador alinhados ao `dev` (16/12/2026)

Autorizado pelo João. Código montado do `dev` em `f6432af`. Horários em UTC.

## O que foi ao ar

| Item | Antes | Depois | Conteúdo |
| --- | --- | --- | --- |
| Motor `mlKNPv862H2g3Gap` (18h22) | `6160a097` | `9ea831f8` | Funções reorganizadas e suporte a `business_hours.extra_hours`, que nenhum tenant usa |
| Supabase `appointment_messages` | não existia | versão `20261216182629` | Tabela `appointment_message_jobs` e nove funções, só para `service_role` |
| Roteador `3N5oN6sxtir9lFrA` (18h26) | `a817b221` | `92c95dc9` | Nó "Processar Mensagens de Agendamento", ligado ao gatilho de 1 minuto, e carimbo de revisão |

Lembrete e pós-atendimento continuam desligados: nenhum tenant tem `settings.appointment_messages`. Nenhuma mensagem sai até alguém ligar.

O SQL aplicado é o de `supabase/migrations_pending_review/20261205150000_appointment_messages.sql`, sem `begin`/`commit`. O arquivo continua nessa pasta porque os testes e o código do nó citam esse caminho.

## Verificação

- Regressão completa num clone limpo: 1.380 testes passaram e 2 falharam (ver limitações). Simulador: 69 de 69. Mensagens de agendamento: 42 de 42.
- Uma conversa da Núbia simulada com o Gemini real, antes de publicar o Motor.
- Depois: `magia_claim_appointment_messages` respondeu 200 a cada minuto (18h27 a 18h30), com a fila vazia. Nenhum erro novo no n8n até 18h30.
- Quatro respostas reais da Núbia saíram com as versões novas, todas com `delivery_status = sent`.

## Limitações

- Os dois testes que falharam na regressão daquele dia (`test_release_test_inventory.cjs` e `test_build_noria_workflows.cjs`) foram corrigidos depois: 1.404 passaram, nenhum falhou e 11 foram pulados. O `publicar CÓDIGO` do vigia não está mais bloqueado por eles.
- Salon e Rharo não foram publicados e continuam em versões anteriores do `dev`.

## Rollback

Os scripts só agem se o que está no ar for exatamente o que foi publicado aqui. Primeiro o Roteador, depois o banco: sem as funções, o nó falha a cada minuto.

1. Roteador: `node --env-file=C:/Noria_Plataform/.env publicar_roteador.cjs rollback no_ar_antes.json montado_do_dev.json`, dentro de `C:/Noria_Plataform/.local/publicacao_roteador_2026-12-16`.
2. Banco: `supabase/migrations_pending_review/20261205150000_appointment_messages_rollback.sql`.
3. Motor, independente dos outros: `node scripts/publicar_nos_montados.cjs rollback <pasta>/plano.json <pasta>`, com a pasta `C:/Noria_Plataform/.local/publicacao_motor_2026-12-16`.

Backups completos: `.local/deploy_backups/2026-12-16T18-21-55-716Z` (Motor) e `.local/deploy_backups/2026-12-16T18-26-22-874Z` (Roteador).
