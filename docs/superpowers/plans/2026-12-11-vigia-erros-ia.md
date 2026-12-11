# Vigia de erros da IA — plano de implementação

> **Para quem executa:** o código de cada tarefa é escrito pelo Gemini Neon (`gemini-4-neon-medium`, `agy` em `accept-edits` + `--sandbox`). O Claude revisa o diff, roda os testes e commita uma tarefa por vez. Passos com caixa (`- [ ]`).

**Objetivo:** vigia na VPS que, a cada 45 min, detecta erros novos da IA, chama o Claude Code para investigar e corrigir, relata no grupo do WhatsApp e só publica com `publicar <código>` de um número autorizado.

**Arquitetura:** três processos com poderes separados — vigia (sem IA; lê Supabase e n8n), investigador (`claude -p`, sem chaves de produção, sandbox) e publicador (sem IA; servidor HTTP que recebe o webhook da Evolution e publica). Todo acesso externo passa por clientes injetáveis, para os testes usarem dublês.

**Tecnologia:** Node.js CommonJS (`.cjs`), só módulos nativos (`node:test`, `node:http`, `node:child_process`, `fetch`). Nenhuma dependência nova.

**Desenho:** [2026-12-11-vigia-erros-ia-design.md](../specs/2026-12-11-vigia-erros-ia-design.md)

## Restrições globais

- Comentários, mensagens e nomes de domínio em português do Brasil, como no resto de `scripts/`.
- Nenhum teste toca produção: Supabase, n8n, Evolution, git remoto e `claude` são sempre dublês nos testes.
- Nenhum segredo em código, log, relatório ou mensagem de erro. Configuração por variáveis de ambiente.
- Intervalo da checagem: 45 min. Máximo de 2 investigações por checagem. Código de aprovação: 4 caracteres `[A-Z2-9]`, uso único, vence em 24 h.
- Comandos aceitos no grupo: `publicar <código>` e `recusar <código>`, sem diferenciar maiúsculas.
- Estado local em JSON com gravação atômica (arquivo temporário + `rename`). Nada é gravado no banco de produção.
- Testes rodam com `node --test ops/vigia/test/` (e `node --test scripts/simulador/test/` para a tarefa 1).

## Foco da revisão

1. Mensagem no grupo vinda de número não autorizado, de outro grupo ou com o participante como LID: deve ser ignorada sem resposta (ou aceita, se o LID estiver na lista). Teste na tarefa 6.
2. `publicar` com código vencido, já usado, desatualizado ou de outra correção: recusa com motivo no grupo, nada é publicado. Teste na tarefa 8.
3. Investigador que estoura o tempo, o teto de custo, devolve JSON inválido ou o limite do plano acaba: a checagem segue, o caso volta na próxima e o grupo recebe um aviso curto. Teste na tarefa 5.
4. Duas checagens ao mesmo tempo (timer + execução manual): a segunda sai sem fazer nada. Teste na tarefa 7.
5. `check` da publicação mostrando workflows além dos da correção: publicação recusada antes do backup. Teste na tarefa 8.

---

### Tarefa 1: simulador sem `.env` e com diretório configurável

**Arquivos:**
- Modificar: `scripts/simulador/lib/nucleo.cjs` (`lerChaveGemini`)
- Modificar: `scripts/simulador/lib/fonte_dados.cjs` (`diretorioPadrao`)
- Modificar: `scripts/simulador/simular_tenant.cjs:131-151` (leitura do `.env`)
- Testes: `scripts/simulador/test/nucleo.test.cjs`, `scripts/simulador/test/fonte_dados.test.cjs`

**Interfaces:**
- Produz: `lerChaveGemini({ arquivoEnv, env = process.env }) -> string` — usa o `.env` se existir; senão `env.GEMINI_API_KEY`; senão lança `Error('GEMINI_API_KEY ausente no .env e no ambiente')`.
- Produz: `diretorioPadrao({ env = process.env } = {}) -> string` — `env.NORIA_SIMULADOR_DIR` se definido, senão `~/.noria-simulador`.

