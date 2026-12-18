# Custo do Gemini por tenant (18/12/2026)

Estado: código pronto no `dev`; migração **não aplicada** e workflows **não publicados**.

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

## Rollback

- Workflows: republicar a versão anterior.
- Banco: `supabase/migrations_pending_review/ai_usage_cost_by_tenant_v1_rollback.sql` (apaga o histórico de consumo).
