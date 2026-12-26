# Limpeza de duplicações e respostas da IA (25/12/2026)

Origem: mapa feito por 10 agentes em 24/12, com os achados principais conferidos no código e no banco. Só a lista de conversas foi para produção; o resto é local.

## Respostas da IA: corrigido e testado

Uma mensagem no Gemini real por situação, com a cópia do que está no ar.

| Situação | Correção | Resultado |
| --- | --- | --- |
| I&C e Arte Bronze: dois preços na mesma frase | `price_guard.cjs`: cada valor vale para o serviço citado logo antes dele; valor trocado continua recusado | os dois preços saíram certos nos dois salões |
| Arte Bronze e Rharo: quem já faltou ficava travado por uma regra de sinal que só existe no I&C | `conversation_adapter.cjs`: com `deposit_after_availability` ligado (sinal de todos), a trava não se aplica | pedido registrado direto (Arte Bronze) |
| Rharo: prompt mandava sugerir horário e o motor proíbe | prompt v29, só a linha das 15h | informou a preferência das 15h sem prometer vaga |
| Rharo: a IA não se apresentava como Celina | só o prompt (v29) não bastou: falhou em 2 de 6 rodadas. `conversation_adapter.cjs`: na primeira resposta, o revisor copia a apresentação que as regras pedem e o código a encaixa se faltar | com o rascunho que falhou, saiu "Boa noite! Sou a Celina…"; I&C e Arte Bronze conferidos |
| Rharo: horário antigo na coluna `business_hours` | proposta `clients/rharo/04`, já existente | terça até 19h e sábado até 15h |
| NB Bronze: prompt descrevia o sistema antigo | proposta `clients/clinica_nubia_oficial/08` (v12), já existente | duas respostas certas |
| NB Bronze: duas listas do Bronze de Sol | sem mudança: com a mensagem aprovada `solar_itens`, só ela chega à cliente | foi só a lista aprovada |
| NB Bronze: pedido para 19h | sem mudança: nenhum agendamento começa depois das 18h, mas a sessão pode terminar depois (João, 25/12) | ofereceu 16h e 17h30 |

## Limpeza local: feito

- `n8n/code/whatsapp_sales.js` (cópia gerada do motor, 8.490 linhas): os testes leem as funções direto de `noria_core.js`.
- Simuladores antigos da Joyería e da NB Bronze: o comando único `scripts/simulador/simular_tenant.cjs` já atende os dois.
- `scripts/test_noria_dynamic_routing.cjs` testava uma cópia dele mesmo; o caso "empresa sem política" agora usa o roteador real em `test_retail_routing.cjs`.
- Estilos de telas que não existem mais: `styles.css`, quase todo o `dashboard-table.css` e os cartões antigos de `agents.css`.
- Segunda rodada de estilos: cerca de 2.800 linhas em 18 arquivos do painel, a maior parte em `dashboard.css`, `dashboard-responsive.css`, `modals.css` e `kanban.css`. As regras que ficaram têm o mesmo conteúdo e a mesma ordem de antes (comparação automática com o commit anterior).
- Fluxo antigo do Instagram, `docker-compose.local.yml` e `p1_correction.patch`, sem nenhuma referência. Continuam no histórico do Git.

Validação: painel 1.146 testes e compilação sem erro; motor e banco 1.938 testes, 0 falhas. Dashboard, Kanban, Disparos, Agendamentos, Financeiro e Configurações foram abertos em 1440 px (e, menos o Financeiro, também em 390 px): nenhuma classe removida em uso e sem rolagem lateral. Conversas não foi aberta, porque marca a primeira conversa como lida.

## Terceira rodada, 25/12: Gemini, workflows, banco e código (só local)