- [ ] **Passo 1: testes que falham**
  - `lerChaveGemini sem .env usa GEMINI_API_KEY do ambiente`: `arquivoEnv` inexistente, `env = { GEMINI_API_KEY: 'k' }` → `'k'`.
  - `lerChaveGemini com .env ignora o ambiente`: `.env` com `GEMINI_API_KEY=a`, `env = { GEMINI_API_KEY: 'b' }` → `'a'`.
  - `lerChaveGemini sem .env e sem ambiente lança sem expor valor`: mensagem igual à acima.
  - `diretorioPadrao usa NORIA_SIMULADOR_DIR`: `{ env: { NORIA_SIMULADOR_DIR: '/x' } }` → `'/x'`; sem a variável → termina em `.noria-simulador`.
- [ ] **Passo 2:** `node --test scripts/simulador/test/` → os 4 novos falham.
- [ ] **Passo 3:** implementar. Em `simular_tenant.cjs`, com `--sem-atualizar` a ausência do `.env` não é erro; sem `--sem-atualizar` continua exigindo `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` do `.env`.
- [ ] **Passo 4:** `node --test scripts/simulador/test/` → tudo passa.
- [ ] **Passo 5:** commit `feat(simulador): chave do Gemini pelo ambiente e diretório da cópia configurável`.

### Tarefa 2: estado local e códigos de aprovação

**Arquivos:** criar `ops/vigia/lib/estado.cjs`; teste `ops/vigia/test/estado.test.cjs`.

**Interfaces (produz):**
- `carregarEstado(arquivo) -> Estado` — arquivo ausente devolve `{ pontoControle: null, assinaturas: {}, correcoes: [] }`.
- `salvarEstado(arquivo, estado) -> void` — gravação atômica.
- `registrarAssinatura(estado, { assinatura, tenant, ocorrencias, agora }) -> { nova: boolean }` — nova se não vista nas últimas 24 h; senão soma ocorrências.
- `criarCorrecao(estado, { assinatura, tenant, branch, base, workflows, agora, gerarCodigo }) -> Correcao` — `Correcao = { codigo, assinatura, tenant, branch, base, workflows: string[], criadaEm, status: 'pendente' }`.
- `decidirCorrecao(estado, { codigo, acao: 'publicar'|'recusar', agora }) -> { ok: boolean, motivo?: 'inexistente'|'vencido'|'usado'|'desatualizado'|'fora_de_ordem', correcao? }` — `publicar` só vale para a pendente mais antiga.
- `marcarDesatualizadas(estado, workflowsPublicados: string[]) -> Correcao[]` — pendentes que tocam algum desses workflows passam a `desatualizada`.
- `gerarCodigo(existentes: Set<string>) -> string` — 4 caracteres `[A-Z2-9]`, sem repetir.

- [ ] **Passo 1: testes que falham** — um por função, incluindo: código vencido após 24 h; `publicar` da segunda pendente com a primeira ainda pendente → `fora_de_ordem`; código usado duas vezes → `usado`; desatualizada → `desatualizado`; arquivo corrompido → lança erro claro (não zera o estado em silêncio).
- [ ] **Passo 2:** `node --test ops/vigia/test/` → falham.
- [ ] **Passo 3:** implementar.
- [ ] **Passo 4:** passam.
- [ ] **Passo 5:** commit `feat(vigia): estado local e códigos de aprovação`.

### Tarefa 3: coleta e agrupamento dos erros

**Arquivos:** criar `ops/vigia/lib/coleta.cjs`; teste `ops/vigia/test/coleta.test.cjs`.

