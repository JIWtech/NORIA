# Pendências para as equipes — 07/12/2026

Frente 4 do [plano de correções da IA](../superpowers/plans/2026-12-07-correcoes-ia-tenants.md).

Este levantamento só leu o Supabase de produção em 07/12/2026 e não alterou nada. A equipe de cada cliente resolve os itens pelo painel. Os contatos aparecem só pelos 4 últimos dígitos do número. Para achar a conversa, busque esses dígitos no painel.

Os tenants sem mensagens recentes ficaram de fora. É o caso da wesley_automoveis, que tem 107 revisões abertas entre 19/10 e 04/11, mas nenhuma mensagem nos últimos 14 dias.

## NB Bronze (`clinica_nubia_oficial`)

### Conversas passadas para a equipe e sem resposta (últimos 7 dias): 13

Entra na lista a conversa em que o último encaminhamento da IA para a equipe ainda não recebeu nenhuma resposta, nem da equipe nem da IA. A conversa também não foi encerrada nem devolvida para a IA.

| Contato | Encaminhada em | Por quê | Situação | O que fazer |
| --- | --- | --- | --- | --- |
| …3554 | 01/12 13:01 | a IA encaminhou (decisão da regra comercial) | a cliente agradeceu | conferir e encerrar |
| …9427 | 02/12 11:12 | a resposta não cobria a pergunta | pergunta sem resposta | responder |
| …6356 | 02/12 15:32 | afirmação sem fonte | a cliente respondeu "ok" | conferir pendência e encerrar |
| …4503 | 03/12 07:56 | trecho sem fonte | comentário sobre um serviço | responder |
| …8523 | 04/12 14:44 | afirmação repetida sem fonte | pergunta de valor | responder |
| …7362 | 04/12 16:53 | a IA encaminhou (decisão da regra comercial) | a cliente agradeceu | conferir e encerrar |
| …9988 | 04/12 19:25 | afirmação sem fonte | pergunta de preço geral (caso da Frente 1) | responder |
| …6905 | 04/12 22:08 | horário não autorizado | a cliente confirmou | conferir pendência e encerrar |
| …7883 | 06/12 14:38 | afirmação sem fonte | pergunta sobre a agenda | responder |
| …2505 | 06/12 21:46 | a IA encaminhou (decisão da regra comercial) | pergunta sobre resultado de serviço | responder |
| …9616 | 07/12 02:32 | afirmação sem fonte | dúvida de saúde | responder (equipe) |
| …8450 | 07/12 06:06 | afirmação repetida sem fonte | áudio da cliente | ouvir e responder |
| …3346 | 07/12 13:48 | valor não autorizado | a cliente confirmou | conferir pendência e encerrar |

Nove das 13 conversas foram encaminhadas porque a auditoria reprovou a resposta, sem nenhum pedido da cliente: são os casos `services_contingency`. As Frentes 1 e 2 reduzem esse caminho. A pergunta de preço geral agora recebe um resumo curto, e a frase reprovada é removida antes de a conversa ir para a equipe.

Antes dessa janela, há mais 137 encaminhamentos nas mesmas condições, desde outubro. Em quase todos, a última mensagem da cliente é antiga, e eles saem da fila quando a equipe encerrar as conversas.

### Revisões presas: 7, nenhuma vista

Estas revisões foram abertas pela fila de turnos quando o envio ou o Gemini falhou. Nenhuma foi marcada como vista, e todas são de outubro e novembro.

| Contato | Aberta em | Falha | Situação | O que fazer |
| --- | --- | --- | --- | --- |
| …3623 | 19/10 16:46 | prazo do turno esgotado | sem mensagens depois | fechar a revisão |
| …1987 | 19/10 16:46 | prazo do turno esgotado | sem mensagens depois | fechar a revisão |
| …0104 | 20/10 11:00 | erro 400 no envio | número 0800 (empresa), última mensagem em 24/11 | fechar a revisão |
| …4262 | 20/10 17:41 | erro 400 no envio | sem mensagens depois | fechar a revisão |
| …4349 | 21/10 10:39 | erro 400 no envio | sem mensagens depois | fechar a revisão |
| …9541 | 30/10 06:50 | limite do Gemini | a conversa seguiu (21 respostas depois) | fechar a revisão |
| …9092 | 10/11 15:39 | prazo do turno esgotado, entrega incerta | a cliente ficou sem resposta | conferir a conversa e fechar |

## IC Salon (`ic_salon`)

### Revisões presas: 2, nenhuma vista

As duas revisões foram abertas em 03/12 por tempo esgotado do Gemini, antes da troca para o 3.6. As duas conversas continuaram depois.

| Contato | Aberta em | Falha | Situação | O que fazer |
| --- | --- | --- | --- | --- |
| …4083 | 03/12 13:38 | tempo esgotado no Gemini | a conversa seguiu (4 respostas depois) | fechar a revisão |
| …8299 | 03/12 13:40 | tempo esgotado no Gemini | a conversa seguiu (6 respostas depois) | fechar a revisão |

## Limites

- Fechar revisões ou encerrar conversas altera a produção. Isso fica com as equipes pelo painel, ou com o responsável mediante autorização explícita.
- O critério de "sem resposta" usa só o que está gravado em `channel_events`. Uma resposta dada fora do WhatsApp conectado, por telefone por exemplo, não aparece aqui.
