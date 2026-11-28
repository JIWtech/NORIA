# Plano: simulação de mensagens por tenant com o Gemini real

28/11/2026. As três decisões da etapa 0 foram tomadas em 28/11 (ver o fim do documento); a implementação ainda não começou. Escopo: NORIA, Joyeria, I&C Salon, Núbia oficial e Genesis (Royal 4x4 e Universo Prata ficam de fora).

## Objetivo

Qualquer tenant do escopo pode receber uma conversa simulada, com um comando e um arquivo de cenários. A simulação roda o motor real e a EXT real e chama o Gemini de verdade com a chave do `.env`, como já fazemos nos testes da Joyeria e da Núbia. Nada é gravado no Supabase, nenhuma mensagem sai pelo WhatsApp e o gasto tem teto.

## Estado atual

| Tenant | Simulador | Motor | Dados do tenant |
| --- | --- | --- | --- |
| Joyeria | `clients/joyeria/simulador/simular_conversa.cjs` | varejo (`runRetailTurnPrepare/Finalize`) | arquivos de proposta no repositório |
| Núbia oficial | `clients/clinica_nubia_oficial/simulador/simular_conversa.cjs` | serviços (`runServicesTurnPrepare/Finalize`) | leitura do tenant real em produção, só GET e filtrada pelo tenant |
| Genesis | `scripts/homolog/genesis_executor.cjs` | vendas (`runSalesTurnPrepare/Finalize`) | snapshots fora do repositório, chave exclusiva e autorização por execução |
| NORIA | não existe | genérico (`runTurn`) | — |
| I&C Salon | não existe | motor próprio (`clients/ic_saloon/salon_engine.js`) | — |

Os simuladores existentes repetem a mesma infraestrutura: leitura da chave, teto de chamadas, mensagens e tokens (padrão 5, 15 e 80 mil), parada no primeiro 429, modo seco (`SIM_SECO=1`), banco em memória, Evolution falsa e relatório.

## Regras que não mudam

1. **Nada sai e nada é gravado.** Escritas no Supabase e envios pela Evolution vão para memória.
2. **Rede fechada.** Durante a simulação, só o `generateContent` do Gemini. Na atualização da cópia, que vem antes, só `GET` do Supabase nas tabelas de configuração e catálogo, sempre filtrado pelo `tenant_id` do tenant simulado. Qualquer outro host ou método interrompe a execução.
3. **Chave só no processo.** A chave do Gemini é lida do `.env` e nunca é impressa, gravada ou enviada a outro host.
4. **Gasto com teto.** Padrões: 5 chamadas, 15 mensagens e 80 mil tokens por execução. Rodar mais exige pedido explícito (`SIM_MAX_CHAMADAS`, `SIM_MAX_MENSAGENS`, `SIM_MAX_TOKENS`). A simulação para no primeiro 429 e roda um cenário por vez, nunca em paralelo com a mesma chave.
5. **Sem tocar no cliente.** O `gemini_daily_limit` e os demais limites do tenant não mudam por causa da simulação.
6. **Isolamento.** A simulação de um tenant nunca lê configuração, catálogo ou credencial de outro.

## Desenho

```
scripts/simulador/
  simular_tenant.cjs          comando único: --tenant <slug> [--cenarios arquivo] [cenario ...]
  lib/nucleo.cjs              chave, teto, 429, modo seco, rede fechada, relatório
  lib/banco_memoria.cjs       Supabase em memória (eventos, fila, agenda, leads)
  lib/fonte_dados.cjs         atualiza a cópia local do tenant (GET escopado em produção) e a carrega
  adaptadores/servicos.cjs    Núbia (motor de serviços + EXT da Núbia)
  adaptadores/varejo.cjs      Joyeria (motor de varejo + EXT da Joyeria)
  adaptadores/vendas.cjs      Genesis (motor de vendas + EXT da Genesis)
  adaptadores/padrao.cjs      NORIA (runTurn genérico + EXT da NORIA)
  adaptadores/salon.cjs       I&C Salon (motor próprio + adaptador do Salon)
clients/<slug>/simulador/cenarios.json     cenários do tenant: { "nome": ["mensagem 1", "mensagem 2"] }
clients/<slug>/simulador/relatorios/       saídas de cada execução (sem dados de cliente)
```

O adaptador escolhe o motor pela `conversation_capability` e pela rota do tenant, da mesma forma que o roteador. Ele não decide nada sozinho: só monta o contexto e chama as fases reais.

## Etapas

| # | Etapa | Entrega | Pronto quando |
| --- | --- | --- | --- |
| 0 | Decisões | Fonte dos dados por tenant, chave dedicada, quem roda | Respostas às perguntas abaixo |
| 1 | Núcleo comum | `lib/nucleo.cjs`, `lib/banco_memoria.cjs`, `lib/fonte_dados.cjs`, extraídos dos simuladores da Joyeria e da Núbia | Testes determinísticos com Gemini falso: teto, 429, modo seco, rede fechada e escopo do tenant |
| 2 | Núbia e Joyeria no núcleo | Adaptadores `servicos` e `varejo`; os simuladores antigos passam a chamar o comando único | Mesmos cenários com `SIM_SECO=1` dão a mesma montagem; uma rodada real curta e autorizada por tenant |
| 3 | NORIA | Adaptador `padrao` e cenários iniciais | Modo seco e uma rodada real curta |
| 4 | I&C Salon | Adaptador `salon`, que carrega o motor próprio pelo mesmo caminho do gerador (`build_noria_workflows.cjs`) | Modo seco e uma rodada real curta, cobrindo pedido de agendamento |
| 5 | Genesis | Adaptador `vendas` aproveitando o `genesis_executor` (snapshots e chave exclusiva) | `--preflight` verde e uma rodada real curta autorizada |
| 6 | Guardas na suíte | Teste que roda cada adaptador em modo seco e falha se houver host fora da lista, leitura sem `tenant_id` ou escrita fora da memória | Entra nos testes de regressão do n8n |
| 7 | Documentação | README em `scripts/simulador/` com o uso, os tetos e como ler o relatório | Revisado |

