# Arte Bronze

O tenant **Arte Bronze** (Thaís Arte Bronze, clínica de bronzeamento em São Gonçalo) usa os seguintes identificadores:

- `tenant_slug`: `arte_bronze`
- `tenant_id`: `a2defb01-44f8-4eb4-ac28-2b420c995a4c`
- instância Evolution: `testes_arte_bronze`, número 5521994037748
- workflow n8n: `s8PSiFqzw3mMfrjG`

O tenant roda no motor de salão, o mesmo do I&C Salon e do Rharo, pelo perfil `arte_bronze` em [`n8n/sources/salon/tenant_profiles.cjs`](../../n8n/sources/salon/tenant_profiles.cjs). Veja o [README do motor](../../n8n/sources/salon/README.md). Esse perfil tem `addressing: 'feminine'`: o público é feminino, e o revisor aceita “minha maravilhosa” e outros tratamentos no feminino.

Com esse motor, a IA não confirma horário sozinha. Ela registra o pedido e a Thaís aprova pelo painel, como pede o item 36 do questionário.

As regras vêm do [questionário respondido pela Thaís](../../docs/escopo_clientes/arte_bronze/). A NB Bronze serviu de referência de segmento, mas não de motor: a EXT da Núbia é presa ao slug `clinica_nubia_oficial`.

## Arquivos

| Arquivo | O que faz |
| --- | --- |
| [`01_onboarding.sql`](01_onboarding.sql) | Cria o tenant desligado. Inclui configurações, prompt `arte_bronze_recepcao_v1`, catálogo com 11 itens, Kanban com 10 colunas, canal, equipe (Thaís), fila de turnos, origem de ingress e follow-up desligado. |
| [`01_onboarding_rollback.sql`](01_onboarding_rollback.sql) | Desfaz o onboarding. Só funciona antes de haver conversas reais. |
| [`02_ativar.sql`](02_ativar.sql) | Liga a IA e a origem de ingress. |
| [`02_desligar.sql`](02_desligar.sql) | Desliga a IA e a origem de ingress, sem apagar dados. |
| [`11_saudacao_e_sinal_v25.sql`](11_saudacao_e_sinal_v25.sql) | v2.5, aplicada em 09/12: saudação de primeira vez (`first_contact_greeting`), cliente conhecida, sinal em 3 etapas (`appointment_request.deposit_after_availability` e `deposit_request_template`). |
| [`12_flyers_arte_bronze.sql`](12_flyers_arte_bronze.sql) | v2.6, aplicada em 09/12: 4 flyers em `settings.flyers` e `payment.confirmation_flyer_id`. |
| [`13_flyer_precos_arte_bronze.sql`](13_flyer_precos_arte_bronze.sql) | **Aplicada em 09/12/2026 (17:28 UTC).** Marca `shows_prices` no flyer `tabela_precos`: o revisor do repositório não manda essa tabela junto da correção de um preço não pedido. Não mudou `prompt_revision` (continua `arte_bronze_recepcao_v2_6_flyers`). |
| [`14_promocao_do_mes_com_flyer.sql`](14_promocao_do_mes_com_flyer.sql) | **Aplicada em 09/12/2026 (22:51 UTC).** v2.7, pedido da Thaís de 09/12: pergunta de preço abre com “Vou te passar a nossa promoção do mês ❤️”, leva os flyers e pergunta a máquina, o dia e o horário. Depende do motor de salão com `send_before`. |
| [`04_fim_black.sql`](04_fim_black.sql) | **Aplicada em 10/12/2026 (11:13 UTC).** v3: fim da Black, preços da Tabela de Dezembro, horários extras e acréscimo de R$ 10. Depende da 15, do motor com o aviso de horário extra e da imagem no Storage. |
| [`15_video_combo_chora_boy.sql`](15_video_combo_chora_boy.sql) | **Aplicada em 10/12/2026 (00:47 UTC).** v2.8, pedido do João de 09/12: a primeira pergunta sobre o Combo Chora Boy leva o link do vídeo. Depende do motor que não lê o código do link como preço. |
| [`16_tom_da_thais.sql`](16_tom_da_thais.sql) | **Aplicada em 12/12/2026.** v3.1, pedido do João de 12/12: tom das conversas reais da Thaís. Só o tom muda; nada de regra, preço, flyer, sinal ou horário. Roda sobre a v3 (md5 do prompt conferido). |
| [`17_flyer_tabela_dezembro_v3.sql`](17_flyer_tabela_dezembro_v3.sql) | **Aplicada em 12/12/2026.** Flyer novo da Tabela de Dezembro (`tabela_dezembro_v3.jpg`), igual ao da Thaís: sem a Intensificação de máquina, que sai do catálogo (desativada). O prompt não muda. |
| [`18_sem_maravilhosa.sql`](18_sem_maravilhosa.sql) | **Aplicada em 12/12/2026.** v3.2, pedido do João: “maravilhosa” sai do prompt (só fica a proibição), da saudação de primeira vez (agora “Oi, amiga!”) e do campo `tone`. |
| [`19_intensificacao_maquina_equipe.sql`](19_intensificacao_maquina_equipe.sql) | **Aplicada em 12/12/2026.** v3.3: pergunta sobre a Intensificação de máquina passa para a equipe, sem o preço da Intensificação no lugar. |
| [`20_whatsapp_sem_dois_pontos.sql`](20_whatsapp_sem_dois_pontos.sql) | **Aplicada em 12/12/2026.** v3.4: saudação de primeira vez em fala de WhatsApp, sem dois-pontos (prompt, legenda da tabela e confirmações). A abertura da promoção do mês e a tabela passam a sair em toda primeira pergunta de preço. |
| [`21_saudacao_inteira.sql`](21_saudacao_inteira.sql) | **Aplicada em 12/12/2026.** v3.5: corrige a 20, que fez o redator responder só “Oi, amiga, boa tarde!” para cliente nova. |
| [`22_flyers_da_confirmacao.sql`](22_flyers_da_confirmacao.sql) | **Aplicada em 15/12/2026.** Pedido da Thaís de 14/12: os quatro flyers saem juntos depois da confirmação do sinal. Depende das 4 imagens no Storage e do roteador que aceita lista em `payment.confirmation_flyer_id`. |

### Flyers da confirmação do sinal (22, 14/12/2026)

