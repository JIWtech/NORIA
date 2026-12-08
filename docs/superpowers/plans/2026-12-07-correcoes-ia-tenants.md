# Correções da IA nos tenants ativos (07/12/2026)

Origem: análise das conversas de 30/11 a 07/12 em `channel_events` (produção, só leitura) dos tenants com mensagens: NB Bronze (`clinica_nubia_oficial`), IC Salon, noria e rharo. A Arte Bronze segue em plano próprio.

Regras para todas as frentes: reproduzir com teste que falha antes da correção, TDD incremental, regressão relacionada, uma mensagem real no simulador com o Gemini (teto padrão) e publicação ou mudança em produção só com autorização do João, a cada vez. Um commit por incremento no `dev`.

## Frente 1 — NB Bronze manda o menu inteiro para pergunta simples de preço

**Achado.** "Qual é o preço do bronzeamento?" recebe uma abertura escrita pelo Gemini e o bloco aprovado `catalogo` inteiro (17 itens, ~850 caracteres). Não é mock: é o texto do tenant em `tenant_settings.settings.approved_messages.blocks.catalogo`, colado literal. Foram 56 envios em 7 dias, cerca de 15% das respostas da IA.

**Causa.** Em `n8n/sources/nubia_extension.js`, um pedido de `price` sem serviço citado entra como `genericCatalog` (correção `ebe236bb`, 26/11). Depois, `resolveBlocks('price', [])` procura o menor bloco que cobre todos os serviços com preço, e esse bloco é o `catalogo`. O mesmo caminho atende "qual valor?", "valores do bronze", "bronze na máquina deitada" (quando a interpretação não liga a serviços) e até "qual valor do morango".

**Comportamento desejado (a confirmar com o João).** Pergunta de preço genérica recebe uma resposta curta: a faixa de valores da família perguntada (por exemplo, bronze a partir de R$ 99,99, na máquina, de sol ou a jato), mais a oferta do menu completo. O menu inteiro fica só para pedido explícito de menu, tabela, catálogo ou "quais serviços" (tópico `catalog`, decidido pela interpretação, nunca por palavra-chave). O caso de 26/11 não pode regredir: "Posso ter mais informações? | Qual valores" continua recebendo valores, e não só "qual serviço?".

**Decisão pendente: de onde sai o texto curto.**
- Opção A (recomendada): a EXT autoriza, como fatos, os preços mínimos por família, calculados do catálogo vivo (`tenant_service_catalog` mais os grupos de `business_facts.service_guidance`). O Gemini escreve a resposta curta e o auditor confere os valores (`AUDIT_AMOUNT_NOT_AUTHORIZED` já existe). Não depende de texto novo da cliente, e o comportamento é configurável por tenant (`settings`), mantendo o menu para quem preferir.
- Opção B: um bloco aprovado novo, de resumo, escrito e aprovado pela equipe da NB Bronze, ligado ao tópico `price` por `blocks.<chave>.topics`. É determinístico, mas depende do texto da cliente e de a EXT deixar de somar o `catalogo` quando houver bloco de preço declarado.

**Passos.**
1. Reproduzir no simulador da Núbia, sem Gemini, com as mensagens reais acima e a interpretação gravada. Confirmar `genericCatalog` e o bloco `catalogo` escolhido.
2. Testes em `scripts/test_nubia_extension_v2.cjs`:
   - preço genérico passa a gerar resumo, sem o `catalogo`;
   - `catalog` explícito continua gerando o menu;
   - o caso de 26/11 continua com valores;
   - preço de família ("bronze na máquina") devolve só os itens da família.
3. Implementar na EXT a opção escolhida. Regenerar com `scripts/build_noria_workflows.cjs` e revisar o diff dos artefatos.
4. Rodar `scripts/test_no_conversational_regex_nubia_salon.cjs`, `scripts/test_audit_anti_hardcode.cjs` e a suíte de release.
5. Fazer uma mensagem real ("Qual é o preço do bronzeamento?") no simulador com o Gemini. Publicar só com autorização.

