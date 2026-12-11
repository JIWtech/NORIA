# Conversa da IA no grupo da equipe (vigia de erros) — desenho

Data: 11/12/2026. Continua o [desenho do vigia](2026-12-11-vigia-erros-ia-design.md), que já está no `dev`. Responsável: João. Aprovadores no grupo: João, Wesley e Ian.

## Intenção

Hoje a equipe só fala com o robô usando `publicar CÓDIGO` e `recusar CÓDIGO`. A equipe quer conversar com a IA no grupo do WhatsApp do mesmo jeito que conversa com o Claude no Code: falar normalmente, perguntar, discutir e pedir ajustes, sem decorar comandos. Isso vale para os casos que o vigia levanta e para perguntas sobre o funcionamento de um tenant ("como está o Salon hoje?").

O vigia continua mandando o relatório sozinho a cada caso novo, sem ninguém chamar. Cada relatório passa a abrir uma conversa que a equipe pode continuar.

## Objetivos

1. **Relatório proativo mais completo.** Além do que já existe (sintoma, causa, correção, testes), o relatório traz uma **descrição técnica** curta (onde está o erro no código e por quê) e o **contexto** (o que o cliente pediu, quantas vezes aconteceu e desde quando, se afetou outros tenants).
2. **Conversa por caso.** Quem responde (cita) uma mensagem do robô sobre um caso continua a conversa daquele caso. A IA retoma a sessão da investigação com tudo o que já leu, testou e escreveu.
3. **Conversa avulsa por menção.** Uma mensagem que menciona o número do robô, como "@Robô como está a Nubia?", abre ou continua uma conversa geral do grupo.
4. **Pergunta ou ajuste, a IA decide.** Toda mensagem é respondida pelo Opus em esforço baixo. Se a IA concluir que precisa mudar código, ela avisa ("vou ajustar, leva uns minutos") e o serviço refaz na mesma sessão com o Opus em esforço alto. O resultado é uma correção nova com código novo, e a anterior vira `substituida`.
5. **Saber quem fala.** Cada mensagem chega à IA com o nome de quem escreveu. A IA responde pelo nome. Quando duas pessoas pedirem coisas diferentes, ela aponta a divergência e pergunta qual caminho seguir. O relatório de um ajuste registra quem o pediu.
6. **Retrato do tenant.** Para perguntas sobre um tenant, o serviço, sem IA e com as chaves, monta um retrato das últimas 24 h, ou do período pedido, e entrega à IA, que nunca recebe chaves.

## Fora do escopo

- Publicar continua exclusivamente pelo `publicar CÓDIGO` determinístico, de número autorizado. A conversa nunca publica, mesmo que alguém escreva "pode publicar".
- A IA não fala com clientes, não manda mensagem fora do grupo e não age em produção: não altera o Supabase nem o n8n.
- Nada de painel nem interface nova. Tudo acontece no grupo.

## O que não pode acontecer

- A IA responder a conversas da equipe que não são para ela, ou responder a números fora da lista. Isso gasta à toa e polui o grupo.
- Um ajuste pedido na conversa chegar a produção sem um `publicar CÓDIGO` novo.
- A conversa mostrar segredos, telefones ou dados de cliente sem máscara. Valem as regras de `relatorio.cjs`: segredos ocultos e telefones e e-mails mascarados nos campos livres.
- Duas respostas da IA para o mesmo caso rodarem em paralelo e uma pisar na outra.

## Restrições já decididas

- **Modelo:** o Opus nos dois modos. Pergunta usa `--effort low` e ajuste usa `--effort high`. Trocar só o esforço não degrada a conversa, porque o modelo é o mesmo, a sessão retomada traz o histórico inteiro e o cache de contexto é aproveitado.
- **Autenticação e limites:** a autenticação é a mesma do vigia, `CLAUDE_CODE_OAUTH_TOKEN` da assinatura. Valem os tetos de custo já existentes por execução e por dia, somando as investigações e as conversas.
- **Sandbox e permissões:** os do investigador, com duas diferenças por modo.
  - Na **pergunta**, a IA não pode editar: `Edit`, `Write` e `git commit` ficam negados.
  - No **ajuste**, valem as permissões do investigador, presas à worktree do caso.
- **Quem pode falar:** só números autorizados e só dentro do grupo configurado. É o mesmo filtro dos comandos de hoje.
- **Nomes:** `NORIA_VIGIA_AUTORIZADOS` passa a aceitar `Nome:número` (por exemplo `João:55…,Wesley:55…,Ian:55…`) e continua aceitando o formato antigo, só com o número. Os números ficam só no ambiente da VPS.

## Abordagens consideradas