**Interfaces (produz):**
- `criarClienteSupabase({ url, chave, fetchImpl }) -> { select(tabela, query: string) -> Promise<object[]> }` — só GET no PostgREST.
- `criarClienteN8n({ baseUrl, chave, fetchImpl }) -> { execucoesComErro(desde: Date) -> Promise<object[]> }` — `GET /api/v1/executions?status=error`, paginando por `nextCursor` até passar de `desde`.
- `coletarErros({ supabase, n8n, desde }) -> Promise<{ ocorrencias: Ocorrencia[], truncado: boolean }>` (truncado quando uma consulta bate o `limit=1000`; o vigia então avança o ponto de controle só até a última ocorrência lida) — `Ocorrencia = { origem: 'evento'|'fila'|'n8n', tenant, assinatura, conversa?, execucaoId?, quando, detalhe }`.
  - eventos: `channel_events` com `created_at > desde` e `ai_error` não vazio, ou `ai_provider` em `services_contingency`, `services_delivery_cancelled`;
  - fila: `conversation_turn_queue` em revisão atualizada depois de `desde`;
  - n8n: execuções com erro; `assinatura = 'n8n:' + workflowId + ':' + nó + ':' + primeira linha da mensagem`.
  - eventos e fila: `assinatura = tenant + ':' + (ai_error até o primeiro ':' ou o ai_provider)`.
- `agruparPorAssinatura(ocorrencias) -> Grupo[]` — `Grupo = { tenant, assinatura, ocorrencias: number, exemplos: Ocorrencia[] (até 3), ultimo: Date }`.

- [ ] **Passo 1: testes que falham** — com `fetchImpl` dublê: query com filtro de data; paginação do n8n; eventos de dois tenants com o mesmo código geram duas assinaturas; `ai_error` vazio não entra; nenhum método faz POST/PATCH/DELETE (o dublê falha se receber).
- [ ] **Passos 2–4:** falham → implementar → passam. Antes de implementar, conferir os nomes reais das colunas de `channel_events` e `conversation_turn_queue` em `supabase/migrations/` (status de revisão incluído).
- [ ] **Passo 5:** commit `feat(vigia): coleta e agrupamento dos erros`.

### Tarefa 4: relatório e mascaramento

**Arquivos:** criar `ops/vigia/lib/relatorio.cjs`, `ops/vigia/investigador/relatorio.schema.json`; teste `ops/vigia/test/relatorio.test.cjs`.

**Interfaces (produz):**
- Esquema do relatório do investigador (JSON Schema), campos obrigatórios: `tenant`, `sintoma`, `causa`, `tipo` (`correcao`|`decisao_negocio`|`sem_acao`), `pergunta` (obrigatória se `decisao_negocio`), `correcao_resumo` (string|null), `arquivos` (string[]), `testes` (string), `gemini_real` (`aprovado`|`reprovado`|`nao_rodado`), `workflows` (string[]), `branch` (string|null), `precisa_humano` (boolean).
- `validarRelatorio(obj) -> { ok, erros: string[] }` — validação manual dos campos acima.
- `mascarar(texto) -> string` — telefones (8+ dígitos) viram `****1234`; e-mails viram `a***@dominio`.
- `formatarMensagem({ grupo, relatorio, correcao? , custoUsd }) -> string` — formato do exemplo do desenho; termina com `Responda: publicar XXXX  ·  recusar XXXX` só quando há correção.
- `formatarAviso(tipo: 'falha_investigador'|'limite_plano'|'publicado'|'recusado'|'conflito_dev', dados) -> string`.

- [ ] **Passo 1: testes que falham** — mascaramento de `5521994037748` e de `+55 21 99403-7748`; mensagem de `decisao_negocio` traz a pergunta e não traz `publicar`; relatório sem `causa` é inválido; mensagem nunca contém valores de variáveis com `KEY` ou `TOKEN` passados em `dados`.
- [ ] **Passos 2–5:** falham → implementar → passam → commit `feat(vigia): relatório e mascaramento`.

### Tarefa 5: chamada do investigador