- **Painel:** os cartões do Kanban redesenhavam todos a cada mudança da tela, porque a hora e os callbacks mudavam sempre. Corrigido: 219 cartões ficaram parados no teste. Quatro telas e o leitor de Excel só são baixados ao abrir (pacote inicial de 1.256 para 1.084 kB). Saíram a tela Funil, sem acesso no menu, e os imports sem uso.
- **Motores:** saíram nomes e uma função sem uso; a regra "esta reescrita pode sair" virou uma função só (`isUsableRewrite`). O adaptador do salão agora diz "Avaliação de…" no pedido de avaliação, como a mensagem do motor.
- **Publicação:** `publicar_nos_montados.cjs` publicava sem a trava de autorização; agora exige `NORIA_PUBLISH_AUTHORIZED=1`. Os publicadores usam a biblioteca comum em vez de cópias.
- **Testes e arquivos:** `test_amount_cases.cjs` só imprimia uma cópia antiga da função; os casos foram para `test_sales_amount_semantics.cjs`. Saíram os prompts v7 a v10 da NB Bronze, iguais ao texto que está nos SQL.

Validação: painel 1.144 testes; motor e banco 1.942 testes, 0 falhas, 21 pulados. Sem Gemini real nesta rodada.

**Gemini:** cerca de US$ 20 por semana, sem desperdício grande. O revisor está em `review_thinking_level = low` na Arte Bronze, I&C e Rharo, mas o [teste de 18/12](../custo_gemini_por_tenant_2026-12-18.md) manda manter `medium`: no `low` ele barrou 8 de 13 rascunhos errados; no `medium`, 13 de 13. Não há registro de quem trocou nem do motivo. Voltar custa cerca de US$ 9 por semana na Arte Bronze (estimativa) e deixa a revisão mais lenta. **Arte Bronze voltou para `medium` em 25/12, em produção, autorizado pelo João** (`clients/arte_bronze/26_revisor_medio.sql`, com rollback). I&C e Rharo seguem no `low`: o teste de 18/12 não os cobriu.

**Banco:** a consulta mais cara procura a mensagem pelo id do WhatsApp lendo um índice inteiro (237 ms, 4.070 chamadas). A proposta `indices_de_mensagens.sql` resolve com a mesma regra de unicidade; testada só em banco local.

## Lista de conversas lenta: aplicado em produção em 25/12

A consulta passou de 8 s e falhou (1 em 20 em 24 horas). Com a autorização do João, foi aplicada a migração `20261225050946_conversation_latest_events_light_indice`. Resultado idêntico (936 conversas da NB Bronze, mesmo resumo). No banco, 0,16 s na repetição e cerca de 3 s na primeira leitura; no painel logado, de 0,7 a 1,3 s em três recargas. Volta: rodar de novo a migração `20261119143447`.

**Por que a primeira leitura leva cerca de 3 s:** é a primeira leitura da tabela de mensagens depois de cerca de um minuto sem uso, com ou sem a função.

| Medição (25/12, 05:33 a 05:34 UTC) | Tempo |
| --- | --- |
| Função, cinco vezes seguidas | 2.974, 142, 166, 155 e 167 ms |
| Função em conexões novas, logo depois | 280 e 161 ms: não é a conexão |
| Conta pura de processador, 40 vezes | 62 a 80 ms: não é o processador |
| Após 1 min parado, leitura simples das mensagens, sem a função | 2.834 ms |
| Função logo em seguida | 193 e 142 ms |

O Postgres não registrou leitura de disco. A explicação provável, ainda não provada, é falta de memória no servidor: parado, o sistema manda parte da memória do banco para o disco. O gráfico de memória e swap no painel do Supabase confirma ou descarta.

## Quarta rodada, 25/12: erros achados na revisão com 10 agentes (só local)

