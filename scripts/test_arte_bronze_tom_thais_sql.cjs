// Arte Bronze: tom de conversa da Thaís (16, pedido do João em 12/12/2026, a partir de 4 conversas reais dela no WhatsApp).
// Contrato: parte do prompt v3 que está em produção (md5 conferido), muda só o tom (ATENDIMENTO, PRIMEIRA RESPOSTA e EXEMPLO
// DE TOM), fica abaixo de 10 mil caracteres, não mexe em regra, preço, flyer, sinal, horário nem catálogo, e o rollback volta
// exatamente o estado anterior.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients/arte_bronze', file), 'utf8').replace(/\r\n/g, '\n');
const tenant = 'a2defb01-44f8-4eb4-ac28-2b420c995a4c';
const outro = 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3';
const promptV25 = read('11_saudacao_e_sinal_v25.sql').match(/\$prompt\$([\s\S]*?)\$prompt\$/)[1];
// O João liberou o prompt crescer um pouco nesta versão (12/12/2026, “não exagerar”): +700 sobre o teto de 10 mil da 14.
// O revisor corta salon_rules em 16000 (conversation_adapter.cjs). A 20 (exemplo de preço, 12/12/2026) levou o teto a 10800.
const LIMITE = 10800;
const SQL = '16_tom_da_thais.sql';
const ROLLBACK = '16_tom_da_thais_rollback.sql';
// Textos fixos como em produção em 10/12/2026 (cópia do simulador da publicação da v3, só leitura).
const FIXOS = {
  received_template: 'Só um momento, minha maravilhosa! Vou conferir se {servicos} tem vaga para {data}, às {hora} ☀️\nJá te trago o retorno por aqui.',
  confirmation_template: 'Prontinho, maravilhosa! Seu horário está confirmado: {servicos}, {data}, às {hora} ☀️🤎\nChegue 10 minutinhos antes, venha de banho tomado, sem óleo e sem hidratante no corpo, e traga óculos de sol, protetor solar para o rosto, sabonete e toalha.',
  ack_message: 'Recebi seu comprovante, minha maravilhosa! 🤎 A equipe já vai conferir e te enviar a confirmação final do seu horário por aqui.',
  confirmation_message: 'Prontinho, maravilhosa! Sinal confirmado e seu horário está garantido: {servicos}, {data}, às {hora} ☀️🤎\nChegue 10 minutinhos antes, venha de banho tomado, sem óleo e sem hidratante no corpo, e traga óculos de sol, protetor solar para o rosto, sabonete e toalha.',
  fallback_message: 'Recebi sua mensagem, minha maravilhosa! Já vou pedir para a equipe continuar seu atendimento por aqui 🤎',
};
// Saudação de primeira vez como estava em produção antes da 18 (leitura, 12/12/2026).
const SAUDACAO = 'Olá, minha maravilhosa! Eu me chamo Thaís e estou aqui para cuidar de você e te deixar com aquela marquinha linda! 🤎\n\n'
  + 'Aqui no espaço, além de contar com um ambiente climatizado e um café de cortesia especial, a montagem do biquíni é feita individualmente, do jeitinho que você gosta e valorizando a sua beleza.\n\n'
  + 'Como funciona o nosso atendimento? Nós fazemos a montagem do biquíni, aplicamos o produto ativador no corpo todo e você vai direto para a máquina escolhida para relaxar e conquistar seu bronze dos sonhos.\n\n'
  + 'Como você está conhecendo o espaço agora, me conta: qual é o seu nome, minha linda?';
// Como em produção em 12/12/2026 (leitura).
const TOM = 'Descontraída e carinhosa; fala no feminino com a cliente, chama de “minha maravilhosa” e usa emojis com leveza.';
const SQL18 = '18_sem_maravilhosa.sql';
const ROLLBACK18 = '18_sem_maravilhosa_rollback.sql';
// O que a IA lê e a cliente recebe, sem as cópias de rollback.
const vivos = settings => Object.fromEntries(Object.entries(settings).filter(([chave]) => !/rollback/.test(chave)));
const fixos = s => ({ received_template: s.appointment_request.received_template, confirmation_template: s.appointment_request.confirmation_template,
  ack_message: s.payment.ack_message, confirmation_message: s.payment.confirmation_message, fallback_message: s.fallback_message });