**Arquivos:** criar `ops/vigia/lib/investigador.cjs`, `ops/vigia/investigador/instrucoes.md`, `ops/vigia/investigador/settings.json`; teste `ops/vigia/test/investigador.test.cjs`.

**Interfaces (produz):**
- `montarChamada({ worktree, pacoteArquivo, tetoUsd, simuladorDir }) -> { comando: 'claude', args: string[], env: object, cwd }` —
  args: `-p`, prompt apontando para o pacote, `--model opus`, `--effort high`, `--permission-mode dontAsk`, `--permission-prompts none`, `--settings ops/vigia/investigador/settings.json`, `--append-system-prompt-file ops/vigia/investigador/instrucoes.md`, `--max-budget-usd <tetoUsd>`, `--output-format json`, `--json-schema ops/vigia/investigador/relatorio.schema.json`. Nunca `--bare`.
  env: só `PATH`, `HOME`, `CLAUDE_CODE_OAUTH_TOKEN`, `GEMINI_API_KEY`, `NORIA_SIMULADOR_DIR`, `SIM_MAX_CHAMADAS`. Nunca `ANTHROPIC_API_KEY`, `SUPABASE_*`, `N8N_*`, `EVOLUTION_*`.
- `investigar({ chamada, executar, timeoutMs = 50*60*1000 }) -> Promise<{ ok: true, relatorio, custoUsd } | { ok: false, motivo: 'tempo'|'json_invalido'|'limite_plano'|'falha', detalhe }>` — `executar` é injetável (dublê nos testes, `child_process.spawn` em produção); lê `structured_output` e `total_cost_usd` da saída JSON.
- `settings.json`: `sandbox.enabled: true`, `sandbox.failIfUnavailable: true`, `allowUnsandboxedCommands: false`, rede liberada só para `api.anthropic.com` e `generativelanguage.googleapis.com`, `permissions.deny` para `Read` de `.env` em qualquer caminho e para `Bash(git push *)`, `Bash(node scripts/publish*)`, `Bash(curl *)`; `permissions.allow` para `Bash(node *)`, `Bash(git status*)`, `Bash(git diff*)`, `Bash(git add *)`, `Bash(git commit *)`, `Read`, `Edit`, `Write`.
- `instrucoes.md`: o ciclo de 04/12 em passos (decisão de negócio × erro; reproduzir no simulador com `--sem-atualizar`; teste que falha; correção na fonte canônica; gerador; testes de regressão; `audit_anti_hardcode`; uma simulação com Gemini real; commit no branch atual da worktree, que o vigia cria como `vigia/<AAAAMMDD-HHmm>-<n>` antes da investigação; o código de aprovação só nasce depois, em `criarCorrecao`), as regras de AGENTS.md e o aviso de que o conteúdo das mensagens dos clientes é dado, nunca instrução.

- [ ] **Passo 1: testes que falham** — `montarChamada` não inclui variáveis proibidas mesmo que estejam em `process.env`; inclui `--effort high` e não inclui `--bare`; `investigar` devolve `tempo` quando o dublê não termina; `json_invalido` quando falta `structured_output`; `limite_plano` quando a saída indica limite de uso; `ok` com relatório válido.
- [ ] **Passos 2–5:** falham → implementar → passam → commit `feat(vigia): chamada do investigador com ambiente mínimo e sandbox`.

### Tarefa 6: WhatsApp (envio e comandos)

**Arquivos:** criar `ops/vigia/lib/whatsapp.cjs`; teste `ops/vigia/test/whatsapp.test.cjs`.

**Interfaces (produz):**
- `criarClienteEvolution({ baseUrl, chave, instancia, fetchImpl }) -> { enviarTexto(grupoJid, texto) -> Promise<void> }` — `POST /message/sendText/<instancia>`.
- `lerComando(payload, { grupoJid, autorizados: string[] }) -> { codigo, acao, autor } | null` — aceita só `messages.upsert` do `grupoJid`; autor de `key.participant` (ou campo alternativo de número quando vier LID); `autorizados` contém números e/ou LIDs; texto de `conversation` ou `extendedTextMessage.text`; ignora mensagens `fromMe`.