Menor, no mesmo pacote: a abertura do Gemini saiu com "Prereparei" em 4 dos 56 envios. Verificar se o revisor ortográfico ou o prompt cobrem isso, sem mudar o modelo.

## Frente 2 — NB Bronze: auditoria barra frase genérica e manda para a equipe

**Achado.** 51 das 67 passagens para a equipe em 7 dias foram forçadas pela auditoria ou pela recusa da EXT. Em 33 das 48 reprovações, a frase barrada não tinha nenhuma fonte (`support: none`), e boa parte era frase decorativa ("Temos várias opções lindas de bronzeamento…"). Em 4 casos, a segunda tentativa repetiu o mesmo texto reprovado. 13 dessas conversas ficaram sem resposta da equipe por mais de 3 horas.

**Passos.**
1. Separar as 48 reprovações por tipo de frase barrada: decorativa, serviço inexistente, horário ou data e preço. Só as decorativas e as de orientação de menu entram nesta frente.
2. Testes no auditor: frase genérica de venda sem afirmação verificável (sem nome de serviço, valor, data ou promessa) não reprova. Afirmação concreta sem fonte continua reprovando.
3. A nova tentativa recebe a frase reprovada e o motivo. Se repetir o mesmo texto, vale a resposta segura sem a frase, e não a passagem para a equipe.
4. A Frente 1 reduz parte disso. Medir de novo depois dela.

## Frente 3 — IC Salon: aviso de horário fora de hora e reparo que desiste

**Achado.** O prompt v19 ainda tem a regra antiga. "A equipe ainda vai confirmar o horário" abriu 7 das 32 respostas de 07/12, inclusive três seguidas sem horário definido. A Arte Bronze já corrigiu isso no prompt v2.4 (`clients/arte_bronze/07_prompt_revisado.sql`). Na mesma conversa, com duas pessoas, o reparo do registro desistiu (`repair_no_time`) e passou para a equipe com mensagem genérica.

**Passos.**
1. Proposta de prompt v21 do Salon com o aviso só na resposta logo depois de dia e hora, em SQL com rollback.
2. Teste de prompt e do adaptador em `clients/ic_saloon/conversation_adapter.test.cjs`.
3. Reproduzir o `repair_no_time` com a conversa de 07/12 (iluminado para mãe e filha) e corrigir para o registro seguir com a pessoa escolhida.
4. Rodar o simulador com o Gemini real nos 2 cenários afetados. Publicar só com autorização.

## Frente 4 — Operação (equipe, sem código)

- Pedir à equipe da NB Bronze que responda as 13 conversas passadas para a equipe e sem resposta, e feche as 7 revisões presas desde outubro e novembro.
- Pedir à equipe do IC Salon que feche as 2 revisões presas desde 03/12 (tempo esgotado do Gemini, antes da troca para o 3.6).

## Frente 5 — Menores

- noria: no caminho padrão, a IA respondeu 9 vezes ao robô da Claro antes de a trava de laço agir. A classificação de robô de outra empresa existe só nos pipelines `retail` e `services`; avaliar levá-la ao `runTurn`.
- rharo: ao "Com quem eu falo?", a IA não diz o nome do salão. Revisar a apresentação no prompt.

## Ordem

Frente 1, depois 2 (mesma EXT e auditor da Núbia; medir entre elas), 3 em paralelo (arquivos do Salon), 4 já, 5 por último.

## Resultado (07/12/2026)

Todo o trabalho está local, no `dev`. Não houve push, publicação de workflow, SQL aplicado em produção nem WhatsApp real. Do banco de produção, só houve leitura.

