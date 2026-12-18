# Vigia de erros da IA — Guia de instalação (Easypanel / projeto `auton8n`)

## O que o serviço faz

O serviço único (`ops/vigia/servico.cjs`) roda duas responsabilidades no mesmo contêiner, com poderes separados:

1. **Vigia (a cada 45 min, primeira rodada 1 min após subir, sem sobreposição):** consulta em modo somente leitura o Supabase (`channel_events`, `conversation_turn_queue`) e as execuções com erro do n8n. Para até 2 causas novas por rodada, chama o investigador (`claude -p` com Opus, esforço alto, sandbox ligado e sem chaves de produção) numa worktree isolada a partir da marca `no-ar/<workflowId>`, e envia um relatório resumido no grupo interno do WhatsApp.
2. **Publicador (servidor HTTP na porta `8787`):** recebe o webhook da instância Evolution do robô. Só executa `publicar <código>` ou `recusar <código>` enviados no grupo interno por números/LIDs autorizados. Ao publicar, valida escopo e regressão, faz backup, aplica no n8n, atualiza a tag `no-ar/<workflowId>`, registra em `docs/operations/vigia_publicacoes.md`, faz merge em `dev` e envia `dev` e as tags ao GitHub.
3. **Conversa com a equipe (mesmo webhook):** quem responde a uma mensagem do robô, ou menciona o robô, conversa com a IA no grupo. Veja a seção 11.

O serviço nunca grava no Supabase de produção e nunca responde clientes.

---

## 1. Criar o serviço no Easypanel

No projeto **`auton8n`** do Easypanel, crie um serviço tipo **App** apontando para o repositório NORIA:

- **Build:** Dockerfile
- **Caminho do Dockerfile:** `ops/vigia/Dockerfile`
- **Contexto do build:** raiz do repositório (`.`)
- **Porta interna:** `8787` (não exponha domínio público; o webhook chega só pela rede interna do projeto `auton8n`)

> **Segredos fora da imagem.** O build usa a raiz do repositório como contexto e o Dockerfile em `ops/vigia/`. O Docker com BuildKit, que o Easypanel usa, aplica o `ops/vigia/Dockerfile.dockerignore` porque ele está ao lado do Dockerfile e tem o nome dele. Um `.dockerignore` comum nessa pasta seria ignorado. Para conferir depois do primeiro build, rode `docker run --rm --entrypoint sh <imagem> -c 'ls -a /opt/noria | grep -i env || echo sem .env'`. O resultado precisa ser `sem .env`. Se o Easypanel estiver sem BuildKit, não faça o build a partir de uma pasta que tenha `.env`. O clone do GitHub não tem esse arquivo, porque o git o ignora.

---

## 2. Volumes persistentes

Configure dois mounts persistentes no serviço:

| Volume | Caminho no contêiner | Finalidade |
| --- | --- | --- |
| `vigia-repo` | `/dados/repo` | Clone git do repositório NORIA (branches `vigia/*`, tags `no-ar/*`). O vigia e o publicador nunca trocam o branch dele: tudo acontece em worktrees temporárias. |
| `vigia-home` | `/dados/vigia` | Estado local (`estado.json`), travas (`vigia.lock`, `estado.json.lock`, `git.trava`), backups dos workflows antes de cada publicação (`backups/`) e chave SSH de deploy (`ssh/`). O sandbox do investigador bloqueia leitura deste diretório. |

> **Confira os dois na aba de montagens do Easypanel.** O Dockerfile declara os dois caminhos como `VOLUME`: se faltar um mount, o Docker cria no lugar um volume descartável, sem erro nenhum, e ele começa vazio a cada deploy. Em 16/12/2026 faltava o `/dados/vigia`: o robô esquecia as mensagens que tinha mandado e as correções à espera de `publicar`, e o acesso ao GitHub gravado ali sumia. Para conferir pelo terminal do contêiner, rode `grep ' /dados' /proc/self/mountinfo | cut -d' ' -f4,5`: os dois caminhos precisam vir de `/etc/easypanel/projects/`, e não de `/var/lib/docker/volumes/`.

> A cópia do simulador (`NORIA_SIMULADOR_DIR`) deve ficar **fora** de `/dados/vigia` (o padrão em `~/.noria-simulador` já funciona, pois o investigador precisa ler e gravar nela via `sandbox.filesystem.allowWrite`).

---

## 3. Variáveis de ambiente

> **ATENÇÃO — REGRA OBRIGATÓRIA:** **NÃO** defina `ANTHROPIC_API_KEY` no ambiente do serviço. Em modo `-p`, `ANTHROPIC_API_KEY` tem precedência sobre `CLAUDE_CODE_OAUTH_TOKEN` e cobraria na API paga em vez de usar a assinatura. Também nunca use `--bare`.

### Autenticação da IA

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `CLAUDE_CODE_OAUTH_TOKEN` | Sim | Token de 1 ano gerado no PC do João com `claude setup-token` e colado no Easypanel. |
| `GEMINI_API_KEY` | Sim | Chave do Gemini usada pelo simulador (mesma do atendimento; roda 1 simulação por vez dentro dos tetos). |

