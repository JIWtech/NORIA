'use strict';
// Alinhamento das regras do redator do perfil salão (I&C Salon e Rharo), 04/12/2026: cada regra tem um dono e não se
// repete nas outras camadas (docs/operations/salon_alinhamento_regras_2026-12-04.md).
// - prompt do tenant (propostas 27 do I&C Salon e 01 do Rharo): persona, política comercial e casos de passagem;
// - motor (n8n/sources/salon/salon_engine.js): protocolo de tags, datas, agenda, destinatário e preço só a pedido;
// - adaptador (buildContext em n8n/sources/salon/conversation_adapter.cjs): dados do contato e guardas do código.
// Também aplica e reverte as duas propostas no PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { declarations } = require('./lib/core_test_harness.cjs');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const between = (text, start, end) => {
  const from = text.indexOf(start);
  const to = text.indexOf(end, from);
  assert.ok(from >= 0 && to > from, 'trecho não encontrado: ' + start);
  return text.slice(from, to);
};

const engineSource = read('n8n/sources/salon/salon_engine.js');
const adapterSource = read('n8n/sources/salon/conversation_adapter.cjs');
// Instrução do redator no motor: das regras do pedido até o fim do texto de sistema.
const engine = between(engineSource, 'const bookingRules =', '- Não interrompa a resposta no meio.');
// Contexto que o adaptador acrescenta em todo turno.
const adapter = between(adapterSource, 'const buildContext = repair => [', "].join(' ');");

const proposals = {
  ic_salon: {
    apply: 'clients/ic_saloon/27_proposta_prompt_v19_alinhado.sql', rollback: 'clients/ic_saloon/27_proposta_prompt_v19_alinhado_rollback.sql',
    tenant: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', previous: 'ic_salon_recepcao_v18_enxuto', next: 'ic_salon_recepcao_v19_alinhado',
    backup: 'system_prompt_v18_backup', marker: 'salon_v19_rollback', error: 'IC_SALON_V19',
    facts: ['Av. das Acácias, 207', '45 dias', 'César, Ítalo, Rose e Elisa', 'até 10x', 'três medidas', '50% via Pix', '15 minutos'],
  },
  rharo: {
    apply: 'clients/rharo/01_proposta_prompt_v20_alinhado.sql', rollback: 'clients/rharo/01_proposta_prompt_v20_alinhado_rollback.sql',
    tenant: 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', previous: 'rharo_recepcao_v19_loiro', next: 'rharo_recepcao_v20_alinhado',
    backup: 'system_prompt_v19_backup', marker: 'rharo_v20_rollback', error: 'RHARO_V20',
    facts: ['Av. Brás de Pina, 2642', '45 dias', 'Rômulo, Geovanna e Beatriz', 'até 10x', 'três medidas', '50% via Pix', '15 minutos', '“fazem loiro?”'],
  },
};
for (const proposal of Object.values(proposals)) {
  proposal.sql = read(proposal.apply);
  proposal.prompt = proposal.sql.split('$prompt$')[1];
}
const prompts = Object.values(proposals).map(proposal => proposal.prompt);

