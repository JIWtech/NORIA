# Vigia de erros da IA — desenho (11/12/2026)

## Por quê

Em 04/12 o monitoramento dos erros da IA foi feito por uma sessão do Claude aberta no PC do João, de 30 em 30 minutos: achar o erro, reproduzir no simulador com o Gemini real, escrever o teste que falha, corrigir e publicar com autorização. O objetivo é que esse ciclo rode sozinho na VPS, para todos os tenants, e que a equipe só precise ler um relatório no WhatsApp e aprovar a publicação.

## Objetivos

- A cada 45 minutos, detectar erros novos da IA em todos os tenants ativos.
- Investigar cada causa nova como em [monitoramento_respostas_2026-12-04.md](../../operations/monitoramento_respostas_2026-12-04.md) e preparar a correção com teste.
- Mandar no grupo da equipe um relatório resumido, com um código de aprovação.
- Publicar só depois de `publicar <código>` enviado por um dos três números autorizados (João e os dois colegas do projeto).

## Fora do escopo

- Decidir política comercial. Quando a causa é falta de decisão do negócio (vocabulário, política do tenant), o relatório traz a pergunta, não a correção.
- Alterar o Supabase de produção, configurações de tenant ou migrações. O robô só lê o banco.
- Responder clientes ou reenviar mensagens.

## O que não pode acontecer (mesmo que funcione)

- Uma mensagem de cliente levar a uma publicação sem aprovação humana. O Claude lê conteúdo não confiável; por isso ele nunca tem a chave de publicação.
- Publicar junto código que não foi aprovado (trabalho em andamento do `dev`).
- Misturar dados ou credenciais de tenants no relatório ou na investigação.
- Gastar sem teto: cada execução e cada dia têm limite de custo.

## Caminhos considerados

1. **Claude Code na VPS (escolhido).** `claude -p` num clone do repositório, com o CLAUDE.md, o AGENTS.md, o simulador e os testes que já existem. É o trabalho de 04/12 agendado; pouco código novo.
2. Serviço próprio com o Agent SDK. Controle mais fino das ferramentas, mas é um agente inteiro para construir e manter.
3. Agendamento na nuvem da Anthropic. Descartado: intervalo mínimo de 1 h, não escuta o grupo e exige os segredos na nuvem.

O Gemini (Neon) foi considerado como agente e descartado pelo João: o agente é o Claude Opus com esforço alto. O código do vigia é escrito pelo Neon (médio) com o Claude orquestrando.

## Desenho

Três peças, com poderes separados.

### 1. Vigia (sem IA, a cada 45 min)

- Agendado por timer na VPS, com trava para não rodar duas vezes ao mesmo tempo.
- Lê, desde o último ponto de controle:
  - `channel_events` com `ai_error` preenchido, contingência (`services_contingency`) ou `services_delivery_cancelled`;
  - turnos em revisão em `conversation_turn_queue`;
  - execuções com erro no n8n.
- Agrupa por tenant e por assinatura do erro (código, workflow, nó). Assinatura já investigada nas últimas 24 h só soma ocorrências ao relatório anterior.
- Sem nada novo, termina sem chamar o Claude.
- Guarda o estado (ponto de controle, assinaturas vistas, correções pendentes) num arquivo SQLite ou JSON no volume da VPS. Nada é gravado no banco de produção.

### 2. Investigador (Claude Code, Opus, esforço alto)

- Chamado pelo vigia com o pacote do erro: `claude -p --model opus --effort high --permission-mode dontAsk --max-budget-usd <teto> --output-format json --json-schema <relatório>`.
- Instruções do ciclo num arquivo próprio (`--append-system-prompt-file`), seguindo o fluxo de 04/12: separar decisão de negócio de erro real, reproduzir no simulador com o Gemini real dentro dos tetos (`SIM_MAX_CHAMADAS`), teste que falha antes, correção na fonte canônica, gerador, testes de regressão, `audit_anti_hardcode`.
- Trabalha numa worktree criada a partir da marca do que está no ar (ver Marca do que está no ar) e commita num branch `vigia/<código>`. Não faz push.
- Isolamento: sandbox ligado (`failIfUnavailable`), rede liberada só para a API da Anthropic e a do Gemini. Sem chave do n8n, sem Evolution, sem chave de serviço do Supabase. O sandbox não existe no Windows nativo: localmente o investigador é testado com um dublê, e a execução real dele só roda em Linux (WSL ou VPS).
- Base da correção: parte da marca do workflow onde o erro aconteceu. Se a correção precisar mudar outro workflow cuja marca aponta para um commit diferente, ele não corrige: o relatório pede um humano.
- No máximo 2 investigações por checagem; as demais assinaturas ficam para a próxima.
- Não acessa o banco. O vigia entrega o pacote do caso (eventos da conversa, configuração do tenant, execução do n8n) e atualiza antes a cópia do simulador; o investigador roda o simulador com `--sem-atualizar`. A worktree dele não tem `.env`, e o sandbox bloqueia a leitura do `.env` do vigia. Ele recebe só o token do Claude e a `GEMINI_API_KEY` (a mesma do atendimento, por isso o simulador roda uma simulação por vez e dentro dos tetos).
- Devolve um relatório estruturado: tenant, o que o cliente viu, causa, tipo (correção ou decisão de negócio), arquivos alterados, testes, resultado no Gemini real, workflows afetados, custo.