### Leitura de erros e publicação

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `SUPABASE_URL` | Sim | URL do projeto Supabase (usado apenas em `GET` pelo vigia e na atualização da cópia do simulador). |
| `SUPABASE_SERVICE_ROLE_KEY` | Sim | Chave de serviço do Supabase (nunca repassada ao investigador). |
| `N8N_BASE_URL` | Sim | URL base do n8n (pode ser a URL interna do projeto `auton8n`, ex.: `http://auton8n_n8n:5678`). |
| `N8N_API_KEY` | Sim | Chave da API do n8n (leitura no vigia/arranque e publicação no publicador; nunca repassada ao investigador). |

### WhatsApp (instância Evolution do robô) e aprovação

| Variável | Obrigatória | Descrição |
| --- | --- | --- |
| `EVOLUTION_BASE_URL` | Sim | URL base da Evolution API (preferir rede interna, ex.: `http://auton8n_evolution:8080`). |
| `EVOLUTION_API_KEY` | Sim | API key da Evolution API. |
| `EVOLUTION_INSTANCE` | Sim | Nome da instância Evolution dedicada ao número do robô. |
| `NORIA_VIGIA_GRUPO_JID` | Sim | JID do grupo interno da equipe (ex.: `120363000000000000@g.us`). O `vigia.cjs` também aceita o alias legado `VIGIA_GRUPO_JID`. |
| `NORIA_VIGIA_AUTORIZADOS` | Sim | Lista separada por vírgula de quem pode publicar e conversar, no formato `Nome:número` (ex.: `João:5511900000001,Wesley:5511900000002,Ian:123456789012345@lid`). O nome é como a IA chama cada pessoa. O formato antigo, só com o número, continua valendo; aí a pessoa aparece com o nome do perfil do WhatsApp ou, sem ele, como `***` mais os 4 últimos dígitos. Nunca commitar números reais no repositório. |
| `NORIA_VIGIA_ROBO_IDS` | Não | JIDs ou LIDs do número do robô, separados por vírgula (ex.: `5511900000009@s.whatsapp.net,987654321098765@lid`). Sem eles, mencionar o robô não abre conversa; responder a uma mensagem dele continua abrindo. Veja como descobrir na seção 11. |
| `NORIA_VIGIA_WEBHOOK_TOKEN` | Sim | Segredo aleatório longo (ex.: `openssl rand -hex 24`) exigido na rota `POST /webhook/<token>`. |

### Tetos, diretórios, caminhos e rede

| Variável | Obrigatória | Padrão | Descrição |
| --- | --- | --- | --- |
| `NORIA_VIGIA_TETO_EXECUCAO_USD` | Não | `5` | Teto de custo (USD) por investigação no `claude -p`. |
| `NORIA_VIGIA_SILENCIO` | Não | `23-7` | Horário de silêncio (Brasília): nessa janela as checagens não rodam, então nada sai sozinho no grupo; a conversa com quem chamar o robô continua. A primeira rodada depois da janela pega o que aconteceu à noite. Aceita outra janela (`22-6`) ou `desligado`. |
| `NORIA_VIGIA_TETO_DIA_USD` | Não | `20` | Teto diário (USD, dia UTC); ao atingir, envia aviso no grupo e pausa novas investigações até o dia seguinte. Vale para investigações e conversas juntas. |
| `NORIA_VIGIA_COTACAO_DOLAR` | Não | `5,50` | Cotação usada para mostrar custos em reais quando a PTAX do Banco Central (buscada uma vez por dia, sem chave) não responde. Aceita `5,10` ou `5.10`. |
| `NORIA_VIGIA_TETO_CONVERSA_USD` | Não | `1` | Teto de custo (USD) de cada resposta da conversa. Um ajuste de código usa o teto de `NORIA_VIGIA_TETO_EXECUCAO_USD`. |
| `NORIA_VIGIA_MAX_CLAUDE` | Não | `2` | Máximo de processos `claude` ao mesmo tempo, somando investigações, perguntas e ajustes. Perguntas passam na frente na fila. |
| `SIM_MAX_CHAMADAS` | Não | `5` | Máximo de chamadas ao Gemini real por simulação do investigador. O Gemini real só roda para validar uma correção do Claude; a reprodução usa `SIM_SECO=1` e os casos sem correção não gastam o Gemini. |
| `NORIA_VIGIA_TIMEOUT_MS` | Não | `3000000` | Tempo limite por investigação em ms (padrão: 50 min). |
| `NORIA_VIGIA_HOME` | Não | `/dados/vigia` | Diretório persistente do estado local (`estado.json` e travas); fora do contêiner, padrão `~/.noria-vigia`. Leitura negada no sandbox do investigador. |
| `NORIA_VIGIA_REPO` | Não | `/dados/repo` | Clone persistente do repositório NORIA. Também usado para bloquear leitura de `<repoDir>/.local/**` pelo investigador. |
| `NORIA_VIGIA_REPO_DIR` | Não | valor de `NORIA_VIGIA_REPO` | Alias legado de `NORIA_VIGIA_REPO` (propagado automaticamente por `servico.cjs`). |
| `NORIA_VIGIA_PACOTES_DIR` | Não | `<tmpdir>/noria-vigia-pacotes` | Diretório dos pacotes temporários de caso passados ao investigador (deve ficar fora de `NORIA_VIGIA_HOME`). |
| `NORIA_VIGIA_WORKTREES_DIR` | Não | `<tmpdir>/noria-vigia-worktrees` | Diretório base das worktrees temporárias criadas para investigação (deve ficar fora de `NORIA_VIGIA_HOME`). |
| `NORIA_VIGIA_ESTADO_ARQUIVO` | Não | `<NORIA_VIGIA_HOME>/estado.json` | Caminho do arquivo JSON de estado local. |
| `NORIA_VIGIA_TRAVA_ARQUIVO` | Não | `<NORIA_VIGIA_HOME>/vigia.lock` | Trava da rodada: garante uma checagem por vez. |
| `NORIA_VIGIA_TRAVA_ESTADO` | Não | `<NORIA_VIGIA_ESTADO_ARQUIVO>.lock` | Trava curta de leitura e gravação do estado, compartilhada entre vigia e publicador. |
| `NORIA_VIGIA_TRAVA_GIT` | Não | `<NORIA_VIGIA_HOME>/git.trava` | Trava de cada comando git no clone compartilhado (worktrees, tags, fetch e push do vigia e do publicador nunca se cruzam). |
| `NORIA_VIGIA_USUARIO_CLAUDE` | Não | `investigador` na imagem | Usuário do sistema que roda o Claude via `sudo` (veja "Usuário Linux separado"). Vazio: Claude no usuário do serviço, com sandbox obrigatório. |
| `NORIA_VIGIA_CLAUDE_BIN` | Não | `/home/<usuário>/.local/bin/claude` | Caminho do `claude` do usuário separado. |
| `NORIA_SIMULADOR_DIR` | Não | `/tmp/noria-simulador` na imagem; `~/.noria-simulador` fora dela | Diretório da cópia local do simulador (atualizada pelo vigia e liberada em `sandbox.filesystem.allowWrite` para o investigador; deve ficar fora de `NORIA_VIGIA_HOME`). |
| `NORIA_VIGIA_PORTA` | Não | `8787` | Porta HTTP do publicador no `servico.cjs` (ao rodar `publicador.cjs` isolado, padrão `3088`). |
| `NORIA_VIGIA_HOST` | Não | `0.0.0.0` | Interface de escuta do publicador no `servico.cjs` (ao rodar `publicador.cjs` isolado, padrão `127.0.0.1`). |
| `GIT_SSH_COMMAND` | Recomendada | — | `ssh -i /dados/vigia/ssh/id_ed25519 -o UserKnownHostsFile=/dados/vigia/ssh/known_hosts -o IdentitiesOnly=yes` para usar a deploy key persistida no volume. |

