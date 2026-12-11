# I&C Salon: simulação com o Gemini real e correções (01/12/2026)

Simulação do Salon com o motor publicado (`yxdKP0PeskDMUFSo`, conferido igual ao export antes das mudanças), a configuração no ar (cópia só leitura) e o Gemini real. Nada foi gravado em produção e nenhum WhatsApp saiu. Comando: `node scripts/simulador/simular_tenant.cjs --tenant ic_salon <cenário>`, cenários em `clients/ic_saloon/simulador/cenarios.json` (`SIM_DETALHE=1` mostra cada chamada ao Gemini).

## Problemas achados

| Caso | Antes | Causa |
| --- | --- | --- |
| "Oi, boa tarde!" às 10h35 | 6+ chamadas e erro técnico | O redator repetia o cumprimento do cliente; o revisor reprovava (`fact_mismatch`) e a reescrita não sabia qual cumprimento usar |
| "Quero marcar uma escova" + "sexta às 15h, meu nome é Ana Paula Lima" | Conversa passada para a equipe sem registrar | O redator pediu de novo o nome; o revisor leu "a equipe ainda vai confirmar o horário" (frase exigida pelo prompt) como registro; a reescrita marcou sexta como 05/12 (era 04/12) |
| "Quero marcar pé e mão no sábado às 10h…" | Às vezes pedia o nome de novo | O redator marcou sábado como 06/12 (domingo); o revisor barrou e a reescrita pediu o nome |
| "Quanto custa pé e mão?" | Às vezes 6+ chamadas | O auditor de preço omitia `amount_cents` num trecho de preço (campo opcional no esquema) e a guarda reprovava um preço certo |
| "Precisa pagar sinal?" | Às vezes 7 chamadas | O auditor reprovava "sinal de 50% via Pix" como valor em reais |
| Estilo | "a cliente", "fique tranquila", duração da progressiva sem pedirem | Contrário ao prompt (tratamento neutro, não antecipar duração) |

## Correções

- `clients/ic_saloon/salon_engine.js`: o redator recebe o cumprimento da hora local, os próximos 14 dias e a data de cada dia da semana (`sábado = 2026-12-05`).
- `clients/ic_saloon/conversation_adapter.cjs`:
  - **Revisor:** a frase "a equipe ainda vai confirmar o horário" antes do registro não conta como registro; pedir de novo um dado já informado conta como `skipped_registration`; flexão de gênero sem identificação conta como `style_violation`; o calendário que o revisor recebe traz o `cumprimento`.
  - **Redator:** nome com sobrenome já é nome completo; tratamento neutro com exemplos; sem duração não pedida.
  - **Auditor de preço:** todos os campos do trecho são obrigatórios no esquema.
- `clients/ic_saloon/price_guard.cjs`: sinal só em porcentagem é `non_price`.
- `scripts/build_noria_workflows.cjs`: âncora do `assign_conversation` atualizada para o envio com anexo (ea8fe36d). Sem isso o build de todos os workflows falhava. O roteador gerado ficou idêntico ao publicado.
- Testes: `scripts/test_salon_calendario_e_revisor.cjs` (novo, 16 casos), `scripts/test_export_fixes_salon_nubia.cjs` (ajuste).

## Resultado com o Gemini real, depois das correções

Todos os cenários terminaram com a resposta esperada: saudação, cumprimento trocado, preços, endereço, coloração trazida, sinal, serviço fora do catálogo, pedido de atendente e os dois agendamentos. Os dois agendamentos gravaram o pedido como `pending_confirmation` na data certa. Um turno usa de 2 a 4 chamadas; antes, os casos acima chegavam a 6 ou 7.

## Limitações

- O modelo é não determinístico: o cumprimento trocado pelo cliente ainda passa, às vezes, por uma reescrita (4 chamadas).
- Endereço: o prompt e `business_facts` no ar usam "Av. das Acácias, 207, Loja 4"; `clients/ic_saloon/PENDENCIAS.md` (05/11) registra 209. Confirmar com o salão qual vale.
- `clients/ic_saloon/price_relay_queue.test.cjs` falha antes e depois destas mudanças por falta do módulo `pglite` no ambiente.

## Publicação e reversão

As mudanças estão só no repositório e no export local do Salon. Publicar exige autorização. Os passos:

1. Rodar `node scripts/build_noria_workflows.cjs` e `node scripts/compare_live_workflows.cjs`. Só o Salon deve diferir pelo código destas correções. O motor compartilhado pode diferir por alterações locais não publicadas de `n8n/sources/noria_core.js`, que não fazem parte desta mudança.
2. Publicar apenas o workflow `yxdKP0PeskDMUFSo`.
3. Para reverter: republicar a versão anterior do Salon. A cópia está em `%USERPROFILE%\.noria-simulador\live_20261201_1035\` e o backup dos exports em `%USERPROFILE%\.noria-simulador\backup_exports_20261201\`. Não há mudança de banco.
