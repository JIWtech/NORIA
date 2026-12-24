'use strict';
// Propostas de 24/12/2026 (26 da Arte Bronze e 34 do I&C Salon): fatos do cadastro saem do prompt. Aplica e reverte no PGlite
// sobre o estado da produção daquele dia, conferido pelos MD5 das próprias propostas.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { PGlite } = require(path.join(process.env.MAGIA_TEST_MODULES || path.join(__dirname, '../app/node_modules'), '@electric-sql/pglite'));

const read = file => fs.readFileSync(path.join(__dirname, '../clients', file), 'utf8').replace(/\r\n/g, '\n');
const md5 = text => crypto.createHash('md5').update(text, 'utf8').digest('hex');
const day = (start, end) => ({ start, end });

const ARTE = {
  id: 'a2defb01-44f8-4eb4-ac28-2b420c995a4c', error: 'ARTE_BRONZE_V393',
  apply: read('arte_bronze/26_proposta_prompt_v3_9_3_sem_duplicacao.sql'),
  rollback: read('arte_bronze/26_proposta_prompt_v3_9_3_sem_duplicacao_rollback.sql'),
  prompt: read('arte_bronze/prompts/system_prompt_v3_9_2.txt'),
};
const longDay = day('07:00', '20:00');
const arteHours = { holidays: [], schedule: { segunda: longDay, terca: longDay, quarta: longDay, quinta: longDay, sexta: longDay, sabado: longDay, domingo: day('07:00', '12:00') },
  date_hours: { '2026-12-05': day('07:00', '19:00'), '2026-12-06': day('07:00', '12:00'), '2026-12-07': day('07:00', '19:00'),
    '2026-12-08': day('07:00', '13:00'), '2026-12-09': day('07:00', '14:00'), '2026-12-10': longDay } };
const arteColumn = { ...arteHours, extra_hours: { times: ['05:00', '06:00', '20:30', '21:00', '22:00'], surcharge_brl: 10,
  notice_template: 'Só lembrando: esse é um horário extra, com acréscimo de {taxa} no valor do serviço.' } };
const HINT = 'quando a cliente perguntar valor, preço ou promoção, em geral ou de um serviço, ou pedir a tabela, mas não se a pergunta for só a montagem do biquíni (aí use montagem_biquini) nem se ela já deu dia ou hora para marcar (aí só o preço no texto, e siga o pedido). Orientação: o texto traz a abertura “Vou te passar a nossa promoção do mês ❤️” e, se ela citou um serviço, segue com o valor dele numa frase (no Combo Chora Boy, os dois valores e o link do vídeo, se ainda não mandou); termine aí, sem nenhuma pergunta, sempre com a tag desta imagem. A imagem mostra todos os valores e a legenda dela já pergunta o dia e o horário';
ARTE.column = arteColumn;
ARTE.settings = { system_prompt: ARTE.prompt, prompt_revision: 'arte_bronze_recepcao_v3_9_2_sinal_e_duracao', business_hours: arteHours,
  flyers: [{ id: 'endereco', trigger_hint: 'somente endereço' }, { id: 'tabela_precos', active: true, trigger_hint: HINT }] };