// [regra, dono, padrão no dono, padrões proibidos em cada outra camada]
const ownership = [
  ['agenda: não vê vaga nem sugere horário livre', 'motor', /Você não vê a agenda, não confirma e não reserva horário/,
    { adapter: /vê a agenda|disponibilidade/, prompt: /não vê a agenda|promete vaga/ }],
  ['preço só a pedido; oferta, lista e marcar não são pedido', 'motor', /Só informe o preço oficial quando a mensagem atual pedir valor ou orçamento; perguntar se o salão faz um serviço/,
    { adapter: /Informe preço somente/, prompt: /só se a mensagem atual pedir valor|não autoriza cifra/ }],
  ['duração só se perguntarem', 'motor', /Não cite a duração do serviço se a pessoa não perguntou/,
    { adapter: /duração/, prompt: /antecipe duração/ }],
  ['uma pergunta por vez e reaproveitar dados', 'motor', /Faca somente UMA pergunta por mensagem/,
    { prompt: /uma pergunta por vez|reaproveite/i }],
  ['dia da semana sem data', 'motor', /dateContext\.weekdayDates/,
    { motor: /proxima ocorrencia futura/, prompt: /Dia da semana sem data/ }],
  ['perfil e reservas não comprovam identidade; vocativo; destinatário', 'motor', /pessoa_atendida de um agendamento é da beneficiária[\s\S]*Uma correção explícita do destinatário prevalece: reconheça a correção/,
    { adapter: /NOME EXIBIDO|vocativo|mesma pessoa ou outra/, prompt: /Nome de perfil|vocativo|mesma pessoa ou outra|Se corrigirem quem/ }],
  ['desistência de pedido pendente com a tag', 'motor', /Quando a pessoa desistir de um pedido pendente[^']*CANCELAR_PEDIDO/,
    { adapter: /CANCELAR_PEDIDO|Desistência/, prompt: /tag de cancelamento|Ao desistir/ }],
  ['registro só com a tag; recibo é do sistema', 'motor', /O sistema escreve a confirmação de recebimento/,
    { adapter: /recibo|Quem confirma o registro/, prompt: /sem resumo|registre imediatamente|nunca atrasam o registro/ }],
  ['expediente no aviso de passagem', 'motor', /Ao encaminhar para humano com expediente fechado/,
    { prompt: /considerando o expediente/ }],
  // 24/12/2026: o horário vem do cadastro. Os prompts só deixam de repeti-lo com as propostas 26 (Arte Bronze) e 34 (I&C Salon).
  ['horário de funcionamento vem do cadastro', 'motor', /\$\{salonWeeklyHoursLines\(context\)\}/,
    { adapter: /às 20h|9h–18h/ }],
  ['boas-vindas e nome do salão', 'prompt', /não cite o nome do salão, “bem-vinda”, “bem-vindo”/,
    { motor: /bem-vind|boas-vindas/, adapter: /bem-vind|boas-vindas/ }],
  ['tratamento neutro com exemplos', 'prompt', /Trate a pessoa de forma neutra até ela indicar o gênero: sem “querida”, “linda”, “tranquila”/,
    { adapter: /flexão de gênero|homem ou mulher/, motor: /\|\|\s*settings\.tone|\$\{settings\.tone/ }],
  ['dúvida avulsa encerra; coleta só a pedido', 'prompt', /Dúvida avulsa de serviço, preço ou endereço: responda e encerre\. Só colete dados ao pedirem para marcar/,
    { adapter: /responda ao que foi perguntado e encerre|Retome a coleta/ }],
  ['faixa de horário pede hora exata', 'prompt', /Faixa de horário ou turno .* é preferência, não horário escolhido: pergunte a hora exata/,
    { adapter: /faixa/i }],
  ['casos e aviso da passagem para a equipe', 'prompt', /Passe para a equipe com \[HUMANO_SOLICITADO\] somente se:[\s\S]*Confirmar o horário de um pedido em coleta não é passar para a equipe[\s\S]*nunca cite o preço de outro[\s\S]*passou a conversa para a equipe e que alguém vai responder por aqui/,
    { adapter: /HUMANO_SOLICITADO|passar para a equipe/, motor: /Mudar um pedido ou mudar|Para uma solicitação sobre alterar|Use humano apenas para/ }],
  ['sinal após falta (política)', 'prompt', /Se o sistema indicar falta no último atendimento da pessoa, explique com cuidado que o novo pedido exige sinal de 50% via Pix/,
    { adapter: /50%|Pix|deposit_rule|SINAL OBRIGATÓRIO/ }],
];
const layers = { motor: [engine], adapter: [adapter], prompt: prompts };

for (const [rule, owner, present, forbidden] of ownership) {
  test('regra com dono único: ' + rule, () => {
    for (const text of layers[owner]) assert.match(text, present, owner + ' deve ter a regra');
    for (const [layer, pattern] of Object.entries(forbidden)) {
      for (const text of layers[layer]) assert.doesNotMatch(text, pattern, layer + ' não repete a regra de ' + owner);
    }
  });
}

test('motor: ATUALIZAR_PEDIDO só quando as instruções do salão deixam a mudança com a IA; a decisão da passagem é do prompt', () => {
  assert.match(engine, /Use ATUALIZAR_PEDIDO somente se as instruções do salão deixarem essa mudança com você/);
  assert.match(engine, /Os motivos para passar à equipe estão nas instruções do salão/);
  for (const prompt of prompts) assert.match(prompt, /quiserem mudar um pedido já enviado, ou remarcar, cancelar ou incluir serviço numa reserva confirmada/);
});

// Gemini real (04/12, gemini-3.6-flash low): com "Se trouxer assunto, responda já", a primeira resposta ia direto ao assunto,
// sem cumprimento nem apresentação. A apresentação vale mesmo com assunto; só o aviso de passagem não a tem (regra de 03/12).
test('primeira resposta se apresenta mesmo com assunto; o aviso de passagem não se apresenta', () => {
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /Se trouxer assunto, responda já/);
    assert.match(prompt, /Na primeira resposta da conversa, comece pelo cumprimento e apresente-se como integrante mais nova da equipe, sem nome próprio, mesmo quando a pessoa já trouxer um assunto/);
    assert.match(prompt, /A exceção é o aviso de passagem para a equipe, em que você não se apresenta/);
    assert.match(prompt, /Ao passar, escreva um aviso curto antes da tag, sem se apresentar/);
  }
});