---

## 4. Deploy key do GitHub (push só para o repositório)

Abra o terminal do contêiner no Easypanel (usuário `vigia`) e gere a chave dedicada dentro do volume persistente:

```bash
mkdir -p /dados/vigia/ssh && chmod 700 /dados/vigia/ssh
ssh-keygen -t ed25519 -N "" -C "vigia-noria-easypanel" -f /dados/vigia/ssh/id_ed25519
ssh-keyscan -H github.com > /dados/vigia/ssh/known_hosts
cat /dados/vigia/ssh/id_ed25519.pub
```

1. No GitHub, abra o repositório NORIA → **Settings → Deploy keys → Add deploy key**.
2. Cole o conteúdo de `id_ed25519.pub`, dê um título claro (ex.: `vigia-easypanel`) e marque **Allow write access** (permissão restrita somente a este repositório).
3. Configure `GIT_SSH_COMMAND` nas variáveis do Easypanel conforme a tabela acima e faça o clone inicial em `/dados/repo`:

```bash
git clone --branch dev git@github.com:<org>/<repo>.git /dados/repo
cd /dados/repo
git config user.name "Vigia NORIA"
git config user.email "vigia@noria.local"
# Necessário porque scripts/build_noria_workflows.cjs usa app/node_modules/typescript:
npm --prefix /dados/repo/app ci
```

> **Nota sobre `n8n/workflows/`:** os exports `n8n/workflows/*--<id>.json` são ignorados pelo git e servem de molde para `scripts/build_noria_workflows.cjs`. Após o clone novo em `/dados/repo`, a primeira rodada do serviço baixa do n8n a versão ativa de cada um (seção 6). Não é preciso copiar nada.
>
> **Sem o clone inicial:** se o serviço subir antes do clone existir em `/dados/repo` (sem `/dados/repo/.git`), o processo não derruba o contêiner: o vigia apenas pula cada rodada agendada com log claro até o repositório estar clonado.

---

## 5. Configurar o webhook na Evolution API

Na instância Evolution do robô (dentro do mesmo projeto `auton8n`), configure o webhook pela rede interna do Docker/Easypanel:

- **URL:** `http://<nome-do-servico>:8787/webhook/<NORIA_VIGIA_WEBHOOK_TOKEN>`
  (ex.: `http://auton8n_vigia:8787/webhook/<token>`)
- **Método:** `POST`
- **Eventos:** somente `MESSAGES_UPSERT`
- **Webhook Base64:** desativado

Requisições com token errado recebem `404`. Mensagens de outros grupos, `fromMe` ou de números/LIDs fora de `NORIA_VIGIA_AUTORIZADOS` são ignoradas silenciosamente. Mensagens que não são comando, não respondem ao robô e não o mencionam também são ignoradas.

---

## 6. Marcas do que está no ar (`no-ar/<workflowId>`)