A Thaís testou a confirmação em 14/12 e mandou um áudio: “na finalização do atendimento, tem mais informações para enviar depois desse flyzinho que vocês enviaram (...) é para ir tudo junto”. Junto vieram quatro imagens.

- **O que sai depois do texto da confirmação, nesta ordem:** aviso importante, endereço, informativo de fim de ano e o que trazer. Para mudar a ordem, basta mudar a lista em `payment.confirmation_flyer_id`.
- **Atualizadas:** endereço e aviso, com o mesmo conteúdo em resolução maior.
- **Novas:**
  - `informativo_fim_de_ano`: sai só na confirmação e vence em 31/12/2026. A IA não o envia.
  - `o_que_trazer`: sai na confirmação e também quando a cliente perguntar o que levar.
- **Roteador (`Executar Comando1`, compartilhado por todos os tenants):**
  - `payment.confirmation_flyer_id` e `appointment_request.deposit_request_flyer_id` aceitam um id ou uma lista. Só a Arte Bronze usa esses campos.
  - Um flyer que falha não segura os outros nem desfaz a confirmação.
  - **Defeito corrigido:** o flyer da confirmação chegava à cliente, mas não aparecia no painel. Ele repetia o `command_id` do texto, e o banco só aceita um evento por comando (409 em 14/12, 20:38 UTC).
  - O evento do flyer é gravado sem `handoff`. Com `handoff`, ele viraria o último controle da conversa, sem origem comprovada, e a mensagem seguinte da cliente pararia em `TURN_CONTROL_ORIGIN_REQUIRED`. A IA continua pausada pelo evento da confirmação.
- **Texto repetido:** a mensagem da confirmação já lista o que trazer, igual ao flyer novo. A Thaís não pediu para mudar, então o texto ficou.
- **Gemini real (15/12), configuração candidata só em memória, 13 chamadas:**
  - “O que eu preciso levar?”: texto e flyer novo.
  - Marquinha para o ano novo: só texto, sem o informativo.
  - Preço e endereço: os mesmos flyers de antes.
- **Publicação (15/12/2026, cerca de 13:13 UTC, autorizada pelo responsável), nesta ordem:**
  1. imagens no Storage, sem sobrescrever: `endereco_v2.jpg`, `aviso_sem_remarcacao_v2.jpg`, `informativo_fim_de_ano.jpg` e `o_que_trazer.jpg`, conferidas por md5 no link público;
  2. roteador `3N5oN6sxtir9lFrA`, só o nó `Executar Comando1`: `3181fb83` → `4dff779a`;
  3. SQL 22. O prompt continua com o md5 `097441a6…`.

  A ordem importa: com o roteador anterior, a lista não enviaria flyer nenhum. O envio real dos quatro pelo WhatsApp ainda depende de um teste com uma confirmação de sinal.
- **Rollback:** `22_flyers_da_confirmacao_rollback.sql`, que serve com qualquer versão do roteador. Só depois dele é seguro voltar o roteador para a `3181fb83`.

### Tom da Thaís e flyer novo (v3.1 a v3.3, 12/12/2026)

Base: 4 conversas reais da Thaís no WhatsApp (14/11 a 11/12). Ela chama todas de “amiga”, responde em uma linha, não se apresenta para quem volta, não faz propaganda e quase não usa emoji. A IA falava “minha maravilhosa”, em 2 a 3 frases e com até 2 emojis.

- **Prompt:** só ATENDIMENTO, PRIMEIRA RESPOSTA e EXEMPLO DE TOM mudam. De O ESPAÇO em diante o texto é igual ao da v3. O prompt passa de 9.996 para 10.263 caracteres: o João liberou crescer um pouco, e o teste limita em 10.700.
- **Textos fixos:** recibo do pedido, confirmação do horário, recebimento e confirmação do sinal e mensagem de falha trocam “maravilhosa” por “amiga” no começo. O resto do texto fica igual. A saudação de primeira vez (texto da Thaís para cliente nova) e o texto do sinal com o Pix não mudam.
- **Fica de fora do jeito dela:**
  - “Temos sim” e “tenho 10:00” afirmam vaga, e a IA não vê a agenda.
  - “vc”, “bom diaaa” e “Oii” o motor trata como erro de português.
- **Gemini real (12/12), cópia de produção da v3:** primeiro contato com preço, agendamento em duas etapas, retomada em outro dia e diferença entre as máquinas. O vocativo saiu “amiga” e as respostas curtas, do pedido ao recibo. A pergunta de preço não traz o valor no texto, só na tabela, e a v3 faz igual no mesmo cenário.
- **“maravilhosa” (18):** a pedido do João, saiu também do prompt, da saudação de primeira vez e do campo `tone`. No prompt, a palavra só aparece para proibir. Fora das cópias de rollback, nenhum outro texto do tenant a tem.
- **Flyer novo (17):** o flyer novo da Thaís tem os mesmos 13 valores e horários extras da v2, mas não tem a Intensificação de máquina.
  - A imagem foi para `product-catalog/arte_bronze/flyers/tabela_dezembro_v3.jpg` (311.512 bytes, sem sobrescrever). A v2 continua no Storage para o rollback.
  - O item `intensificacao_maquina` foi desativado: o catálogo ativo ficou igual à imagem.
  - O flyer novo tem “certega” no lugar de “certeza” no aviso do sinal, como a Thaís mandou.
- **Intensificação de máquina (19):** depois da 17, o Gemini real respondeu “A Intensificação é R$ 30,00” a quem perguntou da de máquina. Agora a pergunta vai para a equipe.
- **Publicação (12/12/2026, cerca de 18:50 a 19:00 UTC), nesta ordem:**
  1. imagem v3 no Storage;
  2. SQL 16 (md5 `2f90f06e…` → `37ec72bd…`);
  3. SQL 17;
  4. SQL 18 (→ `87458743…`);
  5. SQL 19 (→ `8bb4e5de…`, 10.408 caracteres).

  Nenhum workflow foi republicado: só mudaram a configuração e o catálogo do tenant.
  - Conferência às 19:00 UTC (`publish_exports_by_id.cjs check --only=s8PSiFqzw3mMfrjG`): a versão ativa `ce9d2ec3` é igual ao export do `dev`.
  - O gerador também não muda esse export.
  - O `dev` foi enviado ao GitHub em seguida (`cfd468d..d7e3c94`).