async function setup() {
  const db = new PGlite();
  await db.exec(`create schema storage;
    create table storage.objects(bucket_id text, name text);
    insert into storage.objects values ('product-catalog', 'arte_bronze/flyers/tabela_dezembro_v2.jpg');
    create table tenant_settings(tenant_id uuid primary key, settings jsonb default '{}', business_hours jsonb default '{}', updated_at timestamptz);
    create table tenant_service_catalog(id uuid primary key default gen_random_uuid(), tenant_id uuid, external_source text default 'arte_bronze',
      external_id text, category text, name text, description text, billing_unit text, price numeric(10,2), estimated_hours numeric,
      notes text, metadata jsonb default '{}', active boolean default true, updated_at timestamptz);`);
  await db.query('insert into tenant_settings(tenant_id, settings) values ($1, $2), ($3, $4)', [tenant,
    { system_prompt: promptV25, prompt_revision: 'arte_bronze_recepcao_v2_5_saudacao_sinal', first_contact_greeting: SAUDACAO, tone: TOM,
      fallback_message: FIXOS.fallback_message,
      payment: { enabled: true, ack_message: FIXOS.ack_message, confirmation_message: FIXOS.confirmation_message },
      appointment_request: { mode: 'operator_confirmation', received_template: FIXOS.received_template,
        confirmation_template: FIXOS.confirmation_template } },
    outro, { system_prompt: 'Oi, maravilhosa! do Rharo', prompt_revision: 'arte_bronze_recepcao_v3_pos_black' }]);
  await db.query(`insert into tenant_service_catalog(tenant_id, external_id, name, price, notes)
    values ($1, 'manutencao_maquina_360', 'Manutenção Máquina 360', 90, 'Valor fixo de R$ 90,00 para retorno de 3 a 15 dias.')`, [tenant]);
  // Mesma sequência que levou a produção à v3 (prompt md5 2f90f06ef5c24a51c40fa7ff67e33468, README, 10/12/2026).
  for (const file of ['09_manutencao_360_black.sql', '12_flyers_arte_bronze.sql', '13_flyer_precos_arte_bronze.sql',
    '14_promocao_do_mes_com_flyer.sql', '15_video_combo_chora_boy.sql', '04_fim_black.sql']) await db.exec(read(file));
  return db;
}
async function estado(db, tenantId = tenant) {
  const { settings, business_hours: businessHours } = (await db.query(
    'select settings, business_hours from tenant_settings where tenant_id = $1', [tenantId])).rows[0];
  const catalogo = (await db.query(`select external_id, price::text as price, notes, active from tenant_service_catalog
    where tenant_id = $1 order by external_id`, [tenantId])).rows;
  return { settings, businessHours, catalogo };
}
const secoes = prompt => prompt.split(/\n(?=[A-ZÇÃÕÉÊÍÓÚ ]{6,}\n)/);
const corpoRegras = prompt => prompt.slice(prompt.indexOf('\nO ESPAÇO\n'));

test('16 parte do prompt v3 que está em produção', async () => {
  const s = (await estado(await setup())).settings;
  assert.equal(s.prompt_revision, 'arte_bronze_recepcao_v3_pos_black');
  const md5 = (await (await setup()).query('select md5(settings->>$1) as h from tenant_settings where tenant_id = $2',
    ['system_prompt', tenant])).rows[0].h;
  assert.equal(md5, '2f90f06ef5c24a51c40fa7ff67e33468');
});

