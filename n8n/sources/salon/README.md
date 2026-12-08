# Motor de salão

Motor de agendamento por pedido: a IA conversa, registra o pedido de horário e a equipe aprova pelo painel. Nasceu no I&C Salon (decisão de 12/11/2026) e evolui separado do motor compartilhado (`n8n/sources/noria_core.js`).

## Tenants

Cada tenant tem um perfil em [`tenant_profiles.cjs`](tenant_profiles.cjs) e um workflow próprio no n8n. O build grava o perfil dentro do workflow do tenant.

| Perfil | Tenant | Instância | Workflow | Dados e propostas |
|---|---|---|---|---|
| `ic_salon` | I&C Salon | `ic_saloon` | `yxdKP0PeskDMUFSo` | [`clients/ic_saloon/`](../../../clients/ic_saloon/) |
| `rharo` | Rharo | `testes` | `dH6kDxJtiAIKjK0r` | [`clients/rharo/`](../../../clients/rharo/) |
| `arte_bronze` | Arte Bronze | `testes_arte_bronze` | `s8PSiFqzw3mMfrjG` | [`clients/arte_bronze/`](../../../clients/arte_bronze/) |

O código é o mesmo para todos. Prompt, catálogo, preços, horários e mensagens vêm do Supabase de cada tenant. O perfil guarda só a identidade e o tratamento (`addressing: 'feminine'` na Arte Bronze).

A cada turno, o adaptador confere se tenant, slug e instância da mensagem são os do perfil embutido. Se não forem, o turno para com `TENANT_ENGINE_PROFILE_INVALID`.

## Arquivos

| Arquivo | Papel |
|---|---|
| `salon_engine.js` | Motor conversacional (Gemini, agenda, pedidos, envio) |
| `conversation_adapter.cjs` | Adaptador: identidade do tenant, revisor, auditor de preço e reescrita; `wrapSalonEngine` monta o código do nó |
| `price_guard.cjs` | Guarda de preço: só aceita o valor do catálogo junto do nome do serviço |
| `tenant_profiles.cjs` | Perfis dos tenants deste motor |
| `conversation_route.cjs` | Ramo de cada perfil no nó "CORE \| Motor conversacional único" do roteador |
| `build_conversation_adapter.cjs` | Gera um subworkflow avulso a partir de um export (uso manual) |

O relé de preço do I&C Salon (`clients/ic_saloon/price_relay.cjs`) é só desse tenant e continua na pasta dele.

## Build, testes e publicação

- Gere os workflows com `node scripts/build_noria_workflows.cjs`. O build gera os três workflows e o ramo do roteador.
- Os testes ficam ao lado (`*.test.cjs`) e em `scripts/test_salon_*.cjs`. Todos rodam no release (`scripts/lib/release_tests.cjs`).
- Uma mudança aqui muda os três workflows. Publique os três juntos e rode os cenários do simulador de cada tenant afetado.