- **Gemini real com a configuração de produção (cópia atualizada depois das SQLs):** 9 mensagens de cliente.
  - Cliente nova: “Oi, amiga!” com o texto da Thaís.
  - Preço da 360: comparativo e tabela nova.
  - Agendamento: “Me fala, amiga…” e recibo com “amiga”.
  - Endereço: texto e flyer.
  - Insegurança e “Obrigada”: respostas curtas.
  - Intensificação de máquina: passou para a equipe, depois da 19.
- **Ponto em aberto:** o catálogo descreve a Intensificação só como “Intensificação do bronze, 15 minutos, única opção para gestantes”. A IA não sabe explicar o que é, nem a diferença para a sessão na máquina. Falta a explicação da Thaís.
- **Sem dois-pontos e abertura da promoção (20, aplicada às 19:47 UTC, md5 `8bb4e5de…` → `be3d474a…`):**
  - O João achou a saudação com “cara de IA” e com dois-pontos. Os dois-pontos vinham do exemplo de tom, da saudação e da legenda da tabela.
  - O redator (`gemini-3.5-flash-lite`) às vezes respondia só o valor, sem a abertura e sem a tabela, também na v3.3. A orientação do flyer da tabela passou a trazer a frase exata da abertura, e o prompt ganhou um exemplo de preço sem a tag.
  - Gemini real antes de aplicar: abertura e tabela em 16 de 16 primeiras perguntas de preço; segunda pergunta só em texto, sem reenviar a tabela.
  - Teto de teste do prompt: 10.800 caracteres.
- **Saudação inteira (21, aplicada às 19:56 UTC, md5 `be3d474a…` → `097441a6…`):** com a produção na v3.4, o redator respondeu só “Oi, amiga, boa tarde!” (3 de 3), copiando o exemplo que a 20 pôs na regra.
  - A 21 tira esse exemplo e o da cliente já conhecida (“Me fala, como posso te ajudar?”).
  - Gemini real antes de aplicar: saudação inteira em 4 de 4. Com a cópia atualizada depois de aplicar: 2 de 2.
  - Nenhuma cliente real escreveu entre a 20 e a 21.
  - Flyers conferidos com a produção na v3.4 (tabela com comparativo, comparativo sozinho e endereço): os três saíram.
- **Lição:** o redator flash-lite copia ao pé da letra qualquer exemplo entre aspas do prompt. Exemplo novo precisa ser a resposta inteira desejada, e toda mudança de prompt precisa rodar o primeiro contato também.
- **Rollback, na ordem inversa:**
  1. `21_saudacao_inteira_rollback.sql`;
  2. `20_whatsapp_sem_dois_pontos_rollback.sql` (volta prompt, saudação, flyers e os objetos `appointment_request` e `payment` inteiros);
  3. `19_intensificacao_maquina_equipe_rollback.sql`;
  4. `18_sem_maravilhosa_rollback.sql`;
  5. `17_flyer_tabela_dezembro_v3_rollback.sql` (volta a imagem v2 e reativa o item);
  6. `16_tom_da_thais_rollback.sql` (volta o prompt da v3 e os objetos `payment` e `appointment_request` inteiros, além de `fallback_message`).

  Cada rollback recusa rodar fora de ordem.

### Tabela de Dezembro (v3, 10/12/2026)

A Thaís testou em 09/12 um pedido para sábado, 12/12, e a IA passou R$ 110,00 (Black). Ela pediu, por áudio, os valores da tabela nova para quem marca depois de 10/12 e um aviso do acréscimo de R$ 10 às 5h, 6h, 20h30, 21h e 22h.

- **Preços:** os 13 valores de serviço da imagem batem com a 04, e o teste da 04 compara a tabela inteira. Os valores de sinal (R$ 20 e R$ 50) não são ditos pela IA: a equipe informa.
- **Horário extra:** a imagem que estava no Storage dizia 20:00. A nova diz 20:30, igual ao áudio. O pedido para as 20h é recusado, porque o expediente termina às 20h.
- **Aviso do acréscimo:** a trava de preço não deixa a IA escrever um valor que a cliente não perguntou. Por isso o aviso sai no recibo do pedido (`business_hours.extra_hours.notice_template`, com o valor de `surcharge_brl`), como texto fixo. Se a cliente perguntar quanto é, a IA responde pelo item `acrescimo_horario_extra` do catálogo. A IA não soma o acréscimo ao preço.
- **Tabela no meio do pedido:** com dia e hora já ditos, a tabela saía e a legenda perguntava tudo de novo. A orientação do flyer agora dispensa a tabela nesse caso.
- **Validade:** o flyer sai em 31/12. Os preços do catálogo e os horários extras continuam até uma nova SQL.
- **Intensificação de máquina (R$ 20):** a 04 cria o item. Sem ele, a IA respondia os R$ 30 da Intensificação (Gemini real, 10/12). Falta a Thaís explicar a diferença entre as duas: perguntada, a IA comparou a Intensificação com a sessão de máquina. Para gestante, a IA disse que não pode e ofereceu a Intensificação, como manda o prompt.
- **Ordem:** motor (`extraTimeNotice` em [`salon_engine.js`](../../n8n/sources/salon/salon_engine.js)), imagem em `product-catalog/arte_bronze/flyers/tabela_dezembro_v2.jpg` e a 04, que recusa rodar sem a imagem.
- **Gemini real (10/12):** 24 conversas com a configuração de dezembro. Todos os preços da tabela foram perguntados e saíram certos; o único erro foi o da Intensificação de máquina, corrigido e retestado. O aviso saiu nos 2 pedidos em horário extra feitos com o motor novo. Em 1 de 4 perguntas gerais de preço, a pergunta saiu no texto e na legenda.

**Publicação (10/12/2026, 11:12–11:13 UTC; 08:13 em Brasília).** Motor, imagem e SQL 04, nessa ordem:

- Workflow `s8PSiFqzw3mMfrjG`: `92224f0b` → `ce9d2ec3`, só o nó `CORE | Motor conversacional`. I&C Salon e Rharo continuam na versão anterior do mesmo motor.
- Prompt no banco igual ao testado (md5 `2f90f06ef5c24a51c40fa7ff67e33468`); flyers, horários e catálogo também. A configuração e o catálogo dos outros tenants não mudaram.
- Gemini real com a configuração de produção: 4 conversas, com os preços da tabela, a Intensificação de máquina por R$ 20 e o aviso de R$ 10 no pedido das 20h30.
- Rollback, nesta ordem: `04_fim_black_rollback.sql` e, se preciso, o backup do workflow em `.local/deploy_backups/2026-12-10T11-12-33-284Z` (pasta da worktree `arte-flyer-preco`). O rollback devolve os preços da Black.