test('16 muda só o tom: as regras a partir de O ESPAÇO, flyers, sinal, horários e catálogo ficam iguais', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  const depois = await estado(db);
  assert.equal(depois.settings.prompt_revision, 'arte_bronze_recepcao_v3_1_tom_thais');
  assert.equal(corpoRegras(depois.settings.system_prompt), corpoRegras(antes.settings.system_prompt));
  // As três seções de tom continuam existindo, na mesma ordem.
  assert.deepEqual(secoes(depois.settings.system_prompt).map(sec => sec.split('\n')[0]),
    secoes(antes.settings.system_prompt).map(sec => sec.split('\n')[0]));
  // Nos textos fixos, só o vocativo do começo muda; o resto do texto, os outros campos e a saudação de primeira vez (texto
  // da própria Thaís para cliente nova) ficam iguais.
  const semVocativo = s => {
    const copia = structuredClone(s);
    copia.appointment_request.received_template = FIXOS.received_template;
    copia.appointment_request.confirmation_template = FIXOS.confirmation_template;
    copia.payment.ack_message = FIXOS.ack_message;
    copia.payment.confirmation_message = FIXOS.confirmation_message;
    copia.fallback_message = FIXOS.fallback_message;
    return copia;
  };
  const { system_prompt: _p, prompt_revision: _r, arte_bronze_v31_rollback: backup, ...resto } = semVocativo(depois.settings);
  const { system_prompt: _p0, prompt_revision: _r0, ...restoAntes } = antes.settings;
  assert.deepEqual(resto, restoAntes);
  assert.equal(depois.settings.first_contact_greeting, SAUDACAO);
  assert.deepEqual([depois.businessHours, depois.catalogo], [antes.businessHours, antes.catalogo]);
  assert.deepEqual(backup, { system_prompt: antes.settings.system_prompt, prompt_revision: antes.settings.prompt_revision,
    payment: antes.settings.payment, appointment_request: antes.settings.appointment_request,
    fallback_message: antes.settings.fallback_message });
  // Outro tenant não muda.
  assert.equal((await estado(db, outro)).settings.system_prompt, 'Oi, maravilhosa! do Rharo');
});

test('16: tom das conversas reais da Thaís, curto e com “amiga”, abaixo de 10 mil caracteres', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  const prompt = (await estado(db)).settings.system_prompt;
  assert.ok(prompt.length < LIMITE, String(prompt.length));
  const tom = prompt.slice(0, prompt.indexOf('\nO ESPAÇO\n'));
  assert.match(tom, /Chame a cliente de “amiga”/);
  assert.match(tom, /pergunta curta recebe 1 frase/);
  assert.match(tom, /No máximo 1 emoji/);
  // A Thaís não usa “minha maravilhosa”; o exemplo de cliente conhecida também passa a usar “amiga”.
  assert.doesNotMatch(tom, /minha maravilhosa|Oi, maravilhosa/);
  assert.match(tom, /Exemplo: “Oi, amiga!/);
  // A IA não vê a agenda: o “temos sim” da Thaís seria afirmar vaga (claims_availability no revisor).
  assert.doesNotMatch(tom, /[Tt]emos sim|[Tt]em sim|[Tt]emos vaga|[Tt]enho \d/);
  // O motor exige português correto: nada de letra esticada nem abreviação nos exemplos.
  assert.doesNotMatch(tom.replace(/sem esticar letras \(“[^”]+”\)/, ''), /([a-z])\1\1/i);
  assert.doesNotMatch(tom.replace(/sem abreviações \([^)]*\)/, ''), /(?<!\p{L})(vc|pq|msm|tbm|n)(?!\p{L})/iu);
  // Sem empolgação de vendedora nos exemplos.
  assert.doesNotMatch(tom, /Que delícia|queridinha/);
});

test('16: os textos fixos que a cliente recebe trocam “maravilhosa” por “amiga”, e só isso', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  const s = (await estado(db)).settings;
  assert.deepEqual(fixos(s), {
    received_template: FIXOS.received_template.replace('Só um momento, minha maravilhosa!', 'Só um momento, amiga!'),
    confirmation_template: FIXOS.confirmation_template.replace('Prontinho, maravilhosa!', 'Prontinho, amiga!'),
    ack_message: FIXOS.ack_message.replace('Recebi seu comprovante, minha maravilhosa!', 'Recebi seu comprovante, amiga!'),
    confirmation_message: FIXOS.confirmation_message.replace('Prontinho, maravilhosa!', 'Prontinho, amiga!'),
    fallback_message: FIXOS.fallback_message.replace('Recebi sua mensagem, minha maravilhosa!', 'Recebi sua mensagem, amiga!'),
  });
  assert.doesNotMatch(JSON.stringify(fixos(s)), /maravilhosa/);
});

