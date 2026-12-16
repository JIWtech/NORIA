# JOYERÍA: indignação, pedido genérico e promessas falsas (16/12/2026)

Estado: **em produção desde 16/12, 17h42 UTC**, com autorização do João. O código está só na branch local `fix/joyeria-atendimento`: até ela
entrar no `dev`, uma publicação do Motor, da EXT ou do Roteador feita a partir do `dev` desfaz esta correção.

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
- As mensagens dos cenários de foto e de áudio foram escritas para o teste; não são de clientes.

## Fotos conferidas uma a uma (16/12)

As 30 fotos cadastradas em produção são as mesmas de `catalogo_pdf/imagens` (sha256), e cada uma corresponde ao formato do modelo.

- Classic 5 mm, Eternity 6 mm, Versati 4 mm, Versati 5 mm e Queem 6 mm têm fotos que são prints de celular, com faixas pretas. A
  Queem saiu das três primeiras da vitrine e deu lugar à Elegance 4 mm; a loja precisa mandar as fotos originais.
- Prisma 5 mm e 6 mm usam as mesmas fotos, como no PDF da loja.

## Áudio (16/12)

O simulador pulava a transcrição. Agora `[áudio] fala` num cenário gera a voz e passa pela transcrição real do motor
(`scripts/simulador/lib/audio.cjs`). Com a configuração atual de produção, os três casos de `cenarios_audio.json` foram transcritos
corretamente e respondidos como os de texto, inclusive o irritado. A voz é sintética, sem ruído; falta um áudio real pelo WhatsApp.
A irritação é percebida pelas palavras transcritas, não pelo tom da voz.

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

**Aplicada em produção em 16/12, 17h34 UTC, com autorização do João** (versão `20261216173452`). Os índices foram criados antes, em modo
concorrente. Conferido depois: corpo das funções igual ao arquivo, permissões inalteradas e índices válidos. A função auxiliar leva
cerca de 17 ms por conversa, e a primeira chamada real levou 38 ms (a média era 837 ms).

A correção existia desde 03/12:
[`20261203190000_turn_suppression_status_performance.sql`](../../../supabase/migrations/20261203190000_turn_suppression_status_performance.sql).
Antes de aplicar, as duas funções em produção eram idênticas (md5 do corpo) à base da migração, e os 7 testes de equivalência e
isolamento passaram. Rollback: fim do arquivo; as definições anteriores estão em
`supabase/migrations_pending_review/turn_control_fromme_manual_reply_v1.sql`.

## Publicação (16/12, 17h42 UTC)

O `dev` tem mudanças de outras frentes que ainda não estão no ar. Por isso a correção foi aplicada sobre o código publicado
(`scripts/montar_correcao_sobre_publicado.cjs`), e só ela subiu. No Motor, todas as mudanças ficam em funções do `retail_v1`, que só a
Joyeria usa.

| Workflow | Nó alterado | Versão |
| --- | --- | --- |
| EXT JOYERÍA `vE8rPAAdzkkVzPBG` | EXT \| Decisão comercial JOYERÍA | `3e9b40ab` → `a50d6a21` |
| Motor `mlKNPv862H2g3Gap` | CORE \| Motor conversacional | `056cbf9c` → `6160a097` |
| Roteador `3N5oN6sxtir9lFrA` | Processar Follow-ups | `4dff779a` → `a817b221` |

Depois entraram o prompt v3 e a vitrine (`proposta_atendimento_v3.sql`; md5 do prompt `1cdb0d4d`, anterior guardado em
`system_prompt_v2_backup`).

Antes de publicar, o código exato passou na suíte do simulador e em seis conversas com o Gemini real. Depois, mais uma conversa com a
configuração lida da produção. Até 17h48 UTC nenhuma mensagem real havia passado pelo Motor novo.

Falta: reconectar o WhatsApp da loja, desconectado desde 14/12, e testar com um número da equipe, inclusive um áudio.

Rollback, nesta ordem:

1. `proposta_atendimento_v3_rollback.sql`.
2. `node scripts/publicar_nos_montados.cjs rollback <B>/plano_rollback.json <B>`, com `<B>` =
   `C:/Noria_Plataform/.local/deploy_backups/2026-12-16T17-42-04-163Z`. O modo `rollback-check` só confere.