- **Painel:** o rascunho ficava na conversa errada ao trocar de cliente, e erro ao mover card não aparecia. Corrigidos.
- **NB Bronze (CORE):** áudio que não dava para transcrever deixava a cliente sem resposta; agora ela é avisada e a equipe é chamada. Falha passageira do Gemini volta para a fila. As preparações de turno de serviços e varejo viraram uma só (`pipelinePrepareGates`). A auditoria lê "R$ 1.200,00" inteiro.
- **Salões:** a apresentação se perdia quando a resposta era corrigida ou quando saía o texto fixo de dia fechado. Tag antiga de agendamento não grava mais nada em salão sem pedido de agendamento. A decisão de proposta de horário manda ao Gemini só a conversa, sem telefone nem registro interno. Resposta vazia gasta uma tentativa extra, não duas. O rascunho refeito para registrar conta no limite diário. O revisor recebe cada regra uma vez, e não recebe lista de faltas em salão que cobra sinal de todos.
- **Disparadores:** retomada e leitura de pedido de saída tinham limite pequeno, sem controlar o raciocínio, e a resposta podia parar no meio. Os três usam `geminiShortReplyConfig`.
- **Scripts:** a homologação simulada da NB Bronze dava 5 de 17 porque o simulador estava velho, não o motor; agora dá 17 de 17. O teste de cadastro do Wesley entrou na suíte. Saíram cópias do gerador e do comparador.

**Nova conferência, a pedido do João:** comparação de todas as funções de `n8n/sources` e `n8n/code`, fora das regiões comuns. Os grupos de funções iguais caíram de 16 para 6; os que restam são linhas únicas de infraestrutura e uma verificação interna de cada motor. Viraram uma só: o bloqueio de número comercial ou contato salvo (estava 3 vezes), a devolução do turno que falhou, a ocultação de dados pessoais, a detecção de resposta cortada, a conferência de instância (EXTs NORIA e Joyería, entrada do WhatsApp), o acesso ao banco de dois disparadores, o erro de mídia e, na Gênesis, o download de arquivo e o registro de passagem.

Validação: 1.956 testes, 0 falhas, 21 pulados; homologação simulada da NB Bronze, 17 de 17. No Gemini real, só os salões: dia fechado e pedido pendente no I&C, dia fechado no Rharo (o texto fixo saiu com a apresentação). Não testados no Gemini real: retomada, pedido de saída e proposta de horário. Nada publicado; volta por `git revert`.

Prompts no ar lidos por inteiro (seis clientes) e comparados por frases parecidas. Horário, sinal, formas de pagamento e idade batem com o cadastro na Arte Bronze, I&C e Rharo. Não há regra repetida que mude a resposta. Restam:

- Rharo: Claudia até 19h30, com o salão fechando às 19h.
- Rharo e I&C: cópias antigas de prompt em `settings` (7 e 9); Joyería tem uma. Não vão ao Gemini. A limpeza está em `arquivar_copias_antigas_de_prompt.sql`.
- NB Bronze: o v11 no ar ainda traz regras do contrato JSON antigo; o v12 (2.693 caracteres) tira isso, depois de publicar CORE e EXT.
- NORIA: "passar para a equipe quando pedirem uma pessoa" aparece duas vezes, sem contradição.

**Achados que ficaram sem mudança:**

- Os dois motores ainda têm partes parecidas em `callGemini`, `runTurn` e `sendChannelMessage`. As regras são diferentes; unir exige decisão de arquitetura.
- `extractFn` repetido em três testes; `genesis_dialogues_financing.json` sem uso (Gênesis parada).
- EXT da NB Bronze exige `payment.enabled = true`; o CORE aceita a chave ausente quando há Pix configurado.
- NB Bronze: a lista de feriados da taxa está vazia, então a taxa de feriado nunca é cobrada.
- Rharo: a chave Pix do cadastro é fictícia.
- Banco: a política `channel_events_select_member` enfraquece o isolamento por atendente; o módulo "extrator" está em produção sem fonte no git; follow-ups da Joyería não aparecem no painel.

## Quinta rodada, 25/12: erros de Kanban e agendamento (só local)

