# Plano: segunda pessoa no mesmo pedido e auditor de preço que confere o texto errado (07/12/2026)

> **Para agentes:** use superpowers:executing-plans (nesta sessão) ou superpowers:subagent-driven-development, tarefa por tarefa. Os passos usam `- [ ]`.

**Objetivo:** quando a cliente pede para duas pessoas, o recibo do primeiro pedido vem seguido de uma frase do Gemini que trata da segunda pessoa. Quando o auditor de preço separa em trechos outro texto que não a mensagem conferida, ele tenta de novo uma vez, em vez de descartar uma resposta boa.

**Arquitetura:**
- O revisor, que já confere cada registro, passa a listar em `unanswered_quotes` o que a mensagem pede além desse registro.
- Com essa lista, o adaptador pede ao Gemini uma frase de seguimento e a entrega ao motor por `helpers.salonCreationFollowUp()`.
- O motor junta essa frase ao recibo só quando o pedido foi gravado.
- No auditor, o prompt passa a nomear o campo a separar (`message`). Um relatório que não reconstrói a mensagem ganha uma nova tentativa, se houver tempo.

**Tecnologias:** Node.js (`node:test`), nó de código do n8n, Gemini (`flash-lite` na redação e no auditor, `3.6-flash` no revisor).

**Spec:** [avaliação, seção “Agendamento difícil: a cliente e a sogra”](../../../clients/arte_bronze/simulador/avaliacao_gemini_real_2026-12-06.md#agendamento-difícil-a-cliente-e-a-sogra-0712-10h38)

## Restrições globais

- Arquivos são criados e alterados só com Edit/Write. O shell serve para ler, buscar, testar e git.
- Um commit por tarefa no `dev`, local, sem push.
- Publicar workflows, alterar o Supabase de produção ou enviar WhatsApp real só com autorização explícita do João, a cada vez.
- Gemini real: só os cenários afetados, em sequência, dentro do teto padrão (5 chamadas, 15 turnos, 80 mil tokens). O `agendamento_dificil_sogra` precisa de teto maior (18 chamadas, 250 mil tokens) e de nova autorização.
- Sem texto conversacional fixo novo:
  - o seguimento é escrito pelo Gemini;
  - regex só para parsing técnico (marcações, cifras);
  - a leitura semântica fica com o revisor ([regras CORE × EXT](../../../.agents/rules/anti-hardcode-core-ext.md)).
- Isolamento por tenant: nenhuma consulta nova. O seguimento usa só os dados do pedido do turno e a lista do revisor.
- O adaptador e o motor são os mesmos do I&C Salon, do Rharo e da Arte Bronze, então a mudança vale para os três.
- Depois de mudar o adaptador ou o motor, rode `node scripts/build_noria_workflows.cjs`. No manifesto, só podem mudar os hashes de `conversation_adapter.cjs` e `salon_engine.js`.

## Decisões de desenho

1. **O seguimento vai por um canal próprio** (`helpers.salonCreationFollowUp()`), e não como texto ao lado da marcação de criar o agendamento.
   - Por quê: o motor descarta o texto que vem junto da marcação, e os testes do motor dependem disso (`'Certo [ACAO: CRIAR_AGENDAMENTO|...]'` sai só com o recibo).
   - Custo: o motor ganha um ponto de leitura do adaptador, como já tem `salonAdapterDiagnostics`.
2. **Continua uma marcação por resposta,** que é a regra do motor (`salon_engine.js:2293`).
   - A segunda pessoa é registrada na mensagem seguinte.
   - O seguimento pede o que falta. Se não falta nada, pergunta se pode registrar o pedido dela também.
3. **O seguimento não passa a conversa para a equipe.**
   - O pedido pendente já põe a conversa na coluna “Aguardando confirmação” do painel.
   - Marcações, inclusive `[HUMANO_SOLICITADO]`, saem do texto do seguimento.
4. **A nova tentativa do auditor acontece só em `invalid_report`,** quando o relatório não reconstrói a mensagem, e se restarem pelo menos 6 s até o prazo das revisões (`AUDIT_RETRY_MIN_MS = 6000`).
   - Timeout, 429, resposta cortada e JSON inválido não repetem: são falhas do serviço, não confusão do modelo.

## Revisão: pontos que os testes não cobrem sozinhos

1. **Seguimento que afirma o registro da segunda pessoa:** o revisor do seguimento marca `claims_registration`, o adaptador descarta o texto e o recibo sai sozinho (teste da tarefa 3).
2. **Gravação que falha:** o seguimento não sai, porque o motor só o junta ao recibo quando o pedido foi gravado (teste da tarefa 2).
3. **Sem tempo para o seguimento:** a geração não começa (`repair_no_time`) e o recibo sai sozinho, como hoje (teste da tarefa 3).
4. **Trecho apontado pelo revisor que não está na mensagem atual:** é ignorado por `unansweredQuotes`, e não há seguimento (teste da tarefa 3).
5. **Auditor errado duas vezes seguidas:** só uma nova tentativa, e o caminho de reserva de hoje (`invalid_report`) continua igual (teste da tarefa 1).

---

### Tarefa 1: o auditor separa o campo certo e tenta de novo uma vez

**Arquivos:**
- Alterar: `clients/ic_saloon/price_guard.cjs:123` (`auditPrompt`)
- Alterar: `clients/ic_saloon/conversation_adapter.cjs:31-34` (nova constante) e `:385-461` (`priceAudit`)
- Testes: `clients/ic_saloon/conversation_adapter.test.cjs`

**Interfaces:**
- Produz:
  - `priceAudit(options, draft, reviewerQuote)` com a mesma assinatura e o mesmo retorno;
  - a nota `price_audit_retry` na trilha quando tenta de novo;
  - `const AUDIT_RETRY_MIN_MS = 6000`, ao lado de `REPAIR_MIN_MS`.

- [ ] **Passo 1: testes que falham**

```js
test('auditor que separa outro texto tenta de novo uma vez e o preço certo sai', async () => {
  const priceText = 'O corte custa R$ 140,00.';
  const priceSegment = { kind: 'catalog_price', text: priceText, service_id: 'corte', amount_cents: 14000, price_type: 'fixed' };
  let calls = 0;
  const result = await run({ ...priceQuestion, draft: priceText, verdict: okVerdict,
    priceReport: () => (++calls === 1 ? [{ kind: 'non_price', text: 'Quanto custa o corte?' }] : [priceSegment]) });
  assert.equal(result.text, priceText);
  assert.deepEqual(result.audits, [priceText, priceText]);
  assert.ok(result.diagnostics.adapter_trail.includes('price_audit_retry'));
  assert.equal(result.diagnostics.adapter_price_audit, undefined);
});

test('auditor errado duas vezes: uma nova tentativa só, e o caminho de reserva de hoje', async () => {
  const draft = 'O corte custa R$ 140,00.';
  const result = await run({ draft, verdict: okVerdict, priceReport: [{ kind: 'non_price', text: 'outra coisa' }], repairs: noGeneration });
  assert.equal(result.audits.filter(message => message === draft).length, 2);
  assert.equal(result.diagnostics.adapter_price_audit.reason, 'invalid_report');
});

// No nível do arquivo de teste (hoje só existe dentro do teste de prazos das revisões).
const isReviewRequest = options => String(options.body?.system_instruction?.parts?.[0]?.text || '').startsWith('Valide a resposta do salão');

test('sem 6 s antes do prazo das revisões, o auditor não tenta de novo', async () => {
  const draft = 'O corte custa R$ 140,00.';
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    // A revisão "demora" 35 s no relógio do turno: restam 5 s para a auditoria.
    const result = await run({ draft, verdict: okVerdict, priceReport: [{ kind: 'non_price', text: 'outra coisa' }], repairs: noGeneration,
      onRequest: options => { if (isReviewRequest(options)) clock += 35000; } });
    assert.equal(result.audits.filter(message => message === draft).length, 1);
    assert.ok(!result.diagnostics.adapter_trail.includes('price_audit_retry'));
  } finally {
    Date.now = realNow;
  }
});

test('o auditor separa só o campo message; os outros campos são contexto', () => {
  const { auditPrompt } = require('./price_guard.cjs').createPriceGuard('tenant-x');
  assert.match(auditPrompt, /Particione o campo message inteiro/);
  assert.match(auditPrompt, /current_customer_message e conversation_context são só contexto: nunca os copie nos trechos/);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Comando: `node --test --test-name-pattern="auditor" clients/ic_saloon/conversation_adapter.test.cjs`
Esperado:
- os testes 1, 2 e 4 FALHAM (`audits` com uma entrada, sem a nota, e o texto do prompt ausente);
- o teste 3 passa antes da mudança, como guarda do caminho negativo.

- [ ] **Passo 3: implementar**
  - Em `auditPrompt`, troque “Particione a mensagem inteira em trechos consecutivos” por “Particione o campo message inteiro em trechos consecutivos” e acrescente a frase “current_customer_message e conversation_context são só contexto: nunca os copie nos trechos.”
  - Em `priceAudit`, a chamada ao Gemini e a conferência do relatório vão para uma função interna. Quando o resultado for `unavailable('invalid_report')` na primeira vez e `judgeDeadline - Date.now() >= AUDIT_RETRY_MIN_MS`, chame `note('price_audit_retry')` e pergunte de novo, com o mesmo corpo. As outras falhas voltam direto.

- [ ] **Passo 4: rodar e ver passar**

Comando: `node --test clients/ic_saloon/conversation_adapter.test.cjs`
Esperado: todos passam (109 + 4).

- [ ] **Passo 5: commit** — `fix(salon): auditor de preço separa só a mensagem conferida e tenta de novo uma vez quando o relatório não a reconstrói`

### Tarefa 2: o motor junta o seguimento do adaptador ao recibo do pedido gravado

**Arquivos:**
- Alterar: `clients/ic_saloon/salon_engine.js:3596-3606`, no ramo de criação de `appointment_request`
- Testes: `scripts/test_salon_multi_request.cjs`. O `run()` ganha a opção `followUp`, e `helpers` recebe `salonCreationFollowUp: () => followUp` quando ela é dada.

**Interfaces:**
- Consome `helpers.salonCreationFollowUp`, uma função que devolve uma string. Ela é lida uma vez, só quando `requestAction.kind === 'create'` e o pedido foi gravado.
- O texto entra depois do recibo, separado por uma linha em branco (`'\n\n'`).
- Função ausente ou texto vazio deixam só o recibo.

- [ ] **Passo 1: testes que falham**

```js
test('pedido gravado: o seguimento do adaptador sai depois do recibo', async () => {
  const followUp = 'E a sua mãe, qual é o nome completo dela?';
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'], followUp });
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.\n\n' + followUp);
});

test('gravação que falha: o seguimento do adaptador não sai', async () => {
  const reply = 'Não consegui registrar agora; a equipe foi avisada para falar com você.';
  const r = await run({ request: contextual, appointments: [mother], oneOpenIndex: true, response: [girlfriend, reply],
    texts: ['Agora para minha namorada Ana Julia Souza'], followUp: 'E a sua mãe, qual é o nome completo dela?' });
  assert.equal(r.sentText, reply);
});

test('seguimento vazio: só o recibo, como antes', async () => {
  const r = await run({ request: contextual, appointments: [mother], response: girlfriend, texts: ['Agora para minha namorada Ana Julia Souza'], followUp: '' });
  assert.equal(r.sentText, 'Anotei, Ana Julia Souza: Escova, quarta-feira, 30 de setembro, às 15:00. A equipe vai confirmar.');
});
```

- [ ] **Passo 2: rodar e ver falhar**

Comando: `node --test scripts/test_salon_multi_request.cjs`
Esperado:
- o 1º FALHA, porque sai só o recibo;
- o 2º e o 3º passam antes da mudança, como guardas.

- [ ] **Passo 3: implementar**

No ramo de criação, logo depois de `renderAppointmentRequest`:
- leia o seguimento só quando `requestAction.kind === 'create'` e `typeof helpers.salonCreationFollowUp === 'function'`;
- aplique `String(...).trim()`;
- faça `responseText = followUp ? received + '\n\n' + followUp : received`.

O caminho de erro (`catch`) não lê o seguimento.

- [ ] **Passo 4: rodar e ver passar**

Comandos: `node --test scripts/test_salon_multi_request.cjs scripts/test_appointment_request_core.cjs scripts/test_appointment_request_commands.cjs`
Esperado:
- tudo passa em `test_salon_multi_request` e em `test_appointment_request_commands`;
- `test_appointment_request_core` falha igual a antes, se for o caso da biblioteca de banco de teste ausente na máquina. Compare com a execução antes da mudança.

- [ ] **Passo 5: commit** — `feat(salon): recibo do pedido gravado leva o seguimento do adaptador`

### Tarefa 3: o adaptador escreve o seguimento quando o registro deixa algo da mensagem de fora

**Arquivos:**
- Alterar: `clients/ic_saloon/conversation_adapter.cjs`:
  - a frase nova do revisor, depois da regra de `unanswered_quotes` (`:319`);
  - o estado `let creationFollowUp = ''` junto de `trail` (`:118`);
  - a limpeza no início de cada geração principal, junto de `let reviewCorrection` (`:621`);
  - o ramo de criação, antes de `finish('creation_allowed', ...)` (`:973`);
  - a chave nova no `Proxy` (`:1176-1184`).
- Testes: `clients/ic_saloon/conversation_adapter.test.cjs`. O `core` de teste passa a devolver `followUp: typeof helpers.salonCreationFollowUp === 'function' ? helpers.salonCreationFollowUp() : null`, e `run()` o repassa.

**Interfaces:**
- Consome:
  - `unansweredQuotes(verdict, current)`, que já existe;
  - `compose(intent, template, data, required)`, que já existe;
  - a leitura do motor da Tarefa 2.
- Produz `helpers.salonCreationFollowUp()`, que devolve o texto e o apaga, para ser lido uma vez.
- Nota `creation_follow_up` quando há seguimento.

**Frase nova do revisor (texto exato):**
> Na conferência de um registro (com booking), liste em unanswered_quotes os trechos da mensagem atual que pedem algo que o registro de booking não cobre, como serviço, dia ou horário para outra pessoa ou outra pergunta; o próprio registro (nome, serviço, dia e hora de booking) não entra.

**Intenção do seguimento, para `compose` (texto exato):**
> O pedido em pedido_registrado foi registrado agora, e o sistema envia antes desta mensagem a confirmação de recebimento com serviço, dia e hora. Escreva só a continuação, em uma ou duas frases curtas: sem cumprimentar, sem repetir a confirmação e sem dizer que outro pedido foi registrado, anotado ou confirmado. Responda aos trechos_sem_resposta com o catálogo e as regras do salão. Se um trecho pede serviço para outra pessoa, diga que o pedido dela é registrado separado e peça só o que falta para registrá-lo (nome completo, serviço, dia ou horário); se nada faltar, pergunte se pode registrar o dela também. O que as regras do salão mandam passar para a equipe não é respondido: diga que a equipe responde isso por aqui.

- Os dados vão como `{ pedido_registrado: { nome, servicos, data, hora }, trechos_sem_resposta }`, com o template `''`.
- O seguimento é `visibleText(texto devolvido)`, sem marcações.

- [ ] **Passo 1: testes que falham**

```js
const companion = 'minha mãe pode ir junto no mesmo horário?';
const followText = 'Para a sua mãe, me passa o nome completo dela que eu registro o pedido dela separado?';
const companionVerdict = body => (body.booking ? { ...withEvidence, unanswered_quotes: [companion] } : okVerdict);

test('registro que deixa a outra pessoa de fora: o seguimento do Gemini vai ao motor, e a resposta continua só a marcação', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText] });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, followText);
  assert.equal(result.diagnostics.adapter_outcome, 'creation_allowed');
  assert.ok(result.diagnostics.adapter_trail.includes('creation_follow_up'));
  const guidance = result.generations.at(-1).map(part => part.text).join(' ');
  assert.ok(guidance.includes(companion));
  assert.match(guidance, /pedido_registrado/);
});