// Gemini real (04/12, mesmo modelo, prompt já corrigido): "Quanto custa pé e mão?" ainda saiu sem cumprimento nem
// apresentação. O motor só falava da abertura quando havia histórico; agora diz também quando é a primeira resposta e
// remete ao prompt, que continua dono do que a abertura diz.
test('motor marca a primeira resposta da conversa e remete à abertura do prompt; com histórico, sem saudação', () => {
  // Desde 09/12 a regra fica em openingRule: com saudação de primeira vez configurada, a primeira resposta distingue cliente
  // já conhecida de cliente nova; sem ela (knownClient null) sai a mesma frase de antes.
  // Desde 09/12 (conversa da Thaís), a primeira resposta do dia numa conversa antiga pode devolver o cumprimento.
  assert.match(engine, /const openingRule = resumedAnotherDay\s*\?\s*'- Conversa em andamento, retomada em outro dia:/);
  assert.match(engine, /:\s*hasHistory\s*\?\s*'- A conversa já tem histórico: não abra a resposta com saudação, cumprimento ou vocativo de abertura; vá direto ao assunto\.'/);
  assert.match(engine, /:\s*'- Esta é a primeira resposta da conversa: abra como as instruções do salão pedem para a primeira resposta, mesmo quando a pessoa já trouxer um assunto\.';/);
  assert.match(engine, /^\$\{openingRule\}$/m);
  assert.doesNotMatch(engine, /Se a conversa já possui histórico, não abra/);
  assert.doesNotMatch(engine, /apresente-se|integrante mais nova/, 'o conteúdo da apresentação é do prompt');
});

// Causa achada em seguida: o ingresso grava a mensagem atual em channel_events antes de o motor rodar, e o histórico a
// traz. Com "tem texto no histórico", a primeira mensagem já contava como conversa em andamento e o motor mandava não
// cumprimentar. Em andamento é quando já houve resposta nesta sessão, como no noria_core.
test('conversa em andamento só depois de uma resposta; a mensagem atual gravada no histórico não conta', () => {
  const ctx = {};
  vm.runInNewContext(declarations(engineSource, ['conversationHasReply']), ctx);
  const current = { direction: 'inbound', sender_type: 'contact', message_text: 'Quanto custa pé e mão?', response_text: null };
  assert.equal(ctx.conversationHasReply([]), false);
  assert.equal(ctx.conversationHasReply([current]), false);
  assert.equal(ctx.conversationHasReply([{ direction: 'inbound', sender_type: 'contact', message_text: 'oi' }, current]), false);
  assert.equal(ctx.conversationHasReply([{ direction: 'inbound', sender_type: 'contact', message_text: 'oi', response_text: 'Olá!' }, current]), true);
  assert.equal(ctx.conversationHasReply([{ direction: 'outbound', sender_type: 'human', message_text: 'Bom dia!' }, current]), true);
  assert.match(engineSource, /const hasHistory = conversationHasReply\(history\);/);
});

test('fato ausente passa já para a equipe, sem esperar a pessoa insistir (regra de 03/12 do revisor)', () => {
  for (const prompt of prompts) {
    assert.doesNotMatch(prompt, /insistir/);
    assert.match(prompt, /a resposta deixar para a equipe confirmar ou resolver algo da mensagem atual que o catálogo e estas regras não respondem/);
  }
});

test('adaptador: só dados do contato e guardas; sem percentual de sinal nem regra comercial no código', () => {
  assert.doesNotMatch(adapterSource, /50% via Pix|deposit_rule/);
  assert.match(adapter, /FALTAS REGISTRADAS DESTE CONTATO \(dado do sistema\)/);
  assert.match(adapter, /RESERVAS FUTURAS DESTE CONTATO/);
  assert.match(adapter, /devolva somente a tag de registro/);
});

test('propostas: sem sintaxe de tag de ação, fatos de cada salão preservados e o mesmo texto fora dos dados do tenant', () => {
  for (const { prompt, facts } of Object.values(proposals)) {
    assert.doesNotMatch(prompt, /\[ACAO:|CATALOGO_COMPLETO/, 'sintaxe de tag fica no motor');
    for (const fact of facts) assert.ok(prompt.includes(fact), fact);
  }
  // Fora das linhas com nome, endereço, equipe e a regra do loiro do Rharo, os dois prompts são iguais.
  const salon = proposals.ic_salon.prompt.split('\n');
  const rharo = proposals.rharo.prompt.split('\n');
  const onlyRharo = rharo.filter(line => !salon.includes(line));
  const onlySalon = salon.filter(line => !rharo.includes(line));
  assert.equal(onlySalon.length, 3, onlySalon.join('\n'));
  assert.equal(onlyRharo.length, 4, onlyRharo.join('\n'));
  assert.ok(onlyRharo.some(line => line.startsWith('- Pergunta sobre loiro')));
});

const md5 = text => crypto.createHash('md5').update(text, 'utf8').digest('hex');
const PREVIOUS = 'prompt anterior literal — Terça a sábado, 9h–18h.';

async function database(proposal, settings) {
  const pg = new PGlite();
  await pg.exec(`create table public.tenants (id uuid primary key, slug text);
    create table public.tenant_settings (tenant_id uuid primary key, settings jsonb, updated_at timestamptz);
    insert into public.tenants values ('${proposal.tenant}', '${proposal === proposals.rharo ? 'rharo' : 'ic_salon'}');`);
  await pg.query('insert into public.tenant_settings values ($1, $2, now())', [proposal.tenant, JSON.stringify(settings)]);
  return pg;
}
const settingsOf = async pg => (await pg.query('select settings from public.tenant_settings')).rows[0].settings;
// A proposta confere o MD5 do prompt que está no ar; aqui ele é trocado pelo MD5 do texto de teste.
const applyFor = proposal => proposal.sql.replace(/v_previous_md5 constant text := '[0-9a-f]{32}'/, "v_previous_md5 constant text := '" + md5(PREVIOUS) + "'");

for (const [slug, proposal] of Object.entries(proposals)) {
  test(slug + ': apply troca só o prompt e a revisão, guarda o anterior; reaplicar não muda; rollback restaura', async () => {
    assert.match(proposal.sql, /v_previous_md5 constant text := '[0-9a-f]{32}'/);
    const before = { system_prompt: PREVIOUS, prompt_revision: proposal.previous, ai_model: 'gemini-3.5-flash-lite', payment: { pix_key: 'sentinela' } };
    const pg = await database(proposal, before);
    await pg.exec(applyFor(proposal));
    const after = await settingsOf(pg);
    assert.equal(after.prompt_revision, proposal.next);
    assert.equal(after.system_prompt, proposal.prompt);
    assert.equal(after[proposal.backup], PREVIOUS);
    assert.equal(after[proposal.marker].applied_prompt_md5, md5(proposal.prompt));
    assert.equal(after.ai_model, 'gemini-3.5-flash-lite');
    assert.deepEqual(after.payment, before.payment);
    await pg.exec(applyFor(proposal));
    assert.deepEqual(await settingsOf(pg), after, 'reaplicar não muda nada');
    await pg.exec(read(proposal.rollback));
    assert.deepEqual(await settingsOf(pg), before, 'rollback restaura bit a bit');
  });

  test(slug + ': apply recusa prompt editado e rollback recusa v19/v20 alterado depois de aplicado', async () => {
    const edited = await database(proposal, { system_prompt: PREVIOUS + ' editado', prompt_revision: proposal.previous });
    await assert.rejects(edited.exec(applyFor(proposal)), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
    const other = await database(proposal, { system_prompt: PREVIOUS, prompt_revision: 'outra_revisao' });
    await assert.rejects(other.exec(applyFor(proposal)), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
    const pg = await database(proposal, { system_prompt: PREVIOUS, prompt_revision: proposal.previous });
    await pg.exec(applyFor(proposal));
    await pg.query("update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', '\"mudado no painel\"')");
    await assert.rejects(pg.exec(read(proposal.rollback)), new RegExp(proposal.error + '_ROLLBACK_STATE_CHANGED'));
  });
}

// 28: modelo e raciocínio do I&C Salon, depois do v19 e do workflow alinhado.
const modelo = { apply: read('clients/ic_saloon/28_modelo_3_6_flash.sql'), rollback: read('clients/ic_saloon/28_modelo_3_6_flash_rollback.sql') };

test('ic_salon 28: troca só modelo e raciocínio; reaplicar não muda; rollback restaura; recusa estado inesperado', async () => {
  const before = { prompt_revision: proposals.ic_salon.next, system_prompt: 'v19', ai_model: 'gemini-3.5-flash-lite',
    review_model: 'gemini-3.6-flash', payment: { pix_key: 'sentinela' } };
  const pg = await database(proposals.ic_salon, before);
  await pg.exec(modelo.apply);
  const after = await settingsOf(pg);
  assert.deepEqual(after, { ...before, ai_model: 'gemini-3.6-flash', ai_thinking_level: 'low', review_thinking_level: 'medium',
    ic_salon_modelo_rollback: { previous_ai_model: 'gemini-3.5-flash-lite' } });
  await pg.exec(modelo.apply);
  assert.deepEqual(await settingsOf(pg), after, 'reaplicar não muda nada');
  await pg.exec(modelo.rollback);
  assert.deepEqual(await settingsOf(pg), before, 'rollback restaura');
  await pg.exec(modelo.rollback);
  assert.deepEqual(await settingsOf(pg), before, 'rollback sem a marca não muda nada');

  const semV19 = await database(proposals.ic_salon, { ...before, prompt_revision: proposals.ic_salon.previous });
  await assert.rejects(semV19.exec(modelo.apply), /IC_SALON_MODELO_PRECONDITION_FAILED/);
  const outroModelo = await database(proposals.ic_salon, { ...before, ai_model: 'gemini-2.5-flash' });
  await assert.rejects(outroModelo.exec(modelo.apply), /IC_SALON_MODELO_PRECONDITION_FAILED/);
  await pg.exec(modelo.apply);
  await pg.query("update public.tenant_settings set settings = jsonb_set(settings, '{ai_thinking_level}', '\"high\"')");
  await assert.rejects(pg.exec(modelo.rollback), /IC_SALON_MODELO_ROLLBACK_STATE_CHANGED/);
});