As marcas são automáticas. Antes de investigar, cada rodada (`lib/sincronizacao.cjs`):

1. Puxa o `dev` do GitHub e avança o clone.
2. Baixa do n8n a versão ativa de cada workflow (só `GET`) e atualiza os moldes em `n8n/workflows/`.
3. Procura o commit que gera exatamente o que está no ar: primeiro o `dev` atual, depois as marcas existentes e os últimos 40 commits que mexeram em workflows. Se nada mudou desde a rodada anterior, pula esta etapa.
4. Move as marcas (só no clone). Workflow que não bate com nenhum commit perde a marca, não é investigado e gera um aviso único no grupo. Quando o `dev` recebe o mesmo código, a marca volta sozinha.

**Regra para a equipe:** publicou no n8n por fora do vigia, envie o mesmo código para o `dev`.

Erros de um tenant usam a marca do workflow dele (motor próprio ou CORE). Se a sincronização falhar, a rodada não investiga, os casos ficam na fila e o grupo recebe no máximo um aviso por dia.

Para conferir à mão só contra o `HEAD` (o `--aplicar` não é mais necessário):

1. **Simulação (não altera nada, só `GET` no n8n e build em diretório temporário):**

```bash
cd /dados/repo
node /opt/noria/ops/vigia/arranque_marcas.cjs
```

2. **Confira o plano impresso:**
   - **Marcas a criar:** workflows cujo `jsCode` normalizado, conexões, lista de nós e nome/tipo de cada nó no n8n batem exatamente com o build do `HEAD`.
   - **Divergentes:** workflows que diferem do `HEAD` em qualquer um desses pontos (ou não existem no n8n). Eles **não** ganham marca até serem reconciliados manualmente.
3. **Criar as tags localmente:**

```bash
node /opt/noria/ops/vigia/arranque_marcas.cjs --aplicar
```

4. **Enviar as tags ao GitHub (o script nunca faz push):**

```bash
git push origin 'refs/tags/no-ar/*'
```

---

## 7. Teste de fumaça (Claude Code + sandbox)

Ainda no terminal do contêiner, valide que a autenticação, o ambiente mínimo (`env -i`) e o sandbox (`bubblewrap` + `socat`) sobem corretamente — incluindo escrita em `NORIA_SIMULADOR_DIR` e commit dentro de uma worktree (`git-common-dir` liberado em `sandbox.filesystem.allowWrite`) — antes de confiar na primeira rodada agendada:

```bash
# 1. Confirmar que ANTHROPIC_API_KEY não está definida
env | grep -i ANTHROPIC || echo "OK: ANTHROPIC_API_KEY ausente"

# 2. Testar claude -p com env -i (somente variáveis mínimas, sem segredos do serviço)
#    e com o settings gerado pelo investigador
cd /dados/repo
env -i \
  PATH="$PATH" \
  HOME="$HOME" \
  CLAUDE_CODE_OAUTH_TOKEN="$CLAUDE_CODE_OAUTH_TOKEN" \
  GEMINI_API_KEY="$GEMINI_API_KEY" \
  NORIA_SIMULADOR_DIR="${NORIA_SIMULADOR_DIR:-$HOME/.noria-simulador}" \
  SIM_MAX_CHAMADAS="${SIM_MAX_CHAMADAS:-5}" \
  claude -p "Responda apenas OK" \
  --model opus \
  --effort high \
  --permission-mode dontAsk \
  --permission-prompts none \
  --settings /opt/noria/ops/vigia/investigador/settings.json \
  --max-budget-usd 0.5 \
  --output-format json

# 3. Confirmar no Linux escrita no sandbox em NORIA_SIMULADOR_DIR e git-common-dir (commit na worktree)
WT_FUMACA=$(mktemp -d /tmp/vigia-fumaca-wt-XXXXXX)
git -C /dados/repo worktree add -b vigia/teste-fumaca "$WT_FUMACA" HEAD
SETTINGS_FUMACA=$(node -e '
  const { montarChamada } = require("/opt/noria/ops/vigia/lib/investigador.cjs");
  const chamada = montarChamada({
    worktree: process.argv[1],
    pacoteArquivo: "/tmp/pacote-fumaca.json",
    tetoUsd: 0.5,
    simuladorDir: process.env.NORIA_SIMULADOR_DIR || `${process.env.HOME}/.noria-simulador`,
    vigiaHome: process.env.NORIA_VIGIA_HOME || "/dados/vigia",
    repoDir: process.env.NORIA_VIGIA_REPO || "/dados/repo",
    env: process.env,
  });
  process.stdout.write(chamada.args[chamada.args.indexOf("--settings") + 1]);
' "$WT_FUMACA")
(
  cd "$WT_FUMACA"
  env -i \
    PATH="$PATH" \
    HOME="$HOME" \
    CLAUDE_CODE_OAUTH_TOKEN="$CLAUDE_CODE_OAUTH_TOKEN" \
    GEMINI_API_KEY="$GEMINI_API_KEY" \
    NORIA_SIMULADOR_DIR="${NORIA_SIMULADOR_DIR:-$HOME/.noria-simulador}" \
    SIM_MAX_CHAMADAS="${SIM_MAX_CHAMADAS:-5}" \
    claude -p "Teste dois pontos no sandbox e responda OK: (1) crie e remova um arquivo temporario em \$NORIA_SIMULADOR_DIR via node; (2) faca git commit --allow-empty -m 'chore: teste fumaca sandbox'." \
    --model opus \
    --effort high \
    --permission-mode dontAsk \
    --permission-prompts none \
    --settings "$SETTINGS_FUMACA" \
    --max-budget-usd 0.5 \
    --output-format json
)
rm -rf "$(dirname "$SETTINGS_FUMACA")"
git -C /dados/repo worktree remove --force "$WT_FUMACA"
git -C /dados/repo branch -D vigia/teste-fumaca
```