| Erro | Correção |
| --- | --- |
| Salões: pedido com horário já passado contava como aberto. Se a cliente pedisse outro dia, nada era gravado e a conversa ia para a equipe | O vencido sai do contexto da IA; o pedido novo da mesma pessoa ocupa a linha dele (o índice só admite um pendente por pessoa), sem herdar profissional, observações nem mudança pedida |
| Painel: pedido vencido prendia a conversa em "Confirmar agendamento", na carga e em tempo real | Mensagem posterior ao horário solta o cartão (`movedPastAppointment`), com os botões mantidos |
| Dois motores: "05/01" dito em dezembro virava janeiro do ano atual e era recusado | Sem ano escrito e com mais de seis meses para trás, vale o ano seguinte |
| Painel: a agenda manual salvava fim antes do início (há um caso no I&C, 19/12) | O formulário recusa e explica |

Validação: 1.960 testes da suíte e 1.149 do painel, 0 falhas; homologação simulada da NB Bronze, 17 de 17. Gemini real: uma mensagem no I&C com pedido vencido; o pedido novo foi gravado na linha antiga. O simulador passou a aceitar `pedidos` no cenário.

Limitações: em 25/12 havia 113 pedidos vencidos sem resposta da equipe (Arte Bronze 101, I&C 11, Rharo 1). O código não os encerra; o destino deles é decisão do João. O CORE lê o pedido aberto sem olhar a data, mas nenhum cliente dele usa pedido de agendamento. O agendamento errado do I&C continua no banco.

Volta: `git revert` dos commits desta rodada. Nada publicado.

## Sexta rodada, 25/12: o motivo do erro não chegava (só local)

O n8n entrega ao nó de código só "Request failed with status code N", sem status nem corpo. Os testes simulavam um erro mais completo e passavam sem provar nada; agora usam `scripts/lib/n8n_http.cjs`, que imita o n8n. Os motores, o Roteador, os disparadores e três nós de entrada pedem a resposta inteira e montam o erro num módulo só (`shared/http_exchange.js`).

| Erro | Correção |
| --- | --- |
| Queda passageira do banco ou do Gemini virava revisão; a conversa ficava muda até a equipe encerrar o atendimento (9 casos com erro 400, Arte Bronze 7 e NB Bronze 2, ficaram sem o motivo registrado) | 429 e 5xx voltam para a fila; a recusa do banco é registrada com o motivo |
| Painel recebia "status code 400" em vez de "esse horário já passou" | Recebe o motivo; entraram também "outra pessoa alterou" e "entrega incerta" |
| Escolha do motor e download de mídia não tentavam de novo em 5xx e 429 | Uma segunda tentativa |
| Foto de perfil: contato sem foto (404) contava como falha, e três seguidas pausavam o cliente na rodada | 404 é "sem foto" |
| Mídia descrita de três jeitos; o tamanho ficava 0 em cerca de 3.600 mídias de dez dias | Um módulo só (`shared/message_media.js`). Saiu o `audio_metadata`, que repetia `source_media` |
| Banco sem resposta na reserva da cota travava a conversa | Volta para a fila |
| Entrada (todos os clientes): banco fora do ar por um instante perdia a mensagem antes da fila | Uma segunda tentativa em 5xx e 429 |
| NB Bronze, Joyería e NORIA: queda do banco logo depois de pegar o turno, ou na leitura do cadastro pela EXT, travava a conversa em revisão | Volta para a fila. As duas EXTs usam o mesmo código, `COMMERCIAL_SOURCE_UNAVAILABLE`; até ali só houve leitura, então repetir não duplica nada |
| Salões: ao tirar uma passagem desnecessária, o motor cortava a frase e podia mandar só "Bom dia, amiga!" (Arte Bronze, 25/12, a quem perguntou se estava certo para amanhã; 6 de 7 casos em três semanas) | Sai a correção do revisor ou uma reescrita. Saiu o corte e o campo `handoff_quote` da revisão |
| Edição de mensagem (`[secretencrypted]`) abria turno; a IA dizia "vou ver com a equipe" a quem só corrigiu o texto (181 em 45 dias) | A entrada ignora, como já fazia com os outros tipos de edição. O texto corrigido continua ilegível para nós |
| Foto, PDF ou áudio em conversa temporária chegava ao motor como `[ephemeral]` (7 em 45 dias); o motor não sabia o que era e não transcrevia áudio | Vale o tipo do conteúdo |
| A cópia em alta qualidade de uma foto ou vídeo (`[associatedchild]`, 12 em 45 dias, sempre logo depois da própria mídia) entrava como outra mensagem | A entrada ignora |
| Quatro nós liam as credenciais do WhatsApp do cliente, e os dois disparadores repetiam conferência do canal, envio e gravação da mensagem | `evolutionFor` em `tenant_credentials`; `whatsappSender`, `sendWhatsappText` e `recordSentMessage` em `dispatch_http`. A retomada confere a credencial antes de gastar o Gemini |
| O motor geral guardava uma cópia antiga do pedido de horário dos salões (configuração, prompt, gravação e cancelamento). Nenhum cliente dele usa: só os três salões têm `appointment_request`, e a rota os leva ao motor próprio (0 eventos em 60 dias) | A cópia saiu, com o módulo `appointment_request`. Os casos que só ela testava passaram para o motor dos salões |
| Os dois motores, as fotos de perfil, a mídia recebida e as fotos do caminho antigo liam a credencial do WhatsApp cada um a seu modo; o último usava a credencial geral quando faltava a do cliente e podia enviar pelo número errado (caminho sem uso em 45 dias) | Todos usam `evolutionFor`, em `tenant_credentials`, sem credencial geral. Nos motores, `turnEvolution` também confere a instância da entrada |