// v22 aplicada (proposta 30) mais a frase de fim de ano da 33: o prompt do ar.
const icV22 = read('ic_saloon/30_proposta_prompt_v22_o_que_esta_incluido.sql').split('$prompt$')[1];
const [, icBefore, icAfter] = /\['([^']+)', '([^']+)'\]/.exec(read('ic_saloon/33_prompt_aberto_fim_de_ano.sql'));
const normal = day('09:00', '18:00');
const icHours = { holidays: ['01-01', '04-21', '05-01', '09-07', '10-12', '11-02', '11-15', '11-20', '12-25'],
  schedule: { terca: normal, quarta: normal, quinta: normal, sexta: normal, sabado: normal, domingo: { closed: true }, segunda: { closed: true } },
  date_hours: { '2026-12-25': normal, '2027-01-01': normal }, holidays_added_by: '22_textos_recibo_confirmacao' };
const IC = {
  id: '76aff8a0-0466-42b9-a80d-db186ff3d8bd', error: 'IC_SALON_V23',
  apply: read('ic_saloon/34_proposta_prompt_v23_horario_do_cadastro.sql'),
  rollback: read('ic_saloon/34_proposta_prompt_v23_horario_do_cadastro_rollback.sql'),
  prompt: icV22.replace(icBefore, icAfter), column: icHours,
};
IC.settings = { system_prompt: IC.prompt, prompt_revision: 'ic_salon_recepcao_v22_o_que_esta_incluido', business_hours: icHours };

async function database() {
  const pg = new PGlite();
  await pg.exec('create table public.tenant_settings (tenant_id uuid primary key, business_hours jsonb, settings jsonb, updated_at timestamptz);');
  for (const tenant of [ARTE, IC]) {
    await pg.query('insert into public.tenant_settings values ($1, $2, $3, null)', [tenant.id, JSON.stringify(tenant.column), JSON.stringify(tenant.settings)]);
  }
  return pg;
}
const rows = async pg => Object.fromEntries((await pg.query('select tenant_id, business_hours, settings from public.tenant_settings')).rows.map(row => [row.tenant_id, row]));

for (const [name, tenant, other] of [['arte_bronze 26', ARTE, IC], ['ic_salon 34', IC, ARTE]]) {
  test(`${name}: aplica uma vez, não toca o outro tenant, volta e trava se o prompt mudou`, async () => {
    assert.ok(tenant.apply.includes("'" + md5(tenant.prompt) + "'"), 'a proposta trava no prompt do ar');
    const pg = await database();
    const before = await rows(pg);
    await pg.exec(tenant.apply);
    const after = await rows(pg);
    assert.notEqual(after[tenant.id].settings.system_prompt, tenant.prompt);
    assert.deepEqual(after[other.id], before[other.id]);
    await pg.exec(tenant.apply);
    assert.deepEqual(await rows(pg), after, 'reaplicar não muda nada');
    await pg.exec(tenant.rollback);
    assert.deepEqual(await rows(pg), before, 'rollback restaura');

    await pg.exec(tenant.apply);
    await pg.query(`update public.tenant_settings set settings = jsonb_set(settings, '{system_prompt}', '"mudado no painel"') where tenant_id = $1`, [tenant.id]);
    await assert.rejects(pg.exec(tenant.rollback), new RegExp(tenant.error + '_ROLLBACK_STATE_CHANGED'));
    await pg.exec('rollback');
    await pg.query(`update public.tenant_settings set settings = jsonb_set(settings, '{prompt_revision}', '"outra"') where tenant_id = $1`, [tenant.id]);
    await assert.rejects(pg.exec(tenant.apply), new RegExp(tenant.error + '_PRECONDITION_FAILED'));
  });
}

test('arte_bronze 26: o que é do cadastro sai do prompt e a condução fica', async () => {
  const pg = await database();
  await pg.exec(ARTE.apply);
  const { settings, business_hours: column } = (await rows(pg))[ARTE.id];
  const prompt = settings.system_prompt;
  assert.doesNotMatch(prompt, /7h às|05:00|31\/12\/2026|R\$ 130|R\$ 65|20 a 40 minutos|aviso_sem_remarcacao|nunca passa para a equipe|não vê a agenda/);
  assert.match(prompt, /Horário extra tem acréscimo: avise se ela pedir um deles; o valor, só se perguntar, sem somar ao preço\./);
  assert.match(prompt, /Termine aí, sem nenhuma pergunta, com a tag do flyer\./);
  assert.match(prompt, /salvo se for só para montar o biquíni/);
  assert.match(prompt, /pedirem dia, horário ou vaga só para montar o biquíni/);
  for (const hours of [column, settings.business_hours]) {
    for (const date of ['2026-12-24', '2026-12-25', '2026-12-31', '2027-01-01']) assert.deepEqual(hours.date_hours[date], longDay);
    assert.deepEqual(hours.date_hours['2026-12-05'], arteHours.date_hours['2026-12-05']);
  }
  assert.deepEqual(column.extra_hours, arteColumn.extra_hours);
  const table = settings.flyers.find(flyer => flyer.id === 'tabela_precos');
  assert.doesNotMatch(table.trigger_hint, /Orientação|Vou te passar/);
  assert.match(table.trigger_hint, /aí use montagem_biquini/);
  assert.deepEqual(settings.flyers[0], ARTE.settings.flyers[0]);
});

test('ic_salon 34: dias, horas e feriados só no cadastro; a condução de dia fechado fica', async () => {
  const pg = await database();
  await pg.exec(IC.apply);
  const row = (await rows(pg))[IC.id];
  assert.doesNotMatch(row.settings.system_prompt, /9h–18h|Fechado segunda|25\/12\/2026/);
  assert.match(row.settings.system_prompt, /Dia fechado: explique e peça outro dia\. Fora do expediente: peça horário dentro dele\. Em ambos, não sugira hora nem peça nome\./);
  assert.deepEqual(row.business_hours, icHours);
});