test('16 recusa, sem gravar, um texto fixo que não começa como o de produção', async () => {
  const db = await setup();
  await db.exec(`update tenant_settings set settings = jsonb_set(settings, '{payment,ack_message}', '"Recebi seu comprovante! 🤎"')
    where tenant_id = '${tenant}'`);
  const antes = await estado(db);
  await assert.rejects(db.exec(read(SQL)), /ARTE_BRONZE_V31_FIXO_DRIFT: payment\.ack_message/);
  await db.exec('rollback');
  assert.deepEqual(await estado(db), antes);
});

// Pedido do João (12/12/2026): “maravilhosa” sai de tudo. A palavra só fica no prompt para proibir.
test('18 tira “maravilhosa” da saudação, do tom e do prompt; no prompt só fica a proibição', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  const antes = await estado(db);
  await db.exec(read(SQL18));
  const depois = await estado(db);
  const s = depois.settings;
  assert.equal(s.prompt_revision, 'arte_bronze_recepcao_v3_2_sem_maravilhosa');
  assert.equal(s.first_contact_greeting, SAUDACAO.replace('Olá, minha maravilhosa!', 'Oi, amiga!'));
  assert.equal(s.tone, TOM.replace('chama de “minha maravilhosa”', 'chama de “amiga”'));
  const { system_prompt: prompt, first_contact_greeting: _g, tone: _t, prompt_revision: _r, ...resto } = vivos(s);
  assert.doesNotMatch(JSON.stringify(resto), /maravilhosa/i);
  // No prompt, toda menção é proibição.
  const frases = prompt.split(/(?<=[.;:!?])\s+|\n/).filter(frase => /maravilhosa/i.test(frase));
  assert.ok(frases.length >= 1);
  assert.ok(frases.every(frase => /Nunca use “maravilhosa”|não “linda” nem “maravilhosa”/.test(frase)), JSON.stringify(frases));
  // Só essa linha do prompt muda.
  const linhas = texto => texto.split('\n');
  const mudou = linhas(prompt).filter((linha, i) => linha !== linhas(antes.settings.system_prompt)[i]);
  assert.deepEqual(mudou, ['- Chame a cliente de “amiga” (“Oi, amiga!”, “Me fala, amiga”), ou pelo primeiro nome se souber, sem vocativo em toda mensagem. Nunca use “maravilhosa”; “linda”, só de vez em quando.']);
  assert.ok(prompt.length < LIMITE, String(prompt.length));
  assert.deepEqual([depois.businessHours, depois.catalogo], [antes.businessHours, antes.catalogo]);
});

test('rollback do 18 volta exatamente a v3.1; o 18 recusa rodar duas vezes e sobre outro prompt', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  const v31 = await estado(db);
  await db.exec(read(SQL18));
  await db.exec(read(ROLLBACK18));
  assert.deepEqual(await estado(db), v31);
  await db.exec(read(SQL18));
  const v32 = await estado(db);
  await assert.rejects(db.exec(read(SQL18)), /ARTE_BRONZE_V321_PRECONDITION/);
  await db.exec('rollback');
  assert.deepEqual(await estado(db), v32);
  const semTom = await setup();
  await assert.rejects(semTom.exec(read(SQL18)), /ARTE_BRONZE_V321_PRECONDITION/);
  await semTom.exec('rollback');
  const diferente = await setup();
  await diferente.exec(read(SQL));
  await diferente.exec(`update tenant_settings set settings = jsonb_set(settings, '{system_prompt}',
    to_jsonb(replace(settings->>'system_prompt', 'Fica tranquila', 'Fique tranquila'))) where tenant_id = '${tenant}'`);
  await assert.rejects(diferente.exec(read(SQL18)), /ARTE_BRONZE_V321_PROMPT_DRIFT/);
});

