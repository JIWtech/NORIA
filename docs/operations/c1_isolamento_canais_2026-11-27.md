# C1: isolamento dos canais de WhatsApp (27/11/2026)

**Situação:** migração `20261127145455_channel_instance_isolation` **aplicada em produção em 27/11 às 14:54 UTC**, com autorização do responsável. **Roteador publicado em 27/11 às 14:56 UTC**, com autorização do responsável (`3N5oN6sxtir9lFrA`, versão `c97f7a28` → `d284f9fa`; só o nó "Normalizar Entrada WhatsApp"). Backup para rollback: `.local/deploy_backups/2026-11-27T14-56-40-909Z/`.

Antes de publicar, a RPC foi chamada pela API com `service_role`: os 7 canais devolveram uma linha do próprio tenant, ativa, e a instância inexistente devolveu lista vazia. Mensagem real de teste no número da NORIA: recebida às 14:57:45 UTC pela RPC nova (HTTP 200), resposta da IA às 14:58:20 UTC, sem `ai_error` nem erro no n8n. Confirmada no celular pelo responsável. Os outros seis números não receberam teste real.

## Conferência após a aplicação

- `anon` e `authenticated` só leem `channels`; `service_role` continua gravando.
- A RPC de resolução é negada a `anon` e `authenticated` (pela API, com a chave anon: HTTP 401, código `42501`).
- Os 7 canais WhatsApp resolvem, cada um, para um único canal do próprio tenant; instância desconhecida devolve lista vazia.
- Onboarding não executável por `authenticated`; gatilho `channels_guard_instance` ativo; 9 canais, sem alteração de dados.
- n8n sem erro de execução desde 22/11. Nos minutos seguintes não apareceu leitura de canais nos logs: **nenhuma mensagem real foi observada depois da migração**.
- Não foi tentada gravação em produção para testar o bloqueio.

## Problema

Um usuário com papel `owner`, `admin` ou `operator` podia gravar em `channels` pela API:

- o nome da instância de outro tenant, bloqueando as mensagens dele (`NORIA_CHANNEL_AMBIGUOUS`);
- canais até a tabela passar de 200 linhas, bloqueando a entrada de todos (`NORIA_CHANNEL_RESOLUTION_UNAVAILABLE`).

O cadastro público estava aberto, e qualquer conta nova virava `owner` pelo onboarding.

## Situação antes da migração (27/11, somente leitura)

- Cadastro público fechado pelo responsável e conferido em `/auth/v1/settings` (`disable_signup=true`).
- 8 empresas; 5 têm um dono vinculado e 3 (`clinica_nubia`, `universo_prata`, `royal_4x4`) não têm membro.
- 5 contas sem empresa; estas ainda podem usar o onboarding até a migração.
- Nenhuma instância repetida entre canais e nenhuma escrita em canais, cadastro ou onboarding nos logs das últimas 24 h.
- Os 7 canais WhatsApp têm identificador; o `service_role` lê `channels` e `tenants`; não há privilégio por coluna nem herdado que contorne a revogação.
- `publish_exports_by_id.cjs check` (sem publicar): no roteador, muda apenas o nó "Normalizar Entrada WhatsApp".

## O que muda

| Arquivo | Mudança |
| --- | --- |
| `supabase/migrations/20261127145455_channel_instance_isolation.sql` | `anon` e `authenticated` deixam de criar e alterar canais; instância única entre tenants (gatilho); RPC `magia_resolve_whatsapp_channel` só para `service_role`; onboarding deixa de ser executável por `authenticated`. |
| `n8n/sources/whatsapp_normalize_entry.js` | A entrada consulta a RPC só com a instância recebida; saiu o teto global de 201 canais. |

## Testes

- `node --test scripts/test_channel_instance_isolation_database.cjs scripts/test_whatsapp_normalize_entry.cjs`: falharam antes da correção e passam depois (Postgres local, PGlite).
- `node scripts/validate_noria_release.cjs`: 819 de 819, já com os testes da entrada e do isolamento de canais incluídos na suíte.
- `npm test` em `app/`: 1025 de 1025.
- `node scripts/audit_anti_hardcode.cjs`: sem ocorrências.
- `scripts/test_genesis_fixes.cjs` falha com `referenceRoleOf is not defined`: o teste extrai uma função da Gênesis sem essa dependência, antes de chegar à parte do normalizador.

O teste local usa um esquema reduzido. A migração não foi ensaiada contra uma cópia do banco de produção.

## Ordem de aplicação (cada passo exige autorização)

1. ~~Aplicar a migração.~~ Feito em 27/11.
2. ~~Conferir a RPC para as instâncias conhecidas.~~ Feito em 27/11, no banco e pela API.
3. ~~Publicar o roteador.~~ Feito em 27/11.
4. ~~Conferir uma mensagem real e os erros do n8n.~~ Feito em 27/11.

**Não publique o roteador antes da migração:** sem a RPC, toda mensagem recebida falha.

## Rollback

1. Republicar o roteador anterior (backup gerado pelo publicador).
2. Executar `supabase/migrations_pending_review/20261127145455_channel_instance_isolation.rollback.sql`. Isso reabre a falha.

## Fora desta correção

- Instância desconhecida ainda cai no tenant padrão (M4 da auditoria).
- `authenticated` ainda pode apagar canais do próprio tenant, e as políticas paralelas `channels_*` continuam (sem efeito para criar ou alterar sem o privilégio).
- Para mover uma instância de um tenant para outro, retire primeiro o identificador do canal antigo; senão a gravação falha com `CHANNEL_INSTANCE_TAKEN`.
- Empresas novas passam a ser criadas pela operação. O `TenantOnboardingWizard`, que não é usado em nenhuma tela, deixa de funcionar.
