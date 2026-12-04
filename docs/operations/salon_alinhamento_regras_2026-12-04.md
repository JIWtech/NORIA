# Alinhamento das regras do redator — I&C Salon e Rharo (04/12/2026)

O texto que o redator recebe tem três camadas, e a mesma regra aparecia em duas ou três delas, às vezes com
sentidos diferentes:

1. **Prompt do tenant** (`tenant_settings.settings.system_prompt`): I&C Salon v18, Rharo v19.
2. **Motor do salão** (`clients/ic_saloon/salon_engine.js`, `callGemini`): o motor é próprio do perfil salão, usado só
   pelo I&C Salon e pelo Rharo. O `noria_core.js` não entra nesses dois workflows.
3. **Adaptador** (`clients/ic_saloon/conversation_adapter.cjs`, `buildContext`): é acrescentado ao fim da instrução em
   todo turno.

O revisor recebe só o prompt (`salon_rules`) e os dados, sem o motor e sem o adaptador. Por isso, a política que ele
confere precisa estar no prompt.

## Dono de cada regra

| Camada | É dona de | Não repete |
| --- | --- | --- |
| Prompt | Persona, tom, política comercial (preço, cartão, não oferecidos, química, sinal após falta) e casos de passagem para a equipe, com o conteúdo do aviso | Protocolo de tag, datas, agenda, destinatário |
| Motor | Protocolo genérico: tags e campos, datas e dias da semana, agenda (não vê vaga), destinatário e vocativo, uma pergunta por vez, preço só a pedido, catálogo como fonte, expediente ao passar | Casos de passagem e textos comerciais |
| Adaptador | Dados do contato e as guardas que o código confere: evidência de nome, devolver só a tag, reservas, histórico, faltas, convites, serviço ambíguo em preço | Tudo o que o prompt ou o motor já dizem |

## Duplicações removidas

| Regra | Estava em | Fica em |
| --- | --- | --- |
| Não vê a agenda, não sugere vaga ou turno livre | prompt, motor (×3), adaptador | motor (regra do pedido) |
| Preço só a pedido; oferta, lista e marcar não são pedido | prompt, motor, adaptador | motor |
| Não citar duração sem pedido | prompt, motor, adaptador | motor |
| Uma pergunta por vez, reaproveitar dados | prompt, motor | motor |
| Nome de perfil e de reserva não comprova identidade; vocativo | prompt, motor, adaptador | motor |
| Novo serviço sem destinatário com pedido de terceiro | prompt, motor, adaptador | motor |
| Correção do destinatário | prompt, motor | motor |
| Nome do perfil (dado) | motor, adaptador | motor |
| Registro só com a tag, sem resumo; recibo é do sistema | prompt, motor, adaptador (×3) | motor (formato) e adaptador (só a tag, fora do reparo) |
| Opcionais não atrasam o registro; primeira vez | prompt, motor | motor |
| Desistência de pedido pendente com a tag | prompt, motor, adaptador (×2) | motor |
| Dia da semana sem data | prompt, motor (×2) | motor (uma linha) |
| Expediente no aviso de passagem | prompt, motor | motor |
| Catálogo como fonte; não inventar benefício | prompt, motor | motor |
| Lista completa pela tag | prompt, motor | motor |
| Tratamento neutro (com exemplos) | prompt, `tone`, adaptador (×2) | prompt |
| Dúvida avulsa: responda e encerre; não retomar coleta | prompt, adaptador | prompt |
| Faixa de horário pede hora exata | prompt, adaptador | prompt |
| Casos e conteúdo da passagem para a equipe | prompt, adaptador | prompt |
| Sinal após falta (política) | prompt, adaptador, `payment.deposit_rule` | prompt; o adaptador só informa quem faltou |
| Resposta visível junto da passagem | motor, adaptador | motor |
| `tone` repetindo a persona | motor (injeta `settings.tone`) | prompt |

## Conflitos resolvidos

1. **Fato ausente:** o prompt pedia que a pessoa insistisse antes da passagem, mas o adaptador e o revisor passavam
   já (regra de 03/12). No v19, passa quando a resposta deixa algo para a equipe confirmar.
2. **Alterar pedido enviado:** o motor oferecia ATUALIZAR_PEDIDO, enquanto o prompt manda para a equipe. O motor agora
   só usa ATUALIZAR_PEDIDO se as instruções do salão permitirem. O prompt continua mandando para a equipe.
3. **Sinal após falta:** `deposit_rule` fala em "desmarcação em cima da hora", que o sistema não registra. A política
   fica no prompt, que fala só de falta, e o adaptador deixa de copiar `deposit_rule`.