| Frente | O que mudou | Commits |
| --- | --- | --- |
| 1 | Foi adotada a opção A. Com `business_facts.price_overview` configurado, a EXT autoriza nome e preço dos serviços escolhidos e a resposta oferece o menu. O menu inteiro fica para o tópico `catalog`, decidido pela interpretação. O simulador ganhou `--configuracao` para testar a configuração candidata em memória. | `566eb7b` |
| 2 | Acolhimento e frase de venda sem afirmação verificável contam como conversa. Depois da segunda redação, a frase reprovada é removida e o restante passa de novo pelas duas auditorias. Só depois disso a conversa vai para a equipe. | `3ca96e1` |
| 3 | Proposta de prompt v21 do IC Salon e da Rharo: o aviso de confirmação sai só na resposta logo depois de dia e hora. O adaptador agora segue com a pessoa escolhida pelo começo do nome completo, que era a causa do `repair_no_time`. | `9247507`, `054875a` |
| 4 | Lista para as equipes em [pendencias_equipes_2026-12-07.md](../../operations/pendencias_equipes_2026-12-07.md): 13 conversas sem resposta e 7 revisões presas na NB Bronze, 2 revisões presas no IC Salon. | `5f4fa63` |
| 5 | noria: o caminho padrão em texto livre passou a ignorar robô de outra empresa. A checagem é uma interpretação curta e só roda com indício técnico (template, botões, lista ou interativa, automação ignorada há pouco, ou texto repetido). Usa as salvaguardas e a RPC dos pipelines. Rharo: o nome do salão entra na v21 quando perguntam com quem falam. | `59d04b4`, `93203b6`, `054875a` |
| Suíte | Seis testes de 04 a 07/12 entraram no runner. Um caso do envio de mensagens de agendamento falhava entre 20h e 20h59 e foi corrigido. Release: 1268 testes passam, 0 falham. | `a717415` |

### Gemini real

Foram 38 chamadas no total, em sequência, com teto por execução.

- NB Bronze com a proposta 11:
  - "Qual é o preço do bronzeamento?": 5 preços mais a oferta do menu, aprovado de primeira.
  - "Sim, pode mandar o menu": o menu inteiro, sem passar para a equipe.
  - `primeira_vez`: o acolhimento foi aprovado como conversa.
  - Relatórios em `clients/clinica_nubia_oficial/simulador/relatorios/`.
- IC Salon v21:
  - Dia e hora sem nome: o aviso de confirmação e o pedido do nome completo saíram na mesma resposta.
  - Saudação: sem aviso de confirmação.
- Rharo v21:
  - "Com quem eu falo?": a primeira versão respondeu "equipe do salão". A regra positiva foi corrigida, e a resposta passou a ser "equipe do salão Rharo".
  - Saudação: sem o nome do salão.
- noria, checagem de robô (`validate_pipeline_contact_gemini.cjs --set=padrao`):
  - Na primeira rodada, 2 de 3 casos passaram. O modelo copiou o nome do próprio negócio, que ia na entrada, como `other_business`.
  - Sem esse nome na entrada, os 3 casos passam: o template da Claro é ignorado, a continuação sem o nome é ignorada pela prova recente e o cliente real segue.

### Limites

- Frente 1:
  - "Gostaria de saber valores de bronze | Como funciona | será primeira vez" ainda é lido como pedido de catálogo e recebe o menu inteiro. Era assim antes, então não é regressão.
  - A grafia "Prereparei" não foi tratada.
- Frente 2: no caminho de falha, há uma chamada a mais ao Gemini, para auditar o texto que sobra.
- Frente 5:
  - A chamada extra só acontece com indício técnico. Em 60 dias, cerca de 200 mensagens de todos os tenants vieram nesses formatos. Se a chamada falhar, o atendimento segue normalmente.
  - O caminho `canonical_v2` (`callGroundedGemini`) ainda não recebe a repetição nem as empresas ignoradas. Hoje ele não tem tráfego.