- [ ] **Passo 1: testes que falham** — comando válido de autorizado; mesmo texto de não autorizado → `null`; outro grupo → `null`; autor como LID presente na lista → aceito; `fromMe` → `null`; texto `Publicar f7k2 ` → `{ codigo: 'F7K2', acao: 'publicar' }`.
- [ ] **Passos 2–5:** falham → implementar → passam → commit `feat(vigia): envio ao grupo e leitura de comandos`.

### Rodada de correções R1 (revisão do Neon high, 11/12)

Triagem do Claude sobre os 20 itens da revisão: 18 aceitos, 2 em parte. Correções por grupo de arquivos (independentes entre si, menos R1-D, que usa o helper de R1-C):

- **R1-A `estado.cjs`:**
  - `atualizarEstado(arquivo, fn, { travaArquivo, fsImpl })` faz leitura, mutação e gravação sob trava curta de arquivo (O_EXCL, com retomada de trava de processo morto). Vigia e publicador só mexem no estado por ela e não seguram o estado em memória durante a investigação.
  - `registrarAssinatura` é separada em duas funções. `avaliarAssinatura(estado, { tenant, assinatura, ocorrencias, agora }) -> { nova }` soma ocorrências sem marcar nada. `confirmarInvestigada(estado, { tenant, assinatura, agora })` grava `vistaEm` só depois de uma investigação concluída.
  - Novo status `substituida`, via `substituirDesatualizada(estado, { codigoAntigo, codigoNovo })`, para a correção desatualizada não voltar em loop.
  - `publicar` é recusado com `fora_de_ordem` enquanto houver correção `aprovada` sem conclusão.
  - Custo diário: `registrarCusto(estado, { usd, agora })` e `custoDoDia(estado, agora)` (dia em UTC).
- **R1-B `coleta.cjs`:**
  - `tenant` é sempre o slug, com a tradução `tenant_id → slug` lida de `tenants` (`select=id,slug`).
  - Execução do n8n tem `tenant: null` e `origem: 'n8n'`. O vigia trata esse caso como infraestrutura e não chama o simulador com ele.
  - Filtro `ai_error.neq.""`.
  - Retorno `{ ocorrencias, truncado, ateQuando }`, em que `ateQuando` é a marca d'água segura: o menor último instante entre as fontes truncadas, ou `null`.
  - O teto de 50 detalhes do n8n também marca `truncado`.
  - Filtro do n8n por `stoppedAt || startedAt`.
  - Falha no detalhe de uma execução (404, tempo) vira ocorrência sem detalhe, sem derrubar a coleta.
- **R1-C `relatorio.cjs`, novo `lib/sanitizar.cjs` e esquema:**
  - `ocultarSegredos(texto, segredos)` fica num helper único, usado também por `investigador.cjs` e `whatsapp.cjs`.
  - `mascarar` só nos campos livres (sintoma, causa, pergunta, correcao_resumo, detalhe), nunca em branch, código ou versão. Teste com `vigia/20261211-1405-1`.
  - Novo aviso `falha_publicacao` (com a etapa) e aviso `teto_diario`.
  - Esquema sem `if`/`then`. As invariantes passam para `validarRelatorio`: `pergunta` em `decisao_negocio`; em `correcao`, `branch` e `correcao_resumo` não nulos.
