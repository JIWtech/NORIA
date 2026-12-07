'use strict';
// Propostas v21 do perfil salão (07/12/2026): I&C Salon (29) e Rharo (03).
// - O aviso "a equipe ainda vai confirmar o horário" sai do topo do prompt ("regra prioritária") e fica na coleta do
//   agendamento, preso à resposta logo depois de dia e hora (no I&C, 7 de 32 respostas de 07/12 abriram com ele fora de hora).
// - O nome do salão vale quando perguntam com quem falam ou que lugar é (Rharo, 02/12: três perguntas até ouvir o nome).
// O resto do texto é o do prompt no ar (v19 e v20), conferido aqui pela transformação exata; o MD5 guardado pela proposta é o
// do arquivo anterior. Também aplica e reverte as duas propostas no PGlite.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const root = path.join(__dirname, '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8').replace(/\r\n/g, '\n');
const promptOf = sql => {
  const parts = sql.split('$prompt$');
  assert.equal(parts.length, 3, 'um par de marcadores $prompt$');
  return parts[1];
};
const md5 = text => crypto.createHash('md5').update(text, 'utf8').digest('hex');

const PRIORITY = 'REGRA PRIORITÁRIA DO AGENDAMENTO\nQuando a pessoa acabou de dar dia e hora e ainda falta dado, a resposta precisa ter DUAS partes visíveis, nesta ordem: “A equipe ainda vai confirmar o horário” e a pergunta pelo dado que falta. Se faltar o nome, peça o nome completo com sobrenome de quem será atendido. Use suas palavras. Pedir só o dado, sem o aviso, é uma resposta incompleta.\n\n';
const NAME_BEFORE = 'No texto visível, não cite o nome do salão, “bem-vinda”';
const NAME_AFTER = 'No texto visível, não cite o nome do salão (só quando perguntarem com quem estão falando ou que lugar é), “bem-vinda”';
const STEP_BEFORE = '3. Nome completo com sobrenome de quem será atendido, conforme a regra prioritária.\n';
const NOTICE = 'Aviso de confirmação: na resposta logo depois de a pessoa dar dia e hora, se ainda faltar dado, escreva duas partes, nesta ordem: que a equipe ainda vai confirmar o horário e a pergunta pelo dado que falta (se for o nome, o nome completo com sobrenome de quem será atendido). Use suas palavras. Pedir só o dado, sem o aviso, fica incompleto. Em qualquer outra resposta (saudação, dúvida, preço, serviço, pedido ainda sem dia e hora), não fale em confirmação de horário.';
const STEP_AFTER = '3. Nome completo com sobrenome de quem será atendido.\n' + NOTICE + '\n';
// Gemini real (07/12, Rharo): só a exceção dentro da proibição não bastou; a regra de apresentação ("sem nome próprio")
// prevalecia e "Com quem eu falo?" recebia "equipe do salão". A regra positiva fica junto da apresentação.
const PRESENT_BEFORE = 'apresente-se como integrante mais nova da equipe, sem nome próprio, mesmo quando a pessoa já trouxer um assunto;';
const PRESENT_AFTER = PRESENT_BEFORE + ' se ela perguntar com quem está falando ou que lugar é, diga também o nome do salão;';
const once = (text, needle) => assert.equal(text.split(needle).length, 2, 'exatamente uma ocorrência: ' + needle.slice(0, 60));
const v21From = previous => {
  for (const needle of [PRIORITY, NAME_BEFORE, STEP_BEFORE, PRESENT_BEFORE]) once(previous, needle);
  assert.ok(previous.startsWith(PRIORITY), 'a regra prioritária abre o prompt anterior');
  return previous.slice(PRIORITY.length).replace(NAME_BEFORE, NAME_AFTER).replace(STEP_BEFORE, STEP_AFTER).replace(PRESENT_BEFORE, PRESENT_AFTER);
};

const proposals = {
  ic_salon: {
    previousFile: 'clients/ic_saloon/27_proposta_prompt_v19_alinhado.sql',
    apply: 'clients/ic_saloon/29_proposta_prompt_v21_aviso_no_momento.sql', rollback: 'clients/ic_saloon/29_proposta_prompt_v21_aviso_no_momento_rollback.sql',
    tenant: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', previous: 'ic_salon_recepcao_v19_alinhado', next: 'ic_salon_recepcao_v21_aviso_no_momento',
    backup: 'system_prompt_v19_backup', marker: 'salon_v21_rollback', error: 'IC_SALON_V21',
    // Chaves que a v19 deixou em produção: continuam lá depois do v21 e do rollback.
    leftovers: { system_prompt_v18_backup: 'v18 literal', salon_v19_rollback: { previous_revision: 'ic_salon_recepcao_v18_enxuto' } },
  },
  rharo: {
    previousFile: 'clients/rharo/01_proposta_prompt_v20_alinhado.sql',
    apply: 'clients/rharo/03_proposta_prompt_v21_aviso_no_momento.sql', rollback: 'clients/rharo/03_proposta_prompt_v21_aviso_no_momento_rollback.sql',
    tenant: 'b41d8bc8-2b94-4f1b-adfc-fcd6ac8df5c3', previous: 'rharo_recepcao_v20_alinhado', next: 'rharo_recepcao_v21_aviso_no_momento',
    backup: 'system_prompt_v20_backup', marker: 'rharo_v21_rollback', error: 'RHARO_V21',
    leftovers: { system_prompt_v19_backup: 'v19 literal', rharo_v20_rollback: { previous_revision: 'rharo_recepcao_v19_loiro' } },
  },
};
for (const proposal of Object.values(proposals)) {
  proposal.sql = read(proposal.apply);
  proposal.prompt = promptOf(proposal.sql);
  proposal.previousPrompt = promptOf(read(proposal.previousFile));
}

