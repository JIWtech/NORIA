# Histórico de migrações: produção × projeto

Conferido em 24/12/2026, só com leitura, comparando o SQL gravado em `supabase_migrations.schema_migrations` (75 registros) com os arquivos daqui. A comparação ignora comentários, espaços, `;` e `begin`/`commit`.

**Regra:** o arquivo aplicado fica nesta pasta como `<versão da produção>_<nome registrado>.sql`. O que ainda não foi aplicado, e todo rollback, fica em [`migrations_pending_review`](../migrations_pending_review/README.md). Ao aplicar uma proposta, mova o arquivo para cá com a versão que a produção registrou.

**Depois da conferência:** `20261225050946_conversation_latest_events_light_indice`, aplicada em 25/12/2026 (lista de conversas do painel pelo índice). Desfazer: rodar de novo `20261119143447`.

## Situação

- **51 registros** têm aqui um arquivo com o mesmo conteúdo. Em 24/12, 24 deles foram renomeados para a versão da produção (11 estavam na pasta de pendentes). Saíram duas cópias idênticas: `023_kanban_column_order_rpc` (igual a `20261024143901`) e `029_self_service_tenant_onboarding` (igual a `20261024143855`).
- **5 registros** têm arquivo com o mesmo nome e conteúdo diferente. Vale o que está na produção:
  - `20261019194025 turn_queue_lifecycle_v1` e `20261019221956 sales_assignment_preserves_human_stage` (arquivos em `migrations_pending_review`)
  - `20261109163222 genesis_preserve_sales_stage_on_conversation_close`
  - `20261122001226 turn_control_engine_origin`
  - `20261216173452 turn_suppression_status_performance` (arquivo local `20261203190000`)
- **19 registros** existem só na produção:
  - `008 tenant_members_auth_rls`, `009 backend_hardening`
  - `20261007184352`, `20261008010656`, `20261008151054`
  - `20261010005506`, `20261010005543`, `20261010005623`, `20261010005651` (segurança)
  - `20261010055339`, `20261010055851` (Royal), `20261010181910`, `20261014195225` (Gênesis)
  - `20261015042649`, `20261015042814`
  - `20261111183241 sales_followup_resume_after_deferral`
  - `20261119142923 conversation_latest_events_light` (substituída minutos depois por `20261119143447`)
  - `20261217164220` e `20261217170936 dashboard_qualified_*`
- **Arquivos daqui sem registro na produção:** `008_auth_multi_tenant_policies`, `009_team_agents`, `013_security_schema_alignment`, `014` a `028`, `20261017010000` e `20261208120000_finance_module`. Vários foram aplicados à mão, sem registro. Não reaplique sem conferir o objeto no banco.

## Como trazer os que só existem na produção

O comando oficial grava aqui o SQL de todos os registros, com os mesmos nomes usados nesta pasta. Ele só lê o banco e pede a senha dele a quem roda:

```powershell
npx supabase migration fetch --linked
```

Depois, revise com `git diff` antes de commitar. Não use `supabase db push` neste projeto: ele tentaria reaplicar os arquivos sem registro.
