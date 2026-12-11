# Vigia de erros da IA — Guia de instalação (Easypanel / projeto `auton8n`)

## O que o serviço faz

O serviço único (`ops/vigia/servico.cjs`) roda duas responsabilidades no mesmo contêiner, com poderes separados:

1. **Vigia (a cada 45 min, primeira rodada 1 min após subir, sem sobreposição):** consulta em modo somente leitura o Supabase (`channel_events`, `conversation_turn_queue`) e as execuções com erro do n8n. Para até 2 causas novas por rodada, chama o investigador (`claude -p` com Opus, esforço alto, sandbox ligado e sem chaves de produção) numa worktree isolada a partir da marca `no-ar/<workflowId>`, e envia um relatório resumido no grupo interno do WhatsApp.
2. **Publicador (servidor HTTP na porta `8787`):** recebe o webhook da instância Evolution do robô. Só executa `publicar <código>` ou `recusar <código>` enviados no grupo interno por números/LIDs autorizados. Ao publicar, valida escopo e regressão, faz backup, aplica no n8n, atualiza a tag `no-ar/<workflowId>`, registra em `docs/operations/vigia_publicacoes.md`, faz merge em `dev` e envia `dev` e as tags ao GitHub.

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
| `NORIA_VIGIA_AUTORIZADOS` | Sim | Lista separada por vírgula dos telefones (com DDI/DDD) e/ou LIDs dos aprovadores (ex.: `5511900000001,5511900000002,123456789012345@lid`). Nunca commitar números reais no repositório. |
| `NORIA_VIGIA_WEBHOOK_TOKEN` | Sim | Segredo aleatório longo (ex.: `openssl rand -hex 24`) exigido na rota `POST /webhook/<token>`. |

### Tetos, diretórios, caminhos e rede

| Variável | Obrigatória | Padrão | Descrição |
| --- | --- | --- | --- |
| `NORIA_VIGIA_TETO_EXECUCAO_USD` | Não | `5` | Teto de custo (USD) por investigação no `claude -p`. |
| `NORIA_VIGIA_TETO_DIA_USD` | Não | `20` | Teto diário (USD, dia UTC); ao atingir, envia aviso no grupo e pausa novas investigações até o dia seguinte. |
| `SIM_MAX_CHAMADAS` | Não | `5` | Máximo de chamadas ao Gemini real por simulação do investigador. |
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
| `NORIA_SIMULADOR_DIR` | Não | `~/.noria-simulador` | Diretório da cópia local do simulador (atualizada pelo vigia e liberada em `sandbox.filesystem.allowWrite` para o investigador; deve ficar fora de `NORIA_VIGIA_HOME`). |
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

> **Nota sobre `n8n/workflows/`:** os exports `n8n/workflows/*--<id>.json` são ignorados pelo git e servem de molde para `scripts/build_noria_workflows.cjs`. Após o clone novo em `/dados/repo`, copie os arquivos atuais de `n8n/workflows/` para `/dados/repo/n8n/workflows/` antes do passo de arranque.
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

Requisições com token errado recebem `404`. Mensagens de outros grupos, `fromMe` ou de números/LIDs fora de `NORIA_VIGIA_AUTORIZADOS` são ignoradas silenciosamente.

---

## 6. Arranque das marcas (`no-ar/<workflowId>`)

Antes de deixar o vigia publicar automaticamente, crie as marcas iniciais que ligam cada workflow ativo no n8n ao commit do `HEAD` em `/dados/repo`:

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

> **Risco residual conhecido:** o investigador roda sob o **mesmo usuário Linux (`vigia`)** do serviço principal (`servico.cjs`). Embora `Read(/proc/**)`, `Read(<repoDir>/.local/**)` e `NORIA_VIGIA_HOME` fiquem negados pelo Claude Code e pelo sandbox `bubblewrap`, processos do mesmo UID compartilham a fronteira de usuário do kernel. **Medida recomendada para depois:** executar o investigador sob um **UID Linux separado** (sem permissão de leitura nos arquivos do usuário do serviço).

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

**Se o serviço cair no meio de uma publicação** (queda, OOM ou um Stop forçado antes do fim), a correção fica presa como aprovada. Ao subir de novo, o serviço a marca como falha (etapa `interrompida`) e avisa o grupo. **Antes de qualquer nova publicação, confira no n8n se a versão do workflow mudou.** Se mudou, siga o rollback abaixo ou registre a publicação à mão.

---

## 9. Rollback de uma publicação

Se uma correção publicada precisar ser desfeita:

1. **Parar o serviço** no Easypanel (evita novas checagens ou publicações durante a reversão).
2. **Reativar a versão anterior no n8n:**
   - Consulte o campo **Antes** na mensagem de confirmação do grupo ou em `docs/operations/vigia_publicacoes.md` e reative a versão anterior no histórico de versões do workflow no n8n; ou
   - Restaure o JSON salvo antes do `apply` em `/dados/vigia/backups/<data>-<codigo>/<workflowId>.json`.
   - Se o aviso do grupo disse "Produção JÁ FOI ALTERADA" numa falha (aplicação parcial, check pós-apply, registro ou push), as versões e o caminho do backup estão nessa mensagem.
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