### Andamento

- **Etapa 1 (28/11, local, sem commit):** feita. São três módulos, todos com testes que usam um Gemini e um Supabase falsos (`node --test "scripts/simulador/test/*.test.cjs"`, 22 de 22):
  - `scripts/simulador/lib/nucleo.cjs`: chave só no processo; cliente do Gemini que só aceita `generateContent`, com modo seco, teto de chamadas e uso por modelo; parada no 429 que continua valendo depois, mesmo que o motor engula o erro; orçamento de mensagens e tokens; trava de uma simulação por vez; argumentos.
  - `scripts/simulador/lib/banco_memoria.cjs`: Supabase em memória com filtros do PostgREST (`eq`, `neq`, `gt`, `gte`, `lt`, `lte`, `in`, `is`, `order`, `limit`). Grava eventos só em memória e bloqueia e registra RPCs e edições sem tratamento do adaptador.
  - `scripts/simulador/lib/fonte_dados.cjs`: atualiza a cópia local do tenant (só GET, tabelas permitidas, filtrada pelo tenant, recusa linha de outro tenant, sem campos de credencial, troca atômica do arquivo), carrega a cópia com a idade e serve leituras dela, só com o filtro do próprio tenant.
- **Diferença em relação aos simuladores atuais:** o 429 vira um erro próprio (`SimulacaoInterrompida`) em vez de `process.exit`. O comando único vai tratar o erro e mostrar o gasto.
- **Para a etapa 2:**
  - Ao carregar o motor, apontar `SUPABASE_URL` para o endereço simulado.
  - O filtro em memória ignora `or=(...)`, como o simulador atual da Núbia; conferir se alguma leitura do motor depende disso.

Cada etapa só começa com a anterior verde. As rodadas reais seguem a regra de gasto: só os cenários afetados, em sequência e dentro do teto.

## Custo

Cada turno gasta de 3 a 5 chamadas ao Gemini: interpretação, redação, auditoria e, se a auditoria reprovar, mais uma rodada. Com o teto padrão, uma execução fica em no máximo 5 chamadas e 80 mil tokens. O modo seco (`SIM_SECO=1`) confere tudo sem nenhuma chamada e é o padrão nos testes da suíte.

## Riscos

- **Teto de gasto do projeto Google.** Em 21/11, rodadas em paralelo levaram ao aviso de teto mensal. Como a chave é a mesma do atendimento (decisão de 28/11), um excesso nos testes pode afetar os clientes. Mitigação: uma simulação por vez, teto por execução, parada no primeiro 429 e suíte só em modo seco.
- **Divergência entre simulação e produção.** O simulador monta o contexto à parte. Mitigação: carregar o motor e a EXT das fontes canônicas (`n8n/sources/`, `clients/ic_saloon/`), sem cópia, e conferir a montagem no modo seco na suíte.
- **Dado real em relatório.** A leitura de produção traz configuração e catálogo, não conversas. Os relatórios não guardam a chave e não entram no Git se contiverem dado sensível.

## Decisões da etapa 0

1. **Fonte dos dados — decidido em 28/11:** a simulação é sempre local e usa sempre o que está no ar.
   - Antes de cada simulação, o comando atualiza uma cópia local da configuração do tenant (settings, prompt, regras, catálogo, horários). A leitura é só GET, nas tabelas de configuração e catálogo, filtrada pelo `tenant_id`, sem conversas de clientes.
   - A cópia fica fora do repositório (`%USERPROFILE%\.noria-simulador\<slug>\`), como os snapshots da Genesis.
   - Depois disso a simulação roda só com a cópia, sem acessar produção.
   - O relatório mostra a data e a hora da cópia usada.
   - `--sem-atualizar` reaproveita a cópia existente, por exemplo sem rede; o relatório avisa a idade da cópia.
2. **Chave — decidido em 28/11:** as simulações usam a `GEMINI_API_KEY` atual do `.env`, a mesma do atendimento. Como os testes e os clientes dividem o mesmo teto de gasto do projeto Google, valem estas proteções extras:
   - nenhuma execução real em paralelo, nem entre tenants: o comando recusa iniciar se outra simulação estiver rodando;
   - o teto padrão por execução (5 chamadas, 15 mensagens, 80 mil tokens) não sobe sem pedido explícito;
   - parada imediata no primeiro 429, com aviso de que o atendimento pode estar sendo afetado;
   - a suíte usa só o modo seco (`SIM_SECO=1`), nunca o Gemini real;
   - o relatório mostra as chamadas e os tokens gastos em cada execução.
3. **Quem roda — decidido em 28/11:** só a equipe técnica, pelo terminal. Simulador no painel fica fora deste plano.