No painel saíram o segundo motor de disparo e uma escuta de contatos que nunca avisava.

Limitações: não foi provado no servidor que o n8n respeita `ignoreHttpStatusErrors` nos motores; se ignorar, tudo segue como hoje. Conferir na primeira publicação. Com o tamanho real, o limite de 5 MB por áudio passa a valer antes do download. As conversas já travadas (46 chamados fora da Gênesis) não se soltam com o código: a equipe encerra no painel.

Validação: 1.983 testes de workflows e scripts (21 pulados) e 1.140 do painel, sem falhas; homologação simulada da NB Bronze 18/18. No Gemini real, uma conversa da Arte Bronze ("Ta certo amanhã?" com pedido pendente) saiu completa e com o endereço; nela a IA não tentou passar para a equipe, então a troca do corte pela reescrita está provada só nos testes.

Volta: `git revert` dos commits desta rodada. Nada publicado.

## Sétima rodada, 26/12: hora inventada no pedido dos salões (só local)

Na Arte Bronze, "segunda, mesmo horário" virou pedido para as 15:02, a hora do relógio (final 3498, 21/12). Em 60 dias, 12 de 196 pedidos dos três salões têm uma hora que não aparece em número na conversa. Alguns foram ditos de outro jeito ("oito", "primeiro horário", áudio); em outros a IA escolheu sozinha: "terça de manhã" virou 08:00, "cedinho" virou 06:00 e um pedido sem hora nenhuma virou 12:00.

Causa: o revisor recebia a hora já escolhida e só dizia se a pessoa a tinha dito; com ela à vista, aprovava.

| Correção | Onde |
| --- | --- |
| O revisor não recebe mais a hora: escreve em `stated_time` a que leu na conversa, e o código compara com a do pedido. Vazia ou diferente, nada é gravado e a IA pergunta | `conversation_adapter.cjs` |
| Hora quebrada igual à do relógio (até 10 minutos antes) nunca é gravada | `appointmentTimeCopiedFromClock`, em `salon_engine.js` |

Muda no atendimento: "primeiro horário" e "o mais cedo possível" deixam de virar 05:00 ou 07:00; a IA pergunta a hora.

Validação no Gemini real, uma mensagem por situação: "terça de manhã" (a IA tentou 07:00, foi barrada e perguntou a hora) e "pode ser oito?" (gravou 08:00). O caso "mesmo horário" foi rodado só antes da correção do revisor, e nele a hora inventada passou. Limitação: a pergunta a mais custa duas chamadas ao Gemini no turno.