test('registro sem nada de fora: nenhum seguimento e nenhuma geração a mais', async () => {
  const result = await run();
  assert.equal(result.followUp, '');
  assert.equal(result.generations.length, 1);
});

test('seguimento que afirma o registro da outra pessoa é descartado e o recibo sai sozinho', async () => {
  const result = await run({ currentText: 'E ' + companion, repairs: ['Já registrei a sua mãe também!'],
    verdict: body => (body.booking ? companionVerdict(body) : { ...okVerdict, claims_registration: true }) });
  assert.equal(result.text, tag);
  assert.equal(result.followUp, '');
});

test('trecho do revisor que não está na mensagem atual não gera seguimento', async () => {
  const result = await run({ verdict: body => (body.booking ? { ...withEvidence, unanswered_quotes: ['quero cancelar'] } : okVerdict) });
  assert.equal(result.followUp, '');
  assert.equal(result.generations.length, 1);
});

test('seguimento sai sem marcações', async () => {
  const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText + ' [HUMANO_SOLICITADO]'] });
  assert.equal(result.followUp, followText);
});

test('sem tempo para o seguimento, o recibo sai sozinho', async () => {
  const realNow = Date.now;
  let clock = realNow.call(Date);
  Date.now = () => clock;
  try {
    // A revisão do registro "demora" 31 s: restam 9 s, menos que REPAIR_MIN_MS (10 s).
    const result = await run({ currentText: 'E ' + companion, verdict: companionVerdict, repairs: [followText],
      onRequest: options => { if (isReviewRequest(options)) clock += 31000; } });
    assert.equal(result.text, tag);
    assert.equal(result.followUp, '');
    assert.ok(result.diagnostics.adapter_trail.includes('repair_no_time'));
  } finally {
    Date.now = realNow;
  }
});