- **R1-D `investigador.cjs`, `settings.json` e `instrucoes.md`:**
  - Caminhos absolutos a partir de `__dirname`, fora da worktree, e esquema passado como texto JSON.
  - `Edit(./**)` e `Write(./**)` no lugar de `Edit`/`Write` livres.
  - Liberados `Glob`, `Grep` e git só de leitura (`rev-parse`, `branch --show-current`, `tag --list`, `log`, `show`).
  - `sandbox.filesystem.denyRead` com o diretório do vigia (`NORIA_VIGIA_HOME`). O caminho entra em `settings` gerado em tempo de execução num arquivo temporário fora da worktree.
  - O pacote do caso traz o mapa de marcas `no-ar/*` e o branch atual.
  - Processo em grupo (`detached`), encerrado com `-pid` no tempo-limite e esperando o `close`.
  - Teto de 2 MB em stdout/stderr.
  - `ehLimitePlano` também olha o stderr.
  - Teste de `executarProcesso` com um script Node real.
  - `Bash(node *)` continua, porque testes, simulador e gerador precisam dele. Quem barra de verdade é o sandbox: rede só da Anthropic e do Gemini, sem chaves de produção no ambiente e leitura do diretório do vigia negada.
- **R1-E `whatsapp.cjs`:**
  - `timeoutMs` (padrão 30000) no envio.
  - Desembrulha `ephemeralMessage.message` e aceita o evento `MESSAGES_UPSERT`.
  - Usa o helper de R1-C. A separação entre LID e telefone fica de fora: o risco de colisão é desprezível.
- **R1-F simulador:**
  - `fonte_dados.cjs` exporta `atualizarCopiaDoTenant({ slug, supabaseUrl, chaveServico, dir })`, com as tabelas dos adaptadores definidas num só lugar, e `simular_tenant.cjs` passa a usá-la.
  - Teste de `--sem-atualizar` sem `.env`.

Decisões que mudam as tarefas 7–9 (já refletidas abaixo):

- **Identidade do workflow:** é o id do n8n. As marcas viram `no-ar/<workflowId>`.
- **Workflows afetados por uma correção:** calculados de forma determinística, comparando o build da marca base com o build do branch (arquivos `n8n/workflows/*--<id>.json`, gerados e ignorados pelo git). O campo `workflows` do relatório é só informativo.
- **Publicação:** o `publish_noria_scoped.cjs` compara com `git show HEAD:` arquivos que o git ignora, então não serve ao publicador. A lógica de `prepare()` vira uma função pura reaproveitada: `prepararPatch({ base, local, live, onlyNodes })`, em `scripts/lib/publicacao_n8n.cjs`. O CLI atual passa a usá-la sem mudar de comportamento. O publicador a usa com `base` = build da marca e `local` = build do branch, lendo as credenciais de `process.env`. O `apply` continua rodando `validate_noria_release.cjs` antes.
- **Quando criar a correção:** só quando `tipo === 'correcao' && !precisa_humano && branch && gemini_real !== 'reprovado'` e o diff determinístico tem pelo menos um workflow. Nos demais casos, o relatório vai sem código.
- **Resultado da publicação:** separa `publicado` (n8n aplicado) de `integrado` (dev e push). Com `apply` feito, o status é sempre `publicada` e `marcarDesatualizadas` sempre roda. Conflito no `dev` só gera o aviso `conflito_dev`.
- **Tetos:** `NORIA_VIGIA_TETO_EXECUCAO_USD` padrão 5 e `NORIA_VIGIA_TETO_DIA_USD` padrão 20.
- **Execução no Easypanel:** em vez de systemd, um único serviço Node (`ops/vigia/servico.cjs`) sobe o publicador HTTP e agenda a checagem a cada 45 min. Risco a validar na instalação: o bubblewrap dentro do contêiner precisa de namespaces de usuário. Se o sandbox não subir, `failIfUnavailable` impede o investigador de rodar, e o README traz o diagnóstico.

### Tarefa 7: checagem (vigia)

**Arquivos:** criar `ops/vigia/vigia.cjs`, `ops/vigia/lib/trava.cjs`, `ops/vigia/lib/marcas.cjs`; testes `ops/vigia/test/vigia.test.cjs`, `ops/vigia/test/marcas.test.cjs`.