### Isolamento do investigador e risco residual

O arquivo de settings gerado em tempo de execução por `montarChamada` aplica:

- **Leitura negada:** `Read(**/.env)`, `Read(**/.env.*)`, `Read(/proc/**)` e `Read(<repoDir>/.local/**)` em `permissions.deny`; `/proc`, `<repoDir>/.local` e `NORIA_VIGIA_HOME` em `sandbox.filesystem.denyRead`.
- **Escrita permitida fora da worktree:** apenas `NORIA_SIMULADOR_DIR` e o `git-common-dir` (ex.: `/dados/repo/.git`), necessários para o simulador e para o `git commit` dentro da worktree.
- **Ambiente mínimo:** apenas `PATH`, `HOME`, `CLAUDE_CODE_OAUTH_TOKEN`, `GEMINI_API_KEY`, `NORIA_SIMULADOR_DIR` e `SIM_MAX_CHAMADAS` (nunca chaves do Supabase, n8n, Evolution ou `ANTHROPIC_API_KEY`).

### Usuário Linux separado (`NORIA_VIGIA_USUARIO_CLAUDE`, padrão da imagem)

No Easypanel o `bubblewrap` não consegue criar namespaces (`bwrap: No permissions to create new namespace`), e com o sandbox obrigatório o investigador não roda nenhum comando — nem teste, nem simulador, nem `git commit`. A imagem resolve isso com **outro usuário do sistema**, `investigador`:

- O serviço (`vigia`) chama o Claude via `sudo -n -H -u investigador --preserve-env=<chaves do ambiente mínimo> -- /home/investigador/.local/bin/claude …`. O sudoers só permite `vigia → investigador` (nunca root). Segredos vão pelo ambiente, nunca pela linha de comando.
- O `investigador` **não lê** o ambiente do serviço (`/proc/<pid>/environ` é só do dono), nem `/dados/vigia` (estado e credenciais do GitHub, `700`), nem `/home/vigia` (`700`).
- Ele **não grava no repositório nem no código do serviço**: `/dados/repo` (hooks, config, refs e objetos) e `/opt/noria` ficam sem escrita para o grupo (`chmod -R go-w` no build da imagem e de novo na subida; o `git archive` do pacote grava pastas `775`). Só grava na pasta de trabalho da sua worktree, liberada pelo vigia depois de pronta, e na cópia do simulador (`/tmp/noria-simulador`, `1770`). As pastas de worktrees e pacotes são `750`: ele lê, mas não cria nem troca nada nelas.
- **Quem grava o commit da correção é o vigia** (`lib/commit_vigia.cjs`): acha a worktree pela lista do próprio repositório (não confia no arquivo `.git` dela), usa a pasta administrativa dele com hooks e fsmonitor desligados, deixa de fora `clients/*/simulador/` e `node_modules`, e **recusa a correção inteira** se ela mexer em `ops/`, `scripts/build_noria_workflows.cjs`, `scripts/validate_noria_release.cjs`, `.github/`, `.husky/`, `.claude/`, `.agents/`, `AGENTS.md`, `CLAUDE.md`, `package.json`/`package-lock.json`, `.gitattributes`, `.gitmodules`, ou trouxer link simbólico ou submódulo. A mesma conferência roda de novo na publicação, sobre todo o diff base → correção.
- **Código vindo da correção nunca roda no vigia nem com as senhas**: o gerador e a validação da branch (no diff de workflows e na publicação) rodam como `investigador`, com ambiente sem chaves (`PATH`, `HOME`, `MAGIA_TEST_MODULES` e variáveis `NORIA_*` de build). O build da base (código no ar) roda no vigia, também sem chaves. Workflow gerado que seja link é recusado.
- Com o usuário separado, o sandbox do Claude é desligado (`sandbox.enabled: false`) e valem as regras de permissão: comandos liberados só `node …` e git de leitura (`status`, `diff`, `log`, `show`, `rev-parse`, `tag --list`); negados `git push`, `git config`, `git remote`, `git credential`, `node -e/-p/--eval/--print`, `node scripts/publish*`, `sudo`, `curl` e `wget`, além da leitura de `/dados/vigia/**`, `.env` e `/proc`.
- A cópia do simulador é gravada pelo vigia sem seguir atalhos (`wx` + `rename`), porque a pasta é dividida.
- Ao cancelar, o SIGTERM vai ao `sudo` (que repassa) e o SIGKILL é dado pelo próprio `investigador` (`sudo -u investigador /usr/bin/kill -KILL -- -<pgid>`).
- Sem `NORIA_VIGIA_USUARIO_CLAUDE`, tudo volta ao comportamento antigo: Claude no mesmo usuário e sandbox obrigatório.

