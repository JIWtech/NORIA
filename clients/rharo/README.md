# Rharo

O tenant **Rharo** (`tenant_slug`: `rharo`, `tenant_id`: `b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3`, instância `testes`, workflow n8n `dH6kDxJtiAIKjK0r`) roda no motor de salão, o mesmo do I&C Salon e da Arte Bronze ([`n8n/sources/salon/salon_engine.js`](../../n8n/sources/salon/salon_engine.js) e [`n8n/sources/salon/conversation_adapter.cjs`](../../n8n/sources/salon/conversation_adapter.cjs)), parametrizado pelo perfil `rharo` em [`n8n/sources/salon/tenant_profiles.cjs`](../../n8n/sources/salon/tenant_profiles.cjs). Veja o [README do motor](../../n8n/sources/salon/README.md).

## Onboarding e operação

- [`01_onboarding.sql`](01_onboarding.sql): cria o tenant como clone da configuração do I&C Salon (endereço, equipe Rômulo, Geovanna e Beatriz, catálogo de 21 serviços, Kanban, canal `testes`, origem de ingress). Já aplicado em 02/12/2026; fica como registro e não recria o Rharo de hoje. Se servir de modelo para outro salão, troque o horário: ele copia o do I&C Salon, e o motor usa a coluna `business_hours` antes de `settings.business_hours`.
- [`02_ativar.sql`](02_ativar.sql): liga a IA e a origem de ingress. Já aplicado em 02/12/2026.
- [`02_desligar.sql`](02_desligar.sql): desliga a IA e a origem de ingress sem apagar dados. Use em incidente; para religar, rode `02_ativar.sql`.
- [`04_proposta_horario_e_texto_fechado.sql`](04_proposta_horario_e_texto_fechado.sql): proposta de 24/12/2026, **não aplicada**. Iguala a coluna `business_hours` ao horário certo e corrige o texto de horário fechado. [Rollback](04_proposta_horario_e_texto_fechado_rollback.sql).

## Prompt no ar

[`prompts/system_prompt_v27.txt`](prompts/system_prompt_v27.txt) é a cópia do prompt da produção em 24/12/2026 (MD5 `324101cd8b6c9367c2246e3239f06011`). As revisões v23 a v27 foram aplicadas sem arquivo no Git. A proposta `03` (v21) não está no ar: não a aplique sobre a v27. A versão enxuta [`prompts/system_prompt_v28.txt`](prompts/system_prompt_v28.txt) está testada e **não aplicada**: `node scripts/prompt_sql.cjs rharo` monta o SQL e `--desfazer` monta a volta.

## Simulador

Os cenários de conversa do Rharo ficam em [`clients/rharo/simulador/cenarios.json`](simulador/cenarios.json).

- Modo seco (sem chamar o Gemini):
  `SIM_SECO=1 node scripts/simulador/simular_tenant.cjs --tenant rharo --sem-atualizar`
- Simulação completa (atualiza a cópia local e usa o Gemini dentro dos tetos padrão):
  `node scripts/simulador/simular_tenant.cjs --tenant rharo`