- Simulador: um turno de serviços pode gastar até 6 chamadas. Com o teto padrão de 5, use `SIM_MAX_CHAMADAS=6` por turno. Com teto 7, o par preço e menu terminou em `AUDIT_UNAVAILABLE` por falta de chamada.

### Para ir à produção (cada passo com autorização do João)

1. Publicar o motor gerado (`n8n/code/whatsapp_conversation_core.generated.js`), que leva as Frentes 1, 2 e 5. Publicar também os workflows do IC Salon, da Rharo e da Arte Bronze, que embutem o adaptador da Frente 3.
2. Depois do motor, aplicar `clients/clinica_nubia_oficial/11_proposta_resumo_de_precos.sql`.
3. Aplicar `clients/ic_saloon/29_proposta_prompt_v21_aviso_no_momento.sql` e `clients/rharo/03_proposta_prompt_v21_aviso_no_momento.sql`. As duas propostas conferem a revisão e o MD5 do prompt no ar antes de mudar.
4. Encaminhar às equipes a lista da Frente 4.

### Rollback

- SQL: os arquivos `_rollback.sql` de cada proposta (11, 29 e 03) devolvem a configuração ou o prompt anterior, guardado na própria aplicação.
- Código: reverter os commits da tabela e republicar os artefatos anteriores.

### Publicação de 07/12/2026, 23:58 UTC (autorizada pelo João)

O motor e a EXT da NB Bronze foram publicados com `scripts/publish_exports_by_id.cjs apply --only=6jSiEH2ugboYSack,mlKNPv862H2g3Gap`. O código no ar correspondia aos recibos de 04/12. O diff publicado contém só os commits `566eb7b`, `3ca96e1`, `59d04b4` e `93203b6`.

| Workflow | Versão anterior | Versão publicada |
| --- | --- | --- |
| `6jSiEH2ugboYSack` EXT Núbia · NB Bronze, Serviços v2 | `67207739` | `d614a459` |
| `mlKNPv862H2g3Gap` CORE, Motor Conversacional Compartilhado | `b8209ed0` | `056cbf9c` |

- Conferência: o script confirmou byte a byte o código ativo. Um novo `check` disse "sem mudança" nos dois workflows.
- Até a publicação, não havia chegado nenhuma mensagem nova para conferir em produção.
- Sem a proposta 11, a EXT mantém o comportamento anterior. O resumo de preço só vale com `business_facts.price_overview`.
- Backups e recibos: `.local/deploy_backups/2026-12-07T23-58-36-336Z/`. Para reverter, reenvie o JSON de cada workflow por `PUT /workflows/<id>` e ative.

### Proposta 11 aplicada em 08/12/2026, 00:12 UTC (autorizada pelo João)

- Aplicada com `clients/clinica_nubia_oficial/11_proposta_resumo_de_precos.sql`, que alterou 1 linha.
- Antes da aplicação, a chave não existia, e os 5 serviços estavam ativos e com preço.
- Depois da aplicação, `business_facts.price_overview.service_ids` lista os 5 serviços, e as demais chaves de `business_facts` continuam iguais.
- Teste com o Gemini real numa cópia nova da produção, sem configuração candidata: "Qual é o preço do bronzeamento?" recebeu os 5 preços e a oferta do menu, sem passar para a equipe (`PRICE_OVERVIEW`).
- Rollback: `11_proposta_resumo_de_precos_rollback.sql` remove a chave, e a pergunta volta a receber o menu inteiro.

Os workflows do IC Salon (`yxdKP0PeskDMUFSo`), da Rharo (`dH6kDxJtiAIKjK0r`) e da Arte Bronze **não foram publicados**. O código no ar corresponde a `b649957` (04/12). Publicá-los levaria, além do `9247507`, outros 19 commits do Salon ainda não publicados: o perfil arte_bronze, o horário especial por data, o cumprimento de madrugada, o `price_guard` e as mudanças de 07/12 de manhã no revisor e no registro. Isso exige uma decisão própria.
