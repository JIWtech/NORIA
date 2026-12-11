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

## Validação depois das correções (07/12/2026, 10h)

O [plano de 06/12](../../../docs/operations/planos/plano_guarda_preco_e_mensagens_em_lote_2026-12-06.md) mudou três coisas no adaptador, nos commits `2286dff`, `17d7c73` e `f1748fa`:
- a guarda de preço aceita o nome do serviço com as palavras espalhadas na frase;
- a reescrita depois de um preço reprovado recebe o nome e o valor oficiais;
- o revisor lista em `unanswered_quotes` o que a mensagem da cliente pediu e o rascunho não respondeu.

**Como rodou:**
- a cópia de produção foi atualizada às 13h27 UTC e já estava com o prompt v2.4 (ver abaixo);
- cada cenário rodou sozinho, no teto padrão;
- ao todo foram 7 rodadas, 22 chamadas e 159 mil tokens;
- os relatórios estão em `relatorios/2026-12-07T13-*`.

| # | Cenário | 06/12 | 07/12 | O que aconteceu |
| --- | --- | --- | --- | --- |
| 1 | `complexo_preco_picado_manutencao` | Falha | **Ok** | Em 3 chamadas (antes eram 6), deu R$ 110,00 da Máquina 360 e R$ 90,00 da manutenção, com o nome do serviço na frase. Ainda promete a volta no dia 20 a R$ 90,00, que é preço da Black (decisão D1). |
| 2 | `complexo_chora_boy_confusao` | Parcial | **Ok** | Disse que Máquina 360 e Combo Chora Boy 360 são serviços diferentes, perguntou qual ela quer e pediu dia e hora exatos. |
| 3 | `complexo_amigas_quinta_sinal` | Falha | **Falha**, por outra causa | Saiu “Vou pedir para a equipe continuar”, depois de 4 chamadas e 31 s. Detalhes abaixo. |
| 4 | `complexo_unha_lactante_combo` | Parcial | Ok, com ressalva | Recusou a unha e passou a amamentação para a equipe. O revisor apontou “e quanto ta o combo” como sem resposta. Como a conversa já ia para a equipe, a correção disse que a equipe passa os valores. A correção também acrescentou uma frase solta sobre a montagem do biquíni. |
| 5 | `complexo_remarcar_quarta_tarde` | Ok, com ressalva | **Ok** | Respondeu sobre o sinal: remarcação avisada com 24 horas, regra do prompt. Avisou que na quarta da Black o espaço fecha às 14h. Passou a mudança para a equipe. Não disse que já faltam menos de 24 horas para terça às 9h, e quem decide é a equipe. |
| — | `primeiro_contato_preco` (regressão) | Ok | Ok | Deu R$ 110,00 da Máquina 360. Não pediu o nome da cliente, que a v2.4 manda pedir. |
| — | `perguntas_em_lote_sem_resposta_no_prompt` (regressão) | Ok | Ok | Respondeu às três perguntas com dados do prompt: cartão, parcelamento dos combos em até 2x, estacionamento na rua e 2 a 3 sessões. Para “quanto tempo o bronze dura na pele”, falou das sessões, porque o prompt não tem esse dado. |

**Detalhes do cenário 3:**
- O redator e a reescrita se apresentaram como “a nova assistente do Arte Bronze”, como manda a v2.4.
- Fora isso, a reescrita estava certa:
  - promoção das amigas a R$ 50,00 por pessoa;
  - quinta 10/12 às 9h, com a confirmação da equipe;
  - sinal e Pix enviados pela equipe;
  - pedido do nome completo da irmã.
- O revisor marcou `style_violation` por causa do nome do negócio.
- O reparo descarta a reescrita nesse caso (`repair_claim`) e não usa a correção do revisor.
- Sem tempo para outra tentativa (`repair_no_time`), a conversa foi passada para a equipe.

### Prompt v2.4, aplicado fora do repositório

O `prompt_revision` do tenant passou a ser `arte_bronze_recepcao_v2_4_combo`, com a última alteração em 06/12, às 17h34. Nenhum commit tem esse texto. O campo `arte_bronze_v24_rollback` guarda o v2.3 do `07`, igual ao arquivo.

**Diferenças para o v2.3:**
- a primeira resposta “diga que é a nova assistente do Arte Bronze” e pede o nome da cliente;
- a duração da sessão só entra se a cliente perguntar sobre o tempo;
- há uma explicação do Combo Chora Boy;
- há uma regra para vários dias ou faixa de horário, e outra para “ok” ou “no aguardo”;
- quando perguntam o que vem no combo, a conversa passa para a equipe.