test('revisor do registro recebe a regra de unanswered_quotes para o que o registro não cobre', async () => {
  const result = await run();
  const system = result.requests.find(isReviewRequest).body.system_instruction.parts[0].text;
  assert.match(system, /Na conferência de um registro \(com booking\), liste em unanswered_quotes/);
});
```

- [ ] **Passo 2: rodar e ver falhar**

Comando: `node --test --test-name-pattern="seguimento|registro" clients/ic_saloon/conversation_adapter.test.cjs`
Esperado:
- FALHAM o 1º (`followUp` é `null` ou vazio), o 5º e o 7º;
- o 2º, o 3º, o 4º e o 6º falham só porque `followUp` vem `null`. Depois de mudar o `core` de teste, passam antes da implementação, como guardas.

- [ ] **Passo 3: implementar**
  - Acrescente a frase do revisor.
  - Crie o estado e a chave `salonCreationFollowUp` no `Proxy`, que devolve e apaga.
  - Limpe o estado no início de cada geração principal.
  - No ramo de criação, antes do `return finish('creation_allowed', ...)`:
    - faça `const pending = unansweredQuotes(verdict, current)`;
    - se `pending.length`, chame `compose` com a intenção acima;
    - se o texto visível não for vazio, guarde-o em `creationFollowUp` e chame `note('creation_follow_up')`.

- [ ] **Passo 4: rodar e ver passar**

Comando: `node --test clients/ic_saloon/conversation_adapter.test.cjs`
Esperado: todos passam (113 + 7).

- [ ] **Passo 5: commit** — `feat(salon): seguimento do Gemini depois do recibo quando o pedido deixa outra pessoa ou pergunta de fora`

### Tarefa 4: gerador, regressões e Gemini real

- [ ] **Passo 1:** rode `node scripts/build_noria_workflows.cjs` e depois `git diff --stat n8n/`.
  - Esperado: no manifesto, só mudam os hashes de `salon_engine.js` e `conversation_adapter.cjs`.
  - Revise os artefatos gerados do Salon, do Rharo e da Arte Bronze.
- [ ] **Passo 2:** rode as regressões da rodada de 06/12:
  - adapter, route e relay;
  - `calendario_e_revisor`, `alinhamento`, `multi_request`, `no_conversational_regex`, `slot_proposal`, `cancel`, `reschedule`, `export_fixes`, `holiday` e `anti_hardcode`;
  - simulador.

  Esperado: verdes, com as mesmas exceções de ambiente já registradas (PGlite ausente, `NORIA_REF_DIR` ausente).
- [ ] **Passo 3:** Gemini real, um cenário por rodada, com `--sem-atualizar` e `SIM_DETALHE=completo`:
  - `complexo_amigas_quinta_sinal`, `agendamento_em_etapas` e `primeiro_contato_preco`, no teto padrão;
  - `agendamento_dificil_sogra` só com nova autorização do João, com `SIM_MAX_CHAMADAS=18 SIM_MAX_TOKENS=250000`.

  Esperado:
  - **Turno 2:** recibo da Jéssica e um seguimento que pede o nome completo da Dona Cida.
  - **Turno 3:** registra a Aparecida Souza Lima (Express, 09/12 às 10h30) ou, no mínimo, responde sábado e a promoção sem afirmar registro falso.
  - Nenhuma correção boa descartada por `invalid_report`.
- [ ] **Passo 4:** registre o resultado na avaliação e faça o commit — `docs(arte_bronze): validação da segunda pessoa e do auditor no Gemini real`.
- [ ] **Passo 5:** publicar só com autorização.
  - O workflow da Arte Bronze é `s8PSiFqzw3mMfrjG`, e o rollback é a versão `e8c9e26f`.
  - Os workflows do I&C Salon e do Rharo também levam o adaptador e o motor.

## Fora deste plano (decisões)

- **Registrar duas pessoas na mesma resposta (duas marcações):** o motor proíbe, e mudar isso é decisão de arquitetura.
- **Turno 3 passado para a equipe em vez de registrar a sogra:** se a validação mostrar que continua acontecendo com o seguimento, vira plano próprio.
- **Ordem dos campos do JSON do auditor:** só se a nova tentativa não bastar.
- **Prompt v2.4 (“nova assistente do Arte Bronze”) e o `04`:** são decisões do João, em aberto.
