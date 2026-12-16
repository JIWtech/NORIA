# JOYERÍA: indignação, pedido genérico e promessas falsas (16/12/2026)

Estado: **só local**, na branch `fix/joyeria-atendimento`. Nada publicado nem aplicado no banco.

## O que acontecia

Entre 10 e 15/12, 137 das 143 respostas do pipeline saíram sem produto liberado. Quem pedia "valores" ou "fotos" sem dizer
o modelo recebia perguntas (ocasião, numeração, data, nome), e quem reclamava continuava sendo conduzido à compra. A IA
também prometia fotos que não sairiam ("estou providenciando as imagens") e citou um preço inventado por extenso.

## O que mudou

| Parte | Mudança |
| --- | --- |
| Interpretação (`noria_retail.js`) | Novos campos `dissatisfaction` (`mild` ou `strong`) e `unlisted_request`; pedido genérico deixa de exigir esclarecimento; a `description` dos itens vai ao Gemini para casar estilo com modelo; pedido de foto continua valendo até ser atendido |
| Decisão (`joyeria_extension.js`) | Insatisfação para a venda: sem especialista, link ou coleta de pedido. Forte, de quem já decidiu ou sem nada a entregar: passa à equipe (`CUSTOMER_DISSATISFIED`). Cobrança: entrega o que foi pedido. Pedido genérico: até 3 itens da vitrine, com preço e uma foto de cada. Peça fora do catálogo: equipe (`PRODUCT_NOT_LISTED`) |
| Redação (`noria_core.js`) | Com insatisfação, pede desculpas, entrega e não pergunta nem vende; fotos de produtos diferentes levam o nome na legenda |
| Conferência (`noria_core.js`) | Barra promessa de preparar ou enviar fotos e modelos sem envio, preço por extenso fora do catálogo e convite a fechar pedido para quem está insatisfeito |
| Follow-up (`whatsapp_follow_up_dispatch.js`) | Não manda retomada automática a quem reclamou ou ficou esperando algo prometido. Vale para todos os tenants |
| Prompt e vitrine | [`proposta_atendimento_v3.sql`](../../../clients/joyeria/configuracao/proposta_atendimento_v3.sql), com rollback. Não aplicada |

A EXT nova funciona com o motor antigo (campos ausentes mantêm o comportamento anterior). O contrário não é seguro: o motor
novo registra a queixa do atendimento em `dissatisfaction`, que a EXT antiga ignora, e a conversa deixaria de ir à equipe.

## Resultado no Gemini real (simulador, cópia de 08/12)

Cenários em `clients/joyeria/simulador/cenarios_indignacao.json`, um por vez, duas chamadas por mensagem.

| Caso | Resultado |
| --- | --- |
| "Eu quero saber valores. Não fiz pedido" | Desculpas, 3 preços e 3 fotos, sem pergunta |
| "Isso foi ofensivo. Que atendimento péssimo…" | Desculpas e passagem à equipe |
| "Vcs não vai manda o modelo não pra eu ver?" | Desculpas, 3 preços e 3 fotos |
| "Quais são os valores?" e "mandar as fotos das alianças" | 3 preços e 3 fotos |
| "Marcante" (depois de pedir fotos) | 3 modelos diferentes com foto. Na primeira rodada vieram 3 larguras do mesmo modelo, sem foto; a regra foi ajustada |
| Cordão masculino de ouro | Vai verificar e aciona a especialista, sem prometer foto |
| "Achei caro" | Não é lido como indignação |
| "Quero fechar a Elegance de 6mm" | Segue para o pedido, como antes |

Sem a proposta de prompt e vitrine, a cobrança de valores pede desculpas e passa à equipe, sem mostrar preços.

## Limitações

- Cada caso rodou uma vez (o de "Marcante", duas); o Gemini varia entre execuções.
- Os modelos da vitrine e a ordem foram escolhidos aqui para variar estilo e preço. A loja precisa confirmar a lista.
- O código da vitrine só age depois de aplicar a proposta SQL.
- Os erros 500 continuam em produção até a migração da seção abaixo ser aplicada.

## Fotos sem citar o modelo (segunda rodada)

Cenários em `clients/joyeria/simulador/cenarios_fotos_sem_modelo.json`. Aprovados: delicada, grossa, com detalhe, mais barata, mais
cara, até um valor, abaixo do menor preço, "tem outros modelos?" e conversa solta. O que a rodada revelou e foi corrigido:

- "Gosto de coisa moderna" listava modelos sem foto. Agora cada modelo que combina vai com foto, uma vez por sessão.
- "Vou casar em março" mandava mais fotos sem avisar, e "vi o anúncio" abria a vitrine. Comentário solto abre a vitrine no máximo
  uma vez, e só com interesse de compra.
- "A mais barata" era respondida só com a vitrine. Novo campo `price_preference`: a EXT consulta o catálogo inteiro do tenant.

## Erros 500 (todos os tenants)

De 15/12 17h a 16/12 17h (UTC): 10 erros 500 em 603 chamadas, todos em `magia_turn_suppression_status`, com 10 cancelamentos pelo
limite de 8 s do banco. A função auxiliar `magia_turn_control_evidence` compara `c.id::text` sem filtro de tenant e percorre
`channel_events` inteira (67 mil linhas) a cada mensagem. A mesma busca levou 4.724 ms assim e 52 ms pelo índice; piora conforme a tabela cresce.

A correção já existe desde 03/12 e não foi aplicada:
[`20261203190000_turn_suppression_status_performance.sql`](../../../supabase/migrations/20261203190000_turn_suppression_status_performance.sql).
Conferido em 16/12: as duas funções em produção são idênticas (md5 do corpo) à base da migração, e os 7 testes de equivalência e
isolamento passam. O rollback está no fim do arquivo. Falta a autorização para aplicar.

## Para colocar no ar (com autorização)

1. Publicar, nesta ordem, a EXT JOYERÍA, o Motor e o Roteador (follow-up) gerados desta branch. No rollback, a ordem inversa.
2. Aplicar `proposta_atendimento_v3.sql`.
3. Reconectar o WhatsApp da loja, que está desconectado desde 14/12, e testar com um número da equipe.

Rollback: `proposta_atendimento_v3_rollback.sql` e republicar as versões salvas em 16/12 (Motor `056cbf9c`, EXT `3e9b40ab`,
Roteador `4dff779a`).