Volta: `git revert` do commit desta rodada. Nada publicado.

## Oitava rodada, 26/12: "amanhã" perto da meia-noite (workflows só locais)

Na Arte Bronze, 4 clientes disseram "amanhã" entre meia-noite e 1h, ou pouco antes (0569 e 9360 em 23/12; 4850 e 8889 em 21/12), e o pedido saiu para um dia depois do que queriam. Na NB Bronze, o final 4819 (12/12, 0h21) também queria o próprio dia; ali a equipe assumiu antes.

Causas: nos salões, o histórico ia para a IA sem a data de cada mensagem; nos dois motores, "amanhã" de madrugada era contado como o dia seguinte.

| Correção | Onde |
| --- | --- |
| Antes das 5h, "amanhã" sem data nem dia da semana é o dia que está começando | `buildDateContext` (salões) e `servicesMessageDates` (motor geral) |
| Nos salões, mensagem de outro dia, ou da madrugada, leva a data em que foi dita e a data do "amanhã" dela, já calculadas | `messageDay`, em `salon_engine.js` |
| O revisor dos salões segue a mesma regra | `conversation_adapter.cjs` |

Validação no Gemini real, uma mensagem por situação na Arte Bronze: dito à 0h30, dito à tarde e continuado depois da meia-noite, e dito à 0h30 e continuado às 8h; as três gravaram o dia certo. Uma rodada a mais saiu errada porque o cenário estava com horas no lugar de minutos. Na NB Bronze, a conversa respondeu normalmente, mas pediu o serviço antes de consultar a data: lá a data está provada só nos testes.

Também em 26/12, com o pedido do João, o `dev` foi enviado ao GitHub (`45af972` → `95d39d0`) e o painel entrou no ar pelo Vercel. Volta do painel: promover no Vercel a versão de 20/12, `dpl_2LNm8VcXz48LDCbn5xkXfD7hZbqT`.

Volta dos workflows: `git revert` do commit desta rodada. Nenhum workflow publicado.

## Nona rodada, 26/12: respostas do ar × versão nova (só local)

Pedido do João: a versão nova tem de responder no mesmo tom do ar, sem perder conteúdo nem configuração.

**Configurações:** comparadas chave por chave. Nenhum cliente perdeu configuração com efeito.

**Respostas:** 36 perguntas, quase todas reais, em que a IA publicada respondeu (14 Arte Bronze, 7 I&C, 7 Rharo, 8 NB Bronze), repetidas com motor, prompt e horário novos. A Joyería recebe instruções idênticas às do ar e está sem conversa, com o WhatsApp desconectado.

| Perda ou erro achado | Correção | Onde |
| --- | --- | --- |
| Primeira resposta do I&C sem "Boa tarde!" | Sem mensagem anterior, cumprimento não é repetição | `conversation_adapter.cjs` |
| "Tá certo amanhã?" virava pedido novo, e o revisor errava o dia | O revisor recebe a data de amanhã; pergunta sobre a reserva não é pedido novo | `conversation_adapter.cjs` |
| Pedido criado no painel chegava à IA sem dia e hora | Usa os do agendamento | `appointmentRequestSlot`, em `salon_engine.js` |
| Pergunta no texto e outra igual na legenda da imagem (19 de 124 envios no ar) | A do texto sai | `withoutQuestionBeforeFlyer`, em `salon_engine.js` |
| "Primeiro horário" oferecia 05:00, que tem acréscimo | Horário extra só entra se a pessoa pedir | `salonWeeklyHoursLines` |
| Preço do retoque cortado; duas perguntas na mesma correção; horário da Claudia reprovado | Regras do revisor | `conversation_adapter.cjs` |
| Arte Bronze: horário de funcionamento, 2 a 3 sessões, "Boa tarde" na saudação, resposta seca sobre a montagem, "jogar" o bronze para outro dia | Texto | prompt v4.1 |
| Rharo: "não temos esse desconto", retomada da coleta, "o que você espera", quarta da Claudia, público feminino | Texto | prompt v29 |
| NB Bronze: "qual o melhor?" caía na resposta reserva | "Meu bem" no começo não é saudação repetida; pergunta de preferência conta como resposta | `noria_core.js` e prompt v12 |