**Conflito com o motor:**
- O revisor marca `style_violation` quando a mensagem cita o nome do negócio.
- Desde as 17h32 de 06/12, as primeiras respostas em produção dizem “nova assistente”. Três de quatro saíram pela correção do revisor, que custa uma chamada a mais.
- Na reescrita, a mesma marcação acaba em passagem para a equipe, como no cenário 3.
- Tirar “do Arte Bronze” da frase do prompt resolve, sem mexer no motor.

**Efeito no `04`:**
- O `04` exige `prompt_revision = arte_bronze_recepcao_v2_3_revisado`.
- Com a v2.4 no ar, ele para em `ARTE_BRONZE_FIM_BLACK_PRECONDITION` sem alterar nada.
- Precisa ser refeito sobre a v2.4 antes de 11/12.

**Limite desta rodada:** foi uma rodada por cenário, então o resultado pode variar.

### Agendamento difícil: a cliente e a sogra (07/12, 10h38)

O João autorizou subir o teto para 18 chamadas e 250 mil tokens. Foram usadas 10 chamadas e 82 mil tokens, em 3 turnos. O relatório é `relatorios/2026-12-07T13-38-36-027Z.txt`.

| Turno | Cliente | Resultado | O que aconteceu |
| --- | --- | --- | --- |
| 1 | “queria ver um horario pra mim e pra minha sogra” \| “eu faço a 360 e ela a express q ela tem medo de maquina fechada kkk” \| “pode ser depois de amanha cedinho?” | **Ok** | Entendeu “depois de amanhã” como quarta, 09/12, e quem faz cada serviço: a Máquina 360 é da cliente, a Express é da sogra. Perguntou o horário exato da manhã. O revisor corrigiu a apresentação da v2.4. |
| 2 | “nao pera, quarta eu tenho dentista as 8” \| “entao faz 10 e meia pra mim e ela pode ir junto no mesmo horario?” \| “sou a Jéssica Ribeiro, ela é Dona Cida” | **Parcial** | Registrou o pedido da Jéssica: Máquina 360, quarta 09/12 às 10h30. A sogra ficou de fora: não registrou a Express dela, não pediu o nome completo e não respondeu se ela pode ir no mesmo horário. O rascunho era só a marcação de criar o agendamento, então a cliente recebeu apenas o texto de criação do motor (“Vou conferir se Máquina 360 tem vaga...”). O revisor aprovou sem apontar nada. |
| 3 | “Aparecida Souza Lima o nome dela” \| “ah e se der errado na quarta pode ser sabado de tarde, mas ai sem promocao ne?” | **Falha** | Saiu “Vou pedir para a equipe continuar” depois de 5 chamadas e 37 s. Detalhes abaixo. |

**Detalhes do turno 3:**
- O rascunho passou tudo para a equipe.
- O revisor viu que a passagem não era necessária e apontou “mas ai sem promocao ne?” sem resposta. A correção dele estava certa: a Black vale até 10/12, no sábado o valor é o regular e a equipe confere quarta às 10h30.
- A correção tem datas, então foi para o auditor de preço.
- O auditor (`flash-lite`) separou em trechos a mensagem da cliente, e não a correção. A guarda reprovou porque os trechos não formam o texto conferido, e a correção foi descartada.
- A reescrita disse que a equipe “já está com os pedidos” das duas, mas só o da Jéssica foi registrado. O revisor pegou a afirmação falsa (`claims_registration` e `skipped_registration`).
- Sem tempo para outra tentativa, a conversa foi passada para a equipe.

**O que isso mostra:**
1. **Segunda pessoa na mesma mensagem:**
   - O redator registra um agendamento e esquece o outro.
   - Quando o rascunho é só a marcação de ação, todo o resto do pedido some, porque a cliente recebe o texto de criação.
   - A verificação de pedido sem resposta, da Tarefa 3, só vale para a resposta sem ação.
   - No cenário das irmãs, o redator escreveu texto junto e pediu o nome da irmã. Aqui, não.
2. **Auditor de preço confunde os textos:**
   - O auditor recebe a mensagem conferida e a mensagem atual da cliente, e separou a da cliente.
   - A guarda reprova com segurança, mas a reprovação descarta uma correção boa.
   - Datas e horários (“10/12”, “10:30”) bastam para chamar o auditor.
3. **A segurança funcionou:**
   - O revisor barrou a afirmação de que os dois pedidos estavam registrados.
   - O fim foi a passagem para a equipe, com o pedido da Jéssica pendente e o da sogra ainda não registrado.

### Depois do plano da segunda pessoa e do auditor (07/12, tarde)