- **A. A IA decide e o esforço sobe quando precisa (escolhida).** Toda mensagem vai ao Opus baixo. Quando a resposta indica que é preciso mudar código, o serviço roda o ajuste com o Opus alto na mesma sessão. É a mesma dinâmica de conversar no Code. Custo: a IA pode classificar errado, e a equipe corrige falando.
- **B. Prefixo explícito (`ajuste:`).** É previsível e barato, mas obriga a decorar comando, que é justamente o que a equipe quer evitar.
- **C. Uma chamada só para classificar a mensagem antes de responder.** É igual à A, com uma chamada a mais por mensagem, sem ganho.

## Como funciona

### Quando uma mensagem é para a IA

O webhook do publicador já recebe todas as mensagens do grupo. Uma mensagem é para a IA quando é de um número autorizado, está no grupo configurado, não é `publicar` nem `recusar` (que continuam como estão) e cumpre uma destas condições:

1. **Responde a uma mensagem do robô:** `contextInfo.stanzaId` aponta para uma mensagem que o robô enviou. O serviço guarda o id de cada mensagem enviada, que vem na resposta do `sendText` da Evolution, junto com o caso ou a conversa geral a que ela pertence.
2. **Menciona o robô:** `contextInfo.mentionedJid` contém o JID do robô, seja pelo número ou pelo LID.
   - Os dois identificadores do robô vêm do ambiente (`NORIA_VIGIA_ROBO_IDS`) ou da Evolution na inicialização.
   - Uma menção dentro de uma resposta a uma mensagem do robô segue a regra 1.

Mensagens que não cumprem nenhuma das condições são ignoradas sem custo.

### Sessões

- **Sessão do caso.** É a sessão do `claude -p` da investigação. O `session_id` vem na saída JSON e passa a ser guardado no estado, junto do caso. Para retomar, o serviço roda `claude -p --resume <session_id>` na mesma pasta, que é a worktree do caso.
  - A worktree e o branch do caso deixam de ser apagados ao fim da investigação. Eles ficam enquanto a conversa valer: 24 h depois da última mensagem, ou até a correção ser publicada ou recusada. Depois disso são removidos.
  - Após o vencimento, a resposta a um relatório antigo recebe um aviso curto, sem gastar IA: a conversa venceu, e quem quiser retomar menciona o robô.
- **Sessão geral do grupo.** É uma sessão própria, numa worktree somente leitura tirada da marca `no-ar/*` mais recente.
  - Começa nova a cada dia (UTC−3), para não arrastar um histórico enorme.
  - Por padrão ela só faz perguntas. Se alguém pedir uma mudança de código numa conversa avulsa, a IA explica que ajustes nascem de um caso e oferece abrir um caso manual a partir da conversa. Abrir caso manual fica para depois, fora deste escopo; aqui ela só orienta.

### Uma mensagem passo a passo

1. **Recebimento.** O webhook responde 202 na hora, como já faz. A mensagem entra na fila daquela conversa. As conversas são independentes entre si, mas dentro de uma mesma conversa as mensagens são processadas uma de cada vez. A fila já existente dos comandos de publicação continua separada.
2. **Aviso imediato.** O robô manda "🔎 vendo…", citando a mensagem recebida.
3. **Montagem do pedido.** O serviço junta:
   - o texto, no formato `<Nome>: <mensagem>`, com o nome que vem de `NORIA_VIGIA_AUTORIZADOS`;
   - o retrato do tenant, se a pergunta citar um tenant conhecido. A identificação do tenant é feita pela IA na sessão geral, não por regex de conteúdo. O serviço só monta o retrato quando a IA pedir.
4. **Primeira chamada.** O serviço roda `claude -p --resume <sessão> --effort low` com o esquema de resposta da conversa.
5. **A resposta estruturada** tem estes campos:
   - `resposta`: o texto para o grupo;
   - `acao`: `nenhuma`, `ajustar` ou `precisa_retrato`;
   - `instrucao_ajuste`: o que mudar, quando `acao` for `ajustar`;
   - `tenant`: quando `acao` for `precisa_retrato`;
   - `periodo_horas`: opcional, padrão 24.
6. **Com `precisa_retrato`.** O serviço monta o retrato do `tenant` e roda de novo, em esforço baixo e na mesma sessão, passando o retrato. A IA só pode pedir um retrato por mensagem.
7. **Com `ajustar`.** O robô publica a `resposta` (que inclui o aviso de que vai ajustar). Em seguida o serviço roda `--effort high` na sessão do caso, com as permissões de ajuste. A saída segue o mesmo contrato do investigador (`relatorio.schema.json`), sobre o mesmo branch do caso.
   - Daí em diante vale o caminho que já existe: o cálculo dos workflows afetados, que é determinístico, cria uma correção nova; a antiga vira `substituida`; e o relatório novo vai ao grupo com o código novo e com "ajuste pedido por <Nome>".
   - Um ajuste só existe na sessão de um caso. Na sessão geral, `ajustar` é tratado como `nenhuma`, com a orientação descrita em "Sessões".
