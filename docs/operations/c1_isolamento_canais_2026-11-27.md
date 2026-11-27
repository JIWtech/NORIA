# C1: isolamento dos canais de WhatsApp (27/11/2026)

**Situação:** correção preparada e testada localmente. **Nada foi aplicado no Supabase nem publicado no n8n.**

## Problema

Um usuário com papel `owner`, `admin` ou `operator` podia gravar em `channels` pela API:

- o nome da instância de outro tenant, bloqueando as mensagens dele (`NORIA_CHANNEL_AMBIGUOUS`);
- canais até a tabela passar de 200 linhas, bloqueando a entrada de todos (`NORIA_CHANNEL_RESOLUTION_UNAVAILABLE`).

O cadastro público estava aberto, e qualquer conta nova virava `owner` pelo onboarding.

## Situação em produção (27/11, somente leitura)

- Cadastro público fechado pelo responsável e conferido em `/auth/v1/settings` (`disable_signup=true`).
- 8 empresas; 5 têm um dono vinculado e 3 (`clinica_nubia`, `universo_prata`, `royal_4x4`) não têm membro.
- 5 contas sem empresa; estas ainda podem usar o onboarding até a migração.
- Nenhuma instância repetida entre canais e nenhuma escrita em canais, cadastro ou onboarding nos logs das últimas 24 h.
- Os 7 canais WhatsApp têm identificador; o `service_role` lê `channels` e `tenants`; não há privilégio por coluna nem herdado que contorne a revogação.
- `publish_exports_by_id.cjs check` (sem publicar): no roteador, muda apenas o nó "Normalizar Entrada WhatsApp".

## O que muda

| Arquivo | Mudança |
| --- | --- |
| `supabase/migrations_pending_review/20261127150000_channel_instance_isolation.sql` | `anon` e `authenticated` deixam de criar e alterar canais; instância única entre tenants (gatilho); RPC `magia_resolve_whatsapp_channel` só para `service_role`; onboarding deixa de ser executável por `authenticated`. |
| `n8n/sources/whatsapp_normalize_entry.js` | A entrada consulta a RPC só com a instância recebida; saiu o teto global de 201 canais. |

## Testes

- `node --test scripts/test_channel_instance_isolation_database.cjs scripts/test_whatsapp_normalize_entry.cjs`: falharam antes da correção e passam depois (Postgres local, PGlite).
- `node scripts/validate_noria_release.cjs`: 819 de 819, já com os testes da entrada e do isolamento de canais incluídos na suíte.
- `npm test` em `app/`: 1025 de 1025.
- `node scripts/audit_anti_hardcode.cjs`: sem ocorrências.
- `scripts/test_genesis_fixes.cjs` falha com `referenceRoleOf is not defined`: o teste extrai uma função da Gênesis sem essa dependência, antes de chegar à parte do normalizador.

O teste local usa um esquema reduzido. A migração não foi ensaiada contra uma cópia do banco de produção.

## Ordem de aplicação (cada passo exige autorização)

1. Aplicar a migração. Ela aborta, sem alterar nada, se já houver instância repetida.
2. Conferir a RPC para uma instância conhecida, com `service_role`.
3. Publicar o roteador `3N5oN6sxtir9lFrA` (`scripts/publish_exports_by_id.cjs check` antes de `apply`).
4. Conferir uma mensagem real e os erros do n8n.

**Não publique o roteador antes da migração:** sem a RPC, toda mensagem recebida falha.

## Rollback

1. Republicar o roteador anterior (backup gerado pelo publicador).
2. Executar `20261127150000_channel_instance_isolation.rollback.sql`. Isso reabre a falha.

## Fora desta correção

- Instância desconhecida ainda cai no tenant padrão (M4 da auditoria).
- `authenticated` ainda pode apagar canais do próprio tenant, e as políticas paralelas `channels_*` continuam (sem efeito para criar ou alterar sem o privilégio).
- Para mover uma instância de um tenant para outro, retire primeiro o identificador do canal antigo; senão a gravação falha com `CHANNEL_INSTANCE_TAKEN`.
- Empresas novas passam a ser criadas pela operação. O `TenantOnboardingWizard`, que não é usado em nenhuma tela, deixa de funcionar.