> **Risco residual:** a rede de saída do investigador fica aberta (o sandbox limitava a `api.anthropic.com` e `generativelanguage.googleapis.com`), `curl`/`wget` estão negados, mas código que o próprio investigador escrever e rodar com `node` pode acessar a rede. Ele enxerga o `CLAUDE_CODE_OAUTH_TOKEN` e o `GEMINI_API_KEY` (necessários para trabalhar); nenhuma chave do Supabase, n8n, Evolution ou GitHub. A publicação continua só pelo serviço, após `publicar CÓDIGO`.

**Rollback:** reimplantar o pacote anterior no Easypanel (a imagem nova só instala o `claude` para o `investigador`). Os volumes não mudam de formato; o serviço antigo volta a ler `/dados/vigia` e `/dados/repo` normalmente.

**Validação no contêiner** (console do Easypanel, usuário `vigia`):

```bash
sudo -n -u investigador id                       # uid do investigador, grupo vigia
sudo -n -u investigador cat /proc/1/environ      # deve falhar: Permission denied
sudo -n -u investigador ls /dados/vigia          # deve falhar: Permission denied
sudo -n -u investigador bash -c 'find /opt/noria /dados/repo -writable | head -3'   # deve sair vazio
```

Resultado em 18/12/2026 (pacote `abfc808`): o investigador não lê o ambiente, a memória nem `/dados/vigia`; não sinaliza o serviço; não grava em hooks, config, refs, objetos, clone, worktrees, pacotes nem `/opt/noria`; não tem `sudo`; não vê chave além das duas citadas. O Claude rodando como investigador teve negados `git push`, `git commit`, `node -e`, `curl`, `sudo`, leitura de `/proc/1/environ` e de `/dados/vigia`. O caminho de conserto (worktree preparada → edição pelo investigador → commit do vigia, sem o link do `node_modules` → gerador como investigador, sem chaves → `git push --dry-run` com a credencial do vigia) passou numa branch descartável. Os testes de link simbólico (que o Windows pula) passaram no Linux do contêiner: 40/40.

### Se o `bubblewrap` (`bwrap`) falhar no contêiner

O `settings.json` usa `failIfUnavailable: true`: se o sandbox não subir, o investigador se recusa a rodar (comportamento intencional de segurança).

**O que tentar primeiro:**
1. Teste no terminal do contêiner:
   ```bash
   unshare -Ur true && bwrap --ro-bind / / true && echo "bwrap OK"
   ```
2. Se retornar `Operation not permitted` ou `setting up uid map`:
   - No host da VPS, confira `sysctl kernel.unprivileged_userns_clone` (precisa estar `1`) e se o AppArmor (Ubuntu 24.04+) restringe `unprivileged_userns` (`kernel.apparmor_restrict_unprivileged_userns`).
   - No Easypanel/Docker, verifique se o perfil seccomp/AppArmor padrão do contêiner está bloqueando `unshare`/`clone` de user namespaces (em Docker Swarm/Easypanel, muitas vezes não há opção de relaxar seccomp por serviço na UI).

**Quando desistir do contêiner:**
- **Nunca** desative `sandbox.enabled` nem `failIfUnavailable` para "fazer passar".
- Se o Easypanel/Docker da VPS não permitir `user namespaces` para o `bwrap` sem dar privilégios amplos (`privileged: true`, o que anula o isolamento), **desista de rodar dentro do contêiner** e rode o mesmo `node ops/vigia/servico.cjs` diretamente no host Linux da VPS sob o usuário não-root `vigia` (com Node 24, `git`, `bubblewrap`, `socat` e Claude Code instalados no host), apontando o webhook da Evolution para a porta `8787` do host.

---

## 8. Como pausar

No Easypanel, clique em **Stop** no serviço. O contêiner recebe `SIGTERM`, cancela o próximo timer de checagem e espera terminar o que já estava em andamento: a checagem e qualquer publicação aceita no grupo (ela roda depois da resposta HTTP 202). Para retomar, clique em **Start**. O ponto de controle salvo em `/dados/vigia/estado.json` evita perder eventos do período parado, e os casos que ficaram para depois continuam na fila.

O desligamento também espera as conversas em andamento (perguntas e ajustes) terminarem. **Se o serviço cair no meio de um ajuste**, ao subir de novo a correção volta a pendente, com o código e o commit de antes, e o grupo é avisado. **Se cair antes de responder uma pergunta**, ele pede no grupo, uma vez só, para mandarem de novo.

Um deploy novo apaga as pastas temporárias e as sessões do Claude, que não ficam nos volumes. Ao retomar uma conversa, o serviço recria a pasta do caso e recomeça com o relatório gravado no estado. Travas deixadas por um processo morto são removidas na subida.

**Se o serviço cair no meio de uma publicação** (queda, OOM ou um Stop forçado antes do fim), a correção fica presa como aprovada. Ao subir de novo, o serviço a marca como falha (etapa `interrompida`) e avisa o grupo. **Antes de qualquer nova publicação, confira no n8n se a versão do workflow mudou.** Se mudou, siga o rollback abaixo ou registre a publicação à mão.

---

## 9. Rollback de uma publicação

Se uma correção publicada precisar ser desfeita:

1. **Parar o serviço** no Easypanel (evita novas checagens ou publicações durante a reversão).
2. **Reativar a versão anterior no n8n:**
   - Consulte a versão anterior em `docs/operations/vigia_publicacoes.md` ou na linha `[publicador] <CÓDIGO>` dos logs do serviço (campo `antes`) e reative essa versão no histórico do workflow no n8n; ou
   - Restaure o JSON salvo antes do `apply` em `/dados/vigia/backups/<data>-<codigo>/<workflowId>.json`.
   - Se o aviso do grupo disse "Publiquei a correção…, mas nem tudo deu certo" (aplicação parcial, conferência depois de publicar, registro ou push), a etapa, o motivo, as versões e o caminho do backup estão nessa mesma linha dos logs. O aviso do grupo não traz esses dados.
3. **Reverter o merge no `dev` e devolver a marca `no-ar/<workflowId>`:**
   ```bash
   cd /dados/repo
   git checkout dev
   git log -n 5 --oneline
   git revert -m 1 <commit-de-merge-do-vigia>
   git push origin dev
   # Aponte a marca de volta ao commit anterior que está no ar:
   git tag -f no-ar/<workflowId> <commit-anterior>
   git push origin --force refs/tags/no-ar/<workflowId>
   ```
4. Religue o serviço no Easypanel quando o n8n estiver estável.

---

## 10. Exceção às regras do projeto aprovada pelo João

Por decisão registrada no desenho (`docs/superpowers/specs/2026-12-11-vigia-erros-ia-design.md`) e aprovada pelo João, valem duas exceções pontuais às regras operacionais de `AGENTS.md` / `CLAUDE.md` exclusivamente para este serviço:

1. **Envio de WhatsApp:** o robô está autorizado a enviar relatórios e avisos operacionais **somente** para o grupo interno configurado em `NORIA_VIGIA_GRUPO_JID`, sem pedir confirmação prévia a cada envio. Continua proibido enviar mensagens a clientes ou a qualquer outro chat.
2. **Autorização de publicação:** a mensagem `publicar <código>` enviada no grupo interno por um número ou LID presente em `NORIA_VIGIA_AUTORIZADOS` vale como a autorização explícita exigida para aplicar o workflow no n8n, atualizar a marca `no-ar/<workflowId>`, integrar no `dev` e fazer `push` ao GitHub.

---

## 11. Conversar com a IA no grupo

A cada caso novo, o vigia manda sozinho o que aconteceu, por quê, o que mudou e o que a equipe precisa fazer, sem termo técnico. Quem quiser o detalhe técnico responde à mensagem e pergunta. Veja as regras dos avisos na seção 12.

**Como abrir uma conversa:**

- **Sobre um caso:** responda (cite) o relatório ou qualquer mensagem do robô daquele caso. A IA retoma a sessão da investigação, com tudo o que já leu. Exemplos: "por que você mexeu no CORE e não na EXT?", "faz pela EXT", "verifica se isso resolve o caso do horário".
- **Sobre um aviso:** responda (cite) o aviso, sem precisar mencionar o robô. Cai na conversa geral do dia, e a IA recebe o texto citado.
- **Conversa geral:** mencione o robô. A IA recebe também os últimos avisos que mandou no grupo (até 3, das últimas 24 h). Exemplos: "@Robô como está o Salon hoje?", "@Robô quantas transferências a Nubia teve na semana?". Para essas perguntas a IA recebe um retrato do tenant montado pelo serviço: volume de conversas e mensagens, transferências, erros, agenda e casos abertos. Ela nunca recebe acesso ao banco. A conversa geral recomeça a cada dia (horário de Brasília).

**Quem está falando:** só quem está em `NORIA_VIGIA_AUTORIZADOS` é atendido. A IA usa o nome cadastrado ali; sem nome, usa o do perfil do WhatsApp.

**Se ela não responder:** procure `[conversa] mensagem ignorada` nos logs do serviço. A linha diz se o remetente está fora da lista, se a menção não é a um ID de `NORIA_VIGIA_ROBO_IDS` ou se a mensagem citada não é do robô. Sem nenhuma linha, a mensagem não chegou: confira o webhook da instância na Evolution.

**Como ela responde:**

- `🔎 vendo…` quando começa. Mensagens que chegam enquanto ela trabalha recebem `📝 anotado, <Nome>. Entra quando eu terminar.` e vão juntas na próxima rodada. Ela responde cada pessoa pelo nome.
- **Perguntas** rodam com Opus e esforço baixo, só leitura: sem editar arquivos, sem rodar código, sem o Gemini.
- **Ajustes** (pedidos que mudam código ou exigem rodar teste ou simulação) rodam com Opus e esforço alto, na mesma sessão do caso. A correção antiga fica em ajuste, e `publicar` nela é recusado até o fim. Com commit novo, sai um relatório novo com outro código e a antiga vira substituída. Sem mudança, ou com falha, a antiga volta a valer como estava.
- Durante um ajuste, uma pergunta nova roda numa cópia da sessão e a resposta vem com o prefixo `(enquanto ajusto) `. A sessão principal fica sabendo da conversa no passo seguinte.
- **`parar`** (ou `para`, `cancela`), respondendo à conversa, interrompe o que está rodando, inclusive perguntas paralelas: `⏹️ parei.`. Num ajuste, a correção volta a pendente. As mensagens que já tinham recebido "anotado" seguem e são respondidas em seguida. O `parar` chega na hora mesmo durante uma publicação.
- Se outra correção do mesmo workflow for publicada durante um ajuste, o ajuste não gera correção nova: o caso fica desatualizado e volta reinvestigado.
- **A conversa nunca publica.** Publicar continua só com `publicar CÓDIGO`.
- A conversa de um caso vale 24 h depois da última mensagem, ou até a correção ser publicada, recusada, substituída ou ficar desatualizada. Depois disso a IA avisa que a conversa encerrou, e a worktree do caso é removida na rodada seguinte do vigia.