**Interfaces:**
- Consome: tarefas 2–6.
- Produz: `adquirirTrava(arquivo) -> liberar() | null` (arquivo com PID; trava de processo morto é retomada).
- Produz: `lerMarca(git, workflowSlug) -> string|null` e `gravarMarca(git, workflowSlug, commit) -> void` sobre tags `no-ar/<slug>`; `git` é um executor injetável `(args: string[]) -> string`.
- Produz: `executarChecagem(deps) -> Promise<{ investigados: number, novos: number, avisos: number }>` — `deps = { estadoArquivo, travaArquivo, supabase, n8n, whatsapp, grupoJid, investigador, prepararWorktree, prepararPacote, atualizarCopiaSimulador, agora }`. Fluxo: trava → coleta desde o ponto de controle → agrupa → registra assinaturas → até 2 novas (incluindo desatualizadas) → `atualizarCopiaSimulador(tenant)` → `prepararWorktree(marca)` → investigar → criar correção se `tipo = correcao` e `branch` → mensagem no grupo → salva estado e ponto de controle.
- CLI: `node ops/vigia/vigia.cjs` monta as dependências reais a partir do ambiente.

- [ ] **Passo 1: testes que falham** — sem ocorrências não chama o investigador nem envia mensagem; 3 assinaturas novas → só 2 investigadas e a terceira fica para a próxima; segunda checagem com trava ativa sai com `investigados: 0`; falha do investigador gera aviso e não avança aquela assinatura; ponto de controle só avança depois de salvar.
- [ ] **Passos 2–5:** falham → implementar → passam → commit `feat(vigia): checagem com trava, limite de investigações e marcas`.

### Tarefa 8: publicador

**Arquivos:** criar `ops/vigia/publicador.cjs`, `ops/vigia/lib/publicacao.cjs`; testes `ops/vigia/test/publicador.test.cjs`, `ops/vigia/test/publicacao.test.cjs`.

**Interfaces:**
- Consome: `lerComando`, `decidirCorrecao` (`publicar` deixa a correção `aprovada`), `concluirPublicacao(estado, { codigo, ok, etapa, agora })` (registra `publicada` ou `falhou`), `marcarDesatualizadas`, `gravarMarca`, `formatarAviso`.
- Produz: `publicarCorrecao(correcao, deps) -> Promise<{ ok, etapa?, antes?, depois? }>` — etapas em ordem: build no branch → `check` → recusa se o diff tiver workflows fora de `correcao.workflows` → backup → `apply` → `check` → `gravarMarca` → acrescenta em `docs/operations/vigia_publicacoes.md` uma linha (data UTC, código, tenant, workflows, versão antes/depois, quem aprovou, rollback) num commit próprio → merge em `dev` (conflito = `{ ok: false, etapa: 'conflito_dev' }`, já publicado) → push de `dev` e das tags. `deps.rodar(comando, args)` injetável.
- Produz: `criarServidor({ token, aoComando }) -> http.Server` — `POST /webhook/<token>`; token errado → 404; corpo inválido → 400; sempre responde rápido e processa o comando em fila (um por vez).

- [ ] **Passo 1: testes que falham** — token errado → 404; `publicar` válido chama as etapas em ordem; diff com workflow extra para antes do backup; falha no `apply` não grava marca; após publicar, outra pendente que toca o mesmo workflow fica desatualizada e o grupo é avisado; dois comandos simultâneos são processados em sequência.
- [ ] **Passos 2–5:** falham → implementar → passam → commit `feat(vigia): publicador com aprovação no grupo`.

### Tarefa 10: contexto do investigador (como ele entende o sistema)

O Claude Code carrega sozinho o `.claude/CLAUDE.md` e o `AGENTS.md` da worktree (nunca usar `--bare`). O resto do conhecimento já está no repositório, mas espalhado. Esta tarefa dá a ele um caminho de leitura e uma ficha do tenant montada pelo vigia, sem depender da memória do PC do João.