### Vídeo do Combo Chora Boy (v2.8, 09/12/2026)

- O link usado é `https://www.instagram.com/reel/DX9hJyTB5aY/`. A forma `/reels/` abre o mesmo vídeo para quem está logado, mas, sem login, mostrou vídeos de outros perfis.
- “Como é” e “como funciona” o combo: o vídeo basta, e a IA continua atendendo. “O que vem no combo” continua indo para a equipe, agora com o vídeo na mesma mensagem. A IA não descreve o conteúdo.
- O código do link tem algarismos, e o auditor de preço os lia como valor: uma resposta certa de “30% de sinal” com o link virou “A equipe confirma o valor certinho”. `hasPriceCandidate` ([`price_guard.cjs`](../../n8n/sources/salon/price_guard.cjs)) agora ignora links; valor fora do link continua conferido.
- Revisão do motor e do prompt (09/12), cada ponto reproduzido no Gemini real antes da correção:
  - **Tabela repetida:** na segunda pergunta de preço, a IA mandava a tabela de novo. O motor listava o flyer com a orientação de envio e, abaixo, dizia para não reenviar. Agora o flyer já enviado sai da lista de ativos e fica só com o título; pedido de reenvio continua funcionando.
  - **Flyer sem título:** o revisor o tratava como indisponível, mas o motor o enviava. Agora o revisor o recebe pelo id. Nenhum flyer da Arte Bronze estava nesse caso.
  - **Sinal “parcelado em 2x”:** a nota dos combos dizia “Sinal de 30% do valor. Pode ser parcelado em até 2x.”. O prompt agora separa os dois; a 04 grava a nota corrigida.
  - **`promocao_black` sem o combo:** a orientação citava só as máquinas, e o preço do combo saía sem a imagem.
  - **“Quanto é?” depois do combo** trazia só o preço das máquinas. Agora traz os combos.
  - “Outro tipo de bronze” estava em duas seções e ficou em uma.
- Gemini real, três últimas rodadas (hoje e dezembro): o link foi em 34 de 34 primeiras perguntas sobre o combo.
- Limitação conhecida: às vezes o auditor de preço junta dois valores em um trecho e reprova uma resposta certa. A proteção reescreve com os valores do catálogo, e a resposta pode sair mais curta.

**Publicação (10/12/2026, 00:47 UTC; 09/12, 21:47 em Brasília).** Primeiro o motor, depois a SQL 15:

- Workflow `s8PSiFqzw3mMfrjG`: `1bd6b967` → `92224f0b`, só o nó `CORE | Motor conversacional`. I&C Salon e Rharo continuam na versão anterior do mesmo motor.
- Prompt e orientações dos flyers no banco iguais aos testados (prompt md5 `aa9140af2298b90dbcf643023343aa78`); os anteriores estão em `settings.arte_bronze_v28_rollback`.
- Rollback, nesta ordem: `15_video_combo_chora_boy_rollback.sql` e, se preciso, o backup do workflow em `.local/deploy_backups/2026-12-10T00-47-04-567Z` (pasta da worktree `arte-flyer-preco`). Depois da 04, rode antes `04_fim_black_rollback.sql`.

### Pergunta de preço com flyer (v2.7, 09/12/2026)

Às 16:31 de 09/12, já com o motor do repositório no ar, a Thaís mandou “Bom dia / Gostaria de saber o valor?” e recebeu diferenciais e valores em texto, sem cumprimento e sem flyer. As causas:

- `tabela_precos` só vale a partir de 11/12 (mostra R$ 65 e R$ 130; a Black, R$ 60 e R$ 110, vai até 10/12), e o gatilho só pedia o envio quando a cliente falasse em “tabela”.
- O prompt mandava citar diferenciais antes do preço.
- O motor proibia cumprimentar em qualquer conversa com histórico, mesmo retomada dias depois.

O que muda:

- **Até 10/12:** valores no texto e o flyer `promocao_black` (a imagem do comparativo), que vence sozinho.
- **A partir de 11/12:** comparativo e Tabela de Dezembro, com a pergunta na legenda da tabela.
- A orientação de cada flyer fica no `trigger_hint`, que a IA só vê com o flyer válido. Com a condição escrita no prompt, o Gemini real pedia a tabela fora da validade e a cliente ficava sem valor.

**Prompt enxuto.** A v2.7 troca o prompt inteiro: de 14.824 para menos de 10 mil caracteres, antes e depois da 04 (o teste da 14 confere o limite). Saiu só o que tinha outro dono ou aparecia duas vezes:

| O que saiu | Onde está agora |
| --- | --- |
| Duração, descrição das máquinas, prazo da manutenção, valor por pessoa das amigas e a Black | Catálogo (`description` e `notes`) |
| Status do sinal, telefone opcional, quando usar a saudação de primeira vez, datas técnicas | Motor e revisor |
| Combo, lactante, outro tipo de bronze e serviço que não fazemos, em duas ou três seções | Uma seção só |
| Horários da semana da Black | Já passaram; 10/12 é o horário normal, e `business_hours.date_hours` continua |

Recusas, sinal, cancelamento, cuidados de saúde e casos de passagem continuam no prompt: o revisor lê o prompt, mas não lê o motor nem o catálogo. A 14 só roda se o prompt em produção for exatamente o da v2.6 (md5).

**Publicação (09/12/2026, 22:50–22:52 UTC).** Primeiro o motor, depois a SQL 14:

- Workflow `s8PSiFqzw3mMfrjG`: `42aa22e7` → `1bd6b967`, só o nó `CORE | Motor conversacional`. I&C Salon (`8d0a9f2e`) e Rharo (`8a3f63a3`) continuam na versão anterior do mesmo motor.
- Prompt no banco igual ao testado (md5 `0f1d7b0076bdf219ca5129a879712711`); o anterior está em `settings.arte_bronze_v27_rollback`.
- Limitação conhecida: até 10/12, o Gemini às vezes responde os valores sem pedir o flyer `promocao_black` (1 em 8 na última rodada). A partir de 11/12 a tabela saiu em todas as 5 perguntas simuladas.
- Rollback, nesta ordem: `14_promocao_do_mes_com_flyer_rollback.sql` e, se preciso, o backup do workflow em `.local/deploy_backups/2026-12-09T22-50-37-906Z` (pasta da worktree `arte-flyer-preco`).