**Custo nas mensagens:** o relatório do caso e o de um ajuste terminam com o gasto em reais (cotação PTAX de venda do dia), a parte do teto diário que a análise usou, quanto do teto já foi usado hoje e o uso do plano do Claude naquele momento. Ex.: `Gastei R$ 6,75 nessa análise · 6% do teto do dia (usado hoje: 31%) · plano do Claude: 77% da janela de 5h e 57% da semana.` O uso do plano vem do evento `rate_limit_event` do `claude -p --output-format stream-json`; o serviço guarda só esse evento e o resultado final, e descarta o resto do stream. O plano é a assinatura inteira (a mesma conta usada fora do vigia), então a porcentagem é o total da janela, não só o que esta análise gastou.

**Custos:** cada resposta tem teto de `NORIA_VIGIA_TETO_CONVERSA_USD` (padrão US$ 1). Cada ajuste tem teto de `NORIA_VIGIA_TETO_EXECUCAO_USD`. Tudo soma no teto diário `NORIA_VIGIA_TETO_DIA_USD`. O teto de cada chamada não é rígido: o `claude` só o confere entre uma etapa e outra, e no teste real uma chamada com teto de US$ 0,60 custou US$ 0,99. Por isso o serviço reserva o dobro do teto antes de cada chamada, e uma chamada interrompida pelo `parar` ou por tempo esgotado (que não informa o gasto real) conta esse dobro. O `claude` do vigia roda sem MCP, plugins e skills da máquina, e só com as ferramentas que o settings permite. No teste real, uma pergunta custou cerca de US$ 0,07 e a retomada como ajuste, US$ 0,09. Ao atingir o teto do dia, a IA avisa uma vez (`⏸️ Já gastei o que podia por hoje. Volto a conversar hoje às 21h. Publicar e recusar continuam funcionando.`) e só volta a responder quando o dia UTC vira, às 21h de Brasília.

**Como descobrir os IDs do robô (`NORIA_VIGIA_ROBO_IDS`):**

Basta o JID: o número do robô seguido de `@s.whatsapp.net`. O serviço descobre o LID sozinho ao subir, pela lista de participantes do grupo, e tenta de novo a cada rodada se a Evolution não responder. Os passos abaixo só servem se o log disser que não achou o robô no grupo.

1. Para o LID, mande no grupo uma mensagem de teste mencionando o robô e abra o payload dessa mensagem nos logs de webhook da Evolution. O campo `contextInfo.mentionedJid` traz o ID do robô como o WhatsApp o enviou (às vezes terminando em `@lid`).
2. Coloque os dois, separados por vírgula. Não cole o payload em lugar nenhum fora do Easypanel: ele traz números da equipe.

**Rollback da conversa:**

- Para desligar só as menções, remova `NORIA_VIGIA_ROBO_IDS`. Responder a uma mensagem do robô ainda abre a conversa do caso.
- Para desligar a conversa inteira, volte a imagem para a versão anterior a esta mudança. Sem conversador, o publicador ignora as mensagens de conversa, e `publicar`/`recusar` seguem iguais.
- Correções que ficaram em ajuste voltam a pendente quando o serviço sobe.

---

## 12. Avisos no grupo

Todo texto do grupo sai de `lib/avisos.cjs`, `lib/relatorio.cjs` e `lib/conversa.cjs`, em linguagem de gente. O motivo técnico vai só para os logs do serviço. O teste `test/linguagem_humana.test.cjs` reprova um aviso novo que traga termo técnico, código de erro ou texto cru de uma ferramenta.

**Quando cada problema avisa:**

| Situação | Aviso | Depois |
| --- | --- | --- |
| Limite de uso do Claude | Um só, com a hora em que libera | As investigações param até essa hora e voltam sozinhas. Novo aviso só num limite novo. |
| Login do Claude vencido, conta sem saldo ou problema na instalação | Um por dia | Tenta a cada rodada e volta sozinho. |
| Claude instável | Um por dia, só depois de 3 rodadas seguidas | Tenta a cada rodada. |
| Falha ao analisar um caso | Um na primeira falha e um ao desistir | Desiste na 3ª tentativa. Volta a tentar no dia seguinte se o erro continuar. |
| Teto de gasto do dia | Um por dia | Volta quando o dia UTC vira (21h de Brasília). |
| Vigia sem conseguir checar há mais de uma hora | Um por dia | Tenta a cada rodada. |
| WhatsApp fora do ar | Nenhum na hora | A mensagem fica no estado (até 30, por até 3 dias) e sai na rodada seguinte. Com mais de 30 minutos de atraso, diz quando era para ter chegado. |
| A mesma mensagem entregue duas vezes pelo WhatsApp | Nenhum | A repetida é ignorada. |

Para investigar um aviso, procure nos logs do serviço as linhas `[vigia]`, `[publicador]` e `[conversa]` do mesmo horário.