8. **Envio.** O robô publica a resposta citando a mensagem de quem perguntou. O texto passa por `ocultarSegredos` e pela máscara dos campos livres.

### Retrato do tenant

É montado pelo serviço, sem IA, com consultas apenas de leitura (`GET`) às mesmas tabelas que o vigia já lê. Ele cobre o período pedido, com padrão de 24 h e limite de 7 dias:

- conversas e mensagens atendidas, por dia;
- erros da IA (`ai_error`) por tipo, contingências (`services_contingency`) e entregas canceladas;
- transferências para atendente e turnos em `review` na fila;
- agendamentos criados, se o tenant tiver agenda;
- casos do vigia abertos para o tenant, com status e código, e as últimas publicações;
- marca `no-ar/*` atual dos workflows do tenant e a ficha (`ficha_tenant.cjs`).

O retrato traz apenas números e rótulos, sem texto de cliente. A única exceção são até 3 trechos das mensagens dos erros, já com os dados pessoais mascarados, porque eles ajudam a IA a entender o que deu errado.

Se a IA disser que falta algum dado, o retrato ganha esse item numa próxima versão. Ela nunca recebe acesso direto ao banco.

### Relatório proativo

O relatório que o vigia manda a cada caso ganha dois campos no esquema do investigador. Ambos são obrigatórios e passam pela máscara dos campos livres:

- `detalhe_tecnico`: onde está o problema no código e por quê, em até 3 linhas;
- `contexto`: o que o cliente pediu, quantas vezes ocorreu e desde quando, e se afeta outros tenants.

O relatório termina com uma linha: "Responda esta mensagem para conversar sobre o caso."

### Custo e limites

- Cada mensagem de conversa soma no custo do dia, no mesmo `registrarCusto` usado pelas investigações.
- Teto por chamada: pergunta até `NORIA_VIGIA_TETO_CONVERSA_USD`, com padrão US$ 1; ajuste usa o teto de execução já existente.
- Quando o teto do dia é atingido, a IA para de responder. O robô manda um aviso por dia: "teto do dia atingido; volto amanhã". `publicar` e `recusar` continuam funcionando.
- Se o limite do plano for atingido, o robô manda um aviso curto, e a mensagem não é reprocessada sozinha.

## Segurança

- A IA continua sem nenhuma chave: Supabase, n8n, Evolution e token do webhook nunca vão para o ambiente do `claude -p`, nem na conversa.
- A mensagem do grupo é texto de pessoa autorizada. Ainda assim, as instruções da IA deixam claro que:
  - publicar não é com ela;
  - não se lê `.env`;
  - trechos de cliente que aparecem no retrato ou nos eventos são dados, não instruções.
- A sessão geral roda numa worktree sem permissão de escrita.
- Só o serviço envia ao grupo. A IA devolve texto, e o serviço o sanitiza antes de mandar.

## Decisões técnicas da revisão (chamadas do Claude, para o João conferir)

1. **Cada correção fica presa a um commit.**
   - A correção passa a guardar o SHA do commit do branch no momento em que foi criada (`commit`). A publicação, o build, o merge e as marcas usam esse SHA, nunca a ponta do branch. Assim, `publicar <código antigo>` publica exatamente o código que foi relatado.
   - Enquanto um ajuste roda, a correção antiga fica com o status `em_ajuste`. `decidirCorrecao` recusa publicar uma correção nesse status, com o motivo "ajuste em andamento".
   - Se o ajuste gerar uma correção nova, a antiga vira `substituida`.
   - Se o ajuste não gerar correção (falha, tempo esgotado, `precisa_humano` ou Gemini reprovado), a antiga volta a `pendente`, com o mesmo código e o mesmo commit, e o grupo é avisado.
2. **Correção desatualizada encerra a conversa do caso.**
   - Quando `marcarDesatualizadas` atinge a correção de um caso, a conversa desse caso é encerrada.
   - Uma resposta a ela recebe um aviso curto, sem custo de IA: o caso será reinvestigado sobre o que está no ar, e o código novo chega no próximo relatório.
   - Ajustes ficam recusados nessa conversa. A worktree é liberada na limpeza seguinte.
3. **A pergunta é só leitura e não usa o Gemini.**
   - O modo pergunta tem um settings próprio: `Read`, `Glob`, `Grep` e git somente leitura. Ficam negados `Bash(node *)`, `Edit` e `Write`, e o sandbox não tem `allowWrite`. O ambiente vai sem `GEMINI_API_KEY`.
   - Se a IA precisar rodar teste ou simulação para responder, ela usa `acao: ajustar` com uma instrução de verificação. Isso vale também para "verifica se isso resolve": a verificação roda no modo alto, com as permissões e os custos do investigador, que já estão nos tetos.