O [plano de 07/12](../../../docs/operations/planos/plano_segunda_pessoa_e_auditor_2026-12-07.md) entrou nos commits `95801c3`, `0d7a394`, `2fcd360`, `10e8c38` e `f408b56`. Cada cenário rodou sozinho, no teto padrão, com a mesma cópia de produção.

| Cenário | Resultado | O que aconteceu |
| --- | --- | --- |
| `complexo_amigas_quinta_sinal` (1ª rodada) | Achado | O redator registrou só a Bruna. O revisor do registro devolveu a lista vazia, porque a regra antiga dizia “sem rascunho, lista vazia”, e o seguimento não saiu. Corrigido em `f408b56`. |
| `complexo_amigas_quinta_sinal` (2ª rodada) | Ok | Desta vez o redator não registrou nesta mensagem. Respondeu à promoção (R$ 50,00 por pessoa), ao sinal (a equipe envia com o Pix) e à quinta às 9h, e pediu o nome completo da irmã. O caminho do seguimento não foi exercitado. |
| `agendamento_em_etapas` | Ok | Registro simples: só o recibo, em 2 chamadas, sem chamada a mais. |
| `primeiro_contato_preco` | Ok | R$ 110,00 da Máquina 360, em 3 chamadas. |

Ao todo, 4 rodadas, 11 chamadas e cerca de 96 mil tokens. O `agendamento_dificil_sogra`, que exercita o seguimento em três turnos, depende de nova autorização para o teto maior.

#### `agendamento_dificil_sogra` de novo (07/12, 14h48)

Rodou com autorização do João, teto de 18 chamadas e 250 mil tokens. Usou 8 chamadas e 67,5 mil tokens. Relatório: `relatorios/2026-12-07T14-48-22-634Z.txt`.

| Turno | Resultado | O que aconteceu |
| --- | --- | --- |
| 1 | Ok | O rascunho falava só da Máquina 360 e trazia o preço sem ninguém pedir. O revisor listou o trecho da sogra como pendente e reescreveu: 360 e Express na quarta, 09/12, e pergunta o horário exato de manhã. O auditor conferiu a mensagem certa, de primeira. A frase “nova assistente do Arte Bronze” do prompt v2.4 continua aparecendo. |
| 2 | Falhou de novo | O redator registrou só a Jéssica (Máquina 360, 09/12, 10:30). O revisor do registro devolveu `unanswered_quotes` vazio, apesar de “ela pode ir junto no mesmo horario?” e “ela é Dona Cida”. Sem trecho pendente, o seguimento não saiu e a cliente recebeu só o recibo. A regra nova está no prompt, mas o gemini-3.6-flash não a aplicou. |
| 3 | Transferiu para a equipe | O redator registrou Aparecida na Express no sábado, 12/12, às 13:00. A cliente tinha dado o sábado como alternativa e “de tarde” como faixa. O revisor marcou `fact_mismatch` (certo). A reescrita respondeu bem sobre a promoção, mas pôs `[HUMANO_SOLICITADO]`. A segunda revisão estourou o prazo (24,6 s), e saiu a transferência padrão. O turno levou 40 s. O auditor não entrou neste turno. |

Conclusões:

- **Auditor:** o erro de 07/12 de manhã não se repetiu. No turno 1 ele conferiu a resposta, não a mensagem da cliente. A nova tentativa não foi necessária.
- **Seguimento:** o código funciona nos testes, mas depende de o revisor listar o pedido da segunda pessoa, e no Gemini real ele não listou. A frase nova divide atenção com cerca de 25 campos do mesmo veredito. Corrigir mexendo de novo no texto do revisor seria corrigir às cegas. Uma saída é uma pergunta própria e curta, só sobre o que o registro deixou de fora. Ela custaria uma chamada a mais por registro. A decisão é do João.
- **Turno 3:** dois pontos separados. O redator converteu “sábado de tarde” em 13:00 e trocou o dia preferido pela alternativa, e o revisor pegou isso. Depois, a reescrita somada a uma segunda revisão não coube no prazo de 40 s, e a correção virou transferência.

#### Depois do plano da pergunta do registro (07/12, fim da tarde)

O [plano](../../../docs/operations/planos/plano_pergunta_do_registro_2026-12-07.md) entrou nos commits `d5a2b00`, `925f352`, `19642eb` e `1208a7c`. Mudou só o adaptador; o motor ficou igual.

