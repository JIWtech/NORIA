# Rharo

O tenant **Rharo** (`tenant_slug`: `rharo`, `tenant_id`: `b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3`, instância `testes`, workflow n8n `dH6kDxJtiAIKjK0r`) roda no motor de salão, o mesmo do I&C Salon e da Arte Bronze ([`n8n/sources/salon/salon_engine.js`](../../n8n/sources/salon/salon_engine.js) e [`n8n/sources/salon/conversation_adapter.cjs`](../../n8n/sources/salon/conversation_adapter.cjs)), parametrizado pelo perfil `rharo` em [`n8n/sources/salon/tenant_profiles.cjs`](../../n8n/sources/salon/tenant_profiles.cjs). Veja o [README do motor](../../n8n/sources/salon/README.md).

## Onboarding e operação

- [`01_onboarding.sql`](01_onboarding.sql): cria o tenant como clone da configuração do I&C Salon (endereço, equipe Rômulo, Geovanna e Beatriz, catálogo de 21 serviços, Kanban, canal `testes`, origem de ingress). Já aplicado em 02/12/2026; fica como registro e não recria o Rharo de hoje. Se servir de modelo para outro salão, troque o horário: ele copia o do I&C Salon, e o motor usa a coluna `business_hours` antes de `settings.business_hours`.
- [`02_ativar.sql`](02_ativar.sql): liga a IA e a origem de ingress. Já aplicado em 02/12/2026.
- [`02_desligar.sql`](02_desligar.sql): desliga a IA e a origem de ingress sem apagar dados. Use em incidente; para religar, rode `02_ativar.sql`.
- [`04_proposta_horario_e_texto_fechado.sql`](04_proposta_horario_e_texto_fechado.sql): proposta de 24/12/2026, **não aplicada**. Iguala a coluna `business_hours` ao horário certo e corrige o texto de horário fechado. [Rollback](04_proposta_horario_e_texto_fechado_rollback.sql).

## Prompt no ar

No ar desde 24/12/2026 às 22h25: v28 (MD5 `a6bdde2305e2a550ce707fa2751f0d04`; texto em `git show 83cf87f:clients/rharo/prompts/system_prompt_v28.txt`). O anterior é o [`prompts/system_prompt_v27.txt`](prompts/system_prompt_v27.txt) (MD5 `324101cd8b6c9367c2246e3239f06011`), guardado em `settings.prompt_rollback`.

Pronto e **não aplicado** (25/12/2026): [`prompts/system_prompt_v29.txt`](prompts/system_prompt_v29.txt). Em 26/12 entraram os ajustes da comparação com as respostas do ar ([nona rodada](../../docs/operations/planos/plano_limpeza_duplicacoes_2026-12-25.md)). Antes, tinham mudado dois pontos. A linha das 15h mandava "sugerir" horário, o que o motor proíbe; agora informa a preferência da casa sem dizer que há vaga. E a apresentação como Celina passou a valer também para dúvida avulsa: a regra "responda só ao que ela perguntou" competia com ela e a IA respondia sem se apresentar. Só o texto não garante: a trava está no motor (`withIntroduction`), que precisa ser publicado junto. `node scripts/prompt_sql.cjs rharo` monta o SQL da troca e `--desfazer` o da volta para a v28. As revisões v23 a v27 foram aplicadas sem arquivo no Git. A proposta `03` (v21) está superada: não a aplique.

## Simulador

Os cenários de conversa do Rharo ficam em [`clients/rharo/simulador/cenarios.json`](simulador/cenarios.json).

- Modo seco (sem chamar o Gemini):
  `SIM_SECO=1 node scripts/simulador/simular_tenant.cjs --tenant rharo --sem-atualizar`
- Simulação completa (atualiza a cópia local e usa o Gemini dentro dos tetos padrão):
  `node scripts/simulador/simular_tenant.cjs --tenant rharo`
