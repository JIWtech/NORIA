# Código compartilhado das fontes

Cada `<nome>.js` desta pasta é a fonte única de um trecho usado por mais de uma fonte de `n8n/sources/`. A fonte mantém uma cópia entre `// >>> shared_<nome>` e `// <<< shared_<nome>`, e o build reescreve essa cópia a partir do módulo.

- **Motores conversacionais.** Os módulos usados por `noria_core.js` e `salon/salon_engine.js` estão em `ENGINE_SHARED_MODULES`, em [scripts/lib/shared_regions.cjs](../../../scripts/lib/shared_regions.cjs). A cópia do CORE também aparece em `n8n/code/whatsapp_conversation_core.generated.js`.
- **Motor de salão e roteador de comandos.** `flyers.js` (flyers do tenant, em `settings.flyers`) e `appointment_template.js` (mensagem do pedido de horário) estão em `SALON_ROUTER_SHARED_MODULES`. O build os projeta em `salon/salon_engine.js` e em `n8n/code/command_router.js`.
- **Nós de código do roteador.** `ROUTER_NODE_SHARED_MODULES` lista cada módulo e as fontes de `n8n/code/` que o usam. O teste falha se uma delas declarar a função outra vez fora da região.
- **Outros módulos.** `tenant_identity.js` e `whatsapp_jid.js` são projetados pelo build em outras fontes. Veja os usos com `git grep "shared_<nome>"`.

## Para mudar um módulo

1. Edite o módulo.
2. Copie o mesmo texto para todas as regiões `shared_<nome>`.
3. Rode o build e `node --test scripts/test_shared_regions.cjs`. O teste falha se uma cópia diferir do módulo.

Uma correção feita só dentro de um motor some no n8n, porque o build reescreve a região. Se a mudança vale só para um motor, tire a função do módulo e devolva uma cópia a cada motor, com o motivo no commit.

O procedimento para mover mais funções está no [relatório da duplicação](../../../docs/operations/auditorias/duplicacao_core_salon_2026-12-08.md). O relatório também lista as funções que ainda divergem entre os motores e qual versão está certa.