// Gemini real com a produção (12/12/2026, depois da 17): “Quanto é a intensificação de máquina?” recebeu os R$ 30,00 da
// Intensificação. O item saiu do flyer e do catálogo; a pergunta vai para a equipe, sem preço de outro serviço.
const LINHA_COMBO = '- perguntarem por outro tipo de bronze (não confirme nem negue), o que vem no Combo Chora Boy (mande o vídeo) ou o que muda nele além de duração e preço;';
const LINHA_INTENSIFICACAO = '- perguntarem pela Intensificação de máquina, que saiu da tabela (não é a Intensificação: não dê o valor nem a descrição desta no lugar);';
test('19 manda a Intensificação de máquina para a equipe; só essa linha entra no prompt', async () => {
  const db = await setup();
  await db.exec(read(SQL));
  await db.exec(read(SQL18));
  const antes = await estado(db);
  await db.exec(read('19_intensificacao_maquina_equipe.sql'));
  const depois = await estado(db);
  assert.equal(depois.settings.prompt_revision, 'arte_bronze_recepcao_v3_3_intensificacao_maquina');
  const prompt = depois.settings.system_prompt;
  assert.equal(prompt, antes.settings.system_prompt.replace(LINHA_COMBO, LINHA_COMBO + '\n' + LINHA_INTENSIFICACAO));
  // A linha nova fica na lista de passagem para a equipe.
  const equipe = prompt.slice(prompt.indexOf('\nEQUIPE\n'));
  assert.ok(equipe.includes(LINHA_INTENSIFICACAO));
  assert.ok(prompt.length < LIMITE, String(prompt.length));
  const { system_prompt: _p, prompt_revision: _r, arte_bronze_v33_rollback: backup, ...resto } = depois.settings;
  const { system_prompt: _p0, prompt_revision: _r0, ...restoAntes } = antes.settings;
  assert.deepEqual(resto, restoAntes);
  assert.deepEqual(backup, { system_prompt: antes.settings.system_prompt, prompt_revision: antes.settings.prompt_revision });
  await db.exec(read('19_intensificacao_maquina_equipe_rollback.sql'));
  assert.deepEqual(await estado(db), antes);
  await db.exec(read('19_intensificacao_maquina_equipe.sql'));
  await assert.rejects(db.exec(read('19_intensificacao_maquina_equipe.sql')), /ARTE_BRONZE_V33_PRECONDITION/);
  await db.exec('rollback');
  const semDezoito = await setup();
  await semDezoito.exec(read(SQL));
  await assert.rejects(semDezoito.exec(read('19_intensificacao_maquina_equipe.sql')), /ARTE_BRONZE_V33_PRECONDITION/);
});

// Pedido do João (12/12/2026), sobre “Oi, amiga! Boa tarde! ❤️ Me chamo Thaís. Como você está conhecendo o espaço agora, me
// fala: qual é o seu nome?”: “tá muito com cara de IA ainda e tá usando dois pontos”. Os dois-pontos vinham do exemplo de tom,
// da saudação e da legenda da tabela; a saudação era só “base” e o Gemini a reescrevia.
const SQL20 = '20_whatsapp_sem_dois_pontos.sql';
const ROLLBACK20 = '20_whatsapp_sem_dois_pontos_rollback.sql';
const NOVA_SAUDACAO = 'Oi, amiga! Aqui é a Thaís, e eu vou cuidar de você para te deixar com aquela marquinha linda 🤎\n\n'
  + 'O espaço é climatizado, tem café de cortesia e a montagem do biquíni é feita individualmente, do jeitinho que você gosta.\n\n'
  + 'A gente monta o biquíni, aplica o ativador no corpo todo e você vai direto para a máquina que escolher, é só relaxar e pegar o bronze.\n\n'
  + 'Como é a sua primeira vez aqui, qual é o seu nome?';