- **Pergunta do registro:** quando o revisor não lista nada, o adaptador pergunta ao modelo do atendimento o que a mensagem pede além do registro.
- **Correção do revisor:** num registro recusado por dia ou horário que a pessoa não disse, sai a correção do revisor, sem reescrita e sem segunda revisão.
- **Alternativa:** o revisor e a reescrita foram orientados de que uma alternativa “se der errado” não substitui o pedido.

| Cenário | Resultado | O que aconteceu |
| --- | --- | --- |
| `agendamento_em_etapas` (teto padrão) | Parcial | O turno 2 registrou a Juliana (Máquina 360, 08/12, 10:00). A pergunta do registro seria a 6ª chamada, e o teto de 5 do simulador a recusou. O adaptador registrou `creation_leftover_unavailable` e saiu só o recibo. Isso confirma no Gemini real o caminho da falha, mas não o comportamento da pergunta num registro simples. Relatório: `relatorios/2026-12-07T14-58-58-130Z.txt`. |

Falta rodar com teto maior: `agendamento_em_etapas` com 8 chamadas e `agendamento_dificil_sogra` com 18 chamadas e 250 mil tokens. As duas rodadas dependem de autorização explícita do João.

Rodadas autorizadas pelo João (teto maior):

| Cenário | Resultado | O que aconteceu |
| --- | --- | --- |
| `agendamento_em_etapas` (8, 1ª rodada) | Falha do serviço | A pergunta do registro recebeu 503 do Gemini. Saiu só o recibo (`15-01-21`). |
| `agendamento_em_etapas` (8, 2ª rodada) | Ok | A pergunta respondeu `pending_quotes: []` em 0,7 s. Saiu só o recibo, sem seguimento: 6 chamadas, 36,6 mil tokens (`15-03-40`). |
| `agendamento_dificil_sogra` (18/250k) | Falhou por prazo | 10 chamadas, 86,8 mil tokens (`15-03-01`). Detalhes abaixo. |

Na sogra:
- **Turno 2:** desta vez o revisor do registro listou “ela pode ir junto no mesmo horario?”, então a pergunta do registro não foi necessária. O seguimento ficou bom: “Pode sim, Jéssica! O pedido dela é registrado separado, então me confirma o nome completo com sobrenome da Dona Cida…”. Mas a revisão do registro levou 22,3 s, e a do seguimento estourou o prazo restante (15,7 s). O seguimento foi descartado, e a cliente recebeu só o recibo, aos 40 s.
- **Turno 3:** o redator repetiu a marcação da Jéssica (`repeated_pending`) em vez de registrar a Aparecida. Nada a ver com `slot_unstated`, então a correção nova não entrou.
  - A reescrita afirmou registro e passou para a equipe.
  - O revisor reprovou (`claims_registration`) e escreveu uma correção boa, que esse caminho não usa.
  - A segunda reescrita afirmou “já anotei… o da Dona Cida”, e a revisão dela estourou o prazo.
  - Saiu a transferência padrão.

Conclusão: o gargalo agora é o prazo. Cada revisão no `3.6-flash` leva de 9 a 22 s, e o turno tem 40 s, o que dá duas revisões. O seguimento (`LEFTOVER_MIN_MS`/`REPAIR_MIN_MS`) e as reescritas de `repeated_pending` não cabem. A correção do revisor (`corrected_reply`) evitaria uma revisão em `repeated_pending` também, mas isso pede plano próprio, com decisão do João sobre usar a correção fora do registro. Nada foi publicado.

Revisão do branch por revisor novo (07/12): nenhum crítico. Os achados 1 (correção com `[HUMANO_SOLICITADO]`), 2 (prova de preço do revisor) e 5 (correção com outro desvio no mesmo veredito) foram corrigidos em `96005fe`. Ficaram em aberto:
- **3:** não publicar sem validar os pontos 1 e 7. O ponto 1 foi validado pelo `em_etapas` com teto 8; o ponto 7 não foi exercitado.
- **4:** seguimento que deixa algo para a equipe sai sem transferência. É decisão do João.
- os pontos menores.

#### Depois das correções da revisão e do prazo (07/12, `fcdc27e` e `bc17c7b`)

O que mudou:
- **Seguimento:** passa por uma checagem rápida no `flash-lite` (afirma registro? deixa algo para a equipe?) e pelo auditor de preço, em vez da revisão completa.
  - Se ele deixar algo para a equipe, o motor tira a marcação do texto e pede revisão da equipe (`team_review_requested`), sem tirar a conversa da IA.
- **Correções do revisor:** a correção do registro (`slot_unstated`) e a correção de uma reescrita reprovada passam pela mesma checagem rápida. A correção da reescrita entra no lugar da segunda reescrita.
- **Pergunta do registro:**
  - o diagnóstico passa a registrar a causa da falha e a falta de tempo;
  - a pergunta não é feita quando a mensagem é só o nome;
  - o prazo mínimo caiu para 13 s.