## v2.5 e v2.6 (09/12/2026)

A v2.5 e a v2.6 foram feitas e publicadas fora do repositório, a partir do pacote `arte_bronze_workflows_publicados_2026-12-08` na Área de Trabalho. Em produção ficaram os workflows `s8PSiFqzw3mMfrjG` (`dacba387`) e `3N5oN6sxtir9lFrA` (`c6871f83`), os SQLs 11 e 12, os 4 flyers no bucket `product-catalog` (`arte_bronze/flyers/`) e 6.927 contatos da agenda da Thaís em `contacts.metadata.known_client = true` (`source_channel = 'vcf_import'`). O código foi portado para as fontes do repositório em 09/12, de forma genérica: cada recurso só liga quando a configuração do tenant pede.

**Publicação do repositório (09/12/2026, 17:28–17:33 UTC).** Com a SQL 13 aplicada, o motor de salão do repositório substituiu o do pacote, com `scripts/publish_exports_by_id.cjs` (backups e recibos em `.local/deploy_backups/`):

| Workflow | Versão anterior → nova | O que mudou |
| --- | --- | --- |
| Arte Bronze `s8PSiFqzw3mMfrjG` | `dacba387` → `42aa22e7` | Nó `CORE \| Motor conversacional` |
| Roteador `3N5oN6sxtir9lFrA` | `c6871f83` → `3181fb83` | Só o nó `Executar Comando1` (`--nodes`) |
| I&C Salon `yxdKP0PeskDMUFSo` | `607ef1fd` → `8d0a9f2e` | Nó `CORE \| Motor conversacional` |
| Rharo `dH6kDxJtiAIKjK0r` | `90bc7676` → `8a3f63a3` | Nó `CORE \| Motor conversacional` |

- A correção do Ian de 06/12 (`4320bc3`, auditor de preço só com algarismo que pode ser valor) já estava no ar e faltava no `dev` local. Ela foi trazida antes, no `ac812e8`.
- Antes de publicar, o Gemini real testou o reenvio do endereço, um turno com "máquina 360, amanhã umas 9" e um pedido de preço no I&C Salon e na Rharo. Depois, o código ativo ficou igual ao export local nos três salões, sem execução com erro.
- Ficaram fora, por serem de outras frentes: o nó `Processar Mensagens de Agendamento` e a mudança em `Registrar Mensagem na Fila` do roteador, e o motor do CORE `mlKNPv862H2g3Gap`.
- Rollback: restaurar no n8n o backup de cada workflow em `.local/deploy_backups/2026-12-09T17-29-47-121Z` (Arte Bronze), `2026-12-09T17-30-00-205Z` (roteador) e `2026-12-09T17-33-07-915Z` (I&C Salon e Rharo). A SQL 13 tem rollback próprio.

## Ativação

1. Configurar as variáveis no `noria-ingress-artebronze` (Easypanel), e também no n8n e no n8n-runner, com o sufixo `_ARTE_BRONZE`. Depois reiniciar os três. Os valores secretos ficam fora do Git.
2. Rodar `01_onboarding.sql` no SQL Editor do Supabase.
3. Conferir `GET /healthz` do ingress.
4. Rodar `02_ativar.sql` e testar pelo WhatsApp.

Já feito em 04/12/2026:
- O workflow `s8PSiFqzw3mMfrjG` foi publicado e ativado.
- O ramo `arte_bronze` foi incluído no nó "CORE | Motor conversacional único" do roteador. A versão anterior do roteador era `7743bd17`.
- O webhook da instância aponta para `https://auton8n-noria-ingress-artebronze.tplv5d.easypanel.host/ingress`, com cabeçalho `Authorization`, `MESSAGES_UPSERT`, sem base64.

**Rollback do n8n:**
- Republicar o roteador sem o ramo `arte_bronze`, ou seja, voltar a expressão do nó ao estado com só `ic_salon` e `rharo`.
- Desativar `s8PSiFqzw3mMfrjG`.

## Ajustes de 04/12/2026 (v2) e fim da Black

[`03_ajustes_divulgacao.sql`](03_ajustes_divulgacao.sql) leva o prompt para `arte_bronze_recepcao_v2_divulgacao`. As fontes foram as artes de divulgação da Thaís e as respostas do Shtorache. O rollback está em [`03_ajustes_divulgacao_rollback.sql`](03_ajustes_divulgacao_rollback.sql).

- **Preços:** passam a ser os da promoção Black, prorrogada até 10/12/2026.
- **Manutenção:** separada por máquina (Express R$ 50,00, 360 R$ 90,00).
- **Pix:** chave 21995443348, que é o WhatsApp da arte, com titular Thaís Souza.
- **Duração:** 15 minutos para o clareamento dos pelos e para a intensificação.
- **Idade:** a partir de 14 anos.
- **Feriados:** nenhum dia fechado.
- **Endereço:** Lote 26, como na arte, e as linhas de ônibus 12, 12C, 17B e 492.
- **Máquinas:** os diferenciais de cada máquina entram no prompt.
- **Item 52:** a IA diz que alguém da equipe vai continuar o atendimento e passa a conversa, sem recusar ninguém.

[`05_sinal_combos_horarios_black.sql`](05_sinal_combos_horarios_black.sql) leva o prompt para a v2.1 (`arte_bronze_recepcao_v2_1_black`). O rollback está em [`05_sinal_combos_horarios_black_rollback.sql`](05_sinal_combos_horarios_black_rollback.sql).

- **Sinal dos Combos Chora Boy:** 30% do valor. Na Black fica R$ 27,00 e R$ 45,00; depois, R$ 30,00 e R$ 48,00.
- **Horários especiais da semana da Black:** cadastrados como exceção por data em `business_hours.date_hours`:
  - 05/12: 07 às 19h
  - 06/12: 07 às 12h
  - 07/12: 07 às 19h
  - 08/12: 07 às 13h
  - 09/12: 07 às 14h
  - 10/12: 07 às 20h
- **Suporte no motor:** o `date_hours` veio com esta mudança. Funciona assim:
  - a data especial prevalece sobre o feriado e o dia da semana;
  - um pedido fora desse horário não é gravado;
  - o revisor recebe as datas futuras.
  - Só o workflow da Arte Bronze foi republicado (versão `ca280077` em 05/12/2026; a anterior era `927a271a`). Tenants sem `date_hours` não mudam.