4. **"50% via Pix" no código:** a reescrita do adaptador tinha o percentual fixo. Agora remete à regra do salão.
5. **Dia da semana:** havia duas formulações no motor e uma no prompt. Agora é uma linha, no motor.

## Ordem de implantação

O motor e o adaptador alinhados contam com o prompt v19 (I&C Salon) e o v20 (Rharo): várias regras saíram do código
porque passaram para o prompt. Publique os dois workflows e aplique as duas propostas juntos. Antes disso, nada muda em
produção.

## Raciocínio por tenant

Dois campos opcionais em `tenant_settings.settings`, só para modelos gemini-3.*. Sem eles, os pedidos ficam como antes:

- `ai_thinking_level` (`minimal`, `low`, `medium` ou `high`): raciocínio do redator. Com ele, o limite de saída sobe para
  pelo menos 2048 tokens, porque o raciocínio conta no limite. O auditor de preço herda o mesmo nível, já que roda no
  modelo do redator e tem prazo curto (5,5 s).
- `review_thinking_level`: raciocínio do revisor (`review_model`).

O simulador testa tudo só em memória: `--modelo`, `--raciocinio`, `--raciocinio-revisor` e `--prompt <proposta.sql>`.

## Resultados

Regressões em 04/12:

- `node scripts/validate_noria_release.cjs`: 1121 testes, 0 falhas. Inclui o novo
  `scripts/test_salon_alinhamento_regras.cjs`, que fixa o dono de cada regra e aplica e reverte as duas propostas no
  PGlite.
- Testes do salão (adaptador, calendário e revisor, alinhamento) e do simulador: verdes.
- `scripts/audit_anti_hardcode.cjs`: aprovado.

Gemini real em 04/12, simulador do I&C Salon. Configuração: redator gemini-3.6-flash com raciocínio `low`, revisor
gemini-3.6-flash com `medium` e prompt v19 em memória. Um cenário por execução, 15 chamadas no total. A cópia local foi
atualizada antes, e o v18 no ar confere com o MD5 da trava da proposta (`d20e9142…`).

| Cenário | Desfecho | Turno | Redator / revisor / auditor |
| --- | --- | --- | --- |
| revisor_mensagem_complexa (Camila) | Preços certos, sem passagem, sem sinal inventado, reclamação acolhida, pede a hora exata | 24,3 s | 7,8 / 14,5 / 2,0 s |
| passagem_preco_fora_do_catalogo | Passa para a equipe; recusa só a unha de gel (está nas regras); botox capilar fica com a equipe; cita o expediente | 9,6 s | 1,3 / 8,2 s |
| passagem_preco_avaliacao_e_desconto | Passa para a equipe; mechas "a partir de" com avaliação e teste; sem desconto | 23,0 s | 7,5 / 13,2 / 2,3 s |
| passagem_preco_combo_e_parcelamento | Passa para a equipe; preços oficiais; pacote fica com a equipe, sem recusa sem base; 3x sem calcular parcela | 18,0 s | 7,2 / 8,4 / 2,4 s |
| digitacao_preco_e_marcacao (2 turnos) | Preços; o revisor corta a oferta de agendamento na dúvida avulsa; faixa de horário pede a hora exata, com o aviso da equipe | 18,6 + 9,8 s | 1,2–1,5 / 8,3–14,4 / 2,9 s |

Todos os rascunhos foram aprovados de primeira, sem reescrita nem resposta da equipe por falha. Com o flash-lite, os
mesmos cenários precisavam de reescrita ou de correção do revisor.

### Apresentação na primeira resposta

Nos testes acima, a primeira resposta ia direto ao assunto, sem se apresentar. Eram duas causas:

1. **Prompt:** "Se trouxer assunto, responda já" vencia a apresentação. Nas propostas 27 e 01, a apresentação vale mesmo
   com assunto. Só o aviso de passagem para a equipe não a tem.
2. **Motor:** o ingresso grava a mensagem atual em `channel_events` antes de o motor rodar, e o histórico a trazia. A
   primeira mensagem contava como conversa em andamento, e o motor dizia ao redator para não cumprimentar. Isso também
   acontecia em produção. Agora `conversationHasReply` só conta a conversa como em andamento depois de uma resposta (da IA
   ou da equipe), como no `noria_core`. Sem histórico, o motor avisa que é a primeira resposta e remete à abertura do prompt.

Gemini real, mesma configuração, "Quanto custa pé e mão?":