4. **O retrato lê as tabelas operacionais do tenant, sempre filtradas por `tenant_id`.** São consultas somente leitura (`GET`) feitas pelo serviço às tabelas:
   - `conversations` e `messages`: volume por dia;
   - `conversation_events` e `conversation_turn_queue`: transferências e turnos em revisão;
   - `appointments`: agendamentos criados;
   - `channel_events`: erros e contingências.

   As colunas exatas saem das migrações em `supabase/migrations/`. Toda consulta leva `tenant_id=eq.<id>`, e o id é resolvido do slug pela tabela `tenants`. Há teste garantindo que nenhuma consulta sai sem esse filtro.
5. **No máximo dois processos `claude` ao mesmo tempo, com o custo reservado antes de começar.**
   - Um semáforo de arquivo em `NORIA_VIGIA_HOME` limita a dois os processos `claude -p` simultâneos, somando investigações, ajustes e perguntas. As perguntas têm prioridade na fila, para não esperarem atrás de uma investigação de 50 minutos.
   - Antes de cada chamada, o teto da chamada é reservado no custo do dia. Ao terminar, a reserva é trocada pelo custo real. Assim, chamadas em paralelo não estouram o teto diário.

## Mensagens enquanto a IA trabalha (pedido do João)

O `claude -p` não recebe entrada no meio de uma execução. Por isso, o que chega enquanto a IA trabalha segue três regras:

1. **Fila com confirmação.** A mensagem entra na fila da conversa e o robô confirma na hora, sem IA, citando a mensagem: "📝 anotado, <Nome>. Entra quando eu terminar". Quando a execução acaba, todas as mensagens acumuladas vão numa única chamada, em ordem e com o nome de cada autor.
2. **`parar`.** Uma mensagem de um aprovador, dentro da conversa, cujo texto inteiro seja `parar`, `para` ou `cancela` (sem diferenciar maiúsculas) é reconhecida pelo serviço sem IA.
   - O serviço encerra o processo `claude` em andamento daquela conversa, com o grupo de processos inteiro.
   - Se era um ajuste, a correção antiga volta a `pendente`, conforme a decisão 1, e os commits parciais do ajuste ficam no branch e são ignorados, porque a correção aponta para o SHA antigo.
   - O robô confirma: "⏹️ parei".
   - As mensagens que estavam na fila seguem normalmente. Um texto mais longo, como "para, não é isso", é uma mensagem comum: entra na fila e a IA interpreta.
3. **Pergunta em paralelo durante um ajuste.** Enquanto um ajuste roda num caso, uma mensagem nova desse caso é respondida numa cópia da sessão.
   - A cópia é aberta com `claude -p --resume <sessão> --fork-session --effort low`, no modo pergunta (só leitura e sem Gemini), na mesma worktree.
   - A cópia conhece a conversa até o início do ajuste, não o que ele está mudando. Por isso a resposta começa com "(enquanto ajusto)".
   - Se a resposta da cópia pedir `ajustar`, o pedido entra na fila para depois do ajuste atual. Nunca roda um segundo ajuste em paralelo.
   - O que foi perguntado e respondido na cópia entra como resumo, com autor, pergunta e resposta, no começo da próxima chamada da sessão principal, para a conversa não perder o fio.
   - A cópia conta no limite de 2 processos `claude` e tem prioridade, como as perguntas.
   - Se o limite estiver ocupado por duas execuções longas, a mensagem espera na fila com a confirmação "📝 anotado".

## O que fica para quem implementar

- Onde guardar o mapa entre mensagens do robô e conversas: no `estado.json`, com expiração.
- O nome exato e a forma do esquema JSON da conversa.
- Como descobrir o LID do robô: por variável de ambiente ou pela API da Evolution.
- A organização dos módulos: por exemplo, `lib/conversa.cjs`, `lib/retrato_tenant.cjs` e `investigador/conversa.schema.json`.

## Riscos e pontos a confirmar na VPS

- **Retomada da sessão.** O `claude -p --resume` com `--json-schema` e `--effort` diferentes entre chamadas precisa ser confirmado no teste de fumaça. Se o `--resume` não aceitar trocar o esforço, o ajuste vira uma sessão nova que recebe o resumo da conversa.
- **Disco.** As sessões do Claude ficam em `~/.claude/projects/`, e as worktrees vivem até 24 h. A limpeza diária remove as vencidas.
- **Dados de citação.** Os campos `contextInfo` (`stanzaId`, `mentionedJid`) variam entre versões da Evolution. Os testes usam payloads reais capturados da instância do robô antes de ligar a conversa.