[`06_sinal_sem_reais.sql`](06_sinal_sem_reais.sql) leva o prompt para a v2.2 (`arte_bronze_recepcao_v2_2_sinal`). O rollback está em [`06_sinal_sem_reais_rollback.sql`](06_sinal_sem_reais_rollback.sql).

- **Problema (teste de 05/12):** a cliente perguntou o preço da 360. O rascunho deu os R$ 110,00 e também “o valor regular é R$ 130,00”, que estava nas notas do catálogo. O auditor de preço (`n8n/sources/salon/price_guard.cjs`) só aceita o preço cadastrado do serviço e reprova sinal em reais. A reescrita não coube no prazo, saiu o texto padrão “A Thaís confirma o valor certinho” e a conversa seguiu para o agendamento sem o preço.
- **Correção:** nada que a IA lê traz valor regular nem sinal em reais (prompt, `payment.deposit_rule` e notas do catálogo). Nos combos, o sinal é dito como 30%. Nas máquinas, a IA diz que há sinal e que a Thaís envia o valor junto com o Pix.
- **Regra para o futuro:** nas notas do catálogo, não escreva nenhum valor em reais além do preço do próprio serviço.
- **Segundo problema (mesmo dia, já com a v2.2):** o rascunho “Nossa Máquina 360 é ..., tudo isso por R$ 110,00” também foi recusado. O auditor isolou a cifra num trecho próprio, longe do nome do serviço, e a guarda não achava “Máquina 360” nesse trecho. A guarda (`n8n/sources/salon/price_guard.cjs`, commit `7b7465e`) agora procura o nome na frase inteira do trecho de preço. Outro serviço na mesma frase ainda torna o preço ambíguo.
  - Só o workflow da Arte Bronze foi republicado: versão `2df3eae4` em 05/12/2026, a anterior era `ca280077`.
  - O I&C Salon e o Rharo recebem a correção na próxima publicação deles.

[`07_prompt_revisado.sql`](07_prompt_revisado.sql) leva o prompt para a v2.3 (`arte_bronze_recepcao_v2_3_revisado`), com o prompt revisado por inteiro. O rollback está em [`07_prompt_revisado_rollback.sql`](07_prompt_revisado_rollback.sql).

- **Aplicado em produção em 06/12/2026, às 04h19,** com autorização do João. Até então o ar ainda estava na v2.2.
- **Conferência:**
  - o hash do prompt bate com o deste arquivo;
  - o v2.2 ficou guardado em `arte_bronze_v23_rollback`;
  - as duas notas do catálogo passaram a dizer “a equipe informa o valor do sinal”.
- **Antes de aplicar, no simulador:** a v2.3 corrigiu a recusa da unha e a apresentação da primeira mensagem, sem regressão ([avaliação](simulador/avaliacao_gemini_real_2026-12-05.md)).
- **Próximos passos:** o fim da Black e as frases fixas seguem o [plano de 06/12](../../docs/operations/planos/plano_fim_black_e_frases_fixas_arte_bronze_2026-12-06.md).

[`09_manutencao_360_black.sql`](09_manutencao_360_black.sql) marca a Manutenção Máquina 360 como preço da Black. A nota dizia “Valor fixo de R$ 90,00” e passou a dizer “Valor da promoção Black, válido até 10/12, para retorno de 3 a 15 dias.”. O rollback está em [`09_manutencao_360_black_rollback.sql`](09_manutencao_360_black_rollback.sql).

- **Aplicado em produção em 06/12/2026, às 04h45** (07h45 UTC), com autorização do João.
- **Conferência:**
  - a nota é a do arquivo, o preço continua 90,00 e o item segue ativo;
  - as outras 11 linhas do catálogo do tenant têm a mesma impressão de antes;
  - as pré-condições do `04` seguem valendo: o prompt está na v2.3, ainda não existe `arte_bronze_v3_rollback` e as duas linhas da Black aparecem uma vez cada.
- **Depois do `04`:** o item continua ativo em R$ 90,00, como na Tabela de Dezembro, e a nota deixa de citar a Black.

O teste das 01h de 05/12 (“Quero fazer a unha do pé”) mostrou quatro problemas:

- **Serviço que o espaço não faz:** o prompt mandava não dizer que o espaço não faz. A recusa da IA foi trocada por “vou pedir para a equipe confirmar” e a conversa passou para a equipe.
  - Agora o prompt diz que o espaço faz só bronzeamento (item 9 do questionário) e lista o que não faz: unha, cabelo, sobrancelha, cílios, depilação, maquiagem, limpeza de pele, massagem, drenagem, outros serviços de estética e venda de produtos.
  - A IA responde sozinha, sem passar para a equipe.
  - Outro tipo de bronze que não está no catálogo (a jato, autobronzeador, fita) vai para a equipe.
- **Aviso fora de hora:** a resposta abriu com “A equipe ainda vai confirmar o horário” sem haver horário. A “regra prioritária” no topo do prompt saiu de lá. O aviso agora fica na coleta do agendamento, só na resposta logo depois de a cliente dar dia e hora.
- **Thaís em terceira pessoa:** a IA se apresenta como Thaís (item 44), mas o prompt e os textos diziam “vou pedir para a Thaís”. Agora o que depende de alguém do espaço é “a equipe”. Isso vale para o prompt, os textos de agendamento, a mensagem de falha, o texto de preço, a regra do sinal e as notas do catálogo.
- **Termos do bronze:** a cliente perguntou “Marquinha de que?”. A IA explica os termos do bronze quando a cliente não entende, e a primeira mensagem diz que é um espaço de bronzeamento.

**Cumprimento de madrugada:** o motor dizia “bom dia” à 1h. Agora o bom dia vai das 5h às 12h, e antes das 5h é boa noite (`salon_engine.js` e o revisor no adaptador). O workflow da Arte Bronze foi republicado na versão `e8c9e26f` em 05/12/2026; a anterior era `2df3eae4`.

[`08_combo_e_coleta.sql`](08_combo_e_coleta.sql) levou o prompt para a v2.4 (`arte_bronze_recepcao_v2_4_combo`), aplicada em produção em 06/12. O rollback está em [`08_combo_e_coleta_rollback.sql`](08_combo_e_coleta_rollback.sql). Os ajustes vêm do teste de 05/12 às 01h21 (Maggie), em pontos que a v2.3 ainda não cobria:

- **Combo Chora Boy:** a IA inventava o que é o combo, e a cliente não entendeu se era outra coisa ou a própria Máquina 360.
  - Agora o prompt diz que o combo é um serviço próprio, em duas versões (360 e Express), e que a IA fala só de nome, máquina, duração e preço.
  - Se perguntarem o que vem no combo, a IA passa para a equipe.
- **“Ok, no aguardo” com dado faltando:** a IA repetia a pergunta. Agora explica que o pedido ainda não foi registrado e pede só o que falta. Dias ou turno em aberto viram um pedido de dia e hora exatos.
- **Nota sobre a duração:** “as durações incluem a montagem” só aparece se perguntarem sobre o tempo.

**Turno com duas mensagens (teste de 06/12, já com a v2.4):** a cliente mandou “amanhã umas 9 ta bom” e, dois segundos depois, “demora muito?”. As duas foram agrupadas num turno só, como devem. A conversa caiu em “Vou pedir para a equipe continuar” por uma sequência de falhas internas:
- O revisor aprovou o registro, mas o `evidence_id` dele não conferiu com o id da evidência do nome.
- A reescrita citava “Máquina 360” e “9h”. Esses números chamaram o auditor de preço, que devolveu um relatório inválido.
- O rascunho levou 27 s no Gemini, e não sobrou tempo para outra reescrita.

Correção no motor (commit `4320bc3`):
- O auditor de preço só é chamado quando há número que pode ser valor. Números do nome de um serviço do catálogo, hora, data, duração, porcentagem, parcelas e idade não contam. Cifra com R$ ou “reais” sempre conta.
- O revisor recebe ids curtos (`n1`, `n2`) para a evidência do nome.
- Apresentar-se como Thaís deixou de ser lido como “citar profissional sem a pessoa pedir”. A correção trocava por “Sou a nova assistente”.

Só o workflow da Arte Bronze foi republicado: versão `3ebf8f04` em 07/12/2026; a anterior era `e8c9e26f`. O ponto que ficou aberto aqui, a pergunta feita junto com o horário e deixada sem resposta pelo recibo, foi resolvido em 07/12 com o seguimento depois do recibo (`2fcd360`).

O fim da Black está em [`04_fim_black.sql`](04_fim_black.sql), descrito em “Tabela de Dezembro (v3)”.

## Mensagens automáticas de agendamento (08, desligadas)

O [`08_mensagens_agendamento.sql`](08_mensagens_agendamento.sql) grava em `settings.appointment_messages` o pós-atendimento e o lembrete, os dois com `enabled=false`. O desenho está no [plano de 05/12](../../docs/operations/plano_mensagens_agendamento_2026-12-05.md).

- **Sem texto fixo (João, 05/12):** a configuração traz a voz da Thaís, o objetivo e os fatos de cada mensagem. O Gemini escreve com o mesmo modelo e a mesma cota do atendimento. Antes do envio, uma auditoria recusa dinheiro, número, data ou link fora dos fatos, nome de serviço com outra grafia, texto longo e, no pós-atendimento, mais ou menos de uma pergunta. Se o Gemini falhar ou a auditoria reprovar, nada sai: a mensagem tenta de novo depois de 10, 20, 40 e 80 minutos, dentro da janela, e depois fica registrada como falha, com o motivo.
- **Pós-atendimento:** sai 24 horas depois do fim do atendimento, com até 12 horas de janela. Nesta ordem, pergunta como ficou o bronze, lembra os cuidados e convida para a manutenção de 3 a 15 dias.
  - O convite depende do catálogo (06/12). O despachante só entrega ao Gemini o fato da manutenção quando o serviço feito tem manutenção ativa: máquina, combo e promoção das amigas.
  - Depois do `04`, quem fez só a Máquina 360 não recebe o convite, porque a manutenção dela fica desativada.
  - Quem fez só Intensificação ou Clareamento dos pelos nunca recebe o convite.
  - A mensagem não sai para quem pediu para não receber divulgação.
- **Lembrete:** sai de 24 a 2 horas antes do horário, só para pedido aprovado. Confirma a presença com o dia, a hora e o serviço e lembra o preparo. Remarcar gera o lembrete do novo horário. Cancelar ou marcar falta impede o envio.
- **Horário de silêncio:** o mesmo dos follow-ups, das 21h às 6h.

**Para ligar:**
1. ~~Aplicar a migração `20261205150000_appointment_messages.sql`.~~ Feito em 16/12.
2. ~~Republicar o roteador com o nó "Processar Mensagens de Agendamento".~~ Feito em 16/12 ([registro](../../docs/operations/correcoes/publicacao_motor_roteador_2026-12-16.md)).
3. Rodar o `08`.
4. Com o aval da Thaís ou do Ian para a voz, os objetivos e os fatos, mudar `enabled` para `true` em cada mensagem.

Cada passo precisa de autorização. O último envia mensagens reais.

**Para parar:** `enabled=false` na mensagem, ou o [`08_mensagens_agendamento_rollback.sql`](08_mensagens_agendamento_rollback.sql), que tira a chave. O `02_desligar.sql` não mexe nesta chave: desligar a IA não para essas mensagens.

## Pergunta de vaga ou horário sem transferência (20/12/2026, aplicada)

Aplicada como v3.9.1 e depois substituída pela v3.9.2, que está no ar e mantém a regra. Não rode a `09` nem o rollback dela sobre a v3.9.2.

**Sintoma:** em 7 dias, 21 de 131 perguntas como “tem vaga amanhã?” (16%) terminaram em `[HUMANO_SOLICITADO]`. A IA parava de responder e não perguntava serviço, dia e hora.

**Causa:** a IA não vê a agenda. A coleta só começava “depois que ela pedir para marcar”, e a última regra de EQUIPE (“a resposta depender de algo que o catálogo e estas regras não respondem”) alcança a disponibilidade. O aviso ao passar é “sem perguntas”.

**Correção:** [`09_vaga_sem_transferir.sql`](09_vaga_sem_transferir.sql) troca três trechos do prompt da produção (revisão `arte_bronze_recepcao_v3_9_montagem_biquini`, com trava de revisão e de trecho único):
- a coleta de AGENDAMENTO também começa quando a cliente pergunta por vaga, horário ou encaixe;
- pergunta de vaga não é motivo de passar: a IA não diz se há vaga e pede serviço, dia e hora exata;
- a última regra de EQUIPE exclui a disponibilidade.