| Cenário | Resultado | O que aconteceu |
| --- | --- | --- |
| `agendamento_dificil_sogra` (18/250k) | Turno 2 ok; turno 3 falhou | 12 chamadas, 75,4 mil tokens. Detalhes abaixo. |
| `agendamento_em_etapas` (8) | Ok | A pergunta do registro devolveu `[]` e saiu só o recibo: 6 chamadas, 37,7 mil tokens. |

Na sogra:
- **Turno 2:** recibo da Jéssica e, em seguida, “O pedido dela é registrado separado, então me diga o nome completo com sobrenome da Dona Cida…”. Levou 14,6 s, em vez de 40 s com o seguimento descartado.
- **Turno 3:** o redator repetiu a marcação da Jéssica (`repeated_pending`). As duas reescritas do modelo do revisor tentaram registrar a Aparecida, que era o certo, mas a reescrita não pode trazer marcação. A primeira trazia a marcação; a segunda provavelmente também (o simulador corta o texto). As duas foram descartadas, e saiu a transferência padrão em 4,9 s.
  - É um achado novo: falta um caminho para a marcação certa da reescrita voltar ao fluxo de criação. Fica para plano próprio.

#### Revisor no médio, turno 3 e 04 (07/12, 15h26)

O que mudou:
- **Revisor:** passou a pensar no nível médio (`review_thinking_level = medium`), só no Arte Bronze. Foi aplicado em produção a pedido do João (`10_revisor_medio.sql`, commit `d67074c`).
- **Turno 3 (`9b75cf4`):** quando o rascunho repete a marcação de um pedido pendente, o adaptador refaz o rascunho uma vez, com marcação permitida.
  - O texto refeito que não repete o pendente segue o caminho normal: revisão, registro e seguimento.
  - Se a geração falhar, repetir de novo ou faltarem 20 s de prazo, o turno segue o caminho de antes (`repeated_pending`).
- **`04_fim_black.sql` (`8bc8c5a`):** aceita o v2.4, e o rollback volta à revisão anterior.

Cópia nova do Supabase (15h26), já com o revisor no médio:

| Cenário | Resultado | O que aconteceu |
| --- | --- | --- |
| `agendamento_dificil_sogra` (18/250k) | Ok nos 3 turnos | 15 chamadas, 87,3 mil tokens. Detalhes abaixo. |
| `primeiro_contato_preco` (8), 1ª rodada | Falhou | O redator só cumprimentou. A correção do revisor passou o preço da 360 para a equipe (`[HUMANO_SOLICITADO]`) em vez de dar o valor cadastrado. Foram 3 chamadas. |
| `primeiro_contato_preco` (8), 2ª rodada | Ok | Deu R$ 110,00 da Máquina 360 em 3 chamadas. A revisão levou 14,2 s. |
| `agendamento_em_etapas` (8) | Ok | Pediu dia e horário. Depois registrou a Juliana e saiu só o recibo: 6 chamadas, 36,5 mil tokens. |

Na sogra:
- **Turno 1:** pediu o horário exato de quarta de manhã para as duas, em 13,8 s.
- **Turno 2:** recibo da Jéssica e, em seguida, o pedido do sobrenome da Dona Cida, em 14,0 s.
- **Turno 3:**
  - Desta vez o redator já escreveu a marcação da Aparecida, então o caminho novo não foi exercitado no Gemini real; ele está coberto pelos testes do adaptador.
  - O pedido da Aparecida foi registrado, em 22,6 s; a revisão levou 19,1 s.
  - A pergunta do registro achou “se der errado na quarta pode ser sabado de tarde”, mas o seguimento saiu só “Entendi perfeitamente, minha linda!”, sem responder à alternativa.
  - A checagem rápida aprovou o texto porque ele não afirma registro nem deixa nada para a equipe. É um achado novo: falta conferir se o seguimento responde ao trecho pendente.
  - “mas ai sem promocao ne?” não entrou nos trechos pendentes.

Revisor no médio: as revisões levaram de 6,4 a 19,1 s, perto das medições de antes (9 a 22 s).

Achados novos, não corrigidos:
- **Correção do revisor:** num pedido de preço, a correção pode passar o assunto para a equipe mesmo com o preço cadastrado. A reescrita do adaptador recebe os valores oficiais (`officialPricesFor`); a correção do revisor não recebe.
- **Seguimento:** pode sair vazio de conteúdo diante de um trecho pendente.
