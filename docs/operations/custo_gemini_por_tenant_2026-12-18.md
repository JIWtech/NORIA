# Custo do Gemini por tenant (18/12/2026)

Estado: **no ar desde 18/12/2026, 22:50 UTC (19:50 em São Paulo)**, com autorização do João. Migração `20261218225058`.

Publicação: em cada nó entrou só o registro de consumo, montado sobre o que estava no ar
(`montar_correcao_sobre_publicado.cjs` e `publicar_nos_montados.cjs`). I&C e Rharo continuam com o motor de 09/12 mais esse
registro: as outras mudanças do `dev` para eles seguem não publicadas.

| Workflow | Versão anterior | Versão no ar |
| --- | --- | --- |
| Rharo `dH6kDxJtiAIKjK0r` | `8a3f63a3` | `8f5f9121` |
| I&C Salon `yxdKP0PeskDMUFSo` | `8d0a9f2e` | `7bb95da9` |
| Arte Bronze `s8PSiFqzw3mMfrjG` | `859f39d8` | `dbe188d2` |
| Motor compartilhado `mlKNPv862H2g3Gap` | `bcdb7369` | `e87fefa5` |
| Roteador `3N5oN6sxtir9lFrA` (4 nós) | `92c95dc9` | `9068733c` |

Backups e recibos: `.local/deploy_backups/2026-12-18T22-50-*` no checkout principal.

## O que muda

- Toda chamada ao Gemini bem-sucedida passa a registrar modelo, operação e tokens (entrada, cache e saída com raciocínio).
  Nenhum texto da conversa é gravado. Antes, só o consumo do redator ficava em `channel_events.ai_usage`; o revisor, que é
  a maior parte do custo nos salões, não aparecia.
- Cada execução do nó grava uma vez, no fim, pela função `magia_record_ai_usage`. Se a gravação falhar, ou se a migração
  ainda não existir, o atendimento segue normalmente.
- O revisor não mudou: as instruções, o modelo e o nível de raciocínio são os mesmos.

## Consulta (painel do Supabase ou service_role)

```sql
select * from public.ai_cost_monthly order by month desc, cost_usd desc;
select * from public.ai_cost_daily where tenant_slug = 'arte_bronze' order by usage_date desc;
```

O custo é em dólar, pela tabela `ai_model_prices`, que já traz o aumento do 3.6 Flash em 01/01/2027. Modelo sem preço
aparece em `calls_without_price`, e o custo dele fica fora da soma. Hoje é o caso do `gemini-3.5-flash` (Joyería), que não
está na página de preços. Cadastrar o preço depois corrige também os dias passados.

O histórico começa na publicação: o consumo anterior do revisor não foi gravado e não pode ser recuperado. Uma chamada que
o n8n encerra por tempo (60 s) também não entra. O valor é uma estimativa; a cobrança oficial é a do Google.

## Reordenar o prompt para o cache: testado e descartado

A ideia era pôr a parte fixa do prompt do redator no começo, para o Gemini cobrar 10% por ela. No simulador, com Gemini real:

| Tenant | Modelo do redator | Respostas | Começo idêntico à anterior | Tokens com desconto |
| --- | --- | --- | --- | --- |
| arte_bronze | gemini-3.5-flash-lite | 4 | 24,1 mil de 27,6 mil caracteres (medido em 1 par) | 0 |
| ic_salon | gemini-3.6-flash | 4 | 23,9 mil e 27,4 mil de 27,5 mil caracteres (2 pares) | 0 |

- O cache automático não é garantido pelo Google, e a documentação não lista o 3.5 Flash-Lite entre os modelos com ele.
- Com a nova ordem, "Quanto custa pé e mão?" (ic_salon) saiu sem o preço em 1 teste; na ordem atual, saiu com o preço, também
  em 1 teste. A amostra é pequena e não prova a causa, mas não havia ganho que justificasse o risco.
- O prompt ficou como estava. `cached_tokens` continua sendo gravado: se o Google passar a aplicar o desconto, aparece ali.

## Revisor da Arte Bronze no 3.5 Flash-Lite

Aplicado em produção em 18/12/2026, 23:47 UTC, a pedido do João (`clients/arte_bronze/23_revisor_flash_lite.sql`). O revisor
era 82% do custo da loja. O `gemini-3.5-flash` não economiza: o Google o redireciona para o `gemini-3.6-flash`.

| Simulador, Gemini real, raciocínio médio | 3.6 Flash | 3.5 Flash-Lite |
| --- | --- | --- |
| Rascunhos errados barrados | 13 de 13 | 13 de 13 |
| Tempo médio por revisão | 11,5 s | 5,1 s |
| Custo por revisão (dezembro / janeiro) | US$ 0,0139 / 0,0278 | US$ 0,0074 / 0,0074 |

Menos raciocínio foi testado e **descartado**. Com os mesmos 13 rascunhos, o Flash-Lite barrou 8 no `low` e 7 no `minimal`
(13 no `medium`), por cerca de US$ 0,0034 por revisão. Nos dois níveis, liberou bronze com 2 semanas de botox e "domingo até as
20h". Manter `review_thinking_level = medium`.

Pontos fracos vistos no Flash-Lite: escreveu preço errado do combo em uma correção (a checagem de preço barrou, e a resposta
saiu sem o preço e o vídeo); aceitou `primeira_vez=sim` sem a cliente ter dito; e aprovou uma vez "opção segura" para gestante,
que barrou no teste seguinte. Nos dois modelos, o revisor não recebe os preços do catálogo e pode escrever que "a equipe
confirma" um valor cadastrado (Combo Chora Boy Express).

## Rollback

- Revisor da Arte Bronze: `clients/arte_bronze/23_revisor_flash_lite_rollback.sql`.

- Workflows: reativar a versão anterior da tabela acima, ou `publicar_nos_montados.cjs rollback`.
- Banco: `supabase/migrations_pending_review/ai_usage_cost_by_tenant_v1_rollback.sql` (apaga o histórico de consumo).