**Teste (simulador, Gemini real, 7 mensagens reais que falharam; [`simulador/cenarios.json`](simulador/cenarios.json)):**

| Prompt | Transferiu | Pediu serviço/dia/hora |
| --- | --- | --- |
| Atual | 5 de 14 (duas rodadas) | os demais |
| Candidato, 1ª redação | 3 de 35 (cinco rodadas) | parte respondeu só “a equipe vai ver” |
| Candidato final (reforçado) | 0 de 28 (quatro rodadas) | 27 de 28 |

Transferências legítimas ([`simulador/cenarios_transferencia.json`](simulador/cenarios_transferencia.json): pedir a Thaís, reação após o bronze, levar acompanhante, remarcar, elogio): 5 de 5 continuam transferindo, no prompt atual e no candidato.

**Limitações:** amostra pequena e aleatória. Em 1 de 28 respostas a IA não terminou com a pergunta (falou do horário extra das 05:00), e em 1 repetiu a frase do prompt (“Pergunta de vaga e horário a equipe confere”).

**Rollback (só sobre a v3.9.1):** [`09_vaga_sem_transferir_rollback.sql`](09_vaga_sem_transferir_rollback.sql) restaura prompt e revisão guardados em `arte_bronze_vaga_rollback`.

**Proposta v4.1, ainda não publicada:** [`prompts/system_prompt_v4_1.txt`](prompts/system_prompt_v4_1.txt) é a v4.0 com os ajustes da comparação com as respostas do ar, de 26/12 ([nona rodada](../../docs/operations/planos/plano_limpeza_duplicacoes_2026-12-25.md)), e duas regras mudadas a pedido do João em 25/12/2026. A segunda: só emoji ou votos recebem uma frase curta, sem prometer retorno; às 06:22 a IA respondeu a dois emojis que “a equipe ainda não abriu”. O motor também deixou de dizer à IA se o expediente está aberto quando `handoff_closed_hours_notice` é `false`, então a correção completa depende de publicar o motor. No Gemini real, com o espaço fechado: “Bom dia, amiga! Retribuindo todo esse carinho para você também ❤️”. A primeira: quando a pessoa fala com a Thaís (“Tata”) de algo que só ela sabe, a IA avisa só que a equipe responde o mais rápido possível. Na conversa real, “a equipe vai ver o que aconteceu” fez a pessoa achar que havia um problema. No Gemini real, uma mensagem por caso: “Tata falou com ela” passou para a equipe com aviso neutro; “Oi Tata, a 360 demora quanto tempo?” foi respondida sem passar. `node scripts/prompt_sql.cjs arte_bronze` monta o SQL, e `--desfazer`, a volta para a v4.0.

**Prompt no ar:** v4.0, desde 24/12/2026 às 22h25 (revisão `arte_bronze_recepcao_v4_0_enxuto`, MD5 `3d82d15aae202f560afd6d8ceb704800`; texto no histórico do Git, commit `115413a`). O anterior é o [`prompts/system_prompt_v3_9_2.txt`](prompts/system_prompt_v3_9_2.txt) (MD5 `ce2d849a355c9eaf31dc11cb7a9a50f6`), guardado também em `settings.prompt_rollback`. O repositório tem as migrações até a v3.5 (`11` a `22`) e a v3.9.1 (`09`); a v3.7, a v3.8, a v3.9 e a v3.9.2 foram aplicadas sem arquivo SQL no Git.

## Decisões e pontos em aberto

- **Composição do Combo Chora Boy:** fora de escopo. A IA não descreve.
- **Manutenção da Máquina 360:** os R$ 90,00 valem só na Black. Fora dela, o Ian não conhece valor de manutenção (05/12), e o `04` desativa o item. Reativar só se a Thaís informar um valor.
- **Titular do Pix:** Thaís Souza, confirmado.
- **Endereço:** o questionário diz Lote 27 e a arte diz Lote 26. Usamos o 26.
- **Lembrete de 24 horas e pós-atendimento:** implementados de forma genérica na plataforma e configurados desligados pelo `08` (05/12). Ligar só com a migração aplicada, o roteador republicado, o aval da Thaís ou do Ian e autorização para enviar mensagens reais.
- **Pós-atendimento só com "Compareceu":** a mensagem só sai se a Thaís marcar "Compareceu" no painel. Sem a marcação, não sai. O Ian aceitou esse limite em 05/12: "Se ela esquecer de clicar, a IA vai 'falhar' nessa parte. Inevitável."
- **Prazo da manutenção:** de 3 a 15 dias, decidido pelo João em 06/12. É o prazo do prompt v2.3, do catálogo e do `08`. O questionário fala em 5 a 15 no item 65 e em 3 a 15 no item 11, e vale o item 11.
- **Preço da Black para atendimento depois de 10/12:** em 10/12 a Thaís pediu a tabela nova para essas datas. A `04` troca todos os preços de uma vez, sem regra por data no prompt.
- **Pedido de confirmação no lembrete:** o “Você confirma a presença?” fica (João, 06/12). Nenhum fluxo registra a resposta. A conversa trata o “sim” como mensagem comum, e quem não puder ir é passada para a equipe.
- **Manutenção só para máquina e combo:** o catálogo não tem manutenção para Intensificação nem para Clareamento dos pelos feitos sozinhos. Falta confirmar com a Thaís.
- **Pergunta de feedback:** o pós-atendimento pergunta como ficou o bronze, com uma pergunta só (questionário, item 63). A resposta cai na conversa normal. O prompt v2.3 já passa elogio, ardência e desconforto para a equipe, e não há fluxo novo.
- **“Nova assistente do Arte Bronze” na v2.4:** o revisor do motor marca o nome do negócio como `style_violation`. A primeira resposta sai pela correção do revisor, com uma chamada a mais, e na reescrita acaba em passagem para a equipe. Tirar “do Arte Bronze” da frase do prompt resolve. Isso exige autorização para alterar produção.
- **Follow-up de recuperação (2 horas, 1 dia e 5 dias):** criado desligado de propósito. Só liga quando o cliente for ativado, para não ficar verificando e gastando à toa antes disso (Ian, 05/12). Ligar só com autorização, porque envia mensagens reais.