async function ateV33() {
  const db = await setup();
  for (const file of [SQL, SQL18, '19_intensificacao_maquina_equipe.sql']) await db.exec(read(file));
  return db;
}
test('20 tira dois-pontos e cara de IA da saudação, do exemplo de tom, da legenda da tabela e das confirmações', async () => {
  const db = await ateV33();
  const antes = await estado(db);
  await db.exec(read(SQL20));
  const depois = await estado(db);
  const s = depois.settings;
  assert.equal(s.prompt_revision, 'arte_bronze_recepcao_v3_4_sem_dois_pontos');
  assert.equal(s.first_contact_greeting, NOVA_SAUDACAO);
  // Tudo que a cliente recebe como texto fixo, sem dois-pontos e sem duas exclamações (fora o modelo do sinal, que é da Thaís).
  const tabela = s.flyers.find(f => f.id === 'tabela_precos');
  const textos = [s.first_contact_greeting, tabela.caption, ...Object.values(fixos(s))];
  for (const texto of textos) {
    assert.doesNotMatch(texto, /:/, texto);
    assert.ok((texto.match(/!/g) || []).length <= 1, texto);
  }
  assert.equal(tabela.caption, 'Qual dia e horário ficam bons para você? 🤎');
  const tabelaAntes = antes.settings.flyers.find(f => f.id === 'tabela_precos');
  assert.equal(tabela.trigger_hint, tabelaAntes.trigger_hint.replace('a legenda dela já pergunta a máquina, o dia e o horário',
    'a legenda dela já pergunta o dia e o horário').replace('no texto vai só a abertura e, se ela citou um serviço, o valor dele',
    'o texto traz a abertura “Vou te passar a nossa promoção do mês ❤️” e, se ela citou um serviço, segue com o valor dele numa frase'));
  assert.ok(tabela.trigger_hint.includes('“Vou te passar a nossa promoção do mês ❤️”'));
  assert.deepEqual(Object.keys(tabela).sort(), Object.keys(tabelaAntes).sort());
  assert.equal(s.appointment_request.confirmation_template.split('\n')[0],
    'Prontinho, amiga! Seu horário de {servicos} está confirmado para {data}, às {hora} ☀️🤎');
  assert.equal(s.payment.confirmation_message.split('\n')[0],
    'Prontinho, amiga! Sinal confirmado e seu horário de {servicos} está garantido para {data}, às {hora} ☀️🤎');
  // As outras linhas das confirmações, o modelo do sinal e os outros flyers ficam iguais.
  const semPrimeira = t => t.split('\n').slice(1);
  assert.deepEqual(semPrimeira(s.appointment_request.confirmation_template), semPrimeira(antes.settings.appointment_request.confirmation_template));
  assert.deepEqual(semPrimeira(s.payment.confirmation_message), semPrimeira(antes.settings.payment.confirmation_message));
  assert.equal(s.appointment_request.deposit_request_template, antes.settings.appointment_request.deposit_request_template);
  assert.deepEqual(s.flyers.filter(f => f.id !== 'tabela_precos'), antes.settings.flyers.filter(f => f.id !== 'tabela_precos'));
  // Prompt: no exemplo de tom, nenhuma fala da Thaís com dois-pontos; a saudação vai como está; regra contra dois-pontos.
  const prompt = s.system_prompt;
  const falas = prompt.split('\n').filter(linha => linha.startsWith('Thaís: "'));
  const semTag = linha => linha.replace(/\[ENVIAR_FLYER:[a-z0-9_]+\]/g, '');
  assert.ok(falas.length >= 4 && falas.every(linha => !semTag(linha).slice(8).includes(':')), JSON.stringify(falas));
  // Exemplo de preço: abertura da promoção do mês e valor do catálogo em frase, sem tag (a tag vem da orientação do flyer;
  // no exemplo, o redator a repetia na segunda pergunta). A segunda pergunta de preço vai só em texto.
  const linhasPrompt = prompt.split('\n');
  const exemploPreco = linhasPrompt[linhasPrompt.indexOf('Cliente: "Quanto tá a 360?"') + 1];
  assert.equal(exemploPreco, 'Thaís: "Vou te passar a nossa promoção do mês ❤️ A Máquina 360 está R$ 130,00" e a tabela');
  const segundoPreco = linhasPrompt[linhasPrompt.indexOf('Cliente: "E a express?"') + 1];
  assert.equal(segundoPreco, 'Thaís: "A Máquina Express está R$ 65,00" (a tabela já foi)');
  const exemplos = prompt.slice(prompt.indexOf('\nEXEMPLOS DE CONVERSA\n'), prompt.indexOf('\nO ESPAÇO\n'));
  assert.ok(exemplos.includes(exemploPreco) && exemplos.includes(segundoPreco));
  assert.doesNotMatch(exemplos, /\[ENVIAR_FLYER:/);
  assert.ok(tabela.trigger_hint.includes('sempre com a tag desta imagem'));
  // Os valores dos exemplos são os que a 04 (Tabela de Dezembro) pôs no catálogo; mudou o preço, mude o exemplo.
  const precoDe = id => 'R$ ' + Number(read('04_fim_black.sql').match(new RegExp("\\('" + id + "', ([\\d.]+),"))[1]).toFixed(2).replace('.', ',');
  assert.ok(exemploPreco.includes(precoDe('maquina_360')), precoDe('maquina_360'));
  assert.ok(segundoPreco.includes(precoDe('maquina_express')), precoDe('maquina_express'));
  assert.ok(s.flyers.some(f => f.id === 'tabela_precos' && f.active === true && f.shows_prices === true));
  assert.match(prompt, /\nEXEMPLOS DE CONVERSA\n/);
  assert.match(prompt, /mande a SAUDACAO DE PRIMEIRA VEZ como está/);
  assert.match(prompt, /- Nada de dois-pontos nem de duas exclamações na mesma mensagem\./);
  assert.ok(prompt.length < LIMITE, String(prompt.length));
  // As regras a partir de O ESPAÇO não mudam.
  assert.equal(corpoRegras(prompt), corpoRegras(antes.settings.system_prompt));
  assert.deepEqual([depois.businessHours, depois.catalogo], [antes.businessHours, antes.catalogo]);
  const { system_prompt: _p, prompt_revision: _r, first_contact_greeting: _g, flyers: _f, appointment_request: _a, payment: _pg,
    arte_bronze_v34_rollback: _b, ...resto } = s;
  const { system_prompt: _p0, prompt_revision: _r0, first_contact_greeting: _g0, flyers: _f0, appointment_request: _a0, payment: _pg0,
    ...restoAntes } = antes.settings;
  assert.deepEqual(resto, restoAntes);
});

test('rollback do 20 volta exatamente a v3.3; o 20 recusa rodar duas vezes e fora da v3.3', async () => {
  const db = await ateV33();
  const v33 = await estado(db);
  await db.exec(read(SQL20));
  await db.exec(read(ROLLBACK20));
  assert.deepEqual(await estado(db), v33);
  await db.exec(read(SQL20));
  await assert.rejects(db.exec(read(SQL20)), /ARTE_BRONZE_V34_PRECONDITION/);
  await db.exec('rollback');
  const semDezenove = await setup();
  await semDezenove.exec(read(SQL));
  await semDezenove.exec(read(SQL18));
  await assert.rejects(semDezenove.exec(read(SQL20)), /ARTE_BRONZE_V34_PRECONDITION/);
  await semDezenove.exec('rollback');
  const outraSaudacao = await ateV33();
  await outraSaudacao.exec(`update tenant_settings set settings = jsonb_set(settings, '{first_contact_greeting}', '"Oi, amiga!"')
    where tenant_id = '${tenant}'`);
  await assert.rejects(outraSaudacao.exec(read(SQL20)), /ARTE_BRONZE_V34_TEXTO_DRIFT/);
});

// Gemini real com a produção logo depois da 20 (12/12/2026): para “Oi, boa tarde”, o redator respondeu só “Oi, amiga, boa
// tarde!” (3 de 3), copiando o exemplo da regra da saudação. A regra fica sem exemplo e pede a saudação inteira.
const SQL21 = '21_saudacao_inteira.sql';
const ROLLBACK21 = '21_saudacao_inteira_rollback.sql';
async function ateV34() {
  const db = await ateV33();
  await db.exec(read(SQL20));
  return db;
}
test('21 tira os exemplos da primeira resposta e pede a saudação inteira; só essas duas linhas mudam', async () => {
  const db = await ateV34();
  const antes = await estado(db);
  await db.exec(read(SQL21));
  const depois = await estado(db);
  assert.equal(depois.settings.prompt_revision, 'arte_bronze_recepcao_v3_5_saudacao_inteira');
  const prompt = depois.settings.system_prompt;
  const linhas = texto => texto.split('\n');
  const mudou = linhas(prompt).filter((linha, i) => linha !== linhas(antes.settings.system_prompt)[i]);
  assert.deepEqual(mudou, [
    '- Cliente já conhecida: 1 frase curta de retorno, sem se apresentar, sem diferenciais e sem explicar o atendimento. Se ela já trouxe um assunto, responda direto.',
    '- Ainda não é cliente e mandou uma abertura genérica ou quer conhecer o espaço: mande a SAUDACAO DE PRIMEIRA VEZ inteira, como está, só juntando o cumprimento da hora ao “Oi, amiga” do começo.']);
  assert.doesNotMatch(prompt, /“Oi, amiga, boa tarde!”|como posso te ajudar/);
  assert.ok(prompt.length < LIMITE, String(prompt.length));
  const { system_prompt: _p, prompt_revision: _r, arte_bronze_v35_rollback: backup, ...resto } = depois.settings;
  const { system_prompt: _p0, prompt_revision: _r0, ...restoAntes } = antes.settings;
  assert.deepEqual(resto, restoAntes);
  assert.deepEqual(backup, { system_prompt: antes.settings.system_prompt, prompt_revision: antes.settings.prompt_revision });
  assert.deepEqual([depois.businessHours, depois.catalogo], [antes.businessHours, antes.catalogo]);
  await db.exec(read(ROLLBACK21));
  assert.deepEqual(await estado(db), antes);
  await db.exec(read(SQL21));
  await assert.rejects(db.exec(read(SQL21)), /ARTE_BRONZE_V35_PRECONDITION/);
  await db.exec('rollback');
  const semVinte = await ateV33();
  await assert.rejects(semVinte.exec(read(SQL21)), /ARTE_BRONZE_V35_PRECONDITION/);
});

test('rollback do 16 volta exatamente a v3', async () => {
  const db = await setup();
  const antes = await estado(db);
  await db.exec(read(SQL));
  await db.exec(read(ROLLBACK));
  assert.deepEqual(await estado(db), antes);
});

test('16 recusa rodar duas vezes e recusa prompt diferente do de produção, sem gravar', async () => {
  const recusa = async (db, erro, arquivo = SQL) => {
    const antes = await estado(db);
    await assert.rejects(db.exec(read(arquivo)), erro);
    await db.exec('rollback');
    assert.deepEqual(await estado(db), antes);
  };
  const aplicado = await setup();
  await aplicado.exec(read(SQL));
  await recusa(aplicado, /ARTE_BRONZE_V31_PRECONDITION/);
  const diferente = await setup();
  await diferente.exec(`update tenant_settings set settings = jsonb_set(settings, '{system_prompt}',
    to_jsonb(replace(settings->>'system_prompt', 'Fica tranquila', 'Fique tranquila'))) where tenant_id = '${tenant}'`);
  await recusa(diferente, /ARTE_BRONZE_V31_PROMPT_DRIFT/);
  await recusa(await setup(), /ARTE_BRONZE_V31_ROLLBACK_PRECONDITION/, ROLLBACK);
});