Gemini real: a primeira passada teve uma mensagem por situação; 18 foram repetidas depois das correções, 7 delas uma terceira vez e 2 uma quarta. Parte do erro de "Tá certo amanhã?" era do simulador, que criava o pedido com segundos quebrados; ele agora usa minuto cheio.

**Tamanho:** os acréscimos passaram do limite de 8.500 caracteres nos prompts v4.1 e v29. Foram enxugados sem tirar regra. A lista de horários extras da Arte Bronze saiu do prompt porque o motor já a envia a partir do cadastro. Três situações com trecho reescrito (montagem, tempo de máquina e quarta da Claudia) tiveram mais uma mensagem no Gemini. A da Claudia teve outra: o revisor tratava sábado, dia aberto, como fechado e trocava a boa resposta pelo texto pronto; a regra `closed_day` agora diz que dia em que o salão abre não é dia fechado.

**Ainda pior que o ar:** no I&C, "18h teria?" (o salão fecha às 18h). A IA pede o nome em vez de dizer que já fecha. O pedido não é gravado: o motor recusa e pede outro horário. Três textos diferentes não mudaram a resposta.

**Publicar junto:** no Rharo, motor, prompt v29 e `rharo/04`, porque a coluna de horário no ar é cópia da do I&C. Os prompts v4.1 e v12 contam com o motor novo.

Volta: `git revert` do commit desta rodada. Nada publicado.

**Em produção, 26/12, a pedido do João:** o I&C abre na segunda, 28/12, das 9h às 18h, fecha de 30/12 a 04/01 e volta na terça, 05/01, como a equipe confirmou. O horário e o texto da IA mudaram juntos (`clients/ic_saloon/34_fim_de_ano_ate_29_12.sql` e `35_volta_05_01.sql`; para desfazer, os `_rollback.sql`, primeiro o 35).

## O que falta

1. **Produção, com autorização:** publicar os três salões; aplicar `rharo/04`, o prompt v29 do Rharo e o v12 da NB Bronze. Antes de voltar a NB Bronze para a V1, desfazer o v12.
2. **Primeira leitura lenta:** conferir memória e swap no Supabase; se confirmar, decidir sobre um servidor com mais memória.
3. **Revisor da IA:** testado em 25/12 no I&C e no Rharo, no Gemini real (3.5 Flash-Lite), com 8 rascunhos errados e 2 certos por cliente, uma rodada por nível. No I&C, nenhum erro chegou à cliente em nenhum dos dois níveis: manter `low`. No Rharo, o `low` deixou sair 3 de 8 erros (10% no Pix, atendimento aos 10 anos, marca L'Oréal) e, ao corrigir outro, falou em horário disponível; o `medium` corrigiu os 8. Recomendação: `medium` só no Rharo. A revisão passa de cerca de 1,4 s para 4,7 s e gasta umas cinco vezes mais tokens de saída. Amostra pequena; aplicar depende de autorização.
4. **Banco:** índice das mensagens (`indices_de_mensagens.sql`), cópias antigas de prompt e permissões repetidas (`permissoes_politicas_e_indices.sql`), com backup antes.
5. **Roteador:** robô antigo, por último.
6. **Duplicações que ficaram:** o painel busca duas vezes a equipe e a configuração do cliente ao abrir; há regras de cliente fixas no código do painel, que precisam ir para a configuração; o salão ainda compara a instância do WhatsApp letra por letra, diferente do CORE.
7. **Confirmar antes de apagar:** ponte de preço do I&C, arquivos do JIW/Telegram, cenários antigos da Joyería e geradores SQL antigos da NB Bronze.

Volta: `git revert` do commit correspondente; nos workflows, republicar a versão anterior; nos prompts, `node scripts/prompt_sql.cjs <cliente> --desfazer`.
