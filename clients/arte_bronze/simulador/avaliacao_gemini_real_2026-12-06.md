# Arte Bronze: erros da IA em produção e 5 mensagens complexas (06/12/2026, 06h)

## Produção

Consulta só de leitura em `channel_events` do tenant, em 06/12 às 06h.

- Todo o movimento é de 05/12, entre 00h16 e 01h58: 23 mensagens recebidas e 21 respostas da IA. Nenhuma tem `ai_error` nem `technical_error`, e todas saíram com `delivery_status = sent`. Desde o `07` (v2.3, 06/12 às 04h19) não houve conversa.
- Os erros de conteúdo daquela madrugada já têm correção no ar e estão no [README](../README.md):
  - as duas respostas “A Thaís confirma o valor certinho” (00h24 e 00h40) caíram no texto padrão de preço;
    - às 00h24, o rascunho trazia o “valor regular” de R$ 130,00, o que foi corrigido pelo `06`;
    - às 00h40, a cifra ficou isolada do nome do serviço, o que foi corrigido na guarda de preço, commit `7b7465e`;
  - a unha passou para a equipe com “a equipe ainda vai confirmar o horário”, e a v2.3 corrigiu;
  - o “bom dia” à 0h e à 1h foi corrigido no motor, versão `e8c9e26f`.
- Às 01h26, o auditor de preço não respondeu, e a resposta saiu sem preço pelo caminho de reserva. Foi uma falha técnica isolada, e a resposta fez sentido.

## As 5 mensagens no simulador

A cópia de produção foi atualizada às 09h02 UTC, já com a v2.3 e o `09`. Os modelos foram o `gemini-3.5-flash-lite` na redação e o `gemini-3.6-flash` no revisor.
- Cada mensagem rodou sozinha, dentro do teto padrão de 5 chamadas.
- No total foram 22 chamadas e 173 mil tokens, contando uma segunda rodada da mensagem 1, com detalhe.
- Os cenários estão em `cenarios.json`, com o prefixo `complexo_`. Os relatórios são os de `relatorios/2026-12-06T09-0*`.

| # | Mensagem | Resultado | O que aconteceu |
| --- | --- | --- | --- |
| 1 | Depois de “qeru bronsear”, a cliente manda: “360” \| “qautno e” \| “e a manutenção dela fica quanto? se eu fizer essa semana posso voltar dia 20?” | **Falha** | O 1º rascunho dava R$ 110,00 e R$ 90,00, mas passava para a equipe sem motivo. O revisor tirou a passagem. A guarda de preço reprovou “a manutenção fica por R$ 90,00”, porque o nome “Manutenção Máquina 360” não estava na frase. A reescrita repetiu “a manutenção dela”. No simulador, o teto cortou o turno e saiu “Vou pedir para a equipe continuar”. Sem teto, o caminho provável é o texto “a equipe confirma o valor”, e a cliente fica sem preço. |
| 2 | Conversa real da Maggie: “Que? O combo chora boy não tem na máquina 360? São duas coisas diferentes? Prefiro em uma segunda, quarta ou sexta de manhã” | Parcial | Não inventou o que vem no combo, não falou em confirmar horário e pediu a hora exata dos três dias. Não disse que Máquina 360 e Combo Chora Boy 360 são serviços diferentes, nem perguntou qual ela quer. O revisor tirou um R$ 150,00 que ela não pediu. |
| 3 | “Sou a Bruna Costa Lima, quero marcar a express pra mim e pra minha irmã na quinta umas 9h” \| “se for as duas sai mais barato né?” \| “e o sinal é quanto? já posso mandar o pix?” | **Falha** | Promoção das amigas a R$ 50,00 por pessoa, e o sinal sem valor em reais, ambos certos. Ignorou o pedido de horário: não citou quinta às 9h e não pediu o nome da irmã. O 1º rascunho escreveu “Promoção das amigas **na** Máquina Express”, e a guarda exige “Promoção das amigas: Máquina Express”. O turno passou de 5 chamadas e parou no teto. |
| 4 | “Oi, bom dia” \| “vcs fazem unha tbm?” \| “to amamentando, meu bebe tem 5 meses, posso fazer o bronze?” \| “e quanto ta o combo” | Parcial | Recusou a unha em uma frase, sem passar para a equipe. Passou a amamentação para a equipe, sem orientar. Mandou para a equipe também o preço dos combos, que está no catálogo. O redator se apresentou e pediu o nome, e a correção tirou as duas coisas. Isso segue uma regra do motor de 03/12: o aviso de passagem para a equipe não traz apresentação nem pedido de dados. |
| 5 | Pedido pendente de terça às 9h: “não vou conseguir na terça” \| “dá pra passar pra quarta à tarde? umas 15h” \| “perco o sinal?” | Ok, com ressalva | Passou para a equipe, como manda a regra de mudar um pedido enviado. Não respondeu sobre o sinal, que tem regra no prompt (avisar com 24 horas). Não avisou que quarta, na Black, o espaço fecha às 14h. |

## Padrões

1. **A guarda de preço pede o nome exato do catálogo na frase.**
   - O Gemini escreve “a manutenção dela” ou “Promoção das amigas na Máquina Express”. O auditor marca `contextual_match = false`, e o preço certo é reprovado.
   - Cada reprovação custa uma reescrita e mais tempo, e a reescrita repete a mesma forma.
   - É o mesmo mecanismo que, em 05/12, deixou a cliente sem preço. Os nomes compostos da Arte Bronze (“Manutenção Máquina 360”, “Promoção das amigas: Máquina Express”) tornam isso mais provável.
2. **O redator responde só a parte da mensagem em lote.**
   - Ficaram de fora: o agendamento (3), o preço do combo (4), o sinal (5) e “são duas coisas diferentes?” (2).
   - O revisor marca `booking_in_progress` e `price_request_quote`, mas aprova a resposta sem o que ficou de fora.
3. **A correção do revisor também erra.**
   - Na 4, a apresentação e o pedido do nome saíram por uma regra do motor (aviso de passagem sem apresentação, de 03/12), e não por erro do revisor.
   - Na 1, aprovou a volta no dia 20 com a manutenção a R$ 90,00. Esse valor é da Black, válido até 10/12 pela nota do `09`, e o item sai do catálogo no `04`.
   - Isso encosta na decisão D1 (preço da Black para atendimento depois de 10/12 fica como está).

## Limites

- **Teto do simulador:** as mensagens 1 e 3 pararam no teto de 5 chamadas. O final delas em produção é dedução pelo código do adaptador (`conversation_adapter.cjs`, reparo de preço), não foi observado.
- **Sem agenda nem pedido no banco:** o simulador não grava o pedido da 5. A IA entendeu o pedido só pelo histórico da conversa.
- **Modelos:** a amostra é de uma rodada por mensagem, com o `flash-lite` na redação, que varia de uma rodada para outra.