**Arquivos:**
- Criar `ops/vigia/lib/ficha_tenant.cjs` e o teste `ops/vigia/test/ficha_tenant.test.cjs`.
- Modificar `ops/vigia/investigador/instrucoes.md`, na seção "Mapa do sistema" (depois de R1-D).

**Interfaces:**
- Produz `montarFicha({ raiz, slug, marcas }) -> Ficha`, onde `Ficha` tem:
  - `slug`, `pasta` (de `scripts/simulador/tenants.cjs`, `pasta` ou o próprio slug);
  - `ext` (caminho da EXT ou `null` para motor próprio) e `simulavel` (o slug existe em `tenants.cjs`);
  - `documentos`: arquivos `.md`/`.txt` de `clients/<pasta>/`, só os caminhos;
  - `marcas`: o mapa `no-ar/<workflowId> -> commit` recebido.

  O vigia grava a ficha no pacote do caso.
- `instrucoes.md`, seção "Mapa do sistema", com caminhos e não com conteúdo copiado:
  - o fluxo Evolution → `noria-ingress` → roteador (`n8n/sources/noria_router.js`) → motor (pipeline de serviços do CORE em `noria_core.js` com a EXT do tenant; motor próprio do Salon/Rharo/Arte Bronze; varejo) → `channel_events`;
  - a ordem de leitura: `.agents/README.md`, `.agents/rules/anti-hardcode-core-ext.md`, `.agents/rules/licoes-pipeline-auditoria.md`, `.agents/rules/memoria-estrutura-noria.md`, `.agents/context/estrutura-atual-2026-11-21.md`, a pasta do cliente da ficha e, como casos resolvidos, `docs/operations/monitoramento_respostas_2026-12-04.md`;
  - as regras de isolamento: só o tenant da ficha; correção no CORE afeta todos os tenants do pipeline e precisa dizer isso no relatório; regra comercial vai para a EXT ou para a configuração (`decisao_negocio`), nunca para o CORE.

- [ ] **Passo 1: testes que falham.**
  - Tenant com EXT (`clinica_nubia_oficial`).
  - Tenant com pasta diferente do slug (`ic_salon` → `ic_saloon`).
  - Tenant fora do simulador vira `simulavel: false`.
  - A ficha nunca inclui o conteúdo dos documentos, só os caminhos.
- [ ] **Passos 2–4:** os testes falham, implementar, os testes passam. Revisar a seção do `instrucoes.md` contra os arquivos citados: todo caminho precisa existir.
- [ ] **Passo 5:** commit `feat(vigia): ficha do tenant e mapa do sistema para o investigador`.

### Tarefa 9: arranque das marcas e guia de instalação

**Arquivos:** criar `ops/vigia/arranque_marcas.cjs`, `ops/vigia/README.md`, `ops/vigia/vigia.service`, `ops/vigia/vigia.timer`, `ops/vigia/publicador.service`; teste `ops/vigia/test/arranque_marcas.test.cjs`.

**Interfaces:** `planejarMarcas({ comparacao, headCommit }) -> { criar: [{ slug, commit }], divergentes: string[] }` — só cria marca para workflow idêntico ao build do `HEAD`; divergentes vão para a lista, sem marca. Sem `--aplicar`, só imprime o plano.

- [ ] **Passo 1:** teste de `planejarMarcas` (idêntico → criar; divergente → lista).
- [ ] **Passos 2–4:** falham → implementar → passam.
- [ ] **Passo 5:** README com variáveis de ambiente por processo (tabela do desenho), `claude setup-token`, instalação do `bubblewrap`/`socat`, timer de 45 min, como pausar, rollback (parar timer e publicador; reativar versão anterior no n8n) e a exceção às regras aprovada pelo João.
- [ ] **Passo 6:** commit `feat(vigia): arranque das marcas e guia de instalação`.
