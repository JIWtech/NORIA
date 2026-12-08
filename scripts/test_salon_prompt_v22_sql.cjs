'use strict';
// Proposta v22 do I&C Salon (08/12/2026), sobre a v21 (proposta 29, ainda não aplicada).
// Caso real: perguntaram se o valor das mechas já incluía tratamento e escova. O catálogo e o prompt não dizem, e a IA
// afirmou que "tratamentos específicos ou de reconstrução são feitos à parte", sem responder à escova.
// A v22 diz que o que vem incluído num serviço só sai do catálogo; sem isso, a IA não afirma nem nega e a equipe responde.
// O resto do texto é o da v21, conferido aqui pela transformação exata. Também aplica e reverte a proposta no PGlite.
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
const once = (text, needle) => assert.equal(text.split(needle).length, 2, 'exatamente uma ocorrência: ' + needle.slice(0, 60));

const NOT_OFFERED = 'Serviço que não está no catálogo nem nesta lista: não diga que o salão não faz; diga que a equipe vai verificar.\n';
const INCLUDED = '- O que vem incluído no valor de um serviço (escova, finalização, tratamento, produto) sai só do catálogo. Se o catálogo não disser, não afirme que está incluído nem que é feito ou cobrado à parte, nem como costume de salão: diga que a equipe confirma o que está incluído.';
const HANDOFF_BEFORE = 'como serviço fora do catálogo e da lista de não oferecidos ou valor não cadastrado que não dependa de avaliação presencial.';
const HANDOFF_AFTER = 'como serviço fora do catálogo e da lista de não oferecidos, valor não cadastrado que não dependa de avaliação presencial ou o que vem incluído num serviço quando o catálogo não diz.';
const v22From = previous => {
  for (const needle of [NOT_OFFERED, HANDOFF_BEFORE]) once(previous, needle);
  return previous.replace(NOT_OFFERED, NOT_OFFERED + INCLUDED + '\n').replace(HANDOFF_BEFORE, HANDOFF_AFTER);
};

const proposal = {
  previousFile: 'clients/ic_saloon/29_proposta_prompt_v21_aviso_no_momento.sql',
  apply: 'clients/ic_saloon/30_proposta_prompt_v22_o_que_esta_incluido.sql',
  rollback: 'clients/ic_saloon/30_proposta_prompt_v22_o_que_esta_incluido_rollback.sql',
  tenant: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', previous: 'ic_salon_recepcao_v21_aviso_no_momento', next: 'ic_salon_recepcao_v22_o_que_esta_incluido',
  backup: 'system_prompt_v21_backup', marker: 'salon_v22_rollback', error: 'IC_SALON_V22',
  // Chaves que a v21 deixa em produção: continuam lá depois da v22 e do rollback.
  leftovers: { system_prompt_v19_backup: 'v19 literal', salon_v21_rollback: { previous_revision: 'ic_salon_recepcao_v19_alinhado' } },
};
proposal.sql = read(proposal.apply);
proposal.prompt = promptOf(proposal.sql);
proposal.previousPrompt = promptOf(read(proposal.previousFile));

test('ic_salon v22: só as mudanças declaradas sobre a v21; a proposta guarda o MD5 dela', () => {
  assert.equal(proposal.prompt, v22From(proposal.previousPrompt));
  assert.match(proposal.sql, new RegExp("v_previous_md5 constant text := '" + md5(proposal.previousPrompt) + "'"));
  // A regra fica no catálogo, antes da seção de química e mechas, e a passagem para a equipe cobre o caso.
  const catalog = proposal.prompt.slice(proposal.prompt.indexOf('CATÁLOGO E PREÇOS\n'), proposal.prompt.indexOf('QUÍMICA, MECHAS'));
  assert.ok(catalog.includes(INCLUDED));
  const team = proposal.prompt.slice(proposal.prompt.indexOf('EQUIPE\n'));
  assert.ok(team.includes(HANDOFF_AFTER));
  // Nada no prompt diz que algo é cobrado à parte: a única menção é a proibição de afirmar isso sem o catálogo.
  once(proposal.prompt, 'à parte');
});

const PREVIOUS = 'prompt anterior literal — Terça a sábado, 9h–18h.';
async function database(settings) {
  const pg = new PGlite();
  await pg.exec(`create table public.tenants (id uuid primary key, slug text);
    create table public.tenant_settings (tenant_id uuid primary key, settings jsonb, updated_at timestamptz);
    insert into public.tenants values ('${proposal.tenant}', 'ic_salon');`);
  await pg.query('insert into public.tenant_settings values ($1, $2, now())', [proposal.tenant, JSON.stringify(settings)]);
  return pg;
}
const settingsOf = async pg => (await pg.query('select settings from public.tenant_settings')).rows[0].settings;
// A proposta confere o MD5 do prompt que está no ar; aqui ele é trocado pelo MD5 do texto de teste.
const applySql = () => proposal.sql.replace(/v_previous_md5 constant text := '[0-9a-f]{32}'/, "v_previous_md5 constant text := '" + md5(PREVIOUS) + "'");

test('ic_salon v22: apply troca só o prompt e a revisão, guarda o anterior; reaplicar não muda; rollback restaura', async () => {
  const before = { system_prompt: PREVIOUS, prompt_revision: proposal.previous, ai_model: 'gemini-3.6-flash', payment: { pix_key: 'sentinela' }, ...proposal.leftovers };
  const pg = await database(before);
  await pg.exec(applySql());
  const after = await settingsOf(pg);
  assert.equal(after.prompt_revision, proposal.next);
  assert.equal(after.system_prompt, proposal.prompt);
  assert.equal(after[proposal.backup], PREVIOUS);
  assert.equal(after[proposal.marker].applied_prompt_md5, md5(proposal.prompt));
  assert.equal(after[proposal.marker].previous_revision, proposal.previous);
  assert.equal(after.ai_model, 'gemini-3.6-flash');
  assert.deepEqual(after.payment, before.payment);
  for (const [key, value] of Object.entries(proposal.leftovers)) assert.deepEqual(after[key], value, key);
  await pg.exec(applySql());
  assert.deepEqual(await settingsOf(pg), after, 'reaplicar não muda nada');
  await pg.exec(read(proposal.rollback));
  assert.deepEqual(await settingsOf(pg), before, 'rollback restaura bit a bit');
  await pg.exec(read(proposal.rollback));
  assert.deepEqual(await settingsOf(pg), before, 'rollback repetido não muda nada');
});

test('ic_salon v22: apply recusa prompt editado ou outra revisão (inclusive a v19 no ar); rollback recusa v22 alterada', async () => {
  const edited = await database({ system_prompt: PREVIOUS + ' editado', prompt_revision: proposal.previous });
  await assert.rejects(edited.exec(applySql()), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
  const v19 = await database({ system_prompt: PREVIOUS, prompt_revision: 'ic_salon_recepcao_v19_alinhado' });
  await assert.rejects(v19.exec(applySql()), new RegExp(proposal.error + '_PRECONDITION_FAILED'));
  const pg = await database({ system_prompt: PREVIOUS, prompt_revision: proposal.previous });
  await pg.exec(applySql());
  await pg.query("update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', '\"mudado no painel\"')");
  await assert.rejects(pg.exec(read(proposal.rollback)), new RegExp(proposal.error + '_ROLLBACK_STATE_CHANGED'));
});