| Versão | Resposta |
| --- | --- |
| Só o prompt corrigido | Preço direto, sem cumprimento nem apresentação (dois testes) |
| Prompt e motor corrigidos | "Bom dia! Sou a integrante mais nova da equipe…" e, no parágrafo seguinte, o preço. O redator citou o nome do salão, o revisor marcou `style_violation` e a resposta enviada saiu sem o nome. Turno de 14,6 s. |

Núbia (o motor e a EXT dela não mudaram), "Qual é o preço do bronzeamento?" com o código local: EXT `status=ok` e a
tabela completa. A NORIA não está no simulador. Nenhum arquivo do `noria_core` nem das EXTs muda nesta rodada.

Backup do que estava no ar antes de publicar, com os 10 workflows e um manifesto de versões e hashes:
`C:\Users\Admin\Desktop\backup_n8n_no_ar_2026-12-04_1140`. A hora no nome está em UTC.

## Limitações

- O redator às vezes cita o nome do salão na apresentação. O revisor corrige isso.
- No pedido de desconto, a resposta diz que não há desconto sem valorizar o trabalho, como o prompt pede.
- O revisor com `medium` leva de 8 a 15 s e continua sendo a maior parte do turno. Turnos de 10 a 25 s.
- O gemini-3.6-flash como redator custa mais por token que o flash-lite: de 16 a 35 mil tokens por cenário,
  com o raciocínio incluído.
- A correção do revisor enviada direto, sem segunda revisão, continua sem decisão. Nestes cenários ela não chegou a ser
  usada.
- Não houve teste com mensagem real de WhatsApp. A primeira conversa real depois da publicação é a confirmação em
  produção.
- O export local do Rharo (`n8n/workflows/`, fora do git) tinha sido regenerado com ids de nó determinísticos, que não
  batem com o Rharo no ar, copiado do I&C. A conferência barrou a publicação (`NODE_ID_DRIFT`). Os dois ids foram
  alinhados com os do ar no export local. Corrigido depois no build: sem o export, o workflow do perfil sai com os ids
  de nó do I&C, como o Rharo no ar (`scripts/test_build_noria_workflows.cjs`).

## Implantação (04/12, autorizada pelo responsável)

Ordem escolhida para não haver turno com o código novo e o prompt antigo: prompts, workflows e, por último, o modelo.
O código anterior ignora `ai_thinking_level`, e o 3.6 sem nível gastaria o limite de saída no raciocínio.

| Hora (UTC) | Passo | Conferência |
| --- | --- | --- |
| 11:45:17 | Proposta 27, I&C Salon v19 | MD5 do prompt `ae069641…` igual ao local; v18 em `system_prompt_v18_backup` |
| 11:45:54 | Proposta 01, Rharo v20 | MD5 `80d69cf9…` igual ao local; v19 em `system_prompt_v19_backup` |
| 11:46 | Workflows (`publish_exports_by_id.cjs apply`), só o nó "CORE \| Motor conversacional" | I&C `b048bc51 → 607ef1fd`; Rharo `a1c7d997 → 90bc7676`; ativos e conferidos byte a byte |
| 11:46:17 | Proposta 28, I&C em `gemini-3.6-flash`, raciocínio `low`, revisor `medium` | Modelo anterior em `ic_salon_modelo_rollback` |

O Rharo continua no `gemini-3.5-flash-lite`, com o revisor `gemini-3.6-flash`.

Backups do que estava no ar:

- `C:\Users\Admin\Desktop\backup_n8n_no_ar_2026-12-04_1140`: os 10 workflows publicados, com manifesto.
- `.local/deploy_backups/2026-12-04T11-45-55-368Z`: os dois workflows antes do PUT, com os recibos.

Antes de publicar, a Núbia (11:23) e a NORIA (03/12, 13:59) respondiam normalmente. Nenhum turno ficou com erro ou em
revisão nas últimas 48 horas. As 7 revisões pendentes da Núbia são de 10 e 26/11. Os workflows delas não mudaram.

## Rollback

Na ordem inversa da implantação:

1. Modelo: `clients/ic_saloon/28_modelo_3_6_flash_rollback.sql` volta o I&C ao `gemini-3.5-flash-lite` e tira os níveis de
   raciocínio. Recusa se alguém mudou o modelo ou os níveis depois.
2. Workflows: no n8n, reativar as versões `b048bc51` (I&C) e `a1c7d997` (Rharo) pelo histórico, ou publicar os arquivos
   do backup. Pelo código, reverter os commits deste alinhamento no `dev`, reconstruir e publicar com
   `publish_exports_by_id.cjs`.
3. Prompts: `27_proposta_prompt_v19_alinhado_rollback.sql` e `01_proposta_prompt_v20_alinhado_rollback.sql` restauram o
   prompt anterior se o aplicado não mudou.