for (const [slug, proposal] of Object.entries(proposals)) {
  test(slug + ' v21: só as mudanças declaradas sobre o prompt no ar; a proposta guarda o MD5 dele', () => {
    assert.equal(proposal.prompt, v21From(proposal.previousPrompt));
    assert.match(proposal.sql, new RegExp("v_previous_md5 constant text := '" + md5(proposal.previousPrompt) + "'"));
    assert.doesNotMatch(proposal.prompt, /REGRA PRIORITÁRIA|regra prioritária/);
    // O aviso fica na coleta do agendamento, depois do passo do nome e antes do telefone.
    const agenda = proposal.prompt.slice(proposal.prompt.indexOf('AGENDAMENTO\n'), proposal.prompt.indexOf('Use o telefone da conversa.'));
    assert.ok(agenda.includes(NOTICE));
    once(proposal.prompt, 'que a equipe ainda vai confirmar o horário');
    assert.match(NOTICE, /Em qualquer outra resposta \(saudação, dúvida, preço, serviço, pedido ainda sem dia e hora\), não fale em confirmação de horário\./);
  });
}

test('v21: os dois prompts continuam iguais fora dos dados de cada salão', () => {
  const salon = proposals.ic_salon.prompt.split('\n');
  const rharo = proposals.rharo.prompt.split('\n');
  const onlySalon = salon.filter(line => !rharo.includes(line));
  const onlyRharo = rharo.filter(line => !salon.includes(line));
  assert.equal(onlySalon.length, 3, onlySalon.join('\n'));
  assert.equal(onlyRharo.length, 4, onlyRharo.join('\n'));
});

const PREVIOUS = 'prompt anterior literal — Terça a sábado, 9h–18h.';
async function database(slug, proposal, settings) {
  const pg = new PGlite();
  await pg.exec(`create table public.tenants (id uuid primary key, slug text);
    create table public.tenant_settings (tenant_id uuid primary key, settings jsonb, updated_at timestamptz);
    insert into public.tenants values ('${proposal.tenant}', '${slug}');`);
  await pg.query('insert into public.tenant_settings values ($1, $2, now())', [proposal.tenant, JSON.stringify(settings)]);
  return pg;
}
const settingsOf = async pg => (await pg.query('select settings from public.tenant_settings')).rows[0].settings;
// A proposta confere o MD5 do prompt que está no ar; aqui ele é trocado pelo MD5 do texto de teste.
const applyFor = proposal => proposal.sql.replace(/v_previous_md5 constant text := '[0-9a-f]{32}'/, "v_previous_md5 constant text := '" + md5(PREVIOUS) + "'");

for (const [slug, proposal] of Object.entries(proposals)) {
  test(slug + ' v21: apply troca só o prompt e a revisão, guarda o anterior; reaplicar não muda; rollback restaura', async () => {
    const before = { system_prompt: PREVIOUS, prompt_revision: proposal.previous, ai_model: 'gemini-3.6-flash', payment: { pix_key: 'sentinela' }, ...proposal.leftovers };
    const pg = await database(slug, proposal, before);
    await pg.exec(applyFor(proposal));
    const after = await settingsOf(pg);
    assert.equal(after.prompt_revision, proposal.next);
    assert.equal(after.system_prompt, proposal.prompt);
    assert.equal(after[proposal.backup], PREVIOUS);
    assert.equal(after[proposal.marker].applied_prompt_md5, md5(proposal.prompt));
    assert.equal(after[proposal.marker].previous_revision, proposal.previous);
    assert.equal(after.ai_model, 'gemini-3.6-flash');
    assert.deepEqual(after.payment, before.payment);
    for (const [key, value] of Object.entries(proposal.leftovers)) assert.deepEqual(after[key], value, key);
    await pg.exec(applyFor(proposal));
    assert.deepEqual(await settingsOf(pg), after, 'reaplicar não muda nada');
    await pg.exec(read(proposal.rollback));
    assert.deepEqual(await settingsOf(pg), before, 'rollback restaura bit a bit');
    await pg.exec(read(proposal.rollback));
    assert.deepEqual(await settingsOf(pg), before, 'rollback repetido não muda nada');
  });

  test(slug + ' v21: apply recusa prompt editado ou outra revisão; rollback recusa v21 alterado depois de aplicado', async () => {
    const edited = await database(slug, proposal, { system_prompt: PREVIOUS + ' editado', prompt_revision: proposal.previous });
    await assert.rejects(edited.exec(applyFor(proposal)), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
    const other = await database(slug, proposal, { system_prompt: PREVIOUS, prompt_revision: 'outra_revisao' });
    await assert.rejects(other.exec(applyFor(proposal)), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
    const pg = await database(slug, proposal, { system_prompt: PREVIOUS, prompt_revision: proposal.previous });
    await pg.exec(applyFor(proposal));
    await pg.query("update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', '\"mudado no painel\"')");
    await assert.rejects(pg.exec(read(proposal.rollback)), new RegExp(proposal.error + '_ROLLBACK_STATE_CHANGED'));
  });
}
