# Cache dos prompts no Gemini (25/12/2026)

Estudo pedido pelo João. Nada foi implementado.

## Situação

Últimos 14 dias, em `ai_cost_daily`:

| Cliente e chamada | Chamadas | Entrada média | Vinda do cache | Custo (US$) |
| --- | --- | --- | --- | --- |
| Arte Bronze, revisão | 2.168 | 9.155 | 3,7% | 7,60 |
| Arte Bronze, resposta | 2.508 | 8.817 | 0,8% | 7,32 |
| NB Bronze, três chamadas principais | 1.433 | 2.400 a 5.200 | até 0,1% | 2,75 |
| Rharo, resposta e revisão | 200 | 8.700 a 10.800 | 0,8% e 5,8% | 0,70 |
| I&C, resposta e revisão | 123 | 7.600 a 7.900 | 0% | 0,61 |

Os maiores são da Arte Bronze, com 83% das respostas a menos de 5 minutos da anterior: movimento suficiente para o cache.

## Como funciona

Documentação do Google (`aistudio.google.com/docs/caching` e `/docs/pricing`, lida em 25/12):

- **Automático:** ligado de fábrica e grátis, mas sem garantia. Só reaproveita um começo idêntico, desde o primeiro token. O mínimo é de 4.096 tokens nos modelos listados; o `gemini-3.5-flash-lite`, que faz quase todas as chamadas, não aparece na lista (só a resposta do I&C usa o `gemini-3.6-flash`, que aparece).
- **Explícito:** criamos o cache com o texto fixo e cada chamada aponta para ele. A retenção é garantida pelo prazo escolhido. No `gemini-3.5-flash-lite`, o token do cache custa US$ 0,03 por milhão em vez de US$ 0,30, mais US$ 1,00 por milhão de tokens por hora guardada. Está em beta.

## Por que quase não aproveitamos

1. **Resposta:** a data e a hora entram logo depois do prompt do salão (`salon_engine.js`, `systemText`). O começo igual fica em cerca de 2 mil tokens, e as regras fixas do motor vêm depois da parte que muda.
2. **Revisão:** a instrução já é fixa, com cerca de 5 mil tokens, mas as regras do salão vão depois do rascunho, que muda sempre.
3. **O automático não respondeu:** no teste real de 25/12, cinco revisões com 4 segundos de intervalo deram cache 0, tanto na ordem atual (2) quanto com cerca de 7 mil tokens fixos na frente (3). Amostra pequena, mas mostra que **só reordenar não garante ganho** nesse modelo.

## Recomendação

Cache explícito só na Arte Bronze, começando pela revisão.

1. **Provar:** criar um cache de 5 minutos com a instrução do revisor e as regras do salão, e mandar 2 revisões. Confirmar o mínimo aceito, se `responseSchema` pode ir junto e quantos tokens vêm do cache. Centavos de custo.
2. **Separar fixo e variável:** na revisão, levar as regras do salão para a instrução; na resposta, levar data, estado, catálogo e agendamentos para depois das regras fixas. Muda a ordem do que o Gemini lê: exige repetir os cenários de resposta.
3. **Ligar por configuração do cliente**, desligado por padrão. A chave do cache leva o cliente, o modelo e o resumo (hash) do texto: prompt novo gera cache novo e nenhum cliente usa o de outro. Se o cache faltar ou vencer, a chamada vai completa, como hoje.
4. **Guardar o nome do cache** em um lugar compartilhado pelas execuções. Precisa de decisão do João, porque pode mexer no banco.
5. **Medir por 7 dias** em `ai_cost_daily` e só então levar para a resposta.

## Ganho esperado (estimativa)

A Arte Bronze custa cerca de US$ 15 a cada 14 dias nessas duas chamadas. Com cerca de 7 mil tokens fixos na revisão e 3,5 mil na resposta, a economia bruta é de US$ 6,50 e o armazenamento custa de US$ 1,80 (metade do dia) a US$ 3,50 (dia todo). Sobram de US$ 3 a US$ 4,70 a cada 14 dias, ou **US$ 6 a US$ 10 por mês**.

O cache só se paga com mais de 4 chamadas por hora. I&C, Rharo, NB Bronze e Joyería têm pouco movimento: ficariam mais caros. O efeito no tempo de resposta não foi medido.