### 3. Publicador (sem IA)

- Recebe as mensagens do grupo pelo webhook da instância Evolution do robô.
- Aceita só `publicar <código>` e `recusar <código>` vindos dos números autorizados. Atenção: em grupos o WhatsApp pode mandar o participante como LID em vez do número; a lista de autorizados precisa casar os dois.
- O webhook exige um token próprio e só considera mensagens do grupo configurado.
- O código é aleatório, de uso único e vence em 24 h; código vencido conta como recusado. Publica na ordem em que as correções foram preparadas.
- Quando uma publicação muda a marca de um workflow que uma correção pendente também toca, essa correção fica desatualizada: o código antigo deixa de valer e ela volta ao investigador na checagem seguinte (refazer sobre a marca nova e rodar os testes), com código novo.
- Ao aprovar: gera o build do branch, roda o `check` do `publish_noria_scoped.cjs` e recusa se o diff contra o que está no ar tiver mais que os workflows da correção. Depois: backup, `apply`, novo `check`, atualiza a marca do que está no ar, integra no `dev` e faz push. Conflito no `dev` não é resolvido pelo robô: vai para o grupo.
- Responde no grupo com quem aprovou, versão antes e depois e como desfazer, e registra no documento de operação do dia.
- É a única peça com a chave do n8n e o push no GitHub.

### Marca do que está no ar

Hoje nada registra qual commit está publicado em cada workflow, e o `prod` do GitHub parou em 15/10. Toda publicação, manual ou do robô, passa a gravar uma tag por workflow (`no-ar/<slug-do-workflow>`) e a enviá-la ao GitHub. Antes de ligar o robô, um passo de arranque compara o que está no ar com os builds (`compare_live_workflows.cjs`) e cria as tags iniciais.

### Ajuste no simulador

Hoje o simulador sempre lê o `.env` da raiz (mesmo com `--sem-atualizar`) e guarda a cópia em `~/.noria-simulador`. Para o investigador rodar sem `.env`:

- com `--sem-atualizar`, a `GEMINI_API_KEY` pode vir do ambiente quando não houver `.env`;
- o diretório da cópia pode ser definido por variável de ambiente, para o vigia atualizar a cópia e o investigador lê-la.

O comportamento atual, com `.env` e sem a variável, não muda.

### Relatório no grupo (exemplo)

Telefones e nomes de clientes vão mascarados no relatório.

```
🔎 NB Bronze · 2 ocorrências · 14:05
O que a cliente viu: contingência no pedido de agenda sem serviço.
Causa: o compositor não pedia os dados de check_availability.missing.
Correção: instrução do compositor + regra do auditor (noria_core.js).
Testes: serviços 74/74, release 1128/0, Gemini real aprovado (3 chamadas).
Afeta: CORE compartilhado (todos os tenants de serviços).
Responda: publicar F7K2  ·  recusar F7K2
```

## Autorizações e mudanças de regra que dependem do João

- Autenticação do Claude: na fase de testes, o plano do João via `claude setup-token` (token de 1 ano em `CLAUDE_CODE_OAUTH_TOKEN`, gerado e colado por ele na VPS; não usar `--bare`, que ignora esse token, nem deixar `ANTHROPIC_API_KEY` no ambiente, que tem precedência em `-p`). O consumo divide o limite com o uso interativo dele; quando o limite acabar, o vigia avisa no grupo e tenta na próxima janela. Se virar operação contínua, reavaliar a chave de API (paga por uso), já que a documentação descreve o login da assinatura para "uso comum".
- Chaves: nenhuma nova. O `.env` que já existe é reaproveitado, mas cada peça recebe só o que precisa: o vigia, `SUPABASE_URL` e `SUPABASE_SERVICE_ROLE_KEY` (apenas leituras, em código sem IA) e `N8N_BASE_URL`/`N8N_API_KEY` para listar execuções; o publicador, a chave do n8n e o push; o investigador, nenhuma das duas.
- Instância Evolution para o número do robô e o grupo da equipe; números dos três aprovadores. Tudo em variáveis de ambiente na VPS, fora do repositório.
- Exceção registrada às regras do CLAUDE.md/AGENTS.md: o robô envia WhatsApp só para o grupo interno sem autorização a cada envio, e `publicar <código>` de um número autorizado vale como a autorização explícita da publicação.
- Instalação na VPS e criação das tags iniciais, depois de o trabalho local estar validado.

## Como será feito

- Código em Node (CommonJS, como `scripts/`), em `ops/vigia/`, com testes no executor do Node e dublês da Evolution, do n8n e do Supabase. Tudo testado localmente antes da VPS.
- O Neon (médio, via `agy` em accept-edits + sandbox) escreve o código passo a passo; o Claude revisa cada diff, roda os testes e commita um incremento por passo.

## Deixado para quem implementa

- Formato exato do estado local e do esquema JSON do relatório.
- Valores padrão dos tetos de custo (por execução e por dia).
- Unidade do timer (systemd ou cron do Easypanel) conforme a VPS.
